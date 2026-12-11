import { describe, expect, it } from 'vitest';
import { isUnsettledLayout, type LayoutProbe } from './iosStandalone';

// 從 Safari 下載頁回來那一下，版面短暫是 980×1984、縮放 0.38（2026-12-11 Liora 在 iPhone 上的紀錄）；
// 這時量到的高度被記成全屏 PWA 的基線，App 就一直被撐著（plans/todo.md 第 2 項）
describe('版面還沒回到手機版面就不量', () => {
    const phone: LayoutProbe = { innerWidth: 375, innerHeight: 759, screenWidth: 375, screenHeight: 812, landscape: false, scale: 1 };

    it('平常的手機版面照量', () => {
        expect(isUnsettledLayout(phone)).toBe(false);
        expect(isUnsettledLayout({ ...phone, landscape: true, innerWidth: 812, innerHeight: 375 })).toBe(false);
        // iPad 分割畫面：版面比螢幕窄
        expect(isUnsettledLayout({ ...phone, innerWidth: 320 })).toBe(false);
        // 鍵盤升起：可視區變矮
        expect(isUnsettledLayout({ ...phone, innerHeight: 400 })).toBe(false);
        // 量不到螢幕尺寸就不擋
        expect(isUnsettledLayout({ ...phone, screenWidth: 0, screenHeight: 0, innerWidth: 980 })).toBe(false);
    });

    it('下載頁回來那一下的桌機版面不量', () => {
        expect(isUnsettledLayout({ ...phone, innerWidth: 980, innerHeight: 1984, scale: 0.38 })).toBe(true);
        expect(isUnsettledLayout({ ...phone, innerWidth: 980 })).toBe(true);
        expect(isUnsettledLayout({ ...phone, innerHeight: 1984 })).toBe(true);
        expect(isUnsettledLayout({ ...phone, scale: 0.5 })).toBe(true);
    });
});
