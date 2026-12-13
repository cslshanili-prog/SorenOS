const DAY_MS = 24 * 60 * 60 * 1000;

function localDayNumber(date: Date): number {
    return Math.floor(Date.UTC(
        date.getFullYear(),
        date.getMonth(),
        date.getDate(),
    ) / DAY_MS);
}

/**
 * 給記憶日期補上相對今天的距離，避免模型把有明確年份的舊事仍誤判成“最近”。
 *
 * 寫成「約 N 天前的事」而不是「距今約 N 天」：2026-10-05 回報，剛做完一鍵歸檔、原文只剩
 * 10 條時，角色把最早那條記憶上的「距今約72天」讀成「系統提示我們 72 天沒聯絡」。
 * 措辭要讓人一看就知道這是「那件事」的時間，不是兩個人多久沒說話。
 *
 * 按本地日曆日計算，而不是直接拿毫秒相除；這樣跨夏令時或午夜附近也不會偏一天。
 */
export function formatMemoryDateWithDistance(
    createdAt: number,
    now: number = Date.now(),
): string {
    const date = new Date(createdAt);
    const today = new Date(now);
    if (Number.isNaN(date.getTime()) || Number.isNaN(today.getTime())) return '日期不詳';

    const dayDistance = localDayNumber(today) - localDayNumber(date);
    const relative = dayDistance === 0
        ? '今天'
        : dayDistance > 0
            ? `約${dayDistance}天前的事`
            : `約${Math.abs(dayDistance)}天后`;

    const calendarDate = `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
    return `${calendarDate}（${relative}）`;
}

/**
 * 事件盒的日期：一件事橫跨好幾天時寫成「2026年11月3日～11月20日（約23天前的事）」，距離從最後一天算。
 * 同一天就跟 formatMemoryDateWithDistance 一樣。（plans/memory-palace-cleanup.md 2.1 第 3 點）
 */
export function formatMemorySpanWithDistance(
    start: number,
    end: number,
    now: number = Date.now(),
): string {
    const from = new Date(Math.min(start, end));
    const to = new Date(Math.max(start, end));
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return formatMemoryDateWithDistance(end, now);
    if (localDayNumber(from) === localDayNumber(to)) return formatMemoryDateWithDistance(to.getTime(), now);
    const single = formatMemoryDateWithDistance(to.getTime(), now);
    const tail = single.slice(single.indexOf('（'));
    const toText = from.getFullYear() === to.getFullYear()
        ? `${to.getMonth() + 1}月${to.getDate()}日`
        : `${to.getFullYear()}年${to.getMonth() + 1}月${to.getDate()}日`;
    return `${from.getFullYear()}年${from.getMonth() + 1}月${from.getDate()}日～${toText}${tail}`;
}

/** 一群記憶的起訖（拿來算事件盒的時間範圍）；沒有可用日期回 null。 */
export function memorySpan(nodes: { createdAt: number }[]): { start: number; end: number } | null {
    const times = nodes.map(n => n.createdAt).filter(t => Number.isFinite(t) && t > 0);
    return times.length ? { start: Math.min(...times), end: Math.max(...times) } : null;
}
