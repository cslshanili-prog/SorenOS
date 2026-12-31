/**
 * 你在報告每一頁寫的評論：頁上的氣泡，和寫評論的全螢幕頁（照上游的設計，Soren 不用半窗）。
 * 一頁一則，你寫的；TA 不會當場回（plans/year-review.md）。發給 TA 時評論跟著那一頁一起帶過去。
 */
import React, { useRef, useState } from 'react';
import { BackChevron, YR_HEADER_TOP } from './YearPhotoEditor';
import YearReviewAvatar from './YearReviewAvatar';
import { useYearBack } from './yearBack';

export const REPLY_LIMIT = 500;

export function ReplyBubble({ text, name, avatar, replyTo, onEdit }: { text: string; name: string; avatar?: string; replyTo?: string; onEdit: () => void }) {
    return <button type="button" aria-label="修改評論" data-no-turn="" onClick={onEdit}
        className="yr-reply yr-step flex max-w-[88%] items-start gap-3 self-end rounded-3xl bg-[#66735a] p-4 text-left shadow-[0_8px_24px_rgba(15,23,42,0.08)]">
        <span className="flex min-w-0 flex-col gap-1">
            <span className="truncate text-right text-xs text-[#e3e9dc]">{replyTo ? `${name} · 回給 ${replyTo}` : `${name} · 留給這一頁`}</span>
            <span className="whitespace-pre-wrap break-words text-[15px] leading-[1.7] text-white">{text}</span>
        </span>
        <YearReviewAvatar name={name} avatar={avatar} size={36} />
    </button>;
}

export default function ReplyPage({ title, pageName, speaker, speech, saved, onSave, onClose }: {
    title: string;
    /** 這是哪一頁（「時間習慣」） */
    pageName: string;
    /** 這一頁點評的角色；有就提示發給 TA 時會一起看到 */
    speaker?: string;
    /** TA 在這一頁說的話，放在上面讓你看著回 */
    speech?: string;
    saved: string;
    /** 存好了回 true；空字串是刪除 */
    onSave: (text: string) => Promise<boolean>;
    onClose: () => void;
}) {
    const [draft, setDraft] = useState(saved);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);
    const [removing, setRemoving] = useState(false);
    const working = useRef(false);
    const text = draft.trim();

    async function save(next: string) {
        if (working.current) return;
        working.current = true;
        setBusy(true);
        const done = await onSave(next);
        working.current = false;
        setBusy(false);
        setFailed(!done);
        if (done) onClose();
    }

    /** 按返回時，寫了的先存下，免得丟掉；存不上再按一次就不存了。存著的時候不能關，免得兩次存交錯。 */
    function close() {
        if (working.current) return;
        if (text && text !== saved && !failed) void save(text);
        else onClose();
    }
    useYearBack(() => { close(); return true; });

    return <div role="dialog" aria-modal="true" aria-labelledby="year-review-reply-title"
        className="absolute inset-0 z-50 flex flex-col bg-[#f5f6f4] text-slate-800 motion-safe:animate-fade-in">
        <div className="flex shrink-0 items-center gap-1 px-4 pb-2" style={{ paddingTop: YR_HEADER_TOP }}>
            <BackChevron onClick={close} label="返回" />
            <div className="flex min-w-0 flex-1 flex-col">
                <h2 id="year-review-reply-title" className="m-0 truncate text-base font-bold text-slate-800">{title}</h2>
                <span className="truncate text-xs text-slate-500">{pageName}</span>
            </div>
            {saved && <button type="button" disabled={busy} onClick={() => (removing ? void save('') : setRemoving(true))}
                className={`shrink-0 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${removing ? 'bg-red-500 text-white' : 'bg-[#f5ece9] text-[#b44b48] active:bg-[#ebd9d3]'}`}>
                {removing ? '確定刪除' : '刪除'}
            </button>}
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 pb-3 no-scrollbar">
            {speech && speaker && <div className="flex items-start gap-3 rounded-3xl bg-[#fffefe] p-4 shadow-[0_8px_24px_rgba(15,23,42,0.05)]">
                <span className="flex min-w-0 flex-col gap-1">
                    <span className="text-xs text-slate-500">{speaker} 在這一頁說</span>
                    <span className="whitespace-pre-wrap break-words text-[15px] leading-[1.7] text-slate-700">{speech}</span>
                </span>
            </div>}
            {/* 字級不能小於 16，不然 iOS 一點進去整頁放大 */}
            <div className="flex min-h-[180px] flex-1 flex-col rounded-[22px] border border-[#e3e7de] bg-[#fffefe] px-4 py-3 focus-within:border-[#66735a]">
                <textarea autoFocus value={draft} readOnly={busy} maxLength={REPLY_LIMIT} aria-label="評論內容"
                    placeholder={speaker ? `想對 ${speaker} 說點什麼…` : '給這一頁留一句此刻的心情…'}
                    onChange={event => { setDraft(event.target.value); setRemoving(false); setFailed(false); }}
                    className="min-h-0 w-full flex-1 resize-none bg-transparent text-base leading-[1.7] text-[#28312b] placeholder:text-slate-400 outline-none" />
                <span className="self-end text-[11px] tabular-nums text-slate-400">{draft.length}/{REPLY_LIMIT}</span>
            </div>
            <p className="m-0 text-xs leading-relaxed text-slate-500">
                {speaker ? `發給 ${speaker} 時，TA 會一起看到這句話。TA 不會當場回你。` : '存圖或發給 TA 時都會帶著這句。'}
            </p>
            {failed && <p role="alert" className="m-0 text-xs font-medium text-red-600">沒存上，可以再按一次儲存。</p>}
        </div>

        <div className="shrink-0 px-5 pt-1" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 16px)' }}>
            <button type="button" disabled={busy || !text || text === saved} onClick={() => void save(text)}
                className="h-[50px] w-full rounded-2xl bg-[#66735a] text-[15px] font-bold text-white active:opacity-90 disabled:opacity-40">
                {busy ? '儲存中…' : '儲存'}
            </button>
        </div>
    </div>;
}
