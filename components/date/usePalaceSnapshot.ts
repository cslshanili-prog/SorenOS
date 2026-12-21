import { useCallback, useEffect, useState } from 'react';
import { MemoryNodeDB } from '../../utils/memoryPalace/db';
import { palaceSnapshot, type PalaceSnapshot } from '../../utils/dateSummaryPalace';
import { DATE_STORY_UPDATED_EVENT } from '../../utils/dateStory';

/**
 * 總結清單要的宮殿快照（utils/dateSummaryPalace.ts 的 summaryPalaceState）：認出「打了勾、宮殿裡其實沒有」的總結。
 * 沒開宮殿（enabled false）就不讀；故事有更新（送進宮殿、改總結）時重讀。讀到之前是 null，畫面照打的勾顯示。
 */
export function usePalaceSnapshot(charId: string, enabled: boolean): { palace: PalaceSnapshot | null; reload: () => void } {
    const [palace, setPalace] = useState<PalaceSnapshot | null>(null);
    const [tick, setTick] = useState(0);
    const reload = useCallback(() => setTick(n => n + 1), []);
    useEffect(() => {
        if (!enabled || !charId) { setPalace(null); return; }
        let cancelled = false;
        MemoryNodeDB.getByCharId(charId)
            .then(nodes => { if (!cancelled) setPalace(palaceSnapshot(nodes)); })
            .catch(() => { if (!cancelled) setPalace(null); });
        return () => { cancelled = true; };
    }, [charId, enabled, tick]);
    useEffect(() => {
        window.addEventListener(DATE_STORY_UPDATED_EVENT, reload);
        return () => window.removeEventListener(DATE_STORY_UPDATED_EVENT, reload);
    }, [reload]);
    return { palace, reload };
}
