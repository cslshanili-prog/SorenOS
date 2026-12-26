/**
 * 神經鏈接的角色卡面（2026-11-30）：直式卡、圖片鋪滿，名字大字壓在圖上，底下一條身份／簡介。
 * 點一下進編輯頁；長按（或滑鼠右鍵）跳出小選單：打開、去聊天、刪除。
 * 圖片與取景照 utils/characterTile.ts 的 tileImage（卡面圖 > 頭像；都沒有就是漸層＋名字）。
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CharacterProfile } from '../../types';
import { charSubtitle } from '../../utils/charIdentity';
import { fallbackGradient, nameFontCqw, tileImage } from '../../utils/characterTile';
import { FramedPhoto } from '../bond/FramedPhoto';

const LONG_PRESS_MS = 480;
/** 卡片離畫面還有這麼遠就先讀圖，滑到時已經好了 */
const PRELOAD_MARGIN = '320px';

/** 看過一次就一直算看到（圖讀過了不再收回）；不支援 IntersectionObserver 就直接當看到 */
function useSeenOnce(enabled: boolean) {
    const ref = useRef<HTMLDivElement>(null);
    const [seen, setSeen] = useState(() => !enabled || typeof IntersectionObserver === 'undefined');
    useEffect(() => {
        if (seen || !ref.current) return;
        const io = new IntersectionObserver(entries => {
            if (entries.some(e => e.isIntersecting)) { setSeen(true); io.disconnect(); }
        }, { rootMargin: PRELOAD_MARGIN });
        io.observe(ref.current);
        return () => io.disconnect();
    }, [seen]);
    return { ref, seen };
}
const MOVE_TOLERANCE = 10;

export const CharacterTile: React.FC<{
    char: CharacterProfile;
    /** 正在聊的角色：外框發光 */
    active?: boolean;
    onOpen: () => void;
    onChat?: () => void;
    onDelete: () => void;
    /** 預覽用（設定頁的卡面）：不跳長按選單 */
    noMenu?: boolean;
    /** 一排三張的小卡（utils/characterListView.ts）：圓角、標籤小一號，名字照卡寬縮 */
    compact?: boolean;
}> = ({ char, active, onOpen, onChat, onDelete, noMenu, compact }) => {
    const [menu, setMenu] = useState(false);
    const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);
    const image = tileImage(char);
    const subtitle = charSubtitle(char);
    const benched = !!char.benchedAt;
    // 列表裡的卡等快滑到才讀圖（blob 令牌要去資料庫拿）；設定頁的預覽直接讀
    const { ref: viewRef, seen } = useSeenOnce(!noMenu);
    const radius = compact ? 'rounded-[1rem]' : 'rounded-[1.4rem]';
    const badge = compact ? 'px-1.5 py-[1px] text-[9px]' : 'px-2 py-0.5 text-[10px]';

    const cancelPress = () => {
        if (press.current) window.clearTimeout(press.current.timer);
    };
    return (
        <>
            <div
                ref={viewRef}
                role="button"
                tabIndex={0}
                aria-label={char.name}
                data-guide={char.id === 'preset-sully-v2' ? 'sully-card' : undefined}
                data-character-tile={char.id}
                data-tile-compact={compact ? '' : undefined}
                className={`group relative aspect-[2/3] w-full select-none overflow-hidden ${radius} bg-slate-200 text-left ${compact ? 'shadow-[0_4px_12px_-6px_rgba(60,40,110,0.35)]' : 'shadow-[0_6px_18px_-8px_rgba(60,40,110,0.35)]'} transition-transform active:scale-[0.97]`}
                style={{ containerType: 'inline-size', WebkitTouchCallout: 'none' }}
                onPointerDown={e => {
                    if (e.button !== 0 || noMenu) return;
                    const start = { x: e.clientX, y: e.clientY };
                    press.current = {
                        ...start, fired: false,
                        timer: window.setTimeout(() => {
                            if (press.current) press.current.fired = true;
                            setMenu(true);
                            try { navigator.vibrate?.(12); } catch { /* 不支援就算了 */ }
                        }, LONG_PRESS_MS),
                    };
                }}
                onPointerMove={e => {
                    const p = press.current;
                    if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_TOLERANCE) cancelPress();
                }}
                onPointerUp={cancelPress}
                onPointerLeave={cancelPress}
                onPointerCancel={cancelPress}
                onContextMenu={e => { if (noMenu) return; e.preventDefault(); cancelPress(); setMenu(true); }}
                onClick={() => {
                    // 長按跳了選單，放開那一下不算點擊
                    if (press.current?.fired) { press.current = null; return; }
                    onOpen();
                }}
                onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(); } }}
            >
                {image ? (
                    <div className={`absolute inset-0 ${benched ? 'grayscale opacity-80' : ''}`}>
                        {seen && <FramedPhoto url={image.url} frame={image.frame} className="h-full w-full" />}
                    </div>
                ) : (
                    <div className={`absolute inset-0 ${benched ? 'grayscale' : ''}`} style={{ background: fallbackGradient(char.name) }} aria-hidden>
                        <span className="absolute inset-x-0 top-[18%] text-center font-serif font-semibold text-white/25" style={{ fontSize: '46cqw', lineHeight: 1 }}>
                            {[...(char.name.trim() || '？')][0]}
                        </span>
                    </div>
                )}

                {/* 底部漸層：名字和簡介讀得清楚 */}
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[58%] bg-gradient-to-t from-black/80 via-black/35 to-transparent" aria-hidden />

                {benched && (
                    <span className={`absolute ${compact ? 'left-1.5 top-1.5' : 'left-2 top-2'} rounded-full bg-black/55 ${badge} font-bold text-white/90 backdrop-blur-sm`}>下戲中</span>
                )}
                {/* 正在聊的那位：框畫在卡片裡面，列表頂端才不會切掉 */}
                {active && <div className={`pointer-events-none absolute inset-0 ${radius} ${compact ? 'ring-2' : 'ring-[3px]'} ring-inset ring-violet-400`} aria-hidden />}
                {active && (
                    <span className={`absolute ${compact ? 'right-1.5 top-1.5' : 'right-2 top-2'} rounded-full bg-violet-500/90 ${badge} font-bold text-white shadow-sm`}>聊天中</span>
                )}

                <div className="pointer-events-none absolute inset-x-0 bottom-0 flex flex-col items-center gap-[2.5cqw] px-[6cqw] pb-[5cqw]">
                    <h3
                        className="w-full text-center font-serif font-semibold text-white drop-shadow-[0_2px_6px_rgba(0,0,0,0.55)]"
                        style={{
                            fontSize: `${compact ? nameFontCqw(char.name, { min: 10.5 }) : nameFontCqw(char.name)}cqw`,
                            lineHeight: 1.08,
                            wordBreak: 'keep-all',
                            overflowWrap: 'normal',
                            display: '-webkit-box',
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: 'vertical',
                            overflow: 'hidden',
                            letterSpacing: '0.02em',
                        }}
                    >
                        {char.name}
                    </h3>
                    {subtitle && (
                        <p className="w-full truncate rounded-full bg-black/35 px-[4cqw] py-[1.2cqw] text-center text-white/90 backdrop-blur-[2px]" style={{ fontSize: compact ? '8.6cqw' : '6.4cqw', letterSpacing: compact ? '0.02em' : '0.04em' }}>
                            {subtitle}
                        </p>
                    )}
                </div>
            </div>

            {menu && createPortal(
                <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/35 px-8 animate-fade-in" onClick={() => setMenu(false)}>
                    <div role="menu" aria-label={`${char.name} 的選單`} className="w-full max-w-[280px] overflow-hidden rounded-3xl bg-white shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="px-5 pb-2 pt-4 text-center">
                            <div className="truncate text-[15px] font-bold text-slate-800">{char.name}</div>
                            {subtitle && <div className="mt-0.5 truncate text-[11.5px] text-slate-400">{subtitle}</div>}
                        </div>
                        <div className="divide-y divide-slate-100 border-t border-slate-100 text-[14px]">
                            <button type="button" role="menuitem" className="w-full py-3 text-slate-700 active:bg-slate-50" onClick={() => { setMenu(false); onOpen(); }}>打開設定</button>
                            {onChat && <button type="button" role="menuitem" className="w-full py-3 text-slate-700 active:bg-slate-50" onClick={() => { setMenu(false); onChat(); }}>去聊天</button>}
                            <button type="button" role="menuitem" className="w-full py-3 font-bold text-rose-500 active:bg-rose-50" onClick={() => { setMenu(false); onDelete(); }}>刪除…</button>
                            <button type="button" className="w-full py-3 text-slate-400 active:bg-slate-50" onClick={() => setMenu(false)}>取消</button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}
        </>
    );
};

/** 「新建鏈接」那張虛線空卡 */
export const NewCharacterTile: React.FC<{ label: string; onClick: () => void; compact?: boolean }> = ({ label, onClick, compact }) => (
    <button
        type="button"
        onClick={onClick}
        className={`flex aspect-[2/3] w-full flex-col items-center justify-center ${compact ? 'gap-1.5 rounded-[1rem]' : 'gap-2 rounded-[1.4rem]'} border-2 border-dashed border-violet-300/70 bg-white/50 text-violet-400 transition-colors hover:bg-white`}
    >
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className={compact ? 'h-6 w-6' : 'h-8 w-8'}><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
        <span className={compact ? 'text-[11px]' : 'text-[13px]'}>{label}</span>
    </button>
);

export default CharacterTile;
