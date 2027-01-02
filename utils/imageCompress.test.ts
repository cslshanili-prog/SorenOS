import { describe, it, expect } from 'vitest';
import { generatedImageToDataUrl, hasTransparentPixel, readPngHeader, sniffImageMime, worthReplacing } from './imageCompress';
import { imageFileNameFor } from './shareExport';

// 畫布那半（真的壓成 JPEG）在 node 裡跑不了，用真的瀏覽器驗過；這裡釘住「該不該壓」的判斷，
// 判錯的後果是透明圖變黑底、會動的圖變靜止，而且原檔已經沒了。

const SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const chunk = (type: string, data: number[] = []) => [
    0, 0, 0, data.length, ...[...type].map(c => c.charCodeAt(0)), ...data, 0, 0, 0, 0,
];
const png = (colorType: number, extra: number[][] = []) => new Uint8Array([
    ...SIG, ...chunk('IHDR', [0, 0, 4, 0, 0, 0, 6, 0, 8, colorType, 0, 0, 0]), ...extra.flat(), ...chunk('IDAT', [1, 2, 3]),
]);

describe('sniffImageMime', () => {
    it('照檔頭認格式，不信標籤', () => {
        expect(sniffImageMime(png(2))).toBe('image/png');
        expect(sniffImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
        expect(sniffImageMime(new TextEncoder().encode('RIFF1234WEBPVP8 '))).toBe('image/webp');
        expect(sniffImageMime(new TextEncoder().encode('GIF89a'))).toBe('image/gif');
        expect(sniffImageMime(new TextEncoder().encode('<html>'))).toBeNull();
    });
});

describe('readPngHeader', () => {
    it('讀出尺寸；純彩色、灰階檔頭就看得出不透明', () => {
        expect(readPngHeader(png(2))).toEqual({ width: 1024, height: 1536, opaque: true, animated: false });
        expect(readPngHeader(png(0))?.opaque).toBe(true);
    });
    it('帶透明通道或 tRNS 的都算可能有透明', () => {
        expect(readPngHeader(png(6))?.opaque).toBe(false);
        expect(readPngHeader(png(4))?.opaque).toBe(false);
        expect(readPngHeader(png(3, [chunk('PLTE', [0, 0, 0]), chunk('tRNS', [0])]))?.opaque).toBe(false);
        expect(readPngHeader(png(3, [chunk('PLTE', [0, 0, 0])]))?.opaque).toBe(true);
    });
    it('認得會動的 PNG，夾著別的資料塊也走得到', () => {
        expect(readPngHeader(png(2, [chunk('tEXt', [1, 2, 3, 4, 5]), chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0])]))?.animated).toBe(true);
    });
    it('不是 PNG、檔案被截斷回 null', () => {
        expect(readPngHeader(new Uint8Array([0xff, 0xd8, 0xff]))).toBeNull();
        expect(readPngHeader(new Uint8Array(SIG))).toBeNull();
    });
});

describe('該不該換掉原檔', () => {
    it('一個半透明像素都算有透明', () => {
        expect(hasTransparentPixel(new Uint8Array([0, 0, 0, 255, 9, 9, 9, 255]))).toBe(false);
        expect(hasTransparentPixel(new Uint8Array([0, 0, 0, 255, 9, 9, 9, 254]))).toBe(true);
    });
    it('沒省多少就留原檔', () => {
        expect(worthReplacing(1000, 300)).toBe(true);
        expect(worthReplacing(1000, 900)).toBe(false);
        expect(worthReplacing(1000, 0)).toBe(false);
    });
});

describe('generatedImageToDataUrl', () => {
    it('沒有畫布的環境留原圖，標錯的類型改對', async () => {
        const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
        expect(await generatedImageToDataUrl(new Blob([jpeg], { type: 'image/png' }))).toMatch(/^data:image\/jpeg;base64,/);
        expect(await generatedImageToDataUrl(new Blob([png(2)], { type: '' }))).toMatch(/^data:image\/png;base64,/);
    });
});

describe('imageFileNameFor', () => {
    it('副檔名照真的格式寫', () => {
        expect(imageFileNameFor('OOTD-1.png', 'image/jpeg')).toBe('OOTD-1.jpg');
        expect(imageFileNameFor('OOTD-1.png', 'image/png')).toBe('OOTD-1.png');
        expect(imageFileNameFor('a.JPEG', 'image/jpeg')).toBe('a.JPEG');
        expect(imageFileNameFor('備份.zip', 'application/zip')).toBe('備份.zip');
        expect(imageFileNameFor('沒標類型.png', '')).toBe('沒標類型.png');
    });
});
