import React, { useEffect, useState } from 'react';
import type { DateStoryTime, WorldTimeline } from '../../types';
import { nowInTimeZone } from '../../utils/timezone';
import { formatEpochYear, isEraCalendar } from '../../utils/worldCalendar';
import { jumpsOf } from '../../utils/timeJump';
import { backfillOption, backfillStoryAt, editTimeFlow, editTimeNow, editTimeSource, fieldTzOf, flowElapsedText, flowSince, nowFieldText, setBackfill, timeModeView, type TimeEditContext } from '../../utils/timeModeEdit';
import { formatCalendarClock } from '../../utils/worldCalendar';

/**
 * 「時間模式」那幾格（plans/time-system.md 第 2b 節）：來源 真實／自定義（見面多一檔 關閉）× 流動／靜止 × 現在幾點。
 * 見面設定、聊天設定、群聊、角色私聊共用，存去哪各自管；這裡只畫欄位、回報改動。
 *
 * 只有一個時間（2026-12-27，網友回報上面一個起點、下面一個「現在是」看不懂）：那一格就是「故事裡現在幾點」，
 * 改它、切流動靜止、切來源都是從現在起，之前的訊息照原本的時間（怎麼改在 utils/timeModeEdit.ts）。
 *
 * 流動中那一行（2026-12-30，Liora：掛流動過了幾天，那格看起來像當初填的值、看不出走到幾點）：
 * 那格本來就跟著走（每 10 秒重算），底下再寫「流動中：從 X 起，已經走了多久」，一看就知道是活的。
 *
 * 以前的也照故事時間往前推（2027-01-01，Liora：聊了一陣子才設自訂時間，之前聊的還照現實那天記）：
 * 第一次改成故事時間以前聊的，勾了就照那段往前推；隨時能取消（utils/timeModeEdit.ts 的 backfillOption／setBackfill）。
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** 現實的某一刻（你手機的時間），短寫：同一年不寫年份 */
const realShort = (ms: number): string => {
    const d = new Date(ms);
    const year = d.getFullYear() === new Date().getFullYear() ? '' : `${d.getFullYear()}/`;
    return `${year}${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
/** 角色那邊此刻的牆上時間 */
export const charWallNow = (tz?: string): string => {
    const d = nowInTimeZone(tz, new Date());
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export const DEFAULT_TIME_MODE: DateStoryTime = { source: 'real', flow: 'flowing' };

export const Segment = <T extends string>({ value, options, onPick, label }: {
    value: T; options: readonly (readonly [T, string])[]; onPick: (v: T) => void; label: string;
}) => (
    <div role="radiogroup" aria-label={label} className="flex rounded-full bg-slate-100 p-1 text-xs w-fit">
        {options.map(([v, text]) => (
            <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => onPick(v)}
                className={`rounded-full px-3 py-1 transition ${value === v ? 'bg-white text-primary font-bold shadow-sm' : 'text-slate-400'}`}>{text}</button>
        ))}
    </div>
);

const TimeModeFields: React.FC<{
    /** 存的（或草稿的）設定；沒有＝真實＋流動 */
    value: DateStoryTime | undefined;
    /** undefined＝回到真實＋流動、沒有紀錄 */
    onChange: (next: DateStoryTime | undefined) => void;
    /** 角色的時區：「現在是」照它顯示、照它讀 */
    tz?: string;
    /** 給不給「關閉」（見面才有；私聊要角色沒時間概念是角色卡的「時間感知」） */
    allowOff?: boolean;
    /** 「現在是」改完存檔時叫一聲（見面那邊要跳 toast） */
    onNowCommitted?: () => void;
    /** 所在世界的架空曆法（utils/worldCalendar.ts）：時間照它填、照它顯示 */
    timeline?: WorldTimeline;
    /** 下一場見面（還沒開始）：沒有以前的訊息，改的是那場開始的時間 */
    template?: boolean;
    /** 這次打開之前就有的紀錄（沒給＝打開這頁時的那份）：之後改的再改就併成一筆 */
    keepJumpIds?: readonly string[];
    /** 「現在是」那格的名字 */
    nowLabel?: string;
    /** 「現在是」照哪個時區填、顯示（好幾個人的見面在同一個地方，utils/meetingPlace.ts）；沒給照 tz */
    fieldTz?: string;
    /** 「現在是」底下多一行（例如「照巴黎的時間」） */
    fieldNote?: string;
    /** 流動中那一行照哪份設定算（見面的下一場跟著私聊：私聊那份；沒給照 value） */
    liveValue?: DateStoryTime;
    /** 不給「時間來源」（世界的自定義時間：只有自定義，回現實在世界的曆法那裡切） */
    hideSource?: boolean;
    /** 不給「以前聊的也照故事時間往前推」（見面跟著私聊時：那是私聊的設定，要在私聊勾） */
    hideBackfill?: boolean;
}> = ({ value, onChange, tz, allowOff, onNowCommitted, timeline, template, keepJumpIds, nowLabel, fieldTz, fieldNote, liveValue, hideSource, hideBackfill }) => {
    // 打開這頁時就有的紀錄：之後在這裡改出來的段再改就併成一筆（來回切不會留一串）
    const [mountKeep] = useState(() => jumpsOf(value).map(j => j.id));
    const keep = keepJumpIds ?? mountKeep;
    // 流動的時間每 10 秒重算（顯示到分鐘，故事裡的整分不一定對在現實的整分上）
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 10_000); return () => clearInterval(t); }, []);
    const ctx = (): TimeEditContext => ({ tz, timeline, realNow: Date.now(), keepJumpIds: keep, template, ...(fieldTz ? { fieldTz } : {}) });
    const view = timeModeView(value, ctx());
    const shown = nowFieldText(view.now, fieldTzOf(ctx()), timeline);
    // 流動中：從哪裡起、走了多久（範本照 liveValue：下一場跟著私聊時看私聊那份）
    const live = liveValue !== undefined ? flowSince(liveValue, { ...ctx(), template: false }) : flowSince(value, ctx());
    const liveTz = liveValue !== undefined ? tz : fieldTzOf(ctx());
    const liveElapsed = live ? flowElapsedText(Date.now() - live.since) : '';
    // 正在改「現在是」：改完（失焦）才存，改到一半不被走動的時間蓋掉
    const [typing, setTyping] = useState<string | null>(null);

    const apply = (next: DateStoryTime | undefined | null) => { if (next !== null) onChange(next); };
    const commitNow = () => {
        const typed = typing;
        setTyping(null);
        if (typed === null) return;
        const next = editTimeNow(value, typed, ctx());
        if (next === null) return;
        onChange(next);
        onNowCommitted?.();
    };
    const sourceOptions = allowOff
        ? ([['real', '真實'], ['custom', '自定義'], ['off', '關閉']] as const)
        : ([['real', '真實'], ['custom', '自定義']] as const);
    const off = view.source === 'off';
    const year = timeline ? formatEpochYear(timeline, Number(shown.slice(0, 4))) : '';
    // 以前的也照故事時間往前推：第一段之前原本照現實才給（已經開著的照樣給，才關得掉）
    const backfill = view.source === 'custom' && !hideBackfill ? backfillOption(value, ctx()) : null;
    const backfillCut = backfill ? realShort(backfill.jump.at) : '';
    const backfillStory = backfill ? formatCalendarClock(backfillStoryAt(backfill.jump, backfill.jump.at), fieldTzOf(ctx()), timeline) : '';

    return (
        <div className="space-y-3">
            {!hideSource && (
                <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500 font-bold">時間來源</span>
                    <Segment value={view.source} options={sourceOptions} onPick={source => apply(editTimeSource(value, source, ctx()))} label="時間來源" />
                </div>
            )}
            {off && <p className="text-[10px] text-slate-400 leading-relaxed">關閉：提示詞不帶時間，記錄也不標時間戳，劇情脫離現實時間線（純架空）。</p>}
            {view.source === 'custom' && (
                <div className="space-y-1.5" data-time-now-field>
                    <div className="flex items-center justify-between gap-3">
                        <span className="shrink-0 text-[11px] text-slate-500 font-bold">{nowLabel ?? (template ? '從幾點開始' : '現在是')}</span>
                        <input type="datetime-local" value={typing ?? shown}
                            onChange={e => setTyping(e.target.value)} onBlur={commitNow}
                            onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                            aria-label={nowLabel ?? (template ? '從幾點開始' : '現在是')}
                            className="min-w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 tabular-nums focus:outline-none focus:ring-1 focus:ring-primary/30" />
                    </div>
                    {live && (
                        <p className="flex items-start gap-1.5 text-[11px] text-slate-500 leading-relaxed" data-time-flow-status>
                            <span className="animate-pulse shrink-0" aria-hidden style={{ width: 6, height: 6, borderRadius: 9999, background: '#10b981', marginTop: 6 }} />
                            <span>
                                流動中：{liveElapsed
                                    ? <>從 <span className="font-bold text-slate-600 tabular-nums">{formatCalendarClock(live.from, liveTz, timeline)}</span> 起，已經走了 <span className="font-bold text-slate-600">{liveElapsed}</span>，上面這格跟著走。</>
                                    : <>從上面這個時間開始跟著現實往前走。</>}
                            </span>
                        </p>
                    )}
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                        {template ? '這場見面開始時從這個時間起。' : '改這裡＝從現在起變成填的時間；之前的訊息照原本的時間。'}
                        {timeline && !isEraCalendar(timeline) && `照這個世界的曆法填，年份寫成「${year}」。`}
                        {isEraCalendar(timeline) && year !== `${shown.slice(0, 4).replace(/^0+/, '')} 年` && `年份填公元，這個世界寫成「${year}」。`}
                        {fieldNote && !template && fieldNote}
                    </p>
                </div>
            )}
            {!off && (
                <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500 font-bold">時間</span>
                    <Segment value={view.flow} options={[['flowing', '流動'], ['frozen', '靜止']] as const} onPick={flow => apply(editTimeFlow(value, flow, ctx()))} label="時間流動" />
                </div>
            )}
            {backfill && (
                <label className="flex items-start gap-2 rounded-xl bg-slate-50 px-3 py-2.5 cursor-pointer" data-time-backfill>
                    <input type="checkbox" checked={backfill.on} onChange={e => apply(setBackfill(value, e.target.checked))}
                        className="shrink-0" style={{ width: 16, height: 16, marginTop: 1, accentColor: 'hsl(var(--primary-hue), var(--primary-sat), var(--primary-lightness))' }} />
                    <span className="min-w-0 space-y-0.5">
                        <span className="block text-[12px] font-bold text-slate-600">以前聊的也照故事時間往前推</span>
                        <span className="block text-[10px] text-slate-400 leading-relaxed">
                            {backfill.on
                                ? (backfill.jump.frozen
                                    ? <>現實 {backfillCut} 以前聊的都算在 {backfillStory}（靜止）。</>
                                    : <>現實 {backfillCut} 那刻是故事裡的 {backfillStory}，更早聊的照著往前推。</>)
                                : <>現實 {backfillCut} 才改成故事的時間，那以前聊的還照現實那天算。</>}
                            記憶上的日期跟著換；已經寫好的記憶內文不會改，要自己改。
                        </span>
                    </span>
                </label>
            )}
        </div>
    );
};

export default TimeModeFields;
