import { useEffect, useState } from 'react';
import type { StoryTheaterMask } from '../../types';
import { DB } from '../../utils/db';

/**
 * 原創人物（面具）：演的那場的在場的你可以選（plans/meeting-merge.md 7.3），跟劇情共用 `story_theater_masks`。
 * 見面這頭的選人頁、見面畫面、見面設定都讀這一份；在選人頁新建、修改、刪除後廣播，其他地方跟著重讀。
 */
export const MEETING_MASKS_EVENT = 'soren:meeting-masks-changed';

const announce = () => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(MEETING_MASKS_EVENT));
};

export async function saveMeetingMask(mask: StoryTheaterMask): Promise<void> {
    await DB.saveStoryTheaterMask(mask);
    announce();
}

export async function deleteMeetingMask(id: string): Promise<void> {
    await DB.deleteStoryTheaterMask(id);
    announce();
}

/** 面具清單（新的在前）；讀不到就當沒有 */
export function useMeetingMasks(): StoryTheaterMask[] {
    const [masks, setMasks] = useState<StoryTheaterMask[]>([]);
    useEffect(() => {
        let alive = true;
        const load = () => { DB.getStoryTheaterMasks().then(list => { if (alive) setMasks(list); }).catch(() => {}); };
        load();
        window.addEventListener(MEETING_MASKS_EVENT, load);
        return () => { alive = false; window.removeEventListener(MEETING_MASKS_EVENT, load); };
    }, []);
    return masks;
}
