/**
 * Group Memory Palace — 群聊進成員的記憶宮殿（plans/memory-palace-detail.md 3.1）
 *
 * 跟公共話題盒同一段：群聊每成一盒（apps/GroupChat.tsx 的 createNextGroupTopicBox），
 * 就把這段原文照場景切好，一次請求替每個開了記憶宮殿的成員各用自己的「我」寫
 * （perspectiveExtraction.ts）；超過 6 位就拆成幾次、每次 6 位。存前檢查所有成員併成一次
 * （pipeline.storeMemoriesForOwners）。記憶帶 groupId／groupName 和來源 { kind: 'group', refId: groupId }。
 *
 * 寫好群記憶的成員，他私聊裡那張話題盒卡片標 palaceByGroup，私聊的記憶整理不再拿它寫一次。
 * 自己的水位線（localStorage＋assets 鏡像，取大的）：請求失敗或被截斷沒寫到的那段，下次成盒時接著寫。
 *
 * 刪除群時，調用 deleteGroupMemoriesByGroupId 清理所有相關記憶。
 */
import type { Message, CharacterProfile, GroupProfile } from '../../types';
import type { EmbeddingConfig, MemoryNode } from './types';
import type { LightLLMConfig } from './pipeline';
import { DB } from '../db';
import { MemoryNodeDB, MemoryVectorDB } from './db';
import { isMessageSemanticallyRelevant } from '../messageFormat';
import { charNameLine, charAliases, charOneLiner } from '../charIdentity';
import type { ExtractionPerson } from './extraction';
import { extractPerspectives, type PerspectiveOwner } from './perspectiveExtraction';
import type { MemoryWriteClock } from '../storyTimeMap';
import type { MemoStateUpdate, ParsedMemo } from './memos';
import { loadKnownMemosForOwners, memoStoryDate } from './memoStore';

/** 一次請求最多替幾位成員寫（再多就拆） */
export const GROUP_OWNERS_PER_CALL = 6;

const LOCAL_KEY = (groupId: string) => `mp_lastMsgId_group_${groupId}`;
const MIRROR_KEY = (groupId: string) => `mp_hwm_group_v1_${groupId}`;

const toId = (value: unknown): number => {
    const n = typeof value === 'number' ? value : parseInt(String(value ?? ''), 10);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
};

/** 群記憶寫到哪了（沒寫過＝null） */
export async function getGroupPalaceThrough(groupId: string): Promise<number | null> {
    let local: string | null = null;
    try { local = localStorage.getItem(LOCAL_KEY(groupId)); } catch { /* 讀不到就看鏡像 */ }
    let mirror: string | null = null;
    try { mirror = await DB.getAsset(MIRROR_KEY(groupId)); } catch { /* 沒有鏡像 */ }
    if (local === null && mirror === null) return null;
    return Math.max(toId(local), toId(mirror));
}

async function setGroupPalaceThrough(groupId: string, msgId: number): Promise<void> {
    try { localStorage.setItem(LOCAL_KEY(groupId), String(msgId)); } catch { /* 鏡像還在 */ }
    try { await DB.saveAsset(MIRROR_KEY(groupId), String(msgId)); } catch { /* localStorage 還在 */ }
}

/** 全局記憶宮殿配置（自己讀 localStorage，不調 pipeline.ts 的私有 getter） */
function readGlobalMemoryPalaceConfig(): { embedding?: EmbeddingConfig; lightLLM?: LightLLMConfig } {
    try {
        const raw = localStorage.getItem('os_memory_palace_config');
        if (!raw) return {};
        const cfg = JSON.parse(raw);
        return {
            embedding: cfg?.embedding?.baseUrl && cfg?.embedding?.apiKey ? cfg.embedding as EmbeddingConfig : undefined,
            lightLLM: cfg?.lightLLM?.baseUrl && cfg?.lightLLM?.apiKey ? cfg.lightLLM as LightLLMConfig : undefined,
        };
    } catch {
        return {};
    }
}

/** 成員自己設了 Embedding 用他的，沒有用全局的；都沒有＝null */
function embeddingFor(member: CharacterProfile, fallback?: EmbeddingConfig): EmbeddingConfig | null {
    const own = (member as any).embeddingConfig;
    if (own?.baseUrl && own?.apiKey) return own as EmbeddingConfig;
    return fallback || null;
}

/** 這位成員的群記憶會由群聊這條寫（開了記憶宮殿、副 API 與 Embedding 都設好了） */
export function groupPalaceCovers(member: CharacterProfile | undefined): boolean {
    if (!member?.memoryPalaceEnabled) return false;
    const cfg = readGlobalMemoryPalaceConfig();
    return !!cfg.lightLLM && !!embeddingFor(member, cfg.embedding);
}

/** 群裡一則訊息印成「名字: 內容」 */
export function groupLineOf(speakerOf: (m: Message) => string) {
    return (m: Message): string => {
        let content: string;
        if (m.type === 'image') content = '[圖片]';
        else if (m.type === 'emoji') content = '[表情包]';
        else if (m.type === 'transfer') content = `[紅包: ${m.metadata?.amount ?? ''}]`;
        else content = (m.content || '').trim();
        return `${speakerOf(m)}: ${content}`;
    };
}

/** 照順序每 size 位一組 */
export function chunkOwners<T>(owners: T[], size = GROUP_OWNERS_PER_CALL): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < owners.length; i += size) out.push(owners.slice(i, i + size));
    return out;
}

/**
 * 寫到哪一則：全部寫到＝這段最後一則；有沒寫到的＝它前面那一則（前面沒有就不動）
 */
export function nextGroupThrough(messages: Message[], uncoveredFromId: number | undefined, current: number): number {
    if (messages.length === 0) return current;
    if (uncoveredFromId === undefined) return Math.max(current, messages[messages.length - 1].id);
    const before = messages.filter(m => m.id < uncoveredFromId);
    return before.length ? Math.max(current, before[before.length - 1].id) : current;
}

// ─── 併發鎖：每個群同時只跑一個 ─────────────────
const processingLocks = new Set<string>();

export interface GroupPalaceInput {
    group: GroupProfile;
    /** 群成員（目前的） */
    members: CharacterProfile[];
    /** 這個群的訊息（旁觀時打的、只給用戶看的已經拿掉） */
    messages: Message[];
    /** 寫到這一則為止（含）：通常是剛成盒那一盒的最後一則 */
    throughId: number;
    /** 這個群從沒寫過群記憶時，從哪一則之後開始（之前的已經靠話題盒卡片進了私聊的記憶） */
    startAfterId: number;
    /** 群裡的你怎麼稱呼 */
    userLabel: string;
    /** 這則是誰說的（你那一行照當時用的卡寫名字） */
    speakerOf: (m: Message) => string;
    /** 認人用的名單（所有角色）；沒給就用成員 */
    people?: ReadonlyArray<ExtractionPerson>;
    /**
     * 群的故事時鐘（utils/groupChat/groupClock.ts，plans/time-system.md）：送去整理的行首時間、場景標頭、
     * 存前把「今天、昨天」換成日期都照它；不給照現實、一字不差
     */
    clock?: MemoryWriteClock;
    onProgress?: (stage: string) => void;
}

export interface GroupPalaceResult {
    stored: number;
    perMemberStored: Record<string, number>;
    /** 寫好群記憶的成員（話題盒卡片標 palaceByGroup 用） */
    writtenMemberIds: string[];
    through: number;
    reason?: 'lock' | 'no_config' | 'no_enabled_member' | 'nothing' | 'failed';
}

/**
 * 把這個群還沒寫的那段寫進開了記憶宮殿的成員宮殿。永遠不丟例外。
 */
export async function processGroupPalace(input: GroupPalaceInput): Promise<GroupPalaceResult> {
    const { group } = input;
    const empty = (reason: GroupPalaceResult['reason'], through = 0): GroupPalaceResult => ({
        stored: 0, perMemberStored: {}, writtenMemberIds: [], through, reason,
    });
    if (!group?.id) return empty('nothing');
    if (processingLocks.has(group.id)) return empty('lock');
    processingLocks.add(group.id);
    try {
        const cfg = readGlobalMemoryPalaceConfig();
        if (!cfg.lightLLM) return empty('no_config');
        const lightLLM = cfg.lightLLM;
        const owners = input.members
            .map(member => ({ member, embedding: embeddingFor(member, cfg.embedding) }))
            .filter((o): o is { member: CharacterProfile; embedding: EmbeddingConfig } => !!o.member.memoryPalaceEnabled && !!o.embedding);
        if (owners.length === 0) return empty('no_enabled_member');

        const stored = await getGroupPalaceThrough(group.id);
        const from = stored ?? input.startAfterId;
        const slice = input.messages
            .filter(m => m.id > from && m.id <= input.throughId)
            .filter(m => isMessageSemanticallyRelevant(m) || m.type === 'image' || m.type === 'emoji')
            .sort((a, b) => a.id - b.id);
        if (slice.length === 0) {
            if (stored === null || input.throughId > from) await setGroupPalaceThrough(group.id, Math.max(from, input.throughId));
            return empty('nothing', Math.max(from, input.throughId));
        }

        const people = input.people?.length ? input.people : input.members.map(m => ({ id: m.id, name: m.name, aliases: charAliases(m) }));
        const memberNames = input.members.map(m => charNameLine(m)).join('、');
        const intro = `下面是群聊【${group.name}】的聊天記錄。群成員：${memberNames}；${input.userLabel}（用戶）也在群裡。`;
        const lineOf = groupLineOf(input.speakerOf);
        const chunks = chunkOwners(owners);

        input.onProgress?.(`正在替 ${owners.length} 位成員整理【${group.name}】的群記憶...`);
        const byOwner: Record<string, MemoryNode[]> = {};
        const memosByOwner: Record<string, ParsedMemo[]> = {};
        const memoUpdatesByOwner: Record<string, MemoStateUpdate[]> = {};
        // 記事牆（plans/memory-memos.md）：群記憶跟主線同一套（不標身份卡），已經記得的小事也照主線挑
        const knownByOwner = await loadKnownMemosForOwners(owners.map(({ member }) => ({ id: member.id })));
        let uncoveredFromId: number | undefined;
        let anyOk = false;
        for (let i = 0; i < chunks.length; i++) {
            const chunk = chunks[i];
            const perspectiveOwners: PerspectiveOwner[] = chunk.map(({ member }) => ({
                id: member.id, name: member.name, aliases: charAliases(member),
                brief: charOneLiner(member).replace(/\s+/g, ' ').trim().slice(0, 80) || undefined,
            }));
            const result = await extractPerspectives({
                messages: slice,
                owners: perspectiveOwners,
                lineOf,
                setting: { kind: 'group', label: group.name, refId: group.id },
                intro,
                userLabel: input.userLabel,
                people,
                llm: lightLLM,
                meta: { appName: '記憶宮殿', purpose: `群記憶整理 · ${group.name}${chunks.length > 1 ? `（${i + 1}/${chunks.length}）` : ''}` },
                ...(input.clock ? { timeOf: input.clock.timeOf } : {}),
                ...(knownByOwner ? { memos: { knownByOwner, dateOf: memoStoryDate } } : {}),
            });
            if (!result.failed) anyOk = true;
            if (result.uncoveredFromId !== undefined) {
                uncoveredFromId = uncoveredFromId === undefined ? result.uncoveredFromId : Math.min(uncoveredFromId, result.uncoveredFromId);
            }
            for (const [id, nodes] of Object.entries(result.byOwner)) (byOwner[id] ||= []).push(...nodes);
            for (const [id, memos] of Object.entries(result.memosByOwner || {})) (memosByOwner[id] ||= []).push(...memos);
            for (const [id, ups] of Object.entries(result.memoUpdatesByOwner || {})) (memoUpdatesByOwner[id] ||= []).push(...ups);
        }
        if (!anyOk) return empty('failed', from);

        for (const nodes of Object.values(byOwner)) for (const node of nodes) {
            node.groupId = group.id;
            node.groupName = group.name;
        }
        const extracted = Object.values(byOwner).reduce((n, list) => n + list.length, 0);
        input.onProgress?.(`寫好 ${extracted} 條群記憶，正在存進成員的記憶宮殿...`);
        const { storeMemoriesForOwners } = await import('./pipeline');
        const outcomes = await storeMemoriesForOwners(
            owners.map(({ member, embedding }) => ({
                charId: member.id, charName: member.name, memories: byOwner[member.id] || [], embeddingConfig: embedding,
                ...(memosByOwner[member.id]?.length ? { memos: memosByOwner[member.id] } : {}),
                ...(memoUpdatesByOwner[member.id]?.length ? { memoUpdates: memoUpdatesByOwner[member.id] } : {}),
                ...(memosByOwner[member.id]?.length || memoUpdatesByOwner[member.id]?.length ? { memoLine: { groupId: group.id } } : {}),
            })),
            lightLLM,
            { bindEventBoxes: false, userName: input.userLabel, ...(input.clock ? { clock: input.clock } : {}) },
        );

        const perMemberStored: Record<string, number> = {};
        let total = 0;
        for (const { member } of owners) {
            const n = outcomes[member.id]?.stored || 0;
            perMemberStored[member.id] = n;
            total += n;
        }
        // 有人的沒存成（向量化失敗之類）：不丟，放進待存記憶，背景自動再存；水位線照樣往前（寫好的記憶都在）
        const failed = owners.filter(({ member }) => outcomes[member.id]?.error && (byOwner[member.id] || []).length > 0);
        if (failed.length) {
            const { queuePendingNodes } = await import('./pendingWrites');
            for (const { member } of failed) {
                await queuePendingNodes({
                    charId: member.id, charName: member.name, origin: 'group', label: `群聊【${group.name}】`,
                    nodes: byOwner[member.id], bindEventBoxes: false, userName: input.userLabel, embeddingRule: 'own-first',
                    ...(input.clock ? { clock: input.clock } : {}),
                    error: outcomes[member.id]?.error || '沒存成',
                });
            }
        }
        const through = nextGroupThrough(slice, uncoveredFromId, from);
        if (through > from) await setGroupPalaceThrough(group.id, through);
        const memosStored = owners.reduce((n, { member }) => n + (outcomes[member.id]?.memosStored || 0), 0);
        console.log(`✅ [GroupPalace] 群 ${group.name}：寫了 ${extracted} 條、存入 ${total} 條${memosStored ? `、記事 ${memosStored} 條` : ''}，寫到 ${from} → ${through}`);
        return {
            stored: total,
            perMemberStored,
            writtenMemberIds: owners.filter(({ member }) => !outcomes[member.id]?.error).map(({ member }) => member.id),
            through,
        };
    } catch (e: any) {
        console.warn(`❌ [GroupPalace] 群 ${group.name} 處理失敗: ${e?.message || e}`);
        return empty('failed');
    } finally {
        processingLocks.delete(group.id);
    }
}

/**
 * 刪除某個群的所有群記憶（成員各自存的那份一併清掉）
 *
 * 群被刪除時調用：掃描全表，刪除 groupId 匹配的 MemoryNode + 對應 MemoryVector。
 * 全表掃不快但刪群是低頻操作，可接受。
 */
export async function deleteGroupMemoriesByGroupId(groupId: string): Promise<{ deleted: number }> {
    if (!groupId) return { deleted: 0 };
    try {
        const all = await (async () => {
            // MemoryNodeDB 沒有 getAll；走通用 db 表名直查
            const db = await (await import('../db')).openDB();
            return new Promise<MemoryNode[]>((resolve, reject) => {
                const tx = db.transaction('memory_nodes', 'readonly');
                const req = tx.objectStore('memory_nodes').getAll();
                req.onsuccess = () => resolve(req.result || []);
                req.onerror = () => reject(req.error);
            });
        })();
        const targets = all.filter(n => n.groupId === groupId);
        if (targets.length === 0) return { deleted: 0 };
        for (const node of targets) {
            try {
                await MemoryNodeDB.delete(node.id);
                await MemoryVectorDB.delete(node.id);
            } catch (e: any) {
                console.warn(`🗑️ [GroupPalace] 刪除節點 ${node.id} 失敗: ${e.message}`);
            }
        }
        try { localStorage.removeItem(LOCAL_KEY(groupId)); } catch { /* 沒有就算了 */ }
        console.log(`🗑️ [GroupPalace] 刪除群 ${groupId} 的群記憶 ${targets.length} 條`);
        return { deleted: targets.length };
    } catch (e: any) {
        console.warn(`🗑️ [GroupPalace] 清理群記憶失敗: ${e.message}`);
        return { deleted: 0 };
    }
}
