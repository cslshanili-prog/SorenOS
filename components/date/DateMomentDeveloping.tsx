import React from 'react';

/**
 * 「拍下這一刻」生成中，放在見面記錄最下面的佔位照片（2026-12-10 用戶回報：按了只跳一句提示，畫面沒變化，不知道有沒有在拍）。
 * 一張慢慢顯影的相紙＋「相片正在沖洗……」；洗好了換成真的照片（DateSession 照 capturingMoment 顯示）。
 */
const DateMomentDeveloping: React.FC<{ light: boolean }> = ({ light }) => (
    <figure className="date-photo date-photo-developing my-2 mx-auto w-3/5 min-w-[11rem]" data-testid="date-moment-developing" role="status" aria-live="polite">
        <style>{`
            @keyframes date-develop-tone { 0% { filter: brightness(.35) saturate(0); } 60% { filter: brightness(.8) saturate(.5); } 100% { filter: brightness(.35) saturate(0); } }
            @keyframes date-develop-sheen { 0% { transform: translateX(-120%); } 100% { transform: translateX(220%); } }
            @keyframes date-develop-dot { 0%, 20% { opacity: .15; } 50% { opacity: 1; } 100% { opacity: .15; } }
            .date-photo-developing .tone { animation: date-develop-tone 4.8s ease-in-out infinite; }
            .date-photo-developing .sheen { animation: date-develop-sheen 2.6s ease-in-out infinite; }
            .date-photo-developing .dot { animation: date-develop-dot 1.4s infinite; }
            .date-photo-developing .dot:nth-child(2) { animation-delay: .2s; }
            .date-photo-developing .dot:nth-child(3) { animation-delay: .4s; }
            @media (prefers-reduced-motion: reduce) { .date-photo-developing .tone, .date-photo-developing .sheen, .date-photo-developing .dot { animation: none; } }
        `}</style>
        <div className={`relative w-full overflow-hidden rounded-xl p-2.5 pb-9 shadow-lg ${light ? 'bg-white ring-1 ring-stone-200' : 'bg-[#f4efe6] ring-1 ring-white/10'}`}>
            <div className="relative w-full aspect-[4/5] overflow-hidden rounded-md bg-[#2b2620]">
                <div className="tone absolute inset-0" style={{ background: 'radial-gradient(120% 90% at 30% 25%, #c8a477 0%, #7a5d44 38%, #3a3028 70%, #1d1915 100%)' }} />
                <div className="sheen absolute inset-y-0 -left-1/2 w-1/2" style={{ background: 'linear-gradient(90deg, transparent, rgba(255,255,255,.18), transparent)' }} />
            </div>
            <figcaption className="absolute inset-x-0 bottom-2 text-center text-[12px] tracking-[.2em] text-stone-500" style={{ fontFamily: '"Caveat", "Noto Serif TC", serif' }}>
                相片正在沖洗<span className="dot">.</span><span className="dot">.</span><span className="dot">.</span>
            </figcaption>
        </div>
        <p className={`mt-1.5 text-[10px] text-center ${light ? 'text-stone-400' : 'text-white/40'}`}>可以先繼續聊，洗好會出現在這裡</p>
    </figure>
);

export default DateMomentDeveloping;
