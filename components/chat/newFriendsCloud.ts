/**
 * 新的朋友的雲端那條路（plans/new-friends.md 第 4 批）：App 關著，小號和陌生人也會來加你，來的時候彈通知。
 * 契約在 utils/newFriendsCloudJob.ts，worker 側在 worker/amsg/src/newFriendsFire.ts。
 *
 * - 小號的判斷（`alt-decide`）：每日總結寫好時，本機照第 2 批那套把提示詞組好（altDecideRun 的 prepareAltDecide），
 *   交得出去就排一條 10～40 分鐘後跑一次的後台任務；到點雲端叫模型，有小號要來加你就彈通知。結果回來照 applyAltDecision
 *   落地（開小號、排申請都走 ALT_ACTION_EVENT，申請當場到）。交出去還沒回來的記在本機，這段時間本機不再想同一筆。
 * - 陌生人自己來（`stranger-adds`）：一份 standing job＋一條每天到點的任務。這一輪誰來、提示詞是本機對帳時挑好組好的
 *   （strangerRun 的 planStrangerAuto），到點看 nextAt 到了沒；回來照 applyStrangerAuto 落地、排好下一次。
 *   雲端接手的時候本機的 tick 不跑「到了」那一步（免得兩邊各來一個）；接不了（沒連 Worker、Worker 太舊、總開關關、
 *   這個開關關）就照舊本機跑。
 * - 能不能交：總開關開著、連上了、`ActiveMsg2GlobalConfig.newFriendsCloud` 沒關、這次的 API 配得齊、Worker 認得那一種。
 * - 結果落地要用 OSContext 的角色與寫入（bindNewFriendsCloud）；還沒綁好（開機補收太早）就先不銷帳，下次再來。
 */
import type { ActiveMsg2GlobalConfig, APIConfig, CharacterProfile, GroupProfile, UserProfile } from '../../types';
import { ActiveMsgClient } from '../../utils/activeMsgClient';
import { ActiveMsgStore } from '../../utils/activeMsgStore';
import { isAmsg2WorkerActive, isAmsgMasterPausedSync } from '../../utils/amsgGlobalGate';
import { charCredId, toCredentialValue } from '../../utils/amsgLlmCredentials';
import { isOnStage } from '../../utils/castRole';
import { isPersonaLinesEnabled } from '../../utils/devDebug';
import { strangerAddsOn } from '../../utils/newFriends';
import { globalPersonaKey, REAL_IDENTITY_PERSONA_ID } from '../../utils/userPersona';
import { canSeekPersona, hasPendingIncoming, nextStrangerAt, strangerAddsSettings } from '../../utils/strangerFriend';
import {
    ALT_DECIDE_KIND, STRANGER_ADDS_JOB_ID, STRANGER_ADDS_JOB_KEY, STRANGER_ADDS_KIND,
    altDecideJobKey, nextDailyFire, parseAltDecideResult, parseStrangerAddsResult, strangerFireTime, wallTimeAt,
    type AltDecideJob, type StrangerAddsJob,
} from '../../utils/newFriendsCloudJob';
import { trackEvent } from '../../utils/analytics';
import { resolveNewFriendsCloud } from '../../utils/newFriendsCloudSettings';
import type { AmsgResultContext } from '../../utils/amsgResults';
import { ALT_DECIDE_MAX_TOKENS, ALT_DECIDE_TEMPERATURE, applyAltDecision, type AltDecidePrep } from './altDecideRun';
import { applyStrangerAuto, planStrangerAuto, type StrangerDeps } from './strangerRun';

const HEADER = '🙋 [新的朋友:雲端]';
const HOUR = 3600_000;
/** 結果晚到太多就不用了 */
const RESULT_MAX_AGE_MS = 3 * 24 * HOUR;

// ─── 開關（utils/newFriendsCloudSettings.ts） ─────────────

export { patchNewFriendsCloud, resolveNewFriendsCloud, type NewFriendsCloudSwitches } from '../../utils/newFriendsCloudSettings';

// ─── 跟 OSContext 綁 ───────────────────────────────

type CharUpdate = Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>);

export interface NewFriendsCloudDeps {
    characters: () => CharacterProfile[];
    groups: () => GroupProfile[];
    profileBase: () => UserProfile;
    apiConfig: () => APIConfig;
    updateCharacter: (id: string, patch: CharUpdate) => void;
    addCharacters: (chars: CharacterProfile[]) => Promise<void>;
    updateUserProfile: (fn: (prev: UserProfile) => Partial<UserProfile>) => unknown;
}

let bound: NewFriendsCloudDeps | null = null;

/** OSContext 掛上時綁、卸下時解（回傳解綁） */
export function bindNewFriendsCloud(deps: NewFriendsCloudDeps): () => void {
    bound = deps;
    return () => { if (bound === deps) bound = null; };
}

const strangerDeps = (d: NewFriendsCloudDeps): StrangerDeps => ({
    characters: d.characters(), groups: d.groups(), profileBase: d.profileBase(), apiConfig: d.apiConfig(),
    updateCharacter: d.updateCharacter, addCharacters: d.addCharacters,
});

// ─── 能不能交 ──────────────────────────────────────

export type NewFriendsCloudGate = 'ok' | 'off' | 'paused' | 'no-worker' | 'no-api' | 'unsupported' | 'unknown';

async function loadConfig(): Promise<ActiveMsg2GlobalConfig | null> {
    try { return await ActiveMsgStore.getGlobalConfig(); } catch { return null; }
}

export async function newFriendsCloudGate(kind: string, api: { baseUrl?: string; apiKey?: string; model?: string }, config?: ActiveMsg2GlobalConfig | null): Promise<NewFriendsCloudGate> {
    const c = config === undefined ? await loadConfig() : config;
    if (!c?.workerUrl?.trim() || !c.initializedAt) return 'no-worker';
    if (!isAmsg2WorkerActive(c)) return 'paused';
    if (!resolveNewFriendsCloud(c).enabled) return 'off';
    if (!toCredentialValue(api)) return 'no-api';
    const support = await ActiveMsgClient.probeBackgroundJobKind(kind).catch(() => 'unknown' as const);
    return support === 'supported' ? 'ok' : support === 'unknown' ? 'unknown' : 'unsupported';
}

const deviceTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const readJson = <T,>(key: string, fallback: T): T => {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
};
const writeJson = (key: string, value: unknown): void => {
    try {
        if (value == null) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(value));
    } catch { /* 存不了就下次重排 */ }
};

const newJobId = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

// ─── 小號的判斷 ─────────────────────────────────────

const ALT_PENDING_KEY = 'soren_alt_decide_cloud_v1';
/** 交出去多久還算「雲端在想」（到點最多 40 分鐘＋重試＋補收的延遲；過了就當沒了，本機可以再想別的那筆） */
const ALT_PENDING_STALE_MS = 6 * HOUR;
/** 第一次想：10～40 分鐘後（跟本機那條路申請到的時間一樣） */
const ALT_DELAY_MIN: [number, number] = [10, 40];

export interface AltDecidePending { jobId: string; ownerId: string; ownerName: string; memoryId: string; at: number; fireAt: number }

const readAltPending = (): Record<string, AltDecidePending> => readJson<Record<string, AltDecidePending>>(ALT_PENDING_KEY, {});

/** 這一筆總結正交給雲端在想（本機別再想一次） */
export function altDecideCloudPending(ownerId: string, memoryId: string, now = Date.now()): boolean {
    return Object.values(readAltPending()).some(p => p.ownerId === ownerId && p.memoryId === memoryId && now - p.at < ALT_PENDING_STALE_MS);
}

/** 新的朋友頁上帝視角：誰過一陣子會在雲端想 */
export function listAltDecidePending(now = Date.now()): AltDecidePending[] {
    return Object.values(readAltPending()).filter(p => now - p.at < ALT_PENDING_STALE_MS).sort((a, b) => a.fireAt - b.fireAt);
}

const takeAltPending = (jobId: string): AltDecidePending | null => {
    const all = readAltPending();
    const hit = all[jobId] || null;
    const now = Date.now();
    for (const [id, p] of Object.entries(all)) if (id === jobId || now - p.at > RESULT_MAX_AGE_MS) delete all[id];
    writeJson(ALT_PENDING_KEY, all);
    return hit;
};

/** 交給雲端想；交出去了回 true（本機就不想了），交不出去回 false */
export async function submitAltDecideCloud(prep: AltDecidePrep, profileBase: UserProfile, now = Date.now()): Promise<boolean> {
    const config = await loadConfig();
    const gate = await newFriendsCloudGate(ALT_DECIDE_KIND, prep.api, config);
    if (gate !== 'ok') return false;
    const value = toCredentialValue(prep.api)!;
    const tz = deviceTz();
    const [lo, hi] = ALT_DELAY_MIN;
    const fireAt = now + Math.round((lo + (hi - lo) * Math.random()) * 60_000);
    const jobId = newJobId();
    const job: AltDecideJob = {
        v: 1, jobId, ownerId: prep.char.id, ownerName: prep.char.name, personaKey: prep.personaKey,
        memoryId: prep.memory.id, memoryDate: (prep.memory.date || '').slice(0, 10), messages: prep.messages,
        addable: prep.scope.addable.map(a => a.name), canOpen: prep.scope.room > 0, addsOn: prep.addsOn && strangerAddsOn(profileBase),
        notify: resolveNewFriendsCloud(config).notify, createdAt: now,
    };
    try {
        await ActiveMsgClient.scheduleBackgroundJob({
            kind: ALT_DECIDE_KIND, charId: prep.char.id, charName: prep.char.name,
            jobKey: altDecideJobKey(jobId), jobId, jobInput: job,
            credRow: { credId: charCredId(prep.char.id, 'friends'), value },
            temperature: ALT_DECIDE_TEMPERATURE, maxTokens: ALT_DECIDE_MAX_TOKENS,
            once: { firstSendTime: wallTimeAt(tz, fireAt), tzId: tz },
        });
    } catch (error) {
        console.warn(HEADER, `${prep.char.name} 的小號判斷交不出去，改在本機想`, error);
        trackEvent('新的朋友交给云端', { 种类: '小号的判断', 结果: '交不出去' });
        return false;
    }
    const all = readAltPending();
    all[jobId] = { jobId, ownerId: prep.char.id, ownerName: prep.char.name, memoryId: prep.memory.id, at: now, fireAt };
    writeJson(ALT_PENDING_KEY, all);
    trackEvent('新的朋友交给云端', { 种类: '小号的判断', 结果: '交了' });
    console.log(HEADER, `${prep.char.name} 會在 ${new Date(fireAt).toLocaleTimeString()} 左右想要不要開小號（任務 ${jobId}）`);
    return true;
}

/** 消化一條 `alt-decide` 結果；回 true＝可以銷帳 */
export async function applyAltDecideResult(payload: unknown, context?: AmsgResultContext): Promise<boolean> {
    const r = parseAltDecideResult(payload);
    if (!r) {
        console.warn(HEADER, '小號判斷的結果形狀認不出來，丟棄', payload);
        return true;
    }
    if (!bound) return false; // 開機補收太早，OSContext 還沒綁：下次再來
    const at = r.generatedAt || context?.createdAt || Date.now();
    takeAltPending(r.jobId);
    if (Date.now() - (context?.createdAt || at) > RESULT_MAX_AGE_MS) {
        console.warn(HEADER, '小號判斷的結果太舊，丟棄');
        return true;
    }
    const chars = bound.characters();
    const owner = chars.find(c => c.id === r.ownerId);
    if (!owner || owner.altOf) return true; // 角色刪了
    if (owner.altThought?.memoryId === r.memoryId) return true; // 已經照這筆想過了（本機想了、或同一份送到兩次）
    if (!isPersonaLinesEnabled()) return true;
    const thought = applyAltDecision({
        owner, characters: chars, profileBase: bound.profileBase(), raw: r.raw,
        memory: { id: r.memoryId, date: r.memoryDate }, personaKey: r.personaKey || owner.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID,
        now: at, updateCharacter: bound.updateCharacter, arriveNow: true, where: 'cloud',
    });
    if (!thought) console.warn(HEADER, `${owner.name} 的小號判斷沒看懂，這次當沒想`);
    return true;
}

// ─── 陌生人自己來 ───────────────────────────────────

const STRANGER_STORE_KEY = 'soren_stranger_adds_cloud_v1';
const STRANGER_LANDED_KEY = 'soren_stranger_adds_cloud_landed_v1';
/** job 多久沒刷就一定重傳（amsg:job 只活 3 天） */
const JOB_REFRESH_MS = 20 * HOUR;
/** 雲端那份多久沒刷新，本機就不再當它在接手 */
const COVER_MS = 26 * HOUR;

interface StrangerCloudRecord {
    taskUuid: string;
    personaKey: string;
    /** 這份 job 的 nextAt（跟現在的一樣才算雲端在接手） */
    nextAt: number;
    charId: string;
    source: 'seen' | 'new';
    credId: string;
    fireAt: string;
    tzId: string;
    temperature: number;
    maxTokens: number;
    jobAt: number;
    sig: string;
}

const readStrangerRecord = (): StrangerCloudRecord | null => {
    const r = readJson<StrangerCloudRecord | null>(STRANGER_STORE_KEY, null);
    return r && typeof r.taskUuid === 'string' ? r : null;
};

/** 現在是不是雲端在接手（本機的 tick 照它決定「到了」那一步跑不跑） */
export function strangerCloudCovers(profile: UserProfile, now = Date.now()): boolean {
    const rec = readStrangerRecord();
    if (!rec || isAmsgMasterPausedSync()) return false;
    const s = strangerAddsSettings(profile);
    return rec.personaKey === globalPersonaKey(profile) && rec.nextAt === s.nextAt && now - rec.jobAt < COVER_MS;
}

/** 新的朋友頁顯示用：雲端每天幾點看一次（沒在接手就 null） */
export function strangerCloudStatus(profile: UserProfile, now = Date.now()): { fireAt: string } | null {
    if (!strangerCloudCovers(profile, now)) return null;
    return { fireAt: readStrangerRecord()!.fireAt };
}

let strangerDirty = false;
/** 有東西變了（你回了申請、改了頻率…）：下一輪重挑、重傳 */
export function markStrangerCloudDirty(): void { strangerDirty = true; }

async function teardownStranger(rec: StrangerCloudRecord | null): Promise<void> {
    if (!rec) return;
    await ActiveMsgClient.cancelTask(rec.taskUuid).catch(e => console.warn(HEADER, '取消陌生人任務失敗（可能已經沒了）', e));
    await ActiveMsgClient.clearBackgroundJobInput(STRANGER_ADDS_JOB_KEY).catch(() => {});
    writeJson(STRANGER_STORE_KEY, null);
}

/** 上次挑的那位還能不能來（不能就重挑） */
function planStillValid(rec: StrangerCloudRecord, chars: CharacterProfile[], personaKey: string): boolean {
    const c = chars.find(x => x.id === rec.charId);
    if (!c || !isOnStage(c)) return false;
    return rec.source === 'seen' ? canSeekPersona(c, personaKey) : !c.altOf;
}

let syncing = false;

/**
 * 陌生人自己來跟雲端對一次帳：該排的排、該取消的取消、該重傳的重傳。頁面開著時跟本機 tick 一起跑，離開頁面前也跑一次。
 */
export async function syncStrangerAddsCloud(now = Date.now()): Promise<void> {
    const d = bound;
    // 總開關關著：雲端的任務不動（排著的留著），打開後下一輪再對帳
    if (!d || syncing || isAmsgMasterPausedSync()) return;
    syncing = true;
    try {
        const profile = d.profileBase();
        const chars = d.characters();
        const rec = readStrangerRecord();
        const personaKey = globalPersonaKey(profile);
        const s = strangerAddsSettings(profile);
        const config = await loadConfig();
        const switches = resolveNewFriendsCloud(config);
        const wanted = isPersonaLinesEnabled() && strangerAddsOn(profile) && s.frequency !== 'off' && (s.seen || s.fresh)
            && typeof s.nextAt === 'number' && switches.enabled;
        if (!wanted) { await teardownStranger(rec); return; }
        const pending = hasPendingIncoming(chars, personaKey);
        const sig = JSON.stringify([personaKey, s.frequency, s.seen, s.fresh, s.nextAt, pending, switches.notify]);
        if (rec && rec.sig === sig && !strangerDirty && now - rec.jobAt < JOB_REFRESH_MS && planStillValid(rec, chars, personaKey)) return;
        strangerDirty = false;
        // 這張卡還有陌生人的申請沒回（本機也不叫新的）、或沒人能來：雲端先撤，之後再排
        const plan = pending ? { kind: 'pending' as const } : await planStrangerAuto(strangerDeps(d), now);
        if (plan.kind !== 'plan') { await teardownStranger(rec); return; }
        const gate = await newFriendsCloudGate(STRANGER_ADDS_KIND, plan.call.api, config);
        if (gate === 'unknown') return; // 問不到：這一輪不動
        if (gate !== 'ok') { await teardownStranger(rec); return; }
        const value = toCredentialValue(plan.call.api)!;
        const credRow = { credId: charCredId(plan.char.id, plan.source === 'seen' ? 'friends' : 'stranger'), value };
        const tz = deviceTz();
        const fireAt = strangerFireTime(personaKey);
        const job: StrangerAddsJob = {
            v: 1, personaKey, tzId: tz, refreshedAt: Date.now(), nextAt: s.nextAt!,
            plan: {
                source: plan.source, charId: plan.char.id, charName: plan.char.name, messages: plan.call.messages,
                temperature: plan.call.temperature, maxTokens: plan.call.maxTokens, retry: plan.retry,
            },
            notify: switches.notify,
        };
        const needTask = !rec || rec.charId !== plan.char.id || rec.credId !== credRow.credId || rec.fireAt !== fireAt || rec.tzId !== tz
            || rec.temperature !== plan.call.temperature || rec.maxTokens !== plan.call.maxTokens;
        try {
            let taskUuid = rec?.taskUuid || '';
            if (needTask) {
                if (rec) await ActiveMsgClient.cancelTask(rec.taskUuid).catch(e => console.warn(HEADER, '取消舊的陌生人任務失敗（可能已經沒了）', e));
                const { uuid } = await ActiveMsgClient.scheduleBackgroundJob({
                    kind: STRANGER_ADDS_KIND, charId: plan.char.id, charName: plan.char.name,
                    jobKey: STRANGER_ADDS_JOB_KEY, jobId: STRANGER_ADDS_JOB_ID, jobInput: job, credRow,
                    temperature: plan.call.temperature, maxTokens: plan.call.maxTokens,
                    recurring: { firstSendTime: nextDailyFire(tz, fireAt, Date.now()), recurrenceType: 'daily', tzId: tz },
                });
                taskUuid = uuid;
                trackEvent('新的朋友交给云端', { 种类: '陌生人自己来', 结果: '交了' });
                console.log(`${HEADER} 陌生人自己來排好了：每天 ${fireAt} 看一次（任務 ${uuid}）`);
            } else {
                // 任務留著，只換 API（換了 Key 也跟著換）
                await ActiveMsgClient.putLlmCredentials([credRow]);
            }
            job.taskUuid = taskUuid;
            await ActiveMsgClient.putBackgroundJobInput(STRANGER_ADDS_JOB_KEY, job);
            const next: StrangerCloudRecord = {
                taskUuid, personaKey, nextAt: s.nextAt!, charId: plan.char.id, source: plan.source, credId: credRow.credId,
                fireAt, tzId: tz, temperature: plan.call.temperature, maxTokens: plan.call.maxTokens, jobAt: job.refreshedAt, sig,
            };
            writeJson(STRANGER_STORE_KEY, next);
        } catch (error) {
            console.warn(HEADER, '陌生人自己來沒交成，這輪先在本機', error);
            if (needTask) trackEvent('新的朋友交给云端', { 种类: '陌生人自己来', 结果: '交不出去' });
            strangerDirty = true;
            // 任務可能換到一半：舊的那條已經取消就別再當雲端在接手
            if (needTask && rec) writeJson(STRANGER_STORE_KEY, null);
        }
    } finally {
        syncing = false;
    }
}

const wasStrangerLanded = (refreshedAt: number): boolean => readJson<number[]>(STRANGER_LANDED_KEY, []).includes(refreshedAt);
const markStrangerLanded = (refreshedAt: number): void => {
    const list = readJson<number[]>(STRANGER_LANDED_KEY, []).filter(x => x !== refreshedAt);
    list.push(refreshedAt);
    writeJson(STRANGER_LANDED_KEY, list.slice(-30));
};

/** 消化一條 `stranger-adds` 結果；回 true＝可以銷帳 */
export async function applyStrangerAddsResult(payload: unknown, context?: AmsgResultContext): Promise<boolean> {
    const r = parseStrangerAddsResult(payload);
    if (!r) {
        console.warn(HEADER, '陌生人的結果形狀認不出來，丟棄', payload);
        return true;
    }
    if (!bound) return false; // 開機補收太早：下次再來
    if (wasStrangerLanded(r.jobRefreshedAt)) return true;
    const at = r.generatedAt || context?.createdAt || Date.now();
    if (Date.now() - (context?.createdAt || at) > RESULT_MAX_AGE_MS) {
        console.warn(HEADER, '陌生人的結果太舊，丟棄');
        markStrangerLanded(r.jobRefreshedAt);
        return true;
    }
    const profile = bound.profileBase();
    const s = strangerAddsSettings(profile);
    // 這份 job 之後本機已經來過一次（雲端沒接手的那陣子）：不再來第二個
    if (s.lastAt && s.lastAt > r.jobRefreshedAt) {
        markStrangerLanded(r.jobRefreshedAt);
        return true;
    }
    markStrangerLanded(r.jobRefreshedAt);
    // 不管來沒來，這一輪算過了：排好下一次
    await bound.updateUserProfile(prev => {
        const st = strangerAddsSettings(prev);
        return { strangerAdds: { ...prev.strangerAdds, lastAt: at, nextAt: nextStrangerAt(st.frequency, at) } };
    });
    markStrangerCloudDirty();
    const chars = bound.characters();
    const char = chars.find(c => c.id === r.charId);
    if (!char || !isPersonaLinesEnabled() || !strangerAddsOn(profile)) return true;
    // 這段時間你自己叫了一個來、還沒回：不再疊一個
    if (hasPendingIncoming(chars, r.personaKey)) return true;
    try {
        const res = await applyStrangerAuto({
            deps: strangerDeps(bound), personaKey: r.personaKey, source: r.source, char, raw: r.raw, now: at, arriveAt: at, where: 'cloud',
        });
        console.log(HEADER, '陌生人的結果收下了：', res.ok ? `${res.char.name} 來加你` : res.reason);
    } catch (e) {
        console.warn(HEADER, '陌生人的結果收不下來，丟棄', e);
    }
    return true;
}
