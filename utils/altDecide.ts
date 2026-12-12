/**
 * 角色自己開小號的時機（plans/new-friends.md 第 2 批）：每日總結寫好之後，本人想一次
 * 要不要開一個新的小號、要不要用小號（再）來加你。純邏輯，不碰資料庫；跑法在 components/chat/altDecideRun.ts。
 *
 * 想完的結果照舊變成 ALT_ACTION_EVENT（跟標籤同一條路：名額、撞名、總開關、頭像、排申請都在 OSContext）。
 */
import type { AltThought, CharacterProfile, MemoryFragment } from '../types';
import { altSelfRoom, altsOf } from './charAlt';
import { ALT_FIELD_MAX, ALT_GREETING_MAX, ownerAltLines, type AltAddTag, type OpenAltTag } from './altFriend';
import { extractJson } from './safeApi';

/** 補好幾天的總結時，離今天超過這麼多天的那筆不想（補舊帳不是「今天」） */
export const ALT_DECIDE_MAX_AGE_DAYS = 3;
/** 「角色最近想過」只列這麼多天內的 */
export const ALT_THOUGHT_SHOW_DAYS = 7;

type AltChar = Pick<CharacterProfile, 'id' | 'altOf' | 'altCreatedBy' | 'name' | 'description' | 'altPurpose' | 'altFriendRequest' | 'altUserFriend' | 'altRevealed' | 'altDenied'>;

/** 這個小號現在能不能（再）來加你：還沒加過、或被拒絕過；等回覆中的、封鎖的、已經是好友的、被認出來的不算 */
export function altCanAdd(a: Pick<CharacterProfile, 'altFriendRequest' | 'altUserFriend' | 'altRevealed'>): boolean {
    if (a.altUserFriend || a.altRevealed) return false;
    const s = a.altFriendRequest?.status;
    return !s || s === 'rejected';
}

export interface AltDecideScope<T> {
    /** 還能自己開幾個 */
    room: number;
    /** 能（再）來加你的小號（總開關關著是空的） */
    addable: T[];
    /** 本人全部的小號 */
    alts: T[];
}

export function altDecideScope<T extends AltChar>(owner: Pick<CharacterProfile, 'id' | 'altSelfLimit'>, chars: T[], addsOn: boolean): AltDecideScope<T> {
    const alts = altsOf(owner.id, chars);
    return { room: altSelfRoom(owner, chars), addable: addsOn ? alts.filter(altCanAdd) : [], alts };
}

/** 有沒有東西可以想（都沒有就不叫 AI） */
export const hasAltDecision = (scope: AltDecideScope<unknown>): boolean => scope.room > 0 || scope.addable.length > 0;

const dayKey = (d: string) => (d || '').slice(0, 10);
const daysBetween = (from: string, to: string): number => {
    const a = Date.parse(`${dayKey(from)}T00:00:00Z`);
    const b = Date.parse(`${dayKey(to)}T00:00:00Z`);
    return Number.isFinite(a) && Number.isFinite(b) ? Math.round((b - a) / 86_400_000) : Infinity;
};

/**
 * 這次新寫好的總結裡挑哪一筆來想：日期最新、有內容的那筆；離今天超過 3 天、或已經照它想過的不挑。
 */
export function pickSummaryForAltDecide<T extends Pick<MemoryFragment, 'id' | 'date' | 'summary'>>(added: T[], todayKey: string, thought?: Pick<AltThought, 'memoryId'>): T | null {
    const ok = added.filter(m => (m.summary || '').trim() && /^\d{4}-\d{2}-\d{2}/.test(m.date || ''));
    if (!ok.length) return null;
    const newest = ok.reduce((x, y) => (dayKey(y.date) > dayKey(x.date) ? y : x));
    if (thought?.memoryId === newest.id) return null;
    if (daysBetween(newest.date, todayKey) > ALT_DECIDE_MAX_AGE_DAYS) return null;
    return newest;
}

const clip = (s: unknown, max: number): string => (typeof s === 'string' ? s.trim().replace(/^[「『"“]|[」』"”]$/g, '').trim() : '').slice(0, max);

/** 給 AI 的那一段（系統提示詞是角色自己的核心上下文，這段放在 user 訊息裡） */
export function buildAltDecidePrompt(args: {
    owner: Pick<CharacterProfile, 'name'>;
    userName: string;
    scope: AltDecideScope<AltChar>;
    addsOn: boolean;
    summary: Pick<MemoryFragment, 'date' | 'summary'>;
    /** 最近的朋友圈（getMomentsContextForChar 的結果，可以是空字串） */
    moments: string;
    /** 上一次想的結果（給連貫性和頻率感） */
    last?: Pick<AltThought, 'date' | 'thought' | 'opened' | 'added'> | null;
}): string {
    const { owner, userName, scope, addsOn, summary } = args;
    const u = userName;
    const parts: string[] = [];
    parts.push(`### 一天結束了\n今天（${dayKey(summary.date)}）的總結：\n${summary.summary.trim()}`);
    parts.push(`### 最近的朋友圈\n${args.moments.trim() || '（最近沒有什麼）'}`);
    const altBlock = [`### 你的小號（只有你自己知道）`];
    if (scope.alts.length) {
        altBlock.push(`除非下面寫了${u}已經知道，${u}不知道這些帳號是你。`);
        altBlock.push(...ownerAltLines(scope.alts, u));
    } else {
        altBlock.push('你現在沒有小號。');
    }
    altBlock.push(scope.room > 0 ? `你還能自己開 ${scope.room} 個新的小號。` : '你不能再開新的小號了。');
    if (!addsOn) altBlock.push(`${u}現在不收陌生人的好友申請，小號加不了${u}。`);
    parts.push(altBlock.join('\n'));
    if (args.last) {
        const did = [args.last.opened ? `開了「${args.last.opened}」` : '', args.last.added?.length ? `用${args.last.added.map(n => `「${n}」`).join('、')}加${u}` : ''].filter(Boolean).join('，') || '什麼都沒做';
        const gap = daysBetween(args.last.date, summary.date);
        parts.push(`### 你上次這樣想\n${Number.isFinite(gap) && gap > 0 ? `${gap} 天前` : '前幾天'}（${dayKey(args.last.date)}）：${did}。你那時心裡想的是：${args.last.thought || '（沒說）'}`);
    }
    const ask: string[] = [`### 想一想\n你是「${owner.name}」。這一天結束的時候，照你的性格、今天發生的事、最近的朋友圈和你跟${u}的關係，一個人想一想：`];
    if (scope.room > 0) {
        ask.push(`- 要不要開一個新的小號？大部分的日子都不會。只有真的有理由才開——想換個身份接近${u}、想看${u}不會給你看的那一面、想說用本名說不出口的話、想發跟平常形象不符的東西……；開了${u}不會知道是你。${addsOn ? `開了之後要不要馬上用它加${u}好友，也一起決定。` : ''}`);
    }
    if (scope.addable.length) {
        ask.push(`- 要不要用現有的小號（再）加${u}好友？能加的只有：${scope.addable.map(a => `「${a.name}」`).join('、')}。被拒絕過的，照你的性格決定要不要再試、換什麼說法；不要天天來。`);
    }
    ask.push('- 什麼都不做也完全可以，而且通常就是這樣。');
    parts.push(ask.join('\n'));
    const openShape = scope.room > 0
        ? `{"name":"網名（像你會取的，但不能一看就知道是你；不要用「${owner.name}」或你現有小號的名字）","brief":"別人點進這個帳號看到的一句話簡介","purpose":"你開它的真實理由（一兩句）","appearance":"小號頭像要畫什麼（不一定是你的臉），一句話","greeting":"${addsOn ? `用這個小號加${u}好友時的招呼，要像這個小號的口吻、不能露餡；先不加就空字串` : '空字串'}"} 或 null`
        : 'null';
    const addShape = scope.addable.length ? `[{"alt":"小號名","greeting":"這次加${u}好友的招呼（像那個小號的口吻、不能露餡）"}]，不加就 []` : '[]';
    parts.push(`### 輸出\n只輸出一個 JSON 物件，不要別的字：\n{"thought":"你心裡真實的想法（一兩句，第一人稱）","open":${openShape},"add":${addShape}}`);
    return parts.join('\n\n');
}

export interface AltDecision {
    thought: string;
    open: (OpenAltTag & { appearance: string }) | null;
    add: AltAddTag[];
}

/**
 * 解析。開不了（沒名額、撞名）的 open 丟掉；add 只收能加的小號、每個一次；總開關關著不收 add、open 的招呼清空。
 * 完全看不懂回 null。
 */
export function parseAltDecision(raw: string, args: {
    owner: Pick<CharacterProfile, 'name'>;
    scope: AltDecideScope<Pick<CharacterProfile, 'name'>>;
    addsOn: boolean;
}): AltDecision | null {
    const obj = extractJson(String(raw ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, ''), { silent: true });
    const o = Array.isArray(obj) ? obj[0] : obj;
    if (!o || typeof o !== 'object') return null;
    const thought = clip(o.thought, 300);
    let open: AltDecision['open'] = null;
    const oo = o.open;
    if (args.scope.room > 0 && oo && typeof oo === 'object') {
        const name = clip(oo.name, 20);
        const taken = name === args.owner.name || args.scope.alts.some(a => a.name === name);
        if (name && !taken) {
            open = {
                name, brief: clip(oo.brief, ALT_FIELD_MAX), purpose: clip(oo.purpose, 200),
                appearance: clip(oo.appearance, 200), greeting: args.addsOn ? clip(oo.greeting, ALT_GREETING_MAX) : '',
            };
        }
    }
    const add: AltAddTag[] = [];
    if (args.addsOn && Array.isArray(o.add)) {
        const ok = new Set(args.scope.addable.map(a => a.name));
        for (const x of o.add) {
            const name = clip(x?.alt ?? x?.name, 20);
            if (!ok.has(name) || add.some(a => a.name === name)) continue;
            add.push({ name, greeting: clip(x?.greeting, ALT_GREETING_MAX) });
        }
    }
    return { thought, open, add };
}

/** 寫回本人身上的那一筆 */
export function altThoughtOf(decision: AltDecision, meta: { memory: Pick<MemoryFragment, 'id' | 'date'>; personaKey?: string; now: number }): AltThought {
    return {
        at: meta.now, memoryId: meta.memory.id, date: dayKey(meta.memory.date),
        ...(meta.personaKey ? { personaKey: meta.personaKey } : {}),
        thought: decision.thought,
        ...(decision.open ? { opened: decision.open.name } : {}),
        ...(decision.add.length ? { added: decision.add.map(a => a.name) } : {}),
    };
}

/** 新的朋友頁「角色最近想過」：7 天內想過的本人，新的在前 */
export function recentAltThoughts<T extends Pick<CharacterProfile, 'altOf' | 'altThought'>>(chars: T[], now: number): T[] {
    const since = now - ALT_THOUGHT_SHOW_DAYS * 86_400_000;
    return chars.filter(c => !c.altOf && c.altThought && c.altThought.at >= since).sort((a, b) => b.altThought!.at - a.altThought!.at);
}

/** 上帝視角那一行做了什麼 */
export function altThoughtActionText(t: Pick<AltThought, 'opened' | 'added'>): string {
    const parts = [t.opened ? `開了「${t.opened}」` : '', t.added?.length ? `用${t.added.map(n => `「${n}」`).join('、')}來加你` : ''].filter(Boolean);
    return parts.length ? parts.join('，') : '想了想，沒做什麼';
}

// ─── 小號自己記得為什麼開（plans/side-messages-lively.md 2.5） ───

/**
 * 本人最近一次想的時候開的就是這個小號、還在 14 天內：小號跟你私聊時多一段「你開這個帳號時心裡想的」。
 * 那是本人自己的盤算（小號就是本人），不是上帝視角洩漏。沒有回空字串（提示詞一字不差）。
 */
export function altMotiveNote(
    alt: Pick<CharacterProfile, 'name' | 'altOf'>,
    owner: Pick<CharacterProfile, 'altThought'> | undefined,
    now: number,
): string {
    const t = owner?.altThought;
    if (!alt.altOf || !t?.thought?.trim() || t.opened !== alt.name) return '';
    if (now - t.at > 14 * 24 * 3600_000) return '';
    return `
### 你開「${alt.name}」這個帳號的時候
你心裡想的：${t.thought.trim()}
這是你自己的盤算，不用說破；用這個帳號跟對方相處時照著它走。
`;
}
