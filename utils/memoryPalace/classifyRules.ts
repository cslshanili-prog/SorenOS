/**
 * 一條記憶放哪個房間、什麼心情、哪些標籤：提取記憶的規則 6～9 和「送進來的總結順便分類」共用這一份。
 *
 * 2026-12-21 Liora：見面總結「送到記憶宮殿」後，標籤只有「見面、線下故事、故事名」，跟內文無關；
 * 房間、重要性、心情也是寫死的。總結送進來時本來就要問一次重複與關聯（nearDuplicate.ts），
 * 現在同一次請求照內容分類（classify），規則跟提取記憶同一套，不另打一次。
 *
 * 改這裡＝提取記憶的提示詞跟著改。
 */

import type { MemoryEntity, MemoryNode, MemoryRoom } from './types';

export const MEMORY_ROOMS: MemoryRoom[] = [
    'living_room', 'bedroom', 'study', 'user_room',
    'self_room', 'attic', 'windowsill',
];

export const MEMORY_MOODS = [
    'happy', 'sad', 'angry', 'anxious', 'tender', 'excited',
    'peaceful', 'confused', 'hurt', 'grateful', 'nostalgic', 'neutral',
] as const;

/** 房間怎麼分（提取規則 6 底下那幾行；「我」是記憶的主人） */
export function roomRuleLines(userLabel: string): string {
    return `   - living_room：**日常瑣事**（不涉及重要人際關係、也不涉及深層情感）。天氣、吃啥、隨口吐槽放這裡；我跟別人之間的日常往來也放這裡。
   - bedroom：${userLabel}和我之間的親密情感、深層羈絆、感動時刻
   - study：工作、學習、技能、職業相關
   - user_room：關於${userLabel}的**一切個人信息和人際事件**——生日/習慣/喜好/性格/成長經歷/情緒模式，**以及${userLabel}的家人、親戚、朋友、同事相關的一切事件**（家人健康、家庭聚會、家庭矛盾、外公外婆/父母/兄弟姐妹的故事、朋友交往、同事衝突等）。這些事件即便是"一次性"的，也應進 user_room 而不是 living_room，因為它們構成了${userLabel}的社會關係底色。
   - self_room：我自身的成長、認同變化；讓我改變的、我跟別人之間重要的關係變化
   - attic：未解決的矛盾、困惑、受到的傷害（包括我跟別人之間的）
   - windowsill：我的期盼、我們的目標、對未來的憧憬`;
}

/** 情感座標怎麼給（提取規則 8 底下那幾行） */
export const VA_RULE_LINES = `   - valence（效價）：-1（極痛苦）→ +1（極愉悅）
   - arousal（喚醒度）：-1（極平靜）→ +1（極激烈）
   參考："開心"約 (0.7, 0.5)，"平靜"約 (0.5, -0.6)，"失落"約 (-0.5, -0.4)，"焦慮"約 (-0.6, 0.7)，"憤怒"約 (-0.7, 0.8)。`;

/** 明確實體怎麼列（提取規則 9 的後半；開了 recallRouter 才教） */
export const ENTITY_RULE = `**明確實體**（entities）：把對話中明確出現的人名、暱稱、地點、組織、項目、產品、帳號或域名單獨列出。只收錄專名，不要寫“朋友”“他”“那個項目”等泛稱，也不要猜別名。格式為 {"name":"霧嵐","type":"person"}（虛構示例）。`;

const ENTITY_TYPES = new Set<NonNullable<MemoryEntity['type']>>([
    'person', 'place', 'organization', 'project', 'product', 'account', 'domain', 'other',
]);

/** 讀模型列的明確實體：專名至少兩個字、照名字去重、最多 12 個 */
export function parseMemoryEntities(value: unknown): MemoryEntity[] {
    if (!Array.isArray(value)) return [];
    const seen = new Set<string>();
    const result: MemoryEntity[] = [];
    for (const raw of value) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;
        const name = typeof item.name === 'string' ? item.name.trim().slice(0, 80) : '';
        const key = name.normalize('NFKC').toLocaleLowerCase();
        if (name.length < 2 || !key || seen.has(key)) continue;
        seen.add(key);
        const entity: MemoryEntity = { name };
        if (ENTITY_TYPES.has(item.type as NonNullable<MemoryEntity['type']>)) {
            entity.type = item.type as NonNullable<MemoryEntity['type']>;
        }
        result.push(entity);
        if (result.length >= 12) break;
    }
    return result;
}

// ─── 送進來的總結順便分類 ──────────────────────────

export interface MemoryClassify {
    /** 房間規則裡用戶叫什麼；沒給寫「用戶」 */
    userLabel?: string;
    /** 重要性夾在這個範圍（總結是一整段整理過的經過，不會是一句瑣事） */
    importance?: [number, number];
    /** 順便列明確實體（跟提取同一個開關：recallRouter） */
    entities?: boolean;
}

/** 模型照內容給的分類；讀不懂的欄位不在裡面（呼叫的人照原本的值） */
export interface MemoryMeta {
    room?: MemoryRoom;
    importance?: number;
    mood?: string;
    valence?: number;
    arousal?: number;
    /** 照內容寫的標籤（不含固定帶的那幾個） */
    tags?: string[];
    entities?: MemoryEntity[];
}

/** 每條都一樣、跟內容無關的詞：不算內容標籤 */
const GENERIC_TAGS = new Set(['見面', '線下故事', '線下', '總結', '劇情摘要', '故事總覽', '摘要', '記憶', '角色私聊', '回憶']);
const MAX_CONTENT_TAGS = 5;

const clampVA = (x: number): number => (Number.isNaN(x) ? 0 : Math.max(-1, Math.min(1, x)));

/** 讀模型回覆裡那一項的分類欄位 */
export function parseMemoryMeta(row: Record<string, unknown>, classify: MemoryClassify = {}): MemoryMeta | undefined {
    const meta: MemoryMeta = {};
    if (typeof row.room === 'string' && MEMORY_ROOMS.includes(row.room.trim() as MemoryRoom)) meta.room = row.room.trim() as MemoryRoom;
    const importance = typeof row.importance === 'number' ? row.importance : typeof row.importance === 'string' ? Number(row.importance) : NaN;
    if (Number.isFinite(importance)) {
        const [lo, hi] = classify.importance || [1, 10];
        meta.importance = Math.max(lo, Math.min(hi, Math.round(importance)));
    }
    if (typeof row.mood === 'string' && (MEMORY_MOODS as readonly string[]).includes(row.mood.trim())) meta.mood = row.mood.trim();
    if (typeof row.valence === 'number') meta.valence = clampVA(row.valence);
    if (typeof row.arousal === 'number') meta.arousal = clampVA(row.arousal);
    if (Array.isArray(row.tags)) {
        const tags: string[] = [];
        for (const raw of row.tags) {
            const tag = typeof raw === 'string' ? raw.replace(/^#+/, '').trim() : '';
            if (!tag || tag.length > 24 || GENERIC_TAGS.has(tag) || tags.includes(tag)) continue;
            tags.push(tag);
            if (tags.length >= MAX_CONTENT_TAGS) break;
        }
        if (tags.length > 0) meta.tags = tags;
    }
    if (classify.entities) {
        const entities = parseMemoryEntities(row.entities);
        if (entities.length > 0) meta.entities = entities;
    }
    return Object.keys(meta).length > 0 ? meta : undefined;
}

/**
 * 把分類套到還沒存的那條記憶上：房間、重要性、心情、座標照模型的；
 * 標籤是原本固定帶的（見面、線下故事、故事名…）在前，內容標籤接在後面。
 */
export function applyMemoryMeta(node: MemoryNode, meta: MemoryMeta): void {
    if (meta.room) node.room = meta.room;
    if (meta.importance !== undefined) node.importance = meta.importance;
    if (meta.mood) node.mood = meta.mood;
    if (meta.valence !== undefined) node.valence = meta.valence;
    if (meta.arousal !== undefined) node.arousal = meta.arousal;
    if (meta.tags?.length) node.tags = [...node.tags, ...meta.tags].filter((tag, index, all) => tag && all.indexOf(tag) === index);
    if (meta.entities?.length) node.entities = meta.entities;
}
