/**
 * 補齊過往的記事（plans/memory-memos.md 第 3 批）。記事牆是後來才有的：以前聊過的、早就寫成記憶的事，
 * 裡面的小事從這裡補寫到牆上。兩種：
 *
 * - **從一段原文**：照記憶整理那套切場景、裝窗（extraction.ts 的 planExtractionWindows），一窗一次請求，只寫記事。
 *   時間、故事日、來源照那則訊息（memos.ts 的 parseMemoItems）。
 * - **從現有的記憶**：舊記憶很長、小事都埋在裡面。一次請求帶好幾十條記憶（R#），每條記事算在它出自的那條記憶上：
 *   時間、故事日、來源、線、群照那條記憶，來源多記 `memoryId`（牆上能打開那條記憶）。
 *
 * 兩種都附上這條線已經記得的小事（K#）：一樣的不再寫，寫的跟某條不一樣就寫 `replaces`；
 * 讀到的是比牆上那條早的樣子時，掛在它底下當「以前」（memos.ts 的 replacedIsNewer，存在 memoStore.saveMemoBatch）。
 * 補的記事 `origin: 'backfill'`、帶 `runId`（撤回那一次照它找）。
 *
 * 純邏輯：提示詞、解析、挑還沒看過的記憶、分批、紀錄。跑法在 components/memoryPalace/memoBackfillRun.ts。
 */
import type { MemoryNode } from './types';
import { buildConversationText, type MessageTimeOf } from './extraction';
import type { MemoryScene } from './scenes';
import type { MemoryCalendar } from '../memoryCalendar';
import {
    buildKnownMemosBlock, isMemoItem, memoKey, memoKindRuleLines, memoPromiseRuleLines, MEMO_MAX_CHARS, parseMemoItems,
    parseMemoStateUpdates, undoMemoPromiseRun, type MemoStateUpdate,
    type KnownMemoRef, type MemoParseContext, type MemoryMemo, type MemoSource, type ParsedMemo,
} from './memos';
import { resolveMemorySource, sourceText, stripSourcePrefix } from './sourceLabel';

export type MemoBackfillKind = 'range' | 'memories';

/** 從現有的記憶補：一次請求最多帶多少字、幾條（按次收費，一次多帶一點） */
export const MEMORY_BACKFILL_CHARS = 30_000;
export const MEMORY_BACKFILL_COUNT = 60;
/** 一條記憶最多送多少字（事件盒的總結可能很長） */
export const MEMORY_BACKFILL_ITEM_CHARS = 3_000;
/** 太短的記憶裡沒有小事可抽 */
const MEMORY_BACKFILL_MIN_CHARS = 8;

// ─── 寫法（補齊過往、總結送進宮殿共用） ─────────────────

/**
 * 只寫記事時的寫法（整理時跟記憶寫在一起的那份在 memos.ts 的 buildMemoRules）。
 * from：記事出自哪裡——一則訊息（M#）、一條記憶（R#）、一段總結（N#，總結送進宮殿那條路）。
 */
export function memoOnlyWritingLines(
    user: string,
    from: 'message' | 'memory' | 'summary',
    opts: { hasKnown?: boolean; innerVoice?: boolean; known?: ReadonlyArray<KnownMemoRef> } = {},
): string[] {
    const fromWhat = from === 'message' ? '那則訊息' : from === 'memory' ? '那條記憶' : '這段總結';
    const lines = [
        `- 一句話，${MEMO_MAX_CHARS} 字以內。不寫日期（系統會照${fromWhat}補上），也不寫「今天、昨天、最近」。`,
        `- 我自己寫「我」，別人寫名字，${user}寫「${user}」。`,
        `- 一條只寫一個具體的點。整件事的經過是記憶的事，記事只抓裡面之後聊天用得上的小事：誰給了誰什麼、誰喜歡或不吃什麼、說好的事、身邊的人叫什麼。`,
        `- 有就寫，沒有就不寫。不要為了湊數寫籠統的心情（「我很開心」不是記事）。`,
        `- about 寫這條主要是關於誰（"我"、"${user}"或別人的名字）；people 寫句子裡另外提到的人。`,
    ];
    if (from === 'message') lines.push(`- from 寫這件事出現在哪一則（訊息前面的編號，例如 "M12"），scene 寫哪一場（例如 "S2"）。`);
    if (from === 'memory') lines.push(`- from 寫這件事出自哪一條記憶（前面的編號，例如 "R3"）。一條記憶裡可以抽好幾條記事，也可以一條都沒有。`);
    if (from === 'summary') lines.push(`- of 寫這條記事出自哪一段總結（前面的編號，例如 "N0"）。`);
    // 約定：要去做的事帶 todo；已經記得的約定做到了、沒做成另外寫一項（plans/memory-memos.md 第 4 批）
    lines.push(...memoPromiseRuleLines({
        ...(opts.known ? { known: opts.known } : {}),
        from: from === 'message' ? { key: 'from', example: 'M12' } : from === 'memory' ? { key: 'from', example: 'R3' } : { key: 'of', example: 'N0' },
    }));
    if (opts.innerVoice) {
        lines.push(`- 有些回覆後面接著〔心聲〕：那是我當時沒說出口的念頭，只拿來寫 thought（我想到的）。`);
    }
    if (opts.hasKnown) {
        lines.push(from === 'summary'
            ? `- 「已經記得的小事」裡已經有、而且沒有變的，不要再寫。變了（不再是這樣、改主意了）就寫新的一條，加 "replaces": "K3" 指出換掉哪一條；約定做到了、沒做成照上面標，不用換掉。`
            : `- 「已經記得的小事」裡已經有、而且沒有變的，不要再寫。這裡寫的跟某條不一樣（後來變了，或那時候是另一個樣子）就照這裡寫一條，加 "replaces": "K3" 指出是哪一條；約定做到了、沒做成照上面標，不用換掉。`);
    }
    return lines;
}

// ─── 從一段原文補 ──────────────────────────────────────

export interface RangeMemoPromptInput {
    /** 這一窗的場景（planExtractionWindows 的一窗） */
    scenes: MemoryScene[];
    charName: string;
    userLabel: string;
    /** 角色檔案、用戶檔案（跟記憶整理同一種寫法） */
    charContext?: string;
    /** 這條線已經記得的小事（K# 照這個排） */
    known?: ReadonlyArray<KnownMemoRef>;
    /** 故事的時鐘：行首寫故事裡的時刻 */
    timeOf?: MessageTimeOf;
    /** 角色回覆後面接〔心聲〕 */
    innerVoice?: boolean;
    /** 角色所在世界的曆法：行首、場景時間照時間線寫（utils/memoryCalendar.ts） */
    calendar?: MemoryCalendar;
}

/** 從一段原文補記事：一窗一次請求 */
export function buildRangeMemoPrompt(input: RangeMemoPromptInput): { system: string; user: string } {
    const user = input.userLabel || '用戶';
    const known = input.known || [];
    const system = [
        `你是${input.charName}。你在翻以前跟${user}的對話，把裡面值得記下的小事寫成「記事」——一句話的便條，之後聊到相關的事時用得上。這段對話以前就整理成記憶了，這次只寫記事。`,
        ``,
        `## 記事的種類（kind）`,
        ...memoKindRuleLines(user),
        ``,
        `## 寫法`,
        ...memoOnlyWritingLines(user, 'message', { hasKnown: known.length > 0, innerVoice: input.innerVoice, known }),
        ``,
        `## 輸出`,
        `只輸出嚴格 JSON 陣列，不要 markdown 包裹；沒有值得記的就輸出 []。每條：`,
        `{"memo": "我把絕版相框交給${user}", "kind": "item", "about": "我", "people": ["${user}"], "scene": "S2", "from": "M14"}`,
    ].join('\n');
    const userText = [
        input.charContext?.trim() || '',
        buildKnownMemosBlock(known).trim(),
        `## 以前的對話`,
        buildConversationText(input.scenes, input.charName, user, input.timeOf, input.innerVoice, false, input.calendar),
    ].filter(Boolean).join('\n\n');
    return { system, user: userText };
}

/** 讀從原文補的回覆：跟整理時同一份解析，標成補的、記上這一次 */
export function parseRangeMemos(items: ReadonlyArray<any>, ctx: MemoParseContext, runId?: string): ParsedMemo[] {
    return parseMemoItems(items, ctx).map(p => markBackfill(p, runId));
}

/** 從原文補時看出已經記得的約定做到了、沒做成（記上這一次，撤回時改回去） */
export function parseRangeMemoUpdates(items: ReadonlyArray<any>, ctx: MemoParseContext, runId?: string): MemoStateUpdate[] {
    return parseMemoStateUpdates(items, ctx).map(u => (runId ? { ...u, runId } : u));
}

const markBackfill = (p: ParsedMemo, runId?: string): ParsedMemo => {
    p.memo.origin = 'backfill';
    if (runId) p.memo.runId = runId;
    return p;
};

// ─── 從現有的記憶補 ────────────────────────────────────

/** 哪些記憶可以拿來補：還在宮殿裡的（沒壓進事件盒、沒被重整封存）、不是推論出來的、這次之前沒看過的；照時間排 */
export function memoryBackfillPool(nodes: ReadonlyArray<MemoryNode>, scanned: ReadonlySet<string> = new Set()): MemoryNode[] {
    return nodes
        .filter(n => !n.archived && !n.redoneIn && n.origin !== 'digestion')
        .filter(n => !scanned.has(n.id))
        .filter(n => stripSourcePrefix(n.content || '').trim().length >= MEMORY_BACKFILL_MIN_CHARS)
        .sort((a, b) => (a.createdAt - b.createdAt) || a.id.localeCompare(b.id));
}

/** 一條記憶送出去的內文：拿掉開頭的〔來源〕、空白收起來、太長截掉 */
const memoryBody = (node: MemoryNode): string => {
    const text = stripSourcePrefix(node.content || '').replace(/\s+/g, ' ').trim();
    return text.length > MEMORY_BACKFILL_ITEM_CHARS ? `${text.slice(0, MEMORY_BACKFILL_ITEM_CHARS)}（後略）` : text;
};

/**
 * 分批：同一條線（`personaKey`）的放一起（「你」是誰、已經記得的小事照線），主線先；
 * 每批不超過字數與條數，照時間排。
 */
export function packMemoryBatches(
    nodes: ReadonlyArray<MemoryNode>,
    opts: { maxChars?: number; maxCount?: number } = {},
): MemoryNode[][] {
    const maxChars = opts.maxChars ?? MEMORY_BACKFILL_CHARS;
    const maxCount = opts.maxCount ?? MEMORY_BACKFILL_COUNT;
    const byLine = new Map<string, MemoryNode[]>();
    for (const node of nodes) {
        const key = node.personaKey || '';
        byLine.set(key, [...(byLine.get(key) || []), node]);
    }
    const lines = [...byLine.entries()].sort(([a], [b]) => (a === b ? 0 : a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
    const batches: MemoryNode[][] = [];
    for (const [, list] of lines) {
        let current: MemoryNode[] = [];
        let size = 0;
        for (const node of list) {
            const chars = memoryBody(node).length + 40;
            if (current.length > 0 && (size + chars > maxChars || current.length >= maxCount)) {
                batches.push(current);
                current = [];
                size = 0;
            }
            current.push(node);
            size += chars;
        }
        if (current.length > 0) batches.push(current);
    }
    return batches;
}

/** 一條記憶在請求裡長什麼樣（日期由跑法照故事的時鐘換好） */
export interface MemoryMemoEntry {
    node: MemoryNode;
    /** 給模型看的日期（例：2026-12-05） */
    date?: string;
    /** 從哪來的一句（私聊、見面〈雨夜的書店〉…）；推不出來就沒有 */
    sourceText?: string;
}

/** 一條記憶那一行：R3. [2026-12-05]（見面〈雨夜的書店〉）內文 */
export function memoryEntryLine(entry: MemoryMemoEntry, index: number): string {
    const date = entry.date ? `[${entry.date}] ` : '';
    const source = entry.sourceText ? `（${entry.sourceText}）` : '';
    return `R${index}. ${date}${source}${memoryBody(entry.node)}`;
}

/** 一條記憶的來源那句（召回、宮殿詳情同一份；角色私聊的對方照名字） */
export function memoryEntrySource(node: MemoryNode, nameOf?: (id: string) => string | undefined): string | undefined {
    const source = resolveMemorySource(node);
    if (!source) return undefined;
    return sourceText(source, node, { ...(nameOf ? { nameOf } : {}), ownerId: node.charId }) || undefined;
}

export interface MemoryMemoPromptInput {
    entries: ReadonlyArray<MemoryMemoEntry>;
    charName: string;
    userLabel: string;
    charContext?: string;
    known?: ReadonlyArray<KnownMemoRef>;
}

/** 從現有的記憶補記事：一批一次請求 */
export function buildMemoryMemoPrompt(input: MemoryMemoPromptInput): { system: string; user: string } {
    const user = input.userLabel || '用戶';
    const known = input.known || [];
    const system = [
        `你是${input.charName}。下面是你記憶宮殿裡以前的記憶，每條都是一整件事的經過。把裡面埋著的小事抽出來寫成「記事」——一句話的便條，之後聊到相關的事時用得上。`,
        `記憶裡的「我」是${input.charName}自己，${user}是跟${input.charName}說話的那個人。`,
        ``,
        `## 記事的種類（kind）`,
        ...memoKindRuleLines(user),
        ``,
        `## 寫法`,
        ...memoOnlyWritingLines(user, 'memory', { hasKnown: known.length > 0, known }),
        `- 只寫記憶裡真的寫了的事，不要猜、不要補。`,
        ``,
        `## 輸出`,
        `只輸出嚴格 JSON 陣列，不要 markdown 包裹；都沒有值得記的就輸出 []。每條：`,
        `{"memo": "${user}不喜歡吃海鮮", "kind": "taste", "about": "${user}", "people": [], "from": "R3"}`,
    ].join('\n');
    const userText = [
        input.charContext?.trim() || '',
        buildKnownMemosBlock(known).trim(),
        `## 以前的記憶`,
        input.entries.map(memoryEntryLine).join('\n'),
    ].filter(Boolean).join('\n\n');
    return { system, user: userText };
}

/** 記事出自哪條記憶時的來源：照那條記憶的來源，多記 memoryId */
export function memoSourceOfNode(node: MemoryNode): MemoSource {
    const resolved = resolveMemorySource(node);
    const out: MemoSource = { kind: resolved?.kind || 'other', memoryId: node.id };
    if (resolved?.label) out.label = resolved.label;
    if (resolved?.refId) out.refId = resolved.refId;
    if (resolved?.firstMsgId && resolved.firstMsgId > 0) out.messageId = resolved.firstMsgId;
    return out;
}

export interface MemoryMemoParseContext extends Omit<MemoParseContext, 'messages' | 'scenes' | 'timeOf'> {
    entries: ReadonlyArray<MemoryMemoEntry>;
    /** 那條記憶在故事裡是哪天（有故事的時鐘才有） */
    storyDateOf?: (node: MemoryNode) => string | undefined;
    runId?: string;
}

/** 讀從記憶補的回覆：每條算在它出自的那條記憶上；寫不出出自哪條的（又不只一條）不收 */
export function parseMemoryMemos(items: ReadonlyArray<any>, ctx: MemoryMemoParseContext): ParsedMemo[] {
    const out: ParsedMemo[] = [];
    const seen = new Set<string>();
    const { entries, storyDateOf, runId, ...base } = ctx;
    for (const item of items) {
        if (!isMemoItem(item)) continue;
        const raw = typeof item.from === 'string' ? item.from.trim() : typeof item.from === 'number' ? `R${item.from}` : '';
        const m = /^R?(\d+)$/i.exec(raw);
        const entry = m ? entries[parseInt(m[1], 10)] : entries.length === 1 ? entries[0] : undefined;
        if (!entry) continue;
        const [parsed] = parseMemoItems([{ ...item, from: undefined, scene: undefined }], { ...base, messages: [], scenes: [] });
        if (!parsed) continue;
        const key = memoKey(parsed.memo.text);
        if (seen.has(key)) continue;
        seen.add(key);
        const node = entry.node;
        const memo = parsed.memo;
        memo.at = node.createdAt;
        const day = storyDateOf?.(node);
        if (day) memo.storyDateKey = day; else delete memo.storyDateKey;
        memo.source = memoSourceOfNode(node);
        if (node.personaKey) memo.personaKey = node.personaKey;
        if (node.withPersonaKeys?.length) memo.withPersonaKeys = [...node.withPersonaKeys];
        if (node.groupId) memo.groupId = node.groupId;
        out.push(markBackfill(parsed, runId));
    }
    return out;
}

/** 從記憶補時看出已經記得的約定做到了、沒做成：時間、故事日、來源照那條記憶 */
export function parseMemoryMemoUpdates(
    items: ReadonlyArray<any>,
    ctx: Pick<MemoryMemoParseContext, 'entries' | 'storyDateOf' | 'runId' | 'known'>,
): MemoStateUpdate[] {
    const out: MemoStateUpdate[] = [];
    for (const item of items) {
        const [u] = parseMemoStateUpdates([{ ...item, from: undefined, scene: undefined }], { messages: [], scenes: [], known: ctx.known });
        if (!u) continue;
        const raw = typeof item?.from === 'string' ? item.from.trim() : typeof item?.from === 'number' ? `R${item.from}` : '';
        const m = /^R?(\d+)$/i.exec(raw);
        const entry = m ? ctx.entries[parseInt(m[1], 10)] : ctx.entries.length === 1 ? ctx.entries[0] : undefined;
        if (!entry) continue;
        const node = entry.node;
        u.at = node.createdAt;
        if (u.state !== 'pending') {
            const day = ctx.storyDateOf?.(node);
            if (day) u.dateKey = day;
            u.source = memoSourceOfNode(node);
        }
        if (ctx.runId) u.runId = ctx.runId;
        const i = out.findIndex(x => x.memoId === u.memoId);
        if (i >= 0) out.splice(i, 1);
        out.push(u);
    }
    return out;
}

// ─── 一次補齊的紀錄（memory_memo_runs） ──────────────────

export type MemoBackfillStatus = 'running' | 'done' | 'stopped' | 'error' | 'undone';

export interface MemoBackfillRun {
    id: string;
    charId: string;
    kind: MemoBackfillKind;
    /** 給人看的一句：「私聊原文 12/1～12/20」「現有的記憶」 */
    label: string;
    status: MemoBackfillStatus;
    createdAt: number;
    updatedAt: number;
    finishedAt?: number;
    /** 從原文補：選的那段（訊息 id，含頭尾） */
    range?: { from: number; to: number };
    /**
     * 從原文補：每條線送過的最後一則（停下、出錯後從下一則接著）。
     * 鍵照 rangeLineKey（線＋同場的其他卡；一段裡混著好幾條線時一條一條補，各自記到哪裡）。
     */
    doneThru?: Record<string, number>;
    /** 從記憶補：看過的記憶（下次不再看；撤回這次就算沒看過） */
    scannedMemoryIds?: string[];
    /** 打了幾次請求 */
    requests: number;
    /** 一共要打幾次（從記憶補開始時就知道；從原文補照讀到的估，讀完才準） */
    totalRequests: number;
    /** 看了多少、一共多少（從原文補＝訊息則數，從記憶補＝記憶條數） */
    seen?: number;
    total?: number;
    /** 寫了幾條（含掛在舊的底下當「以前」的）、已經記得跳過幾條、換掉牆上幾條 */
    stored: number;
    skipped: number;
    replaced: number;
    /** 標了做到了、沒做成、說好的時間的約定（plans/memory-memos.md 第 4 批；撤回時改回去） */
    updated?: number;
    /** 最後一次出的錯（不含 Key） */
    error?: string;
    undoneAt?: number;
}

export const newMemoRunId = (): string => `mrun_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

/** 看過的記憶：所有沒撤回的那幾次加起來 */
export function scannedMemoryIdsOf(runs: ReadonlyArray<MemoBackfillRun>): Set<string> {
    const out = new Set<string>();
    for (const run of runs) {
        if (run.kind !== 'memories' || run.status === 'undone') continue;
        for (const id of run.scannedMemoryIds || []) out.add(id);
    }
    return out;
}

/** 原文的一條線（groupMessagesByLine 的一組）記進度用的鍵 */
export const rangeLineKey = (group: { personaKey?: string; withPersonaKeys?: string[] }): string =>
    `${group.personaKey || ''}|${[...(group.withPersonaKeys || [])].sort().join(',')}`;

/** 停下、出錯的那一次還能接著補嗎（從原文補照每條線記到哪裡；從記憶補沒看過的會接著看） */
export function memoRunResumable(run: MemoBackfillRun): boolean {
    if (run.status !== 'stopped' && run.status !== 'error') return false;
    return run.kind === 'memories' || !!run.range;
}

/** 原文接著補：這條線從哪一則開始（含）；這條線沒送過＝那段的開頭 */
export function rangeResumeFrom(run: MemoBackfillRun, lineKey: string): number | undefined {
    if (!run.range) return undefined;
    const lo = Math.min(run.range.from, run.range.to);
    const done = run.doneThru?.[lineKey];
    return done === undefined ? lo : Math.max(lo, done + 1);
}

/** 錯誤訊息存起來之前遮掉像 Key 的東西 */
export const memoRunErrorText = (error: unknown): string => {
    const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : String(error ?? '');
    return raw
        .replace(/\b(sk|pk|rk|key|bearer)[-_ ]?[A-Za-z0-9_-]{8,}/gi, '［已遮］')
        .replace(/[A-Za-z0-9_-]{32,}/g, '［已遮］')
        .slice(0, 200) || '沒成功';
};

/**
 * 撤回一次補齊：那一次寫的全部刪掉；被它換掉的回到原本的樣子。
 * 被換掉的那條要是之後又被別條換掉過（補的那條後來也被換了），就改指向後來那條、不回牆上；
 * 好幾條都直接被同一條換掉時，最近換的那條回牆上、其他掛在它底下（跟牆上「刪掉，讓上一條回來」同一個規矩）。
 */
export function planMemoRunUndo(runId: string, memos: ReadonlyArray<MemoryMemo>, now = Date.now()): {
    deleteIds: string[];
    put: MemoryMemo[];
} {
    const removed = new Map(memos.filter(m => m.runId === runId).map(m => [m.id, m]));
    const deleteIds = [...removed.keys()];
    const put: MemoryMemo[] = [];
    /** 換成的那條被刪了：往後找還在的那條；一路都刪了回 undefined */
    const survivorOf = (id: string): string | undefined => {
        let target: string | undefined = id;
        const seen = new Set<string>();
        while (target && removed.has(target) && !seen.has(target)) {
            seen.add(target);
            const next: MemoryMemo = removed.get(target)!;
            target = next.status === 'changed' ? next.changedTo : undefined;
        }
        return target && !removed.has(target) ? target : undefined;
    };
    const backToWall = new Map<string, MemoryMemo[]>();
    for (const memo of memos) {
        if (removed.has(memo.id) || memo.status !== 'changed' || !memo.changedTo || !removed.has(memo.changedTo)) continue;
        const survivor = survivorOf(memo.changedTo);
        if (survivor) put.push({ ...memo, changedTo: survivor, updatedAt: now });
        else backToWall.set(memo.changedTo, [...(backToWall.get(memo.changedTo) || []), memo]);
    }
    for (const list of backToWall.values()) {
        const sorted = [...list].sort((a, b) => (b.changedAt || b.updatedAt) - (a.changedAt || a.updatedAt));
        const back = { ...sorted[0], status: 'active' as const, updatedAt: now };
        delete back.changedTo;
        delete back.changedAt;
        put.push(back);
        for (const other of sorted.slice(1)) put.push({ ...other, changedTo: back.id, updatedAt: now });
    }
    // 這一次改了狀態的約定改回去（plans/memory-memos.md 第 4 批）
    for (const memo of memos) {
        if (removed.has(memo.id)) continue;
        const queued = put.find(m => m.id === memo.id);
        const reverted = undoMemoPromiseRun(queued || memo, runId, now);
        if (!reverted) continue;
        if (queued) put[put.indexOf(queued)] = reverted; else put.push(reverted);
    }
    return { deleteIds, put };
}
