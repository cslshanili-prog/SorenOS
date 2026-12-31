/**
 * 年度報告的點評：角色一次請求寫完的全部內容（開場白、各頁一句、三個關鍵詞、稱號、年度回憶、寄語）。
 * 照上游 SullyOS 的設計（一次請求、JSON、逐欄驗、寄語缺了才算失敗、格式不對最多重試兩次），照 Soren 的路組
 * （plans/year-review.md「跟上游不一樣的」第 5 條）：
 *
 * - 用角色的對話模型（`resolveCharacterChatApi`），調用記錄帶角色與用途，掛了時備援認得是誰的那組。
 * - system 是核心上下文（人設、世界書、羈絆、好感分寸〔不帶數字〕、說話語言），召回清空：這裡自己挑今年的記憶當材料，
 *   召回出來的多半不是今年的事，模型會拿去寫成年度回憶（上游同一個理由）。最後接 `bondFinalLock`。
 * - 回覆先照 `thinkTags` 拆掉思考再解析。
 * - 材料裡記憶的日期照這條線的故事時鐘與角色所在世界的曆法寫；報告的數字是現實裡用 Soren 的日子，兩套分開說清楚。
 *
 * 沒有點評、或點評沒寫成時是 null，報告照寫死的文案也能看。
 */
import type { APIConfig, CharacterProfile, MemoryFragment, UserProfile } from '../../types';
import { ContextBuilder } from '../context';
import { resolveCharacterChatApi } from '../characterApi';
import { extractContent, extractJson, safeFetchJson } from '../safeApi';
import { splitThinkTags } from '../thinkTags';
import { getLocalDateKey } from '../localDate';
import { describeClockNote, makeChatClock } from '../dateStoryTime';
import { chatMemoryTimeFor } from '../lineStoryTimeLoad';
import { memoryCalendarFor, type MemoryCalendar } from '../memoryCalendar';
import { storyDateLabel, type StoryTimeMap } from '../storyTimeMap';
import { MemoryNodeDB } from '../memoryPalace/db';
import type { MemoryNode } from '../memoryPalace/types';
import { recallDates } from '../memoryPalace/formatter';
import { displayMemoryContent } from '../memoryPalace/sourceLabel';
import { speakingLanguageBlock } from '../chatLanguage';
import { bondForChar } from '../bond/registry';
import { bondFinalLock } from '../bond/prompt';
import { isYearReviewMemory } from './memoryNote';
import { withLatinGap, yearReviewMaterial } from './copy';
import type { YearReviewNumbers } from './numbers';

/** 各頁一句的鍵。跟上游一樣的六個，加 Soren 多的五頁。 */
export type YearReviewCommentKey =
    | 'total' | 'topChar' | 'time' | 'habits' | 'meet' | 'life'
    | 'meetings' | 'memos' | 'affinity' | 'bond' | 'taYear';

export const YEAR_REVIEW_COMMENT_KEYS: YearReviewCommentKey[] = [
    'total', 'topChar', 'time', 'habits', 'meet', 'life', 'meetings', 'memos', 'affinity', 'bond', 'taYear',
];

export interface YearReviewAi {
    /** 封面的開場白 */
    opening: string;
    /** 各頁一句；那一頁沒出現、或模型沒寫，就沒有 */
    comments: Partial<Record<YearReviewCommentKey, string>>;
    /** 年度回憶：TA 從這一年的記憶裡挑的幾件，一件一句 */
    memories: { month: number; text: string }[];
    /** 三個關鍵詞，各帶一句為什麼 */
    keywords: { word: string; reason: string }[];
    /** 年度稱號 */
    title: string;
    /** 寄語；缺了這份點評就算沒寫成 */
    letter: string;
}

/** 認請求用的開頭（測試、API 調用記錄裡一眼看得出是哪個任務） */
export const YEAR_REVIEW_PROMPT_MARKER = '### [年度報告點評任務]';

/** 給模型的材料總長上限（字），數字那段也算在內。Soren 比上游多五頁，上限放寬一些 */
export const YEAR_REVIEW_MATERIAL_LIMIT = 9000;

/** 每個鍵要 TA 看著哪一頁說什麼；材料裡每頁標著自己的鍵 */
const COMMENT_HINTS: Record<YearReviewCommentKey, string> = {
    total: '看到這一年說了多少話時的一句',
    topChar: '看到最常聊的人時的一句',
    time: '看到時間習慣（最常出現的鐘點、最晚的一次、話最多的一天）時的一句',
    habits: '看到你們的小習慣時的一句；連著傳很多則的那天如果留有記憶，就說說那天怎麼了',
    meet: '看到你們兩個見面、打電話的次數時的一句（頁上「算上所有角色」那行是跟大家加起來的，不是你們兩個的）',
    meetings: '看到你們兩個見面的那一頁時的一句',
    memos: '看到你在記事牆記下的小事時的一句',
    affinity: '看到你對對方的感覺這一年怎麼走過來時的一句（只說感覺，不說分數、階段的數字）',
    bond: '看到你們的羈絆（在一起多少天、信、禮物、約定）時的一句',
    taYear: '看到你這一年跟別的角色私下聊了多少時的一句',
    life: '看到生活紀錄時的一句（這頁是整支手機一起留下的，不只你們兩個）',
};

export interface YearReviewKeyDay {
    /** 「2026 年 5 月 16 日，話最多的一天」 */
    label: string;
    /** 這個角色在當天留下的記憶，可能為空 */
    memories: string[];
    /** 這一天跟這個角色無關時的說明（最晚的一次是跟別人聊的），有它就不列記憶 */
    note: string | null;
}

/** 拉丁字母、數字、半形標點佔半格；漢字、假名、全形標點一格 */
const narrow = (ch: string) => /^[\u0000-\u024F\u1E00-\u1EFF\u2000-\u206F]$/.test(ch);
const wordChar = (ch: string | undefined) => !!ch && /^[A-Za-z0-9\u00C0-\u024F'’-]$/.test(ch);

/**
 * 照寬度截：上限是漢字的數，英文一個字母算半個（2026-12-31，Liora 的英文角色點評一句就被 120 字切掉一半）。
 * 超過才截，截在詞與詞之間、不切半個英文字，後面補「…」。
 */
export function clipByWidth(value: unknown, max: number): string {
    const text = typeof value === 'string' ? value.trim() : '';
    const chars = Array.from(text);
    let width = 0;
    for (const ch of chars) width += narrow(ch) ? 0.5 : 1;
    if (width <= max) return text;
    let cut = 0;
    width = 0;
    while (cut < chars.length && width + (narrow(chars[cut]) ? 0.5 : 1) <= max - 1) width += narrow(chars[cut++]) ? 0.5 : 1;
    // 截在英文單字中間：往回退到上一個空白或標點（退太多就算了，照原處截）
    if (wordChar(chars[cut - 1]) && wordChar(chars[cut])) {
        let back = cut - 1;
        while (back > 0 && wordChar(chars[back - 1])) back--;
        if (cut - back < 24 && back > 0) cut = back;
    }
    const head = chars.slice(0, cut).join('').replace(/[\s,，、;；:：—–-]+$/u, '');
    return `${head}…`;
}

const clip = clipByWidth;

const dayKeyOf = (at: number) => getLocalDateKey(new Date(at));
const monthDayOf = (key: string) => `${Number(key.slice(5, 7))} 月 ${Number(key.slice(8, 10))} 日`;
const fullDayOf = (key: string) => `${key.slice(0, 4)} 年 ${monthDayOf(key)}`;

/** 每日總結的日期是寫進去的字，分隔符不一定 */
function normalizeDateKey(date: string): string {
    const m = /(\d{4})\D+(\d{1,2})\D+(\d{1,2})/.exec(date ?? '');
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}

/** 報告的數字是現實裡的日子；記憶照故事時鐘與世界曆法寫。key-day 找記憶照現實那天找，寫出來的記憶照故事寫 */
export interface KeyDayNode {
    content: string;
    createdAt: number;
    importance: number;
}

/**
 * 報告裡點了名的幾天（初遇、跟 TA 第一次私聊、最晚的一次、話最多的一天、一口氣傳很多則的那天、最長的一則）各自留下了什麼記憶。
 * 數字只說明那天聊了多少；月度總結和照重要度挑的記憶不一定落在這幾天，要讓角色說得出當天的事得照日期單獨找。
 * 有每日總結就用每日總結，沒有再用記憶宮殿裡當天的條目（每日總結就是那些條目合成的，兩樣都放會重複）。
 */
export function pickKeyDayMemories(input: {
    numbers: YearReviewNumbers;
    charId: string;
    userName: string;
    dailyMemories: Pick<MemoryFragment, 'date' | 'summary'>[];
    nodes: KeyDayNode[];
    /** 一條記憶寫進材料時的樣子（日期照故事時鐘、舊的「用戶不在場」換成名字）；不給就用原文 */
    render?: (node: KeyDayNode) => string;
}): YearReviewKeyDay[] {
    const { numbers, charId } = input;
    const user = withLatinGap(input.userName || '對方');
    const render = input.render ?? ((node: KeyDayNode) => node.content);
    const on = (keys: string[]) => {
        const daily = input.dailyMemories
            .filter(m => m.summary?.trim() && keys.includes(normalizeDateKey(m.date)))
            .map(m => clip(m.summary, 400));
        if (daily.length) return daily;
        return input.nodes
            .filter(n => n.content?.trim() && keys.includes(dayKeyOf(n.createdAt)))
            .sort((a, b) => b.importance - a.importance)
            .slice(0, 4)
            .map(n => clip(render(n), 240));
    };
    const days: YearReviewKeyDay[] = [];
    if (numbers.firstDay) {
        const key = dayKeyOf(numbers.firstDay.at);
        days.push({ label: `${fullDayOf(key)}，${user}第一次在 Soren 說話`, memories: on([key]), note: null });
    }
    const first = numbers.withChar?.first;
    if (first) {
        const key = dayKeyOf(first.at);
        days.push({ label: `${fullDayOf(key)}，${user}第一次跟你私聊`, memories: on([key]), note: null });
    }
    const night = numbers.hours.latestNight;
    if (night) {
        const date = new Date(night.at);
        const key = dayKeyOf(night.at);
        const mine = night.kind === 'character' && night.id === charId;
        // 凌晨的聊天常被記在前一天晚上，兩天都找
        const keys = [getLocalDateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() - 1)), key];
        days.push({ label: `${monthDayOf(key)}凌晨，最晚的一次`, memories: mine ? on(keys) : [], note: mine ? null : `那次是跟${night.name}聊的，不是跟你。` });
    }
    if (numbers.hours.busiestDay) {
        const key = numbers.hours.busiestDay.date;
        days.push({ label: `${monthDayOf(key)}，話最多的一天`, memories: on([key]), note: null });
    }
    for (const habit of numbers.chat?.habits ?? []) {
        if (habit.key === 'streak' && habit.kind !== 'prompt') {
            const key = dayKeyOf(habit.at);
            const label = habit.kind === 'burst' ? `你一口氣傳了 ${habit.count} 則給${user}` : `${user}沒回的時候，你一個人說了 ${habit.count} 則`;
            days.push({ label: `${monthDayOf(key)}，${label}`, memories: on([key]), note: null });
        }
        if (habit.key === 'longest' && habit.chars >= 100) {
            const key = dayKeyOf(habit.at);
            days.push({ label: `${monthDayOf(key)}，${user}傳了最長的一則（${habit.chars} 個字）`, memories: on([key]), note: null });
        }
    }
    return days;
}

export interface YearReviewMaterialInput {
    /** yearReviewMaterial：每頁的數字與具體內容 */
    numbersText: string;
    keyDays?: YearReviewKeyDay[];
    /** 月度總結，month 已經照故事時鐘寫好 */
    monthlySummaries: { month: string; text: string }[];
    /** 記憶宮殿裡今年的片段，date 已經照故事時鐘與曆法寫好 */
    palaceMemories: { date: string; text: string }[];
    /** 這條線的時間不是現實（自訂時間、架空曆法、別的時區）：數字那段多說一句兩套日子不一樣 */
    storyClock?: boolean;
}

/**
 * 拼材料：數字整段放進去，接著依序放點了名的幾天、月度總結、記憶宮殿片段，放到總長上限為止。
 * 最後一條放不下時截到剩下的長度（剩得太少就不放）。每段標題下的說明不算進上限。
 */
export function buildYearReviewMaterial(input: YearReviewMaterialInput, limit = YEAR_REVIEW_MATERIAL_LIMIT): string {
    let budget = limit - Array.from(input.numbersText).length;
    const take = (lines: string[]) => {
        const kept: string[] = [];
        for (const line of lines) {
            if (budget <= 0) break;
            const chars = Array.from(line);
            if (chars.length <= budget) {
                kept.push(line);
                budget -= chars.length;
            } else {
                if (budget >= 50) kept.push(`${chars.slice(0, budget).join('')}…`);
                budget = 0;
            }
        }
        return kept;
    };
    const keyDays = take((input.keyDays ?? []).map(day => {
        if (day.note) return `${day.label}：${day.note}`;
        if (!day.memories.length) return `${day.label}：你這邊沒有留下這一天的記憶。`;
        return `${day.label}，你這邊記下的：\n${day.memories.map(m => `- ${m}`).join('\n')}`;
    }));
    const summaries = take(input.monthlySummaries.map(s => `${s.month}：${s.text.trim()}`));
    const memories = take(input.palaceMemories.map(m => `[${m.date}] ${m.text.trim()}`));
    const numbersNote = input.storyClock
        ? '（這裡的日子和鐘點是現實裡打開 Soren 聊天的時間，只說明那一刻聊了多少、聊到多晚，沒有記錄當時在聊什麼；跟你記憶上的日子（故事裡的日子）不是同一套，不要拿來對。）'
        : '（這裡的日子和鐘點只說明那一刻聊了多少、聊到多晚，沒有記錄當時在聊什麼。）';
    return [
        // 數字帶具體日子，記憶各有各的日子；把這點寫在資料旁邊，模型才不會把兩邊湊成同一件事（上游只寫在規矩裡試過，仍會湊）
        '## 報告裡的數字', numbersNote, input.numbersText,
        ...(keyDays.length ? ['## 報告裡點了名的幾天', '（這幾天的日子照現實。列出來的記憶確定是那一天記下的；寫著沒有留下記憶的，你不知道那天發生了什麼。）', keyDays.join('\n')] : []),
        '## 這一年的月度總結', '（只知道是哪個月的事。）', summaries.length ? summaries.join('\n') : '（沒有）',
        '## 記憶宮殿裡這一年的片段', '（照重要的先列，前面的日子是那件事在你記憶上的日子。）', memories.length ? memories.join('\n') : '（沒有）',
    ].join('\n\n');
}

export function buildYearReviewPrompt(input: { year: number; userName: string; charName: string; material: string }): string {
    const user = withLatinGap(input.userName || '對方');
    const commentLines = YEAR_REVIEW_COMMENT_KEYS.map(key => `    "${key}": "${COMMENT_HINTS[key]}"`).join(',\n');
    return `${YEAR_REVIEW_PROMPT_MARKER}
${user}打開了 Soren 的 ${input.year} 年度報告，請你以 ${input.charName} 的身分為這份報告寫點評。下面是報告裡的數字和你們這一年的記憶。

${input.material}

## 要寫的內容
只輸出一個 JSON 物件，結構如下：
{
  "opening": "封面上對${user}說的一兩句話",
  "comments": {
${commentLines}
  },
  "memories": [{ "month": 3, "text": "一句話寫一件事" }],
  "keywords": [{ "word": "關鍵詞", "reason": "一句解釋" }],
  "title": "給${user}的年度稱號，八個字以內",
  "letter": "寫給${user}的一段話，200 字左右"
}

## 規矩
- 用你平時跟${user}說話的口吻，平時用什麼語言就用什麼語言。
- 每句點評、開場一兩句就好：中文 60 字以內，英文 40 個詞以內。
- 每句點評只能用上面給的數字，不許編數字，不許寫沒發生過的事。好感度那頁只說感覺，不說分數。
- 「報告裡的數字」每頁標著它的鍵（comments.xxx），那一句就寫在那個鍵；材料裡沒有那一頁、或那頁寫的是還沒有，那一句留空字串。
- 提到記憶時照原文說，不添原文沒有的細節；記憶上的日子照材料寫，不要自己補鐘點，也不要把記憶和數字裡的某個日子（最晚的一次、話最多的一天這類）說成同一件事，除非「點了名的幾天」把那段記憶列在那一天底下。
- 「點了名的幾天」裡列出的記憶確定是那一天的，可以直接說那天的事；寫著沒有留下記憶、或者不是跟你聊的日子，只說數字，不猜當天發生了什麼。
- memories 至多三條，只能從上面的月度總結和記憶片段裡挑，盡量分散在不同月份；month 填那件事在你記憶上的月份，1 到 12 的數字。
- keywords 正好三個。
- 只輸出 JSON，不要任何別的文字。`;
}

/** 解析模型回覆（思考標籤先拆掉）。寄語缺了回 null（照格式不對處理）；其餘欄位缺了留空，陣列截到 3 個。 */
export function parseYearReviewAi(raw: string): YearReviewAi | null {
    const visible = splitThinkTags(raw).visible;
    const parsed = extractJson(visible, { silent: true });
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const letter = clip(parsed.letter, 1500);
    if (!letter) return null;
    const rawComments = parsed.comments && typeof parsed.comments === 'object' && !Array.isArray(parsed.comments) ? parsed.comments : {};
    const comments: YearReviewAi['comments'] = {};
    for (const key of YEAR_REVIEW_COMMENT_KEYS) {
        const text = clip(rawComments[key], 120);
        if (text) comments[key] = text;
    }
    const list = (value: unknown) => (Array.isArray(value) ? value : []).filter(item => item && typeof item === 'object');
    return {
        opening: clip(parsed.opening, 120),
        comments,
        memories: list(parsed.memories)
            .map(m => ({ month: parseInt(String(m.month), 10), text: clip(m.text, 80) }))
            .filter(m => m.month >= 1 && m.month <= 12 && m.text)
            .slice(0, 3),
        keywords: list(parsed.keywords)
            .map(k => ({ word: clip(k.word, 12), reason: clip(k.reason, 60) }))
            .filter(k => k.word)
            .slice(0, 3),
        title: clip(parsed.title, 20),
        letter,
    };
}

export type YearReviewAiResult =
    | { status: 'ok'; ai: YearReviewAi }
    | { status: 'noApi' }
    | { status: 'requestFailed'; error: string }
    | { status: 'badFormat' }
    | { status: 'cancelled' };

const RETRY_HINT = '\n\n（上次輸出的格式不對或缺了 letter，請嚴格照要求只輸出 JSON）';

/** 材料裡一條記憶的樣子：日期照故事時鐘與曆法、內文〔〕裡的日期一起換，舊的「用戶不在場」換成名字 */
function memoryRenderer(realNow: number, storyTime: StoryTimeMap | undefined, calendar: MemoryCalendar, userName: string) {
    const dates = recallDates(realNow, storyTime, calendar);
    const names = userName.trim() ? [userName.trim()] : undefined;
    return {
        date: (node: MemoryNode) => dates.day(node.createdAt, node),
        text: (node: MemoryNode) => displayMemoryContent(dates.content(node), names),
    };
}

/** 這個角色今年的月度總結、今年重要度最高的記憶宮殿條目，以及報告裡點了名的幾天各自的記憶。 */
export async function readYearMemories(char: CharacterProfile, numbers: YearReviewNumbers, userName: string, opts: {
    realNow: number; storyTime?: StoryTimeMap; calendar: MemoryCalendar;
}) {
    const year = numbers.year;
    const monthlySummaries = Object.entries(char.refinedMemories ?? {})
        .filter(([month, text]) => month.startsWith(`${year}-`) && typeof text === 'string' && text.trim())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, text]) => ({ month: storyDateLabel(month, opts.storyTime, opts.calendar), text: text as string }));
    // 被合併掉、重整掉的不算（換成了新的那條）；話題盒的摘要照收，它就是那段故事的整理
    const nodes = (await MemoryNodeDB.getByCharId(char.id).catch(() => [] as MemoryNode[]))
        .filter(n => !n.mergedInto && !n.redoneIn && !isYearReviewMemory(n));
    const render = memoryRenderer(opts.realNow, opts.storyTime, opts.calendar, userName);
    const palaceMemories = nodes
        .filter(n => !n.archived && n.content?.trim() && new Date(n.createdAt).getFullYear() === year)
        .sort((a, b) => b.importance - a.importance || a.createdAt - b.createdAt)
        .slice(0, 40)
        .map(n => ({ date: render.date(n), text: clip(render.text(n), 400) }));
    // 點了名的幾天連壓進話題盒的條目一起找：它們留著原本的日期和原文
    const keyDays = pickKeyDayMemories({
        numbers, charId: char.id, userName,
        dailyMemories: (char.memories ?? []).filter(memory => !isYearReviewMemory(memory)),
        nodes: nodes.filter(n => !n.isBoxSummary), render: node => render.text(node as MemoryNode),
    });
    return { keyDays, monthlySummaries, palaceMemories };
}

/**
 * 讓 char 為這份報告寫點評。格式不對（解析不出或缺寄語）時帶提示重試，最多兩次；
 * 請求本身失敗不重試（模型請求可能已經計費）。signal 中止時回 cancelled。
 * user：這個角色主線上的你（resolveUserProfileForChar）。
 */
export async function generateYearReviewAi(input: {
    char: CharacterProfile;
    user: UserProfile;
    apiConfig: APIConfig;
    numbers: YearReviewNumbers;
    signal?: AbortSignal;
}): Promise<YearReviewAiResult> {
    const { char, user, numbers, signal } = input;
    const api = resolveCharacterChatApi(char, input.apiConfig);
    if (!api.baseUrl?.trim() || !api.model?.trim()) return { status: 'noApi' };
    try {
        const realNow = Date.now();
        const clock = makeChatClock(char, realNow);
        const storyTime = await chatMemoryTimeFor(char, realNow).catch(() => undefined);
        const calendar = memoryCalendarFor(char.id);
        const material = buildYearReviewMaterial({
            numbersText: yearReviewMaterial(numbers, { userName: user.name, charName: char.name }),
            ...await readYearMemories(char, numbers, user.name, { realNow, storyTime, calendar }),
            storyClock: !!(storyTime || calendar),
        });
        const prompt = buildYearReviewPrompt({ year: numbers.year, userName: user.name, charName: char.name, material });
        // 記憶材料已經在提示詞裡，召回清空（見檔頭）
        const requestChar: CharacterProfile = { ...char, memoryPalaceInjection: '', roomPlatesInjection: '' };
        const system = ContextBuilder.buildCoreContext(requestChar, user, true, undefined, undefined, {
            ...(clock ? { now: clock.now, clockNote: describeClockNote(clock) } : {}),
            ...(storyTime ? { memoryTime: storyTime } : {}),
        }) + speakingLanguageBlock(char.chatLanguage);
        const lock = bondFinalLock(bondForChar(char), user.name);
        const meta = { appId: 'special-moments', appName: '特別時光', charId: char.id, charName: char.name, purpose: '年度報告' };
        for (let attempt = 0; attempt <= 2; attempt++) {
            if (signal?.aborted) return { status: 'cancelled' };
            const task = attempt ? prompt + RETRY_HINT : prompt;
            const data = await safeFetchJson(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey || 'sk-none'}` },
                body: JSON.stringify({
                    model: api.model,
                    messages: [
                        { role: 'system', content: system },
                        { role: 'user', content: lock ? `${task}\n\n${lock}` : task },
                    ],
                    temperature: 0.85,
                    max_tokens: 8000,
                }),
                ...(signal ? { signal } : {}),
            }, 0, 0, meta);
            const ai = parseYearReviewAi(extractContent(data));
            if (ai) return { status: 'ok', ai };
        }
        return { status: 'badFormat' };
    } catch (error) {
        if (signal?.aborted) return { status: 'cancelled' };
        return { status: 'requestFailed', error: error instanceof Error ? error.message : String(error) };
    }
}
