/**
 * 主動消息 2.0「功能總覽」底下的角色清單（照上游 AmsgCharacterList）：每條會上雲的線一列，
 * 開沒開、排著幾條；點了開那條線的 2.0 設定（跟聊天「＋」裡那份同一個面板）。
 */
import React, { useMemo } from 'react';
import { CaretRight } from '@phosphor-icons/react';
import type { CharacterProfile, UserProfile } from '../../types';
import { getPendingTasks, isAmsg2EnabledForChar } from '../../utils/amsg2Tasks';
import { cloudCharId } from '../../utils/amsgCloudLine';
import { lineViewPersonaKey } from '../../utils/chatLine';
import { personaNameForKey } from '../../utils/userPersona';
import TokenImg from '../os/TokenImg';

const AmsgCharacterList: React.FC<{
    views: CharacterProfile[];
    userProfileBase: UserProfile;
    /** 後台任務暫停中：排著的標一下 */
    cronPaused: boolean;
    onConfigure: (cloudId: string) => void;
}> = ({ views, userProfileBase, cronPaused, onConfigure }) => {
    const now = Date.now();
    const rows = useMemo(() => views
        .map(view => ({ view, on: isAmsg2EnabledForChar(view), pending: getPendingTasks(view.activeMsg2Config, now).length }))
        .sort((a, b) => Number(b.on) - Number(a.on) || b.pending - a.pending || a.view.name.localeCompare(b.view.name, 'zh-Hant')),
    // now 只拿來數排期，跟著角色重算就夠
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [views]);
    const onCount = rows.filter(r => r.on).length;
    return (
        <section aria-label="角色" className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="flex items-baseline justify-between px-4 pt-3 pb-2">
                <h4 className="font-bold text-slate-700">角色</h4>
                <span className="text-[11px] text-slate-400">{onCount ? `${onCount} 位開著` : '還沒有人開'}</span>
            </div>
            <p className="px-4 pb-2 text-[11px] leading-relaxed text-slate-400">
                2.0 是照角色開的。點一位看 TA 的消息排期、主動頻率，或直接開關。
            </p>
            {rows.length === 0 && <p className="px-4 pb-4 text-[12px] text-slate-400">還沒有角色。</p>}
            {rows.map(({ view, on, pending }) => {
                const key = lineViewPersonaKey(view);
                return (
                    <button
                        key={cloudCharId(view)}
                        type="button"
                        onClick={() => onConfigure(cloudCharId(view))}
                        className="w-full flex items-center gap-3 border-t border-slate-100 px-4 py-2.5 text-left active:bg-slate-50"
                    >
                        {view.avatar
                            ? <TokenImg value={view.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                            : <span className="w-9 h-9 rounded-full bg-slate-100 shrink-0 grid place-items-center text-slate-400 text-sm">{view.name.slice(0, 1)}</span>}
                        <span className="min-w-0 flex-1">
                            <span className="block text-[13px] font-semibold text-slate-700 truncate">
                                {view.name}{key ? <span className="font-normal text-slate-400"> · 跟「{personaNameForKey(userProfileBase, key)}」</span> : null}
                            </span>
                            <span className="block text-[11px] text-slate-400">
                                {on ? (pending ? `排著 ${pending} 條${cronPaused ? ' · 後台已暫停' : ''}` : '開著 · 沒有排著的') : '沒開'}
                            </span>
                        </span>
                        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${on ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400'}`}>{on ? '開' : '關'}</span>
                        <CaretRight size={14} className="shrink-0 text-slate-300" />
                    </button>
                );
            })}
        </section>
    );
};

export default AmsgCharacterList;
