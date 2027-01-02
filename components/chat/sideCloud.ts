/**
 * 私下找人交給雲端（plans/side-messages-lively.md 第 3 批）：本機這一半。契約在 utils/sideCloudJob.ts，
 * 雲端那串在 utils/sideCloudChain.ts（worker/amsg/src/sideThinkFire.ts 跑它），名片在 ./sideCloudCard.ts。
 *
 * - 交任務：你的私聊裡角色回你一則（applyAssistantPostProcessing 記了 noteSideThinkReply 之後），交一份「想一想」，
 *   角色回你 3 分鐘後到點。同一條線 5 秒內回好幾則只交一次；再回一次就交新的一份（舊的到點對不上 jobId，安靜跳過）。
 *   交出去的那段本機 tick 讓路（utils/sideCloudPending.ts 的 sideCloudCovers），到點半小時還沒回來就本機接手。
 * - 名片：交任務時順手把想的那位、和一串私訊可能碰到的人的名片傳上去（內容變了才傳）。
 * - 結果落地：照本機那套（deliverSidePrivate、landCloudSideDm、markSideThought），一個 jobId 只落一次。
 * - 能不能交：總開關開著、連上了、`ActiveMsg2GlobalConfig.sideCloud` 沒關、這位的 API 配得齊、Worker 認得 `side-think`。
 *   交不出去就照舊本機想（App 開著才會想）。
 */
import type { ActiveMsg2GlobalConfig, APIConfig, CharacterProfile, UserProfile } from '../../types';
import { ActiveMsgClient } from '../../utils/activeMsgClient';
import { ActiveMsgStore } from '../../utils/activeMsgStore';
import { isAmsg2WorkerActive } from '../../utils/amsgGlobalGate';
import { charCredId, toCredentialValue, type LlmCredentialRow } from '../../utils/amsgLlmCredentials';
import type { AmsgResultContext } from '../../utils/amsgResults';
import { trackEvent } from '../../utils/analytics';
import { resolveCharacterAmsgApi } from '../../utils/characterApi';
import { isChatBlocked } from '../../utils/chatBlock';
import { lineFor, lineView } from '../../utils/chatLine';
import { isPersonaLinesEnabled } from '../../utils/devDebug';
import { wallTimeAt } from '../../utils/newFriendsCloudJob';
import { pairLineId } from '../../utils/pairLine';
import {
    SIDE_CARD_REFRESH_MS, SIDE_CLOUD_DELAY_MS, SIDE_THINK_KIND, SIDE_THINK_MAX_TOKENS, SIDE_THINK_TEMPERATURE,
    parseSideThinkCloudResult, sideCardKey, sideThinkJobKey, type SideCard, type SideCloudEvent, type SideThinkJob,
} from '../../utils/sideCloudJob';
import { putSideCloudPending, readSideCloudPending, takeSideCloudPending } from '../../utils/sideCloudPending';
import { resolveSideCloud } from '../../utils/sideCloudSettings';
import { deliverSidePrivate, landCloudSideDm, readSideDmLast } from '../../utils/sideMessageRun';
import { markSideThought, readSideThinkLines, sideActsLeft, sideStoppedAt, sideThinkLineKey } from '../../utils/sideThink';
import { resolveCharTimeZone } from '../../utils/timezone';
import { buildSideCard, sideCardEligible, sideCardHash, sideCloudReach, thinkCoreTemplate } from './sideCloudCard';
import { canSideThink, sideCoreTimeOptions, sideThinkInputs } from './sideThinkRun';

const HEADER = '💌 [私下找人:雲端]';
const HOUR = 3600_000;
/** 結果晚到太多就不用了 */
const RESULT_MAX_AGE_MS = 3 * 24 * HOUR;
/** 同一條線連回好幾則，最後一則之後等這麼久才交 */
const SUBMIT_DEBOUNCE_MS = 5_000;
/** 別人的名片多久重組一次（想的那位每次都重組） */
const CARD_REBUILD_MS = 30 * 60_000;

// ─── 跟 OSContext 綁 ───────────────────────────────

type CharUpdate = Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>);

export interface SideCloudDeps {
    characters: () => CharacterProfile[];
    profileBase: () => UserProfile;
    apiConfig: () => APIConfig;
    updateCharacter: (id: string, patch: CharUpdate) => void;
}

let bound: SideCloudDeps | null = null;

/** OSContext 掛上時綁、卸下時解（回傳解綁） */
export function bindSideCloud(deps: SideCloudDeps): () => void {
    bound = deps;
    return () => { if (bound === deps) bound = null; };
}

// ─── 能不能交 ──────────────────────────────────────

export type SideCloudGate = 'ok' | 'off' | 'paused' | 'no-worker' | 'no-api' | 'unsupported' | 'unknown';

async function loadConfig(): Promise<ActiveMsg2GlobalConfig | null> {
    try { return await ActiveMsgStore.getGlobalConfig(); } catch { return null; }
}

export async function sideCloudGate(apis: Array<{ baseUrl?: string; apiKey?: string; model?: string }>, config?: ActiveMsg2GlobalConfig | null): Promise<SideCloudGate> {
    const c = config === undefined ? await loadConfig() : config;
    if (!c?.workerUrl?.trim() || !c.initializedAt) return 'no-worker';
    if (!isAmsg2WorkerActive(c)) return 'paused';
    if (!resolveSideCloud(c).enabled) return 'off';
    if (apis.some(a => !toCredentialValue(a))) return 'no-api';
    const support = await ActiveMsgClient.probeBackgroundJobKind(SIDE_THINK_KIND).catch(() => 'unknown' as const);
    return support === 'supported' ? 'ok' : support === 'unknown' ? 'unknown' : 'unsupported';
}

const deviceTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const readJson = <T,>(key: string, fallback: T): T => {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
};
const writeJson = (key: string, value: unknown): void => {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 存不了就下次重傳 */ }
};

const randId = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
    ? crypto.randomUUID().slice(0, 12)
    : Math.random().toString(36).slice(2, 14);

// ─── 名片同步 ──────────────────────────────────────

const CARDS_KEY = 'soren_side_cloud_cards_v1';
interface CardLedgerEntry { hash: string; uploadedAt: number; builtAt: number }

let syncing: Promise<void> | null = null;
let syncAgain: string | null = null;

/**
 * 想的那位、和一串私訊可能碰到的人的名片傳上去（想的那位每次重組；別人半小時重組一次；內容沒變、兩天內傳過的不重傳）。
 * 一次只跑一份；跑的時候又來一位，跑完再跑一次（只跑最後那位）。
 */
export function syncSideCards(thinkerId: string): Promise<void> {
    if (syncing) { syncAgain = thinkerId; return syncing; }
    syncing = (async () => {
        let next: string | null = thinkerId;
        while (next) {
            const id = next;
            syncAgain = null;
            try { await syncOnce(id); } catch (e) { console.warn(HEADER, '名片沒傳成', e); }
            next = syncAgain;
        }
    })().finally(() => { syncing = null; });
    return syncing;
}

async function syncOnce(thinkerId: string): Promise<void> {
    const d = bound;
    if (!d) return;
    const characters = d.characters();
    const profileBase = d.profileBase();
    const apiConfig = d.apiConfig();
    const thinker = characters.find(c => c.id === thinkerId);
    if (!sideCardEligible(thinker)) return;
    const now = Date.now();
    const ledger = readJson<Record<string, CardLedgerEntry>>(CARDS_KEY, {});
    const reach = sideCloudReach(thinker, characters, profileBase);
    const cards: SideCard[] = [];
    for (const c of reach) {
        const prev = ledger[c.id];
        if (c.id !== thinkerId && prev && now - prev.builtAt < CARD_REBUILD_MS && now - prev.uploadedAt < SIDE_CARD_REFRESH_MS) continue;
        try {
            cards.push(await buildSideCard({ char: c, characters, profileBase, now }));
        } catch (e) {
            console.warn(HEADER, `${c.name} 的名片沒組成`, e);
        }
    }
    const changed: SideCard[] = [];
    const hashes = new Map<string, string>();
    const values = new Map<string, LlmCredentialRow['value']>();
    for (const card of cards) {
        // 想一想、私訊回一句用的 API 跟本機同一個順序；換了 API 也算名片變了（不然被找的那位最多兩天還在用舊的那組）
        const c = reach.find(x => x.id === card.charId);
        const value = c && toCredentialValue(resolveCharacterAmsgApi(c, apiConfig));
        if (value) values.set(card.charId, value);
        const hash = sideCardHash(card, value);
        hashes.set(card.charId, hash);
        const prev = ledger[card.charId];
        if (prev && prev.hash === hash && now - prev.uploadedAt < SIDE_CARD_REFRESH_MS) {
            ledger[card.charId] = { ...prev, builtAt: now };
            continue;
        }
        changed.push(card);
    }
    if (changed.length) {
        const rows: LlmCredentialRow[] = [];
        for (const card of changed) {
            const value = values.get(card.charId);
            if (value) rows.push({ credId: card.credId, value });
        }
        if (rows.length) await ActiveMsgClient.putLlmCredentials(rows);
        await ActiveMsgClient.putSideCards(changed.map(card => ({ key: sideCardKey(card.charId), json: JSON.stringify(card) })));
        for (const card of changed) ledger[card.charId] = { hash: hashes.get(card.charId)!, uploadedAt: now, builtAt: now };
        console.log(HEADER, `傳了 ${changed.length} 張名片：${changed.map(c => c.name).join('、')}`);
    }
    // 刪掉的角色不留帳
    for (const id of Object.keys(ledger)) if (!characters.some(c => c.id === id)) delete ledger[id];
    writeJson(CARDS_KEY, ledger);
}

// ─── 交任務 ────────────────────────────────────────

const debounce = new Map<string, ReturnType<typeof setTimeout>>();
let submitChain: Promise<unknown> = Promise.resolve();

/**
 * 角色回了你一則：過 5 秒（這段時間又回就重算）交一份「想一想」給雲端。
 * 沒綁好、沒開、交不出去就什麼都不做（本機照舊想）。
 */
export function queueSideThinkCloud(charId: string, personaKey: string): void {
    if (typeof window === 'undefined') return;
    const key = sideThinkLineKey(charId, personaKey);
    const prev = debounce.get(key);
    if (prev) clearTimeout(prev);
    debounce.set(key, setTimeout(() => {
        debounce.delete(key);
        submitChain = submitChain.then(() => submitSideThinkCloud(charId, personaKey)).catch(e => console.warn(HEADER, '交任務出錯', e));
    }, SUBMIT_DEBOUNCE_MS));
}

/**
 * 「全部停下」：還沒交出去的先不交；已經交出去、還沒到點的撤掉（撤不掉的回來時照停下的時間丟掉）。
 * 回撤掉幾份。
 */
export async function cancelSideCloudQueue(): Promise<number> {
    for (const t of debounce.values()) clearTimeout(t);
    debounce.clear();
    const pending = readSideCloudPending();
    let n = 0;
    for (const [lineKey, p] of Object.entries(pending)) {
        takeSideCloudPending(lineKey, p.jobId);
        n += 1;
        if (p.uuid) void ActiveMsgClient.cancelTask(p.uuid).catch(() => undefined);
    }
    return n;
}

/** 你又說了話、TA 還沒回完：這條線交出去的那份撤掉（已經在跑、撤不掉的照舊落地） */
export function withdrawSideThinkCloud(lineKey: string): void {
    const p = readSideCloudPending()[lineKey];
    if (!p) return;
    takeSideCloudPending(lineKey, p.jobId);
    if (p.uuid) void ActiveMsgClient.cancelTask(p.uuid).catch(() => undefined);
}

/** 雲端還有幾份在等（交出去還沒回來的） */
export function sideCloudWaiting(): number {
    return Object.keys(readSideCloudPending()).length;
}

/** 交一份；交出去了回 true */
export async function submitSideThinkCloud(charId: string, personaKey: string, now = Date.now()): Promise<boolean> {
    const d = bound;
    if (!d || !isPersonaLinesEnabled()) return false;
    const lineKey = sideThinkLineKey(charId, personaKey);
    const line = readSideThinkLines()[lineKey];
    if (!line?.replyAt || (line.thoughtAt && line.thoughtAt >= line.replyAt)) return false;
    const characters = d.characters();
    const char = characters.find(c => c.id === charId);
    if (!canSideThink(char)) return false;
    // 這一小時找人的次數用完了：不交（本機到點也照樣不想）
    const left = sideActsLeft(now);
    if (left <= 0) return false;
    const profileBase = d.profileBase();
    const apiConfig = d.apiConfig();
    const inputs = await sideThinkInputs({
        char, line, characters, profileBase, apiConfig, now,
        groups: async () => [], isViewingChat: () => false,
    });
    if (!inputs || inputs === 'skip') return false;
    const config = await loadConfig();
    const gate = await sideCloudGate([inputs.api], config);
    if (gate !== 'ok') {
        if (gate !== 'off' && gate !== 'no-worker' && gate !== 'paused') console.log(HEADER, `${char.name} 這次在本機想（${gate}）`);
        return false;
    }
    const { sv } = inputs;
    // 時間照這一段的時鐘（跟你私聊那條線的私聊時鐘），到點照「跟現實差多少」現寫；跟本機 prepareSideThink 同一份選項
    const think = thinkCoreTemplate(sv.view, sv.user, { timeOptions: sideCoreTimeOptions(sv), clock: sv.clock, now });
    const blocked = inputs.targets.personas.filter(p => isChatBlocked(lineView(char, lineFor(char, p.key)))).map(p => p.key);
    const reach = sideCloudReach(char, characters, profileBase);
    const names: Record<string, string> = {};
    for (const c of reach) names[c.id] = c.name;
    const dmAll = readSideDmLast();
    const dmLast: Record<string, number> = {};
    for (const a of reach) for (const b of reach) {
        if (a.id >= b.id) continue;
        const pid = pairLineId(a.id, b.id);
        if (dmAll[pid]) dmLast[pid] = dmAll[pid];
    }
    const jobId = `${lineKey}#${randId()}`;
    const tz = resolveCharTimeZone(char);
    const job: SideThinkJob = {
        v: 1, jobId, charId, personaKey, lineKey, replyAt: line.replyAt,
        // 想一想、私訊回一句都用各人名下的 side 那行（名片上的 credId，值照 resolveCharacterAmsgApi）；mainCredId 給還沒更新的 worker 用
        credId: charCredId(charId, 'side'), mainCredId: charCredId(charId, 'side'),
        notify: resolveSideCloud(config).notify,
        system: think.template, time: think.time, ...(tz ? { tz } : {}),
        prompt: inputs.prompt, ...(blocked.length ? { blocked } : {}),
        dmLast, names, left, createdAt: now,
    };
    const fireAt = Math.max(line.replyAt, now) + SIDE_CLOUD_DELAY_MS;
    const devTz = deviceTz();
    const prevPending = readSideCloudPending()[lineKey];
    let uuid = '';
    try {
        ({ uuid } = await ActiveMsgClient.scheduleBackgroundJob({
            kind: SIDE_THINK_KIND, charId, charName: char.name,
            jobKey: sideThinkJobKey(lineKey), jobId, jobInput: job,
            credRow: { credId: job.credId, value: toCredentialValue(inputs.api)! },
            temperature: SIDE_THINK_TEMPERATURE, maxTokens: SIDE_THINK_MAX_TOKENS,
            once: { firstSendTime: wallTimeAt(devTz, fireAt), tzId: devTz },
        }));
    } catch (error) {
        console.warn(HEADER, `${char.name} 的想一想交不出去，改在本機想`, error);
        trackEvent('私下找人交给云端', { 结果: '交不出去' });
        return false;
    }
    putSideCloudPending(lineKey, { jobId, uuid, fireAt, replyAt: line.replyAt, at: now });
    // 上一份（同一條線還沒到點的）撤掉；撤不掉也沒關係，到點對不上 jobId 會自己跳過
    if (prevPending?.uuid && prevPending.uuid !== uuid) void ActiveMsgClient.cancelTask(prevPending.uuid).catch(() => undefined);
    trackEvent('私下找人交给云端', { 结果: '交了' });
    console.log(HEADER, `${char.name} 會在 ${new Date(fireAt).toLocaleTimeString()} 左右想要不要私下找人（任務 ${jobId}）`);
    void syncSideCards(charId);
    return true;
}

// ─── 結果落地 ──────────────────────────────────────

const LANDED_KEY = 'soren_side_cloud_landed_v1';

const landedBefore = (jobId: string): boolean => !!readJson<Record<string, number>>(LANDED_KEY, {})[jobId];
const markLanded = (jobId: string, now: number): void => {
    const all = readJson<Record<string, number>>(LANDED_KEY, {});
    all[jobId] = now;
    for (const [id, at] of Object.entries(all)) if (now - at > RESULT_MAX_AGE_MS * 2) delete all[id];
    writeJson(LANDED_KEY, all);
};

/** 埋點的「場合」 */
const sceneLabel = (ev: SideCloudEvent): '私聊' | '被私讯' => ev.scene.kind === 'chat' ? '私聊' : '被私讯';

/** 送出去時記在 metadata.sideFrom 的「從哪裡來」 */
const fromOf = (ev: SideCloudEvent): Record<string, unknown> =>
    ev.scene.kind === 'chat' ? { chatOf: ev.scene.charId, think: true } : { pairId: ev.scene.pairId, think: true };

/** 消化一條 `side-think` 結果；回 true＝可以銷帳 */
export async function applySideThinkCloudResult(payload: unknown, context?: AmsgResultContext): Promise<boolean> {
    const r = parseSideThinkCloudResult(payload);
    if (!r) {
        console.warn(HEADER, '想一想的結果形狀認不出來，丟棄', payload);
        return true;
    }
    if (!bound) return false; // 開機補收太早，OSContext 還沒綁：下次再來
    const now = Date.now();
    takeSideCloudPending(r.lineKey, r.jobId);
    if (landedBefore(r.jobId)) return true;
    if (now - (context?.createdAt || r.generatedAt || now) > RESULT_MAX_AGE_MS) {
        console.warn(HEADER, '想一想的結果太舊，丟棄');
        return true;
    }
    // 先記落過了（落到一半出錯也不重落，免得私訊存兩份）
    markLanded(r.jobId, now);
    // 交出去之後按了「全部停下」：這一串整個不落（想過了照記，免得又想一次）
    const stoppedAt = sideStoppedAt();
    if (stoppedAt && stoppedAt >= r.replyAt) {
        const line = readSideThinkLines()[r.lineKey];
        if (line && line.replyAt <= r.replyAt) markSideThought(r.lineKey, now);
        console.log(HEADER, '這一串是停下之前交出去的，不落');
        return true;
    }
    const d = bound;
    const characters = d.characters();
    const byId = (id: string) => characters.find(c => c.id === id);

    // 這一段算想過了（之後又回你的那段不算）
    const line = readSideThinkLines()[r.lineKey];
    if (line && line.replyAt <= r.replyAt) {
        const first = r.events.find(e => e.type === 'thought' && e.scene.kind === 'chat');
        markSideThought(r.lineKey, now, first && first.type === 'thought' ? first.thought || undefined : undefined);
    }
    if (r.unreadable) trackEvent('角色聊完想找人', { 结果: '看不懂', 场合: '私聊', 跑在: '云端' });

    for (const ev of r.events) {
        try {
            if (ev.type === 'thought') {
                const result = ev.outcome === 'failed' ? '失败' : ev.outcome === 'unreadable' ? '看不懂' : ev.acted ? '找了' : '没找';
                trackEvent('角色聊完想找人', { 结果: result, 场合: sceneLabel(ev), 跑在: '云端' });
                if (ev.thought) console.log(HEADER, `${byId(ev.scene.charId)?.name || '某人'}（${sceneLabel(ev)}）：${ev.thought}`);
                continue;
            }
            if (ev.type === 'private') {
                const speaker = byId(ev.speakerId);
                if (!speaker || speaker.altOf) continue;
                // 落地前拉黑了：不落
                if (isChatBlocked(lineView(speaker, lineFor(speaker, ev.personaKey)))) continue;
                for (const [i, content] of ev.messages.entries()) {
                    await deliverSidePrivate({
                        speaker, personaKey: ev.personaKey, toName: ev.toName, content,
                        from: { ...fromOf(ev), ...(ev.why ? { why: ev.why } : {}) }, at: ev.at + i, cloud: true, apiConfig: d.apiConfig(),
                    });
                }
                continue;
            }
            const from = byId(ev.fromId);
            const to = byId(ev.toId);
            if (!from || !to) continue;
            await landCloudSideDm({
                from, to, pairId: ev.pairId, content: ev.content, at: ev.at,
                meta: { sideFrom: { ...fromOf(ev), ...(ev.why ? { why: ev.why } : {}), ...(ev.thought ? { thought: ev.thought } : {}), chain: ev.chain } },
                rounds: ev.rounds, updateCharacter: d.updateCharacter, apiConfig: d.apiConfig(),
            });
        } catch (e) {
            console.warn(HEADER, '有一件沒落成', ev.type, e);
        }
    }
    if (r.truncated) console.log(HEADER, '這一串跑到時間上限，後面的沒跑');
    return true;
}
