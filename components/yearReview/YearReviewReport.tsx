/**
 * 年度報告的翻頁：頂端分段進度條和頁碼，輕觸左右半邊、左右滑、鍵盤左右鍵翻頁。
 * 頁數照 buildYearReviewPages 實際給的，進度條的段數跟著變。
 * 選了人陪你看時，封面和總結以外每一頁的上面都站著你們的合影（手辦，plans/year-review.md 第 2 條）。
 * 每頁底下能寫一則評論（你寫的，TA 不當場回）；右上角分享這一頁，最後一頁導出海報、按板塊保存、發送整份報告。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { trackEvent } from '../../utils/analytics';
import type { YearReviewAi } from '../../utils/yearReview/ai';
import { buildYearReviewCard } from '../../utils/yearReview/chatCard';
import { buildYearReviewPage, buildYearReviewPages, type YearReviewPageId, type YearReviewReplies } from '../../utils/yearReview/copy';
import type { YearReviewNumbers } from '../../utils/yearReview/numbers';
import { markYearReviewGuideSeen, shouldShowYearReviewGuide } from '../../utils/yearReview/opening';
import { photoMembers, type YearPhoto } from '../../utils/yearReview/photo';
import YearPhotoScene from './YearPhotoScene';
import YearSnowBackdrop, { snowSky } from './YearSnowBackdrop';
import YearPhotoEditor, { BackChevron, PhotoButton } from './YearPhotoEditor';
import { YearReviewMusicButton } from './YearReviewMusic';
import YearReviewGuide from './YearReviewGuide';
import YearReviewPageView, { type LetterState, type YearReviewCharInfo } from './YearReviewPageView';
import YearReviewBatchPage from './YearReviewBatchPage';
import ReplyPage, { ReplyBubble } from './YearReviewReply';
import YearReviewSharePage, { type ShareTarget } from './YearReviewSharePage';
import { useYearBack } from './yearBack';

/** 點評沒寫成時報告上那條提示 */
export type YearReviewFailure = 'noApi' | 'requestFailed' | 'badFormat';
const failureText = (kind: YearReviewFailure, charName: string): string => ({
    noApi: `${charName} 的對話模型還沒設好，這份報告沒有點評。設好之後可以重試。`,
    requestFailed: '請求沒有成功，這份報告沒有點評。',
    badFormat: '模型回的格式不對，這份報告沒有點評。',
})[kind];

/** 整頁雪景上，內容上方留白不到這麼多像素就算字多的一頁 */
const ROOMY_GAP = 130;
/** 拆信動畫的長度，跟 yearReview.css 裡 .yr-opening 那幾段對上 */
const LETTER_OPENING_MS = 1400;
/** 橫向滑超過這麼多像素才算翻頁 */
const SWIPE_DISTANCE = 50;
/** 看的時候一直露著的頁：露出來的只是一些詞，收著就沒東西可看了 */
const SHOWN_WHILE_READING: YearReviewPageId[] = ['links', 'phrases'];

export default function YearReviewReport({ numbers, ai, userName, userAvatar, replies, onReply, failure, onRetry, char, charId, photo, onPhotoChange, topCharAvatar, targets, onExit, onChangeChar, onHistory }: {
    numbers: YearReviewNumbers;
    /** TA 的點評；自己看、沒寫成是 null */
    ai: YearReviewAi | null;
    userName: string;
    userAvatar?: string;
    replies: YearReviewReplies;
    /** 存好了回 true；空字串是刪除 */
    onReply: (page: YearReviewPageId, text: string) => Promise<boolean>;
    failure: { kind: YearReviewFailure; charName: string } | null;
    onRetry: () => void;
    /** 陪你看的那位；自己看時是 null */
    char: YearReviewCharInfo | null;
    /** 陪你看的那位的 id（本人），選合影用 */
    charId: string | null;
    photo: YearPhoto;
    onPhotoChange: (photo: YearPhoto) => void;
    topCharAvatar?: string;
    /** 可以發給的角色，照今年聊得多少排好 */
    targets: ShareTarget[];
    onExit: () => void;
    onChangeChar: () => void;
    /** 有存過的報告才給 */
    onHistory?: () => void;
}) {
    const charName = char?.name ?? null;
    const [share, setShare] = useState<'menu' | 'image' | 'whole' | null>(null);
    const [withReply, setWithReply] = useState(true);
    const [replying, setReplying] = useState(false);
    /** 按板塊保存時一頁頁翻過去截圖：截的時候露不露內容、帶不帶評論照面板上的開關 */
    const [exporting, setExporting] = useState<{ open: boolean; withReply: boolean } | null>(null);
    const [noticeShown, setNoticeShown] = useState(true);
    useEffect(() => setNoticeShown(true), [failure]);
    const shownReplies = (exporting ? exporting.withReply : !share || withReply) ? replies : undefined;
    const pages = useMemo(() => buildYearReviewPages(numbers, ai, { userName, charName, replies: shownReplies }), [numbers, ai, userName, charName, shownReplies]);
    const [editingPhoto, setEditingPhoto] = useState(false);
    const [index, setIndex] = useState(0);
    const [guide, setGuide] = useState(shouldShowYearReviewGuide);
    const closeGuide = () => { markYearReviewGuideSeen(); setGuide(false); };
    const covered = !!share || !!exporting || replying || editingPhoto;
    useYearBack(() => { closeGuide(); return true; }, guide && !covered);
    const captureRef = useRef<HTMLDivElement>(null);
    const pointer = useRef<{ x: number; y: number } | null>(null);
    const swiped = useRef(false);
    const reachedEnd = useRef(false);
    const last = pages.length - 1;
    const at = Math.min(index, last);
    const pageId = pages[at].id;
    // 具體的記憶翻頁就收起來
    const [secretOpen, setSecretOpen] = useState(false);
    useEffect(() => { if (!exporting) setSecretOpen(false); }, [pageId, exporting]);
    // 分享時一律從收著開始（露不露由分享頁的開關決定）；按板塊保存照它自己的開關
    const open = exporting ? exporting.open : secretOpen || (SHOWN_WHILE_READING.includes(pageId) && !share);
    const page = useMemo(() => buildYearReviewPage(pageId, numbers, ai, { userName, charName, open, replies: shownReplies }),
        [open, pageId, numbers, ai, userName, charName, shownReplies]);
    const whole = useMemo(() => (share === 'whole' ? buildYearReviewPages(numbers, ai, { userName, charName, open, replies: shownReplies }) : null),
        [share, numbers, ai, userName, charName, open, shownReplies]);
    const openShare = (mode: 'menu' | 'image' | 'whole') => { setSecretOpen(false); setWithReply(true); if (pageId === 'letter') setLetter('open'); setShare(mode); };
    const closeShare = () => { setSecretOpen(false); setShare(null); };
    const closeExport = () => { setExporting(null); setSecretOpen(false); setIndex(last); };

    // 成就已經照等級從高到低排好，預設掛第一枚，點一下換下一枚
    const badges = numbers.achievements ?? [];
    const [badgeAt, setBadgeAt] = useState(0);

    // 信拆過一次就一直開著。封著時往後翻先拆信，免得沒看到就翻過去了
    const [letter, setLetter] = useState<LetterState>('sealed');
    const openLetter = () => setLetter(state => (state !== 'sealed' ? state : window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'open' : 'opening'));
    useEffect(() => {
        if (letter !== 'opening') return;
        const timer = setTimeout(() => setLetter('open'), LETTER_OPENING_MS);
        return () => clearTimeout(timer);
    }, [letter]);

    const go = (step: number) => (step > 0 && pageId === 'letter' && letter !== 'open' ? openLetter() : setIndex(current => Math.max(0, Math.min(last, current + step))));

    useEffect(() => {
        if (at !== last || reachedEnd.current) return;
        reachedEnd.current = true;
        trackEvent('看完年度报告', { 陪看: charId ? '有' : '无' });
    }, [at, last, charId]);

    useEffect(() => {
        if (covered || guide) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'ArrowRight') { event.preventDefault(); go(1); }
            else if (event.key === 'ArrowLeft') { event.preventDefault(); go(-1); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
        // go 只看 last、這一頁和信的狀態
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [last, covered, pageId, letter, guide]);

    const onTap = (event: React.MouseEvent<HTMLElement>) => {
        if (swiped.current) { swiped.current = false; return; }
        if ((event.target as Element).closest('button, a, input, [data-no-turn]')) return;
        const rect = event.currentTarget.getBoundingClientRect();
        go(event.clientX < rect.left + rect.width / 2 ? -1 : 1);
    };
    const onPointerUp = (event: React.PointerEvent) => {
        const start = pointer.current;
        pointer.current = null;
        if (!start) return;
        const dx = event.clientX - start.x;
        const dy = event.clientY - start.y;
        if (Math.abs(dx) > SWIPE_DISTANCE && Math.abs(dx) > Math.abs(dy) * 1.5) {
            swiped.current = true;
            go(dx < 0 ? 1 : -1);
        }
    };

    const pad = (n: number) => String(n).padStart(2, '0');
    const isSummary = page.id === 'summary';
    // 最後一頁是自帶雪景的海報，其餘每頁都鋪整頁景
    const snowy = !isSummary;
    const [full, setFull] = useState(false);
    useEffect(() => {
        const content = captureRef.current;
        if (!snowy || !content || typeof ResizeObserver === 'undefined') return;
        // 同一頁的長短照資料差很多，照實際留白判斷、不照頁名寫死；字體晚到會重新折行，所以一直量著
        const observer = new ResizeObserver(() => {
            const first = content.firstElementChild;
            if (first) setFull(first.getBoundingClientRect().top - content.getBoundingClientRect().top < ROOMY_GAP);
        });
        Array.from(content.children, child => observer.observe(child));
        return () => observer.disconnect();
    }, [page, snowy, editingPhoto]);

    if (editingPhoto && charId) return <YearPhotoEditor photo={photo} charId={charId}
        onCancel={() => setEditingPhoto(false)} onApply={next => {
            onPhotoChange(next);
            setEditingPhoto(false);
        }} />;

    const showScene = !isSummary && page.id !== 'cover' && photoMembers(photo).length > 0;
    return <div className={`relative isolate flex h-full flex-col bg-[#f5f6f4] ${snowy ? 'yr-snowy' : ''}`}
        style={{ paddingTop: 'var(--chrome-top, var(--safe-top, 0px))', backgroundColor: snowy ? snowSky(page.id) : undefined }}>
        {snowy && <YearSnowBackdrop page={page.id} full={full} />}
        <header className="shrink-0 px-6 pt-3" style={{ containerType: 'inline-size' }}>
            <div aria-hidden="true" className="flex gap-1">
                {pages.map((p, i) => <div key={p.id} className="h-[3px] flex-1 rounded-sm" style={{ background: i <= at ? '#66735a' : 'var(--yr-track, #dfe3da)' }} />)}
            </div>
            <div className="mt-1.5 flex items-center text-xs text-slate-500">
                <div className="mr-auto flex min-w-0 items-center gap-1">
                    <div className="-ml-2"><BackChevron onClick={onExit} label="離開年度報告" /></div>
                    <span className="truncate">{numbers.year}<span className={charId ? 'yr-header-title' : undefined}> 年度報告</span></span>
                    <span className="shrink-0 tabular-nums">· {pad(at + 1)} / {pad(pages.length)}</span>
                </div>
                {charId && <PhotoButton photo={photo} onOpen={() => setEditingPhoto(true)} />}
                <YearReviewMusicButton />
                <button type="button" aria-label="分享這一頁" onClick={() => openShare('menu')}
                    className="-mr-3 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-slate-600 active:bg-black/5">
                    <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M12 15V4" /><path d="M8 8l4-4 4 4" /><path d="M5 13v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
                    </svg>
                </button>
            </div>
            {failure && noticeShown && <div role="status" className="mt-1 flex items-start gap-2 rounded-2xl bg-[#eef1ea] py-2 pl-3 pr-1 text-xs leading-relaxed text-slate-600">
                <p className="m-0 min-w-0 flex-1 py-1">{failureText(failure.kind, failure.charName)}</p>
                <button type="button" onClick={onRetry} className="shrink-0 rounded-full px-3 py-1 font-bold text-[#4d5744] active:bg-black/5">重試</button>
                <button type="button" aria-label="收起提示" onClick={() => setNoticeShown(false)} className="shrink-0 rounded-full px-2 py-1 text-slate-500 active:bg-black/5">×</button>
            </div>}
        </header>

        {/* 橫向手勢要用 touch-action 留給頁面：不寫的話 Android 瀏覽器一滑就當捲動，只發 pointercancel、收不到 pointerup */}
        <main className="min-h-0 flex-1 touch-pan-y touch-pinch-zoom select-none no-scrollbar overflow-y-auto overflow-x-hidden overscroll-contain" aria-live={exporting ? 'off' : 'polite'} style={isSummary ? { containerType: 'size' } : undefined}
            onClick={onTap}
            onPointerDown={event => {
                // 觸控滑完不一定補發 click，標記留著會吞掉下一次輕觸
                swiped.current = false;
                // 第二根手指按下就不算翻頁
                pointer.current = event.isPrimary ? { x: event.clientX, y: event.clientY } : null;
            }}
            onPointerUp={onPointerUp}
            onPointerCancel={() => { pointer.current = null; }}>
            {/* 字級裡的 cqw 跟著這一塊的寬度走，手機外殼放在電腦上也不會被視窗寬度帶偏 */}
            <div key={page.id} ref={captureRef} className={isSummary ? 'yr-poster-frame' : 'flex min-h-full flex-col justify-center gap-6 px-6 py-5 motion-safe:animate-fade-in'}
                style={{ containerType: 'inline-size' }}>
                {showScene && <YearPhotoScene photo={photo} page={page.id} compact />}
                <YearReviewPageView photo={photo} page={page} numbers={numbers} char={char} topCharAvatar={topCharAvatar}
                    letter={letter} onOpenLetter={openLetter}
                    badge={badges.length ? badges[badgeAt % badges.length] : undefined} onSwapBadge={badges.length > 1 ? () => setBadgeAt(n => n + 1) : undefined}
                    open={open} onToggleSecret={SHOWN_WHILE_READING.includes(pageId) || share || exporting ? undefined : () => setSecretOpen(value => !value)} />
                {page.reply && !isSummary && <ReplyBubble text={page.reply} name={userName || '你'} avatar={userAvatar} replyTo={page.speech[0]?.speaker} onEdit={() => setReplying(true)} />}
            </div>
        </main>

        <footer className="shrink-0 px-6 pt-2" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 20px)' }}>
            {isSummary ? <div className="flex flex-col gap-1.5">
                <div className="flex gap-2.5">
                    <button type="button" onClick={() => openShare('image')} className="h-[50px] flex-1 rounded-2xl bg-[#66735a] text-[15px] font-bold text-white">導出年度海報</button>
                    <button type="button" onClick={onChangeChar} className="h-[50px] flex-1 rounded-2xl bg-[#e8ebe4] text-[15px] font-semibold text-slate-700">
                        {ai ? '換一個人點評' : charId ? '換一個人陪你看' : '找個人陪你看'}
                    </button>
                </div>
                <div className="flex flex-wrap justify-around gap-x-2.5 text-[13px] font-semibold text-[#66735a]">
                    <button type="button" onClick={() => { trackEvent('打开按板块保存'); setExporting({ open: false, withReply: true }); }} className="py-1.5">按板塊保存</button>
                    {targets.length > 0 && <button type="button" onClick={() => openShare('whole')} className="py-1.5">發送整份報告</button>}
                    {onHistory && <button type="button" onClick={onHistory} className="py-1.5">以前的報告</button>}
                </div>
            </div> : <div className="flex justify-center">
                <button type="button" onClick={() => setReplying(true)}
                    className="h-11 max-w-full truncate rounded-full border border-white/80 bg-[#fffefe] px-6 text-sm font-semibold text-[#4d5744] shadow-[0_4px_14px_rgba(15,23,42,0.08)] active:bg-[#eef1ea]">
                    {replies[pageId] ? '修改評論' : page.speech.length ? `回覆 ${page.speech[0].speaker}` : '寫評論'}
                </button>
            </div>}
            {/* 讀屏和鍵盤用的翻頁按鈕，看不見 */}
            <div className="sr-only">
                <button type="button" onClick={() => go(-1)} disabled={at === 0}>上一頁</button>
                <button type="button" onClick={() => go(1)} disabled={at === last}>下一頁</button>
            </div>
        </footer>

        {exporting && <YearReviewBatchPage pages={pages} photo={photo} onClose={closeExport}
            showPage={(at, show, reply) => flushSync(() => { setIndex(at); setExporting({ open: show, withReply: reply }); })}
            captureTarget={() => captureRef.current?.querySelector<HTMLElement>('.yr-poster') ?? captureRef.current} />}
        {share && <YearReviewSharePage page={page} open={open} onOpenChange={setSecretOpen} photo={photo} startWithImage={share === 'image'} targets={targets}
            reply={(whole ? pages.some(p => replies[p.id]) : replies[pageId]) ? { on: withReply, onChange: setWithReply } : null}
            card={buildYearReviewCard({ year: numbers.year, userName, charName: ai ? charName : null, pages: whole ?? [page] })}
            bundle={whole && { secret: whole.some(p => p.secret), text: whole.map(p => p.plainText).join('\n\n') }}
            captureTarget={() => (isSummary ? captureRef.current?.querySelector<HTMLElement>('.yr-poster') ?? null : captureRef.current)} onClose={closeShare} />}
        {replying && <ReplyPage title={page.speech.length ? `回覆 ${page.speech[0].speaker}` : '寫評論'} pageName={page.name}
            speaker={page.speech[0]?.speaker} speech={page.speech[0]?.text}
            saved={replies[pageId] ?? ''}
            onSave={async text => {
                const saved = await onReply(pageId, text);
                // 字多的頁上氣泡在畫面外，捲過去讓人看到存好了
                if (saved) setTimeout(() => captureRef.current?.querySelector('.yr-reply')?.scrollIntoView?.({ block: 'end', behavior: 'smooth' }), 60);
                return saved;
            }}
            onClose={() => setReplying(false)} />}
        {guide && !covered && <YearReviewGuide onClose={closeGuide} photo={!!charId} />}
    </div>;
}
