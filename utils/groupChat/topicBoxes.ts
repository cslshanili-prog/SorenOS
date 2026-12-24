import { charNameLine, charOneLiner } from '../charIdentity';
import type { CharacterProfile, GroupProfile, GroupTopicBox, Message } from '../../types';
import { isMessageSemanticallyRelevant } from '../messageFormat';
import { messageLogText } from './format';

/** 最近幾條留原文（熱區），跟群設定的 privateContextCap 是同一個數：私聊看得到的就是還沒成盒的 */
export const GROUP_TOPIC_HOT_ZONE_DEFAULT = 80;
export const GROUP_TOPIC_HOT_ZONE_MIN = 20;
export const GROUP_TOPIC_HOT_ZONE_MAX = 500;
/** 熱區以前累計幾條成一盒 */
export const GROUP_TOPIC_THRESHOLD_DEFAULT = 50;
export const GROUP_TOPIC_THRESHOLD_MIN = 10;
export const GROUP_TOPIC_THRESHOLD_MAX = 200;
export const GROUP_TOPIC_PROCESS_RATIO = 0.85;
export const GROUP_TOPIC_MAX_BATCH = 200;

export type GroupTopicSettings = { hotZone: number; threshold: number };

const clampInt = (v: unknown, min: number, max: number, fallback: number): number => {
    const n = typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : fallback;
    return Math.min(max, Math.max(min, n));
};

/** 這個群的熱區與成盒條數（沒設照預設、超出範圍夾回來）。 */
export function groupTopicSettings(group: Pick<GroupProfile, 'privateContextCap' | 'topicArchiveThreshold'> | null | undefined): GroupTopicSettings {
    return {
        hotZone: clampInt(group?.privateContextCap, GROUP_TOPIC_HOT_ZONE_MIN, GROUP_TOPIC_HOT_ZONE_MAX, GROUP_TOPIC_HOT_ZONE_DEFAULT),
        threshold: clampInt(group?.topicArchiveThreshold, GROUP_TOPIC_THRESHOLD_MIN, GROUP_TOPIC_THRESHOLD_MAX, GROUP_TOPIC_THRESHOLD_DEFAULT),
    };
}

/**
 * 私聊「近期群活動」從這個群取幾條還沒成盒的：熱區＋成盒條數。
 * 自動整理時還沒成盒的不會超過這個數，所以角色私聊裡群聊不會有看不到的空檔。
 */
export function privateGroupContextWindow(group: Pick<GroupProfile, 'privateContextCap' | 'topicArchiveThreshold'> | null | undefined): number {
    const { hotZone, threshold } = groupTopicSettings(group);
    return hotZone + threshold;
}

export type GroupTopicBatch = {
    messages: Message[];
    pendingCount: number;
    hotZoneCount: number;
};

/** 只規劃公共成盒範圍；最近 hotZone 條永遠保留為原文熱區。 */
export function planGroupTopicBatch(
    allMessages: Message[],
    archivedThroughMessageId: number = 0,
    force: boolean = false,
    settings: GroupTopicSettings = groupTopicSettings(null),
): GroupTopicBatch | null {
    const { hotZone, threshold: autoThreshold } = settings;
    const semantic = allMessages
        .filter(isMessageSemanticallyRelevant)
        .sort((a, b) => a.id - b.id);
    if (semantic.length <= hotZone) return null;
    const hotZoneStartId = semantic[semantic.length - hotZone].id;
    const pending = semantic.filter(m => m.id > archivedThroughMessageId && m.id < hotZoneStartId);
    const threshold = force ? 1 : autoThreshold;
    if (pending.length < threshold) return null;
    const processCount = Math.min(
        force ? pending.length : Math.ceil(pending.length * GROUP_TOPIC_PROCESS_RATIO),
        GROUP_TOPIC_MAX_BATCH,
    );
    return {
        messages: pending.slice(0, processCount),
        pendingCount: pending.length,
        hotZoneCount: Math.min(hotZone, semantic.length),
    };
}

export function groupTopicPendingCount(
    allMessages: Message[],
    archivedThroughMessageId: number = 0,
    hotZone: number = GROUP_TOPIC_HOT_ZONE_DEFAULT,
): number {
    const semantic = allMessages.filter(isMessageSemanticallyRelevant).sort((a, b) => a.id - b.id);
    if (semantic.length <= hotZone) return 0;
    const hotZoneStartId = semantic[semantic.length - hotZone].id;
    return semantic.filter(m => m.id > archivedThroughMessageId && m.id < hotZoneStartId).length;
}

export function buildGroupTopicPrompt(
    group: GroupProfile,
    batch: Message[],
    characters: CharacterProfile[],
    userName: string,
    /** 你那一行照訊息上記的身份卡寫名字（關係線第 5 批）；不給就一律 userName */
    userNameOf?: (m: Message) => string,
    /** 成員各自私下認識的人不同時的說明（utils/groupChat/knownPeople.ts 的 buildKnownPeopleSummaryNote） */
    knownPeopleNote: string = '',
    /**
     * 群有故事時鐘時每行前面的時間（utils/groupChat/groupClock.ts 的 groupTopicTimeLabel），回空字串＝不標（時間停著）。
     * 不給照現實、一字不差
     */
    timeLabel?: (m: Message) => string,
): string {
    const nameOf = (m: Message) => m.role === 'user'
        ? (userNameOf ? userNameOf(m) : userName)
        : (characters.find(c => c.id === m.charId)?.name || '未知成員');
    const participants = group.members.map(id => characters.find(c => c.id === id)?.name).filter(Boolean).join('、');
    // 只給總結機角色語義資料，不傳頭像/立繪/房間圖片等媒體字段，避免 base64 撐爆請求。
    const memberProfiles = group.members.map(id => characters.find(c => c.id === id)).filter(Boolean).map(char => {
        const c = char as CharacterProfile;
        return `### ${charNameLine(c)}（${c.id}）\n角色簡介：${charOneLiner(c) || '無'}\n核心設定：${c.systemPrompt || '無'}\n世界觀：${c.worldview || '無'}\n寫作人格：${c.writerPersona || '無'}\n核心記憶：${c.refinedMemories ? JSON.stringify(c.refinedMemories) : '無'}`;
    }).join('\n\n');
    const logs = batch.map(m => {
        if (timeLabel) {
            const label = timeLabel(m);
            return `${label ? `[${label}] ` : ''}${nameOf(m)}: ${messageLogText(m)}`;
        }
        const time = new Date(m.timestamp).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
        return `[${time}] ${nameOf(m)}: ${messageLogText(m)}`;
    }).join('\n');
    return `你是群聊檔案整理員。請把下面一段已經離開近期上下文的群聊，整理成一張所有成員共享的“公共話題盒”。

群名：${group.name}
成員：${participants}
用戶：${userNameOf ? [...new Set(batch.filter(m => m.role === 'user').map(userNameOf))].join('、') || userName : userName}${userNameOf && new Set(batch.filter(m => m.role === 'user').map(userNameOf)).size > 1 ? '（是不同的人）' : ''}${knownPeopleNote}

## 全體成員資料
這些資料只用於準確理解每個人的身份、關係和說話含義；總結仍必須保持群體共享的客觀視角。
${memberProfiles}

要求：
1. 使用客觀第三人稱，準確區分每個發言者，不站在任何單一角色視角。
2. 保留關鍵話題、約定、衝突、共同經歷、群內梗和情緒變化；不要逐句複述。
3. 標題 6–18 字；總結 100–500 字。瑣碎內容可以簡短，但不能編造。
4. 這張盒子會同時進入本群長期上下文，並作為卡片送到每位成員私聊。
5. 嚴格只輸出 JSON：{"title":"...","summary":"..."}
群聊原文：
${logs.slice(0, 30000)}`;
}

export function buildGroupTopicContext(group: GroupProfile): string {
    const boxes = group.topicBoxes || [];
    if (boxes.length === 0) return '';
    const body = boxes.slice(-20).map(box => `- 【${box.title}】${box.summary}`).join('\n');
    return `\n### 【${group.name} · 公共話題盒】\n以下是本群已歸檔的共同經歷，所有成員都知道；需要時自然承接，不要逐條複述。\n${body}\n`;
}

export function makeGroupTopicBox(group: GroupProfile, batch: Message[], title: string, summary: string): GroupTopicBox {
    const now = Date.now();
    return {
        id: `group-topic-${now}-${Math.random().toString(36).slice(2, 7)}`,
        groupId: group.id,
        title: title.trim() || '一段群聊回憶',
        summary: summary.trim(),
        sourceStartMessageId: batch[0].id,
        sourceEndMessageId: batch[batch.length - 1].id,
        messageCount: batch.length,
        participants: Array.from(new Set(batch.map(m => m.charId).filter(Boolean))),
        deliveredMemberIds: [...group.members],
        createdAt: now,
        updatedAt: now,
    };
}
