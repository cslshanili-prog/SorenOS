/**
 * 新的朋友交給雲端的開關（ActiveMsg2GlobalConfig.newFriendsCloud，plans/new-friends.md 第 4 批）。
 * 沒設過＝開著、有人來加你時通知：交得出去就交（App 關著也會來），交不出去照舊只在 App 開著時來。
 */
import type { ActiveMsg2GlobalConfig } from '../types';

export interface NewFriendsCloudSwitches { enabled: boolean; notify: boolean }

export const resolveNewFriendsCloud = (config: Pick<ActiveMsg2GlobalConfig, 'newFriendsCloud'> | null | undefined): NewFriendsCloudSwitches => ({
    enabled: config?.newFriendsCloud?.enabled !== false,
    notify: config?.newFriendsCloud?.notify !== false,
});

export const patchNewFriendsCloud = (config: Pick<ActiveMsg2GlobalConfig, 'newFriendsCloud'> | null | undefined, patch: Partial<NewFriendsCloudSwitches>): NewFriendsCloudSwitches =>
    ({ ...resolveNewFriendsCloud(config), ...patch });
