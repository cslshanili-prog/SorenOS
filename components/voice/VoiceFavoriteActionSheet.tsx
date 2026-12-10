import React from 'react';
import { createPortal } from 'react-dom';
import { ArrowClockwise, Star, X } from '@phosphor-icons/react';

/**
 * 長按語音（見面的播放鍵、通話氣泡）跳出的小卡：收藏語音，給了 onRegenerate 再多一格「重新生成語音」。
 * 置中的卡片，不用從底部跳出來的半窗（AGENTS.md「不要半窗」）。
 */
interface VoiceFavoriteActionSheetProps {
    open: boolean;
    favorited: boolean;
    busy?: boolean;
    title?: string;
    preview?: string;
    onToggle: () => void;
    onClose: () => void;
    /** 有給才出現「重新生成語音」（跳過語音快取重新合成、合完直接播） */
    onRegenerate?: () => void;
}

const VoiceFavoriteActionSheet: React.FC<VoiceFavoriteActionSheetProps> = ({
    open,
    favorited,
    busy = false,
    title = '語音消息',
    preview,
    onToggle,
    onClose,
    onRegenerate,
}) => {
    if (!open) return null;
    return createPortal(
        <div
            className="fixed inset-0 z-[1800] flex items-center justify-center bg-black/45 px-6 animate-fade-in"
            onClick={onClose}
            data-voice-action-card
        >
            <div className="w-full max-w-sm rounded-[26px] border border-white/60 bg-[#f8f6f1] p-3 text-slate-800 shadow-2xl" onClick={event => event.stopPropagation()}>
                <div className="flex items-start gap-3 px-2 pt-1 pb-3">
                    <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-bold tracking-[.12em] text-slate-400">{title}</p>
                        {preview && <p className="mt-1.5 line-clamp-3 text-[13px] leading-5 text-slate-600">{preview}</p>}
                    </div>
                    <button type="button" onClick={onClose} className="w-8 h-8 grid place-items-center rounded-full text-slate-400 active:bg-black/5" aria-label="關閉"><X size={17} /></button>
                </div>
                <div className="flex flex-col gap-2">
                    {onRegenerate && (
                        <button
                            type="button"
                            disabled={busy}
                            onClick={onRegenerate}
                            className="w-full min-h-12 rounded-2xl flex items-center justify-center gap-2 bg-emerald-50 text-sm font-bold text-emerald-700 transition-colors active:bg-emerald-100 disabled:opacity-50"
                        >
                            <ArrowClockwise size={18} />
                            重新生成語音
                        </button>
                    )}
                    <button
                        type="button"
                        disabled={busy}
                        onClick={onToggle}
                        className={`w-full min-h-12 rounded-2xl flex items-center justify-center gap-2 text-sm font-bold transition-colors disabled:opacity-50 ${favorited ? 'bg-amber-100 text-amber-800' : 'bg-slate-800 text-white'}`}
                    >
                        <Star size={18} weight={favorited ? 'fill' : 'regular'} />
                        {busy ? '正在保存音頻…' : favorited ? '取消收藏語音' : '收藏語音'}
                    </button>
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default VoiceFavoriteActionSheet;
