import { describe, expect, it } from 'vitest';
import { MENU_BAR_H, MENU_GAP, layoutMessageMenu, type MenuRect } from './messageMenuLayout';

const VW = 390;
const VH = 844;
const SAFE_TOP = 52;
const SAFE_BOTTOM = VH - 12 - 16;
const bubble = (top: number, height = 60): MenuRect => ({ top, bottom: top + height, left: 16, right: 260, width: 244, height });
// 十個動作大約這麼高
const TALL = 10 * 45 + 8;

const fits = (l: ReturnType<typeof layoutMessageMenu>, mh: number) => {
  const h = Math.min(mh, l.menuMaxH);
  expect(l.menuTop).toBeGreaterThanOrEqual(SAFE_TOP);
  expect(l.menuTop + h).toBeLessThanOrEqual(SAFE_BOTTOM);
};

describe('layoutMessageMenu', () => {
  it('氣泡在上半部：表情列在氣泡上、選單在氣泡下', () => {
    const r = bubble(150);
    const l = layoutMessageMenu({ rect: r, vw: VW, vh: VH, menuH: TALL, reactable: true, side: 'left' });
    expect(l.barTop).toBe(r.top - MENU_BAR_H - MENU_GAP);
    expect(l.menuTop).toBe(r.bottom + MENU_GAP);
    fits(l, TALL);
  });

  it('氣泡在下半部、動作很多：整份選單還是看得到（以前後半段被推出螢幕）', () => {
    const r = bubble(640);
    const l = layoutMessageMenu({ rect: r, vw: VW, vh: VH, menuH: TALL, reactable: true, side: 'left' });
    fits(l, TALL);
    // 上面放得下：選單擺到表情列上面，不蓋氣泡
    expect(l.menuTop + TALL).toBeLessThanOrEqual(l.barTop - MENU_GAP + 0.001);
    expect(l.barTop).toBe(r.top - MENU_BAR_H - MENU_GAP);
  });

  it('上下都放不下（長氣泡）：選單貼底，表情列讓到選單上面', () => {
    const r = bubble(300, 400);
    const l = layoutMessageMenu({ rect: r, vw: VW, vh: VH, menuH: TALL, reactable: true, side: 'left' });
    fits(l, TALL);
    expect(l.menuTop).toBe(SAFE_BOTTOM - TALL);
    expect(l.barTop + MENU_BAR_H + MENU_GAP).toBeLessThanOrEqual(l.menuTop);
  });

  it('選單比螢幕還高：給最大高度、裡面捲，仍在螢幕內', () => {
    const l = layoutMessageMenu({ rect: bubble(700), vw: VW, vh: 500, menuH: TALL, reactable: true, side: 'right' });
    expect(l.menuMaxH).toBeLessThan(TALL);
    expect(l.menuTop).toBeGreaterThanOrEqual(SAFE_TOP);
    expect(l.menuTop + l.menuMaxH).toBeLessThanOrEqual(500 - 28);
    expect(l.barTop + MENU_BAR_H).toBeLessThanOrEqual(l.menuTop);
  });

  it('你自己的訊息（沒有表情列）也一樣不會出界', () => {
    const l = layoutMessageMenu({ rect: bubble(700), vw: VW, vh: VH, menuH: TALL, reactable: false, side: 'right' });
    fits(l, TALL);
  });

  it('量不到氣泡就置中', () => {
    const l = layoutMessageMenu({ rect: null, vw: VW, vh: VH, menuH: 200, reactable: true, side: 'left' });
    expect(l.menuLeft).toBe((VW - l.menuW) / 2);
    fits(l, 200);
  });
});
