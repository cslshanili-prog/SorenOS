import { beforeEach, describe, expect, it } from 'vitest';
import type { AffinityEvent, AffinityRecord, BondEntry, BondRecord, DateStory } from '../../types';
import type { MemoryMemo } from '../memoryPalace/memos';
import { buildYearReviewAchievements } from './achievements';
import { pickBookComparison, bookComparisonText, YEAR_REVIEW_BOOKS } from './books';
import { buildYearReviewChat, type ChatLine } from './chat';
import { pickPhrases } from './phrases';
import { buildYearReviewPage, buildYearReviewPages, yearReviewMaterial, yearReviewPageIds, withLatinGap } from './copy';
import { dayLights, type YearReviewNumbers } from './numbers';
import { bondOnceItems, pickOnce } from './once';
import {
    isYearReviewIntroPeriod, markYearReviewIntroSeen, resetYearReviewIntroSeen, shouldShowYearReviewIntro, isYearReviewOpen,
} from './opening';
import { buildYearReviewPalace } from './palace';
import {
    buildYearReviewAffinityOf, buildYearReviewBondSpace, buildYearReviewMeetings, buildYearReviewMemos, buildYearReviewTaYear, countMeetingRows,
} from './soren';

const at = (y: number, m: number, d: number, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

describe('開放與開場頁', () => {
    beforeEach(() => resetYearReviewIntroSeen());

    it('一直開著；開場頁到 1 月底只出一次', () => {
        expect(isYearReviewOpen(at(2030, 5, 1))).toBe(true);
        expect(isYearReviewIntroPeriod(at(2027, 1, 31, 23, 59))).toBe(true);
        expect(isYearReviewIntroPeriod(at(2027, 2, 1, 0, 0))).toBe(false);
        expect(shouldShowYearReviewIntro(at(2026, 12, 31))).toBe(true);
        markYearReviewIntroSeen();
        expect(shouldShowYearReviewIntro(at(2026, 12, 31))).toBe(false);
    });
});

describe('書目與成就', () => {
    it('字數不夠一本書不比；夠了寫幾本', () => {
        expect(pickBookComparison(0, () => 0)).toBeNull();
        const book = pickBookComparison(YEAR_REVIEW_BOOKS[0].chars * 3, () => 0)!;
        expect(book.times).toBeGreaterThanOrEqual(1);
        expect(bookComparisonText(book)).toContain(book.title);
    });

    it('只取夠著的最高一檔，獎章上沒有超過多少人', () => {
        const list = buildYearReviewAchievements(
            { messages: 6000, userChars: 30000, assistantChars: 30000, chatDays: 8, calls: 0, categories: { private: 6000, group: 0, date: 0, call: 0, pair: 0, other: 0 } as any },
            { memories: null, diaries: 1 },
        );
        const messages = list.find(a => a.key === 'messages')!;
        expect(messages).toMatchObject({ tier: 5000, level: 2 });
        expect(list.some(a => a.key === 'memories')).toBe(false);
        expect(list.find(a => a.key === 'diaries')).toMatchObject({ level: 1 });
        expect(JSON.stringify(list)).not.toMatch(/percent/);
    });

    it('亮燈分三檔，沒說話的日子是 0', () => {
        expect(dayLights([0, 0])).toBe('');
        expect(dayLights([0, 1, 5, 9, 0])).toBe('01230');
    });
});

const line = (mine: boolean, when: number, text = '好', extra: Partial<ChatLine> = {}): ChatLine =>
    ({ at: when, mine, chat: true, kind: 'text', text, ...extra });

describe('從聊天翻出來的', () => {
    it('口頭禪：整則重複說的話，誰先說、誰學了', () => {
        const lines = [
            ...Array.from({ length: 6 }, (_, i) => line(false, at(2026, 3, 1 + i, 20), '我真的會謝')),
            // 自己也聊了一陣才第一次說，才算後來學會的
            ...Array.from({ length: 30 }, (_, i) => line(true, at(2026, 4, 1, 8, i), `ok ${i}`)),
            ...Array.from({ length: 6 }, (_, i) => line(true, at(2026, 5, 1 + i, 20), '我真的會謝')),
        ];
        const p = pickPhrases(lines, 2026, ['小周', '我'])!;
        expect(p.theirs.map(x => x.text)).toContain('我真的會謝');
        expect(p.mine.map(x => x.text)).toContain('我真的會謝');
        expect(p.borrowed).toMatchObject({ text: '我真的會謝', first: 'char', at: at(2026, 5, 1, 20) });
    });

    it('你沒來的那幾天、TA 來找過幾次、回來的第一句', () => {
        const lines = [
            line(true, at(2026, 3, 1, 10)), line(false, at(2026, 3, 1, 10, 1)),
            line(false, at(2026, 3, 3, 9)), line(false, at(2026, 3, 3, 9, 2)), line(false, at(2026, 3, 5, 20)),
            line(true, at(2026, 3, 8, 21), '我回來了'),
        ];
        const chat = buildYearReviewChat({ year: 2026, now: at(2026, 12, 31), name: '小周', userName: '我', lines });
        expect(chat.apart).toMatchObject({ days: 7, visits: 2, back: '我回來了' });
    });

    it('跨年的空檔不算這一年的', () => {
        const lines = [line(true, at(2025, 12, 1)), line(true, at(2026, 1, 20)), line(true, at(2026, 1, 21))];
        expect(buildYearReviewChat({ year: 2026, now: at(2026, 12, 31), name: 'A', userName: '我', lines }).apart).toBeNull();
    });

    it('TA 一口氣傳來十幾則就記成一口氣', () => {
        const lines = [line(true, at(2026, 4, 1, 8)), ...Array.from({ length: 12 }, (_, i) => line(false, at(2026, 4, 1, 9, i)))];
        const chat = buildYearReviewChat({ year: 2026, now: at(2026, 12, 31), name: 'A', userName: '我', lines });
        expect(chat.habits.find(h => h.key === 'streak')).toMatchObject({ kind: 'burst', count: 12 });
    });

    it('先說喜歡的是誰（繁簡都認）', () => {
        const lines = [line(false, at(2026, 2, 14, 20), '我喜欢你'), line(true, at(2026, 2, 14, 20, 1), '我也喜歡你')];
        const chat = buildYearReviewChat({ year: 2026, now: at(2026, 12, 31), name: 'A', userName: '我', lines });
        expect(chat.habits.find(h => h.key === 'like')).toMatchObject({ first: 'char', mine: 1, theirs: 1 });
    });
});

const node = (id: string, createdAt: number, extra: Record<string, unknown> = {}) =>
    ({ id, charId: 'c1', content: `記憶 ${id}`, room: 'living_room', tags: [], importance: 5, mood: 'neutral', embedded: true, createdAt, lastAccessedAt: createdAt, accessCount: 0, ...extra }) as any;

describe('和 TA 的記憶', () => {
    it('被合併掉、重整掉、摘要都不算記下的事', () => {
        const p = buildYearReviewPalace({
            year: 2026, name: '小周', userName: '我', links: 3, boxes: [], anticipations: [],
            nodes: [
                node('a', at(2026, 1, 2), { accessCount: 4, tags: ['海邊', '小周'] }),
                node('b', at(2026, 2, 2), { tags: ['海邊', '貓'] }),
                node('c', at(2026, 3, 2), { mergedInto: 'a' }),
                node('d', at(2026, 3, 3), { redoneIn: 'run1' }),
                node('e', at(2026, 3, 4), { isBoxSummary: true, accessCount: 1 }),
                node('f', at(2025, 3, 4)),
            ],
        });
        expect(p.memories).toBe(2);
        expect(p.words[0]).toBe('海邊');
        expect(p.words).not.toContain('小周');
        expect(p.recalled).toMatchObject({ total: 5, top: { count: 4, text: '記憶 a' } });
    });

    it('翻出來的次數不算角色之間私下聊的、他們的故事（2026-12-31，Liora 看到兩萬多次）', () => {
        const p = buildYearReviewPalace({
            year: 2026, name: '小周', userName: '我', links: 0, boxes: [], anticipations: [],
            nodes: [
                node('a', at(2026, 1, 2), { accessCount: 3 }),
                node('pair', at(2026, 1, 3), { accessCount: 900, source: { kind: 'pair', refId: 'pair~c1~c2' } }),
                node('old-pair', at(2026, 1, 4), { accessCount: 500, tags: ['角色私聊'], content: '〔這是你跟「阿澈」私下聊的〕聊了貓' }),
                node('story', at(2026, 1, 5), { accessCount: 300, tags: ['角色故事'] }),
                node('date', at(2026, 1, 6), { accessCount: 7, source: { kind: 'date', refId: 's1' } }),
            ],
        });
        expect(p.recalled).toMatchObject({ total: 10, top: { count: 7, text: '記憶 date' } });
    });
});

describe('只有過一次的事', () => {
    const entry = (over: Partial<BondEntry>): BondEntry => ({
        id: Math.random().toString(36), bondId: 'c1::p1', kind: 'letter', author: 'user', status: 'published', text: '', title: '',
        writtenAt: at(2026, 5, 1), eventDate: { precision: 'none' }, ...over,
    } as any);

    it('今年只寫過一封信才出；寫了兩封就不算', () => {
        const once = pickOnce(bondOnceItems([entry({ title: '給你', letter: { sentAt: at(2026, 5, 1) } as any })]), [{ id: 'c1', name: '小周' }], 2026);
        expect(once).toEqual([{ key: 'letter', at: at(2026, 5, 1), title: '給你', who: '小周' }]);
        const twice = pickOnce(bondOnceItems([
            entry({ letter: { sentAt: at(2026, 5, 1) } as any }), entry({ letter: { sentAt: at(2026, 6, 1) } as any }),
        ]), [{ id: 'c1', name: '小周' }], 2026);
        expect(twice).toEqual([]);
    });

    it('角色之間的空間、TA 寫的信不算你做過的事', () => {
        const items = bondOnceItems([
            entry({ bondId: 'pair~a~b', letter: { sentAt: at(2026, 5, 1) } as any }),
            entry({ author: 'c1', letter: { sentAt: at(2026, 5, 1) } as any }),
        ]);
        expect(items.every(i => i.items.length === 0)).toBe(true);
    });
});

const snap = (stage: number, values: Partial<Record<string, number>> = {}) => ({
    dims: Object.fromEntries(['care', 'trust', 'respect', 'comfort', 'reliance', 'attraction'].map(k => [k, { value: values[k] ?? 0, judged: k in values }])),
    weighted: 0, actual: 0, stage, difficulty: 'normal', weights: {}, indicators: {}, conduct: '',
}) as any;

describe('好感度', () => {
    const record: AffinityRecord = {
        id: 'aff:c1::p1', lineKey: 'c1::p1', charId: 'c1', toKind: 'persona', toId: 'p1',
        start: { how: 'estimate', at: at(2025, 6, 1), snapshot: snap(1) },
        state: snap(4, { trust: 40, care: 30 }),
        stageLog: [{ stage: 3, fact: '一起看海', at: at(2026, 3, 1) }, { stage: 4, fact: '說了心事', at: at(2026, 8, 1) }],
        updatedAt: at(2026, 12, 1),
    };
    const ev = (id: string, when: number, over: Partial<AffinityEvent>): AffinityEvent =>
        ({ id, recordId: record.id, at: when, kind: 'fact', scene: 'chat', ...over }) as AffinityEvent;

    it('從年初那階走到現在，撤回的、只改感覺的不算，挑分量最大的那筆', () => {
        const a = buildYearReviewAffinityOf(record, [
            ev('e0', at(2025, 12, 1), { after: snap(2), change: 1 }),
            ev('e1', at(2026, 3, 1), { after: snap(3), change: 2, fact: '一起看海' }),
            ev('e2', at(2026, 5, 1), { after: snap(3), change: -4, fact: '吵了一架' }),
            ev('e3', at(2026, 6, 1), { after: snap(3), change: 9, fact: '撤回的那筆', voided: true } as any),
            ev('e4', at(2026, 7, 1), { kind: 'state', after: snap(3) }),
            ev('e5', at(2026, 8, 1), { after: snap(4), change: 3, fact: '說了心事' }),
        ], 2026, at(2026, 12, 31))!;
        expect(a).toMatchObject({ stageFrom: 2, stageTo: 4, stageUps: 2, events: 3, builtThisYear: false });
        expect(a.biggest).toMatchObject({ fact: '吵了一架', change: -4 });
        // 沒判定過的那幾項不算
        expect(a.topDim).toMatchObject({ key: 'trust' });
    });

    it('沒建檔回 null', () => {
        expect(buildYearReviewAffinityOf({ ...record, start: undefined, state: undefined }, [], 2026, at(2026, 12, 31))).toBeNull();
    });
});

describe('記事牆、見面、TA 的這一年', () => {
    const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
        id: Math.random().toString(36), charId: 'c1', text: '喜歡貓', kind: 'like', subject: 'user', at: at(2026, 3, 1),
        origin: 'extraction', status: 'active', createdAt: at(2026, 3, 1), ...over,
    } as any);

    it('記事牆：你手寫的不算 TA 記的；做到的約定照做到那天算', () => {
        const m = buildYearReviewMemos([
            memo({}), memo({}), memo({ kind: 'habit' }), memo({ origin: 'manual' }), memo({ subject: 'self' }),
            memo({ kind: 'promise', promise: { state: 'done', settledAt: at(2026, 9, 1) } as any }),
            memo({ kind: 'promise', promise: { state: 'pending' } as any }),
            memo({ kind: 'promise', status: 'changed', promise: { state: 'pending' } as any }),
        ], 2026);
        expect(m).toMatchObject({ noted: 5, promisesDone: 1, promisesPending: 1 });
        expect(m.topKind).toMatchObject({ kind: 'like', count: 2 });
    });

    it('見面：TA 被找去的也算，演的另外數，最常一起來的照名字', () => {
        const story = (id: string, over: Partial<DateStory>): DateStory =>
            ({ id, charId: 'c1', title: id, status: 'active', createdAt: at(2026, 4, 1), ...over }) as DateStory;
        const rows = new Map<string, number>();
        countMeetingRows(rows, { metadata: { source: 'date', dateStoryId: 's1' } });
        countMeetingRows(rows, { metadata: { source: 'date', dateStoryId: 's1' } });
        countMeetingRows(rows, { metadata: { source: 'date_mirror', dateStoryId: 's2' } });
        countMeetingRows(rows, { metadata: { source: 'chat' } });
        const names: Record<string, string> = { c2: '阿澈' };
        const m = buildYearReviewMeetings({
            stories: [
                story('s1', { status: 'completed', title: '海邊' }),
                story('s2', { charId: 'c2', cast: ['c2', 'c1'] }),
                story('s3', { fiction: true } as any),
                story('s4', { createdAt: at(2025, 4, 1) }),
                story('s5', { charId: 'c9' }),
            ],
            charIds: ['c1'], year: 2026, rows, nameOf: id => names[id],
        });
        expect(m).toMatchObject({ meetings: 2, group: 1, plays: 1, completed: 1, companion: { name: '阿澈', count: 1 } });
        expect(m.longest).toMatchObject({ title: '海邊', messages: 2 });
    });

    it('TA 的這一年：只有名字和則數，對方的小號併回本人', () => {
        const t = buildYearReviewTaYear(
            [{ pairId: 'pair~c1~c2', messages: 10 }, { pairId: 'pair~c1~alt2', messages: 5 }, { pairId: 'pair~c3~c4', messages: 99 }],
            ['c1'], id => ({ c2: '阿澈' } as Record<string, string>)[id], id => (id === 'alt2' ? 'c2' : id),
        );
        expect(t).toEqual({ messages: 15, people: 1, top: [{ name: '阿澈', messages: 15 }] });
    });
});

describe('羈絆', () => {
    it('信、禮物、約定、片刻、里程碑各數各的', () => {
        const bond = { id: 'c1::p1', kind: 'persona', charId: 'c1', route: 'romance', stage: 'lover', days: { primary: 'met', extra: [] }, openState: { at: 1 } } as unknown as BondRecord;
        const e = (over: Record<string, unknown>) => ({ id: Math.random().toString(36), bondId: bond.id, status: 'published', author: 'user', writtenAt: at(2026, 5, 1), eventDate: { precision: 'none' }, text: '', ...over }) as any;
        const b = buildYearReviewBondSpace({
            bond, metDate: '2025-12-01', todayKey: '2026-12-31', charIds: ['c1'], year: 2026,
            entries: [
                e({ kind: 'letter', letter: { sentAt: at(2026, 2, 1) } }),
                e({ kind: 'letter', author: 'c1', letter: { sentAt: at(2026, 3, 1), arrivedAt: at(2026, 3, 2) } }),
                e({ kind: 'moment' }), e({ kind: 'moment', status: 'draft' }),
                e({ kind: 'milestone', title: '第一次牽手', eventDate: { precision: 'day', date: '2026-07-07' } }),
            ],
            ledger: [{ id: 'l1', bondId: bond.id, promiseId: 'p', at: at(2026, 6, 1) }, { id: 'l2', bondId: bond.id, promiseId: 'p', at: at(2026, 6, 2), miss: true }] as any,
            gifts: [{ dir: 'out', state: 'given', at: at(2026, 8, 1) }, { dir: 'in', state: 'given', at: at(2026, 8, 2), secret: true }],
        });
        expect(b).toMatchObject({ routeLabel: '戀愛', days: 396, lettersSent: 1, lettersReceived: 1, giftsGiven: 1, giftsReceived: 0, promisesKept: 1, moments: 1 });
        expect(b.milestones).toEqual([{ at: at(2026, 7, 7, 0), title: '第一次牽手' }]);
    });
});

const baseNumbers = (over: Partial<YearReviewNumbers> = {}): YearReviewNumbers => ({
    year: 2026, computedAt: at(2026, 12, 31),
    firstDay: { at: at(2025, 9, 1), daysAgo: 486 },
    total: { messages: 1200, chars: 41000, userMessages: 600, chatDays: 120, book: null, allTimeMessages: 1500 },
    topChars: [{ id: 'c1', kind: 'character', name: '小周', messages: 900, chatDays: 100 }],
    hours: { distribution: Array(24).fill(0), peakHour: 22, latestNight: null, busiestDay: null, longestStreak: 3 },
    meet: { encounters: 0, calls: 2, callSeconds: 600 },
    memory: { newThisYear: 30, topRoom: null, memos: 4 },
    life: { items: [] },
    pairs: { messages: 0, top: null },
    lights: '',
    achievements: [],
    ...over,
});

describe('寫死的文案與頁序', () => {
    it('沒選點評角色時和 TA 的那幾頁都不出，也沒有關鍵詞、寄語', () => {
        const ids = yearReviewPageIds(baseNumbers(), null);
        expect(ids).toEqual(['cover', 'firstDay', 'total', 'topChar', 'hours', 'meet', 'memory', 'life', 'summary']);
    });

    it('全部繁體、寫 Soren，沒有超過多少人', () => {
        const pages = buildYearReviewPages(baseNumbers(), null, { userName: '小明', charName: null });
        const text = pages.map(p => p.plainText).join('\n');
        expect(text).toContain('Soren 2026 年度報告 · 封面');
        expect(text).toContain('小明和 Soren 的這一年');
        expect(withLatinGap('Liora')).toBe('Liora ');
        expect(withLatinGap('小明')).toBe('小明');
        expect(text).not.toMatch(/超過了|糯米机|糯米機|条消息|说/);
        expect(pages.find(p => p.id === 'meet')!.blocks[0].big).toBe('你們還沒有見過面');
    });

    it('Soren 多的五頁照資料出，好感度不寫分數，收著的內容不露', () => {
        const numbers = baseNumbers({
            withChar: { id: 'c1', name: '小周', messages: 900, userChars: 1000, charChars: 3000, chatDays: 100, first: { at: at(2025, 9, 1), daysAgo: 486 }, months: Array(12).fill(1), streak: null },
            affinity: { stageFrom: 2, stageTo: 4, stageFromName: '首次相處', stageToName: '穩定偏好', stageUps: 2, events: 3, biggest: { at: at(2026, 5, 1), fact: '吵了一架', change: -4 }, topDim: { key: 'trust', label: '信任', value: 40 }, builtThisYear: false },
            memos: { noted: 0, topKind: null, promisesDone: 0, promisesPending: 0 },
            meetings: { meetings: 0, group: 0, plays: 0, completed: 0, companion: null, longest: null },
            taYear: { messages: 15, people: 1, top: [{ name: '阿澈', messages: 15 }] },
            bondSpace: null,
        });
        const ids = yearReviewPageIds(numbers, null);
        expect(ids).toContain('affinity');
        expect(ids).toContain('taYear');
        expect(ids).not.toContain('memos');
        expect(ids).not.toContain('meetings');
        expect(ids).not.toContain('bond');
        const ctx = { userName: '小明', charName: '小周' };
        const closed = buildYearReviewPage('affinity', numbers, null, ctx);
        expect(closed.secret).toBe(true);
        expect(closed.plainText).not.toContain('吵了一架');
        expect(closed.plainText).not.toContain('40');
        expect(closed.plainText).toContain('穩定偏好');
        expect(buildYearReviewPage('affinity', numbers, null, { ...ctx, open: true }).plainText).toContain('吵了一架');
        expect(buildYearReviewPage('taYear', numbers, null, ctx).plainText).toContain('阿澈：15 則');
    });

    const julian = (over: Partial<YearReviewNumbers> = {}) => baseNumbers({
        meet: { encounters: 53, calls: 9, callSeconds: 4 * 3600 + 17 * 60 },
        withChar: {
            id: 'c1', name: 'Julian Sterling', messages: 738, userChars: 20000, charChars: 30000, chatDays: 40,
            first: null, months: Array(12).fill(1), streak: null, meet: { encounters: 3, calls: 0, callSeconds: 0 },
        },
        ...over,
    });

    it('見面與電話照跟 TA 的寫，所有角色加起來另起一行（2026-12-31，Julian 只見過 3 場卻寫 53 面）', () => {
        const ctx = { userName: '小明', charName: 'Julian Sterling' };
        const meet = buildYearReviewPage('meet', julian(), null, ctx);
        expect(meet.title).toBe('除了打字，你和 Julian Sterling 還');
        expect(meet.blocks[0].big).toBe('見了 3 面');
        expect(meet.blocks[1].big).toBe('你們還沒有打過電話');
        expect(meet.blocks[2].lines[0]).toBe('算上所有角色，這一年你一共見了 53 面、打了 9 通電話。');
        // 有見面紀錄時照它（被找去的多人見面也算），演的那場另寫
        const withMeetings = julian({ meetings: { meetings: 4, group: 1, plays: 2, completed: 0, companion: null, longest: null } });
        const m2 = buildYearReviewPage('meet', withMeetings, null, ctx);
        expect(m2.blocks[0]).toMatchObject({ big: '見了 4 面', lines: ['另外還一起演了 2 場戲。'] });
        // 只跟 TA 見過面、打過電話：沒有加起來那行
        const only = julian({ meet: { encounters: 3, calls: 0, callSeconds: 0 } });
        expect(buildYearReviewPage('meet', only, null, ctx).blocks).toHaveLength(2);
        // 舊快照沒有跟 TA 的數字：照當時的總數，標明是大家的
        const old = julian();
        delete (old.withChar as any).meet;
        expect(buildYearReviewPage('meet', old, null, ctx).title).toBe('除了打字，這一年你和大家還');
    });

    it('見面那頁不再重複場次：只說那幾場裡的事，沒得說就不出', () => {
        const ctx = { userName: '小明', charName: 'Julian Sterling' };
        const bare = julian({ meetings: { meetings: 3, group: 0, plays: 0, completed: 0, companion: null, longest: null } });
        expect(yearReviewPageIds(bare, null)).not.toContain('meetings');
        const rich = julian({ meetings: { meetings: 3, group: 1, plays: 0, completed: 2, companion: { name: '阿澈', count: 1 }, longest: null } });
        expect(yearReviewPageIds(rich, null)).toContain('meetings');
        const page = buildYearReviewPage('meetings', rich, null, ctx);
        expect(page.title).toBe('那 3 場見面裡');
        expect(page.plainText).toContain('其中 1 場還有別人在。');
        expect(page.plainText).toContain('阿澈，1 場');
    });

    it('想起的次數說明為什麼很大；生活紀錄寫明是整支手機的', () => {
        const ctx = { userName: '小明', charName: '小周' };
        const numbers = baseNumbers({
            withChar: { id: 'c1', name: '小周', messages: 9, userChars: 1, charChars: 1, chatDays: 1, first: null, months: Array(12).fill(0), streak: null },
            palace: {
                name: '小周', memories: 3, links: 0, milestone: null, words: [], wordCounts: [], wordLinks: [],
                recalled: { total: 25950, top: { count: 957, text: '一起看海', at: at(2026, 12, 3) } }, story: null, stories: 0,
                wishes: { fulfilled: 0, items: [], waiting: 0 },
            },
            life: { items: [{ key: 'momentPosts', count: 296, allTime: false }] },
        });
        const recalled = buildYearReviewPage('recalled', numbers, null, ctx);
        expect(recalled.title).toBe('到現在，小周翻出你們的記憶');
        expect(recalled.plainText).toContain('一次會翻出好幾件');
        expect(recalled.plainText).toContain('翻出來最多的一件，957 次');
        expect(buildYearReviewPage('life', numbers, null, ctx).plainText).toContain('整支手機一起留下的');
    });

    it('點評疊在頁上；給模型的材料不放封面和寄語、具體內容露出來', () => {
        const numbers = baseNumbers();
        const ai = { opening: '這一年辛苦了', comments: { total: '話真多' }, memories: [], keywords: [{ word: '晚安', reason: '每天都說' }], title: '夜貓子', letter: '親愛的你：\n謝謝你這一年常來找我。明年見。' };
        const pages = buildYearReviewPages(numbers, ai, { userName: '小明', charName: '小周' });
        expect(pages.find(p => p.id === 'cover')!.speech).toEqual([{ speaker: '小周', text: '這一年辛苦了' }]);
        expect(pages.find(p => p.id === 'summary')!.speech[0].text).toBe('謝謝你這一年常來找我。');
        const material = yearReviewMaterial(numbers, { userName: '小明', charName: '小周' });
        expect(material).toContain('【這一年說了多少】（comments.total）');
        expect(material).not.toContain('【封面】');
        expect(material).not.toContain('【彙總卡】');
    });
});
