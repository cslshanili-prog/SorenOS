/**
 * 記事牆的讀寫（plans/memory-memos.md）。純邏輯在 memos.ts。
 *
 * - `memory_memos`：記事本身，進備份。
 * - `memory_memo_vectors`：記事的向量，不進備份；還原後、換了向量模型、上次沒算成的，下一次整理時順便補。
 *
 * 寫進來只有一條路：`saveMemoBatch`（存記憶那一步成功之後，vectorStore.ts 的 storeBatches 叫它）。
 */
import { openDB } from '../db';
import { parseLocalDateKey } from '../localDate';
import {
    dropKnownDuplicates, memoKey, memoShortDate, memoWallOn, MEMO_VECTOR_DUP, pickKnownMemos, sameMemoLine,
    type KnownMemoRef, type MemoryMemo, type MemoVector, type ParsedMemo,
} from './memos';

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
    model?: string;
    dimensions?: number;
    now?: number;
}

export interface MemoBatchResult {
    stored: number;
    replaced: number;
    skipped: number;
    /** 存進去的記事 id */
    ids: string[];
}

/**
 * 存一個角色這次寫的記事：一模一樣的不存、同一個人的同一種事向量 ≥ 0.95 也不存；
 * replaces 對到的那條改成 changed。全部在同一個事務裡寫完。
 */
export async function saveMemoBatch(input: MemoBatchInput): Promise<MemoBatchResult> {
    const result: MemoBatchResult = { stored: 0, replaced: 0, skipped: 0, ids: [] };
    const now = input.now ?? Date.now();
    if (input.parsed.length === 0 && !input.backfill?.length) return result;
    const existing = await MemoDB.getByCharId(input.charId);
    const vectorOf = new Map<ParsedMemo, Float32Array>();
    input.parsed.forEach((p, i) => { const v = input.vectors?.[i]; if (v && v.length) vectorOf.set(p, v); });

    const kept = dropKnownDuplicates(input.parsed, existing);
    result.skipped += input.parsed.length - kept.length;

    // 向量很像的也當同一條（同一條線、同一個人、同一種事）
    const existingVectors = input.model && vectorOf.size > 0
        ? vectorsForModel(await MemoVectorDB.getByCharId(input.charId), input.model, input.dimensions)
        : new Map<string, Float32Array>();
    const activeById = new Map(existing.filter(m => m.status === 'active').map(m => [m.id, m]));
    const toStore: { memo: MemoryMemo; vector?: Float32Array }[] = [];
    for (const p of kept) {
        const vec = vectorOf.get(p);
        if (vec && existingVectors.size > 0) {
            let dup = false;
            for (const [id, old] of existingVectors) {
                const oldMemo = activeById.get(id);
                if (!oldMemo || id === p.replacesId) continue;
                if (!sameMemoLine(oldMemo, p.memo.personaKey) || oldMemo.subject !== p.memo.subject || oldMemo.kind !== p.memo.kind) continue;
                if (cosine(vec, old) >= MEMO_VECTOR_DUP) { dup = true; break; }
            }
            if (dup) { result.skipped++; continue; }
        }
        toStore.push({ memo: p.memo, ...(vec ? { vector: vec } : {}) });
        if (vec) existingVectors.set(p.memo.id, vec);
        activeById.set(p.memo.id, p.memo);
    }

    // 換掉的舊記事
    const changed: MemoryMemo[] = [];
    for (const p of kept) {
        if (!p.replacesId || !toStore.some(s => s.memo === p.memo)) continue;
        const old = existing.find(m => m.id === p.replacesId);
        if (!old || old.status !== 'active' || memoKey(old.text) === memoKey(p.memo.text)) continue;
        if (changed.some(c => c.id === old.id)) continue;
        changed.push({ ...old, status: 'changed', changedTo: p.memo.id, changedAt: now, updatedAt: now });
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
        if (vecStore && model) for (const { memo, vector } of input.backfill || []) vecStore.put(vectorRow(memo, vector));
    });
    result.stored = toStore.length;
    result.replaced = changed.length;
    result.ids = toStore.map(s => s.memo.id);
    if (toStore.length || changed.length) notifyChanged(input.charId);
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
    return pickKnownMemos(memos, windowText, opts).map(memo => ({
        id: memo.id,
        text: memo.text,
        date: memoShortDate(opts.dateOf ? opts.dateOf(memo) : memo.at, now),
        ...(opts.ownerId ? { ownerId: opts.ownerId } : {}),
    }));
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
): Promise<{ charId: string; parsed: ParsedMemo[]; backfill?: MemoryMemo[] }> {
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
    return { charId, parsed, ...(backfill.length ? { backfill } : {}) };
}
