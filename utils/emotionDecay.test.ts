import { describe, expect, it } from 'vitest';
import { BUFF_STORE_MAX, buffAge, buffRemaining, buffStrength, buffStrengthDots, buffsForEvaluation, buildEmotionInjection, chatEmotionTime, dateEmotionTime, editBuff, emotionSkipNote, emotionTimeSkipped, liveBuffs, settleBuffs } from './emotionDecay';
import type { CharacterBuff } from '../types';

const H = 3_600_000;
const NOW = 1_800_000_000_000;
const buff = (id: string, intensity: 1 | 2 | 3, hoursAgo?: number, over: Partial<CharacterBuff> = {}): CharacterBuff =>
    ({ id, name: id, label: id, intensity, ...(hoursAgo === undefined ? {} : { since: NOW - hoursAgo * H }), ...over });

describe('褪色', () => {
    it('半衰期：淺 6 小時、中 1 天、深 3.5 天；舊資料沒有時間不褪', () => {
        expect(buffStrength(buff('a', 1, 6), NOW)).toBeCloseTo(0.5);
        expect(buffStrength(buff('b', 2, 24), NOW)).toBeCloseTo(1);
        expect(buffStrength(buff('c', 3, 84), NOW)).toBeCloseTo(1.5);
        expect(buffStrength(buff('d', 2), NOW)).toBe(2);
        expect(buffRemaining(buff('c', 3, 84), NOW)).toBeCloseTo(0.5);
    });

    it('淡掉的不算，剩下的照此刻強度排', () => {
        const list = [buff('shallow-old', 1, 12), buff('mid', 2, 0), buff('deep-old', 3, 84), buff('legacy', 1)];
        expect(liveBuffs(list, NOW).map(b => b.id)).toEqual(['mid', 'deep-old', 'legacy']);
        expect(buffStrengthDots(buff('x', 3, 0), NOW)).toBe('●●●●●');
        expect(buffStrengthDots(buff('x', 1, 0), NOW)).toBe('●●○○○');
    });

    it('評估落庫：同一個情緒強度沒變就接著褪，變了或新的從現在算；淡掉的清掉、最多 12 條', () => {
        const prev = [buff('anx', 2, 10), buff('joy', 1, 2)];
        const next = settleBuffs(prev, [buff('anx', 2), { ...buff('joy', 3), id: 'other', name: 'joy' }, buff('new', 1)], NOW);
        expect(next.find(b => b.id === 'anx')?.since).toBe(NOW - 10 * H);
        expect(next.find(b => b.id === 'other')?.since).toBe(NOW);
        expect(next.find(b => b.id === 'new')?.since).toBe(NOW);
        const many = Array.from({ length: 20 }, (_, i) => buff(`b${i}`, (i % 3 + 1) as 1 | 2 | 3));
        expect(settleBuffs([], many, NOW)).toHaveLength(BUFF_STORE_MAX);
        // 原本存的早就淡掉、評估又照原強度給回來：沿用原時間，所以還是被清掉
        expect(settleBuffs([buff('gone', 1, 48)], [buff('gone', 1)], NOW)).toEqual([]);
    });

    it('給評估模型看的：強度換成此刻的、附持續多久、不帶時間戳', () => {
        const view = buffsForEvaluation([buff('deep', 3, 84), buff('gone', 1, 48)], NOW);
        expect(view).toHaveLength(1);
        expect(view[0]).toMatchObject({ id: 'deep', intensity: 2, 已持續: '4 天' });
        expect('since' in view[0]).toBe(false);
    });
});

describe('提示詞裡的情緒段', () => {
    it('總結後面補此刻還剩什麼；全部淡掉就不帶；舊資料照原樣', () => {
        const text = buildEmotionInjection({ buffInjection: '你很焦慮。', buffInjectionAt: NOW - 5 * H, activeBuffs: [buff('焦慮', 2, 5, { emoji: '😟' }), buff('淡掉的', 1, 30)] }, NOW);
        expect(text.startsWith('你很焦慮。\n（這段情緒總結寫於 5 小時前。此刻還在的情緒：😟 焦慮 ●●●○○；')).toBe(true);
        expect(text).not.toContain('淡掉的 ');
        expect(buildEmotionInjection({ buffInjection: '你很焦慮。', activeBuffs: [buff('a', 1, 40)] }, NOW)).toBe('');
        expect(buildEmotionInjection({ buffInjection: '舊的', activeBuffs: [buff('a', 1)] }, NOW)).toBe('舊的');
        expect(buildEmotionInjection({ buffInjection: '', activeBuffs: [] }, NOW)).toBe('');
        // 只帶最強的 6 條
        const many = Array.from({ length: 9 }, (_, i) => buff(`e${i}`, 2, 0));
        expect((buildEmotionInjection({ buffInjection: 'x', activeBuffs: many }, NOW).match(/e\d/g) || []).length).toBe(6);
        // 不到一小時不寫分鐘數，提示詞才不會每分鐘都變
        expect(buildEmotionInjection({ buffInjection: 'x', buffInjectionAt: NOW - 10 * 60_000, activeBuffs: [buff('a', 2, 0)] }, NOW)).toContain('不到 1 小時前');
    });
});

describe('照故事時鐘褪（2026-12-16，Liora：設了自定義時間，情緒還照現實時間褪）', () => {
    const char = (chatTime: any): any => ({ id: 'c1', name: '阿澈', chatTime });

    it('沒設時間（真實＋流動）：跟給數字一模一樣', () => {
        const t = chatEmotionTime(char(undefined), NOW);
        expect(t.story).toBeFalsy();
        const b = buff('a', 2, 10);
        expect(buffStrength(b, t)).toBe(buffStrength(b, NOW));
        expect(buffAge(b, t)).toBe(10 * H);
    });

    it('自定義＋流動：起點換了，經過多久還是跟現實一樣', () => {
        const t = chatEmotionTime(char({ source: 'custom', flow: 'flowing', customStart: '2025-03-01T21:00', anchorAt: NOW - 100 * H }), NOW);
        expect(t.story).toBe(true);
        const b = buff('a', 3, 30);
        expect(buffStrength(b, t)).toBeCloseTo(buffStrength(b, NOW));
        expect(buffAge(b, t)).toBe(30 * H);
    });

    it('故事時間靜止：不褪、持續多久是 0、總結還是「剛寫的」', () => {
        const t = chatEmotionTime(char({ source: 'custom', flow: 'frozen', customStart: '2025-03-01T21:00', anchorAt: NOW - 100 * H }), NOW);
        expect(t.frozen).toBe(true);
        const shallow = buff('shallow', 1, 30);
        expect(liveBuffs([shallow], NOW)).toEqual([]);
        expect(liveBuffs([shallow], t).map(b => b.id)).toEqual(['shallow']);
        expect(buffAge(shallow, t)).toBe(0);
        expect(buffRemaining(shallow, t)).toBe(1);
        const text = buildEmotionInjection({ activeBuffs: [shallow], buffInjection: '還在氣', buffInjectionAt: NOW - 30 * H }, t);
        expect(text).toContain('不到 1 小時前');
        expect(text).toContain('shallow');
    });

    it('時間往後跳三天：現實才過兩小時，情緒照跳過去的時間褪', () => {
        const jump = { id: 'j1', at: NOW - H, from: NOW - H, to: NOW - H + 72 * H, frozen: false, by: 'user' };
        const t = chatEmotionTime(char({ source: 'real', flow: 'flowing', jumps: [jump] }), NOW);
        const shallow = buff('shallow', 1, 2);
        const deep = buff('deep', 3, 2);
        expect(liveBuffs([shallow, deep], NOW).map(b => b.id)).toEqual(['deep', 'shallow']);
        expect(liveBuffs([shallow, deep], t).map(b => b.id)).toEqual(['deep']);
        expect(buffAge(deep, t)).toBe(74 * H);
        expect(buffsForEvaluation([deep], t)[0].已持續).toBe('3 天');
    });

    it('落庫：新情緒的 since 蓋現實時刻，淡掉沒有照故事時間判斷', () => {
        const t = chatEmotionTime(char({ source: 'custom', flow: 'frozen', customStart: '2025-03-01T21:00', anchorAt: NOW - 100 * H }), NOW);
        const next = settleBuffs([buff('old', 1, 30)], [buff('old', 1), buff('new', 2)], t);
        expect(next.find(b => b.id === 'new')?.since).toBe(NOW);
        expect(next.find(b => b.id === 'old')?.since).toBe(NOW - 30 * H);
        expect(settleBuffs([buff('old', 1, 30)], [buff('old', 1)], NOW)).toEqual([]);
    });

    it('見面照那場的時鐘：見面明確設了真實，就算私聊靜止也照現實褪', () => {
        const c = char({ source: 'custom', flow: 'frozen', customStart: '2025-03-01T21:00', anchorAt: NOW - 100 * H });
        const story: any = { id: 's1', charId: 'c1', status: 'ongoing', createdAt: NOW, updatedAt: NOW, time: { source: 'real', flow: 'flowing' } };
        expect(dateEmotionTime(c, story, NOW).story).toBeFalsy();
        // 見面沒設就跟著私聊
        expect(dateEmotionTime(c, { ...story, time: undefined }, NOW).frozen).toBe(true);
    });
});

describe('手動改一條情緒（2026-12-16 Liora：時間停著，評估寫錯的「十天」只能刪不能改）', () => {
    const list = [
        buff('blur', 3, 2, { label: '關係模糊感', emoji: '❓', description: '之後的十天空白，讓他摸不準自己的位置' }),
        buff('miss', 2, 5, { label: '壓抑的思念', description: '十天沒說話' }),
    ];

    it('名稱、說明、表情照改，別條不動；強度沒換檔就沿用原本的時間', () => {
        const next = editBuff(list, 'miss', { label: '剛分開的想念', description: '早上才在玄關分開，現在就有點想她', emoji: '🌙', intensity: 2 }, NOW);
        expect(next[0]).toBe(list[0]);
        expect(next[1]).toEqual({ ...list[1], label: '剛分開的想念', description: '早上才在玄關分開，現在就有點想她', emoji: '🌙' });
        expect(next[1].since).toBe(list[1].since);
    });

    it('強度換一檔就從現在重新算；名稱清空不算、說明和表情清空就拿掉', () => {
        const [blur] = editBuff(list, 'blur', { label: '  ', description: '', emoji: '', intensity: 1 }, NOW);
        expect(blur.label).toBe('關係模糊感');
        expect(blur.intensity).toBe(1);
        expect(blur.since).toBe(NOW);
        expect('description' in blur).toBe(false);
        expect('emoji' in blur).toBe(false);
        expect(buffStrength(blur, NOW)).toBe(1);
    });

    it('找不到這條就原樣回', () => {
        expect(editBuff(list, 'nope', { label: 'x' }, NOW)).toEqual(list);
        expect(editBuff(undefined, 'blur', { label: 'x' }, NOW)).toEqual([]);
    });
});

describe('上次寫總結之後故事時間跳過多少', () => {
    const H = 3_600_000;
    const R = 1_800_000_000_000;
    it('流動的時鐘只算跳過的那段；照現實走、不知道哪時寫的算 0', () => {
        // 寫總結之後過了 2 小時現實，中間往前跳了 8 小時
        const t = { real: R + 2 * H, now: R + 10 * H, at: (ms: number) => ms, story: true };
        expect(emotionTimeSkipped(t, R)).toBe(8 * H);
        expect(emotionTimeSkipped({ real: R + 2 * H, now: R + 2 * H, at: (ms: number) => ms }, R)).toBe(0);
        expect(emotionTimeSkipped(t, undefined)).toBe(0);
        expect(emotionSkipNote(t, R, ms => String(ms))).toContain('中間跳過了約 8 小時');
        expect(emotionSkipNote({ ...t, now: R + 2 * H + 20 * 60_000 }, R, ms => String(ms))).toBe('');
    });
    it('靜止的時鐘：現實經過的不算，故事裡往前多少就是跳過多少', () => {
        const t = { real: R + 5 * H, now: R + 3 * H, at: () => R, story: true, frozen: true };
        expect(emotionTimeSkipped(t, R)).toBe(3 * H);
    });
});
