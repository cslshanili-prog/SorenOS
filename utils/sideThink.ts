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
import { resolvePrivateTarget } from './sideMessage';
import {
    interpretSideThink, sideLogGist, SIDE_LOG_DAYS,
    type SideChain, type SideLogEntry, type SideTargets, type SideThinkResult,
} from './sideThinkCore';

// 提示詞、解析、一串傳幾手的那些在零依賴的 sideThinkCore（worker 也用），這裡原樣再匯出
export {
    buildSideThinkPrompt, chainCanContinue, nextChain, SIDE_CHAIN_MAX_HOPS, SIDE_LOG_DAYS, SIDE_THINK_HISTORY,
    SIDE_THINK_MAX_ACTIONS, SIDE_THINK_MAX_MESSAGES, SIDE_WHY_TAGS,
    type SideChain, type SideLogEntry, type SideThinkAction, type SideThinkResult, type SideThinkWhere, type SideWhy,
} from './sideThinkCore';

/** 停多久算聊完 */
export const SIDE_THINK_IDLE_MS = 3 * 60_000;
/** 你離開聊天頁之後，停多久就想 */
export const SIDE_THINK_LEAVE_IDLE_MS = 30_000;
const DAY = 24 * 3600_000;

// ─── 這一段的登記 ───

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

/** 私下找了人就記一筆（sideMessageRun 送出去時呼叫）。只留 7 天、最多 200 筆 */
export function noteSideSent(entry: SideLogEntry): void {
    const all = readJson<SideLogEntry[]>(LOG_KEY, []);
    all.push({ ...entry, gist: sideLogGist(entry.gist) });
    writeJson(LOG_KEY, all.filter(e => entry.at - e.at < SIDE_LOG_DAYS * DAY).slice(-200));
}

/** 這位最近私下找過誰（新的在後） */
export function sideLogFor(charId: string, now: number, limit = 8): SideLogEntry[] {
    return readJson<SideLogEntry[]>(LOG_KEY, [])
        .filter(e => e.from === charId && now - e.at < SIDE_LOG_DAYS * DAY)
        .slice(-limit);
}

// ─── 解析 ───

/**
 * 解析模型回的 JSON（寬鬆：外面包了字、少了 thought、why 寫錯都收）。名單外的人、拉黑中的線、
 * 同一個人重複的都丟掉。整個看不懂回 null。讀法在 sideThinkCore 的 interpretSideThink（雲端同一份）。
 */
export function parseSideThink(raw: string, args: {
    speaker: CharacterProfile;
    targets: SideTargets;
    allowPrivate: boolean;
    allowDm: boolean;
}): SideThinkResult | null {
    return interpretSideThink(extractJson(raw), {
        targets: args.targets, allowPrivate: args.allowPrivate, allowDm: args.allowDm,
        resolvePrivate: name => resolvePrivateTarget(args.speaker, { name, targets: args.targets }),
    });
}
