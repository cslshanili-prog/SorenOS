/**
 * 一般私聊「清空、重新開始」（2026-12-01，用戶反饋：私聊想重來只能刪掉神經鏈接）。
 *
 * 只動這一條線（角色 × 這張身份卡），角色本身、人設、別條線都不動：
 * - 一定清：這條線上的私聊訊息（含通話、語音條）；見面的故事不動（在見面 App 裡各自管理）。
 *   指到舊訊息的上下文起點、隱藏起點一起歸零。
 * - 勾了「這條線的記憶」：日度記憶（神經鏈接的記憶）、記憶宮殿裡從這條線私聊來的（群聊來的不算）、
 *   角色對你的印象、精煉記憶、記憶宮殿與門牌的注入快照。
 * - 勾了「羈絆空間」：這段關係的羈絆空間整個刪掉（跟羈絆裡按刪除一樣）。
 */
import type { CharacterProfile, MemoryFragment, Message, UserProfile } from '../types';
import type { MemoryNode, RemoteVectorConfig } from './memoryPalace/types';
import { DB } from './db';
import { isDateMessage } from './dateStory';
import { lineArgOf } from './chatLine';
import { lineViewPersonaKey } from './userPersona';

export interface ChatRestartOptions {
    /** 這條線的記憶一起清 */
    memories: boolean;
    /** 這段關係的羈絆空間一起刪 */
    bond: boolean;
}

/** 這條線的你是哪張卡（主線用角色的 primaryPersonaKey） */
const lineKeyOf = (view: Pick<CharacterProfile, 'primaryPersonaKey'> & Partial<CharacterProfile>) =>
    lineViewPersonaKey(view as CharacterProfile) || view.primaryPersonaKey;

/** 記憶屬不屬於這條線：寫了卡鍵的照卡分；沒寫的是主線的 */
export const onThisLine = (personaKey: string | undefined, lineKey: string | undefined, primaryKey: string | undefined): boolean => {
    const isMain = !lineKey || lineKey === primaryKey;
    return personaKey ? personaKey === lineKey : isMain;
};

/** 記憶宮殿裡從這條線私聊來的節點（群聊來的不算） */
export const lineMemoryNodes = (nodes: MemoryNode[], lineKey: string | undefined, primaryKey: string | undefined): MemoryNode[] =>
    nodes.filter(n => !n.groupId && onThisLine(n.personaKey, lineKey, primaryKey));

/** 這條線的日度記憶 */
export const lineMemories = (memories: MemoryFragment[] | undefined, lineKey: string | undefined, primaryKey: string | undefined): MemoryFragment[] =>
    (memories || []).filter(m => onThisLine(m.personaKey, lineKey, primaryKey));

/** 要刪的訊息：這條線上的，見面的除外 */
export const restartMessageIds = (msgs: Message[]): number[] => msgs.filter(m => !isDateMessage(m)).map(m => m.id);

/** 這條線上要歸零的欄位（line 欄位，交給 updateLine） */
export const restartLinePatch = (opts: ChatRestartOptions): Partial<CharacterProfile> => ({
    contextUserStartMessageId: undefined,
    hideBeforeMessageId: undefined,
    ...(opts.memories ? {
        impression: undefined, refinedMemories: undefined, activeMemoryMonths: undefined,
        memoryPalaceInjection: undefined, roomPlatesInjection: undefined,
    } : {}),
});

export interface ChatRestartCounts {
    messageCount: number;
    memoryCount: number;
    nodeCount: number;
}

/** 刪之前先算一下會刪多少（警示頁上寫給用戶看） */
export async function countChatRestart(view: CharacterProfile): Promise<ChatRestartCounts> {
    const msgs = await DB.getMessagesByCharId(lineArgOf(view), true);
    const lineKey = lineKeyOf(view);
    let nodeCount = 0;
    try {
        const { MemoryNodeDB } = await import('./memoryPalace/db');
        nodeCount = lineMemoryNodes(await MemoryNodeDB.getByCharId(view.id), lineKey, view.primaryPersonaKey).length;
    } catch { /* 沒開記憶宮殿 */ }
    return {
        messageCount: restartMessageIds(msgs).length,
        memoryCount: lineMemories(view.memories, lineKey, view.primaryPersonaKey).length,
        nodeCount,
    };
}

/**
 * 真的清。updateCharacter 改角色卡頂層（日度記憶），updateLine 改這條線的欄位。
 * 回傳刪掉的訊息 id（呼叫端拿去清語音快取、重新載入）。
 */
export async function restartChatLine(args: {
    view: CharacterProfile;
    options: ChatRestartOptions;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    updateCharacter: (id: string, updates: Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>)) => void;
    updateLine: (view: Pick<CharacterProfile, 'id'>, updates: Partial<CharacterProfile>) => void;
    remoteVectorConfig?: RemoteVectorConfig;
}): Promise<number[]> {
    const { view, options } = args;
    const lineKey = lineKeyOf(view);
    const primaryKey = view.primaryPersonaKey;

    // 1. 這條線的訊息（見面的不動）
    const msgs = await DB.getMessagesByCharId(lineArgOf(view), true);
    const ids = restartMessageIds(msgs);
    if (ids.length) await DB.deleteMessages(ids);

    // 2. 記憶
    if (options.memories) {
        const { MemoryNodeDB } = await import('./memoryPalace/db');
        const { deleteMemoryNodeFully } = await import('./memoryPalace/nodeDeletion');
        for (const node of lineMemoryNodes(await MemoryNodeDB.getByCharId(view.id), lineKey, primaryKey)) {
            await deleteMemoryNodeFully(node, { archiveChoice: 'delete', remoteVectorConfig: args.remoteVectorConfig });
        }
        args.updateCharacter(view.id, cur => ({
            memories: (cur.memories || []).filter(m => !onThisLine(m.personaKey, lineKey, primaryKey)),
        }));
    }
    args.updateLine(view, restartLinePatch(options));

    // 3. 羈絆空間
    if (options.bond) {
        const { bondIdForChar } = await import('./bond/model');
        const { resolveSpace } = await import('../components/bond/space');
        const { deleteBondSpace } = await import('../components/bond/spaceRun');
        const space = resolveSpace(bondIdForChar(view), args.characters, args.profileBase, () => true);
        if (space) {
            await deleteBondSpace(space, { updateCharacter: args.updateCharacter as any, remoteVectorConfig: args.remoteVectorConfig as any });
        }
    }
    return ids;
}
