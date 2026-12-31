/**
 * 記憶上的時間照故事的時鐘說（2026-12-16，Liora：私聊設了自定義／靜止的時間，心聲和私聊還是照現實說「十天前」）。
 *
 * 時間戳照舊存現實時刻，給模型看的時候才換成故事裡的時刻：記憶宮殿召回的日期與「約幾天前的事」、
 * 內文「昨天」後面補的〔日期〕、每日總結／月度總結的日期、心聲的「上一次」、聊天裡「你此刻的心裡話」的「約幾小時前」。
 * 時鐘從 utils/dateStoryTime.ts 的 `memoryTimeOf(clock)`／`chatMemoryTime(char)`、私聊要分見面的用 utils/lineStoryTimeLoad.ts 的
 * `chatMemoryTimeFor(char)` 拿：跟聊天記錄的時間戳同一套（時間停著時以前的事都在停住那一刻；見面來的記憶照那場見面的時間），
 * 一律不晚於「現在」。2026-12-16 第一版曾讓時間停著時「照現實間隔往回推」，Liora 實測把十幾個小時前見面裡的事說成十天前，拿掉了。
 * 沒有時鐘（真實＋流動、時間關閉）就是 undefined，輸出跟以前一字不差。
 */
import { memoryDayStamp, memoryMonthStamp, type MemoryCalendar } from './memoryCalendar';

export interface StoryTimeMap {
    /** 故事裡的現在 */
    now: number;
    /** 現實時刻 → 故事時刻（私聊的時鐘） */
    at: (realMs: number) => number;
    /** 見面來的記憶（`source.kind === 'date'`）照那場見面的時鐘；沒有這場或沒給就用 at */
    atStory?: (storyId: string) => ((realMs: number) => number) | undefined;
    /**
     * 角色私聊來的記憶（`source.kind === 'pair'`，refId 是那一對 `pair~A~B`）照那一對的時鐘（2026-12-31，時間收尾）；
     * 那一對沒有時鐘或沒給就用 at
     */
    atPair?: (pairId: string) => ((realMs: number) => number) | undefined;
}

/** 一條記憶照哪把尺換：見面來的照那場見面，角色私聊來的照那一對，其餘照私聊；換出來不晚於故事裡的現在 */
export function storyAtFor(
    time: StoryTimeMap,
    source?: { kind?: string; refId?: string } | null,
): (realMs: number) => number {
    const fromStory = source?.kind === 'date' && source.refId ? time.atStory?.(source.refId) : undefined;
    const fromPair = !fromStory && source?.kind === 'pair' && source.refId ? time.atPair?.(source.refId) : undefined;
    const at = fromStory ?? fromPair ?? time.at;
    return (realMs: number) => Math.min(at(realMs), time.now);
}

/**
 * 記憶上的日期（每日總結的 2026-12-05、2026/12/5、2026年12月5日；月度總結的 2026-11，後面可以帶備註）換成故事裡的日期；
 * 看不懂、或沒有時鐘也沒有曆法時原樣回。calendar：角色所在世界的曆法（utils/memoryCalendar.ts），架空的照時間線寫日期戳。
 */
export function storyDateLabel(text: string, time: StoryTimeMap | undefined, calendar?: MemoryCalendar): string {
    if (!time && !calendar) return text;
    const at = time ? storyAtFor(time) : (ms: number) => ms;
    const day = text.match(/^(\s*)(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?!\d)([\s\S]*)$/);
    if (day) {
        const real = new Date(Number(day[2]), Number(day[3]) - 1, Number(day[4]), 12).getTime();
        if (!Number.isFinite(real)) return text;
        return `${day[1]}${memoryDayStamp(at(real), calendar)}${day[5]}`;
    }
    const month = text.match(/^(\s*)(\d{4})[-/年](\d{1,2})月?(?![\d/-])([\s\S]*)$/);
    if (month) {
        const real = new Date(Number(month[2]), Number(month[3]) - 1, 15, 12).getTime();
        if (!Number.isFinite(real)) return text;
        const d = new Date(at(real));
        return `${month[1]}${memoryMonthStamp(d.getFullYear(), d.getMonth() + 1, calendar)}${month[4]}`;
    }
    return text;
}

/**
 * 記憶**寫進**宮殿時照哪把尺（2026-12-21，Liora：見面設在 12/5，總結進宮殿卻寫成「12月19日下午」）。
 * 跟召回同一套：存的時間戳照舊是現實，寫給模型看的行首時間、場景時間、模型回的日期對回去、
 * 存前把殘留的「今天、昨天」定成日期，都照故事裡的時刻。沒有時鐘＝undefined，送出去的字一字不差。
 */
export interface MemoryWriteClock {
    /** 一則訊息在故事時間線上的時刻（見面的話照那場見面的時鐘、其餘照私聊或這一段自己的時鐘） */
    timeOf: (m: { timestamp: number; metadata?: unknown }) => number;
    /** 一條記憶（照它的線與來源）的現實時刻 → 故事時刻；寫的時候不夾「現在」，那是召回的事 */
    atFor: (node?: MemoryNodeTimeKey | null) => (realMs: number) => number;
    /**
     * 好幾個人的見面各在各的地方（utils/meetingPlace.ts）：這個人的「今天」照 TA 自己那邊的鐘（錨點、記事的故事日）。
     * timeOf 照舊是記錄那把（主角那邊）；沒有＝每個人都照 timeOf
     */
    timeOfFor?: (charId: string) => ((m: { timestamp: number; metadata?: unknown }) => number) | undefined;
}

/** 一條記憶是哪條線、哪場見面來的（挑尺用） */
export interface MemoryNodeTimeKey {
    /** 誰的記憶（好幾個人的見面各在各的地方時照這個人那邊的鐘） */
    charId?: string;
    personaKey?: string;
    source?: { kind?: string; refId?: string } | null;
}

/** 整段只有一把時鐘（一場見面、角色私聊）：沒給 map＝沒有時鐘 */
export function writeClockOf(map: ((realMs: number) => number) | null | undefined): MemoryWriteClock | undefined {
    if (!map) return undefined;
    return { timeOf: m => map(m.timestamp), atFor: () => map };
}

/**
 * 一個角色所有記憶照哪把尺（事件盒整合、消化、整理記憶、存前查重這些一次看好幾條舊記憶的地方）：
 * 每條照它那條線的私聊時鐘，見面來的照那場見面。整個角色都沒有時鐘＝undefined，送出去的字一字不差。
 */
export interface MemoryNodeTime {
    /** 現實時刻 → 故事時刻（不夾現在） */
    at: (node: MemoryNodeTimeKey) => (realMs: number) => number;
    /** 這條記憶那條線上故事裡的「現在」 */
    now: (node: MemoryNodeTimeKey) => number;
}

/** 照記憶的時鐘寫：存前把「今天、昨天」定成故事裡的日期 */
export function writeClockOfNodes(time: MemoryNodeTime | null | undefined): MemoryWriteClock | undefined {
    if (!time) return undefined;
    return { timeOf: m => m.timestamp, atFor: node => time.at(node || {}) };
}

/** 一條記憶在故事裡的時刻（不晚於那條線的現在）；沒有時鐘照原樣 */
export function nodeStoryAt(time: MemoryNodeTime | null | undefined, node: MemoryNodeTimeKey, realMs: number): number {
    if (!time) return realMs;
    return Math.min(time.at(node)(realMs), time.now(node));
}
