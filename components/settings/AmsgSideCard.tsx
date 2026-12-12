/**
 * 功能總覽的「私下找人」（plans/side-messages-lively.md 第 3 批）：聊完想一想、私訊的來回交給雲端，App 關著也會發生。
 * 打開＝能交就交（components/chat/sideCloud.ts）；交不出去（總開關關著、Worker 不認得、API 配不齊）照舊只在 App 開著時想。
 */
import React from 'react';
import type { ActiveMsg2GlobalConfig } from '../../types';
import { resolveSideCloud, type SideCloudSwitches } from '../../utils/sideCloudSettings';

const Toggle: React.FC<{ on: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void; small?: boolean }> = ({ on, label, disabled, onChange, small }) => (
    <button type="button" role="switch" aria-label={label} aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
        className={`relative shrink-0 rounded-full transition-colors disabled:opacity-50 ${small ? 'w-9 h-5' : 'w-11 h-6'} ${on ? 'bg-violet-500' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 left-0 rounded-full bg-white shadow transition-transform ${small ? 'w-4 h-4' : 'w-5 h-5'} ${on ? (small ? 'translate-x-4' : 'translate-x-5') : 'translate-x-0.5'}`} />
    </button>
);

const AmsgSideCard: React.FC<{
    config: Pick<ActiveMsg2GlobalConfig, 'sideCloud'>;
    disabled?: boolean;
    onChange: (patch: Partial<SideCloudSwitches>) => void;
}> = ({ config, disabled, onChange }) => {
    const s = resolveSideCloud(config);
    return (
        <section id="amsg-side" aria-label="私下找人" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <div className="font-bold text-slate-700">私下找人</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        角色回你之後過 3 分鐘，自己想一想要不要私下找你別的身份、或私訊別的角色；被私訊的那位回完也會接著想（一串最多傳 3 手）。
                        交給雲端以後 App 關著也會發生，有人私下找你時彈通知；回到 App 就看得到訊息和角色私聊的未讀。交不出去的時候照舊只在 App 開著時想。
                    </p>
                </div>
                <Toggle on={s.enabled} label="私下找人交給雲端" disabled={disabled} onChange={(next) => onChange({ enabled: next })} />
            </div>
            {s.enabled ? (
                <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3 pl-3">
                    <span className="text-[11.5px] text-slate-500">有人私下找我時通知</span>
                    <Toggle small on={s.notify} label="有人私下找你時通知" disabled={disabled} onChange={(next) => onChange({ notify: next })} />
                </div>
            ) : null}
        </section>
    );
};

export default AmsgSideCard;
