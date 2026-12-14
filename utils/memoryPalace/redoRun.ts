/**
 * 照新寫法重整一段（plans/memory-palace-detail.md 5.1）的跑法：
 * 選好的那段照第 1 批的寫法重新提取（照場景、帶來源），新寫的存好後，把用戶勾的舊記憶封存（不刪），
 * 記一筆整理紀錄（`memory_tidy_runs`，kind `redo`），在整理記憶的「整理紀錄」撤回得了。
 *
 * - 提取時要封存的舊記憶不當上下文、不拿來查重（不然新寫的會被它們擋掉）。
 * - 一條都沒新寫進去就什麼都不封存；有一段沒寫到（截斷、某窗失敗）時，那段原本的舊記憶留著。
 * - 跟整理記憶共用同一個工作位：跑的時候掃描、收下、撤回都會等它，反過來也一樣。
 */

import type { Message } from '../../types';
import { trackEvent } from '../analytics';
import { getLocalDateKey, getLocalDayRange } from '../localDate';
import { isMessageSemanticallyRelevant } from '../messageFormat';
import { EventBoxDB, MemoryNodeDB, MemoryTidyRunDB } from './db';
import { planExtractionWindows } from './extraction';
import { groupMessagesByLine, processMessageRange, type LightLLMConfig } from './pipeline';
import { loadDayEdgeLines, loadRangeMessageContents } from './rangeMessagePage';
import {
    archivableRedoIds, estimateRedoCalls, findRedoCandidates, redoLineSpans,
    type RedoCandidate, type RedoLineSpan, type RedoRunResult,
} from './redo';
import { claimTidyJob, cloneBox, finishTidyJob, snapshotNode, touchTidyJob } from './tidyRun';
import type { EmbeddingConfig, EventBox, MemoryNode, MemoryTidyRun, MemoryTidyRunItem } from './types';

export interface RedoPlan {
    charId: string;
    lo: number;
    hi: number;
    /** 選區裡會送去整理的訊息條數 */
    messageCount: number;
    spans: RedoLineSpan[];
    candidates: RedoCandidate[];
    /** 候選記憶本體（給頁面顯示） */
    nodes: Record<string, MemoryNode>;
    calls: { extract: number; check: number };
}

/** 看一眼這段：有哪幾條線、原本寫了哪些記憶、大概叫幾次模型。不改任何東西。 */
export async function planRedo(charId: string, charName: string, userName: string, fromId: number, toId: number): Promise<RedoPlan> {
    const lo = Math.min(fromId, toId);
    const hi = Math.max(fromId, toId);
    const messages: Message[] = (await loadRangeMessageContents(charId, lo, hi))
        .filter(m => m.id >= lo && m.id <= hi && !m.groupId && isMessageSemanticallyRelevant(m))
        .sort((a, b) => a.id - b.id);
    const spans = redoLineSpans(messages);
    if (spans.length > 0) {
        const start = Math.min(...spans.map(s => s.start));
        const end = Math.max(...spans.map(s => s.end));
        const startDay = getLocalDayRange(getLocalDateKey(new Date(start)));
        const endDay = getLocalDayRange(getLocalDateKey(new Date(end)));
        if (startDay && endDay) {
            const edges = await loadDayEdgeLines(charId, lo, hi, { startDay, endDay }).catch(() => null);
            for (const span of spans) {
                // 讀不到就當那天沒選完：寧可少勾，不要封存掉沒重寫的那段
                span.startDayPartial = edges ? edges.before.has(span.lineKey) : true;
                span.endDayPartial = edges ? edges.after.has(span.lineKey) : true;
            }
        }
    }
    const all = await MemoryNodeDB.getByCharId(charId);
    const candidates = findRedoCandidates(all, spans, lo, hi);
    const wanted = new Set(candidates.map(c => c.id));
    const nodes: Record<string, MemoryNode> = {};
    for (const n of all) if (wanted.has(n.id)) nodes[n.id] = n;
    const windowsPerLine = groupMessagesByLine(messages).map(group => planExtractionWindows(group.messages, charName, userName).length);
    return { charId, lo, hi, messageCount: messages.length, spans, candidates, nodes, calls: estimateRedoCalls(windowsPerLine) };
}

export interface RedoRunInput {
    charId: string;
    charName: string;
    userName: string;
    plan: RedoPlan;
    /** 用戶勾了要封存的舊記憶 */
    checkedIds: string[];
    embedding: EmbeddingConfig;
    llm: LightLLMConfig;
}

const LOCK_MESSAGE = '這個角色正在整理別的記憶，等它跑完再試';

export async function runRedo(input: RedoRunInput): Promise<RedoRunResult> {
    const { charId, plan } = input;
    const state = claimTidyJob(charId, 'redo', 2);
    touchTidyJob(state, { note: '整理這段對話…' });
    const result: RedoRunResult = { kind: 'redo', storedIds: [], archivedIds: [], keptIds: [], skipped: 0 };
    try {
        const r = await processMessageRange(
            charId, input.charName, input.embedding, input.llm, plan.lo, plan.hi, input.userName,
            stage => touchTidyJob(state, { note: stage }),
            { excludeMemoryIds: input.checkedIds },
        );
        result.storedIds = r.storedIds || [];
        result.skipped = r.skipped;
        if (r.uncoveredFromId !== undefined) result.uncoveredFromId = r.uncoveredFromId;
        if (r.error && r.error !== 'no_memories') {
            result.error = r.error === 'lock' ? LOCK_MESSAGE
                : r.error === 'empty' ? '選的這段沒有可以整理的訊息'
                : r.error;
        }
        touchTidyJob(state, { done: 1, note: '封存舊記憶…' });
        if (result.storedIds.length === 0) {
            // 新的一條都沒寫進去：舊的全部留著，不然這段就什麼都沒了
            result.keptIds = [...input.checkedIds];
            if (!result.error) result.error = '這段沒有寫出新的記憶，舊的都留著沒動';
            return result;
        }

        let uncovered: { id: number; timestamp: number } | undefined;
        if (r.uncoveredFromId !== undefined) {
            const [msg] = await loadRangeMessageContents(charId, r.uncoveredFromId, r.uncoveredFromId).catch(() => [] as Message[]);
            uncovered = { id: r.uncoveredFromId, timestamp: msg?.timestamp || Date.now() };
        }
        const current = (await Promise.all(input.checkedIds.map(id => MemoryNodeDB.getById(id).catch(() => undefined))))
            .filter((n): n is MemoryNode => !!n && !n.archived && n.charId === charId);
        const archiveIds = new Set(archivableRedoIds(current, current.map(n => n.id), plan.candidates, uncovered));
        const toArchive = current.filter(n => archiveIds.has(n.id));
        result.keptIds = input.checkedIds.filter(id => !archiveIds.has(id));

        const runId = `tidy_redo_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const created = new Set(result.storedIds);
        const boxIds = [...new Set(toArchive.map(n => n.eventBoxId).filter((id): id is string => !!id))];
        const boxes = (await Promise.all(boxIds.map(id => EventBoxDB.getById(id)))).filter((b): b is EventBox => !!b);
        const item: MemoryTidyRunItem = {
            kind: 'redo',
            proposalId: `redo_${plan.lo}_${plan.hi}`,
            nodesBefore: toArchive.map(snapshotNode),
            // 新寫的可能已經進了同一個盒：撤回時盒照這份放回去，新寫的不能在裡面
            boxesBefore: boxes.map(b => {
                const copy = cloneBox(b);
                copy.liveMemoryIds = copy.liveMemoryIds.filter(id => !created.has(id));
                return copy;
            }),
            createdNodeIds: [...result.storedIds],
            createdBoxIds: [],
        };
        const run: MemoryTidyRun = {
            id: runId, charId, createdAt: Date.now(), items: [item],
            counts: { rewrite: 0, merge: 0, bind: 0, span: 0, redo: 1 },
        };
        // 先記紀錄再動：中途當掉也撤回得了
        await MemoryTidyRunDB.save(run);
        const archived = new Set(toArchive.map(n => n.id));
        for (const box of boxes) {
            box.liveMemoryIds = (box.liveMemoryIds || []).filter(id => !archived.has(id));
            box.updatedAt = Date.now();
        }
        for (const n of toArchive) {
            await MemoryNodeDB.save({ ...n, archived: true, redoneIn: runId, eventBoxId: null });
            result.archivedIds.push(n.id);
        }
        for (const box of boxes) {
            const empty = box.liveMemoryIds.length === 0 && (box.archivedMemoryIds || []).length === 0 && !box.summaryNodeId;
            if (empty) await EventBoxDB.delete(box.id);
            else await EventBoxDB.save(box);
        }
        result.runId = runId;
        trackEvent('照新写法重整记忆');
        return result;
    } catch (e: any) {
        result.error = e?.message || '沒整理成';
        return result;
    } finally {
        touchTidyJob(state, { done: 2 });
        finishTidyJob(state, result, result.error);
    }
}


