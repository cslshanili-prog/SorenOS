/**
 * 把報告的一頁變成圖：分享這一頁和「按板塊保存」共用（照上游）。最後一頁的海報走 utils/yearReview/renderPoster.ts
 * 照 SVG 原尺寸畫（1080×1620），其他頁用 html2canvas 截。
 */
import type { YearPhoto } from '../../utils/yearReview/photo';
import { renderYearPoster } from '../../utils/yearReview/renderPoster';

async function capturePage(target: HTMLElement) {
    const { default: capture } = await import('html2canvas');
    // html2canvas 量基線時往 body 最後插一個帶 img 的探針；全域樣式把 img 設成 block 後量出來偏大，
    // 字整排畫低、字越大低越多，大字會壓到下一行。截圖期間把探針裡的 img 改回行內。
    const baselineFix = document.createElement('style');
    baselineFix.textContent = 'body > div:last-child img { display: inline-block !important; }';
    document.head.appendChild(baselineFix);
    // 整頁雪景鋪在截圖範圍外面，截圖時搬進複製出來的節點，上下各讓出原本多鋪的那一段，存下來跟畫面上看到的對得上
    const backdrop = target.closest('.yr-snowy')?.querySelector<HTMLElement>(':scope > .yr-backdrop');
    const view = target.parentElement?.getBoundingClientRect();
    const around = backdrop?.getBoundingClientRect();
    return capture(target, {
        backgroundColor: backdrop ? getComputedStyle(backdrop.parentElement!).backgroundColor : '#f5f6f4', logging: false, useCORS: true, scale: 3,
        // 複製出來的節點會把翻頁的淡入動畫從頭再放一次，截到半透明的樣子
        onclone: (doc, element) => {
            const still = doc.createElement('style');
            still.textContent = '.yr-snowy *, .yr-snowy *::before { animation: none !important; transition: none !important; }';
            doc.head.appendChild(still);
            // SVG 單獨畫成一張圖，用的是截圖那一刻寫進去的行內樣式，動畫走到一半的虛線和透明度要改回來
            element.querySelectorAll<SVGElement>('.yr-axon').forEach(node => { node.style.strokeDasharray = 'none'; });
            element.querySelectorAll<SVGElement>('.yr-lamp').forEach(node => { node.style.opacity = '1'; });
            element.querySelector('.yr-snow')?.remove();
            element.querySelector('.yr-signal')?.remove();
            const scenery = doc.querySelector<HTMLElement>('.yr-snowy > .yr-backdrop');
            if (!scenery || !view || !around) return;
            scenery.querySelector('.yr-flight')?.remove();
            scenery.querySelector<SVGElement>('.yr-parked')?.style.setProperty('opacity', '1');
            scenery.style.top = `${around.top - view.top}px`;
            scenery.style.bottom = `${view.bottom - around.bottom}px`;
            Object.assign(element.style, { position: 'relative', zIndex: '0' });
            element.prepend(scenery);
        },
    }).finally(() => baselineFix.remove());
}

/** 等圖（手辦、頭像）都解碼好再截。live 變成 false（頁面關了）就不截了，回 null。 */
export async function makePageImage(target: HTMLElement, photo: YearPhoto, live: () => boolean): Promise<HTMLCanvasElement | null> {
    // 頭像這類圖片沒解碼完就截會截出空白；壞圖不攔著，照缺圖截
    await Promise.all(Array.from(target.querySelectorAll('img'), img => img.decode().catch(() => undefined)));
    if (!live()) return null;
    return target.matches('.yr-poster') ? renderYearPoster(target, photo) : capturePage(target);
}

export async function canvasBlob(canvas: HTMLCanvasElement, type = 'image/png'): Promise<Blob> {
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, .85));
    if (!blob) throw new Error('empty image');
    return blob;
}
