/**
 * 主動消息 2.0 總開關的開／關（第 2b 批，照上游 SullyOS 476db8cdb、4255d0f7e）。判定在零依賴的 amsgGlobalGate.ts。
 *
 * 關：先把 enabled=false 存下來（本機立刻全停），再盡量叫 Worker 摘掉定時觸發；
 *     原本開著、是這一下摘掉的才記「總開關停的」，你自己在功能總覽停的不記。
 *     雲端那一步失敗（連不上、沒配更新用的鑰匙）不擋本機關掉，回一句說明。
 * 開：總開關停過定時觸發的，先問 Worker、加回來；加不回來就維持關著並報錯，不假裝開好了。
 *     存回 enabled=true 之後，把暫停期間攢著的同步（角色快照、工具憑據、API 憑據）一起補送，順手補收一次。
 */
import type { APIConfig, CharacterProfile, GroupProfile, RealtimeConfig, UserProfile } from '../types';
import { ActiveMsgClient } from './activeMsgClient';
import { ActiveMsgStore } from './activeMsgStore';
import { catchUpMissedPushes } from './activeMsgRuntime';
import { notifyAmsgGlobalConfigChanged, readMasterPausedCron, writeMasterPausedCron } from './amsgGlobalGate';
import { flushAmsgState, resumePendingAmsgStateSync } from './amsgStateSync';
import { rememberCronPaused } from './amsgCronPause';

export interface AmsgGlobalSwitchScope {
    characters: CharacterProfile[];
    userProfile: UserProfile;
    userProfileBase?: UserProfile;
    groups: GroupProfile[];
    realtimeConfig?: RealtimeConfig;
    apiConfig?: APIConfig;
}

export interface AmsgGlobalToggleResult {
    enabled: boolean;
    /** 給人看的一句（雲端那一步怎麼了） */
    notice: string;
    /** 雲端定時觸發這一下有沒有跟著停／開 */
    cron: 'paused' | 'resumed' | 'untouched' | 'failed';
}

/** 雲端那一步最多等多久：連不上就別讓開關卡住 */
const CLOUD_STEP_TIMEOUT_MS = 10_000;

const withTimeout = <T,>(p: Promise<T>, ms = CLOUD_STEP_TIMEOUT_MS): Promise<T> =>
    Promise.race([p, new Promise<T>((_, reject) => setTimeout(() => reject(new Error('雲端一直沒回應')), ms))]);

let switching: Promise<AmsgGlobalToggleResult> | null = null;

const turnOff = async (): Promise<AmsgGlobalToggleResult> => {
    // 本機先停
    await ActiveMsgStore.saveGlobalConfig({ enabled: false });
    notifyAmsgGlobalConfigChanged();
    // 雲端：原本開著的才摘，摘成了才記「總開關停的」
    try {
        const state = await withTimeout(ActiveMsgClient.getCronTriggerState());
        if (!state?.supported || typeof state.enabled !== 'boolean') {
            return { enabled: false, cron: 'untouched', notice: state?.code === 'CF_TOKEN_MISSING'
                ? '本機已經停了。這台 Worker 沒配更新用的鑰匙，雲端排好的消息還是會照時間送來；要連雲端一起停，先到「後台管理」補鑰匙。'
                : '本機已經停了。這台 Worker 讀不到定時觸發的狀態，雲端排好的消息可能還會照時間送來。' };
        }
        if (!state.enabled) return { enabled: false, cron: 'untouched', notice: '已暫停。後台任務本來就是停的，打開總開關時不會替你打開。' };
        const result = await withTimeout(ActiveMsgClient.setCronTriggerEnabled(false));
        if (!result.ok) return { enabled: false, cron: 'failed', notice: `本機已經停了，但雲端的定時觸發沒摘掉（${result.message}），排好的消息可能還會送來。` };
        writeMasterPausedCron(true);
        rememberCronPaused(true);
        notifyAmsgGlobalConfigChanged();
        return { enabled: false, cron: 'paused', notice: '已暫停，雲端的定時觸發也一起停了。設定都留著，打開就回來。' };
    } catch (e) {
        return { enabled: false, cron: 'failed', notice: `本機已經停了，雲端這一刻連不上（${(e as Error)?.message || '沒回應'}），排好的消息可能還會送來。` };
    }
};

const turnOn = async (scope?: AmsgGlobalSwitchScope): Promise<AmsgGlobalToggleResult> => {
    let cron: AmsgGlobalToggleResult['cron'] = 'untouched';
    if (readMasterPausedCron()) {
        // 總開關停的定時觸發：先加回來，確定加回來了才算開
        const state = await withTimeout(ActiveMsgClient.getCronTriggerState()).catch(() => null);
        if (state?.supported && state.enabled === true) {
            writeMasterPausedCron(false);
        } else {
            const result = await withTimeout(ActiveMsgClient.setCronTriggerEnabled(true)).catch((e: Error) => ({ ok: false, message: e?.message || '沒回應' }) as { ok: boolean; message: string });
            if (!result.ok) throw new Error(`雲端的定時觸發沒加回來（${result.message}），總開關先維持關著。等網路正常再試一次。`);
            writeMasterPausedCron(false);
            rememberCronPaused(false);
            cron = 'resumed';
        }
    }
    await ActiveMsgStore.saveGlobalConfig({ enabled: true });
    notifyAmsgGlobalConfigChanged();
    // 暫停期間攢著的一起補送
    if (scope) {
        resumePendingAmsgStateSync({
            characters: scope.characters,
            userProfile: scope.userProfile,
            userProfileBase: scope.userProfileBase,
            groups: scope.groups,
            realtimeConfig: scope.realtimeConfig,
            apiConfig: scope.apiConfig,
        });
    }
    void flushAmsgState('global-reenable');
    void catchUpMissedPushes('manual');
    return { enabled: true, cron, notice: cron === 'resumed' ? '已打開，雲端的定時觸發也加回來了。' : '已打開。' };
};

/** 開／關總開關。連點時排隊，不會兩個方向同時跑。 */
export const setAmsg2GlobalEnabled = (next: boolean, scope?: AmsgGlobalSwitchScope): Promise<AmsgGlobalToggleResult> => {
    const run = async () => (next ? turnOn(scope) : turnOff());
    const chained = (switching || Promise.resolve(null as unknown as AmsgGlobalToggleResult)).catch(() => null).then(run);
    switching = chained;
    return chained.finally(() => { if (switching === chained) switching = null; });
};
