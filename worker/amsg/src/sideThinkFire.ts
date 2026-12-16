/**
 * 私下找人在 worker 這一側（plans/side-messages-lively.md 第 3 批；契約 utils/sideCloudJob.ts，跑法 utils/sideCloudChain.ts）。
 *
 * `side-think`：角色回你之後 3 分鐘到點。讀那一份想一想任務（jobId 對不上＝你們後來又聊了，這份作廢、安靜跳過）
 * 和 `amsg:side` 裡的角色名片，第一次想照任務的憑據交給上游叫；回來之後在這裡把整串跑完
 * （私訊的來回用主 API、被私訊的人接著想用他自己的對話 API，都是到點按名字現讀憑據、用完即棄），
 * 發生的事照順序送回本機落地；有人私下找你就彈一則通知。
 */
import { AMSG_JOB_ID_KEY, AMSG_JOB_NAMESPACE } from '../../../utils/amsgTaskKinds';
import { unpackStateValue } from '../../../utils/amsgFirePack';
import {
  SIDE_CLOUD_CALL_TIMEOUT_MS, SIDE_CLOUD_NAMESPACE, SIDE_CLOUD_TIMEOUT_MS,
  buildSideThinkCloudResult, parseSideCard, parseSideThinkJob, sideCloudNotice, sideThinkJobKey,
  type SideCard, type SideThinkJob,
} from '../../../utils/sideCloudJob';
import { runSideCloudChain, sideThinkMessages, type SideLlmCall } from '../../../utils/sideCloudChain';
import type { FireKindHandler, KindResolveLlmCredential } from './fireKinds';
import { logSkipDiagnostic } from './skipDiagnostics';
import { stripThinkTags } from '../../../utils/thinkTags';

const stripThink = (text: string): string => stripThinkTags(text || '').trim();

/** jobId 是 `<lineKey>#<亂數>`：抽屜裡的鍵照線（同一條線後來的覆蓋前面的） */
export const sideJobLineKey = (jobId: string): string | null => {
  const at = jobId.lastIndexOf('#');
  return at > 0 ? jobId.slice(0, at) : null;
};

export interface SideThinkFireState {
  job: SideThinkJob;
  cards: Record<string, SideCard>;
  /** 到點現讀憑據的那個方法（只帶方法，不帶憑據本身） */
  resolve?: KindResolveLlmCredential;
  startedAt: number;
}

/** 叫一次模型：憑據按名字現讀（同一次到點同一個名字只讀一次），用完即棄 */
export const makeSideLlm = (resolve: KindResolveLlmCredential | undefined, fetchImpl: typeof fetch = fetch) => {
  const creds = new Map<string, Promise<Awaited<ReturnType<KindResolveLlmCredential>>>>();
  return async (call: SideLlmCall): Promise<string> => {
    if (typeof resolve !== 'function') throw new Error('這台 worker 讀不了憑據');
    if (!creds.has(call.credId)) creds.set(call.credId, resolve(call.credId).catch(() => null));
    const cred = await creds.get(call.credId);
    if (!cred?.apiUrl || !cred.primaryModel) throw new Error(`憑據 ${call.credId} 不在`);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), SIDE_CLOUD_CALL_TIMEOUT_MS);
    try {
      const res = await fetchImpl(cred.apiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cred.apiKey || ''}` },
        body: JSON.stringify({
          model: cred.primaryModel, messages: call.messages, temperature: call.temperature,
          ...(call.maxTokens ? { max_tokens: call.maxTokens } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`LLM ${res.status}`);
      const data = await res.json() as { choices?: Array<{ message?: { content?: unknown } }> };
      return stripThink(String(data?.choices?.[0]?.message?.content || ''));
    } finally {
      clearTimeout(timer);
    }
  };
};

export const sideThinkHandler: FireKindHandler = {
  async beforeFire({ ctx, charId, taskMeta }) {
    const jobId = taskMeta[AMSG_JOB_ID_KEY];
    if (typeof jobId !== 'string' || !jobId) throw new Error(`想一想任務的 metadata 裡沒有 ${AMSG_JOB_ID_KEY}`);
    const lineKey = sideJobLineKey(jobId);
    if (!lineKey) throw new Error(`想一想任務的編號看不懂：${jobId}`);
    const rows = await ctx.readState(AMSG_JOB_NAMESPACE);
    const row = rows.find((r) => r.key === sideThinkJobKey(lineKey));
    if (!row?.value) return { skip: true, reason: `想一想 ${lineKey} 的輸入已不在（撤了或過期）` };
    let job: SideThinkJob | null;
    try {
      job = parseSideThinkJob(await unpackStateValue(row.value));
    } catch (error) {
      throw new Error(`想一想 ${lineKey} 的輸入解壓失敗：${String(error)}`);
    }
    if (!job) throw new Error(`想一想 ${lineKey} 的輸入解析失敗`);
    // 後來又聊了：這條線換了一份新的，這一份作廢
    if (job.jobId !== jobId) return { skip: true, reason: `想一想 ${lineKey}：這一份已被後來的取代` };
    if (job.charId !== charId) throw new Error(`想一想 ${lineKey} 的角色跟任務對不上`);

    const cards: Record<string, SideCard> = {};
    for (const r of await ctx.readState(SIDE_CLOUD_NAMESPACE)) {
      if (!r.value) continue;
      try {
        const card = parseSideCard(await unpackStateValue(r.value));
        if (card) cards[card.charId] = card;
      } catch {
        /* 壞了的名片當沒有：那位這次不回私訊、不接著想 */
      }
    }
    const startedAt = Date.now();
    return {
      messages: sideThinkMessages(job, ctx.now.getTime()),
      totalTimeoutMs: SIDE_CLOUD_TIMEOUT_MS,
      state: { job, cards, resolve: ctx.resolveLlmCredential, startedAt } satisfies SideThinkFireState,
    };
  },

  async llmOutput({ ctx, state }) {
    const { job, cards, resolve, startedAt } = state as SideThinkFireState;
    const raw = stripThink(ctx.llmOutputText);
    if (!raw) {
      logSkipDiagnostic({ sessionId: ctx.sessionId, reason: 'side-think-empty-generation', iteration: ctx.iteration, llmResponse: ctx.llmResponse, llmOutputText: ctx.llmOutputText });
    }
    if (typeof ctx.emitResult !== 'function') {
      console.warn('[amsg:side-think] 這台 worker 不支持 emitResult，送不回去', job.charId);
      return { decision: 'skip-push', reason: 'side-think-emit-result-unsupported' };
    }
    const outcome = await runSideCloudChain({
      job, cards, llm: makeSideLlm(resolve), firstRaw: raw,
      now: () => Date.now(), startedAt, newId: () => Math.random().toString(36).slice(2, 10),
    });
    const names: Record<string, string> = { ...job.names };
    for (const c of Object.values(cards)) names[c.charId] = c.name;
    const notice = sideCloudNotice(outcome.events, names, job.notify);
    try {
      await ctx.emitResult({
        ...buildSideThinkCloudResult({
          jobId: job.jobId, charId: job.charId, personaKey: job.personaKey, lineKey: job.lineKey, replyAt: job.replyAt,
          events: outcome.events,
          ...(outcome.unreadable ? { unreadable: true } : {}),
          ...(outcome.truncated ? { truncated: true } : {}),
          notified: !!notice, generatedAt: Date.now(),
        }),
        notification: notice || { show: false },
      });
    } catch (error) {
      console.warn('[amsg:side-think] 結果送不進收件箱', job.charId, error);
      return { decision: 'skip-push', reason: 'side-think-emit-result-failed' };
    }
    console.log('[amsg:side-think] 已送進收件箱', { charId: job.charId, events: outcome.events.length, calls: outcome.calls, notice: !!notice });
    return { decision: 'skip-push', reason: 'side-think-result-emitted' };
  },
};
