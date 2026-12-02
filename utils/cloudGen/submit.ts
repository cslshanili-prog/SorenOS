/**
 * 交一份「本機拼好、雲端代跑」的生成（人格模擬、夢境）。交不出去就回 local，呼叫的地方照舊在本機跑。
 *
 * 能交的條件：總開關開著、連上了 Worker、這個功能的雲端開關開著、Worker 認得 cloud-gen、這次的 API 配得齊。
 * 交出去：輸入放 amsg:job、憑據覆蓋那個角色的 cloudgen 那一行、建一條立刻跑的後台任務、叫醒起跳器（叫不醒就等 cron）。
 */
import { ActiveMsgClient } from '../activeMsgClient';
import { ActiveMsgStore } from '../activeMsgStore';
import { isAmsg2WorkerActive } from '../amsgGlobalGate';
import { charCredId, toCredentialValue } from '../amsgLlmCredentials';
import { CLOUD_GEN_KIND, CLOUD_GEN_PURPOSE_LABEL, cloudGenJobKey, type CloudGenJobInput, type CloudGenMessage, type CloudGenPurpose } from '../amsgCloudGenJob';
import { resolveCloudGenSwitches } from './settings';
import { addCloudGenPending } from './pending';
import { trackEvent } from '../analytics';

export type CloudGenSubmitOutcome =
    | { kind: 'cloud'; jobId: string; kicked: boolean }
    | { kind: 'local'; reason: 'off' | 'paused' | 'no-worker' | 'unsupported' | 'no-api' | 'failed' };

const newJobId = (): string => (typeof crypto !== 'undefined' && 'randomUUID' in crypto)
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

const NOTIFY_BODY: Record<CloudGenPurpose, string> = {
    personaSim: '人格模擬的演出寫好了，點開來看。',
    dream: '那場夢成形了，點開來看。',
};

export type CloudGenGate = 'ok' | Extract<CloudGenSubmitOutcome, { kind: 'local' }>['reason'];

/**
 * 交不交得出去（先問這個再拼請求：拼請求要跑記憶宮殿召回，交不出去的話本機那條會再拼一次）。
 */
export async function cloudGenGate(purpose: CloudGenPurpose, api: { baseUrl?: string; apiKey?: string; model?: string }): Promise<CloudGenGate> {
    let config;
    try { config = await ActiveMsgStore.getGlobalConfig(); } catch { return 'no-worker'; }
    if (!config.workerUrl?.trim() || !config.initializedAt) return 'no-worker';
    if (!isAmsg2WorkerActive(config)) return 'paused';
    if (!resolveCloudGenSwitches(config, purpose).enabled) return 'off';
    if (!toCredentialValue(api)) return 'no-api';
    const support = await ActiveMsgClient.probeBackgroundJobKind(CLOUD_GEN_KIND).catch(() => 'unknown' as const);
    return support === 'supported' ? 'ok' : 'unsupported';
}

export async function submitCloudGen(args: {
    purpose: CloudGenPurpose;
    char: { id: string; name: string };
    messages: CloudGenMessage[];
    temperature: number;
    maxTokens: number;
    api: { baseUrl?: string; apiKey?: string; model?: string };
    meta?: Record<string, unknown>;
    timeoutMs?: number;
}): Promise<CloudGenSubmitOutcome> {
    const { purpose, char } = args;
    const gate = await cloudGenGate(purpose, args.api);
    if (gate !== 'ok') return { kind: 'local', reason: gate };
    const config = await ActiveMsgStore.getGlobalConfig();
    const switches = resolveCloudGenSwitches(config, purpose);
    const value = toCredentialValue(args.api)!;

    const jobId = newJobId();
    const jobInput: CloudGenJobInput = {
        v: 1, purpose, charId: char.id, charName: char.name, messages: args.messages,
        ...(args.timeoutMs ? { timeoutMs: args.timeoutMs } : {}),
        notify: switches.notify ? { title: char.name || CLOUD_GEN_PURPOSE_LABEL[purpose], body: NOTIFY_BODY[purpose] } : null,
        ...(args.meta ? { meta: args.meta } : {}),
    };
    try {
        const { uuid } = await ActiveMsgClient.scheduleBackgroundJob({
            kind: CLOUD_GEN_KIND,
            charId: char.id,
            charName: char.name,
            jobKey: cloudGenJobKey(jobId),
            jobId,
            jobInput,
            credRow: { credId: charCredId(char.id, 'cloudgen'), value },
            temperature: args.temperature,
            maxTokens: args.maxTokens,
        });
        addCloudGenPending({ jobId, purpose, charId: char.id, charName: char.name, at: Date.now(), ...(args.meta ? { meta: args.meta } : {}) });
        const kicked = await ActiveMsgClient.kickBackgroundJob(uuid);
        trackEvent('交给云端生成', { purpose, kicked: kicked ? 'yes' : 'no' });
        return { kind: 'cloud', jobId, kicked };
    } catch (error) {
        console.warn('[cloudGen] 交不出去，改在本機跑', purpose, error);
        trackEvent('交给云端生成', { purpose, kicked: 'failed' });
        return { kind: 'local', reason: 'failed' };
    }
}
