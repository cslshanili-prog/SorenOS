/**
 * 劇情裡的人可以來去（plans/story-cast-flow.md）。純邏輯。
 *
 * - 劇情現在不在場的演員記在 `StoryTheaterEntry.offstageIds`；每一段記 `metadata.theaterOnStage`（那一段在場的演員 id）。
 *   舊劇情、舊訊息沒有這兩個欄位＝全員在場。
 * - AI 用 `[[離席|名字]]`／`[[入場|名字]]` 讓人離開或回來（設定 `castAuto` 開著時）；那一段寫完才生效。
 * - 不在場的人不知道錯過的那幾段：`told`（預設）只知道別人告訴他的、`gist` 回來後大概知道。
 */

import type { Message, StoryTheaterEntry } from '../types';
import { matchPerson } from './personMatch';

export type StoryReturnKnowledge = 'told' | 'gist';

export interface CastActor { id: string; name: string; aliases?: unknown }

/** 劇情現在在場的演員 id（照 characterIds 的順序）；全被標成不在時當成全員在場 */
export const onStageIds = (entry: Pick<StoryTheaterEntry, 'characterIds' | 'offstageIds'>): string[] => {
    const off = new Set(entry.offstageIds || []);
    const on = entry.characterIds.filter(id => !off.has(id));
    return on.length > 0 ? on : [...entry.characterIds];
};

/** 這一段記的在場演員；沒記（舊訊息）回 undefined＝當時全員在場 */
export const messageOnStage = (message: Pick<Message, 'metadata'> | undefined): string[] | undefined => {
    const raw = message?.metadata?.theaterOnStage;
    return Array.isArray(raw) ? raw.filter((id: unknown): id is string => typeof id === 'string') : undefined;
};

export const returnKnowledgeOf = (entry: Pick<StoryTheaterEntry, 'returnKnowledge'>): StoryReturnKnowledge =>
    entry.returnKnowledge === 'gist' ? 'gist' : 'told';

/** AI 能不能自己讓人離席／到場（預設可以） */
export const castAutoOf = (entry: Pick<StoryTheaterEntry, 'castAuto'>): boolean => entry.castAuto !== false;

// ── 標籤 ──

const CAST_TAG_RE = /\[\[\s*(?:ACTION\s*[:：]\s*)?(離席|离席|退場|退场|離開|离开|EXIT|LEAVE|入場|入场|到場|到场|回來|回来|加入|ENTER|JOIN)\s*[|｜:：]\s*([^\[\]\n]+?)\s*\]\]/giu;
const EXIT_WORDS = new Set(['離席', '离席', '退場', '退场', '離開', '离开', 'EXIT', 'LEAVE']);

export interface CastTags {
    cleanedText: string;
    exits: string[];
    enters: string[];
}

/** 剝掉 `[[離席|名字]]`／`[[入場|名字]]`；名字可以用頓號、逗號接好幾個 */
export function extractCastTags(text: string): CastTags {
    const exits: string[] = [];
    const enters: string[] = [];
    if (!text || !/\[\[/.test(text)) return { cleanedText: text, exits, enters };
    let hit = false;
    const cleaned = text.replace(new RegExp(CAST_TAG_RE.source, CAST_TAG_RE.flags), (_m, word: string, names: string) => {
        hit = true;
        const list = names.split(/[、,，/]/).map(s => s.trim()).filter(Boolean);
        (EXIT_WORDS.has(word.toUpperCase()) || EXIT_WORDS.has(word) ? exits : enters).push(...list);
        return '';
    });
    if (!hit) return { cleanedText: text, exits, enters };
    return {
        cleanedText: cleaned.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
        exits,
        enters,
    };
}

export interface CastChange {
    /** 套用之後的在場 id */
    onStage: string[];
    /** 真的離開的 id */
    exits: string[];
    /** 真的回來的 id */
    enters: string[];
}

/**
 * 把標籤套到在場名單：名字只認這齣劇情的演員；離席的要原本在場、入場的要原本不在；
 * 最後一位在場的不能離開（同一段又離開又回來的，照寫的順序：先離後入）。
 */
export function applyCastTags(
    cast: CastActor[],
    currentOnStage: string[],
    tags: Pick<CastTags, 'exits' | 'enters'>,
): CastChange {
    const people = cast.map(c => ({ id: c.id, name: c.name, aliases: Array.isArray(c.aliases) ? c.aliases as string[] : undefined }));
    const resolve = (name: string) => matchPerson(name, people, { fuzzy: true, fuzzyMinLength: 2 })?.id;
    const on = new Set(currentOnStage);
    const exits: string[] = [];
    const enters: string[] = [];
    for (const name of tags.exits) {
        const id = resolve(name);
        if (!id || !on.has(id) || on.size <= 1) continue;
        on.delete(id);
        exits.push(id);
    }
    for (const name of tags.enters) {
        const id = resolve(name);
        if (!id || on.has(id)) continue;
        on.add(id);
        if (exits.includes(id)) exits.splice(exits.indexOf(id), 1);
        else enters.push(id);
    }
    return { onStage: cast.map(c => c.id).filter(id => on.has(id)), exits, enters };
}

/** 在場名單換算成 offstageIds（存回劇情） */
export const offstageFor = (cast: string[], onStage: string[]): string[] => {
    const on = new Set(onStage);
    return cast.filter(id => !on.has(id));
};

// ── 提示詞 ──

const namesOf = (ids: string[], names: Map<string, string>): string =>
    ids.map(id => names.get(id)).filter(Boolean).map(n => `「${n}」`).join('');

/**
 * 歷史裡在場名單變了的地方插的那一行（給 formatStoryHistoryText 用）；
 * 沒記錄、或跟上一段一樣就回空字串。全員在場時不寫「不在」。
 */
export function castMarkerFor(
    previous: string[] | undefined,
    current: string[] | undefined,
    cast: string[],
    names: Map<string, string>,
): string {
    if (!current) return '';
    const prevSet = previous ? new Set(previous) : new Set(cast);
    const same = current.length === prevSet.size && current.every(id => prevSet.has(id));
    if (same) return '';
    const off = cast.filter(id => !current.includes(id));
    return `〔這一段起在場的角色：${namesOf(current, names) || '（無）'}${off.length ? `；不在場：${namesOf(off, names)}` : ''}〕`;
}

/**
 * 現在在場的演員各自錯過了哪幾段（照訊息上記的 theaterOnStage）。
 * 回 { actorId: 錯過的訊息 }，沒錯過的不列。舊訊息沒記＝在場。
 */
export function missedSegments<M extends Pick<Message, 'id' | 'metadata' | 'role'>>(history: M[], actorIds: string[]): Map<string, M[]> {
    const out = new Map<string, M[]>();
    for (const id of actorIds) {
        const missed = history.filter(m => {
            const on = messageOnStage(m);
            return !!on && !on.includes(id);
        });
        if (missed.length) out.set(id, missed);
    }
    return out;
}

const snippet = (m: Pick<Message, 'content'>): string => {
    const t = String(m.content || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
    return t.length > 18 ? `${t.slice(0, 18)}…` : t;
};

/**
 * 這一輪給 AI 的「誰在場、誰不在、誰錯過什麼」。全員在場、也沒有人錯過任何一段時回空字串
 * （舊劇情、從沒有人離開過的劇情提示詞一字不差）。
 */
export function buildCastNote(input: {
    cast: CastActor[];
    onStage: string[];
    history: Array<Pick<Message, 'id' | 'metadata' | 'role' | 'content'>>;
    knowledge: StoryReturnKnowledge;
    /** 教 AI 用標籤（castAuto 開著） */
    teachTags: boolean;
}): string {
    const names = new Map(input.cast.map(c => [c.id, c.name]));
    const castIds = input.cast.map(c => c.id);
    const off = castIds.filter(id => !input.onStage.includes(id));
    const missed = missedSegments(input.history as Message[], input.onStage);
    const lines: string[] = [];
    if (off.length) {
        lines.push(`- 現在在場的角色：${namesOf(input.onStage, names)}。`);
        lines.push(`- 現在不在場：${namesOf(off, names)}。不要寫他們在現場說話、行動或聽到什麼；別人可以提到他們、打電話或傳訊息給他們。`);
    }
    for (const [id, segs] of missed) {
        const name = names.get(id);
        if (!name) continue;
        const range = segs.length === 1 ? `「${snippet(segs[0])}」那一段` : `「${snippet(segs[0])}」到「${snippet(segs[segs.length - 1])}」那 ${segs.length} 段`;
        lines.push(input.knowledge === 'gist'
            ? `- 「${name}」錯過了${range}：他回來後大概知道發生了什麼（被告知或察覺到），但不知道細節和私下說的話。`
            : `- 「${name}」錯過了${range}：那段發生的事和說過的話他不知道，除非故事裡有人告訴他、或他自己看得出來。`);
    }
    if (input.teachTags && castIds.length > 1) {
        lines.push('- 故事裡有角色離開現場（先走、去接電話、被叫走），在那一段的最後單獨一行寫 `[[離席|名字]]`；不在場的角色回來或到場，寫 `[[入場|名字]]`。沒有人走或來就不要寫。這兩個標籤不會顯示。');
    }
    if (!lines.length) return '';
    return ['### 在場的角色', ...lines].join('\n');
}

/** 手動換人的那一輪提醒一次（AI 自己寫的離席／入場那一段已經寫過了，不用） */
export function castChangeNote(previous: string[] | undefined, current: string[], names: Map<string, string>): string {
    if (!previous) return '';
    const left = previous.filter(id => !current.includes(id));
    const joined = current.filter(id => !previous.includes(id));
    if (!left.length && !joined.length) return '';
    const lines = ['### 角色在場有變動（只提醒這一次）'];
    if (left.length) lines.push(`- ${namesOf(left, names)}這一段起不在場：怎麼離開的照用戶這一段寫的，沒寫就自然帶過。`);
    if (joined.length) lines.push(`- ${namesOf(joined, names)}這一段起回到現場：怎麼回來的照用戶這一段寫的，沒寫就自然帶過。`);
    return lines.join('\n');
}

/** 最近一段記的在場演員（找不到回 undefined） */
export const lastRecordedOnStage = (messages: Array<Pick<Message, 'metadata'>>): string[] | undefined => {
    for (let i = messages.length - 1; i >= 0; i--) {
        const on = messageOnStage(messages[i]);
        if (on) return on;
    }
    return undefined;
};

/**
 * `gist`：這位演員從上次在場之後錯過的那幾段（緊接在最後面、連續的那一串）。
 * 給「回來時記一筆你不在的時候」用；沒錯過就是空陣列。
 */
export function trailingMissed<M extends Pick<Message, 'metadata'>>(history: M[], actorId: string): M[] {
    const out: M[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
        const on = messageOnStage(history[i]);
        if (!on || on.includes(actorId)) break;
        out.unshift(history[i]);
    }
    return out;
}

/** 「你不在的時候」那一筆的提示詞（交給同一組 API 寫兩三句） */
export function buildHearsayPrompt(actorName: string, missed: Array<Pick<Message, 'role' | 'content'>>): { system: string; user: string } {
    return {
        system: `用兩三句、第三人稱，寫出「${actorName}」回到現場後，大概知道的、他不在時發生的事：只寫看得出來或被告知的，不寫私下說的話和細節，不評論。直接輸出那兩三句。`,
        user: missed.map(m => `${m.role === 'user' ? '推進' : '正文'}：${String(m.content || '')}`).join('\n\n'),
    };
}

export const HEARSAY_PREFIX = '〔你不在的時候〕';

// ── AI 改了名單的那一段（metadata.theaterCastChange） ──

export interface CastChangeRecord {
    /** 這一段開始時在場的（＝那一段的 theaterOnStage） */
    before: string[];
    /** 套用標籤之後 */
    after: string[];
    exits: string[];
    enters: string[];
    /** 你按了撤回 */
    undone?: boolean;
}

export const castChangeOf = (message: Pick<Message, 'metadata'> | undefined): CastChangeRecord | undefined => {
    const raw = message?.metadata?.theaterCastChange;
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.after)) return undefined;
    const ids = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
    return { before: ids(raw.before), after: ids(raw.after), exits: ids(raw.exits), enters: ids(raw.enters), ...(raw.undone ? { undone: true } : {}) };
};

/** 這一段寫完之後的在場名單：AI 改過、沒撤回就是改過的，不然是這一段記的 */
export const rosterAfterMessage = (message: Pick<Message, 'metadata'>): string[] | undefined => {
    const change = castChangeOf(message);
    if (change && !change.undone) return change.after;
    return messageOnStage(message);
};

/** 最近一段寫完之後的名單（給「手動換人提醒一次」比） */
export const lastRosterAfter = (messages: Array<Pick<Message, 'metadata'>>): string[] | undefined => {
    for (let i = messages.length - 1; i >= 0; i--) {
        const on = rosterAfterMessage(messages[i]);
        if (on) return on;
    }
    return undefined;
};

/** 那一段底下那行小字 */
export function castChangeLabel(change: CastChangeRecord, names: Map<string, string>): string {
    const n = (ids: string[]) => ids.map(id => names.get(id)).filter(Boolean).join('、');
    return [change.exits.length ? `${n(change.exits)}離席了` : '', change.enters.length ? `${n(change.enters)}到場了` : '']
        .filter(Boolean).join('，');
}

/** 撤回：照現在的名單把那一段的離開放回來、到場拿掉（至少留一位） */
export function undoCastChange(cast: string[], currentOnStage: string[], change: CastChangeRecord): string[] {
    const on = new Set(currentOnStage);
    for (const id of change.enters) on.delete(id);
    for (const id of change.exits) on.add(id);
    const next = cast.filter(id => on.has(id));
    return next.length ? next : currentOnStage;
}
