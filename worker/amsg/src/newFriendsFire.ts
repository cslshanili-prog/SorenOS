/**
 * 新的朋友在 worker 這一側（plans/new-friends.md 第 4 批；契約 utils/newFriendsCloudJob.ts）。
 *
 * - `alt-decide`：一次性。客戶端把「本人想一想要不要開小號、要不要用小號（再）加你」整串 messages 拼好放進 amsg:job，
 *   到點原樣交給模型；回來的原文送回客戶端（解析、開小號、排申請都在客戶端照原本那套做），有小號要來加你就彈通知。
 * - `stranger-adds`：每天到點一次。讀 standing job，還沒到 nextAt、這一份跑過了、這張卡還有申請沒回（plan 是 null）都安靜跳過；
 *   該來就叫模型，原文送回去，有人來就彈通知，記一筆「這一份跑過了」（本機收下後排好下一次、刷新 job）。
 */
import { AMSG_JOB_ID_KEY, AMSG_JOB_NAMESPACE } from '../../../utils/amsgTaskKinds';
import {
  NEW_FRIENDS_LLM_TIMEOUT_MS, STRANGER_ADDS_JOB_KEY, STRANGER_ADDS_LOG_KEY,
  altDecideJobKey, altDecideLooksValid, altDecideNotice, buildAltDecideResult, buildStrangerAddsResult,
  decideStrangerAddsFire, parseAltDecideJob, parseStrangerAddsJob, parseStrangerAddsLog, strangerAddsLooksValid, strangerAddsNotice,
  type AltDecideJob, type StrangerAddsJob,
} from '../../../utils/newFriendsCloudJob';
import { unpackStateValue } from '../../../utils/amsgFirePack';
import type { FireKindHandler, KindWriteState } from './fireKinds';
import { logSkipDiagnostic } from './skipDiagnostics';
import { stripThinkTags } from '../../../utils/thinkTags';

const readValue = async (rows: Array<{ key: string; value: string }>, key: string): Promise<string | null> => {
  const row = rows.find((r) => r.key === key);
  if (!row?.value) return null;
  return unpackStateValue(row.value);
};

const stripThink = (text: string): string => stripThinkTags(text || '').trim();

// ─── 小號的判斷 ─────────────────────────────────────

export interface AltDecideFireState { job: AltDecideJob }

const discardAltJob = async (writeState: KindWriteState | undefined, jobId: string): Promise<void> => {
  if (!writeState) return;
  try {
    await writeState(AMSG_JOB_NAMESPACE, [{ key: altDecideJobKey(jobId), value: null }]);
  } catch (error) {
    console.warn('[amsg:alt-decide] job 行沒刪掉（等 TTL 兜底）', jobId, error);
  }
};

export const altDecideHandler: FireKindHandler = {
  async beforeFire({ ctx, charId, taskMeta }) {
    const jobId = taskMeta[AMSG_JOB_ID_KEY];
    if (typeof jobId !== 'string' || !jobId) throw new Error(`小號判斷任務的 metadata 裡沒有 ${AMSG_JOB_ID_KEY}`);
    const rows = await ctx.readState(AMSG_JOB_NAMESPACE);
    let json: string | null;
    try {
      json = await readValue(rows, altDecideJobKey(jobId));
    } catch (error) {
      await discardAltJob(ctx.writeState, jobId);
      throw new Error(`小號判斷 ${jobId} 的輸入解壓失敗：${String(error)}`);
    }
    if (!json) return { skip: true, reason: `小號判斷 ${jobId} 的輸入已不在（撤了或過期）` };
    const job = parseAltDecideJob(json);
    if (!job) {
      await discardAltJob(ctx.writeState, jobId);
      throw new Error(`小號判斷 ${jobId} 的輸入解析失敗`);
    }
    if (job.ownerId !== charId) {
      await discardAltJob(ctx.writeState, jobId);
      throw new Error(`小號判斷 ${jobId} 的角色跟任務對不上`);
    }
    return { messages: job.messages, totalTimeoutMs: NEW_FRIENDS_LLM_TIMEOUT_MS, state: { job } satisfies AltDecideFireState };
  },

  async llmOutput({ ctx, state }) {
    const { job } = state as AltDecideFireState;
    await discardAltJob(ctx.writeState, job.jobId);
    const raw = stripThink(ctx.llmOutputText);
    if (!altDecideLooksValid(raw)) {
      console.warn('[amsg:alt-decide] 模型沒寫出看得懂的 JSON，這次不送', job.ownerId);
      logSkipDiagnostic({ sessionId: ctx.sessionId, reason: 'alt-decide-empty-generation', iteration: ctx.iteration, llmResponse: ctx.llmResponse, llmOutputText: ctx.llmOutputText });
      return { decision: 'skip-push', reason: 'alt-decide-empty-generation' };
    }
    if (typeof ctx.emitResult !== 'function') {
      console.warn('[amsg:alt-decide] 這台 worker 不支持 emitResult，送不回去', job.ownerId);
      return { decision: 'skip-push', reason: 'alt-decide-emit-result-unsupported' };
    }
    const notice = altDecideNotice(raw, job);
    try {
      await ctx.emitResult({
        ...buildAltDecideResult({
          jobId: job.jobId, ownerId: job.ownerId, personaKey: job.personaKey, memoryId: job.memoryId, memoryDate: job.memoryDate,
          raw, notified: !!notice, generatedAt: Date.now(),
        }),
        notification: notice || { show: false },
      });
    } catch (error) {
      console.warn('[amsg:alt-decide] 結果送不進收件箱', job.ownerId, error);
      return { decision: 'skip-push', reason: 'alt-decide-emit-result-failed' };
    }
    console.log('[amsg:alt-decide] 已送進收件箱', { ownerId: job.ownerId, notice: !!notice });
    return { decision: 'skip-push', reason: 'alt-decide-result-emitted' };
  },
};

// ─── 陌生人自己來 ───────────────────────────────────

export interface StrangerAddsFireState { job: StrangerAddsJob }

export const strangerAddsHandler: FireKindHandler = {
  async beforeFire({ ctx, taskMeta }) {
    if (typeof taskMeta[AMSG_JOB_ID_KEY] !== 'string') throw new Error(`陌生人任務的 metadata 裡沒有 ${AMSG_JOB_ID_KEY}`);
    const rows = await ctx.readState(AMSG_JOB_NAMESPACE);
    let json: string | null;
    try {
      json = await readValue(rows, STRANGER_ADDS_JOB_KEY);
    } catch (error) {
      throw new Error(`陌生人任務的輸入解壓失敗（數據損壞）：${String(error)}`);
    }
    // 客戶端關掉了（寫空）或三天沒上線被 TTL 清了：安靜跳過，任務由客戶端取消
    if (!json) return { skip: true, reason: '陌生人任務的輸入已不在（已關或客戶端太久沒上線）' };
    const job = parseStrangerAddsJob(json);
    if (!job) throw new Error('陌生人任務的輸入解析失敗（數據損壞）');
    let log = null;
    try {
      log = parseStrangerAddsLog(await readValue(rows, STRANGER_ADDS_LOG_KEY));
    } catch {
      log = null; // 帳壞了就當沒帳：頂多多跑一次，客戶端會丟掉重複的
    }
    const taskUuid = typeof ctx.task.uuid === 'string' ? ctx.task.uuid : null;
    const decision = decideStrangerAddsFire(job, taskUuid, ctx.now.getTime(), log);
    if (!decision.ok) return { skip: true, reason: `陌生人任務：${decision.reason}` };
    return { messages: job.plan!.messages, totalTimeoutMs: NEW_FRIENDS_LLM_TIMEOUT_MS, state: { job } satisfies StrangerAddsFireState };
  },

  async llmOutput({ ctx, state }) {
    const { job } = state as StrangerAddsFireState;
    const plan = job.plan!;
    const raw = stripThink(ctx.llmOutputText);
    if (!strangerAddsLooksValid(plan.source, raw)) {
      console.warn('[amsg:stranger-adds] 模型沒寫出看得懂的 JSON，這次不送（明天再試）', plan.source, plan.charId);
      logSkipDiagnostic({ sessionId: ctx.sessionId, reason: 'stranger-adds-empty-generation', iteration: ctx.iteration, llmResponse: ctx.llmResponse, llmOutputText: ctx.llmOutputText });
      return { decision: 'skip-push', reason: 'stranger-adds-empty-generation' };
    }
    if (typeof ctx.emitResult !== 'function') {
      console.warn('[amsg:stranger-adds] 這台 worker 不支持 emitResult，送不回去');
      return { decision: 'skip-push', reason: 'stranger-adds-emit-result-unsupported' };
    }
    const notice = strangerAddsNotice(plan, raw, job.notify);
    const now = Date.now();
    try {
      await ctx.emitResult({
        ...buildStrangerAddsResult({
          personaKey: job.personaKey, source: plan.source, charId: plan.charId, raw, retry: plan.retry,
          notified: !!notice, jobRefreshedAt: job.refreshedAt, generatedAt: now,
        }),
        notification: notice || { show: false },
      });
    } catch (error) {
      console.warn('[amsg:stranger-adds] 結果送不進收件箱', error);
      return { decision: 'skip-push', reason: 'stranger-adds-emit-result-failed' };
    }
    if (typeof ctx.writeState === 'function') {
      try {
        await ctx.writeState(AMSG_JOB_NAMESPACE, [{ key: STRANGER_ADDS_LOG_KEY, value: JSON.stringify({ refreshedAt: job.refreshedAt, at: now }), updatedAt: now }]);
      } catch (error) {
        console.warn('[amsg:stranger-adds] 帳沒記上（明天可能再跑一次，客戶端會丟掉重複的）', error);
      }
    }
    console.log('[amsg:stranger-adds] 已送進收件箱', { source: plan.source, notice: !!notice });
    return { decision: 'skip-push', reason: 'stranger-adds-result-emitted' };
  },
};
