import React, { useEffect, useMemo, useRef, useState } from 'react';
import { nextSandboxFrameKey } from '../../utils/sandboxShims';
import { buildDecorationSrcDoc } from '../../utils/decorationSrcDoc';
import { cardStateFor, rememberCardState, sanitizeCardState, type CardState } from '../../utils/decorationCardState';

// 預設美化正則產出的 HTML（文字標題、摘要卡片…）放進沙盒 iframe 顯示。
// sandbox 只給 allow-scripts、不給 allow-same-origin：裡面的腳本是匯入的第三方程式碼，
// 拿不到 Soren 的資料、IndexedDB、API Key。代價是 localStorage 在不透明來源裡一碰就拋錯，
// 這裡先塞一個記憶體版的替身（不跨卡片、不保存）。高度由裡面量好 postMessage 回來。
// 整頁怎麼組（替身、量高度、記你點開過哪些）在 utils/decorationSrcDoc.ts。

// localStorage 替身搬到 utils/sandboxShims.ts，桌面自訂小組件也用同一份

const MAX_HEIGHT = 4000;

/** 記高度照內容（不含點開的狀態）：同一份內容生成中量到的高度，落進列表那張先拿來用 */
const heightKeyOf = (html: string, light: boolean) => `${light ? 1 : 0}:${html}`;

/** 卡片回報「你點過的樣子」（utils/decorationCardState.ts）：收下前過一遍 */
const readCardState = (data: unknown): CardState | null => {
    const raw = (data as { sorenDecorationState?: unknown } | null)?.sorenDecorationState;
    return raw ? sanitizeCardState(raw) : null;
};

/**
 * 掛 iframe 的範圍：離畫面一個螢幕高以內才掛，捲到三個螢幕高以外就拆掉、留一塊一樣高的空位
 * （2026-12-11：一場見面幾十張卡片，每張都是一整個網頁，iPhone 記憶體吃緊、捲動卡住）。
 * 兩條線分開，在邊界附近來回捲不會一直拆了又掛。
 */
const MOUNT_MARGIN = '100% 0px';
const UNMOUNT_MARGIN = '300% 0px';

/** 量過的高度照內容記住：拆掉再掛回來、或整個列表重畫時，先用記住的高度，畫面不會跳 */
const heightByDoc = new Map<string, number>();
const rememberHeight = (key: string, height: number) => {
    if (heightByDoc.size > 300) heightByDoc.clear();
    heightByDoc.set(key, height);
};

/**
 * 有的卡片用 100vh、height:100% 之類的寫法，內容高度跟著 iframe 高度走：
 * 量一次變高一點、變高了再量又更高，一路長到上限，中間每一步都要重新排版。
 * 連續長高太多次（每次都在上一次之後很快）就不再接受長高。
 */
const GROWTH_STREAK_LIMIT = 8;
const GROWTH_STREAK_WINDOW_MS = 1500;

/** 卡片往上找到見面頁捲動的那一層（`data-decoration-root`），掛 iframe 的範圍照它算 */
const findScrollRoot = (el: Element | null): Element | null => el?.closest('[data-decoration-root]') ?? null;

/**
 * stateKey：這張卡照什麼記「你點過的樣子」（utils/decorationCardState.ts 的 cardStateKey，這則的種子＋第幾張卡）。
 * 生成中那張點開的、捲遠了拆掉之前點開的，掛上來時照它擺好。沒給就只在這張卡自己身上記（換內容時接著用）。
 */
const DecorationFrame: React.FC<{ html: string; light: boolean; stateKey?: string }> = ({ html, light, stateKey }) => {
    const holderRef = useRef<HTMLDivElement>(null);
    const ref = useRef<HTMLIFrameElement>(null);
    const hkey = useMemo(() => heightKeyOf(html, light), [html, light]);
    const [height, setHeight] = useState(() => heightByDoc.get(hkey) ?? 120);
    const canObserve = typeof IntersectionObserver === 'function';
    const [mounted, setMounted] = useState(!canObserve);
    const stateRef = useRef<CardState | null>(cardStateFor(stateKey));
    // 點開的樣子只在新掛一張卡（內容變了、拆掉再掛回來）時嵌進去；你點的時候不重建卡片
    const srcDoc = useMemo(
        () => buildDecorationSrcDoc(html, light, cardStateFor(stateKey) ?? stateRef.current),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [html, light, mounted, stateKey],
    );
    // 內容一變就換一個新 iframe，不改舊的 srcdoc（改了會塞一筆瀏覽器歷史，見 nextSandboxFrameKey）；
    // 拆掉再掛回來也算新的一個
    const frameKey = useMemo(() => nextSandboxFrameKey(), [srcDoc, mounted]);
    const growth = useRef({ streak: 0, at: 0, frozen: false });
    const heightRef = useRef(height);
    heightRef.current = height;

    useEffect(() => {
        const remembered = heightByDoc.get(hkey);
        if (remembered) setHeight(remembered);
        growth.current = { streak: 0, at: 0, frozen: false };
    }, [hkey]);

    useEffect(() => {
        const holder = holderRef.current;
        if (!canObserve || !holder) return;
        const root = findScrollRoot(holder);
        const near = new IntersectionObserver(entries => {
            if (entries.some(e => e.isIntersecting)) setMounted(true);
        }, { root, rootMargin: MOUNT_MARGIN });
        const far = new IntersectionObserver(entries => {
            if (entries.every(e => !e.isIntersecting)) setMounted(false);
        }, { root, rootMargin: UNMOUNT_MARGIN });
        near.observe(holder);
        far.observe(holder);
        return () => { near.disconnect(); far.disconnect(); };
    }, [canObserve]);

    useEffect(() => {
        if (!mounted) return;
        const onMessage = (event: MessageEvent) => {
            if (event.source !== ref.current?.contentWindow) return;
            const state = readCardState(event.data);
            if (state) {
                stateRef.current = state;
                rememberCardState(stateKey, state);
                return;
            }
            const raw = Number(event.data?.sorenDecorationHeight);
            if (!Number.isFinite(raw) || raw <= 0) return;
            const next = Math.min(MAX_HEIGHT, Math.ceil(raw));
            const prev = heightRef.current;
            if (next === prev) return;
            const g = growth.current;
            if (next > prev) {
                if (g.frozen) return;
                const now = Date.now();
                g.streak = now - g.at < GROWTH_STREAK_WINDOW_MS ? g.streak + 1 : 1;
                g.at = now;
                if (g.streak > GROWTH_STREAK_LIMIT) { g.frozen = true; return; }
            } else {
                g.streak = 0;
            }
            heightRef.current = next;
            rememberHeight(hkey, next);
            setHeight(next);
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [mounted, hkey, stateKey]);

    return (
        <div ref={holderRef} className="date-decoration-holder my-3" style={{ height }}>
            {mounted && (
                <iframe
                    key={frameKey}
                    ref={ref}
                    title="預設裝飾"
                    className="date-decoration block w-full h-full border-0"
                    sandbox="allow-scripts"
                    referrerPolicy="no-referrer"
                    srcDoc={srcDoc}
                    onClick={(e) => e.stopPropagation()}
                />
            )}
        </div>
    );
};

/** 生成中的卡片：上限放寬一點（整則回覆都包在一張卡片裡的預設，寫到後面很長） */
const LIVE_MAX_HEIGHT = 12000;
/** 換新內容最少隔多久；建一張卡花得久就隔更久（建一次的時間 ×3），最多 5 秒 */
const LIVE_MIN_GAP_MS = 900;
const LIVE_MAX_GAP_MS = 5000;
/** 新的那張一直沒回報高度：最多等這麼久就換上 */
const LIVE_SWAP_TIMEOUT_MS = 2500;
/** 你在卡片上點了（收起一塊）之後這麼久內，生成中的卡片也可以變矮 */
const LIVE_SHRINK_AFTER_TAP_MS = 3000;

/** hkey：內容（記高度、判斷內容變了沒）；ver：建這張時嵌進去的是第幾版「你點過的樣子」 */
type LiveDoc = { key: number; hkey: string; doc: string; startedAt: number; ver: number };

/**
 * 生成中那則的裝飾卡片（2026-12-19，plans/date-performance.md 第 7 節）：照寫完的樣子畫、一邊寫一邊長。
 *
 * 以前還在變的卡片只給看最後 320 個字（「卡片寫到這裡…」），整則回覆都在一張卡片裡的預設，
 * 生成中看到的就是一小段原文一直往上流。現在一樣是真的卡片（腳本照跑），換內容時用兩張輪流：
 * 新內容先在看不見的那張建好、量好高度，才換上來、拆掉舊的，畫面不會閃白、高度不會先塌再長。
 * 換的頻率照建一張要多久自己放慢，寫完（final）那一份馬上換。生成中只長不縮，捲動位置不會被往上拉。
 *
 * 點開的區塊（第 8 節）：卡片回報你點開、收起、勾選、捲到哪（utils/decorationCardState.ts），新的那張建的時候就照它擺好；
 * 建到一半你又點了，換上之後補送最新那份過去。照 stateKey 記在模組層級，寫完落進列表那張接著用。
 * 你點了之後 3 秒內卡片可以變矮（收起一大塊，底下不留空）。
 */
export const LiveDecorationFrame: React.FC<{ html: string; light: boolean; final?: boolean; stateKey?: string }> = ({ html, light, final, stateKey }) => {
    const targetKey = useMemo(() => heightKeyOf(html, light), [html, light]);
    const stateRef = useRef<CardState | null>(cardStateFor(stateKey));
    const verRef = useRef(0);
    const makeDoc = (): LiveDoc => ({
        key: nextSandboxFrameKey(),
        hkey: targetKey,
        doc: buildDecorationSrcDoc(html, light, stateRef.current),
        startedAt: Date.now(),
        ver: verRef.current,
    });
    const [shown, setShown] = useState<LiveDoc>(makeDoc);
    const [next, setNext] = useState<LiveDoc | null>(null);
    const [height, setHeight] = useState(() => heightByDoc.get(targetKey) ?? 160);
    const shownRef = useRef<HTMLIFrameElement>(null);
    const nextRef = useRef<HTMLIFrameElement>(null);
    const heightRef = useRef(height);
    heightRef.current = height;
    const gapRef = useRef(LIVE_MIN_GAP_MS);
    const lastSwapRef = useRef(Date.now());
    const finalRef = useRef(!!final);
    finalRef.current = !!final;
    const growth = useRef({ streak: 0, at: 0, frozen: false });
    /** 你點了之後到這個時間以前，可以變矮 */
    const shrinkUntilRef = useRef(0);
    /** 換上來的那張最後一次回報的高度（不給縮的時候先記著，你一點就照它） */
    const lastReportedRef = useRef(0);
    const shownDocRef = useRef(shown);
    shownDocRef.current = shown;
    /** 剛被換下去的那張：你點的那一下剛好碰上換卡，它送出來的狀態晚一步才到，也要收 */
    const prevWinRef = useRef<Window | null>(null);
    const prevUntilRef = useRef(0);

    const swapIn = useRef<(doc: LiveDoc, measured?: number) => void>(() => {});
    swapIn.current = (doc, measured) => {
        const built = Date.now() - doc.startedAt;
        gapRef.current = Math.min(LIVE_MAX_GAP_MS, Math.max(LIVE_MIN_GAP_MS, built * 3));
        lastSwapRef.current = Date.now();
        prevWinRef.current = shownRef.current?.contentWindow ?? null;
        prevUntilRef.current = Date.now() + 1500;
        setShown(doc);
        setNext(null);
        lastReportedRef.current = measured && measured > 0 ? Math.min(LIVE_MAX_HEIGHT, Math.ceil(measured)) : 0;
        if (measured && measured > 0) {
            // 生成中只長不縮（你剛點過除外）；寫完那份照實際高度
            const canShrink = finalRef.current || Date.now() < shrinkUntilRef.current;
            const h = Math.min(LIVE_MAX_HEIGHT, Math.ceil(canShrink ? measured : Math.max(measured, heightRef.current)));
            heightRef.current = h;
            setHeight(h);
            rememberHeight(doc.hkey, h);
        }
    };

    /** 這張建的時候嵌的不是最新那份：補送過去（卡片收到就照它重擺，idempotent） */
    const catchUp = (frame: HTMLIFrameElement | null, doc: LiveDoc) => {
        if (!frame?.contentWindow || !stateRef.current || doc.ver === verRef.current) return;
        try { frame.contentWindow.postMessage({ sorenDecorationApply: stateRef.current }, '*'); } catch { /* 卡片已經拆了 */ }
    };

    // 內容變了：沒有正在建的那張、也隔夠久了，就開始建新的一張
    useEffect(() => {
        if (targetKey === shown.hkey || next) return;
        const wait = final ? 0 : Math.max(0, lastSwapRef.current + gapRef.current - Date.now());
        const timer = window.setTimeout(() => setNext(makeDoc()), wait);
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [targetKey, shown.hkey, next, final]);

    // 新的那張一直沒回報高度：等太久就直接換上
    useEffect(() => {
        if (!next) return;
        const timer = window.setTimeout(() => swapIn.current(next), LIVE_SWAP_TIMEOUT_MS);
        return () => window.clearTimeout(timer);
    }, [next]);

    // 換上來的那張：建的時候你又點過，補送最新那份
    useEffect(() => {
        catchUp(shownRef.current, shown);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [shown.key]);

    useEffect(() => {
        const onMessage = (event: MessageEvent) => {
            const state = readCardState(event.data);
            if (state) {
                const fromShown = event.source === shownRef.current?.contentWindow;
                const fromPrev = !fromShown && !!prevWinRef.current && event.source === prevWinRef.current && Date.now() < prevUntilRef.current;
                if (!fromShown && !fromPrev) return;
                stateRef.current = state;
                verRef.current += 1;
                rememberCardState(stateKey, state);
                // 換下去那張送來的：現在這張是照舊的那份擺的，補送過去
                if (fromPrev) catchUp(shownRef.current, shownDocRef.current);
                // 你剛點過：收起一塊的話可以變矮（量到的高度可能比這則訊息先到）
                shrinkUntilRef.current = Date.now() + LIVE_SHRINK_AFTER_TAP_MS;
                const reported = lastReportedRef.current;
                if (reported > 0 && reported < heightRef.current) {
                    heightRef.current = reported;
                    setHeight(reported);
                    rememberHeight(shown.hkey, reported);
                }
                return;
            }
            const raw = Number(event.data?.sorenDecorationHeight);
            if (!Number.isFinite(raw) || raw <= 0) return;
            if (next && event.source === nextRef.current?.contentWindow) {
                swapIn.current(next, raw);
                return;
            }
            if (event.source !== shownRef.current?.contentWindow) return;
            const value = Math.min(LIVE_MAX_HEIGHT, Math.ceil(raw));
            lastReportedRef.current = value;
            const prev = heightRef.current;
            const canShrink = finalRef.current || Date.now() < shrinkUntilRef.current;
            if (value === prev || (!canShrink && value < prev)) return;
            const g = growth.current;
            if (value > prev) {
                if (g.frozen) return;
                const now = Date.now();
                g.streak = now - g.at < GROWTH_STREAK_WINDOW_MS ? g.streak + 1 : 1;
                g.at = now;
                if (g.streak > GROWTH_STREAK_LIMIT) { g.frozen = true; return; }
            }
            heightRef.current = value;
            rememberHeight(shown.hkey, value);
            setHeight(value);
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [next, shown.hkey, stateKey]);

    return (
        <div className="date-decoration-holder date-decoration-live relative my-3" style={{ height }} data-testid="date-live-card">
            <iframe
                key={shown.key}
                ref={shownRef}
                title="預設裝飾"
                className="date-decoration block w-full h-full border-0"
                sandbox="allow-scripts"
                referrerPolicy="no-referrer"
                srcDoc={shown.doc}
                onLoad={() => catchUp(shownRef.current, shown)}
                onClick={(e) => e.stopPropagation()}
            />
            {next && (
                <iframe
                    key={next.key}
                    ref={nextRef}
                    title="預設裝飾（準備中）"
                    aria-hidden
                    tabIndex={-1}
                    className="date-decoration absolute inset-x-0 top-0 block w-full border-0 pointer-events-none"
                    style={{ height, visibility: 'hidden' }}
                    sandbox="allow-scripts"
                    referrerPolicy="no-referrer"
                    srcDoc={next.doc}
                    onLoad={() => catchUp(nextRef.current, next)}
                />
            )}
        </div>
    );
};

export default DecorationFrame;
