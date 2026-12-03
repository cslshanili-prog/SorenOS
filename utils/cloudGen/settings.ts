/**
 * 雲端生成每個功能的開關（ActiveMsg2GlobalConfig.cloudGen）。沒設過＝開著、完成時通知：
 * 交得出去就交（頁面關了也能跑完），交不出去照舊本機跑，對沒裝 2.0 的人完全沒差。
 */
import type { ActiveMsg2GlobalConfig } from '../../types';
import type { CloudGenPurpose } from '../amsgCloudGenJob';

export interface CloudGenSwitches { enabled: boolean; notify: boolean }

export const resolveCloudGenSwitches = (config: Pick<ActiveMsg2GlobalConfig, 'cloudGen'> | null | undefined, purpose: CloudGenPurpose): CloudGenSwitches => {
    const own = config?.cloudGen?.[purpose];
    return { enabled: own?.enabled !== false, notify: own?.notify !== false };
};

export const patchCloudGenSwitches = (
    config: Pick<ActiveMsg2GlobalConfig, 'cloudGen'> | null | undefined,
    purpose: CloudGenPurpose,
    patch: Partial<CloudGenSwitches>,
): NonNullable<ActiveMsg2GlobalConfig['cloudGen']> => ({
    ...(config?.cloudGen || {}),
    [purpose]: { ...resolveCloudGenSwitches(config, purpose), ...patch },
});
