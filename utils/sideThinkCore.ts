/**
 * 私下找人 2.0 · 聊完想一想的提示詞與解析（plans/side-messages-lively.md 2.3、第 3 批）：零依賴，worker 也用。
 *
 * 本機（utils/sideThink.ts、components/chat/sideThinkRun.ts）和雲端（worker/amsg/src/sideThinkFire.ts）
 * 用同一份：名單怎麼寫、提示詞怎麼寫、模型回的 JSON 怎麼讀、一串私訊傳到第幾手。
 * 本機的 utils/sideThink.ts 把這裡的東西原樣再匯出，呼叫的地方照舊從那裡拿。
 *
 * 往這裡加代碼前先確認：不 import 任何帶瀏覽器依賴的模塊（charIdentity、personMatch 都是零依賴）。
 */
import type { WorldTimeline } from '../types';
import { normalizeAliases } from './charIdentity';
import { matchPerson } from './personMatch';
// 下面三支跟 utils/timeBlockCore.ts 用的是同一組（worker 本來就帶著），只是純函式
import { coarseNowText } from './timeAwareness';
import { calendarFromCloud, formatCalendarText } from './worldCalendar';
import { nowInTimeZone } from './timezone';

// ─── 名單 ───

export interface SideTargets {
    /** aliases：別名也認得出來（plans/character-identity-fields.md 3.5）；身份卡的別名也帶 */
    personas: Array<{ key: string; name: string; aliases?: string[] }>;
    /** relation：說話的人跟 TA 的關係（關係清單的描述＞手機聯繫人的備註），給 AI 看為什麼可能想找 TA */
    chars: Array<{ id: string; name: string; aliases?: string[]; relation?: string }>;
}

/** 名單上的一個人：「陸薇寧」（又叫 Vivian、陸姐）。模型寫名字或別名都收 */
export const nameTag = (p: { name: string; aliases?: string[] }): string => {
    const aliases = normalizeAliases(p.aliases, p.name);
    return aliases.length ? `「${p.name}」（又叫 ${aliases.join('、')}）` : `「${p.name}」`;
};

/** 名單上的一個角色，帶關係：「老陳」〔大學室友〕 */
export const charTag = (c: { name: string; aliases?: string[]; relation?: string }): string =>
    `${nameTag(c)}${c.relation ? `〔${c.relation}〕` : ''}`;

/** DM 給誰：名單上名字對得上的那位 */
export function resolveDmTarget(targets: SideTargets, name: string): string | null {
    return matchPerson(name, targets.chars)?.id || null;
}

// ─── 標記：[[PRIVATE|名字: 內容]]、[[DM|名字: 內容]] ───

const PRIVATE_RE = /\[\[\s*PRIVATE\s*(?:[|｜]\s*([^:：\]\n]*?)\s*)?[:：]\s*([\s\S]*?)\]\]/g;
const DM_RE = /\[\[\s*(?:DM|私訊|私讯|私信)\s*[|｜]\s*([^:：\]\n]+?)\s*[:：]\s*([\s\S]*?)\]\]/gi;

export interface SideMessages {
    cleanedText: string;
    privates: Array<{ name?: string; content: string }>;
    dms: Array<{ to: string; content: string }>;
}

/** 兩種標記一律剝掉，內容空的不算 */
export function extractSideMessages(text: string): SideMessages {
    const privates: SideMessages['privates'] = [];
    const dms: SideMessages['dms'] = [];
    let out = text.replace(PRIVATE_RE, (_m, name?: string, content?: string) => {
        const c = (content || '').trim();
        if (c) privates.push({ ...(name?.trim() ? { name: name.trim() } : {}), content: c });
        return '';
    });
    out = out.replace(DM_RE, (_m, to?: string, content?: string) => {
        const c = (content || '').trim();
        if (to?.trim() && c) dms.push({ to: to.trim(), content: c });
        return '';
    });
    if (!privates.length && !dms.length && out === text) return { cleanedText: text, privates, dms };
    return { cleanedText: out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(), privates, dms };
}

// ─── 數字 ───

/** 帶這一段最後幾則 */
export const SIDE_THINK_HISTORY = 20;
/** 「最近私下找過誰」看幾天 */
export const SIDE_LOG_DAYS = 7;
/** 一次最多找幾個人、每個人最多連發幾則（2026-12-16 從 2 降到 1：Liora 測群聊，每個人都去找兩個人，一下子十幾段） */
export const SIDE_THINK_MAX_ACTIONS = 1;
export const SIDE_THINK_MAX_MESSAGES = 3;
/** 一則最多幾個字（防模型寫成一篇） */
const MESSAGE_MAX = 300;

/** 為什麼找（給上帝視角看、也給埋點） */
/**
 * 照人設開口（2026-12-13，Liora：內斂的角色私下找人時口氣突然很活潑、很八卦，出戲）。
 * 那串「會去找人的理由」是理由，不是要角色變成那種人；找不找、怎麼說都照人設。
 * 你的私聊、角色私聊（sideMessage.ts）和聊完想一想（本機與雲端）都放這一句。
 */
export const SIDE_IN_CHARACTER = '找不找、怎麼開口都照你的人設來，別 OOC：上面那些只是人會去找人的理由，不是要你變成那樣的人。內斂、話少、冷淡的人就算想說，也是一兩句、點到為止，或者乾脆憋著不說；本來就嘴碎、愛熱鬧的才會「誒誒我跟你說」連發一串。口氣、用詞、標點、表情符號都跟你平常說話一樣，不要因為是私下找人就突然變活潑、變八卦。';
/** 群聊導演模式那段（說的是「每位成員」） */
export const SIDE_IN_CHARACTER_GROUP = '找不找、怎麼開口都照那位成員的人設來，別 OOC：上面那些只是人會去找人的理由，不是要每個人都變成那樣。內斂、話少、冷淡的成員就算想說，也是一兩句、點到為止，或者乾脆不找；本來就嘴碎、愛熱鬧的才會連發一串。口氣、用詞、標點、表情符號都跟 TA 在群裡說話一樣，不要因為是私下找人就突然變活潑、變八卦。';

/**
 * 聊完想一想的門檻（第 11 節，2026-12-16）：沒事不找是常態。以前那段寫「心裡還掛著剛才的事，可能會去找誰」＋一長串理由，
 * 模型每次都找得到理由，連寒暄、報近況都私訊出去，一串傳滿三手。頻率交給「多常」滑桿，這裡只管值不值得。
 */
export const SIDE_THINK_BAR = '聊完之後，大部分時候就是聊完了——不會特地再去找誰，這是最常見、也最正常的結果。只有剛才的對話裡發生了一件**具體的事**，它跟某個人**直接有關**，而且你**放不下、非說不可**（例如：知道了會傷到 TA 的事、要當面對質的誤會、TA 必須馬上知道的消息、你真的擔心 TA），你才會去找那個人。寒暄、報告近況、分享心情、順口八卦、接著閒聊，都不值得特地私下找人。真的要去時，有衝突就對質、有麻煩就警告或告狀、擔心就確認，照你的個性決定怎麼說；會惹出麻煩也沒關係。';
/** 被私訊完想一想時多一句：聽來的事通常到此為止 */
export const SIDE_HEARSAY_BAR = (otherName: string) => `剛才那些是「${otherName}」私下跟你說的。聽完通常就到此為止；只有它跟另一個人直接有關、那個人非知道不可，你才會再去找人——而且不是把話原樣轉述一遍。`;

export const SIDE_WHY_TAGS = ['衝突', '戲劇', '分享', '疑惑', '擔心', '八卦', '告狀', '炫耀', '求助', '其他'] as const;
export type SideWhy = typeof SIDE_WHY_TAGS[number];

// ─── 一串私下找人 ───

/** 一串私下找人傳到第幾手（A 找 B＝1、B 再找 C＝2…），visited＝這串已經碰過的角色 id */
export interface SideChain {
    id: string;
    hop: number;
    visited: string[];
}
/**
 * 一串最多傳幾手（第 2 批，plans/side-messages-lively.md 2.4）。2026-12-16 從 3 降到 2（第 11 節）：
 * 最多「A 找 B、B 再告訴 C」，C 聽完不再往下傳。Liora：說最多三手，實際上每串都傳滿。
 */
export const SIDE_CHAIN_MAX_HOPS = 2;

/** from 私訊 to 這一手：接著 from 所在的那串（沒有就開新的一串，這是第 1 手） */
export function nextChain(prev: SideChain | null, fromId: string, toId: string, newId: () => string): SideChain {
    if (!prev) return { id: newId(), hop: 1, visited: [fromId, toId] };
    const visited = [...prev.visited];
    for (const id of [fromId, toId]) if (!visited.includes(id)) visited.push(id);
    return { id: prev.id, hop: prev.hop + 1, visited };
}

/** 這一手私訊完，被找的人還能不能接著想（再傳下一手） */
export const chainCanContinue = (chain: SideChain): boolean => chain.hop < SIDE_CHAIN_MAX_HOPS;

// ─── 一小時的總量（第 11 節，防失控） ───

/**
 * 全部角色加起來，一小時內私下找人最多幾次（私下找你一次、私訊一段算一次；當下順手的、聊完想的、雲端跑的都算）。
 * 這是防失控的硬擋，不是常態上限：正常的頻率碰不到它。
 */
export const SIDE_HOURLY_MAX = 6;
const HOUR = 60 * 60_000;

/**
 * 照紀錄算這一小時還能找幾次。紀錄是一則一筆（私下找你連發三則記三筆），
 * 同一個人找同一個人、一分鐘內的幾筆算同一次。
 */
export function sideActsLeftIn(log: Array<{ at: number; from?: string; kind?: string; toName?: string }>, now: number): number {
    return Math.max(0, SIDE_HOURLY_MAX - sideActsCountIn(log, now, HOUR));
}

/** 最近 windowMs 內私下找人幾次（算法同 sideActsLeftIn） */
export function sideActsCountIn(log: Array<{ at: number; from?: string; kind?: string; toName?: string }>, now: number, windowMs: number): number {
    const recent = log.filter(e => now - e.at < windowMs && e.at <= now).sort((a, b) => a.at - b.at);
    const lastOf = new Map<string, number>();
    let acts = 0;
    for (const e of recent) {
        const key = `${e.from || ''}|${e.kind || ''}|${e.toName || ''}`;
        const prev = lastOf.get(key);
        if (prev === undefined || e.at - prev > 60_000) acts += 1;
        lastOf.set(key, e.at);
    }
    return acts;
}

// ─── 最近私下找過誰 ───

export interface SideLogEntry {
    /** 誰找的 */
    from: string;
    kind: 'private' | 'dm';
    /** 找的是誰（名字） */
    toName: string;
    /** 說了什麼（開頭） */
    gist: string;
    at: number;
    /** 當下（回你的時候順手）還是聊完想的 */
    timing: 'now' | 'after';
}

/** 記進紀錄的開頭：壓成一行、最多 40 字 */
export const sideLogGist = (text: string): string => {
    const gist = text.replace(/\s+/g, ' ').trim();
    return gist.length > 40 ? `${gist.slice(0, 40)}…` : gist;
};

// ─── 提示詞 ───

const personaLine = (p: SideTargets['personas'][number]) => `  · ${nameTag(p)}`;
const charLine = (c: SideTargets['chars'][number]) => `  · ${charTag(c)}`;

/** 想一想時在哪個場合（提示詞開頭那句跟著換） */
export type SideThinkWhere =
    | { kind: 'chat' }
    | { kind: 'dm'; otherName: string; /** 這一串從誰傳過來（名字，最早的在前，不含自己） */ path?: string[] }
    | { kind: 'pair'; otherName: string }
    | { kind: 'group'; groupName: string };

export interface SideThinkPromptArgs {
    speakerName: string;
    /** chat：跟你聊的那張卡的名字；別的場合可以空 */
    userName: string;
    /** 沒給＝chat */
    where?: SideThinkWhere;
    /** 這一段最後幾則，已經寫成「名字：內容」 */
    history: string[];
    targets: SideTargets;
    allowPrivate: boolean;
    allowDm: boolean;
    /** 這一段回你的時候已經私下找過的人 */
    sent?: string[];
    recent?: SideLogEntry[];
    /** 你當初為什麼加 TA（陌生人／小號，沒有就空） */
    motive?: string;
    /** 現在幾點（給它對時間有感覺） */
    nowText?: string;
}

export function buildSideThinkPrompt(args: SideThinkPromptArgs): string {
    const { speakerName: me, userName } = args;
    const where: SideThinkWhere = args.where || { kind: 'chat' };
    const isChat = where.kind === 'chat';
    const lines: string[] = [];
    const nowText = args.nowText ? `現在是 ${args.nowText}。` : '';
    lines.push(`## 聊完了，想一想`);
    if (where.kind === 'chat') lines.push(`你（${me}）剛跟「${userName}」聊完一段，對話停下來了。${nowText}`);
    else if (where.kind === 'pair') lines.push(`你（${me}）剛跟「${where.otherName}」私下聊完一段。${nowText}`);
    else if (where.kind === 'group') lines.push(`你（${me}）剛在群「${where.groupName}」裡聊完一輪。${nowText}`);
    else {
        lines.push(`你（${me}）剛被「${where.otherName}」私訊，你們私下聊了幾句。${nowText}`);
        if (where.path && where.path.length > 1) lines.push(`這件事是一路傳過來的：${where.path.map(n => `「${n}」`).join(' → ')} → 你。`);
    }
    lines.push(SIDE_THINK_BAR);
    if (where.kind === 'dm') lines.push(SIDE_HEARSAY_BAR(where.otherName));
    lines.push(SIDE_IN_CHARACTER);
    lines.push('');
    lines.push(`### 剛才的對話（最後 ${args.history.length} 則）`);
    lines.push(args.history.length ? args.history.join('\n') : '（沒有）');
    if (args.motive?.trim()) {
        lines.push('');
        lines.push(args.motive.trim());
    }
    lines.push('');
    lines.push(`### 你可以找的人`);
    if (args.allowDm && args.targets.chars.length) {
        lines.push(`私訊別的角色（type: "dm"，TA 會真的回你，可能聊個幾句）：`);
        args.targets.chars.forEach(c => lines.push(charLine(c)));
    }
    if (args.allowPrivate && args.targets.personas.length) {
        lines.push(isChat
            ? `私下找「${userName}」以外、你認識的這幾個人（type: "private"，落在你跟 TA 的私聊裡；他們彼此是完全不同的人，別把剛才的事當成 TA 也知道）：`
            : `私下找你認識的這幾個人（type: "private"，落在你跟 TA 的私聊裡；他們彼此是完全不同的人，剛才的事 TA 不一定知道）：`);
        args.targets.personas.forEach(p => lines.push(personaLine(p)));
    }
    if (args.sent?.length) {
        lines.push('');
        lines.push(`${isChat ? `剛才回「${userName}」的時候` : '剛才說話的時候'}，你已經私下找過：${args.sent.map(n => `「${n}」`).join('、')}。同一件事別再找同一個人說一次。`);
    }
    if (args.recent?.length) {
        lines.push('');
        lines.push(`### 你最近私下找過的（7 天內）`);
        args.recent.forEach(e => lines.push(`- ${e.kind === 'dm' ? '私訊' : '私下找'}「${e.toName}」：${e.gist}`));
        lines.push(`別每次都找同一個人講同一件事；有新的事才再找。`);
    }
    lines.push('');
    lines.push(`### 回覆格式`);
    lines.push(`只回一個 JSON，不要別的字：`);
    lines.push('```json');
    lines.push(`{"thought": "你心裡怎麼想的（一兩句）", "actions": [{"type": "dm", "to": "名字", "why": "衝突", "messages": ["第一則", "第二則"]}]}`);
    lines.push('```');
    lines.push(`- actions 最多 ${SIDE_THINK_MAX_ACTIONS} 個；不找人就 "actions": []（大部分時候都是這樣）。`);
    lines.push(`- to 只能寫上面名單裡的名字。why 從這幾個挑一個：${SIDE_WHY_TAGS.join('、')}。thought 要寫出是剛才哪一件事讓你放不下。`);
    lines.push(`- messages 一到 ${SIDE_THINK_MAX_MESSAGES} 則，像真的在手機上傳訊息，用你平常說話的口吻和習慣：話多的人才連發，話少的一則就夠；不要寫動作描寫、不要寫成信。`);
    return lines.join('\n');
}

// ─── 解析 ───

export interface SideThinkAction {
    type: 'dm' | 'private';
    /** dm：角色 id；private：卡鍵 */
    target: string;
    /** 寫的名字（照名單） */
    toName: string;
    why: SideWhy;
    messages: string[];
}
export interface SideThinkResult {
    thought: string;
    actions: SideThinkAction[];
}

const cleanMessage = (s: unknown): string => {
    if (typeof s !== 'string') return '';
    const t = s.replace(/\[\[[^\]]*\]\]/g, '').trim();
    return t.length > MESSAGE_MAX ? t.slice(0, MESSAGE_MAX) : t;
};

/**
 * 讀模型回的那個 JSON 物件（寬鬆：少了 thought、why 寫錯都收）。名單外的人、resolvePrivate 擋掉的（拉黑中的線）、
 * 同一個人重複的都丟掉。整個看不懂回 null。從原文撈 JSON 是呼叫端的事（本機用 safeApi 的 extractJson，雲端用 looseJsonObject）。
 */
export function interpretSideThink(data: unknown, args: {
    targets: SideTargets;
    allowPrivate: boolean;
    allowDm: boolean;
    /** 寫的名字 → 卡鍵（認不出或不能落回 null） */
    resolvePrivate: (name: string) => string | null;
}): SideThinkResult | null {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const obj = data as Record<string, unknown>;
    const thought = typeof obj.thought === 'string' ? obj.thought.trim() : '';
    const list = Array.isArray(obj.actions) ? obj.actions : [];
    const actions: SideThinkAction[] = [];
    const seen = new Set<string>();
    for (const item of list) {
        if (actions.length >= SIDE_THINK_MAX_ACTIONS) break;
        if (!item || typeof item !== 'object') continue;
        const a = item as Record<string, unknown>;
        const type = a.type === 'private' ? 'private' : a.type === 'dm' ? 'dm' : null;
        const name = typeof a.to === 'string' ? a.to.replace(/[「」]/g, '').trim() : '';
        if (!type || !name) continue;
        const rawMessages = Array.isArray(a.messages) ? a.messages : typeof a.message === 'string' ? [a.message] : [];
        const messages = rawMessages.map(cleanMessage).filter(Boolean).slice(0, SIDE_THINK_MAX_MESSAGES);
        if (!messages.length) continue;
        let target: string | null = null;
        let toName = name;
        if (type === 'dm') {
            if (!args.allowDm) continue;
            target = resolveDmTarget(args.targets, name);
            toName = args.targets.chars.find(c => c.id === target)?.name || name;
        } else {
            if (!args.allowPrivate) continue;
            target = args.resolvePrivate(name);
            toName = args.targets.personas.find(p => p.key === target)?.name || name;
        }
        if (!target || seen.has(`${type}:${target}`)) continue;
        seen.add(`${type}:${target}`);
        const why = (SIDE_WHY_TAGS as readonly string[]).includes(String(a.why)) ? (a.why as SideWhy) : '其他';
        actions.push({ type, target, toName, why, messages });
    }
    if (!thought && !actions.length && !Array.isArray(obj.actions)) return null;
    return { thought, actions };
}

// ─── 群聊一輪結束：併成一次挑一位（plans/side-messages-lively.md 第 10 節） ───

/** 一位候選成員：名字、它認識的那個你、能找誰、最近私下找過誰 */
export interface GroupSideThinkMember {
    name: string;
    aliases?: string[];
    /** 這位認識的那個你（名字） */
    userName: string;
    targets: SideTargets;
    recent?: SideLogEntry[];
}

export interface GroupSideThinkPromptArgs {
    groupName: string;
    /** 群裡最後幾則，已經寫成「名字：內容」 */
    history: string[];
    members: GroupSideThinkMember[];
    /** 這一輪還能私下找你／私訊別的角色（擲中、當下還沒用掉） */
    allowPrivate: boolean;
    allowDm: boolean;
    nowText?: string;
}

/**
 * 群聊一輪結束後的想一想：開口過的成員放在同一個請求裡（各自的檔案在 system），挑最有理由的那一位去找人，也可以都不去。
 * 每一種（私下找你、私訊別的角色）最多一個，只有這一輪擲中、當下還沒用掉的那種才列。
 */
export function buildGroupSideThinkPrompt(args: GroupSideThinkPromptArgs): string {
    const lines: string[] = [];
    const nowText = args.nowText ? `現在是 ${args.nowText}。` : '';
    lines.push(`## 群聊完了，想一想`);
    lines.push(`群「${args.groupName}」剛聊完一輪。${nowText}`);
    lines.push(`下面是剛才說過話的成員。群聊完了，大部分時候大家就各忙各的，不會有誰特地再私下去找人——**誰都不去是最常見的結果**。`);
    lines.push(`只有剛才群裡發生了一件**具體的事**，它跟某個人**直接有關**，而且某位成員**放不下、非說不可**（例如：知道了會傷到誰的事、要私下對質的誤會、某人必須馬上知道的消息、真的擔心誰），才挑**那一位**去找那個人。寒暄、報告近況、分享心情、順口八卦、接著閒聊，都不值得特地私下找人。`);
    lines.push(`真的有人要去，照 TA 的個性、跟對方的關係決定怎麼說；會惹出麻煩也沒關係。`);
    lines.push(SIDE_IN_CHARACTER_GROUP);
    lines.push('');
    lines.push(`### 剛才群裡的對話（最後 ${args.history.length} 則）`);
    lines.push(args.history.length ? args.history.join('\n') : '（沒有）');
    lines.push('');
    lines.push(`### 每位成員可以找的人（只能找自己名單上的；剛才群裡的事，對方不一定知道）`);
    for (const m of args.members) {
        lines.push(`#### ${nameTag(m)}${m.userName ? `（TA 認識的你叫「${m.userName}」）` : ''}`);
        if (args.allowDm && m.targets.chars.length) {
            lines.push(`私訊別的角色（type: "dm"，對方會真的回、可能聊個幾句）：`);
            m.targets.chars.forEach(c => lines.push(charLine(c)));
        }
        if (args.allowPrivate && m.targets.personas.length) {
            lines.push(`私下找 TA 認識的這幾個人（type: "private"，落在 TA 跟那個人的私聊裡；這幾個人彼此是完全不同的人）：`);
            m.targets.personas.forEach(p => lines.push(personaLine(p)));
        }
        if (m.recent?.length) {
            lines.push(`TA 最近私下找過的（7 天內；別每次都找同一個人講同一件事）：`);
            m.recent.forEach(e => lines.push(`  - ${e.kind === 'dm' ? '私訊' : '私下找'}「${e.toName}」：${e.gist}`));
        }
    }
    const kinds = [args.allowDm ? '"dm"' : '', args.allowPrivate ? '"private"' : ''].filter(Boolean);
    lines.push('');
    lines.push(`### 回覆格式`);
    lines.push(`只回一個 JSON，不要別的字：`);
    lines.push('```json');
    lines.push(`{"who": "去找人的那位成員", "thought": "TA 心裡怎麼想的（一兩句）", "actions": [{"type": ${kinds[0] || '"dm"'}, "to": "名字", "why": "衝突", "messages": ["第一則"]}]}`);
    lines.push('```');
    lines.push(`- 沒有人要去：{"who": "", "thought": "", "actions": []}。`);
    lines.push(`- who 只能是上面列的成員，只能一位。actions 最多 ${SIDE_THINK_MAX_ACTIONS} 個，type 只能是 ${kinds.join('、')}；to 只能寫 who 那位自己名單上的名字。`);
    lines.push(`- why 從這幾個挑一個：${SIDE_WHY_TAGS.join('、')}。thought 要寫出是剛才哪一件事讓 TA 放不下。`);
    lines.push(`- messages 一到 ${SIDE_THINK_MAX_MESSAGES} 則，用 who 那位平常說話的口吻和習慣：話多的人才連發，話少的一則就夠；不要寫動作描寫、不要寫成信。`);
    return lines.join('\n');
}

/**
 * 讀群聊想一想回的 JSON：who 對到第幾位候選（名字、別名都收），再照那位的名單讀 actions（每一種最多一個）。
 * 沒有人要去回 { index: -1 }；整個看不懂回 null。
 */
export function interpretGroupSideThink(data: unknown, args: {
    members: Array<{ name: string; aliases?: string[]; targets: SideTargets }>;
    allowPrivate: boolean;
    allowDm: boolean;
    /** 第 index 位寫的名字 → 卡鍵（認不出或不能落回 null） */
    resolvePrivate: (index: number, name: string) => string | null;
}): { index: number; result: SideThinkResult } | null {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const obj = data as Record<string, unknown>;
    const who = typeof obj.who === 'string' ? obj.who.replace(/[「」]/g, '').trim() : '';
    const thought = typeof obj.thought === 'string' ? obj.thought.trim() : '';
    if (!who) {
        if (!('who' in obj) && !Array.isArray(obj.actions)) return null;
        return { index: -1, result: { thought, actions: [] } };
    }
    const list = args.members.map((m, i) => ({ id: String(i), name: m.name, aliases: m.aliases }));
    const hit = matchPerson(who, list);
    if (!hit) return { index: -1, result: { thought, actions: [] } };
    const index = Number(hit.id);
    const member = args.members[index];
    const read = interpretSideThink(obj, {
        targets: member.targets, allowPrivate: args.allowPrivate, allowDm: args.allowDm,
        resolvePrivate: name => args.resolvePrivate(index, name),
    });
    if (!read) return { index, result: { thought, actions: [] } };
    const actions: SideThinkAction[] = [];
    for (const a of read.actions) if (!actions.some(x => x.type === a.type)) actions.push(a);
    return { index, result: { thought: read.thought, actions } };
}

/** 雲端用的「寫的名字 → 卡鍵」：只認名單上的（名單在本機組的時候已經扣掉拉黑中的線） */
export const resolvePrivateInList = (targets: SideTargets, name: string): string | null =>
    matchPerson(name, targets.personas)?.key || null;

/** 想一想提示詞裡的「現在是…」（角色那邊的時區；本機和雲端同一份寫法） */
export function sideNowText(nowMs: number, tz: string | undefined): string | undefined {
    try {
        return new Date(nowMs).toLocaleString('zh-TW', { timeZone: tz || undefined, month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch {
        return undefined;
    }
}

/** 想一想那句「現在是…」要照的東西：時間感知那檔、角色那邊的時區、架空曆法 */
export interface SideNowSpec {
    level: 'precise' | 'coarse' | 'none';
    tz?: string;
    timeline?: WorldTimeline;
    /** 年份寫法（雲端名片另外帶，見 utils/worldCalendar.ts 的 cloudCalendarFields） */
    era?: { label: string; start: number };
}

/**
 * 照時間感知三檔寫「現在是…」（2026-12-24，Liora：「好，照私聊的時間改吧」）：
 * nowMs 是要說的那一刻（有時鐘就是故事裡的時刻）。不知道＝不寫（undefined）；粗略＝只有日期和早中晚；
 * 精確又沒有架空曆法時跟 sideNowText 一字不差，有架空曆法照那個世界的寫法。spec 是 null＝不寫。
 */
export function sideNowTextFor(spec: SideNowSpec | null | undefined, nowMs: number): string | undefined {
    if (!spec || spec.level === 'none') return undefined;
    const timeline = calendarFromCloud(spec.timeline, spec.era);
    try {
        if (spec.level === 'coarse') return coarseNowText(nowMs, spec.tz, timeline, nowInTimeZone(spec.tz, new Date(nowMs)).getHours());
        if (timeline) return formatCalendarText(nowMs, spec.tz, timeline);
    } catch {
        return undefined;
    }
    return sideNowText(nowMs, spec.tz);
}
