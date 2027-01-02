/**
 * 私下找人交給雲端的契約（plans/side-messages-lively.md 第 3 批；環境無關葉子模塊）：App 關著，角色跟你聊完也會想一想、
 * 私下找你或私訊別的角色，被找的那位回完也會接著想（一串最多 3 手）。
 *
 * 三樣東西：
 * - **角色名片**（`amsg:side` 命名空間，鍵 `side-card:<charId>`）：一位角色在雲端「想一想」「私訊回一句」要用的東西，
 *   本機照原本那套組好（核心上下文、跟每位角色之間的那段：記憶宮殿召回、羈絆、備註、瞭解、好感、最近的對話），
 *   內容變了才重傳。「現在幾點」那段、記憶宮殿那兩段在模板裡是記號，到點才填（時間要是雲端真的跑的那一刻）。
 * - **想一想任務**（`amsg:job`，鍵 `side-think:<lineKey>`）：你的私聊裡角色回你一則就交一份，3 分鐘後到點；
 *   同一條線再回一次就覆蓋（jobId 對不上的舊任務到點安靜跳過）。
 * - **結果**：雲端把整串發生的事（想了什麼、私下找你說了什麼、私訊的來回、被找的人又想了什麼）照順序送回來，
 *   本機照原本那套落地（存訊息、查手機抄本、好感、未讀、記一筆）。有人私下找你時彈一則通知。
 *
 * 往這裡加代碼前先確認：不 import 任何帶瀏覽器依賴的模塊。`pnpm build:workers` 會把這份打進 amsg worker bundle。
 */
import type { SideChain, SideLogEntry, SideTargets, SideThinkPromptArgs, SideWhy } from './sideThinkCore';
import { renderTimeBlock, type TimeBlockSpec } from './timeBlockCore';

export const SIDE_THINK_KIND = 'side-think';
export const SIDE_THINK_RESULT_KIND = 'side-think';

/** 角色名片放的命名空間（worker 給它配了 TTL；本機兩天內沒重傳的會重傳） */
export const SIDE_CLOUD_NAMESPACE = 'amsg:side';
export const SIDE_CLOUD_TTL_DAYS = 7;
/** 名片多久沒重傳就重傳一次（就算沒變，免得被 TTL 清掉） */
export const SIDE_CARD_REFRESH_MS = 2 * 86_400_000;

/** 角色回你之後多久到點（跟本機「停 3 分鐘」同一把尺） */
export const SIDE_CLOUD_DELAY_MS = 3 * 60_000;
/** 這一次到點整串最多跑多久（上游租約跟著放寬） */
export const SIDE_CLOUD_TIMEOUT_MS = 600_000;
/** 過了這麼久就不再開新的一次模型呼叫（留時間把結果送回去） */
export const SIDE_CLOUD_BUDGET_MS = 480_000;
/** 一次到點最多叫幾次模型（含第一次想；Workers 免費方案一次最多 50 個子請求） */
export const SIDE_CLOUD_MAX_CALLS = 24;
/** 單次模型呼叫最多等多久 */
export const SIDE_CLOUD_CALL_TIMEOUT_MS = 120_000;

/** 想一想的採樣（跟本機 sideThinkRun 同一組） */
export const SIDE_THINK_TEMPERATURE = 0.95;
export const SIDE_THINK_MAX_TOKENS = 1200;
/** 私訊回一句的溫度（跟本機 relationshipChat 的 chatCompletion 同一個） */
export const SIDE_SPEAK_TEMPERATURE = 0.85;
/** 私訊來回最多幾回合、同一對多久內不再私訊（跟本機 sideMessageRun 同一組） */
export const SIDE_CLOUD_DM_MAX_ROUNDS = 3;
export const SIDE_CLOUD_DM_GAP_MS = 10 * 60_000;

export const sideCardKey = (charId: string): string => `side-card:${charId}`;
export const sideThinkJobKey = (lineKey: string): string => `side-think:${lineKey}`;

// ─── 模板記號 ───────────────────────────────────────

/** 「### 當前時間」那段的位置 */
export const SIDE_TIME_TOKEN = '⟦SIDE_TIME⟧';
/** 記憶宮殿門牌、召回那兩段的位置（buildCoreContext 原本會在後面接一個／兩個換行） */
export const SIDE_PLATES_TOKEN = '⟦SIDE_PLATES⟧';
export const SIDE_PALACE_TOKEN = '⟦SIDE_PALACE⟧';

/** 時間那段：等級、時區、曆法照角色；自訂時鐘換成「跟現實差多少」或「停在哪一刻」 */
export interface SideTimeSpec extends TimeBlockSpec {
    offsetMs?: number;
    frozenAt?: number;
}

export const sideTimeNow = (spec: SideTimeSpec, realNow: number): number =>
    typeof spec.frozenAt === 'number' ? spec.frozenAt : realNow + (spec.offsetMs || 0);

const replaceAll = (text: string, token: string, value: string): string => text.split(token).join(value);

/** 把模板裡的記號填好（time 是 null：這段本來就沒有；記憶宮殿兩段空的就連換行一起拿掉，跟 buildCoreContext 一樣） */
export function fillSideCore(template: string, parts: { time: SideTimeSpec | null; palace?: string; plates?: string }, realNow: number): string {
    let out = replaceAll(template, SIDE_TIME_TOKEN, parts.time ? renderTimeBlock(parts.time, sideTimeNow(parts.time, realNow)) : '');
    out = replaceAll(out, `${SIDE_PLATES_TOKEN}\n`, parts.plates && parts.plates.trim() ? `${parts.plates}\n` : '');
    out = replaceAll(out, `${SIDE_PALACE_TOKEN}\n\n`, parts.palace && parts.palace.trim() ? `${parts.palace}\n\n` : '');
    // 沒照預期格式出現的（理論上不會）：記號本身拿掉，不讓模型看到
    return replaceAll(replaceAll(replaceAll(out, SIDE_TIME_TOKEN, ''), SIDE_PLATES_TOKEN, ''), SIDE_PALACE_TOKEN, '');
}

// ─── 角色名片 ───────────────────────────────────────

export interface SideTurn { isMe: boolean; text: string }

/** 這位跟某位角色私訊時要的（說話的是名片主人） */
export interface SideEdge {
    pairId: string;
    otherName: string;
    /** 這一對的時間（自訂時鐘、或照現實帶「多久沒跟用戶聯繫」）；null＝時間感知關著 */
    time: SideTimeSpec | null;
    /** 用對方名字召回的記憶宮殿兩段 */
    palace: string;
    plates: string;
    /** 接在核心上下文後面的羈絆段與最後的底線（已經帶好換行；沒有是空字串） */
    bond: string;
    /** 兩邊認識的不是同一張卡時的提醒（帶開頭換行；沒有是空字串） */
    crossNote: string;
    note?: string;
    learned?: string;
    summary?: string;
    affinity: number;
    /** 好感度建好了才有：名片主人對對方的分寸（有了就不再叫模型報 Δ） */
    affinityLines?: string[];
    /** 動作描寫那段（這一對開了才有） */
    actionsNote?: string;
    /** 這段私聊還沒歸檔的部分（名片主人的視角；私訊回一句用） */
    tail: SideTurn[];
    /** 這段私聊最後幾則原文（名片主人的視角；被私訊後想一想用，不管歸檔） */
    history: SideTurn[];
}

export interface SideCard {
    v: 1;
    charId: string;
    name: string;
    refreshedAt: number;
    /** 這位在角色之間說話用的 API（`char:<id>/side`，值照 resolveCharacterAmsgApi）：被私訊後接著想一想、私訊回一句都用它 */
    credId: string;
    /** 允許 TA 私下找別人（角色聊天設定那顆；沒設＝關，2026-12-15 起） */
    canThink: boolean;
    /** 「允許 TA 私下找別人」多常（10～100，plans/side-messages-lively.md 第 10 節）：被私訊完要不要接著想，到點照這個擲；沒有＝100 */
    thinkRate?: number;
    /** 角色那邊的時區（2026-12-24 起「現在是」照 thinkTime／那一對的 time 寫；這格留給還沒更新的 worker） */
    tz?: string;
    /** 被私訊後想一想的系統段（核心上下文，時間是記號） */
    thinkCore: string;
    thinkTime: SideTimeSpec | null;
    /** 這位認識的那個你（被私訊的場合） */
    userName: string;
    /** 私訊回一句的核心上下文模板（時間、記憶宮殿是記號） */
    speakerCore: string;
    /** 這位跟你最近的私聊（壓成純文本） */
    recent: string;
    /** 能私下找的人（照本機名單，提示詞上列的就是這些） */
    targets: SideTargets;
    /** 名單上這幾張卡的線拉黑中：寫了也不落（跟本機 resolvePrivateTarget 一樣） */
    blocked?: string[];
    /** 最近私下找過誰 */
    log: SideLogEntry[];
    /** 對方角色 id → 這一對 */
    edges: Record<string, SideEdge>;
}

// ─── 想一想任務 ─────────────────────────────────────

export interface SideThinkJob {
    v: 1;
    jobId: string;
    charId: string;
    /** 跟你私聊的那張卡 */
    personaKey: string;
    /** 本機登記表的鍵（sideThinkKey） */
    lineKey: string;
    replyAt: number;
    /** 想的那位的 API（`char:<id>/side`，想一想用；私訊回一句照說話那位名片上的 credId） */
    credId: string;
    /** 舊的 worker 拿它當私訊回一句的 API（現在跟 credId 同一行；新的 worker 只在名片沒有 credId 時才看） */
    mainCredId: string;
    notify: boolean;
    /** 核心上下文（時間是記號） */
    system: string;
    /** 時間那段，「現在是」也照它（有私聊時鐘就帶差多少／停在哪；null＝時間感知不知道，兩樣都不寫） */
    time: SideTimeSpec | null;
    /** 角色那邊的時區：留給還沒更新的 worker（舊的照現實寫「現在是」） */
    tz?: string;
    /** 提示詞除了「現在是」以外的參數 */
    prompt: Omit<SideThinkPromptArgs, 'nowText'>;
    /** 名單上拉黑中的那幾張卡 */
    blocked?: string[];
    /** 每一對上次私訊是什麼時候（10 分鐘內不再私訊） */
    dmLast: Record<string, number>;
    /** 角色 id → 名字（一串碰過誰的那句用） */
    names: Record<string, string>;
    /** 這一小時還能找幾次人（私下找你、私訊各算一次；沒帶＝舊的客戶端，照 SIDE_HOURLY_MAX） */
    left?: number;
    createdAt: number;
}

// ─── 結果 ───────────────────────────────────────────

/** 這一步是在哪個場合想的 */
export type SideCloudScene =
    | { kind: 'chat'; charId: string; personaKey: string }
    | { kind: 'dm'; charId: string; pairId: string; otherId: string; chain: SideChain };

export interface SideCloudRound {
    speakerId: string;
    /** 逐行一則 */
    lines: string[];
    delta: number;
    learned: string;
    at: number;
}

export type SideCloudEvent =
    | { type: 'thought'; scene: SideCloudScene; thought: string; acted: number; at: number; outcome?: 'failed' | 'unreadable' }
    | { type: 'private'; scene: SideCloudScene; speakerId: string; personaKey: string; toName: string; messages: string[]; why?: SideWhy; at: number }
    | {
        type: 'dm'; scene: SideCloudScene; fromId: string; toId: string; pairId: string;
        /** 私訊的那幾句（記成 from 說的） */
        content: string;
        why?: SideWhy; thought?: string; chain: SideChain;
        /** 被私訊那位先回，接著來回；空的＝沒回 */
        rounds: SideCloudRound[];
        at: number;
    };

export interface SideThinkCloudResult {
    resultKind: typeof SIDE_THINK_RESULT_KIND;
    v: 1;
    jobId: string;
    charId: string;
    personaKey: string;
    lineKey: string;
    replyAt: number;
    events: SideCloudEvent[];
    /** 第一次想就沒看懂（本機照「看不懂」記） */
    unreadable?: boolean;
    /** 預算用完、還有沒跑的 */
    truncated?: boolean;
    notified: boolean;
    generatedAt: number;
}

export interface SideCloudNotice { title: string; body: string }

const NOTICE_MAX = 80;

/** 有人私下找你就彈一則（標題是找你的人，內文是第一則；好幾則時說還有幾則） */
export function sideCloudNotice(events: SideCloudEvent[], names: Record<string, string>, notify: boolean): SideCloudNotice | null {
    if (!notify) return null;
    const privates = events.filter((e): e is Extract<SideCloudEvent, { type: 'private' }> => e.type === 'private');
    if (!privates.length) return null;
    const first = privates[0];
    const text = first.messages.join(' ').replace(/\s+/g, ' ').trim();
    const body = text.length > NOTICE_MAX ? `${text.slice(0, NOTICE_MAX)}…` : text;
    const more = privates.reduce((n, e) => n + e.messages.length, 0) - 1;
    const who = [...new Set(privates.map(e => names[e.speakerId] || '有人'))];
    return { title: who.join('、'), body: more > 0 ? `${body}（還有 ${more} 則）` : body };
}

// ─── 解析 ───────────────────────────────────────────

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const readJson = (raw: unknown): unknown => {
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch { return null; }
};
const isStr = (x: unknown): x is string => typeof x === 'string';
const isTargets = (x: unknown): x is SideTargets => isObj(x) && Array.isArray(x.personas) && Array.isArray(x.chars);
const isTime = (x: unknown): x is SideTimeSpec | null => x === null || (isObj(x) && (x.level === 'precise' || x.level === 'coarse'));
const isTurns = (x: unknown): x is SideTurn[] => Array.isArray(x) && x.every(t => isObj(t) && typeof t.isMe === 'boolean' && isStr(t.text));

function parseEdge(x: unknown): SideEdge | null {
    if (!isObj(x) || !isStr(x.pairId) || !isStr(x.otherName) || !isTime(x.time) || !isStr(x.palace) || !isStr(x.plates)
        || !isStr(x.bond) || !isStr(x.crossNote) || typeof x.affinity !== 'number' || !isTurns(x.tail) || !isTurns(x.history)) return null;
    if (x.affinityLines !== undefined && !(Array.isArray(x.affinityLines) && x.affinityLines.every(isStr))) return null;
    return x as unknown as SideEdge;
}

export function parseSideCard(raw: unknown): SideCard | null {
    const x = readJson(raw);
    if (!isObj(x) || x.v !== 1 || !isStr(x.charId) || !isStr(x.name) || !isStr(x.credId) || typeof x.canThink !== 'boolean'
        || !isStr(x.thinkCore) || !isTime(x.thinkTime) || !isStr(x.userName) || !isStr(x.speakerCore) || !isStr(x.recent)
        || !isTargets(x.targets) || !Array.isArray(x.log) || !isObj(x.edges)) return null;
    const edges: Record<string, SideEdge> = {};
    for (const [id, e] of Object.entries(x.edges)) {
        const edge = parseEdge(e);
        if (edge) edges[id] = edge;
    }
    return { ...(x as unknown as SideCard), edges };
}

export function parseSideThinkJob(raw: unknown): SideThinkJob | null {
    const x = readJson(raw);
    if (!isObj(x) || x.v !== 1 || !isStr(x.jobId) || !isStr(x.charId) || !isStr(x.personaKey) || !isStr(x.lineKey)
        || typeof x.replyAt !== 'number' || !isStr(x.credId) || !isStr(x.mainCredId) || !isStr(x.system) || !isTime(x.time)
        || !isObj(x.prompt) || !isTargets(x.prompt.targets) || !Array.isArray(x.prompt.history) || !isObj(x.dmLast)) return null;
    const job: SideThinkJob = { ...(x as unknown as SideThinkJob), notify: x.notify !== false, names: isObj(x.names) ? x.names as Record<string, string> : {} };
    if (typeof x.left === 'number' && Number.isFinite(x.left)) job.left = Math.max(0, Math.floor(x.left));
    else delete job.left;
    return job;
}

export function buildSideThinkCloudResult(args: Omit<SideThinkCloudResult, 'resultKind' | 'v'>): SideThinkCloudResult {
    return { resultKind: SIDE_THINK_RESULT_KIND, v: 1, ...args };
}

export function parseSideThinkCloudResult(raw: unknown): SideThinkCloudResult | null {
    const x = readJson(raw);
    if (!isObj(x) || x.resultKind !== SIDE_THINK_RESULT_KIND || x.v !== 1 || !isStr(x.jobId) || !isStr(x.charId)
        || !isStr(x.lineKey) || !Array.isArray(x.events)) return null;
    const events = x.events.filter((e): e is SideCloudEvent => isObj(e) && (e.type === 'thought' || e.type === 'private' || e.type === 'dm')
        && isObj(e.scene) && typeof e.at === 'number');
    return {
        resultKind: SIDE_THINK_RESULT_KIND, v: 1,
        jobId: x.jobId, charId: x.charId, personaKey: isStr(x.personaKey) ? x.personaKey : '', lineKey: x.lineKey,
        replyAt: typeof x.replyAt === 'number' ? x.replyAt : 0, events,
        ...(x.unreadable ? { unreadable: true } : {}), ...(x.truncated ? { truncated: true } : {}),
        notified: !!x.notified, generatedAt: typeof x.generatedAt === 'number' ? x.generatedAt : 0,
    };
}
