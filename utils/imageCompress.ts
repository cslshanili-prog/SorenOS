// 把「其實是照片的 PNG」壓成高畫質 JPEG（plans/image-cloud-storage.md 第 1 步）。
//
// 生圖 API 回來的多半是原檔 PNG，一張 2～3 MB；換成同尺寸的高畫質 JPEG 大約剩四分之一以下，
// 手機上看不出差別。兩個地方用：
//   · 新生成的圖：utils/imageGeneration.ts 的 parseImageResponse 拿到就壓（唯一入口）；
//   · 以前存的圖：設置的「壓縮舊圖片」，用戶自己按才跑（utils/imageRecompress.ts）。
//
// 規矩：尺寸不變；有透明的不動（壓成 JPEG 透明會變黑底）；壓完沒有明顯變小就留原檔；
// 任何一步出錯一律留原檔，絕不能因為壓縮把圖弄丟。

import { blobToDataUrl } from '@rei-standard/blob-store';

/** JPEG 畫質。0.92 是「放大看也很難分辨」那一段，再高檔案長得快、眼睛看不出來。 */
export const COMPRESS_JPEG_QUALITY = 0.92;
/** 壓完要小於原來的這個比例才換：省不到一成五的不值得多失真一次。 */
export const COMPRESS_KEEP_RATIO = 0.85;
/** iOS 的畫布上限約 1677 萬像素，超過會畫出空白，這種大圖留原檔。 */
export const COMPRESS_MAX_PIXELS = 16_000_000;
/** 掃透明一次讀幾行：整張一起讀，一張 2048×2048 要多佔 16 MB 記憶體。 */
const ALPHA_SCAN_ROWS = 256;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** 看檔頭認圖片格式；認不出來回 null。中轉站回的 b64 不一定真的是 PNG，標錯類型存檔會存成錯的副檔名。 */
export function sniffImageMime(bytes: Uint8Array): string | null {
    const starts = (sig: number[], at = 0) => sig.every((b, i) => bytes[at + i] === b);
    if (starts(PNG_SIGNATURE)) return 'image/png';
    if (starts([0xff, 0xd8, 0xff])) return 'image/jpeg';
    if (starts([0x47, 0x49, 0x46, 0x38])) return 'image/gif';
    if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return 'image/webp';
    return null;
}

export interface PngHeader {
    width: number;
    height: number;
    /** 檔頭就看得出「不可能有透明」。false 表示可能有，要實際看像素 */
    opaque: boolean;
    /** 會動的 PNG（APNG）：壓成 JPEG 只剩第一格，不能動 */
    animated: boolean;
}

/** 讀 PNG 檔頭（到第一塊圖像資料為止）；不是 PNG 或讀不懂回 null。 */
export function readPngHeader(bytes: Uint8Array): PngHeader | null {
    if (sniffImageMime(bytes) !== 'image/png' || bytes.length < 33) return null;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16);
    const height = view.getUint32(20);
    const colorType = bytes[25];
    // 4＝灰階＋透明、6＝彩色＋透明；其他三種只有帶 tRNS 才有透明
    let opaque = colorType !== 4 && colorType !== 6;
    let animated = false;
    for (let at = 8; at + 8 <= bytes.length;) {
        const length = view.getUint32(at);
        const type = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
        if (type === 'IDAT' || type === 'IEND') break;
        if (type === 'tRNS') opaque = false;
        if (type === 'acTL') animated = true;
        at += 12 + length;
    }
    return { width, height, opaque, animated };
}

/** 一串 RGBA 像素裡有沒有透明（含半透明）。 */
export function hasTransparentPixel(rgba: Uint8ClampedArray | Uint8Array): boolean {
    for (let i = 3; i < rgba.length; i += 4) if (rgba[i] !== 255) return true;
    return false;
}

/** 壓出來的值不值得換掉原檔。 */
export function worthReplacing(before: number, after: number): boolean {
    return after > 0 && after < before * COMPRESS_KEEP_RATIO;
}

const canUseCanvas = (): boolean => typeof document !== 'undefined' && typeof Image !== 'undefined'
    && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';

function loadImage(url: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('圖片加載失敗'));
        img.src = url;
    });
}

/**
 * 不透明的 PNG 壓成同尺寸的高畫質 JPEG；不該壓（不是 PNG、有透明、會動、太大、沒省多少）或
 * 壓不了（沒有畫布、讀不出來）都回 null，調用方留原檔。
 */
export async function compressOpaquePng(blob: Blob): Promise<Blob | null> {
    if (!canUseCanvas()) return null;
    let url = '';
    let canvas: HTMLCanvasElement | null = null;
    try {
        const header = readPngHeader(new Uint8Array(await blob.arrayBuffer()));
        if (!header || header.animated) return null;
        const { width, height } = header;
        if (!width || !height || width * height > COMPRESS_MAX_PIXELS) return null;

        url = URL.createObjectURL(blob);
        const img = await loadImage(url);
        // 對不上代表瀏覽器照拍攝方向轉過了，照檔頭的尺寸畫會變形
        if (img.naturalWidth !== width || img.naturalHeight !== height) return null;
        canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d', { willReadFrequently: !header.opaque });
        if (!ctx) return null;
        ctx.drawImage(img, 0, 0, width, height);
        if (!header.opaque) {
            for (let y = 0; y < height; y += ALPHA_SCAN_ROWS) {
                const rows = Math.min(ALPHA_SCAN_ROWS, height - y);
                if (hasTransparentPixel(ctx.getImageData(0, y, width, rows).data)) return null;
            }
        }
        const target = canvas;
        const out = await new Promise<Blob | null>(resolve => target.toBlob(resolve, 'image/jpeg', COMPRESS_JPEG_QUALITY));
        // 瀏覽器不認這個格式時會默默吐回 PNG，看類型才算數
        if (!out || out.type !== 'image/jpeg') return null;
        return worthReplacing(blob.size, out.size) ? out : null;
    } catch (e) {
        console.warn('[ImageCompress] 這張沒壓成，留原檔:', e);
        return null;
    } finally {
        if (url) URL.revokeObjectURL(url);
        // iOS 的畫布記憶體要把尺寸歸零才會馬上還
        if (canvas) { canvas.width = 0; canvas.height = 0; }
    }
}

/** 剛生成的圖（Blob）→ 壓過的 data URL；順手把標錯的類型改對。壓不了就是原圖。 */
export async function generatedImageToDataUrl(blob: Blob): Promise<string> {
    const mime = sniffImageMime(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
    const typed = mime && mime !== blob.type ? new Blob([blob], { type: mime }) : blob;
    const small = mime === 'image/png' ? await compressOpaquePng(typed) : null;
    return blobToDataUrl(small || typed);
}
