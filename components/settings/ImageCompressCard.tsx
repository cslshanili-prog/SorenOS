/** 設置 → 備份與恢復 →「壓縮舊圖片」。跑法與規矩在 utils/imageRecompress.ts，這裡只有畫面。 */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { formatBytes } from '../../utils/storageStats';
import { getRecompressState, runRecompress, stopRecompress, subscribeRecompress, type RecompressState } from '../../utils/imageRecompress';

function describe(s: RecompressState): string {
    if (s.outcome === 'error') return `沒做完：${s.error || '不明原因'}。已經壓好的留著，可以再按一次接著壓。`;
    const failed = s.failed ? `有 ${s.failed} 張寫不回去，留著原圖。` : '';
    if (s.outcome === 'stopped') {
        return s.compressed
            ? `停下來了。這次壓了 ${s.compressed} 張，省下約 ${formatBytes(s.savedBytes)}，再按一次會接著壓剩下的。${failed}`
            : `停下來了，還沒壓到圖。${failed}`;
    }
    if (!s.compressed) return `看過一遍，沒有需要壓的圖片。${failed}`;
    return `壓好了 ${s.compressed} 張，省下約 ${formatBytes(s.savedBytes)}。${failed}`;
}

/** 哪一輪已經叫過 onDone。放模組層級：收起板塊會卸掉元件，不然每次展開都當成剛做完 */
let reportedAt = 0;

const btn = 'shrink-0 px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[10px] font-bold text-slate-500 active:scale-95 transition-all disabled:opacity-50';

const ImageCompressCard: React.FC<{ onDone?: () => void }> = ({ onDone }) => {
    const s = useSyncExternalStore(subscribeRecompress, getRecompressState);
    const [confirming, setConfirming] = useState(false);
    const [blocked, setBlocked] = useState<string | null>(null);

    // 做完那一刻（或離開後才做完、回來第一次看到）用量跟著重讀
    useEffect(() => {
        if (s.running || !s.finishedAt || s.finishedAt === reportedAt) return;
        reportedAt = s.finishedAt;
        onDone?.();
    }, [s.running, s.finishedAt, onDone]);

    const start = () => {
        setConfirming(false);
        setBlocked(null);
        runRecompress().catch(e => setBlocked(e instanceof Error ? e.message : String(e)));
    };

    return (
        <div data-testid="image-compress-card" className="rounded-xl bg-slate-50 border border-slate-100 px-3 py-2.5 mb-3">
            <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600">壓縮舊圖片</span>
                {s.running
                    ? <button type="button" onClick={stopRecompress} className={btn}>停下</button>
                    : !confirming && <button type="button" onClick={() => setConfirming(true)} className={btn}>開始壓縮</button>}
            </div>
            <p role="status" className={`mt-1.5 text-[10px] leading-relaxed ${blocked || s.outcome === 'error' ? 'text-rose-500' : 'text-slate-400'}`}>
                {s.running
                    ? `正在壓（${s.done}/${s.total}）…已壓 ${s.compressed} 張，省下約 ${formatBytes(s.savedBytes)}。可以離開這頁，它會繼續跑。`
                    : blocked
                        ? blocked
                        : s.outcome
                            ? describe(s)
                            : '以前生成的圖片存的是原檔，一張常常有 2～3 MB。可以換成同尺寸的高畫質 JPEG，大約剩四分之一。新生成的圖會自動壓好。'}
            </p>
            {confirming && !s.running && (
                <div className="mt-2">
                    <p className="text-[10px] leading-relaxed text-amber-600">
                        尺寸不變，肉眼幾乎看不出差別，有透明背景的圖不會動。壓過就不能變回原檔，想留原檔的話先做一份備份。
                    </p>
                    <div className="mt-2 flex gap-2">
                        <button type="button" onClick={() => setConfirming(false)} className={`${btn} flex-1 py-1.5`}>先不要</button>
                        <button type="button" onClick={start} className="flex-1 px-2.5 py-1.5 rounded-lg bg-violet-500 text-[10px] font-bold text-white active:scale-95 transition-all">開始</button>
                    </div>
                </div>
            )}
        </div>
    );
};

export default ImageCompressCard;
