/** 第一次翻開報告時的指引：提示放在對應按鈕旁邊，點一下收起，之後不再出。 */
import React, { useEffect, useRef } from 'react';

const TIP = 'relative rounded-[20px] bg-[#fffefe] px-4 py-3.5 text-[15px] leading-[1.7] text-slate-700 shadow-[0_8px_24px_rgba(15,23,42,0.18)]';
const ARROW = 'absolute h-3.5 w-3.5 rotate-45 bg-[#fffefe]';

export default function YearReviewGuide({ onClose, photo }: { onClose: () => void; /** 頂端有「形象」那顆按鈕時才提 */ photo: boolean }) {
    const button = useRef<HTMLButtonElement>(null);
    useEffect(() => button.current?.focus({ preventScroll: true }), []);
    return <div role="dialog" aria-modal="true" aria-label="年度報告怎麼看" onClick={onClose}
        className="absolute inset-0 z-40 flex flex-col justify-between bg-slate-900/60 px-5 animate-fade-in"
        style={{ paddingTop: 'calc(max(calc(var(--safe-top, 0px) + 12px), 34px) + 58px)', paddingBottom: 'calc(var(--safe-bottom, 0px) + 78px)' }}>
        {photo ? <div className={`${TIP} max-w-[280px] self-end`}>
            <span aria-hidden="true" className={`${ARROW} -top-1.5 right-14`} />
            <strong className="block font-bold text-slate-800">合影</strong>
            點這裡換你們的 Q 版形象，或者讓誰不出鏡。
        </div> : <div />}
        <div className={`${TIP} flex w-full max-w-[320px] flex-col gap-3 self-center`}>
            <p className="m-0"><strong className="block font-bold text-slate-800">翻頁</strong>點右半邊看下一頁，點左半邊回上一頁，也可以左右滑。</p>
            <button ref={button} type="button" onClick={onClose} className="h-12 rounded-2xl bg-[#66735a] text-[15px] font-bold text-white">知道了</button>
        </div>
        <div className={`${TIP} max-w-[320px] self-center`}>
            <strong className="block font-bold text-slate-800">打開看看</strong>
            聊過的原話、記下的事先收著，想看的時候點「打開看看」。
        </div>
    </div>;
}
