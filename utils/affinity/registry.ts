/**
 * 好感度系統的記憶體登記表（plans/affinity.md 2.2）。提示詞是同步組的、讀不了 IndexedDB，
 * 開機和每次存改之後把整張 affinity_records 表放進來（跟羈絆的 registry 同一個做法）。
 * 零依賴：提示詞那頭任何地方都能讀。
 */
import type { AffinityRecord, CharacterProfile } from '../../types';
import { bondIdForChar, pairBondId, personaBondId } from '../bond/model';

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

/**
 * 角色之間（第 4 批）：`pair~A~B` 這條線的兩個方向各一筆，id 多帶「對誰」。
 * fromId＝誰的看法、toId＝看的是誰。
 */
export const affinityIdForPair = (fromId: string, toId: string) => `${affinityIdForLine(pairBondId(fromId, toId))}:${toId}`;

/** 一筆紀錄是誰對誰（store 的讀寫都照它；身份卡那種從角色卡的線視圖來，角色之間用 pairTarget） */
export interface AffinityTarget {
    id: string;
    lineKey: string;
    /** 誰的看法 */
    charId: string;
    toKind: 'persona' | 'char';
    /** 卡鍵或角色 id */
    toId: string;
}

export function pairTarget(fromId: string, toId: string): AffinityTarget {
    return { id: affinityIdForPair(fromId, toId), lineKey: pairBondId(fromId, toId), charId: fromId, toKind: 'char', toId };
}

export function affinityForPair(fromId: string, toId: string): AffinityRecord | undefined {
    return __records.get(affinityIdForPair(fromId, toId));
}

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

/** 這條線（羈絆的 id：charId::personaKey；角色之間 pair~A~B 看兩個方向）有沒有還沒修好的事（羈絆的事件卡照它擋、提早開，第 3 批） */
export function lineHasOpenHurt(lineKey: string): boolean {
    const own = __records.get(affinityIdForLine(lineKey));
    if (own) return !!own.state?.hurts?.some(h => !h.repairedAt);
    // 角色之間（pair~A~B）：兩個方向各一筆，任一邊有沒修好的就算
    return [...__records.values()].some(r => r.lineKey === lineKey && !!r.state?.hurts?.some(h => !h.repairedAt));
}

/** 系統開著沒（角色層開關，沒設＝開） */
export const affinityOn = (char: Pick<CharacterProfile, 'affinity'> | undefined | null): boolean => !!char && char.affinity?.enabled !== false;
