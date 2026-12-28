/**
 * 突發事件第 2 批：時間到了跳出來（plans/schedule-incidents.md 第 4 節）。掛在 PhoneShell，鎖屏時不掛。
 *
 * - 每分鐘看一次（切回前台、解鎖時也看）；掃描與寫 shownAt 在 incidentAlertRun.ts，怎麼跳的判斷在 utils/incidentAlert.ts。
 * - 橫幅：一次一則，9 秒自己收；點了打開那件事的詳細頁。
 * - 全螢幕卡（「重大事件全螢幕」的大事）：直接開詳細頁、帶進場動畫；通話、見面中降成橫幅，不打斷。
 * - 「你不在的時候」：App 關著時錯過的收成一張置中卡，點一件看詳細，回來還在。
 * - 詳細頁：小劇場全文、去行事曆（停在那天、打開那件）、跟 TA 聊聊。
 * 全螢幕頁和置中卡，不用半窗（AGENTS.md）。
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CalendarBlank, ChatCircleDots, Lightning, X } from '@phosphor-icons/react';
import { useOS } from '../../context/OSContext';
import { AppID, type CharacterProfile } from '../../types';
import { scanIncidentAlerts } from './incidentAlertRun';
import type { IncidentHit } from '../../utils/incidentAlert';
import { isBackupRunning } from '../../utils/backupRunState';
import { calendarLaunch, CALENDAR_LAUNCH_EVENT } from '../../utils/appLaunch';
import { dualTime } from '../../utils/calendarView';
import { resolveCharTimeZone, nowInTimeZone } from '../../utils/timezone';
import { getLocalDateKey } from '../../utils/localDate';
import { trackEvent } from '../../utils/analytics';
import TokenImg from '../os/TokenImg';

type QueueItem =
    | { kind: 'banner'; hit: IncidentHit }
    | { kind: 'fullscreen'; hit: IncidentHit }
    | { kind: 'summary'; hits: IncidentHit[] };

const BANNER_MS = 9000;
const TICK_MS = 60_000;

const Avatar: React.FC<{ char?: CharacterProfile; size: number }> = ({ char, size }) => (
    char?.avatar
        ? <TokenImg value={char.avatar} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
        : <div className="grid shrink-0 place-items-center rounded-full bg-amber-100 text-amber-600 font-bold" style={{ width: size, height: size, fontSize: size * 0.42 }}>{char?.name?.slice(0, 1) || '?'}</div>
);

const LevelChip: React.FC<{ major: boolean }> = ({ major }) => (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold text-white ${major ? 'bg-rose-500' : 'bg-amber-400'}`}>{major ? '突發 · 大事' : '突發'}</span>
);

const IncidentAlertLayer: React.FC = () => {
    const { characters, userProfileBase, activeApp, openApp, setActiveCharacterId, isLocked } = useOS();
    const [queue, setQueue] = useState<QueueItem[]>([]);
    /** 正在看的那件（從橫幅、彙整點進來，或大事直接開） */
    const [detail, setDetail] = useState<{ hit: IncidentHit; arrival: boolean } | null>(null);

    const settings = userProfileBase.scheduleIncidents;
    const scopeRef = useRef({ characters, settings });
    scopeRef.current = { characters, settings };
    const activeAppRef = useRef(activeApp);
    activeAppRef.current = activeApp;

    const charOf = useCallback((id: string) => characters.find(c => c.id === id), [characters]);

    // ── 每分鐘看一次 ──
    useEffect(() => {
        if (isLocked) return;
        const tick = async () => {
            if (document.visibilityState !== 'visible' || isBackupRunning()) return;
            const plan = await scanIncidentAlerts(scopeRef.current).catch(() => ({ kind: 'none' as const }));
            if (plan.kind === 'none') return;
            // 通話、見面中：大事也只跳橫幅，不打斷
            const busy = activeAppRef.current === AppID.Call || activeAppRef.current === AppID.Date;
            if (plan.kind === 'summary') {
                setQueue(q => [...q, { kind: 'summary', hits: plan.hits }]);
                trackEvent('突发事件弹出', { 方式: '汇总' });
                return;
            }
            const items: QueueItem[] = plan.items.map(i => (i.style === 'fullscreen' && !busy ? { kind: 'fullscreen', hit: i.hit } : { kind: 'banner', hit: i.hit }));
            setQueue(q => [...q, ...items]);
            for (const it of items) trackEvent('突发事件弹出', { 方式: it.kind === 'fullscreen' ? '全屏' : '横幅' });
        };
        const first = window.setTimeout(() => void tick(), 8000);
        const timer = window.setInterval(() => void tick(), TICK_MS);
        const onVisible = () => { if (document.visibilityState === 'visible') void tick(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => { window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
    }, [isLocked]);

    const current = queue[0];
    const next = useCallback(() => setQueue(q => q.slice(1)), []);

    // 大事輪到了：直接開詳細頁
    useEffect(() => {
        if (current?.kind !== 'fullscreen' || detail) return;
        setDetail({ hit: current.hit, arrival: true });
        next();
    }, [current, detail, next]);

    // 橫幅：時間到自己收（正在看詳細頁時先不數）
    useEffect(() => {
        if (current?.kind !== 'banner' || detail) return;
        const t = window.setTimeout(next, BANNER_MS);
        return () => window.clearTimeout(t);
    }, [current, detail, next]);

    // ── 跳去別處 ──
    const goCalendar = (hit: IncidentHit) => {
        setActiveCharacterId(hit.charId);
        calendarLaunch.request({ tab: 'theirs', charId: hit.charId, dateKey: hit.dateKey, incidentId: hit.incident.id });
        if (activeAppRef.current === AppID.Calendar) window.dispatchEvent(new Event(CALENDAR_LAUNCH_EVENT));
        else openApp(AppID.Calendar);
        setDetail(null);
        setQueue(q => q.filter(i => i.kind !== 'summary'));
        trackEvent('突发事件跳转', { 去: '行事历' });
    };
    const goChat = (hit: IncidentHit) => {
        window.dispatchEvent(new CustomEvent('active-msg-open', { detail: { charId: hit.charId } }));
        setDetail(null);
        setQueue(q => q.filter(i => i.kind !== 'summary'));
        trackEvent('突发事件跳转', { 去: '聊天' });
    };
    const openDetail = (hit: IncidentHit, from: 'banner' | 'summary') => {
        setDetail({ hit, arrival: false });
        if (from === 'banner') next();
        trackEvent('点开突发事件', { 从: from === 'banner' ? '横幅' : '汇总' });
    };

    const yourTz = userProfileBase.timezone;
    const timeLabel = useCallback((hit: IncidentHit) => {
        const c = charOf(hit.charId);
        const tz = c ? resolveCharTimeZone(c) : undefined;
        const t = dualTime(hit.dateKey, hit.incident.time, tz, yourTz);
        const today = getLocalDateKey(nowInTimeZone(tz));
        const day = hit.dateKey === today ? '' : '昨天 ';
        if (!t.yours) return `${day}${t.local}`;
        const off = t.yoursDayOffset ? (t.yoursDayOffset > 0 ? '（隔天）' : '（前一天）') : '';
        return `${day}TA 那邊 ${t.local}・你那邊 ${t.yours}${off}`;
    }, [charOf, yourTz]);

    if (isLocked) return null;

    return (
        <>
            {current?.kind === 'banner' && !detail && (
                <Banner key={current.hit.incident.id} hit={current.hit} char={charOf(current.hit.charId)} time={timeLabel(current.hit)}
                    onOpen={() => openDetail(current.hit, 'banner')} onClose={next} />
            )}
            {current?.kind === 'summary' && (
                <Summary hits={current.hits} charOf={charOf} timeLabel={timeLabel} hidden={!!detail}
                    onOpen={hit => openDetail(hit, 'summary')} onClose={next} />
            )}
            {detail && (
                <DetailPage hit={detail.hit} arrival={detail.arrival} char={charOf(detail.hit.charId)} time={timeLabel(detail.hit)}
                    onClose={() => setDetail(null)} onCalendar={() => goCalendar(detail.hit)} onChat={() => goChat(detail.hit)} />
            )}
        </>
    );
};

// ── 橫幅 ──
const Banner: React.FC<{ hit: IncidentHit; char?: CharacterProfile; time: string; onOpen: () => void; onClose: () => void }> = ({ hit, char, time, onOpen, onClose }) => {
    const major = hit.incident.level === 'major';
    return (
        <div className="sully-incident-banner absolute left-0 right-0 z-[95] flex justify-center px-3" style={{ top: 'calc(var(--safe-top, 0px) + 8px)' }}>
            <style>{`@keyframes incBannerIn{from{opacity:0;transform:translateY(-18px) scale(.97)}to{opacity:1;transform:none}}`}</style>
            <div role="alert" className={`relative flex w-full max-w-[440px] items-start gap-3 rounded-[22px] border bg-white/95 p-3 pr-9 shadow-xl backdrop-blur-xl ${major ? 'border-rose-100' : 'border-amber-100'}`}
                style={{ animation: 'incBannerIn .4s cubic-bezier(.2,.9,.3,1.15)' }}>
                <button type="button" onClick={onOpen} className="flex min-w-0 flex-1 items-start gap-3 text-left" aria-label={`看${char?.name || ''}的突發事件：${hit.incident.title}`}>
                    <div className="relative">
                        <Avatar char={char} size={40} />
                        <span className={`absolute -bottom-1 -right-1 grid h-5 w-5 place-items-center rounded-full text-white ring-2 ring-white ${major ? 'bg-rose-500' : 'bg-amber-400'}`}><Lightning size={11} weight="fill" /></span>
                    </div>
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                            <span className="truncate font-bold text-slate-500">{char?.name || '某人'}</span>
                            <span className="shrink-0">· {time}</span>
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5">
                            <span className="truncate text-[14px] font-black text-slate-800">{hit.incident.emoji || '⚡'} {hit.incident.title}</span>
                            <LevelChip major={major} />
                        </div>
                        <div className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-slate-500">{hit.incident.narration}</div>
                    </div>
                </button>
                <button type="button" onClick={onClose} aria-label="收起" className="absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full text-slate-300 active:bg-slate-100"><X size={13} weight="bold" /></button>
            </div>
        </div>
    );
};

// ── 你不在的時候（置中卡） ──
const Summary: React.FC<{
    hits: IncidentHit[]; hidden: boolean;
    charOf: (id: string) => CharacterProfile | undefined; timeLabel: (h: IncidentHit) => string;
    onOpen: (h: IncidentHit) => void; onClose: () => void;
}> = ({ hits, hidden, charOf, timeLabel, onOpen, onClose }) => {
    const groups = useMemo(() => {
        const m = new Map<string, IncidentHit[]>();
        for (const h of hits) m.set(h.charId, [...(m.get(h.charId) || []), h]);
        return [...m.entries()];
    }, [hits]);
    return (
        <div className={`sully-incident-summary-backdrop absolute inset-0 z-[95] flex items-center justify-center bg-slate-900/45 p-4 animate-fade-in ${hidden ? 'invisible' : ''}`} onClick={onClose}>
            <div role="dialog" aria-modal="true" aria-label="你不在的時候發生的突發事件" onClick={e => e.stopPropagation()}
                className="sully-incident-summary flex max-h-[80%] w-full max-w-[420px] flex-col overflow-hidden rounded-[26px] bg-white shadow-2xl">
                <div className="bg-gradient-to-br from-amber-50 via-rose-50 to-white px-5 pb-3 pt-5">
                    <div className="flex items-center gap-2 text-amber-500"><Lightning size={16} weight="fill" /><span className="text-[11px] font-bold tracking-[0.2em]">突發事件</span></div>
                    <div className="mt-1 text-[19px] font-black text-slate-800">你不在的時候</div>
                    <div className="mt-0.5 text-[12px] text-slate-500">{groups.length > 1 ? `${groups.length} 個人` : charOf(groups[0]?.[0] || '')?.name || ''}遇到了 {hits.length} 件意外</div>
                </div>
                <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
                    {groups.map(([charId, list]) => {
                        const char = charOf(charId);
                        return (
                            <div key={charId}>
                                <div className="mb-2 flex items-center gap-2"><Avatar char={char} size={26} /><span className="text-[13px] font-bold text-slate-700">{char?.name || '某人'}</span></div>
                                <div className="space-y-2">
                                    {list.map(h => (
                                        <button key={h.incident.id} type="button" onClick={() => onOpen(h)}
                                            className={`block w-full rounded-2xl border px-3.5 py-2.5 text-left ${h.incident.level === 'major' ? 'border-rose-100 bg-rose-50/70' : 'border-amber-100 bg-amber-50/70'}`}>
                                            <div className="flex items-center justify-between gap-2">
                                                <span className="truncate text-[13.5px] font-black text-slate-800">{h.incident.emoji || '⚡'} {h.incident.title}</span>
                                                <LevelChip major={h.incident.level === 'major'} />
                                            </div>
                                            <div className="mt-0.5 text-[11px] text-slate-400">{timeLabel(h)}</div>
                                            <div className="mt-1 line-clamp-2 text-[12px] leading-snug text-slate-600">{h.incident.narration}</div>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        );
                    })}
                </div>
                <div className="border-t border-slate-100 p-3">
                    <button type="button" onClick={onClose} className="w-full rounded-full bg-slate-800 py-2.5 text-[14px] font-bold text-white active:scale-[.98]">知道了</button>
                </div>
            </div>
        </div>
    );
};

// ── 一件事的詳細（全螢幕；大事到點時直接開，帶進場動畫） ──
const DetailPage: React.FC<{
    hit: IncidentHit; arrival: boolean; char?: CharacterProfile; time: string;
    onClose: () => void; onCalendar: () => void; onChat: () => void;
}> = ({ hit, arrival, char, time, onClose, onCalendar, onChat }) => {
    const inc = hit.incident;
    const major = inc.level === 'major';
    return (
        <div role="dialog" aria-modal="true" aria-label={`${char?.name || ''}的突發事件：${inc.title}`}
            className={`sully-incident-detail absolute inset-0 z-[96] flex flex-col overflow-hidden ${major ? 'bg-gradient-to-b from-rose-100 via-rose-50 to-white' : 'bg-gradient-to-b from-amber-100 via-amber-50 to-white'}`}
            style={arrival ? { animation: 'incArrive .55s cubic-bezier(.2,.9,.3,1)' } : undefined}>
            <style>{`@keyframes incArrive{0%{opacity:0;transform:scale(1.04)}100%{opacity:1;transform:none}}
                @keyframes incFlash{0%,100%{opacity:.15}50%{opacity:.55}}`}</style>
            {arrival && <div aria-hidden className={`pointer-events-none absolute inset-x-0 top-0 h-48 ${major ? 'bg-rose-300' : 'bg-amber-300'} blur-3xl`} style={{ animation: 'incFlash 2.4s ease-in-out 2' }} />}
            <div className="relative flex items-center justify-between px-4" style={{ paddingTop: 'calc(var(--safe-top, 0px) + 10px)' }}>
                <div className={`flex items-center gap-1.5 text-[11px] font-bold tracking-[0.2em] ${major ? 'text-rose-500' : 'text-amber-600'}`}><Lightning size={14} weight="fill" />{arrival ? '剛剛發生' : '突發事件'}</div>
                <button type="button" onClick={onClose} aria-label="關閉" className="grid h-9 w-9 place-items-center rounded-full bg-white/70 text-slate-500 shadow-sm active:scale-95"><X size={16} weight="bold" /></button>
            </div>
            <div className="relative flex-1 overflow-y-auto px-6 pb-6 pt-4">
                <div className="flex items-center gap-3">
                    <Avatar char={char} size={48} />
                    <div className="min-w-0">
                        <div className="truncate text-[15px] font-black text-slate-700">{char?.name || '某人'}</div>
                        <div className="text-[11.5px] text-slate-500">{time}</div>
                    </div>
                </div>
                <div className="mt-6 text-[44px] leading-none">{inc.emoji || '⚡'}</div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                    <h2 className="text-[24px] font-black leading-tight text-slate-800">{inc.title}</h2>
                    <LevelChip major={major} />
                </div>
                <p className="mt-3 text-[15px] leading-relaxed text-slate-600">{inc.narration}</p>
                {inc.scene && (
                    <div className="mt-5 rounded-[22px] border border-white bg-white/80 p-5 shadow-sm">
                        <div className={`mb-2 text-[11px] font-bold tracking-[0.18em] ${major ? 'text-rose-400' : 'text-amber-500'}`}>小劇場</div>
                        <div className="whitespace-pre-wrap text-[14px] leading-[1.85] text-slate-700">{inc.scene}</div>
                    </div>
                )}
                <div className="mt-4 text-[11.5px] leading-relaxed text-slate-400">這件事真的發生在 TA 身上了，之後聊天 TA 會帶著它的影響。</div>
            </div>
            <div className="relative grid grid-cols-2 gap-2.5 border-t border-white/60 bg-white/70 px-4 pt-3 backdrop-blur" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 12px)' }}>
                <button type="button" onClick={onCalendar} className="flex items-center justify-center gap-1.5 rounded-full bg-white py-2.5 text-[13.5px] font-bold text-slate-700 shadow-sm active:scale-[.98]"><CalendarBlank size={16} weight="bold" />看 TA 的這天</button>
                <button type="button" onClick={onChat} className={`flex items-center justify-center gap-1.5 rounded-full py-2.5 text-[13.5px] font-bold text-white shadow-sm active:scale-[.98] ${major ? 'bg-rose-500' : 'bg-amber-500'}`}><ChatCircleDots size={16} weight="bold" />跟 TA 聊聊</button>
            </div>
        </div>
    );
};

export default IncidentAlertLayer;
