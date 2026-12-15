/**
 * 私下找人的「多常」（plans/side-messages-lively.md 第 10 節）：10%～100%，一格 10%。
 * 群設定、角色私聊設定、私聊設定共用。拖的時候只改畫面，放手（或鍵盤改完）才存、才記一筆埋點。
 */
import React, { useEffect, useState } from 'react';
import { sideRate, sideRateHint, SIDE_RATE_MAX, SIDE_RATE_MIN, SIDE_RATE_STEP } from '../../utils/sideRate';
import { trackEvent } from '../../utils/analytics';

export interface SideRateSliderProps {
    value: number;
    onCommit: (rate: number) => void;
    /** 埋點：在哪裡、哪一種 */
    where: '群聊' | '角色私聊' | '私聊';
    kind: '私下找你' | '私讯角色' | '全部';
    /** 一「輪」還是一「段」 */
    unit?: string;
    label?: string;
}

const SideRateSlider: React.FC<SideRateSliderProps> = ({ value, onCommit, where, kind, unit = '輪', label = '多常' }) => {
    const [draft, setDraft] = useState(() => sideRate(value, SIDE_RATE_MAX));
    useEffect(() => { setDraft(sideRate(value, SIDE_RATE_MAX)); }, [value]);
    const commit = () => {
        const next = sideRate(draft, SIDE_RATE_MAX);
        if (next === sideRate(value, SIDE_RATE_MAX)) return;
        onCommit(next);
        trackEvent('调整私下找人频率', { 场合: where, 种类: kind, 档位: String(next) });
    };
    return (
        <div className="mt-2" data-side-rate>
            <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600">{label}</span>
                <span className="text-[11px] font-bold text-violet-500 tabular-nums">{draft}%</span>
            </div>
            <input
                type="range" min={SIDE_RATE_MIN} max={SIDE_RATE_MAX} step={SIDE_RATE_STEP} value={draft}
                aria-label={label} aria-valuetext={`${draft}%`}
                onChange={e => setDraft(Number(e.target.value))}
                onPointerUp={commit} onTouchEnd={commit} onKeyUp={commit} onBlur={commit}
                className="w-full accent-violet-500"
            />
            <p className="text-[10px] leading-snug text-slate-400">{sideRateHint(draft, unit)}；真的有理由才會找，所以實際會比這個少一點。</p>
        </div>
    );
};

export default SideRateSlider;
