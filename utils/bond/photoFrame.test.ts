import { describe, expect, it } from 'vitest';
import { DEFAULT_PHOTO_FRAME, MAX_PHOTO_ZOOM, layoutPhoto, normalizePhotoFrame, panPhoto, zoomPhoto } from './photoFrame';

const box = { w: 400, h: 600 };
const landscape = { w: 2000, h: 1000 }; // 橫的：高度剛好蓋滿，左右有多

describe('照片取景', () => {
    it('預設置中、剛好蓋滿', () => {
        const l = layoutPhoto(DEFAULT_PHOTO_FRAME, box, landscape)!;
        expect(l.height).toBe(600);
        expect(l.width).toBe(1200);
        expect(l.left).toBe(-400);
        expect(l.top).toBe(0);
        expect(l.frame).toEqual({ x: 0.5, y: 0.5, zoom: 1 });
    });

    it('拖到底就停，不露底', () => {
        const f = panPhoto(DEFAULT_PHOTO_FRAME, 10000, 300, box, landscape);
        const l = layoutPhoto(f, box, landscape)!;
        expect(l.left).toBe(0);
        expect(l.top).toBe(0); // 剛好蓋滿時上下拖不動
        expect(f.x).toBeCloseTo(200 / 1200);
        expect(f.y).toBe(0.5);
    });

    it('換一個寬度的框，中央還是同一點', () => {
        const f = panPhoto(DEFAULT_PHOTO_FRAME, 120, 0, box, landscape);
        const narrow = { w: 300, h: 600 };
        const l = layoutPhoto(f, narrow, landscape)!;
        expect((narrow.w / 2 - l.left) / l.width).toBeCloseTo(f.x);
    });

    it('放大時手指底下那一點不動', () => {
        const anchor = { x: 100, y: 200 };
        const before = layoutPhoto(DEFAULT_PHOTO_FRAME, box, landscape)!;
        const ix = (anchor.x - before.left) / before.width;
        const iy = (anchor.y - before.top) / before.height;
        const f = zoomPhoto(DEFAULT_PHOTO_FRAME, 2, anchor, box, landscape);
        const after = layoutPhoto(f, box, landscape)!;
        expect(f.zoom).toBe(2);
        expect(after.left + ix * after.width).toBeCloseTo(anchor.x);
        expect(after.top + iy * after.height).toBeCloseTo(anchor.y);
    });

    it('縮放有上下限，壞資料回預設', () => {
        expect(zoomPhoto(DEFAULT_PHOTO_FRAME, 0.3, { x: 0, y: 0 }, box, landscape).zoom).toBe(1);
        expect(zoomPhoto(DEFAULT_PHOTO_FRAME, 99, { x: 0, y: 0 }, box, landscape).zoom).toBe(MAX_PHOTO_ZOOM);
        expect(normalizePhotoFrame({ x: 'a', y: 2, zoom: -1 })).toEqual({ x: 0.5, y: 1, zoom: 1 });
        expect(layoutPhoto(DEFAULT_PHOTO_FRAME, { w: 0, h: 10 }, landscape)).toBeNull();
    });
});
