/**
 * 年度報告裡要翻聊天紀錄才知道的那幾樣（照上游 SullyOS 改寫）：最開始的幾句、口頭禪、小習慣、你沒來的那幾天、戳一戳和沒人收的轉帳。
 * 只看你跟點評角色的私聊（所有身份卡的線；小號也是 TA，一起算），選好角色後讀一遍，結果跟著數字快照存進歷史。
 * 見面、電話裡你說的話只拿來判斷「你在不在」，不算進口頭禪；角色私聊（pair~A~B）是 TA 跟別人聊的，不讀。
 * Soren 沒有 3D 小屋的小紙條，那一頁不出。口徑見 plans/year-review.md 第 2 批。
 */
import type { Emoji, Message } from '../../types';
import { DB } from '../db';
import { getCalendarDayDifference, getLocalDateKey } from '../localDate';
import { categoryOf, originalText } from '../usageStats';
import { isDateMirror } from '../meetingCastMeta';
import { stickerNameFromUrl } from '../messageFormat';
import { pickPhrases, type YearReviewPhrases } from './phrases';

export type YearReviewHabit =
    /** TA 最多連著發了幾則你才回。burst 是中間沒停過十分鐘、一口氣發的，prompt 是則數很少、你一小時內就回了，其餘是 waiting */
    | { key: 'streak'; kind: 'burst' | 'waiting' | 'prompt'; count: number; at: number }
    /** 說過晚安的夜晚、其中又接著聊的、最久多聊了幾分鐘 */
    | { key: 'goodnight'; nights: number; stayed: number; minutes: number }
    | { key: 'laugh'; char: '哈' | '嗚'; total: number; longest: number }
    | { key: 'longest'; chars: number; at: number }
    | { key: 'single'; days: number; at: number; text: string }
    | { key: 'like'; first: 'user' | 'char'; at: number; mine: number; theirs: number }
    | { key: 'newYear'; at: number; text: string }
    | { key: 'sticker'; name: string; count: number };

export interface YearReviewChat {
    /** 生成時的角色名 */
    name: string;
    /** 現存最早的幾句私聊，不限今年 */
    firstLines: { mine: boolean; text: string }[];
    phrases: YearReviewPhrases | null;
    pokes: { mine: number; theirs: number };
    /** 到現在還沒有人收的轉帳：toYou 是 TA 轉來、你沒收的 */
    unclaimed: { toYou: number; toThem: number };
    /** 最多四條，最突出的在前 */
    habits: YearReviewHabit[];
    /** 這一年隔得最久的一次；沒有隔滿三天時為 null */
    apart: { days: number; from: number; to: number; visits: number; back: string } | null;
}

/** 一則訊息裡用得到的部分，整段聊天只留這些在記憶體裡 */
export interface ChatLine {
    at: number;
    mine: boolean;
    /** 私聊裡的話；見面、電話裡的發言只用來判斷你在不在 */
    chat: boolean;
    kind: Message['type'];
    text: string;
    /** 表情包的名字（表情庫裡查得到的才有） */
    sticker?: string;
    /** 還沒人收的轉帳 */
    pending?: boolean;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const FIRST_LINES = 4;
const HABIT_LIMIT = 4;
const TEXT_LIMIT = 60;
const MIN_APART_DAYS = 3;
/** 從報告裡複製出來貼進聊天的那一大段，再生成一份時不能當成你說的話 */
const REPORT_TEXT = /^Soren \d{4} 年度報告 · /;
/** 不是誰說的話：彼方和小遊戲替你廣播的卡片、成績這類 */
const CARD_TYPES = new Set<string>(['vr_card', 'html_card', 'score_card', 'group_topic_card', 'theater_card']);

function clip(text: string, limit = TEXT_LIMIT): string {
    const chars = Array.from(text.replace(/\s+/g, ' ').trim());
    return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : chars.join('');
}

/** 不算誰說過的話時回 null。emojis 是表情庫，用來把表情包的網址換回名字。 */
export function toChatLine(m: Message, emojis: Emoji[] = []): ChatLine | null {
    if (m.groupId || (m.role !== 'user' && m.role !== 'assistant') || !Number.isFinite(m.timestamp)) return null;
    const meta = m.metadata || {};
    if (meta.proactiveHint || meta.hidden || meta.source === 'story_theater_memory' || CARD_TYPES.has(m.type)) return null;
    const text = originalText(m);
    if (REPORT_TEXT.test(text)) return null;
    // 多人見面的副本：TA 是被找來的那位，你那時也在，算你來過，但不是私聊
    const mirror = isDateMirror(m);
    const category = mirror ? 'date' : categoryOf(m);
    const chat = category === 'private';
    const mine = m.role === 'user';
    if (!chat && (!mine || category === 'other')) return null;
    // 定時發出的固定消息是你自己寫的，不是 TA 說的
    if (!mine && meta.activeMsg2?.messageType === 'fixed') return null;
    let sticker: string | undefined;
    if (chat && m.type === 'emoji' && typeof m.content === 'string') {
        const name = stickerNameFromUrl(emojis, m.content, typeof meta.stickerName === 'string' ? meta.stickerName : undefined);
        if (name !== '未知表情') sticker = name;
    }
    return {
        at: m.timestamp, mine, chat, kind: m.type, text: chat ? text : '',
        ...(sticker ? { sticker } : {}),
        ...(m.type === 'transfer' && !meta.receipt && (!meta.status || meta.status === 'pending') ? { pending: true } : {}),
    };
}

const length = (text: string) => Array.from(text).length;
const countOf = (texts: string[], pattern: RegExp) => texts.reduce((sum, text) => sum + (text.match(pattern)?.length ?? 0), 0);

/** 整個分句就是一句喜歡：「我也喜歡你」「好愛你呀」算；「不太喜歡你」「我媽很喜歡你」「喜歡你做的飯」「喜歡你嗎」不算。繁簡都認。 */
const LIKE = /^(?:我|是|真的?|好|超級?|超级?|最|很|太|也|還|还|一直|永遠|永远|就|更|特別|特别|非常|其實|其实|因為|因为|但|可是|都|越來越|越来越|說|说|再|只|會|会|今天|明天|每天|今年|明年|嗯|啊)*(?:喜歡|喜欢|愛|爱)死?(?:你|妳)(?:了|啊|呀|哦|喔|啦|喲|哟|噢|的)*$|^(?:i )?(?:really |still |also )?(?:love|like) you(?: too| so much)?$/i;
const saysLike = (text: string) => text.split(/[^\p{L}\p{N} ]+/u).some(clause => LIKE.test(clause.trim()));

function streakHabit(lines: ChatLine[], inYear: (at: number) => boolean): YearReviewHabit | null {
    const none = () => ({ count: 0, from: 0, to: 0, answered: Infinity });
    /** all 從你上次說話數到你再開口；burst 中間停過十分鐘就重新數，幾天前的一句才不會把那一口氣蓋住 */
    const best = { all: none(), burst: none() };
    let run = { all: none(), burst: none() };
    for (const line of lines) {
        if (line.mine) { run.all.answered = line.at; run = { all: none(), burst: none() }; continue; }
        if (run.burst.count && line.at - run.burst.to > 10 * MINUTE) run.burst = none();
        for (const kind of ['all', 'burst'] as const) {
            const current = run[kind];
            if (!current.count) current.from = line.at;
            current.count++;
            current.to = line.at;
            if (inYear(current.from) && current.count > best[kind].count) best[kind] = current;
        }
    }
    const { all, burst } = best;
    if (burst.count >= 10) return { key: 'streak', kind: 'burst', count: burst.count, at: burst.from };
    if (all.count < 3) return null;
    const prompt = all.to - all.from <= 10 * MINUTE && all.answered - all.to <= HOUR;
    return { key: 'streak', kind: prompt ? 'prompt' : 'waiting', count: all.count, at: all.from };
}

function goodnightHabit(mine: ChatLine[], inYear: (at: number) => boolean): YearReviewHabit | null {
    let nights = 0, stayed = 0, minutes = 0;
    for (let i = 0; i < mine.length; i++) {
        if (!inYear(mine[i].at) || !/晚安|good ?night|おやすみ/i.test(mine[i].text)) continue;
        nights++;
        // 之後隔不到三小時又說話，就還沒睡；這一夜裡再說的晚安不另算
        const start = mine[i].at;
        while (i + 1 < mine.length && mine[i + 1].at - mine[i].at < 3 * HOUR) i++;
        const extra = Math.round((mine[i].at - start) / MINUTE);
        if (extra >= 10) stayed++;
        minutes = Math.max(minutes, extra);
    }
    return nights >= 3 ? { key: 'goodnight', nights, stayed, minutes } : null;
}

/** 從夠得上的幾條裡挑最突出的，weight 越大越前面；連著說的那條一定在。 */
function pickHabits(lines: ChatLine[], year: number, now: number): YearReviewHabit[] {
    const inYear = (at: number) => new Date(at).getFullYear() === year;
    const mine = lines.filter(line => line.mine);
    const said = mine.filter(line => line.text && inYear(line.at));
    const texts = said.map(line => line.text);
    const found: { habit: YearReviewHabit; weight: number }[] = [];

    const streak = streakHabit(lines, inYear);
    if (streak) found.push({ habit: streak, weight: 2 });

    const goodnight = goodnightHabit(mine, inYear);
    if (goodnight?.key === 'goodnight') found.push({ habit: goodnight, weight: goodnight.stayed >= 3 ? 1 : .5 });

    const [ha, wu] = [countOf(texts, /哈/g), countOf(texts, /[嗚呜]/g)];
    const [char, total] = wu > ha ? ['嗚' as const, wu] : ['哈' as const, ha];
    if (total >= 20) {
        const longest = Math.max(...texts.flatMap(text => text.match(char === '哈' ? /哈+/g : /[嗚呜]+/g) ?? []).map(length), 1);
        found.push({ habit: { key: 'laugh', char, total, longest }, weight: total >= 300 ? .8 : .5 });
    }

    const long = said.reduce<ChatLine | null>((best, line) => (length(line.text) > length(best?.text ?? '') ? line : best), null);
    if (long) {
        const chars = length(long.text);
        if (chars >= 300) found.push({ habit: { key: 'longest', chars, at: long.at }, weight: .75 });
        else if (chars <= 40 && said.length >= 100) found.push({ habit: { key: 'longest', chars, at: long.at }, weight: .6 });
    }

    const days = new Map<string, ChatLine[]>();
    for (const line of mine) if (inYear(line.at)) { const key = getLocalDateKey(new Date(line.at)); days.set(key, [...(days.get(key) ?? []), line]); }
    days.delete(getLocalDateKey(new Date(now)));
    // 那天唯一的一則得是話，只戳了一下或發了個表情的不算
    const singles = [...days.values()].filter(list => list.length === 1 && list[0].text).map(([line]) => line);
    const single = singles.filter(line => length(line.text) >= 2 && length(line.text) <= 30)
        .reduce<ChatLine | null>((best, line) => (length(line.text) > length(best?.text ?? '') ? line : best), null);
    if (single) found.push({ habit: { key: 'single', days: singles.length, at: single.at, text: single.text }, weight: .7 });

    const likes = lines.filter(line => line.text && saysLike(line.text));
    const likesNow = likes.filter(line => inYear(line.at));
    if (likesNow.length) {
        const mineCount = likesNow.filter(line => line.mine).length;
        found.push({ habit: { key: 'like', first: likes[0].mine ? 'user' : 'char', at: likes[0].at, mine: mineCount, theirs: likesNow.length - mineCount }, weight: .85 });
    }

    const newYear = said[0];
    if (newYear && getLocalDateKey(new Date(newYear.at)) === `${year}-01-01`) {
        found.push({ habit: { key: 'newYear', at: newYear.at, text: clip(newYear.text) }, weight: new Date(newYear.at).getHours() === 0 ? .8 : .6 });
    }

    const stickers = new Map<string, number>();
    for (const { sticker, at } of mine) if (sticker && inYear(at)) stickers.set(sticker, (stickers.get(sticker) ?? 0) + 1);
    const [top] = [...stickers].sort((a, b) => b[1] - a[1]);
    if (top && top[1] >= 5) found.push({ habit: { key: 'sticker', name: top[0], count: top[1] }, weight: top[1] >= 20 ? .8 : .55 });

    return found.sort((a, b) => b.weight - a.weight).slice(0, HABIT_LIMIT).map(({ habit }) => habit);
}

function pickApart(lines: ChatLine[], year: number): YearReviewChat['apart'] {
    let best: { days: number; from: number; to: number } | null = null;
    let last: number | null = null;
    for (const { mine, at } of lines) {
        if (!mine) continue;
        // 從去年跨過來的不算「這一年」
        if (last !== null && new Date(last).getFullYear() === year && new Date(at).getFullYear() === year) {
            const days = getCalendarDayDifference(getLocalDateKey(new Date(last)), getLocalDateKey(new Date(at))) ?? 0;
            if (days > (best?.days ?? 0)) best = { days, from: last, to: at };
        }
        last = at;
    }
    if (!best || best.days < MIN_APART_DAYS) return null;
    const { from, to } = best;
    // 你沒說話，TA 卻在一小時以後傳來的，就是 TA 自己找來的；一次來訪會拆成好幾個氣泡
    let visits = 0, visited = -Infinity;
    for (const { mine, at, chat } of lines) {
        if (mine || !chat || at <= from + HOUR || at >= to) continue;
        if (at - visited > 10 * MINUTE) visits++;
        visited = at;
    }
    const day = getLocalDateKey(new Date(to));
    const back = lines.find(line => line.mine && line.at >= to && line.text && getLocalDateKey(new Date(line.at)) === day);
    return { ...best, visits, back: back ? clip(back.text) : '' };
}

/** 純函式：跟這個角色的全部聊天 → 要顯示的幾樣。 */
export function buildYearReviewChat(src: { year: number; now: number; name: string; userName: string; lines: ChatLine[] }): YearReviewChat {
    const { year, now, name } = src;
    const lines = [...src.lines].sort((a, b) => a.at - b.at);
    const thisYear = lines.filter(line => line.chat && new Date(line.at).getFullYear() === year);
    const count = (kind: Message['type'], mine: boolean, pending?: boolean) =>
        thisYear.filter(line => line.kind === kind && line.mine === mine && (!pending || line.pending)).length;
    return {
        name,
        firstLines: lines.filter(line => line.text).slice(0, FIRST_LINES).map(({ mine, text }) => ({ mine, text: clip(text) })),
        phrases: pickPhrases(lines, year, [name, src.userName]),
        pokes: { mine: count('interaction', true), theirs: count('interaction', false) },
        unclaimed: { toYou: count('transfer', false, true), toThem: count('transfer', true, true) },
        habits: pickHabits(lines, year, now),
        apart: pickApart(lines, year),
    };
}

/**
 * 讀這個角色（連同 TA 的小號）所有線上的私聊再算。ids 第一個是本人。
 * 一批一批讀、讀完立刻只留用得到的那幾個欄位，圖片和卡片的內容不留在記憶體裡。
 */
export async function readYearReviewChat(
    char: { ids: string[]; name: string }, year: number, userName: string, now = Date.now(), signal?: AbortSignal,
    /** 同一趟順便看每一則（見面那頁數段落用），不用為了別頁再讀一次私聊 */
    visit?: (message: Message) => void,
): Promise<YearReviewChat> {
    const emojis = await DB.getEmojis().catch(() => [] as Emoji[]);
    const lines: ChatLine[] = [];
    for (const id of char.ids) {
        signal?.throwIfAborted();
        await DB.eachPrivateMessageAllLines(id, message => {
            signal?.throwIfAborted();
            visit?.(message);
            const line = toChatLine(message, emojis);
            if (line) lines.push(line);
        });
    }
    return buildYearReviewChat({ year, now, name: char.name, userName, lines });
}
