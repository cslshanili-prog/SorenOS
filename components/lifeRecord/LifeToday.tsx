/**
 * 生活紀錄的第一頁（plans/life-record.md 第 3 節）：週曆（展開是整月）、行事曆的待辦、每個模組一張卡。
 * 卡片點了進模組頁，右上的 ＋ 直接記一筆；還沒到的日子只能看、不能記。
 */
import React, { useMemo } from 'react';
import { CheckCircle, Circle, DotsThree, CaretLeft, CaretRight, Plus, X } from '@phosphor-icons/react';
import type { CalendarEvent, LifeRecordModule } from '../../types';
import { addMonths, dayTitle, monthGrid, monthKeyOf } from '../../utils/calendarView';
import { lifeCards, lifeMarks, shiftWeek, todosForDay, weekOf, type DayMark, type LifeData } from '../../utils/lifeRecordView';
import { LIFE_BROWN, LIFE_INK, LIFE_SUB, LIFE_THEMES, useSwipe } from './lifeUi';

const WEEK = ['日', '一', '二', '三', '四', '五', '六'];
const SHADE = {
    period: { background: '#f3d3d8', color: '#8c3b4d' },
    predicted: { background: '#fff', color: '#a34a5e', boxShadow: 'inset 0 0 0 1.5px #e3b3bc' },
    ovulation: { background: '#f4e9d2', color: '#7a5d26' },
} as const;
const SHADE_LABELS = [['period', '經期'], ['predicted', '預測'], ['ovulation', '估算的排卵期']] as const;

const DayCell: React.FC<{ day: string; selected: boolean; isToday: boolean; dim?: boolean; mark?: DayMark; onPick: () => void }> = ({ day, selected, isToday, dim, mark, onPick }) => (
    <button type="button" onClick={onPick} aria-pressed={selected} aria-label={dayTitle(day)} data-life-day={day}
        className={`relative mx-auto flex aspect-square w-full max-w-[46px] flex-col items-center justify-center rounded-full text-[15px] tabular-nums ${dim ? 'opacity-35' : ''}`}
        style={selected ? { background: LIFE_BROWN, color: '#fff' }
            : mark?.period ? SHADE[mark.period]
            : { background: '#fff', color: LIFE_INK, ...(isToday ? { boxShadow: `inset 0 0 0 1.5px ${LIFE_BROWN}` } : {}) }}>
        {Number(day.slice(8, 10))}
        <span className="absolute bottom-[5px] flex gap-[3px]">
            {mark?.modules.map(m => <i key={m} className="h-1 w-1 rounded-full" style={{ background: selected ? '#fff' : LIFE_THEMES[m].accent }} />)}
        </span>
    </button>
);

export interface LifeTodayProps {
    data: LifeData;
    today: string;
    day: string;
    onDay: (day: string) => void;
    monthOpen: boolean;
    onMonthOpen: (open: boolean) => void;
    monthKey: string;
    onMonthKey: (key: string) => void;
    todos: CalendarEvent[];
    onToggleTodo: (e: CalendarEvent) => void;
    ownerLabel: (e: CalendarEvent) => string;
    onOpenCalendar: () => void;
    onOpenModule: (m: LifeRecordModule) => void;
    onAdd: (m: LifeRecordModule) => void;
    onOpenSettings: () => void;
    onClose: () => void;
    /** 從別的 App 點過來的：左上角放返回，不放右上的關閉 */
    fromCaller: boolean;
}

const LifeToday: React.FC<LifeTodayProps> = ({
    data, today, day, onDay, monthOpen, onMonthOpen, monthKey, onMonthKey, todos, onToggleTodo, ownerLabel, onOpenCalendar, onOpenModule, onAdd, onOpenSettings, onClose, fromCaller,
}) => {
    const grid = useMemo(() => monthGrid(monthKey), [monthKey]);
    const week = useMemo(() => weekOf(day), [day]);
    const marks = useMemo(() => lifeMarks(data, monthOpen ? grid.flat().map(c => c.key) : week, today), [data, monthOpen, grid, week, today]);
    // 底色的說明：看得到哪幾種才寫哪幾種
    const shades = useMemo(() => SHADE_LABELS.filter(([k]) => [...marks.values()].some(m => m.period === k)), [marks]);
    const cards = useMemo(() => lifeCards(data, day, today), [data, day, today]);
    const dayTodos = useMemo(() => todosForDay(todos, day, today), [todos, day, today]);
    const move = (dir: 1 | -1) => (monthOpen ? onMonthKey(addMonths(monthKey, dir)) : onDay(shiftWeek(day, dir)));
    const swipe = useSwipe(move);
    const future = day > today;
    const iconBtn = 'h-10 w-10 shrink-0 rounded-full bg-white grid place-items-center text-[#7b6f65] shadow-sm active:scale-95 transition-transform';

    return (
        <div className="flex h-full flex-col">
            <div className="shrink-0 px-4 pb-2 flex items-center gap-2" style={{ paddingTop: 'calc(var(--chrome-top, 0px) + 8px)' }}>
                {fromCaller && <button type="button" onClick={onClose} aria-label="返回" className={iconBtn}><CaretLeft size={18} /></button>}
                <h1 className="flex-1 px-1 text-[20px] font-bold tracking-wide">生活紀錄</h1>
                <button type="button" onClick={onOpenSettings} aria-label="顯示與誰看得到" className={iconBtn}><DotsThree size={22} weight="bold" /></button>
                {!fromCaller && <button type="button" onClick={onClose} aria-label="關閉生活紀錄" className={`${iconBtn} ml-2`}><X size={18} /></button>}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto no-scrollbar px-4 pt-1" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 32px)' }}>
                <div className="flex items-center justify-between gap-2 pb-2">
                    {monthOpen ? (
                        <div className="flex items-center gap-1">
                            <button type="button" aria-label="上個月" onClick={() => move(-1)} className="grid h-9 w-8 place-items-center text-[#7b6f65]"><CaretLeft size={16} /></button>
                            <span className="text-[17px] font-bold tabular-nums">{Number(monthKey.slice(0, 4))} 年 {Number(monthKey.slice(5, 7))} 月</span>
                            <button type="button" aria-label="下個月" onClick={() => move(1)} className="grid h-9 w-8 place-items-center text-[#7b6f65]"><CaretRight size={16} /></button>
                        </div>
                    ) : (
                        <div className="text-[17px] font-bold">{Number(day.slice(5, 7))} 月 {Number(day.slice(8, 10))} 日{day === today && <span className="ml-3 font-normal">今天</span>}</div>
                    )}
                    <div className="flex items-center gap-2">
                        {(day !== today || (monthOpen && monthKey !== monthKeyOf(today))) && (
                            <button type="button" onClick={() => { onDay(today); onMonthKey(monthKeyOf(today)); }} className="h-9 px-1 text-[12px] font-bold underline" style={{ color: LIFE_BROWN }}>回今天</button>
                        )}
                        <button type="button" onClick={() => onMonthOpen(!monthOpen)} aria-expanded={monthOpen} className="h-9 rounded-full bg-white px-4 text-[12px] shadow-sm" style={{ color: LIFE_SUB }}>{monthOpen ? '收成一週' : '展開月曆'}</button>
                    </div>
                </div>

                <div {...swipe}>
                    <div className="grid grid-cols-7 pb-1 text-center text-[11px]" style={{ color: LIFE_SUB }}>{WEEK.map(w => <span key={w}>{w}</span>)}</div>
                    {monthOpen ? (
                        <div className="space-y-1.5" aria-label="月曆">
                            {grid.map((row, i) => (
                                <div key={i} className="grid grid-cols-7 gap-1.5">
                                    {row.map(c => <DayCell key={c.key} day={c.key} dim={!c.inMonth} selected={c.key === day} isToday={c.key === today} mark={marks.get(c.key)} onPick={() => onDay(c.key)} />)}
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="grid grid-cols-7 gap-1.5" aria-label="這一週">
                            {week.map(d => <DayCell key={d} day={d} selected={d === day} isToday={d === today} mark={marks.get(d)} onPick={() => onDay(d)} />)}
                        </div>
                    )}
                </div>
                {shades.length > 0 && (
                    <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 pt-2 text-[11px]" style={{ color: LIFE_SUB }}>
                        {shades.map(([k, t]) => (
                            <span key={k} className="flex items-center gap-1"><i className="h-3 w-3 rounded-full" style={SHADE[k]} />{t}</span>
                        ))}
                    </div>
                )}

                <div className="mt-4 space-y-3">
                    {monthOpen && <div className="px-1 text-[15px] font-bold">{dayTitle(day)}{day === today ? ' 今天' : ''}</div>}
                    {(dayTodos.length > 0 || day === today) && (
                        <section className="rounded-[1.5rem] bg-white p-4 shadow-sm" aria-label="待辦">
                            <div className="flex items-center justify-between">
                                <h2 className="text-[14px] font-bold">{day === today ? '今天的待辦' : '這天的待辦'}</h2>
                                <button type="button" onClick={onOpenCalendar} className="-my-2 -mr-2 px-2 py-2 text-[12px]" style={{ color: LIFE_SUB }}>來自行事曆 ›</button>
                            </div>
                            {dayTodos.length === 0 && <div className="pt-1 text-[12px]" style={{ color: LIFE_SUB }}>沒有待辦。</div>}
                            <div className="flex flex-wrap gap-x-5">
                                {dayTodos.map(t => (
                                    <button key={t.id} type="button" onClick={() => onToggleTodo(t)} aria-pressed={!!t.done} aria-label={`${t.done ? '取消完成' : '完成'}：${t.title}`} className="flex max-w-full items-center gap-2 py-2 text-left text-[14px]">
                                        {t.done ? <CheckCircle size={20} weight="fill" className="shrink-0" style={{ color: LIFE_BROWN }} /> : <Circle size={20} className="shrink-0 text-[#b5aa9e]" />}
                                        <span className="min-w-0">
                                            <span className={`break-words ${t.done ? 'line-through opacity-50' : ''}`}>{t.title}</span>
                                            <span className="ml-1.5 text-[11px]" style={{ color: LIFE_SUB }}>{[t.start.slice(0, 10) < day && !t.done ? `${Number(t.start.slice(5, 7))}/${Number(t.start.slice(8, 10))} 到期` : '', ownerLabel(t)].filter(Boolean).join(' · ')}</span>
                                        </span>
                                    </button>
                                ))}
                            </div>
                        </section>
                    )}

                    {cards.length === 0 && (
                        <div className="rounded-[1.5rem] bg-white p-5 text-center text-[13px] leading-relaxed shadow-sm" style={{ color: LIFE_SUB }}>
                            功能都關掉了。<button type="button" onClick={onOpenSettings} className="font-bold underline" style={{ color: LIFE_BROWN }}>打開幾個</button>
                        </div>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                        {cards.map(c => {
                            const t = LIFE_THEMES[c.module];
                            return (
                                <div key={c.module} className="relative min-w-0 rounded-[1.5rem] border" style={{ background: t.tint, borderColor: t.line }} data-life-card={c.module}>
                                    <button type="button" onClick={() => onOpenModule(c.module)} className="block w-full p-4 text-left active:opacity-70" aria-label={`${t.name}：${c.value}${c.sub ? `，${c.sub}` : ''}`}>
                                        <span className="flex h-7 items-center gap-1.5 text-[14px] font-bold" style={{ color: t.accent }}><t.Icon size={16} />{t.name}</span>
                                        <span className="mt-4 block truncate text-[22px] font-medium leading-tight tabular-nums" style={{ color: LIFE_INK }}>{c.value}</span>
                                        <span className="mt-1 block h-4 truncate text-[12px] leading-4" style={{ color: LIFE_SUB }}>{c.sub}</span>
                                    </button>
                                    {!future && (
                                        <button type="button" onClick={() => onAdd(c.module)} aria-label={`${t.name}：記一筆`} className="absolute right-1.5 top-1.5 grid h-11 w-11 place-items-center active:scale-90 transition-transform">
                                            <span className="grid h-7 w-7 place-items-center rounded-full text-white" style={{ background: t.accent }}><Plus size={15} weight="bold" /></span>
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                </div>
            </div>
        </div>
    );
};

export default LifeToday;
