import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

/** 離底部多近算「在底部」 */
const NEAR_BOTTOM_PX = 48;

/**
 * 見面畫面跟著最新的字捲（2026-12-19，plans/date-performance.md 第 7 節）。
 *
 * 以前是「字每長一段、離底部 240px 以內就捲到底」：使用者往上翻一點點又被拉回去，生成中根本停不下來看。
 * 現在照使用者自己捲到哪決定跟不跟：
 * - 手指按著的時候不動畫面；放開時在底部才接著跟（慣性滑動停下來時再看一次）
 * - 滾輪往上一格就不跟
 * - 跟著的時候，內容長高（字、卡片的高度回報、圖片撐開）就捲到底：照內容的大小變化，不照字數
 * 不跟的時候 `detached` 為真，畫面可以放一顆「回到最新」。
 * `startFollowing` 為假＝一打開先不跟（例如要跳到某一則的時候），使用者捲到底或按「回到最新」才開始跟。
 * 角色私聊頁也用這個（components/chat/PairChatPage.tsx，2026-12-23）。
 */
export function useStickToBottom(
    scrollRef: RefObject<HTMLElement | null>,
    contentRef: RefObject<HTMLElement | null>,
    enabled = true,
    startFollowing = true,
) {
    const followRef = useRef(startFollowing);
    const touchingRef = useRef(false);
    const autoAtRef = useRef(0);
    /** 跳轉鈕往上跳的那一段平滑捲動：剛起步時還在底部附近，別又判成「在底部、接著跟」 */
    const holdRef = useRef(0);
    const [detached, setDetached] = useState(!startFollowing);
    const enabledRef = useRef(enabled);
    enabledRef.current = enabled;

    const setFollow = useCallback((value: boolean) => {
        followRef.current = value;
        setDetached(!value);
    }, []);

    const toBottom = useCallback(() => {
        const el = scrollRef.current;
        if (!el) return;
        autoAtRef.current = Date.now();
        el.scrollTop = el.scrollHeight;
    }, [scrollRef]);

    useEffect(() => {
        const el = scrollRef.current;
        if (!el || !enabled) return;
        const atBottom = () => el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM_PX;
        const onScroll = () => {
            if (touchingRef.current) return;
            // 自己剛捲到底引起的那一下不算——在不在底部都不算（2026-12-29）：捲動事件晚一格才到，
            // 那時新的一則可能已經把內容撐高，算下去會誤判成「往上翻了」、不再跟著（自己捲的手勢由觸控／滾輪另外判斷）
            if (Date.now() - autoAtRef.current < 120) return;
            const bottom = atBottom();
            if (bottom && Date.now() < holdRef.current) return;
            if (bottom !== followRef.current) setFollow(bottom);
        };
        const onTouchStart = () => { touchingRef.current = true; holdRef.current = 0; };
        const onTouchEnd = () => {
            touchingRef.current = false;
            setFollow(atBottom());
        };
        const onWheel = (e: WheelEvent) => { if (e.deltaY < 0 && followRef.current) setFollow(false); };
        el.addEventListener('scroll', onScroll, { passive: true });
        el.addEventListener('touchstart', onTouchStart, { passive: true });
        el.addEventListener('touchend', onTouchEnd, { passive: true });
        el.addEventListener('touchcancel', onTouchEnd, { passive: true });
        el.addEventListener('wheel', onWheel, { passive: true });
        return () => {
            el.removeEventListener('scroll', onScroll);
            el.removeEventListener('touchstart', onTouchStart);
            el.removeEventListener('touchend', onTouchEnd);
            el.removeEventListener('touchcancel', onTouchEnd);
            el.removeEventListener('wheel', onWheel);
        };
    }, [scrollRef, enabled, setFollow]);

    useEffect(() => {
        const content = contentRef.current;
        if (!content || !enabled || typeof ResizeObserver === 'undefined') return;
        const ro = new ResizeObserver(() => {
            if (enabledRef.current && followRef.current && !touchingRef.current) toBottom();
        });
        ro.observe(content);
        return () => ro.disconnect();
    }, [contentRef, enabled, toBottom]);

    /** 「回到最新」：捲到底、接著跟 */
    const jumpToLatest = useCallback(() => {
        holdRef.current = 0;
        setFollow(true);
        toBottom();
    }, [setFollow, toBottom]);

    /**
     * 不跟了：見面的跳轉鈕往上跳之前叫（components/date/DateScrollNav.tsx）。
     * 平滑捲動剛起步那幾格還在底部附近，`holdMs` 內不因此又接著跟；生成中內容長高也就不會把畫面拉回底部。
     */
    const detach = useCallback((holdMs = 1000) => {
        holdRef.current = Date.now() + holdMs;
        setFollow(false);
    }, [setFollow]);

    return { followingRef: followRef, detached: enabled && detached, jumpToLatest, toBottom, detach };
}
