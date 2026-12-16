/**
 * 日程生成的那幾段提示詞和落庫對回（plans/calendar.md 第 3 批、第 5 節）——純函數，零依賴，好測。
 *
 * - 多帶的段：行程提示詞、當天的約定（含跟誰）、沒做完的待辦、一週大綱裡這天那句
 * - 輸出多三欄：with（跟誰一起，名字）、todo（這段在做哪條待辦，標題）、doneTodos（做完的待辦標題）
 * - 落庫：名字對回 Participant（對不上只留文字）、待辦標題對回 todoId、doneTodos 對回要勾的那幾條
 * - 一週：先一次請求出 7 天大綱＋這週想做的事，每天的時段分開補
 */

import { matchPerson } from './personMatch';
import type { CalendarEvent, Participant, ScheduleIncident, ScheduleSlot, Trip } from '../types';
import { parseIncidents } from './scheduleIncident';
import { todoTitleMatches } from './todoTagParse';

export interface NamedParticipant { participant: Participant; name: string; /** 別名：模型寫別名也對得回這個人 */ aliases?: string[] }

const same = (a: Participant, b: Participant) => a.kind === b.kind && a.id === b.id;

const timeOf = (e: CalendarEvent): string => (e.allDay || e.start.length < 16 ? '全天' : `${e.start.slice(11, 16)}${e.end && e.end.length >= 16 ? `–${e.end.slice(11, 16)}` : ''}`);

/** 這個人這天的約定（名下＋有份的；待辦另外列） */
export const eventsForDay = (events: CalendarEvent[], who: Participant, dayKey: string): CalendarEvent[] =>
    events.filter(e => e.kind !== 'todo' && (same(e.owner, who) || (e.participants || []).some(p => same(p, who))) && onDay(e, dayKey));

const onDay = (e: CalendarEvent, dayKey: string): boolean => {
    const startDay = e.start.slice(0, 10);
    if (e.repeat === 'yearly') return startDay.slice(5) === dayKey.slice(5);
    if (e.end && !e.allDay && e.kind === 'event') return startDay <= dayKey && dayKey <= e.end.slice(0, 10);
    return startDay === dayKey;
};

/** 這個人沒做完的待辦，截止近的在前 */
export const openTodosOf = (events: CalendarEvent[], who: Participant): CalendarEvent[] =>
    events.filter(e => e.kind === 'todo' && !e.done && same(e.owner, who)).sort((a, b) => a.start.localeCompare(b.start));

/** 行程提示詞那段 */
export const buildSchedulePromptBlock = (schedulePrompt: string | undefined): string => {
    const t = (schedulePrompt || '').trim();
    return t ? `\n## 行程提示詞（這個人固定的作息、習慣，排日程時要照著）\n${t}\n` : '';
};

/** 當天的約定那段：已經約好的事一定要排進去 */
export const buildAgreementsBlock = (events: CalendarEvent[], who: Participant, dayKey: string, nameOf: (p: Participant) => string): string => {
    const list = eventsForDay(events, who, dayKey);
    if (!list.length) return '';
    const lines = list.map(e => {
        const others = [e.owner, ...(e.participants || [])].filter(p => !same(p, who)).map(nameOf).filter(Boolean);
        const kind = e.kind === 'anniversary' ? '紀念日' : '約好的事';
        return `- ${timeOf(e)} ${e.title}${e.location ? `（${e.location}）` : ''}${others.length ? `，跟 ${others.join('、')} 一起` : ''}【${kind}】${e.note ? `：${e.note}` : ''}`;
    });
    return `\n## 這天已經約好的事（必須排進日程，時間照這裡的；紀念日要有所表示）\n${lines.join('\n')}\n`;
};

/** 沒做完的待辦那段：挑幾條排進時段 */
export const buildTodosBlock = (events: CalendarEvent[], who: Participant, dayKey: string, limit = 8, label: (dayKey: string) => string = k => k): string => {
    const list = openTodosOf(events, who).slice(0, limit);
    if (!list.length) return '';
    // label：私聊設了時鐘時把截止日換成故事裡的日子寫（utils/scheduleStoryDay.ts）；過期與否照真實日子比
    const lines = list.map(e => `- ${e.title}${e.start ? `（截止 ${label(e.start.slice(0, 10))}${e.start.slice(0, 10) < dayKey ? '，已經過期' : e.start.slice(0, 10) === dayKey ? '，就是這天' : ''}）` : ''}`);
    return `\n## 沒做完的待辦（挑合理的幾條排進某個時段，截止近的優先；排了的時段把 todo 欄寫成那條的標題；不用全排）\n${lines.join('\n')}\n`;
};

/** 出行中那段（plans/calendar.md 第 4 批）：目的地、第幾天、類型；最後一天提一句要回去了 */
export const buildTripBlock = (trip: Trip | undefined, dayKey: string): string => {
    if (!trip) return '';
    const day = Math.round((Date.UTC(Number(dayKey.slice(0, 4)), Number(dayKey.slice(5, 7)) - 1, Number(dayKey.slice(8, 10))) - Date.UTC(Number(trip.from.slice(0, 4)), Number(trip.from.slice(5, 7)) - 1, Number(trip.from.slice(8, 10)))) / 86_400_000) + 1;
    const total = Math.round((Date.UTC(Number(trip.to.slice(0, 4)), Number(trip.to.slice(5, 7)) - 1, Number(trip.to.slice(8, 10))) - Date.UTC(Number(trip.from.slice(0, 4)), Number(trip.from.slice(5, 7)) - 1, Number(trip.from.slice(8, 10)))) / 86_400_000) + 1;
    const kind = trip.kind === 'business' ? '出差' : trip.kind === 'travel' ? '旅行' : '出行';
    const phase = day === 1 ? '第一天（剛到或在路上）' : day === total ? '最後一天（要回去了）' : `第 ${day} 天`;
    return `\n## 出行中\n這天人在「${trip.destination}」${kind}，共 ${total} 天，這是${phase}${trip.timezone ? `，時間照當地（${trip.timezone}）` : ''}。日程要是在那邊的一天：${kind === '出差' ? '工作為主，空檔才有自己的時間' : '按旅人的節奏，走走看看、吃當地的東西'}，不要出現家裡的日常。${trip.note ? `備註：${trip.note}` : ''}\n`;
};

/** 一週大綱裡這天那句 */
export const buildOutlineBlock = (outline: string | undefined): string => {
    const t = (outline || '').trim();
    return t ? `\n## 這天的大綱（一週計劃裡定好的，時段照它展開）\n${t}\n` : '';
};

/** 輸出格式多出來的欄位說明（接在 slot 欄位說明後面） */
export const OUTPUT_EXTRA_FIELDS = `- with: 這段跟誰一起（寫名字，好幾個用頓號隔開；一個人就省略這欄）
- todo: 這段是在做上面哪條待辦（寫那條的標題；不是待辦就省略）`;

/** 頂層多一欄 doneTodos 的說明 */
export const OUTPUT_DONE_TODOS = `  "doneTodos": ["前一天已經做完、可以勾掉的待辦標題", ...]`;

/** slot 的 with 文字 → 對回 Participant；對不上的名字留在 with 裡當文字 */
export const resolveSlotPeople = (withText: string | undefined, people: NamedParticipant[], self: Participant): { participants?: Participant[]; with?: string } => {
    const raw = (withText || '').trim();
    if (!raw) return {};
    const names = raw.split(/[、,，;；/／]|\s+和\s+|\s+跟\s+/).map(s => s.trim()).filter(Boolean);
    const participants: Participant[] = [];
    for (const n of names) {
        // 名字 → 別名 → 名字互相包含（utils/personMatch.ts）
        const hit = matchPerson(n, people, { fuzzy: true });
        if (hit && !same(hit.participant, self) && !participants.some(p => same(p, hit.participant))) participants.push(hit.participant);
    }
    return { ...(participants.length ? { participants } : {}), with: names.join('、') };
};

/** slot 的 todo 標題 → todoId */
export const resolveSlotTodo = (title: string | undefined, todos: CalendarEvent[]): string | undefined => {
    const t = (title || '').trim();
    if (!t) return undefined;
    return todos.find(e => todoTitleMatches(e.title, t))?.id;
};

/** doneTodos → 要勾掉的那幾條（對不上的略過） */
export const resolveDoneTodos = (titles: unknown, todos: CalendarEvent[]): CalendarEvent[] => {
    if (!Array.isArray(titles)) return [];
    const out: CalendarEvent[] = [];
    for (const t of titles) {
        if (typeof t !== 'string' || !t.trim()) continue;
        const hit = todos.find(e => !out.includes(e) && todoTitleMatches(e.title, t));
        if (hit) out.push(hit);
    }
    return out;
};

/** 模型回的一段 → ScheduleSlot（多欄位對回） */
export const toScheduleSlot = (s: any, people: NamedParticipant[], self: Participant, todos: CalendarEvent[]): ScheduleSlot | null => {
    if (!s || typeof s !== 'object' || !s.activity) return null;
    const slot: ScheduleSlot = {
        startTime: typeof s.startTime === 'string' ? s.startTime : '00:00',
        activity: String(s.activity),
        description: typeof s.description === 'string' ? s.description : undefined,
        emoji: typeof s.emoji === 'string' ? s.emoji : undefined,
        location: typeof s.location === 'string' ? s.location : undefined,
        innerThought: typeof s.innerThought === 'string' ? s.innerThought : undefined,
    };
    const withText = typeof s.with === 'string' ? s.with : Array.isArray(s.with) ? s.with.filter((x: unknown) => typeof x === 'string').join('、') : '';
    Object.assign(slot, resolveSlotPeople(withText, people, self));
    const todoId = resolveSlotTodo(typeof s.todo === 'string' ? s.todo : undefined, todos);
    if (todoId) slot.todoId = todoId;
    return slot;
};

// ── 一週 ──────────────────────────────────────────────────────────────────

export interface WeekOutline {
    days: Array<{ date: string; outline: string }>;
    /** 這週想做的事（落成待辦，source 'ai'） */
    todos: string[];
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
export const weekdayOf = (dayKey: string): string => {
    const [y, m, d] = dayKey.split('-').map(Number);
    return WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
};

/** 一週大綱的請求：每天一兩句、這週想做的事幾條 */
export const buildWeekOutlinePrompt = (name: string, days: string[], agreements: string, todos: string, schedulePrompt: string, extra: string): string => `
## Task: 排「${name}」接下來一週的大綱

日期：${days.map(d => `${d}（週${weekdayOf(d)}）`).join('、')}。
${schedulePrompt}${agreements}${todos}${extra}
每一天寫一兩句大綱：這天主要在幹嘛、有沒有特別的事（平日和週末要有差別，約好的事一定要落在那天）。
另外列 2～5 條「這週想做的事」：這個人自己會想做、還沒做的具體小事（不是日程，是待辦；跟上面已有的待辦不要重複）。

請以 JSON 格式輸出：
{
  "days": [
    { "date": "YYYY-MM-DD", "outline": "這天的大綱" },
    ...
  ],
  "todos": ["想做的事", ...]
}

僅輸出 JSON，不要其他內容。`;

export const parseWeekOutline = (parsed: any, days: string[]): WeekOutline | null => {
    if (!parsed || typeof parsed !== 'object') return null;
    const byDate = new Map<string, string>();
    for (const d of Array.isArray(parsed.days) ? parsed.days : []) {
        if (d && typeof d.date === 'string' && typeof d.outline === 'string' && d.outline.trim()) byDate.set(d.date.slice(0, 10), d.outline.trim());
    }
    const out = days.map((date, i) => ({ date, outline: byDate.get(date) || (Array.isArray(parsed.days) && typeof parsed.days[i]?.outline === 'string' ? String(parsed.days[i].outline).trim() : '') }));
    if (!out.some(d => d.outline)) return null;
    const todos = (Array.isArray(parsed.todos) ? parsed.todos : []).filter((t: unknown): t is string => typeof t === 'string' && t.trim().length > 0).map((t: string) => t.trim()).slice(0, 8);
    return { days: out, todos };
};

// ── 一天的結果、多天的結果（plans/schedule-incidents.md）────────────────────────────

export interface ParsedScheduleDay {
    slots: ScheduleSlot[];
    flowNarrative?: Record<string, string>;
    incidents?: ScheduleIncident[];
}

const parseFlowNarrative = (raw: unknown): Record<string, string> | undefined => {
    if (!raw || typeof raw !== 'object') return undefined;
    const out: Record<string, string> = {};
    for (const key of ['morning', 'afternoon', 'evening']) {
        const v = (raw as Record<string, unknown>)[key];
        if (typeof v === 'string' && v.trim()) out[key] = v.trim();
    }
    return Object.keys(out).length ? out : undefined;
};

/** 模型回的一天（單日的整個物件，或多日裡的一個 day）→ 時段、獨白、突發事件；沒有可用的時段回 null */
export const parseScheduleDay = (
    obj: unknown, dateKey: string, people: NamedParticipant[], self: Participant, todos: CalendarEvent[], withIncidents: boolean,
): ParsedScheduleDay | null => {
    if (!obj || typeof obj !== 'object') return null;
    const o = obj as Record<string, unknown>;
    const slots = (Array.isArray(o.slots) ? o.slots : []).map(s => toScheduleSlot(s, people, self, todos)).filter((s): s is ScheduleSlot => !!s);
    if (!slots.length) return null;
    slots.sort((a, b) => a.startTime.localeCompare(b.startTime));
    const flowNarrative = parseFlowNarrative(o.flowNarrative);
    const incidents = withIncidents ? parseIncidents(o.incidents, dateKey) : [];
    return { slots, ...(flowNarrative ? { flowNarrative } : {}), ...(incidents.length ? { incidents } : {}) };
};

export interface ParsedMultiDay {
    /** 有排出來的那幾天（照日期） */
    days: Map<string, ParsedScheduleDay>;
    /** 這週想做的事 */
    todos: string[];
    /** 模型說做完的待辦標題（原樣，落庫時對回） */
    doneTodos: unknown;
}

/** 多天一次排的結果：days 照日期對；日期寫錯就照順序對 */
export const parseMultiDayResult = (
    parsed: unknown, dates: string[], people: NamedParticipant[], self: Participant, todos: CalendarEvent[], withIncidents: boolean,
    /** 提示詞裡這天寫成哪個日期（私聊設了時鐘時是故事裡的日子，utils/scheduleStoryDay.ts）；模型回的照它對回真實日子 */
    labelOf: (dateKey: string) => string = k => k,
): ParsedMultiDay => {
    const days = new Map<string, ParsedScheduleDay>();
    const o = parsed && typeof parsed === 'object' ? parsed as Record<string, unknown> : {};
    const list = Array.isArray(o.days) ? o.days : [];
    const realOf = new Map(dates.map(d => [labelOf(d), d]));
    const dateOf = (d: unknown) => {
        const raw = d && typeof d === 'object' ? (d as Record<string, unknown>).date : undefined;
        return typeof raw === 'string' ? (realOf.get(raw.slice(0, 10)) ?? '') : '';
    };
    // 日期寫錯的那幾個：照順序補給沒被點名的日子
    const named = new Set(list.map(dateOf).filter(d => dates.includes(d)));
    const spare = dates.filter(d => !named.has(d));
    list.forEach(d => {
        let date = dateOf(d);
        if (!dates.includes(date)) date = spare.shift() || '';
        if (!date || days.has(date)) return;
        const day = parseScheduleDay(d, date, people, self, todos, withIncidents);
        if (day) days.set(date, day);
    });
    const todoTitles = (Array.isArray(o.todos) ? o.todos : []).filter((t): t is string => typeof t === 'string' && t.trim().length > 0).map(t => t.trim()).slice(0, 8);
    return { days, todos: todoTitles, doneTodos: o.doneTodos };
};

/** 已經排好的一天濃縮成一行（多天排時給模型接續用） */
export const summarizeScheduleDay = (dateKey: string, slots: Pick<ScheduleSlot, 'startTime' | 'activity'>[], incidents?: Pick<ScheduleIncident, 'time' | 'title'>[]): string =>
    `- ${dateKey}（週${weekdayOf(dateKey)}）：${slots.map(s => `${s.startTime} ${s.activity}`).join('、')}${incidents?.length ? `；意外：${incidents.map(i => `${i.time} ${i.title}`).join('、')}` : ''}`;

/** 要補排的日子切成一批最多 size 天 */
export const chunkDays = (dates: string[], size = 4): string[][] => {
    const out: string[][] = [];
    for (let i = 0; i < dates.length; i += size) out.push(dates.slice(i, i + size));
    return out;
};
