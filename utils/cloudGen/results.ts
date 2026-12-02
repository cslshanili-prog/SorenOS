/**
 * 雲端生成的結果回來了（utils/amsgResults.ts 照 resultKind 派過來）：用**原本的解析**落地。
 *
 * - 沒有對應的在飛記錄＝這份已經不要了（你又按了一次、或改在本機重跑），收下就丟。
 * - 對應的那個全局狀態正在顯示另一個角色的東西：先不銷帳，下次補收再來（不搶別人的位子）。
 * - 同一份結果可能送到兩次，落過地的記一筆。
 * 落地之後的「演出就緒／夢已成形」跟本機那條路一模一樣（指示條、點了深鏈進去）。
 * 交出去還沒回來的、回來了還沒看的，App 關掉再開都要接得回來：bindCloudGenPersistence 在開機時接上。
 */
import { parseCloudGenResult, type CloudGenPurpose } from '../amsgCloudGenJob';
import { findCloudGenPending, listCloudGenPending, markCloudGenLanded, takeCloudGenPending, wasCloudGenLanded, CLOUD_GEN_STALE_MS } from './pending';
import { personaSimStore } from '../personaSimStore';
import { dreamSimStore } from '../dreamSimStore';
import type { DreamScript, SimScript } from '../../types';
import { trackEvent } from '../analytics';

const READY_KEY = 'soren_cloud_gen_ready_v1';

type ReadyEntry =
    | { purpose: 'personaSim'; charId: string; charName: string; mode: 'daily' | 'event'; theme: string; script: SimScript }
    | { purpose: 'dream'; charId: string; charName: string; script: DreamScript };

const readReady = (): Partial<Record<CloudGenPurpose, ReadyEntry>> => {
    try { return JSON.parse(localStorage.getItem(READY_KEY) || '{}') || {}; } catch { return {}; }
};
const writeReady = (all: Partial<Record<CloudGenPurpose, ReadyEntry>>) => {
    try { localStorage.setItem(READY_KEY, JSON.stringify(all)); } catch { /* 存不了就只在這次開著時看得到 */ }
};
const saveReady = (entry: ReadyEntry) => { const all = readReady(); all[entry.purpose] = entry; writeReady(all); };
const clearReady = (purpose: CloudGenPurpose) => { const all = readReady(); if (all[purpose]) { delete all[purpose]; writeReady(all); } };

/** 這個全局狀態現在能不能讓給這個角色（空著，或本來就是它的） */
const slotFree = (state: { status: string; charId?: string }, charId: string): boolean =>
    state.status === 'idle' || state.charId === charId;

export async function applyCloudGenResult(payload: unknown): Promise<boolean> {
    const r = parseCloudGenResult(payload);
    if (!r) return true; // 形狀壞了，換哪個版本都讀不出來
    if (wasCloudGenLanded(r.jobId)) return true;
    const pending = findCloudGenPending(r.jobId);
    if (!pending) { markCloudGenLanded(r.jobId); return true; }

    if (r.purpose === 'personaSim') {
        if (!slotFree(personaSimStore.get(), r.charId)) return false;
        const { finishPersonaScript } = await import('../../apps/PersonaSim');
        const mode = (pending.meta?.mode === 'event' ? 'event' : 'daily') as 'daily' | 'event';
        const theme = typeof pending.meta?.theme === 'string' ? pending.meta.theme : '';
        takeCloudGenPending(r.jobId);
        markCloudGenLanded(r.jobId);
        try {
            if (r.error || !r.text) throw new Error(r.error || '雲端沒有回演出正文');
            const script = finishPersonaScript(r.text, r.finishReason);
            personaSimStore.set({ status: 'ready', mode, theme, script, charId: r.charId, charName: pending.charName, cloud: true });
            saveReady({ purpose: 'personaSim', charId: r.charId, charName: pending.charName, mode, theme, script });
            trackEvent('云端生成落地', { purpose: 'personaSim', result: 'ok' });
        } catch (e) {
            console.warn('[cloudGen] 人格模擬的結果落不了地', e);
            personaSimStore.set({ status: 'error', mode, theme, charId: r.charId, charName: pending.charName, cloud: true });
            trackEvent('云端生成落地', { purpose: 'personaSim', result: 'failed' });
        }
        return true;
    }

    if (!slotFree(dreamSimStore.get(), r.charId)) return false;
    const { finishDreamScript } = await import('../../apps/DreamTheater');
    takeCloudGenPending(r.jobId);
    markCloudGenLanded(r.jobId);
    try {
        if (r.error || !r.text) throw new Error(r.error || '雲端沒有回夢');
        const script = finishDreamScript(r.text, r.finishReason);
        dreamSimStore.set({ status: 'ready', charId: r.charId, charName: pending.charName, script, cloud: true });
        saveReady({ purpose: 'dream', charId: r.charId, charName: pending.charName, script });
        trackEvent('云端生成落地', { purpose: 'dream', result: 'ok' });
    } catch (e) {
        console.warn('[cloudGen] 夢的結果落不了地', e);
        dreamSimStore.set({ status: 'error', charId: r.charId, charName: pending.charName, cloud: true });
        trackEvent('云端生成落地', { purpose: 'dream', result: 'failed' });
    }
    return true;
}

let bound = false;
/**
 * 開機接上：還在雲端跑的顯示「雲端生成中」、回來了還沒看的顯示「就緒」；
 * 狀態回到 idle（看過了、或換成別的）就把存著的就緒那份清掉。只接一次。
 */
export function bindCloudGenPersistence(now = Date.now()): void {
    if (bound) return;
    bound = true;
    const ready = readReady();
    const pend = listCloudGenPending(now);
    const sim = ready.personaSim;
    if (sim && sim.purpose === 'personaSim' && personaSimStore.get().status === 'idle') {
        personaSimStore.set({ status: 'ready', mode: sim.mode, theme: sim.theme, script: sim.script, charId: sim.charId, charName: sim.charName, cloud: true });
    } else {
        const p = pend.find(x => x.purpose === 'personaSim');
        if (p && personaSimStore.get().status === 'idle') {
            personaSimStore.set({ status: 'loading', mode: p.meta?.mode === 'event' ? 'event' : 'daily', theme: typeof p.meta?.theme === 'string' ? p.meta.theme : '', charId: p.charId, charName: p.charName, cloud: true });
        }
    }
    const dream = ready.dream;
    if (dream && dream.purpose === 'dream' && dreamSimStore.get().status === 'idle') {
        dreamSimStore.set({ status: 'ready', charId: dream.charId, charName: dream.charName, script: dream.script, cloud: true });
    } else {
        const p = pend.find(x => x.purpose === 'dream');
        if (p && dreamSimStore.get().status === 'idle') dreamSimStore.set({ status: 'loading', charId: p.charId, charName: p.charName, cloud: true });
    }
    personaSimStore.subscribe(() => { if (personaSimStore.get().status === 'idle') clearReady('personaSim'); });
    dreamSimStore.subscribe(() => { if (dreamSimStore.get().status === 'idle') clearReady('dream'); });
    // 等太久沒回來的：指示條別一直轉
    window.setTimeout(() => {
        const left = new Set(listCloudGenPending().map(p => `${p.purpose}:${p.charId}`));
        const s = personaSimStore.get();
        if (s.status === 'loading' && s.cloud && s.charId && !left.has(`personaSim:${s.charId}`)) personaSimStore.reset();
        const d = dreamSimStore.get();
        if (d.status === 'loading' && d.cloud && !left.has(`dream:${d.charId}`)) dreamSimStore.reset();
    }, CLOUD_GEN_STALE_MS);
}
