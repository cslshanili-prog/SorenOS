import React, { useEffect, useMemo, useRef, useState } from 'react';
import { STORAGE_SHIM, nextSandboxFrameKey } from '../../utils/sandboxShims';

// 預設美化正則產出的 HTML（文字標題、摘要卡片…）放進沙盒 iframe 顯示。
// sandbox 只給 allow-scripts、不給 allow-same-origin：裡面的腳本是匯入的第三方程式碼，
// 拿不到 Soren 的資料、IndexedDB、API Key。代價是 localStorage 在不透明來源裡一碰就拋錯，
// 這裡先塞一個記憶體版的替身（不跨卡片、不保存）。高度由裡面量好 postMessage 回來。

// localStorage 替身搬到 utils/sandboxShims.ts，桌面自訂小組件也用同一份

// 量的是內容本身多高（body 和各子元素的底），不是 documentElement.scrollHeight——後者至少等於 iframe 自己的高度，
// 卡片只會長高、縮不回來，矮卡片下面就多一塊空白。
const RESIZE_SCRIPT = `<script>(function(){function measure(){var b=document.body;if(!b)return 0;var h=b.getBoundingClientRect().height;for(var i=0;i<b.children.length;i++){var el=b.children[i],cs=getComputedStyle(el);if(cs.position==='fixed')continue;var bottom=el.getBoundingClientRect().bottom+(parseFloat(cs.marginBottom)||0);if(bottom>h)h=bottom}return h}function post(){parent.postMessage({sorenDecorationHeight:measure()},'*')}try{var ro=new ResizeObserver(post);ro.observe(document.documentElement);if(document.body)ro.observe(document.body)}catch(e){}window.addEventListener('load',post);setTimeout(post,50);setTimeout(post,600);setTimeout(post,2000)})();</script>`;

const MAX_HEIGHT = 4000;

const buildSrcDoc = (html: string, light: boolean): string => {
    const base = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent;color:${light ? '#44403c' : '#e2e8f0'};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;}*{box-sizing:border-box;}img{max-width:100%;}</style>${STORAGE_SHIM}`;
    const trimmed = html.trim();
    if (/^<!doctype|^<html/i.test(trimmed)) {
        // 完整文件：替身要搶在它自己的腳本之前跑，量高度的放最後
        const withHead = /<head[^>]*>/i.test(trimmed)
            ? trimmed.replace(/<head[^>]*>/i, match => `${match}${base}`)
            : trimmed.replace(/<html[^>]*>/i, match => `${match}<head>${base}</head>`);
        return /<\/body>/i.test(withHead) ? withHead.replace(/<\/body>/i, `${RESIZE_SCRIPT}</body>`) : `${withHead}${RESIZE_SCRIPT}`;
    }
    return `<!DOCTYPE html><html><head>${base}</head><body>${trimmed}${RESIZE_SCRIPT}</body></html>`;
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
const rememberHeight = (doc: string, height: number) => {
    if (heightByDoc.size > 300) heightByDoc.clear();
    heightByDoc.set(doc, height);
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

const DecorationFrame: React.FC<{ html: string; light: boolean }> = ({ html, light }) => {
    const holderRef = useRef<HTMLDivElement>(null);
    const ref = useRef<HTMLIFrameElement>(null);
    const srcDoc = useMemo(() => buildSrcDoc(html, light), [html, light]);
    const [height, setHeight] = useState(() => heightByDoc.get(srcDoc) ?? 120);
    const canObserve = typeof IntersectionObserver === 'function';
    const [mounted, setMounted] = useState(!canObserve);
    // 內容一變就換一個新 iframe，不改舊的 srcdoc（改了會塞一筆瀏覽器歷史，見 nextSandboxFrameKey）；
    // 拆掉再掛回來也算新的一個
    const frameKey = useMemo(() => nextSandboxFrameKey(), [srcDoc, mounted]);
    const growth = useRef({ streak: 0, at: 0, frozen: false });
    const heightRef = useRef(height);
    heightRef.current = height;

    useEffect(() => {
        const remembered = heightByDoc.get(srcDoc);
        if (remembered) setHeight(remembered);
        growth.current = { streak: 0, at: 0, frozen: false };
    }, [srcDoc]);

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
            rememberHeight(srcDoc, next);
            setHeight(next);
        };
        window.addEventListener('message', onMessage);
        return () => window.removeEventListener('message', onMessage);
    }, [mounted, srcDoc]);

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

export default DecorationFrame;
