/**
 * 記憶上的時間照故事的時鐘說（2026-12-16，Liora：私聊設了自定義／靜止的時間，心聲和私聊還是照現實說「十天前」）。
 *
 * 時間戳照舊存現實時刻，給模型看的時候才換成故事裡的時刻：記憶宮殿召回的日期與「約幾天前的事」、
 * 內文「昨天」後面補的〔日期〕、每日總結／月度總結的日期、心聲的「上一次」、聊天裡「你此刻的心裡話」的「約幾小時前」。
 * 時鐘從 utils/dateStoryTime.ts 的 `memoryTimeOf(clock)`／`chatMemoryTime(char)` 拿：
 * 設定時間之前的事照原本的間隔往回推，之後照時鐘走（時間停著就都是「今天」）。
 * 沒有時鐘（真實＋流動、時間關閉）就是 undefined，輸出跟以前一字不差。
 */
import { getLocalDateKey } from './localDate';

export interface StoryTimeMap {
    /** 故事裡的現在 */
    now: number;
    /** 現實時刻 → 故事時刻 */
    at: (realMs: number) => number;
}

/** 記憶上的日期（每日總結的 2026-12-05、2026/12/5、2026年12月5日；月度總結的 2026-11，後面可以帶備註）換成故事裡的日期；看不懂或沒有時鐘原樣回。 */
export function storyDateLabel(text: string, time: StoryTimeMap | undefined): string {
    if (!time) return text;
    const day = text.match(/^(\s*)(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})日?(?!\d)([\s\S]*)$/);
    if (day) {
        const real = new Date(Number(day[2]), Number(day[3]) - 1, Number(day[4]), 12).getTime();
        if (!Number.isFinite(real)) return text;
        return `${day[1]}${getLocalDateKey(new Date(time.at(real)))}${day[5]}`;
    }
    const month = text.match(/^(\s*)(\d{4})[-/年](\d{1,2})月?(?![\d/-])([\s\S]*)$/);
    if (month) {
        const real = new Date(Number(month[2]), Number(month[3]) - 1, 15, 12).getTime();
        if (!Number.isFinite(real)) return text;
        const d = new Date(time.at(real));
        return `${month[1]}${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}${month[4]}`;
    }
    return text;
}
