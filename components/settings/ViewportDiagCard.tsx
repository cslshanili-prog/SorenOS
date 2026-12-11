import React, { useEffect, useState } from 'react';
import { clearViewportDiag, formatViewportDiag, readViewportDiag } from '../../utils/viewportReset';

/**
 * 「下載回來的畫面紀錄」：匯出跳去下載頁／分享面板再回來時量到的數字（utils/viewportReset.ts）。
 * 回來畫面放大卻沒自動重新整理時，把這段複製給開發的人，就知道 iPhone 上到底哪一樣跑掉了。
 * 沒有紀錄就不顯示。
 */
const ViewportDiagCard: React.FC = () => {
    const [entries, setEntries] = useState(() => readViewportDiag());
    const [open, setOpen] = useState(false);
    const [copied, setCopied] = useState(false);
    // 設置頁在下載前就開著了，回來後的紀錄是之後才寫的：回來、隔幾秒都重讀一次
    useEffect(() => {
        const refresh = () => setEntries(prev => {
            const next = readViewportDiag();
            return next.length === prev.length && next[next.length - 1]?.at === prev[prev.length - 1]?.at ? prev : next;
        });
        const timer = setInterval(refresh, 3000);
        document.addEventListener('visibilitychange', refresh);
        window.addEventListener('focus', refresh);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
            window.removeEventListener('focus', refresh);
        };
    }, []);
    if (entries.length === 0) return null;
    const text = formatViewportDiag(entries);
    const broken = entries.filter(e => e.reason).length;

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            const area = document.createElement('textarea');
            area.value = text;
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            try { document.execCommand('copy'); } catch { /* 選起來了，手動複製也行 */ }
            area.remove();
        }
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };

    return (
        <div data-testid="viewport-diag" className="mb-4 rounded-xl border border-slate-200 bg-white px-3 py-2.5">
            <button type="button" onClick={() => setOpen(v => !v)} className="flex w-full items-center justify-between gap-3 text-left">
                <span className="min-w-0">
                    <span className="block text-xs font-bold text-slate-600">下載回來的畫面紀錄</span>
                    <span className="block text-[10px] text-slate-400">
                        {entries.length} 筆{broken ? `，${broken} 筆量到跑掉` : '，都量起來正常'}
                    </span>
                </span>
                <span className="shrink-0 text-[10px] font-bold text-primary">{open ? '收起' : '展開'}</span>
            </button>
            {open && (
                <div className="mt-2">
                    <pre className="max-h-72 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere] rounded-lg bg-slate-50 p-2 font-mono text-[10px] leading-relaxed text-slate-600">{text}</pre>
                    <div className="mt-2 grid grid-cols-2 gap-2">
                        <button type="button" onClick={copy} className="rounded-lg bg-primary py-2 text-xs font-bold text-white active:scale-95">
                            {copied ? '已複製' : '複製'}
                        </button>
                        <button type="button" onClick={() => { clearViewportDiag(); setEntries([]); }} className="rounded-lg border border-slate-200 py-2 text-xs font-bold text-slate-500 active:scale-95">
                            清掉
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ViewportDiagCard;
