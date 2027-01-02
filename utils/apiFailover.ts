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

// ── 角色自己設的 API 掛了：先退一層（2026-12-25）──

/**
 * 網友問：角色自己設的 API 掛了，為什麼不是跳主 API、而是跳去備援一？
 * 以前攔截器只照網址＋Key 認是哪一格：角色那組跟主 API 同一家同一把 Key，就被當成「主 API」那格、照主 API 的鏈從備援一換
 * （主 API 本身是那一格「原來那家」，不在候選裡）；完全是另一家另一把 Key，哪一格都對不上，就不換、直接報錯。
 * 設定的層級明明是「角色自己的 ＞ 系統的」，掛了就該退回「沒設角色那組時本來會用的那一組」，那一組也不行再走那一格的鏈：
 *   - 對話模型（char.chatApi）→ 主 API → 主 API 的鏈
 *   - 情緒／日程 API（char.emotionConfig.api）→ 系統的情緒／日程 API（沒設就主 API）→ 那一格的鏈
 *   - 主動消息單獨 API（char.proactiveConfig／activeMsg2Config 開著的 secondaryApi）→ 系統的主動消息單獨 API；
 *     沒設就角色的對話模型 → 主 API → 主 API 的鏈
 * 跟系統哪一格的主用一模一樣（網址、Key、模型都對上）就是那一格的請求，照舊用那一格的鏈。
 */
/**
 * date：這場見面自己選的那組（2026-12-29，utils/dateStoryApi.ts）。它不是角色卡上的設定，見面送出前登記；
 * 掛了先退回這位角色私聊的對話模型，再退主 API（沒選的時候本來就是用這兩組）。
 */
export type CharApiLayer = 'chat' | 'meter' | 'amsg' | 'date';
export const CHAR_API_LAYER_LABEL: Record<CharApiLayer, string> = { chat: '對話模型', meter: '情緒／日程 API', amsg: '主動消息單獨 API', date: '這場見面用的模型' };

/** 一個角色身上自己設的那幾組（攔截器從角色卡讀出來給這裡） */
export interface CharApiOwner {
    id: string;
    name: string;
    /** 聊天設定的「對話模型」（char.chatApi） */
    chat?: Partial<SlotApi> | null;
    /** 日程／情緒的 API（char.emotionConfig.api） */
    meter?: Partial<SlotApi> | null;
    /** 主動消息的單獨 API：開著才放進來（1.0 的 proactiveConfig、2.0 的 activeMsg2Config 各一組） */
    amsg?: Array<Partial<SlotApi> | null | undefined>;
    /** 這場見面自己選的那組（跟對話模型一樣就沒有；utils/dateStoryApi.ts 的 meetingApiOf） */
    date?: Partial<SlotApi> | null;
}

/** 退一層時先試的一組 */
export interface CharFallbackStep {
    entry: ChainEntry;
    /** 給人看的：「主 API」「系統的情緒／日程 API」「林小雨自己的對話模型」 */
    label: string;
    /** 這一組是系統那一格的主用（它也不行就照那一格的規矩走：冷卻、輪班、鏈） */
    primary: boolean;
}

export interface CharApiFallback {
    charId: string;
    charName: string;
    layer: CharApiLayer;
    /** 「林小雨自己的對話模型」 */
    label: string;
    /** 照順序先試的那幾組：最後一組一定是系統那一格的主用 */
    steps: CharFallbackStep[];
    /** 最後退到的那一格 */
    slot: ChatFailoverSlot;
    /** 提示一天一次的鍵 */
    toastKey: string;
}

const filled = (api: Partial<SlotApi> | null | undefined): api is SlotApi =>
    !!api && !!(api.baseUrl || '').trim() && !!(api.model || '').trim();
const usableSlot = (api: SlotApi | null | undefined): api is SlotApi => filled(api) && !!(api.apiKey || '').trim();

/**
 * 這條請求是不是知道是哪一格（呼叫方掛的 App 名、用途）：好幾格用同一組時用來挑。
 * 情緒評估、心聲、日程、意識流、已讀不回、好感度是情緒／日程那格；主動消息是角色自己的主動消息那格。
 * 私下找人、角色私聊不看角色自己的主動消息那格（characterApi.ts 的 resolveCharacterAmsgApi），不在這裡認。
 */
export const charLayerHint = (meta?: { appName?: string; purpose?: string } | null): CharApiLayer | null => {
    const text = `${meta?.appName || ''} ${meta?.purpose || ''}`;
    // 見面的回覆與開場（評估、總結那些帶的用途另外認）
    if (/見面(回覆|開場)/.test(text)) return 'date';
    if (/情緒|心聲|日程|意識流|已讀不回|好感/.test(text)) return 'meter';
    if (/主動消息/.test(text)) return 'amsg';
    return null;
};

const layerApis = (owner: CharApiOwner, layer: CharApiLayer): SlotApi[] =>
    (layer === 'chat' ? [owner.chat] : layer === 'meter' ? [owner.meter] : layer === 'date' ? [owner.date] : owner.amsg || []).filter(filled);

/**
 * 這條掛掉的請求是不是某個角色自己設的那組、該退去哪幾組。不是（或就是系統某一格的主用）回 null，照舊認槽。
 * hint.charId：調用記錄的角色（有的話先看這位）；appName／purpose：好幾格用同一組時挑哪一格。
 */
export const charApiFallbackFor = (
    failed: ApiRef,
    owners: CharApiOwner[],
    slots: Partial<Record<FailoverSlot, SlotApi | null>>,
    presets: Array<{ name: string; config: SlotApi }>,
    hint: { charId?: string; appName?: string; purpose?: string } | null = null,
): CharApiFallback | null => {
    // 讀不出模型（請求體不是 JSON）就分不出是哪一組，照舊
    if (!failed?.baseUrl || !modelKeyOf(failed)) return null;
    const main = slots.chat;
    if (!filled(main)) return null;
    // 就是系統哪一格的主用：那一格的請求，照舊用那一格的鏈
    if (FAILOVER_SLOTS.some(s => sameApiModel(slots[s], failed))) return null;
    const ordered = hint?.charId
        ? [...owners].sort((a, b) => Number(b.id === hint.charId) - Number(a.id === hint.charId))
        : owners;
    const want = charLayerHint(hint);
    const layers: CharApiLayer[] = want
        ? [want, ...(['chat', 'date', 'amsg', 'meter'] as CharApiLayer[]).filter(l => l !== want)]
        : ['chat', 'date', 'amsg', 'meter'];
    let hit: { owner: CharApiOwner; layer: CharApiLayer } | null = null;
    for (const owner of ordered) {
        const layer = layers.find(l => layerApis(owner, l).some(a => sameApiModel(a, failed)));
        if (layer) { hit = { owner, layer }; break; }
    }
    if (!hit) return null;
    const { owner, layer } = hit;
    const entryOf = (api: SlotApi, id: string, fallbackName: string): ChainEntry => ({
        presetId: `__char-fallback:${id}`,
        name: presetNameForRequest(presets, api, api.model) || fallbackName,
        baseUrl: api.baseUrl, apiKey: api.apiKey || '', model: api.model,
    });
    const raw: CharFallbackStep[] = [];
    let slot: ChatFailoverSlot = 'chat';
    const globalOf = (s: 'meter' | 'amsg') => (usableSlot(slots[s]) ? slots[s] as SlotApi : null);
    if (layer === 'meter' && globalOf('meter')) {
        slot = 'meter';
        raw.push({ entry: entryOf(globalOf('meter')!, 'meter', '系統的情緒／日程 API'), label: '系統的情緒／日程 API', primary: true });
    } else if (layer === 'amsg' && globalOf('amsg')) {
        slot = 'amsg';
        raw.push({ entry: entryOf(globalOf('amsg')!, 'amsg', '系統的主動消息單獨 API'), label: '系統的主動消息單獨 API', primary: true });
    } else {
        // 主動消息單獨 API 沒有系統那格：下一層是角色自己的對話模型；
        // 這場見面自己選的那組：沒選的時候本來就是對話模型，先退回它
        if ((layer === 'amsg' || layer === 'date') && filled(owner.chat)) {
            raw.push({ entry: entryOf(owner.chat, `chat:${owner.id}`, `${owner.name}自己的對話模型`), label: `${owner.name}自己的對話模型`, primary: false });
        }
        raw.push({ entry: entryOf(main, 'chat', '主 API'), label: '主 API', primary: true });
    }
    // 去掉跟剛掛的那組一樣的、重複的（角色的對話模型跟主 API 同一組時只試一次）
    const steps = raw.filter((st, i) => !sameApiModel(st.entry, failed)
        && !raw.slice(i + 1).some(later => sameApiModel(later.entry, st.entry)));
    if (!steps.some(st => st.primary)) return null;
    const label = layer === 'date' ? `${owner.name}${CHAR_API_LAYER_LABEL.date}` : `${owner.name}自己的${CHAR_API_LAYER_LABEL[layer]}`;
    return { charId: owner.id, charName: owner.name, layer, label, steps, slot, toastKey: `char:${owner.id}:${layer}` };
};

/** 退一層那一句（調用記錄、日誌）：「林小雨自己的對話模型：甲 → 主 API」；接著走了那一格的鏈就再接一段 */
export const describeCharFallback = (fb: Pick<CharApiFallback, 'label'>, from: Pick<SlotApi, 'baseUrl'> & { name?: string; model?: string }, path: string[]): string =>
    `${fb.label}：${from.name || `${normalizeBase(from.baseUrl)}${from.model ? `（${from.model}）` : ''}`} → ${path.join(' → ')}`;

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
/** 哪一格（或哪位角色自己的哪一格，鍵是 `char:<id>:<layer>`）今天跳過提示了 */
const toasted = new Map<string, string>();
/**
 * 角色自己設的那組掛了、退到別組接住（2026-12-25）：雲端憑據行（角色那幾行）跟著指到接住的那家，冷卻到了就回去。
 * 不佔系統那幾格的換家記號（overrides 一格只記一筆，角色的換家不能把主 API 自己的蓋掉）。
 */
const charRedirects = new Map<string, { from: SlotApi; to: SlotApi; until: number; scope: CooldownScope }>();
const redirectKeyOf = (api: ApiRef, scope: CooldownScope): string =>
    scope === 'model' && modelKeyOf(api) ? `m|${apiModelKeyOf(api)}` : `k|${apiKeyOf(api)}`;

/** 記冷卻；不知道是哪個模型（請求體讀不出 model）就只能整把 Key 一起記 */
export const markApiDown = (api: ApiRef, now = Date.now(), cooldownMs = FAILOVER_COOLDOWN_MS, scope: CooldownScope = 'key'): void => {
    if (scope === 'model' && modelKeyOf(api)) modelDownUntil.set(apiModelKeyOf(api), now + cooldownMs);
    else keyDownUntil.set(apiKeyOf(api), now + cooldownMs);
};
/** 打通了：這把 Key 沒壞，這個模型也活著（連著掛的次數也從頭算） */
export const markApiUp = (api: ApiRef): void => {
    keyDownUntil.delete(apiKeyOf(api));
    charRedirects.delete(redirectKeyOf(api, 'key'));
    if (modelKeyOf(api)) charRedirects.delete(redirectKeyOf(api, 'model'));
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
    // 輪班中：一直給值班的那家（不照冷卻到期）
    const onDuty = stayTargetFor(slot, api);
    if (onDuty) return onDuty;
    const o = getFailoverOverride(slot, now);
    if (o) {
        const hit = o.scope === 'model' && modelKeyOf(o.from) ? sameApiModel(o.from, api) : sameApi(o.from, api);
        if (hit) return o.to;
    }
    // 角色自己設的那組剛掛、退到別組接住了（不看是哪一格：角色那幾行憑據帶的槽只是猜的）
    return charRedirectFor(api, now) || api;
};

/** 角色自己設的那組掛了、這次由 to 接住：冷卻期內雲端那幾行也照 to（scope 跟角色那組的冷卻範圍一樣） */
export const setCharApiRedirect = (from: SlotApi, to: SlotApi, now = Date.now(), cooldownMs = FAILOVER_COOLDOWN_MS, scope: CooldownScope = 'key'): void => {
    charRedirects.set(redirectKeyOf(from, scope), { from, to, until: now + cooldownMs, scope });
};
/** 這組現在被退到哪一家（沒有回 null）：只是那個模型出事時，模型也要對上 */
export const charRedirectFor = (api: ApiRef, now = Date.now()): SlotApi | null => {
    for (const [key, r] of charRedirects) {
        if (r.until <= now) { charRedirects.delete(key); continue; }
        const hit = r.scope === 'model' && modelKeyOf(r.from) ? sameApiModel(r.from, api) : sameApi(r.from, api);
        if (hit) return r.to;
    }
    return null;
};

/** 同一個槽同一天只 toast 一次（角色自己的那格照 `char:<id>:<layer>` 另算） */
export const shouldToastSwitch = (slot: FailoverSlot | string, dayKey: string): boolean => {
    if (toasted.get(slot) === dayKey) return false;
    toasted.set(slot, dayKey);
    return true;
};

// ── 輪班（2026-12-20，Liora）──

/**
 * 每條鏈換過去之後怎麼辦（apiConfig.failoverModes、記憶宮殿設定的 embeddingChainMode／rerankChainMode）：
 *   - `return`（預設、沒設也是）：排順序——永遠用排最前面、還活著的那家。原來那家冷卻到了就回去試它，還是不行再換，冷卻越拉越長。
 *     適合備援比較差、只是先頂著的（原來那家是好模型、備援是小模型）。
 *   - `stay`（輪班）：換到誰就一直用誰，用到它也掛了才往鏈的下一家；鏈最後一家也不行才回原來那家，原來那家也不行再從鏈頭找。
 *     不會每隔幾分鐘回去試原來那家。適合備援跟原來那家差不多（同一個模型、不同中轉站）。
 * 「現在誰值班」照（槽、原來那組）各記一筆——同一把 Key 底下不同模型各自出事時各輪各的，不會互相蓋掉；
 * 存在 localStorage（重開 App 照樣接著用值班的那家），只存指紋和預設 id，不存 Key。
 */
export type FailoverMode = 'return' | 'stay';
export const failoverModeOf = (v: unknown): FailoverMode => v === 'stay' ? 'stay' : 'return';

/** 網址＋Key 的指紋（兩個 32 位雜湊拼起來）：只拿來認「是不是同一組」，存起來也不洩漏 Key */
export const apiFingerprint = (api: Pick<SlotApi, 'baseUrl' | 'apiKey'>): string => {
    const s = apiKeyOf(api);
    let a = 0x811c9dc5, b = 0x01000193 ^ s.length;
    for (let i = 0; i < s.length; i++) {
        const c = s.charCodeAt(i);
        a = Math.imul(a ^ c, 0x01000193);
        b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 13);
    }
    return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}`;
};

interface StayRecord {
    slot: FailoverSlot;
    /** 原來那家（被頂替的那組）：網址＋Key 的指紋、模型；scope＝它當初冷卻的範圍（整把 Key 出事就同一把 Key 的模型都交給值班的） */
    fromFp: string;
    fromModel: string;
    scope: CooldownScope;
    /** 現在值班的：鏈裡哪個預設（Key 照預設現在的，存的只是指認） */
    toPresetId: string;
    toName: string;
    toModel: string;
    since: number;
}
/** 給畫面看的值班資訊 */
export type FailoverStayInfo = Readonly<StayRecord>;

const STAY_STORAGE_KEY = 'soren_failover_stay_v1';
const stays = new Map<string, StayRecord>();
/** 這次開 App 以來確定過的兩邊（帶 Key，只在記憶體）：雲端憑據行要指的那家、「換回原來那家」要清的冷卻 */
const stayLive = new Map<string, { from: SlotApi; to: SlotApi }>();
let staysLoaded = false;

const stayKeyOf = (slot: FailoverSlot, fromFp: string, fromModel: string, scope: CooldownScope): string =>
    `${slot}|${fromFp}|${scope === 'model' && fromModel ? fromModel : '*'}`;
const recordKey = (r: StayRecord): string => stayKeyOf(r.slot, r.fromFp, r.fromModel, r.scope);

const storageOf = (): Storage | null => {
    try { return typeof localStorage !== 'undefined' ? localStorage : null; } catch { return null; }
};
const loadStays = (): void => {
    if (staysLoaded) return;
    staysLoaded = true;
    const store = storageOf();
    if (!store) return;
    try {
        const raw = JSON.parse(store.getItem(STAY_STORAGE_KEY) || '[]');
        if (!Array.isArray(raw)) return;
        for (const r of raw as Array<Partial<StayRecord>>) {
            if (!r || !FAILOVER_SLOTS.includes(r.slot as FailoverSlot) || typeof r.fromFp !== 'string' || !r.fromFp || typeof r.toPresetId !== 'string' || !r.toPresetId) continue;
            const rec: StayRecord = {
                slot: r.slot as FailoverSlot, fromFp: r.fromFp, fromModel: typeof r.fromModel === 'string' ? r.fromModel : '', scope: r.scope === 'model' ? 'model' : 'key',
                toPresetId: r.toPresetId, toName: typeof r.toName === 'string' ? r.toName : '', toModel: typeof r.toModel === 'string' ? r.toModel : '',
                since: Number(r.since) || Date.now(),
            };
            stays.set(recordKey(rec), rec);
        }
    } catch { /* 壞掉的就當沒有 */ }
};
const saveStays = (): void => {
    const store = storageOf();
    if (!store) return;
    try {
        if (stays.size === 0) store.removeItem(STAY_STORAGE_KEY);
        else store.setItem(STAY_STORAGE_KEY, JSON.stringify([...stays.values()]));
    } catch { /* 存不了就只在這次開 App 有效 */ }
};

/** 這筆輪班管不管這條請求：網址＋Key 對上；原來那家只是那個模型出事的，模型也要對上 */
const stayCovers = (r: StayRecord, api: ApiRef): boolean =>
    apiFingerprint(api) === r.fromFp && (r.scope !== 'model' || !r.fromModel || modelKeyOf(api) === r.fromModel);
/** 一字不差同一組（雲端憑據行要指的那家換沒換，模型連 -thinking 都要一樣） */
const sameSlotApi = (a: SlotApi, b: SlotApi): boolean => a.baseUrl === b.baseUrl && a.apiKey === b.apiKey && a.model === b.model;

/**
 * 角色自己設的那組不輪班（2026-12-25：掛了先退一層，好了就回去用角色自己的）。以前它跟主 API 同家同 Key 時被當成主 API 那格，
 * 輪班模式下會從它記一筆「換到誰就一直用誰」，之後永遠不回去試它——那幾筆清掉。
 * 那一格自己的主用也被同一筆管著（同一把 Key 一起掛、主 API 本來就在輪班）就留著。回清掉的是哪幾格。
 */
export const clearCharApiStays = (api: ApiRef, slots: Partial<Record<FailoverSlot, SlotApi | null>>): FailoverSlot[] => {
    loadStays();
    const cleared: FailoverSlot[] = [];
    for (const [key, r] of [...stays.entries()]) {
        if (!stayCovers(r, api)) continue;
        const primary = slots[r.slot];
        if (primary && stayCovers(r, primary)) continue;
        stays.delete(key);
        stayLive.delete(key);
        if (!cleared.includes(r.slot)) cleared.push(r.slot);
    }
    if (cleared.length) saveStays();
    return cleared;
};

/** 這個槽現在有哪幾筆輪班（通常一筆；沒在輪班回空陣列），照開始時間排 */
export const getFailoverStays = (slot: FailoverSlot): FailoverStayInfo[] => {
    loadStays();
    return [...stays.values()].filter(r => r.slot === slot).sort((a, b) => a.since - b.since);
};
/** 這條請求的那組現在被哪個槽的輪班頂替著（攔截器先問這個，有就不先打它） */
export const hasFailoverStayFor = (api: ApiRef): boolean => {
    loadStays();
    for (const r of stays.values()) if (stayCovers(r, api)) return true;
    return false;
};
/** 這個槽管這條請求的那筆輪班（模型對上的優先於整把 Key 的） */
export const failoverStayFor = (slot: FailoverSlot, api: ApiRef): FailoverStayInfo | null => {
    const hits = getFailoverStays(slot).filter(r => stayCovers(r, api));
    return hits.find(r => r.scope === 'model') || hits[0] || null;
};
/** 雲端憑據行用：這組被輪班頂替時給值班的那家（這次開 App 還沒補齊 Key 就照原樣） */
export const stayTargetFor = (slot: FailoverSlot, api: ApiRef): SlotApi | null => {
    const r = failoverStayFor(slot, api);
    return r ? stayLive.get(recordKey(r))?.to || null : null;
};
/**
 * 換人值班（或第一次換過去）：同一個預設接著值班就不改開始時間；雲端憑據行（applyFailoverOverride）一直指著它，直到換人或換回原來那家。
 * 回 true＝雲端憑據行要指的那家變了（換人、第一次換、重開 App 後第一次補齊）。
 */
export const setFailoverStay = (slot: FailoverSlot, from: ApiRef, to: ChainEntry, scope: CooldownScope, now = Date.now()): boolean => {
    loadStays();
    const fromFp = apiFingerprint(from);
    const fromModel = modelKeyOf(from);
    const key = stayKeyOf(slot, fromFp, fromModel, scope);
    const prev = stays.get(key);
    const same = !!prev && prev.toPresetId === to.presetId;
    stays.set(key, { slot, fromFp, fromModel, scope, toPresetId: to.presetId, toName: to.name, toModel: to.model, since: same && prev ? prev.since : now });
    const live = { from: { baseUrl: from.baseUrl, apiKey: from.apiKey, model: from.model || '' }, to: { baseUrl: to.baseUrl, apiKey: to.apiKey, model: to.model } };
    const old = stayLive.get(key);
    stayLive.set(key, live);
    if (!same || prev?.toName !== to.name || prev?.toModel !== to.model) saveStays();
    return !same || !old || !sameSlotApi(old.to, live.to);
};
/**
 * 不輪了。只給 api：只清管這條請求的那筆（鏈的後半段都不行、要回原來那家）；不給：這個槽全部清掉（切回「回去」、用戶按「換回原來那家」）。
 * resetOrigin：連原來那家的冷卻也清掉，下一條請求就先打它（用戶按的才這樣）。回 true＝有清到。
 */
export const clearFailoverStay = (slot: FailoverSlot, opts: { api?: ApiRef; resetOrigin?: boolean } = {}): boolean => {
    loadStays();
    const targets = opts.api ? (() => { const r = failoverStayFor(slot, opts.api); return r ? [r] : []; })() : getFailoverStays(slot);
    for (const r of targets) {
        const key = recordKey(r);
        stays.delete(key);
        const live = stayLive.get(key);
        stayLive.delete(key);
        if (opts.resetOrigin && live) markApiUp(live.from);
    }
    if (targets.length) saveStays();
    return targets.length > 0;
};

/**
 * 輪班中這條請求照什麼順序試：值班的那家起，照鏈往後（跳過冷卻中的、跟原來那家同一組的）。
 * 值班的那家不在鏈裡了回 null（輪班作廢）；回空陣列＝鏈的後半段都不行，該回原來那家了。
 */
export const stayCandidates = (chain: ChainEntry[], toPresetId: string, failed: ApiRef, now = Date.now()): ChainEntry[] | null => {
    const i = chain.findIndex(e => e.presetId === toPresetId);
    if (i < 0) return null;
    return chain.slice(i).filter(e => e.baseUrl.trim() && e.apiKey.trim() && e.model.trim()
        && !(modelKeyOf(failed) ? sameApiModel(e, failed) : sameApi(e, failed))
        && !isApiDown(e, now));
};

/**
 * 設定或預設改了之後對一次帳：槽改回「回去」、值班的預設從鏈裡拿掉了，輪班就作廢；值班的預設改了 Key、網址、模型，雲端憑據行跟著換。
 * 回 true＝雲端憑據行要指的那家有變（呼叫方要同步雲端憑據）。
 * 重開 App 從 localStorage 讀回來的只有指認：原來那組的 Key 要等這次開 App 第一條請求來了才補齊，在那之前雲端照原來那家。
 */
export const reconcileFailoverStays = (
    chains: Partial<Record<FailoverSlot, ChainEntry[]>>,
    modes: Partial<Record<FailoverSlot, FailoverMode>>,
): boolean => {
    loadStays();
    let changed = false;
    let dirty = false;
    for (const [key, r] of [...stays.entries()]) {
        const entry = modes[r.slot] === 'stay' ? (chains[r.slot] || []).find(e => e.presetId === r.toPresetId) : undefined;
        if (!entry) {
            stays.delete(key);
            if (stayLive.delete(key)) changed = true;
            dirty = true;
            continue;
        }
        const live = stayLive.get(key);
        const to: SlotApi = { baseUrl: entry.baseUrl, apiKey: entry.apiKey, model: entry.model };
        if (live && !sameSlotApi(live.to, to)) { stayLive.set(key, { from: live.from, to }); changed = true; }
        if (entry.name !== r.toName || entry.model !== r.toModel) { stays.set(key, { ...r, toName: entry.name, toModel: entry.model }); dirty = true; }
    }
    if (dirty) saveStays();
    return changed;
};

/** 這組現在因為什麼在冷卻：整把 Key、只是這個模型，或沒在冷卻 */
export const downScopeOf = (api: ApiRef, now = Date.now()): CooldownScope | null =>
    (keyDownUntil.get(apiKeyOf(api)) || 0) > now ? 'key'
        : modelKeyOf(api) && (modelDownUntil.get(apiModelKeyOf(api)) || 0) > now ? 'model' : null;

/** 對話那幾格的鏈：預設 id 照順序換成 ChainEntry（指不到的跳過） */
export const chainFromPresetIds = (
    ids: string[] | undefined,
    presets: Array<{ id: string; name: string; config: SlotApi }>,
): ChainEntry[] =>
    (ids || []).map(id => presets.find(p => p.id === id))
        .filter((p): p is NonNullable<typeof p> => !!p)
        .map(p => ({ presetId: p.id, name: p.name, baseUrl: p.config.baseUrl, apiKey: p.config.apiKey, model: p.config.model }));

/** 只給測試：清掉所有記憶體狀態（keepStorage＝模擬重開 App：記憶體清掉、localStorage 留著） */
export const __resetFailoverState = (opts: { keepStorage?: boolean } = {}): void => {
    keyDownUntil.clear(); modelDownUntil.clear(); overrides.clear(); toasted.clear(); downStreak.clear(); charRedirects.clear();
    stays.clear(); stayLive.clear(); staysLoaded = false;
    if (!opts.keepStorage) { try { storageOf()?.removeItem(STAY_STORAGE_KEY); } catch { /* 沒有就算了 */ } }
};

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
