import { describe, expect, it } from 'vitest';
import { resolveScrollNavMode, scrollNavState, scrollNavTarget, SCROLL_NAV_EPS, type ScrollNavGeometry } from './dateScrollNav';

// 五則：開頭在 96、400、700、1500（很長的一則）、2600；畫面能捲到 2400，頂端被蓋住 96
const geo = (scrollTop: number, extra: Partial<ScrollNavGeometry> = {}): ScrollNavGeometry => ({
    scrollTop,
    maxScroll: 2400,
    inset: 96,
    tops: [96, 400, 700, 1500, 2600],
    ...extra,
});

describe('scrollNavTarget：上一則／下一則停在每一則的開頭', () => {
    it('下一則：線下方最近的那則，開頭對齊頂端那條線', () => {
        // 在最上面，線在 96＝第一則開頭 → 下一則是 400
        expect(scrollNavTarget('next', geo(0))).toBe(400 - 96);
        // 剛好停在第二則開頭 → 第三則
        expect(scrollNavTarget('next', geo(400 - 96))).toBe(700 - 96);
    });

    it('上一則：線上方最近的那則', () => {
        expect(scrollNavTarget('prev', geo(700 - 96))).toBe(400 - 96);
        expect(scrollNavTarget('prev', geo(400 - 96))).toBe(0);
    });

    it('正在讀一則長回覆的中間：上一則先回到這則的開頭，下一則到下一則', () => {
        const mid = 2000 - 96; // 線在 2000，落在 1500 那則裡面
        expect(scrollNavTarget('prev', geo(mid))).toBe(1500 - 96);
        expect(scrollNavTarget('next', geo(mid))).toBe(2400); // 2600 - 96 超過能捲的範圍，夾到底
    });

    it('差幾個像素以內算已經在那，不會原地再跳一次', () => {
        const nearly = 400 - 96 + SCROLL_NAV_EPS - 1;
        expect(scrollNavTarget('prev', geo(nearly))).toBe(0);
        expect(scrollNavTarget('next', geo(nearly))).toBe(700 - 96);
    });

    it('到頂了上一則和最頂端不能按；到底了下一則和最底部不能按', () => {
        expect(scrollNavTarget('prev', geo(0))).toBeNull();
        expect(scrollNavTarget('top', geo(0))).toBeNull();
        expect(scrollNavTarget('next', geo(2400))).toBeNull();
        expect(scrollNavTarget('bottom', geo(2400))).toBeNull();
        expect(scrollNavState(geo(0))).toEqual({ top: false, prev: false, next: true, bottom: true });
        expect(scrollNavState(geo(1000))).toEqual({ top: true, prev: true, next: true, bottom: true });
    });

    it('最頂端回 0、最底部回能捲到的最下面', () => {
        expect(scrollNavTarget('top', geo(1234))).toBe(0);
        expect(scrollNavTarget('bottom', geo(1234))).toBe(2400);
    });

    it('上方沒有任何一則（開頭都在線下）：上一則回到最上面；下方沒有：下一則到底', () => {
        expect(scrollNavTarget('prev', geo(50, { tops: [400, 700] }))).toBe(0);
        expect(scrollNavTarget('next', geo(800, { tops: [96, 400] }))).toBe(2400);
    });

    it('沒有任何一則（只有開場那段）也照樣能到頂、到底', () => {
        expect(scrollNavTarget('next', geo(100, { tops: [] }))).toBe(2400);
        expect(scrollNavTarget('prev', geo(100, { tops: [] }))).toBe(0);
    });

    it('一則一則按下去會走完每一則', () => {
        const seen: number[] = [];
        let pos = 0;
        for (let i = 0; i < 10; i++) {
            const t = scrollNavTarget('next', geo(pos));
            if (t === null) break;
            seen.push(t);
            pos = t;
        }
        expect(seen).toEqual([400 - 96, 700 - 96, 1500 - 96, 2400]);
        const back: number[] = [];
        for (let i = 0; i < 10; i++) {
            const t = scrollNavTarget('prev', geo(pos));
            if (t === null) break;
            back.push(t);
            pos = t;
        }
        // 2400 的線在 2496，落在 1500 那則裡 → 先回 1500 的開頭，再往上
        expect(back).toEqual([1500 - 96, 700 - 96, 400 - 96, 0]);
    });
});

describe('resolveScrollNavMode', () => {
    it('沒設＝捲動時出現；只認三種', () => {
        expect(resolveScrollNavMode(undefined)).toBe('auto');
        expect(resolveScrollNavMode({})).toBe('auto');
        expect(resolveScrollNavMode({ scrollNav: 'always' })).toBe('always');
        expect(resolveScrollNavMode({ scrollNav: 'off' })).toBe('off');
        expect(resolveScrollNavMode({ scrollNav: 'weird' as never })).toBe('auto');
    });
});
