/**
 * 私下找人交給雲端的開關（ActiveMsg2GlobalConfig.sideCloud，plans/side-messages-lively.md 第 3 批）。
 * 沒設過＝開著、有人私下找你時通知：交得出去就交（App 關著角色聊完也會想、會找人），交不出去照舊只在 App 開著時想。
 */
import type { ActiveMsg2GlobalConfig } from '../types';

export interface SideCloudSwitches { enabled: boolean; notify: boolean }

export const resolveSideCloud = (config: Pick<ActiveMsg2GlobalConfig, 'sideCloud'> | null | undefined): SideCloudSwitches => ({
    enabled: config?.sideCloud?.enabled !== false,
    notify: config?.sideCloud?.notify !== false,
});

export const patchSideCloud = (config: Pick<ActiveMsg2GlobalConfig, 'sideCloud'> | null | undefined, patch: Partial<SideCloudSwitches>): SideCloudSwitches =>
    ({ ...resolveSideCloud(config), ...patch });
