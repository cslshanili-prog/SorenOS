/**
 * 見面要不要串流（plans/date-performance.md 第 6 節）。
 *
 * 見面一則回覆常常寫上好幾千字、等好幾分鐘，沒有串流就只能盯著「Typing...」。所以見面**預設串流**，
 * 不看設置裡那個全域的流式開關（那個管的是整台手機，很多人為了相容關著）：
 * - 中轉不收 stream（還沒寫出第一個字就回 4xx，不含 401／403／429）：當場改成不串流再送一次，
 *   成功了就記住這組 API＋模型不串流，之後直接不串流。4xx 代表那一次根本沒生成，不會重複扣費
 * - 見面設定裡可以整個關掉（`date_stream_off`），關了就照舊等寫完才顯示
 */

const OFF_KEY = 'date_stream_off';
const UNSUPPORTED_KEY = 'date_stream_unsupported_v1';
const UNSUPPORTED_MAX = 40;

const read = (key: string): string | null => {
    try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key); } catch { return null; }
};
const write = (key: string, value: string | null) => {
    try {
        if (typeof localStorage === 'undefined') return;
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
    } catch { /* 存不了就算了，下次再試 */ }
};

export const dateStreamApiKey = (api: { baseUrl: string; model: string }): string =>
    `${String(api.baseUrl || '').trim().replace(/\/+$/, '')}|${String(api.model || '').trim()}`;

const unsupportedList = (): string[] => {
    try {
        const parsed = JSON.parse(read(UNSUPPORTED_KEY) || '[]');
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch {
        return [];
    }
};

/** 見面設定的「生成中邊寫邊顯示」：沒設＝開 */
export const isDateStreamEnabled = (): boolean => read(OFF_KEY) !== '1';
export const setDateStreamEnabled = (on: boolean): void => write(OFF_KEY, on ? null : '1');

/** 這一輪見面要不要串流 */
export const shouldStreamDate = (api: { baseUrl: string; model: string }): boolean =>
    isDateStreamEnabled() && !unsupportedList().includes(dateStreamApiKey(api));

/** 這組 API＋模型不收串流（改成不串流才送成）：記住，最新的放最後、最多記 40 組 */
export const markDateStreamUnsupported = (api: { baseUrl: string; model: string }): void => {
    const key = dateStreamApiKey(api);
    const next = [...unsupportedList().filter(k => k !== key), key].slice(-UNSUPPORTED_MAX);
    write(UNSUPPORTED_KEY, JSON.stringify(next));
};

/** 換了 API 或想再試一次串流：忘掉這組 */
export const forgetDateStreamUnsupported = (api?: { baseUrl: string; model: string }): void => {
    if (!api) { write(UNSUPPORTED_KEY, null); return; }
    const key = dateStreamApiKey(api);
    write(UNSUPPORTED_KEY, JSON.stringify(unsupportedList().filter(k => k !== key)));
};

/** safeFetchJson 的錯誤訊息是 `API Error 400: …` */
export const apiErrorStatus = (error: unknown): number | undefined => {
    const message = String((error as any)?.message ?? error ?? '');
    const m = message.match(/API Error (\d{3})/);
    return m ? Number(m[1]) : undefined;
};

/**
 * 串流這一次被拒、該改成不串流再送一次嗎：還沒收到任何一個字，而且是 4xx（不含 401、403、408、429）。
 * 使用者自己按停的不算。
 */
export const isStreamRejection = (error: unknown, sawOutput: boolean, aborted = false): boolean => {
    if (sawOutput || aborted) return false;
    const status = apiErrorStatus(error);
    return status !== undefined && status >= 400 && status < 500 && ![401, 403, 408, 429].includes(status);
};
