/**
 * 召回照人找（plans/memory-palace-detail.md 4.3）。
 *
 * 你或角色這一輪提到某個角色（名字或別名出現在剛說的話裡）時，把記憶裡 `aboutIds` 有那個人的幾條一起帶上，
 * 跟明確實體召回一樣保底進 formatter。只看 `aboutIds`（第 1 批起本機照 matchPerson 認的），
 * 舊記憶沒有這欄就照舊靠內容比對與向量召回。
 *
 * 純邏輯：人名表、記憶、事件盒都由呼叫端給。
 */
import type { EventBox, MemoryNode } from './types';
import type { ExplicitEntityCandidate } from './explicitEntityRecall';
import { normalizeEntityKey } from './explicitEntityRecall';

export interface RecallPerson {
    id: string;
    name: string;
    aliases?: string[];
}

/** 每個被提到的人最多帶幾條、全部最多幾條（保底名額別把向量召回擠掉） */
export const PERSON_RECALL_PER_PERSON = 3;
export const PERSON_RECALL_MAX = 4;

/** 名字太短（一個字）容易誤中，不拿來比 */
const usableName = (value: string | undefined) => {
    const key = normalizeEntityKey(value || '');
    return Array.from(key).length >= 2 ? key : '';
};

/** 這段話裡提到了哪些人（名字或別名出現就算）；自己不算 */
export function mentionedPeople(text: string, people: RecallPerson[], ownerId?: string): string[] {
    const hay = normalizeEntityKey(text || '');
    if (!hay) return [];
    const out: string[] = [];
    for (const person of people) {
        if (!person.id || person.id === ownerId || out.includes(person.id)) continue;
        const keys = [person.name, ...(person.aliases || [])].map(usableName).filter(Boolean);
        if (keys.some(key => hay.includes(key))) out.push(person.id);
    }
    return out;
}

/** 記憶裡出現過的人（只有這些人值得去話裡找） */
export function peopleInMemories(nodes: MemoryNode[]): Set<string> {
    const ids = new Set<string>();
    for (const node of nodes) for (const id of node.aboutIds || []) ids.add(id);
    return ids;
}

/** 封存的記憶換成它所在事件盒的代表（摘要或活節點）；沒封存的就是自己 */
function representativeOf(nodes: MemoryNode[], eventBoxes: EventBox[]): (node: MemoryNode) => MemoryNode | undefined {
    const nodeMap = new Map(nodes.map(node => [node.id, node]));
    const boxMap = new Map(eventBoxes.map(box => [box.id, box]));
    return (node: MemoryNode): MemoryNode | undefined => {
        if (!node.archived) return node;
        const box = node.eventBoxId ? boxMap.get(node.eventBoxId) : undefined;
        if (!box) return undefined;
        const summary = box.summaryNodeId ? nodeMap.get(box.summaryNodeId) : undefined;
        if (summary && !summary.archived) return summary;
        for (const id of box.liveMemoryIds) {
            const live = nodeMap.get(id);
            if (live && !live.archived) return live;
        }
        return undefined;
    };
}

/**
 * 跟這幾個人有關的記憶：照重要性、再照新舊挑；封存的換成它所在事件盒的代表（摘要或活節點）。
 */
export function lookupPersonCandidates(
    personIds: string[],
    nodes: MemoryNode[],
    eventBoxes: EventBox[],
    perPerson: number = PERSON_RECALL_PER_PERSON,
    max: number = PERSON_RECALL_MAX,
): ExplicitEntityCandidate[] {
    if (personIds.length === 0) return [];
    const representative = representativeOf(nodes, eventBoxes);
    const picked = new Map<string, ExplicitEntityCandidate>();
    for (const personId of personIds) {
        const about = nodes
            .filter(node => node.aboutIds?.includes(personId) && !node.mergedInto)
            .sort((a, b) => (b.importance - a.importance) || (b.createdAt - a.createdAt));
        let taken = 0;
        for (const node of about) {
            if (taken >= perPerson) break;
            const rep = representative(node);
            if (!rep || picked.has(rep.id)) continue;
            picked.set(rep.id, { node: rep, matchSource: 'about_person', matchStrength: 0.9 });
            taken++;
        }
    }
    return [...picked.values()].slice(0, Math.max(0, max));
}

// ─── 別張卡那邊提到現在這張卡（2026-12-30） ───────────────────────────

/**
 * 別張身份卡那條線的記憶裡，提到「現在跟你說話的這張卡」的最多帶幾條。
 * Liora 回報：角色跟 A 卡聊到 B 卡的事，回頭跟 B 卡聊時完全不記得。整理好的記憶只有一份，
 * 但向量召回照 B 這一輪說的話找，A 那邊講 B 的事常常排不上；這幾條保底帶上（標籤照舊寫是跟誰的、B 不一定知道）。
 */
export const PERSONA_MENTION_MAX = 3;

export interface PersonaMentionTarget {
    /** 現在這條線的身份鍵 */
    currentKey: string;
    /** 主線的身份鍵（沒標身份的記憶算這條） */
    primaryKey: string;
    /** 現在這張卡的名字與別名 */
    names: string[];
}

/** 這段文字（或提到的人）有沒有說到這張卡 */
export function mentionsPersona(text: string, aboutNames: string[] | undefined, names: string[]): boolean {
    const keys = names.map(usableName).filter(Boolean);
    if (keys.length === 0) return false;
    if ((aboutNames || []).some(n => keys.includes(usableName(n)))) return true;
    const hay = normalizeEntityKey(text || '');
    return !!hay && keys.some(key => hay.includes(key));
}

/**
 * 別條線（不是現在這張卡）的記憶裡提到現在這張卡的：越新越先、同一天照重要性；封存的換成事件盒的代表。
 * 現在這張卡當時也在場的（`withPersonaKeys`）不算，那是一起經歷的事，向量召回本來就找得到。
 */
export function lookupPersonaMentionCandidates(
    target: PersonaMentionTarget,
    nodes: MemoryNode[],
    eventBoxes: EventBox[],
    max: number = PERSONA_MENTION_MAX,
): ExplicitEntityCandidate[] {
    if (!target.currentKey || target.names.length === 0 || max <= 0) return [];
    const representative = representativeOf(nodes, eventBoxes);
    const day = (ts: number) => Math.floor(ts / 86_400_000);
    const hits = nodes
        .filter(node => !node.mergedInto
            && (node.personaKey || target.primaryKey) !== target.currentKey
            && !(node.withPersonaKeys || []).includes(target.currentKey)
            && mentionsPersona(node.content, node.aboutNames, target.names))
        .sort((a, b) => (day(b.createdAt) - day(a.createdAt)) || (b.importance - a.importance) || (b.createdAt - a.createdAt));
    const picked = new Map<string, ExplicitEntityCandidate>();
    for (const node of hits) {
        if (picked.size >= max) break;
        const rep = representative(node);
        if (!rep || picked.has(rep.id)) continue;
        // 封存的換成事件盒代表後，代表要是現在這條線的，就不算「別人那邊說的」
        if ((rep.personaKey || target.primaryKey) === target.currentKey) continue;
        picked.set(rep.id, { node: rep, matchSource: 'about_person', matchStrength: 0.9 });
    }
    return [...picked.values()];
}
