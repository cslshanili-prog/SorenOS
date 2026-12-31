/**
 * 年度報告的翻頁：頂端分段進度條和頁碼，輕觸左右半邊、左右滑、鍵盤左右鍵翻頁。
 * 頁數照 buildYearReviewPages 實際給的，進度條的段數跟著變。
 * 選了人陪你看時，封面和總結以外每一頁的上面都站著你們的合影（手辦，plans/year-review.md 第 2 條）。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { trackEvent } from '../../utils/analytics';
import { buildYearReviewPage, buildYearReviewPages, type YearReviewPageId } from '../../utils/yearReview/copy';
import type { YearReviewNumbers } from '../../utils/yearReview/numbers';
import { markYearReviewGuideSeen, shouldShowYearReviewGuide } from '../../utils/yearReview/opening';
import { photoMembers, type YearPhoto } from '../../utils/yearReview/photo';
import YearPhotoScene from './YearPhotoScene';
import YearSnowBackdrop, { snowSky } from './YearSnowBackdrop';
import YearPhotoEditor, { BackChevron, PhotoButton } from './YearPhotoEditor';
import { YearReviewMusicButton } from './YearReviewMusic';
import YearReviewGuide from './YearReviewGuide';
import YearReviewPageView, { type LetterState, type YearReviewCharInfo } from './YearReviewPageView';
import { useYearBack } from './yearBack';

/** 整頁雪景上，內容上方留白不到這麼多像素就算字多的一頁 */
const ROOMY_GAP = 130;
/** 拆信動畫的長度，跟 yearReview.css 裡 .yr-opening 那幾段對上 */
const LETTER_OPENING_MS = 1400;
/** 橫向滑超過這麼多像素才算翻頁 */
const SWIPE_DISTANCE = 50;
/** 看的時候一直露著的頁：露出來的只是一些詞，收著就沒東西可看了 */
const SHOWN_WHILE_READING: YearReviewPageId[] = ['links', 'phrases'];

export default function YearReviewReport({ numbers, userName, char, charId, photo, onPhotoChange, topCharAvatar, onExit, onChangeChar, onHistory }: {
    numbers: YearReviewNumbers;
    userName: string;
    /** 陪你看的那位；自己看時是 null */
    char: YearReviewCharInfo | null;
    /** 陪你看的那位的 id（本人），選合影用 */
    charId: string | null;
    photo: YearPhoto;
    onPhotoChange: (photo: YearPhoto) => void;
    topCharAvatar?: string;
    onExit: () => void;
    onChangeChar: () => void;
    /** 有存過的報告才給 */
    onHistory?: () => void;
}) {
    const charName = char?.name ?? null;
    const pages = useMemo(() => buildYearReviewPages(numbers, null, { userName, charName }), [numbers, userName, charName]);
    const [editingPhoto, setEditingPhoto] = useState(false);
    const [index, setIndex] = useState(0);
    const [guide, setGuide] = useState(shouldShowYearReviewGuide);
    const closeGuide = () => { markYearReviewGuideSeen(); setGuide(false); };
    useYearBack(() => { closeGuide(); return true; }, guide && !editingPhoto);
    const captureRef = useRef<HTMLDivElement>(null);
    const pointer = useRef<{ x: number; y: number } | null>(null);
    const swiped = useRef(false);
    const reachedEnd = useRef(false);
    const last = pages.length - 1;
    const at = Math.min(index, last);
    const pageId = pages[at].id;
    // 具體的記憶翻頁就收起來
    const [secretOpen, setSecretOpen] = useState(false);
    useEffect(() => setSecretOpen(false), [pageId]);
    const open = secretOpen || SHOWN_WHILE_READING.includes(pageId);
    const page = useMemo(() => buildYearReviewPage(pageId, numbers, null, { userName, charName, open }), [open, pageId, numbers, userName, charName]);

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
        if (editingPhoto || guide) return;
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'ArrowRight') { event.preventDefault(); go(1); }
            else if (event.key === 'ArrowLeft') { event.preventDefault(); go(-1); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
        // go 只看 last、這一頁和信的狀態
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [last, editingPhoto, pageId, letter, guide]);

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
            </div>
        </header>

        {/* 橫向手勢要用 touch-action 留給頁面：不寫的話 Android 瀏覽器一滑就當捲動，只發 pointercancel、收不到 pointerup */}
        <main className="min-h-0 flex-1 touch-pan-y touch-pinch-zoom select-none no-scrollbar overflow-y-auto overflow-x-hidden overscroll-contain" aria-live="polite" style={isSummary ? { containerType: 'size' } : undefined}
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
                    open={open} onToggleSecret={SHOWN_WHILE_READING.includes(pageId) ? undefined : () => setSecretOpen(value => !value)} />
            </div>
        </main>

        <footer className="shrink-0 px-6 pt-2" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 20px)' }}>
            {isSummary ? <div className="flex flex-col gap-1.5">
                <button type="button" onClick={onChangeChar} className="h-[50px] w-full rounded-2xl bg-[#66735a] text-[15px] font-bold text-white">
                    {charId ? '換一個人陪你看' : '找個人陪你看'}
                </button>
                {onHistory && <div className="flex justify-center text-[13px] font-semibold text-[#66735a]">
                    <button type="button" onClick={onHistory} className="py-1.5">以前的報告</button>
                </div>}
            </div> : <div className="h-3" />}
            {/* 讀屏和鍵盤用的翻頁按鈕，看不見 */}
            <div className="sr-only">
                <button type="button" onClick={() => go(-1)} disabled={at === 0}>上一頁</button>
                <button type="button" onClick={() => go(1)} disabled={at === last}>下一頁</button>
            </div>
        </footer>

        {guide && <YearReviewGuide onClose={closeGuide} photo={!!charId} />}
    </div>;
}
