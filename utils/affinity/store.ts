/**
 * 好感度系統的讀寫（plans/affinity.md 第 2～4 節）。狀態存 affinity_records、事件帳存 affinity_events，
 * 寫完同步更新登記表，再發 AFFINITY_CHANGE_EVENT（畫面重讀、OSContext 打髒雲端）。
 *
 * - 結算全在本機：情緒評估（本機、雲端收件同一個落點 applyEmotionEvalRaw）或單獨評估的原文進 landAffinity。
 * - 同一條紀錄的寫入排隊（兩則回覆的評估同時回來也不會互相蓋掉）。
 * - 撤回、訊息被刪、重新生成都是「標 deletedAt → 從起點重放」。
 */
import type {
    AffinityDifficulty, AffinityDimKey, AffinityEvent, AffinityRecord, AffinitySnapshot, AffinityWeights, BondFeeling, BondFeelingEvent, CharacterProfile,
} from '../../types';
import { DB } from '../db';
import { trackEvent } from '../analytics';
import {
    DIM_KEYS, GENERAL_WEIGHTS, RULES_VERSION, applyEvent, buildSnapshot, openHurts, openMisreads, replay, roundsOfScene, stageCap, stageMarks, validWeights, type BuildInput,
} from './engine';
import { detectRetreat, resolveAttachment, retreatEndEvent, retreatOverdue, retreatStartEvent, rulesFor, type ResolvedAttachment } from './attachment';
import { parseAffinityEval, type ParsedAffinity } from './prompt';
import {
    affinityById, affinityIdForChar, affinityIdForLine, affinityOn, dropAffinityFromRegistry, putAffinityInRegistry, setAffinityRegistry,
    type AffinityTarget,
} from './registry';
import { bondIdForChar, parseBondId } from '../bond/model';
import { carriedHurtsFromFeeling, legacyEventsFromFeeling, mergeHurts } from './legacyFeeling';
import { lineViewPersonaKey } from '../userPersona';

export const AFFINITY_CHANGE_EVENT = 'soren-affinity-change';
export interface AffinityChangeDetail { ids: string[]; charIds: string[] }

/** 要建檔了（store 不直接叫 API：建檔在 components/affinity/buildRun.ts，OSContext 聽這個去跑） */
export const AFFINITY_BUILD_REQUEST_EVENT = 'soren-affinity-build-request';
export interface AffinityBuildRequestDetail {
    charId: string;
    personaKey?: string;
    /** 角色之間（第 4 批）：看的是哪個角色。有它就是 pair 那條線的這個方向，personaKey 不看 */
    toCharId?: string;
}

const RECENT_KEEP = 8;

function announce(records: AffinityRecord[]): void {
    if (typeof window === 'undefined' || !records.length) return;
    window.dispatchEvent(new CustomEvent<AffinityChangeDetail>(AFFINITY_CHANGE_EVENT, {
        detail: { ids: records.map(r => r.id), charIds: [...new Set(records.map(r => r.charId))] },
    }));
}

// ─── 排隊 ───

const queues = new Map<string, Promise<unknown>>();
function queued<T>(id: string, fn: () => Promise<T>): Promise<T> {
    const prev = queues.get(id) || Promise.resolve();
    const run = prev.catch(() => undefined).then(fn);
    queues.set(id, run.finally(() => { if (queues.get(id) === run) queues.delete(id); }));
    return run;
}

// ─── 基本 ───

export async function refreshAffinityRegistry(): Promise<AffinityRecord[]> {
    const records = await DB.getAffinityRecords().catch(() => [] as AffinityRecord[]);
    setAffinityRegistry(records);
    return records;
}

let idSeq = 0;
/** 事件 id（模型用 sameAs 指回來，所以要短；同一毫秒連發好幾筆也不能撞） */
export const newAffinityEventId = () => {
    idSeq = (idSeq + 1) % 1296;
    return `A-${Date.now().toString(36).slice(-6)}${idSeq.toString(36).padStart(2, '0')}${Math.random().toString(36).slice(2, 4)}`;
};

export function weightsOf(char: Pick<CharacterProfile, 'affinity'>): AffinityWeights {
    const w = char.affinity?.weights;
    return validWeights(w) ? { ...w } : { ...GENERAL_WEIGHTS };
}

export function difficultyOf(char: Pick<CharacterProfile, 'affinity'>, record?: Pick<AffinityRecord, 'setup'> | null): AffinityDifficulty {
    return record?.setup?.difficulty || char.affinity?.difficulty || 'normal';
}

/** 這張角色卡（某條線的視圖）對這條線上的你 */
export function personaTarget(char: Pick<CharacterProfile, 'id' | 'primaryPersonaKey'>): AffinityTarget {
    const personaKey = lineViewPersonaKey(char) || char.primaryPersonaKey;
    return { id: affinityIdForChar(char), lineKey: bondIdForChar(char), charId: char.id, toKind: 'persona', toId: personaKey || '' };
}

/** 一筆的空紀錄 */
export function blankRecordFor(target: AffinityTarget, now = Date.now()): AffinityRecord {
    return { id: target.id, lineKey: target.lineKey, charId: target.charId, toKind: target.toKind, toId: target.toId, stageLog: [], updatedAt: now };
}

/** 一條線（角色卡的線視圖）的空紀錄 */
export function blankAffinityRecord(char: Pick<CharacterProfile, 'id' | 'primaryPersonaKey'>, now = Date.now()): AffinityRecord {
    return blankRecordFor(personaTarget(char), now);
}

const recentOf = (events: AffinityEvent[]) => events
    // 回撤那幾筆是角色自己的心防，不是對方做的事：不放進「已經記過的事」
    .filter(e => e.kind === 'fact' && !e.deletedAt && e.fact && e.scene !== 'retreat')
    .sort((a, b) => b.at - a.at)
    .slice(0, RECENT_KEEP)
    .map(e => ({ id: e.id, fact: e.fact! }));

/** 最近一筆還在的事實動了多少；沒有事實就不寫 */
const lastChangeOf = (events: AffinityEvent[]): number | undefined => {
    const last = events
        .filter(e => e.kind === 'fact' && !e.deletedAt && typeof e.change === 'number')
        .sort((a, b) => b.at - a.at)[0];
    return last ? last.change : undefined;
};

/** 從起點把整條重放一次，回要存的紀錄和事件 */
export function rebuildFrom(record: AffinityRecord, events: AffinityEvent[]): { record: AffinityRecord; events: AffinityEvent[] } {
    if (!record.start) return { record, events };
    const after = events.filter(e => e.at > record.start!.at);
    const r = replay(record.start.snapshot, after);
    const marks = stageMarks(record.start.snapshot.stage, record.start.stageFact, record.start.at, r.events);
    return {
        record: { ...record, state: r.state, stageLog: marks, recent: recentOf(r.events), lastChange: lastChangeOf(r.events), updatedAt: Date.now() },
        events: r.events,
    };
}

async function commit(record: AffinityRecord, events: AffinityEvent[] = [], deleteIds: string[] = []): Promise<AffinityRecord> {
    await DB.saveAffinity(record, events, deleteIds);
    putAffinityInRegistry(record);
    announce([record]);
    return record;
}

/** 改這條線的設定（難度、起始關係）；已經建檔的換難度寫成一筆手動調整 */
export function saveAffinitySetup(char: CharacterProfile, setup: AffinityRecord['setup'], target: AffinityTarget = personaTarget(char)): Promise<AffinityRecord> {
    const id = target.id;
    return queued(id, async () => {
        const base = affinityById(id) || blankRecordFor(target);
        const record: AffinityRecord = { ...base, setup: { ...(setup || {}) }, updatedAt: Date.now() };
        const nextDiff = difficultyOf(char, record);
        if (record.state && record.state.difficulty !== nextDiff) {
            const ev: AffinityEvent = { id: newAffinityEventId(), recordId: id, at: Date.now(), kind: 'manual', scene: 'manual', set: { difficulty: nextDiff, reason: '換了這條線的難度' } };
            return appendEvents(record, [ev]);
        }
        return commit(record);
    });
}

/**
 * 已經建檔的線改起始關係：當場換掉起點（同一個時間點、原本估的六維留著），起點之後的事件照新起點重放。
 * 不是寫一筆手動調整——那是「後來怎麼看」，這是「一開始就是這樣」，所以實際好感會照新階段的上限重算。
 */
export function rebaseAffinityStart(char: CharacterProfile, start: { stage: number; reason: string }, target: AffinityTarget = personaTarget(char)): Promise<AffinityRecord | null> {
    const id = target.id;
    return queued(id, async () => {
        const base = affinityById(id);
        if (!base?.start) return null;
        const old = base.start.snapshot;
        const dims: Partial<Record<AffinityDimKey, number | null>> = {};
        for (const k of DIM_KEYS) dims[k] = old.dims[k]?.judged ? old.dims[k].value : null;
        const built = buildSnapshot({ stage: start.stage, dims, weights: old.weights, difficulty: old.difficulty, indicators: old.indicators, conduct: old.conduct });
        // 起點帶著的傷（搬過來的、重估時還沒修好的）跟著留
        const snapshot: AffinitySnapshot = old.hurts?.length ? { ...built, hurts: old.hurts.map(h => ({ ...h })) } : built;
        const record: AffinityRecord = {
            ...base,
            setup: { ...(base.setup || {}), start },
            start: { how: 'manual', at: base.start.at, snapshot, stageFact: start.reason },
            updatedAt: Date.now(),
        };
        const events = await DB.getAffinityEvents(id).catch(() => [] as AffinityEvent[]);
        const out = rebuildFrom(record, events);
        return commit(out.record, out.events);
    });
}

// ─── 建檔 ───

export interface BuildMeta {
    how: 'estimate' | 'manual' | 'fresh';
    stageFact?: string;
    why?: string;
    /** 照的前史原文（本機驗證過在材料裡） */
    backstory?: string;
    flagged?: boolean;
}

/** 收下一份建檔結果（新的起點；起點之前的事件留著當紀錄、不再重放） */
export function applyAffinityBuild(
    char: CharacterProfile, input: Omit<BuildInput, 'weights' | 'difficulty'> & { difficulty?: AffinityDifficulty }, meta: BuildMeta,
    target: AffinityTarget = personaTarget(char),
): Promise<AffinityRecord> {
    const id = target.id;
    return queued(id, async () => {
        const base = affinityById(id) || blankRecordFor(target);
        const now = Date.now();
        const built: AffinitySnapshot = buildSnapshot({ ...input, weights: weightsOf(char), difficulty: input.difficulty || difficultyOf(char, base) });
        // 還沒修好的傷不因為重估就消失：舊狀態裡開著的＋搬過來還沒放進起點的
        const carried = [...openHurts(base.state), ...(base.carriedHurts || [])];
        const hurts = carried.filter((h, i) => carried.findIndex(x => x.id === h.id) === i).map(h => ({ ...h }));
        const snapshot: AffinitySnapshot = hurts.length ? { ...built, hurts } : built;
        const record: AffinityRecord = {
            ...base,
            start: { how: meta.how, at: now, snapshot, ...(meta.stageFact ? { stageFact: meta.stageFact } : {}), ...(meta.why ? { why: meta.why } : {}), ...(meta.backstory ? { backstory: meta.backstory } : {}), ...(meta.flagged ? { flagged: true } : {}) },
            building: undefined, buildError: undefined, carriedHurts: undefined,
        };
        const events = await DB.getAffinityEvents(id).catch(() => [] as AffinityEvent[]);
        const out = rebuildFrom(record, events);
        return commit(out.record, out.events.filter(e => e.at > now));
    });
}

export function markAffinityBuilding(char: CharacterProfile, on: boolean, error?: string, target: AffinityTarget = personaTarget(char)): Promise<AffinityRecord> {
    const id = target.id;
    return queued(id, async () => {
        const base = affinityById(id) || blankRecordFor(target);
        return commit({ ...base, building: on ? Date.now() : undefined, buildError: on ? undefined : error, updatedAt: Date.now() });
    });
}

export function requestAffinityBuild(char: Pick<CharacterProfile, 'id' | 'primaryPersonaKey'>, target?: AffinityTarget): void {
    if (typeof window === 'undefined') return;
    if (target?.toKind === 'char') {
        window.dispatchEvent(new CustomEvent<AffinityBuildRequestDetail>(AFFINITY_BUILD_REQUEST_EVENT, { detail: { charId: target.charId, toCharId: target.toId } }));
        return;
    }
    const personaKey = lineViewPersonaKey(char) || char.primaryPersonaKey;
    window.dispatchEvent(new CustomEvent<AffinityBuildRequestDetail>(AFFINITY_BUILD_REQUEST_EVENT, { detail: { charId: char.id, ...(personaKey ? { personaKey } : {}) } }));
}

// ─── 事件 ───

/**
 * 這一批落地之後要接著追加的（回撤：開始退、回暖、自己平復）。before／state 是這一批前後的狀態，
 * landed 是這一批結算過的事件，lastAt 是目前最晚的事件時間（追加的要排在它後面）。
 */
type AppendFollow = (ctx: { before: AffinitySnapshot; state: AffinitySnapshot; landed: AffinityEvent[]; lastAt: number }) => AffinityEvent[];

/**
 * 接在最後面（時間最新）：逐筆套上去，不用整條重放。follow 追加的也一起寫；patch 是紀錄上要一起改的欄位（輪數）。
 * appended 會收到這次寫下的事件 id（含追加的）。
 */
async function appendEvents(
    record: AffinityRecord, incoming: AffinityEvent[],
    more: { follow?: AppendFollow; patch?: Partial<AffinityRecord>; appended?: string[] } = {},
): Promise<AffinityRecord> {
    if (!record.start || !record.state) return commit(record);
    // 重放只看起點之後的事件：剛建檔的同一毫秒落下的事件往後挪 1ms，不然重算時會被當成建檔前的
    const startAt = record.start.at;
    const fresh = incoming.map(e => (e.at > startAt ? e : { ...e, at: startAt + 1 }));
    const prior = (await DB.getAffinityEvents(record.id).catch(() => [] as AffinityEvent[])).filter(e => e.at > record.start!.at);
    const latest = prior.reduce((m, e) => Math.max(m, e.at), 0);
    const before = record.state;
    let state: AffinitySnapshot;
    let done: AffinityEvent[];
    let written: AffinityEvent[];
    // 萬一時鐘倒退、新事件比舊的還早：整條重放
    if (fresh.some(e => e.at <= latest)) {
        const r = replay(record.start.snapshot, [...prior, ...fresh]);
        state = r.state; done = r.events; written = [...r.events];
    } else {
        state = record.state;
        done = [...prior];
        written = [];
        for (const ev of fresh) {
            const r = applyEvent(state, ev, done);
            done.push(r); written.push(r);
            if (r.after) state = r.after;
        }
    }
    const freshIds = new Set(fresh.map(e => e.id));
    const followed = more.follow?.({
        before, state, landed: done.filter(e => freshIds.has(e.id)),
        lastAt: done.reduce((m, e) => Math.max(m, e.at), startAt),
    }) || [];
    for (const ev of followed) {
        const r = applyEvent(state, ev, done);
        done.push(r); written.push(r);
        if (r.after) state = r.after;
    }
    more.appended?.push(...fresh.map(e => e.id), ...followed.map(e => e.id));
    const marks = stageMarks(record.start.snapshot.stage, record.start.stageFact, record.start.at, done);
    const saved = await commit({
        ...record, ...(more.patch || {}), state, stageLog: marks, recent: recentOf(done), lastChange: lastChangeOf(done), updatedAt: Date.now(),
    }, written);
    for (const ev of followed) noteRetreat(ev, done);
    return saved;
}

/** 回撤的統計：開始退記階段，結束記怎麼結束的（plans/affinity-retreat.md 第 12 節） */
function noteRetreat(ev: AffinityEvent, done: AffinityEvent[]): void {
    const r = ev.retreat;
    if (!r || r.kind === 'press') return;
    const startForm = r.kind === 'start' ? r.form : done.find(e => e.id === ev.relates)?.retreat?.form;
    const 阶段 = startForm === 'named' ? '后期' : startForm === 'excuse' ? '中期' : '前期';
    if (r.kind === 'start') trackEvent('好感度回撤', { 阶段, 结束: '还在退' });
    else trackEvent('好感度回撤', { 阶段, 结束: r.kind === 'warm' ? '回暖' : '自己平复' });
}

/**
 * 回撤（plans/affinity-retreat.md 第 5 節）：一次評估落地之後要追加的。
 * 正在退：模型說給了空間 → 回暖；退太久 → 自己平復；角色關掉回撤 → 也當自己平復（不留一個永遠在退的狀態）。
 * 沒在退：照設定看要不要開始退（冷卻中、key 用過都不退）。
 */
function retreatFollow(
    att: ResolvedAttachment, recordId: string, rounds: number, signal: 'warm' | 'press' | undefined, messageIds: number[] | undefined, newId: () => string,
): AppendFollow {
    return ({ before, state, landed, lastAt }) => {
        let at = lastAt + 1;
        const base = () => ({ id: newId(), recordId, at: at++, round: rounds });
        const withMsgs = (e: AffinityEvent) => (messageIds?.length ? { ...e, messageIds } : e);
        if (state.retreat) {
            const kind = !att.retreat ? 'calm' : signal === 'warm' ? 'warm' : retreatOverdue(state, rounds) ? 'calm' : null;
            const end = kind && retreatEndEvent(kind, state, base());
            return end ? [kind === 'warm' ? withMsgs(end) : end] : [];
        }
        if (!att.retreat) return [];
        const hit = detectRetreat(att.retreat, before, state, landed, rounds);
        return hit ? [withMsgs(retreatStartEvent(hit, att.retreat, base()))] : [];
    };
}

/**
 * 評估頻率（plans/affinity-retreat.md 第 12 節）：每次評估落地報這一輪記了幾件新事實＋場景＋難度。
 * 「絕大多數輪不寫 events」要是看得到的統計事實，不是提示詞裡的願望。不帶角色、事實、分數。
 */
const EVAL_SCENE: Partial<Record<AffinityEvent['scene'], string>> = {
    chat: '私聊', date: '见面', call: '电话', group: '群聊', story: '剧情', pair: '角色之间', summary: '每日总结',
};
function noteEvalFrequency(facts: number, scene: AffinityEvent['scene'], difficulty: AffinityDifficulty): void {
    trackEvent('好感度评估', {
        事件数: facts <= 0 ? '0' : facts === 1 ? '1' : facts === 2 ? '2' : '3plus',
        场景: EVAL_SCENE[scene] || '其他',
        难度: difficulty === 'easy' ? 'easy' : difficulty === 'hard' ? 'hard' : difficulty === 'hell' ? 'hell' : 'normal',
    });
}

const sameIndicators = (a: AffinitySnapshot['indicators'], b: AffinitySnapshot['indicators'] | undefined) => {
    if (!b) return true;
    return (Object.keys(b) as Array<keyof typeof b>).every(k => typeof b[k] !== 'number' || Math.abs((a[k] ?? -999) - (b[k] as number)) < 1);
};

export interface LandOptions {
    scene: AffinityEvent['scene'];
    messageIds?: number[];
    now?: number;
    /** 落在哪一筆（沒給＝char 這個線視圖對你；角色之間給 pairTarget） */
    target?: AffinityTarget;
    /** 寫下的事件 id（他們的故事要記在章節上，撤回時一起撤） */
    onLanded?: (eventIds: string[]) => void;
}

/**
 * 評估原文（或已經解析的物件）落下來。這條線還沒建檔：發建檔請求（估算會讀到這一輪），這次先不算。
 * 回 true＝有寫東西。
 */
function parseLoose(raw: string): unknown {
    const a = raw.indexOf('{'); const b = raw.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { return JSON.parse(raw.slice(a, b + 1)); } catch { return null; }
}

/** 評估原文解析成事件（他們的故事先給你看、勾了才落） */
export function parseAffinityRaw(raw: string): ParsedAffinity | null {
    return parseAffinityEval(parseLoose(raw));
}

export async function landAffinity(char: CharacterProfile, rawIn: unknown, opts: LandOptions): Promise<boolean> {
    if (!affinityOn(char)) return false;
    const raw = typeof rawIn === 'string' ? parseLoose(rawIn) : rawIn;
    const parsed: ParsedAffinity | null = raw && typeof raw === 'object' && 'events' in (raw as object) && !('affinity' in (raw as object))
        ? raw as ParsedAffinity
        : parseAffinityEval(raw);
    const target = opts.target || personaTarget(char);
    const id = target.id;
    const current = affinityById(id);
    if (!current?.start || !current.state) {
        if (!current?.building) requestAffinityBuild(char, target);
        return false;
    }
    if (!parsed) return false;
    return queued(id, async () => {
        const record = affinityById(id) || current;
        if (!record.state) return false;
        const known = new Set((await DB.getAffinityEvents(id).catch(() => [] as AffinityEvent[])).filter(e => !e.deletedAt).map(e => e.id));
        const base = opts.now ?? Date.now();
        // 依戀類型（plans/affinity-retreat.md）：每筆記下落地當時的規則；同一次落地共用一個 batch（輪閘）
        const att = resolveAttachment(char.affinity);
        const rules = rulesFor(att);
        const batch = newAffinityEventId();
        const retreating = !!record.state.retreat;
        const misreadsOpen = openMisreads(record.state);
        const fresh: AffinityEvent[] = [];
        parsed.events.forEach((e, i) => {
            // 模型說這件已經記過了：不再算（指錯了 id、但真的是新事實的，才照新的記）
            if (e.sameAs && known.has(e.sameAs)) return;
            // 想多了只收開了「會想多」的角色；澄清要真的有還掛著的事（依戀類型第 2 批）
            if (e.tag === 'misread' && !att.misread) return;
            if (e.tag === 'clarify' && !misreadsOpen.length) return;
            if (!e.dims.length && !e.stageUp && e.tag !== 'clarify') return;
            // 正在退又被逼：這一輪負向的那幾筆標「被逼」（紀錄頁看得出來；照一般事件扣、不補回）
            const pressed = retreating && parsed.retreat === 'press' && e.dims.some(d => d.dir < 0);
            fresh.push({
                id: newAffinityEventId(), recordId: id, at: base + i, kind: 'fact', scene: opts.scene,
                ...(opts.messageIds?.length ? { messageIds: opts.messageIds } : {}),
                fact: e.known ? `${e.fact}（${e.known}）` : e.fact,
                ...(e.tag ? { tag: e.tag } : {}),
                ...(e.repairs ? { relates: e.repairs } : {}),
                // 澄清一律指回一件真的還掛著的（模型指錯 id 就當最近那件），重放時才不會跑去澄清別件
                ...(e.tag === 'clarify' ? { relates: (misreadsOpen.find(m => m.id === e.clarifies) || misreadsOpen[0]).id } : {}),
                input: { dims: e.dims, ...(e.stageUp ? { stageUp: e.stageUp } : {}) },
                rules, batch,
                ...(pressed ? { retreat: { kind: 'press' as const } } : {}),
            });
        });
        const indicatorsChanged = parsed.indicators && !sameIndicators(record.state.indicators, parsed.indicators);
        const conductChanged = !!parsed.conduct && parsed.conduct !== record.state.conduct;
        if (indicatorsChanged || conductChanged) {
            const target = fresh[fresh.length - 1];
            if (target) {
                if (indicatorsChanged) target.indicators = parsed.indicators;
                if (conductChanged) target.conduct = parsed.conduct;
            } else {
                fresh.push({
                    id: newAffinityEventId(), recordId: id, at: base, kind: 'state', scene: opts.scene,
                    ...(opts.messageIds?.length ? { messageIds: opts.messageIds } : {}),
                    ...(indicatorsChanged ? { indicators: parsed.indicators } : {}),
                    ...(conductChanged ? { conduct: parsed.conduct } : {}),
                });
            }
        }
        noteEvalFrequency(fresh.filter(e => e.kind === 'fact').length, opts.scene, record.state.difficulty);
        // 開了回撤（或還有一次退沒結束）才數輪：回撤的冷卻與「自己平復」照它算
        const counting = !!att.retreat || retreating;
        const rounds = counting ? (record.rounds || 0) + roundsOfScene(opts.scene) : record.rounds || 0;
        const appended: string[] = [];
        const follow = counting ? retreatFollow(att, id, rounds, retreating ? parsed.retreat : undefined, opts.messageIds, newAffinityEventId) : undefined;
        if (!fresh.length) {
            // 這一輪沒事：回撤可能還是要結束（自己平復、回暖）；都沒有就只記輪數（不廣播、不打髒雲端）
            const ends = follow?.({ before: record.state, state: record.state, landed: [], lastAt: base - 1 }) || [];
            if (!ends.length) {
                if (counting) {
                    const saved = { ...record, rounds };
                    await DB.saveAffinity(saved, [], []);
                    putAffinityInRegistry(saved);
                }
                return false;
            }
        }
        await appendEvents(record, fresh, { ...(follow ? { follow } : {}), ...(counting ? { patch: { rounds } } : {}), appended });
        opts.onLanded?.(appended);
        return true;
    });
}

/**
 * 好好談過、也補救了（羈絆的事件卡「好好談一次」、承認「和好了」、紀錄頁的按鈕）：寫一筆 repair 的事實，
 * 修好指定的那筆傷（沒指定就最近那筆），回補照引擎的上限（最多那筆扣掉的 70%）。沒有開著的傷回 null。
 */
export function repairAffinityHurt(recordId: string, opts: { hurtId?: string; fact: string; scene?: AffinityEvent['scene']; messageIds?: number[] }): Promise<AffinityRecord | null> {
    return queued(recordId, async () => {
        const record = affinityById(recordId);
        if (!record?.state) return null;
        const open = openHurts(record.state);
        const target = open.find(h => h.id === opts.hurtId) || open[0];
        if (!target) return null;
        const ev: AffinityEvent = {
            id: newAffinityEventId(), recordId, at: Date.now(), kind: 'fact', scene: opts.scene || 'manual',
            ...(opts.messageIds?.length ? { messageIds: opts.messageIds } : {}),
            fact: opts.fact, tag: 'repair', relates: target.id,
            input: { dims: [{ key: 'trust', level: 'shift', dir: 1, why: '好好談過，也有具體的補救' }, { key: 'care', level: 'clear', dir: 1, why: '願意再靠近一點' }] },
            rules: { v: RULES_VERSION },
        };
        return appendEvents(record, [ev]);
    });
}

/**
 * 說清楚了（紀錄頁「TA 可能想多了的事」的按鈕）：寫一筆 clarify 的事實，把那件想多了的事當初扣掉的照原量補回
 * （不過總閘）。沒有還掛著的回 null。
 */
export function clarifyAffinityMisread(recordId: string, opts: { misreadId?: string; fact: string; scene?: AffinityEvent['scene'] }): Promise<AffinityRecord | null> {
    return queued(recordId, async () => {
        const record = affinityById(recordId);
        if (!record?.state) return null;
        const open = openMisreads(record.state);
        const target = open.find(m => m.id === opts.misreadId) || open[0];
        if (!target) return null;
        const ev: AffinityEvent = {
            id: newAffinityEventId(), recordId, at: Date.now(), kind: 'fact', scene: opts.scene || 'manual',
            fact: opts.fact, tag: 'clarify', relates: target.id, input: { dims: [] }, rules: { v: RULES_VERSION },
        };
        return appendEvents(record, [ev]);
    });
}

/**
 * 把羈絆的「親近與信任」搬進這條線（第 3 批，開機時 components/affinity/legacyFeelingRun.ts 叫）：
 * 舊事件帳原樣留成紀錄（不計分）；還沒修好的傷，建檔了放進起點、沒建檔先記著。搬過一次就不再搬。
 * 這條線還沒有紀錄也開一筆（只有身份卡 × 角色）。
 */
export function importLegacyFeeling(bondId: string, feeling: BondFeeling | undefined | null, log: BondFeelingEvent[], now = Date.now()): Promise<AffinityRecord | null> {
    const parsed = parseBondId(bondId);
    if (!parsed || parsed.kind !== 'persona') return Promise.resolve(null);
    const id = affinityIdForLine(bondId);
    return queued(id, async () => {
        const existing = affinityById(id);
        if (existing?.legacyFeelingAt) return null;
        const base: AffinityRecord = existing || {
            id, lineKey: bondId, charId: parsed.charId, toKind: 'persona', toId: parsed.personaKey || '', stageLog: [], updatedAt: now,
        };
        const legacy = legacyEventsFromFeeling(log, id);
        const hurts = carriedHurtsFromFeeling(feeling);
        let record: AffinityRecord = { ...base, legacyFeelingAt: now, updatedAt: now };
        if (!hurts.length) return commit(record, legacy);
        if (record.start) {
            record = { ...record, start: { ...record.start, snapshot: { ...record.start.snapshot, hurts: mergeHurts(record.start.snapshot.hurts, hurts) } } };
            const events = await DB.getAffinityEvents(id).catch(() => [] as AffinityEvent[]);
            const known = new Set(events.map(e => e.id));
            const out = rebuildFrom(record, [...events, ...legacy.filter(e => !known.has(e.id))]);
            const replayed = new Set(out.events.map(e => e.id));
            return commit(out.record, [...out.events, ...legacy.filter(e => !replayed.has(e.id) && !known.has(e.id))]);
        }
        return commit({ ...record, carriedHurts: mergeHurts(record.carriedHurts, hurts) }, legacy);
    });
}

/** 手動調整（改階段、維度、難度、權重）：不加分；調低階段時好感超過新上限的那截拿掉（engine 的 applyManual）。寫一筆可以撤回的紀錄 */
export function adjustAffinity(recordId: string, set: NonNullable<AffinityEvent['set']>): Promise<AffinityRecord | null> {
    return queued(recordId, async () => {
        const record = affinityById(recordId);
        if (!record?.state) return null;
        const ev: AffinityEvent = { id: newAffinityEventId(), recordId, at: Date.now(), kind: 'manual', scene: 'manual', set };
        return appendEvents(record, [ev]);
    });
}

/** 手動改過階段的那筆（調低的會把好感壓到新上限） */
const setsStage = (e: AffinityEvent) => e.kind === 'manual' && !e.deletedAt && typeof e.set?.stage === 'number';

/**
 * 2026-12-26 以前手動調低階段，好感不會降到新上限，紀錄裡可能還存著高過上限的好感。
 * 開機看一次：高過上限、又手動改過階段的紀錄照現在的規則重放（重放結果一樣就不寫）。
 * 不靠旗子：還原舊備份也會再修一次；換難度、角色卡寫明分數造成的高過上限照規則留著，重放還是一樣、不動。
 */
export async function fixOverCapAffinity(): Promise<number> {
    const records = await DB.getAffinityRecords().catch(() => [] as AffinityRecord[]);
    let fixed = 0;
    for (const r of records) {
        const s = r.state;
        if (!r.start || !s || s.actual <= stageCap(s.stage, s.difficulty) + 1e-9) continue;
        await queued(r.id, async () => {
            const cur = affinityById(r.id) || r;
            const events = await DB.getAffinityEvents(r.id).catch(() => [] as AffinityEvent[]);
            if (!events.some(setsStage)) return null;
            const out = rebuildFrom(cur, events);
            if (out.record.state?.actual === cur.state?.actual) return null;
            fixed += 1;
            return commit(out.record, out.events);
        });
    }
    return fixed;
}

async function markDeleted(recordId: string, pick: (e: AffinityEvent) => boolean, why: NonNullable<AffinityEvent['deletedWhy']>): Promise<AffinityRecord | null> {
    const record = affinityById(recordId);
    if (!record) return null;
    const events = await DB.getAffinityEvents(recordId).catch(() => [] as AffinityEvent[]);
    const now = Date.now();
    const marked: AffinityEvent[] = [];
    const next = events.map(e => {
        if (e.deletedAt || !pick(e)) return e;
        const m = { ...e, deletedAt: now, deletedWhy: why };
        marked.push(m);
        return m;
    });
    if (!marked.length) return null;
    const out = rebuildFrom(record, next);
    // 起點以前的那幾筆（重估以前的）重放本來就不看，存的時候也不在 out.events 裡；
    // 以前就這樣漏存了撤回標記，畫面上看起來「按了撤回沒反應」（2026-12-26 網友回報），標記要另外存
    const startAt = record.start?.at;
    const stale = typeof startAt === 'number' ? marked.filter(e => e.at <= startAt) : [];
    return commit(out.record, [...out.events, ...stale]);
}

/**
 * 清掉只留著看的紀錄（2026-12-26，網友問紀錄一長串、沒有刪除鍵）：
 * - beforeStart：起點以前的（重估以前記的、從羈絆搬過來的舊紀錄），重放本來就不算它們；
 * - undone：起點之後撤回了的（撤回的重放也不算）。
 * 現在這段還算數的事件不能刪：撤回、刪訊息、重新生成都靠它們重算。好感不會變。
 */
export function purgeAffinityHistory(recordId: string, which: 'beforeStart' | 'undone'): Promise<number> {
    return queued(recordId, async () => {
        const record = affinityById(recordId);
        const startAt = record?.start?.at;
        if (!record || typeof startAt !== 'number') return 0;
        const events = await DB.getAffinityEvents(recordId).catch(() => [] as AffinityEvent[]);
        const ids = events
            .filter(e => (which === 'beforeStart' ? e.at <= startAt : e.at > startAt && !!e.deletedAt))
            .map(e => e.id);
        if (!ids.length) return 0;
        await commit({ ...record, updatedAt: Date.now() }, [], ids);
        return ids.length;
    });
}

/** 撤回一筆 */
export function undoAffinityEvent(recordId: string, eventId: string): Promise<AffinityRecord | null> {
    return queued(recordId, () => markDeleted(recordId, e => e.id === eventId, 'undo'));
}

/**
 * 撤回一批事件（不知道在哪幾筆紀錄上：他們的故事一章撤回、家園退回一拍）。
 * why 用 'message'＝來源沒了（跟刪訊息同一個說法）。
 */
export async function undoAffinityEventIds(eventIds: string[], why: NonNullable<AffinityEvent['deletedWhy']> = 'message'): Promise<void> {
    if (!eventIds.length) return;
    const ids = new Set(eventIds);
    const records = (await DB.getAffinityRecords().catch(() => [] as AffinityRecord[])).filter(r => r.start);
    for (const r of records) await queued(r.id, () => markDeleted(r.id, e => ids.has(e.id), why));
}

/**
 * 某幾則訊息不算了：
 * - regenerate：那一輪重來，碰到這幾則的事件都撤回（呼叫端把重來的回覆和前面你那幾則一起給）；
 * - message：刪訊息。一筆事件記的那幾則都不在了才撤回（只刪一個打錯的氣泡不影響那件事）。
 * 不知道是哪條線就把這個角色的紀錄都看一遍（一則訊息只會在一條線上）。
 * charId 給 null＝所有人的紀錄都看（群聊、劇情、角色私聊：一則訊息可能被好幾個人結算過，第 4 批）。
 */
export async function rollbackAffinityForMessages(charId: string | null, messageIds: number[], why: 'message' | 'regenerate'): Promise<void> {
    if (!messageIds.length) return;
    const ids = new Set(messageIds);
    const records = (await DB.getAffinityRecords().catch(() => [] as AffinityRecord[])).filter(r => (charId === null || r.charId === charId) && r.start);
    for (const r of records) {
        let pick = (e: AffinityEvent) => !!e.messageIds?.some(m => ids.has(m));
        if (why === 'message') {
            const events = await DB.getAffinityEvents(r.id).catch(() => [] as AffinityEvent[]);
            const gone = new Set<string>();
            for (const e of events) {
                if (e.deletedAt || !pick(e)) continue;
                const rest = e.messageIds!.filter(m => !ids.has(m));
                const alive = await Promise.all(rest.map(m => DB.getMessageById(m).then(x => !!x).catch(() => true)));
                if (!alive.some(Boolean)) gone.add(e.id);
            }
            if (!gone.size) continue;
            pick = e => gone.has(e.id);
        }
        await queued(r.id, () => markDeleted(r.id, pick, why));
    }
}

/** 換了角色的權重：每條建檔過的線寫一筆手動調整（實際好感不動） */
export async function applyWeightsToRecords(charId: string, weights: AffinityWeights): Promise<void> {
    const records = (await DB.getAffinityRecords().catch(() => [] as AffinityRecord[])).filter(r => r.charId === charId && r.state);
    for (const r of records) await adjustAffinity(r.id, { weights, reason: '換了權重' });
}

/** 換了角色的難度預設：沒另外設難度的線跟著換 */
export async function applyDefaultDifficulty(char: CharacterProfile, difficulty: AffinityDifficulty): Promise<void> {
    const records = (await DB.getAffinityRecords().catch(() => [] as AffinityRecord[])).filter(r => r.charId === char.id && r.state && !r.setup?.difficulty);
    for (const r of records) {
        if (r.state!.difficulty !== difficulty) await adjustAffinity(r.id, { difficulty, reason: '換了難度預設' });
    }
}

/** 重新建檔前清掉（整條連事件刪掉） */
export async function deleteAffinityRecord(id: string): Promise<void> {
    await DB.deleteAffinityRecord(id);
    dropAffinityFromRegistry([id]);
    if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent<AffinityChangeDetail>(AFFINITY_CHANGE_EVENT, { detail: { ids: [id], charIds: [] } }));
}

/** 刪角色：它的紀錄都刪（別人對它的看法也刪，角色之間那種） */
export async function deleteAffinityOfChar(charId: string): Promise<void> {
    const records = (await DB.getAffinityRecords().catch(() => [] as AffinityRecord[])).filter(r => r.charId === charId || (r.toKind === 'char' && r.toId === charId));
    for (const r of records) await DB.deleteAffinityRecord(r.id);
    dropAffinityFromRegistry(records.map(r => r.id));
}
