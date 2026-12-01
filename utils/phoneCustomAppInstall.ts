/**
 * 查手機的自訂 App 一次裝到好幾個角色（apps/CheckPhone.tsx、components/phone/PhoneAppTargetsPage.tsx）。
 *
 * 自訂 App 存在每個角色自己的 `phoneState.customApps`，原本只能一個角色一個角色裝。
 * 這裡是「把同一個 App 放進另一個角色的清單」的規矩：
 * - 認同一個 App：先比 id（從這裡裝過去的都帶同一個 id），再比名字（各自手動裝過同名的）。
 * - 對方已經有：換成這份設定，**id 留對方原本的**——那個角色已經生成的記錄是照它的 id 記的，換了 id 就找不到了。
 * - 對方沒有：加在最後，id 跟來源一樣，之後再裝一次就認得出來。
 */
import type { CharacterProfile, PhoneCustomApp } from '../types';

const sameName = (a: string, b: string) => a.trim() === b.trim() && !!a.trim();

/** 這份清單裡有沒有同一個 App */
export const findInstalledApp = (apps: readonly PhoneCustomApp[], app: Pick<PhoneCustomApp, 'id' | 'name'>): PhoneCustomApp | undefined =>
    apps.find(a => a.id === app.id) || apps.find(a => sameName(a.name, app.name));

/** 把 App 放進這份清單：有就換設定（留原本的 id），沒有就加在最後 */
export const installCustomApp = (apps: readonly PhoneCustomApp[], app: PhoneCustomApp): PhoneCustomApp[] => {
    const existing = findInstalledApp(apps, app);
    if (!existing) return [...apps, { ...app }];
    return apps.map(a => (a === existing ? { ...app, id: existing.id } : a));
};

/** 寫回角色卡用的 patch（照最新的那張卡算，別拿畫面上的舊快照） */
export const installCustomAppPatch = (char: Pick<CharacterProfile, 'phoneState'>, app: PhoneCustomApp): Pick<CharacterProfile, 'phoneState'> => ({
    phoneState: {
        records: char.phoneState?.records || [],
        ...char.phoneState,
        customApps: installCustomApp(char.phoneState?.customApps || [], app),
    },
});

export interface AppInstallTarget {
    char: CharacterProfile;
    /** 這個角色已經有同一個 App（選了會換成這份設定） */
    installed: boolean;
}

/** 可以裝到哪些角色：現在這位以外、查手機選得到的全部（小號不列，查手機本來就選不到它），標出誰已經有 */
export const appInstallTargets = (characters: readonly CharacterProfile[], currentCharId: string | undefined, app: Pick<PhoneCustomApp, 'id' | 'name'>): AppInstallTarget[] =>
    characters.filter(c => c.id !== currentCharId && !c.altOf).map(char => ({ char, installed: !!findInstalledApp(char.phoneState?.customApps || [], app) }));

/** 預設勾誰：還沒有這個 App 的全部（已經有的不勾，免得蓋掉各自改過的設定） */
export const defaultInstallSelection = (targets: readonly AppInstallTarget[]): string[] =>
    targets.filter(t => !t.installed).map(t => t.char.id);
