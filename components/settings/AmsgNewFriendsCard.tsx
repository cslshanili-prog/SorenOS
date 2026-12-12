/**
 * 功能總覽的「新的朋友」（plans/new-friends.md 第 4 批）：小號和陌生人交給雲端，App 關著也會來加你。
 * 打開＝能交就交（components/chat/newFriendsCloud.ts）；交不出去（總開關關著、Worker 不認得、API 配不齊）照舊只在 App 開著時來。
 */
import React from 'react';
import type { ActiveMsg2GlobalConfig } from '../../types';
import { resolveNewFriendsCloud, type NewFriendsCloudSwitches } from '../../utils/newFriendsCloudSettings';

const Toggle: React.FC<{ on: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void; small?: boolean }> = ({ on, label, disabled, onChange, small }) => (
    <button type="button" role="switch" aria-label={label} aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
        className={`relative shrink-0 rounded-full transition-colors disabled:opacity-50 ${small ? 'w-9 h-5' : 'w-11 h-6'} ${on ? 'bg-violet-500' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 left-0 rounded-full bg-white shadow transition-transform ${small ? 'w-4 h-4' : 'w-5 h-5'} ${on ? (small ? 'translate-x-4' : 'translate-x-5') : 'translate-x-0.5'}`} />
    </button>
);

const AmsgNewFriendsCard: React.FC<{
    config: Pick<ActiveMsg2GlobalConfig, 'newFriendsCloud'>;
    disabled?: boolean;
    onChange: (patch: Partial<NewFriendsCloudSwitches>) => void;
}> = ({ config, disabled, onChange }) => {
    const s = resolveNewFriendsCloud(config);
    return (
        <section id="amsg-new-friends" aria-label="新的朋友" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <div className="font-bold text-slate-700">新的朋友</div>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">
                        每日總結寫好後，角色過一陣子才想要不要開小號、要不要用小號來加你；陌生人與配角照「新的朋友」頁的頻率自己來。
                        交給雲端以後 App 關著也會來，來的時候彈通知；回到 App 就看得到申請。交不出去的時候照舊只在 App 開著時來。
                    </p>
                </div>
                <Toggle on={s.enabled} label="新的朋友交給雲端" disabled={disabled} onChange={(next) => onChange({ enabled: next })} />
            </div>
            {s.enabled ? (
                <div className="flex items-center justify-between gap-3 border-t border-slate-100 pt-3 pl-3">
                    <span className="text-[11.5px] text-slate-500">有人來加我時通知</span>
                    <Toggle small on={s.notify} label="有人來加你時通知" disabled={disabled} onChange={(next) => onChange({ notify: next })} />
                </div>
            ) : null}
        </section>
    );
};

export default AmsgNewFriendsCard;
