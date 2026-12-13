/**
 * 好感度系統的記憶體登記表（plans/affinity.md 2.2）。提示詞是同步組的、讀不了 IndexedDB，
 * 開機和每次存改之後把整張 affinity_records 表放進來（跟羈絆的 registry 同一個做法）。
 * 零依賴：提示詞那頭任何地方都能讀。
 */
import type { AffinityRecord, CharacterProfile } from '../../types';
import { bondIdForChar, personaBondId } from '../bond/model';

let __records = new Map<string, AffinityRecord>();
const listeners = new Set<() => void>();

const emit = () => { for (const fn of listeners) fn(); };

export function setAffinityRegistry(records: AffinityRecord[]): void {
    __records = new Map(records.filter(r => r?.id).map(r => [r.id, r]));
    emit();
}

export function putAffinityInRegistry(record: AffinityRecord): void {
    const next = new Map(__records);
    next.set(record.id, record);
    __records = next;
    emit();
}

export function dropAffinityFromRegistry(ids: string[]): void {
    if (!ids.length) return;
    const next = new Map(__records);
    for (const id of ids) next.delete(id);
    __records = next;
    emit();
}

export function onAffinityRegistryChange(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

export const affinityIdForLine = (lineKey: string) => `aff:${lineKey}`;
/** 這張角色卡（可以是某條線的視圖）對這條線上的你 */
export const affinityIdForChar = (char: Pick<CharacterProfile, 'id' | 'primaryPersonaKey'>) => affinityIdForLine(bondIdForChar(char));
export const affinityIdForPersona = (charId: string, personaKey: string | undefined) => affinityIdForLine(personaBondId(charId, personaKey));

export function affinityById(id: string | undefined | null): AffinityRecord | undefined {
    return id ? __records.get(id) : undefined;
}

export function affinityForChar(char: Pick<CharacterProfile, 'id' | 'primaryPersonaKey'> | undefined | null): AffinityRecord | undefined {
    return char ? __records.get(affinityIdForChar(char)) : undefined;
}

export function affinityRecordsOfChar(charId: string): AffinityRecord[] {
    return [...__records.values()].filter(r => r.charId === charId);
}

export function allAffinityRecords(): AffinityRecord[] {
    return [...__records.values()];
}

/** 這條線（羈絆的 id：charId::personaKey）有沒有還沒修好的事（羈絆的事件卡照它擋、提早開，第 3 批） */
export function lineHasOpenHurt(lineKey: string): boolean {
    return !!__records.get(affinityIdForLine(lineKey))?.state?.hurts?.some(h => !h.repairedAt);
}

/** 系統開著沒（角色層開關，沒設＝開） */
export const affinityOn = (char: Pick<CharacterProfile, 'affinity'> | undefined | null): boolean => !!char && char.affinity?.enabled !== false;
