import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CharacterGroup, CharacterProfile, DateStoryTime, WorldEra, WorldTimeline } from '../../types';
import { useOS } from '../../context/OSContext';
import { COMMON_TIMEZONES, charTimeZoneLabel, deviceTimeZone, resolveCharTimeZone, tzPlaceLabel, tzShortLabel } from '../../utils/timezone';
import LocationFields from '../common/LocationFields';
import TimeModeFields from '../common/TimeModeFields';
import TimeJumpPanel from '../common/TimeJumpPanel';
import { DEFAULT_EPOCH_LABEL, calendarWallNow, eraCalendar, formatCalendarText, worldCalendar } from '../../utils/worldCalendar';
import { clockFromTime, formatStoryClock } from '../../utils/dateStoryTime';
import { jumpCount } from '../../utils/timeModeEdit';
import { jumpsOf, newJumpId, withJump, withoutJump } from '../../utils/timeJump';
import { hasOwnChatTime, linesWithOwnTime } from '../../utils/worldTime';
import { knownPersonaKeysOf, lineFor, lineView } from '../../utils/chatLine';
import { personaNameForKey } from '../../utils/userPersona';
import { isAltChar } from '../../utils/charAlt';
import { trackEvent } from '../../utils/analytics';

/**
 * 世界的曆法與時區（plans/time-system.md 第 2a、2c、8 節），放在神經鏈接的世界管理頁每個世界卡片裡。
 * - 現實曆法：選這個世界預設在哪個時區。是預設值：成員自己開了自定義時區的照自己的（同一個世界的人可能四散各地），
 *   沒開的才跟這裡；沒設＝各看各的
 * - 自定義（2026-12-30）：這個世界「現在是」幾點（照世界的時區填，沒設照設備），流動或靜止、可以跳轉；世界裡沒自己設
 *   時間的聊天都跟著（utils/worldTime.ts）。年份可以寫成民國、年號（utils/worldCalendar.ts 的 eraCalendar）
 * - 架空曆法：年份寫法（{年} 換成數字）＋對應點（現實的某天＝時間線裡的某天）＋要不要寫星期；時區不看
 * - 所在城市（plans/location-weather.md）：這個世界預設在哪座城，成員的天氣照它查；成員自己填了的照自己的。架空曆法也能填
 *   （城市填倫敦、地名填霧都，角色只看得到霧都）
 * 存在 CharacterGroup.timezone / timeline / time / era（utils/worldCalendar.ts、utils/worldTime.ts 讀）、locationCity / locationName（utils/location.ts 讀）。
 */
const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

type Mode = 'real' | 'custom' | 'fictional';
type Patch = Partial<Pick<CharacterGroup, 'timezone' | 'timeline' | 'locationCity' | 'locationName' | 'time' | 'era'>>;

const pill = (on: boolean) => `rounded-full px-3 py-1 transition ${on ? 'bg-white text-primary font-bold shadow-sm' : 'text-slate-400'}`;

const WorldTimeEditor: React.FC<{
    world: CharacterGroup;
    onChange: (patch: Patch) => void;
}> = ({ world, onChange }) => {
    const fictional = !!world.timeline;
    const mode: Mode = fictional ? 'fictional' : world.time?.source === 'custom' ? 'custom' : 'real';
    const tl: WorldTimeline = world.timeline || { epochLabel: DEFAULT_EPOCH_LABEL, anchorReal: today(), anchorWorld: '' };
    const [epoch, setEpoch] = useState(tl.epochLabel);
    const [anchorReal, setAnchorReal] = useState(tl.anchorReal);
    const [anchorWorld, setAnchorWorld] = useState(tl.anchorWorld);
    useEffect(() => { setEpoch(tl.epochLabel); setAnchorReal(tl.anchorReal); setAnchorWorld(tl.anchorWorld); }, [world.id, world.timeline?.epochLabel, world.timeline?.anchorReal, world.timeline?.anchorWorld]);

    const commit = (patch: Partial<WorldTimeline>) => onChange({ timeline: { ...tl, epochLabel: epoch, anchorReal, anchorWorld, ...patch } });
    const live = worldCalendar({ timeline: { ...tl, epochLabel: epoch, anchorReal, anchorWorld } });
    const preview = live ? formatCalendarText(Date.now(), undefined, live, { time: true }) : '';

    const pick = (next: Mode) => {
        if (next === mode) return;
        if (next === 'real') onChange({ timeline: undefined, time: undefined, era: undefined });
        if (next === 'fictional') onChange({ time: undefined, era: undefined, timeline: { epochLabel: DEFAULT_EPOCH_LABEL, anchorReal: today(), anchorWorld: '' } });
        if (next === 'custom') {
            // 從世界那邊的現在起（之後在「現在是」改成想要的年份）
            const now = Date.now();
            onChange({ timeline: undefined, time: { source: 'custom', flow: 'flowing', customStart: calendarWallNow(world.timezone || undefined, undefined, now), anchorAt: now } });
        }
        trackEvent('改世界历法', { 历法: next === 'real' ? '现实' : next === 'custom' ? '自定义' : '架空' });
    };

    return (
        <div className="space-y-2" data-world-time>
            <div className="flex items-center gap-2">
                <span className="text-[11px] font-bold text-slate-400 shrink-0 w-8">曆法</span>
                <div role="radiogroup" aria-label={`${world.name}的曆法`} className="flex rounded-full bg-slate-100 p-1 text-[12px]">
                    {([['real', '現實'], ['custom', '自定義'], ['fictional', '架空']] as const).map(([v, text]) => (
                        <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => pick(v)} className={pill(mode === v)}>{text}</button>
                    ))}
                </div>
            </div>
            {mode !== 'fictional' && (
                <div>
                    <div className="flex items-center gap-2">
                        <span className="text-[11px] font-bold text-slate-400 shrink-0 w-8">時區</span>
                        <select aria-label={`${world.name}的時區`} value={world.timezone || ''} onChange={e => onChange({ timezone: e.target.value || undefined })}
                            className="flex-1 min-w-0 bg-slate-50 border border-slate-200/60 rounded-xl px-2.5 py-1.5 text-[12px] text-slate-600">
                            <option value="">沒設（各看各的）</option>
                            {COMMON_TIMEZONES.map(tz => <option key={tz.id} value={tz.id}>{tz.label}</option>)}
                        </select>
                    </div>
                    {world.timezone && <p className="mt-1 pl-10 text-[10px] leading-relaxed text-slate-400" data-world-tz-hint>這是這個世界的預設。成員自己開了「自定義時區」的照自己的，沒開的才跟這裡。</p>}
                </div>
            )}
            {mode === 'custom' && world.time && <WorldCustomTime world={world} time={world.time} onChange={onChange} />}
            {mode === 'fictional' && (
                <div className="rounded-2xl bg-slate-50 border border-slate-100 p-3 space-y-2">
                    <div>
                        <label className="text-[10px] font-bold text-slate-400 block mb-1">年份怎麼寫（{'{年}'} 換成數字）</label>
                        <input value={epoch} onChange={e => setEpoch(e.target.value)} onBlur={() => commit({ epochLabel: epoch.trim() || DEFAULT_EPOCH_LABEL })} aria-label="年份寫法"
                            placeholder={DEFAULT_EPOCH_LABEL} className="w-full bg-white border border-slate-200/60 rounded-xl px-2.5 py-1.5 text-[12px] text-slate-700 outline-none" />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        <div>
                            <label className="text-[10px] font-bold text-slate-400 block mb-1">現實的這一天</label>
                            <input type="date" value={anchorReal} onChange={e => setAnchorReal(e.target.value)} onBlur={() => commit({ anchorReal })} aria-label="現實的這一天"
                                className="w-full bg-white border border-slate-200/60 rounded-xl px-2.5 py-1.5 text-[12px] text-slate-700 outline-none" />
                        </div>
                        <div>
                            <label className="text-[10px] font-bold text-slate-400 block mb-1">是時間線裡的</label>
                            <input type="date" value={anchorWorld} onChange={e => setAnchorWorld(e.target.value)} onBlur={() => commit({ anchorWorld })} aria-label="時間線裡的這一天"
                                className="w-full bg-white border border-slate-200/60 rounded-xl px-2.5 py-1.5 text-[12px] text-slate-700 outline-none" />
                        </div>
                    </div>
                    <label className="flex items-center justify-between gap-3 text-[11px] text-slate-500">
                        <span>日期後面寫星期</span>
                        <button type="button" role="switch" aria-checked={!!tl.showWeekday} onClick={() => commit({ showWeekday: !tl.showWeekday })}
                            className={`w-10 h-6 rounded-full transition-colors relative shrink-0 ${tl.showWeekday ? 'bg-primary' : 'bg-slate-200'}`}>
                            <div className={`absolute top-0.5 left-0 w-5 h-5 bg-white rounded-full shadow-md transition-transform ${tl.showWeekday ? 'translate-x-[18px]' : 'translate-x-0.5'}`}></div>
                        </button>
                    </label>
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                        {live ? `現在是 ${preview}。` : '填好對應點才生效：現實的某一天等於時間線裡的某一天，之後照公曆往下算，只換年份寫法。'}
                        這個世界的人日期一律照這套寫，不看時區、沒有節假日。
                    </p>
                </div>
            )}
            <div className="pt-1" data-world-location>
                <LocationFields compact labelPrefix={`${world.name}的`}
                    city={world.locationCity} name={world.locationName}
                    cityPlaceholder="沒設（成員各看各的）"
                    onChange={patch => onChange(patch)}
                    timezone={fictional ? undefined : world.timezone}
                    onApplyTimezone={fictional ? undefined : tz => onChange({ timezone: tz })}
                />
                {world.locationCity && <p className="mt-1 text-[10px] leading-relaxed text-slate-400">這是這個世界的預設：成員的天氣照這座城查。成員自己填了「所在城市」的照自己的。</p>}
            </div>
        </div>
    );
};

/** 世界的「現在是」、流動／靜止、跳轉、年份寫法、自己設了時間的聊天 */
const WorldCustomTime: React.FC<{ world: CharacterGroup; time: DateStoryTime; onChange: (patch: Patch) => void }> = ({ world, time, onChange }) => {
    const { characters, userProfileBase, updateLine, addToast } = useOS();
    const tz = world.timezone || undefined;
    const era = eraCalendar(world.era);
    const [showJump, setShowJump] = useState(false);
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);
    const clock = clockFromTime(time, tz, Date.now());
    const storyNow = clock?.now ?? null;
    const whereLabel = tz ? `${tzShortLabel(tz)}的時間` : '你手機的時區';
    const jumps = jumpCount(time);

    const save = (next: DateStoryTime | undefined) => {
        // 這裡只有自定義：切回真實要回到上面的「現實」
        if (!next || next.source !== 'custom') return;
        onChange({ time: next });
    };

    // 世界裡的聊天線（主線、別張身份卡那條），小號不列
    const lines = useMemo(() => {
        const out: Array<{ key: string; label: string; view: CharacterProfile }> = [];
        for (const c of characters) {
            if (c.groupId !== world.id || isAltChar(c)) continue;
            const keys = knownPersonaKeysOf(c);
            for (const key of keys.length ? keys : [undefined]) {
                const view = key === undefined ? c : lineView(c, lineFor(c, key));
                const persona = key && keys.length > 1 ? personaNameForKey(userProfileBase, key) : '';
                out.push({ key: `${c.id}|${key ?? ''}`, label: persona ? `${c.name}（和${persona}）` : c.name, view });
            }
        }
        return out;
    }, [characters, world.id, userProfileBase]);
    const own = linesWithOwnTime(lines.map(l => l.view));
    const ownLabels = lines.filter(l => own.includes(l.view)).map(l => l.label);

    // 成員那邊現在幾點（2026-12-30，Liora：在國外的角色看不出換算了沒）：跟著世界的人照各自的時區分組，
    // 同一刻寫成各地的牆上時間；旅行中的照目的地（旅行照故事的日子判斷，utils/timezone.ts 的 activeCharTrip）
    const dev = deviceTimeZone();
    const memberTimes = (() => {
        if (storyNow == null) return [];
        const groups = new Map<string, { key: string; tz?: string; label: string; names: string[] }>();
        for (const c of characters) {
            if (c.groupId !== world.id || isAltChar(c)) continue;
            const mine = lines.filter(l => l.view.id === c.id);
            if (mine.length && mine.every(l => hasOwnChatTime(l.view.chatTime))) continue;
            const zone = resolveCharTimeZone(c);
            const note = charTimeZoneLabel(c);
            const key = zone || dev || 'device';
            const label = zone ? tzPlaceLabel(zone) : `${dev ? tzShortLabel(dev) : '你手機的時區'}（跟手機）`;
            const g = groups.get(key) || { key, tz: zone, label, names: [] };
            g.names.push(note?.source === 'trip' ? `${c.name}（旅行中・${note.place}）` : c.name);
            groups.set(key, g);
        }
        const worldKey = tz || dev || 'device';
        return [...groups.values()]
            .sort((a, b) => (a.key === worldKey ? -1 : b.key === worldKey ? 1 : a.label.localeCompare(b.label)))
            .map(g => ({ ...g, time: era ? formatCalendarText(storyNow, g.tz, era, { time: true }) : formatStoryClock({ now: storyNow }, g.tz) }));
    })();
    const [confirmReset, setConfirmReset] = useState(false);
    const resetAll = () => {
        for (const view of own) updateLine(view, { chatTime: undefined });
        setConfirmReset(false);
        addToast(`${own.length} 條聊天改回跟著世界的時間`, 'success');
        trackEvent('世界时间改回跟着世界', { 数量: own.length > 10 ? '10以上' : own.length > 3 ? '4到10' : '1到3' });
    };

    return (
        <div className="rounded-2xl bg-slate-50 border border-slate-100 p-3 space-y-3" data-world-custom-time>
            <TimeModeFields value={time} onChange={save} tz={tz} timeline={era} hideSource
                fieldNote={`照${whereLabel}填。成員自己設了時區的，換算成他那邊的時間。`}
                onNowCommitted={() => addToast(`「${world.name}」的時間已更新`, 'success')} />
            <button type="button" onClick={() => setShowJump(true)} data-world-time-jump
                className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left active:scale-[0.99] transition">
                <span className="text-[11px] font-bold text-slate-600">時間跳轉</span>
                <span className="text-[10px] text-slate-400">{jumps ? `跳過 ${jumps} 次` : '整個世界一起跳'}</span>
            </button>
            <EraField world={world} onChange={onChange} />
            <p className="text-[10px] text-slate-400 leading-relaxed">
                世界裡沒自己設時間的聊天都跟著這裡（私聊、見面、群聊、角色私聊、電話、主動消息）。在某條聊天裡跳時間，只有那條聊天自己往前走，世界和其他人不動。
                日程的「今天」也是這裡的日子，換了年份要重新生成。
            </p>
            {memberTimes.length > 0 && (
                <div className="rounded-xl bg-white border border-slate-200/70 px-3 py-2.5 space-y-2" data-world-member-times>
                    <p className="text-[11px] font-bold text-slate-600">成員那邊現在幾點</p>
                    {memberTimes.map(g => (
                        <div key={g.key} className="space-y-0.5">
                            <div className="flex items-baseline justify-between gap-3 text-[11px]">
                                <span className="font-bold text-slate-500 shrink-0">{g.label}</span>
                                <span className="text-slate-700 tabular-nums text-right">{g.time}</span>
                            </div>
                            <p className="text-[10px] text-slate-400 leading-relaxed">{g.names.join('、')}</p>
                        </div>
                    ))}
                    <p className="text-[10px] text-slate-400 leading-relaxed">同一刻在各地的時間。時區在角色頁改；旅行中照目的地，旅行照故事裡的日子算。</p>
                </div>
            )}
            {ownLabels.length > 0 && (
                <div className="rounded-xl bg-white border border-slate-200/70 px-3 py-2.5 space-y-1.5" data-world-own-lines>
                    <p className="text-[11px] text-slate-600 leading-relaxed">
                        <span className="font-bold">{ownLabels.length} 條聊天自己設了時間</span>，不跟著世界：{ownLabels.slice(0, 6).join('、')}{ownLabels.length > 6 ? ` 等 ${ownLabels.length} 條` : ''}。
                    </p>
                    {confirmReset ? (
                        <div className="flex items-center gap-2">
                            <span className="text-[10px] text-slate-500 flex-1">它們自己設的時間和跳過的紀錄都會拿掉。</span>
                            <button type="button" onClick={() => setConfirmReset(false)} className="rounded-full px-3 py-1 text-[11px] font-bold text-slate-500 bg-slate-100">先不要</button>
                            <button type="button" onClick={resetAll} className="rounded-full px-3 py-1 text-[11px] font-bold text-white bg-primary">確定改回</button>
                        </div>
                    ) : (
                        <button type="button" onClick={() => setConfirmReset(true)} className="text-[11px] font-bold text-primary underline underline-offset-2">全部改回跟著世界</button>
                    )}
                </div>
            )}
            {showJump && createPortal(
                <div className="fixed inset-0 z-[200] flex flex-col bg-slate-50 animate-slide-up" onClick={e => e.stopPropagation()}>
                    <div className="min-h-16 flex items-center justify-between px-4 pb-2 border-b border-slate-200 bg-white shrink-0" style={{ paddingTop: 'max(0.5rem, var(--safe-top))' }}>
                        <button onClick={() => setShowJump(false)} className="p-2 -ml-2 text-slate-600 active:scale-95 transition-transform" aria-label="返回">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                        </button>
                        <span className="font-bold text-slate-700">{world.name} · 時間跳轉</span>
                        <div className="w-8"></div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-5" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 2rem)' }}>
                        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm px-4 py-4">
                            <TimeJumpPanel
                                storyNow={storyNow}
                                tz={tz}
                                timeline={era}
                                scopeNote="整個世界一起跳：世界裡跟著世界時間的聊天都跟著走；自己設了時間的不動。"
                                jumps={jumpsOf(time).map(j => ({ ...j })).reverse()}
                                onJump={to => {
                                    const now = Date.now();
                                    const c = clockFromTime(time, tz, now);
                                    onChange({ time: withJump(time, { id: newJumpId(), at: now, to, from: c?.now ?? now, frozen: !!c?.frozen, by: 'user' }) });
                                    trackEvent('时间跳转', { 场景: '世界', 来源: '手动', 私聊一起跳: '否' });
                                    addToast(`「${world.name}」跳到 ${formatStoryClock({ now: to }, tz, era)}`, 'success');
                                }}
                                onUndo={jump => {
                                    const next = withoutJump(time, jump.id);
                                    if (next) onChange({ time: next });
                                    addToast(jump.kind ? '已撤回這次改動' : '已撤回這次跳轉', 'success');
                                }}
                            />
                        </div>
                    </div>
                </div>,
                document.body,
            )}
        </div>
    );
};

/** 年份寫法：公元／民國／自己寫年號 */
const EraField: React.FC<{ world: CharacterGroup; onChange: (patch: Patch) => void }> = ({ world, onChange }) => {
    const style: 'ad' | WorldEra['style'] = world.era?.style ?? 'ad';
    const [label, setLabel] = useState(world.era?.style === 'custom' ? world.era.label || '' : '');
    const [start, setStart] = useState(world.era?.style === 'custom' && world.era.start ? String(world.era.start) : '');
    useEffect(() => {
        setLabel(world.era?.style === 'custom' ? world.era.label || '' : '');
        setStart(world.era?.style === 'custom' && world.era.start ? String(world.era.start) : '');
    }, [world.id, world.era?.style, world.era?.label, world.era?.start]);
    const commitCustom = (nextLabel = label, nextStart = start) => {
        const n = Number(nextStart);
        onChange({ era: { style: 'custom', label: nextLabel.trim(), ...(Number.isFinite(n) && nextStart.trim() ? { start: Math.trunc(n) } : {}) } });
    };
    const pick = (v: 'ad' | WorldEra['style']) => {
        if (v === style) return;
        if (v === 'ad') onChange({ era: undefined });
        else if (v === 'roc') onChange({ era: { style: 'roc' } });
        else commitCustom(label || '昭和 {年} 年', start || '1926');
        trackEvent('改世界年份写法', { 写法: v === 'ad' ? '公元' : v === 'roc' ? '民国' : '自己写' });
    };
    const cal = eraCalendar(world.era);
    const sample = cal ? formatCalendarText(Date.UTC(1931, 2, 25, 12), 'UTC', cal, { time: false }) : '';
    return (
        <div className="space-y-2" data-world-era>
            <div className="flex items-center justify-between gap-3">
                <span className="text-[11px] text-slate-500 font-bold">年份寫法</span>
                <div role="radiogroup" aria-label="年份寫法" className="flex rounded-full bg-slate-100 p-1 text-[12px]">
                    {([['ad', '公元'], ['roc', '民國'], ['custom', '自己寫']] as const).map(([v, text]) => (
                        <button key={v} type="button" role="radio" aria-checked={style === v} onClick={() => pick(v)} className={pill(style === v)}>{text}</button>
                    ))}
                </div>
            </div>
            {style === 'custom' && (
                <div className="grid gap-2" style={{ gridTemplateColumns: 'minmax(0,1fr) 6.5rem' }}>
                    <div>
                        <label className="text-[10px] font-bold text-slate-400 block mb-1">怎麼寫（{'{年}'} 換成第幾年）</label>
                        <input value={label} onChange={e => setLabel(e.target.value)} onBlur={() => commitCustom()} aria-label="年號寫法" placeholder="昭和 {年} 年"
                            className="w-full bg-white border border-slate-200/60 rounded-xl px-2.5 py-1.5 text-[12px] text-slate-700 outline-none" />
                    </div>
                    <div>
                        <label className="text-[10px] font-bold text-slate-400 block mb-1">元年是公元</label>
                        <input value={start} onChange={e => setStart(e.target.value.replace(/[^\d-]/g, ''))} onBlur={() => commitCustom()} aria-label="元年是公元哪一年" inputMode="numeric" placeholder="1926"
                            className="w-full bg-white border border-slate-200/60 rounded-xl px-2.5 py-1.5 text-[12px] text-slate-700 tabular-nums outline-none" />
                    </div>
                </div>
            )}
            <p className="text-[10px] text-slate-400 leading-relaxed">
                {style === 'ad' && '日期照公元寫。'}
                {style !== 'ad' && (cal ? `角色看到的日期寫成「${sample}」這樣（例：公元 1931 年）；元年以前照公元寫。記錄上的時間戳照舊是公元。` : '填好寫法和元年才生效。')}
            </p>
        </div>
    );
};

export default WorldTimeEditor;
