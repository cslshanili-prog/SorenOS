/**
 * 年度報告「分享這一頁」：存成圖、複製文字、發給某位角色（照上游；Soren 不用半窗，整頁蓋上去）。
 * 存圖照上游的做法：先等圖片解碼、生成好 Blob，再讓你按「儲存」，系統分享才拿得到這一次點擊。
 * 從最後一頁進來的「發送整份報告」也是這一頁，只是內容換成全部頁。
 */
import React, { useEffect, useRef, useState } from 'react';
import { useOS } from '../../context/OSContext';
import { trackEvent } from '../../utils/analytics';
import { shareBlobOnTap } from '../../utils/shareExport';
import { YEAR_REVIEW_PAGE_NAMES, type YearReviewPageText } from '../../utils/yearReview/copy';
import { YEAR_REVIEW_YEAR } from '../../utils/yearReview/opening';
import { sendYearReviewCard, type YearReviewChatCard } from '../../utils/yearReview/chatCard';
import type { YearPhoto } from '../../utils/yearReview/photo';
import { canvasBlob, makePageImage } from './capturePage';
import { BackChevron, YR_HEADER_TOP } from './YearPhotoEditor';
import YearReviewAvatar from './YearReviewAvatar';
import { useYearBack } from './yearBack';

export interface ShareTarget { id: string; name: string; avatar?: string }

/** 發給 TA 那一排先露出幾位，其他的點「全部」展開 */
const PREVIEW_TARGETS = 3;

export function YearSwitch({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
    return <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
        className={`relative shrink-0 rounded-full transition-colors ${checked ? 'bg-[#66735a]' : 'bg-slate-300'}`} style={{ width: 46, height: 28 }}>
        <span className="absolute rounded-full bg-white shadow transition-transform"
            style={{ top: 3, left: 3, width: 22, height: 22, transform: checked ? 'translateX(18px)' : 'none' }} />
    </button>;
}

export const yearImageName = (page: YearReviewPageText['id'], index?: number) => page === 'summary'
    ? `Soren${YEAR_REVIEW_YEAR}年度海報.png`
    : `Soren${YEAR_REVIEW_YEAR}年度報告-${index !== undefined ? String(index + 1).padStart(2, '0') + '-' : ''}${YEAR_REVIEW_PAGE_NAMES[page]}.png`;

export default function YearReviewSharePage({ page, open, onOpenChange, photo, captureTarget, startWithImage, targets, card, reply, bundle, onClose }: {
    page: YearReviewPageText;
    /** 分享出去的露不露具體內容；每次打開都從不露開始 */
    open: boolean;
    onOpenChange: (open: boolean) => void;
    photo: YearPhoto;
    /** 要截成圖的那一塊（不含進度條和按鈕） */
    captureTarget: () => HTMLElement | null;
    /** 最後一頁的「導出年度海報」直接進存圖這一步 */
    startWithImage: boolean;
    targets: ShareTarget[];
    /** 寫過評論時，分享出去帶不帶 */
    reply: { on: boolean; onChange: (on: boolean) => void } | null;
    /** 發給角色的卡片：這一頁，或整份 */
    card: YearReviewChatCard;
    /** 從最後一頁進來發送整份報告 */
    bundle: { secret: boolean; text: string } | null;
    onClose: () => void;
}) {
    const { addToast } = useOS();
    const text = bundle ? bundle.text : page.plainText;
    const secret = bundle ? bundle.secret : page.secret;
    const poster = page.id === 'summary';
    const [mode, setMode] = useState<'menu' | 'image'>(startWithImage ? 'image' : 'menu');
    const [image, setImage] = useState<{ blob: Blob; url: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const [showAll, setShowAll] = useState(false);
    const [sendingId, setSendingId] = useState<string | null>(null);
    const live = useRef(true);
    const working = useRef(false);

    // 存圖那一步按返回回到選單；直接進存圖的（海報）就關掉
    useYearBack(() => {
        if (mode === 'image' && !startWithImage) setMode('menu');
        else onClose();
        return true;
    });

    useEffect(() => {
        live.current = true;
        return () => { live.current = false; };
    }, []);
    useEffect(() => () => { if (image) URL.revokeObjectURL(image.url); }, [image]);

    async function makeImage() {
        const target = captureTarget();
        if (working.current) return;
        working.current = true; setBusy(true); setStatus('');
        try {
            if (!target) throw Error('missing capture target');
            const canvas = await makePageImage(target, photo, () => live.current);
            if (!canvas) return;
            const blob = await canvasBlob(canvas);
            if (live.current) setImage({ blob, url: URL.createObjectURL(blob) });
        } catch (error) {
            console.error('[YearReview] 分享圖沒能生成', error);
            if (live.current) setStatus('圖片沒能生成，可以再試一次，或直接截圖。');
            trackEvent('分享年度报告', { 方式: '保存图片', 结果: '失败' });
        } finally {
            working.current = false;
            if (live.current) setBusy(false);
        }
    }

    useEffect(() => {
        if (mode === 'image' && !image) void makeImage();
        // 只在進到存圖這一步時生成一次
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode]);

    async function saveImage() {
        if (!image || working.current) return;
        working.current = true; setBusy(true); setStatus('');
        try {
            const result = await shareBlobOnTap(image.blob, yearImageName(page.id), `Soren ${YEAR_REVIEW_YEAR} 年度報告`);
            trackEvent('分享年度报告', { 方式: '保存图片', 结果: result === 'shared' ? '分享' : result === 'downloaded' ? '下载' : '取消' });
            if (live.current) setStatus(result === 'downloaded' ? '圖片已經下載了。' : result === 'shared' ? '分享好了。' : '');
        } catch (error) {
            console.error('[YearReview] 分享圖沒能儲存', error);
            trackEvent('分享年度报告', { 方式: '保存图片', 结果: '失败' });
            if (live.current) setStatus('沒能儲存，可以再試一次。');
        } finally {
            working.current = false;
            if (live.current) setBusy(false);
        }
    }

    async function copyText() {
        try {
            await navigator.clipboard.writeText(text);
            trackEvent('分享年度报告', { 方式: '复制文字', 结果: '复制' });
            addToast(bundle ? '已複製整份報告的文字' : '已複製這一頁的文字', 'success');
            onClose();
        } catch (error) {
            console.warn('[YearReview] 複製年度報告的文字失敗', error);
            addToast('沒能複製，可以換個方式分享', 'error');
        }
    }

    async function sendTo(target: ShareTarget) {
        if (sendingId) return;
        setSendingId(target.id);
        try {
            // 只寫成你傳的一則訊息，不觸發回覆、不跳去聊天
            await sendYearReviewCard(target.id, card);
            trackEvent('分享年度报告', { 方式: bundle ? '发送整份报告' : '发给角色', 结果: '发送' });
            addToast(`傳到和 ${target.name} 的聊天裡了`, 'success');
            onClose();
        } catch (error) {
            console.error('[YearReview] 年度報告卡片沒能傳出去', error);
            addToast('沒能傳出去，可以再試一次', 'error');
            if (live.current) setSendingId(null);
        }
    }

    const visibleTargets = showAll ? targets : targets.slice(0, PREVIEW_TARGETS);
    const option = 'flex h-[76px] flex-col items-center justify-center gap-0.5 rounded-[20px] border border-slate-200 bg-[#fffefe] text-slate-800 active:bg-[#eef1ea]';
    const title = mode === 'image' ? (poster ? '年度海報' : '存成圖片') : bundle ? '發送整份報告' : '分享這一頁';
    const secretLabel = page.id === 'links' ? '露出網上的詞' : '露出具體內容';

    return <div role="dialog" aria-modal="true" aria-labelledby="year-review-share-title" data-html2canvas-ignore="true"
        className="absolute inset-0 z-50 flex flex-col bg-[#f5f6f4] text-slate-800 motion-safe:animate-fade-in">
        <div className="flex shrink-0 items-center gap-1 px-4 pb-2" style={{ paddingTop: YR_HEADER_TOP }}>
            <BackChevron onClick={() => (mode === 'image' && !startWithImage ? setMode('menu') : onClose())} label="返回" />
            <h2 id="year-review-share-title" className="m-0 min-w-0 flex-1 truncate text-lg font-bold text-slate-800">{title}</h2>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 no-scrollbar" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 24px)' }}>
            {mode === 'image' ? <>
                <div className="flex min-h-[200px] flex-1 items-center justify-center rounded-[20px] bg-[#e8ebe4] p-3">
                    {image
                        ? <img src={image.url} alt={poster ? '年度海報預覽' : '這一頁的圖片預覽'} className="max-h-[60vh] w-auto max-w-full rounded-xl object-contain shadow-sm" />
                        : busy ? <span role="status" className="text-xs font-semibold text-slate-500">正在生成圖片…</span> : null}
                </div>
                {poster && image && !status && <p className="m-0 text-center text-xs text-slate-500">PNG · 1080 × 1620</p>}
                {status && <p role="status" className="m-0 text-center text-xs text-slate-500">{status}</p>}
                <button type="button" disabled={busy} onClick={image ? saveImage : makeImage}
                    className="h-[52px] shrink-0 rounded-[18px] bg-[#66735a] text-base font-bold text-white disabled:opacity-50">
                    {busy ? '處理中…' : image ? (poster ? '儲存海報' : '儲存') : '重新生成'}
                </button>
            </> : <>
                {secret && <div className="flex items-center justify-between gap-3 rounded-[20px] bg-[#fffefe] px-4 py-3">
                    <span className="flex min-w-0 flex-col">
                        <span className="text-[15px] font-semibold text-slate-700">{secretLabel}</span>
                        <span className="text-xs text-slate-500">關著時寫成「只有你們知道」</span>
                    </span>
                    <YearSwitch checked={open} onChange={onOpenChange} label={secretLabel} />
                </div>}
                {reply && <div className="flex items-center justify-between gap-3 rounded-[20px] bg-[#fffefe] px-4 py-3">
                    <span className="text-[15px] font-semibold text-slate-700">帶上評論</span>
                    <YearSwitch checked={reply.on} onChange={reply.onChange} label="帶上評論" />
                </div>}
                <div className={`grid gap-2.5 ${bundle ? 'grid-cols-1' : 'grid-cols-2'}`}>
                    {!bundle && <button type="button" className={option} onClick={() => setMode('image')}>
                        <span className="text-[15px] font-bold">{poster ? '導出年度海報' : '存成圖片'}</span><span className="text-xs text-slate-500">{poster ? '高清 PNG' : '這一頁的樣子'}</span>
                    </button>}
                    <button type="button" className={option} onClick={() => void copyText()}>
                        <span className="text-[15px] font-bold">複製文字</span><span className="text-xs text-slate-500">{bundle ? '數字、點評和評論' : '數字和這頁的話'}</span>
                    </button>
                </div>
                {targets.length > 0 && <div className="flex flex-col gap-3 rounded-[20px] bg-[#fffefe] p-4">
                    <span className="text-[13px] font-semibold text-slate-600">發給 TA</span>
                    <div className="flex flex-wrap gap-4">
                        {visibleTargets.map(target => <button key={target.id} type="button" disabled={!!sendingId}
                            onClick={() => void sendTo(target)} aria-label={`發給 ${target.name}`}
                            className="flex w-14 flex-col items-center gap-1.5 disabled:opacity-50">
                            <YearReviewAvatar name={target.name} avatar={target.avatar} size={56} />
                            <span className="w-full truncate text-center text-xs text-slate-700">{sendingId === target.id ? '傳送中…' : target.name}</span>
                        </button>)}
                        {!showAll && targets.length > PREVIEW_TARGETS && <button type="button" onClick={() => setShowAll(true)}
                            className="flex w-14 flex-col items-center gap-1.5">
                            <span className="flex h-14 w-14 items-center justify-center rounded-full border border-slate-300 text-[13px] font-semibold text-slate-600">全部</span>
                            <span className="text-xs text-slate-700">其他人</span>
                        </button>}
                    </div>
                    <p className="m-0 text-xs leading-[1.7] text-slate-500">會變成一張卡片放進和 TA 的私聊，TA 讀得到全文，不會馬上回你。發給誰都可以，不限寫點評的那位。</p>
                </div>}
            </>}
        </div>
    </div>;
}
