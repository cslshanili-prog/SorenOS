/**
 * 主動消息 2.0 總開關（第 2b 批）：系統設置的入口卡片和功能總覽最上面各一個，同一份元件。
 * 開關的實際動作在 utils/amsgGlobalSwitch.ts；這裡只管讀狀態、關之前確認、跳提示。
 */
import React, { useCallback, useEffect, useState } from 'react';
import ConfirmDialog from '../os/ConfirmDialog';
import { useOS } from '../../context/OSContext';
import { ActiveMsgStore } from '../../utils/activeMsgStore';
import { AMSG_GLOBAL_CONFIG_EVENT, isAmsg2GloballyEnabled } from '../../utils/amsgGlobalGate';
import { setAmsg2GlobalEnabled } from '../../utils/amsgGlobalSwitch';
import { trackEvent } from '../../utils/analytics';

type Toast = (message: string, type?: 'success' | 'error' | 'info') => void;

/** 讀總開關的狀態（跟著 AMSG_GLOBAL_CONFIG_EVENT 刷新）；connected＝填過 Worker 地址又連過 */
export const useAmsgMasterState = (): { enabled: boolean; connected: boolean; loaded: boolean } => {
    const [state, setState] = useState({ enabled: true, connected: false, loaded: false });
    useEffect(() => {
        let live = true;
        const read = () => {
            void ActiveMsgStore.getGlobalConfig().then((c) => {
                if (live) setState({ enabled: isAmsg2GloballyEnabled(c), connected: Boolean(c.workerUrl?.trim() && c.initializedAt), loaded: true });
            }).catch(() => { /* 讀不到就維持原樣 */ });
        };
        read();
        window.addEventListener(AMSG_GLOBAL_CONFIG_EVENT, read);
        return () => { live = false; window.removeEventListener(AMSG_GLOBAL_CONFIG_EVENT, read); };
    }, []);
    return state;
};

const AmsgMasterSwitch: React.FC<{ addToast: Toast; compact?: boolean; id?: string }> = ({ addToast, compact, id }) => {
    const { characters, userProfile, userProfileBase, groups, realtimeConfig, apiConfig } = useOS();
    const { enabled, connected, loaded } = useAmsgMasterState();
    const [busy, setBusy] = useState(false);
    const [confirmOff, setConfirmOff] = useState(false);

    const apply = useCallback(async (next: boolean) => {
        setConfirmOff(false);
        setBusy(true);
        try {
            const result = await setAmsg2GlobalEnabled(next, { characters, userProfile, userProfileBase, groups, realtimeConfig, apiConfig });
            addToast(result.notice, result.cron === 'failed' || (result.cron === 'untouched' && !next && /還是會|可能/.test(result.notice)) ? 'info' : 'success');
            trackEvent('切换主动消息总开关', { action: next ? '开' : '关', cron: result.cron });
        } catch (e) {
            addToast((e as Error)?.message || '沒切成，等一下再試。', 'error');
            trackEvent('切换主动消息总开关', { action: next ? '开' : '关', cron: 'failed' });
        } finally {
            setBusy(false);
        }
    }, [characters, userProfile, userProfileBase, groups, realtimeConfig, apiConfig, addToast]);

    if (!loaded || !connected) return null;
    return (
        <>
            <div id={id} className={`flex items-center justify-between gap-3 ${compact ? '' : `rounded-2xl border p-4 ${enabled ? 'bg-white border-slate-200' : 'bg-slate-100 border-slate-300'}`}`}>
                <div className="min-w-0">
                    <div className={`font-bold ${compact ? 'text-[13px] text-slate-700' : 'text-slate-800'}`}>主動消息 2.0 總開關</div>
                    <div className={`mt-0.5 text-[11px] leading-relaxed ${enabled ? 'text-slate-400' : 'text-amber-700'}`}>
                        {busy ? '切換中…' : enabled ? '關掉就是暫停：設定都留著，打開就回來。' : '暫停中：角色不會主動找你，聊天和日程都在本機生成。'}
                    </div>
                </div>
                <button
                    type="button"
                    role="switch"
                    aria-label="主動消息 2.0 總開關"
                    aria-checked={enabled}
                    disabled={busy}
                    onClick={() => (enabled ? setConfirmOff(true) : void apply(true))}
                    className={`relative shrink-0 w-11 h-6 rounded-full transition-colors disabled:opacity-50 ${enabled ? 'bg-violet-500' : 'bg-slate-300'}`}
                >
                    <span className={`absolute top-0.5 left-0 w-5 h-5 rounded-full bg-white shadow transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
                </button>
            </div>
            <ConfirmDialog
                isOpen={confirmOff}
                title="暫停主動消息 2.0"
                message="暫停後：角色不會主動找你、即時對話和日程都改在本機生成、雲端的定時觸發也會盡量一起停。Worker 地址、密鑰和每個角色的設定都留著，打開總開關就回來。"
                confirmText="暫停"
                variant="warning"
                onConfirm={() => void apply(false)}
                onCancel={() => setConfirmOff(false)}
            />
        </>
    );
};

export default AmsgMasterSwitch;
