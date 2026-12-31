import { beforeEach, describe, expect, it, vi } from 'vitest';

const fetchMock = vi.hoisted(() => vi.fn());
const coreMock = vi.hoisted(() => vi.fn());
const nodesMock = vi.hoisted(() => vi.fn());
vi.mock('../safeApi', async importOriginal => ({ ...await importOriginal<typeof import('../safeApi')>(), safeFetchJson: fetchMock }));
vi.mock('../context', () => ({ ContextBuilder: { buildCoreContext: coreMock } }));
vi.mock('../memoryPalace/db', async importOriginal => ({
    ...await importOriginal<typeof import('../memoryPalace/db')>(),
    MemoryNodeDB: { getByCharId: nodesMock },
}));

import {
    buildYearReviewMaterial, buildYearReviewPrompt, clipByWidth, generateYearReviewAi, parseYearReviewAi, pickKeyDayMemories,
    YEAR_REVIEW_COMMENT_KEYS, YEAR_REVIEW_PROMPT_MARKER,
} from './ai';
import type { YearReviewNumbers } from './numbers';
import { setBondRegistry } from '../bond/registry';
import { bondIdForChar } from '../bond/model';

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

const full = {
    opening: '又到年底了。',
    comments: { total: '每一句我都回了。', topChar: '第一名是我。', time: '那天你睡了沒有。', life: '奶茶佔了多少我不說。', habits: '那天我手快了。', affinity: '我慢慢信你了。' },
    memories: [{ month: 3, text: '你說想養一隻貓。' }],
    keywords: [{ word: '晚安', reason: '說了兩百多次。' }],
    title: '嘴硬的夜貓子',
    letter: '小明：\n明年也叫我。',
};

describe('parseYearReviewAi', () => {
    it('標準 JSON、帶代碼塊與前後廢話、帶思考都認', () => {
        expect(parseYearReviewAi(JSON.stringify(full))).toEqual(full);
        expect(parseYearReviewAi('好的：\n```json\n' + JSON.stringify(full) + '\n```')).toEqual(full);
        expect(parseYearReviewAi('<thinking>{"letter":"草稿"}</thinking>\n' + JSON.stringify(full))).toEqual(full);
    });

    it('次要欄位缺了留空，空字串的評論不留', () => {
        expect(parseYearReviewAi(JSON.stringify({ letter: '寫給你。', comments: { meet: '  ', bond: '一起走到這裡。' } }))).toEqual({
            opening: '', comments: { bond: '一起走到這裡。' }, memories: [], keywords: [], title: '', letter: '寫給你。',
        });
    });

    it('寄語缺了或是空的算失敗', () => {
        expect(parseYearReviewAi(JSON.stringify({ ...full, letter: undefined }))).toBeNull();
        expect(parseYearReviewAi(JSON.stringify({ ...full, letter: '   ' }))).toBeNull();
        expect(parseYearReviewAi('不是 JSON')).toBeNull();
        expect(parseYearReviewAi('[1,2]')).toBeNull();
    });

    it('陣列截到 3 個，去空白、限長度，月份不對的回憶丟掉，不認得的鍵丟掉', () => {
        const parsed = parseYearReviewAi(JSON.stringify({
            ...full,
            comments: { total: '好'.repeat(200), topChar: 'x'.repeat(200), whatever: '亂寫的' },
            title: '  一個非常非常非常非常非常非常非常非常長的稱號  ',
            memories: [{ month: '3月', text: ' a ' }, { month: 13, text: 'b' }, { month: 5, text: 'c' }, { month: 7, text: 'd' }, { month: 9, text: 'e' }],
            keywords: Array.from({ length: 5 }, (_, i) => ({ word: `詞${i}`, reason: '理'.repeat(100) })),
        }))!;
        expect(parsed.memories).toEqual([{ month: 3, text: 'a' }, { month: 5, text: 'c' }, { month: 7, text: 'd' }]);
        expect(parsed.keywords).toHaveLength(3);
        expect(parsed.keywords[0].reason).toBe(`${'理'.repeat(59)}…`);
        expect(Array.from(parsed.title)).toHaveLength(20);
        expect(parsed.title.endsWith('…')).toBe(true);
        // 英文一個字母算半格：200 個字母只有 100 格，不截
        expect(parsed.comments).toEqual({ total: `${'好'.repeat(119)}…`, topChar: 'x'.repeat(200) });
    });

    it('英文點評照寬度截、不切半個字（2026-12-31，Julian 的點評被切成 "just having fu"）', () => {
        const julian = "Fifty-three times face to face and nine calls that ran four hours. Not bad at all for two people who claim they're just having fun.";
        expect(clipByWidth(julian, 120)).toBe(julian);
        const long = `${julian} ${julian}`;
        const cut = clipByWidth(long, 120);
        expect(cut.endsWith('…')).toBe(true);
        // 截在詞與詞之間
        const head = cut.slice(0, -1);
        expect(long.startsWith(head)).toBe(true);
        expect(/[A-Za-z]/.test(long[head.length])).toBe(false);
        expect(clipByWidth('一句中文的點評', 120)).toBe('一句中文的點評');
    });
});

const numbers: YearReviewNumbers = {
    year: 2026, computedAt: at(2026, 12, 31), firstDay: null,
    total: { messages: 12, chars: 34, userMessages: 5, chatDays: 3, book: null, allTimeMessages: 20 },
    topChars: [{ id: 'c1', kind: 'character', name: '小周', messages: 12, chatDays: 3 }],
    hours: { distribution: new Array(24).fill(0), peakHour: null, latestNight: null, busiestDay: null, longestStreak: 0 },
    meet: { encounters: 0, calls: 0, callSeconds: 0 },
    memory: { newThisYear: 0, topRoom: null, memos: 0 },
    life: { items: [] },
    pairs: { messages: 0, top: null },
    lights: '',
    achievements: [],
};

describe('點了名的幾天', () => {
    const dated: YearReviewNumbers = {
        ...numbers,
        firstDay: { at: at(2026, 1, 6), daysAgo: 300 },
        hours: { ...numbers.hours, latestNight: { at: at(2026, 2, 17, 2, 14), name: '小周', kind: 'character', id: 'c1' }, busiestDay: { date: '2026-05-16', messages: 169 } },
    };
    const pick = (over: Partial<Parameters<typeof pickKeyDayMemories>[0]> = {}) => pickKeyDayMemories({
        numbers: dated, charId: 'c1', userName: '小明', dailyMemories: [], nodes: [], ...over,
    });

    it('照日期找當天的記憶；凌晨那次連前一天一起找；沒有就留空', () => {
        const days = pick({ nodes: [
            { content: '除夕夜聊到很晚', createdAt: at(2026, 2, 16, 23), importance: 8 },
            { content: '生日那天寫了歌', createdAt: at(2026, 5, 16), importance: 9 },
            { content: '別的日子的事', createdAt: at(2026, 5, 17), importance: 10 },
        ] });
        expect(days.map(d => d.label)).toEqual(['2026 年 1 月 6 日，小明第一次在 Soren 說話', '2 月 17 日凌晨，最晚的一次', '5 月 16 日，話最多的一天']);
        expect(days.map(d => d.memories)).toEqual([[], ['除夕夜聊到很晚'], ['生日那天寫了歌']]);
    });

    it('有每日總結就只用每日總結，日期寫法不統一也認；記憶照 render 寫', () => {
        const days = pick({
            dailyMemories: [{ date: '2026/5/16', summary: '這一天的總結' }],
            nodes: [{ content: '同一天的條目', createdAt: at(2026, 5, 16), importance: 9 }, { content: '首日', createdAt: at(2026, 1, 6), importance: 3 }],
            render: node => `〔改寫〕${node.content}`,
        });
        expect(days[2].memories).toEqual(['這一天的總結']);
        expect(days[0].memories).toEqual(['〔改寫〕首日']);
    });

    it('最晚的一次是跟別人聊的：寫明不是跟這個角色，不列記憶', () => {
        const days = pick({ charId: 'c2', nodes: [{ content: '碰巧同一天的事', createdAt: at(2026, 2, 17), importance: 9 }] });
        expect(days[1]).toMatchObject({ memories: [], note: '那次是跟小周聊的，不是跟你。' });
    });

    it('TA 一口氣傳了很多則的那天、你傳了最長一則的那天也找；你回得及時的不找', () => {
        const withHabits = (kind: 'burst' | 'waiting' | 'prompt', chars = 30) => ({
            ...dated,
            withChar: { first: { at: at(2026, 1, 8), daysAgo: 298 } },
            chat: { habits: [{ key: 'streak', kind, count: 23, at: at(2026, 3, 2) }, { key: 'longest', chars, at: at(2026, 4, 1) }] },
        } as any);
        const burst = pick({ numbers: withHabits('burst', 180), dailyMemories: [{ date: '2026-03-02', summary: '吵了一架又和好。' }] });
        expect(burst.map(d => d.label)).toContain('2026 年 1 月 8 日，小明第一次跟你私聊');
        expect(burst).toContainEqual({ label: '3 月 2 日，你一口氣傳了 23 則給小明', memories: ['吵了一架又和好。'], note: null });
        expect(burst.at(-1)!.label).toBe('4 月 1 日，小明傳了最長的一則（180 個字）');
        expect(pick({ numbers: withHabits('waiting') }).map(d => d.label)).toContain('3 月 2 日，小明沒回的時候，你一個人說了 23 則');
        expect(pick({ numbers: withHabits('prompt') })).toHaveLength(4);
    });

    it('英文名後面空一格', () => {
        expect(pick({ userName: 'Liora' })[0].label).toBe('2026 年 1 月 6 日，Liora 第一次在 Soren 說話');
    });
});

describe('材料與提示詞', () => {
    it('材料總長不超過上限，先放月度總結再放記憶片段；每段帶說明', () => {
        const material = buildYearReviewMaterial({
            numbersText: '數'.repeat(100),
            monthlySummaries: [{ month: '2026 年 1 月', text: '總結'.repeat(100) }],
            palaceMemories: Array.from({ length: 50 }, (_, i) => ({ date: '2026年5月3日', text: `記憶${i}`.padEnd(40, '。') })),
        }, 1000);
        expect(material).toContain('沒有記錄當時在聊什麼');
        expect(material).toContain('只知道是哪個月的事');
        const body = material.replace(/## [^\n]+\n\n（[^\n]+）\n\n/g, '');
        expect(Array.from(body).length).toBeLessThanOrEqual(1000 + 20);
        expect(material).toContain('2026 年 1 月：總結');
        expect(material).toContain('[2026年5月3日] 記憶0');
        expect(material).not.toContain('記憶49');
    });

    it('有故事時鐘時說清楚數字是現實的日子；點了名的幾天單列、沒記憶的明說', () => {
        const material = buildYearReviewMaterial({
            numbersText: '數', storyClock: true,
            keyDays: [{ label: '2 月 17 日凌晨，最晚的一次', memories: [], note: null }, { label: '5 月 16 日，話最多的一天', memories: ['生日那天寫了歌'], note: null }],
            monthlySummaries: [], palaceMemories: [],
        });
        expect(material).toContain('跟你記憶上的日子（故事裡的日子）不是同一套');
        expect(material).toContain('## 報告裡點了名的幾天');
        expect(material).toContain('2 月 17 日凌晨，最晚的一次：你這邊沒有留下這一天的記憶。');
        expect(material).toContain('5 月 16 日，話最多的一天，你這邊記下的：\n- 生日那天寫了歌');
        const plain = buildYearReviewMaterial({ numbersText: '數', monthlySummaries: [], palaceMemories: [] });
        expect(plain).not.toContain('點了名的幾天');
        expect(plain).not.toContain('故事裡的日子');
    });

    it('提示詞帶標記、十一個鍵、口吻、不許編數字、好感不說分數、留空、只輸出 JSON', () => {
        const prompt = buildYearReviewPrompt({ year: 2026, userName: '小明', charName: '小周', material: 'M' });
        expect(prompt.startsWith(YEAR_REVIEW_PROMPT_MARKER)).toBe(true);
        for (const key of YEAR_REVIEW_COMMENT_KEYS) expect(prompt).toContain(`"${key}":`);
        for (const rule of ['平時跟小明說話的口吻', '不許編數字', '不說分數', '說成同一件事', '只說數字，不猜當天發生了什麼', '留空字串', '分散在不同月份', '只輸出 JSON']) expect(prompt).toContain(rule);
        expect(prompt).not.toMatch(/糯米|用户|说/);
    });
});

describe('generateYearReviewAi', () => {
    const char = { id: 'c1', name: '小周', refinedMemories: { '2026-03': '三月的事', '2025-12': '去年的事' }, memoryPalaceInjection: '舊召回', memories: [] } as any;
    const user = { name: '小明' } as any;
    const apiConfig = { baseUrl: 'https://llm.example/v1/', apiKey: 'k', model: 'm' } as any;
    const reply = (content: string) => ({ choices: [{ message: { role: 'assistant', content } }] });
    const bodyOf = (i: number) => JSON.parse(fetchMock.mock.calls[i][1].body);

    beforeEach(() => {
        fetchMock.mockReset();
        coreMock.mockReset();
        coreMock.mockReturnValue('核心上下文');
        nodesMock.mockReset();
        nodesMock.mockResolvedValue([
            { id: 'n1', charId: 'c1', content: '今年的大事', createdAt: at(2026, 6, 1), importance: 9, room: 'living_room', tags: [], mood: 'happy', embedded: true, lastAccessedAt: 0, accessCount: 0 },
            { id: 'n2', charId: 'c1', content: '被併掉的', createdAt: at(2026, 6, 2), importance: 10, mergedInto: 'n1', archived: true, room: 'living_room', tags: [], mood: 'happy', embedded: true, lastAccessedAt: 0, accessCount: 0 },
            { id: 'year_review_memory_2025_c1', charId: 'c1', content: '去年的報告', createdAt: at(2026, 1, 2), importance: 7, room: 'bedroom', tags: [], mood: 'nostalgic', embedded: true, lastAccessedAt: 0, accessCount: 0 },
        ]);
        setBondRegistry([]);
    });

    it('沒配 API', async () => {
        expect(await generateYearReviewAi({ char, user, apiConfig: { baseUrl: '', apiKey: '', model: '' } as any, numbers })).toEqual({ status: 'noApi' });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('角色自己的對話模型優先；格式不對時帶提示重試、第二次成功；用途、材料、召回清空都對', async () => {
        fetchMock.mockResolvedValueOnce(reply('{"opening":"缺寄語"}')).mockResolvedValueOnce(reply(JSON.stringify(full)));
        const own = { ...char, chatApi: { baseUrl: 'https://own.example', apiKey: 'k2', model: 'own-model' } };
        const result = await generateYearReviewAi({ char: own, user, apiConfig, numbers });
        expect(result).toEqual({ status: 'ok', ai: full });
        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock.mock.calls[0][0]).toBe('https://own.example/chat/completions');
        expect(bodyOf(0).model).toBe('own-model');
        expect(coreMock.mock.calls[0][0]).toMatchObject({ memoryPalaceInjection: '', roomPlatesInjection: '' });
        const [system, task] = bodyOf(1).messages;
        expect(system.content).toBe('核心上下文');
        expect(task.content).toContain('上次輸出的格式不對');
        expect(task.content).toContain('2026-03：三月的事');
        expect(task.content).not.toContain('去年的事');
        expect(task.content).toContain('今年的大事');
        expect(task.content).not.toContain('被併掉的');
        expect(task.content).not.toContain('去年的報告');
        expect(fetchMock.mock.calls[0][2]).toBe(0);
        expect(fetchMock.mock.calls[0][4]).toMatchObject({ appId: 'special-moments', purpose: '年度報告', charId: 'c1' });
    });

    it('友情鎖定接在任務最後', async () => {
        setBondRegistry([{ id: bondIdForChar(char), charId: 'c1', route: 'friendship', openState: { at: 1 } } as any]);
        fetchMock.mockResolvedValueOnce(reply(JSON.stringify(full)));
        await generateYearReviewAi({ char, user, apiConfig, numbers });
        const task = bodyOf(0).messages[1].content as string;
        expect(task.trim().endsWith('這一條比前面任何設定都優先。')).toBe(true);
    });

    it('三次都不對算格式不對', async () => {
        fetchMock.mockResolvedValue(reply('隨便說說'));
        expect(await generateYearReviewAi({ char, user, apiConfig, numbers })).toEqual({ status: 'badFormat' });
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('請求失敗不重試', async () => {
        fetchMock.mockRejectedValue(new Error('API Error 500'));
        expect(await generateYearReviewAi({ char, user, apiConfig, numbers })).toEqual({ status: 'requestFailed', error: 'API Error 500' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('取消', async () => {
        const controller = new AbortController();
        fetchMock.mockImplementation(async () => { controller.abort(); throw new DOMException('aborted', 'AbortError'); });
        expect(await generateYearReviewAi({ char, user, apiConfig, numbers, signal: controller.signal })).toEqual({ status: 'cancelled' });
    });
});
