import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile } from '../types';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** localStorage 滿了：改同樣長度（或更短）的內容存得進去，變長、新增的都拋錯——跟真的手機一樣。 */
const fillLocalStorage = () => {
    const real = localStorage.setItem.bind(localStorage);
    return vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
        if (String(v).length > (localStorage.getItem(k)?.length ?? 0)) throw new Error('QuotaExceededError');
        real(k, v);
    });
};

/** iPhone 那種：setItem 當下收下、不報錯，過一下退回真正存著的那份；變短、等長的存得住 */
const rollbackLocalStorage = () => {
    const realSet = localStorage.setItem.bind(localStorage);
    const realRemove = localStorage.removeItem.bind(localStorage);
    const kept = new Map<string, string | null>();
    return vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
        if (!kept.has(k)) kept.set(k, localStorage.getItem(k));
        realSet(k, v);
        if (String(v).length <= (kept.get(k)?.length ?? 0)) { kept.set(k, v); return; }
        setTimeout(() => { const back = kept.get(k); if (back == null) realRemove(k); else realSet(k, back); }, 5);
    });
};
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));

/** 重開 App：模組重新載入，記憶體那份沒了，localStorage 和資料庫還在 */
const reopen = async () => {
    vi.resetModules();
    return import('./proactiveChat');
};

const char = (patch: Partial<CharacterProfile>): CharacterProfile => ({ id: 'c1', name: 'A', ...patch } as CharacterProfile);

describe('主動消息排程', () => {
    beforeEach(async () => {
        vi.stubGlobal('navigator', {});
        vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
        vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'log').mockImplementation(() => {});
        localStorage.clear();
        const { DB } = await import('./db');
        await DB.deleteAsset('proactive_overflow_v1').catch(() => {});
    });
    afterEach(async () => {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    });

    const savedBackup = async () => (await import('./db')).DB.getAssetRaw('proactive_overflow_v1');

    it('平常：啟動後有排程、有下一次的時刻，資料庫另外留一份', async () => {
        const { ProactiveChat } = await reopen();
        ProactiveChat.start('old', 60);
        expect(ProactiveChat.isActiveFor('old')).toBe(true);
        expect(ProactiveChat.getNextDueAt('old')).toBeGreaterThan(Date.now());
        expect(ProactiveChat.isStorageFull()).toBe(false);
        await vi.waitFor(async () => expect(JSON.parse((await savedBackup())!.proactive_schedules)).toHaveProperty('old'));
        ProactiveChat.stop('old');
        await vi.waitFor(async () => expect(JSON.parse((await savedBackup())!.proactive_schedules)).toEqual({}));
    });

    it('localStorage 滿了：新角色照樣啟動（以前直接拋錯、什麼都沒發生），舊角色不受影響', async () => {
        const { ProactiveChat } = await reopen();
        ProactiveChat.start('old', 60);
        const oldDue = ProactiveChat.getNextDueAt('old');
        fillLocalStorage();
        expect(() => ProactiveChat.start('new', 360, 720)).not.toThrow();
        expect(ProactiveChat.isActiveFor('new')).toBe(true);
        const due = ProactiveChat.getNextDueAt('new')!;
        expect(due).toBeGreaterThanOrEqual(Date.now() + 6 * HOUR - MIN);
        expect(due).toBeLessThanOrEqual(Date.now() + 12 * HOUR);
        expect(ProactiveChat.getNextDueAt('old')).toBe(oldDue);
        expect(ProactiveChat.isStorageFull()).toBe(true);
    });

    it('localStorage 滿了之後重開 App：排程和時刻從資料庫讀回來，不會重新起算', async () => {
        const first = await reopen();
        first.ProactiveChat.start('old', 60);
        fillLocalStorage();
        first.ProactiveChat.start('new', 360, 720);
        const due = first.ProactiveChat.getNextDueAt('new');
        await vi.waitFor(async () => expect(await savedBackup()).toBeTruthy());

        const second = await reopen();
        expect(second.ProactiveChat.isActiveFor('new')).toBe(false); // localStorage 裡沒有它
        await second.ProactiveChat.restore();
        expect(second.ProactiveChat.isActiveFor('new')).toBe(true);
        expect(second.ProactiveChat.getNextDueAt('new')).toBe(due);
        expect(second.ProactiveChat.isActiveFor('old')).toBe(true);
    });

    it('收下之後又退回（iPhone）：新角色照樣開著、時刻不變，舊角色不受影響，重開也還在', async () => {
        const first = await reopen();
        first.ProactiveChat.start('old', 60);
        const oldDue = first.ProactiveChat.getNextDueAt('old');
        rollbackLocalStorage();
        first.ProactiveChat.start('new', 360, 720);
        const due = first.ProactiveChat.getNextDueAt('new');
        expect(due).toBeGreaterThan(Date.now());
        await wait(30);
        expect(JSON.parse(localStorage.getItem('proactive_schedules')!)).not.toHaveProperty('new'); // 真的被退回了
        expect(first.ProactiveChat.isActiveFor('new')).toBe(true);
        expect(first.ProactiveChat.getNextDueAt('new')).toBe(due);
        expect(first.ProactiveChat.getNextDueAt('old')).toBe(oldDue);
        expect(first.ProactiveChat.isStorageFull()).toBe(true);
        await wait(30);

        const second = await reopen();
        expect(second.ProactiveChat.isActiveFor('new')).toBe(false);
        await second.ProactiveChat.restore();
        await wait(30);
        expect(second.ProactiveChat.getNextDueAt('new')).toBe(due);
        expect(second.ProactiveChat.getNextDueAt('old')).toBe(oldDue);
    });

    it('這次好好的、重開 localStorage 就少了一份：時刻從資料庫讀回來', async () => {
        const first = await reopen();
        first.ProactiveChat.start('a', 360, 720);
        const due = first.ProactiveChat.getNextDueAt('a');
        await vi.waitFor(async () => expect(await savedBackup()).toBeTruthy());
        localStorage.clear();
        const second = await reopen();
        await second.ProactiveChat.restore();
        expect(second.ProactiveChat.getNextDueAt('a')).toBe(due);
    });

    it('資料庫那份比較舊（還沒寫完就被關掉）：照 localStorage 的，不會提早再發一次', async () => {
        const first = await reopen();
        first.ProactiveChat.start('a', 60);
        await vi.waitFor(async () => expect(await savedBackup()).toBeTruthy());
        const later = Date.now() + HOUR;
        localStorage.setItem('proactive_last_fire_map', JSON.stringify({ a: later }));
        localStorage.setItem('proactive_next_due_map', JSON.stringify({ a: later + HOUR }));
        const second = await reopen();
        await second.ProactiveChat.restore();
        expect(second.ProactiveChat.getNextDueAt('a')).toBe(later + HOUR);
    });

    it('關掉了卻沒刪成：重開時角色卡也關著就拿掉，卡上開著的留著', async () => {
        const first = await reopen();
        first.ProactiveChat.start('off', 60);
        first.ProactiveChat.start('on', 60);
        const stuck = localStorage.getItem('proactive_schedules')!;
        first.ProactiveChat.stop('off');
        first.ProactiveChat.stop('on');
        await wait(30);
        localStorage.setItem('proactive_schedules', stuck);
        const second = await reopen();
        await second.ProactiveChat.restore();
        second.ProactiveChat.reconcile([{ id: 'on', intervalMinutes: 60 }]);
        expect(second.ProactiveChat.isActiveFor('off')).toBe(false);
        expect(second.ProactiveChat.isActiveFor('on')).toBe(true);
    });

    it('別的分頁改的照它的，不當成被退回', async () => {
        vi.useFakeTimers();
        try {
            const { ProactiveChat } = await reopen();
            ProactiveChat.start('a', 60);
            const before = localStorage.getItem('proactive_schedules')!;
            ProactiveChat.start('b', 60);
            await vi.advanceTimersByTimeAsync(6_000);
            localStorage.setItem('proactive_schedules', before); // 另一個分頁把 b 關了
            expect(ProactiveChat.isActiveFor('b')).toBe(false);
            expect(ProactiveChat.isStorageFull()).toBe(false);
        } finally {
            vi.useRealTimers();
        }
    });

    it('空間清出來之後：存回 localStorage，不再算存不住', async () => {
        const first = await reopen();
        const full = fillLocalStorage();
        first.ProactiveChat.start('new', 60);
        await vi.waitFor(async () => expect(await savedBackup()).toBeTruthy());
        full.mockRestore();

        const second = await reopen();
        await second.ProactiveChat.restore();
        expect(second.ProactiveChat.isStorageFull()).toBe(false);
        expect(JSON.parse(localStorage.getItem('proactive_schedules')!)).toHaveProperty('new');
    });

    it('間隔 5 分鐘：App 開著時每 5 分鐘觸發一次', async () => {
        vi.useFakeTimers();
        try {
            const { ProactiveChat } = await reopen();
            const fired: number[] = [];
            const t0 = Date.now();
            ProactiveChat.onTrigger(() => { fired.push(Math.round((Date.now() - t0) / MIN)); });
            ProactiveChat.start('a', 5);
            await vi.advanceTimersByTimeAsync(16 * MIN);
            expect(fired).toEqual([5, 10, 15]);
            ProactiveChat.stop('a');
        } finally {
            vi.useRealTimers();
        }
    });

    it('對帳：角色卡開著、沒排到的補上；已經排著的時刻不動', async () => {
        const { ProactiveChat } = await reopen();
        ProactiveChat.start('old', 60);
        const due = ProactiveChat.getNextDueAt('old');
        ProactiveChat.reconcile([{ id: 'old', intervalMinutes: 60 }, { id: 'new', intervalMinutes: 5, maxIntervalMinutes: 10 }]);
        expect(ProactiveChat.getNextDueAt('old')).toBe(due);
        expect(ProactiveChat.getSchedule('new')).toEqual({ charId: 'new', intervalMs: 5 * MIN, maxIntervalMs: 10 * MIN });
        expect(ProactiveChat.getNextDueAt('new')).toBeGreaterThan(Date.now());
    });

    it('角色卡開著的線：主線、其他線各看各的開關，不認識的卡和關著的不算', async () => {
        const { enabledProactiveLines } = await reopen();
        const config = { enabled: false, intervalMinutes: 5, maxIntervalMinutes: 30 };
        const range = { intervalMinutes: 5, maxIntervalMinutes: 30 };
        const known = { primaryPersonaKey: 'pA', knownPersonaKeys: ['pA', 'pB'] };
        expect(enabledProactiveLines([
            char({ id: 'none' }),
            char({ id: 'off', proactiveConfig: config }),
            char({ id: 'main', ...known, proactiveConfig: { ...config, enabled: true } }),
            char({ id: 'line', ...known, proactiveConfig: config, lines: { pB: { proactiveLineEnabled: true }, pC: { proactiveLineEnabled: true } } }),
        ])).toEqual([{ id: 'main', ...range }, { id: 'line~line~pB', ...range }]);
    });
});
