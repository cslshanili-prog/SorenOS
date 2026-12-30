/**
 * 「### 當前時間 (Now)」那一段的寫法（原 ContextBuilder.buildTimeAwarenessBlock 的本體，逐字一致）。
 *
 * 抽出來是為了讓 worker 也能到點現寫：私下找人交給雲端（plans/side-messages-lively.md 第 3 批）時，
 * 角色名片在本機先組好，裡面「現在幾點」那段要等雲端真的跑的那一刻才寫，不然會是幾小時前的時間。
 * 本機照舊從 ContextBuilder 呼叫（先解析等級、時區、曆法，再交給這裡）；只依賴時區與曆法那兩支純函式。
 */
import type { WorldTimeline } from '../types';
import { TIME_FRAMING_CONVERSATIONAL } from './timeFramingNote';
import { interactionGapNote, nowInTimeZone, tzAwarenessNote } from './timezone';
import { coarseNowText, timeOfDayWord } from './timeAwareness';
import { calendarFromCloud, eraYearNote, formatCalendarText, isEraCalendar } from './worldCalendar';

export interface TimeBlockSpec {
    /** 時間感知那三檔（「不知道」的不寫這段，所以這裡只有兩檔） */
    level: 'precise' | 'coarse';
    /** 角色那邊的時區（沒有＝設備的） */
    tz?: string;
    /** 架空曆法（本機也可能是只換年份寫法的那種，kind 'era'） */
    timeline?: WorldTimeline;
    /** 年份寫法（民國、年號）：雲端的名片另外帶這格，舊的 Worker 不認得就照公元寫（utils/worldCalendar.ts 的 cloudCalendarFields） */
    era?: { label: string; start: number };
    /** 時鐘那句話，接在「現在是」後面 */
    clockNote?: string;
    /** 正有人在跟角色實時對話（見 timeFramingNote） */
    conversational?: boolean;
    /** 用戶那張身份卡的所在地時區 */
    userTz?: string;
    /** 跟用戶上次聯繫（同一把尺上的時間戳） */
    lastInteractionTs?: number;
}

/** nowMs：這段要說的「現在」（自訂時鐘就是故事裡的時刻） */
export function renderTimeBlock(spec: TimeBlockSpec, nowMs: number): string {
    const { tz, level } = spec;
    const timeline = calendarFromCloud(spec.timeline, spec.era);
    const now = nowInTimeZone(tz, new Date(nowMs));
    const h = now.getHours();
    const timeOfDay = timeOfDayWord(h);
    let context = `### 當前時間 (Now)\n`;
    // 粗略那檔（utils/timeAwareness.ts）：只有日期和早中晚，沒有幾點幾分
    context += level === 'coarse'
        ? `現在是 ${coarseNowText(nowMs, tz, timeline, h)}。你對時間的感覺是粗的：知道今天幾號、是早上還是晚上，但說不出幾點幾分，也別裝作知道。\n`
        : `現在是 ${formatCalendarText(nowMs, tz, timeline, { timeOfDay })}。請據此自然地擁有真實的時間觀念（早晚作息、工作日/週末、距離上次互動多久等），不要憑空假設時間。\n`;
    if (isEraCalendar(timeline)) { const note = eraYearNote(nowMs, tz, timeline); if (note) context += `${note}\n`; }
    else if (timeline) context += `這個世界用自己的曆法（年份寫成「${formatCalendarText(nowMs, tz, timeline, { time: false }).split(' ')[0]}」這種），日期一律照它寫，別換算成公元。\n`;
    if (spec.clockNote) context += `${spec.clockNote}\n`;
    // 報時後面那句語境框定（這句話本身和「為什麼只在對話時給」都在 utils/timeFramingNote.ts）
    if (spec.conversational) context += `${TIME_FRAMING_CONVERSATIONAL}\n`;
    const tzNote = tzAwarenessNote(tz, spec.userTz, nowMs);
    if (tzNote) context += `${tzNote.trim()}\n`;
    // 距離上次聯繫多久（統一口徑）：傳了 lastInteractionTs 才注入
    const gapNote = interactionGapNote(spec.lastInteractionTs, nowMs, level === 'coarse');
    if (gapNote) context += gapNote;
    context += `\n`;
    return context;
}
