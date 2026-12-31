/**
 * 私聊長按「記到記事牆」：請模型把那則訊息寫成一句記事（plans/memory-memos.md 第 2 批）。
 * 一次請求，回 1～3 條候選，你挑一條、改過再存；存走 memoStore.ts 的 addManualMemo。
 * 純邏輯（提示詞、解析），叫模型在 components/memoryPalace/memoWallRun.ts。
 */
import type { Message } from '../../types';
import { extractionLineText, type MessageTimeOf } from './extraction';
import { safeParseJsonArray } from './jsonUtils';
import type { MemoryCalendar } from '../memoryCalendar';
import {
    buildKnownMemosBlock, memoKindRuleLines, memoPromiseRuleLines, MEMO_MAX_CHARS, parseMemoItems, parseMemoStateUpdates,
    type KnownMemoRef, type MemoPerson, type MemoStateUpdate, type ParsedMemo,
} from './memos';

/** 要記的那則前面帶幾則（幫模型看懂，記的只有那一則） */
export const MEMO_DRAFT_CONTEXT = 6;
/** 最多幾條候選 */
export const MEMO_DRAFT_MAX = 3;

export interface MemoDraftInput {
    charName: string;
    userLabel: string;
    /** 前面幾則＋要記的那則（照時間排，要記的那則在 targetIndex） */
    messages: ReadonlyArray<Message>;
    targetIndex: number;
    /** 這條線已經記得的小事（K 編號照這個排） */
    known?: ReadonlyArray<KnownMemoRef>;
    timeOf?: MessageTimeOf;
    /** 角色所在世界的曆法：行首日期照時間線寫（utils/memoryCalendar.ts） */
    calendar?: MemoryCalendar;
}

export function buildMemoDraftPrompt(input: MemoDraftInput): { system: string; user: string } {
    const user = input.userLabel || '用戶';
    const known = input.known || [];
    const rules = [
        `你在幫「${input.charName}」把聊天裡的一則訊息記到記事牆上：一句話的小事，之後聊到相關的事時想得起來。`,
        `用「${input.charName}」自己的口吻：${input.charName}寫「我」，對方寫「${user}」，別人寫名字。`,
        ``,
        `種類（kind）：`,
        ...memoKindRuleLines(user),
        ``,
        `寫法：`,
        `- 一句話，${MEMO_MAX_CHARS} 字以內。不寫日期，也不寫「今天、昨天、最近」。`,
        `- 只記【要記的這則】裡的事；前面幾則只是幫你看懂在說什麼（誰是「她」、指的是哪樣東西）。`,
        `- 這則裡有好幾個值得記的點就各寫一條，最多 ${MEMO_DRAFT_MAX} 條，最值得記的放第一條；只有一個點就寫一條。`,
        `- 一條只寫一個具體的點，寫得出「是什麼」。不要寫籠統的心情。`,
        `- about 寫這條主要是關於誰（"我"、"${user}"或別人的名字）；people 寫句子裡另外提到的人。`,
        // 約定（plans/memory-memos.md 第 4 批）：這則說的是已經記得的約定做到了，回 {"done": "K3"}（不用 from，就是這則）
        ...memoPromiseRuleLines({ known }),
    ];
    if (known.length) {
        rules.push(`- 下面「已經記得的小事」裡已經有、而且沒有變的，換個說法再寫一條沒有用；這則說的跟那條不一樣了（不再是這樣、改主意了），寫新的一條並加 "replaces": "K3" 指出換掉哪一條；約定做到了、沒做成照上面標，不用換掉。`);
    }
    rules.push(
        ``,
        `只回 JSON 陣列，不要其他文字：`,
        `[{"memo": "${user}不喜歡吃海鮮", "kind": "taste", "about": "${user}", "people": []}]`,
    );

    const target = input.targetIndex;
    const line = (m: Message, i: number) => `[M${i}] ${extractionLineText(m, input.charName, user, input.timeOf, undefined, input.calendar)}`;
    const before = input.messages.slice(0, target).map((m, i) => line(m, i));
    const parts: string[] = [];
    const knownBlock = buildKnownMemosBlock(known).trim();
    if (knownBlock) parts.push(knownBlock);
    if (before.length) parts.push(`## 前面幾則\n${before.join('\n')}`);
    parts.push(`## 要記的這則\n${line(input.messages[target], target)}`);
    return { system: rules.join('\n'), user: parts.join('\n\n') };
}

export interface MemoDraftParseContext {
    charId: string;
    charName: string;
    charAliases?: ReadonlyArray<string> | null;
    userLabel: string;
    userAliases?: ReadonlyArray<string> | null;
    messages: ReadonlyArray<Message>;
    targetIndex: number;
    people?: ReadonlyArray<MemoPerson>;
    known?: ReadonlyArray<KnownMemoRef>;
    timeOf?: MessageTimeOf;
    now?: number;
}

/** 讀模型的回覆：每條都算那一則的（時間、來源照那則），最多 3 條；讀不出來回空陣列 */
export function parseMemoDraft(raw: string, ctx: MemoDraftParseContext): ParsedMemo[] {
    const items = safeParseJsonArray(raw);
    if (!Array.isArray(items)) return [];
    const pinned = items
        .filter(item => item && typeof item === 'object')
        .map(item => ({ ...item, from: `M${ctx.targetIndex}`, scene: undefined }));
    return parseMemoItems(pinned, {
        charId: ctx.charId,
        charName: ctx.charName,
        charAliases: ctx.charAliases,
        userLabel: ctx.userLabel,
        userAliases: ctx.userAliases,
        messages: ctx.messages,
        scenes: [],
        people: ctx.people,
        known: ctx.known,
        ...(ctx.timeOf ? { timeOf: ctx.timeOf } : {}),
        ...(ctx.now !== undefined ? { now: ctx.now } : {}),
    }).slice(0, MEMO_DRAFT_MAX).map(p => ({ ...p, memo: { ...p.memo, origin: 'manual' as const } }));
}

/** 讀模型的回覆裡「已經記得的約定做到了、沒做成」：都算那一則 */
export function parseMemoDraftUpdates(raw: string, ctx: Pick<MemoDraftParseContext, 'messages' | 'targetIndex' | 'known' | 'timeOf'>): MemoStateUpdate[] {
    const items = safeParseJsonArray(raw);
    if (!Array.isArray(items)) return [];
    const pinned = items
        .filter(item => item && typeof item === 'object')
        .map(item => ({ ...item, from: `M${ctx.targetIndex}`, scene: undefined }));
    return parseMemoStateUpdates(pinned, {
        messages: ctx.messages, scenes: [], known: ctx.known, ...(ctx.timeOf ? { timeOf: ctx.timeOf } : {}),
    });
}
