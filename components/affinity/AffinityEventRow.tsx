/** 一筆好感度事件（頭像卡「最近」和全螢幕紀錄頁共用）：事實、場景、哪幾維怎麼動、實際變化、被擋住的那條、撤回 */
import React, { useState } from 'react';
import { ArrowCounterClockwise } from '@phosphor-icons/react';
import type { AffinityEvent } from '../../types';
import { capCutText, dimChangesText, eventTitle, legacyText, limitedText, manualText, SCENE_LABEL, signed, stageLabel, tagLabel } from '../../utils/affinity/view';
import { undoAffinityEvent } from '../../utils/affinity/store';
import { retreatEventLabel } from '../../utils/affinity/attachment';
import { formatRelativeAge } from '../../utils/groupChat/relativeTime';
import { trackEvent } from '../../utils/analytics';

const WHY_GONE: Record<NonNullable<AffinityEvent['deletedWhy']>, string> = { undo: '撤回了', message: '訊息刪了', regenerate: '重新生成了' };

/** readonly：起點以前的紀錄（不算分，撤回沒意義），不給撤回鍵 */
export const AffinityEventRow: React.FC<{ ev: AffinityEvent; now?: number; from: 'card' | 'page'; readonly?: boolean }> = ({ ev, now = Date.now(), from, readonly }) => {
    const [busy, setBusy] = useState(false);
    const gone = !!ev.deletedAt;
    const dims = dimChangesText(ev);
    const manual = ev.kind === 'manual' ? manualText(ev) : '';
    const capCut = capCutText(ev);
    // 手動改階段那筆上面已經寫了「階段改成…」，不再多一行「升到」（調低的更不能寫成升到）
    const stageUp = ev.kind === 'manual' ? undefined : ev.stageTo;
    const limited = limitedText(ev);
    const legacy = legacyText(ev);
    const retreat = retreatEventLabel(ev);
    const misread = ev.kind === 'fact' && ev.tag === 'misread' && !!ev.applied?.length;
    const undo = async () => {
        if (busy) return;
        setBusy(true);
        try {
            await undoAffinityEvent(ev.recordId, ev.id);
            trackEvent('撤回好感度事件', { 来源: from === 'card' ? '名片' : '纪录页', 种类: ev.kind === 'manual' ? '手动' : ev.kind === 'state' ? '状态' : '事实' });
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className={`sully-affinity-event rounded-2xl border px-3.5 py-2.5 ${gone ? 'border-dashed border-slate-200 bg-slate-50/60 opacity-70' : 'border-slate-100 bg-white'}`} data-affinity-event={ev.id}>
            <div className="flex items-start gap-2">
                <p className={`min-w-0 flex-1 text-[12.5px] leading-relaxed text-slate-700 ${gone ? 'line-through decoration-slate-300' : ''}`}>{eventTitle(ev)}</p>
                {typeof ev.change === 'number' && ev.change !== 0 && (
                    <span className={`shrink-0 text-[12.5px] font-bold tabular-nums ${ev.change > 0 ? 'text-rose-500' : 'text-slate-500'}`}>{signed(ev.change)}</span>
                )}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-slate-400">
                <span>{SCENE_LABEL[ev.scene]}</span>
                {tagLabel(ev.tag) && <span>· {tagLabel(ev.tag)}</span>}
                <span>· {formatRelativeAge(ev.at, now)}</span>
                {gone && ev.deletedWhy && <span className="text-slate-500">· {WHY_GONE[ev.deletedWhy]}</span>}
            </div>
            {(dims || manual || capCut || stageUp || limited || legacy || ev.hurt || ev.repairs || retreat || misread || ev.clarifies) && (
                <div className="mt-1 space-y-0.5 text-[11.5px] leading-relaxed text-slate-500">
                    {retreat && <div className={ev.voided ? 'text-slate-400' : 'text-violet-500'}>{retreat}</div>}
                    {legacy && <div>{legacy}</div>}
                    {dims && <div>{dims}</div>}
                    {manual && <div>{manual}</div>}
                    {capCut && <div className="text-slate-500">{capCut}</div>}
                    {stageUp && <div className="font-bold text-rose-500">升到{stageLabel(stageUp)}</div>}
                    {limited && <div className="text-amber-600">被擋住：{limited}</div>}
                    {ev.hurt && <div className="text-rose-400">記下一件還沒修好的事{ev.hurt === 'major' ? '（重大）' : ''}</div>}
                    {ev.repairs && <div className="text-emerald-600">修好了一件事</div>}
                    {misread && <div className="text-amber-600">可能是 TA 想多了（說清楚了會照原量補回）</div>}
                    {ev.clarifies && <div className="text-emerald-600">說清楚了，扣掉的補回來了</div>}
                </div>
            )}
            {!gone && !ev.legacy && !readonly && (
                <div className="mt-1 flex justify-end">
                    <button type="button" onClick={undo} disabled={busy} data-affinity-action="undo"
                        className="inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold text-slate-400 active:bg-black/5 disabled:opacity-40">
                        <ArrowCounterClockwise size={12} weight="bold" />撤回
                    </button>
                </div>
            )}
        </div>
    );
};

export default AffinityEventRow;
