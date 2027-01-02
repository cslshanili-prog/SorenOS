// 釋放本機空間時留在手機上的縮圖。

import { readPngHeader, sniffImageMime } from '../imageCompress';

/** 縮圖的長邊。聊天氣泡、相簿格子、朋友圈都看不出差別，點開大圖才抓原圖。 */
export const THUMB_LONG_EDGE = 960;
const THUMB_QUALITY = 0.82;
/** 縮完要小於原圖的這個比例才換，省不多的留原圖 */
const THUMB_KEEP_RATIO = 0.7;
/** 小於這個大小的不換：省不了多少，離線還看不到原圖 */
export const FREE_MIN_BYTES = 150 * 1024;

/** 會動的 WebP 縮了只剩第一格：看檔頭的 VP8X 動畫旗標。 */
const isAnimatedWebp = (b: Uint8Array): boolean => b.length > 20
    && String.fromCharCode(b[12], b[13], b[14], b[15]) === 'VP8X' && (b[20] & 0x02) !== 0;

/** 這張能不能換成縮圖：只動照片格式，會動的不動。 */
export function canThumbnail(bytes: Uint8Array): boolean {
    const mime = sniffImageMime(bytes);
    if (mime === 'image/jpeg') return true;
    if (mime === 'image/webp') return !isAnimatedWebp(bytes);
    if (mime === 'image/png') { const h = readPngHeader(bytes); return !!h && !h.animated; }
    return false;
}

/** 做一張縮圖；做不出來、或省不了多少回 null（留原圖）。 */
export async function makeThumbnail(blob: Blob): Promise<Blob | null> {
    if (typeof document === 'undefined' || typeof Image === 'undefined') return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    if (!canThumbnail(bytes)) return null;
    const png = readPngHeader(bytes);
    const url = URL.createObjectURL(blob);
    const canvas = document.createElement('canvas');
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('圖片讀不出來'));
            el.src = url;
        });
        const { naturalWidth: w, naturalHeight: h } = img;
        if (!w || !h) return null;
        const scale = Math.min(1, THUMB_LONG_EDGE / Math.max(w, h));
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) return null;
        // 可能有透明的（PNG 檔頭看不出不透明、WebP 一律）先看縮完的像素，有透明就存 PNG
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        let type = 'image/jpeg';
        if (png ? !png.opaque : sniffImageMime(bytes) === 'image/webp') {
            const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
            for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) { type = 'image/png'; break; }
        }
        const out = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, THUMB_QUALITY));
        if (!out || out.type !== type || out.size <= 0) return null;
        return out.size < blob.size * THUMB_KEEP_RATIO ? out : null;
    } finally {
        URL.revokeObjectURL(url);
        canvas.width = 0; canvas.height = 0;
    }
}
