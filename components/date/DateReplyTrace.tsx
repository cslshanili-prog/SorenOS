import React, { useEffect, useRef, useState } from 'react';
import type { Message } from '../../types';
import {
    addDateRerollPreset,
    countDateChars,
    DATE_REROLL_NOTE_MAX,
    DATE_REROLL_PRESET_NAME_MAX,
    loadDateRerollPresets,
    removeDateRerollPreset,
    type DateRerollPreset,
} from '../../utils/dateReply';
import type { DateLiveState } from '../../utils/dateLive';
import type { AiDisplayPart } from '../../utils/dateDisplayParts';
import { cleanDisplayText } from '../../utils/meetingPreset/display';
import DecorationFrame from './DecorationFrame';

/**
 * 見面回覆看得到「有沒有照預設在跑」（utils/dateReply.ts）：
 * - DateReplyTags：每則回覆上面一行 #第幾則 · 字數 · 時間 · 用的預設，有思考過程／原文就多兩顆可展開的
 * - DateLiveReply：生成中的那一則，照寫完的樣子顯示（開了串流才看得到字）
 * - DateRerollSheet：重新生成前可以寫一句哪裡不滿意；常用的可以存成「我的預設」
 */

const formatTime = (ts: number) => {
    const d = new Date(ts);
    return `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/** 1:05、12:30、1:02:03 */
export const formatElapsed = (ms: number): string => {
    const total = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const sec = String(total % 60).padStart(2, '0');
    return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

const tagClass = (light: boolean) => `rounded-md px-1.5 py-0.5 text-[10px] font-mono ${light ? 'bg-stone-100 text-stone-400' : 'bg-white/5 text-white/40'}`;

export const DateReplyTags: React.FC<{ msg: Message; index: number; light: boolean }> = ({ msg, index, light }) => {
    const [open, setOpen] = useState<'reasoning' | 'raw' | null>(null);
    const reasoning = typeof msg.metadata?.dateReasoning === 'string' ? msg.metadata.dateReasoning : '';
    const raw = typeof msg.metadata?.dateRaw === 'string' ? msg.metadata.dateRaw : '';
    const presetName = typeof msg.metadata?.datePresetName === 'string' ? msg.metadata.datePresetName : '';
    // 這則等了多久（第一個字多久出來）：生成時記的（plans/date-performance.md 第 6 節），舊訊息沒有
    const elapsedMs = typeof msg.metadata?.dateElapsedMs === 'number' ? msg.metadata.dateElapsedMs : undefined;
    const firstTokenMs = typeof msg.metadata?.dateFirstTokenMs === 'number' ? msg.metadata.dateFirstTokenMs : undefined;
    const toggle = (kind: 'reasoning' | 'raw') => setOpen(prev => (prev === kind ? null : kind));
    const pill = (kind: 'reasoning' | 'raw', label: string) => (
        <button type="button" onClick={(e) => { e.stopPropagation(); toggle(kind); }} aria-expanded={open === kind}
            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold transition ${open === kind
                ? (light ? 'bg-stone-700 text-white' : 'bg-white/80 text-slate-900')
                : (light ? 'bg-stone-100 text-stone-500' : 'bg-white/10 text-white/60')}`}>
            {label}
        </button>
    );
    return (
        <div className="date-reply-tags mb-3">
            <div className="flex flex-wrap items-center gap-1.5">
                <span className={tagClass(light)}>#{index}</span>
                <span className={tagClass(light)}>{countDateChars(msg.content || '')} 字</span>
                <span className={tagClass(light)}>{formatTime(msg.timestamp)}</span>
                {elapsedMs !== undefined && (
                    <span className={tagClass(light)} title={firstTokenMs !== undefined ? `第一個字 ${formatElapsed(firstTokenMs)} 出來` : undefined}>
                        耗時 {formatElapsed(elapsedMs)}{firstTokenMs !== undefined ? ` · 首字 ${formatElapsed(firstTokenMs)}` : ''}
                    </span>
                )}
                {presetName && <span className={`${tagClass(light)} max-w-[10rem] truncate`} title={presetName}>{presetName}</span>}
                {reasoning && pill('reasoning', '思考過程')}
                {raw && pill('raw', '原文')}
            </div>
            {open && (
                <pre className={`date-reply-trace mt-2 max-h-[45vh] overflow-y-auto whitespace-pre-wrap break-words rounded-xl p-3 font-sans text-[12px] leading-relaxed select-text ${light ? 'bg-stone-100 text-stone-500' : 'bg-white/5 text-white/60'}`}>
                    {open === 'reasoning' ? reasoning : raw}
                </pre>
            )}
        </div>
    );
};

/** 已等多久：自己每秒重畫，不帶著整則重畫 */
export const Elapsed: React.FC<{ since: number; until?: number }> = ({ since, until }) => {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        if (until) return;
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, [until]);
    return <>{formatElapsed((until ?? now) - since)}</>;
};

/** 還在寫的卡片：先給看寫到哪的字，寫好了（兩次之間沒再變）才換成真的卡片，不會一直重載 */
const draftCardText = (html: string): string => cleanDisplayText(html
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, ''))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n+/g, '\n')
    .trim()
    .slice(-320);

/**
 * 一則回覆的段落（文字行＋裝飾卡片），生成中那則和感知頁的開場共用；列表裡的每一則還多了語音鍵，在 DateSession 自己畫。
 * settled：這張卡片寫好了沒，沒寫好先給看字、不建 iframe（不給就當全部寫好了）。
 */
export const DateReplyParts: React.FC<{
    parts: AiDisplayPart[];
    light: boolean;
    decorationDarkCard: boolean;
    settled?: (htmlIndex: number, html: string) => boolean;
}> = ({ parts, light, decorationDarkCard, settled }) => {
    let htmlIndex = -1;
    return (
        <>
            {parts.map((part, partIdx) => {
                if (part.type === 'html') {
                    htmlIndex += 1;
                    return !settled || settled(htmlIndex, part.html) ? (
                        <div key={`html-${partIdx}`} className={`date-decoration-card ${decorationDarkCard ? 'rounded-2xl bg-[#1c1b22] px-3 py-px my-3' : ''}`}>
                            <DecorationFrame html={part.html} light={light && !decorationDarkCard} />
                        </div>
                    ) : (
                        <div key={`draft-${partIdx}`} className={`date-live-card-draft my-3 rounded-2xl px-3 py-2 ${light ? 'bg-stone-100/80 text-stone-400' : 'bg-white/5 text-white/40'}`}>
                            <div className="mb-1 text-[10px] font-bold tracking-widest">卡片寫到這裡…</div>
                            <p className="whitespace-pre-wrap break-words text-[12px] leading-relaxed">{draftCardText(part.html)}</p>
                        </div>
                    );
                }
                return part.lines.map((line, idx) => (
                    <p key={`${partIdx}-${idx}`}
                        className={`date-line ${line.isDialogue ? 'date-line-dialogue' : 'date-line-narration'} mb-4 last:mb-0 min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere] font-serif text-[18px] text-justify leading-loose tracking-wide pl-4 border-l-2 ${light
                            ? `border-stone-200 ${line.isDialogue ? 'text-stone-800' : 'text-stone-500'}`
                            : `drop-shadow-md border-white/10 ${line.isDialogue ? 'text-slate-100' : 'text-slate-400'}`}`}
                    >{line.text}</p>
                ));
            })}
        </>
    );
};

export interface DateLiveReplyProps {
    live: DateLiveState;
    /** 照寫完的樣子算好的段落；這一輪不給看正文（SAR 外殼）是 null */
    parts: AiDisplayPart[] | null;
    /** 觀測卡片（內建規則才有） */
    observation?: React.ReactNode;
    light: boolean;
    decorationDarkCard: boolean;
}

/**
 * 生成中的那一則（plans/date-performance.md 第 6 節）：照寫完的樣子顯示（存檔正則＋顯示正則＋補結尾標籤，
 * utils/dateLiveView.ts），上面一行寫著在想還是在寫、寫了幾字、等了多久；原生思考和原文收在兩顆小按鈕裡。
 */
export const DateLiveReply: React.FC<DateLiveReplyProps> = ({ live, parts, observation, light, decorationDarkCard }) => {
    const [open, setOpen] = useState<'reasoning' | 'raw' | null>(null);
    const htmls = (parts || []).flatMap(part => (part.type === 'html' ? [part.html] : []));
    // 跟上一份（上一次交出來的字）比：同一張卡片沒再變就是寫好了
    const historyRef = useRef<{ text: string; htmls: string[]; previous: string[] }>({ text: '', htmls: [], previous: [] });
    if (historyRef.current.text !== live.text) {
        historyRef.current = { text: live.text, htmls, previous: historyRef.current.htmls };
    }
    const previous = historyRef.current.previous;
    const visible = !!parts?.some(part => (part.type === 'html' ? part.html.trim() : part.lines.length > 0));
    const status = live.doneAt
        ? '寫好了，正在放上去'
        : visible ? '正在寫'
            : live.text ? '正在寫，還沒到正文'
                : live.reasoning ? '正在想'
                    : live.streaming ? '等第一個字' : '等回覆中（沒開串流，寫完才看得到）';
    const toggle = (kind: 'reasoning' | 'raw') => setOpen(prev => (prev === kind ? null : kind));
    const pill = (kind: 'reasoning' | 'raw', label: string) => (
        <button type="button" onClick={(e) => { e.stopPropagation(); toggle(kind); }} aria-expanded={open === kind}
            className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold transition ${open === kind
                ? (light ? 'bg-stone-700 text-white' : 'bg-white/80 text-slate-900')
                : (light ? 'bg-stone-100 text-stone-500' : 'bg-white/10 text-white/60')}`}>
            {label}
        </button>
    );
    return (
        <div className="date-live-reply mb-10" data-testid="date-live-reply" aria-live="polite">
            <div className="date-reply-tags mb-3">
                <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`inline-flex items-center gap-1.5 ${tagClass(light)}`}>
                        {!live.doneAt && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />}
                        {status}
                    </span>
                    {!!live.text && <span className={tagClass(light)}>已寫 {countDateChars(live.text)} 字</span>}
                    <span className={tagClass(light)}>{live.doneAt ? '共' : '已等'} <Elapsed since={live.startedAt} until={live.doneAt} /></span>
                    {!!live.reasoning && pill('reasoning', '思考過程')}
                    {!!live.text && !live.hide && pill('raw', '原文')}
                </div>
                {open && (
                    <pre className={`date-reply-trace mt-2 max-h-[45vh] overflow-y-auto whitespace-pre-wrap break-words rounded-xl p-3 font-sans text-[12px] leading-relaxed select-text ${light ? 'bg-stone-100 text-stone-500' : 'bg-white/5 text-white/60'}`}>
                        {open === 'reasoning' ? live.reasoning : live.text}
                    </pre>
                )}
            </div>
            {observation}
            {parts && <DateReplyParts parts={parts} light={light} decorationDarkCard={decorationDarkCard}
                settled={(index, html) => !!live.doneAt || previous[index] === html} />}
        </div>
    );
};

export const DateRerollSheet: React.FC<{ onCancel: () => void; onReroll: (note?: string) => void }> = ({ onCancel, onReroll }) => {
    const [note, setNote] = useState('');
    const [presets, setPresets] = useState<DateRerollPreset[]>(() => loadDateRerollPresets());
    const [naming, setNaming] = useState<string | null>(null);
    const [managing, setManaging] = useState(false);
    const saveCurrent = () => {
        if (naming === null) return;
        setPresets(prev => addDateRerollPreset(prev, naming, note));
        setNaming(null);
    };
    return (
        <div className="fixed inset-0 z-[200] flex items-end justify-center bg-black/40" onClick={onCancel}>
            <div className="w-full max-w-md rounded-t-3xl bg-white p-5 text-slate-700" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 1.25rem)' }} onClick={e => e.stopPropagation()}>
                <h3 className="text-base font-bold">重新生成</h3>
                <p className="mt-1 text-[12px] leading-relaxed text-slate-400">可以說一下上一版哪裡不滿意、這次想要怎樣。留空就直接重 Roll。</p>

                {presets.length > 0 && (
                    <div className="mt-4">
                        <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-slate-400">我的預設</span>
                            <button type="button" onClick={() => setManaging(prev => !prev)} className="text-[12px] font-bold text-slate-500">{managing ? '完成' : '管理'}</button>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                            {presets.map(preset => (
                                <span key={preset.id} className="inline-flex items-center rounded-full border border-slate-200">
                                    <button type="button" disabled={managing} onClick={() => setNote(preset.text)} title={preset.text}
                                        className="max-w-[12rem] truncate px-3 py-1 text-[12px] text-slate-600 active:bg-slate-50 disabled:opacity-60">{preset.name}</button>
                                    {managing && (
                                        <button type="button" aria-label={`刪除 ${preset.name}`} onClick={() => setPresets(prev => removeDateRerollPreset(prev, preset.id))}
                                            className="pr-2.5 text-[13px] leading-none text-red-400">×</button>
                                    )}
                                </span>
                            ))}
                        </div>
                    </div>
                )}

                <textarea value={note} onChange={e => setNote(e.target.value.slice(0, DATE_REROLL_NOTE_MAX))} rows={4}
                    placeholder="例：太短了，也沒照預設輸出標題卡片"
                    className="mt-4 w-full resize-none rounded-2xl border border-slate-200 px-3 py-2 text-[13px] leading-relaxed outline-none focus:border-slate-400" />

                {naming === null ? (
                    <div className="mt-1 flex justify-end">
                        <button type="button" disabled={!note.trim()} onClick={() => setNaming('')}
                            className="text-[12px] font-bold text-slate-500 disabled:opacity-40">+ 存為預設</button>
                    </div>
                ) : (
                    <div className="mt-2 flex items-center gap-2">
                        <input value={naming} autoFocus onChange={e => setNaming(e.target.value.slice(0, DATE_REROLL_PRESET_NAME_MAX))}
                            onKeyDown={e => { if (e.key === 'Enter') saveCurrent(); }}
                            placeholder="取個名字（留空用說明開頭）"
                            className="min-w-0 flex-1 rounded-xl border border-slate-200 px-3 py-1.5 text-[12px] outline-none focus:border-slate-400" />
                        <button type="button" onClick={() => setNaming(null)} className="text-[12px] text-slate-400">取消</button>
                        <button type="button" onClick={saveCurrent} className="rounded-xl bg-slate-800 px-3 py-1.5 text-[12px] font-bold text-white">存</button>
                    </div>
                )}

                <div className="mt-3 grid grid-cols-[auto_1fr_1fr] gap-2">
                    <button type="button" onClick={onCancel} className="rounded-2xl border border-slate-200 px-4 py-2.5 text-[13px] font-bold text-slate-500">取消</button>
                    <button type="button" onClick={() => onReroll()} className="rounded-2xl border border-slate-300 py-2.5 text-[13px] font-bold text-slate-700">直接重 Roll</button>
                    <button type="button" disabled={!note.trim()} onClick={() => onReroll(note)} className="rounded-2xl bg-slate-800 py-2.5 text-[13px] font-bold text-white disabled:opacity-40">附說明重 Roll</button>
                </div>
            </div>
        </div>
    );
};
