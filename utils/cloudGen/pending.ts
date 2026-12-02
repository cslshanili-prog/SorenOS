/**
 * 交給雲端、還沒回來的那幾份（localStorage）。App 被關掉再打開時靠它把「雲端生成中」接回來，
 * 結果回來時對號入座、落過地的記一筆（同一份結果可能送到兩次）。
 */
import type { CloudGenPurpose } from '../amsgCloudGenJob';

const PENDING_KEY = 'soren_cloud_gen_pending_v1';
const LANDED_KEY = 'soren_cloud_gen_landed_v1';
/** 等太久就當沒了（雲端最多跑 12 分鐘，加上補收的延遲） */
export const CLOUD_GEN_STALE_MS = 45 * 60_000;

export interface CloudGenPending {
    jobId: string;
    purpose: CloudGenPurpose;
    charId: string;
    charName: string;
    at: number;
    meta?: Record<string, unknown>;
}

const read = <T,>(key: string, fallback: T): T => {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
};
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 存不了就算了 */ } };

export const listCloudGenPending = (now = Date.now()): CloudGenPending[] =>
    Object.values(read<Record<string, CloudGenPending>>(PENDING_KEY, {})).filter(p => now - p.at < CLOUD_GEN_STALE_MS);

/** 照 jobId 找（不管等了多久：晚到的結果也要認得出是哪一份） */
export const findCloudGenPending = (jobId: string): CloudGenPending | null =>
    read<Record<string, CloudGenPending>>(PENDING_KEY, {})[jobId] || null;

export const addCloudGenPending = (p: CloudGenPending): void => {
    const all = read<Record<string, CloudGenPending>>(PENDING_KEY, {});
    // 同一個功能同一個角色只留最新那份（重按一次就是換一份）
    for (const [id, old] of Object.entries(all)) if (old.purpose === p.purpose && old.charId === p.charId) delete all[id];
    all[p.jobId] = p;
    write(PENDING_KEY, all);
};

export const takeCloudGenPending = (jobId: string): CloudGenPending | null => {
    const all = read<Record<string, CloudGenPending>>(PENDING_KEY, {});
    const hit = all[jobId] || null;
    if (hit) { delete all[jobId]; write(PENDING_KEY, all); }
    return hit;
};

export const dropCloudGenPending = (purpose: CloudGenPurpose, charId?: string): void => {
    const all = read<Record<string, CloudGenPending>>(PENDING_KEY, {});
    for (const [id, p] of Object.entries(all)) if (p.purpose === purpose && (!charId || p.charId === charId)) delete all[id];
    write(PENDING_KEY, all);
};

export const wasCloudGenLanded = (jobId: string): boolean => read<string[]>(LANDED_KEY, []).includes(jobId);
export const markCloudGenLanded = (jobId: string): void => {
    const list = read<string[]>(LANDED_KEY, []).filter(id => id !== jobId);
    list.push(jobId);
    write(LANDED_KEY, list.slice(-60));
};
