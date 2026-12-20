/**
 * API 備援鏈（plans/api-center-failover.md 第 2 批）——純判斷＋一點模組級狀態（冷卻、換家記號），零依賴。
 *
 * 接在 OSContext 的全局 fetch 攔截器上：一條 /chat/completions 請求失敗（網路錯、逾時、408／429／5xx、額度用完）
 * 就認出它是哪個槽的（主 API／記憶／情緒日程／主動消息），換鏈裡下一個健康的預設再發一次（URL、Key、model 一起換）。
 * 401／403 和其他 4xx 不算掛（Key 錯或請求體有問題，換家一樣錯）；但回應寫著額度／餘額用完（402，或 401／403 帶額度字眼）算掛。
 * 掛掉的記冷卻，這段時間直接跳過。冷卻分兩種範圍（CooldownScope，2026-12-19）：Key 本身不能用（網路錯、額度用完、401／402／403）
 * 整把 Key 一起躲；只是那個模型出事（429、5xx、逾時、沒這個模型）只躲那個模型，同一家的別的模型照樣能排、輪得到。
 *
 * 換過家之後，雲端那幾行憑據要跟著指到活著的那家：amsgLlmCredentials 的建行函數經 applyFailoverOverride 問一聲。
 *
 * 2026-12-12 加了兩個槽：向量化（/embeddings）、重排（/rerank），記憶宮殿召回用的。它們跟對話的槽分開認
 * （同一把 Key 打 /chat/completions 不能被認成向量化），預設和鏈存在記憶宮殿設定裡（memoryPalaceConfig）。
 * 兩點不一樣：Key 錯（401／403）也換——召回失敗是悄悄的，用戶看不到，等發現時記憶已經好幾天沒召回；
 * 向量化的鏈只收同一個模型、同一個維度（embeddingPresetBlock），不同模型算的向量跟已經存好的記憶對不上。
 */

/** 對話那幾個槽（打 /chat/completions；鏈存在 apiConfig.failoverChains） */
export type ChatFailoverSlot = 'chat' | 'memory' | 'meter' | 'amsg' | 'moments';
/** 記憶宮殿召回用的兩個槽（鏈存在 memoryPalaceConfig.embeddingChain／rerankChain） */
export type RetrievalFailoverSlot = 'embedding' | 'rerank';
export type FailoverSlot = ChatFailoverSlot | RetrievalFailoverSlot;
export const CHAT_FAILOVER_SLOTS: ChatFailoverSlot[] = ['chat', 'memory', 'meter', 'amsg', 'moments'];
export const FAILOVER_SLOTS: FailoverSlot[] = [...CHAT_FAILOVER_SLOTS, 'embedding', 'rerank'];
export const FAILOVER_SLOT_LABEL: Record<FailoverSlot, string> = {
    chat: '主 API', memory: '記憶副 API', meter: '情緒／日程 API', amsg: '主動消息單獨 API', moments: '朋友圈 API',
    embedding: '向量化 API', rerank: '重排 API',
};
export const isRetrievalSlot = (slot: FailoverSlot): slot is RetrievalFailoverSlot => slot === 'embedding' || slot === 'rerank';

/** 請求打的是哪一種端點：對話、向量化、重排；別的不管 */
export type FailoverRequestKind = 'chat' | 'embedding' | 'rerank';
const ENDPOINT_RE = /^(.*?)(\/(chat\/completions|embeddings|rerank)(?:[?#].*)?)$/i;
export const failoverRequestKind = (url: string): FailoverRequestKind | null => {
    const m = ENDPOINT_RE.exec(url || '');
    if (!m) return null;
    const ep = m[3].toLowerCase();
    return ep === 'embeddings' ? 'embedding' : ep === 'rerank' ? 'rerank' : 'chat';
};
/** 這種請求可能屬於哪幾個槽 */
export const slotsForRequestKind = (kind: FailoverRequestKind): FailoverSlot[] =>
    kind === 'chat' ? CHAT_FAILOVER_SLOTS : [kind];

export interface SlotApi { baseUrl: string; apiKey: string; model: string }
export interface ChainEntry extends SlotApi { presetId: string; name: string }

/** 掛掉的 API 冷卻多久（這段時間內鏈裡直接跳過它） */
export const FAILOVER_COOLDOWN_MS = 5 * 60_000;

/** 硅基流動的 ai.siliconflow.cn 跟 api.siliconflow.cn 是同一家（向量化那頭發請求前會換成 api.），認 API 時當成一樣 */
export const fixSiliconflowHost = (url: string): string => (url || '').replace(/\/\/ai\.siliconflow\.cn/i, '//api.siliconflow.cn');
export const normalizeBase = (url: string): string => fixSiliconflowHost((url || '').trim().replace(/\/+$/, '').toLowerCase());
export const apiKeyOf = (api: Pick<SlotApi, 'baseUrl' | 'apiKey'>): string => `${normalizeBase(api.baseUrl)}|${(api.apiKey || '').trim()}`;
export const sameApi = (a: Pick<SlotApi, 'baseUrl' | 'apiKey'> | null | undefined, b: Pick<SlotApi, 'baseUrl' | 'apiKey'> | null | undefined): boolean =>
    !!a && !!b && apiKeyOf(a) === apiKeyOf(b);

/** 網址＋Key，模型可有可無（請求的身分、預設、槽都能傳進來） */
export type ApiRef = Pick<SlotApi, 'baseUrl' | 'apiKey'> & { model?: string };
/**
 * 比模型用的名字：去掉前後空白，也去掉 Soren 自己在開思考時加的 `-thinking` 後綴
 * （主 API 選的是 claude-x，開思考時請求體寫 claude-x-thinking——是同一個預設）。
 */
export const modelKeyOf = (api: { model?: string } | null | undefined): string => (api?.model || '').trim().replace(/-thinking$/, '');
export const apiModelKeyOf = (api: ApiRef): string => `${apiKeyOf(api)}|${modelKeyOf(api)}`;
/**
 * 網址、Key、模型都對上才算同一個（2026-12-19）：同一家中轉、同一把 Key 底下常有好幾個預設只差模型，
 * 只比網址和 Key 的話，鏈頁上「這格現在用的」「剛掛過」「正在代班」會整排一起亮，換家也會把它們當成同一個跳過。
 */
export const sameApiModel = (a: ApiRef | null | undefined, b: ApiRef | null | undefined): boolean =>
    !!a && !!b && sameApi(a, b) && modelKeyOf(a) === modelKeyOf(b);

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

/**
 * 向量化、重排的 Key 被拒（401／403）也換家：召回失敗是悄悄的（只進錯誤記錄），
 * 不換的話記憶會好幾天召回不到都沒人發現（2026-12-12 Liora：硅基流動 Key 失效，13:03 起一直 401）。
 * 對話的槽照舊不換——那邊 Key 錯用戶馬上看得到。
 */
export const isKeyRejected = (kind: FailoverRequestKind | null, status: number | undefined): boolean =>
    (kind === 'embedding' || kind === 'rerank') && (status === 401 || status === 403);

const CONTEXT_FULL_RE = /context[\s_-]*(window|length|limit)|maximum context|context_length_exceeded|too many tokens|token[\s_-]*limit|exceeds? (the )?(max(imum)?|token)|prompt is too long|input is too long|request (is )?too large|reduce (the )?(length|conversation|prompt|input)|上下文|超出.{0,8}(長度|长度|限制|token)|輸入過長|输入过长|token.{0,6}(超|過多|过多)/i;
const MODEL_GONE_RE = /model.{0,40}(not found|does not exist|not exist|not available|unavailable|not supported|is not allowed|no access)|no (available )?(channel|provider|endpoint)s?( available| found)?|(無|无)可用(渠道|通道|模型)|模型.{0,10}(不存在|不可用|未開放|未开放|已下架)|(分組|分组).{0,10}(無|无)/i;

/**
 * 400／404／413／422 這幾種「請求被拒」裡，有兩種換家是有救的，要讀回應內容才分得出來（只看對話，2026-12-14 Liora：
 * 情緒／日程 API 回 400「Context window is full」，備援鏈排好了卻沒換）：
 *   - `context`：這一條太長、這家的上下文裝不下——別家的窗口可能比較大。只換這一次，原來那家不記冷卻（下一條短的照用它）。
 *   - `model`：這家沒有這個模型／沒有可用渠道——跟掛了一樣，換家並記冷卻。
 * 其他 4xx（格式錯、參數錯）照舊不換：換誰都一樣錯。
 */
export type RejectedKind = 'context' | 'model';
export const mayBeRejectedStatus = (kind: FailoverRequestKind | null, status: number | undefined): boolean =>
    kind === 'chat' && (status === 400 || status === 404 || status === 413 || status === 422);
export const rejectedKind = (kind: FailoverRequestKind | null, status: number | undefined, bodyText = ''): RejectedKind | null => {
    if (!mayBeRejectedStatus(kind, status)) return null;
    const text = bodyText || '';
    if (status === 413 || CONTEXT_FULL_RE.test(text)) return 'context';
    if (MODEL_GONE_RE.test(text)) return 'model';
    return null;
};

/**
 * 429 是「太頻繁、慢一點」，不是那家掛了（2026-12-14 Liora：硅基流動測試一切正常，429 是請求太密）。
 * `Retry-After` 可能是秒數或 HTTP 日期；讀不懂回 null。
 */
export const retryAfterMs = (header: string | null | undefined, now = Date.now()): number | null => {
    const v = (header || '').trim();
    if (!v) return null;
    if (/^\d+(\.\d+)?$/.test(v)) return Math.round(parseFloat(v) * 1000);
    const at = Date.parse(v);
    return Number.isFinite(at) ? Math.max(0, at - now) : null;
};
/** 向量化、重排碰到 429 先等多久再打同一家一次：照 Retry-After，最多 5 秒；沒說就 1.5 秒；要等更久就不等了（直接換） */
export const RATE_LIMIT_WAIT_DEFAULT_MS = 1500;
export const RATE_LIMIT_WAIT_MAX_MS = 5000;
export const rateLimitWaitMs = (retryAfter: number | null): number | null => {
    if (retryAfter == null) return RATE_LIMIT_WAIT_DEFAULT_MS;
    return retryAfter <= RATE_LIMIT_WAIT_MAX_MS ? Math.max(retryAfter, 200) : null;
};
/** 429 換了家之後原來那家冷卻多久：照 Retry-After（10 秒～5 分鐘），沒說就 1 分鐘——不是掛了，不用躲 5 分鐘 */
export const RATE_LIMIT_COOLDOWN_DEFAULT_MS = 60_000;
export const rateLimitCooldownMs = (retryAfter: number | null): number =>
    retryAfter == null ? RATE_LIMIT_COOLDOWN_DEFAULT_MS : Math.min(FAILOVER_COOLDOWN_MS, Math.max(10_000, retryAfter));
/** 冷卻多久講成一句（日誌用） */
export const describeCooldown = (ms: number): string => ms >= 60_000 ? `${Math.round(ms / 60_000)} 分鐘` : `${Math.round(ms / 1000)} 秒`;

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

/**
 * 「測試連線」不換家：測的是這一組本身好不好，壞掉的那組被備援頂過去會測成「成功」。
 * 掛在 fetch 的 init 上（跟 __sullyMeta 一樣，瀏覽器不認識的欄位會忽略），攔截器看到就不換家、也不記冷卻。
 */
export const NO_FAILOVER_FLAG = '__sullyNoFailover';
export const skipsFailover = (init: unknown): boolean => !!(init && typeof init === 'object' && (init as Record<string, unknown>)[NO_FAILOVER_FLAG]);

/** 從請求的 URL 和 Authorization 認出它是打給哪組 API */
export const requestApiIdentity = (url: string, headers: HeadersInit | undefined): Pick<SlotApi, 'baseUrl' | 'apiKey'> | null => {
    const m = ENDPOINT_RE.exec(url || '');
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
    api: ApiRef,
    slots: Partial<Record<FailoverSlot, SlotApi | null>>,
    chains: Partial<Record<FailoverSlot, ChainEntry[]>>,
    prefer?: FailoverSlot | null,
): FailoverSlot | null => {
    const hasChain = (slot: FailoverSlot) => (chains[slot] || []).length > 0;
    const owns = (slot: FailoverSlot) => sameApi(slots[slot], api);
    const inChain = (slot: FailoverSlot) => (chains[slot] || []).some(e => sameApi(e, api));
    // 偏好的槽沒另外設 API（例如朋友圈槽空著、朋友圈用主 API 發）時，它那條鏈照樣是這個功能的備援
    if (prefer && hasChain(prefer) && (owns(prefer) || inChain(prefer) || !slots[prefer])) return prefer;
    // 只在傳進來的槽裡找（攔截器照端點只傳那一種的槽：/embeddings 不會被認成主 API）
    const among = FAILOVER_SLOTS.filter(slot => slot in slots || slot in chains);
    const owners = among.filter(owns);
    // 好幾個槽用同一家同一把 Key、只差模型（主 API 用大模型、記憶副 API 用小模型）：先認模型也對上的那個（2026-12-19），
    // 不然記憶副 API 的請求會被認成主 API、用主 API 那條鏈
    const exact = modelKeyOf(api) ? owners.filter(slot => sameApiModel(slots[slot], api)) : [];
    const pick = exact.find(hasChain) || owners.find(hasChain) || exact[0] || owners[0];
    if (pick) return pick;
    if (modelKeyOf(api)) {
        for (const slot of among) {
            if ((chains[slot] || []).some(e => sameApiModel(e, api))) return slot;
        }
    }
    for (const slot of among) {
        if (inChain(slot)) return slot;
    }
    return null;
};

/** 從調用記錄的 App 名認出偏好的槽（目前只有朋友圈有專屬的槽） */
export const preferredSlotForApp = (appName: string | undefined): FailoverSlot | null =>
    appName === '朋友圈' ? 'moments' : null;

// ── 冷卻與換家記號（記憶體，重開頁面歸零） ──

/**
 * 冷卻的範圍（2026-12-19，網友回報：鏈頁上沒排進鏈的預設整排亮「剛掛過」「正在代班」）。
 * 以前冷卻只認網址＋Key：同一家中轉一個模型回 503，同一把 Key 底下所有模型一起躲 5 分鐘，鏈裡排了同一家的別的模型也被跳過。
 *   - `key`：這把 Key 本身不能用了——網路錯（連不上）、額度或餘額用完、401／402／403。同一家同一把 Key 的模型一起躲。
 *   - `model`：只是這個模型出事——429 太密、5xx、逾時、這家沒這個模型。同一家的別的模型照樣能試。
 */
export type CooldownScope = 'key' | 'model';
/** 這次失敗該冷卻哪個範圍 */
export const failureScope = (f: { status?: number; err?: unknown; quota?: boolean; keyRejected?: boolean }): CooldownScope => {
    if (f.quota || f.keyRejected) return 'key';
    if (f.status) return f.status === 401 || f.status === 402 || f.status === 403 ? 'key' : 'model';
    return isTimeoutError(f.err) ? 'model' : 'key';
};

const keyDownUntil = new Map<string, number>();
const modelDownUntil = new Map<string, number>();
const overrides = new Map<FailoverSlot, { from: SlotApi; to: SlotApi; until: number; scope: CooldownScope }>();
const toasted = new Map<FailoverSlot, string>();

/** 記冷卻；不知道是哪個模型（請求體讀不出 model）就只能整把 Key 一起記 */
export const markApiDown = (api: ApiRef, now = Date.now(), cooldownMs = FAILOVER_COOLDOWN_MS, scope: CooldownScope = 'key'): void => {
    if (scope === 'model' && modelKeyOf(api)) modelDownUntil.set(apiModelKeyOf(api), now + cooldownMs);
    else keyDownUntil.set(apiKeyOf(api), now + cooldownMs);
};
/** 打通了：這把 Key 沒壞，這個模型也活著（連著掛的次數也從頭算） */
export const markApiUp = (api: ApiRef): void => {
    keyDownUntil.delete(apiKeyOf(api));
    if (modelKeyOf(api)) modelDownUntil.delete(apiModelKeyOf(api));
    downStreak.delete(streakKeyOf(api, 'key'));
    if (modelKeyOf(api)) downStreak.delete(streakKeyOf(api, 'model'));
};

/**
 * 連著掛就把冷卻拉長（2026-12-20，網友回報：朋友圈 API 那家中轉一直回 503，錯誤記錄每隔幾分鐘跳一筆「備援換家」，
 * 以為沒換過去）。其實每次都換了——是冷卻只有 5 分鐘，時間一到又回去試那家、又 503、又換一次、又跳一次紅色提示。
 * 冷卻到了回去試還是不行（中間沒打通過）就加倍：5 → 10 → 20 → 40 → 60 分鐘；打通過一次（markApiUp）就從頭算。
 * 冷卻還沒到又掛（鏈也都不行、只好照打原來那家）不往上加；429 照對方說的時間，不走這裡。
 */
export const FAILOVER_COOLDOWN_STEPS_MS = [5, 10, 20, 40, 60].map(m => m * 60_000);
/** 上次冷卻結束後多久內又掛，還算「連著掛」 */
export const FAILOVER_STREAK_GAP_MS = 60 * 60_000;
const downStreak = new Map<string, { count: number; until: number }>();
function streakKeyOf(api: ApiRef, scope: CooldownScope): string {
    return scope === 'model' && modelKeyOf(api) ? `m|${apiModelKeyOf(api)}` : `k|${apiKeyOf(api)}`;
}
/** 原來那家又掛了：連著第幾次（1＝這一輪的第一次）、這次該冷卻多久。只記帳，冷卻照舊由 markApiDown 記 */
export const noteOriginDown = (api: ApiRef, scope: CooldownScope, now = Date.now()): { streak: number; cooldownMs: number } => {
    const key = streakKeyOf(api, scope);
    const prev = downStreak.get(key);
    const streak = !prev ? 1
        : now < prev.until ? prev.count
            : now - prev.until <= FAILOVER_STREAK_GAP_MS ? prev.count + 1 : 1;
    const cooldownMs = FAILOVER_COOLDOWN_STEPS_MS[Math.min(streak, FAILOVER_COOLDOWN_STEPS_MS.length) - 1];
    downStreak.set(key, { count: streak, until: now + cooldownMs });
    return { streak, cooldownMs };
};
const downUntilOf = (api: ApiRef): number => Math.max(
    keyDownUntil.get(apiKeyOf(api)) || 0,
    modelKeyOf(api) ? modelDownUntil.get(apiModelKeyOf(api)) || 0 : 0,
);
/** 還在冷卻嗎：整把 Key 在躲，或帶了模型、這個模型在躲 */
export const isApiDown = (api: ApiRef, now = Date.now()): boolean => downUntilOf(api) > now;
/** 還要冷卻幾分鐘（給介面看；0＝活著）。傳預設進來（帶模型）：整把 Key 在躲、或就是這個模型在躲才算 */
export const apiCooldownMinutes = (api: ApiRef, now = Date.now()): number => Math.max(0, Math.ceil((downUntilOf(api) - now) / 60_000));

/**
 * 鏈裡還能試的，照順序：跳過剛失敗的那一個（網址、Key、模型都一樣；讀不出模型就整把 Key）和冷卻中的。
 * 同一家同一把 Key 的別的模型照樣能試——除非這次是整把 Key 出事（那它也記了冷卻，會被跳過）。
 */
export const nextCandidates = (chain: ChainEntry[], failed: ApiRef, now = Date.now()): ChainEntry[] =>
    chain.filter(e => e.baseUrl.trim() && e.apiKey.trim() && e.model.trim()
        && !(modelKeyOf(failed) ? sameApiModel(e, failed) : sameApi(e, failed))
        && !isApiDown(e, now));

/** 換家成功後記一筆：這個槽從 from 換到 to，冷卻期內別處（憑據行）也照 to；scope 跟原來那家的冷卻範圍一樣 */
export const setFailoverOverride = (slot: FailoverSlot, from: SlotApi, to: SlotApi, now = Date.now(), cooldownMs = FAILOVER_COOLDOWN_MS, scope: CooldownScope = 'key'): void => {
    overrides.set(slot, { from, to, until: now + cooldownMs, scope });
};
export const getFailoverOverride = (slot: FailoverSlot, now = Date.now()): { from: SlotApi; to: SlotApi; scope: CooldownScope } | null => {
    const o = overrides.get(slot);
    if (!o) return null;
    if (o.until <= now) { overrides.delete(slot); return null; }
    return { from: o.from, to: o.to, scope: o.scope };
};
/**
 * 建憑據行、挑 API 時問一聲：這組要是剛掛了而且換過家，就給換到的那家。
 * 整把 Key 出事：同一把 Key 的都換；只是那個模型出事：模型也對上才換（同一家的別的模型照用）。
 */
export const applyFailoverOverride = <T extends SlotApi>(slot: FailoverSlot, api: T, now = Date.now()): T | SlotApi => {
    const o = getFailoverOverride(slot, now);
    if (!o) return api;
    const hit = o.scope === 'model' && modelKeyOf(o.from) ? sameApiModel(o.from, api) : sameApi(o.from, api);
    return hit ? o.to : api;
};

/** 同一個槽同一天只 toast 一次 */
export const shouldToastSwitch = (slot: FailoverSlot, dayKey: string): boolean => {
    if (toasted.get(slot) === dayKey) return false;
    toasted.set(slot, dayKey);
    return true;
};

/** 只給測試：清掉所有記憶體狀態 */
export const __resetFailoverState = (): void => { keyDownUntil.clear(); modelDownUntil.clear(); overrides.clear(); toasted.clear(); downStreak.clear(); };

// ── 改寫請求 ──

/** 把一條請求從 from 換到 to：URL 前綴、Authorization、body.model */
export const rewriteRequestForApi = (
    url: string,
    init: RequestInit | undefined,
    from: Pick<SlotApi, 'baseUrl'>,
    to: SlotApi,
): [string, RequestInit] => {
    const m = ENDPOINT_RE.exec(url);
    // 向量化、重排跟 embedding.ts 一樣把 ai.siliconflow.cn 換成 api.（ai. 那個不收 /embeddings）
    const toBase = m && m[3].toLowerCase() !== 'chat/completions' ? fixSiliconflowHost(to.baseUrl) : to.baseUrl;
    const nextUrl = m ? `${toBase.replace(/\/+$/, '')}${m[2]}` : url;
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
): string | undefined => presets.find(p => sameApiModel(p.config, { ...api, model }))?.name;

const errMessageOf = (err: unknown): string => String((err as { message?: string } | null | undefined)?.message || err || '').trim();
/** 逾時（safeApi 丟的 timeout、AbortSignal.timeout 的 TimeoutError）；其他丟出來的錯當成網路錯 */
export const isTimeoutError = (err: unknown): boolean =>
    (err as { name?: string } | null | undefined)?.name === 'TimeoutError' || /timeout|timed out|逾時|超時/i.test(errMessageOf(err));

/** 原來那家為什麼被換掉：HTTP 狀態、逾時或網路錯 */
export const failureReason = (status?: number, err?: unknown): string => {
    if (status) return `HTTP ${status}`;
    const message = errMessageOf(err);
    if (isTimeoutError(err)) return `逾時${message ? `（${message.slice(0, 80)}）` : ''}`;
    return `網路錯誤${message ? `（${message.slice(0, 80)}）` : ''}`;
};

/** 給調用記錄和日誌看的一句；認不出預設名字時寫網址和模型，不拿同一家的別的預設冒名 */
export const describeSwitch = (slot: FailoverSlot, from: Pick<SlotApi, 'baseUrl'> & { name?: string; model?: string }, to: ChainEntry): string =>
    `${FAILOVER_SLOT_LABEL[slot]}：${from.name || `${normalizeBase(from.baseUrl)}${from.model ? `（${from.model}）` : ''}`} → ${to.name}`;

// ── 向量化：同一個模型、同一個維度才能互相頂 ──

/** 模型名比的是最後一段（硅基流動寫 BAAI/bge-m3、Pro/BAAI/bge-m3，別家可能只寫 bge-m3：是同一個模型） */
export const embeddingModelKey = (model: string): string => {
    const parts = (model || '').trim().toLowerCase().split('/').filter(Boolean);
    return parts[parts.length - 1] || '';
};

/**
 * 這個向量化預設能不能排進鏈：回 null＝可以；不行就回一句為什麼。
 * 不同模型算出來的向量不在同一個空間，拿來跟已經存好的記憶比，召回會變成亂抓（還不會報錯）。
 */
export const embeddingPresetBlock = (
    preset: { model: string; dimensions?: number },
    current: { model: string; dimensions?: number },
): string | null => {
    const a = embeddingModelKey(preset.model);
    const b = embeddingModelKey(current.model);
    if (!a) return '沒填模型';
    if (a !== b) return `模型不同（${preset.model.trim()}，現在用的是 ${current.model.trim() || '沒填'}）`;
    const pd = Number(preset.dimensions) || 0;
    const cd = Number(current.dimensions) || 0;
    if (pd && cd && pd !== cd) return `維度不同（${pd}，現在用的是 ${cd}）`;
    return null;
};
