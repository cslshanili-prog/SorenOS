/**
 * 私下找人 2.0 · 聊完想一想（plans/side-messages-lively.md 2.3、2.4）：純邏輯。
 *
 * 你的私聊停下來（最後一則之後 3 分鐘沒新訊息，或你離開那個聊天頁 30 秒），而這一段裡角色回過你，
 * 就單獨花一次請求讓它想：這段聊完，要不要去找誰（私訊別的角色、私下找你別的身份）。
 * 第 2 批：角色私聊聊完一輪、群聊一輪結束也照這樣想；被私訊的人聊完馬上想（一串最多傳 3 手）。
 * 一段只想一次。跑法在 components/chat/sideThinkRun.ts，送出去照舊走 utils/sideMessageRun.ts。
 *
 * 這裡放：時機判斷、這一段的登記（localStorage）、最近私下找過誰的紀錄、提示詞、解析。
 * 「這一段想過了」「想到哪一則為止」另外記在 utils/doneMarks.ts：登記表在手機上可能存不住，只靠它會每 30 秒重想一次。
 */
import type { CharacterProfile } from '../types';
import { doneMarksReady, isDone, markDone } from './doneMarks';
import { extractJson } from './safeApi';
import { noteStorageTrouble } from './settledStorage';
import { emitSystemLog } from './systemLogStore';
import { resolvePrivateTarget } from './sideMessage';
import { rollSideRound, sideRate, sideRoll, sideSwitchOn, SIDE_RATE_LINE_DEFAULT, SIDE_RATE_MAX, type SideRoll, type SideRoundSettings } from './sideRate';
import {
    interpretGroupSideThink, interpretSideThink, sideActsCountIn, sideActsLeftIn, sideLogGist, SIDE_LOG_DAYS,
    type SideChain, type SideLogEntry, type SideTargets, type SideThinkResult,
} from './sideThinkCore';

// 提示詞、解析、一串傳幾手的那些在零依賴的 sideThinkCore（worker 也用），這裡原樣再匯出
export {
    buildGroupSideThinkPrompt, buildSideThinkPrompt, chainCanContinue, nextChain, SIDE_CHAIN_MAX_HOPS, SIDE_LOG_DAYS, SIDE_THINK_HISTORY,
    SIDE_THINK_MAX_ACTIONS, SIDE_THINK_MAX_MESSAGES, SIDE_WHY_TAGS, SIDE_HOURLY_MAX, sideActsLeftIn,
    type GroupSideThinkMember, type SideChain, type SideLogEntry, type SideThinkAction, type SideThinkResult, type SideThinkWhere, type SideWhy,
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
 * - pair：角色私聊聊完一輪（你按「讓他們聊一輪」、或查手機）；allow＝這一輪擲中的（第 10 節，沒有＝都算）
 * - group：群聊一輪結束。2026-12-15 起（第 10 節）一個群只登記一筆（charId 空字串）：members＝這幾輪開口的成員、
 *   allow＝還能私下找你／私訊的那種，聊完併成一次請求挑一位（components/chat/sideThinkRun.ts）。
 *   沒有 members 的是舊版每位成員各一筆，到了就當想過、不再跑
 */
export type SideThinkScene =
    | { kind: 'chat' }
    | { kind: 'dm'; pairId: string; otherId: string; chain: SideChain }
    | { kind: 'pair'; pairId: string; otherId: string; allow?: SideRoll }
    | { kind: 'group'; groupId: string; members?: string[]; allow?: SideRoll };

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

/** 登記表的鍵：跟你私聊照舊 `charId::卡鍵`，別的場合帶前綴；群聊整輪那筆是 `group:<群 id>`（舊版每位成員 `group:<群 id>:<角色 id>`） */
export function sideThinkKey(charId: string, scene: SideThinkScene | undefined, personaKey = ''): string {
    if (!scene || scene.kind === 'chat') return sideThinkLineKey(charId, personaKey);
    if (scene.kind === 'group') return charId ? `group:${scene.groupId}:${charId}` : `group:${scene.groupId}`;
    return `${scene.kind}:${scene.pairId}:${charId}`;
}

/** 群聊整輪那筆（2026-12-15 起）：沒有 charId、帶 members */
export const isGroupRoundLine = (l: Pick<SideThinkLine, 'charId' | 'scene'>): boolean =>
    !l.charId && l.scene?.kind === 'group' && Array.isArray(l.scene.members);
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

const thoughtId = (key: string, replyAt: number): string => `think:${key}@${replyAt}`;

/** 登記表。想過了卻沒存住的那幾段（看 doneMarks），照樣當想過 */
export function readSideThinkLines(): Record<string, SideThinkLine> {
    const all = readJson(THINK_KEY, {} as Record<string, SideThinkLine>);
    for (const [key, l] of Object.entries(all)) {
        if ((l.thoughtAt && l.thoughtAt >= l.replyAt) || !isDone(thoughtId(key, l.replyAt))) continue;
        all[key] = { ...l, thoughtAt: l.replyAt };
        noteStorageTrouble('私下找人', '存不住新東西', '「這一段想過了」改看資料庫那份');
    }
    return all;
}

/** 重開 App 後第一次看登記表之前等它（想過的記號從資料庫讀進來） */
export const sideThinkReady = doneMarksReady;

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

/**
 * 群聊一輪結束（第 10 節）：這一輪擲中、當下還沒用掉的那種（allow），連同開口的成員登記成一筆，
 * 停下來之後併成一次請求挑一位去找人。上一筆還沒想的話併進去（成員取聯集、allow 取或）。
 */
export function noteGroupRoundThink(groupId: string, members: string[], allow: SideRoll, now: number): void {
    if (!members.length || (!allow.private && !allow.dm)) return;
    const all = readSideThinkLines();
    const key = sideThinkKey('', { kind: 'group', groupId });
    const prev = all[key];
    const pending = prev && !(prev.thoughtAt != null && prev.thoughtAt >= prev.replyAt) && prev.scene?.kind === 'group' ? prev.scene : null;
    const merged = [...(pending?.members || []), ...members].filter((x, i, arr) => x && arr.indexOf(x) === i);
    all[key] = {
        ...(prev || {}), charId: '', personaKey: '', replyAt: now,
        scene: {
            kind: 'group', groupId, members: merged,
            allow: { private: allow.private || !!pending?.allow?.private, dm: allow.dm || !!pending?.allow?.dm },
        },
    };
    delete all[key].sent;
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
    // 想的途中又回了一則的，那是新的一段，不算想過
    if (now >= prev.replyAt) markDone(thoughtId(key, prev.replyAt));
}

/**
 * 最後一道擋（2027-01-02）：那裡從上次想過之後沒有人再說話，就不再想第二次。
 * 不看登記表，記的是「想到哪一則為止」，登記表不管因為什麼壞掉都擋得住。
 */
const thoughtUpToId = (key: string, lastMsgId: number): string => `think-upto:${key}@${lastMsgId}`;
export const lastMsgIdOf = (recent: Array<{ id: number }>): number => recent.reduce((max, m) => Math.max(max, Number(m.id) || 0), 0);
export const markThoughtUpTo = (key: string, lastMsgId: number): void => markDone(thoughtUpToId(key, lastMsgId));
let repeatLogged = false;
export function alreadyThoughtUpTo(key: string, lastMsgId: number): boolean {
    if (!isDone(thoughtUpToId(key, lastMsgId))) return false;
    if (!repeatLogged) {
        repeatLogged = true;
        emitSystemLog({ type: 'system', source: '私下找人', message: '沒有新訊息的一段又被排進來想，已經擋下、沒有打 API', quiet: true });
    }
    return true;
}

// ─── 正在想、剛剛想了幾次（訊息列表頂端那條用；只在記憶體，這次開著的算） ───

let thinkingName = '';
const thinksInMemory: number[] = [];
/** 開始打「想一想」那次 API（name：哪位、哪個群）；回傳的在收到結果後叫 */
export function noteThinking(name: string, now: number): () => void {
    thinkingName = name;
    thinksInMemory.push(now);
    if (thinksInMemory.length > 200) thinksInMemory.shift();
    ping();
    return () => { thinkingName = ''; ping(); };
}
/** 此刻誰正在想（沒有＝空字串） */
export const sideThinkingNow = (): string => thinkingName;
/** 最近 windowMs 內想了幾次要不要找人；按過「全部停下」的從那之後算 */
export const sideThinksWithin = (now: number, windowMs: number): number =>
    thinksInMemory.filter(at => now - at < windowMs && at > stoppedInMemory).length;

// ─── 你的私聊：這一段有沒有輪到（第 10 節） ───

const ROLL_KEY = 'soren_side_roll_v1';
interface SegmentRoll { at: number; hit: boolean; rate: number }

/**
 * 你的私聊這一段有沒有輪到私下找人：從上次想過之後到下次想，擲一次（頻率 100 不擲、一定中）。
 * 說話當下教不教、收不收標記、聊完想不想都問這個，同一段答案一樣；改了頻率就重擲。
 */
export function sideSegmentHit(charId: string, personaKey: string, rate: number, now: number, rand: () => number = Math.random): boolean {
    if (rate >= SIDE_RATE_MAX) return true;
    const key = sideThinkLineKey(charId, personaKey);
    const segStart = readSideThinkLines()[key]?.thoughtAt ?? 0;
    const rolls = readJson<Record<string, SegmentRoll>>(ROLL_KEY, {});
    const r = rolls[key];
    if (r && r.rate === rate && r.at > segStart) return r.hit;
    const hit = sideRoll(rate, rand);
    rolls[key] = { at: now, hit, rate };
    writeJson(ROLL_KEY, Object.fromEntries(Object.entries(rolls).filter(([, v]) => now - v.at < 3 * DAY)));
    return hit;
}

/**
 * 你的私聊這一段可不可以私下找人：開關開著（沒設＝關）、而且這一段擲中。char 是那條線的樣子，
 * personaKey 照 `lineViewPersonaKey(char) || char.primaryPersonaKey || ''`（跟登記 noteSideThinkReply 同一個）
 */
export function chatSideOn(char: Pick<CharacterProfile, 'id' | 'sideMessagesOff' | 'sideMessagesRate'>, personaKey: string, now = Date.now()): boolean {
    if (!sideSwitchOn(char.sideMessagesOff)) return false;
    // 這一小時全部加起來已經找滿了（第 11 節）：這一段不教、不收、不想，也不擲（不浪費這一段的骰）
    if (sideActsLeft(now) <= 0) return false;
    return sideSegmentHit(char.id, personaKey, sideRate(char.sideMessagesRate, SIDE_RATE_LINE_DEFAULT), now);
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
    const e = { ...entry, gist: sideLogGist(entry.gist) };
    const all = [...readSideLog(), e].filter(x => entry.at - x.at < SIDE_LOG_DAYS * DAY).slice(-200);
    logInMemory.push(e);
    writeJson(LOG_KEY, all);
}

/** 這次開著記的那幾筆：存不住也算數，不然一小時的上限等於沒有 */
const logInMemory: SideLogEntry[] = [];
function readSideLog(): SideLogEntry[] {
    const saved = readJson<SideLogEntry[]>(LOG_KEY, []);
    const lost = logInMemory.filter(e => !saved.some(s => s.at === e.at && s.from === e.from && s.gist === e.gist));
    return lost.length ? [...saved, ...lost].sort((a, b) => a.at - b.at) : saved;
}

/** 這一小時全部角色加起來還能私下找人幾次（第 11 節，防失控；SIDE_HOURLY_MAX） */
export const sideActsLeft = (now: number): number => sideActsLeftIn(readSideLog(), now);
/** 最近 windowMs 內全部角色加起來私下找了幾次人（訊息列表那條「進行中」用） */
export const sideActsWithin = (now: number, windowMs: number): number => sideActsCountIn(readSideLog(), now, windowMs);

/** 群聊、角色私聊這一輪擲骰：這一小時已經找滿了就都不中（第 11 節） */
export const rollSideRoundNow = (s: SideRoundSettings | null | undefined, defaultRate: number, now = Date.now()): SideRoll =>
    sideActsLeft(now) > 0 ? rollSideRound(s, defaultRate) : { private: false, dm: false };

// ─── 全部停下（第 11 節） ───

const STOP_KEY = 'soren_side_stop_v1';
/** 「全部停下」之後發的事件（畫面重讀進行中的數字） */
export const SIDE_ACTIVITY_EVENT = 'soren-side-activity';
const ping = () => { if (typeof window !== 'undefined') window.dispatchEvent(new Event(SIDE_ACTIVITY_EVENT)); };

/** 這次開著按的那次：存不住也算數 */
let stoppedInMemory = 0;
/** 上次按「全部停下」是什麼時候（沒按過 0） */
export const sideStoppedAt = (): number => Math.max(readJson<{ at?: number }>(STOP_KEY, {}).at || 0, stoppedInMemory);
/** 從 since 開始的這件事，中途有沒有被按停 */
export const sideStoppedSince = (since: number): boolean => {
    const at = sideStoppedAt();
    return at > 0 && at >= since;
};

/** 還沒想的登記（進行中提示列的數字用） */
export const pendingSideThinks = (): SideThinkLine[] =>
    Object.values(readSideThinkLines()).filter(l => l.replyAt && !(l.thoughtAt && l.thoughtAt >= l.replyAt));

/**
 * 全部停下：還沒想的全部當想過、記下停下的時間。跑到一半的私訊來回下一回合前會看這個時間停下，
 * 雲端交出去的、落地時照它丟掉（components/chat/sideCloud.ts）。開關不動。
 */
export function stopAllSide(now: number): number {
    const all = readSideThinkLines();
    let n = 0;
    for (const [k, l] of Object.entries(all)) {
        if (!l.replyAt || (l.thoughtAt && l.thoughtAt >= l.replyAt)) continue;
        all[k] = { ...l, thoughtAt: Math.max(now, l.replyAt) };
        markDone(thoughtId(k, l.replyAt));
        n += 1;
    }
    writeJson(THINK_KEY, all);
    stoppedInMemory = now;
    writeJson(STOP_KEY, { at: now });
    ping();
    return n;
}

/** 這位最近私下找過誰（新的在後） */
export function sideLogFor(charId: string, now: number, limit = 8): SideLogEntry[] {
    return readSideLog()
        .filter(e => e.from === charId && now - e.at < SIDE_LOG_DAYS * DAY)
        .slice(-limit);
}

/** 只給測試：清掉記憶體那幾份 */
export const __resetSideMemory = (): void => {
    logInMemory.length = 0; stoppedInMemory = 0; thinksInMemory.length = 0; thinkingName = ''; repeatLogged = false;
};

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

/**
 * 解析群聊一輪結束的想一想（第 10 節）：挑中第幾位成員、那位要找誰。沒有人要去回 { index: -1 }；整個看不懂回 null。
 * 讀法在 sideThinkCore 的 interpretGroupSideThink。
 */
export function parseGroupSideThink(raw: string, args: {
    members: Array<{ speaker: CharacterProfile; targets: SideTargets }>;
    allowPrivate: boolean;
    allowDm: boolean;
}): { index: number; result: SideThinkResult } | null {
    return interpretGroupSideThink(extractJson(raw), {
        members: args.members.map(m => ({ name: m.speaker.name, aliases: m.speaker.aliases, targets: m.targets })),
        allowPrivate: args.allowPrivate, allowDm: args.allowDm,
        resolvePrivate: (i, name) => resolvePrivateTarget(args.members[i].speaker, { name, targets: args.members[i].targets }),
    });
}
