import type { MemoryNode } from './types';
import { addLocalDays, getLocalDateKey, parseLocalDateKey } from '../localDate';
import { memoryCalendarFor, memoryKeyText, memoryKeyWorldYmd, memoryMonthText, memoryYearText, type MemoryCalendar } from '../memoryCalendar';

/** Strict opt-in. Missing, malformed and old config all preserve the original text. */
export function relativeTimeEnabled(): boolean {
    try { return JSON.parse(localStorage.getItem('os_memory_palace_config') || '{}').relativeTimeAnnotations === true; }
    catch { return false; }
}

const numberPattern = '[0-9零〇一二兩三四五六七八九十百千]+';
const expressionPattern = `昨天|昨晚|前天|今天|今晚|明天|明晚|後天|上週|上個月|去年|${numberPattern}天前|${numberPattern}個月前`;
export interface RelativeTimeAnnotation { start: number; end: number; expression: string; label: string }

function readNumber(text: string): number | null {
    if (/^\d+$/.test(text)) return Number(text);
    const digits: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 兩: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    if (!/[十百千]/.test(text)) return Number([...text].map(c => digits[c]).join(''));
    let result = 0, current = 0, previousUnit = Infinity;
    for (const c of text) {
        if (c in digits) { current = digits[c]; continue; }
        const unit = ({ 十: 10, 百: 100, 千: 1000 } as Record<string, number>)[c];
        if (!unit || unit >= previousUnit) return null;
        result += (current || 1) * unit;
        previousUnit = unit;
        current = 0;
    }
    return result + current;
}

function expressions(content: string) {
    // Do not match suffixes of unsupported expressions, or annotate text already dated by the user.
    return [...content.matchAll(new RegExp(expressionPattern, 'g'))].filter(match => {
        const before = content[match.index! - 1] || '';
        const after = content.slice(match.index! + match[0].length);
        if (/[\d零〇一二两兩三四五六七八九十百千万萬点點.]/.test(before)) return false;
        if (before === '大' && /^(前天|[后後]天)$/.test(match[0])) return false;
        if (match[0] === '上週' && /^[一二三四五六日天末]/.test(after)) return false;
        if (/^\s*[（(〔【]\s*(?:\d{4}年|\d{1,2}[月./-]|約?[^）)〕】\d]{1,8}?\s*\d{1,6}\s*年\s*\d{1,2}\s*月)/.test(after)) return false;
        return true;
    });
}

export function hasRelativeTime(content: string): boolean { return expressions(content).length > 0; }

/** Disabled edits do not create or alter any date relationship. */
export function relativeTimeEdit(node: MemoryNode, content: string, enabled: boolean): Partial<MemoryNode> {
    if (!enabled || node.archived || node.isBoxSummary) return {};
    if (!hasRelativeTime(content)) return { relativeTimeAnchor: undefined };
    return {}; // Preserve the original source; editing cannot manufacture or move its date.
}

/** Fail closed when the model rewrites relative wording instead of retaining its source. */
export function hasMatchingRelativeSource(content: string, source: string): boolean {
    const matches = expressions(content);
    return matches.length > 0 && matches.every(match => source.includes(match[0]));
}

function chineseDate(key: string, calendar?: MemoryCalendar): string {
    if (calendar) {
        const text = memoryKeyText(key, calendar);
        if (text) return text;
    }
    const [y, m, d] = key.split('-').map(Number);
    return `${y}年${m}月${d}日`;
}

/**
 * 一段文字裡每個相對時間照參照日（YYYY-MM-DD，公元）換算成的日期；不看開關、不看節點狀態。
 * calendar：角色所在世界的曆法（utils/memoryCalendar.ts），日期照時間線寫；沒有＝公元、一字不差。
 */
export function relativeTimeLabels(content: string, key: string, calendar?: MemoryCalendar): RelativeTimeAnnotation[] {
    const anchor = parseLocalDateKey(key);
    if (!anchor) return [];
    const world = memoryKeyWorldYmd(key, calendar) ?? { year: anchor.getFullYear(), month: anchor.getMonth() + 1, day: anchor.getDate() };
    const dayOffsets: Record<string, number> = { 昨天: -1, 昨晚: -1, 前天: -2, 今天: 0, 今晚: 0, 明天: 1, 明晚: 1, 後天: 2, 上週: -7 };
    return expressions(content).flatMap(match => {
        const expression = match[0];
        let label: string;
        if (expression in dayOffsets) {
            label = chineseDate(addLocalDays(key, dayOffsets[expression]), calendar) + (expression === '上週' ? '前後' : '');
        } else if (expression === '去年') {
            label = memoryYearText(world.year - 1, calendar);
        } else {
            const months = expression === '上個月' || expression.endsWith('個月前');
            const amount = expression === '上個月' ? 1 : readNumber(expression.replace(months ? /[个個]月前$/ : /天前$/, ''));
            if (amount === null || !Number.isSafeInteger(amount) || amount < 0 || amount > 9999) return [];
            if (months) {
                // Month precision only; avoid March 31 -> March 3 rollover when subtracting February.
                const date = new Date(world.year, world.month - 1 - amount, 1);
                if (date.getFullYear() < 1) return [];
                label = memoryMonthText(date.getFullYear(), date.getMonth() + 1, calendar);
            } else label = chineseDate(addLocalDays(key, -amount), calendar);
        }
        return [{ start: match.index!, end: match.index! + expression.length, expression, label }];
    });
}

export function relativeTimeAnnotations(node: MemoryNode, enabled: boolean): RelativeTimeAnnotation[] {
    if (!enabled || node.archived || node.isBoxSummary || !node.relativeTimeAnchor) return [];
    return relativeTimeLabels(node.content, anchorDisplayKey(node.relativeTimeAnchor));
}

/** 畫面上的參照日：寫的時候有故事時鐘就是那句話在故事裡的那天 */
export function anchorDisplayKey(anchor: NonNullable<MemoryNode['relativeTimeAnchor']>): string {
    return anchor.storyDateKey && parseLocalDateKey(anchor.storyDateKey) ? anchor.storyDateKey : anchor.dateKey;
}

// ─── 記憶整理第 1 批（plans/memory-palace-cleanup.md 2.1）：新記憶不帶相對時間 ─────────

const PART_OF_DAY: Record<string, string> = { 昨晚: '晚上', 今晚: '晚上', 明晚: '晚上' };
/** 沒有原訊息來源、只能拿記憶日期當參照時，「今天」以外的都只是大概 */
const approximateLabel = (a: RelativeTimeAnnotation) => (a.expression === '今天' || a.label.endsWith('前後')) ? a.label : `${a.label}左右`;

/**
 * 把相對時間直接換成日期（「TA昨天加班」→「TA2026年12月1日加班」）。
 * approximate：參照日只是記憶日期、不是說那句話的那天，換出來的日期加「約」。
 */
export function absolutizeRelativeTime(content: string, key: string, approximate = false, calendar?: MemoryCalendar): string {
    let out = content;
    for (const a of relativeTimeLabels(content, key, calendar).reverse()) {
        const exact = a.label + (PART_OF_DAY[a.expression] || '');
        const text = approximate && a.expression !== '今天' && !a.label.endsWith('前後') ? `約${exact}` : exact;
        out = out.slice(0, a.start) + text + out.slice(a.end);
    }
    return out;
}

/** 保留原字、後面補日期（「昨天〔2026年12月1日〕」），外部搬家這種不能動原文的用。 */
export function annotateRelativeTime(content: string, key: string, approximate = false, calendar?: MemoryCalendar): string {
    let out = content;
    for (const a of relativeTimeLabels(content, key, calendar).reverse()) {
        out = out.slice(0, a.end) + `〔${approximate ? approximateLabel(a) : a.label}〕` + out.slice(a.end);
    }
    return out;
}

/** 記憶那天（本地日期鍵） */
function nodeDateKey(ts: number): string | null {
    return Number.isFinite(ts) && ts > 0 ? getLocalDateKey(new Date(ts)) : null;
}

/** 現實的那天 → 故事裡的那天（取那天中午換，跟召回同一套） */
function storyKeyOfRealKey(key: string, at: (realMs: number) => number): string | null {
    const day = parseLocalDateKey(key);
    return day ? nodeDateKey(at(day.getTime() + 12 * 3600_000)) : null;
}

/**
 * 新記憶進宮殿前把殘留的相對時間定下來（plans/memory-palace-cleanup.md 2.1 第 2 點）。
 * 有原訊息來源（relativeTimeAnchor）照說那句話的那天換；沒有就照記憶日期換、標「約」。
 * replace＝直接換成日期（換完就不需要來源了，順手拿掉）；annotate＝保留原字補日期。
 * at：故事的時鐘（utils/storyTimeMap.ts 的 MemoryWriteClock.atFor）——「今天」是故事裡的那天，
 * 錨點寫的時候記了故事裡的日期就照它；沒給照現實、一字不差。
 */
export function settleRelativeTime(
    node: MemoryNode,
    mode: 'replace' | 'annotate',
    fallbackAt?: number,
    at?: (realMs: number) => number,
    /** 角色所在世界的曆法：換成的日期照時間線寫（不給照這條記憶的角色那個世界找；沒有＝公元） */
    calendar: MemoryCalendar = memoryCalendarFor(node.charId),
): MemoryNode {
    if (!node.content || !hasRelativeTime(node.content)) return node;
    const anchor = node.relativeTimeAnchor;
    const realAnchorKey = anchor?.dateKey && parseLocalDateKey(anchor.dateKey) ? anchor.dateKey : undefined;
    const anchorKey = anchor?.storyDateKey && parseLocalDateKey(anchor.storyDateKey)
        ? anchor.storyDateKey
        : realAnchorKey && at ? storyKeyOfRealKey(realAnchorKey, at) : realAnchorKey;
    const realAt = fallbackAt ?? node.createdAt;
    const key = anchorKey || nodeDateKey(at && Number.isFinite(realAt) && realAt > 0 ? at(realAt) : realAt);
    if (!key) return node;
    const approximate = !anchorKey;
    const content = mode === 'replace'
        ? absolutizeRelativeTime(node.content, key, approximate, calendar)
        : annotateRelativeTime(node.content, key, approximate, calendar);
    if (content === node.content) return node;
    const next: MemoryNode = { ...node, content };
    if (mode === 'replace') delete next.relativeTimeAnchor;
    return next;
}

/**
 * 召回時給模型看的內文（plans/memory-palace-cleanup.md 2.1 第 4 點）：舊記憶裡還有「昨天」的，**不看開關**一律補上指哪天。
 * 有原訊息來源照來源；沒有照記憶日期（事件盒摘要傳成員最晚那天），標「左右」。底層正文不動。
 */
export function memoryContentForRecall(
    node: MemoryNode,
    fallbackAt?: number,
    /** 故事的時鐘（utils/storyTimeMap.ts）：〔〕裡換算的日期照故事裡的那天；沒給照現實 */
    at?: (realMs: number) => number,
    /** 角色所在世界的曆法：〔〕裡的日期照時間線寫（不給照這條記憶的角色那個世界找；沒有＝公元） */
    calendar: MemoryCalendar = memoryCalendarFor(node.charId),
): string {
    if (!node.content || !hasRelativeTime(node.content)) return node.content || '';
    const anchorKey = node.relativeTimeAnchor?.dateKey;
    const anchorDay = anchorKey ? parseLocalDateKey(anchorKey) : null;
    if (anchorKey && anchorDay && !node.isBoxSummary) {
        // 寫的時候記了故事裡的那天就照它（不再換一次）；沒記才拿現在的時鐘換
        const written = node.relativeTimeAnchor?.storyDateKey;
        const storyKey = at
            ? (written && parseLocalDateKey(written) ? written : nodeDateKey(at(anchorDay.getTime() + 12 * 3600_000)))
            : anchorKey;
        return annotateRelativeTime(node.content, storyKey || anchorKey, false, calendar);
    }
    const realAt = fallbackAt ?? node.createdAt;
    const key = nodeDateKey(at && Number.isFinite(realAt) && realAt > 0 ? at(realAt) : realAt);
    return key ? annotateRelativeTime(node.content, key, true, calendar) : node.content;
}

export function memoryContentWithDates(node: MemoryNode, enabled = relativeTimeEnabled()): string {
    const annotations = relativeTimeAnnotations(node, enabled);
    let content = node.content;
    for (const annotation of annotations.reverse()) {
        content = content.slice(0, annotation.end) + `〔${annotation.label}〕` + content.slice(annotation.end);
    }
    return content;
}
