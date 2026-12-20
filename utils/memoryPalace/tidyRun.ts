/**
 * 整理舊記憶的跑法（plans/memory-palace-cleanup.md 3.2）：掃描、收下、撤回。
 *
 * - 掃描是模組層級的背景工作：離開整理頁照跑，分段存進度（assets `mp_tidy_session_v1_<charId>`），
 *   停了或出錯下次接著跑；跑完是一張提議清單，**勾了才改**。
 * - 收下：改寫＝同一個 id 換內文重新向量化；合併＝新寫一條（向量化成功才算）、舊的封存（`mergedInto`）不刪；
 *   綁成同一件事＝事件盒；事件盒日期＝重算摘要的日期。每次收下記一筆 `memory_tidy_runs`。
 * - 撤回：照那一筆把內文、封存、事件盒放回去，合併出來的那條封存。只能撤回最近一次還沒撤回的。
 * - 「不是重複」記在 assets `mp_tidy_dismissed_v1_<charId>`（兩兩一組），之後分群不再連。
 */

import { DB, openDB } from '../db';
import { safeFetchJson } from '../safeApi';
import { trackEvent } from '../analytics';
import { EventBoxDB, MemoryNodeDB, MemoryTidyRunDB, MemoryVectorDB, ensureFloat32 } from './db';
import { bindMemoriesIntoEventBox } from './eventBox';
import { safeParseJsonArray } from './jsonUtils';
import { hasRelativeTime } from './relativeTime';
import { loadMemoryNodeTime } from '../lineStoryTimeLoad';
import { updateStoredMemoryNode, vectorizeAndStore } from './vectorStore';
import type { LightLLMConfig } from './pipeline';
import type { RedoRunResult } from './redo';
import {
    EVENT_BOX_LIVE_HARD_CAP,
    type EmbeddingConfig, type EventBox, type MemoryNode, type MemoryTidyNodeBefore,
    type MemoryTidyRun, type MemoryTidyRunItem, type RemoteVectorConfig,
} from './types';
import {
    DEFAULT_TIDY_CHECKS, TIDY_DUP_BATCH, TIDY_TEXT_BATCH,
    autoTimeRewrites, boxSpanFixes, buildMergedNode, buildTidyDupPrompt, buildTidyTextPrompt,
    groupDuplicates, groupKey, pairKey, parseTidyDupReply, parseTidyTextReply, settleProposals,
    tidyTextCandidates,
    type TidyBindProposal, type TidyChecks, type TidyMergeProposal, type TidyPeople, type TidyProposal,
    type TidyRewriteProposal, type TidySpanProposal,
} from './memoryTidy';

// ─── 掃描進度（存在 assets，跟著整機備份走） ─────────────────────────

export interface TidySession {
    version: 1;
    charId: string;
    startedAt: number;
    updatedAt: number;
    checks: TidyChecks;
    /** 時間／人稱看過的記憶 */
    textDone: string[];
    /** 重複判斷問過的群（groupKey） */
    groupsDone: string[];
    /** 文字檢查／重複各有幾批、做到第幾批（給「接著跑」顯示） */
    textTotal?: number;
    dupTotal?: number;
    finished: boolean;
    proposals: TidyProposal[];
}

const SESSION_KEY = (charId: string) => `mp_tidy_session_v1_${charId}`;
const DISMISS_KEY = (charId: string) => `mp_tidy_dismissed_v1_${charId}`;
const TIDY_KEY_PREFIXES = ['mp_tidy_session_v1_', 'mp_tidy_dismissed_v1_'];
/** 「不是重複」最多記幾組（再多丟最舊的） */
const DISMISS_CAP = 20000;

export async function loadTidySession(charId: string): Promise<TidySession | null> {
    try {
        const raw = await DB.getAssetRaw(SESSION_KEY(charId));
        if (!raw || raw.version !== 1 || raw.charId !== charId || !Array.isArray(raw.proposals)) return null;
        return raw as TidySession;
    } catch {
        return null;
    }
}

export async function saveTidySession(session: TidySession): Promise<void> {
    session.updatedAt = Date.now();
    await DB.saveAssetRaw(SESSION_KEY(session.charId), session);
    emit();
}

export async function clearTidySession(charId: string): Promise<void> {
    try { await DB.deleteAsset(SESSION_KEY(charId)); } catch { /* 沒有就算了 */ }
    emit();
}

export async function loadDismissedPairs(charId: string): Promise<Set<string>> {
    try {
        const raw = await DB.getAssetRaw(DISMISS_KEY(charId));
        return new Set(Array.isArray(raw?.pairs) ? raw.pairs.filter((p: unknown) => typeof p === 'string') : []);
    } catch {
        return new Set();
    }
}

export async function addDismissedPairs(charId: string, pairs: string[]): Promise<void> {
    if (!pairs.length) return;
    try {
        const current = [...await loadDismissedPairs(charId)];
        const merged = [...new Set([...current, ...pairs])].slice(-DISMISS_CAP);
        await DB.saveAssetRaw(DISMISS_KEY(charId), { version: 1, pairs: merged, updatedAt: Date.now() });
    } catch { /* 記不下來只是之後會再提一次 */ }
}

/** 一群記憶兩兩都記成「不是重複」 */
export function allPairs(ids: string[]): string[] {
    const out: string[] = [];
    for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) out.push(pairKey(ids[i], ids[j]));
    return out;
}

/** 一鍵清空記憶宮殿時一起清（只讀 key，不把 assets 裡的大圖讀進記憶體） */
export async function clearAllTidyKeys(): Promise<number> {
    try {
        const db = await openDB();
        const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
            const req = db.transaction('assets', 'readonly').objectStore('assets').getAllKeys();
            req.onsuccess = () => resolve(req.result || []);
            req.onerror = () => reject(req.error);
        });
        const mine = keys.filter((k): k is string => typeof k === 'string' && TIDY_KEY_PREFIXES.some(p => k.startsWith(p)));
        for (const key of mine) await DB.deleteAsset(key);
        return mine.length;
    } catch {
        return 0;
    }
}

// ─── 背景工作的狀態 ─────────────────────────────────────────

export type TidyPhase = 'span' | 'text' | 'group' | 'dup' | 'apply' | 'undo' | 'redo';

export interface TidyJobState {
    charId: string;
    running: boolean;
    phase?: TidyPhase;
    done: number;
    total: number;
    error?: string;
    stopped?: boolean;
    finishedAt?: number;
    /** 收下／撤回的結果 */
    result?: TidyApplyResult | TidyUndoResult | RedoRunResult;
    /** 照新寫法重整一段時的進度說明 */
    note?: string;
}

const jobs = new Map<string, TidyJobState>();
const controllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();
function emit() { listeners.forEach(fn => { try { fn(); } catch { /* 單一監聽出錯不影響別人 */ } }); }

export const tidyJobState = (charId: string): TidyJobState | undefined => jobs.get(charId);
export function onTidyChange(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

export function stopTidyScan(charId: string): void {
    controllers.get(charId)?.abort();
}

/**
 * 別的跑法（照新寫法重整一段，redoRun.ts）借用同一個工作位：跑的時候整理頁的掃描、收下、撤回都會等它。
 * 已經有在跑的就丟錯。
 */
export function claimTidyJob(charId: string, phase: TidyPhase, total: number): TidyJobState {
    if (jobs.get(charId)?.running) throw new Error('還在整理中，等一下再來');
    const state: TidyJobState = { charId, running: true, done: 0, total, phase };
    jobs.set(charId, state);
    emit();
    return state;
}

export function touchTidyJob(state: TidyJobState, patch: Partial<Pick<TidyJobState, 'done' | 'total' | 'note'>>): void {
    Object.assign(state, patch);
    emit();
}

export function finishTidyJob(state: TidyJobState, result?: TidyJobState['result'], error?: string): void {
    state.running = false;
    state.finishedAt = Date.now();
    if (result) state.result = result;
    if (error) state.error = error;
    emit();
}

function setPhase(state: TidyJobState, phase: TidyPhase, total: number) {
    state.phase = phase;
    state.done = 0;
    state.total = total;
    emit();
}

// ─── 問副 API ─────────────────────────────────────────

async function askLight(llm: LightLLMConfig, prompt: string, meta: { charId: string; charName: string }, signal: AbortSignal, maxTokens: number): Promise<unknown[]> {
    const data = await safeFetchJson(
        `${llm.baseUrl.replace(/\/+$/, '')}/chat/completions`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${llm.apiKey}` },
            body: JSON.stringify({
                model: llm.model,
                messages: [{ role: 'user', content: prompt }],
                temperature: 0.2,
                max_tokens: maxTokens,
                stream: false,
            }),
            signal,
        },
        2, 120_000, { appName: '記憶宮殿', charId: meta.charId, charName: meta.charName, purpose: '整理舊記憶' },
    );
    const reply = data?.choices?.[0]?.message?.content || '';
    return safeParseJsonArray(reply);
}

// ─── 掃描 ─────────────────────────────────────────

export interface TidyScanInput {
    charId: string;
    charName: string;
    people: TidyPeople;
    light: LightLLMConfig;
    checks?: TidyChecks;
    /** true＝丟掉上一次的進度重新掃；false＝有沒跑完的就接著跑 */
    fresh?: boolean;
}

function newSession(charId: string, checks: TidyChecks): TidySession {
    const now = Date.now();
    return { version: 1, charId, startedAt: now, updatedAt: now, checks, textDone: [], groupsDone: [], finished: false, proposals: [] };
}

const sameChecks = (a: TidyChecks, b: TidyChecks) => a.time === b.time && a.person === b.person && a.dup === b.dup && a.span === b.span;

/**
 * 跑一輪掃描（有沒跑完的就接著跑）。永遠不丟例外：出錯記在 state.error，進度留著。
 */
export async function startTidyScan(input: TidyScanInput): Promise<void> {
    const { charId } = input;
    if (jobs.get(charId)?.running) return;
    const checks = input.checks || DEFAULT_TIDY_CHECKS;
    const ctrl = new AbortController();
    controllers.set(charId, ctrl);
    const state: TidyJobState = { charId, running: true, done: 0, total: 0 };
    jobs.set(charId, state);
    emit();
    trackEvent('开始整理旧记忆');
    const meta = { charId, charName: input.charName };
    try {
        if (!input.light?.baseUrl || !input.light.apiKey || !input.light.model) throw new Error('請先在設置裡配好記憶宮殿的副 API');
        const previous = input.fresh ? null : await loadTidySession(charId);
        const session = previous && !previous.finished && sameChecks(previous.checks, checks) ? previous : newSession(charId, checks);
        await saveTidySession(session);

        const nodes = (await MemoryNodeDB.getByCharId(charId)).filter(n => n.charId === charId);
        // 記憶照故事的時鐘：私聊或見面設了時間，日期和「昨天」換成故事裡的（沒有照現實、一字不差）
        const time = await loadMemoryNodeTime(charId).catch(() => undefined);
        const byId = new Map(nodes.map(n => [n.id, n]));
        const push = (list: TidyProposal[]) => { session.proposals = settleProposals([...session.proposals, ...list]); };

        // 1. 事件盒日期：不用 AI，每次都重算
        if (checks.span) {
            setPhase(state, 'span', 1);
            const boxes = await EventBoxDB.getByCharId(charId);
            session.proposals = session.proposals.filter(p => p.kind !== 'span');
            push(boxSpanFixes(boxes, nodes));
            state.done = 1;
            await saveTidySession(session);
        }

        // 2. 時間＋人稱：一批 20 條交給副 API
        if (checks.time || checks.person) {
            const done = new Set(session.textDone);
            const todo = tidyTextCandidates(nodes, checks).filter(n => !done.has(n.id));
            const batches: MemoryNode[][] = [];
            for (let i = 0; i < todo.length; i += TIDY_TEXT_BATCH) batches.push(todo.slice(i, i + TIDY_TEXT_BATCH));
            session.textTotal = Math.ceil(session.textDone.length / TIDY_TEXT_BATCH) + batches.length;
            setPhase(state, 'text', batches.length);
            for (const batch of batches) {
                if (ctrl.signal.aborted) throw new DOMException('stopped', 'AbortError');
                const parsed = await askLight(input.light, buildTidyTextPrompt(batch, input.people, checks, Date.now(), time), meta, ctrl.signal, 6000);
                const proposals = parseTidyTextReply(parsed, batch, checks, time);
                const covered = new Set(proposals.map(p => p.nodeId));
                push([...proposals, ...(checks.time ? autoTimeRewrites(batch, covered, time) : [])]);
                session.textDone.push(...batch.map(n => n.id));
                state.done++;
                await saveTidySession(session);
            }
        }

        // 3. 重複：分群（純計算），一批 6 群交給副 API
        if (checks.dup) {
            setPhase(state, 'group', 1);
            const vectors = new Map<string, Float32Array>();
            for (const v of await MemoryVectorDB.getAllByCharId(charId)) vectors.set(v.memoryId, ensureFloat32(v.vector));
            const dismissed = await loadDismissedPairs(charId);
            const groupsDone = new Set(session.groupsDone);
            const groups = (await groupDuplicates(nodes, vectors, { dismissed, signal: ctrl.signal }))
                .filter(g => !groupsDone.has(groupKey(g.ids)));
            const batches: string[][][] = [];
            for (let i = 0; i < groups.length; i += TIDY_DUP_BATCH) batches.push(groups.slice(i, i + TIDY_DUP_BATCH).map(g => g.ids));
            session.dupTotal = Math.ceil(session.groupsDone.length / TIDY_DUP_BATCH) + batches.length;
            const boxNames = new Map((await EventBoxDB.getByCharId(charId)).map(b => [b.id, b.name || '']));
            setPhase(state, 'dup', batches.length);
            for (const batch of batches) {
                if (ctrl.signal.aborted) throw new DOMException('stopped', 'AbortError');
                const groupNodes = batch.map(ids => ids.map(id => byId.get(id)!).filter(Boolean));
                const parsed = await askLight(input.light, buildTidyDupPrompt(groupNodes, { charName: input.charName }, boxNames, Date.now(), time), meta, ctrl.signal, 8000);
                const result = parseTidyDupReply(parsed, groupNodes);
                push(result.proposals);
                await addDismissedPairs(charId, result.distinctPairs);
                session.groupsDone.push(...batch.map(groupKey));
                state.done++;
                await saveTidySession(session);
            }
        }

        session.finished = true;
        await saveTidySession(session);
    } catch (e: any) {
        if (e?.name === 'AbortError' && ctrl.signal.aborted) state.stopped = true;
        else state.error = e?.message || '整理到一半出錯了';
    } finally {
        state.running = false;
        state.finishedAt = Date.now();
        controllers.delete(charId);
        emit();
    }
}

/** 從清單拿掉幾項（收下了、略過、不是重複）；不是重複的順手記下來 */
export async function dropProposals(charId: string, ids: string[], opts: { notDuplicate?: boolean } = {}): Promise<void> {
    const session = await loadTidySession(charId);
    if (!session) return;
    const drop = new Set(ids);
    if (opts.notDuplicate) {
        const pairs = session.proposals
            .filter(p => drop.has(p.id) && (p.kind === 'merge' || p.kind === 'bind'))
            .flatMap(p => allPairs((p as TidyMergeProposal | TidyBindProposal).members.map(m => m.id)));
        await addDismissedPairs(charId, pairs);
    }
    session.proposals = session.proposals.filter(p => !drop.has(p.id));
    await saveTidySession(session);
}

// ─── 收下 ─────────────────────────────────────────

export interface TidyApplyDeps {
    embedding?: EmbeddingConfig;
    remote?: RemoteVectorConfig;
}

export interface TidyApplyResult {
    kind: 'apply';
    runId?: string;
    applied: string[];
    failed: { id: string; reason: string }[];
}

export interface TidyUndoResult {
    kind: 'undo';
    runId: string;
    restored: number;
    failed: string[];
}

export function snapshotNode(n: MemoryNode): MemoryTidyNodeBefore {
    return {
        id: n.id,
        content: n.content,
        createdAt: n.createdAt,
        relativeTimeAnchor: n.relativeTimeAnchor,
        archived: n.archived,
        mergedInto: n.mergedInto,
        eventBoxId: n.eventBoxId,
        spanStart: n.spanStart,
        spanEnd: n.spanEnd,
        ...(n.redoneIn ? { redoneIn: n.redoneIn } : {}),
    };
}

export const cloneBox = (b: EventBox): EventBox => ({ ...b, tags: [...(b.tags || [])], liveMemoryIds: [...(b.liveMemoryIds || [])], archivedMemoryIds: [...(b.archivedMemoryIds || [])] });

function needEmbedding(deps: TidyApplyDeps): EmbeddingConfig {
    const e = deps.embedding;
    if (!e?.baseUrl || !e.apiKey || !e.model) throw new Error('改內文要重新向量化，請先配好 Embedding API');
    return e;
}

class Stale extends Error {}

async function applyRewrite(p: TidyRewriteProposal, deps: TidyApplyDeps): Promise<MemoryTidyRunItem> {
    const node = await MemoryNodeDB.getById(p.nodeId);
    if (!node) throw new Stale('這條記憶已經不在了');
    if (node.archived) throw new Stale('這條記憶已經封存了');
    if (node.content !== p.before) throw new Stale('掃描之後內文改過了，重新掃描一次再看');
    const after = p.after.trim();
    if (!after) throw new Error('改成的內文是空的');
    const item: MemoryTidyRunItem = { kind: 'rewrite', proposalId: p.id, nodesBefore: [snapshotNode(node)], boxesBefore: [], createdNodeIds: [], createdBoxIds: [] };
    await updateStoredMemoryNode(node.id, {
        content: after,
        relativeTimeAnchor: hasRelativeTime(after) ? node.relativeTimeAnchor : undefined,
    }, needEmbedding(deps), deps.remote);
    return item;
}

async function loadMembers(ids: string[], views: { id: string; content: string }[]): Promise<MemoryNode[]> {
    const members: MemoryNode[] = [];
    for (const view of views) {
        const n = await MemoryNodeDB.getById(view.id);
        if (!n) throw new Stale('其中一條記憶已經不在了');
        if (n.archived) throw new Stale('其中一條記憶已經封存了');
        if (n.isBoxSummary) throw new Stale('其中一條是事件盒的整合回憶');
        if (n.content !== view.content) throw new Stale('掃描之後其中一條改過了，重新掃描一次再看');
        members.push(n);
    }
    if (members.length < 2 || members.length !== ids.length) throw new Stale('記憶不夠兩條');
    return members;
}

async function applyMerge(p: TidyMergeProposal, deps: TidyApplyDeps): Promise<MemoryTidyRunItem> {
    const members = await loadMembers(p.members.map(m => m.id), p.members);
    const content = p.after.trim();
    if (!content) throw new Error('合併後的內文是空的');
    const embedding = needEmbedding(deps);
    const boxIds = [...new Set(members.map(m => m.eventBoxId).filter((id): id is string => !!id))];
    const boxes = (await Promise.all(boxIds.map(id => EventBoxDB.getById(id)))).filter((b): b is EventBox => !!b);
    const item: MemoryTidyRunItem = {
        kind: 'merge', proposalId: p.id,
        nodesBefore: members.map(snapshotNode),
        boxesBefore: boxes.map(cloneBox),
        createdNodeIds: [], createdBoxIds: [],
    };

    // 新的那條先寫好（向量化成功才算），舊的才封存
    const newId = `mn_tidy_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const merged = buildMergedNode(members, content, newId);
    const result = await vectorizeAndStore([merged], embedding, deps.remote, { skipDedup: true });
    if (result.stored !== 1) throw new Error('合併後的記憶沒能存進去');
    item.createdNodeIds.push(newId);

    // 照日期最早那條的事件盒放（還收得下的話）
    const byId = new Map(boxes.map(b => [b.id, b]));
    const sorted = [...members].sort((a, b) => a.createdAt - b.createdAt);
    const target = sorted
        .map(m => (m.eventBoxId ? byId.get(m.eventBoxId) : undefined))
        .find(b => b && !b.sealed && b.liveMemoryIds.length - members.filter(m => m.eventBoxId === b.id).length < EVENT_BOX_LIVE_HARD_CAP);
    const memberIds = new Set(members.map(m => m.id));
    for (const box of boxes) {
        box.liveMemoryIds = box.liveMemoryIds.filter(id => !memberIds.has(id));
        box.updatedAt = Date.now();
    }
    for (const m of members) {
        await MemoryNodeDB.save({ ...m, archived: true, mergedInto: newId, eventBoxId: null });
    }
    if (target) {
        target.liveMemoryIds.push(newId);
        const stored = await MemoryNodeDB.getById(newId);
        if (stored) await MemoryNodeDB.save({ ...stored, eventBoxId: target.id });
    }
    for (const box of boxes) {
        const empty = box.liveMemoryIds.length === 0 && (box.archivedMemoryIds || []).length === 0 && !box.summaryNodeId;
        if (empty) await EventBoxDB.delete(box.id);
        else await EventBoxDB.save(box);
    }
    return item;
}

async function applyBind(p: TidyBindProposal, charId: string): Promise<MemoryTidyRunItem> {
    const members = await loadMembers(p.members.map(m => m.id), p.members);
    const boxIds = [...new Set(members.map(m => m.eventBoxId).filter((id): id is string => !!id))];
    const boxes = (await Promise.all(boxIds.map(id => EventBoxDB.getById(id)))).filter((b): b is EventBox => !!b);
    // 合併事件盒會搬動別的成員，盒裡每一條都先記下來
    const touchedNodes = new Map(members.map(m => [m.id, m]));
    for (const box of boxes) for (const n of await MemoryNodeDB.getByEventBoxId(box.id)) touchedNodes.set(n.id, n);
    const item: MemoryTidyRunItem = {
        kind: 'bind', proposalId: p.id,
        nodesBefore: [...touchedNodes.values()].map(snapshotNode),
        boxesBefore: boxes.map(cloneBox),
        createdNodeIds: [], createdBoxIds: [],
    };
    const [first, ...rest] = [...members].sort((a, b) => a.createdAt - b.createdAt);
    const name = first.content.replace(/\s+/g, ' ').trim().slice(0, 14);
    const touched = await bindMemoriesIntoEventBox(
        charId,
        rest.map(m => ({ newMemoryId: first.id, existingMemoryId: m.id })),
        [{ newMemoryId: first.id, eventName: name, eventTags: [...new Set(members.flatMap(m => m.tags || []))].slice(0, 8) }],
    );
    item.createdBoxIds = [...touched].filter(id => !boxIds.includes(id));
    return item;
}

async function applySpan(p: TidySpanProposal): Promise<MemoryTidyRunItem> {
    const node = await MemoryNodeDB.getById(p.summaryId);
    if (!node || !node.isBoxSummary) throw new Stale('這個事件盒的整合回憶已經不在了');
    if (node.createdAt !== p.before.createdAt) throw new Stale('掃描之後日期改過了');
    const item: MemoryTidyRunItem = { kind: 'span', proposalId: p.id, nodesBefore: [snapshotNode(node)], boxesBefore: [], createdNodeIds: [], createdBoxIds: [] };
    await MemoryNodeDB.save({ ...node, ...p.after });
    return item;
}

const APPLY_ORDER: Record<TidyProposal['kind'], number> = { span: 0, rewrite: 1, merge: 2, bind: 3 };

/**
 * 收下勾選的提議（after 可以是用戶改過的）。一項失敗不影響其他項；收下的記一筆整理紀錄。
 */
export async function applyTidyProposals(charId: string, chosen: TidyProposal[], deps: TidyApplyDeps): Promise<TidyApplyResult> {
    if (jobs.get(charId)?.running) throw new Error('還在整理中，等一下再收');
    if (chosen.some(p => p.kind === 'rewrite' || p.kind === 'merge')) needEmbedding(deps);
    const state: TidyJobState = { charId, running: true, done: 0, total: chosen.length, phase: 'apply' };
    jobs.set(charId, state);
    emit();
    const result: TidyApplyResult = { kind: 'apply', applied: [], failed: [] };
    const run: MemoryTidyRun = {
        id: `tidy_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        charId, createdAt: Date.now(), items: [],
        counts: { rewrite: 0, merge: 0, bind: 0, span: 0 },
    };
    try {
        for (const p of [...chosen].sort((a, b) => APPLY_ORDER[a.kind] - APPLY_ORDER[b.kind])) {
            try {
                const item = p.kind === 'rewrite' ? await applyRewrite(p, deps)
                    : p.kind === 'merge' ? await applyMerge(p, deps)
                    : p.kind === 'bind' ? await applyBind(p, charId)
                    : await applySpan(p);
                run.items.push(item);
                run.counts[p.kind]++;
                result.applied.push(p.id);
                // 每收一項就存一次：中途當掉也撤回得了已經改的那些
                await MemoryTidyRunDB.save(run);
            } catch (e: any) {
                result.failed.push({ id: p.id, reason: e?.message || '沒改成' });
            }
            state.done++;
            emit();
        }
        if (run.items.length) result.runId = run.id;
        // 收下的、內容已經變了的都從清單拿掉（失敗是因為記憶已經變了的，留著也沒用）
        const session = await loadTidySession(charId);
        if (session) {
            const gone = new Set(result.applied);
            session.proposals = session.proposals.filter(p => !gone.has(p.id));
            await saveTidySession(session);
        }
        if (run.items.length) trackEvent('收下记忆整理');
    } finally {
        state.running = false;
        state.finishedAt = Date.now();
        state.result = result;
        emit();
    }
    return result;
}

// ─── 撤回 ─────────────────────────────────────────

/** 最近一次還沒撤回的整理紀錄 id（只有它能撤回：之後的改動都疊在它上面） */
export function undoableRunId(runs: MemoryTidyRun[]): string | null {
    const latest = [...runs].sort((a, b) => b.createdAt - a.createdAt).find(r => !r.undoneAt && r.items.length > 0);
    return latest?.id || null;
}

function restoredNode(current: MemoryNode, before: MemoryTidyNodeBefore): MemoryNode {
    const next: MemoryNode = {
        ...current,
        content: before.content,
        createdAt: before.createdAt,
        relativeTimeAnchor: before.relativeTimeAnchor,
        archived: before.archived,
        mergedInto: before.mergedInto,
        eventBoxId: before.eventBoxId,
        spanStart: before.spanStart,
        spanEnd: before.spanEnd,
        redoneIn: before.redoneIn,
    };
    for (const key of ['relativeTimeAnchor', 'archived', 'mergedInto', 'spanStart', 'spanEnd', 'redoneIn'] as const) {
        if (next[key] === undefined) delete next[key];
    }
    return next;
}

export async function undoTidyRun(runId: string, deps: TidyApplyDeps): Promise<TidyUndoResult> {
    const run = await MemoryTidyRunDB.getById(runId);
    if (!run) throw new Error('找不到這次整理的紀錄');
    if (run.undoneAt) throw new Error('這次整理已經撤回過了');
    const runs = await MemoryTidyRunDB.getByCharId(run.charId);
    if (undoableRunId(runs) !== run.id) throw new Error('要先撤回之後那次整理');
    if (jobs.get(run.charId)?.running) throw new Error('還在整理中，等一下再撤回');
    if (run.items.some(i => i.kind === 'rewrite')) needEmbedding(deps);
    const state: TidyJobState = { charId: run.charId, running: true, done: 0, total: run.items.length, phase: 'undo' };
    jobs.set(run.charId, state);
    emit();
    const result: TidyUndoResult = { kind: 'undo', runId, restored: 0, failed: [] };
    try {
        for (const item of [...run.items].reverse()) {
            try {
                for (const id of item.createdNodeIds) {
                    const n = await MemoryNodeDB.getById(id);
                    if (!n) continue;
                    // 重整一段新寫的記憶可能已經進了事件盒：從盒裡拿掉（盒空了就刪），不然盒裡掛著封存的記憶
                    if (n.eventBoxId && !item.boxesBefore.some(b => b.id === n.eventBoxId)) {
                        const box = await EventBoxDB.getById(n.eventBoxId);
                        if (box) {
                            box.liveMemoryIds = (box.liveMemoryIds || []).filter(x => x !== id);
                            box.updatedAt = Date.now();
                            const empty = box.liveMemoryIds.length === 0 && (box.archivedMemoryIds || []).length === 0 && !box.summaryNodeId;
                            if (empty) await EventBoxDB.delete(box.id);
                            else await EventBoxDB.save(box);
                        }
                    }
                    await MemoryNodeDB.save({ ...n, archived: true, eventBoxId: null });
                }
                for (const id of item.createdBoxIds) await EventBoxDB.delete(id);
                for (const box of item.boxesBefore) await EventBoxDB.save(cloneBox(box));
                for (const before of item.nodesBefore) {
                    const current = await MemoryNodeDB.getById(before.id);
                    if (!current) continue;
                    const next = restoredNode(current, before);
                    if (next.content !== current.content) {
                        // updateStoredMemoryNode 是疊在現有那條上：原本沒有的欄位要明寫 undefined 才蓋得掉
                        await updateStoredMemoryNode(current.id, {
                            ...next,
                            relativeTimeAnchor: before.relativeTimeAnchor,
                            archived: before.archived,
                            mergedInto: before.mergedInto,
                            spanStart: before.spanStart,
                            spanEnd: before.spanEnd,
                            redoneIn: before.redoneIn,
                        }, needEmbedding(deps), deps.remote);
                    } else {
                        await MemoryNodeDB.save(next);
                    }
                }
                result.restored++;
            } catch (e: any) {
                result.failed.push(`${item.proposalId}：${e?.message || '沒還原成'}`);
            }
            state.done++;
            emit();
        }
        run.undoneAt = Date.now();
        await MemoryTidyRunDB.save(run);
        trackEvent('撤回记忆整理');
    } finally {
        state.running = false;
        state.finishedAt = Date.now();
        state.result = result;
        emit();
    }
    return result;
}
