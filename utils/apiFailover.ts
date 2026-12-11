/**
 * API 備援鏈（plans/api-center-failover.md 第 2 批）——純判斷＋一點模組級狀態（冷卻、換家記號），零依賴。
 *
 * 接在 OSContext 的全局 fetch 攔截器上：一條 /chat/completions 請求失敗（網路錯、逾時、408／429／5xx、額度用完）
 * 就認出它是哪個槽的（主 API／記憶／情緒日程／主動消息），換鏈裡下一個健康的預設再發一次（URL、Key、model 一起換）。
 * 401／403 和其他 4xx 不算掛（Key 錯或請求體有問題，換家一樣錯）；但回應寫著額度／餘額用完（402，或 401／403 帶額度字眼）算掛。
 * 掛掉的記冷卻，這段時間直接跳過。
 *
 * 換過家之後，雲端那幾行憑據要跟著指到活著的那家：amsgLlmCredentials 的建行函數經 applyFailoverOverride 問一聲。
 */

export type FailoverSlot = 'chat' | 'memory' | 'meter' | 'amsg' | 'moments';
export const FAILOVER_SLOTS: FailoverSlot[] = ['chat', 'memory', 'meter', 'amsg', 'moments'];
export const FAILOVER_SLOT_LABEL: Record<FailoverSlot, string> = { chat: '主 API', memory: '記憶副 API', meter: '情緒／日程 API', amsg: '主動消息單獨 API', moments: '朋友圈 API' };

export interface SlotApi { baseUrl: string; apiKey: string; model: string }
export interface ChainEntry extends SlotApi { presetId: string; name: string }

/** 掛掉的 API 冷卻多久（這段時間內鏈裡直接跳過它） */
export const FAILOVER_COOLDOWN_MS = 5 * 60_000;

export const normalizeBase = (url: string): string => (url || '').trim().replace(/\/+$/, '').toLowerCase();
export const apiKeyOf = (api: Pick<SlotApi, 'baseUrl' | 'apiKey'>): string => `${normalizeBase(api.baseUrl)}|${(api.apiKey || '').trim()}`;
export const sameApi = (a: Pick<SlotApi, 'baseUrl' | 'apiKey'> | null | undefined, b: Pick<SlotApi, 'baseUrl' | 'apiKey'> | null | undefined): boolean =>
    !!a && !!b && apiKeyOf(a) === apiKeyOf(b);

/** 這種失敗值得換家嗎：網路錯／逾時、408、429、5xx 算；4xx 其他（含 401／403）不算（額度用完另外看 isQuotaExhausted） */
export const isFailoverWorthy = (status: number | undefined, networkError = false): boolean => {
    if (networkError) return true;
    if (!status) return false;
    return status === 408 || status === 429 || status >= 500;
};

const QUOTA_RE = /insufficient[_\s-]*(user[_\s-]*)?(quota|balance|credit|funds)|quota|余额|餘額|额度|額度|欠费|欠費|充值|balance|credit|billing|arrear|payment required|out of funds/i;

/**
 * 額度、餘額用完：這家暫時不能用了，換家才有救（2026-12-11 Liora 回報：中轉回 403 insufficient_user_quota，
 * 備援鏈排好了卻一直沒換）。402 一律算；401／403 要回應內容寫著額度、餘額、帳單才算——
 * 單純 Key 錯的 401／403 照舊不換（那是設定要改，換家只會把問題藏起來）。
 */
export const isQuotaExhausted = (status: number | undefined, bodyText = ''): boolean => {
    if (status === 402) return true;
    if (status !== 401 && status !== 403) return false;
    return QUOTA_RE.test(bodyText || '');
};

/** 回應的狀態碼可能是額度用完、要讀內容才分得出來（401／402／403） */
export const mayBeQuotaStatus = (status: number | undefined): boolean => status === 401 || status === 402 || status === 403;

const isAbortError = (e: unknown): boolean => (e as { name?: string } | null | undefined)?.name === 'AbortError';

/**
 * 用戶自己按停（`AbortController.abort()` 不帶理由）不是那家掛了：不記冷卻、不換家、不重發。
 * 逾時是帶理由的中止（safeApi 丟 `Error('timeout …')`、`AbortSignal.timeout` 是 TimeoutError），不在此列，照樣換家。
 */
export const isUserAbort = (err: unknown, signal?: AbortSignal | null): boolean =>
    isAbortError(err) || (!!signal?.aborted && isAbortError(signal.reason));

/**
 * 換家重發時用的 init：原本那個 signal 已經因為逾時中止了，帶著它重發會立刻又失敗（還會把整條鏈都記成掛了），拿掉。
 * 還沒中止的 signal 留著，用戶之後按停照樣停得下來。
 */
export const failoverInit = (init: RequestInit | undefined): RequestInit | undefined => {
    if (!init?.signal?.aborted) return init;
    const { signal: _dead, ...rest } = init;
    return rest;
};

/** 從請求的 URL 和 Authorization 認出它是打給哪組 API */
export const requestApiIdentity = (url: string, headers: HeadersInit | undefined): Pick<SlotApi, 'baseUrl' | 'apiKey'> | null => {
    const m = /^(.*?)\/chat\/completions(?:[?#].*)?$/i.exec(url || '');
    if (!m) return null;
    let auth = '';
    if (headers) {
        if (typeof Headers !== 'undefined' && headers instanceof Headers) auth = headers.get('authorization') || '';
        else if (Array.isArray(headers)) auth = (headers.find(([k]) => k.toLowerCase() === 'authorization') || [])[1] || '';
        else auth = (headers as Record<string, string>)['Authorization'] || (headers as Record<string, string>)['authorization'] || '';
    }
    const apiKey = auth.replace(/^Bearer\s+/i, '').trim();
    return { baseUrl: m[1], apiKey };
};

/**
 * 認槽：請求打的那組 API 是哪個槽的主用、或在哪條鏈裡；對不到回 null（別處硬寫的，不管）。
 * prefer：知道這條請求是哪個功能發的（朋友圈的請求 → moments），對得上就用那個槽的鏈。
 * 好幾個槽用同一組 API 時，先挑有排備援鏈的那個——以前固定先認成「主 API」，
 * 主 API 沒排鏈、朋友圈排了，朋友圈的請求就換不了家（2026-12-11）。
 */
export const identifySlot = (
    api: Pick<SlotApi, 'baseUrl' | 'apiKey'>,
    slots: Partial<Record<FailoverSlot, SlotApi | null>>,
    chains: Partial<Record<FailoverSlot, ChainEntry[]>>,
    prefer?: FailoverSlot | null,
): FailoverSlot | null => {
    const hasChain = (slot: FailoverSlot) => (chains[slot] || []).length > 0;
    const owns = (slot: FailoverSlot) => sameApi(slots[slot], api);
    const inChain = (slot: FailoverSlot) => (chains[slot] || []).some(e => sameApi(e, api));
    // 偏好的槽沒另外設 API（例如朋友圈槽空著、朋友圈用主 API 發）時，它那條鏈照樣是這個功能的備援
    if (prefer && hasChain(prefer) && (owns(prefer) || inChain(prefer) || !slots[prefer])) return prefer;
    const owners = FAILOVER_SLOTS.filter(owns);
    const ownerWithChain = owners.find(hasChain);
    if (ownerWithChain) return ownerWithChain;
    if (owners.length) return owners[0];
    for (const slot of FAILOVER_SLOTS) {
        if (inChain(slot)) return slot;
    }
    return null;
};

/** 從調用記錄的 App 名認出偏好的槽（目前只有朋友圈有專屬的槽） */
export const preferredSlotForApp = (appName: string | undefined): FailoverSlot | null =>
    appName === '朋友圈' ? 'moments' : null;

// ── 冷卻與換家記號（記憶體，重開頁面歸零） ──

const downUntil = new Map<string, number>();
const overrides = new Map<FailoverSlot, { from: SlotApi; to: SlotApi; until: number }>();
const toasted = new Map<FailoverSlot, string>();

export const markApiDown = (api: Pick<SlotApi, 'baseUrl' | 'apiKey'>, now = Date.now(), cooldownMs = FAILOVER_COOLDOWN_MS): void => { downUntil.set(apiKeyOf(api), now + cooldownMs); };
export const markApiUp = (api: Pick<SlotApi, 'baseUrl' | 'apiKey'>): void => { downUntil.delete(apiKeyOf(api)); };
export const isApiDown = (api: Pick<SlotApi, 'baseUrl' | 'apiKey'>, now = Date.now()): boolean => (downUntil.get(apiKeyOf(api)) || 0) > now;
/** 還要冷卻幾分鐘（給介面看；0＝活著） */
export const apiCooldownMinutes = (api: Pick<SlotApi, 'baseUrl' | 'apiKey'>, now = Date.now()): number => Math.max(0, Math.ceil(((downUntil.get(apiKeyOf(api)) || 0) - now) / 60_000));

/** 鏈裡還能試的（跳過剛失敗的那家和冷卻中的），照順序 */
export const nextCandidates = (chain: ChainEntry[], failed: Pick<SlotApi, 'baseUrl' | 'apiKey'>, now = Date.now()): ChainEntry[] =>
    chain.filter(e => e.baseUrl.trim() && e.apiKey.trim() && e.model.trim() && !sameApi(e, failed) && !isApiDown(e, now));

/** 換家成功後記一筆：這個槽從 from 換到 to，冷卻期內別處（憑據行）也照 to */
export const setFailoverOverride = (slot: FailoverSlot, from: SlotApi, to: SlotApi, now = Date.now(), cooldownMs = FAILOVER_COOLDOWN_MS): void => {
    overrides.set(slot, { from, to, until: now + cooldownMs });
};
export const getFailoverOverride = (slot: FailoverSlot, now = Date.now()): { from: SlotApi; to: SlotApi } | null => {
    const o = overrides.get(slot);
    if (!o) return null;
    if (o.until <= now) { overrides.delete(slot); return null; }
    return { from: o.from, to: o.to };
};
/** 建憑據行、挑 API 時問一聲：這組要是剛掛了而且換過家，就給換到的那家 */
export const applyFailoverOverride = <T extends SlotApi>(slot: FailoverSlot, api: T, now = Date.now()): T | SlotApi => {
    const o = getFailoverOverride(slot, now);
    return o && sameApi(o.from, api) ? o.to : api;
};

/** 同一個槽同一天只 toast 一次 */
export const shouldToastSwitch = (slot: FailoverSlot, dayKey: string): boolean => {
    if (toasted.get(slot) === dayKey) return false;
    toasted.set(slot, dayKey);
    return true;
};

/** 只給測試：清掉所有記憶體狀態 */
export const __resetFailoverState = (): void => { downUntil.clear(); overrides.clear(); toasted.clear(); };

// ── 改寫請求 ──

/** 把一條請求從 from 換到 to：URL 前綴、Authorization、body.model */
export const rewriteRequestForApi = (
    url: string,
    init: RequestInit | undefined,
    from: Pick<SlotApi, 'baseUrl'>,
    to: SlotApi,
): [string, RequestInit] => {
    const m = /^(.*?)(\/chat\/completions(?:[?#].*)?)$/i.exec(url);
    const nextUrl = m ? `${to.baseUrl.replace(/\/+$/, '')}${m[2]}` : url;
    const headers = new Headers(init?.headers || {});
    headers.set('Authorization', `Bearer ${to.apiKey}`);
    let body = init?.body;
    if (typeof body === 'string') {
        try {
            const parsed = JSON.parse(body);
            if (parsed && typeof parsed === 'object' && typeof parsed.model === 'string') { parsed.model = to.model; body = JSON.stringify(parsed); }
        } catch { /* 非 JSON 就原樣 */ }
    }
    void from;
    return [nextUrl, { ...(init || {}), headers, body }];
};

/** 請求體裡的 model（不是 JSON 或沒有就空字串） */
export const requestModelOf = (body: unknown): string => {
    if (typeof body !== 'string') return '';
    try {
        const parsed = JSON.parse(body);
        return parsed && typeof parsed.model === 'string' ? parsed.model : '';
    } catch { return ''; }
};

/**
 * 原請求是哪個預設：URL、Key、model 三樣都對上才算。
 * 同一家中轉、同一把 Key 底下常有好幾個預設只差模型，只比 URL 和 Key 會叫錯名字
 * （2026-12-06 用戶回報：主 API 用的是 A 模型，紀錄卻寫成同一家的另一個預設）。
 */
export const presetNameForRequest = (
    presets: Array<{ name: string; config: SlotApi }>,
    api: Pick<SlotApi, 'baseUrl' | 'apiKey'>,
    model: string,
): string | undefined => presets.find(p => sameApi(p.config, api) && (p.config.model || '').trim() === model.trim())?.name;

/** 原來那家為什麼被換掉：HTTP 狀態、逾時或網路錯 */
export const failureReason = (status?: number, err?: unknown): string => {
    if (status) return `HTTP ${status}`;
    const name = (err as { name?: string } | null | undefined)?.name || '';
    const message = String((err as { message?: string } | null | undefined)?.message || err || '').trim();
    if (name === 'TimeoutError' || /timeout|timed out|逾時|超時/i.test(message)) return `逾時${message ? `（${message.slice(0, 80)}）` : ''}`;
    return `網路錯誤${message ? `（${message.slice(0, 80)}）` : ''}`;
};

/** 給調用記錄和日誌看的一句；認不出預設名字時寫網址和模型，不拿同一家的別的預設冒名 */
export const describeSwitch = (slot: FailoverSlot, from: Pick<SlotApi, 'baseUrl'> & { name?: string; model?: string }, to: ChainEntry): string =>
    `${FAILOVER_SLOT_LABEL[slot]}：${from.name || `${normalizeBase(from.baseUrl)}${from.model ? `（${from.model}）` : ''}`} → ${to.name}`;
