// 「本機拼、雲端代跑」worker 這一側：輸入原樣交給模型、結果原文帶 finish_reason 送回、沒拿到東西也送一條帶 error 的。
import { describe, expect, it, vi } from 'vitest';
import { cloudGenHandler } from './cloudGenFire';
import { packStateValue } from '../../../utils/amsgFirePack';
import { CLOUD_GEN_MAX_TIMEOUT_MS, CLOUD_GEN_RESULT_KIND, cloudGenJobKey, type CloudGenJobInput } from '../../../utils/amsgCloudGenJob';
import { AMSG_JOB_ID_KEY, AMSG_JOB_NAMESPACE } from '../../../utils/amsgTaskKinds';

const JOB_ID = 'job-cg-1';
const input: CloudGenJobInput = {
  v: 1, purpose: 'dream', charId: 'c1', charName: '沈硯',
  messages: [{ role: 'user', content: '做一場夢' }],
  notify: { title: '沈硯', body: '那場夢成形了' },
  meta: { archetype: 'sea' },
};

const makeCtx = async (value: string | null, extra: Record<string, unknown> = {}) => {
  const rows = value === null ? [] : [{ key: cloudGenJobKey(JOB_ID), value }];
  const writeState = vi.fn(async () => ({ upserted: 0, skipped: 0, deleted: 1 }));
  return {
    ctx: {
      task: { id: 1, uuid: 'u', metadata: { [AMSG_JOB_ID_KEY]: JOB_ID } },
      readState: vi.fn(async (ns: string) => (ns === AMSG_JOB_NAMESPACE ? rows : [])),
      writeState,
      now: new Date(),
      scratch: {},
      ...extra,
    },
    writeState,
  };
};

describe('cloudGenHandler', () => {
  it('到點：照原樣交出 messages，超時封頂', async () => {
    const { ctx } = await makeCtx(await packStateValue(JSON.stringify({ ...input, timeoutMs: 99 * 60_000 })));
    const plan = await cloudGenHandler.beforeFire({ ctx: ctx as any, charId: 'c1', taskMeta: { [AMSG_JOB_ID_KEY]: JOB_ID } });
    expect(plan).toMatchObject({ messages: input.messages, totalTimeoutMs: CLOUD_GEN_MAX_TIMEOUT_MS });
  });

  it('輸入不在了就安靜跳過；charId 對不上是硬失敗', async () => {
    const gone = await makeCtx(null);
    expect(await cloudGenHandler.beforeFire({ ctx: gone.ctx as any, charId: 'c1', taskMeta: { [AMSG_JOB_ID_KEY]: JOB_ID } })).toMatchObject({ skip: true });
    const wrong = await makeCtx(await packStateValue(JSON.stringify(input)));
    await expect(cloudGenHandler.beforeFire({ ctx: wrong.ctx as any, charId: 'c2', taskMeta: { [AMSG_JOB_ID_KEY]: JOB_ID } })).rejects.toThrow(/對不上/);
  });

  it('回來：原文、finish_reason、meta 一起送回，彈通知，刪掉輸入', async () => {
    const emitResult = vi.fn(async () => ({ messageId: 'm', pushed: true }));
    const { ctx, writeState } = await makeCtx('x');
    const out = await cloudGenHandler.llmOutput({
      ctx: { llmOutputText: '{"archetype":"sea"}', llmResponse: { choices: [{ finish_reason: 'stop' }] }, emitResult, writeState } as any,
      state: { jobId: JOB_ID, job: input },
    });
    expect(out.decision).toBe('skip-push');
    expect(writeState).toHaveBeenCalledWith(AMSG_JOB_NAMESPACE, [{ key: cloudGenJobKey(JOB_ID), value: null }]);
    const sent = (emitResult.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(sent).toMatchObject({ resultKind: CLOUD_GEN_RESULT_KIND, jobId: JOB_ID, purpose: 'dream', charId: 'c1', text: '{"archetype":"sea"}', finishReason: 'stop', meta: { archetype: 'sea' } });
    expect(sent.notification).toEqual({ title: '沈硯', body: '那場夢成形了' });
  });

  it('模型沒回東西：送一條帶 error 的、不彈通知', async () => {
    const emitResult = vi.fn(async () => ({ messageId: 'm', pushed: false }));
    await cloudGenHandler.llmOutput({ ctx: { llmOutputText: '', emitResult } as any, state: { jobId: JOB_ID, job: input } });
    const sent = (emitResult.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(sent.error).toBeTruthy();
    expect(sent.notification).toEqual({ show: false });
  });
});
