import { describe, expect, it } from 'vitest';
import { appInstallTargets, defaultInstallSelection, findInstalledApp, installCustomApp, installCustomAppPatch } from './phoneCustomAppInstall';

const bank = { id: 'app-1', name: '銀行', icon: '🏦', color: '#111111', prompt: '顯示存款餘額', layout: 'generic' as const };

describe('查手機：自訂 App 裝到別的角色', () => {
    it('對方沒有：加在最後，id 跟來源一樣', () => {
        const other = { id: 'app-9', name: '日記', icon: '📔', color: '#222222', prompt: 'x' };
        const next = installCustomApp([other], bank);
        expect(next).toEqual([other, bank]);
        expect(next[1]).not.toBe(bank);
    });

    it('對方有同一個 id：換成這份設定', () => {
        const old = { ...bank, prompt: '舊的指令', color: '#999999' };
        expect(installCustomApp([old], bank)).toEqual([bank]);
    });

    it('對方手動裝過同名的：換設定，但留它原本的 id（它的記錄是照那個 id 記的）', () => {
        const own = { id: 'app-own', name: ' 銀行 ', icon: '💰', color: '#333333', prompt: '自己寫的' };
        const next = installCustomApp([own], bank);
        expect(next).toHaveLength(1);
        expect(next[0]).toEqual({ ...bank, id: 'app-own' });
    });

    it('id 優先於名字：兩個都對得上時認 id 那個', () => {
        const byName = { id: 'app-x', name: '銀行', icon: 'a', color: '#000000', prompt: 'p' };
        const byId = { id: 'app-1', name: '舊名字', icon: 'b', color: '#000000', prompt: 'p' };
        expect(findInstalledApp([byName, byId], bank)).toBe(byId);
    });

    it('寫回角色卡：記錄和其他手機資料原樣留著，原本沒有手機資料也補得出來', () => {
        const records = [{ id: 'r1', type: 'app-9' }] as any;
        const patch = installCustomAppPatch({ phoneState: { records, contacts: [{ id: 'c' }] } as any }, bank);
        expect(patch.phoneState!.records).toBe(records);
        expect((patch.phoneState as any).contacts).toEqual([{ id: 'c' }]);
        expect(patch.phoneState!.customApps).toEqual([bank]);
        expect(installCustomAppPatch({}, bank).phoneState).toEqual({ records: [], customApps: [bank] });
    });

    it('可以裝到誰：現在這位和小號不列，標出誰已經有；預設只勾還沒有的', () => {
        const chars = [
            { id: 'a', name: 'A', phoneState: { records: [], customApps: [bank] } },
            { id: 'b', name: 'B' },
            { id: 'c', name: 'C', phoneState: { records: [], customApps: [{ ...bank, id: 'own' }] } },
            { id: 'd', name: 'D', phoneState: { records: [], customApps: [] } },
            { id: 'e', name: 'B 的小號', altOf: 'b' },
        ] as any;
        const targets = appInstallTargets(chars, 'a', bank);
        expect(targets.map(t => [t.char.id, t.installed])).toEqual([['b', false], ['c', true], ['d', false]]);
        expect(defaultInstallSelection(targets)).toEqual(['b', 'd']);
    });
});
