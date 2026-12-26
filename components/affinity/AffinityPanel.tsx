/**
 * 頭像卡「關係」分頁的上半（plans/affinity.md 6.1）：實際好感、階段、六邊形、此刻、關係分寸、最近、全部紀錄。
 * 照目前聊天的那條線（char 是線視圖）。「心裡的溫度」那塊由名片自己接在底下（children）。
 */
import React, { useState } from 'react';
import { CaretRight, Question, Sparkle, Warning } from '@phosphor-icons/react';
import type { CharacterProfile } from '../../types';
import { affinityOn } from '../../utils/affinity/registry';
import { requestAffinityBuild } from '../../utils/affinity/store';
import {
    BUILD_HOW_LABEL, difficultyText, INDICATOR_KEYS, INDICATOR_LABEL, isBeforeStart, showWeighted, signed, stageChipText, visibleEvents, weightedNote, weightsLabel,
} from '../../utils/affinity/view';
import { AffinityRadar } from './AffinityRadar';
import { AffinityEventRow } from './AffinityEventRow';
import { useAffinityEvents, useAffinityRecord } from './useAffinity';
import { trackEvent } from '../../utils/analytics';
import type { AffinityRecordsTab } from './AffinityRecordsPage';

export const AffinityPanel: React.FC<{
    char: CharacterProfile;
    otherName: string;
    /** 全部紀錄／調整／說明（全螢幕頁）；點階段開「說明」 */
    onOpenRecords: (tab?: AffinityRecordsTab) => void;
    /** 角色頁的「關係」分頁（開關、難度、權重在那裡） */
    onOpenSettings?: () => void;
    now?: number;
}> = ({ char, otherName, onOpenRecords, onOpenSettings, now = Date.now() }) => {
    const record = useAffinityRecord(char);
    const events = useAffinityEvents(record);
    const [asked, setAsked] = useState(false);
    const on = affinityOn(char);

    if (!on) {
        return (
            <section className="sully-affinity-off rounded-2xl border border-slate-100 bg-slate-50 px-4 py-4 text-center" aria-label="好感度">
                <p className="text-[12.5px] leading-relaxed text-slate-500">{char.name}的好感度沒在記。</p>
                {onOpenSettings && <button type="button" onClick={onOpenSettings} className="mt-2 text-[12px] font-bold text-rose-500 active:opacity-60">到角色頁的「關係」打開</button>}
            </section>
        );
    }

    const state = record?.start ? record.state : undefined;
    if (!state) {
        const building = !!record?.building && now - record.building < 5 * 60_000;
        const start = () => {
            setAsked(true);
            requestAffinityBuild(char);
            trackEvent('好感度开始记', { 来源: '名片' });
        };
        return (
            <section className="sully-affinity-unbuilt rounded-2xl border border-rose-100 bg-rose-50/60 px-4 py-5 text-center" aria-label="好感度">
                {building || asked
                    ? <p className="text-[12.5px] leading-relaxed text-rose-500"><Sparkle size={14} weight="fill" className="mr-1 inline animate-pulse motion-reduce:animate-none" />正在讀你們的過往，估{char.name}現在怎麼看{otherName}…</p>
                    : <>
                        <p className="text-[12.5px] leading-relaxed text-slate-600">這條線還沒開始記。聊下一句時會自動估一次起點，也可以現在就開始。</p>
                        {record?.buildError && <p className="mt-1 text-[11px] text-rose-500">上次沒估出來：{record.buildError}</p>}
                        <button type="button" onClick={start} data-affinity-action="start"
                            className="mt-3 rounded-full bg-rose-500 px-4 py-1.5 text-[12.5px] font-bold text-white shadow-sm active:bg-rose-600">開始記</button>
                    </>}
            </section>
        );
    }

    const stageFact = [...(record!.stageLog || [])].reverse().find(m => m.stage === state.stage)?.fact;
    // 起點以前的（重估以前的）不算分、也撤回不了，最近三筆只列現在這段的
    const recent = visibleEvents(events).filter(e => e.kind !== 'state' && !isBeforeStart(record, e)).slice(0, 3);
    return (
        <div className="sully-affinity-panel space-y-3" aria-label="好感度">
            {/* 1、2：實際好感、看法、階段 */}
            <section className="sully-affinity-head rounded-2xl border border-rose-100 bg-gradient-to-b from-rose-50/90 to-white px-4 pb-3 pt-3.5">
                <div className="flex items-end gap-2.5">
                    <div>
                        <div className="text-[10px] font-bold tracking-widest text-rose-400">對{otherName}的好感</div>
                        <div className="text-[34px] font-black leading-none tabular-nums text-rose-500">{signed(state.actual)}</div>
                    </div>
                    {(showWeighted(state) || weightedNote(state)) && (
                        <div className="pb-1 text-[11px] leading-tight text-slate-400">
                            {showWeighted(state) && <>看法 <span className="font-bold tabular-nums text-slate-500">{signed(state.weighted)}</span></>}
                            {weightedNote(state) && <div className="text-[10px]">{weightedNote(state)}</div>}
                        </div>
                    )}
                </div>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => onOpenRecords('guide')} data-affinity-action="guide" aria-label={`${stageChipText(state)}，看各階段怎麼升`}
                        className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-2.5 py-0.5 text-[11px] font-bold text-white active:bg-rose-600">{stageChipText(state)}<Question size={12} weight="bold" /></button>
                    <span className="rounded-full border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-bold text-rose-500">{difficultyText(state)}</span>
                    <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-500">{weightsLabel(state)}</span>
                    {record!.start && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500">{BUILD_HOW_LABEL[record!.start.how]}</span>}
                </div>
                {stageFact && <p className="mt-2 text-[12px] leading-relaxed text-slate-600">「{stageFact}」</p>}
                {record!.start?.flagged && (
                    <button type="button" onClick={() => onOpenRecords()} className="mt-2 flex w-full items-start gap-1.5 rounded-xl bg-amber-50 px-2.5 py-2 text-left text-[11.5px] leading-relaxed text-amber-700">
                        <Warning size={14} weight="fill" className="mt-0.5 shrink-0" />估出來的數字跟你們相處的量對不上，先往下收了。點這裡看一下、調整或重估。
                    </button>
                )}
            </section>

            {/* 3：六邊形 */}
            <section className="sully-affinity-radar rounded-2xl border border-slate-100 bg-white px-2 pb-1 pt-2" aria-label="六個面向">
                <AffinityRadar dims={state.dims} className="mx-auto block w-full max-w-[300px]" />
                <p className="pb-1.5 text-center text-[10px] text-slate-400">中心 −100 · 虛線 0（中性）· 外圈 100 · 空心＝還沒有依據</p>
            </section>

            {/* 4：此刻（四項獨立指標，不進公式） */}
            <section className="sully-affinity-indicators rounded-2xl border border-slate-100 bg-white px-4 py-3" aria-label="此刻">
                <div className="text-[10px] font-bold tracking-widest text-slate-400">此刻</div>
                <div className="mt-1.5 space-y-1.5">
                    {INDICATOR_KEYS.map(k => {
                        const v = state.indicators[k];
                        return (
                            <div key={k} className="flex items-center gap-2.5">
                                <span className="w-14 shrink-0 text-[11.5px] font-bold text-slate-600">{INDICATOR_LABEL[k]}</span>
                                <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                                    {typeof v === 'number' && <span className="block h-full rounded-full bg-rose-300" style={{ width: `${Math.max(0, Math.min(100, v))}%` }} />}
                                </span>
                                <span className="w-7 shrink-0 text-right text-[11.5px] font-bold tabular-nums text-slate-500">{typeof v === 'number' ? Math.round(v) : '—'}</span>
                            </div>
                        );
                    })}
                </div>
            </section>

            {/* 5：關係分寸 */}
            {state.conduct && (
                <section className="sully-affinity-conduct rounded-2xl border border-violet-100 bg-violet-50/60 px-4 py-3" aria-label="關係分寸">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-bold tracking-widest text-violet-400">關係分寸</span>
                        <span className="text-[9.5px] text-violet-300">TA 知道的是這段和階段，不知道數字</span>
                    </div>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-slate-700">{state.conduct}</p>
                </section>
            )}

            {/* 6：最近 */}
            <section className="sully-affinity-recent space-y-1.5" aria-label="最近">
                <div className="flex items-center justify-between px-1">
                    <span className="text-[10px] font-bold tracking-widest text-slate-400">最近</span>
                    <button type="button" onClick={() => onOpenRecords()} data-affinity-action="records"
                        className="flex items-center gap-0.5 py-1 text-[12px] font-bold text-slate-500 active:opacity-60">全部紀錄・調整<CaretRight size={12} weight="bold" /></button>
                </div>
                {recent.length
                    ? recent.map(ev => <AffinityEventRow key={ev.id} ev={ev} now={now} from="card" />)
                    : <p className="px-1 text-[11.5px] text-slate-400">還沒有記到新的事。</p>}
            </section>
        </div>
    );
};

export default AffinityPanel;
