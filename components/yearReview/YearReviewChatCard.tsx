/** 聊天裡的年度報告卡片：平常只佔一小塊，點開整頁看全文（照上游）。內容和取捨見 utils/yearReview/chatCard.ts。 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretLeft } from '@phosphor-icons/react';
import { useOS } from '../../context/OSContext';
import { yearReviewCardDetail, type YearReviewChatCard } from '../../utils/yearReview/chatCard';

function Reader({ card, onClose }: { card: YearReviewChatCard; onClose: () => void }) {
    const { registerBackHandler } = useOS();
    const closeRef = useRef(onClose);
    closeRef.current = onClose;
    useEffect(() => registerBackHandler(() => { closeRef.current(); return true; }), [registerBackHandler]);
    return <div role="dialog" aria-modal="true" aria-label={`${card.year} 年度報告`} onClick={event => event.stopPropagation()}
        className="fixed inset-0 z-[110] flex flex-col bg-[#f5f6f4] text-slate-800 animate-fade-in">
        <header className="flex shrink-0 items-center gap-1 px-4 pb-2" style={{ paddingTop: 'calc(var(--safe-top, 0px) + 0.75rem)' }}>
            <button type="button" onClick={onClose} aria-label="返回" className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-slate-600 active:bg-black/5">
                <CaretLeft size={20} weight="bold" />
            </button>
            <div className="min-w-0">
                <div className="truncate text-base font-bold text-slate-800">{card.year} 年度報告</div>
                <div className="truncate text-xs text-slate-500">{yearReviewCardDetail(card)}</div>
            </div>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 pt-1" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 24px)' }}>
            {card.pages.map((page, i) => <section key={i} className="flex flex-col gap-2.5 rounded-3xl border border-slate-200 bg-[#fffefe] p-4">
                <h3 className="m-0 text-xs font-bold text-[#66735a]">{page.name}</h3>
                <div className="flex flex-col gap-1 text-[15px] leading-[1.7] text-slate-700">
                    {page.data.map((line, j) => <p key={j} className="m-0 break-words">{line}</p>)}
                </div>
                {page.speech.map((speech, j) => <div key={j} className="rounded-2xl bg-[#eef1ea] px-3.5 py-2.5">
                    <div className="truncate text-xs text-slate-500">{speech.speaker}</div>
                    <p className="m-0 whitespace-pre-wrap break-words text-[15px] leading-[1.7] text-slate-700">{speech.text}</p>
                </div>)}
                {page.reply && <div className="max-w-[88%] self-end rounded-2xl bg-[#66735a] px-3.5 py-2.5">
                    <div className="truncate text-right text-xs text-[#e3e9dc]">{card.userName || '我'}</div>
                    <p className="m-0 whitespace-pre-wrap break-words text-[15px] leading-[1.7] text-white">{page.reply}</p>
                </div>}
            </section>)}
        </div>
    </div>;
}

export default function YearReviewChatCardView({ card, interactionProps, selectionMode }: {
    card: YearReviewChatCard;
    interactionProps?: React.HTMLAttributes<HTMLDivElement>;
    selectionMode: boolean;
}) {
    const [open, setOpen] = useState(false);
    /** 長按跳出訊息選單時，放開那一下的點擊不算打開 */
    const pressedAt = useRef(0);
    const names = [card.userName || '我', card.charName].filter(Boolean).join(' 和 ');
    return <>
        <div {...interactionProps} role="button" tabIndex={0} aria-label={`看 ${card.year} 年度報告`}
            className="sully-chat-card-face w-56 cursor-pointer overflow-hidden rounded-2xl border border-[#c5d8d0] bg-[#fffefe] text-slate-800 shadow-sm"
            onPointerDown={event => { pressedAt.current = event.timeStamp; interactionProps?.onPointerDown?.(event); }}
            onKeyDown={event => { if (event.key === 'Enter') setOpen(true); }}
            onClick={event => { interactionProps?.onClick?.(event); if (!selectionMode && event.timeStamp - pressedAt.current < 400) setOpen(true); }}>
            <svg aria-hidden="true" viewBox="0 0 224 70" className="sully-chat-card-cover -mb-px block w-full bg-[#dbece9]">
                <path d="M0 48Q48 22 104 44T224 34V70H0Z" fill="#b9d5ca" /><path d="M0 60Q70 42 134 57T224 52V70H0Z" fill="#fffefe" />
                <g fill="#557666"><path d="M30 24L19 50H41Z" /><path d="M196 20L183 50H209Z" /></g>
                <g fill="#fff"><circle cx="64" cy="14" r="1.8" /><circle cx="98" cy="26" r="1.4" /><circle cx="150" cy="12" r="1.8" /><circle cx="172" cy="28" r="1.4" /></g>
                <path d="M100 32L138 16L112 38ZM112 38L138 16L124 42Z" fill="#fffef7" stroke="#557a6d" strokeWidth="1.2" strokeLinejoin="round" />
            </svg>
            <div className="sully-chat-card-body flex flex-col gap-0.5 px-4 pb-3.5 pt-1">
                <span className="sully-chat-card-title text-[15px] font-bold">Soren · {card.year} 年度報告</span>
                <span className="sully-chat-card-subtitle truncate text-xs text-slate-600">{names}</span>
                <span className="sully-chat-card-note mt-1.5 truncate text-xs font-semibold text-[#5a674e]">{yearReviewCardDetail(card)}</span>
            </div>
        </div>
        {open && typeof document !== 'undefined' && createPortal(<Reader card={card} onClose={() => setOpen(false)} />, document.body)}
    </>;
}
