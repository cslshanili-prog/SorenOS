/**
 * 新的朋友上雲的契約（plans/new-friends.md 第 4 批；環境無關葉子模塊）：App 關著，小號和陌生人也會來加你。
 *
 * 兩種後台任務，提示詞都在本機照原本那套組好（第 2、3 批的 buildAltDecidePrompt／buildSeekPrompt／buildFreshStrangerPrompt），
 * worker 只負責到點叫模型、看一眼像不像樣、把原文送回來；解析和落地在本機用原本的那套（parseAltDecision、parseSeekDecision、
 * parseFreshStranger），跟本機跑的走同一條路。有人要來加你時 worker 順手彈一則通知（「XX」想加你好友）。
 *
 * - `alt-decide`：每日總結寫好之後，本人想一次要不要開小號、要不要用小號（再）來加你。一次性任務，排在 10～40 分鐘後
 *   （本機那條路是當場想、申請 10～40 分鐘後到；這裡是到點才想，想完申請當場到）。
 * - `stranger-adds`：陌生人與配角照頻率自己來。一份 standing job（`stranger-adds`）＋一條每天到點的循環任務；
 *   到點看到 `nextAt` 還沒到就安靜跳過（多數日子不叫 LLM）。這一輪誰來、提示詞，都是本機上次刷新時挑好組好的。
 *
 * 往這裡加代碼前先確認：不 import 任何帶瀏覽器依賴的模塊。`pnpm build:workers` 會把這份打進 amsg worker bundle。
 */

export const ALT_DECIDE_KIND = 'alt-decide';
export const ALT_DECIDE_RESULT_KIND = 'alt-decide';
export const STRANGER_ADDS_KIND = 'stranger-adds';
export const STRANGER_ADDS_RESULT_KIND = 'stranger-adds';

/** 雲端一次最多等多久 */
export const NEW_FRIENDS_LLM_TIMEOUT_MS = 180_000;
/** 通知內文裡的招呼最多幾個字 */
const NOTICE_GREETING_MAX = 60;

export interface NewFriendsMessage { role: 'system' | 'user'; content: string }

const isObj = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);

const parseMessages = (raw: unknown): NewFriendsMessage[] | null => {
    if (!Array.isArray(raw) || !raw.length) return null;
    const out: NewFriendsMessage[] = [];
    for (const m of raw) {
        if (!isObj(m) || typeof m.content !== 'string' || (m.role !== 'system' && m.role !== 'user')) return null;
        out.push({ role: m.role, content: m.content });
    }
    return out;
};

const readJson = (raw: unknown): unknown => {
    if (typeof raw !== 'string') return raw;
    try { return JSON.parse(raw); } catch { return null; }
};

/**
 * 從模型原文裡撈出第一個 JSON 物件（worker 只拿來決定通知寫什麼、像不像樣；本機用 safeApi 的 extractJson 那套正式解析）。
 * 去掉思考標籤和程式碼框，從第一個 `{` 起找配對的 `}`，字串裡的括號不算。
 */
export function looseJsonObject(raw: string): Record<string, unknown> | null {
    const text = String(raw ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '').replace(/```(?:json)?/gi, '');
    for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
        let depth = 0;
        let inStr = false;
        let esc = false;
        for (let i = start; i < text.length; i++) {
            const ch = text[i];
            if (inStr) {
                if (esc) esc = false;
                else if (ch === '\\') esc = true;
                else if (ch === '"') inStr = false;
                continue;
            }
            if (ch === '"') inStr = true;
            else if (ch === '{') depth++;
            else if (ch === '}' && --depth === 0) {
                try {
                    const obj = JSON.parse(text.slice(start, i + 1));
                    if (isObj(obj)) return obj;
                } catch { /* 這一段不是，往後找 */ }
                break;
            }
        }
    }
    return null;
}

const str = (v: unknown, max: number): string =>
    (typeof v === 'string' ? v.trim().replace(/^[「『"“]|[」』"”]$/g, '').trim() : '').slice(0, max);

const noticeBody = (greeting: string): string => {
    const g = str(greeting, NOTICE_GREETING_MAX + 1);
    return g ? `想加你好友：${g.length > NOTICE_GREETING_MAX ? `${g.slice(0, NOTICE_GREETING_MAX)}…` : g}` : '想加你好友';
};

export interface NewFriendsNotice { title: string; body: string }

// ─── 時間 ──────────────────────────────────────────

const pad = (n: number) => String(n).padStart(2, '0');

/** 某時區裡的日期與一天裡第幾分鐘 */
export function zonedClock(tzId: string, ms: number): { dateKey: string; minutes: number } {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: tzId, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(ms));
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    return { dateKey: `${map.year}-${map.month}-${map.day}`, minutes: Number(map.hour) * 60 + Number(map.minute) };
}

/** 那個時區在某一刻的牆鐘時間（'YYYY-MM-DDTHH:MM:00'），排一次性任務用 */
export function wallTimeAt(tzId: string, ms: number): string {
    const { dateKey, minutes } = zonedClock(tzId, ms);
    return `${dateKey}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`;
}

/** 陌生人那條每天幾點到點：10:00～22:00 之間，照身份卡挑（每次算都一樣） */
export function strangerFireTime(seed: string): string {
    let h = 2166136261;
    for (const ch of `${seed}|stranger-adds`) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); }
    const at = 10 * 60 + ((h >>> 0) % (12 * 60));
    return `${pad(Math.floor(at / 60))}:${pad(at % 60)}`;
}

/** 下一次到點的牆鐘時刻：今天的還沒過就今天，不然明天 */
export function nextDailyFire(tzId: string, hm: string, nowMs: number): string {
    const { dateKey, minutes } = zonedClock(tzId, nowMs);
    const [hh, mm] = hm.split(':').map(Number);
    let day = dateKey;
    if (hh * 60 + mm <= minutes + 2) {
        const [y, m, d] = dateKey.split('-').map(Number);
        const t = new Date(Date.UTC(y, m - 1, d + 1));
        day = `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`;
    }
    return `${day}T${hm}:00`;
}

// ─── 小號的判斷（一次性） ─────────────────────────────

export interface AltDecideJob {
    v: 1;
    jobId: string;
    ownerId: string;
    ownerName: string;
    /** 本人這條線的你（小號要加的就是這張卡） */
    personaKey: string;
    /** 照哪一筆總結想的 */
    memoryId: string;
    memoryDate: string;
    messages: NewFriendsMessage[];
    /** 交出去那一刻：能（再）來加你的小號、還能不能開新的、總開關開著沒（只拿來決定通知；本機收件時照當下重算） */
    addable: string[];
    canOpen: boolean;
    addsOn: boolean;
    /** 有人要來加你時彈通知 */
    notify: boolean;
    createdAt: number;
}

export const altDecideJobKey = (jobId: string): string => `alt-decide:${jobId}`;

export function parseAltDecideJob(raw: unknown): AltDecideJob | null {
    const o = readJson(raw);
    if (!isObj(o) || o.v !== 1) return null;
    if (typeof o.jobId !== 'string' || !o.jobId || typeof o.ownerId !== 'string' || !o.ownerId) return null;
    if (typeof o.personaKey !== 'string' || typeof o.memoryId !== 'string' || !o.memoryId) return null;
    const messages = parseMessages(o.messages);
    if (!messages) return null;
    return {
        v: 1, jobId: o.jobId, ownerId: o.ownerId, ownerName: typeof o.ownerName === 'string' ? o.ownerName : '',
        personaKey: o.personaKey, memoryId: o.memoryId, memoryDate: typeof o.memoryDate === 'string' ? o.memoryDate : '',
        messages,
        addable: Array.isArray(o.addable) ? o.addable.filter((s): s is string => typeof s === 'string') : [],
        canOpen: o.canOpen === true, addsOn: o.addsOn === true, notify: o.notify !== false,
        createdAt: typeof o.createdAt === 'number' ? o.createdAt : 0,
    };
}

/** 想完了：模型原文像不像樣（要有 thought、open、add 其中一格） */
export function altDecideLooksValid(raw: string): boolean {
    const o = looseJsonObject(raw);
    return !!o && ('thought' in o || 'open' in o || 'add' in o);
}

/**
 * 想完了要不要彈通知：用小號（再）加你、或開了新的小號而且馬上來加你。標題是小號的名字（你不知道是誰），
 * 沒人來就不彈（開了小號不加你是上帝視角的事）。
 */
export function altDecideNotice(raw: string, job: Pick<AltDecideJob, 'addable' | 'canOpen' | 'addsOn' | 'notify'>): NewFriendsNotice | null {
    if (!job.notify || !job.addsOn) return null;
    const o = looseJsonObject(raw);
    if (!o) return null;
    if (Array.isArray(o.add)) {
        for (const x of o.add) {
            if (!isObj(x)) continue;
            const name = str(x.alt ?? x.name, 20);
            if (name && job.addable.includes(name)) return { title: name, body: noticeBody(str(x.greeting, 200)) };
        }
    }
    if (job.canOpen && isObj(o.open)) {
        const name = str(o.open.name, 20);
        const greeting = str(o.open.greeting, 200);
        if (name && greeting) return { title: name, body: noticeBody(greeting) };
    }
    return null;
}

export interface AltDecideResult {
    resultKind: typeof ALT_DECIDE_RESULT_KIND;
    v: 1;
    jobId: string;
    ownerId: string;
    personaKey: string;
    memoryId: string;
    memoryDate: string;
    raw: string;
    /** 雲端有沒有彈通知（本機落地時申請照這個決定當場到） */
    notified: boolean;
    generatedAt: number;
}

export function buildAltDecideResult(args: Omit<AltDecideResult, 'resultKind' | 'v'>): AltDecideResult {
    return { resultKind: ALT_DECIDE_RESULT_KIND, v: 1, ...args };
}

export function parseAltDecideResult(raw: unknown): AltDecideResult | null {
    if (!isObj(raw) || raw.resultKind !== ALT_DECIDE_RESULT_KIND || raw.v !== 1) return null;
    if (typeof raw.jobId !== 'string' || typeof raw.ownerId !== 'string' || !raw.ownerId) return null;
    if (typeof raw.memoryId !== 'string' || typeof raw.raw !== 'string') return null;
    return {
        resultKind: ALT_DECIDE_RESULT_KIND, v: 1,
        jobId: raw.jobId, ownerId: raw.ownerId, personaKey: typeof raw.personaKey === 'string' ? raw.personaKey : '',
        memoryId: raw.memoryId, memoryDate: typeof raw.memoryDate === 'string' ? raw.memoryDate : '',
        raw: raw.raw, notified: raw.notified === true,
        generatedAt: typeof raw.generatedAt === 'number' ? raw.generatedAt : 0,
    };
}

// ─── 陌生人自己來（standing job） ───────────────────────

/** standing job 的 key（一個人一份：目標是現在用的那張卡） */
export const STRANGER_ADDS_JOB_KEY = 'stranger-adds';
/** 任務 metadata 上的 job 編號 */
export const STRANGER_ADDS_JOB_ID = 'stranger-adds';
/** 雲端自己記的：哪一份 job 已經跑過（同一份只跑一次，本機收下結果、排好下一次再刷新） */
export const STRANGER_ADDS_LOG_KEY = 'stranger-adds-log';

export interface StrangerAddsPlan {
    /** seen：世界裡的人想一想要不要來；new：照某位角色的世界生一個路人 */
    source: 'seen' | 'new';
    /** seen：來的那位；new：照誰的世界生 */
    charId: string;
    charName: string;
    messages: NewFriendsMessage[];
    temperature: number;
    maxTokens: number;
    /** 被拒過、這次是再來 */
    retry: boolean;
}

export interface StrangerAddsJob {
    v: 1;
    personaKey: string;
    tzId: string;
    refreshedAt: number;
    /** 到這個時刻才來（UserProfile.strangerAdds.nextAt） */
    nextAt: number;
    /** 現在認的那條任務（舊的、孤兒任務到點看到對不上就跳過） */
    taskUuid?: string;
    /** 這一輪誰來；null＝這一輪不來（這張卡還有陌生人的申請沒回） */
    plan: StrangerAddsPlan | null;
    notify: boolean;
}

export function parseStrangerAddsJob(raw: unknown): StrangerAddsJob | null {
    const o = readJson(raw);
    if (!isObj(o) || o.v !== 1) return null;
    if (typeof o.personaKey !== 'string' || typeof o.tzId !== 'string' || !o.tzId) return null;
    if (typeof o.refreshedAt !== 'number' || typeof o.nextAt !== 'number') return null;
    let plan: StrangerAddsPlan | null = null;
    if (isObj(o.plan)) {
        const p = o.plan;
        const messages = parseMessages(p.messages);
        if ((p.source !== 'seen' && p.source !== 'new') || typeof p.charId !== 'string' || !p.charId || !messages) return null;
        plan = {
            source: p.source, charId: p.charId, charName: typeof p.charName === 'string' ? p.charName : '', messages,
            temperature: typeof p.temperature === 'number' ? p.temperature : 0.9,
            maxTokens: typeof p.maxTokens === 'number' ? p.maxTokens : 1200,
            retry: p.retry === true,
        };
    }
    return {
        v: 1, personaKey: o.personaKey, tzId: o.tzId, refreshedAt: o.refreshedAt, nextAt: o.nextAt,
        ...(typeof o.taskUuid === 'string' ? { taskUuid: o.taskUuid } : {}),
        plan, notify: o.notify !== false,
    };
}

export interface StrangerAddsLog {
    /** 跑過的那一份 job（refreshedAt） */
    refreshedAt: number;
    at: number;
}

export function parseStrangerAddsLog(raw: string | null | undefined): StrangerAddsLog | null {
    const o = readJson(raw);
    return isObj(o) && typeof o.refreshedAt === 'number' && typeof o.at === 'number' ? { refreshedAt: o.refreshedAt, at: o.at } : null;
}

export type StrangerAddsFireDecision = { ok: true } | { ok: false; reason: string };

/** worker 到點的判斷：有人可來、是現在認的任務、到時間了、這一份還沒跑過 */
export function decideStrangerAddsFire(job: StrangerAddsJob, taskUuid: string | null | undefined, nowMs: number, log: StrangerAddsLog | null): StrangerAddsFireDecision {
    if (!job.plan) return { ok: false, reason: 'no-plan' };
    if (job.taskUuid && taskUuid && job.taskUuid !== taskUuid) return { ok: false, reason: 'stale-task' };
    if (nowMs < job.nextAt) return { ok: false, reason: 'not-due' };
    if (log && log.refreshedAt === job.refreshedAt) return { ok: false, reason: 'already-ran' };
    return { ok: true };
}

/** 回來的東西像不像樣：世界裡的人要說清楚來不來；新的路人要有名字和招呼 */
export function strangerAddsLooksValid(source: StrangerAddsPlan['source'], raw: string): boolean {
    const o = looseJsonObject(raw);
    if (!o) return false;
    if (source === 'seen') return 'come' in o || 'greeting' in o;
    const c = Array.isArray(o.characters) && isObj(o.characters[0]) ? o.characters[0] : o;
    return !!str(c.name, 20) && !!str(c.greeting ?? c.message ?? o.greeting, 200);
}

/** 有人來就彈通知（世界裡的人：說要來而且寫了招呼；新的路人：名字＋招呼） */
export function strangerAddsNotice(plan: StrangerAddsPlan, raw: string, notify: boolean): NewFriendsNotice | null {
    if (!notify) return null;
    const o = looseJsonObject(raw);
    if (!o) return null;
    if (plan.source === 'seen') {
        const come = o.come === true || o.come === 'true' || o.add === true;
        const greeting = str(o.greeting ?? o.message, 200);
        return come && greeting ? { title: plan.charName, body: noticeBody(greeting) } : null;
    }
    const c = Array.isArray(o.characters) && isObj(o.characters[0]) ? o.characters[0] : o;
    const name = str(c.name, 20);
    const greeting = str(c.greeting ?? c.message ?? o.greeting, 200);
    return name && greeting ? { title: name, body: noticeBody(greeting) } : null;
}

export interface StrangerAddsResult {
    resultKind: typeof STRANGER_ADDS_RESULT_KIND;
    v: 1;
    personaKey: string;
    source: StrangerAddsPlan['source'];
    charId: string;
    raw: string;
    retry: boolean;
    notified: boolean;
    jobRefreshedAt: number;
    generatedAt: number;
}

export function buildStrangerAddsResult(args: Omit<StrangerAddsResult, 'resultKind' | 'v'>): StrangerAddsResult {
    return { resultKind: STRANGER_ADDS_RESULT_KIND, v: 1, ...args };
}

export function parseStrangerAddsResult(raw: unknown): StrangerAddsResult | null {
    if (!isObj(raw) || raw.resultKind !== STRANGER_ADDS_RESULT_KIND || raw.v !== 1) return null;
    if (typeof raw.personaKey !== 'string' || (raw.source !== 'seen' && raw.source !== 'new')) return null;
    if (typeof raw.charId !== 'string' || !raw.charId || typeof raw.raw !== 'string') return null;
    return {
        resultKind: STRANGER_ADDS_RESULT_KIND, v: 1,
        personaKey: raw.personaKey, source: raw.source, charId: raw.charId, raw: raw.raw,
        retry: raw.retry === true, notified: raw.notified === true,
        jobRefreshedAt: typeof raw.jobRefreshedAt === 'number' ? raw.jobRefreshedAt : 0,
        generatedAt: typeof raw.generatedAt === 'number' ? raw.generatedAt : 0,
    };
}
