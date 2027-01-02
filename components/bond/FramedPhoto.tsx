/**
 * 照著取景（utils/bond/photoFrame.ts）把照片放進框裡；interactive 時能拖、兩指縮放、滾輪縮放。
 * 紀念日小卡和它的調整頁共用，兩邊畫出來一模一樣。
 */
import React, { useEffect, useRef, useState } from 'react';
import TokenImg from '../os/TokenImg';
import { layoutPhoto, panPhoto, zoomPhoto, type PhotoFrame, type Size } from '../../utils/bond/photoFrame';

export const FramedPhoto: React.FC<{
    url: string;
    frame: PhotoFrame;
    className?: string;
    /** 有給就能拖、縮放 */
    onFrame?: (next: PhotoFrame) => void;
    /** 照片鋪滿一整頁時帶：本機只剩縮圖就去雲端抓原圖 */
    original?: boolean;
}> = ({ url, frame, className, onFrame, original }) => {
    const boxRef = useRef<HTMLDivElement>(null);
    const [box, setBox] = useState<Size>({ w: 0, h: 0 });
    const [img, setImg] = useState<Size>({ w: 0, h: 0 });
    const frameRef = useRef(frame);
    frameRef.current = frame;
    const pointers = useRef(new Map<number, { x: number; y: number }>());
    const pinch = useRef<{ dist: number; zoom: number } | null>(null);

    useEffect(() => {
        const el = boxRef.current;
        if (!el) return;
        const measure = () => setBox({ w: el.clientWidth, h: el.clientHeight });
        measure();
        const ro = new ResizeObserver(measure);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    // 換圖時歸零；但快取裡的圖可能在這之前就載完了（load 先跑、這裡再歸零就永遠透明），所以先看元素本身
    useEffect(() => {
        const el = boxRef.current?.querySelector('img');
        setImg(el && el.complete && el.naturalWidth > 0 ? { w: el.naturalWidth, h: el.naturalHeight } : { w: 0, h: 0 });
    }, [url]);

    const layout = layoutPhoto(frame, box, img);
    const local = (e: { clientX: number; clientY: number }) => {
        const r = boxRef.current!.getBoundingClientRect();
        return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const pair = () => {
        const [a, b] = [...pointers.current.values()];
        return { dist: Math.hypot(a.x - b.x, a.y - b.y), mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
    };

    const interactive = !!onFrame;
    return (
        <div ref={boxRef} className={`relative overflow-hidden ${className || ''}`}
            style={interactive ? { touchAction: 'none', cursor: 'grab' } : undefined}
            onPointerDown={interactive ? e => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                pointers.current.set(e.pointerId, local(e));
                if (pointers.current.size === 2) pinch.current = { dist: pair().dist, zoom: frameRef.current.zoom };
            } : undefined}
            onPointerMove={interactive ? e => {
                const prev = pointers.current.get(e.pointerId);
                if (!prev) return;
                const p = local(e);
                if (pointers.current.size === 1) {
                    pointers.current.set(e.pointerId, p);
                    onFrame!(panPhoto(frameRef.current, p.x - prev.x, p.y - prev.y, box, img));
                    return;
                }
                const before = pair();
                pointers.current.set(e.pointerId, p);
                const now = pair();
                let next = frameRef.current;
                if (pinch.current && pinch.current.dist > 0) next = zoomPhoto(next, pinch.current.zoom * (now.dist / pinch.current.dist), now.mid, box, img);
                next = panPhoto(next, now.mid.x - before.mid.x, now.mid.y - before.mid.y, box, img);
                onFrame!(next);
            } : undefined}
            onPointerUp={interactive ? e => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2) pinch.current = null; } : undefined}
            onPointerCancel={interactive ? e => { pointers.current.delete(e.pointerId); if (pointers.current.size < 2) pinch.current = null; } : undefined}
            onWheel={interactive ? e => { onFrame!(zoomPhoto(frameRef.current, frameRef.current.zoom * Math.exp(-e.deltaY / 400), local(e), box, img)); } : undefined}>
            <TokenImg original={original} value={url} alt="" draggable={false}
                onLoad={e => { const t = e.currentTarget; setImg({ w: t.naturalWidth, h: t.naturalHeight }); }}
                className="absolute max-w-none select-none pointer-events-none"
                style={layout
                    ? { width: layout.width, height: layout.height, left: layout.left, top: layout.top }
                    : { inset: 0, width: '100%', height: '100%', objectFit: 'cover', opacity: img.w ? 1 : 0 }} />
        </div>
    );
};
