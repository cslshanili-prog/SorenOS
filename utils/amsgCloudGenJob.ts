/**
 * 「本機拼、雲端代跑」的後台任務契約（主動消息 2.0 第 3 批，照上游 SullyOS 134c987d7 的想法，用 Soren 自己的後台任務做）。
 *
 * 人格模擬、夢境這種一跑一兩分鐘、用戶多半會切走的生成：本機照原樣把請求拼好（提示詞、溫度、輸出上限都不變），
 * 交給 Worker 去叫模型；結果原文送回來，本機用**原本的解析**落地。Worker 不懂人格模擬也不懂夢，只負責跑。
 *
 * 零依賴葉子：瀏覽器和 worker（worker/amsg/src/cloudGenFire.ts）共用，別 import 帶瀏覽器依賴的東西。
 */

/** 任務 metadata 上的 amsgKind */
export const CLOUD_GEN_KIND = 'cloud-gen';
/** 結果的 resultKind（utils/amsgResults.ts 照它派給 utils/cloudGen/results.ts） */
export const CLOUD_GEN_RESULT_KIND = 'cloud-gen';

/** 哪些功能能交給雲端 */
export type CloudGenPurpose = 'personaSim' | 'dream';
export const CLOUD_GEN_PURPOSES: readonly CloudGenPurpose[] = ['personaSim', 'dream'];

export const CLOUD_GEN_PURPOSE_LABEL: Record<CloudGenPurpose, string> = {
    personaSim: '人格模擬',
    dream: '夢境',
};

/** 雲端一次最多等多久（DO alarm 有 15 分鐘牆鐘，留餘地） */
export const CLOUD_GEN_MAX_TIMEOUT_MS = 12 * 60_000;

export interface CloudGenMessage { role: 'system' | 'user' | 'assistant'; content: string }

export interface CloudGenJobInput {
    v: 1;
    purpose: CloudGenPurpose;
    charId: string;
    charName: string;
    messages: CloudGenMessage[];
    /** 這一次的超時（毫秒），上限 CLOUD_GEN_MAX_TIMEOUT_MS */
    timeoutMs?: number;
    /** 完成時要彈的通知；沒有＝不彈（結果照樣落進收件箱，回到 App 就收下） */
    notify?: { title: string; body: string } | null;
    /** 本機落地時要的東西（模式、主題、夢的原型…），雲端原樣帶回 */
    meta?: Record<string, unknown>;
}

export const cloudGenJobKey = (jobId: string): string => `cloud-gen:${jobId}`;

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export const parseCloudGenJobInput = (json: string): CloudGenJobInput | null => {
    let raw: unknown;
    try { raw = JSON.parse(json); } catch { return null; }
    if (!isObj(raw) || raw.v !== 1) return null;
    if (typeof raw.purpose !== 'string' || !(CLOUD_GEN_PURPOSES as readonly string[]).includes(raw.purpose)) return null;
    if (typeof raw.charId !== 'string' || !raw.charId) return null;
    if (!Array.isArray(raw.messages) || raw.messages.length === 0) return null;
    const messages: CloudGenMessage[] = [];
    for (const m of raw.messages) {
        if (!isObj(m) || typeof m.content !== 'string' || !['system', 'user', 'assistant'].includes(String(m.role))) return null;
        messages.push({ role: m.role as CloudGenMessage['role'], content: m.content });
    }
    const notify = isObj(raw.notify) && typeof raw.notify.title === 'string' && typeof raw.notify.body === 'string'
        ? { title: raw.notify.title, body: raw.notify.body } : null;
    return {
        v: 1,
        purpose: raw.purpose as CloudGenPurpose,
        charId: raw.charId,
        charName: typeof raw.charName === 'string' ? raw.charName : '',
        messages,
        ...(typeof raw.timeoutMs === 'number' && raw.timeoutMs > 0 ? { timeoutMs: Math.min(raw.timeoutMs, CLOUD_GEN_MAX_TIMEOUT_MS) } : {}),
        notify,
        ...(isObj(raw.meta) ? { meta: raw.meta } : {}),
    };
};

export interface CloudGenResult {
    resultKind: typeof CLOUD_GEN_RESULT_KIND;
    v: 1;
    jobId: string;
    purpose: CloudGenPurpose;
    charId: string;
    /** 模型回的原文（失敗時沒有） */
    text?: string;
    /** 供應商報的 finish_reason（length／content_filter…），本機照原本的規則判截斷 */
    finishReason?: string;
    /** 雲端這一趟沒拿到東西的原因 */
    error?: string;
    meta?: Record<string, unknown>;
    generatedAt: number;
}

export const buildCloudGenResult = (args: Omit<CloudGenResult, 'resultKind' | 'v'>): CloudGenResult =>
    ({ resultKind: CLOUD_GEN_RESULT_KIND, v: 1, ...args });

export const parseCloudGenResult = (raw: unknown): CloudGenResult | null => {
    if (!isObj(raw) || raw.resultKind !== CLOUD_GEN_RESULT_KIND || raw.v !== 1) return null;
    if (typeof raw.jobId !== 'string' || typeof raw.charId !== 'string') return null;
    if (typeof raw.purpose !== 'string' || !(CLOUD_GEN_PURPOSES as readonly string[]).includes(raw.purpose)) return null;
    return {
        resultKind: CLOUD_GEN_RESULT_KIND, v: 1,
        jobId: raw.jobId, purpose: raw.purpose as CloudGenPurpose, charId: raw.charId,
        ...(typeof raw.text === 'string' ? { text: raw.text } : {}),
        ...(typeof raw.finishReason === 'string' ? { finishReason: raw.finishReason } : {}),
        ...(typeof raw.error === 'string' ? { error: raw.error } : {}),
        ...(isObj(raw.meta) ? { meta: raw.meta } : {}),
        generatedAt: typeof raw.generatedAt === 'number' ? raw.generatedAt : Date.now(),
    };
};

/** 從上游給的原始回應裡撈 finish_reason（OpenAI 形狀；撈不到就沒有） */
export const readFinishReason = (llmResponse: unknown): string | undefined => {
    if (!isObj(llmResponse)) return undefined;
    const choices = llmResponse.choices;
    if (!Array.isArray(choices) || !isObj(choices[0])) return undefined;
    const fr = (choices[0] as Record<string, unknown>).finish_reason;
    return typeof fr === 'string' ? fr : undefined;
};
