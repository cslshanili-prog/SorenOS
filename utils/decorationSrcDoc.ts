/**
 * 見面裝飾卡片的整頁（srcdoc）怎麼組：底色字色、localStorage 替身、記「你點過的樣子」的腳本、量高度的腳本。
 * 從 components/date/DecorationFrame.tsx 搬出來（2026-12-19），測試才能把整頁丟進 jsdom 跑。
 */

import { STORAGE_SHIM } from './sandboxShims';
import { cardStateScript, type CardState } from './decorationCardState';

// 量的是內容本身多高（body 和各子元素的底），不是 documentElement.scrollHeight——後者至少等於 iframe 自己的高度，
// 卡片只會長高、縮不回來，矮卡片下面就多一塊空白。
export const RESIZE_SCRIPT = `<script>(function(){function measure(){var b=document.body;if(!b)return 0;var h=b.getBoundingClientRect().height;for(var i=0;i<b.children.length;i++){var el=b.children[i],cs=getComputedStyle(el);if(cs.position==='fixed')continue;var bottom=el.getBoundingClientRect().bottom+(parseFloat(cs.marginBottom)||0);if(bottom>h)h=bottom}return h}function post(){parent.postMessage({sorenDecorationHeight:measure()},'*')}try{var ro=new ResizeObserver(post);ro.observe(document.documentElement);if(document.body)ro.observe(document.body)}catch(e){}window.addEventListener('load',post);setTimeout(post,50);setTimeout(post,600);setTimeout(post,2000)})();</script>`;

/**
 * 一張卡片的整頁。state：上一張（生成中前一份、或拆掉前那張）你點開、勾選、捲到的樣子，載入時先照它擺好
 * （utils/decorationCardState.ts）；沒有就照卡片原本的樣子。
 */
export function buildDecorationSrcDoc(html: string, light: boolean, state?: CardState | null): string {
    const base = `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body{margin:0;padding:0;overflow:hidden;background:transparent;color:${light ? '#44403c' : '#e2e8f0'};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;}*{box-sizing:border-box;}img{max-width:100%;}</style>${STORAGE_SHIM}`;
    const tail = `${cardStateScript(state)}${RESIZE_SCRIPT}`;
    const trimmed = html.trim();
    if (/^<!doctype|^<html/i.test(trimmed)) {
        // 完整文件：替身要搶在它自己的腳本之前跑，記狀態和量高度的放最後；
        // 換的時候一律用函式（狀態裡的字可能有 `$&` 之類，字串換法會把它當成替換符號）
        const withHead = /<head[^>]*>/i.test(trimmed)
            ? trimmed.replace(/<head[^>]*>/i, match => `${match}${base}`)
            : trimmed.replace(/<html[^>]*>/i, match => `${match}<head>${base}</head>`);
        return /<\/body>/i.test(withHead) ? withHead.replace(/<\/body>/i, () => `${tail}</body>`) : `${withHead}${tail}`;
    }
    return `<!DOCTYPE html><html><head>${base}</head><body>${trimmed}${tail}</body></html>`;
}
