/**
 * 年度報告每一頁寫死的文案（照上游改寫）：把數字快照變成要顯示的字，模型寫的話疊在上面。
 * 語氣溫柔克制：陳述句，不用驚嘆號，不堆形容詞。數是 0 寫「還沒有」，不寫「0 次」。
 * Soren 沒有「超過了多少人」，所以沒有排名句；多了好感度、羈絆、記事牆、見面、TA 的這一年五頁。
 * 好感度那頁不寫分數：這份報告會發給 TA、也會當材料給 TA 看，角色不看自己的分數（plans/affinity.md）。
 * 頁面照 id 渲染，結構見 YearReviewPageText。設計見 plans/year-review.md。
 */

import { YEAR_REVIEW_ACHIEVEMENTS } from './achievements';
import type { YearReviewAi } from './ai';
import { bookComparisonText } from './books';
import type { YearReviewHabit } from './chat';
import type { YearReviewLifeKey, YearReviewNumbers } from './numbers';
import type { YearReviewOnce, YearReviewOnceKey } from './once';

export type YearReviewPageId =
    | 'cover' | 'firstDay' | 'total' | 'topChar' | 'withChar' | 'firstTalk' | 'bestMonth' | 'hours' | 'lights'
    | 'phrases' | 'habits' | 'apart' | 'meet' | 'meetings' | 'memory' | 'links' | 'recalled' | 'story' | 'wishes'
    | 'memos' | 'affinity' | 'bond' | 'taYear' | 'once' | 'life' | 'achievements' | 'keywords' | 'letter' | 'summary';

/** 頁序；實際出哪幾頁照 yearReviewPageIds 篩 */
export const YEAR_REVIEW_PAGE_ORDER: readonly YearReviewPageId[] = [
    'cover', 'firstDay', 'total', 'topChar', 'withChar', 'firstTalk', 'bestMonth', 'hours', 'lights',
    'phrases', 'habits', 'apart', 'meet', 'meetings', 'memory', 'links', 'recalled', 'story', 'wishes',
    'memos', 'affinity', 'bond', 'taYear', 'once', 'life', 'achievements', 'keywords', 'letter', 'summary',
];

/** 你在各頁寫的評論，一頁一則 */
export type YearReviewReplies = Partial<Record<YearReviewPageId, string>>;

export const YEAR_REVIEW_PAGE_NAMES: Record<YearReviewPageId, string> = {
    cover: '封面', firstDay: '初遇', total: '這一年說了多少', topChar: '最常聊的人',
    withChar: '和 TA 說了多少', firstTalk: '第一次和 TA 說話', bestMonth: '和 TA 說話最多的月份', hours: '時間習慣',
    lights: '亮著燈的日子', phrases: '口頭禪', habits: '你們的小習慣', apart: '你沒來的那幾天', meet: '見面與電話',
    meetings: '和 TA 見面', memory: '記憶', links: '記憶連成的網', recalled: '翻出你們的記憶', story: '最長的一個故事',
    wishes: '盼著的事', memos: '記事牆', affinity: '好感度', bond: '羈絆', taYear: 'TA 的這一年',
    once: '只有過一次的事', life: '生活紀錄', achievements: '年度成就', keywords: '年度關鍵詞', letter: '寄語', summary: '彙總卡',
};

/** 一段：小字引子、大字、大字下的說明。見面與電話那頁有兩段。 */
export interface YearReviewBlock {
    lead: string | null;
    big: string | null;
    lines: string[];
}

export interface YearReviewPageText {
    id: YearReviewPageId;
    /** 頁名，如「時間習慣」 */
    name: string;
    /** 頁面上方那句，如「這一年，你們說了」 */
    title: string;
    blocks: YearReviewBlock[];
    /** 列表上方的小標題，如「小周 挑的三件」 */
    itemsTitle: string | null;
    /** 列表行：前三名、時間習慣、生活紀錄、年度回憶、關鍵詞、彙總數字… */
    items: { label: string; value: string }[];
    /** 模型寫的話，帶說話的人；沒點評的報告是空的 */
    speech: { speaker: string; text: string }[];
    /** 你在這一頁寫的評論 */
    reply: string | null;
    /** 這一頁有沒有預設收著的具體內容；有的話畫面給「打開看看」和分享開關 */
    secret: boolean;
    /** 這一頁的資料，一行一條，發給角色的卡片、給模型的材料用 */
    data: string[];
    /** 複製文字用的純文字版 */
    plainText: string;
}

export interface YearReviewCopyContext {
    userName: string;
    /** 點評角色的名字；不點評時是 null */
    charName: string | null;
    /** 露出記憶原文、故事名這些具體內容；不給就寫成「只有你們知道」 */
    open?: boolean;
    replies?: YearReviewReplies;
}

/**
 * 這份報告實際有哪些頁：聊天裡翻出來的幾頁各自有資料才出；沒選點評角色或今年沒和 TA 聊過時去掉和 TA 的那幾頁
 * （含 Soren 多的五頁）；一條記憶都沒有時「記憶連成的網」留著說明、後面三頁不出，有記憶但缺哪項就不出哪頁；
 * 一檔都沒夠著時去掉「年度成就」；沒有模型內容時去掉關鍵詞和寄語。
 */
export function yearReviewPageIds(numbers: YearReviewNumbers, ai: YearReviewAi | null): YearReviewPageId[] {
    const { palace, chat, withChar } = numbers;
    const remembered = !!palace?.memories;
    const m = numbers.memos;
    const meetings = numbers.meetings;
    const has: Partial<Record<YearReviewPageId, boolean>> = {
        withChar: !!withChar, firstTalk: !!withChar?.first, bestMonth: !!withChar,
        links: !!palace, recalled: remembered && !!palace?.recalled, story: remembered && !!palace?.story,
        wishes: remembered && !!palace && palace.wishes.fulfilled + palace.wishes.waiting > 0,
        phrases: !!chat?.phrases, habits: !!chat?.habits.length, apart: !!chat?.apart, once: !!numbers.once?.length,
        lights: !!numbers.lights, achievements: !!numbers.achievements?.length, keywords: !!ai, letter: !!ai,
        meetings: !!withChar && !!meetings && (withChar.meet ? meetingDetailsShown(meetings) : meetings.meetings + meetings.plays > 0),
        memos: !!withChar && !!m && m.noted + m.promisesDone + m.promisesPending > 0,
        affinity: !!withChar && !!numbers.affinity,
        bond: !!withChar && !!numbers.bondSpace,
        taYear: !!withChar && !!numbers.taYear?.messages,
    };
    return YEAR_REVIEW_PAGE_ORDER.filter(id => has[id] !== false);
}

const fmt = (n: number) => n.toLocaleString('en-US');
/** 四萬一千字寫「4.1 萬字」，不到一萬照實寫 */
const charsText = (n: number) => (n >= 10000 ? `${Number((n / 10000).toFixed(1))} 萬字` : `${fmt(n)} 字`);
const chineseCount = (n: number) => (['', '一', '兩', '三'][n] ?? String(n));

function dateText(at: number, withYear: boolean): string {
    const d = new Date(at);
    return `${withYear ? `${d.getFullYear()} 年 ` : ''}${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

/** 'YYYY-MM-DD' → 「2 月 9 日」 */
const dateKeyText = (key: string) => `${Number(key.slice(5, 7))} 月 ${Number(key.slice(8, 10))} 日`;

/** 0–23 點 → 「凌晨 4 點」「中午 12 點」「晚上 10 點」 */
export function hourText(hour: number): string {
    if (hour < 6) return `凌晨 ${hour} 點`;
    if (hour < 12) return `上午 ${hour} 點`;
    if (hour === 12) return '中午 12 點';
    if (hour < 18) return `下午 ${hour - 12} 點`;
    return `晚上 ${hour - 12} 點`;
}

function durationText(seconds: number): string {
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (hours) return minutes ? `${hours} 小時 ${minutes} 分鐘` : `${hours} 小時`;
    return minutes ? `${minutes} 分鐘` : '不到 1 分鐘';
}

const block = (part: Partial<YearReviewBlock>): YearReviewBlock => ({ lead: null, big: null, lines: [], ...part });

const LIFE_ROWS: Record<YearReviewLifeKey, { label: string; value: (n: string) => string }> = {
    diaries: { label: '日記', value: n => `${n} 篇` },
    bankTransactions: { label: '記帳', value: n => `${n} 筆` },
    songs: { label: '寫歌', value: n => `${n} 首` },
    momentPosts: { label: '朋友圈', value: n => `${n} 則動態` },
    anniversaries: { label: '紀念日', value: n => `記下 ${n} 個` },
    gallery: { label: '資料庫', value: n => `一共 ${n} 張` },
    emojis: { label: '表情包', value: n => `一共 ${n} 個` },
};

/** 寄語裡挑一句放彙總卡：去掉稱呼和落款，取第一句長短合適的。 */
export function letterQuote(letter: string): string {
    const sentences = (letter.match(/[^\n。！？!?]*[。！？!?]|[^\n。！？!?]+/g) ?? []).map(s => s.trim()).filter(Boolean);
    const body = sentences.filter(s => !/[：:]$/.test(s) && Array.from(s).length >= 6);
    const quote = body.find(s => Array.from(s).length <= 30) ?? body[0] ?? sentences[0] ?? '';
    return Array.from(quote).length > 40 ? `${Array.from(quote).slice(0, 40).join('')}…` : quote;
}

const clockText = (at: number) => `${new Date(at).getHours()}:${String(new Date(at).getMinutes()).padStart(2, '0')}`;

/** 「你們的小習慣」裡的一條；聊天原文只在 open 時寫出來。 */
function habitText(habit: YearReviewHabit, name: string, year: number, open: boolean): { label: string; value: string } {
    const day = (at: number) => dateText(at, new Date(at).getFullYear() !== year);
    switch (habit.key) {
        case 'streak':
            return { label: '連著說得最多的一次', value: habit.kind === 'burst' ? `${day(habit.at)}，${name} 一口氣傳來 ${fmt(habit.count)} 則。那天發生了什麼？`
                : habit.kind === 'waiting' ? `${day(habit.at)}，你沒回的時候，${name} 一個人說了 ${fmt(habit.count)} 則。`
                    : `${name} 最多連著說了 ${habit.count} 則，就等到了你。你回得很及時。` };
        case 'goodnight':
            return { label: '說完晚安以後', value: habit.stayed
                ? `說過晚安的夜晚有 ${fmt(habit.nights)} 個，其中 ${fmt(habit.stayed)} 個又接著聊，最久的一次多聊了 ${durationText(habit.minutes * 60)}。`
                : `說過晚安的夜晚有 ${fmt(habit.nights)} 個，每一次都說到做到。` };
        case 'laugh':
            return { label: habit.char.repeat(3), value: `這一年你打了 ${fmt(habit.total)} 個「${habit.char}」${habit.longest > 2 ? `，最長的一串有 ${fmt(habit.longest)} 個` : ''}。` };
        case 'longest':
            return { label: '最長的一則訊息', value: habit.chars >= 100
                ? `${day(habit.at)}，一則就有 ${fmt(habit.chars)} 個字。那天你有很多話想說。` : `也只有 ${habit.chars} 個字，你一向言簡意賅。` };
        case 'single':
            return { label: '只說了一句話的日子', value: `有 ${fmt(habit.days)} 天，你只和 ${name} 說了一句話。${open ? `${day(habit.at)}那句是「${habit.text}」。` : ''}` };
        case 'like': {
            const times = [habit.mine ? `你說了 ${fmt(habit.mine)} 次` : '', habit.theirs ? `${name} 說了 ${fmt(habit.theirs)} 次` : ''].filter(Boolean).join('，');
            return { label: '說喜歡', value: `先說「喜歡你」的是${habit.first === 'user' ? '你' : ` ${name}`}，在 ${day(habit.at)}。這一年，${times}。` };
        }
        case 'newYear':
            return { label: '新年第一句', value: `1 月 1 日 ${clockText(habit.at)}，${open ? `你對 ${name} 說「${habit.text}」。` : `你和 ${name} 說了新年的第一句話。`}` };
        case 'sticker':
            return { label: '傳得最多的表情包', value: open ? `「${habit.name}」，${fmt(habit.count)} 次。` : `同一個表情，你傳了 ${fmt(habit.count)} 次。` };
    }
}

/** 戳一戳和沒人收的轉帳，放在「和 TA」那頁的數字下面。 */
function smallActions({ name, pokes, unclaimed }: NonNullable<YearReviewNumbers['chat']>): string[] {
    const lines: string[] = [];
    if (pokes.theirs && pokes.mine) lines.push(`${name} 戳了你 ${fmt(pokes.theirs)} 次，你戳了 TA ${fmt(pokes.mine)} 次。`);
    else if (pokes.theirs) lines.push(`${name} 戳了你 ${fmt(pokes.theirs)} 次，你還沒有戳回去。`);
    else if (pokes.mine) lines.push(`你戳了 ${name} ${fmt(pokes.mine)} 次，TA 還沒有戳回來。`);
    if (unclaimed.toYou) lines.push(`${name} 有 ${fmt(unclaimed.toYou)} 筆轉帳，你一直沒有收。`);
    if (unclaimed.toThem) lines.push(`你有 ${fmt(unclaimed.toThem)} 筆轉帳，${name} 一直沒有收。`);
    return lines;
}

const ONCE_TEXT: Record<YearReviewOnceKey, string> = {
    game: '跑過一次團', novel: '寫過一本小說', song: '寫過一首歌', guidebook: '玩過一局攻略本', course: '上過一門課',
    letter: '寫過一封信', capsule: '封過一份留給以後', valentine: '過了情人節', whiteday: '過了白色情人節', like520: '過了 520',
};

/** 「只有過一次的事」的一行：信是寫給誰，其餘是和誰一起 */
function onceText({ key, title, who }: YearReviewOnce, open: boolean): string {
    const named = open && title ? `，叫「${title}」` : '';
    if (key === 'letter') return `${who ? `給 ${who} ` : ''}${ONCE_TEXT.letter}${named}`;
    return `${who ? `和 ${who} ` : ''}${ONCE_TEXT[key]}${named}`;
}

/** 見面那頁的兩項：最常一起來的、話最多的一場 */
function meetingItems(m: NonNullable<YearReviewNumbers['meetings']>, open: boolean, anyDay: (at: number) => string): PageBody['items'] {
    const items: PageBody['items'] = [];
    if (m.companion) items.push({ label: '最常一起來的', value: `${m.companion.name}，${fmt(m.companion.count)} 場` });
    if (m.longest) {
        items.push({ label: '話最多的一場', value: `${open && m.longest.title ? `「${m.longest.title}」，` : ''}${anyDay(m.longest.at)}，${fmt(m.longest.messages)} 段` });
    }
    return items;
}

/** 場次寫在見面與電話那頁之後，見面那頁還有沒有東西可說 */
function meetingDetailsShown(m: NonNullable<YearReviewNumbers['meetings']>): boolean {
    return m.meetings > 0 && !!(m.group || m.completed || m.companion || m.longest);
}

export const ONLY_YOURS = '只有你們知道';
const ONLY_YOURS_THING = '一件只有你們知道的事';

type PageBody = Omit<YearReviewPageText, 'id' | 'name' | 'data' | 'reply' | 'plainText'>;

function pageBody(id: YearReviewPageId, n: YearReviewNumbers, ai: YearReviewAi | null, ctx: YearReviewCopyContext): PageBody {
    const speak = (text: string | undefined) => (ai && ctx.charName && text ? [{ speaker: ctx.charName, text }] : []);
    const page = (title: string, rest: Partial<PageBody> = {}): PageBody =>
        ({ title, blocks: [], itemsTitle: null, items: [], speech: [], secret: false, ...rest });
    const open = !!ctx.open;
    const ta = n.withChar?.name ?? ctx.charName ?? 'TA';
    const anyDay = (at: number) => dateText(at, new Date(at).getFullYear() !== n.year);

    switch (id) {
        case 'cover':
            return page('年度報告', {
                blocks: [block({ big: String(n.year), lines: [`${withLatinGap(ctx.userName || '你')}和 Soren 的這一年`] })],
                speech: speak(ai?.opening),
            });

        case 'firstDay': {
            const first = n.firstDay;
            return page('還記得你第一次在 Soren 說話，是什麼時候嗎', {
                blocks: [first
                    ? block({
                        big: dateText(first.at, true),
                        lines: [first.daysAgo > 0 ? `到今天，已經過了 ${fmt(first.daysAgo)} 天。` : '就是今天。', '照這台裝置上留著最早的一則紀錄算。'],
                    })
                    : block({ lines: ['這台裝置上還沒有你傳過的訊息。'] })],
            });
        }

        case 'total': {
            const t = n.total;
            const detail = [
                t.chars > 0 ? `共 ${fmt(t.chars)} 個字${t.book ? `，${bookComparisonText(t.book)}` : ''}。` : '',
                t.userMessages > 0 ? `其中 ${fmt(t.userMessages)} 則是你說的。` : '',
            ].join('');
            const blocks = [t.messages > 0
                ? block({ big: `${fmt(t.messages)} 則訊息`, lines: detail ? [detail] : [] })
                : block({ lines: ['這一年你們還沒有說過話。'] })];
            if (t.allTimeMessages) blocks.push(block({ lines: [`從第一天算起，你的聊天紀錄一共 ${fmt(t.allTimeMessages)} 則。`] }));
            return page('這一年，你們說了', { blocks, speech: speak(ai?.comments.total) });
        }

        case 'topChar': {
            const [first] = n.topChars;
            const blocks = [first
                ? block({ big: first.name, lines: [`${fmt(first.messages)} 則${first.chatDays ? ` · 聊了 ${fmt(first.chatDays)} 天` : ''}`] })
                : block({ lines: ['這一年還沒有和誰聊過天。'] })];
            const pairs = n.pairs;
            if (pairs?.messages) {
                blocks.push(block({ lines: [`你不在的時候，角色之間也私下聊了 ${fmt(pairs.messages)} 則${pairs.top ? `，聊得最多的是 ${pairs.top.names[0]} 和 ${pairs.top.names[1]}` : ''}。`] }));
            }
            return page('這一年，陪你最久的是', {
                blocks,
                items: n.topChars.map(c => ({ label: c.name, value: `${fmt(c.messages)} 則` })),
                speech: speak(ai?.comments.topChar),
            });
        }

        case 'withChar': {
            const c = n.withChar;
            if (!c) return page('');
            const actions = n.chat ? smallActions(n.chat) : [];
            return page(`和 ${c.name}`, {
                blocks: [block({ big: `${fmt(c.messages)} 則` }), ...(actions.length ? [block({ lines: actions })] : [])],
                items: [{ label: '你說的', value: charsText(c.userChars) }, { label: `${c.name} 說的`, value: charsText(c.charChars) }],
            });
        }

        case 'firstTalk': {
            const c = n.withChar;
            if (!c?.first) return page('');
            const lines = n.chat?.firstLines ?? [];
            return page(`第一次和 ${c.name} 說話，是`, {
                blocks: [
                    block({ big: dateText(c.first.at, true) }),
                    c.first.daysAgo > 0
                        ? block({ lead: '到今天，你們認識了', big: `${fmt(c.first.daysAgo)} 天`, lines: c.chatDays > 0 ? [`這一年有 ${fmt(c.chatDays)} 天都說了話。`] : [] })
                        : block({ lines: ['就是今天。'] }),
                ],
                secret: lines.length > 0,
                itemsTitle: open && lines.length ? '最開始的幾句' : null,
                items: open ? lines.map(line => ({ label: line.mine ? '你' : c.name, value: line.text })) : [],
            });
        }

        case 'bestMonth': {
            const c = n.withChar;
            if (!c) return page('');
            const { streak } = c;
            return page(`和 ${c.name} 說話最多的是`, {
                blocks: [block({
                    big: `${c.months.indexOf(Math.max(...c.months)) + 1} 月`,
                    lines: streak && streak.days > 1
                        ? [`從 ${dateKeyText(streak.from)}到 ${dateKeyText(streak.to)}，你們一天沒落下，連著說了 ${fmt(streak.days)} 天。`] : [],
                })],
            });
        }

        case 'hours': {
            const h = n.hours;
            if (h.peakHour === null) {
                return page('你最常出現的時候是', { blocks: [block({ lines: ['這一年你還沒有說過話。'] })], speech: speak(ai?.comments.time) });
            }
            const items: PageBody['items'] = [];
            if (h.latestNight) {
                items.push({ label: '最晚的一次', value: `${dateText(h.latestNight.at, false)} 凌晨 ${clockText(h.latestNight.at)}，和 ${h.latestNight.name}` });
            }
            if (h.busiestDay) items.push({ label: '話最多的一天', value: `${dateKeyText(h.busiestDay.date)}，說了 ${fmt(h.busiestDay.messages)} 則` });
            if (h.longestStreak > 0) items.push({ label: '最長連續', value: h.longestStreak > 1 ? `${fmt(h.longestStreak)} 天，一天沒落下` : '1 天' });
            return page('你最常出現的時候是', { blocks: [block({ big: hourText(h.peakHour) })], items, speech: speak(ai?.comments.time) });
        }

        case 'lights':
            return page('說過話的日子，點一盞燈', {
                blocks: [block({ big: `${fmt(n.total.chatDays)} 天`, lines: [`${n.year} 年有 ${n.lights.length || 365} 天，這些天都是亮著的。`] })],
            });

        case 'phrases': {
            const c = n.chat;
            if (!c?.phrases) return page('');
            const { mine, theirs, borrowed } = c.phrases;
            const row = (label: string, list: typeof mine) => (list.length
                ? [{ label, value: open ? list.map(phrase => `「${phrase.text}」${fmt(phrase.count)} 次`).join('，') : ONLY_YOURS }] : []);
            return page('你們的口頭禪', {
                blocks: borrowed ? [block({ lines: [
                    `${open ? `「${borrowed.text}」` : '有一句話，'}是${borrowed.first === 'char' ? ` ${c.name} ` : '你'}先說的。${anyDay(borrowed.at)}起，${borrowed.first === 'char' ? '你' : `${c.name} `}也開始說了。`,
                ] })] : [],
                items: [...row('你常說', mine), ...row(`${c.name} 常說`, theirs)],
                secret: true,
            });
        }

        case 'habits': {
            const c = n.chat;
            if (!c?.habits.length) return page('');
            return page(`你和 ${c.name} 的小習慣`, {
                items: c.habits.map(habit => habitText(habit, c.name, n.year, open)),
                secret: c.habits.some(habit => 'text' in habit || habit.key === 'sticker'),
                speech: speak(ai?.comments.habits),
            });
        }

        case 'apart': {
            const c = n.chat;
            if (!c?.apart) return page('');
            const { days, from, to, visits, back } = c.apart;
            return page('你沒來的那幾天', {
                blocks: [
                    block({ big: `${fmt(days)} 天`, lines: [`從 ${anyDay(from)}到 ${anyDay(to)}，你沒有來找 ${c.name}，是你們這一年裡隔得最久的一次。${visits ? `那幾天裡，${c.name} 來找過你 ${fmt(visits)} 次。` : ''}`] }),
                    ...(back ? [block({ lead: '回來以後，你說的第一句', big: open ? back : ONLY_YOURS })] : []),
                ],
                secret: !!back,
            });
        }

        case 'meet': {
            const all = n.meet;
            const callBlock = (calls: number, seconds: number) => (calls > 0
                ? block({ big: `打了 ${fmt(calls)} 通電話`, lines: seconds > 0 ? [`一共 ${durationText(seconds)}。`] : [] })
                : block({ big: '你們還沒有打過電話' }));
            const mine = n.withChar?.meet;
            // 2026-12-31 以前存的快照沒有跟 TA 的數字：照當時寫的，是所有角色加起來的，標明白
            if (!mine || !n.withChar) {
                return page(n.withChar ? '除了打字，這一年你和大家還' : '除了打字，你們還', {
                    blocks: [
                        all.encounters > 0 ? block({ big: `見了 ${fmt(all.encounters)} 面` }) : block({ big: '你們還沒有見過面' }),
                        callBlock(all.calls, all.callSeconds),
                    ],
                    speech: speak(ai?.comments.meet),
                });
            }
            // 場次跟下一頁同一份：有見面紀錄就照它（被找去的多人見面也算），演的那場分開說
            const real = n.meetings ? n.meetings.meetings : mine.encounters;
            const plays = n.meetings ? n.meetings.plays : 0;
            const meetBlock = real > 0
                ? block({ big: `見了 ${fmt(real)} 面`, lines: plays ? [`另外還一起演了 ${fmt(plays)} 場戲。`] : [] })
                : block({ big: '你們還沒有真的見過面', lines: plays ? [`倒是一起演過 ${fmt(plays)} 場戲。`] : [] });
            const blocks = [meetBlock, callBlock(mine.calls, mine.callSeconds)];
            if (all.encounters !== mine.encounters || all.calls !== mine.calls) {
                const parts = [all.encounters > 0 ? `見了 ${fmt(all.encounters)} 面` : '', all.calls > 0 ? `打了 ${fmt(all.calls)} 通電話` : ''].filter(Boolean);
                if (parts.length) blocks.push(block({ lines: [`算上所有角色，這一年你一共${parts.join('、')}。`] }));
            }
            return page(`除了打字，你和 ${ta} 還`, { blocks, speech: speak(ai?.comments.meet) });
        }

        case 'meetings': {
            const m = n.meetings;
            if (!m) return page('');
            // 見面與電話那頁已經寫了場次（新的快照）：這頁只說那幾場裡的事
            if (n.withChar?.meet) {
                if (!meetingDetailsShown(m)) return page('');
                const detail = [
                    m.group ? `其中 ${fmt(m.group)} 場還有別人在。` : '',
                    m.completed ? `走到完結的有 ${fmt(m.completed)} 場。` : '',
                ].filter(Boolean);
                return page(`那 ${fmt(m.meetings)} 場見面裡`, {
                    blocks: detail.length ? [block({ lines: detail })] : [],
                    items: meetingItems(m, open, anyDay),
                    secret: !!m.longest?.title,
                    speech: speak(ai?.comments.meetings),
                });
            }
            const lines = [
                m.group ? `其中 ${fmt(m.group)} 場還有別人在。` : '',
                m.completed ? `走到完結的有 ${fmt(m.completed)} 場。` : '',
                m.meetings && m.plays ? `另外還一起演了 ${fmt(m.plays)} 場戲。` : '',
            ].filter(Boolean);
            return page(`這一年，你和 ${ta} 見了`, {
                blocks: [m.meetings
                    ? block({ big: `${fmt(m.meetings)} 場`, lines })
                    : block({ big: `${fmt(m.plays)} 場戲`, lines: ['你們今年沒有真的見面，倒是一起演過戲。'] })],
                items: meetingItems(m, open, anyDay),
                secret: !!m.longest?.title,
                speech: speak(ai?.comments.meetings),
            });
        }

        case 'memory': {
            const m = n.memory;
            const memories = ai?.memories ?? [];
            const memoLine = m.memos ? [`記事牆上還記了 ${fmt(m.memos)} 條小事。`] : [];
            return page('這一年，TA 們記下了', {
                blocks: [m.newThisYear === null
                    ? block({ lines: ['這一年的記憶沒能讀出來。', ...memoLine] })
                    : m.newThisYear > 0
                        ? block({ big: `${fmt(m.newThisYear)} 件事`, lines: [...(m.topRoom ? [`放得最多的房間是${m.topRoom.name}。`] : []), ...memoLine] })
                        : block({ lines: ['這一年記憶宮殿裡還沒有新的記憶。', ...memoLine] })],
                itemsTitle: memories.length && ctx.charName ? `${ctx.charName} 挑的${chineseCount(memories.length)}件` : null,
                items: memories.map(memory => ({ label: `${memory.month} 月`, value: memory.text })),
            });
        }

        case 'links': {
            const p = n.palace;
            if (!p?.memories) return page('記憶連成的網', { blocks: [block({ lines: [`這一年，${p?.name ?? ta} 的記憶宮殿裡還沒有關於你們的事。`] })] });
            const blocks = [p.links > 0
                ? block({ big: `${fmt(p.links)} 條連結`, lines: [p.memories > 1 ? `${fmt(p.memories)} 件事，一件牽著另一件。` : '1 件事，牽著以前的許多件。'] })
                : block({ big: `${fmt(p.memories)} 件事`, lines: ['還沒有哪兩件連在一起。'] })];
            if (p.milestone) blocks.push(block({ lead: `第 ${fmt(p.milestone.count)} 件記在`, big: dateText(p.milestone.at, false) }));
            return page(p.links > 0 ? `這一年，${p.name} 記下的事連起來有` : `這一年，${p.name} 記下了`, {
                blocks,
                secret: p.words.length > 0,
                items: open && p.words.length ? [{ label: '出現得最多的詞', value: p.words.slice(0, 6).join('、') }] : [],
            });
        }

        case 'recalled': {
            const r = n.palace?.recalled;
            if (!r) return page('');
            const name = n.palace!.name;
            return page(`到現在，${withLatinGap(name)}翻出你們的記憶`, {
                blocks: [
                    block({
                        big: `${fmt(r.total)} 次`,
                        lines: [`每次聊天、見面、想找你之前，${withLatinGap(name)}都會先在記憶宮殿裡翻一翻，一次會翻出好幾件，所以這個數字會很大。`],
                    }),
                    block({
                        lead: `翻出來最多的一件，${fmt(r.top.count)} 次`,
                        big: open ? r.top.text : ONLY_YOURS_THING,
                        lines: r.top.at === null ? [] : [`記於 ${anyDay(r.top.at)}`],
                    }),
                ],
                secret: true,
            });
        }

        case 'story': {
            const s = n.palace?.story;
            if (!s) return page('');
            return page('你們最長的一個故事', {
                blocks: [
                    block({ big: open ? s.name : ONLY_YOURS, lines: [`從 ${dateText(s.from, false)}說到 ${dateText(s.to, false)}，前後 ${fmt(s.pieces)} 段。`] }),
                    block({ lead: `這一年，${n.palace!.name} 把你們的事收成了`, big: `${fmt(n.palace!.stories)} 個故事` }),
                ],
                secret: true,
            });
        }

        case 'wishes': {
            const p = n.palace;
            if (!p) return page('');
            const { fulfilled, items, waiting } = p.wishes;
            const left = waiting > 0 ? [block({ lines: [`還有 ${fmt(waiting)} 件，留著明年等。`] })] : [];
            if (!fulfilled) return page(`${p.name} 盼著的事`, { blocks: left });
            return page(`${p.name} 盼著的事，成真了`, {
                blocks: [block({ big: `${fmt(fulfilled)} 件` }), ...left],
                items: items.map(item => ({ label: `${new Date(item.at).getMonth() + 1} 月`, value: open ? item.text : ONLY_YOURS_THING })),
                secret: true,
            });
        }

        case 'memos': {
            const m = n.memos;
            if (!m) return page('');
            const blocks = [m.noted > 0
                ? block({ big: `${fmt(m.noted)} 條`, lines: m.topKind ? [`最常記的是「${m.topKind.label}」，有 ${fmt(m.topKind.count)} 條。`] : [] })
                : block({ lines: [`這一年，${ta} 還沒在記事牆上記下你的事。`] })];
            if (m.promisesDone > 0) {
                blocks.push(block({ lead: '說好的事，做到了', big: `${fmt(m.promisesDone)} 件`, lines: m.promisesPending ? [`還有 ${fmt(m.promisesPending)} 件沒做到，留著。`] : [] }));
            } else if (m.promisesPending > 0) {
                blocks.push(block({ lines: [`還有 ${fmt(m.promisesPending)} 件說好的事，等著做到。`] }));
            }
            return page(`這一年，${ta} 記下你的小事`, { blocks, speech: speak(ai?.comments.memos) });
        }

        case 'affinity': {
            const a = n.affinity;
            if (!a) return page('');
            const moved = a.builtThisYear
                ? `今年才開始記，起點是「${a.stageFromName}」。`
                : a.stageTo > a.stageFrom ? `年初還在「${a.stageFromName}」，往前走了 ${fmt(a.stageTo - a.stageFrom)} 階。`
                    : a.stageTo === a.stageFrom ? `跟年初一樣，一直在「${a.stageFromName}」。`
                        : `年初在「${a.stageFromName}」，現在退到了這裡。`;
            const blocks = [block({ big: a.stageToName, lines: [moved, ...(a.events ? [`這一年，有 ${fmt(a.events)} 件事讓 TA 對你的看法有了變化。`] : [])] })];
            if (a.biggest) {
                blocks.push(block({
                    lead: '記得最清楚的一次',
                    big: open ? a.biggest.fact : ONLY_YOURS_THING,
                    lines: [`${anyDay(a.biggest.at)}。${a.biggest.change > 0 ? '那次之後，TA 離你更近了。' : '那次之後，TA 退開了一點。'}`],
                }));
            }
            return page(`這一年，${ta} 和你走到了`, {
                blocks,
                items: a.topDim ? [{ label: '現在最深的一項', value: a.topDim.label }] : [],
                secret: !!a.biggest,
                speech: speak(ai?.comments.affinity),
            });
        }

        case 'bond': {
            const b = n.bondSpace;
            if (!b) return page('');
            const counts = [
                b.lettersSent || b.lettersReceived ? `信：${[b.lettersSent ? `你寫了 ${fmt(b.lettersSent)} 封` : '', b.lettersReceived ? `TA 寫了 ${fmt(b.lettersReceived)} 封` : ''].filter(Boolean).join('，')}。` : '',
                b.giftsGiven || b.giftsReceived ? `禮物：${[b.giftsGiven ? `你送了 ${fmt(b.giftsGiven)} 份` : '', b.giftsReceived ? `TA 送了 ${fmt(b.giftsReceived)} 份` : ''].filter(Boolean).join('，')}。` : '',
                b.promisesKept ? `約定：做到了 ${fmt(b.promisesKept)} 次。` : '',
                b.moments ? `片刻：記下了 ${fmt(b.moments)} 個。` : '',
            ].filter(Boolean);
            const where = `路線是${b.routeLabel}，現在是「${b.stageLabel}」。`;
            return page(`你和 ${ta} 的羈絆`, {
                blocks: [
                    b.days !== null ? block({ lead: b.daysLabel, big: `第 ${fmt(b.days)} 天`, lines: [where] }) : block({ big: b.stageLabel, lines: [where] }),
                    ...(counts.length ? [block({ lines: counts })] : [block({ lines: ['這一年空間裡還沒有信、禮物和約定。'] })]),
                ],
                itemsTitle: b.milestones.length ? '今年的里程碑' : null,
                items: b.milestones.map(m => ({ label: dateText(m.at, false), value: open ? m.title : ONLY_YOURS_THING })),
                secret: b.milestones.length > 0,
                speech: speak(ai?.comments.bond),
            });
        }

        case 'taYear': {
            const t = n.taYear;
            if (!t?.messages) return page('');
            return page(`你不在的時候，${ta} 也和別人聊天`, {
                blocks: [block({ big: `${fmt(t.messages)} 則`, lines: [`跟 ${fmt(t.people)} 位角色私下聊過。聊了什麼，是他們的事。`] })],
                items: t.top.map(p => ({ label: p.name, value: `${fmt(p.messages)} 則` })),
                speech: speak(ai?.comments.taYear),
            });
        }

        case 'once': {
            const list = n.once ?? [];
            return page('這一年，只有過一次的事', {
                items: list.map(item => ({ label: dateText(item.at, false), value: onceText(item, open) })),
                secret: list.some(({ title }) => title),
            });
        }

        case 'life': {
            const { items } = n.life;
            return page('聊天之外，這一年還留下了', {
                // 這頁是整支手機的數，不分是跟誰（2026-12-31，Liora 以為是跟 TA 的）
                blocks: [block({ lines: [items.length ? '這些是整支手機一起留下的，不分是跟誰。' : '聊天之外的這些功能，這一年還沒有用過。'] })],
                items: items.map(item => ({ label: LIFE_ROWS[item.key].label, value: LIFE_ROWS[item.key].value(fmt(item.count)) })),
                speech: speak(ai?.comments.life),
            });
        }

        case 'achievements': {
            const list = n.achievements ?? [];
            return page(`這一年，你拿到了 ${list.length} 枚成就`, {
                items: list.map(({ key, count, level }) => {
                    const { name, unit } = YEAR_REVIEW_ACHIEVEMENTS[key];
                    return { label: name, value: `${key === 'chars' ? charsText(count) : `${fmt(count)} ${unit}`}，第 ${level} 級` };
                }),
            });
        }

        case 'keywords': {
            const keywords = ai?.keywords ?? [];
            return page(`${ctx.charName ?? ''} 給你這一年的${chineseCount(keywords.length) || ''}個詞`.trim(), {
                blocks: ai?.title ? [block({ lead: '年度稱號', big: ai.title })] : [],
                items: keywords.map(k => ({ label: k.word, value: k.reason })),
            });
        }

        case 'letter':
            return page(`最後，${ctx.charName ?? ''} 有幾句話想說`, { speech: speak(ai?.letter) });

        case 'summary': {
            const items = [
                { label: '訊息', value: n.total.messages, unit: '則' },
                { label: '聊天的日子', value: n.total.chatDays, unit: '天' },
                { label: '見面', value: n.meet.encounters, unit: '次' },
                { label: '被記住的事', value: n.memory.newThisYear ?? 0, unit: '件' },
            ].filter(item => item.value > 0).map(item => ({ label: item.label, value: `${fmt(item.value)} ${item.unit}` }));
            const blocks = [block({ big: String(n.year), lines: [ctx.charName ? `${ctx.userName || '你'} 和 ${ctx.charName}` : ctx.userName || '你'] })];
            if (ai?.title) blocks.push(block({ lead: '年度稱號', big: ai.title }));
            if (ai?.keywords.length) blocks.push(block({ lines: [ai.keywords.map(k => k.word).join(' · ')] }));
            return page('年度報告', { blocks, items, speech: speak(ai?.letter ? letterQuote(ai.letter) : undefined) });
        }
    }
}

/** 標題、數字和列表，一行一條；不含點評和評論。 */
function dataLines(body: PageBody): string[] {
    const lines = [body.title];
    for (const b of body.blocks) lines.push(...[b.lead, b.big, ...b.lines].filter((s): s is string => !!s));
    if (body.itemsTitle) lines.push(body.itemsTitle);
    lines.push(...body.items.map(item => `${item.label}：${item.value}`));
    return lines.filter(Boolean);
}

export function buildYearReviewPage(id: YearReviewPageId, numbers: YearReviewNumbers, ai: YearReviewAi | null, ctx: YearReviewCopyContext): YearReviewPageText {
    const body = pageBody(id, numbers, ai, ctx);
    const reply = ctx.replies?.[id]?.trim() || null;
    const name = YEAR_REVIEW_PAGE_NAMES[id];
    const data = dataLines(body);
    const plainText = [
        `Soren ${numbers.year} 年度報告 · ${name}`, ...data,
        // 寫成「某某 說」，不和「小周：9,295 則」這種資料行混在一起
        ...body.speech.map(s => `${s.speaker} 說：${s.text}`),
        ...(reply ? [`${ctx.userName || '我'} 的評論：${reply}`] : []),
    ].join('\n');
    return { id, name, ...body, data, reply, plainText };
}

/** 照 yearReviewPageIds 的順序出這份報告的全部頁。 */
export function buildYearReviewPages(numbers: YearReviewNumbers, ai: YearReviewAi | null, ctx: YearReviewCopyContext): YearReviewPageText[] {
    return yearReviewPageIds(numbers, ai).map(id => buildYearReviewPage(id, numbers, ai, ctx));
}

/** 這幾頁是模型自己要寫的，或只是收尾，不當材料送 */
const NOT_MATERIAL = new Set<YearReviewPageId>(['cover', 'keywords', 'letter', 'summary']);

/** 名字結尾是英文或數字時後面空一格再接中文（「Liora 和 Soren」），中文名照舊黏著（「小明和 Soren」） */
export function withLatinGap(name: string): string {
    return /[A-Za-z0-9]$/.test(name) ? `${name} ` : name;
}

/**
 * 給模型的材料：每一頁的資料照寫死的文案攤開（具體內容都露出來，TA 本來就在場），一頁一段、帶頁名與這頁的評論鍵。
 * 點評請求（ai.ts 的 generateYearReviewAi）照這份寫各頁一句；年度回憶要的記憶原文另外附。
 */
export function yearReviewMaterial(numbers: YearReviewNumbers, ctx: Pick<YearReviewCopyContext, 'userName' | 'charName'>): string {
    return yearReviewPageIds(numbers, null)
        .filter(id => !NOT_MATERIAL.has(id))
        .map(id => {
            const page = buildYearReviewPage(id, numbers, null, { ...ctx, open: true });
            return [`【${page.name}】${YEAR_REVIEW_PAGE_COMMENT[id] ? `（comments.${YEAR_REVIEW_PAGE_COMMENT[id]}）` : ''}`, ...page.data].join('\n');
        })
        .join('\n\n');
}

/** 哪一頁的那句點評放在 comments 的哪個鍵 */
export const YEAR_REVIEW_PAGE_COMMENT: Partial<Record<YearReviewPageId, keyof YearReviewAi['comments']>> = {
    total: 'total', topChar: 'topChar', hours: 'time', habits: 'habits', meet: 'meet', life: 'life',
    meetings: 'meetings', memos: 'memos', affinity: 'affinity', bond: 'bond', taYear: 'taYear',
};
