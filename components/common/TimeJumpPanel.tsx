import React, { useEffect, useMemo, useState } from 'react';
import type { StoryTimeJump, WorldTimeline } from '../../types';
import { formatCalendarClock, calendarWallNow } from '../../utils/worldCalendar';
import { jumpTarget, QUICK_JUMPS, type JumpSpec } from '../../utils/timeJump';

/**
 * 時間跳轉那一塊（plans/time-jump.md）：故事裡現在幾點、快捷鍵、自己填、跳轉紀錄與撤回。
 * 見面的「時間」頁、私聊設定、劇情共用；存去哪由外面管（utils/timeJumpRun.ts）。
 */

const UNITS = [['minutes', '分鐘', 1], ['hours', '小時', 60], ['days', '天', 1440], ['weeks', '週', 10080]] as const;
type Unit = typeof UNITS[number][0];

export interface TimeJumpRecord extends StoryTimeJump {
    /** 存在私聊時鐘上（見面跟著私聊時）：紀錄上註一句 */
    host?: 'story' | 'chat';
    /** 見面那筆，私聊也跟著往前跳了（utils/timeJumpRun.ts 的 mirrorOf） */
    chatToo?: boolean;
    /** 好幾個人的見面：這幾位的私聊也跟著跳了 */
    alsoNames?: string[];
}

/** 紀錄底下那行：誰跳的、跳到哪裡（私聊設定裡列的是私聊時鐘：見面帶過來的標出來） */
const jumpNote = (j: TimeJumpRecord): string => {
    if (j.catchUp) return '見面結束時私聊接上見面的時間';
    // 在時間設定那幾格改的（utils/timeModeEdit.ts）
    if (j.kind === 'real') return `在時間設定裡切回真實${j.frozen ? '（停住）' : ''}`;
    if (j.kind === 'setting') return j.to === j.from ? `在時間設定裡切成${j.frozen ? '靜止' : '流動'}` : `在時間設定裡改了時間${j.frozen ? '（停住）' : ''}`;
    const who = j.by === 'ai' ? 'AI 寫到時間往前跳' : '你按的';
    const where = j.host === 'chat' || j.chatToo ? '・私聊一起跳'
        : !j.host && (j.mirrorOf || j.storyId) ? '・在見面裡跳的'
            : '';
    const also = j.alsoNames?.length ? `・${j.alsoNames.join('、')}的私聊也跟著跳` : '';
    return who + where + also;
};

const TimeJumpPanel: React.FC<{
    /** 故事裡現在的時刻；null＝不能跳（看 disabledReason） */
    storyNow: number | null;
    tz?: string;
    timeline?: WorldTimeline;
    disabledReason?: string;
    /** 跳了會動到哪裡（例如「私聊也一起跳」） */
    scopeNote?: string;
    jumps: TimeJumpRecord[];
    onJump: (to: number) => Promise<void> | void;
    onUndo: (jump: TimeJumpRecord) => Promise<void> | void;
    /** 暗色底（劇情頁是亮的、見面頁也是亮的；預留） */
    busy?: boolean;
}> = ({ storyNow, tz, timeline, disabledReason, scopeNote, jumps, onJump, onUndo, busy }) => {
    const fmt = (ms: number) => formatCalendarClock(ms, tz, timeline);
    const [mode, setMode] = useState<'after' | 'at'>('after');
    const [amount, setAmount] = useState('3');
    const [unit, setUnit] = useState<Unit>('hours');
    const [wall, setWall] = useState('');
    const [working, setWorking] = useState(false);
    const [confirmUndo, setConfirmUndo] = useState<string | null>(null);
    useEffect(() => { if (storyNow !== null && !wall) setWall(calendarWallNow(tz, timeline, storyNow)); }, [storyNow, tz, timeline, wall]);

    const customSpec: JumpSpec | null = useMemo(() => {
        if (mode === 'at') return wall ? { kind: 'at', wall } : null;
        const n = Number(amount);
        if (!Number.isFinite(n) || n <= 0) return null;
        const per = UNITS.find(u => u[0] === unit)![2];
        return { kind: 'add', minutes: Math.round(n * per) };
    }, [mode, amount, unit, wall]);
    const customTarget = storyNow !== null && customSpec ? jumpTarget(storyNow, customSpec, tz, timeline) : NaN;

    const go = async (to: number) => {
        if (!Number.isFinite(to) || working || busy) return;
        setWorking(true);
        try { await onJump(to); } finally { setWorking(false); }
    };

    if (storyNow === null) {
        return <p className="text-[11px] text-slate-400 leading-relaxed">{disabledReason || '時間關著，不能跳轉。'}</p>;
    }
    const disabled = working || !!busy;

    return (
        <div className="space-y-4" data-time-jump>
            <div className="rounded-2xl bg-slate-50 border border-slate-100 px-4 py-3">
                <div className="text-[10px] font-bold text-slate-400">故事裡現在是</div>
                <div className="mt-0.5 text-base font-bold text-slate-700 tabular-nums">{fmt(storyNow)}</div>
                {scopeNote && <p className="mt-1.5 text-[10px] text-slate-400 leading-relaxed">{scopeNote}</p>}
            </div>

            <div>
                <div className="text-[11px] font-bold text-slate-500 mb-2">跳到</div>
                <div className="grid grid-cols-3 gap-2">
                    {QUICK_JUMPS.map(q => {
                        const to = jumpTarget(storyNow, q.spec, tz, timeline);
                        return (
                            <button key={q.label} type="button" disabled={disabled || !Number.isFinite(to)} onClick={() => void go(to)}
                                className="rounded-xl border border-slate-200 bg-white px-2 py-2 text-xs font-bold text-slate-600 active:scale-95 transition disabled:opacity-40">
                                {q.label}
                            </button>
                        );
                    })}
                </div>
            </div>

            <div className="space-y-2">
                <div className="flex rounded-full bg-slate-100 p-1 text-xs w-fit" role="radiogroup" aria-label="自己填">
                    {([['after', '過了多久'], ['at', '跳到某一刻']] as const).map(([v, text]) => (
                        <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => setMode(v)}
                            className={`rounded-full px-3 py-1 transition ${mode === v ? 'bg-white text-primary font-bold shadow-sm' : 'text-slate-400'}`}>{text}</button>
                    ))}
                </div>
                {mode === 'after' ? (
                    <div className="flex gap-2">
                        <input type="number" inputMode="decimal" min="0" step="any" value={amount} onChange={e => setAmount(e.target.value)} aria-label="過了多久"
                            className="w-24 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-1 focus:ring-primary/30" />
                        <select value={unit} onChange={e => setUnit(e.target.value as Unit)} aria-label="單位"
                            className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 focus:outline-none">
                            {UNITS.map(([v, text]) => <option key={v} value={v}>{text}</option>)}
                        </select>
                    </div>
                ) : (
                    <input type="datetime-local" value={wall} onChange={e => setWall(e.target.value)} aria-label="跳到的時刻"
                        className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700 focus:outline-none focus:ring-1 focus:ring-primary/30" />
                )}
                <div className="flex items-center justify-between gap-3">
                    <p className="text-[10px] text-slate-400 leading-relaxed">
                        {Number.isFinite(customTarget)
                            ? <>會跳到 <span className="font-bold text-slate-500">{fmt(customTarget)}</span>{customTarget < storyNow ? '（比現在早：往回調）' : ''}</>
                            : '填好時間看會跳到哪'}
                    </p>
                    <button type="button" disabled={disabled || !Number.isFinite(customTarget) || customTarget === storyNow} onClick={() => void go(customTarget)}
                        className="shrink-0 rounded-full bg-primary px-4 py-1.5 text-xs font-bold text-white active:scale-95 transition disabled:opacity-40">
                        {working ? '跳轉中…' : '跳轉'}
                    </button>
                </div>
            </div>

            <p className="text-[10px] text-slate-400 leading-relaxed">跳過之前的記錄留在原本的時間，之後照跳到的時刻往下算。你在故事裡寫「三小時後」「隔天早上」時，AI 也會自己把時間跳過去。在時間設定裡改的時間、切的流動／靜止也記在底下，一樣能撤回。</p>

            <div>
                <div className="text-[11px] font-bold text-slate-500 mb-2">跳轉紀錄</div>
                {jumps.length === 0 ? (
                    <p className="text-[10px] text-slate-400">還沒跳過。</p>
                ) : (
                    <ul className="space-y-2">
                        {jumps.map(j => (
                            <li key={j.id} className="flex items-start justify-between gap-3 rounded-xl border border-slate-100 bg-white px-3 py-2">
                                <div className="min-w-0 text-[11px] leading-relaxed text-slate-600">
                                    <div className="tabular-nums">{fmt(j.from)} → <span className="font-bold">{fmt(j.to)}</span></div>
                                    <div className="text-[10px] text-slate-400">{jumpNote(j)}</div>
                                </div>
                                {confirmUndo === j.id ? (
                                    <div className="flex shrink-0 gap-1">
                                        <button type="button" onClick={() => setConfirmUndo(null)} className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-500">不了</button>
                                        <button type="button" disabled={disabled} onClick={async () => { setConfirmUndo(null); setWorking(true); try { await onUndo(j); } finally { setWorking(false); } }}
                                            className="rounded-full bg-red-500 px-2.5 py-1 text-[10px] font-bold text-white disabled:opacity-40">撤回</button>
                                    </div>
                                ) : (
                                    <button type="button" onClick={() => setConfirmUndo(j.id)} className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-bold text-slate-500">撤回</button>
                                )}
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
};

export default TimeJumpPanel;
