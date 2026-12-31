/**
 * 記事牆的讀寫（plans/memory-memos.md）。純邏輯在 memos.ts。
 *
 * - `memory_memos`：記事本身，進備份。
 * - `memory_memo_vectors`：記事的向量，不進備份；還原後、換了向量模型、上次沒算成的，下一次整理時順便補。
 *
 * 新寫的一律走 `saveMemoBatch`（整理時存記憶那一步成功之後 vectorStore.ts 的 storeBatches 叫它；
 * 牆上手寫、私聊長按「記到記事牆」走 `addManualMemo`，也是它）。牆上改、釘、刪、恢復在檔尾（第 2 批）。
 */
import { openDB } from '../db';
import { memoryCalendarFor } from '../memoryCalendar';
import { parseLocalDateKey } from '../localDate';
import {
    applyMemoStateUpdate, cleanMemoText, dropKnownDuplicates, implicitStateUpdates, knownPromiseTag, memoKey, memoShortDate, memoWallOn,
    MEMO_VECTOR_DUP, newMemoId, pickKnownMemos, replacedIsNewer, sameMemoLine, setMemoPromiseState,
    type KnownMemoRef, type MemoKind, type MemoPromise, type MemoPromiseState, type MemoryMemo, type MemoSource, type MemoStateUpdate,
    type MemoSubject, type MemoVector, type ParsedMemo,
} from './memos';
import { memoHistory } from './memoWall';
import { planMemoRunUndo, type MemoBackfillRun } from './memoBackfill';

/** 記事給模型看的日期：寫的時候記了故事裡的那天就用那天，沒有照現實 */
export const memoStoryDate = (memo: Pick<MemoryMemo, 'at' | 'storyDateKey'>): number =>
    (memo.storyDateKey ? parseLocalDateKey(memo.storyDateKey)?.getTime() : undefined) ?? memo.at;

/** 記事牆開著嗎（讀 os_memory_palace_config；讀不到＝開） */
export function memoWallEnabled(): boolean {
    try {
        if (typeof localStorage === 'undefined') return true;
        return memoWallOn(JSON.parse(localStorage.getItem('os_memory_palace_config') || '{}'));
    } catch {
        return true;
    }
}

export const STORE_MEMORY_MEMOS = 'memory_memos';
export const STORE_MEMORY_MEMO_VECTORS = 'memory_memo_vectors';
/** 補齊過往的紀錄（plans/memory-memos.md 第 3 批，進備份） */
export const STORE_MEMORY_MEMO_RUNS = 'memory_memo_runs';

/** 一次整理最多順便補幾條舊記事的向量 */
export const MEMO_BACKFILL_VECTORS = 100;

const CHANGED_EVENT = 'soren:memory-memos-changed';

const notifyChanged = (charId?: string) => {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent === 'undefined') return;
    try { window.dispatchEvent(new CustomEvent(CHANGED_EVENT, { detail: { charId } })); } catch { /* 畫面晚點自己會再讀 */ }
};

/** 記事變了（畫面重讀用）；回傳取消訂閱 */
export function onMemosChanged(fn: (charId?: string) => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (e: Event) => fn((e as CustomEvent).detail?.charId);
    window.addEventListener(CHANGED_EVENT, handler);
    return () => window.removeEventListener(CHANGED_EVENT, handler);
}

async function withStores<T>(
    stores: string[],
    mode: IDBTransactionMode,
    run: (tx: IDBTransaction) => IDBRequest<T> | void,
): Promise<T | undefined> {
    const db = await openDB();
    const present = stores.filter(name => db.objectStoreNames.contains(name));
    if (present.length === 0) return undefined;
    return new Promise((resolve, reject) => {
        const tx = db.transaction(present, mode);
        const req = run(tx);
        let result: T | undefined;
        if (req) req.onsuccess = () => { result = req.result; };
        tx.oncomplete = () => resolve(result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
    });
}

const toFloat32 = (vec: MemoVector['vector']): Float32Array => {
    if (vec instanceof Float32Array) return vec;
    if (vec instanceof Uint8Array) {
        const copy = vec.byteOffset % 4 === 0 ? vec : new Uint8Array(vec);
        return new Float32Array(copy.buffer, copy.byteOffset, Math.floor(copy.byteLength / 4));
    }
    return new Float32Array(vec as number[]);
};

const forStorage = (vec: MemoVector['vector']): Uint8Array => {
    if (vec instanceof Uint8Array) return vec;
    const f32 = vec instanceof Float32Array ? vec : new Float32Array(vec);
    return new Uint8Array(f32.buffer.slice(f32.byteOffset, f32.byteOffset + f32.byteLength));
};

export const MemoDB = {
    getByCharId: async (charId: string): Promise<MemoryMemo[]> => {
        const rows = await withStores<MemoryMemo[]>([STORE_MEMORY_MEMOS], 'readonly',
            tx => tx.objectStore(STORE_MEMORY_MEMOS).index('charId').getAll(IDBKeyRange.only(charId)));
        return rows || [];
    },
    getById: (id: string) => withStores<MemoryMemo>([STORE_MEMORY_MEMOS], 'readonly', tx => tx.objectStore(STORE_MEMORY_MEMOS).get(id)),
    getAll: async (): Promise<MemoryMemo[]> =>
        (await withStores<MemoryMemo[]>([STORE_MEMORY_MEMOS], 'readonly', tx => tx.objectStore(STORE_MEMORY_MEMOS).getAll())) || [],
    put: async (memo: MemoryMemo): Promise<void> => {
        await withStores([STORE_MEMORY_MEMOS], 'readwrite', tx => { tx.objectStore(STORE_MEMORY_MEMOS).put(memo); });
        notifyChanged(memo.charId);
    },
    /** 刪一條（連向量） */
    delete: async (memo: Pick<MemoryMemo, 'id' | 'charId'>): Promise<void> => {
        await withStores([STORE_MEMORY_MEMOS, STORE_MEMORY_MEMO_VECTORS], 'readwrite', tx => {
            tx.objectStore(STORE_MEMORY_MEMOS).delete(memo.id);
            if (tx.objectStoreNames.contains(STORE_MEMORY_MEMO_VECTORS)) tx.objectStore(STORE_MEMORY_MEMO_VECTORS).delete(memo.id);
        });
        notifyChanged(memo.charId);
    },
};

export const MemoVectorDB = {
    /** 這個角色的記事向量（讀出來一律 Float32Array） */
    getByCharId: async (charId: string): Promise<(MemoVector & { vector: Float32Array })[]> => {
        const rows = await withStores<MemoVector[]>([STORE_MEMORY_MEMO_VECTORS], 'readonly',
            tx => tx.objectStore(STORE_MEMORY_MEMO_VECTORS).index('charId').getAll(IDBKeyRange.only(charId)));
        return (rows || []).map(row => ({ ...row, vector: toFloat32(row.vector) }));
    },
};

/** 跟這組向量設定對得上的向量（模型、維度都一樣） */
export function vectorsForModel(
    rows: ReadonlyArray<MemoVector & { vector: Float32Array }>,
    model: string,
    dimensions?: number,
): Map<string, Float32Array> {
    const out = new Map<string, Float32Array>();
    for (const row of rows) {
        if (row.model !== model) continue;
        if (dimensions && row.dimensions && row.dimensions !== dimensions) continue;
        if (dimensions && row.vector.length !== dimensions) continue;
        out.set(row.memoId, row.vector);
    }
    return out;
}

/** 還沒有這個模型向量的記事（還在的那些，最新的先補） */
export async function memosMissingVectors(charId: string, model: string, cap = MEMO_BACKFILL_VECTORS): Promise<MemoryMemo[]> {
    const [memos, vectors] = await Promise.all([MemoDB.getByCharId(charId), MemoVectorDB.getByCharId(charId)]);
    const have = new Set(vectors.filter(v => v.model === model).map(v => v.memoId));
    return memos
        .filter(m => m.status === 'active' && !have.has(m.id))
        .sort((a, b) => b.at - a.at)
        .slice(0, cap);
}

function cosine(a: Float32Array, b: Float32Array): number {
    if (a.length !== b.length || a.length === 0) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

export interface MemoBatchInput {
    charId: string;
    parsed: ReadonlyArray<ParsedMemo>;
    /** 跟 parsed 一一對應的向量（向量化失敗就不給，記事照存、之後再補） */
    vectors?: ReadonlyArray<Float32Array>;
    /** 順便補向量的舊記事與它們的向量 */
    backfill?: ReadonlyArray<{ memo: MemoryMemo; vector: Float32Array }>;
    /** 已經記得的約定做到了、沒做成、改了時間（plans/memory-memos.md 第 4 批；同一個事務裡套上） */
    updates?: ReadonlyArray<MemoStateUpdate>;
    model?: string;
    dimensions?: number;
    now?: number;
}

export interface MemoBatchResult {
    stored: number;
    replaced: number;
    skipped: number;
    /** 約定的狀態改了幾條 */
    updated: number;
    /** 存進去的記事 id */
    ids: string[];
}

/**
 * 存一個角色這次寫的記事：一模一樣的不存、同一個人的同一種事向量 ≥ 0.95 也不存；
 * replaces 對到的那條改成 changed。全部在同一個事務裡寫完。
 */
export async function saveMemoBatch(input: MemoBatchInput): Promise<MemoBatchResult> {
    const result: MemoBatchResult = { stored: 0, replaced: 0, skipped: 0, updated: 0, ids: [] };
    const now = input.now ?? Date.now();
    if (input.parsed.length === 0 && !input.backfill?.length && !input.updates?.length) return result;
    const existing = await MemoDB.getByCharId(input.charId);
    const vectorOf = new Map<ParsedMemo, Float32Array>();
    input.parsed.forEach((p, i) => { const v = input.vectors?.[i]; if (v && v.length) vectorOf.set(p, v); });

    // 模型把「做到了」又寫成一條一模一樣的新記事（沒用 {"done": "K3"}）：當成那條做到了
    const updates = [...(input.updates || []), ...implicitStateUpdates(input.parsed, existing)];
    const kept = dropKnownDuplicates(input.parsed, existing);
    result.skipped += input.parsed.length - kept.length;

    // 向量很像的也當同一條（同一條線、同一個人、同一種事）
    const existingVectors = input.model && vectorOf.size > 0
        ? vectorsForModel(await MemoVectorDB.getByCharId(input.charId), input.model, input.dimensions)
        : new Map<string, Float32Array>();
    const activeById = new Map(existing.filter(m => m.status === 'active').map(m => [m.id, m]));
    // 補齊過往的也跟被換掉的那幾條比（舊的樣子不再回到牆上）
    const anyById = new Map(existing.map(m => [m.id, m]));
    const toStore: { memo: MemoryMemo; vector?: Float32Array }[] = [];
    for (const p of kept) {
        const vec = vectorOf.get(p);
        if (vec && existingVectors.size > 0) {
            let dup = false;
            const pool = p.memo.origin === 'backfill' ? anyById : activeById;
            for (const [id, old] of existingVectors) {
                const oldMemo = pool.get(id);
                if (!oldMemo || id === p.replacesId) continue;
                if (!sameMemoLine(oldMemo, p.memo.personaKey) || oldMemo.subject !== p.memo.subject || oldMemo.kind !== p.memo.kind) continue;
                if (cosine(vec, old) >= MEMO_VECTOR_DUP) { dup = true; break; }
            }
            if (dup) { result.skipped++; continue; }
        }
        toStore.push({ memo: p.memo, ...(vec ? { vector: vec } : {}) });
        if (vec) existingVectors.set(p.memo.id, vec);
        activeById.set(p.memo.id, p.memo);
        anyById.set(p.memo.id, p.memo);
    }

    // 換掉的舊記事
    const changed: MemoryMemo[] = [];
    for (const p of kept) {
        if (!p.replacesId || !toStore.some(s => s.memo === p.memo)) continue;
        const old = existing.find(m => m.id === p.replacesId);
        if (!old || old.status !== 'active' || memoKey(old.text) === memoKey(p.memo.text)) continue;
        if (changed.some(c => c.id === old.id)) continue;
        if (replacedIsNewer(p.memo, old)) {
            // 補齊過往寫到比較早的樣子：舊的那條是後來的，留在牆上；新寫的這條掛在它底下當「以前」
            p.memo.status = 'changed';
            p.memo.changedTo = old.id;
            p.memo.changedAt = old.at;
            continue;
        }
        changed.push({ ...old, status: 'changed', changedTo: p.memo.id, changedAt: now, updatedAt: now });
    }

    // 約定的狀態（這一批換掉的那幾條不套）
    const settled: MemoryMemo[] = [];
    for (const u of updates) {
        if (changed.some(c => c.id === u.memoId)) continue;
        const cur = settled.find(m => m.id === u.memoId) || existing.find(m => m.id === u.memoId);
        if (!cur) continue;
        const next = applyMemoStateUpdate(cur, u, now);
        if (!next) continue;
        const i = settled.findIndex(m => m.id === next.id);
        if (i >= 0) settled[i] = next; else settled.push(next);
    }

    const model = input.model || '';
    const dims = input.dimensions || 0;
    const vectorRow = (memo: MemoryMemo, vector: Float32Array): MemoVector => ({
        memoId: memo.id, charId: memo.charId, model, dimensions: dims || vector.length, vector: forStorage(vector),
    });
    await withStores([STORE_MEMORY_MEMOS, STORE_MEMORY_MEMO_VECTORS], 'readwrite', tx => {
        const memoStore = tx.objectStore(STORE_MEMORY_MEMOS);
        const vecStore = tx.objectStoreNames.contains(STORE_MEMORY_MEMO_VECTORS) ? tx.objectStore(STORE_MEMORY_MEMO_VECTORS) : null;
        for (const { memo, vector } of toStore) {
            memoStore.put(memo);
            if (vector && vecStore && model) vecStore.put(vectorRow(memo, vector));
        }
        for (const memo of changed) memoStore.put(memo);
        for (const memo of settled) memoStore.put(memo);
        if (vecStore && model) for (const { memo, vector } of input.backfill || []) vecStore.put(vectorRow(memo, vector));
    });
    result.stored = toStore.length;
    result.replaced = changed.length;
    result.updated = settled.length;
    result.ids = toStore.map(s => s.memo.id);
    if (toStore.length || changed.length || settled.length) notifyChanged(input.charId);
    return result;
}

/**
 * 一次整理要附的「已經記得的小事」：這個角色這條線、還是這樣的；太多時照這段原文挑（memos.ts 的 pickKnownMemos）。
 * dateOf：給模型看的日期（照故事的時鐘換好）；沒給照現實的 M/D。
 */
export function knownMemoRefs(
    memos: ReadonlyArray<MemoryMemo>,
    windowText: string,
    opts: { personaKey?: string; cap?: number; names?: ReadonlyArray<string>; dateOf?: (memo: MemoryMemo) => number; now?: number; ownerId?: string } = {},
): KnownMemoRef[] {
    const now = opts.now ?? Date.now();
    return pickKnownMemos(memos, windowText, opts).map(memo => {
        // 架空曆法的世界：日期照時間線寫，跟這次請求的行首同一套（utils/memoryCalendar.ts）
        const calendar = memoryCalendarFor(memo.charId);
        const promise = knownPromiseTag(memo, now, calendar);
        return {
            id: memo.id,
            text: memo.text,
            date: memoShortDate(opts.dateOf ? opts.dateOf(memo) : memo.at, now, calendar),
            ...(opts.ownerId ? { ownerId: opts.ownerId } : {}),
            ...(promise ? { promise } : {}),
        };
    });
}

/**
 * 一次寫好幾個人的那幾條路（群聊、角色私聊、多人見面）：每個人這條線上還是這樣的記事，給提示詞挑「已經記得的小事」。
 * 記事牆關著回 undefined（提示詞一字不差）；讀不到某一位就當他沒有。
 */
export async function loadKnownMemosForOwners(
    owners: ReadonlyArray<{ id: string; personaKey?: string }>,
): Promise<Record<string, MemoryMemo[]> | undefined> {
    if (!memoWallEnabled() || owners.length === 0) return undefined;
    const out: Record<string, MemoryMemo[]> = {};
    for (const owner of owners) {
        const list = await MemoDB.getByCharId(owner.id).catch(() => [] as MemoryMemo[]);
        out[owner.id] = list.filter(m => m.status === 'active' && sameMemoLine(m, owner.personaKey));
    }
    return out;
}

/** 這次要存的記事：線、群標好，順便帶上還沒有這個模型向量的舊記事（vectorStore 的 MemoWrite） */
export async function prepareMemoWrite(
    charId: string,
    parsed: ParsedMemo[],
    opts: { model?: string; personaKey?: string; withPersonaKeys?: string[]; groupId?: string } = {},
    updates?: MemoStateUpdate[],
): Promise<{ charId: string; parsed: ParsedMemo[]; backfill?: MemoryMemo[]; updates?: MemoStateUpdate[] }> {
    for (const p of parsed) {
        p.memo.charId = charId;
        if (opts.personaKey) p.memo.personaKey = opts.personaKey;
        if (opts.withPersonaKeys?.length) p.memo.withPersonaKeys = opts.withPersonaKeys;
        if (opts.groupId) p.memo.groupId = opts.groupId;
    }
    let backfill: MemoryMemo[] = [];
    if (opts.model) {
        try { backfill = await memosMissingVectors(charId, opts.model); } catch { backfill = []; }
    }
    return { charId, parsed, ...(backfill.length ? { backfill } : {}), ...(updates?.length ? { updates } : {}) };
}

// ─── 牆上的改、釘、刪、恢復、手寫（plans/memory-memos.md 第 2 批） ─────────

export type MemoPatch = Partial<Pick<MemoryMemo, 'text' | 'kind' | 'subject' | 'pinned' | 'aboutIds' | 'aboutNames'>> & {
    /** 約定的狀態（null＝拿掉；不是約定的種類一律拿掉） */
    promise?: MemoPromise | null;
};

/** 改一條：內文改了，舊的向量對不上了就刪掉（下一次整理時重算） */
export async function updateMemo(memo: MemoryMemo, patch: MemoPatch, now = Date.now()): Promise<MemoryMemo> {
    const next: MemoryMemo = { ...memo, updatedAt: now };
    let textChanged = false;
    if (patch.text !== undefined) {
        const text = cleanMemoText(patch.text);
        if (text && memoKey(text) !== memoKey(memo.text)) textChanged = true;
        if (text) next.text = text;
    }
    if (patch.kind) next.kind = patch.kind;
    if (patch.subject) next.subject = patch.subject;
    if (next.kind === 'thought') next.subject = 'self';
    if (patch.pinned !== undefined) {
        if (patch.pinned) next.pinned = true; else delete next.pinned;
    }
    if (patch.aboutIds !== undefined) {
        if (patch.aboutIds.length) next.aboutIds = [...patch.aboutIds]; else delete next.aboutIds;
    }
    if (patch.aboutNames !== undefined) {
        if (patch.aboutNames.length) next.aboutNames = [...patch.aboutNames]; else delete next.aboutNames;
    }
    if (patch.promise !== undefined) {
        if (patch.promise) next.promise = { ...patch.promise }; else delete next.promise;
    }
    if (next.kind !== 'promise') delete next.promise;
    await withStores([STORE_MEMORY_MEMOS, STORE_MEMORY_MEMO_VECTORS], 'readwrite', tx => {
        tx.objectStore(STORE_MEMORY_MEMOS).put(next);
        if (textChanged && tx.objectStoreNames.contains(STORE_MEMORY_MEMO_VECTORS)) tx.objectStore(STORE_MEMORY_MEMO_VECTORS).delete(memo.id);
    });
    notifyChanged(memo.charId);
    return next;
}

/**
 * 你自己改一條約定的狀態（牆上「做到了」「沒做成」「改回還沒做到」、手寫時選的；plans/memory-memos.md 第 4 批）。
 * state null＝不是要去做的事（拿掉狀態）。做到、沒做成記在 at 那一刻（沒給＝現在），dateKey 是那一刻在故事裡的哪天。
 */
export async function setMemoPromise(
    memo: MemoryMemo,
    state: MemoPromiseState | null,
    opts: { at?: number; dateKey?: string; source?: MemoSource; due?: string; dueDateKey?: string; now?: number } = {},
): Promise<MemoryMemo> {
    const now = opts.now ?? Date.now();
    const next = setMemoPromiseState(memo, state, { ...opts, now });
    await MemoDB.put(next);
    return next;
}

/** 約定「加到行事曆」之後記下那一筆（不重複加）；eventId null＝那筆已經不在了，拿掉 */
export async function linkMemoCalendarEvent(memo: MemoryMemo, eventId: string | null, now = Date.now()): Promise<MemoryMemo> {
    if (!memo.promise) return memo;
    const promise = { ...memo.promise };
    if (eventId) promise.calendarEventId = eventId; else delete promise.calendarEventId;
    const next: MemoryMemo = { ...memo, promise, updatedAt: now };
    await MemoDB.put(next);
    return next;
}

/**
 * 刪一條。它換掉過別條時：
 * - `restore`：最近被它換掉的那條回到牆上（其他更舊的改指向那條）
 * - `all`：連以前那串一起刪
 * 被換掉的那條自己被刪（從「以前」那串裡刪）就只刪它，換成它的那條不動。
 */
export async function deleteMemo(memo: MemoryMemo, mode: 'restore' | 'all' = 'restore', now = Date.now()): Promise<void> {
    const all = await MemoDB.getByCharId(memo.charId);
    const history = memo.status === 'active' ? memoHistory(memo, all) : [];
    const toDelete = [memo.id, ...(mode === 'all' ? history.map(m => m.id) : [])];
    const toPut: MemoryMemo[] = [];
    if (mode === 'restore' && history.length) {
        // 直接被它換掉的那幾條裡，最近換的那條回來
        const direct = history.filter(m => m.changedTo === memo.id)
            .sort((a, b) => (b.changedAt || b.updatedAt) - (a.changedAt || a.updatedAt));
        const back = direct[0];
        if (back) {
            const restored: MemoryMemo = { ...back, status: 'active', updatedAt: now };
            delete restored.changedTo;
            delete restored.changedAt;
            toPut.push(restored);
            for (const other of direct.slice(1)) toPut.push({ ...other, changedTo: back.id, updatedAt: now });
        }
    }
    await withStores([STORE_MEMORY_MEMOS, STORE_MEMORY_MEMO_VECTORS], 'readwrite', tx => {
        const memoStore = tx.objectStore(STORE_MEMORY_MEMOS);
        const vecStore = tx.objectStoreNames.contains(STORE_MEMORY_MEMO_VECTORS) ? tx.objectStore(STORE_MEMORY_MEMO_VECTORS) : null;
        for (const id of toDelete) { memoStore.delete(id); vecStore?.delete(id); }
        for (const m of toPut) memoStore.put(m);
    });
    notifyChanged(memo.charId);
}

/** 被換掉的那條其實還是對的：放回牆上（換成的那條不動，兩條都在） */
export async function restoreMemo(memo: MemoryMemo, now = Date.now()): Promise<MemoryMemo> {
    const next: MemoryMemo = { ...memo, status: 'active', updatedAt: now };
    delete next.changedTo;
    delete next.changedAt;
    await MemoDB.put(next);
    return next;
}

export interface ManualMemoInput {
    charId: string;
    text: string;
    kind: MemoKind;
    subject: MemoSubject;
    /** 哪條線（沒有＝主線） */
    personaKey?: string;
    /** 那件事的現實時刻 */
    at: number;
    /** 這條線有故事的時鐘時，故事裡是哪天 */
    storyDateKey?: string;
    aboutIds?: string[];
    aboutNames?: string[];
    source?: MemoSource;
    groupId?: string;
    pinned?: boolean;
    /** 跟這條換掉的（牆上「這條變了」） */
    replacesId?: string;
    /** 要去做的約定（只有 kind 'promise' 收） */
    promise?: MemoPromise;
    now?: number;
}

/**
 * 手寫一條（牆上「＋」、私聊長按「記到記事牆」）。照樣過本機查重：一模一樣的回 stored 0。
 * 不打向量化：下一次整理時順便補（memosMissingVectors），沒有向量的照樣想得起來，只是只比關鍵字。
 */
export async function addManualMemo(input: ManualMemoInput): Promise<MemoBatchResult & { memo?: MemoryMemo }> {
    const now = input.now ?? Date.now();
    const text = cleanMemoText(input.text);
    const memo: MemoryMemo = {
        id: newMemoId(),
        charId: input.charId,
        text,
        kind: input.kind,
        subject: input.kind === 'thought' ? 'self' : input.subject,
        at: input.at,
        status: 'active',
        origin: 'manual',
        createdAt: now,
        updatedAt: now,
    };
    if (input.personaKey) memo.personaKey = input.personaKey;
    if (input.storyDateKey) memo.storyDateKey = input.storyDateKey;
    if (input.aboutIds?.length) memo.aboutIds = [...input.aboutIds];
    if (input.aboutNames?.length) memo.aboutNames = [...input.aboutNames];
    if (input.source) memo.source = { ...input.source };
    if (input.groupId) memo.groupId = input.groupId;
    if (input.pinned) memo.pinned = true;
    if (input.promise && input.kind === 'promise') memo.promise = { ...input.promise };
    const result = await saveMemoBatch({
        charId: input.charId,
        parsed: [input.replacesId ? { memo, replacesId: input.replacesId } : { memo }],
        now,
    });
    return result.stored ? { ...result, memo } : result;
}

// ─── 補齊過往的紀錄（plans/memory-memos.md 第 3 批） ─────────

const RUNS_CHANGED_EVENT = 'soren:memory-memo-runs-changed';

/** 補齊過往的紀錄變了（畫面重讀用）；回傳取消訂閱 */
export function onMemoRunsChanged(fn: (charId?: string) => void): () => void {
    if (typeof window === 'undefined') return () => {};
    const handler = (e: Event) => fn((e as CustomEvent).detail?.charId);
    window.addEventListener(RUNS_CHANGED_EVENT, handler);
    return () => window.removeEventListener(RUNS_CHANGED_EVENT, handler);
}

const notifyRunsChanged = (charId?: string) => {
    if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function' || typeof CustomEvent === 'undefined') return;
    try { window.dispatchEvent(new CustomEvent(RUNS_CHANGED_EVENT, { detail: { charId } })); } catch { /* 畫面晚點自己會再讀 */ }
};

export const MemoRunDB = {
    /** 這個角色的每一次（新的在前） */
    getByCharId: async (charId: string): Promise<MemoBackfillRun[]> => {
        const rows = await withStores<MemoBackfillRun[]>([STORE_MEMORY_MEMO_RUNS], 'readonly',
            tx => tx.objectStore(STORE_MEMORY_MEMO_RUNS).index('charId').getAll(IDBKeyRange.only(charId)));
        return (rows || []).sort((a, b) => b.createdAt - a.createdAt);
    },
    getById: (id: string) => withStores<MemoBackfillRun>([STORE_MEMORY_MEMO_RUNS], 'readonly', tx => tx.objectStore(STORE_MEMORY_MEMO_RUNS).get(id)),
    put: async (run: MemoBackfillRun): Promise<void> => {
        await withStores([STORE_MEMORY_MEMO_RUNS], 'readwrite', tx => { tx.objectStore(STORE_MEMORY_MEMO_RUNS).put(run); });
        notifyRunsChanged(run.charId);
    },
    delete: async (run: MemoBackfillRun): Promise<void> => {
        await withStores([STORE_MEMORY_MEMO_RUNS], 'readwrite', tx => { tx.objectStore(STORE_MEMORY_MEMO_RUNS).delete(run.id); });
        notifyRunsChanged(run.charId);
    },
};

/**
 * 撤回一次補齊：那一次寫的記事（帶它的 runId）連向量刪掉，被換掉的照 memoBackfill.ts 的 planMemoRunUndo 回來；
 * 紀錄留著標成撤回了（從記憶補的那幾條記憶算回沒看過）。回傳刪了幾條、回來幾條。
 */
export async function undoMemoRun(run: MemoBackfillRun, now = Date.now()): Promise<{ removed: number; restored: number }> {
    const all = await MemoDB.getByCharId(run.charId);
    const plan = planMemoRunUndo(run.id, all, now);
    await withStores([STORE_MEMORY_MEMOS, STORE_MEMORY_MEMO_VECTORS], 'readwrite', tx => {
        const memoStore = tx.objectStore(STORE_MEMORY_MEMOS);
        const vecStore = tx.objectStoreNames.contains(STORE_MEMORY_MEMO_VECTORS) ? tx.objectStore(STORE_MEMORY_MEMO_VECTORS) : null;
        for (const id of plan.deleteIds) { memoStore.delete(id); vecStore?.delete(id); }
        for (const memo of plan.put) memoStore.put(memo);
    });
    if (plan.deleteIds.length || plan.put.length) notifyChanged(run.charId);
    await MemoRunDB.put({ ...run, status: 'undone', undoneAt: now, updatedAt: now });
    return { removed: plan.deleteIds.length, restored: plan.put.filter(m => m.status === 'active').length };
}
