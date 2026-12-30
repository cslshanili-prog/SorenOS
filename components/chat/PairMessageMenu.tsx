/**
 * 角色私聊頁長按一則跳出的小卡（2026-12-26 改版）。
 *
 * 以前是一欄字（編輯／刪除這則／從這則開始刪掉…），網友回報很容易誤按「刪除這則」。原因有兩個：
 * 一是那幾行字擠在一起、又跟「編輯」貼著；二是小卡跳在畫面正中間，長按的手指還沒放開，放開那一下
 * 會被當成點了手指底下那一行（正中間剛好是「刪除這則」）。現在：
 *  - 上面一排圖示：複製、編輯、多選、刪除，四顆分開放，刪除在最右邊、跟編輯隔一顆；
 *  - 「從這則開始刪掉後面全部」放在最底下單獨一列（照舊會再問一次）；
 *  - 刪除這則也會先問一次（兩人查手機的抄本會一起改、刪了不能復原）；
 *  - 小卡打開以後，要在小卡上真的按下去過才算數：長按放開那一下的點擊不理（`armed`）。
 *  - 說話那位設了翻譯、這則還沒有譯文（舊的、你代說的）：複製旁邊多一顆「翻譯」（plans/chat-language.md 第 10 節）。
 */
import React, { useRef } from 'react';
import { ArrowCounterClockwise, CheckSquare, Copy, PencilSimple, Translate, Trash } from '@phosphor-icons/react';

interface Props {
    /** 小卡頂端那兩行預覽 */
    preview: string;
    onCopy: () => void;
    /** 有給才出現「翻譯」（說話那位設了翻譯、這則還沒有譯文） */
    onTranslate?: () => void;
    onEdit: () => void;
    onSelect: () => void;
    onDelete: () => void;
    onRewind: () => void;
    onClose: () => void;
}

type Tone = 'default' | 'danger';

const PairMessageMenu: React.FC<Props> = ({ preview, onCopy, onTranslate, onEdit, onSelect, onDelete, onRewind, onClose }) => {
    // 長按打開的那一下，手指放開會再來一個 click；那個 click 的按下不在小卡上，所以小卡沒看過 pointerdown。
    // 鍵盤觸發的 click（detail 為 0）照常算。
    const armed = useRef(false);
    const guard = (fn: () => void) => (e: React.MouseEvent) => {
        e.stopPropagation();
        if (!armed.current && e.detail !== 0) return;
        fn();
    };

    const iconButton = (key: string, label: string, icon: React.ReactNode, run: () => void, tone: Tone = 'default') => (
        <button
            key={key}
            type="button"
            role="menuitem"
            onClick={guard(run)}
            className="flex flex-col items-center gap-1.5 rounded-2xl py-2 active:bg-slate-50"
            data-pair-menu-action={key}
        >
            <span className={`grid h-11 w-11 place-items-center rounded-full ${tone === 'danger' ? 'bg-rose-50 text-rose-500' : 'bg-slate-100 text-slate-600'}`}>
                {icon}
            </span>
            <span className={`text-[11px] ${tone === 'danger' ? 'text-rose-500' : 'text-slate-500'}`}>{label}</span>
        </button>
    );

    return (
        <div
            className="fixed inset-0 z-[300] flex items-center justify-center bg-black/35 px-6 animate-fade-in select-none"
            onPointerDownCapture={() => { armed.current = true; }}
            onClick={guard(onClose)}
            onContextMenu={e => e.preventDefault()}
            data-pair-message-menu
        >
            <div role="menu" className="w-full max-w-[300px] overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
                <div className="px-5 pb-3 pt-4 text-center text-[12px] leading-relaxed text-slate-400 line-clamp-2">{preview}</div>
                <div className="grid gap-1 px-3 pb-3" style={{ gridTemplateColumns: `repeat(${onTranslate ? 5 : 4}, minmax(0, 1fr))` }}>
                    {iconButton('copy', '複製', <Copy size={20} />, onCopy)}
                    {onTranslate && iconButton('translate', '翻譯', <Translate size={20} />, onTranslate)}
                    {iconButton('edit', '編輯', <PencilSimple size={20} />, onEdit)}
                    {iconButton('select', '多選', <CheckSquare size={20} />, onSelect)}
                    {iconButton('delete', '刪除', <Trash size={20} />, onDelete, 'danger')}
                </div>
                <button
                    type="button"
                    role="menuitem"
                    onClick={guard(onRewind)}
                    className="flex w-full items-center justify-center gap-1.5 border-t border-slate-100 py-3 text-[13px] text-rose-500 active:bg-rose-50"
                    data-pair-menu-action="rewind"
                >
                    <ArrowCounterClockwise size={15} />從這則開始刪掉後面全部…
                </button>
            </div>
        </div>
    );
};

export default PairMessageMenu;
