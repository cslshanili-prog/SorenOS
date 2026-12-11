import React, { useEffect, useRef, useState } from 'react';
import type { SysOperation } from '../../context/OSContext';
import { formatElapsed } from '../../utils/backupProgress';

/**
 * 備份／還原／雲端的進度視窗（照上游 SullyOS 的 BackupProgressDialog）：
 * 標題＋已用時間、第幾筆／共幾筆、總進度幾 %、進度條、「請保持頁面打開」、可以取消就有「取消導出」。
 * 已用時間從視窗出現算起；切去背景再回來也照真實時間補上。
 */
const BackupProgressDialog: React.FC<{ op: SysOperation; onCancel?: () => void }> = ({ op, onCancel }) => {
    const startedAt = useRef(Date.now());
    const [seconds, setSeconds] = useState(0);
    const [cancelling, setCancelling] = useState(false);

    useEffect(() => {
        const update = () => setSeconds(Math.floor((Date.now() - startedAt.current) / 1000));
        const timer = window.setInterval(update, 500);
        document.addEventListener('visibilitychange', update);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', update);
        };
    }, []);

    const percent = Math.max(0, Math.min(100, Math.floor(op.progress)));
    // 別處的字還帶著「...」和自己算的百分比（例如「上傳中 45%...」），標題不重複
    const heading = op.message.replace(/(?:\.{3}|…)$/, '');

    return (
        <div className="absolute inset-0 z-50 bg-black/50 flex items-center justify-center px-4 animate-fade-in">
            <section role="dialog" aria-modal="true" aria-labelledby="sys-op-heading" data-testid="backup-progress"
                className="w-full max-w-sm bg-white rounded-3xl shadow-2xl px-6 py-6">
                <header className="flex items-start justify-between gap-3">
                    <h2 id="sys-op-heading" className="min-w-0 text-base font-bold text-slate-800 leading-6 break-words">{heading}</h2>
                    <span role="timer" aria-label="已用時間" className="shrink-0 text-xs text-slate-500 tabular-nums leading-6">已用 {formatElapsed(seconds)}</span>
                </header>
                <div className="mt-6 flex items-end justify-between gap-3 text-xs text-slate-500 tabular-nums">
                    <span className="min-w-0 truncate">{op.detail || ''}</span>
                    <span className="shrink-0">總進度約 {percent}%</span>
                </div>
                <div className="mt-2 h-2 bg-slate-100 rounded-full overflow-hidden" role="progressbar" aria-label="總進度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                    <div className="h-full bg-primary transition-all duration-300" style={{ width: `${percent}%` }} />
                </div>
                <footer className="mt-5 flex items-center justify-between gap-3 text-xs">
                    <span className="text-slate-500">請保持頁面打開</span>
                    {op.cancellable && onCancel && (
                        <button type="button" disabled={cancelling} data-testid="backup-cancel"
                            onClick={() => { setCancelling(true); onCancel(); }}
                            className="shrink-0 text-sm font-bold text-slate-600 underline underline-offset-4 disabled:opacity-50 active:scale-95 transition-transform">
                            {cancelling ? '正在停下…' : '取消導出'}
                        </button>
                    )}
                </footer>
            </section>
        </div>
    );
};

export default BackupProgressDialog;
