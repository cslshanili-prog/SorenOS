/**
 * 使用情況頁的角色排行：把 summarizeUsage 給的對象清單換成畫面上的一行一行（照上游 SullyOS 改寫）。
 * 找不到對應角色的併成「已刪除的角色」，找不到的群併成「已刪除的群聊」，都不露編號。
 * 小號（altOf 指回本人的角色卡）併進本人那一行，列角色的地方不單獨列小號；本人刪了才照小號自己的名字列。
 */

import type { UsageObjectSummary } from './usageStats';
import { parsePairLineId } from './pairLine';

export interface UsageRankRow {
    key: string;
    kind: 'character' | 'group';
    /** 找得到的角色或群的 id；已刪除的那兩行沒有 */
    id: string | null;
    name: string;
    /** 這一行是找不到對應角色或群的紀錄併起來的 */
    deleted: boolean;
    messages: number;
    encounters: number;
    calls: number;
    /** 第一條私聊的時間；群聊沒有，是 null */
    firstChatAt: number | null;
}

export const DELETED_CHARACTER_LABEL = '已刪除的角色';
export const DELETED_GROUP_LABEL = '已刪除的群聊';

type Named = { id: string; name: string; altOf?: string };

/** 小號 → 本人；本人不在了就照小號自己（年度報告挑點評角色、數 TA 跟誰聊也用它） */
export function ownerResolver(characters: Named[]) {
    const byId = new Map(characters.map(c => [c.id, c]));
    return (id: string) => {
        const owner = byId.get(id)?.altOf;
        return owner && byId.has(owner) ? owner : id;
    };
}

/** 照條數由多到少排；已刪除的那兩行也照條數排，不固定放最後。 */
export function buildUsageRanking(objects: UsageObjectSummary[], characters: Named[], groups: Named[]): UsageRankRow[] {
    const names = {
        character: new Map(characters.map(c => [c.id, c.name])),
        group: new Map(groups.map(g => [g.id, g.name])),
    };
    const ownerOf = ownerResolver(characters);
    const rows = new Map<string, UsageRankRow>();
    for (const object of objects) {
        const id = object.kind === 'character' ? ownerOf(object.id) : object.id;
        const name = names[object.kind].get(id);
        const deleted = name === undefined;
        const key = deleted ? `deleted:${object.kind}` : `${object.kind}:${id}`;
        let row = rows.get(key);
        if (!row) {
            row = {
                key, kind: object.kind, id: deleted ? null : id, deleted,
                name: deleted ? (object.kind === 'group' ? DELETED_GROUP_LABEL : DELETED_CHARACTER_LABEL) : name,
                messages: 0, encounters: 0, calls: 0, firstChatAt: null,
            };
            rows.set(key, row);
        }
        row.messages += object.messages;
        row.encounters += object.encounters;
        row.calls += object.calls;
        const first = object.firstPrivateAt;
        if (first !== null && (row.firstChatAt === null || first < row.firstChatAt)) row.firstChatAt = first;
    }
    return [...rows.values()].sort((a, b) => b.messages - a.messages);
}

export interface PairRankRow {
    pairId: string;
    /** 兩個人的名字；刪掉的那位寫「已刪除的角色」 */
    names: [string, string];
    messages: number;
}

/** 角色私聊排行：線 id 是 pair~<小 id>~<大 id>，兩個都刪了的那對不列；小號照本人的名字寫，同一對併成一行。 */
export function buildPairRanking(pairs: { pairId: string; messages: number }[], characters: Named[]): PairRankRow[] {
    const names = new Map(characters.map(c => [c.id, c.name]));
    const ownerOf = ownerResolver(characters);
    const rows = new Map<string, PairRankRow>();
    for (const p of pairs) {
        const ids = parsePairLineId(p.pairId);
        if (!ids) continue;
        const [a, b] = [ownerOf(ids[0]), ownerOf(ids[1])].sort();
        const na = names.get(a);
        const nb = names.get(b);
        if (!na && !nb) continue;
        const key = `${a}~${b}`;
        const row = rows.get(key);
        if (row) row.messages += p.messages;
        else rows.set(key, { pairId: p.pairId, names: [na ?? DELETED_CHARACTER_LABEL, nb ?? DELETED_CHARACTER_LABEL], messages: p.messages });
    }
    return [...rows.values()].sort((x, y) => y.messages - x.messages);
}
