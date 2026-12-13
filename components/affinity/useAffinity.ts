/** 好感度畫面讀登記表、事件帳的小 hook（登記表一改就重畫） */
import { useEffect, useReducer, useState } from 'react';
import type { AffinityEvent, AffinityRecord, CharacterProfile } from '../../types';
import { DB } from '../../utils/db';
import { affinityById, affinityForChar, onAffinityRegistryChange } from '../../utils/affinity/registry';

export function useAffinityTick(): number {
    const [tick, bump] = useReducer((x: number) => x + 1, 0);
    useEffect(() => onAffinityRegistryChange(bump), []);
    return tick;
}

/** 這張角色卡（線視圖）的紀錄 */
export function useAffinityRecord(char: CharacterProfile | null | undefined): AffinityRecord | undefined {
    useAffinityTick();
    return char ? affinityForChar(char) : undefined;
}

export function useAffinityRecordById(id: string | undefined): AffinityRecord | undefined {
    useAffinityTick();
    return affinityById(id);
}

/** 這條紀錄的事件帳（紀錄一改就重讀） */
export function useAffinityEvents(record: AffinityRecord | undefined): AffinityEvent[] {
    const [events, setEvents] = useState<AffinityEvent[]>([]);
    const id = record?.id;
    const stamp = record?.updatedAt;
    useEffect(() => {
        let alive = true;
        if (!id) { setEvents([]); return; }
        DB.getAffinityEvents(id).then(list => { if (alive) setEvents(list); }).catch(() => {});
        return () => { alive = false; };
    }, [id, stamp]);
    return events;
}
