/**
 * 角色名片（plans/character-card.md）：私聊、群聊點角色頭像跳出來的置中卡（不是半窗）。
 * 左上角直排三個分頁（照上游的樣子，2026-12-01 票選後改）：
 * 「現在」看心聲、此刻在做什麼、還沒褪掉的情緒；「關係」看好感度（六邊形、階段、最近，plans/affinity.md 6.1）
 * 和心裡的溫度（自訂的數值量表）；「今天」看今天的日程；
 * 「設定」把角色頁的設定直接嵌進來改（apps/Character.tsx 的 embedded 模式），不跳頁。
 * 底下沒有按鈕列了；群聊的名片在名字下面多一顆「去私聊」。
 *
 * 掛到 body：聊天的白框 CSS 不會蓋到它（跟 #207 同一個理由）。樣式鉤子都是 sully-char-card-* 開頭。
 *
 * 版面的兩個規矩（設定分頁裡的彈窗、全螢幕子頁靠它們才不會被卡片裁掉或蓋住）：
 * - 卡片本體和裡面的容器不要加 transform、filter、backdrop-filter，也不要加 z-index；
 * - 要疊在上面的東西（關閉鈕）靠 DOM 順序，不靠 z-index。
 */
import React, { Suspense, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowsClockwise, CaretRight, ChatCircleDots, X } from '@phosphor-icons/react';
import { AppID, type CharacterCustomMeter, type CharacterProfile, type DailySchedule } from '../../types';
import { useOS } from '../../context/OSContext';
import TokenImg from '../os/TokenImg';
import { charSubtitle } from '../../utils/charIdentity';
import { getLastInnerState, INNER_STATE_CACHED_EVENT } from '../../utils/emotionApply';
import { buffRemaining, chatEmotionTime, liveBuffs } from '../../utils/emotionDecay';
import { emotionWrittenLabel } from '../../utils/emotionLine';
import { isScheduleFeatureOn } from '../../utils/scheduleGenerator';
import { getDailyScheduleForChar } from '../../utils/dailySchedule';
import { getCurrentScheduleSlotIndex } from '../../utils/scheduleTime';
import { nowInTimeZone, resolveCharTimeZone, tzShortLabel } from '../../utils/timezone';
import { incidentsSoFar } from '../../utils/scheduleIncident';
import { sectionOf } from '../../utils/worldSections';
import { characterLaunch } from '../../utils/characterLaunch';
import { appReturn, calendarLaunch } from '../../utils/appLaunch';
import { trackEvent } from '../../utils/analytics';
import { formatMeterValue } from '../../utils/customMeterContext';
import { formatRelativeAge } from '../../utils/groupChat/relativeTime';
import { resolveUserProfileForChar } from '../../utils/userPersona';
import { AffinityPanel } from '../affinity/AffinityPanel';
import { AffinityRecordsPage, type AffinityRecordsTab } from '../affinity/AffinityRecordsPage';

// 角色頁很大，切到「設定」才載（跟桌面開神經鏈接是同一包）
const CharacterSettings = React.lazy(() => import('../../apps/Character'));

type Tab = 'now' | 'relation' | 'today' | 'settings';
const TABS: ReadonlyArray<readonly [Tab, string]> = [['now', '現在'], ['relation', '關係'], ['today', '今天'], ['settings', '設定']];

export interface CharacterCardProps {
    char: CharacterProfile;
    /** 從哪裡打開的（只用在統計） */
    from: 'private' | 'group' | 'date';
    onClose: () => void;
    /** 群聊：跳去跟他的私聊（「現在」分頁名字下面那顆） */
    onPrivateChat?: () => void;
    /** 跳去別的 App 之後按返回要回來這裡（私聊／群聊各自知道怎麼回來） */
    returnHere: () => void;
    /** 跳去別的 App 之前先做的（見面：先把這場掛起，回來才接得上） */
    beforeLeave?: () => void;
    /**
     * 你自訂的心聲、好感度（聊天設定「日程／情緒」底下那兩區）在「現在」分頁裡就地重新生成；
     * 跟聊天設定那兩區用同一套生成與存法。不給就只顯示、不能重新生成（群聊）。
     */
    meters?: {
        generate: (kind: MeterKind, entry: CharacterCustomMeter) => Promise<Partial<Pick<CharacterCustomMeter, 'content' | 'value' | 'statusNote'>> | null>;
        save: (kind: MeterKind, entries: CharacterCustomMeter[]) => void;
    };
}

type MeterKind = 'text' | 'number';

/** 好感度的數值條：雙向從中間往兩邊長（負的偏冷色），單向從左邊長；跟聊天設定那區同一個畫法 */
const MeterBar: React.FC<{ entry: CharacterCustomMeter }> = ({ entry }) => {
    const v = entry.value ?? 0;
    if (entry.range === 'bipolar') {
        return (
            <span className="relative block h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-px bg-slate-300" />
                <span className="absolute inset-y-0 block" style={v >= 0
                    ? { left: '50%', width: `${Math.min(100, v) / 2}%`, backgroundColor: entry.color, borderRadius: '0 9999px 9999px 0' }
                    : { right: '50%', width: `${Math.min(100, -v) / 2}%`, backgroundColor: '#8ea6d6', borderRadius: '9999px 0 0 9999px' }} />
            </span>
        );
    }
    return (
        <span className="block h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
            <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, v))}%`, backgroundColor: entry.color }} />
        </span>
    );
};

const fmtClock = (timeZone?: string) => {
    try {
        return new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false, ...(timeZone ? { timeZone } : {}) });
    } catch {
        return new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
    }
};

const CharacterCard: React.FC<CharacterCardProps> = ({ char, from, onClose, onPrivateChat, returnHere, beforeLeave, meters }) => {
    const { characterGroups, openApp, setActiveCharacterId, userProfileBase } = useOS();
    // 整體心情是跟哪張身份卡聊完寫的（認識好幾張卡才標，utils/emotionLine.ts）
    const moodFrom = emotionWrittenLabel(char, userProfileBase);
    const [tab, setTab] = useState<Tab>('now');
    const [recordsOpen, setRecordsOpen] = useState<false | AffinityRecordsTab>(false);
    // 這條線上的你（好感度是角色對這張卡的看法）
    const otherName = resolveUserProfileForChar(userProfileBase, char).name || '你';
    const [now, setNow] = useState(() => Date.now());
    const [thought, setThought] = useState(() => getLastInnerState(char.id));
    const [schedule, setSchedule] = useState<DailySchedule | null>(null);
    const [openBuff, setOpenBuff] = useState<string | null>(null);
    const [meterBusy, setMeterBusy] = useState<string | null>(null);
    const [meterError, setMeterError] = useState<{ id: string; text: string } | null>(null);
    // 生成要等一陣子，存的時候拿最新的那份清單（中間聊天那頭可能又改了別條）
    const charRef = useRef(char);
    charRef.current = char;
    const recordsOpenRef = useRef(recordsOpen);
    recordsOpenRef.current = recordsOpen;

    useEffect(() => { trackEvent('打开角色名片', { from }); }, [from]);
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
    useEffect(() => {
        // 全螢幕紀錄頁開著時，Escape 先關它（那頁自己有返回鍵）
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !recordsOpenRef.current) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);

    // 心聲：開著卡的時候有新的就換（本機評估、雲端回程兩條路都聽）
    useEffect(() => {
        setThought(getLastInnerState(char.id));
        const receive = (event: Event) => {
            const detail = (event as CustomEvent).detail;
            if (detail?.charId === char.id && typeof detail.innerState === 'string' && detail.innerState.trim()) setThought(detail.innerState.trim());
        };
        window.addEventListener(INNER_STATE_CACHED_EVENT, receive);
        window.addEventListener('emotion-innerstate-updated', receive);
        return () => {
            window.removeEventListener(INNER_STATE_CACHED_EVENT, receive);
            window.removeEventListener('emotion-innerstate-updated', receive);
        };
    }, [char.id]);

    const scheduleOn = isScheduleFeatureOn(char);
    useEffect(() => {
        let alive = true;
        if (!scheduleOn) { setSchedule(null); return; }
        getDailyScheduleForChar(char).then(s => { if (alive) setSchedule(s); }).catch(() => {});
        return () => { alive = false; };
    }, [char.id, scheduleOn, char.customTimezoneEnabled, char.customTimezone]);

    const slots = scheduleOn && schedule?.charId === char.id ? schedule.slots || [] : [];
    const current = slots.length ? getCurrentScheduleSlotIndex(slots, char, new Date(now)) : -1;
    const currentSlot = current >= 0 ? slots[current] : undefined;
    const timeZone = resolveCharTimeZone(char);
    // 情緒照這條線的故事時鐘褪（utils/emotionDecay.ts）
    const emotionTime = chatEmotionTime(char, now);
    const buffs = liveBuffs(char.activeBuffs, emotionTime);
    const emotionOn = !!char.emotionConfig?.enabled;
    const shownThought = thought || currentSlot?.innerThought || '';
    const todayIncidents = scheduleOn && schedule?.charId === char.id ? schedule.incidents || [] : [];
    const happenedIncidents = incidentsSoFar(todayIncidents, nowInTimeZone(timeZone, new Date(now)));

    const world = characterGroups.find(w => w.id === char.groupId);
    const section = sectionOf(char, characterGroups);
    const subtitle = charSubtitle(char);

    // 你自訂的心聲、好感度：心聲有寫過內容的、好感度有分數的才列（還沒生成的到聊天設定去）
    const voiceEntries = (char.innerVoices || []).filter(e => e.content?.trim());
    const affinityEntries = (char.affinities || []).filter(e => typeof e.value === 'number');
    const regenerateMeter = async (kind: MeterKind, entry: CharacterCustomMeter) => {
        if (!meters || meterBusy) return;
        setMeterBusy(entry.id);
        setMeterError(null);
        try {
            const patch = await meters.generate(kind, entry);
            if (patch === null) { setMeterError({ id: entry.id, text: '這次沒生成出來，再試一次看看。' }); return; }
            const latest = (kind === 'text' ? charRef.current.innerVoices : charRef.current.affinities) || [];
            meters.save(kind, latest.map(e => e.id === entry.id ? { ...e, ...patch, updatedAt: Date.now() } : e));
            trackEvent('名片重新生成自订条目', { kind: kind === 'text' ? 'voice' : 'affinity' });
        } catch (e: any) {
            setMeterError({ id: entry.id, text: `生成失敗：${String(e?.message || e).slice(0, 80)}` });
        } finally {
            setMeterBusy(null);
        }
    };
    const meterTools = (kind: MeterKind, entry: CharacterCustomMeter) => (
        <span className="flex shrink-0 items-center gap-1.5">
            {entry.shareWithChar && <span className="rounded-full bg-white/80 px-1.5 py-px text-[9px] font-bold text-slate-400" title="勾了「帶進聊天」，TA 自己知道">TA 知道</span>}
            {entry.updatedAt && <span className="text-[9.5px] text-slate-400">{formatRelativeAge(entry.updatedAt, now)}</span>}
            {meters && (
                <button type="button" onClick={() => regenerateMeter(kind, entry)} disabled={!!meterBusy} aria-label={`重新生成「${entry.title}」`}
                    data-char-card-action="meter-regenerate"
                    className="rounded-full p-1 text-slate-400 active:bg-black/5 disabled:opacity-40">
                    <ArrowsClockwise size={13} weight="bold" className={meterBusy === entry.id ? 'animate-spin motion-reduce:animate-none' : ''} />
                </button>
            )}
        </span>
    );

    // ── 跳去別的 App：登記返回，再開 ──
    const goApp = (app: AppID, prepare: () => void) => {
        beforeLeave?.();
        setActiveCharacterId(char.id);
        prepare();
        appReturn.set(app, returnHere);
        onClose();
        openApp(app);
    };
    // 「設定」底下那條連結：記憶、印象這些在完整的角色頁，按返回回到聊天
    const openFullCharacter = () => goApp(AppID.Character, () => characterLaunch.request({ charId: char.id, backToCaller: true }));
    const openCalendar = () => goApp(AppID.Calendar, () => calendarLaunch.request({ tab: 'theirs' }));
    // 好感度的開關、難度、權重在角色頁的「關係」分頁
    const openRelationSettings = () => goApp(AppID.Character, () => characterLaunch.request({ charId: char.id, backToCaller: true, detailTab: 'relation' }));

    const card = (
        <div className="sully-char-card-backdrop fixed inset-0 z-[130] flex items-center justify-center bg-slate-900/45 backdrop-blur-[2px] p-2.5 animate-fade-in"
            onClick={onClose} data-char-card={char.name}>
            <div role="dialog" aria-modal="true" aria-label={`${char.name}的角色名片`} onClick={e => e.stopPropagation()}
                className="sully-char-card relative flex w-full max-w-[460px] overflow-hidden rounded-[26px] shadow-2xl"
                style={{ height: 'min(86dvh, 820px)', background: 'linear-gradient(180deg, #f5f3ff 0px, #fff1f2 110px, #ffffff 230px) #ffffff' }}>
                {/* 左上角直排的分頁，底下一條線拉到底 */}
                <div className="sully-char-card-tabs flex w-10 shrink-0 flex-col items-center pt-3" role="tablist" aria-orientation="vertical" aria-label="角色名片分頁">
                    {TABS.map(([id, label]) => (
                        <button key={id} type="button" role="tab" aria-selected={tab === id} aria-label={label} onClick={() => setTab(id)} data-char-card-tab={id}
                            className={`sully-char-card-tab mb-1 flex w-[30px] flex-col items-center gap-0.5 rounded-[9px] border py-2.5 text-[12.5px] font-bold leading-none transition-colors ${tab === id
                                ? 'sully-char-card-tab-on border-slate-700 bg-slate-700 text-white shadow-md'
                                : 'border-slate-200/90 bg-white/75 text-slate-500 active:bg-slate-100'}`}>
                            {[...label].map((ch, i) => <span key={i}>{ch}</span>)}
                        </button>
                    ))}
                    <span aria-hidden="true" className="mb-5 mt-1 w-px flex-1 bg-slate-300/60" />
                </div>

                <div className="sully-char-card-page flex min-w-0 flex-1 flex-col">
                    {tab === 'now' && (
                        <div className="sully-char-card-body min-h-0 flex-1 space-y-3 overflow-y-auto no-scrollbar px-3 pb-6" role="tabpanel" aria-label="現在">
                            {/* 頭：頭像、名字、身份、世界與分組 */}
                            <div className="sully-char-card-head px-6 pb-1 pt-6 text-center">
                                <TokenImg value={char.avatar} alt="" className="sully-char-card-avatar mx-auto h-20 w-20 rounded-full object-cover ring-4 ring-white shadow-md bg-slate-100" />
                                <h2 className="mt-2.5 text-[18px] font-bold text-slate-800">{char.name}</h2>
                                {subtitle && <p className="mt-0.5 line-clamp-2 text-[12px] leading-relaxed text-slate-500">{subtitle}</p>}
                                {(world || char.castRole === 'supporting') && (
                                    <div className="mt-2 flex flex-wrap justify-center gap-1.5">
                                        {world && <span className="rounded-full bg-white/80 border border-slate-200/70 px-2 py-0.5 text-[10px] font-bold text-slate-500">{world.name}{section ? ` · ${section.name}` : ''}</span>}
                                        {char.castRole === 'supporting' && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-400">配角</span>}
                                    </div>
                                )}
                                {/* 群聊才有：去跟他的私聊，按返回回到這個群 */}
                                {from === 'group' && onPrivateChat && (
                                    <button type="button" onClick={() => { onClose(); onPrivateChat(); }} data-char-card-action="private"
                                        className="mt-3 inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white/85 px-3.5 py-1.5 text-[12px] font-bold text-slate-600 shadow-sm active:bg-slate-100">
                                        <ChatCircleDots size={14} weight="bold" />去私聊
                                    </button>
                                )}
                            </div>

                            {/* 心聲 */}
                            <section className="sully-char-card-thought rounded-2xl bg-violet-50/70 border border-violet-100 px-4 py-3" aria-label="心聲">
                                <div className="text-[10px] font-bold tracking-widest text-violet-400">心聲</div>
                                {shownThought
                                    ? <p className="mt-1 whitespace-pre-wrap text-[13.5px] leading-relaxed text-slate-700">「{shownThought}」</p>
                                    : <p className="mt-1 text-[12px] leading-relaxed text-slate-400">{emotionOn
                                        ? `還沒有心聲。聊幾句之後，${char.name}每回一次話都會留下一句。`
                                        : '情緒評估沒開，所以沒有心聲。到聊天設定的「日程／情緒」打開就會有。'}</p>}
                            </section>

                            {/* 此刻 */}
                            <section className="sully-char-card-now flex items-start gap-3 rounded-2xl bg-slate-50 px-4 py-3" aria-label="此刻">
                                <div className="shrink-0 text-center">
                                    <div className="text-[15px] font-bold tabular-nums text-slate-700">{fmtClock(timeZone)}</div>
                                    {timeZone && <div className="text-[9px] text-slate-400">{tzShortLabel(timeZone)}</div>}
                                </div>
                                <div className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-slate-600">
                                    {currentSlot
                                        ? <>
                                            <div className="font-bold text-slate-700">{currentSlot.emoji ? `${currentSlot.emoji} ` : ''}{currentSlot.activity}</div>
                                            {currentSlot.location && <div className="text-[11px] text-slate-400">{currentSlot.location}</div>}
                                        </>
                                        : <span className="text-slate-400">{scheduleOn ? `今天的日程還沒排，不知道${char.name}在忙什麼。` : `日程沒開，不知道${char.name}在忙什麼。`}</span>}
                                </div>
                            </section>

                            {/* 情緒（只列還沒褪掉的，條是此刻還剩多少） */}
                            {buffs.length > 0 && (
                                <section className="sully-char-card-emotions space-y-1.5" aria-label="現在的情緒">
                                    <div className="px-1 text-[10px] font-bold tracking-widest text-slate-400">情緒</div>
                                    {buffs.map(b => {
                                        const left = buffRemaining(b, emotionTime);
                                        const open = openBuff === b.id;
                                        return (
                                            <button key={b.id} type="button" onClick={() => setOpenBuff(open ? null : b.id)} aria-expanded={open}
                                                className="w-full rounded-2xl border border-slate-100 bg-white px-3 py-2 text-left">
                                                <div className="flex items-center gap-2">
                                                    <span className="text-[15px]" aria-hidden="true">{b.emoji || '✦'}</span>
                                                    <span className="min-w-0 flex-1 truncate text-[12.5px] font-bold text-slate-700">{b.label || b.name}</span>
                                                    <span className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-slate-100" aria-label={`還剩 ${Math.round(left * 100)}%`}>
                                                        <span className="block h-full rounded-full" style={{ width: `${Math.max(6, left * 100)}%`, background: b.color || '#a78bfa' }} />
                                                    </span>
                                                </div>
                                                {open && b.description && <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-500">{b.description}</p>}
                                            </button>
                                        );
                                    })}
                                </section>
                            )}
                            {char.buffInjection?.trim() && (
                                <p className="sully-char-card-mood whitespace-pre-wrap px-1 text-[11.5px] leading-relaxed text-slate-500"><span className="font-bold text-slate-400">整體心情　</span>{moodFrom && <span className="text-slate-300">（{moodFrom}）</span>}{char.buffInjection.trim()}</p>
                            )}

                            {/* 你自訂的心聲（聊天設定「日程／情緒」底下的「心聲」）：有寫過內容的才列 */}
                            {voiceEntries.length > 0 && (
                                <section className="sully-char-card-voices space-y-1.5" aria-label="你自訂的心聲">
                                    <div className="px-1 text-[10px] font-bold tracking-widest text-slate-400">自訂心聲</div>
                                    {voiceEntries.map(entry => (
                                        <div key={entry.id} className="sully-char-card-voice rounded-2xl border px-3.5 py-2.5"
                                            style={{ backgroundColor: `${entry.color}33`, borderColor: `${entry.color}88` }}>
                                            <div className="flex items-center gap-2">
                                                <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-slate-700">{entry.title}</span>
                                                {meterTools('text', entry)}
                                            </div>
                                            <p className={`mt-1 whitespace-pre-wrap text-[12.5px] leading-relaxed text-slate-600 ${meterBusy === entry.id ? 'opacity-50' : ''}`}>{entry.content}</p>
                                            {meterError?.id === entry.id && <p className="mt-1 text-[11px] text-rose-500">{meterError.text}</p>}
                                        </div>
                                    ))}
                                </section>
                            )}

                        </div>
                    )}

                    {tab === 'relation' && <>
                        <div className="sully-char-card-title shrink-0 border-b border-slate-200/70 pb-2.5 pl-3 pr-12 pt-4">
                            <div className="truncate text-[12px] tracking-wider text-slate-400">{char.name} → {otherName}</div>
                            <h2 className="text-[20px] font-bold leading-tight tracking-wide text-slate-800">關係</h2>
                        </div>
                        <div className="sully-char-card-body min-h-0 flex-1 space-y-3 overflow-y-auto no-scrollbar px-3 pb-6 pt-3" role="tabpanel" aria-label="關係">
                            <AffinityPanel char={char} otherName={otherName} now={now}
                                onOpenRecords={tab => { setRecordsOpen(tab || 'records'); trackEvent('打开好感度纪录页', { 来源: '名片' }); }}
                                onOpenSettings={openRelationSettings} />

                            {/* 心裡的溫度（plans/affinity.md 6.1 第 8 點）：這條線的自訂數值量表，跟上面那套分開、不進公式 */}
                            {affinityEntries.length > 0 && (
                                <section className="sully-char-card-affinities space-y-1.5" aria-label="心裡的溫度">
                                    <div className="flex items-center gap-1.5 px-1">
                                        <span className="text-[10px] font-bold tracking-widest text-slate-400">心裡的溫度</span>
                                        <span className="rounded-full bg-slate-100 px-1.5 py-px text-[9px] font-bold text-slate-400">自訂</span>
                                    </div>
                                    {affinityEntries.map(entry => (
                                        <div key={entry.id} className="sully-char-card-affinity rounded-2xl border border-slate-100 bg-white px-3.5 py-2.5">
                                            <div className="flex items-center gap-2">
                                                <span className="min-w-0 flex-1 truncate text-[12px] font-bold text-slate-700">{entry.title}</span>
                                                <span className="shrink-0 text-[13px] font-bold tabular-nums text-slate-700">{formatMeterValue(entry.value!, entry)}</span>
                                                {meterTools('number', entry)}
                                            </div>
                                            <div className={`mt-1.5 ${meterBusy === entry.id ? 'opacity-50' : ''}`} aria-label={`${entry.title} ${formatMeterValue(entry.value!, entry)}，範圍 ${entry.range === 'bipolar' ? '-100～100' : '0～100'}`}>
                                                <MeterBar entry={entry} />
                                            </div>
                                            {entry.statusNote?.trim() && <p className="mt-1.5 text-[12px] leading-relaxed text-slate-500">「{entry.statusNote.trim()}」</p>}
                                            {meterError?.id === entry.id && <p className="mt-1 text-[11px] text-rose-500">{meterError.text}</p>}
                                        </div>
                                    ))}
                                </section>
                            )}
                        </div>
                    </>}

                    {tab === 'today' && <>
                        <div className="sully-char-card-title shrink-0 border-b border-slate-200/70 pb-2.5 pl-3 pr-12 pt-4">
                            <div className="truncate text-[12px] tracking-wider text-slate-400">{char.name}</div>
                            <h2 className="text-[20px] font-bold leading-tight tracking-wide text-slate-800">今日日程</h2>
                        </div>
                        <div className="sully-char-card-body min-h-0 flex-1 overflow-y-auto no-scrollbar px-3 pb-6 pt-2" role="tabpanel" aria-label="今天">
                            <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                                <span className="text-[10px] text-slate-400">{timeZone ? `${tzShortLabel(timeZone)}時間` : ''}</span>
                                <button type="button" onClick={openCalendar} data-char-card-action="calendar"
                                    className="flex items-center gap-0.5 py-1 text-[12px] font-bold text-slate-500 active:opacity-60">行事曆<CaretRight size={12} weight="bold" /></button>
                            </div>
                            <section className="sully-char-card-schedule" aria-label="今天的日程">
                                {slots.length > 0 ? (
                                    <ol className="space-y-1.5">
                                        {slots.map((slot, i) => (
                                            <li key={`${slot.startTime}-${i}`} aria-current={i === current ? 'time' : undefined}
                                                className={`flex gap-3 rounded-2xl px-3 py-2.5 ${i === current ? 'bg-violet-50 ring-1 ring-violet-200' : i < current ? 'opacity-60' : ''}`}>
                                                <time className="w-11 shrink-0 pt-0.5 text-[12px] font-bold tabular-nums text-slate-400">{slot.startTime}</time>
                                                <div className="min-w-0 flex-1">
                                                    <div className="text-[13px] font-bold text-slate-700">{slot.emoji ? `${slot.emoji} ` : ''}{slot.activity}{i === current && <span className="ml-1.5 text-[10px] text-violet-500">現在</span>}</div>
                                                    {slot.location && <div className="text-[11px] text-slate-400">{slot.location}</div>}
                                                    {slot.description && <div className="mt-0.5 text-[12px] leading-relaxed text-slate-500">{slot.description}</div>}
                                                </div>
                                            </li>
                                        ))}
                                    </ol>
                                ) : (
                                    <p className="py-10 text-center text-[12px] leading-relaxed text-slate-400">{scheduleOn ? '今天的日程還沒排，到行事曆可以排。' : '這個角色沒開日程。'}</p>
                                )}
                            </section>
                            {/* 突發事件（plans/schedule-incidents.md）：發生過的列出來，沒到點的只說有幾件 */}
                            {todayIncidents.length > 0 && (
                                <section className="sully-char-card-incidents mt-3 space-y-1.5" aria-label="今天的突發事件">
                                    <div className="px-1 text-[10px] font-bold tracking-widest text-slate-400">突發事件</div>
                                    {happenedIncidents.map(inc => (
                                        <div key={inc.id} className={`rounded-2xl border px-3 py-2.5 ${inc.level === 'major' ? 'border-rose-100 bg-rose-50/80' : 'border-amber-100 bg-amber-50/80'}`}>
                                            <div className="flex items-center gap-2 text-[13px] font-bold text-slate-700">
                                                <time className="text-[12px] tabular-nums text-slate-400">{inc.time}</time>{inc.emoji || '⚡'} {inc.title}
                                            </div>
                                            <p className="mt-0.5 text-[12px] leading-relaxed text-slate-500">{inc.narration}</p>
                                        </div>
                                    ))}
                                    {todayIncidents.length > happenedIncidents.length && (
                                        <p className="px-1 text-[11.5px] text-amber-500">⚡ 今天稍後還有 {todayIncidents.length - happenedIncidents.length} 件意外，到時間才知道。</p>
                                    )}
                                </section>
                            )}
                        </div>
                    </>}

                    {tab === 'settings' && (
                        <div className="sully-char-card-settings min-h-0 flex-1" role="tabpanel" aria-label="設定">
                            <Suspense fallback={<p className="px-3 pt-16 text-center text-[12px] text-slate-400">正在打開角色設定…</p>}>
                                <CharacterSettings embedded={{ charId: char.id, onOpenFull: openFullCharacter }} />
                            </Suspense>
                        </div>
                    )}
                </div>

                {/* 關閉鈕放最後：靠 DOM 順序疊在內容上面，不加 z-index（見檔頭） */}
                <button type="button" onClick={onClose} aria-label="關閉角色名片"
                    className="sully-char-card-close absolute right-2.5 top-2.5 rounded-full p-1.5 text-slate-400 hover:bg-black/5"><X size={18} /></button>
            </div>
        </div>
    );
    const withPages = <>
        {card}
        {recordsOpen && <AffinityRecordsPage char={char} otherName={otherName} initialTab={recordsOpen} onClose={() => setRecordsOpen(false)} />}
    </>;
    return typeof document === 'undefined' ? withPages : createPortal(withPages, document.body);
};

export default CharacterCard;
