import { describe, expect, it } from 'vitest';
import { backstoryCandidates, buildBackstoryPrompt, entriesOfRun, looksEmpty, parseBackstory, pastDate, planBackstory } from './backstory';

const TODAY = '2026-11-28';
const RAW = JSON.stringify({
    days: { met: '2016-09-01', together: '2017-02-14', married: '2030-01-01' },
    route: { route: 'romance', stage: 'steady' },
    anniversaries: [{ title: '交往紀念日', date: '2017-02-14' }, { title: '沒日期', date: '' }, { title: '同居紀念日', date: '2024-08-03', note: '武康路' }],
    milestones: [{ what: 'together', text: '劍橋雪夜告白', date: '2017-02-14' }, { what: '搬到上海', text: '一起回國', date: '2024-05' }],
    moments: [{ title: '第一次見面', text: '圖書館裡借同一本書', date: '2016-09-01' }],
    gifts: [{ from: 'A', title: '古董袖扣', occasion: '生日', text: '十九世紀英國純銀', date: '2018-09-20' }, { from: '路人', title: 'x' }],
    keepsakes: [{ title: '武康路公寓的鑰匙', text: '兩人名字的產權證', date: '2024-08-03' }],
    letters: [{ from: 'B', about: '回國前寫的信', date: '2024-04-30' }],
    wishes: [{ owner: 'both', text: '冬天去北海道泡湯' }],
    promises: [{ text: '每年生日一起過', repeat: 'once' }],
    habits: [{ text: '睡前互道晚安' }],
    overview: '兩人自劍橋相識相戀已近十年。',
});

describe('補齊過往：解析', () => {
    it('日期要在今天之前、格式對才收；月份也可以', () => {
        expect(pastDate('2017-2-14', TODAY)).toBe('2017-02-14');
        expect(pastDate('2024年5月', TODAY)).toBe('2024-05');
        expect(pastDate('2030-01-01', TODAY)).toBe('');
        expect(pastDate('昨天', TODAY)).toBe('');
    });
    it('壞的單項丟掉、不整份作廢；未來的結婚日不收；不認得的里程碑變自訂', () => {
        const b = parseBackstory(RAW, '凌誥', '佐藤悠真', TODAY)!;
        expect(b.days).toEqual({ met: '2016-09-01', together: '2017-02-14' });
        expect(b.anniversaries.map(a => a.title)).toEqual(['交往紀念日', '同居紀念日']);
        expect(b.milestones[1]).toMatchObject({ what: 'custom', label: '搬到上海', date: '2024-05' });
        expect(b.gifts).toHaveLength(1);
        expect(b.keepsakes[0].title).toBe('武康路公寓的鑰匙');
        expect(b.route).toEqual({ route: 'romance', stage: 'steady' });
        expect(parseBackstory('not json', 'a', 'b', TODAY)).toBeNull();
    });
    it('提示詞帶今天、兩人名字、不要寫到用戶', () => {
        const p = buildBackstoryPrompt({ aName: '凌誥', bName: '佐藤悠真', today: TODAY });
        expect(p).toContain('今天是 2026-11-28');
        expect(p).toContain('A＝凌誥，B＝佐藤悠真');
        expect(p).toContain('不要寫到用戶');
    });
});

describe('補齊過往：清單與寫入', () => {
    const b = parseBackstory(RAW, '凌誥', '佐藤悠真', TODAY)!;
    it('路線跟現在一樣就不列；其他照區塊列出', () => {
        const same = backstoryCandidates(b, { route: 'romance', stage: 'steady' });
        expect(same.some(i => i.kind === 'route')).toBe(false);
        const items = backstoryCandidates(b, { route: undefined, stage: 'friend' });
        expect(items.find(i => i.kind === 'route')).toMatchObject({ route: 'romance', stage: 'steady' });
        expect(items.filter(i => i.kind === 'day')).toHaveLength(2);
    });
    it('收下：卡都記這一次、日期照各自的；物品標共同；天數首頁改顯示交往；信沒全文不寫', () => {
        const items = backstoryCandidates(b, { stage: 'friend' });
        const plan = planBackstory(items, { bondId: 'pair~a~b', runId: 'r1', aId: 'a', bId: 'b', days: { primary: 'met', extra: [] }, now: 1 });
        expect(plan.entries.every(e => e.sources[0]?.type === 'backstory')).toBe(true);
        const keepsake = plan.entries.find(e => e.kind === 'gift' && e.gift?.shared);
        expect(keepsake?.title).toBe('武康路公寓的鑰匙');
        const gift = plan.entries.find(e => e.kind === 'gift' && !e.gift?.shared)!;
        expect(gift.gift).toMatchObject({ dir: 'out', state: 'given' });
        expect(gift.eventDate).toEqual({ precision: 'day', date: '2018-09-20' });
        expect(plan.entries.find(e => e.kind === 'milestone' && e.title === '搬到上海')?.eventDate).toEqual({ precision: 'month', date: '2024-05' });
        expect(plan.entries.some(e => e.kind === 'letter')).toBe(false);
        expect(plan.days?.metDate).toBe('2016-09-01');
        expect(plan.days?.extra.find(x => x.kind === 'together')?.date).toBe('2017-02-14');
        expect(plan.days?.primary).toBe(plan.days?.extra[0].id);
        expect(plan.anniversaries).toHaveLength(2);
        expect(plan.overview).toContain('劍橋');
        expect(entriesOfRun(plan.entries, 'r1')).toHaveLength(plan.entries.length);
        expect(looksEmpty([])).toBe(true);
        expect(looksEmpty(plan.entries)).toBe(false);
    });
});
