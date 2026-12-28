/**
 * Memory Palace — 向量化 + 存儲 + 去重
 *
 * 將提取出的 MemoryNode 批量向量化，
 * 與已有向量做去重（餘弦 > 0.9 跳過），
 * 然後存入 memory_nodes 和 memory_vectors。
 */

import { settleRelativeTime } from './relativeTime';
import type { MemoryWriteClock } from '../storyTimeMap';
import { NEAR_DUP_LOW, NEAR_DUP_MAX_MATCHES, judgeNearDupAndLinks, type DeepLink, type NearDupCandidate, type NearDupJudge, type NearDupMemoItem } from './nearDuplicate';
import { applyMemoryMeta } from './classifyRules';
import { stripSourcePrefix } from './sourceLabel';
import type { EmbeddingConfig, MemoryNode, MemoryVector, RemoteVectorConfig } from './types';
import { MemoryNodeDB, MemoryVectorDB, ensureFloat32 } from './db';
import { getEmbeddings, cosineSimilarity } from './embedding';
import { upsertVector as remoteUpsert } from './supabaseVector';
import type { MemoryMemo, MemoStateUpdate, ParsedMemo } from './memos';
import { saveMemoBatch, type MemoBatchResult } from './memoStore';

const DEDUP_THRESHOLD = 0.9;

export interface VectorizeOptions {
    skipDedup?: boolean;
    /**
     * 存入前把內文裡的「昨天、上週」定下來（plans/memory-palace-cleanup.md 2.1）：
     * replace＝換成日期（模型寫的新記憶）；annotate＝保留原字補日期（搬家匯入，不動原文）。
     * 直接改傳進來的節點，呼叫端後面拿到的就是定好日期的內文。
     */
    normalizeTime?: 'replace' | 'annotate';
    /**
     * 故事的時鐘（utils/storyTimeMap.ts）：定日期時「今天」是故事裡的那天（見面設在 12/5 就寫 12 月 5 日）。
     * 每條照自己的來源挑尺（見面來的照那場見面）；沒給照現實。
     */
    clock?: MemoryWriteClock;
    /**
     * 相似度 0.80～0.90 的交給副 API 判斷是不是重複（plans/memory-palace-cleanup.md 2.2）。
     * 沒給就照舊（只有 > 0.90 跳過）。
     * 跟 skipDedup 一起給（自動整理那條路：不同天的同類日常常 > 0.90，不能硬跳）時，
     * 不做硬跳，0.80 以上全部交給模型看日期分辨。
     */
    nearDup?: NearDupJudge;
    /**
     * 存前檢查不跟這幾條比（照新寫法重整一段時，要封存的舊記憶，plans/memory-palace-detail.md 5.1）：
     * 不然新寫的會被當成重複跳掉、或被問成「已經記過」。
     */
    excludeIds?: ReadonlySet<string>;
    /**
     * 內文跟宮殿裡某一條一模一樣（不看開頭的〔來源〕和空白）就直接跳過，不問模型。
     * 總結送進宮殿那條路用：它不走 0.90 的硬閘（skipDedup＋nearDup），同一份總結再送一次靠這個擋
     * （2026-12-21 Liora：里程碑那場的總結被 0.90 硬閘當成重複，宮殿裡卻找不到像的）。
     */
    skipIdentical?: boolean;
    /**
     * 這次一起寫的記事（plans/memory-memos.md 2.5）：向量跟記憶同一次向量化算，記憶存完（成不成都）照存；
     * 向量化失敗就先不帶向量存，下一次整理時補。結果在 `memos`。
     */
    memos?: MemoWrite;
}

/** 一個人這次要存的記事 */
export interface MemoWrite {
    charId: string;
    parsed: ParsedMemo[];
    /** 還沒有這個模型向量的舊記事，順便補（memoStore.memosMissingVectors） */
    backfill?: MemoryMemo[];
    /** 已經記得的約定做到了、沒做成、改時間（不用向量） */
    updates?: MemoStateUpdate[];
}

const memoWorkCount = (w?: MemoWrite) => (w ? w.parsed.length + (w.backfill?.length || 0) + (w.updates?.length || 0) : 0);

/** 比「一模一樣」用的內文：拿掉開頭的〔見面〈…〉的劇情摘要〕這類來源、所有空白 */
export const identityText = (content: string): string => stripSourcePrefix(content || '').replace(/\s+/g, '');

/**
 * 向量化並存儲記憶節點
 *
 * 流程：
 * 1. 批量向量化 nodes 的 content
 * 2. 與已有向量做去重（cosine > 0.9 的跳過）
 * 3. 保存 MemoryNode (embedded=true) + MemoryVector
 *
 * skipDedup 保留給那些"入口就保證不會重"的路徑用（比如 EventBox 壓縮後寫回
 * summary 節點 —— summary 是 LLM 新合成的唯一結果，不會和已有記憶撞）。
 * 遷移路徑**不要**傳 skipDedup —— 語義去重能擋掉 sub-batch 之間對同一件事的
 * 重複提取（比如"7-12 號某天回憶起 3 號那件事"）。
 */
export async function vectorizeAndStore(
    nodes: MemoryNode[],
    embeddingConfig: EmbeddingConfig,
    remoteVectorConfig?: RemoteVectorConfig,
    options: VectorizeOptions = {},
): Promise<VectorizeResult> {
    if (nodes.length === 0 && memoWorkCount(options.memos) === 0) return emptyResult();
    const [result] = await storeBatches([{ nodes, embeddingConfig, remoteVectorConfig, ...(options.memos ? { memos: options.memos } : {}) }], options);
    if (result.error) throw result.error;
    return result;
}

/** 一個人的一批（群聊、角色私聊一次寫好幾個人時，一人一批） */
export interface OwnerStoreBatch {
    nodes: MemoryNode[];
    embeddingConfig: EmbeddingConfig;
    remoteVectorConfig?: RemoteVectorConfig;
    /** 存前檢查的提示詞裡標「這是誰的記憶」 */
    ownerName?: string;
    /** 這個人這次寫的記事（plans/memory-memos.md） */
    memos?: MemoWrite;
}

/**
 * 好幾個人的記憶一起存（plans/memory-palace-detail.md 3.1）：每個人照自己的宮殿去重，
 * 0.80～0.90 的存前檢查所有人併成一次請求（每組標明是誰的記憶，只跟他自己的舊記憶比）。
 * 群聊、角色私聊這種一般整理不帶「最近的記憶」L 清單、也不做 linkAll——深層關聯只對很像的那幾條順便問。
 * 多人見面的總結送給在場的每一位（pipeline.importDateStorySummaryForOwners）會帶 summary、classify、linkAll
 * 與每個人自己的 L：所有人照樣併成一次請求，每組標明是誰的、只連到他自己的舊記憶；記事（memos）好幾個人時不寫。
 * 一個人的向量化失敗只影響他那一批（結果帶 error），其他人照存。
 */
export async function vectorizeAndStoreMany(
    batches: OwnerStoreBatch[],
    options: Omit<VectorizeOptions, 'memos'> = {},
): Promise<(VectorizeResult & { error?: Error })[]> {
    return storeBatches(batches, options);
}

/** 每條新記憶都送去問關聯（給了 linkAll 和最近的記憶 L 才算） */
const linkAllOf = (options: VectorizeOptions): boolean =>
    !!options.nearDup?.linkAll && (options.nearDup.linkCandidates?.length || 0) > 0;

const emptyResult = (): VectorizeResult => ({ stored: 0, skipped: 0, nearDupLinks: [], deepLinks: [], linksJudged: false });

const embeddingKey = (c: EmbeddingConfig) => JSON.stringify([c.baseUrl, c.model, c.apiKey, c.dimensions]);

async function storeBatches(
    batches: OwnerStoreBatch[],
    options: VectorizeOptions,
): Promise<(VectorizeResult & { error?: Error })[]> {
    const results: (VectorizeResult & { error?: Error })[] = batches.map(() => emptyResult());
    const multi = batches.filter(b => b.nodes.length > 0).length > 1;

    if (options.normalizeTime) {
        for (const batch of batches) for (const node of batch.nodes) {
            const settled = settleRelativeTime(node, options.normalizeTime, undefined, options.clock?.atFor(node));
            if (settled === node) continue;
            node.content = settled.content;
            if (!('relativeTimeAnchor' in settled)) delete node.relativeTimeAnchor;
        }
    }

    // 1. 批量向量化：同一組 Embedding 設定的人併成一次（記事的向量也搭這一次，plans/memory-memos.md 2.5）
    const vectorsOf: (Float32Array[] | null)[] = batches.map(() => null);
    const memoVectorsOf: (Float32Array[] | null)[] = batches.map(() => null);
    const memoTextsOf = (batch: OwnerStoreBatch): string[] => batch.memos
        ? [...batch.memos.parsed.map(p => p.memo.text), ...(batch.memos.backfill || []).map(m => m.text)]
        : [];
    const groups = new Map<string, number[]>();
    batches.forEach((batch, i) => {
        // 只有約定狀態要改的不用向量化（不然會送一個空的向量化請求）
        if (batch.nodes.length === 0 && memoTextsOf(batch).length === 0) return;
        const key = embeddingKey(batch.embeddingConfig);
        groups.set(key, [...(groups.get(key) || []), i]);
    });
    for (const indexes of groups.values()) {
        const texts = indexes.flatMap(i => [...batches[i].nodes.map(n => n.content), ...memoTextsOf(batches[i])]);
        try {
            const vectors = await getEmbeddings(texts, batches[indexes[0]].embeddingConfig);
            if (vectors.length !== texts.length || vectors.some(vector => !vector.length || !Array.from(vector).every(Number.isFinite))) {
                throw new Error('Embedding 返回的向量不完整或無效，本次沒有寫入記憶');
            }
            let offset = 0;
            for (const i of indexes) {
                vectorsOf[i] = vectors.slice(offset, offset + batches[i].nodes.length);
                offset += batches[i].nodes.length;
                const memoCount = memoTextsOf(batches[i]).length;
                memoVectorsOf[i] = vectors.slice(offset, offset + memoCount);
                offset += memoCount;
            }
        } catch (e: any) {
            // 只有記事、沒有記憶的那位不算失敗：記事先不帶向量存
            for (const i of indexes) if (batches[i].nodes.length > 0) results[i].error = e instanceof Error ? e : new Error(String(e));
        }
    }

    // 2. 每個人跟自己的宮殿比：> 0.90 跳過、0.80～0.90 收進候選
    const entriesOf: { node: MemoryNode; vector: MemoryVector }[][] = batches.map(() => []);
    const candidates: NearDupCandidate[] = [];
    const ownerOfCandidate: number[] = [];
    const compare = !options.skipDedup || !!options.nearDup;
    for (let b = 0; b < batches.length; b++) {
        const batch = batches[b];
        const vectors = vectorsOf[b];
        if (!vectors || batch.nodes.length === 0) continue;
        const existingVectors = compare
            ? (await MemoryVectorDB.getAllByCharId(batch.nodes[0].charId)).filter(ev => !options.excludeIds?.has(ev.memoryId))
            : [];
        // 一模一樣的那條（skipIdentical）：內文 → 舊記憶 id
        const identical = new Map<string, string>();
        if (options.skipIdentical) {
            for (const old of await MemoryNodeDB.getByCharId(batch.nodes[0].charId)) {
                if (options.excludeIds?.has(old.id)) continue;
                const key = identityText(old.content);
                if (key && !identical.has(key)) identical.set(key, old.id);
            }
        }
        // 這批之前就在的向量數；0.80～0.90 只跟它們比（同批彼此重複由提取的 sameAs 與 0.90 硬閘管）
        const preexistingCount = existingVectors.length;
        const entries = entriesOf[b];
        const bands: { index: number; matches: { memoryId: string; similarity: number }[] }[] = [];
        for (let i = 0; i < batch.nodes.length; i++) {
            const node = batch.nodes[i];
            const vector = vectors[i];
            // 去重檢查 — ensureFloat32 兼容三種存儲形態（number[] / Float32Array
            // / Uint8Array），同時保護 cosineSimilarity 不被 Uint8Array 誤讀字節當數。
            const queryF32 = ensureFloat32(vector);
            const sameText = options.skipIdentical ? identical.get(identityText(node.content)) : undefined;
            if (sameText) {
                console.log(`♻️ [VectorStore] 宮殿裡已經有一模一樣的，不再存一次: "${node.content.slice(0, 30)}..."`);
                results[b].skipped++;
                (results[b].dupOf ||= []).push({ newId: node.id, memoryId: sameText, why: 'identical' });
                continue;
            }
            let duplicateOf: string | undefined;
            const band: { memoryId: string; similarity: number }[] = [];
            if (compare) {
                for (let k = 0; k < existingVectors.length; k++) {
                    const ev = existingVectors[k];
                    const sim = cosineSimilarity(queryF32, ensureFloat32(ev.vector));
                    if (!options.skipDedup && sim > DEDUP_THRESHOLD) { duplicateOf = ev.memoryId; break; }
                    if (options.nearDup && k < preexistingCount && sim >= NEAR_DUP_LOW) band.push({ memoryId: ev.memoryId, similarity: sim });
                }
            }
            if (duplicateOf) {
                console.log(`♻️ [VectorStore] Skipping duplicate memory: "${node.content.slice(0, 30)}..."`);
                results[b].skipped++;
                (results[b].dupOf ||= []).push({ newId: node.id, memoryId: duplicateOf, why: 'similar' });
                continue;
            }
            const memoryVector: MemoryVector = {
                memoryId: node.id,
                charId: node.charId,
                vector,
                dimensions: batch.embeddingConfig.dimensions,
                model: batch.embeddingConfig.model,
            };
            entries.push({ node: { ...node, embedded: true }, vector: memoryVector });
            if (band.length > 0) {
                band.sort((x, y) => y.similarity - x.similarity);
                bands.push({ index: entries.length - 1, matches: band.slice(0, NEAR_DUP_MAX_MATCHES) });
            }
            // 將新向量也加入已有列表，後續去重時可以檢測同批次內的重複
            existingVectors.push(memoryVector);
            if (options.skipIdentical) identical.set(identityText(node.content), node.id);
            results[b].stored++;
        }
        // 0.80～0.90：問模型（判斷不了就照常存）。給了 linkCandidates 就同一次順便問深層關聯
        // （plans/memory-palace-detail.md 2.7）；linkAll 開著時沒有很像的也送，只問關聯——匯入那幾條路靠它省掉 buildLinks 的那一次。
        // classify 開著也每條都送：同一次照內容分房間、標籤、心情（總結送進宮殿那條路，classifyRules.ts）。
        // 好幾個人一起存時只有呼叫的人給了才這樣（多人見面的總結）；群聊、角色私聊那條沒給，照舊只問很像的
        const linkAll = linkAllOf(options);
        const sendAll = linkAll || !!options.nearDup?.classify;
        if (!options.nearDup || (bands.length === 0 && !(sendAll && entries.length > 0))) continue;
        const bandByIndex = new Map(bands.map(c => [c.index, c]));
        for (let index = 0; index < entries.length; index++) {
            const band = bandByIndex.get(index);
            const matches: NearDupCandidate['matches'] = [];
            for (const m of band?.matches || []) {
                const existing = await MemoryNodeDB.getById(m.memoryId);
                if (existing) matches.push({ node: existing, similarity: m.similarity });
            }
            if (matches.length > 0 || sendAll) {
                candidates.push({ node: entries[index].node, matches, ...(multi && batch.ownerName ? { ownerName: batch.ownerName } : {}) });
                ownerOfCandidate.push(b);
            }
        }
    }

    if (options.nearDup && candidates.length > 0) {
        // 好幾個人一起問時不寫記事（每個人已經記得的小事不一樣，K# 清單只能有一份）
        const { memos: _memos, ...withoutMemos } = options.nearDup;
        const judge: NearDupJudge = multi ? withoutMemos : options.nearDup;
        const { decisions, judgedIds, memoItems } = await judgeNearDupAndLinks(candidates, judge);
        const drop = new Set<string>();
        candidates.forEach((candidate, k) => {
            const b = ownerOfCandidate[k];
            const decision = decisions.get(candidate.node.id);
            if (!decision) return;
            if (decision.verdict === 'dup') {
                drop.add(candidate.node.id);
                if (decision.targetId) (results[b].dupOf ||= []).push({ newId: candidate.node.id, memoryId: decision.targetId, why: 'judged' });
            }
            else if (decision.verdict === 'same_event' && decision.targetId) results[b].nearDupLinks.push({ newMemoryId: candidate.node.id, existingMemoryId: decision.targetId });
            if (decision.verdict !== 'dup' && decision.links?.length) results[b].deepLinks.push(...decision.links);
            // 照內容分的類套在要存的那份上（呼叫的人手上那份也一起改，回頭讀得到）
            if (decision.verdict !== 'dup' && decision.meta) {
                applyMemoryMeta(candidate.node, decision.meta);
                const original = batches[b].nodes.find(node => node.id === candidate.node.id);
                if (original && original !== candidate.node) applyMemoryMeta(original, decision.meta);
                results[b].classifiedIds = [...(results[b].classifiedIds || []), candidate.node.id];
            }
        });
        for (let b = 0; b < batches.length; b++) {
            const entries = entriesOf[b];
            for (let k = entries.length - 1; k >= 0; k--) {
                if (!drop.has(entries[k].node.id)) continue;
                console.log(`♻️ [VectorStore] 模型判斷已經記過，不再存一次: "${entries[k].node.content.slice(0, 30)}..."`);
                entries.splice(k, 1);
                results[b].stored--;
                results[b].skipped++;
            }
            results[b].deepLinks = results[b].deepLinks.filter(link => !drop.has(link.sourceId));
            const linkAll = linkAllOf(options);
            results[b].linksJudged = linkAll && entries.every(entry => judgedIds.has(entry.node.id));
        }
        // 順便寫的記事（總結送進宮殿那條路，plans/memory-memos.md 第 3 批）：判成重複沒存的那條不算
        for (const m of memoItems || []) {
            const k = candidates.findIndex(c => c.node.id === m.nodeId);
            if (k < 0 || drop.has(m.nodeId)) continue;
            (results[ownerOfCandidate[k]].memoItems ||= []).push(m);
        }
        if (decisions.size > 0) {
            const links = results.reduce((n, r) => n + r.nearDupLinks.length, 0);
            const deep = results.reduce((n, r) => n + r.deepLinks.length, 0);
            console.log(`♻️ [VectorStore] 送去看的 ${candidates.length} 條：${drop.size} 條重複、${links} 條歸進同一件事、${deep} 條深層關聯`);
        }
    }

    // 3. 保存：每個人一個事務（一個人存失敗不連累別人）
    for (let b = 0; b < batches.length; b++) {
        const entries = entriesOf[b];
        if (results[b].error || !vectorsOf[b]) continue;
        try {
            await MemoryNodeDB.saveVectorizedMany(entries);
        } catch (e: any) {
            results[b] = { ...emptyResult(), error: e instanceof Error ? e : new Error(String(e)) };
            continue;
        }
        const committedIds = new Set(entries.map(entry => entry.node.id));
        for (const node of batches[b].nodes) if (committedIds.has(node.id)) node.embedded = true;
        // Only publish remote state after the local batch committed successfully.
        const remote = batches[b].remoteVectorConfig;
        if (remote?.enabled && remote.initialized) {
            for (const { node, vector } of entries) {
                remoteUpsert(remote, node.id, node.charId, ensureFloat32(vector.vector), node, batches[b].embeddingConfig.dimensions, batches[b].embeddingConfig.model).catch(() => {});
            }
        }
        console.log(`✅ [VectorStore] Stored ${results[b].stored}, skipped ${results[b].skipped} duplicates`);
    }

    // 4. 記事：記憶存成不成都照存（向量化失敗就不帶向量；重新整理時已經記得的會在清單裡，不會再寫一次）
    for (let b = 0; b < batches.length; b++) {
        const write = batches[b].memos;
        if (!write || memoWorkCount(write) === 0) continue;
        const vectors = memoVectorsOf[b];
        const parsedCount = write.parsed.length;
        try {
            results[b].memos = await saveMemoBatch({
                charId: write.charId,
                parsed: write.parsed,
                ...(write.updates?.length ? { updates: write.updates } : {}),
                ...(vectors ? { vectors: vectors.slice(0, parsedCount) } : {}),
                ...(vectors && write.backfill?.length
                    ? { backfill: write.backfill.map((memo, k) => ({ memo, vector: vectors[parsedCount + k] })).filter(x => x.vector?.length) }
                    : {}),
                model: batches[b].embeddingConfig.model,
                dimensions: batches[b].embeddingConfig.dimensions,
            });
            if (results[b].memos!.stored || results[b].memos!.replaced || results[b].memos!.updated) {
                console.log(`📝 [VectorStore] 記事 ${results[b].memos!.stored} 條存進去、${results[b].memos!.replaced} 條換掉舊的、${results[b].memos!.skipped} 條已經記得${results[b].memos!.updated ? `、${results[b].memos!.updated} 條約定改了狀態` : ''}`);
            }
        } catch (e: any) {
            console.warn(`📝 [VectorStore] 記事寫入失敗（不影響記憶）: ${e?.message || e}`);
        }
    }
    return results;
}

export interface VectorizeResult {
    stored: number;
    skipped: number;
    /** 模型判斷「同一件事、有新進展」的：呼叫端拿去綁事件盒（bindMemoriesIntoEventBox） */
    nearDupLinks: { newMemoryId: string; existingMemoryId: string }[];
    /** 存前檢查順便判斷的深層關聯（只含真的存了的新記憶）；呼叫端用 saveDeepLinks 存 */
    deepLinks: DeepLink[];
    /** linkAll：每條存了的新記憶都問過關聯了 → buildLinks 不用再叫模型 */
    linksJudged: boolean;
    /** classify：照內容分好類的那幾條（沒問到的照呼叫的人寫死的值存） */
    classifiedIds?: string[];
    /**
     * 沒存的那幾條跟宮殿裡哪條撞了：identical＝一模一樣、similar＝向量相似度 > 0.90 的硬閘、judged＝模型判斷已經記過。
     * 總結送進宮殿時拿去給用戶看是哪一條、讓他決定要不要還是存進去。
     */
    dupOf?: { newId: string; memoryId: string; why: MemoryDupWhy }[];
    /** 這次一起寫的記事存了幾條（plans/memory-memos.md） */
    memos?: MemoBatchResult;
    /** nearDup.memos 給了才有：存前檢查那次順便寫的記事（還沒解析、還沒存；呼叫端照自己的線與時間讀了再存） */
    memoItems?: NearDupMemoItem[];
}

export type MemoryDupWhy = 'identical' | 'similar' | 'judged';

export interface UpdateStoredMemoryNodeResult {
    node: MemoryNode;
    /** 只有正文發生變化時才會為 true。 */
    reembedded: boolean;
}

/**
 * 統一的記憶節點編輯保存入口。
 *
 * - 正文未變化：只保存 room/tags/importance/mood 等 metadata，不調用 Embedding API。
 * - 正文發生變化：沿用原 memoryId 重新生成並覆蓋向量，避免“新文字 + 舊向量”。
 */
export async function updateStoredMemoryNode(
    nodeId: string,
    updates: Partial<MemoryNode>,
    embeddingConfig?: EmbeddingConfig,
    remoteVectorConfig?: RemoteVectorConfig,
): Promise<UpdateStoredMemoryNodeResult> {
    const existing = await MemoryNodeDB.getById(nodeId);
    if (!existing) throw new Error('這條記憶已經不存在了');

    const updated: MemoryNode = { ...existing, ...updates, id: existing.id, charId: existing.charId };
    if (!updated.content.trim()) throw new Error('記憶內容不能為空');
    const contentChanged = updated.content !== existing.content;

    if (!contentChanged) {
        await MemoryNodeDB.save(updated);
        return { node: updated, reembedded: false };
    }

    if (!embeddingConfig?.baseUrl || !embeddingConfig.apiKey || !embeddingConfig.model) {
        throw new Error('請先配置 Embedding API，修改正文後需要同步更新向量');
    }

    updated.embedded = false;
    await vectorizeAndStore(
        [updated],
        embeddingConfig,
        remoteVectorConfig,
        { skipDedup: true },
    );
    return { node: { ...updated, embedded: true }, reembedded: true };
}

/**
 * 歸一化模型名，用於「是否同一個底層模型」的比對。
 *
 * 去掉計費檔位前綴 `Pro/`（硅基流動的付費獨佔算力檔，底層權重與免費版
 * 完全相同：`Pro/BAAI/bge-m3` 與 `BAAI/bge-m3` 是同一個 bge-m3）。
 *
 * 這樣硅基 `Pro/BAAI/bge-m3` → 火山 `BAAI/bge-m3` 這類「同一開源模型、
 * 僅換服務商/檔位」的切換不會觸發無謂重建（向量空間一致）。
 */
function normalizeModelName(model: string): string {
    return model
        .replace(/^Pro\//i, '')   // 硅基付費檔前綴
        .trim()
        .toLowerCase();
}

/**
 * 檢測當前 embedding 模型是否與已有向量的模型一致。
 * 如果不一致，說明用戶換了模型，需要重新向量化。
 *
 * 注意：只比對「模型本體」，`Pro/BAAI/bge-m3` 與 `BAAI/bge-m3` 視為同一個模型，
 * 跨服務商切換同一開源模型（如硅基 → 火山的 bge-m3）不會觸發無謂重建。
 *
 * @returns 'match' | 'mismatch' | 'empty' (無已有向量)
 */
export async function checkModelConsistency(
    charId: string,
    currentModel: string,
): Promise<'match' | 'mismatch' | 'empty'> {
    const existing = await MemoryVectorDB.getAllByCharId(charId);
    if (existing.length === 0) return 'empty';

    // 取第一條有 model 字段的向量做比對（舊數據可能沒有 model 字段）
    const sample = existing.find(v => v.model);
    if (!sample) return 'match'; // 舊數據無 model 字段，不觸發重建，兼容過渡

    return normalizeModelName(sample.model!) === normalizeModelName(currentModel)
        ? 'match'
        : 'mismatch';
}

/**
 * 重新向量化：用新模型重新 embedding 所有已有記憶。
 * 保留 MemoryNode 不動，只替換 MemoryVector。
 */
export async function rebuildAllVectors(
    charId: string,
    embeddingConfig: EmbeddingConfig,
    remoteVectorConfig?: RemoteVectorConfig,
): Promise<{ rebuilt: number }> {
    const nodes = await MemoryNodeDB.getByCharId(charId);
    const embeddedNodes = nodes.filter(n => n.embedded);

    if (embeddedNodes.length === 0) return { rebuilt: 0 };

    console.log(`🔄 [VectorStore] 開始重建 ${embeddedNodes.length} 條向量（${embeddingConfig.model}）...`);

    // 批量 embedding
    const texts = embeddedNodes.map(n => n.content);
    const vectors = await getEmbeddings(texts, embeddingConfig);

    // 逐條替換
    for (let i = 0; i < embeddedNodes.length; i++) {
        const mv: MemoryVector = {
            memoryId: embeddedNodes[i].id,
            charId,
            vector: vectors[i],
            dimensions: embeddingConfig.dimensions,
            model: embeddingConfig.model,
        };
        await MemoryVectorDB.save(mv);

        // 同步到遠程
        if (remoteVectorConfig?.enabled && remoteVectorConfig.initialized) {
            remoteUpsert(remoteVectorConfig, embeddedNodes[i].id, charId, vectors[i], embeddedNodes[i], embeddingConfig.dimensions, embeddingConfig.model).catch(() => {});
        }
    }

    console.log(`✅ [VectorStore] 重建完成：${embeddedNodes.length} 條向量已更新為 ${embeddingConfig.model}`);
    return { rebuilt: embeddedNodes.length };
}
