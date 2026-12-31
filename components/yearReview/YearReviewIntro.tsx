/**
 * 年度報告的開場頁：開機彈窗鏈裡的一整頁（components/PhoneShell.tsx），到 2027-01-31 以前只出一次。
 * 上面是雪夜的畫面，下面是年份、一句話、數字算到哪的說明和兩顆按鈕；「去看看」直接進特別時光的年度報告。
 */
import React, { useEffect, useRef } from 'react';
import { YEAR_REVIEW_YEAR } from '../../utils/yearReview/opening';
import YearReviewIntroArt from './YearReviewIntroArt';

export const YEAR_REVIEW_FONT = "'Quicksand', 'Noto Sans TC', system-ui, sans-serif";

export default function YearReviewIntro({ onGo, onLater }: { onGo: () => void; onLater: () => void }) {
    const go = useRef<HTMLButtonElement>(null);
    useEffect(() => go.current?.focus({ preventScroll: true }), []);
    return <div role="dialog" aria-modal="true" aria-labelledby="year-review-intro-title"
        className="fixed inset-0 z-[9998] no-scrollbar overflow-y-auto bg-[#f5f6f4] px-6 text-slate-700 animate-fade-in"
        style={{
            paddingTop: 'max(24px, calc(var(--safe-top, 0px) + 16px))',
            paddingBottom: 'calc(var(--safe-bottom, 0px) + 28px)',
            fontFamily: YEAR_REVIEW_FONT,
        }}>
        {/* 寬螢幕上不跟著拉滿，保持手機上的版式 */}
        <div className="mx-auto flex min-h-full w-full max-w-[480px] flex-col gap-6">
            <YearReviewIntroArt />
            <div className="flex shrink-0 flex-col gap-1.5">
                <span className="text-xs font-semibold tracking-[0.3em] text-[#66735a]">年度報告</span>
                <h1 id="year-review-intro-title" className="m-0 text-[72px] font-semibold leading-none tracking-[-0.02em] text-slate-800">{YEAR_REVIEW_YEAR}</h1>
            </div>
            <p className="m-0 shrink-0 text-base leading-[1.75]">一起看看這一年，你和 TA 們說了多少話，見了幾面，哪一天聊到最晚。</p>
            <div className="flex-1" />
            <p className="m-0 shrink-0 text-xs leading-[1.8] text-slate-500">你的數據統計到打開報告的那一刻，只在這台設備上計算。</p>
            <div className="flex shrink-0 flex-col gap-2.5">
                <button ref={go} type="button" onClick={onGo} className="h-[52px] rounded-[18px] bg-[#66735a] text-base font-bold text-white" style={{ outline: 'none' }}>去看看</button>
                <button type="button" onClick={onLater} className="h-12 rounded-2xl text-sm font-semibold text-slate-600 active:bg-black/5">以後再說</button>
            </div>
        </div>
    </div>;
}
