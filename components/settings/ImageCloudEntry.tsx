/** 設置 → 備份與恢復 → 雲端：「圖片雲端備份」的入口卡。跟上面整包備份的雲端是兩件事，這裡只管圖片。 */
import React, { useEffect, useState, useSyncExternalStore } from 'react';
import { CaretRight, CloudArrowUp } from '@phosphor-icons/react';
import { IMAGE_CLOUD_CHANGED_EVENT, loadImageCloudConfig } from '../../utils/imageCloud/config';
import { getImageCloudJob, subscribeImageCloudJob } from '../../utils/imageCloud/job';

const ImageCloudEntry: React.FC<{ onOpen: () => void }> = ({ onOpen }) => {
    const [config, setConfig] = useState(loadImageCloudConfig);
    const job = useSyncExternalStore(subscribeImageCloudJob, getImageCloudJob);
    useEffect(() => {
        const onChange = () => setConfig(loadImageCloudConfig());
        window.addEventListener(IMAGE_CLOUD_CHANGED_EVENT, onChange);
        return () => window.removeEventListener(IMAGE_CLOUD_CHANGED_EVENT, onChange);
    }, []);
    const status = !config ? '圖片存一份到自己的 Supabase'
        : job.running ? `進行中${job.total ? `（${job.done}/${job.total}）` : ''}`
            : job.outcome === 'error' ? '上次沒做完，點進來看原因'
                : `已接上${config.freeLocal ? '，照片在本機只留縮圖' : config.autoUpload ? '，新圖會自動備份' : ''}`;
    return (
        <button type="button" onClick={onOpen} data-testid="image-cloud-entry"
            className="mt-3 w-full flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-3 py-3 text-left shadow-sm active:scale-[0.99] transition-all">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-violet-50 text-violet-500"><CloudArrowUp size={18} weight="bold" /></span>
            <span className="min-w-0 flex-1">
                <span className="block text-xs font-bold text-slate-600">圖片雲端備份</span>
                <span className={`mt-0.5 block text-[10px] leading-relaxed ${config && job.outcome === 'error' && !job.running ? 'text-rose-500' : 'text-slate-400'}`}>{status}</span>
            </span>
            <CaretRight size={14} className="shrink-0 text-slate-300" />
        </button>
    );
};

export default ImageCloudEntry;
