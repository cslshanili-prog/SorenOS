/**
 * 私下找人 2.0 · 聊完想一想（plans/side-messages-lively.md 2.3、2.4）：純邏輯。
 *
 * 你的私聊停下來（最後一則之後 3 分鐘沒新訊息，或你離開那個聊天頁 30 秒），而這一段裡角色回過你，
 * 就單獨花一次請求讓它想：這段聊完，要不要去找誰（私訊別的角色、私下找你別的身份）。
 * 第 2 批：角色私聊聊完一輪、群聊一輪結束也照這樣想；被私訊的人聊完馬上想（一串最多傳 3 手）。
 * 一段只想一次。跑法在 components/chat/sideThinkRun.ts，送出去照舊走 utils/sideMessageRun.ts。
 *
 * 這裡放：時機判斷、這一段的登記（localStorage）、最近私下找過誰的紀錄、提示詞、解析。
 */
import type { CharacterProfile } from '../types';
import { extractJson } from './safeApi';
import { charTag, nameTag, resolveDmTarget, resolvePrivateTarget, type SideTargets } from './sideMessage';

/** 停多久算聊完 */
export const SIDE_THINK_IDLE_MS = 3 * 60_000;
/** 你離開聊天頁之後，停多久就想 */
export const SIDE_THINK_LEAVE_IDLE_MS = 30_000;
/** 帶這一段最後幾則 */
export const SIDE_THINK_HISTORY = 20;
/** 「最近私下找過誰」看幾天 */
export const SIDE_LOG_DAYS = 7;
/** 一次最多找幾個人、每個人最多連發幾則 */
export const SIDE_THINK_MAX_ACTIONS = 2;
export const SIDE_THINK_MAX_MESSAGES = 3;
/** 一則最多幾個字（防模型寫成一篇） */
const MESSAGE_MAX = 300;

/** 為什麼找（給上帝視角看、也給埋點） */
export const SIDE_WHY_TAGS = ['衝突', '戲劇', '分享', '疑惑', '擔心', '八卦', '告狀', '炫耀', '求助', '其他'] as const;
export type SideWhy = typeof SIDE_WHY_TAGS[number];

const DAY = 24 * 3600_000;

// ─── 這一段的登記 ───

/** 一串私下找人傳到第幾手（A 找 B＝1、B 再找 C＝2…），visited＝這串已經碰過的角色 id */
export interface SideChain {
    id: string;
    hop: number;
    visited: string[];
}
/** 一串最多傳幾手（第 2 批，plans/side-messages-lively.md 2.4） */
export const SIDE_CHAIN_MAX_HOPS = 3;

/**
 * 在哪裡聊完的（第 2 批）：
 * - chat：跟你私聊（舊資料沒有 scene 就是這個）
 * - dm：剛被別的角色私訊、聊了幾句（一串裡的下一手；聊完馬上想）
 * - pair：角色私聊聊完一輪（你按「讓他們聊一輪」、或查手機）
 * - group：群聊一輪結束
 */
export type SideThinkScene =
    | { kind: 'chat' }
    | { kind: 'dm'; pairId: string; otherId: string; chain: SideChain }
    | { kind: 'pair'; pairId: string; otherId: string }
    | { kind: 'group'; groupId: string };

/** 一位角色在一個場合的這一段 */
export interface SideThinkLine {
    charId: string;
    /** 跟你私聊的那條線的你（主線也寫卡鍵）；別的場合是空字串 */
    personaKey: string;
    /** 沒有＝chat */
    scene?: SideThinkScene;
    /** 角色最後一次在這個場合說話 */
    replyAt: number;
    /** 上次想過（≥ replyAt＝這一段想過了） */
    thoughtAt?: number;
    /** 這一段說話的當下已經私下找過的人（名字） */
    sent?: string[];
    /** 上次想的心裡話（上帝視角） */
    thought?: string;
}

export const sideThinkLineKey = (charId: string, personaKey: string): string => `${charId}::${personaKey}`;

/** 登記表的鍵：跟你私聊照舊 `charId::卡鍵`，別的場合帶前綴 */
export function sideThinkKey(charId: string, scene: SideThinkScene | undefined, personaKey = ''): string {
    if (!scene || scene.kind === 'chat') return sideThinkLineKey(charId, personaKey);
    if (scene.kind === 'group') return `group:${scene.groupId}:${charId}`;
    return `${scene.kind}:${scene.pairId}:${charId}`;
}
export const sideThinkKeyOf = (l: SideThinkLine): string => sideThinkKey(l.charId, l.scene, l.personaKey);

/** 被私訊的那位聊完馬上想（不等停下來）；其他照停多久 */
const immediate = (l: Pick<SideThinkLine, 'scene'>) => l.scene?.kind === 'dm';

/** 該不該想了：這一段說過話、還沒想過、停夠久了。lastAt＝那裡最後一則訊息的時間（你說的也算） */
export function sideThinkDue(line: Pick<SideThinkLine, 'replyAt' | 'thoughtAt' | 'scene'>, args: { now: number; lastAt: number; viewing: boolean }): boolean {
    if (!line.replyAt) return false;
    if (line.thoughtAt && line.thoughtAt >= line.replyAt) return false;
    if (immediate(line)) return true;
    const idle = args.now - Math.max(args.lastAt, line.replyAt);
    return idle >= (args.viewing ? SIDE_THINK_IDLE_MS : SIDE_THINK_LEAVE_IDLE_MS);
}

/** 登記表裡粗篩：還沒想、至少停了 30 秒的（被私訊的不用等；細的判斷要等讀到最後一則訊息再用 sideThinkDue）。被私訊的排前面 */
export function sideThinkCandidates(all: Record<string, SideThinkLine>, now: number): SideThinkLine[] {
    return Object.values(all)
        .filter(l => l.replyAt && !(l.thoughtAt && l.thoughtAt >= l.replyAt) && (immediate(l) || now - l.replyAt >= SIDE_THINK_LEAVE_IDLE_MS))
        .sort((a, b) => (immediate(b) ? 1 : 0) - (immediate(a) ? 1 : 0) || a.replyAt - b.replyAt);
}

const THINK_KEY = 'soren_side_think_v1';
const LOG_KEY = 'soren_side_log_v1';

function readJson<T>(key: string, fallback: T): T {
    try {
        if (typeof localStorage === 'undefined') return fallback;
        const raw = localStorage.getItem(key);
        return raw ? (JSON.parse(raw) as T) || fallback : fallback;
    } catch { return fallback; }
}
function writeJson(key: string, value: unknown): void {
    try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, JSON.stringify(value)); } catch { /* 存不了就算了 */ }
}

export const readSideThinkLines = (): Record<string, SideThinkLine> => readJson(THINK_KEY, {} as Record<string, SideThinkLine>);

function writeLines(all: Record<string, SideThinkLine>, now: number): void {
    // 三天沒動的不留
    const kept = Object.entries(all).filter(([, l]) => now - Math.max(l.replyAt || 0, l.thoughtAt || 0) < 3 * DAY);
    writeJson(THINK_KEY, Object.fromEntries(kept));
}

/**
 * 角色在某個場合說了話：登記這一段。上一段已經想過了，這次就是新的一段：sent 清掉重記。
 * sent：這次說話的當下私下找了誰。
 */
export function noteSideThinkScene(charId: string, scene: SideThinkScene, now: number, sent: string[] = [], personaKey = ''): void {
    const all = readSideThinkLines();
    const key = sideThinkKey(charId, scene, personaKey);
    const prev = all[key];
    const freshSegment = !prev || (prev.thoughtAt != null && prev.thoughtAt >= prev.replyAt);
    const prevSent = freshSegment ? [] : prev?.sent || [];
    const merged = [...prevSent, ...sent].filter((x, i, arr) => x && arr.indexOf(x) === i).slice(-8);
    const next: SideThinkLine = {
        ...(prev || {}), charId, personaKey, replyAt: now,
        ...(scene.kind === 'chat' ? {} : { scene }),
        ...(merged.length ? { sent: merged } : {}),
    };
    if (!merged.length) delete next.sent;
    if (scene.kind === 'chat') delete next.scene;
    all[key] = next;
    writeLines(all, now);
}

/** 角色回了你一則（後處理呼叫） */
export function noteSideThinkReply(charId: string, personaKey: string, now: number, sent: string[] = []): void {
    noteSideThinkScene(charId, { kind: 'chat' }, now, sent, personaKey);
}

/** 想過了（不管找沒找人都記，一段只想一次）。key 用 sideThinkKeyOf */
export function markSideThought(key: string, now: number, thought?: string): void {
    const all = readSideThinkLines();
    const prev = all[key];
    if (!prev) return;
    all[key] = { ...prev, thoughtAt: now, ...(thought ? { thought } : {}) };
    writeLines(all, now);
}

// ─── 一串私下找人 ───

/** 這一則私訊帶的那一串（meta.sideFrom.chain 或 meta.chain） */
export function chainOfMeta(meta: Record<string, unknown> | undefined): SideChain | null {
    const raw = (meta?.chain || (meta?.sideFrom as Record<string, unknown> | undefined)?.chain) as SideChain | undefined;
    if (!raw || typeof raw.id !== 'string' || typeof raw.hop !== 'number' || !Array.isArray(raw.visited)) return null;
    return { id: raw.id, hop: raw.hop, visited: raw.visited.filter(v => typeof v === 'string') };
}

/** from 私訊 to 這一手：接著 from 所在的那串（沒有就開新的一串，這是第 1 手） */
export function nextChain(prev: SideChain | null, fromId: string, toId: string, newId: () => string): SideChain {
    if (!prev) return { id: newId(), hop: 1, visited: [fromId, toId] };
    const visited = [...prev.visited];
    for (const id of [fromId, toId]) if (!visited.includes(id)) visited.push(id);
    return { id: prev.id, hop: prev.hop + 1, visited };
}

/** 這一手私訊完，被找的人還能不能接著想（再傳下一手） */
export const chainCanContinue = (chain: SideChain): boolean => chain.hop < SIDE_CHAIN_MAX_HOPS;

// ─── 上帝視角：私訊的那一則為什麼來 ───

export interface SideMotive {
    /** 聊完想一想才找的（不是說話當下順手） */
    after: boolean;
    why?: string;
    thought?: string;
    /** 這一串的第幾手 */
    hop?: number;
}

/** 角色私聊裡一則訊息是不是私下找來的（DM 落下的第一則），帶著為什麼和心裡話。不是就回 null */
export function sideMotiveOf(meta: Record<string, unknown> | undefined): SideMotive | null {
    if (!meta) return null;
    const inner = meta.sideFrom as Record<string, unknown> | undefined;
    if (!inner && !meta.fromGroupId) return null;
    const src = inner || {};
    const why = typeof src.why === 'string' && src.why ? src.why : undefined;
    const thought = typeof src.thought === 'string' && src.thought.trim() ? src.thought.trim() : undefined;
    const chain = chainOfMeta(meta);
    return { after: !!src.think, ...(why ? { why } : {}), ...(thought ? { thought } : {}), ...(chain ? { hop: chain.hop } : {}) };
}

// ─── 正開著的群（群聊頁掛上時設） ───

let viewingGroup: string | null = null;
export function setViewingGroup(groupId: string | null): void { viewingGroup = groupId; }
export const isViewingGroup = (groupId: string): boolean => viewingGroup === groupId;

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

/** 私下找了人就記一筆（sideMessageRun 送出去時呼叫）。只留 7 天、最多 200 筆 */
export function noteSideSent(entry: SideLogEntry): void {
    const all = readJson<SideLogEntry[]>(LOG_KEY, []);
    const gist = entry.gist.replace(/\s+/g, ' ').trim();
    all.push({ ...entry, gist: gist.length > 40 ? `${gist.slice(0, 40)}…` : gist });
    writeJson(LOG_KEY, all.filter(e => entry.at - e.at < SIDE_LOG_DAYS * DAY).slice(-200));
}

/** 這位最近私下找過誰（新的在後） */
export function sideLogFor(charId: string, now: number, limit = 8): SideLogEntry[] {
    return readJson<SideLogEntry[]>(LOG_KEY, [])
        .filter(e => e.from === charId && now - e.at < SIDE_LOG_DAYS * DAY)
        .slice(-limit);
}

// ─── 提示詞 ───

const personaLine = (p: SideTargets['personas'][number]) => `  · ${nameTag(p)}`;
const charLine = (c: SideTargets['chars'][number]) => `  · ${charTag(c)}`;

/** 想一想時在哪個場合（提示詞開頭那句跟著換） */
export type SideThinkWhere =
    | { kind: 'chat' }
    | { kind: 'dm'; otherName: string; /** 這一串從誰傳過來（名字，最早的在前，不含自己） */ path?: string[] }
    | { kind: 'pair'; otherName: string }
    | { kind: 'group'; groupName: string };

export function buildSideThinkPrompt(args: {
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
}): string {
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
    lines.push(`你是活生生的人：聊完之後，心裡還掛著剛才的事，可能會去找誰——`);
    lines.push(`有衝突就去對質、宣示、挑撥、警告；有戲就去爆料、轉述、說溜嘴；聽到好玩的想分享；搞不懂的想問清楚；擔心想確認；八卦；告狀；炫耀；討救兵；或任何你會去找人的理由。`);
    lines.push(`會惹出麻煩也沒關係，那就是你會做的事。照你的個性、你跟那個人的關係、剛才聊的內容決定；真的沒有想找的就不找。`);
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
    lines.push(`- actions 最多 ${SIDE_THINK_MAX_ACTIONS} 個；不找人就 "actions": []。`);
    lines.push(`- to 只能寫上面名單裡的名字。why 從這幾個挑一個：${SIDE_WHY_TAGS.join('、')}。`);
    lines.push(`- messages 一到 ${SIDE_THINK_MAX_MESSAGES} 則，像真的在手機上連發，用你平常說話的口吻；不要寫動作描寫、不要寫成信。`);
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
 * 解析模型回的 JSON（寬鬆：外面包了字、少了 thought、why 寫錯都收）。名單外的人、拉黑中的線、
 * 同一個人重複的都丟掉。整個看不懂回 null。
 */
export function parseSideThink(raw: string, args: {
    speaker: CharacterProfile;
    targets: SideTargets;
    allowPrivate: boolean;
    allowDm: boolean;
}): SideThinkResult | null {
    const data = extractJson(raw) as Record<string, unknown> | null;
    if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
    const thought = typeof data.thought === 'string' ? data.thought.trim() : '';
    const list = Array.isArray(data.actions) ? data.actions : [];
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
            target = resolvePrivateTarget(args.speaker, { name, targets: args.targets });
            toName = args.targets.personas.find(p => p.key === target)?.name || name;
        }
        if (!target || seen.has(`${type}:${target}`)) continue;
        seen.add(`${type}:${target}`);
        const why = (SIDE_WHY_TAGS as readonly string[]).includes(String(a.why)) ? (a.why as SideWhy) : '其他';
        actions.push({ type, target, toName, why, messages });
    }
    if (!thought && !actions.length && !Array.isArray(data.actions)) return null;
    return { thought, actions };
}
