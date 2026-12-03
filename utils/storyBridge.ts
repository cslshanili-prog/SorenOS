/**
 * 劇情帶去陪伴（plans/story-to-companion.md）。純邏輯。
 *
 * - 帶過去的東西記在陪伴開場那則的 `metadata.dateBridge`；之後讀這則的地方（陪伴每一輪、私聊、記憶整理）
 *   前面都多一段 `[從劇情《標題》接過來]`，用 `formatBridgeContent`。
 * - 那位演員知道的只有他在場的那幾段（`messageOnStage`，舊訊息沒記＝在場）。
 */

import type { CharacterProfile, Message } from '../types';
import { knowsPersona } from './chatLine';
import { messageOnStage } from './storyCast';
import type { StoryPresent } from './storyPresence';

export interface DateBridgeMeta {
    theaterId: string;
    title: string;
    /** 前情（可能是空的：你沒寫也沒讓 AI 寫） */
    recap: string;
    /** 虛構劇場附上的最後幾段原文（真實時間陪伴不附，私聊裡本來就有） */
    tail?: string;
}

export const BRIDGE_TAIL_DEFAULT = 3;
export const BRIDGE_TAIL_MAX = 6;
const TAIL_CHAR_LIMIT = 2400;
const RECAP_CHAR_LIMIT = 1200;

/** 讀開場那則上的 dateBridge；壞資料當沒有 */
export function bridgeOf(message: Pick<Message, 'metadata'> | null | undefined): DateBridgeMeta | null {
    const raw = message?.metadata?.dateBridge;
    if (!raw || typeof raw !== 'object' || typeof raw.theaterId !== 'string' || !raw.theaterId) return null;
    const recap = typeof raw.recap === 'string' ? raw.recap.trim() : '';
    const tail = typeof raw.tail === 'string' ? raw.tail.trim() : '';
    return {
        theaterId: raw.theaterId,
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '劇情',
        recap,
        ...(tail ? { tail } : {}),
    };
}

/** 歷史裡那則前面的一段：`[從劇情《標題》接過來]` 加前情、原文；沒有 bridge 原樣回去 */
export function formatBridgeContent(content: string, bridge: DateBridgeMeta | null): string {
    if (!bridge) return content;
    const head = [
        `[從劇情《${bridge.title}》接過來]`,
        bridge.recap ? `前情：${bridge.recap}` : '',
        bridge.tail ? `剛才的最後幾段：\n${bridge.tail}` : '',
    ].filter(Boolean).join('\n');
    return `${head}\n\n${content}`;
}

// ── 誰能帶 ──

export type BridgePersonaCheck =
    | { ok: true; personaKeys: string[] }
    | { ok: false; reason: string };

/**
 * 陪伴裡的你是身份卡：這齣在場的身份卡裡，那位演員認識的才能選。
 * 你演的是角色、原創人物，或旁觀（一張身份卡都沒有）時帶不過去。
 */
export function bridgePersonas(
    actor: Pick<CharacterProfile, 'knownPersonaKeys' | 'primaryPersonaKey' | 'name'>,
    present: Pick<StoryPresent, 'kind' | 'personaKey' | 'name'>[],
    /** 關係線沒開（全都是主線）時不看認不認識 */
    linesOn = true,
): BridgePersonaCheck {
    const personas = present.filter(item => item.kind === 'persona' && item.personaKey);
    if (present.length === 0) return { ok: false, reason: '你在旁觀這齣劇情：陪伴裡的你得是一張身份卡，先在劇情設定讓一張身份卡在場。' };
    if (personas.length === 0) return { ok: false, reason: `這齣劇情裡你演的是「${present.map(p => p.name).join('、')}」，不是身份卡；陪伴裡的你得是身份卡，所以帶不過去。` };
    const known = personas.filter(item => !linesOn || knowsPersona(actor, item.personaKey!)).map(item => item.personaKey!);
    if (known.length === 0) return { ok: false, reason: `在場的身份卡${actor.name}都不認識，陪伴開不起來。` };
    return { ok: true, personaKeys: known };
}

// ── 段落 ──

const isStorySegment = (m: Pick<Message, 'role' | 'metadata'>): boolean =>
    m.role !== 'system' && m.metadata?.source === 'story_theater';

/** 這位演員在場的段落（照順序） */
export function segmentsActorSaw<M extends Pick<Message, 'role' | 'metadata'>>(history: M[], actorId: string): M[] {
    return history.filter(m => {
        if (!isStorySegment(m)) return false;
        const on = messageOnStage(m);
        return !on || on.includes(actorId);
    });
}

const plain = (text: string): string => String(text || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const segmentLabel = (m: Pick<Message, 'role'>, userName: string): string => m.role === 'user' ? `${userName || '你'}` : '正文';

/** 附上的最後幾段原文（只挑他在場的）；太長從前面截 */
export function bridgeTail(history: Array<Pick<Message, 'role' | 'metadata' | 'content'>>, actorId: string, count: number, userName: string): string {
    const n = Math.max(0, Math.min(BRIDGE_TAIL_MAX, Math.round(count)));
    if (n === 0) return '';
    const seen = segmentsActorSaw(history, actorId).filter(m => !m.metadata?.theaterArchived).slice(-n);
    let text = seen.map(m => `〔${segmentLabel(m, userName)}〕${plain(m.content)}`).join('\n\n');
    if (text.length > TAIL_CHAR_LIMIT) text = `…${text.slice(text.length - TAIL_CHAR_LIMIT)}`;
    return text;
}

/** 寫前情的提示詞：照那位演員知道的寫 */
export function buildBridgeRecapPrompt(input: {
    title: string;
    premise?: string;
    actorName: string;
    userName: string;
    /** 他在場的段落（不含已歸檔的；事件盒另外給） */
    seen: Array<Pick<Message, 'role' | 'content'>>;
    /** 劇情的事件盒（舊正文壓成的摘要） */
    summaries?: string[];
    /** 現在不在場的其他人 */
    othersGone: string[];
}): { system: string; user: string } {
    const others = input.othersGone.length ? `「${input.othersGone.join('」「')}」` : '其他人';
    return {
        system: [
            `你在幫忙把一段多人劇情接到「${input.actorName}」和「${input.userName}」兩個人的單獨相處。`,
            `用第三人稱寫 3～6 句前情：這段劇情到目前為止發生了什麼（只寫「${input.actorName}」在場、知道的事）、兩人之間現在的狀態和氣氛、還沒說完或懸著的事，最後一句停在「${others}已經離開或不在，現在只剩他們兩個」的那一刻、他們在哪裡。`,
            '不評論、不分析、不寫接下來會發生什麼；不替任何人編沒發生過的話。直接輸出那幾句。',
        ].join('\n'),
        user: [
            `劇情：《${input.title}》${input.premise ? `\n前提：${input.premise}` : ''}`,
            input.summaries?.length ? `之前的事件盒：\n${input.summaries.join('\n')}` : '',
            `${input.actorName}在場的段落：`,
            input.seen.map(m => `${m.role === 'user' ? `〔${input.userName}〕` : '〔正文〕'}${plain(m.content)}`).join('\n\n') || '（還沒有段落）',
        ].filter(Boolean).join('\n\n'),
    };
}

export const clampRecap = (text: string): string => {
    const t = String(text || '').trim();
    return t.length > RECAP_CHAR_LIMIT ? t.slice(0, RECAP_CHAR_LIMIT) : t;
};

// ── 陪伴開場 ──

/**
 * 開場接著劇情那一刻：不是你走近、也不是 TA 來找你。
 * 內建感知把它當「任務」那段；自訂預設的開場指示也用它換掉原本的任務。
 */
export function buildBridgeOpeningTask(bridge: DateBridgeMeta, charName: string, userName: string): string {
    const uname = userName || '對方';
    return [
        `這場見面接著劇情《${bridge.title}》的那一刻：其他人已經離開或不在，現在只剩${charName}和${uname}兩個人，還在原本的地方（或剛一起走出來）。`,
        bridge.recap ? `前情：${bridge.recap}` : '',
        bridge.tail ? `剛才的最後幾段：\n${bridge.tail}` : '',
        `請用第三人稱接著寫：${charName}此刻的樣子、兩人之間的氣氛，可以有${charName}的動作或一句開口；不要重新安排見面、不要跳時間、不要重講前情，停在留給${uname}回應的地方。${uname}怎麼反應、說什麼，都不要替${uname}寫。`,
    ].filter(Boolean).join('\n');
}
