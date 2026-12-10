/**
 * 私聊長按選單的位置（components/chat/MessageContextMenu.tsx 用，plans/chat-reactions.md）。
 *
 * 規矩：表情列貼在氣泡正上方、選單在氣泡下方；整份選單一定要整個看得到。
 *  - 下面放得下 → 照放。
 *  - 下面放不下、上面放得下 → 選單改到表情列上面（不蓋到氣泡）。
 *  - 兩邊都放不下 → 選單貼著底邊往上長（會蓋到長氣泡，背景本來就壓暗了），
 *    表情列跟著往上讓，不跟選單疊在一起。
 *  - 選單比整個螢幕可用的高度還長 → 給一個最大高度、裡面捲。
 *
 * 以前下面放不下時選單最高只會頂到氣泡上緣，氣泡在螢幕下半部、動作又多的時候，
 * 後半段（轉換語音、下載語音、刪除……）就被推出螢幕底部，看起來像選項不見了。
 */

export const MENU_EDGE = 12;
export const MENU_BAR_H = 48;
export const MENU_GAP = 8;
export const MENU_W = 232;
/** 選單最矮給到這麼高（再擠也至少露出三四個動作，剩下的捲） */
const MENU_MIN_H = 120;

export type MenuRect = { top: number; bottom: number; left: number; right: number; width: number; height: number };

export interface MessageMenuLayoutInput {
    /** 長按的那塊氣泡；量不到就是 null（置中） */
    rect: MenuRect | null;
    vw: number;
    vh: number;
    /** 選單內容實際的高度（還沒量到就用估的） */
    menuH: number;
    /** 有沒有表情列 */
    reactable: boolean;
    side: 'left' | 'right';
}

export interface MessageMenuLayout {
    barTop: number;
    barLeft: number;
    barW: number;
    menuTop: number;
    menuLeft: number;
    menuW: number;
    /** 選單最多這麼高，超過就在裡面捲 */
    menuMaxH: number;
}

export function layoutMessageMenu({ rect, vw, vh, menuH, reactable, side }: MessageMenuLayoutInput): MessageMenuLayout {
    const safeTop = MENU_EDGE + 40;
    const safeBottom = vh - MENU_EDGE - 16;
    const barSpace = reactable ? MENU_BAR_H + MENU_GAP : 0;
    const menuMaxH = Math.max(MENU_MIN_H, safeBottom - safeTop - barSpace);
    const mh = Math.min(menuH, menuMaxH);
    const barW = Math.min(vw - MENU_EDGE * 2, 8 * 40 + 16);
    const menuW = Math.min(vw - MENU_EDGE * 2, MENU_W);

    if (!rect) {
        const total = barSpace + mh;
        const top = Math.max(safeTop, (vh - total) / 2);
        return {
            barTop: top, barLeft: (vw - barW) / 2, barW,
            menuTop: top + barSpace, menuLeft: (vw - menuW) / 2, menuW, menuMaxH,
        };
    }

    const alignLeft = (w: number) => side === 'left'
        ? Math.min(Math.max(MENU_EDGE, rect.left), vw - MENU_EDGE - w)
        : Math.max(MENU_EDGE, Math.min(rect.right - w, vw - MENU_EDGE - w));

    let barTop = Math.max(safeTop, rect.top - MENU_BAR_H - MENU_GAP);
    let menuTop = rect.bottom + MENU_GAP;

    if (menuTop + mh > safeBottom) {
        // 下面放不下：先看上面（表情列再上去）放不放得下
        const aboveTop = (reactable ? barTop - MENU_GAP : rect.top - MENU_GAP) - mh;
        if (aboveTop >= safeTop && aboveTop + mh <= safeBottom && (!reactable || rect.top - MENU_BAR_H - MENU_GAP >= safeTop)) {
            menuTop = aboveTop;
        } else {
            // 兩邊都不夠：選單貼底，表情列讓到選單上面
            menuTop = Math.max(safeTop + barSpace, safeBottom - mh);
            if (reactable && barTop + MENU_BAR_H + MENU_GAP > menuTop) {
                barTop = Math.max(safeTop, menuTop - MENU_GAP - MENU_BAR_H);
            }
        }
    }

    return { barTop, barLeft: alignLeft(barW), barW, menuTop, menuLeft: alignLeft(menuW), menuW, menuMaxH };
}
