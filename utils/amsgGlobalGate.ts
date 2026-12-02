/**
 * 主動消息 2.0 總開關（第 2b 批，照上游 SullyOS 476db8cdb／4255d0f7e）的零依賴判定。
 * 存儲層、請求層、狀態同步、輪詢、日程／羈絆的雲端排程都直接引用這份，不引入模組環。
 *
 * 總開關關掉＝保留所有設定（Worker 地址、密鑰、各角色的 2.0），只是暫停：
 * 本機不再對 Worker 發主動消息相關的請求、即時對話退回本機生成、雲端定時觸發盡量一起停。
 * 缺省（undefined）當成開著，升級上來的人行為不變；只有明確存了 false 才算關。
 *
 * DeepL 翻譯、新聞 RSS 雖然也借這台 Worker 代抓，但它們是另外開的功能，不受總開關管。
 */

/** 總開關、後台任務變了：設置頁、聊天面板聽這個重讀 */
export const AMSG_GLOBAL_CONFIG_EVENT = 'amsg2-global-config-changed';

/** 關著時請求層統一丟的錯誤碼（不是網路故障，別算進連線異常） */
export const AMSG_GLOBAL_DISABLED_CODE = 'AMSG_GLOBAL_DISABLED';

export const isAmsg2GloballyEnabled = (config?: { enabled?: boolean } | null): boolean => config?.enabled !== false;

/** 填了 Worker 地址、總開關也開著：自動請求（同步、補收、探測、心跳）一律照這個 */
export const isAmsg2WorkerActive = (config?: { enabled?: boolean; workerUrl?: string | null } | null): boolean =>
    Boolean(config?.workerUrl?.trim()) && isAmsg2GloballyEnabled(config);

export const createAmsgGlobalDisabledError = (): Error & { code: typeof AMSG_GLOBAL_DISABLED_CODE } =>
    Object.assign(new Error('主動消息 2.0 的總開關關著，先到系統設置打開再連雲端。'), { code: AMSG_GLOBAL_DISABLED_CODE as typeof AMSG_GLOBAL_DISABLED_CODE });

export const isAmsgGlobalDisabledError = (error: unknown): boolean =>
    (error as { code?: unknown } | null)?.code === AMSG_GLOBAL_DISABLED_CODE;

// ── 同步讀得到的一份（日程 tick、羈絆對帳這些同步判斷用）：存儲層每次讀寫全局設定時順手更新 ──
const MASTER_OFF_LS_KEY = 'soren_amsg_master_off_v1';

export const mirrorMasterEnabled = (enabled: boolean): void => {
    try {
        if (enabled) localStorage.removeItem(MASTER_OFF_LS_KEY);
        else localStorage.setItem(MASTER_OFF_LS_KEY, '1');
    } catch { /* 存不了就照設定檔的非同步那份 */ }
};

/** 總開關現在是不是關著（同步讀，照最近一次讀寫全局設定時記的） */
export const isAmsgMasterPausedSync = (): boolean => {
    try { return localStorage.getItem(MASTER_OFF_LS_KEY) === '1'; } catch { return false; }
};

// ── 雲端定時觸發是誰停的：總開關關掉時停的，打開時要加回去；你自己在功能總覽停的，不替你開 ──
const MASTER_PAUSED_CRON_LS_KEY = 'soren_amsg_master_paused_cron_v1';

export const readMasterPausedCron = (): boolean => {
    try { return localStorage.getItem(MASTER_PAUSED_CRON_LS_KEY) === '1'; } catch { return false; }
};

export const writeMasterPausedCron = (paused: boolean): void => {
    try {
        if (paused) localStorage.setItem(MASTER_PAUSED_CRON_LS_KEY, '1');
        else localStorage.removeItem(MASTER_PAUSED_CRON_LS_KEY);
    } catch { /* 存不了就不自動加回，設置頁會顯示後台任務暫停中 */ }
};

export const notifyAmsgGlobalConfigChanged = (): void => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(AMSG_GLOBAL_CONFIG_EVENT));
};
