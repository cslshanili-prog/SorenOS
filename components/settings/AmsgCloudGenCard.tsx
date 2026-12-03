/**
 * 功能總覽的「雲端生成」：人格模擬、夢境各一個開關＋「完成時通知」（第 3 批，utils/cloudGen）。
 * 打開＝能交就交給 Worker 寫（頁面關了也寫得完）；交不出去（總開關關著、Worker 不認得、API 配不齊）照舊本機寫。
 */
import React from 'react';
import type { ActiveMsg2GlobalConfig } from '../../types';
import { CLOUD_GEN_PURPOSES, CLOUD_GEN_PURPOSE_LABEL, type CloudGenPurpose } from '../../utils/amsgCloudGenJob';
import { resolveCloudGenSwitches, type CloudGenSwitches } from '../../utils/cloudGen/settings';

const HINT: Record<CloudGenPurpose, string> = {
    personaSim: '查手機 →「人格模擬」的演出。寫一場常要一兩分鐘，交給雲端就能切走。',
    dream: '小屋 →「夢境」。做一場夢也要等一陣子，交給雲端就能關掉 App。',
};

const Toggle: React.FC<{ on: boolean; label: string; disabled?: boolean; onChange: (next: boolean) => void; small?: boolean }> = ({ on, label, disabled, onChange, small }) => (
    <button type="button" role="switch" aria-label={label} aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
        className={`relative shrink-0 rounded-full transition-colors disabled:opacity-50 ${small ? 'w-9 h-5' : 'w-11 h-6'} ${on ? 'bg-violet-500' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 left-0 rounded-full bg-white shadow transition-transform ${small ? 'w-4 h-4' : 'w-5 h-5'} ${on ? (small ? 'translate-x-4' : 'translate-x-5') : 'translate-x-0.5'}`} />
    </button>
);

const AmsgCloudGenCard: React.FC<{
    config: Pick<ActiveMsg2GlobalConfig, 'cloudGen'>;
    disabled?: boolean;
    onChange: (purpose: CloudGenPurpose, patch: Partial<CloudGenSwitches>) => void;
}> = ({ config, disabled, onChange }) => (
    <section id="amsg-cloud-gen" aria-label="雲端生成" className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
        <div>
            <div className="font-bold text-slate-700">雲端生成</div>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
                本機照原樣把請求拼好，交給你的 Worker 去寫，寫好送回來、用原本的方式打開。不是秒回，模型等待和 API 費用照常；
                變的只是在哪裡寫——切到後台、鎖屏、關掉 App 都不會中斷。交不出去的時候照舊在本機寫。
            </p>
        </div>
        {CLOUD_GEN_PURPOSES.map(purpose => {
            const s = resolveCloudGenSwitches(config, purpose);
            return (
                <div key={purpose} className="border-t border-slate-100 pt-3 space-y-2" data-cloud-gen={purpose}>
                    <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                            <div className="text-[13px] font-semibold text-slate-700">{CLOUD_GEN_PURPOSE_LABEL[purpose]}</div>
                            <div className="text-[11px] leading-relaxed text-slate-400">{HINT[purpose]}</div>
                        </div>
                        <Toggle on={s.enabled} label={`${CLOUD_GEN_PURPOSE_LABEL[purpose]}交給雲端`} disabled={disabled} onChange={(next) => onChange(purpose, { enabled: next })} />
                    </div>
                    {s.enabled ? (
                        <div className="flex items-center justify-between gap-3 pl-3">
                            <span className="text-[11.5px] text-slate-500">寫好時通知我</span>
                            <Toggle small on={s.notify} label={`${CLOUD_GEN_PURPOSE_LABEL[purpose]}完成時通知`} disabled={disabled} onChange={(next) => onChange(purpose, { notify: next })} />
                        </div>
                    ) : null}
                </div>
            );
        })}
    </section>
);

export default AmsgCloudGenCard;
