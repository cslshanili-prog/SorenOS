/**
 * 補齊過往的跑法（plans/memory-memos.md 第 3 批）：從原文、從現有的記憶補寫記事。
 *
 * - 模組層級的背景工作：離開記事牆照跑；一個角色同時只跑一份，按「停下」當下那次請求中止。
 * - 每打完一次請求就存一次進度（memory_memo_runs）：原文照每條線記到哪一則（doneThru），記憶記看過哪幾條；
 *   停下、出錯、被系統關掉後從那裡接著補。
 * - 一次請求寫完一窗原文（跟記憶整理同一套切場景、裝窗）或一批記憶（最多 60 條）；記事的向量一窗一次
 *   （順便補舊記事沒有的向量），存走 memoStore.saveMemoBatch（舊的不蓋新的、跟被換掉的也比）。
 * - API：記憶副 API，沒設用角色的對話模型；向量化用記憶宮殿那組（沒設就先不帶向量存，下次整理補）。
 *
 * 純邏輯（提示詞、解析、挑記憶、分批、撤回的規劃）在 utils/memoryPalace/memoBackfill.ts。
 */
import type { APIConfig, CharacterProfile, Message, UserProfile } from '../../types';
import { DB, openDB } from '../../utils/db';
import { trackEvent } from '../../utils/analytics';
import { charAliases } from '../../utils/charIdentity';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { memoryLightOr } from '../../utils/dateSummary';
import { getLocalDateKey } from '../../utils/localDate';
import { memoryCalendarFor, memoryDayStamp } from '../../utils/memoryCalendar';
import { lineMemoryWriteClock, loadMemoryNodeTime } from '../../utils/lineStoryTimeLoad';
import { handledByMeetingPalace, isSecondaryDateMirror, meetingStoryIdOf, witnessedBy } from '../../utils/meetingCastMeta';
import { isMessageSemanticallyRelevant } from '../../utils/messageFormat';
import { safeFetchJson } from '../../utils/safeApi';
import { nodeStoryAt } from '../../utils/storyTimeMap';
import { stripThinkTags } from '../../utils/thinkTags';
import { profileForPersonaKey, resolveUserProfileForChar } from '../../utils/userPersona';
import { MemoryNodeDB } from '../../utils/memoryPalace/db';
import { getEmbeddings } from '../../utils/memoryPalace/embedding';
import { planExtractionWindows } from '../../utils/memoryPalace/extraction';
import { safeParseJsonArray } from '../../utils/memoryPalace/jsonUtils';
import { groupMessagesByLine, handledByGroupPalace } from '../../utils/memoryPalace/pipeline';
import { loadRangeMessageContents } from '../../utils/memoryPalace/rangeMessagePage';
import type { EmbeddingConfig, MemoryNode } from '../../utils/memoryPalace/types';
import type { MemoryMemo, MemoStateUpdate, ParsedMemo } from '../../utils/memoryPalace/memos';
import {
    buildMemoryMemoPrompt, buildRangeMemoPrompt, memoRunErrorText, memoryBackfillPool, memoryEntrySource,
    newMemoRunId, packMemoryBatches, parseMemoryMemos, parseMemoryMemoUpdates, parseRangeMemos, parseRangeMemoUpdates, rangeLineKey, rangeResumeFrom,
    scannedMemoryIdsOf,
    type MemoBackfillKind, type MemoBackfillRun, type MemoryMemoEntry,
} from '../../utils/memoryPalace/memoBackfill';
import {
    knownMemoRefs, MemoDB, MemoRunDB, memoStoryDate, memosMissingVectors, memoWallEnabled, saveMemoBatch, undoMemoRun,
} from '../../utils/memoryPalace/memoStore';
import { memoLineChar, memoLineUser, memoPeopleOf } from './memoWallRun';

/** 原文一次讀多少則（再多 iPhone 上記憶體吃緊；一場被切在兩片中間只影響那一場的場景標頭） */
const RANGE_SLICE = 2_000;
const BACKFILL_MAX_TOKENS = 8_000;

export interface MemoBackfillDeps {
    char: CharacterProfile;
    characters: ReadonlyArray<CharacterProfile>;
    userProfileBase: UserProfile;
    lightLLM?: { baseUrl?: string; apiKey?: string; model?: string } | null;
    /** 記憶宮殿的向量化設定（沒設＝記事先不帶向量存） */
    embedding?: EmbeddingConfig | null;
    apiConfig: APIConfig;
}

export interface MemoBackfillRequest {
    kind: MemoBackfillKind;
    /** 從原文補：哪一段（訊息 id，含頭尾）；沒給＝全部原文 */
    range?: { from: number; to: number };
    /** 給人看的一句 */
    label?: string;
    /** 接著補哪一次（停下、出錯的那次） */
    resume?: MemoBackfillRun;
}

interface Job {
    run: MemoBackfillRun;
    controller: AbortController;
}

const jobs = new Map<string, Job>();
const listeners = new Set<() => void>();
const emit = () => { for (const fn of listeners) { try { fn(); } catch { /* 畫面自己會再讀 */ } } };

/** 補齊過往的進度變了（畫面重讀用） */
/** 這一頁跑完的每一次（照 id），重讀紀錄時用來認出「剛跑完、紀錄還沒讀到結果」的那次 */
const settled = new Map<string, MemoBackfillRun>();

export function onMemoBackfillJob(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

/** 這個角色正在跑的那一次（沒有＝undefined） */
export function memoBackfillJob(charId: string): MemoBackfillRun | undefined {
    return jobs.get(charId)?.run;
}

/** 停下：當下那次請求中止，進度留著 */
export function stopMemoBackfill(charId: string): void {
    jobs.get(charId)?.controller.abort();
}

const usableEmbedding = (config?: EmbeddingConfig | null): config is EmbeddingConfig =>
    !!(config?.baseUrl && config.apiKey && config.model);

const isAbort = (error: unknown): boolean =>
    (error as { name?: string })?.name === 'AbortError';

/** 角色檔案、用戶檔案（跟記憶整理同一種寫法） */
function charContextOf(lineChar: CharacterProfile, base: UserProfile, char: CharacterProfile, personaKey?: string): string {
    const profile = personaKey ? profileForPersonaKey(base, personaKey) : resolveUserProfileForChar(base, char);
    let text = `[角色檔案]\n名字: ${lineChar.name}\n核心設定:\n${lineChar.systemPrompt || '無'}\n`;
    if (lineChar.worldview?.trim()) text += `世界觀: ${lineChar.worldview}\n`;
    if (profile) text += `\n[用戶檔案]\n名字: ${profile.name}\n設定: ${profile.bio || '無'}\n`;
    return text;
}

/** 這個角色私聊的訊息 id（照 id 排；只讀鍵，不讀內文） */
async function loadCharMessageIds(charId: string): Promise<number[]> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const request = db.transaction('messages', 'readonly').objectStore('messages').index('charId').getAllKeys(IDBKeyRange.only(charId));
        request.onsuccess = () => resolve((request.result as number[]).filter(id => typeof id === 'number').sort((a, b) => a - b));
        request.onerror = () => reject(request.error);
    });
}

async function callModel(
    api: { baseUrl: string; apiKey: string; model: string },
    prompt: { system: string; user: string },
    char: CharacterProfile,
    signal: AbortSignal,
    purpose: string,
): Promise<any[]> {
    const data = await safeFetchJson(
        `${api.baseUrl.replace(/\/+$/, '')}/chat/completions`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey}` },
            body: JSON.stringify({
                model: api.model,
                messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
                temperature: 0.3,
                max_tokens: BACKFILL_MAX_TOKENS,
                stream: false,
            }),
            signal,
        },
        1, 120_000, { appName: '記憶宮殿', charId: char.id, charName: char.name, purpose },
    );
    return safeParseJsonArray(stripThinkTags(String(data?.choices?.[0]?.message?.content || '')));
}

/** 存一窗寫出來的記事：向量一次算（順便補舊記事沒有的），算不出來先不帶向量存 */
async function storeParsed(charId: string, parsed: ParsedMemo[], embedding: EmbeddingConfig | null | undefined, updates: MemoStateUpdate[] = []) {
    if (parsed.length === 0 && updates.length === 0) return { stored: 0, skipped: 0, replaced: 0, updated: 0 };
    let vectors: Float32Array[] | undefined;
    let backfill: { memo: MemoryMemo; vector: Float32Array }[] = [];
    if (usableEmbedding(embedding) && parsed.length > 0) {
        const missing = await memosMissingVectors(charId, embedding.model).catch(() => []);
        try {
            const all = await getEmbeddings([...parsed.map(p => p.memo.text), ...missing.map(m => m.text)], embedding);
            vectors = all.slice(0, parsed.length);
            backfill = missing.map((memo, i) => ({ memo, vector: all[parsed.length + i] })).filter(b => b.vector?.length);
        } catch (error) {
            console.warn('📝 [MemoBackfill] 向量化沒成功，記事先不帶向量存', memoRunErrorText(error));
        }
    }
    const res = await saveMemoBatch({
        charId, parsed,
        ...(updates.length ? { updates } : {}),
        ...(vectors ? { vectors } : {}),
        ...(backfill.length ? { backfill } : {}),
        ...(usableEmbedding(embedding) ? { model: embedding.model, dimensions: embedding.dimensions } : {}),
    });
    return { stored: res.stored, skipped: res.skipped, replaced: res.replaced, updated: res.updated };
}

const sourceTag = (run: MemoBackfillRun): string => (run.kind === 'memories' ? '现有记忆' : run.range ? '一段原文' : '全部原文');

/**
 * 開始（或接著）補一次。回傳這一次的紀錄（跑完、停下、出錯都回，不丟錯）；
 * 記事牆關著、API 沒設、這個角色已經在跑，丟錯給畫面說。
 */
export async function startMemoBackfill(deps: MemoBackfillDeps, req: MemoBackfillRequest): Promise<MemoBackfillRun> {
    const { char } = deps;
    if (!memoWallEnabled()) throw new Error('記事牆關著：先在記憶宮殿設定打開記事牆');
    if (jobs.has(char.id)) throw new Error('這個角色正在補齊，等它跑完或先停下');
    const api = memoryLightOr(deps.lightLLM, resolveCharacterChatApi(char, deps.apiConfig));
    if (!api.baseUrl || !api.model) throw new Error('還沒設好 API：記憶副 API 或這個角色的對話模型');

    const now = Date.now();
    const run: MemoBackfillRun = req.resume
        ? { ...req.resume, status: 'running', updatedAt: now, error: undefined }
        : {
            id: newMemoRunId(), charId: char.id, kind: req.kind,
            label: req.label || (req.kind === 'memories' ? '現有的記憶' : req.range ? '一段原文' : '全部原文'),
            status: 'running', createdAt: now, updatedAt: now,
            ...(req.kind === 'range' && req.range ? { range: { ...req.range } } : {}),
            requests: 0, totalRequests: 0, stored: 0, skipped: 0, replaced: 0,
        };
    delete run.error;
    const job: Job = { run, controller: new AbortController() };
    jobs.set(char.id, job);
    await MemoRunDB.put(run);
    emit();

    const save = async () => { run.updatedAt = Date.now(); await MemoRunDB.put({ ...run }); emit(); };
    try {
        if (run.kind === 'memories') await runMemories(deps, run, api, job.controller.signal, save);
        else await runRange(deps, run, api, job.controller.signal, save);
        run.status = 'done';
        run.finishedAt = Date.now();
    } catch (error) {
        if (job.controller.signal.aborted || isAbort(error)) {
            run.status = 'stopped';
        } else {
            run.status = 'error';
            run.error = memoRunErrorText(error);
            console.warn('📝 [MemoBackfill] 補齊沒跑完', run.error);
        }
    } finally {
        // 先記下結果、存好才把工作拿掉：不然中間有人重讀紀錄，會看到「還標著補齊中、卻沒在跑」，當成被關掉改成停下了
        settled.set(run.id, { ...run });
        await save().catch(() => { /* 存不進去下次開頁會看到 running 的舊紀錄 */ });
        jobs.delete(char.id);
        emit();
        trackEvent('记事墙补齐', { 来源: sourceTag(run), 结果: run.status === 'done' ? '完成' : run.status === 'stopped' ? '停下' : '出错' });
    }
    return { ...run };
}

// ─── 從原文補 ──────────────────────────────────────────

async function runRange(
    deps: MemoBackfillDeps,
    run: MemoBackfillRun,
    api: { baseUrl: string; apiKey: string; model: string },
    signal: AbortSignal,
    save: () => Promise<void>,
) {
    const { char } = deps;
    const lo = run.range ? Math.min(run.range.from, run.range.to) : -Infinity;
    const hi = run.range ? Math.max(run.range.from, run.range.to) : Infinity;
    const ids = (await loadCharMessageIds(char.id)).filter(id => id >= lo && id <= hi);
    run.total = ids.length;
    run.seen = 0;
    const people = memoPeopleOf(deps.characters);
    const aliases = charAliases(char);
    const sceneLabels: Record<string, string> = {};
    const clockByLine = new Map<string, Awaited<ReturnType<typeof lineMemoryWriteClock>>>();
    const clockFor = async (personaKey?: string) => {
        const key = personaKey || '';
        if (!clockByLine.has(key)) clockByLine.set(key, await lineMemoryWriteClock(memoLineChar(char, personaKey)).catch(() => undefined));
        return clockByLine.get(key);
    };
    let planned = run.requests;

    for (let start = 0; start < ids.length; start += RANGE_SLICE) {
        if (signal.aborted) throw new DOMException('stopped', 'AbortError');
        const sliceIds = ids.slice(start, start + RANGE_SLICE);
        const loaded = await loadRangeMessageContents(char.id, sliceIds[0], sliceIds[sliceIds.length - 1]);
        const relevant = loaded
            .filter(m => isMessageSemanticallyRelevant(m))
            .filter(m => !isSecondaryDateMirror(m) && witnessedBy(m))
            .filter(m => !handledByGroupPalace(m) && !handledByMeetingPalace(m))
            .sort((a, b) => a.id - b.id);
        for (const m of relevant) {
            const storyId = meetingStoryIdOf(m);
            if (storyId && !(`date:${storyId}` in sceneLabels)) {
                const story = await DB.getDateStory(storyId).catch(() => undefined);
                sceneLabels[`date:${storyId}`] = story?.title?.trim() || '';
            }
        }

        for (const group of groupMessagesByLine(relevant)) {
            const lineKey = rangeLineKey(group);
            // 接著補：這條線送過的那一則之後（rangeResumeFrom 的規則；沒給範圍＝全部原文）
            const from = run.range ? rangeResumeFrom(run, lineKey) ?? lo : (run.doneThru?.[lineKey] ?? -Infinity) + 1;
            const todo = group.messages.filter(m => m.id >= from);
            if (todo.length === 0) continue;
            const lineChar = memoLineChar(char, group.personaKey);
            const user = memoLineUser(deps.userProfileBase, char, group.personaKey);
            const clock = await clockFor(group.personaKey);
            const timeOf = clock ? (m: Message) => clock.timeOf(m) : undefined;
            const labels = Object.fromEntries(Object.entries(sceneLabels).filter(([, v]) => v));
            const windows = planExtractionWindows(todo, lineChar.name, user.name, {
                sceneLabels: labels, ...(timeOf ? { timeOf } : {}), innerVoice: true,
            });
            planned += windows.length;
            run.totalRequests = Math.max(run.totalRequests, planned);
            const charContext = charContextOf(lineChar, deps.userProfileBase, char, group.personaKey);

            for (const scenes of windows) {
                if (signal.aborted) throw new DOMException('stopped', 'AbortError');
                const flat = scenes.flatMap(s => s.messages);
                const existing = await MemoDB.getByCharId(char.id).catch(() => []);
                const known = knownMemoRefs(existing, flat.map(m => m.content || '').join('\n'), {
                    personaKey: group.personaKey, names: [lineChar.name, user.name], dateOf: memoStoryDate,
                });
                const prompt = buildRangeMemoPrompt({
                    scenes, charName: lineChar.name, userLabel: user.name, charContext, known,
                    ...(timeOf ? { timeOf } : {}), innerVoice: true, calendar: memoryCalendarFor(char.id),
                });
                const items = await callModel(api, prompt, char, signal, '記事牆補齊（原文）');
                run.requests++;
                const parsed = parseRangeMemos(items, {
                    charId: char.id, charName: lineChar.name, charAliases: aliases,
                    userLabel: user.name, userAliases: user.aliases,
                    messages: flat, scenes, people, known, ...(timeOf ? { timeOf } : {}),
                }, run.id);
                for (const p of parsed) {
                    p.memo.charId = char.id;
                    if (group.personaKey) p.memo.personaKey = group.personaKey;
                    if (group.withPersonaKeys?.length) p.memo.withPersonaKeys = group.withPersonaKeys;
                }
                const updates = parseRangeMemoUpdates(items, {
                    charId: char.id, charName: lineChar.name, userLabel: user.name,
                    messages: flat, scenes, known, ...(timeOf ? { timeOf } : {}),
                }, run.id);
                const res = await storeParsed(char.id, parsed, deps.embedding, updates);
                run.stored += res.stored;
                run.skipped += res.skipped;
                run.replaced += res.replaced;
                if (res.updated) run.updated = (run.updated || 0) + res.updated;
                run.doneThru = { ...(run.doneThru || {}), [lineKey]: flat[flat.length - 1].id };
                await save();
            }
        }
        run.seen = Math.min(ids.length, start + sliceIds.length);
        await save();
    }
    run.totalRequests = run.requests;
}

// ─── 從現有的記憶補 ────────────────────────────────────

async function runMemories(
    deps: MemoBackfillDeps,
    run: MemoBackfillRun,
    api: { baseUrl: string; apiKey: string; model: string },
    signal: AbortSignal,
    save: () => Promise<void>,
) {
    const { char } = deps;
    const [nodes, runs] = await Promise.all([MemoryNodeDB.getByCharId(char.id), MemoRunDB.getByCharId(char.id)]);
    const scanned = scannedMemoryIdsOf(runs.filter(r => r.id !== run.id).concat(run));
    const pool = memoryBackfillPool(nodes, scanned);
    const batches = packMemoryBatches(pool);
    run.totalRequests = run.requests + batches.length;
    run.total = (run.seen || 0) + pool.length;
    run.seen = run.seen || 0;
    await save();
    const time = await loadMemoryNodeTime(char).catch(() => undefined);
    const people = memoPeopleOf(deps.characters);
    const aliases = charAliases(char);
    const nameOf = (id: string) => deps.characters.find(c => c.id === id)?.name;
    const storyMsOf = (node: MemoryNode) => nodeStoryAt(time, node, node.createdAt);
    const storyDateOf = (node: MemoryNode): string | undefined => {
        if (!time) return undefined;
        const day = getLocalDateKey(new Date(storyMsOf(node)));
        return day !== getLocalDateKey(new Date(node.createdAt)) ? day : undefined;
    };

    for (const batch of batches) {
        if (signal.aborted) throw new DOMException('stopped', 'AbortError');
        const personaKey = batch[0]?.personaKey;
        const lineChar = memoLineChar(char, personaKey);
        const user = memoLineUser(deps.userProfileBase, char, personaKey);
        // 架空曆法的世界：日期照時間線寫（模型寫回來的說好那天照同一套換回公元）
        const calendar = memoryCalendarFor(char.id);
        const entries: MemoryMemoEntry[] = batch.map(node => {
            const source = memoryEntrySource(node, nameOf);
            return { node, date: memoryDayStamp(storyMsOf(node), calendar), ...(source ? { sourceText: source } : {}) };
        });
        const existing = await MemoDB.getByCharId(char.id).catch(() => []);
        const known = knownMemoRefs(existing, batch.map(n => n.content || '').join('\n'), {
            personaKey, names: [lineChar.name, user.name], dateOf: memoStoryDate,
        });
        const prompt = buildMemoryMemoPrompt({
            entries, charName: lineChar.name, userLabel: user.name,
            charContext: charContextOf(lineChar, deps.userProfileBase, char, personaKey), known,
        });
        const items = await callModel(api, prompt, char, signal, '記事牆補齊（記憶）');
        run.requests++;
        const parsed = parseMemoryMemos(items, {
            charId: char.id, charName: lineChar.name, charAliases: aliases,
            userLabel: user.name, userAliases: user.aliases, people, known,
            entries, storyDateOf, runId: run.id,
        });
        for (const p of parsed) p.memo.charId = char.id;
        const updates = parseMemoryMemoUpdates(items, { entries, storyDateOf, runId: run.id, known });
        const res = await storeParsed(char.id, parsed, deps.embedding, updates);
        run.stored += res.stored;
        run.skipped += res.skipped;
        run.replaced += res.replaced;
        if (res.updated) run.updated = (run.updated || 0) + res.updated;
        run.scannedMemoryIds = [...(run.scannedMemoryIds || []), ...batch.map(n => n.id)];
        run.seen = (run.seen || 0) + batch.length;
        await save();
    }
}

// ─── 撤回 ──────────────────────────────────────────────

/** 撤回一次（跑著的那次不能撤，先停下） */
export async function undoMemoBackfill(run: MemoBackfillRun): Promise<{ removed: number; restored: number }> {
    if (jobs.has(run.charId) && jobs.get(run.charId)!.run.id === run.id) throw new Error('這一次還在跑，先停下再撤回');
    const res = await undoMemoRun(run);
    trackEvent('记事墙补齐撤回', { 来源: sourceTag(run) });
    emit();
    return res;
}

/**
 * 開頁時看紀錄：上次被系統關掉、還標著 running 的（模組裡沒在跑）當成停下了，可以接著補。
 */
export async function loadMemoBackfillRuns(charId: string): Promise<MemoBackfillRun[]> {
    const runs = await MemoRunDB.getByCharId(charId).catch(() => [] as MemoBackfillRun[]);
    const live = jobs.get(charId)?.run.id;
    const out: MemoBackfillRun[] = [];
    for (const r of runs) {
        // 這一頁跑完的那次：讀到的可能是收尾前的舊樣子，照跑完的結果給
        const done = r.status === 'running' && r.id !== live ? settled.get(r.id) : undefined;
        if (done) { out.push({ ...done }); continue; }
        if (r.status === 'running' && r.id !== live) {
            const fixed = { ...r, status: 'stopped' as const, updatedAt: Date.now() };
            await MemoRunDB.put(fixed).catch(() => { /* 下次再修 */ });
            out.push(fixed);
        } else {
            out.push(r.id === live ? { ...jobs.get(charId)!.run } : r);
        }
    }
    return out;
}

/** 還沒看過的記憶有幾條、要打幾次（頁面上的估計） */
export async function memoBackfillMemoryEstimate(charId: string): Promise<{ count: number; requests: number }> {
    const [nodes, runs] = await Promise.all([MemoryNodeDB.getByCharId(charId).catch(() => [] as MemoryNode[]), MemoRunDB.getByCharId(charId).catch(() => [])]);
    const pool = memoryBackfillPool(nodes, scannedMemoryIdsOf(runs));
    return { count: pool.length, requests: packMemoryBatches(pool).length };
}

/** 私聊原文一共有幾則（只讀鍵） */
export async function memoBackfillMessageCount(charId: string, range?: { from: number; to: number }): Promise<number> {
    const ids = await loadCharMessageIds(charId).catch(() => [] as number[]);
    if (!range) return ids.length;
    const lo = Math.min(range.from, range.to);
    const hi = Math.max(range.from, range.to);
    return ids.filter(id => id >= lo && id <= hi).length;
}
