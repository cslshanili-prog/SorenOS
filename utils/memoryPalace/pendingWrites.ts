/**
 * 記憶宮殿的待存記憶（plans/memory-palace-detail.md 5.6，2026-12-21 Liora：「把記憶搞崩網友會崩潰」）
 *
 * 寫好了卻沒存進去的記憶不再丟掉：向量化失敗、宮殿正在整理別的（角色鎖）、存到一半頁面關掉，
 * 都先放進 `memory_pending_writes`，背景每幾分鐘自動再存一次（OSContext 的 tick），**不重新叫模型寫**。
 *
 * - 存的是已經定好日期的節點：故事時鐘在排隊那一刻就把「今天、昨天」換好了（settleRelativeTime），
 *   所以再存時不用時鐘（時鐘是函式，存不進資料庫）。
 * - 不存 API Key：再存時照當下的設定解析（`resolvePendingConfig`），換了 Key 也照新的送。
 * - 再存不會存兩次：節點照 id 先看宮殿裡有沒有；總結那種排隊時先定好 id（importDateStorySummary 的 nodeId）。
 * - 三種：
 *   nodes        一個人的一批記憶（角色私聊、群聊、多人見面）
 *   summary      一條整理好的總結（他們的故事回寫），存好了照 then 把 id 記回那一章
 *   date-summary 見面的一段總結／整場總覽：再送時照見面故事現在的樣子組（總結改了、刪了、已經送了就不送）
 */

import type { CharacterProfile } from '../../types';
import type { EmbeddingConfig, MemoryNode, MemorySource } from './types';
import type { LightLLMConfig } from './pipeline';
import type { MemoryWriteClock } from '../storyTimeMap';
import { openDB } from '../db';
import { settleRelativeTime } from './relativeTime';

export const STORE_MEMORY_PENDING_WRITES = 'memory_pending_writes';

/** 從哪條路來的（畫面、埋點用） */
export type PendingOrigin = 'pair' | 'group' | 'meeting' | 'story' | 'date-final' | 'date-segment' | 'year-review';

export const PENDING_ORIGIN_LABEL: Record<PendingOrigin, string> = {
    pair: '角色私聊',
    group: '群聊',
    meeting: '多人見面',
    story: '他們的故事',
    'date-final': '見面的故事總覽',
    'date-segment': '見面的劇情摘要',
    'year-review': '年度報告',
};

/** 送進 importDateStorySummary 的那份（沒有時鐘：內文排隊時已經照時鐘定好日期） */
export interface PendingSummaryInput {
    charId: string;
    content: string;
    happenedAt: number;
    final?: boolean;
    tags?: string[];
    baseTags?: string[];
    source?: MemorySource;
    aboutIds?: string[];
    charName?: string;
    userName?: string;
    /** 先定好的 id：再送時宮殿裡已經有它就當存過了 */
    nodeId: string;
    /** 順便寫的記事標哪條線（plans/memory-memos.md 第 3 批） */
    memoLine?: { personaKey?: string; withPersonaKeys?: string[] };
}

/** 存好之後要做的事 */
export type PendingThen =
    /** 他們的故事回寫：把這條記憶的 id 記回那一章的 derived.palace（撤回時照它刪） */
    | { kind: 'story-derived'; entryId: string };

export interface PendingPalaceWrite {
    id: string;
    kind: 'nodes' | 'summary' | 'date-summary';
    /** 記憶的主人 */
    charId: string;
    charName?: string;
    origin: PendingOrigin;
    /** 給人看的一句：從哪段來（「和凱恩私下聊的」「群聊【週末】」「見面〈雨夜書店〉」） */
    label: string;
    /** 同一件事只排一筆（再排一次就換掉舊的；撤回一章時照它拿掉） */
    key?: string;
    createdAt: number;
    /** 試過幾次（宮殿正忙、設定還沒好不算） */
    attempts: number;
    /** 下次最早什麼時候再試 */
    nextAt: number;
    lastTriedAt?: number;
    /** 上次沒成功的原因（不含 Key） */
    lastError?: string;
    /** 沒試、在等什麼：記憶宮殿關著、沒設 Embedding、沒有可用的 API、宮殿正在整理別的 */
    waiting?: 'palace-off' | 'no-embedding' | 'no-llm' | 'busy';

    // ─── nodes ───
    nodes?: MemoryNode[];
    bindEventBoxes?: boolean;
    userName?: string;
    /** 群聊那條是角色自己的 Embedding 優先（照 groupPipeline 的 embeddingFor）；沒寫是全局優先（照私聊那條） */
    embeddingRule?: 'own-first';

    // ─── summary ───
    summary?: PendingSummaryInput;
    then?: PendingThen;

    // ─── date-summary ───
    dateSummary?: {
        storyId: string;
        /** 沒有＝整場的故事總覽 */
        summaryId?: string;
        happenedAt: number;
        userName?: string;
        /** 用戶看過很像的那條、說還是要存 */
        force?: true;
        /** 好幾個人的見面：送給主角以外的這一位（charId；plans/meeting-merge.md 6.6），結果記在總結的 palaceGuests */
        guest?: true;
    };
}

// ─── 退避 ──────────────────────────────────────────────

/** 第 n 次沒成功之後隔多久再試（分鐘）；不放棄，記憶最重要，最多隔 6 小時 */
const BACKOFF_MINUTES = [2, 5, 15, 30, 60, 120, 240, 360];
export const pendingBackoffMs = (attempts: number): number =>
    BACKOFF_MINUTES[Math.max(0, Math.min(BACKOFF_MINUTES.length - 1, attempts - 1))] * 60_000;
/** 宮殿正在整理別的：一分鐘後再看 */
export const PENDING_BUSY_RETRY_MS = 60_000;
/** 設定還沒好（宮殿關著、沒設 Embedding）：十分鐘後再看 */
export const PENDING_WAIT_RETRY_MS = 10 * 60_000;
/** 先寫後存：原本那條路還在存，這段時間內背景不去碰它（頁面中途關掉的，過了這段才補） */
export const PENDING_HOLD_MS = 3 * 60_000;

// ─── 資料庫 ────────────────────────────────────────────

const CHANGED_EVENT = 'soren:memory-pending-changed';

const notifyChanged = () => {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent === 'undefined') return;
    try { window.dispatchEvent(new CustomEvent(CHANGED_EVENT)); } catch { /* 畫面晚點自己會再讀 */ }
};

/** 待存記憶變了（畫面重讀用）；回傳取消訂閱 */
export function onPendingWritesChanged(fn: () => void): () => void {
    if (typeof window === 'undefined') return () => {};
    window.addEventListener(CHANGED_EVENT, fn);
    return () => window.removeEventListener(CHANGED_EVENT, fn);
}

async function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    const db = await openDB();
    if (!db.objectStoreNames.contains(STORE_MEMORY_PENDING_WRITES)) return undefined;
    return new Promise((resolve, reject) => {
        const t = db.transaction(STORE_MEMORY_PENDING_WRITES, mode);
        const req = run(t.objectStore(STORE_MEMORY_PENDING_WRITES));
        let result: T | undefined;
        if (req) req.onsuccess = () => { result = req.result; };
        t.oncomplete = () => resolve(result);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
    });
}

export const PendingWriteDB = {
    put: async (entry: PendingPalaceWrite): Promise<void> => {
        await tx('readwrite', store => store.put(entry));
        notifyChanged();
    },
    get: (id: string) => tx<PendingPalaceWrite>('readonly', store => store.get(id)),
    delete: async (id: string): Promise<void> => {
        await tx('readwrite', store => store.delete(id));
        notifyChanged();
    },
    /** 最早排的在前 */
    all: async (): Promise<PendingPalaceWrite[]> =>
        ((await tx<PendingPalaceWrite[]>('readonly', store => store.getAll())) || []).sort((a, b) => a.createdAt - b.createdAt),
};

/** 拿掉同一件事排的那幾筆（key 相同；prefix 給了就是開頭相同，例如撤回一章時 `story:<id>:`） */
export async function dropPendingByKey(key: string, opts: { prefix?: boolean } = {}): Promise<number> {
    const all = await PendingWriteDB.all().catch(() => []);
    const hit = all.filter(e => e.key && (opts.prefix ? e.key.startsWith(key) : e.key === key));
    for (const e of hit) await PendingWriteDB.delete(e.id).catch(() => null);
    return hit.length;
}

const newPendingId = () => `mpw_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

/** 原本那條路正在存的（同一頁），背景不去碰 */
const inFlight = new Set<string>();

/** 把錯誤寫成一句短的（不帶 Key：錯誤訊息裡看起來像 Key 的一律遮掉） */
export const pendingErrorText = (error: unknown): string => {
    const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : String(error ?? '');
    return raw
        .replace(/\b(sk|pk|rk|key|bearer)[-_ ]?[A-Za-z0-9_-]{8,}/gi, '［已遮］')
        .replace(/[A-Za-z0-9_-]{32,}/g, '［已遮］')
        .slice(0, 200) || '沒存成';
};

/** 排之前把同一件事排過的那筆換掉（留著最早排的時間） */
async function putReplacingKey(entry: PendingPalaceWrite): Promise<PendingPalaceWrite> {
    if (entry.key) {
        const all = await PendingWriteDB.all().catch(() => []);
        const old = all.filter(e => e.key === entry.key && e.id !== entry.id);
        if (old.length) entry = { ...entry, createdAt: Math.min(entry.createdAt, ...old.map(e => e.createdAt)) };
        for (const e of old) await PendingWriteDB.delete(e.id).catch(() => null);
    }
    await PendingWriteDB.put(entry);
    return entry;
}

/**
 * 節點照時鐘定好日期（跟 vectorizeAndStore 的 normalizeTime: 'replace' 同一套，直接改傳進來的節點）：
 * 排隊時先定好，之後不帶時鐘再存也一樣；已經定好的再定一次不會變。
 */
export function settleNodesForQueue(nodes: MemoryNode[], clock?: MemoryWriteClock): MemoryNode[] {
    for (const node of nodes) {
        const settled = settleRelativeTime(node, 'replace', undefined, clock?.atFor(node));
        if (settled === node) continue;
        node.content = settled.content;
        if (!('relativeTimeAnchor' in settled)) delete node.relativeTimeAnchor;
    }
    return nodes;
}

/** 總結的內文照時鐘定好日期（importDateStorySummary 存前也是這樣換，排隊時先換好） */
export function settleSummaryContent(content: string, happenedAt: number, source?: MemorySource, clock?: MemoryWriteClock): string {
    if (!clock) return content;
    const probe = { content, createdAt: happenedAt, ...(source ? { source } : {}) } as MemoryNode;
    return settleRelativeTime(probe, 'replace', undefined, clock.atFor(probe)).content;
}

/** 節點存進資料庫的那份（還沒存＝embedded false） */
const nodeForQueue = (node: MemoryNode): MemoryNode => ({ ...node, embedded: false });

export interface QueueNodesInput {
    charId: string;
    charName?: string;
    origin: Extract<PendingOrigin, 'pair' | 'group' | 'meeting' | 'year-review'>;
    label: string;
    nodes: MemoryNode[];
    clock?: MemoryWriteClock;
    bindEventBoxes?: boolean;
    userName?: string;
    embeddingRule?: 'own-first';
    key?: string;
    /** 為什麼沒存成（沒給＝先寫後存，原本那條路還在存） */
    error?: unknown;
}

/**
 * 一個人的一批記憶排進待存。給了 error＝已經沒存成；沒給＝先寫後存（hold）：
 * 原本那條路接著存，存好了 releasePending、沒存成 failPending；頁面中途關掉的，過了 PENDING_HOLD_MS 背景會補。
 */
export async function queuePendingNodes(input: QueueNodesInput, now = Date.now()): Promise<string | null> {
    const nodes = settleNodesForQueue(input.nodes, input.clock).map(nodeForQueue);
    if (nodes.length === 0) return null;
    const failed = input.error !== undefined;
    const entry: PendingPalaceWrite = {
        id: newPendingId(), kind: 'nodes', charId: input.charId,
        ...(input.charName ? { charName: input.charName } : {}),
        origin: input.origin, label: input.label,
        ...(input.key ? { key: input.key } : {}),
        createdAt: now,
        attempts: failed ? 1 : 0,
        nextAt: now + (failed ? pendingBackoffMs(1) : PENDING_HOLD_MS),
        ...(failed ? { lastTriedAt: now, lastError: pendingErrorText(input.error) } : {}),
        nodes,
        ...(input.bindEventBoxes ? { bindEventBoxes: true } : {}),
        ...(input.userName ? { userName: input.userName } : {}),
        ...(input.embeddingRule ? { embeddingRule: input.embeddingRule } : {}),
    };
    try {
        const saved = await putReplacingKey(entry);
        if (failed) noteQueued(saved);
        else inFlight.add(saved.id);
        return saved.id;
    } catch (e) {
        console.warn('🏰 [待存記憶] 排不進去', e);
        return null;
    }
}

export interface QueueSummaryInput {
    origin: Extract<PendingOrigin, 'story'>;
    label: string;
    summary: Omit<PendingSummaryInput, 'nodeId'> & { nodeId?: string };
    clock?: MemoryWriteClock;
    then?: PendingThen;
    key?: string;
    error?: unknown;
    /** 宮殿正在整理別的（不算一次失敗，一分鐘後再試） */
    busy?: boolean;
    /** 先寫後存：原本那條路接著存（存好 releasePending、正忙 busyPending、沒存成 failPending） */
    hold?: boolean;
}

/** 一條總結排進待存（他們的故事回寫）。內文照時鐘先定好、id 先取好；回傳排的那筆和用的 id */
export async function queuePendingSummary(input: QueueSummaryInput, now = Date.now()): Promise<{ id: string; nodeId: string } | null> {
    const { newDateSummaryNodeId } = await import('./pipeline');
    const s = input.summary;
    const summary: PendingSummaryInput = {
        ...s,
        content: settleSummaryContent(s.content, s.happenedAt, s.source, input.clock),
        nodeId: s.nodeId || newDateSummaryNodeId(),
    };
    const busy = !!input.busy;
    const hold = !!input.hold && !busy;
    const entry: PendingPalaceWrite = {
        id: newPendingId(), kind: 'summary', charId: s.charId,
        ...(s.charName ? { charName: s.charName } : {}),
        origin: input.origin, label: input.label,
        ...(input.key ? { key: input.key } : {}),
        createdAt: now,
        attempts: busy || hold ? 0 : 1,
        nextAt: now + (hold ? PENDING_HOLD_MS : busy ? PENDING_BUSY_RETRY_MS : pendingBackoffMs(1)),
        ...(hold ? {} : { lastTriedAt: now }),
        ...(hold ? {} : busy ? { waiting: 'busy' as const } : { lastError: pendingErrorText(input.error) }),
        summary,
        ...(input.then ? { then: input.then } : {}),
    };
    try {
        const saved = await putReplacingKey(entry);
        if (hold) inFlight.add(saved.id);
        else noteQueued(saved);
        return { id: saved.id, nodeId: summary.nodeId };
    } catch (e) {
        console.warn('🏰 [待存記憶] 排不進去', e);
        return null;
    }
}

/** 他們的故事那一章排的 key 開頭（撤回一章時照它拿掉：`story:<id>:<誰>:<第幾條>`） */
export const storyPendingKey = (storyEntryId: string) => `story:${storyEntryId}`;

/** 見面總結那筆的 key：同一段只排一筆；送給主角以外的人一位一筆 */
export const dateSummaryPendingKey = (storyId: string, summaryId?: string, guestId?: string) =>
    `date:${storyId}:${summaryId || 'final'}${guestId ? `:${guestId}` : ''}`;

export interface QueueDateSummaryInput {
    charId: string;
    charName?: string;
    label: string;
    storyId: string;
    summaryId?: string;
    happenedAt: number;
    userName?: string;
    force?: boolean;
    error?: unknown;
    busy?: boolean;
    /** 送給主角以外的人（charId 是那一位） */
    guest?: boolean;
}

/** 見面的一段總結／整場總覽送不進去（宮殿正忙、沒送成）：排進待存，背景照見面故事現在的樣子再送 */
export async function queuePendingDateSummary(input: QueueDateSummaryInput, now = Date.now()): Promise<string | null> {
    const busy = !!input.busy;
    const entry: PendingPalaceWrite = {
        id: newPendingId(), kind: 'date-summary', charId: input.charId,
        ...(input.charName ? { charName: input.charName } : {}),
        origin: input.summaryId ? 'date-segment' : 'date-final', label: input.label,
        key: dateSummaryPendingKey(input.storyId, input.summaryId, input.guest ? input.charId : undefined),
        createdAt: now,
        attempts: busy ? 0 : 1,
        nextAt: now + (busy ? PENDING_BUSY_RETRY_MS : pendingBackoffMs(1)),
        lastTriedAt: now,
        ...(busy ? { waiting: 'busy' as const } : { lastError: pendingErrorText(input.error) }),
        dateSummary: {
            storyId: input.storyId,
            ...(input.summaryId ? { summaryId: input.summaryId } : {}),
            happenedAt: input.happenedAt,
            ...(input.userName ? { userName: input.userName } : {}),
            ...(input.force ? { force: true as const } : {}),
            ...(input.guest ? { guest: true as const } : {}),
        },
    };
    try {
        const saved = await putReplacingKey(entry);
        noteQueued(saved);
        return saved.id;
    } catch (e) {
        console.warn('🏰 [待存記憶] 排不進去', e);
        return null;
    }
}

/** 先寫後存的那筆存好了：拿掉 */
export async function releasePending(id: string | null | undefined): Promise<void> {
    if (!id) return;
    inFlight.delete(id);
    await PendingWriteDB.delete(id).catch(() => null);
}

/** 先寫後存的那筆沒存成：記下原因、照退避等背景再試 */
export async function failPending(id: string | null | undefined, error: unknown, now = Date.now()): Promise<void> {
    if (!id) return;
    inFlight.delete(id);
    try {
        const cur = await PendingWriteDB.get(id);
        if (!cur) return;
        const next = markTried(cur, error, now);
        await PendingWriteDB.put(next);
        noteQueued(next);
    } catch { /* 留著原本那筆，過了 hold 背景照樣會補 */ }
}

/** 先寫後存的那筆遇上宮殿正在整理別的：不算一次，一分鐘後背景再試 */
export async function busyPending(id: string | null | undefined, now = Date.now()): Promise<void> {
    if (!id) return;
    inFlight.delete(id);
    try {
        const cur = await PendingWriteDB.get(id);
        if (!cur) return;
        const next = markWaiting(cur, 'busy', now);
        await PendingWriteDB.put(next);
        noteQueued(next);
    } catch { /* 留著原本那筆，過了 hold 背景照樣會補 */ }
}

/** 沒成功一次：試過的次數＋1、照退避排下次 */
export const markTried = (entry: PendingPalaceWrite, error: unknown, now: number): PendingPalaceWrite => {
    const attempts = entry.attempts + 1;
    const { waiting: _w, ...rest } = entry;
    return { ...rest, attempts, lastTriedAt: now, lastError: pendingErrorText(error), nextAt: now + pendingBackoffMs(attempts) };
};

/** 沒試、在等（宮殿正忙、設定還沒好）：不算一次 */
export const markWaiting = (entry: PendingPalaceWrite, waiting: NonNullable<PendingPalaceWrite['waiting']>, now: number): PendingPalaceWrite => ({
    ...entry, waiting, nextAt: now + (waiting === 'busy' ? PENDING_BUSY_RETRY_MS : PENDING_WAIT_RETRY_MS),
});

// ─── 錯誤記錄與埋點 ─────────────────────────────────────

/** 剛排進來（沒存成、或宮殿正忙）：記一次埋點，沒存成的照 logPendingFailure 寫錯誤記錄 */
function noteQueued(entry: PendingPalaceWrite): void {
    void trackPending(entry.origin, '排队');
    logPendingFailure(entry);
}

/** 第一次沒存成、第 3 次還沒存成，各寫一筆錯誤記錄（正忙、還在等設定的不寫） */
function logPendingFailure(entry: PendingPalaceWrite): void {
    if (entry.waiting || !entry.lastError) return;
    if (entry.attempts !== 1 && entry.attempts !== 3) return;
    void import('../systemLogStore').then(({ emitSystemLog }) => emitSystemLog({
        type: 'error',
        source: '記憶宮殿',
        message: `${entry.charName || '角色'}有 ${countOf(entry)} 條記憶沒存進記憶宮殿（${PENDING_ORIGIN_LABEL[entry.origin]}），已經放進待存記憶，${entry.attempts >= 3 ? '試了 3 次還沒成功，' : ''}背景會自動再存`,
        detail: [`從哪來：${entry.label}`, `原因：${entry.lastError}`].join('\n'),
    })).catch(() => null);
}

const ORIGIN_EVENT_LABEL: Record<PendingOrigin, string> = {
    pair: '角色私聊', group: '群聊', meeting: '多人见面', story: '他们的故事', 'date-final': '见面总结', 'date-segment': '见面总结', 'year-review': '年度报告',
};

async function trackPending(origin: PendingOrigin, result: '排队' | '补存了' | '不要了'): Promise<void> {
    try {
        const { trackEvent } = await import('../analytics');
        trackEvent('记忆待存', { 来源: ORIGIN_EVENT_LABEL[origin], 结果: result });
    } catch { /* 統計失敗不影響記憶 */ }
}

/** 這筆有幾條記憶（畫面、錯誤記錄用） */
export const countOf = (entry: PendingPalaceWrite): number => entry.kind === 'nodes' ? (entry.nodes?.length || 0) : 1;

// ─── 再存 ──────────────────────────────────────────────

export interface PendingRetryContext {
    characters: CharacterProfile[];
    /** 全局記憶宮殿設定（os_memory_palace_config） */
    palaceConfig: { embedding?: EmbeddingConfig; lightLLM?: LightLLMConfig } | undefined;
    /** 主 API（副 API 沒設時用，跟見面總結進宮殿同一套） */
    apiConfig: { baseUrl: string; apiKey: string; model: string };
    now?: number;
    /** 用戶按的（「全部再試」「再試一次」）：不看下次時間 */
    force?: boolean;
    /** 只試這幾筆 */
    onlyIds?: string[];
}

const validEmbedding = (c: any): EmbeddingConfig | null => (c?.baseUrl && c?.apiKey ? c as EmbeddingConfig : null);

/** 這筆現在用哪組設定再存；回等什麼表示還不能試 */
export function resolvePendingConfig(
    entry: Pick<PendingPalaceWrite, 'embeddingRule'>,
    char: CharacterProfile,
    ctx: Pick<PendingRetryContext, 'palaceConfig' | 'apiConfig'>,
): { embedding: EmbeddingConfig; llm: LightLLMConfig } | { waiting: 'palace-off' | 'no-embedding' | 'no-llm' } {
    if (!char.memoryPalaceEnabled) return { waiting: 'palace-off' };
    const own = validEmbedding((char as any).embeddingConfig);
    const global = validEmbedding(ctx.palaceConfig?.embedding);
    const embedding = entry.embeddingRule === 'own-first' ? (own || global) : (global || own);
    if (!embedding) return { waiting: 'no-embedding' };
    const light = ctx.palaceConfig?.lightLLM;
    const llm: LightLLMConfig | null = light?.baseUrl
        ? light
        : ctx.apiConfig?.baseUrl ? { baseUrl: ctx.apiConfig.baseUrl, apiKey: ctx.apiConfig.apiKey, model: ctx.apiConfig.model } : null;
    if (!llm) return { waiting: 'no-llm' };
    return { embedding, llm };
}

export type PendingAttempt =
    | { done: true; stored: number; nodeIds: string[] }
    | { done: false; busy: true }
    | { done: false; error: string };

let running = false;

export interface PendingRetrySummary { tried: number; done: number; left: number }

/**
 * 背景把待存記憶再存一次（OSContext 每幾分鐘；用戶按「全部再試」帶 force）。
 * 同一時間只跑一輪；原本那條路還在存的不碰；永遠不丟例外。
 */
export async function retryPendingPalaceWrites(ctx: PendingRetryContext): Promise<PendingRetrySummary> {
    const summary: PendingRetrySummary = { tried: 0, done: 0, left: 0 };
    if (running) return summary;
    running = true;
    try {
        const all = await PendingWriteDB.all().catch(() => [] as PendingPalaceWrite[]);
        const now = ctx.now ?? Date.now();
        for (const entry of all) {
            if (ctx.onlyIds && !ctx.onlyIds.includes(entry.id)) { summary.left++; continue; }
            // 年度報告那條打破第四面牆，2027-01-02 起不再寫進記憶；以前排著的開機時清掉（utils/yearReview/memoryCleanup.ts），清之前也不自動存
            if (entry.origin === 'year-review' && !ctx.onlyIds) { summary.left++; continue; }
            if (inFlight.has(entry.id) || (!ctx.force && entry.nextAt > now)) { summary.left++; continue; }
            const char = ctx.characters.find(c => c.id === entry.charId);
            if (!char) {
                // 角色刪了：記憶跟著不要了
                await PendingWriteDB.delete(entry.id).catch(() => null);
                continue;
            }
            const config = resolvePendingConfig(entry, char, ctx);
            if ('waiting' in config) {
                await PendingWriteDB.put(markWaiting(entry, config.waiting, now)).catch(() => null);
                summary.left++;
                continue;
            }
            summary.tried++;
            let result: PendingAttempt;
            try {
                result = await attemptPending(entry, char, config, ctx.characters);
            } catch (e) {
                result = { done: false, error: pendingErrorText(e) };
            }
            if (result.done) {
                await PendingWriteDB.delete(entry.id).catch(() => null);
                summary.done++;
                if (result.stored > 0) {
                    console.log(`✅ [待存記憶] ${char.name} 補存了 ${result.stored} 條（${PENDING_ORIGIN_LABEL[entry.origin]}）`);
                    void trackPending(entry.origin, '补存了');
                }
            } else if ('busy' in result) {
                await PendingWriteDB.put(markWaiting(entry, 'busy', now)).catch(() => null);
                summary.left++;
            } else {
                const next = markTried(entry, result.error, now);
                await PendingWriteDB.put(next).catch(() => null);
                logPendingFailure(next);
                summary.left++;
            }
        }
    } finally {
        running = false;
    }
    return summary;
}

/** 用戶說這筆不要了（見面的總結那種，總結上的「排隊中」也拿掉，回到沒送的樣子） */
export async function discardPending(id: string): Promise<void> {
    const entry = await PendingWriteDB.get(id).catch(() => undefined);
    inFlight.delete(id);
    await PendingWriteDB.delete(id).catch(() => null);
    if (!entry) return;
    void trackPending(entry.origin, '不要了');
    if (entry.kind === 'date-summary' && entry.dateSummary) await clearDateQueuedMark(entry.dateSummary.storyId, entry.dateSummary.summaryId, entry.dateSummary.guest ? entry.charId : undefined);
}

/** 見面總結上的「排隊中」拿掉（guestId：那一位的） */
async function clearDateQueuedMark(storyId: string, summaryId?: string, guestId?: string): Promise<void> {
    try {
        if (guestId) {
            const { patchSummaryGuests } = await import('../dateSummaryPalace');
            await patchSummaryGuests(storyId, summaryId, { [guestId]: { queuedAt: undefined } });
            return;
        }
        const { patchDateStory } = await import('../dateStory');
        await patchDateStory(storyId, prev => summaryId
            ? { summaries: (prev.summaries || []).map(s => s.id === summaryId ? { ...s, palaceQueuedAt: undefined } : s) }
            : prev.finalSummary ? { finalSummary: { ...prev.finalSummary, palaceQueuedAt: undefined } } : {});
    } catch { /* 故事刪了就算了 */ }
}

/** 原本那條路還在存（同一頁）：畫面上的「再試一次」先不給按 */
export const isPendingInFlight = (id: string): boolean => inFlight.has(id);

/** 再存一筆（不改資料庫裡這筆；呼叫的人照結果收尾） */
export async function attemptPending(
    entry: PendingPalaceWrite,
    char: CharacterProfile,
    config: { embedding: EmbeddingConfig; llm: LightLLMConfig },
    /** 所有角色（送給見面主角以外的人時要找主角）；沒給就讀資料庫 */
    characters?: CharacterProfile[],
): Promise<PendingAttempt> {
    if (entry.kind === 'nodes') return attemptNodes(entry, char, config);
    if (entry.kind === 'summary') return attemptSummary(entry, config);
    if (entry.dateSummary?.guest) return attemptGuestDateSummary(entry, char, config, characters);
    return attemptDateSummary(entry, char, config);
}

async function attemptNodes(entry: PendingPalaceWrite, char: CharacterProfile, config: { embedding: EmbeddingConfig; llm: LightLLMConfig }): Promise<PendingAttempt> {
    const { MemoryNodeDB } = await import('./db');
    const left: MemoryNode[] = [];
    // 上次其實存進去的（存到一半頁面關掉）不再存一次
    for (const node of entry.nodes || []) if (!(await MemoryNodeDB.getById(node.id))) left.push({ ...node, embedded: false });
    if (left.length === 0) return { done: true, stored: 0, nodeIds: [] };
    const { storeMemoriesForOwners } = await import('./pipeline');
    const outcomes = await storeMemoriesForOwners(
        [{ charId: char.id, charName: char.name, memories: left, embeddingConfig: config.embedding }],
        config.llm,
        { bindEventBoxes: !!entry.bindEventBoxes, ...(entry.userName ? { userName: entry.userName } : {}) },
    );
    const outcome = outcomes[char.id];
    if (!outcome || outcome.error) return { done: false, error: outcome?.error || '沒存成' };
    return { done: true, stored: outcome.stored, nodeIds: outcome.memories.map(m => m.id) };
}

async function attemptSummary(entry: PendingPalaceWrite, config: { embedding: EmbeddingConfig; llm: LightLLMConfig }): Promise<PendingAttempt> {
    const s = entry.summary;
    if (!s?.content?.trim()) return { done: true, stored: 0, nodeIds: [] };
    const { importDateStorySummary } = await import('./pipeline');
    const r = await importDateStorySummary({ ...s }, config.embedding, config.llm);
    if (r.error === 'lock') return { done: false, busy: true };
    if (r.error) return { done: false, error: r.error };
    // 存了、上次就存了、或宮殿裡有一模一樣的那條：都算在宮殿裡
    const nodeId = r.nodeId || (r.dupOf?.why === 'identical' ? r.dupOf.memoryId : undefined);
    if (nodeId && entry.then) await runThen(entry.then, s.charId, nodeId);
    return { done: true, stored: r.stored, nodeIds: nodeId ? [nodeId] : [] };
}

async function runThen(then: PendingThen, charId: string, nodeId: string): Promise<void> {
    if (then.kind !== 'story-derived') return;
    try {
        const [{ bondEntryById, allRegisteredBondEntries }, { refreshBondEntryRegistry, saveBondEntry }] = await Promise.all([
            import('../bond/entryRegistry'), import('../bond/entries'),
        ]);
        if (allRegisteredBondEntries().length === 0) await refreshBondEntryRegistry();
        const cur = bondEntryById(then.entryId);
        // 那一章刪了（留著記憶那種）：記憶照存，不用記回去
        if (!cur?.story) return;
        const palace = cur.story.derived?.palace || [];
        if (palace.some(p => p.nodeId === nodeId)) return;
        await saveBondEntry({ ...cur, story: { ...cur.story, derived: { ...cur.story.derived, palace: [...palace, { charId, nodeId }] } } });
    } catch (e) {
        console.warn('🏰 [待存記憶] 記憶存了，記回那一章沒成功', e);
    }
}

async function attemptDateSummary(entry: PendingPalaceWrite, char: CharacterProfile, config: { embedding: EmbeddingConfig; llm: LightLLMConfig }): Promise<PendingAttempt> {
    const d = entry.dateSummary;
    if (!d) return { done: true, stored: 0, nodeIds: [] };
    const { DB } = await import('../db');
    const story = await DB.getDateStory(d.storyId);
    // 故事刪了：不用送了
    if (!story) return { done: true, stored: 0, nodeIds: [] };
    if (d.summaryId) {
        const summary = (story.summaries || []).find(s => s.id === d.summaryId);
        // 那段刪了、已經送進去了、或不在排隊了（用戶自己按了送、看過很像的那條）：不用送了
        if (!summary || summary.palaceAt || !summary.palaceQueuedAt || !summary.text?.trim()) return { done: true, stored: 0, nodeIds: [] };
        const { sendDateSummaryToPalace } = await import('../dateSummaryPalace');
        const out = await sendDateSummaryToPalace({ char, story, summary, happenedAt: d.happenedAt, config, ...(d.userName ? { userName: d.userName } : {}), ...(d.force ? { force: true } : {}) });
        if (out === 'busy') return { done: false, busy: true };
        if (out === 'error') return { done: false, error: '送進記憶宮殿沒成功' };
        return { done: true, stored: out === 'stored' ? 1 : 0, nodeIds: [] };
    }
    const final = story.finalSummary;
    if (!final?.text?.trim() || final.palaceAt || !final.palaceQueuedAt) return { done: true, stored: 0, nodeIds: [] };
    const { sendDateFinalToPalace } = await import('../dateStoryFinish');
    const out = await sendDateFinalToPalace({ char, story, config, happenedAt: d.happenedAt, ...(d.userName ? { userName: d.userName } : {}), ...(d.force ? { force: true } : {}) });
    if (out === 'busy') return { done: false, busy: true };
    if (out === 'error') return { done: false, error: '送進記憶宮殿沒成功' };
    return { done: true, stored: out === 'stored' ? 1 : 0, nodeIds: [] };
}

/** 見面總結送給主角以外的那一位：照故事現在的樣子再送（那一位已經在了、不在排隊了、總結刪了就不送） */
async function attemptGuestDateSummary(
    entry: PendingPalaceWrite, guest: CharacterProfile, config: { embedding: EmbeddingConfig; llm: LightLLMConfig }, characters?: CharacterProfile[],
): Promise<PendingAttempt> {
    const d = entry.dateSummary;
    if (!d) return { done: true, stored: 0, nodeIds: [] };
    const { DB } = await import('../db');
    const story = await DB.getDateStory(d.storyId);
    if (!story) return { done: true, stored: 0, nodeIds: [] };
    const target = d.summaryId ? (story.summaries || []).find(s => s.id === d.summaryId) : story.finalSummary;
    const state = target?.palaceGuests?.[guest.id];
    if (!target?.text?.trim() || !state?.queuedAt || state.at) return { done: true, stored: 0, nodeIds: [] };
    const host = characters?.find(c => c.id === story.charId) || await DB.getCharacter(story.charId).catch(() => undefined);
    // 主角刪了：這場的正本也沒了，不用送了
    if (!host) return { done: true, stored: 0, nodeIds: [] };
    const messages = await DB.getRecentMessagesByCharIdAndSource(
        story.personaKey ? { charId: story.charId, personaKey: story.personaKey } : story.charId, 'date', 4000,
    ).catch(() => []);
    const { sendSummaryToGuests } = await import('../dateSummaryPalace');
    const out = await sendSummaryToGuests({
        host, story, ...(d.summaryId ? { summary: target as import('../../types').DateStorySummary } : {}),
        guests: [{ char: guest, config }], happenedAt: d.happenedAt, messages,
        ...(d.userName ? { userName: d.userName } : {}), ...(d.force ? { force: true } : {}),
    });
    const r = out[guest.id];
    if (r === 'busy') return { done: false, busy: true };
    if (r !== 'stored' && r !== 'duplicate') return { done: false, error: '送進記憶宮殿沒成功' };
    return { done: true, stored: r === 'stored' ? 1 : 0, nodeIds: [] };
}

/** 測試用：清掉執行期的狀態 */
export function __resetPendingRuntimeForTest(): void {
    inFlight.clear();
    running = false;
}
