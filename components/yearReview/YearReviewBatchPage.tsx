/**
 * 「按板塊保存」：最後一頁的集中保存入口（照上游）。報告在這一頁底下一頁頁翻過去，每頁走跟「分享這一頁」同一套截圖，
 * 出來的就是要存的原圖，這裡看到的是它的小圖。
 */
import React, { useEffect, useRef, useState } from 'react';
import { trackEvent } from '../../utils/analytics';
import { shareOrDownloadImages } from '../../utils/shareExport';
import { YEAR_REVIEW_PAGE_NAMES, type YearReviewPageId, type YearReviewPageText } from '../../utils/yearReview/copy';
import { YEAR_REVIEW_YEAR } from '../../utils/yearReview/opening';
import type { YearPhoto } from '../../utils/yearReview/photo';
import { canvasBlob, makePageImage } from './capturePage';
import { BackChevron, YR_HEADER_TOP } from './YearPhotoEditor';
import { yearImageName, YearSwitch } from './YearReviewSharePage';
import { useYearBack } from './yearBack';

/** 小圖的寬。原圖一張一千多像素寬，二十幾張一起解碼很吃記憶體 */
const THUMB_WIDTH = 420;

const pageName = (id: YearReviewPageId) => (id === 'summary' ? '年度海報' : YEAR_REVIEW_PAGE_NAMES[id]);

interface PageImage { blob: Blob; thumb: string }

/** 等新的一頁排好版：雪景要先量出內容上方留了多少白，才知道景物往不往下沉 */
const settled = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50))));

async function pageImage(canvas: HTMLCanvasElement): Promise<PageImage> {
    const blob = await canvasBlob(canvas);
    const small = document.createElement('canvas');
    small.width = THUMB_WIDTH;
    small.height = Math.round(canvas.height * THUMB_WIDTH / canvas.width);
    small.getContext('2d')!.drawImage(canvas, 0, 0, small.width, small.height);
    const thumb = URL.createObjectURL(await canvasBlob(small, 'image/jpeg'));
    // iOS 上畫布的總記憶體有上限，用完馬上放掉
    canvas.width = canvas.height = 0;
    return { blob, thumb };
}

export default function YearReviewBatchPage({ pages, photo, showPage, captureTarget, onClose }: {
    pages: YearReviewPageText[];
    photo: YearPhoto;
    /** 讓報告翻到第幾頁；open 是露不露具體內容，withReply 是帶不帶評論 */
    showPage: (index: number, open: boolean, withReply: boolean) => void;
    captureTarget: () => HTMLElement | null;
    onClose: () => void;
}) {
    useYearBack(() => { onClose(); return true; });
    const [images, setImages] = useState<Partial<Record<YearReviewPageId, PageImage | 'failed'>>>({});
    const [picked, setPicked] = useState<ReadonlySet<YearReviewPageId>>(new Set());
    const [open, setOpen] = useState(false);
    const [withReply, setWithReply] = useState(true);
    const [attempt, setAttempt] = useState(0);
    const [saving, setSaving] = useState(false);
    const [status, setStatus] = useState('');
    const made = useRef(images);
    made.current = images;
    // 有評論的頁在打開時記下：關掉「帶上評論」之後頁上就沒有評論了，開關還是要留著
    const replyIds = useRef(new Set(pages.filter(page => page.reply).map(page => page.id))).current;

    useEffect(() => () => {
        for (const image of Object.values(made.current)) if (image && image !== 'failed') URL.revokeObjectURL(image.thumb);
    }, []);

    useEffect(() => {
        let live = true;
        void (async () => {
            // showPage 會馬上重畫，不能在 effect 裡當場叫
            await null;
            for (const [index, page] of pages.entries()) {
                if (!live) return;
                const done = made.current[page.id];
                if (done && done !== 'failed') continue;
                let image: PageImage | 'failed' = 'failed';
                try {
                    showPage(index, open, withReply);
                    await settled();
                    const target = live && captureTarget();
                    const canvas = target && await makePageImage(target, photo, () => live);
                    if (canvas) image = await pageImage(canvas);
                } catch (error) {
                    console.warn('[YearReview] 年度報告有一頁沒能生成圖片', error);
                }
                if (!live) { if (image !== 'failed') URL.revokeObjectURL(image.thumb); return; }
                setImages(current => ({ ...current, [page.id]: image }));
            }
        })();
        return () => { live = false; };
        // 報告、合影、徽章在這頁開著時不會變，只有開關和重試要接著生成
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, withReply, attempt]);

    /** 開關只影響其中幾頁：丟掉這幾頁的圖重新生成 */
    function redo(affected: (page: YearReviewPageText) => boolean) {
        const kept = { ...images };
        for (const page of pages) {
            const { id } = page;
            const image = affected(page) && kept[id];
            if (!image) continue;
            if (image !== 'failed') URL.revokeObjectURL(image.thumb);
            delete kept[id];
        }
        made.current = kept;
        setImages(kept);
        setStatus('');
    }

    function toggle(id: YearReviewPageId) {
        if (images[id] === 'failed') { setAttempt(n => n + 1); setImages(({ [id]: _failed, ...rest }) => rest); return; }
        setPicked(current => { const next = new Set(current); if (!next.delete(id)) next.add(id); return next; });
        setStatus('');
    }

    const chosen = pages.flatMap((page, index) => (picked.has(page.id) ? [{ page, index, image: images[page.id] }] : []));
    const waiting = chosen.some(({ image }) => !image || image === 'failed');
    const ready = pages.filter(page => images[page.id]).length;
    const all = picked.size === pages.length;

    async function save() {
        // 分享要緊跟著這一下點擊，圖都是先生成好的
        const files = chosen.flatMap(({ page, index, image }) => (image && image !== 'failed'
            ? [new File([image.blob], yearImageName(page.id, index), { type: 'image/png' })] : []));
        setSaving(true); setStatus('');
        try {
            const result = await shareOrDownloadImages(files, `Soren ${YEAR_REVIEW_YEAR} 年度報告`);
            trackEvent('分享年度报告', { 方式: '按板块保存', 结果: result === 'shared' ? '分享' : result === 'downloaded' ? '下载' : '取消' });
            setStatus(result === 'downloaded' ? '圖片已經下載了。' : result === 'shared' ? '分享好了。' : '');
        } catch (error) {
            console.error('[YearReview] 按板塊保存失敗', error);
            trackEvent('分享年度报告', { 方式: '按板块保存', 结果: '失败' });
            setStatus('沒能儲存，可以再試一次。');
        } finally {
            setSaving(false);
        }
    }

    return <div data-html2canvas-ignore="true" role="dialog" aria-modal="true" aria-labelledby="year-review-batch-title"
        className="absolute inset-0 z-50 flex flex-col bg-[#f5f6f4]">
        <header className="flex shrink-0 items-center gap-1 px-4 pb-2 text-slate-700" style={{ paddingTop: YR_HEADER_TOP }}>
            <BackChevron onClick={onClose} label="返回" />
            <h2 id="year-review-batch-title" className="m-0 flex-1 text-lg font-bold text-slate-800">按板塊保存</h2>
            <button type="button" onClick={() => { setPicked(all ? new Set() : new Set(pages.map(page => page.id))); setStatus(''); }}
                className="min-h-[44px] px-1 text-sm font-semibold text-[#4d5744]">{all ? '全部取消' : '全選'}</button>
        </header>
        <div className="min-h-0 flex-1 no-scrollbar overflow-y-auto overscroll-contain px-5 pb-4">
            <div className="grid grid-cols-2 gap-3">
                {pages.map(({ id }) => {
                    const image = images[id];
                    return <button key={id} type="button" role="checkbox" aria-checked={picked.has(id)} onClick={() => toggle(id)}
                        className={`flex min-w-0 flex-col gap-2 rounded-[20px] border-2 bg-[#fffefe] p-2 ${picked.has(id) ? 'border-[#66735a]' : 'border-transparent'}`}>
                        <span className="flex w-full items-center justify-center overflow-hidden rounded-xl bg-[#e8ebe4] text-xs text-slate-500" style={{ aspectRatio: '9 / 16' }}>
                            {image === 'failed' ? '沒能生成，點一下重試' : image ? <img src={image.thumb} alt="" className="h-full w-full object-contain" /> : '生成中…'}
                        </span>
                        <span className="flex w-full items-center gap-2 px-1 pb-0.5">
                            <span aria-hidden="true" className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] border-2 ${picked.has(id) ? 'border-[#66735a] bg-[#66735a]' : 'border-slate-300'}`}>
                                {picked.has(id) && <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                            </span>
                            <span className="min-w-0 truncate text-[13px] font-semibold text-slate-700">{pageName(id)}</span>
                        </span>
                    </button>;
                })}
            </div>
        </div>
        <footer className="flex shrink-0 flex-col gap-3 border-t border-slate-200 bg-[#fffefe] px-5 pt-3" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 16px)' }}>
            {pages.some(page => page.secret) && <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-semibold text-slate-700">露出具體內容</span>
                <YearSwitch checked={open} onChange={next => { redo(page => page.secret); setOpen(next); }} label="露出具體內容" />
            </div>}
            {replyIds.size > 0 && <div className="flex items-center justify-between gap-3">
                <span className="text-[15px] font-semibold text-slate-700">帶上評論</span>
                <YearSwitch checked={withReply} onChange={next => { redo(page => replyIds.has(page.id)); setWithReply(next); }} label="帶上評論" />
            </div>}
            {status && <p role="status" className="m-0 text-center text-xs text-slate-500">{status}</p>}
            <button type="button" disabled={!chosen.length || waiting || saving} onClick={() => void save()}
                className="h-[52px] rounded-[18px] bg-[#66735a] text-base font-bold text-white disabled:opacity-50">
                {saving ? '處理中…' : !chosen.length ? (ready < pages.length ? `正在生成 ${ready} / ${pages.length}` : '選好要存的') : waiting ? `正在生成 ${ready} / ${pages.length}` : `儲存 ${chosen.length} 張`}
            </button>
        </footer>
    </div>;
}
