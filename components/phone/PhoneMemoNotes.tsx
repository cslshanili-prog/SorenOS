/**
 * 查手機「Memo（小紙條）」的紙條：牆上的小張（點開、長按由呼叫端給）和詳情頁的大張。
 * 紙的顏色、歪的角度、兩欄怎麼分都在 utils/phoneMemo.ts。
 */
import React from 'react';
import type { PhoneEvidence } from '../../types';
import { PHONE_MEMO_TITLE_FALLBACK, phoneMemoLook, splitPhoneMemos } from '../../utils/phoneMemo';

const SERIF = "'Noto Serif TC','Noto Sans SC',serif";

/** 紙條上緣那截膠帶 */
const Tape: React.FC<{ wide?: boolean }> = ({ wide }) => (
    <span aria-hidden className={`absolute left-1/2 -translate-x-1/2 -top-2 h-4 rounded-[2px] ${wide ? 'w-20' : 'w-11'}`}
        style={{ background: 'rgba(255,255,255,0.38)', boxShadow: '0 1px 2px rgba(0,0,0,0.18)' }} />
);

const Mood: React.FC<{ value?: string; ink: string }> = ({ value, ink }) => value ? (
    <span className="inline-block max-w-full truncate text-[10.5px] px-2 py-0.5 rounded-full" style={{ background: `${ink}17` }}>{value}</span>
) : null;

export const PhoneMemoWall: React.FC<{
    memos: PhoneEvidence[];
    entryProps: (memo: PhoneEvidence) => React.HTMLAttributes<HTMLElement>;
}> = ({ memos, entryProps }) => (
    <div className="flex items-start gap-3.5 pt-2">
        {splitPhoneMemos(memos).map((column, i) => (
            <div key={i} className="flex-1 min-w-0 space-y-5">
                {column.map(memo => {
                    const look = phoneMemoLook(memo.id);
                    return (
                        <div key={memo.id} {...entryProps(memo)}
                            className="relative rounded-[3px] px-3.5 pt-4 pb-3 cursor-pointer animate-fade-in active:brightness-95 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400/60"
                            style={{ background: look.paper, color: look.ink, rotate: `${look.tilt}deg`, boxShadow: '0 6px 18px rgba(0,0,0,0.4)' }}>
                            <Tape />
                            <div className="text-[10.5px] leading-snug opacity-65 mb-1.5 break-words">{memo.title || PHONE_MEMO_TITLE_FALLBACK}</div>
                            <div className="text-[13px] leading-[1.75] whitespace-pre-wrap break-words line-clamp-[12]" style={{ fontFamily: SERIF }}>{memo.detail}</div>
                            {memo.value && <div className="mt-2.5 text-right"><Mood value={memo.value} ink={look.ink} /></div>}
                        </div>
                    );
                })}
            </div>
        ))}
    </div>
);

export const PhoneMemoSheet: React.FC<{ memo: PhoneEvidence }> = ({ memo }) => {
    const look = phoneMemoLook(memo.id);
    return (
        <article className="relative rounded-[4px] px-6 pt-8 pb-6 mt-3 mb-4"
            style={{ background: look.paper, color: look.ink, boxShadow: '0 10px 30px rgba(0,0,0,0.45)' }}>
            <Tape wide />
            <div className="text-[12px] leading-relaxed opacity-65 break-words">{memo.title || PHONE_MEMO_TITLE_FALLBACK}</div>
            <div className="mt-4 text-[16px] leading-[2] whitespace-pre-wrap break-words" style={{ fontFamily: SERIF }}>{memo.detail}</div>
            {memo.value && <div className="mt-6 text-right"><Mood value={memo.value} ink={look.ink} /></div>}
        </article>
    );
};
