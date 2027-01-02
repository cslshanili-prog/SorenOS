/** 彼方、家園的排程在小設定區存不住時（滿了、iPhone 收下又退回）照樣算數，重開 App 從資料庫對回來 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const HOUR = 3_600_000;
const quota = () => {
    const real = localStorage.setItem.bind(localStorage);
    return vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
        if (String(v).length > (localStorage.getItem(k)?.length ?? 0)) throw new Error('QuotaExceededError');
        real(k, v);
    });
};
const rollback = () => {
    const realSet = localStorage.setItem.bind(localStorage);
    const realRemove = localStorage.removeItem.bind(localStorage);
    const kept = new Map<string, string | null>();
    return vi.spyOn(localStorage, 'setItem').mockImplementation((k: string, v: string) => {
        if (!kept.has(k)) kept.set(k, localStorage.getItem(k));
        realSet(k, v);
        setTimeout(() => { const back = kept.get(k); if (back == null) realRemove(k); else realSet(k, back); }, 5);
    });
};
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
const openVr = async () => { vi.resetModules(); return (await import('./vrWorld/scheduler')).VRScheduler; };
const openWorld = async () => { vi.resetModules(); return (await import('./worldHome/scheduler')).WorldScheduler; };
const saved = async (id: string) => (await import('./db')).DB.getAssetRaw(id);

beforeEach(async () => {
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, removeEventListener: () => {} });
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => true });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'log').mockImplementation(() => {});
    localStorage.clear();
    const { DB } = await import('./db');
    await DB.deleteAsset('vr_schedule_backup_v1');
    await DB.deleteAsset('world_tick_backup_v1');
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('彼方的自主登入', () => {
    it.each([['滿了', quota], ['收下又退回', rollback]])('%s：照樣排得起來，重開後上次的時刻還在，不會每次從頭算', async (_name, broken) => {
        broken();
        const first = await openVr();
        expect(() => first.start('a', 60)).not.toThrow();
        await wait(30);
        expect(first.isActiveFor('a')).toBe(true);
        const fire = first.getTables().lastFire.a;
        await vi.waitFor(async () => expect(JSON.parse((await saved('vr_schedule_backup_v1'))!.vr_last_fire).a).toBe(fire));

        expect(localStorage.getItem('vr_last_fire')).toBeNull();
        const second = await openVr();
        await second.restore();
        second.reconcile([{ charId: 'a', intervalMinutes: 60 }]);
        expect(second.getTables().lastFire.a).toBe(fire);
    });

    it('重開時已經過了間隔：對回來之後馬上補登入一次', async () => {
        quota();
        const { DB } = await import('./db');
        await DB.saveAssetRaw('vr_schedule_backup_v1', {
            vr_schedules: JSON.stringify({ a: { charId: 'a', intervalMs: HOUR } }),
            vr_last_fire: JSON.stringify({ a: Date.now() - 2 * HOUR }),
            vr_fail_streak: '{}',
        });
        const vr = await openVr();
        await vr.restore();
        const fired: string[] = [];
        vr.onTrigger(id => { fired.push(id); });
        vr.reconcile([{ charId: 'a', intervalMinutes: 60 }]);
        expect(fired).toEqual(['a']);
    });

    it('關掉的角色不會被資料庫那份帶回來；localStorage 比較新時照它的', async () => {
        const { DB } = await import('./db');
        await DB.saveAssetRaw('vr_schedule_backup_v1', {
            vr_schedules: JSON.stringify({ off: { charId: 'off', intervalMs: HOUR }, on: { charId: 'on', intervalMs: HOUR } }),
            vr_last_fire: JSON.stringify({ off: 1000, on: 1000 }),
            vr_fail_streak: '{}',
        });
        const now = Date.now();
        localStorage.setItem('vr_schedules', JSON.stringify({ on: { charId: 'on', intervalMs: HOUR } }));
        localStorage.setItem('vr_last_fire', JSON.stringify({ on: now }));
        const vr = await openVr();
        await vr.restore();
        vr.reconcile([{ charId: 'on', intervalMinutes: 60 }]);
        expect(vr.isActiveFor('off')).toBe(false);
        expect(vr.getTables().lastFire).toEqual({ on: now });
    });
});

describe('家園的每日演繹', () => {
    it('「今天演過」存不進去：同一段不會每分鐘重演，重開也記得', async () => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        try {
            vi.setSystemTime(new Date(2026, 5, 11, 8, 0));
            quota();
            const first = await openWorld();
            const fired: string[] = [];
            first.onTrigger(id => { fired.push(id); });
            expect(() => first.reconcile([{ worldId: 'w', slots: ['morning'] }])).not.toThrow();
            vi.setSystemTime(new Date(2026, 5, 11, 9, 30));
            vi.advanceTimersByTime(5 * 61_000);
            expect(fired).toEqual(['w']);
            await vi.waitFor(async () => expect(JSON.parse((await saved('world_tick_backup_v1'))!.world_tick_fired).w.fired).toEqual(['morning']));

            const second = await openWorld();
            await second.restore();
            second.onTrigger(id => { fired.push(`again:${id}`); });
            second.reconcile([{ worldId: 'w', slots: ['morning'] }]);
            vi.advanceTimersByTime(5 * 61_000);
            expect(fired).toEqual(['w']);
            second.reconcile([]);
        } finally {
            vi.useRealTimers();
        }
    });

    it('同一天兩邊都有：演過的合起來算；資料庫那份是昨天的就照今天的', async () => {
        const { DB } = await import('./db');
        await DB.saveAssetRaw('world_tick_backup_v1', {
            world_tick_slots: JSON.stringify({ a: { slots: ['morning'] }, b: { slots: ['morning'] } }),
            world_tick_fired: JSON.stringify({ a: { date: '2026-06-11', fired: ['noon'] }, b: { date: '2026-06-10', fired: ['evening'] } }),
        });
        localStorage.setItem('world_tick_fired', JSON.stringify({ a: { date: '2026-06-11', fired: ['morning'] }, b: { date: '2026-06-11', fired: [] } }));
        const world = await openWorld();
        await world.restore();
        expect(JSON.parse(localStorage.getItem('world_tick_fired')!)).toEqual({ a: { date: '2026-06-11', fired: ['morning', 'noon'] }, b: { date: '2026-06-11', fired: [] } });
    });
});
