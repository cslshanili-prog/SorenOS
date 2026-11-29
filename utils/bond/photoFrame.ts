/**
 * 照片的取景（紀念日小卡的照片，2026-11-29）：存「照片上哪一點放在框的正中央」＋放大倍數，
 * 跟螢幕寬窄無關——換手機看，同一點還是在正中間；邊緣永遠被照片蓋滿，不露底。
 * 純邏輯，畫面那半在 components/bond/FramedPhoto.tsx。
 */

export interface PhotoFrame {
    /** 照片上放在框中央的那一點（0～1，照片寬度的比例） */
    x: number;
    /** 同上，照片高度的比例 */
    y: number;
    /** 1＝剛好蓋滿框；最大 MAX_PHOTO_ZOOM */
    zoom: number;
}

export interface Size { w: number; h: number }

export const DEFAULT_PHOTO_FRAME: PhotoFrame = { x: 0.5, y: 0.5, zoom: 1 };
export const MAX_PHOTO_ZOOM = 4;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const finite = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);

/** 存著的值讀進來先過一遍（壞掉的欄位回預設） */
export function normalizePhotoFrame(raw: unknown): PhotoFrame {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<PhotoFrame>;
    return {
        x: clamp(finite(r.x, 0.5), 0, 1),
        y: clamp(finite(r.y, 0.5), 0, 1),
        zoom: clamp(finite(r.zoom, 1), 1, MAX_PHOTO_ZOOM),
    };
}

export interface PhotoLayout {
    width: number;
    height: number;
    left: number;
    top: number;
    /** 夾過邊界之後真正的取景（拖到底就停在那） */
    frame: PhotoFrame;
}

/** 照片在框裡的大小與位置（px）；框或照片還沒有大小時回 null */
export function layoutPhoto(frame: PhotoFrame, box: Size, img: Size): PhotoLayout | null {
    if (!(box.w > 0 && box.h > 0 && img.w > 0 && img.h > 0)) return null;
    const f = normalizePhotoFrame(frame);
    const scale = Math.max(box.w / img.w, box.h / img.h) * f.zoom;
    const width = img.w * scale;
    const height = img.h * scale;
    const left = clamp(box.w / 2 - f.x * width, box.w - width, 0);
    const top = clamp(box.h / 2 - f.y * height, box.h - height, 0);
    return { width, height, left, top, frame: { x: (box.w / 2 - left) / width, y: (box.h / 2 - top) / height, zoom: f.zoom } };
}

/** 手指拖了 dx、dy（px）：照片跟著手走 */
export function panPhoto(frame: PhotoFrame, dx: number, dy: number, box: Size, img: Size): PhotoFrame {
    const l = layoutPhoto(frame, box, img);
    if (!l) return frame;
    return layoutPhoto({ x: l.frame.x - dx / l.width, y: l.frame.y - dy / l.height, zoom: l.frame.zoom }, box, img)!.frame;
}

/** 換成 nextZoom，anchor（框內座標，px；兩指的中點或滑鼠位置）底下那一點不動 */
export function zoomPhoto(frame: PhotoFrame, nextZoom: number, anchor: { x: number; y: number }, box: Size, img: Size): PhotoFrame {
    const l = layoutPhoto(frame, box, img);
    if (!l) return frame;
    const zoom = clamp(nextZoom, 1, MAX_PHOTO_ZOOM);
    const ix = (anchor.x - l.left) / l.width;
    const iy = (anchor.y - l.top) / l.height;
    const ratio = zoom / l.frame.zoom;
    const width = l.width * ratio;
    const height = l.height * ratio;
    const left = anchor.x - ix * width;
    const top = anchor.y - iy * height;
    return layoutPhoto({ x: (box.w / 2 - left) / width, y: (box.h / 2 - top) / height, zoom }, box, img)!.frame;
}
