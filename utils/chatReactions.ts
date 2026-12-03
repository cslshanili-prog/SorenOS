/**
 * 私聊訊息的表情回應（plans/chat-reactions.md）。
 *
 * 存在訊息的 `metadata.reactions`：一則訊息每一方最多一個表情
 *   - `user`：你對角色那則按的
 *   - `char`：角色對你那則按的（第 2 批，`[[REACT|❤️]]`）
 * 同一個再按一次就收回、按別的就換掉。
 *
 * 歷史裡寫成一行 `[反應：Liora 對這則按了 ❤️]` 接在那則後面；沒有回應時一字不差。
 * 這行會出現在角色自己的訊息裡，模型偶爾會照抄，所以回覆後處理要用 `stripLeakedReactionNotes` 剝掉。
 *
 * 零依賴（worker 只用 utils/reactTagParse.ts 那條正則）。
 */

import { splitReactTags } from './reactTagParse';

export type ReactionSide = 'user' | 'char';

export interface ReactionMark {
    emoji: string;
    /** 按下去的時間（ms） */
    at: number;
}

export interface MessageReactions {
    user?: ReactionMark;
    char?: ReactionMark;
}

/** 長按選單上預設那一排 */
export const DEFAULT_REACTIONS = ['❤️', '😂', '😮', '😢', '😡', '👍', '🔥'] as const;

/** ＋ 打開的挑選頁裡分好的幾組（自己輸入的也收） */
export const REACTION_PICKER_GROUPS: { label: string; emojis: string[] }[] = [
    { label: '心情', emojis: ['😊', '🥰', '😍', '🥹', '😭', '🤣', '😆', '🙂', '😌', '😏', '🙃', '😳', '🥺', '😤', '😱', '🤯', '😴', '🤔', '🫠', '😇', '🤭', '😬', '🙄', '😶'] },
    { label: '手勢', emojis: ['👍', '👎', '👏', '🙌', '🤝', '🙏', '👌', '✌️', '🤞', '🫶', '💪', '👀', '🫡', '🤗', '🫂', '👋'] },
    { label: '愛心', emojis: ['❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💕', '💞', '💗', '💖', '💘', '💔', '❤️‍🔥'] },
    { label: '其他', emojis: ['🔥', '✨', '⭐', '🌟', '💯', '🎉', '🎊', '💐', '🌹', '🌸', '🍀', '☕', '🍰', '🎂', '🎁', '💤', '💢', '💦', '❓', '❗', '✅', '❌', '🆗', '👻', '🐱', '🐶', '🐰', '🐻', '🌙', '☀️', '🌧️', '⚡'] },
];

const MAX_EMOJI_CHARS = 16;

/** 去掉前後空白；不是一個表情（或一個字）就回空字串 */
export function normalizeReactionEmoji(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    const s = raw.trim();
    if (!s || s.length > MAX_EMOJI_CHARS) return '';
    const graphemes = splitGraphemes(s);
    if (graphemes.length !== 1) return '';
    return graphemes[0];
}

/** 一則訊息現在的回應（沒有就 null），壞資料丟掉 */
export function reactionsOf(m: { metadata?: any } | null | undefined): MessageReactions | null {
    const raw = m?.metadata?.reactions;
    if (!raw || typeof raw !== 'object') return null;
    const out: MessageReactions = {};
    for (const side of ['user', 'char'] as const) {
        const mark = raw[side];
        const emoji = normalizeReactionEmoji(mark?.emoji);
        if (emoji) out[side] = { emoji, at: typeof mark?.at === 'number' ? mark.at : 0 };
    }
    return out.user || out.char ? out : null;
}

/**
 * 按一下：同一個收回、別的換掉。回傳新的 reactions（兩邊都沒了就 undefined）。
 */
export function toggleReaction(
    prev: MessageReactions | null | undefined,
    side: ReactionSide,
    emoji: string,
    now: number = Date.now(),
): MessageReactions | undefined {
    const e = normalizeReactionEmoji(emoji);
    const next: MessageReactions = { ...(prev || {}) };
    if (!e || next[side]?.emoji === e) delete next[side];
    else next[side] = { emoji: e, at: now };
    return next.user || next.char ? next : undefined;
}

/** 直接設成某個表情（角色的 `[[REACT|…]]` 用：同一個不收回）；空字串＝拿掉 */
export function setReaction(
    prev: MessageReactions | null | undefined,
    side: ReactionSide,
    emoji: string,
    now: number = Date.now(),
): MessageReactions | undefined {
    const e = normalizeReactionEmoji(emoji);
    const next: MessageReactions = { ...(prev || {}) };
    if (!e) delete next[side];
    else if (next[side]?.emoji !== e) next[side] = { emoji: e, at: now };
    return next.user || next.char ? next : undefined;
}

/** 把新的 reactions 放回 metadata（沒有就把欄位整個拿掉） */
export function withReactions<T extends Record<string, any>>(metadata: T | null | undefined, reactions: MessageReactions | undefined): T {
    const next: any = { ...(metadata || {}) };
    if (reactions) next.reactions = reactions;
    else delete next.reactions;
    return next;
}

/**
 * 歷史裡接在那則後面的那一行（沒有回應時回空字串，呼叫端什麼都不加）。
 *   - 你按在角色那則：`[反應：Liora 對這則按了 ❤️]`
 *   - 角色按在你那則：`[反應：你對這則按了 ❤️]`
 */
export function reactionHistoryNote(m: { role?: string; metadata?: any }, userName: string): string {
    const r = reactionsOf(m);
    if (!r) return '';
    const who = (userName || '').trim() || '對方';
    const lines: string[] = [];
    if (r.user) lines.push(`[反應：${who}對這則按了 ${r.user.emoji}]`);
    if (r.char) lines.push(`[反應：你對這則按了 ${r.char.emoji}]`);
    return lines.join('\n');
}

/** 接到歷史內容後面（字串才接；沒有回應原樣回去） */
export function appendReactionNote<C>(content: C, note: string): C {
    if (!note || typeof content !== 'string') return content;
    return `${content}\n${note}` as unknown as C;
}

/** 模型照抄歷史裡那行時剝掉 */
export function stripLeakedReactionNotes(text: string): string {
    if (!text || !text.includes('反應')) return text;
    return text.replace(/[ \t]*\[\s*反應\s*[:：][^\[\]\n]{0,60}\][ \t]*\n?/g, '');
}

// ── 角色按你的訊息（第 2 批，`[[REACT|❤️]]`） ──

/** 一輪最多認幾個（同一則只算最後一個） */
export const MAX_REACTS_PER_TURN = 3;

export interface ReactDirective {
    emoji: string;
    /** 指定那則的開頭；沒有＝最近那則 */
    quote?: string;
}

/** 剝掉 REACT 標籤；表情不合格的丟掉，最多留 MAX_REACTS_PER_TURN 個 */
export function extractReactTags(text: string): { cleanedText: string; reacts: ReactDirective[] } {
    const { cleanedText, tags } = splitReactTags(text);
    const reacts: ReactDirective[] = [];
    for (const t of tags) {
        const emoji = normalizeReactionEmoji(t.emoji);
        if (!emoji) continue;
        reacts.push(t.quote ? { emoji, quote: t.quote } : { emoji });
    }
    return { cleanedText, reacts: reacts.slice(-MAX_REACTS_PER_TURN) };
}

interface ReactableMessage { id: number; role?: string; type?: string; content?: unknown }

/** 雙語存法、翻譯標籤剝掉，留可以拿來比對的字 */
const comparable = (s: string): string[] => {
    const out: string[] = [];
    const push = (x?: string) => { const t = (x || '').replace(/<\/?翻[译譯]>|<\/?原文>|<\/?[译譯]文>/g, '').replace(/\s+/g, ' ').trim(); if (t) out.push(t); };
    if (/%%BILINGUAL%%/i.test(s)) s.split(/%%BILINGUAL%%/i).forEach(push);
    else push(s);
    return out;
};

/**
 * 找要按的那則：只找你（role user）的文字類訊息；有 quote 先從最近往回找開頭／內容對得上的，
 * 對不上（或沒寫）就按最近那則。回傳訊息 id，沒有可以按的就 null。
 */
export function pickReactTarget(messages: ReactableMessage[], quote?: string): number | null {
    const users = messages.filter(m => m && m.role === 'user' && typeof m.id === 'number');
    if (!users.length) return null;
    const q = (quote || '').replace(/(?:[…⋯]+|\.{3,})$/, '').replace(/\s+/g, ' ').trim();
    if (q) {
        const short = q.length > 10 ? q.slice(0, 10) : '';
        for (let i = users.length - 1; i >= 0; i--) {
            const c = users[i].content;
            if (typeof c !== 'string') continue;
            const texts = comparable(c);
            if (texts.some(t => t.startsWith(q) || t.includes(q) || (short && t.includes(short)))) return users[i].id;
        }
    }
    return users[users.length - 1].id;
}

/**
 * 這一輪要寫的：每則留最後一個表情。回傳 [訊息 id, 表情, 有沒有指定那則]。
 */
export function planCharReactions(messages: ReactableMessage[], reacts: ReactDirective[]): { id: number; emoji: string; pointed: boolean }[] {
    const byId = new Map<number, { id: number; emoji: string; pointed: boolean }>();
    for (const r of reacts) {
        const id = pickReactTarget(messages, r.quote);
        if (id === null) continue;
        byId.delete(id);
        byId.set(id, { id, emoji: r.emoji, pointed: !!r.quote });
    }
    return [...byId.values()];
}

// ── 最近用過（挑選頁最上面那排，存在這台裝置） ──

export const RECENT_REACTIONS_KEY = 'soren_reaction_recent_v1';
export const RECENT_REACTIONS_MAX = 12;

export function pushRecent(list: string[], emoji: string, max: number = RECENT_REACTIONS_MAX): string[] {
    const e = normalizeReactionEmoji(emoji);
    if (!e) return list;
    return [e, ...list.filter(x => x !== e)].slice(0, max);
}

export function loadRecentReactions(): string[] {
    try {
        const raw = localStorage.getItem(RECENT_REACTIONS_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.map(normalizeReactionEmoji).filter(Boolean).slice(0, RECENT_REACTIONS_MAX) : [];
    } catch {
        return [];
    }
}

export function rememberRecentReaction(emoji: string): string[] {
    const next = pushRecent(loadRecentReactions(), emoji);
    try { localStorage.setItem(RECENT_REACTIONS_KEY, JSON.stringify(next)); } catch { /* 私密模式之類，存不了就算了 */ }
    return next;
}

// ── 內部 ──

function splitGraphemes(s: string): string[] {
    const Seg = (Intl as any)?.Segmenter;
    if (typeof Seg === 'function') {
        try {
            return Array.from(new Seg(undefined, { granularity: 'grapheme' }).segment(s), (x: any) => x.segment as string);
        } catch { /* 往下退 */ }
    }
    // 沒有 Segmenter：把 ZWJ、變體選擇符、膚色、國旗配對黏起來的粗略版
    const cps = Array.from(s);
    const out: string[] = [];
    for (let i = 0; i < cps.length; i++) {
        const c = cps[i];
        const prev = out.length ? out[out.length - 1] : '';
        const glue = /[‍️⃣]|[\u{1F3FB}-\u{1F3FF}]|[\u{E0020}-\u{E007F}]/u.test(c) || (prev.endsWith('‍'));
        const flagPair = /[\u{1F1E6}-\u{1F1FF}]/u.test(c) && /^[\u{1F1E6}-\u{1F1FF}]$/u.test(prev);
        if (out.length && (glue || flagPair)) out[out.length - 1] += c;
        else out.push(c);
    }
    return out;
}
