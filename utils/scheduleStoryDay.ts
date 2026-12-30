/**
 * 日程照故事的日子（2026-12-23 Liora：玩過去的時間，日程卻照現實的今天排、行事曆也排在現實那天，對不上）。
 *
 * 主線私聊設了時間（自定義、靜止、跳過）的角色，日程**照故事的日子存、照故事的日子讀**：
 * 「今天」＝主線私聊時鐘的今天，「現在幾點」＝故事裡的鐘點（挑時段、作息、心聲都照它）。
 * 一個角色只有一份日程，跟主線那條私聊的時鐘；拿到的是別條線的視圖就換回主線那張（登記表）。
 * 沒設時間（真實＋流動）一律照現實，跟以前一字不差。身份卡的日程照現實（一張卡會跟好幾條線配）。
 *
 * 雲端（每天到點的後台任務）還是照現實的日子到點：standing job 每天帶 `storyDate`（下面的 shift），
 * 雲端回來的那份存到 storyDate（utils/scheduleGenerateResultApply.ts）。
 *
 * 舊的換算（2026-12-16 起）：日期 key 照真實日子存，只有給模型看的「這天」換成故事裡的日子——
 * 拿那天跟現在同一個時刻照時鐘換過去，看落在故事裡哪天，差幾天就是 shift。現在只剩雲端標日子、舊資料搬家用它。
 */
import type { CharacterProfile } from '../types';
import { clockFromTime, isDefaultStoryTime, makeChatClock, type DateClock } from './dateStoryTime';
import { lineChatTime, lineChatTimeInTz } from './worldTime';
import { resolveCharCalendar } from './worldCalendar';
import { getLocalDateKey } from './localDate';
import { nowInTimeZone, resolveCharTimeZone } from './timezone';
import { getRegisteredCharacter } from './charNameRegistry';
import { lineViewPersonaKey } from './userPersona';

const DAY = 86_400_000;

/** 'YYYY-MM-DD' 加幾天（UTC 日算，不碰時區；跟 amsgScheduleJob 的同一套） */
export const addDayKeys = (key: string, days: number): string => {
    const [y, m, d] = key.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + days));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
};

const keyUtc = (key: string): number => Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));

/** 兩個 'YYYY-MM-DD' 差幾天（to − from） */
export const daysBetweenKeys = (from: string, to: string): number => Math.round((keyUtc(to) - keyUtc(from)) / DAY);

/** 真實的這天在故事裡差幾天；沒時鐘或時間關著回 0 */
export const scheduleStoryShift = (
    clock: Pick<DateClock, 'map' | 'off'> | null | undefined,
    tz: string | undefined,
    realDateKey: string,
    realNow: number,
): number => {
    if (!clock || clock.off) return 0;
    const realToday = getLocalDateKey(nowInTimeZone(tz, new Date(realNow)));
    const story = clock.map(realNow + daysBetweenKeys(realToday, realDateKey) * DAY);
    if (!Number.isFinite(story)) return 0;
    return daysBetweenKeys(realDateKey, getLocalDateKey(nowInTimeZone(tz, new Date(story))));
};

/** 照 shift 換日期：真實 → 故事（toStory）、故事 → 真實（toReal）；shift 0 原樣 */
export const storyDayLabels = (shift: number) => ({
    toStory: (key: string): string => (shift ? addDayKeys(key, shift) : key),
    toReal: (key: string): string => (shift ? addDayKeys(key, -shift) : key),
});

// ── 角色的日程照哪個時鐘 ────────────────────────────────────────────────

/** 讀時鐘要的欄位；id 用來把別條線的視圖換回主線 */
export type ScheduleClockChar = Pick<CharacterProfile, 'customTimezoneEnabled' | 'customTimezone'> & Partial<Pick<CharacterProfile, 'id' | 'chatTime' | 'groupId'>>;

/** 別條線的視圖換回主線那張（一個角色一份日程）；登記表裡沒有就用手上這張 */
const mainLineOf = (char: ScheduleClockChar): ScheduleClockChar => {
    if (!lineViewPersonaKey(char)) return char;
    return (char.id ? getRegisteredCharacter<CharacterProfile>(char.id) : undefined) || char;
};

/** 日程的時鐘：主線私聊設了時間才有；沒設、真實＋流動、關掉都回 null（照現實） */
export const scheduleClockFor = (char: ScheduleClockChar | null | undefined, realNow = Date.now()): DateClock | null => {
    if (!char) return null;
    const main = mainLineOf(char);
    if (isDefaultStoryTime(lineChatTime(main))) return null;
    const clock = makeChatClock(main, realNow);
    return clock && !clock.off ? clock : null;
};

/** 這個角色的日程照故事的日子走嗎 */
export const scheduleUsesStoryDays = (char: ScheduleClockChar | null | undefined, realNow = Date.now()): boolean => !!scheduleClockFor(char, realNow);

/** 現實的某一刻在日程的時鐘上是哪一刻（毫秒）；沒時鐘原樣回 */
export const scheduleStoryAt = (char: ScheduleClockChar | null | undefined, realAt = Date.now()): number => {
    const clock = scheduleClockFor(char);
    if (!clock) return realAt;
    const t = clock.map(realAt);
    return Number.isFinite(t) ? t : realAt;
};

/** 角色那邊的牆上時間，照日程的時鐘（utils/scheduleTime.ts 的 getScheduleWallClock 走這裡） */
export const scheduleWallAt = (char: ScheduleClockChar | null | undefined, base: Date = new Date()): Date =>
    nowInTimeZone(resolveCharTimeZone(char as CharacterProfile), new Date(scheduleStoryAt(char, base.getTime())));

/**
 * 判斷「這天在不在旅行」用的日子（2026-12-30，Liora：世界設成 12/17，角色卻照現實 12/30 算成已經在杭州旅行，
 * 時區變成北京）：主線私聊設了時間（跟著世界也算）＝故事裡的那天，跟日程、行事曆「TA 的」排旅行的日子同一個；
 * 沒設照現實。照原本那邊的時區（不看旅行）讀，不會繞回來問 resolveCharTimeZone。
 * utils/timezone.ts 的 activeCharTrip（時區）和 utils/location.ts（天氣的城市）都走這裡。
 */
export const charTripDayKey = (
    char: ScheduleClockChar | null | undefined,
    baseTz: string | undefined,
    at: Date = new Date(),
): string => {
    const real = at.getTime();
    let t = real;
    if (char) {
        const main = mainLineOf(char);
        const time = lineChatTimeInTz(main, baseTz);
        if (!isDefaultStoryTime(time)) {
            const clock = clockFromTime(time, baseTz, real, undefined, resolveCharCalendar(main as CharacterProfile));
            if (clock && !clock.off) {
                const story = clock.map(real);
                if (Number.isFinite(story)) t = story;
            }
        }
    }
    return getLocalDateKey(nowInTimeZone(baseTz, new Date(t)));
};

/** 日程的「今天」（'YYYY-MM-DD'）：私聊設了時間就是故事裡的今天 */
export const scheduleTodayKey = (char: ScheduleClockChar | null | undefined, realAt = Date.now()): string =>
    getLocalDateKey(scheduleWallAt(char, new Date(realAt)));

/**
 * 補寫已經過去的一天：提示詞多這段（選一天生成、行事曆上「生成這天」挑到今天以前的日子）。
 * 沒過去回空字串，提示詞一字不差。
 */
export const buildPastDayBlock = (dateKey: string, todayKey: string): string => {
    if (!dateKey || !todayKey || dateKey >= todayKey) return '';
    const ago = daysBetweenKeys(dateKey, todayKey);
    return `\n## 這天已經過去了\n這是補寫 ${ago === 1 ? '昨天' : `${ago} 天前`}（${dateKey}）的日程，不是安排未來。聊天記錄、記憶裡提到那天發生過的事（見面、對話、約好的事、去了哪裡）要照著寫、時間對得上；沒提到的時段照人設合理補，不要編出跟已經知道的事衝突的情節。\n`;
};
