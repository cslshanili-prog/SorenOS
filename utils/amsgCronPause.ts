/**
 * 後台任務（Worker 的定時觸發）上次看到是不是暫停著。系統設置的主動消息 2.0 頁讀到 Worker 的狀態時記一筆，
 * 聊天裡的「消息排期」先照這筆標「後台已暫停」，再自己去問一次 Worker 校正。
 * 只是畫面提示用的快取，不擋任何發送。
 */
const KEY = 'soren_amsg_cron_paused_v1';

export const rememberCronPaused = (paused: boolean | null): void => {
    try {
        if (paused === null) localStorage.removeItem(KEY);
        else localStorage.setItem(KEY, paused ? '1' : '0');
    } catch { /* 存不了就下次再問 */ }
};

export const readCronPaused = (): boolean => {
    try { return localStorage.getItem(KEY) === '1'; } catch { return false; }
};
