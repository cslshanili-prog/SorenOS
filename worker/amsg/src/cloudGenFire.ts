/**
 * 「本機拼、雲端代跑」的 worker 這一側（契約 utils/amsgCloudGenJob.ts）。
 *
 * 客戶端把整串 messages 拼好放進 amsg:job，這裡原樣交給模型，回來的原文帶著 finish_reason 送回去；
 * 解析、截斷判斷、落地都在客戶端用原本那套做。沒拿到東西也送一條帶 error 的結果，客戶端才不會一直等。
 *
 * 這類任務是用戶當下按的，客戶端建完任務會叫 /job-kick 讓起跳器馬上跑，不等 cron。
 */
import { AMSG_JOB_ID_KEY, AMSG_JOB_NAMESPACE } from '../../../utils/amsgTaskKinds';
import {
    CLOUD_GEN_MAX_TIMEOUT_MS,
    type CloudGenJobInput,
    buildCloudGenResult,
    cloudGenJobKey,
    parseCloudGenJobInput,
    readFinishReason,
} from '../../../utils/amsgCloudGenJob';
import { unpackStateValue } from '../../../utils/amsgFirePack';
import type { FireKindHandler, KindWriteState } from './fireKinds';

export interface CloudGenFireState {
    jobId: string;
    job: CloudGenJobInput;
}

const discardJob = async (writeState: KindWriteState | undefined, jobId: string): Promise<void> => {
    if (!writeState) return;
    try {
        await writeState(AMSG_JOB_NAMESPACE, [{ key: cloudGenJobKey(jobId), value: null }]);
    } catch (error) {
        console.warn('[amsg:cloud-gen] job 行沒刪掉（等 TTL 兜底）', jobId, error);
    }
};

export const cloudGenHandler: FireKindHandler = {
    async beforeFire({ ctx, charId, taskMeta }) {
        const jobId = taskMeta[AMSG_JOB_ID_KEY];
        if (typeof jobId !== 'string' || !jobId) throw new Error(`雲端生成任務的 metadata 裡沒有 ${AMSG_JOB_ID_KEY}`);
        const rows = await ctx.readState(AMSG_JOB_NAMESPACE);
        const row = rows.find((r) => r.key === cloudGenJobKey(jobId));
        if (!row?.value) return { skip: true, reason: `雲端生成 job ${jobId} 的輸入已不在（過期或已撤銷）` };
        const fail = async (message: string): Promise<never> => {
            await discardJob(ctx.writeState, jobId);
            throw new Error(message);
        };
        let json: string;
        try {
            json = await unpackStateValue(row.value);
        } catch (error) {
            return fail(`雲端生成 job ${jobId} 的輸入解壓失敗：${String(error)}`);
        }
        const job = parseCloudGenJobInput(json);
        if (!job) return fail(`雲端生成 job ${jobId} 的輸入解析失敗`);
        if (job.charId !== charId) return fail(`雲端生成 job ${jobId} 的 charId 與任務對不上`);
        return {
            messages: job.messages,
            totalTimeoutMs: Math.min(job.timeoutMs || CLOUD_GEN_MAX_TIMEOUT_MS, CLOUD_GEN_MAX_TIMEOUT_MS),
            state: { jobId, job } satisfies CloudGenFireState,
        };
    },

    async llmOutput({ ctx, state }) {
        const { jobId, job } = state as CloudGenFireState;
        await discardJob(ctx.writeState, jobId);
        if (typeof ctx.emitResult !== 'function') {
            console.warn('[amsg:cloud-gen] 這台 worker 不支持 emitResult，結果送不回去', jobId);
            return { decision: 'skip-push', reason: 'cloud-gen-emit-result-unsupported' };
        }
        const text = ctx.llmOutputText || '';
        const finishReason = readFinishReason(ctx.llmResponse);
        try {
            await ctx.emitResult({
                ...buildCloudGenResult({
                    jobId, purpose: job.purpose, charId: job.charId,
                    ...(text ? { text } : { error: '模型沒有回東西' }),
                    ...(finishReason ? { finishReason } : {}),
                    ...(job.meta ? { meta: job.meta } : {}),
                    generatedAt: Date.now(),
                }),
                notification: job.notify && text ? { title: job.notify.title, body: job.notify.body } : { show: false },
            });
        } catch (error) {
            console.warn('[amsg:cloud-gen] 結果送不進收件箱', jobId, error);
            return { decision: 'skip-push', reason: 'cloud-gen-emit-result-failed' };
        }
        return { decision: 'skip-push', reason: 'cloud-gen-delivered' };
    },
};
