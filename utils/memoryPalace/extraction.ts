/**
 * Memory Palace — 記憶提取 (Memory Extraction)
 *
 * 從聊天消息緩衝區提取 MemoryNode 數組，供後續向量化和 EventBox 綁定。
 * 不同重要性對應不同的記憶詳細程度。
 */

import type { Message } from '../../types';
import type { MemoryNode, MemoryRoom, MemorySource } from './types';
import type { LightLLMConfig } from './pipeline';
import { safeFetchJson } from '../safeApi';
import { safeParseJsonArray } from './jsonUtils';
import { buildSARMemoryBoundaryInstruction, buildStoryMirrorBoundaryInstruction, formatMessageForPrompt } from '../messageFormat';
import { readRecallRuntimeSnapshot } from './trace';
import { hasRelativeTime, hasMatchingRelativeSource } from './relativeTime';
import { getLocalDateKey, parseLocalDateKey } from '../localDate';
import { memoryCalendarFor, memoryClockStamp, memoryWorldYmdToStory, type MemoryCalendar } from '../memoryCalendar';
import { matchPerson, personKey } from '../personMatch';
import { ENTITY_RULE, MEMORY_MOODS, MEMORY_ROOMS, VA_RULE_LINES, parseMemoryEntities, roomRuleLines } from './classifyRules';
import {
    clipMessageText, packSceneWindows, sceneHeader, splitIntoScenes,
    type MemoryScene, type SceneKind,
} from './scenes';
import {
    buildKnownMemosBlock, buildMemoRules, innerVoiceOf, isMemoItem, parseMemoItems, parseMemoStateUpdates,
    type KnownMemoRef, type MemoStateUpdate, type ParsedMemo,
} from './memos';

function generateId(): string {
    return `mn_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

// ─── 共用的 prompt 規則部分 ──────────────────────────
//
// 設計決策（2026-04）：palace extraction 的提示詞**完全固定**，不會被用戶
// 在"記憶歸檔設置"裡選的模板影響。那裡的模板只作用於手動歸檔路徑
// （Chat.tsx handleFullArchive / Character.tsx handleBatchSummarize /
// handleForceArchiveDate）。
// 理由：palace 產出的 memory.content 要參與向量檢索，風格化（"末尾加喵"之類）
// 會讓 embedding 語義輕微漂移。保持 palace 內置風格穩定，手動歸檔路徑提供
// 風格化的自由度——職責分離。

function buildRulesBlock(charName: string, userLabel: string, includeEntities: boolean): string {
    const entityRule = includeEntities
        ? `.
   ${ENTITY_RULE}`
        : '';
    return `## 規則

1. **一條記一件事，一件事屬於一場**：對話已經照場景分好（### 場景 S1、S2…）。每條記憶寫一件具體的事，寫明它發生在哪一場（scene）。寫清楚：什麼時候、在哪裡（場景裡有就寫）、誰做了什麼說了什麼、具體的細節（東西、地名、數字、動作），可以照抄 1–3 句關鍵的原話（用「」括起來），以及我當下的感受或反應。起因、經過、結果放在同一條裡，事件脈絡完整，不要掐頭去尾。
   不要寫「我們聊得很開心」「度過了美好的時光」「彼此更了解了」這種換到哪件事都通用的空話——寫出是哪句話、哪個動作讓我這麼覺得。

2. **長度照重要性**（寧可寫完整，不要壓成一句話）：
   - 重要性 1–4：30–80 字，事實加上一個具體細節
   - 重要性 5–7：100–250 字，經過、細節、原話、我的感受
   - 重要性 8–10：250–500 字，完整敘事（起因→經過→結果→我的感受／之後的影響），保留關鍵原話

3. **人稱**：一律用 ${charName} 的第一人稱「我」。${userLabel}直接寫「${userLabel}」；其他人（朋友、配角、別的角色）寫他們的名字。
   **先分清是誰**：每行開頭的 [名字] 是說那句話（寫那段）的人。[${userLabel}] 那行裡的"我"是${userLabel}，要寫成"${userLabel}"，絕不能寫成我；引號裡的"我"屬於說那句話的人；其他人保留原名，不要改成"我"或"${userLabel}"。只有 ${charName} 自己說的、做的才是"我"。
   例：
   - 跟${userLabel}："12月3日晚上在舊書店，${userLabel}翻到一本詩集，指著扉頁問我「這是不是你的字」。我愣了一下才承認是十年前寫的。${userLabel}笑我字醜，卻偷偷把那一頁拍了下來。我嘴上抱怨，心裡其實很高興被記住。"
   - 跟別人："12月5日我跟阿哲在練習室吵了一架，他說我「只會照譜彈，沒有自己的東西」。我當場摔門走了，晚上冷靜下來才承認他說中了一部分。"
   - 我自己："12月6日下午我一個人去了海邊，把那封一直沒寄出的信燒了。火很小，風一吹就散了，我站了很久才走。"

4. **條數照場景**：每一場的標頭寫了「通常寫幾條」，那是參考，不是上限——事情多就多寫，純閒聊、什麼都沒發生的場景可以一條都不寫。每一場分開看，不要把好幾場的事混成一條。**同一場裡同一件事只寫一條**：不要拆成好幾條碎片、又另外寫一條總結，也不要換個角度再寫一次。不同場的事就算相關也各寫各的（後一條用 sameAs 指回前一條）。

5. **別人的事也要記**：我跟其他角色、配角之間發生的事，我聽說的別人的事，就算跟${userLabel}無關也要記，照樣寫清楚是誰、發生了什麼。不要只挑跟${userLabel}有關的部分記。

6. **房間分配**（凡是涉及${userLabel}的家人/朋友/同事等人際關係，**一律進 user_room**，哪怕只是一次具體事件）：
${roomRuleLines(userLabel)}

7. **情緒標籤**（mood）：${MEMORY_MOODS.join(', ')}
8. **情感座標**（valence, arousal）：在 mood 之外，還要給出二維情感座標供後續情感推理。
${VA_RULE_LINES}
9. **標籤**（tags）：提取 2-5 個關鍵詞標籤${entityRule}
10. **場景與人**（scene, people，必填）：scene 寫這件事發生在哪一場（如 "S2"）；people 列出這條記憶裡出現的人的名字（照對話裡的叫法，不含我自己；沒有別人就寫 []）。
11. **便利貼置頂**（pinDays，可選）：如果這條記憶包含**有時效性的、近期需要持續記住的信息**，設置置頂天數（1-30天）。置頂期間每次對話都會想起這件事。適用場景：
   - 時間段狀態："${userLabel}這週出差" → pinDays: 7
   - 近期事件："${userLabel}12月15日考試" → pinDays: 3
   - 臨時約定："${userLabel}讓我這幾天提醒TA喝水" → pinDays: 5
   - 身體狀態："${userLabel}感冒了" → pinDays: 5
   不適用：長期事實（生日、喜好）、已經過去的事件、情感記憶。大多數記憶不需要置頂。

**日期標註（date，必填）**：每條消息前綴都帶了 \`[YYYY-MM-DD HH:MM]\` 時間戳。每條記憶必須根據**該事件實際發生的那一天**填 date 字段（"YYYY-MM-DD"），而不是套用整批的某一天。同一批對話跨多天時，跨日的記憶要分別標各自的日期。

**content 裡不寫相對時間**：不要寫「今天、昨天、前天、明天、後天、今晚、昨晚、這週、上週、剛剛、最近、前幾天、幾天前」這類說法。這條記憶會在幾週、幾個月以後才被想起，到時候「昨天」指的就是錯的那天。要提時間就照訊息行首的日期寫成日期（如「12月1日」「12月第一週」「12月1日晚上」），不重要的時間直接省略。原話裡說的「昨天」，要換算成**說那句話的那天**的前一天。
   例：12月3日的訊息裡${userLabel}說「我昨天發燒了」→ 寫成「${userLabel}12月2日發燒了」，不寫「${userLabel}昨天發燒了」。`;
}

/** 主規則之後接的事件盒、便利貼規則從幾號開始（buildRulesBlock 有 11 條） */
const EXTRA_RULE_START = 12;

/** 一則訊息在故事時間線上的時刻（utils/storyTimeMap.ts 的 MemoryWriteClock.timeOf；沒給照現實） */
export type MessageTimeOf = (m: Message) => number;

/**
 * 一則訊息送給模型的那一行（不含 [M#] 編號）；切場景、算字數都用它。
 * timeOf：故事的時鐘，行首寫故事裡的時刻（2026-12-21 Liora：見面設在 12/5，記憶卻寫成現實那天）
 */
export function extractionLineText(m: Message, charName: string, userLabel: string, timeOf?: MessageTimeOf, innerVoice?: boolean, calendar?: MemoryCalendar): string {
    const clipped = clipMessageText(formatMessageForPrompt(m, charName, userLabel));
    // 記事牆開著時，角色回覆後面接當時的心聲（只拿來寫「我想到的」，plans/memory-memos.md 1.2）
    const voice = innerVoice ? innerVoiceOf(m) : '';
    const body = voice ? `${clipped}\n〔心聲〕${voice}` : clipped;
    const ts = m.timestamp;
    if (!ts || ts <= 0) return body;
    // 架空曆法的世界行首寫時間線的日子（utils/memoryCalendar.ts），跟「現在是」同一套；沒有曆法一字不差
    return `[${memoryClockStamp(timeOf ? timeOf(m) : ts, calendar)}] ${body}`;
}

export interface ScenePlanOptions {
    /** 整批都是同一種東西（交換日記）時蓋過訊息自己的來源 */
    sceneOverride?: { kind: SceneKind; label?: string; refId?: string };
    /** 見面的故事名之類，照 `${kind}:${refId}` 查 */
    sceneLabels?: Record<string, string>;
    /** 一窗最多多少字（測試用；預設 EXTRACT_WINDOW_CHARS） */
    windowChars?: number;
    /** 故事的時鐘：行首、場景標頭寫故事裡的時刻，模型回的日期照它對回現實（沒給照現實、一字不差） */
    timeOf?: MessageTimeOf;
    /** 角色回覆後面接〔心聲〕（記事牆開著、只有一個人的整理才帶，plans/memory-memos.md 1.2） */
    innerVoice?: boolean;
    /**
     * 行首、場景時間照哪套曆法寫（utils/memoryCalendar.ts；模型回的 date 照它換回公元）。
     * 沒有這個欄位＝整理時照這個角色的世界找；明寫 undefined＝公元
     */
    calendar?: MemoryCalendar;
}

/** 一批訊息切成場景（照 id 排好的） */
export function planExtractionScenes(messages: Message[], charName: string, userLabel: string, options: ScenePlanOptions = {}): MemoryScene[] {
    return splitIntoScenes(messages, {
        textOf: m => extractionLineText(m, charName, userLabel, options.timeOf, options.innerVoice, options.calendar),
        override: options.sceneOverride,
        maxChars: options.windowChars,
        labelFor: options.sceneLabels
            ? source => (source.refId ? options.sceneLabels![`${source.kind}:${source.refId}`] : undefined)
            : undefined,
    });
}

/** 一批訊息 → 一窗一窗（每窗是一次請求，場景不拆到兩窗） */
export function planExtractionWindows(messages: Message[], charName: string, userLabel: string, options: ScenePlanOptions = {}): MemoryScene[][] {
    return packSceneWindows(planExtractionScenes(messages, charName, userLabel, options), options.windowChars);
}

/** 照場景排的對話原文；每則帶 [時間] [M#]，M 編號在這一次請求裡連續（補齊過往的記事也用這一份，memoBackfill.ts） */
export function buildConversationText(scenes: MemoryScene[], charName: string, userLabel: string, timeOf?: MessageTimeOf, innerVoice?: boolean, countHint = true, calendar?: MemoryCalendar): string {
    // [YYYY-MM-DD HH:MM]：沒有它模型看不到日期，跨日的記憶會被壓到同一天。
    // [M#]：漏網的相對時間靠它找回說那句話的那天（plans/memory-palace-cleanup.md 2.1）。
    let index = 0;
    return scenes.map(scene => {
        const lines = scene.messages.map(m => {
            const line = extractionLineText(m, charName, userLabel, timeOf, innerVoice, calendar);
            const tagged = m.timestamp && m.timestamp > 0
                ? line.replace(/^(\[[^\]]+\]) /, `$1 [M${index}] `)
                : `[M${index}] ${line}`;
            index += 1;
            return tagged;
        });
        return `${sceneHeader(scene, false, timeOf, countHint, calendar)}\n${lines.join('\n')}`;
    }).join('\n\n');
}

const VALID_ROOMS: MemoryRoom[] = MEMORY_ROOMS;

/** 模型寫的 scene（"S2"、"2"、2）→ 這次請求裡的第幾場（1 起算）；寫不出來回 0 */
export function sceneIndexOf(item: any): number {
    const raw = item?.scene;
    if (raw === undefined || raw === null) return 0;
    const m = /(\d+)/.exec(String(raw));
    return m ? parseInt(m[1], 10) : 0;
}

/** 名單上的人（認 people 用） */
export interface ExtractionPerson {
    id: string;
    name: string;
    aliases?: string[] | null;
}

export interface ParseContext {
    charId: string;
    charName: string;
    userLabel: string;
    /** 這次請求的訊息（[M#] 照這個排） */
    messages: Message[];
    scenes: MemoryScene[];
    includeEntities: boolean;
    people?: ReadonlyArray<ExtractionPerson>;
    /** 故事的時鐘：行首寫的是故事裡的時刻，模型回的 date 照它對回現實；錨點另記故事裡的那天 */
    timeOf?: MessageTimeOf;
    /**
     * 錨點的故事日照誰那邊的鐘（好幾個人的見面各在各的地方，utils/meetingPlace.ts：記錄照主角那邊、每個人的「今天」是自己那邊）；
     * 不給照 timeOf
     */
    dayOf?: MessageTimeOf;
    /** 行首照哪套曆法寫的（模型回的 date 照它換回公元）；沒有這個欄位＝照這個角色的世界找，明寫 undefined＝公元 */
    calendar?: MemoryCalendar;
}

/** 這一場的來源欄位（時間、範圍都照本機原文，不信模型） */
export function sourceOfScene(scene: MemoryScene): MemorySource {
    const source: MemorySource = { kind: scene.kind };
    if (scene.label) source.label = scene.label;
    if (scene.refId) source.refId = scene.refId;
    if (scene.start) source.start = scene.start;
    if (scene.end) source.end = scene.end;
    const ids = scene.messages.map(m => m.id).filter(id => Number.isFinite(id) && id > 0);
    if (ids.length > 0) {
        source.firstMsgId = Math.min(...ids);
        source.lastMsgId = Math.max(...ids);
    }
    return source;
}

/** 從模型輸出解析記憶節點；場景、來源、提到的人在這裡回填（群聊、角色私聊的一次寫好幾人也用它，每人各解一次） */
export function parseMemoryNodesFromBuffer(parsed: any[], ctx: ParseContext): MemoryNode[] {
    if (parsed.length === 0) return [];
    const { messages, scenes, includeEntities } = ctx;

    const msgTimestamps = messages.map(m => m.timestamp).filter(t => t > 0);
    const batchFirst = msgTimestamps[0] ?? Date.now();
    const batchLast = msgTimestamps[msgTimestamps.length - 1] ?? batchFirst;

    // 允許 LLM 寫出的 date 略微越界（夜聊跨零點等），但要擋住完全不合理的（寫錯年月）
    const dayMs = 24 * 60 * 60 * 1000;
    // 架空曆法的世界：行首寫的是時間線的日子，模型照它寫 date，先換回公元那天
    const calendar = 'calendar' in ctx ? ctx.calendar : memoryCalendarFor(ctx.charId);

    /** 解析 LLM 寫的 date 字段 → 該日 12:00 本地時間。失敗 / 越界則回到那一場（沒有場景就整批）的中點。 */
    const resolveCreatedAt = (raw: unknown, scene: MemoryScene | undefined): number => {
        const firstTs = scene?.start || batchFirst;
        const lastTs = scene?.end || batchLast;
        const midTime = Math.round((firstTs + lastTs) / 2);
        if (typeof raw !== 'string') return midTime;
        const s = raw.trim();
        if (!s) return midTime;
        // 接受 "YYYY-MM-DD" / "YYYY/M/D" / "YYYY年M月D日" 等
        const norm = s.replace(/[年\/]/g, '-').replace(/[月日]/g, '');
        const parts = norm.split('-').map(p => parseInt(p, 10));
        if (parts.length < 3 || parts.some(n => Number.isNaN(n))) return midTime;
        if (parts[1] < 1 || parts[1] > 12 || parts[2] < 1 || parts[2] > 31) return midTime;
        const story = calendar ? memoryWorldYmdToStory({ year: parts[0], month: parts[1], day: parts[2] }, calendar) : null;
        const [y, m, d] = story ? [story.year, story.month, story.day] : parts;
        if (y < 1900 || y > 9999 || m < 1 || m > 12 || d < 1 || d > 31) return midTime;
        // 用消息時間戳的本地時區表徵"該日中午"——避免 UTC 解析跨日漂移
        const ts = new Date(y, m - 1, d, 12, 0, 0, 0).getTime();
        if (Number.isNaN(ts)) return midTime;
        if (ctx.timeOf) return storyDateToReal(ts, scene, midTime);
        if (ts < batchFirst - dayMs || ts > batchLast + dayMs) return midTime;
        return ts;
    };

    /**
     * 故事的時鐘下，模型照行首寫的是故事裡的日期：對回那天說過話的現實時刻（先找這一場、再找整批，取頭尾中點）。
     * 那天沒人說話（「我昨天發燒了」那種前一天的事）就從故事時間最近的那則往前／後推同樣的天數；
     * 離這批前後超過一天當寫錯，回到這一場的中點。存的 createdAt 照舊是現實，召回時再照時鐘換回故事裡的那天。
     */
    const storyDateToReal = (storyNoon: number, scene: MemoryScene | undefined, midTime: number): number => {
        const timeOf = ctx.timeOf!;
        const key = getLocalDateKey(new Date(storyNoon));
        const timed = (list: Message[]) => list.filter(msg => Number.isFinite(msg.timestamp) && msg.timestamp > 0);
        for (const pool of [scene ? timed(scene.messages) : [], timed(messages)]) {
            const sameDay = pool.filter(msg => getLocalDateKey(new Date(timeOf(msg))) === key);
            if (sameDay.length > 0) {
                const stamps = sameDay.map(msg => msg.timestamp);
                return Math.round((Math.min(...stamps) + Math.max(...stamps)) / 2);
            }
        }
        const all = timed(messages);
        if (all.length === 0) return midTime;
        const storyStamps = all.map(msg => timeOf(msg));
        if (storyNoon < Math.min(...storyStamps) - dayMs || storyNoon > Math.max(...storyStamps) + dayMs) return midTime;
        let nearest = all[0];
        let best = Infinity;
        all.forEach((msg, i) => {
            const dist = Math.abs(storyStamps[i] - storyNoon);
            if (dist < best) { best = dist; nearest = msg; }
        });
        const nearestDay = parseLocalDateKey(getLocalDateKey(new Date(timeOf(nearest))));
        const targetDay = parseLocalDateKey(key);
        if (!nearestDay || !targetDay) return midTime;
        return nearest.timestamp + Math.round((targetDay.getTime() - nearestDay.getTime()) / dayMs) * dayMs;
    };

    const parseEntities = parseMemoryEntities;

    // 不算「提到的人」的名字：我自己、用戶
    const selfKeys = new Set([personKey(ctx.charName), personKey(ctx.userLabel), personKey('我'), personKey('用戶')].filter(Boolean));
    const resolvePeople = (value: unknown): { ids: string[]; names: string[] } => {
        const ids: string[] = [];
        const names: string[] = [];
        if (!Array.isArray(value)) return { ids, names };
        for (const raw of value) {
            const name = typeof raw === 'string' ? raw.trim().slice(0, 40) : '';
            if (!name || selfKeys.has(personKey(name))) continue;
            const hit = ctx.people?.length ? matchPerson(name, ctx.people) : null;
            if (hit) {
                if (hit.id !== ctx.charId && !ids.includes(hit.id)) ids.push(hit.id);
            } else if (!names.some(n => personKey(n) === personKey(name))) {
                names.push(name);
            }
            if (ids.length + names.length >= 12) break;
        }
        return { ids, names };
    };

    /** 找不到 scene 時：從 relativeTimeSource 指的那則訊息推；只有一場就是那一場 */
    const sceneOfMessage = (msg: Message | undefined) => msg ? scenes.find(sc => sc.messages.includes(msg)) : undefined;
    const sceneFor = (item: any): MemoryScene | undefined => {
        const idx = sceneIndexOf(item);
        const byIndex = idx > 0 ? scenes.find(sc => sc.index === idx) : undefined;
        if (byIndex) return byIndex;
        if (typeof item.relativeTimeSource === 'string' && /^M\d+$/.test(item.relativeTimeSource)) {
            const viaSource = sceneOfMessage(messages[Number(item.relativeTimeSource.slice(1))]);
            if (viaSource) return viaSource;
        }
        return scenes.length === 1 ? scenes[0] : undefined;
    };

    return parsed
        .filter(item => item && item.content && item.room)
        .map((item): MemoryNode => {
            const scene = sceneFor(item);
            const createdAt = resolveCreatedAt(item.date, scene);
            const pinDays = parseInt(item.pinDays, 10);
            // 置頂 deadline 跟著 per-memory createdAt 算，否則"今天感冒 pinDays 5"
            // 會從 batch 中點起算，跨日 batch 裡就直接少算/多算。
            const pinnedUntil = (pinDays > 0 && pinDays <= 30)
                ? createdAt + pinDays * 24 * 60 * 60 * 1000
                : null;
            // (v, a) 非必需：LLM 沒給就不寫，下游 getEmotionVA 查表兜底
            const v = typeof item.valence === 'number' ? clampVA(item.valence) : undefined;
            const a = typeof item.arousal === 'number' ? clampVA(item.arousal) : undefined;
            const memory: MemoryNode = {
                id: generateId(),
                charId: ctx.charId,
                content: item.content,
                room: (VALID_ROOMS.includes(item.room as MemoryRoom) ? item.room : 'living_room') as MemoryRoom,
                tags: Array.isArray(item.tags) ? item.tags : [],
                importance: Math.max(1, Math.min(10, Math.round(item.importance || 5))),
                mood: item.mood || 'neutral',
                valence: v,
                arousal: a,
                embedded: false,
                createdAt,
                lastAccessedAt: createdAt,
                accessCount: 0,
                pinnedUntil,
                eventBoxId: null,  // 由 pipeline 在 binding 階段設置
                origin: 'extraction',
            };
            if (scene) memory.source = sourceOfScene(scene);
            const people = resolvePeople(item.people);
            if (people.ids.length > 0) memory.aboutIds = people.ids;
            if (people.names.length > 0) memory.aboutNames = people.names;
            if (includeEntities) memory.entities = parseEntities(item.entities);
            // No anchor guesses from event dates or the extraction batch. Only a valid original message reference.
            // 不看「相對時間補註」開關：有來源就記，存入前（vectorStore 的 settleRelativeTime）照它換成日期。
            if (hasRelativeTime(memory.content)
                && typeof item.relativeTimeSource === 'string' && /^M\d+$/.test(item.relativeTimeSource)) {
                const source = messages[Number(item.relativeTimeSource.slice(1))];
                if (source && Number.isFinite(source.timestamp) && source.timestamp > 0
                    && hasMatchingRelativeSource(memory.content, formatMessageForPrompt(source, '', '').slice(0, 600))) {
                    memory.relativeTimeAnchor = {
                        dateKey: getLocalDateKey(new Date(source.timestamp)), source: 'message', messageId: source.id,
                        // 故事的時鐘：「昨天」是故事裡那句話的前一天
                        ...((ctx.dayOf ?? ctx.timeOf) ? { storyDateKey: getLocalDateKey(new Date((ctx.dayOf ?? ctx.timeOf)!(source))) } : {}),
                    };
                }
            }
            return memory;
        });
}

/** 把 LLM 吐的 v/a 夾到 [-1, 1]，防止它寫成 1.5 / -2 之類 */
function clampVA(x: number): number {
    if (Number.isNaN(x)) return 0;
    if (x > 1) return 1;
    if (x < -1) return -1;
    return x;
}

// ─── EventBox 綁定相關 prompt + 解析 helper（buffer / migration 共用） ──

/**
 * 構造"已有記憶"的 prompt 區塊，帶 O-編號供 LLM 引用。
 */
export function buildRelatedMemoriesBlock(relatedMemories: RelatedMemoryRef[]): string {
    if (relatedMemories.length === 0) return '';
    return `\n## 已有記憶（如果新記憶與某條舊記憶描述的是同一件事或直接相關，請在 relatedTo 中標註編號，並給出 eventName / eventTags 用於建/合併事件盒）\n${
        relatedMemories.map((r, i) => `O${i}. [${r.room}] ${r.content}`).join('\n')
    }\n`;
}

/**
 * 構造"事件關聯 + 事件盒命名"的規則文本，追加到 buildRulesBlock 之後。
 */
export function buildRelatedToRule(start = 9): string {
    return `\n${start}. **事件盒關聯**（relatedTo / sameAs + eventName + eventTags）：
   **與舊記憶同事件** → 在 relatedTo 中寫對應 O 編號（如 ["O0", "O3"]）。
   **與本次輸出的其它新記憶同事件** → 在 sameAs 中寫它們在本次 JSON 數組裡的**0 基索引**（只能指向前面已輸出的項，例如寫 ["0"] 表示和數組第一條是同一件事）。
   注意：只標註真正同一件事的（同一事件的後續/結局/復現/直接因果），不要勉強（僅"主題相似"不算）。
   **已經記過的別再寫**：上面「已有記憶」裡已經記下的事，這次對話只是又提起、重述、回憶，沒有新的事實或進展 → **不要再寫一條**。只有出現新進展、結果或重要的新細節時才寫，而且只寫新的那部分，並用 relatedTo 指回那條舊記憶。
   只要 relatedTo 或 sameAs 任一非空，必須同時寫：
   - eventName：這件事的名字（5-12 字，名詞短語，如"買衣服的話題"、"和領導的衝突"）
   - eventTags：3-6 個詳細搜索 tag（具體名詞、人物、地點、動作，便於日後召回）
   都沒關聯就不寫 relatedTo / sameAs / eventName / eventTags 四個字段。
${start + 1}. **不重複綁定**：一條新記憶和多條已有/新記憶都相關時，把編號都寫全；eventName / eventTags 只寫一份（描述這件事整體）。
${start + 2}. **糾正舊記憶**（corrects，可選，獨立於上面的記憶條目，作為 JSON 數組的額外項）：
   僅在對話中**用戶明確指出某條已有記憶記錯了 / 已過時 / 不準確**時使用。識別信號：用戶用"不對/不是/我說錯了/已經不是了/搞錯了/那是XX不是YY"之類的反駁句式，明確指向你剛才的某個說法。
   如果命中，在輸出的 JSON 數組**末尾**追加一項，格式為：
   {"correct": "O編號", "note": "新版本的事實（不帶語氣，簡短陳述句）"}
   note 寫"實情是什麼"，不是"為什麼錯"。例：用戶糾正"我已經搬家了，不在朝陽"→ note: "已經搬家，不再住朝陽"。
   反例（**不要**用 corrects）：
   - 僅事件後續 / 狀態發展 → 用 relatedTo
   - 僅追加細節 / 補充信息 → 不要標
   - 你自己想到的歧義 / 自我修正 → 不要標
   一條對話最多 corrects 1-2 項，不要亂用。`;
}

/**
 * 輸出格式中的字段示例（如果有 relatedMemories 才注入）。
 */
export function buildRelatedToFormatHint(): string {
    return `,
    "relatedTo": ["O0"],
    "sameAs": ["0"],
    "eventName": "買衣服的話題",
    "eventTags": ["衣服", "購物", "退貨", "流行款"]`;
}

/**
 * 從 LLM 輸出（已解析 JSON）和提取出的 memories 中，
 * 解析出：
 *  - crossTimeLinks（newMemoryId → existingMemoryId）
 *  - eventBoxHints（newMemoryId → eventName / eventTags）
 *
 * 注意：parsed 數組順序應該與 memories 順序對齊（同源 LLM 輸出）。
 */
export function parseRelatedToAndHints(
    parsed: any[],
    memories: MemoryNode[],
    relatedMemories: RelatedMemoryRef[],
): { crossTimeLinks: { newMemoryId: string; existingMemoryId: string }[]; eventBoxHints: EventBoxHint[] } {
    const crossTimeLinks: { newMemoryId: string; existingMemoryId: string }[] = [];
    const eventBoxHints: EventBoxHint[] = [];

    if (memories.length === 0) {
        return { crossTimeLinks, eventBoxHints };
    }

    // parsed 包含的不只是 memory（還可能有 unpin 指令等），按 memory 順序對齊：
    // memories 是 parsed.filter(item => item.content && item.room) 的結果，
    // 用同樣的過濾遍歷 parsed，按位次匹配 memories。
    let memIdx = 0;
    for (const item of parsed) {
        if (!item || !item.content || !item.room) continue;
        const mem = memories[memIdx++];
        if (!mem) break;

        let hasAnyLink = false;

        // (a) relatedTo → O 索引指向已有記憶
        if (relatedMemories.length > 0 && Array.isArray(item.relatedTo) && item.relatedTo.length > 0) {
            for (const ref of item.relatedTo) {
                const idx = parseInt(String(ref).replace(/^O/i, ''), 10);
                if (idx >= 0 && idx < relatedMemories.length) {
                    crossTimeLinks.push({
                        newMemoryId: mem.id,
                        existingMemoryId: relatedMemories[idx].id,
                    });
                    hasAnyLink = true;
                }
            }
        }

        // (b) sameAs → N 索引指向本批次之前的新記憶（靠數組 0-base index 索引）
        //     memIdx 已經 ++，當前這條在 memories 中的位置是 memIdx-1；允許引用 0..memIdx-2
        if (Array.isArray(item.sameAs) && item.sameAs.length > 0) {
            const currentPos = memIdx - 1;
            for (const ref of item.sameAs) {
                const idx = parseInt(String(ref).replace(/^N/i, ''), 10);
                if (idx >= 0 && idx < currentPos && memories[idx]) {
                    crossTimeLinks.push({
                        newMemoryId: mem.id,
                        existingMemoryId: memories[idx].id, // 此時 memories[idx] 的 id 已經生成
                    });
                    hasAnyLink = true;
                }
            }
        }

        // (c) 如果任一關聯成立，收集 eventName/eventTags 作為 hints
        if (hasAnyLink) {
            const name = typeof item.eventName === 'string' ? item.eventName.trim() : '';
            const tags = Array.isArray(item.eventTags)
                ? item.eventTags.map((t: any) => String(t).trim()).filter(Boolean)
                : [];
            if (name || tags.length > 0) {
                eventBoxHints.push({
                    newMemoryId: mem.id,
                    eventName: name,
                    eventTags: tags,
                });
            }
        }
    }

    if (crossTimeLinks.length > 0) {
        console.log(`🔗 [Extraction] 發現 ${crossTimeLinks.length} 條同事件關聯（含跨批次 relatedTo 與同批 sameAs），${eventBoxHints.length} 條帶命名提示`);
    }
    return { crossTimeLinks, eventBoxHints };
}

// ─── 跨時間關聯：傳入向量檢索命中的舊記憶供 LLM 關聯 ───

/** 向量檢索命中的已有記憶引用，用於跨時間事件關聯 */
export interface RelatedMemoryRef {
    id: string;       // MemoryNode.id
    room: string;
    content: string;  // 截斷的內容摘要
}

/** 當前生效的便利貼引用 */
export interface PinnedMemoryRef {
    id: string;
    content: string;
}

/**
 * EventBox 創建/合併提示。
 * 當 LLM 把新記憶 N 標記為 relatedTo 舊記憶 O 時，附帶的盒名/標籤提示。
 * pipeline 在 binding 時使用：若需要新建 EventBox，用此名/tags 初始化。
 */
export interface EventBoxHint {
    /** 觸發該 hint 的新記憶 ID */
    newMemoryId: string;
    /** LLM 建議的事件盒名（如"買衣服"） */
    eventName: string;
    /** LLM 建議的詳細 tag */
    eventTags: string[];
}

/** 緩衝區提取結果，包含跨時間關聯信息 */
export interface BufferExtractionResult {
    memories: MemoryNode[];
    /** 新記憶 → 關聯的已有記憶 ID 映射（用於 EventBox 綁定） */
    crossTimeLinks: { newMemoryId: string; existingMemoryId: string }[];
    /** EventBox 名/tag 提示（僅 relatedTo 非空的新記憶才有） */
    eventBoxHints: EventBoxHint[];
    /** 應提前摘除的便利貼 ID */
    unpinIds: string[];
    /** 糾正：把對應已有記憶的 content 追加一行"YYYY-MM-DD 糾正：note"，並重新向量化 */
    corrections: { targetId: string; note: string }[];
    /**
     * 輸出被截斷、補送一次後還是沒寫到的場景：從這則訊息起（含）都沒整理到（plans/memory-palace-detail.md 2.5）。
     * 呼叫的人不要把水位線推過它，下次再整理。沒有＝全部寫到了。
     */
    uncoveredFromId?: number;
    /** 這次有沒有碰到截斷（有就多打了一次補送） */
    truncated?: boolean;
    /** 請求本身失敗（整窗都沒寫到） */
    failed?: boolean;
    /** 同一次寫的記事（記事牆開著才有，plans/memory-memos.md） */
    memos?: ParsedMemo[];
    /** 已經記得的約定做到了、沒做成、改時間（plans/memory-memos.md 第 4 批） */
    memoUpdates?: MemoStateUpdate[];
}

/** 記事牆：同一次請求順便寫記事（plans/memory-memos.md 2.1） */
export interface ExtractionMemoOptions {
    /** 已經記得的小事（K 編號照這個排；空的就不附清單） */
    known: KnownMemoRef[];
    /** 角色自己和你的別名（認 about 是不是「我」「你」） */
    charAliases?: string[];
    userAliases?: string[];
}

export interface ExtractionOptions extends ScenePlanOptions {
    /** 已經切好的場景（pipeline 照窗切好就直接給；沒給就照 messages 自己切） */
    scenes?: MemoryScene[];
    /** 名單：模型寫的 people 照它認成角色 id */
    people?: ReadonlyArray<ExtractionPerson>;
    /** 記事牆開著才給：同一次寫記事（沒給＝提示詞一字不差） */
    memos?: ExtractionMemoOptions;
}

const TRUNCATED_FINISH = new Set(['length', 'max_tokens', 'MAX_TOKENS']);

/** 回覆是不是被截斷了：finish_reason 說的，或 JSON 尾巴壞掉（最後一個 ] 之後還有沒收完的東西） */
export function looksTruncated(reply: string, finishReason?: unknown): boolean {
    if (typeof finishReason === 'string' && TRUNCATED_FINISH.has(finishReason)) return true;
    const cleaned = reply.replace(/```(?:json)?\s*/g, '').replace(/```/g, '').trim();
    const open = cleaned.indexOf('[');
    if (open < 0) return false;
    const close = cleaned.lastIndexOf(']');
    if (close < open) return true;
    try {
        JSON.parse(cleaned.slice(open, close + 1));
        return false;
    } catch {
        // 整段收在 ] 結尾只是格式壞，不是截斷；] 後面還接著半個物件才是
        return !/\]\s*$/.test(cleaned) && /[{,"]/.test(cleaned.slice(close + 1));
    }
}

/** 模型回覆的記憶條目（有 content／room 的那些） */
export const isMemoryItem = (item: any) => !!(item && item.content && item.room);

/**
 * 截斷時這一次寫到了哪：最後被提到的那一場可能沒寫完，丟掉它的、從它開始再送。
 * 被截在這次的第一場就不丟（再送一次也是一樣的輸入），收下救回來的、從下一場接。
 * 回覆裡沒有 scene 可以判斷時：有救回記憶就當全部寫到（照以前），什麼都沒有就全部沒寫到。
 * keepItem：不是記憶的條目（unpin、topic…）要不要留——預設都留。
 */
export function settleTruncatedCall<S>(
    call: { parsed: any[]; truncated: boolean; scenes: S[] },
): { keep: any[]; rest: S[] } {
    if (!call.truncated) return { keep: call.parsed, rest: [] };
    // 記事也是照場景寫的：跟記憶一起看寫到哪一場（plans/memory-memos.md 2.1）
    const scenedItem = (item: any) => isMemoryItem(item) || isMemoItem(item);
    const memoryItems = call.parsed.filter(scenedItem);
    const refs = memoryItems.map(sceneIndexOf).filter(n => n > 0 && n <= call.scenes.length);
    if (refs.length === 0) {
        return memoryItems.length > 0
            ? { keep: call.parsed, rest: [] }
            : { keep: call.parsed, rest: call.scenes };
    }
    const last = Math.max(...refs);
    if (last === 1) return { keep: call.parsed, rest: call.scenes.slice(1) };
    return {
        keep: call.parsed.filter(item => !scenedItem(item) || sceneIndexOf(item) < last),
        rest: call.scenes.slice(last - 1),
    };
}

// ─── 緩衝區提取：直接從消息提取記憶，不依賴 TopicBox ───

/**
 * 從消息緩衝區直接提取記憶節點。
 * 原文先照場景切好（scenes.ts），模型每條寫一件事、標明是哪一場；來源、時間範圍、提到的人在本機回填。
 * 一次請求就是一窗（pipeline 照 EXTRACT_WINDOW_CHARS 裝好）；被截斷時只把沒寫到的場景再送一次。
 *
 * @param relatedMemories 向量檢索命中的已有記憶，供 LLM 判斷跨時間事件關聯（搭便車，不額外調用）
 * @param pinnedMemories 當前生效的便利貼，供 LLM 判斷是否應提前摘除（搭便車）
 */
export async function extractMemoriesFromBuffer(
    messages: Message[],
    charId: string,
    charName: string,
    llmConfig: LightLLMConfig,
    charContext?: string,
    userName?: string,
    relatedMemories?: RelatedMemoryRef[],
    pinnedMemories?: PinnedMemoryRef[],
    options: ExtractionOptions = {},
): Promise<BufferExtractionResult> {
    const empty: BufferExtractionResult = { memories: [], crossTimeLinks: [], eventBoxHints: [], unpinIds: [], corrections: [] };
    if (messages.length === 0) return empty;

    const includeEntities = readRecallRuntimeSnapshot().featureFlagsSnapshot.recallRouter;
    const userLabel = userName || '用戶';
    // 角色所在世界的曆法（utils/memoryCalendar.ts）：行首、場景時間照時間線寫，模型回的日期照它換回公元
    const calendar: MemoryCalendar = 'calendar' in options ? options.calendar : memoryCalendarFor(charId);
    const allScenes = options.scenes?.length
        ? options.scenes
        : planExtractionScenes(messages, charName, userLabel, options);

    const contextBlock = charContext
        ? `\n## 你的人設（供參考，幫助你理解對話中的關係和角色定位）\n${charContext}\n`
        : '';

    // 構建已有記憶引用塊（帶 O-編號，供 LLM 輸出 relatedTo）
    const hasRelated = !!relatedMemories && relatedMemories.length > 0;
    const relatedBlock = hasRelated ? buildRelatedMemoriesBlock(relatedMemories!) : '';
    const relatedToRule = hasRelated ? buildRelatedToRule(EXTRA_RULE_START) : '';
    const relatedToFormat = hasRelated ? buildRelatedToFormatHint() : '';

    // 便利貼摘除判斷
    const hasPinned = !!pinnedMemories && pinnedMemories.length > 0;
    const pinnedBlock = hasPinned
        ? `\n## 當前便利貼（如果對話內容表明某條便利貼已失效，在輸出末尾用 unpin 標註）\n${
            pinnedMemories!.map((p, i) => `P${i}. ${p.content}`).join('\n')
          }\n`
        : '';
    const unpinRule = hasPinned
        ? `\n${EXTRA_RULE_START + 3}. **便利貼摘除**（unpin，可選）：如果對話中明確提到某條便利貼描述的狀態已結束（如"感冒好了""提前回來了""考試考完了"），在輸出的 JSON 數組末尾加一條 {"unpin": "P0"} 來摘除它。只在對話明確提及時才摘除，不要猜測。`
        : '';

    // 記事牆（plans/memory-memos.md 2.1）：沒開時這兩段都是空字串，提示詞一字不差
    const memoOpts = options.memos;
    const knownMemosBlock = memoOpts ? buildKnownMemosBlock(memoOpts.known) : '';
    const memoRules = memoOpts
        ? `\n\n${buildMemoRules({ userLabel, innerVoice: !!options.innerVoice, hasKnown: memoOpts.known.length > 0, known: memoOpts.known })}`
        : '';

    /** 一次請求：這幾場 → 模型回覆 */
    const callOnce = async (callScenes: MemoryScene[]) => {
        const scenes = callScenes.map((scene, i) => ({ ...scene, index: i + 1 }));
        const callMessages = scenes.flatMap(scene => scene.messages);
        const conversationText = buildConversationText(scenes, charName, userLabel, options.timeOf, options.innerVoice, true, calendar);
        const sarMemoryBoundary = buildSARMemoryBoundaryInstruction(conversationText);
        const storyBoundary = buildStoryMirrorBoundaryInstruction(conversationText, charName);

        const systemPrompt = `你是 ${charName}。下面的對話已經照場景分好，請以你的第一人稱視角（"我"）一場一場寫下值得記住的記憶：每條一件事，寫得具體、有細節。${contextBlock}${relatedBlock}${pinnedBlock}${knownMemosBlock}

${buildRulesBlock(charName, userLabel, includeEntities)}${relatedToRule}${unpinRule}${sarMemoryBoundary ? `\n\n${sarMemoryBoundary}` : ''}${storyBoundary ? `\n\n${storyBoundary}` : ''}

## 相對時間來源
每則訊息前面有編號 [M0]、[M1]…。照上面的規則，content 應該寫日期、不寫相對時間；萬一某條 content 還是留了「昨天、前天、幾天前、上週、上個月、去年」之類的說法，額外輸出 relativeTimeSource 字段，值為說出那句話的原訊息編號（例如 "M0"），系統會照那則訊息的日期換成日期。不同天說的相對時間要拆成不同記憶。找不到可靠來源就省略這個字段，不要猜。

## 輸出格式

嚴格 JSON 數組，照場景順序寫，不要 markdown 包裹：
[
  {
    "scene": "S1",
    "content": "我視角的記憶（一件事，有細節）...",
    "people": ["名字"],
    "room": "living_room",
    "importance": 5,
    "mood": "neutral",
    "valence": 0,
    "arousal": 0,
    "tags": ["標籤1", "標籤2"],${includeEntities ? `
    "entities": [{"name": "明確出現的專名", "type": "person"}],` : ''}
    "date": "YYYY-MM-DD",
    "pinDays": 3${relatedToFormat}
  }
]

scene、date 必填；date 按該記憶實際發生當天填（參考消息行首的時間戳）。
pinDays 僅在需要置頂時才寫，大多數記憶不需要。
如果對話過於瑣碎無值得記憶的內容，返回空數組 []。${memoRules}`;

        const data = await safeFetchJson(
            `${llmConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`,
            {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${llmConfig.apiKey}`,
                },
                body: JSON.stringify({
                    model: llmConfig.model,
                    messages: [
                        { role: 'system', content: systemPrompt },
                        { role: 'user', content: `對話內容：\n${conversationText}` },
                    ],
                    temperature: 0.4,
                    // 記憶寫得長了（plans/memory-palace-detail.md 2.3），一窗 ~40,000 字原文配 16000；
                    // 還是被截斷就只補送沒寫到的場景（looksTruncated）
                    max_tokens: 16000,
                    stream: false,
                }),
            },
            2, 180_000, { appName: '記憶宮殿', charId, charName, purpose: '記憶提取' }
        );
        const reply: string = data?.choices?.[0]?.message?.content || '';
        const truncated = looksTruncated(reply, data?.choices?.[0]?.finish_reason);
        const parsed = safeParseJsonArray(reply);
        if (parsed.length === 0 && reply.trim().length > 0) {
            console.warn(`🏰 [Extraction] LLM 返回了內容但 JSON 解析為空數組，可能格式異常。原始回覆前200字: ${reply.slice(0, 200)}`);
        }
        return { scenes, callMessages, parsed, truncated };
    };

    const settle = (call: Awaited<ReturnType<typeof callOnce>>) => settleTruncatedCall(call);

    const result: BufferExtractionResult = { ...empty, memories: [], crossTimeLinks: [], eventBoxHints: [], unpinIds: [], corrections: [] };
    const absorb = (call: Awaited<ReturnType<typeof callOnce>>, keep: any[]) => {
        const memories = parseMemoryNodesFromBuffer(keep, {
            charId, charName, userLabel, messages: call.callMessages, scenes: call.scenes, includeEntities, people: options.people,
            ...(options.timeOf ? { timeOf: options.timeOf } : {}),
            calendar,
        });
        result.memories.push(...memories);

        // 記事（同一個陣列裡的 {"memo": …}）：時間、來源、提到的人照本機原文回填
        if (memoOpts) {
            const memos = parseMemoItems(keep, {
                charId, charName, userLabel, messages: call.callMessages, scenes: call.scenes,
                people: options.people, known: memoOpts.known,
                ...(memoOpts.charAliases ? { charAliases: memoOpts.charAliases } : {}),
                ...(memoOpts.userAliases ? { userAliases: memoOpts.userAliases } : {}),
                ...(options.timeOf ? { timeOf: options.timeOf } : {}),
                calendar,
            });
            (result.memos ||= []).push(...memos);
            const updates = parseMemoStateUpdates(keep, {
                messages: call.callMessages, scenes: call.scenes, known: memoOpts.known,
                ...(options.timeOf ? { timeOf: options.timeOf } : {}),
                charId, calendar,
            });
            if (updates.length) (result.memoUpdates ||= []).push(...updates);
        }

        // 解析跨時間關聯（→ EventBox 綁定信號）+ eventName/eventTags 提示
        const { crossTimeLinks, eventBoxHints } = parseRelatedToAndHints(keep, memories, hasRelated ? relatedMemories! : []);
        result.crossTimeLinks.push(...crossTimeLinks);
        result.eventBoxHints.push(...eventBoxHints);

        // 解析便利貼摘除指令：{ "unpin": "P0" } → 真實 ID
        if (hasPinned) {
            for (const item of keep) {
                if (item?.unpin && typeof item.unpin === 'string') {
                    const idx = parseInt(item.unpin.replace(/^P/i, ''), 10);
                    const id = idx >= 0 && idx < pinnedMemories!.length ? pinnedMemories![idx].id : '';
                    if (id && !result.unpinIds.includes(id)) result.unpinIds.push(id);
                }
            }
        }

        // 解析糾正指令：{ "correct": "O0", "note": "實情是..." } → 真實 ID
        // 僅在有 relatedMemories 時才有意義（O 編號必須能解析回真節點 id）
        if (hasRelated) {
            for (const item of keep) {
                if (!item || typeof item.correct !== 'string') continue;
                const note = typeof item.note === 'string' ? item.note.trim() : '';
                if (!note) continue;
                const idx = parseInt(item.correct.replace(/^O/i, ''), 10);
                if (idx >= 0 && idx < relatedMemories!.length) {
                    result.corrections.push({ targetId: relatedMemories![idx].id, note });
                }
            }
        }
    };

    try {
        const first = await callOnce(allScenes);
        const firstSettled = settle(first);
        absorb(first, firstSettled.keep);
        let rest = firstSettled.rest;
        if (first.truncated) {
            result.truncated = true;
            console.warn(`🏰 [Extraction] 回覆被截斷：${allScenes.length} 場裡還有 ${rest.length} 場沒寫到${rest.length ? '，補送一次' : ''}`);
        }
        if (rest.length > 0) {
            try {
                const retry = await callOnce(rest);
                const retrySettled = settle(retry);
                absorb(retry, retrySettled.keep);
                rest = retrySettled.rest;
            } catch (e: any) {
                console.warn(`🏰 [Extraction] 補送失敗（沒寫到的場景留著下次）: ${e?.message || e}`);
            }
        }
        if (rest.length > 0) {
            result.uncoveredFromId = rest[0].messages[0]?.id;
            console.warn(`🏰 [Extraction] 補送後仍有 ${rest.length} 場沒寫到，從訊息 ${result.uncoveredFromId} 起留到下次`);
        }

        if (result.unpinIds.length > 0) console.log(`📌 [Extraction] LLM 建議摘除 ${result.unpinIds.length} 條便利貼`);
        if (result.corrections.length > 0) {
            console.log(`✏️ [Extraction] LLM 標記 ${result.corrections.length} 條糾正：${result.corrections.map(c => c.targetId.slice(0, 12) + '…').join(', ')}`);
        }
        console.log(`🏰 [Extraction] 提取完成：${messages.length} 條消息、${allScenes.length} 場 → ${result.memories.length} 條記憶${result.memos?.length ? `、${result.memos.length} 條記事` : ''}`);
        return result;
    } catch (err: any) {
        console.error(`❌ [Extraction] 緩衝區提取失敗 (${messages.length} 條消息):`, err.message);
        // 整窗沒寫到：呼叫的人別把水位線推過這一窗
        return { ...empty, uncoveredFromId: messages[0]?.id, failed: true };
    }
}
