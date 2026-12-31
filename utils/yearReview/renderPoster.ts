/**
 * 年度海報存成圖：照海報 SVG 的原尺寸（1080×1620）畫，再把合影的手辦疊上去（照上游）。
 * Soren 的手辦是靜態圖，直接畫畫面上那張；網址的圖沒帶 CORS 時另外用 crossOrigin 讀一次，讀不到就不畫那位，不讓整張海報失敗。
 */
import type { YearPhoto } from './photo';

async function drawBlob(ctx: CanvasRenderingContext2D, blob: Blob, x: number, y: number, w: number, h: number) {
    const url = URL.createObjectURL(blob);
    try {
        const image = new Image();
        image.src = url;
        await image.decode();
        ctx.drawImage(image, x, y, w, h);
    } finally {
        URL.revokeObjectURL(url);
    }
}

/** 畫面上那張能不能直接畫進畫布：同源、blob:、data: 都可以，別的網域要另外帶 CORS 讀 */
export function drawableAsIs(src: string, origin: string): boolean {
    if (!src) return false;
    if (/^(blob|data):/i.test(src)) return true;
    try { return new URL(src, origin).origin === origin; } catch { return false; }
}

async function portraitSource(img: HTMLImageElement): Promise<CanvasImageSource | null> {
    const src = img.currentSrc || img.src;
    if (drawableAsIs(src, location.origin)) return img;
    try {
        const copy = new Image();
        copy.crossOrigin = 'anonymous';
        copy.src = src;
        await copy.decode();
        return copy;
    } catch {
        return null;
    }
}

export async function renderYearPoster(poster: HTMLElement, photo: YearPhoto): Promise<HTMLCanvasElement> {
    const svg = poster.querySelector<SVGSVGElement>(':scope > svg')?.cloneNode(true) as SVGSVGElement | undefined;
    if (!svg || !poster.offsetWidth) throw Error('missing poster');
    svg.removeAttribute('style');
    svg.removeAttribute('xmlns'); // XMLSerializer 會自己寫上 SVG 命名空間
    const canvas = document.createElement('canvas');
    canvas.width = svg.width.baseVal.value;
    canvas.height = svg.height.baseVal.value;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw Error('canvas unavailable');
    const xml = new XMLSerializer().serializeToString(svg);
    await drawBlob(ctx, new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }), 0, 0, canvas.width, canvas.height);

    const scene = poster.querySelector<HTMLElement>('.yr-scene');
    if (scene && (photo.user || photo.char)) {
        const scale = canvas.width / poster.offsetWidth;
        ctx.scale(scale, scale);
        ctx.translate(scene.offsetLeft, scene.offsetTop);
        // 用排版時的位置，不用動畫那一幀歪著的外框
        const figures = Array.from(scene.querySelectorAll<HTMLElement>('.yr-figure'));
        for (const figure of figures) {
            const { offsetLeft: x, offsetTop: y, offsetWidth: w, offsetHeight: h } = figure;
            ctx.beginPath();
            ctx.ellipse(x + w / 2, y + h * .95, w * .3, h * .04, 0, 0, Math.PI * 2);
            ctx.fillStyle = '#b3c8bf73';
            ctx.fill();
        }
        for (const figure of figures) {
            const img = figure.querySelector('img');
            if (!img?.naturalWidth || !img.offsetWidth) continue;
            const source = await portraitSource(img);
            if (!source) { console.warn('[YearReview] 海報上有一位的手辦讀不到，這張先不畫'); continue; }
            ctx.drawImage(source, figure.offsetLeft + img.offsetLeft, figure.offsetTop + img.offsetTop, img.offsetWidth, img.offsetHeight);
        }
    }
    return canvas;
}
