import React, { useState } from 'react';
import { ArrowClockwise, CaretLeft, CheckCircle, Lightning, Sparkle, XCircle } from '@phosphor-icons/react';
import ExpandableTextarea from '../common/ExpandableTextarea';
import TokenImg from '../os/TokenImg';
import SchedulePreviewPage from './SchedulePreviewPage';
import DayPickerPage from './DayPickerPage';
import type { CharScheduleIncidentConfig, ScheduleAutoConfig, ScheduleIncidentSettings, ScheduleIncidentStyle, UserProfile } from '../../types';
import type { SchedulePerson } from '../../utils/schedulePerson';
import { DB } from '../../utils/db';
import {
    applyScheduleDraft, generateScheduleDayDraft, generateScheduleFor, generateWeekDraft, personTodayKey, type ScheduleDraft,
} from '../../utils/scheduleGenerator';
import { DEFAULT_INCIDENT_SETTINGS, INCIDENT_DISPLAY_LABELS, INCIDENT_FREQUENCY_LABELS, INCIDENT_STYLE_LABELS } from '../../utils/scheduleIncident';
import { trackEvent } from '../../utils/analytics';
import { scheduleUsesStoryDays } from '../../utils/scheduleStoryDay';
import { dayTitle } from '../../utils/calendarView';

/**
 * 行事曆的「生成」全螢幕頁（plans/calendar.md 第 3 批）：行程提示詞、生成今天／這週、所有人今天。
 * 角色和身份卡同一頁；批量只有角色那邊有。
 * 「選一天生成」能補過去的日子、也能排以後的（2026-12-23）；角色的主線私聊設了時間，今天是故事裡的今天（utils/scheduleStoryDay.ts）。
 */

interface ApiConfig { baseUrl: string; apiKey: string; model: string }

export interface GeneratePageProps {
    person: SchedulePerson;
    userProfile: UserProfile;
    api: ApiConfig;
    /** 這個人今天有沒有日程了 */
    hasToday: boolean;
    /** 從行事曆空白那天「生成這天」進來：一進來就生成這天 */
    initialDay?: string;
    /** 選一天時哪幾天已經有日程（打點用；沒給就不打） */
    hasScheduleOn?: (dayKey: string) => boolean;
    /** 批量：其他開了日程的角色（含自己也行）；身份卡頁不給 */
    batch?: Array<{ person: SchedulePerson; userProfile: UserProfile; api: ApiConfig }>;
    onSavePrompt: (text: string) => void;
    /** 某個人生成完叫一次（打髒雲端、刷畫面） */
    onGenerated: (person: SchedulePerson) => void;
    /** 自動生成的設定（本機那條路） */
    auto?: ScheduleAutoConfig;
    onSaveAuto: (auto: ScheduleAutoConfig) => void;
    /** 雲端那條（只有角色）：開／關；回新的 cloud 記錄或錯誤訊息 */
    onCloudToggle?: (enabled: boolean) => Promise<string | null>;
    /** 突發事件的全局設定（只有角色頁顯示這區；plans/schedule-incidents.md） */
    incidentSettings?: ScheduleIncidentSettings;
    onSaveIncidentSettings?: (s: ScheduleIncidentSettings) => void;
    /** 這位角色自己的：參不參與、單獨的文風 */
    charIncident?: CharScheduleIncidentConfig;
    onSaveCharIncident?: (c: CharScheduleIncidentConfig) => void;
    onClose: () => void;
}

type PreviewKind = { kind: 'day'; date: string; force: boolean } | { kind: 'week'; force: boolean };

const STYLES: ScheduleIncidentStyle[] = ['daily', 'drama', 'humor', 'custom'];

type Row = { label: string; state: 'running' | 'ok' | 'fail' | 'skip' | 'info' };

const GeneratePage: React.FC<GeneratePageProps> = ({ person, userProfile, api, hasToday, initialDay, hasScheduleOn, batch, onSavePrompt, onGenerated, auto, onSaveAuto, onCloudToggle, incidentSettings, onSaveIncidentSettings, charIncident, onSaveCharIncident, onClose }) => {
    const [cloudBusy, setCloudBusy] = useState(false);
    const [cloudNote, setCloudNote] = useState<string | null>(null);
    const setAuto = (patch: Partial<ScheduleAutoConfig>) => onSaveAuto({ enabled: auto?.enabled ?? false, every: auto?.every ?? 'day', ahead: auto?.ahead ?? 1, cloud: auto?.cloud, ...patch });
    const [prompt, setPrompt] = useState(person.schedulePrompt || '');
    const [busy, setBusy] = useState<string | null>(null);
    const [rows, setRows] = useState<Row[]>([]);
    const dirty = prompt !== (person.schedulePrompt || '');
    const withPrompt = (): SchedulePerson => ({ ...person, schedulePrompt: prompt.trim() || undefined });

    const savePrompt = () => { onSavePrompt(prompt.trim()); };

    // 手動生成先出草稿進預覽頁（plans/schedule-incidents.md 第 2 節），看過改過按「確定套用」才寫
    const [draft, setDraft] = useState<ScheduleDraft | null>(null);
    const [previewOf, setPreviewOf] = useState<PreviewKind | null>(null);
    const incidents = incidentSettings || DEFAULT_INCIDENT_SETTINGS;
    const draftOpts = { incidentSettings: incidents };

    // 這個人的今天：角色的主線私聊設了時間就是故事裡的今天
    const today = personTodayKey(person);
    const storyDays = person.kind === 'char' && !!person.char && scheduleUsesStoryDays(person.char);
    const dayLabel = (key: string) => (key === today ? '今天' : dayTitle(key));
    const [pickingDay, setPickingDay] = useState(false);

    const makeDay = async (dateKey: string): Promise<ScheduleDraft> => {
        const { day, doneTodos } = await generateScheduleDayDraft(withPrompt(), userProfile, api, { dateKey, force: true, ...draftOpts });
        return { days: [day], newTodos: [], doneTodos, keptDays: [], calls: 1 };
    };
    const makeWeek = async (force: boolean): Promise<ScheduleDraft> => {
        const p = withPrompt();
        const start = personTodayKey(p);
        setRows([{ label: '一次排好這週', state: 'running' }]);
        const d = await generateWeekDraft(p, userProfile, api, {
            force, ...draftOpts,
            onProgress: (call, dates, okCount) => setRows(prev => {
                const next = [...prev];
                const ok: Row['state'] = okCount === dates.length ? 'ok' : okCount > 0 ? 'ok' : 'fail';
                const label = call === 1 ? `一次排好這週（${okCount}/${dates.length} 天）` : `補排 ${dates.map(x => x === start ? '今天' : x.slice(5)).join('、')}（${okCount}/${dates.length} 天）`;
                if (call === 1) next[0] = { label, state: ok };
                else next.push({ label, state: ok });
                return next;
            }),
        });
        return d;
    };

    /** 生成某一天（今天、選的那天、行事曆空白那天）：先出草稿進預覽 */
    const runDay = async (date: string, force: boolean) => {
        if (busy) return;
        setBusy('day');
        const label = `${person.name} · ${dayLabel(date)}`;
        setRows([{ label, state: 'running' }]);
        if (dirty) savePrompt();
        try {
            const d = await makeDay(date);
            const ok = !d.days[0]?.failed;
            setRows([{ label, state: ok ? 'ok' : 'fail' }]);
            if (ok) { setDraft(d); setPreviewOf({ kind: 'day', date, force }); }
            if (date !== today) trackEvent('生成某天日程', { when: date < today ? 'past' : 'future' });
        } finally { setBusy(null); }
    };
    const runToday = (force: boolean) => runDay(today, force);
    // 選好一天：那天已經有日程就是重排（預覽看過才蓋）
    const pickDay = async (key: string) => {
        setPickingDay(false);
        const had = hasScheduleOn ? hasScheduleOn(key) : !!(await DB.getDailySchedule(person.scheduleId, key).catch(() => null));
        void runDay(key, had);
    };
    // 從行事曆空白那天「生成這天」進來：一進來就排那天（只跑一次）
    const startedRef = React.useRef(false);
    React.useEffect(() => {
        if (!initialDay || startedRef.current) return;
        startedRef.current = true;
        void runDay(initialDay, false);
    }, [initialDay]); // eslint-disable-line react-hooks/exhaustive-deps

    const runWeek = async (force: boolean) => {
        if (busy) return;
        setBusy('week');
        if (dirty) savePrompt();
        try {
            const d = await makeWeek(force);
            if (!d.days.length) {
                setRows([{ label: '這週都排好了（要重排按「這週全部重生」）', state: 'info' }]);
                return;
            }
            if (d.days.some(x => !x.failed)) { setDraft(d); setPreviewOf({ kind: 'week', force }); }
            trackEvent('生成一周日程', { calls: d.calls <= 1 ? 'one' : d.calls === 2 ? 'two' : 'three' });
        } finally { setBusy(null); }
    };

    const retry = async () => {
        if (!previewOf) return;
        const d = previewOf.kind === 'day' ? await makeDay(previewOf.date) : await makeWeek(previewOf.force);
        if (d.days.length) setDraft(d);
    };
    const redoDay = async (date: string) => {
        if (!draft) return;
        const { day, doneTodos } = await generateScheduleDayDraft(withPrompt(), userProfile, api, { dateKey: date, force: true, purpose: '重寫一天日程', ...draftOpts });
        if (day.failed) throw new Error('這天還是沒排出來，等一下再試');
        setDraft(prev => prev && ({
            ...prev,
            days: prev.days.map(x => (x.date === date ? day : x)),
            doneTodos: [...prev.doneTodos, ...doneTodos.filter(t => !prev.doneTodos.some(e => e.id === t.id))],
        }));
    };
    const applyDraft = async (final: ScheduleDraft) => {
        const saved = await applyScheduleDraft(withPrompt(), final, { seenAt: Date.now() });
        onGenerated(person);
        setRows([{ label: `已套用 ${saved.length} 天${final.days.some(d => d.incidents?.length) ? '（含突發事件）' : ''}`, state: saved.length ? 'ok' : 'fail' }]);
        setDraft(null);
        setPreviewOf(null);
        trackEvent('套用日程预览', { scope: final.days.length > 1 ? 'week' : 'day' });
    };

    const runBatch = async () => {
        if (busy || !batch?.length) return;
        setBusy('batch');
        setRows(batch.map(b => ({ label: b.person.name, state: 'running' })));
        try {
            for (let i = 0; i < batch.length; i++) {
                const b = batch[i];
                const had = !!(await DB.getDailySchedule(b.person.scheduleId, personTodayKey(b.person)).catch(() => null));
                let state: Row['state'] = 'skip';
                if (!had) {
                    const s = await generateScheduleFor(b.person, b.userProfile, b.api, { force: false }).catch(() => null);
                    state = s ? 'ok' : 'fail';
                    if (s) onGenerated(b.person);
                }
                setRows(prev => prev.map((r, j) => (j === i ? { ...r, state } : r)));
            }
        } finally { setBusy(null); }
    };

    const btn = 'w-full rounded-2xl py-3 text-[13px] font-bold shadow-sm disabled:opacity-40';
    const icon = (s: Row['state']) => s === 'running' ? <ArrowClockwise size={16} className="animate-spin text-pink-400" /> : s === 'ok' ? <CheckCircle size={16} weight="fill" className="text-emerald-400" /> : s === 'fail' ? <XCircle size={16} weight="fill" className="text-rose-400" /> : s === 'info' ? null : <span className="text-[10px] text-slate-400">已有</span>;

    return (
        <div className="absolute inset-0 z-30 flex flex-col bg-gradient-to-b from-pink-50 via-rose-50 to-sky-50 text-slate-800 animate-fade-in" role="dialog" aria-label="生成日程">
            <div className="shrink-0 px-4 pb-2 flex items-center justify-between" style={{ paddingTop: 'calc(var(--safe-top, 0px) + 8px)' }}>
                <button onClick={onClose} aria-label="返回" className="h-9 w-9 rounded-full bg-white/80 grid place-items-center text-slate-600 shadow-sm"><CaretLeft size={18} /></button>
                <div className="text-[16px] font-black">生成日程</div>
                <div className="h-9 w-9" />
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 pb-10 space-y-4">
                <section className="rounded-[1.75rem] bg-white/85 border border-white p-4 flex items-center gap-3 shadow-sm">
                    <TokenImg value={person.avatar} alt="" className="h-12 w-12 rounded-full object-cover shrink-0" />
                    <div className="min-w-0">
                        <div className="text-[16px] font-black truncate">{person.name}</div>
                        <div className="text-[11px] text-slate-400">{person.kind === 'persona' ? '身份卡：AI 照這張卡的人設排你的一天' : person.style === 'mindful' ? '意識系：思緒時間線' : '生活系：真實的一天'}</div>
                    </div>
                </section>

                <section className="rounded-[1.75rem] bg-white/85 border border-white p-4 space-y-2 shadow-sm">
                    <div className="text-[12px] font-bold text-slate-600">行程提示詞 <span className="font-normal text-slate-400">· 固定的作息、習慣，每次生成都帶</span></div>
                    <ExpandableTextarea value={prompt} onChange={setPrompt} title="行程提示詞" rows={4} maxLength={1500}
                        placeholder={person.kind === 'persona' ? '例如：平日 9 點上班、18 點下班；週末睡到自然醒；每週三晚上健身。' : '例如：週一到週五在實驗室；每週五晚上固定跟朋友打球；不吃早餐。'}
                        className="w-full rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5 text-[13px] outline-none focus:border-pink-200" />
                    {dirty && <button onClick={savePrompt} className="rounded-xl bg-pink-400 px-3 py-1.5 text-[12px] font-bold text-white">存起來</button>}
                </section>

                <section className="rounded-[1.75rem] bg-white/85 border border-white p-4 space-y-2 shadow-sm">
                    <div className="text-[12px] font-bold text-slate-600">{person.name} 的</div>
                    <button onClick={() => void runToday(hasToday)} disabled={!!busy} className={`${btn} bg-pink-400 text-white`}>
                        <Sparkle size={14} weight="fill" className="inline mr-1 -mt-0.5" />{hasToday ? '重新生成今天' : '生成今天'}
                    </button>
                    <button onClick={() => void runWeek(false)} disabled={!!busy} className={`${btn} bg-white text-pink-500 border border-pink-100`}>生成這週（今天起 7 天，已有的不動）</button>
                    <button onClick={() => void runWeek(true)} disabled={!!busy} className={`${btn} bg-white text-slate-500 border border-slate-100`}>這週全部重生</button>
                    <button onClick={() => setPickingDay(true)} disabled={!!busy} className={`${btn} bg-white text-pink-500 border border-pink-100`}>選一天生成<span className="block text-[11px] font-normal text-slate-400">過去的日子也能補，會照聊天記錄和記憶裡那天的事寫</span></button>
                    {storyDays && <div className="rounded-xl bg-pink-50/70 px-3 py-2 text-[11px] leading-relaxed text-pink-600">私聊設了時間：{person.name}的今天是故事裡的 {dayTitle(today)}，日程照故事的日子排、行事曆也排在那天。時間跳到下一天，自動生成會補新的那天。</div>}
                    <div className="text-[11px] text-slate-400 leading-relaxed">生成好先到預覽頁，看過、改過按「確定套用」才存。一週是一次請求排完 7 天；偶爾沒排齊，沒排到的那幾天會再分批補（一批最多 4 天，最多 3 次）。約好的事和沒做完的待辦會一起餵進去；模型說做完的待辦、這週想做的事都在預覽頁讓你勾。</div>
                </section>

                {person.kind === 'char' && onSaveIncidentSettings && (
                    <section className="rounded-[1.75rem] bg-amber-50/70 border border-amber-100 p-4 space-y-3 shadow-sm" aria-label="突發事件">
                        <label className="flex items-start justify-between gap-3 text-[13px] font-bold text-slate-700">
                            <span><Lightning size={14} weight="fill" className="inline -mt-0.5 mr-1 text-amber-500" />突發事件
                                <span className="block text-[11px] font-normal leading-relaxed text-slate-500">角色的日子偶爾會被意料之外的事打亂。跟著日程同一次生成，不多花 API；角色聊天時只知道已經發生的。這區是所有角色共用的（下面「這位角色」那兩格只管{person.name}）。</span>
                            </span>
                            <input type="checkbox" checked={incidents.enabled} onChange={e => onSaveIncidentSettings({ ...incidents, enabled: e.target.checked })} className="mt-0.5 h-5 w-5 shrink-0 accent-amber-500" />
                        </label>
                        {incidents.enabled && (
                            <>
                                <div className="space-y-1.5">
                                    <div className="text-[12px] font-bold text-slate-600">多常發生</div>
                                    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="多常發生">
                                        {(Object.keys(INCIDENT_FREQUENCY_LABELS) as ScheduleIncidentSettings['frequency'][]).map(f => (
                                            <button key={f} role="radio" aria-checked={incidents.frequency === f} onClick={() => onSaveIncidentSettings({ ...incidents, frequency: f })}
                                                className={`rounded-xl py-2 text-[12px] font-bold border ${incidents.frequency === f ? 'bg-amber-400 border-amber-400 text-white' : 'bg-white border-amber-100 text-slate-500'}`}>{INCIDENT_FREQUENCY_LABELS[f]}</button>
                                        ))}
                                    </div>
                                </div>
                                <div className="space-y-1.5">
                                    <div className="text-[12px] font-bold text-slate-600">事件文風 <span className="font-normal text-slate-400">· 標題、旁白、小劇場用哪種筆調</span></div>
                                    <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="事件文風">
                                        {STYLES.map(st => (
                                            <button key={st} role="radio" aria-checked={incidents.style === st} onClick={() => onSaveIncidentSettings({ ...incidents, style: st })}
                                                className={`rounded-xl py-2 text-[12px] font-bold border ${incidents.style === st ? 'bg-amber-400 border-amber-400 text-white' : 'bg-white border-amber-100 text-slate-500'}`}>{INCIDENT_STYLE_LABELS[st]}</button>
                                        ))}
                                    </div>
                                    {incidents.style === 'custom' && (
                                        <ExpandableTextarea value={incidents.customStyle || ''} onChange={v => onSaveIncidentSettings({ ...incidents, customStyle: v })} title="自定義事件文風" rows={2} maxLength={400}
                                            placeholder="例如：像日劇的生活片段，淡淡的、帶一點遺憾" className="w-full rounded-xl bg-white border border-amber-100 px-3 py-2 text-[13px] outline-none" />
                                    )}
                                </div>
                                <div className="space-y-1.5">
                                    <div className="text-[12px] font-bold text-slate-600">呈現方式 <span className="font-normal text-slate-400">· 時間到了怎麼出現</span></div>
                                    <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="呈現方式">
                                        {(Object.keys(INCIDENT_DISPLAY_LABELS) as ScheduleIncidentSettings['display'][]).map(d => (
                                            <button key={d} role="radio" aria-checked={incidents.display === d} onClick={() => onSaveIncidentSettings({ ...incidents, display: d })}
                                                className={`rounded-xl px-1 py-2 text-[11.5px] font-bold border ${incidents.display === d ? 'bg-amber-400 border-amber-400 text-white' : 'bg-white border-amber-100 text-slate-500'}`}>{INCIDENT_DISPLAY_LABELS[d]}</button>
                                        ))}
                                    </div>
                                    <div className="text-[11px] leading-relaxed text-slate-400">重大事件全螢幕：大事跳一張卡（帶小劇場），小插曲跳橫幅；最多橫幅：都只跳橫幅；只進行事曆：不跳，在行事曆裡看。通話、見面中大事也只跳橫幅；App 關著時錯過的，回來收成一張「你不在的時候」。</div>
                                </div>
                                {onSaveCharIncident && (
                                    <div className="space-y-2 rounded-xl bg-white/80 p-3">
                                        <label className="flex items-center justify-between text-[13px] font-bold text-slate-700">
                                            <span>{person.name} 參與</span>
                                            <input type="checkbox" checked={!charIncident?.off} onChange={e => onSaveCharIncident({ ...(charIncident || {}), off: e.target.checked ? undefined : true })} className="h-5 w-5 accent-amber-500" />
                                        </label>
                                        {!charIncident?.off && (
                                            <>
                                                <div className="text-[12px] text-slate-500">{person.name} 單獨用另一種文風</div>
                                                <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label="這位角色的文風">
                                                    {([undefined, ...STYLES] as Array<ScheduleIncidentStyle | undefined>).map(st => (
                                                        <button key={st || 'follow'} role="radio" aria-checked={charIncident?.style === st} onClick={() => onSaveCharIncident({ ...(charIncident || {}), style: st })}
                                                            className={`rounded-xl py-2 text-[12px] font-bold border ${charIncident?.style === st ? 'bg-amber-400 border-amber-400 text-white' : 'bg-white border-amber-100 text-slate-500'}`}>{st ? INCIDENT_STYLE_LABELS[st] : '跟隨全局'}</button>
                                                    ))}
                                                </div>
                                                {charIncident?.style === 'custom' && (
                                                    <ExpandableTextarea value={charIncident.customStyle || ''} onChange={v => onSaveCharIncident({ ...charIncident, customStyle: v })} title={`${person.name}的事件文風`} rows={2} maxLength={400}
                                                        placeholder="這位角色的事件用什麼筆調" className="w-full rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 text-[13px] outline-none" />
                                                )}
                                            </>
                                        )}
                                    </div>
                                )}
                            </>
                        )}
                    </section>
                )}

                <section className="rounded-[1.75rem] bg-white/85 border border-white p-4 space-y-3 shadow-sm">
                    <label className="flex items-center justify-between text-[13px] font-bold text-slate-700">
                        <span>自動生成<span className="block text-[11px] font-normal text-slate-400">頁面開著時每幾分鐘看一次，該排的就排</span></span>
                        <input type="checkbox" checked={!!auto?.enabled} onChange={e => setAuto({ enabled: e.target.checked })} className="h-5 w-5 accent-pink-400" />
                    </label>
                    {auto?.enabled && (
                        <>
                            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="多久排一次">
                                {([['day', '每天排一天'], ['week', '每週排一週']] as const).map(([id, label]) => (
                                    <button key={id} role="radio" aria-checked={auto.every === id} onClick={() => setAuto({ every: id })}
                                        className={`rounded-xl px-2 py-2 text-[12px] font-bold border ${auto.every === id ? 'bg-pink-50 border-pink-300 text-slate-700' : 'bg-white border-slate-100 text-slate-500'}`}>{label}</button>
                                ))}
                            </div>
                            <label className="flex items-center justify-between text-[13px] text-slate-700">
                                <span>提早一天排<span className="block text-[11px] text-slate-400">那邊 20:00 之後排明天；關掉＝當天沒有才補</span></span>
                                <input type="checkbox" checked={auto.ahead === 1} onChange={e => setAuto({ ahead: e.target.checked ? 1 : 0 })} className="h-5 w-5 accent-pink-400" />
                            </label>
                            {onCloudToggle && (
                                <div className="rounded-xl bg-slate-50 p-3 space-y-1.5">
                                    <label className="flex items-center justify-between text-[13px] text-slate-700">
                                        <span>頁面關著也排（雲端）<span className="block text-[11px] text-slate-400">走主動消息 2.0 的後台任務，每天到點生成；每週那檔只有本機</span></span>
                                        <input type="checkbox" checked={!!auto.cloud} disabled={cloudBusy} onChange={async e => {
                                            setCloudBusy(true); setCloudNote(null);
                                            try { setCloudNote(await onCloudToggle(e.target.checked)); } finally { setCloudBusy(false); }
                                        }} className="h-5 w-5 accent-pink-400" />
                                    </label>
                                    {auto.cloud && <div className="text-[11px] text-emerald-600">雲端排著：每天 {auto.ahead === 1 ? '20:00 排明天' : '00:30 排今天'}（{auto.cloud.tzId}）</div>}
                                    {cloudNote && <div className="text-[11px] text-rose-500">{cloudNote}</div>}
                                </div>
                            )}
                        </>
                    )}
                </section>

                {batch && batch.length > 0 && (
                    <section className="rounded-[1.75rem] bg-white/85 border border-white p-4 space-y-2 shadow-sm">
                        <div className="text-[12px] font-bold text-slate-600">所有開了日程的角色 <span className="font-normal text-slate-400">· {batch.length} 人</span></div>
                        <button onClick={() => void runBatch()} disabled={!!busy} className={`${btn} bg-white text-pink-500 border border-pink-100`}>今天還沒排的都生成</button>
                    </section>
                )}

                {rows.length > 0 && (
                    <section className="rounded-[1.75rem] bg-white/85 border border-white p-4 space-y-1.5 shadow-sm">
                        {rows.map((r, i) => (
                            <div key={i} className="flex items-center justify-between text-[13px] text-slate-700"><span>{r.label}</span>{icon(r.state)}</div>
                        ))}
                    </section>
                )}
            </div>
            {pickingDay && (
                <DayPickerPage
                    value={today}
                    todayKey={today}
                    hasMark={hasScheduleOn}
                    onPick={key => void pickDay(key)}
                    onClose={() => setPickingDay(false)}
                />
            )}
            {draft && previewOf && (
                <SchedulePreviewPage
                    name={person.name}
                    draft={draft}
                    onChange={setDraft}
                    onRetry={retry}
                    onRedoDay={redoDay}
                    onApply={applyDraft}
                    onCancel={() => { setDraft(null); setPreviewOf(null); setRows([{ label: '沒套用，這次排的丟掉了', state: 'info' }]); }}
                    withNarrative={person.kind === 'char'}
                />
            )}
        </div>
    );
};

export default GeneratePage;
