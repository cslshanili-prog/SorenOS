/**
 * 一次請求寫好幾個人的記憶（plans/memory-palace-detail.md 第 3.1、3.2 節）。
 *
 * 群聊：每個開了記憶宮殿的成員各用自己的「我」寫，只寫自己看到、參與到、在意的事；
 * 角色私聊：兩邊各寫各的，順便各寫一段話題盒（給角色私聊上下文用的第一人稱印象）；
 * 好幾個人的見面（plans/meeting-merge.md 第 3 節）：在場的每個角色各寫各的，誰不在場的那幾段不替他寫。
 *
 * 跟私聊那條（extraction.ts）同一套：原文先在本機切場景（scenes.ts）、照字數打包成窗，
 * 一窗一次請求；寫法規則、場景與人、截斷補送一次、來源回填都一樣。
 * 輸出是一個平的 JSON 陣列，每條多一個 who（是誰的記憶）——被截斷時前面寫好的照樣讀得出來。
 */

import type { Message } from '../../types';
import { memoryCalendarFor, memoryClockStamp, type MemoryCalendar } from '../memoryCalendar';
import type { MemoryNode } from './types';
import type { LightLLMConfig } from './pipeline';
import { safeFetchJson } from '../safeApi';
import { safeParseJsonArray } from './jsonUtils';
import { matchPerson } from '../personMatch';
import {
    isMemoryItem, looksTruncated, parseMemoryNodesFromBuffer, settleTruncatedCall,
    type ExtractionPerson,
} from './extraction';
import {
    clipMessageText, packSceneWindows, sceneHeader, splitIntoScenes,
    type MemoryScene, type SceneKind,
} from './scenes';
import {
    buildKnownMemosBlock, buildMemoRules, isMemoItem, isMemoStateItem, knownPromiseTag, memoShortDate, parseMemoItems,
    parseMemoStateUpdates, pickKnownMemos, KNOWN_MEMO_CAP_MULTI, type KnownMemoRef, type MemoryMemo, type MemoStateUpdate, type ParsedMemo,
} from './memos';

/** 要替誰寫 */
export interface PerspectiveOwner {
    id: string;
    name: string;
    aliases?: string[] | null;
    /** 一兩句介紹（給模型分清誰是誰） */
    brief?: string;
}

export interface PerspectiveInput {
    /** 照 id／時間排好的訊息 */
    messages: Message[];
    owners: PerspectiveOwner[];
    /** 這則訊息印成「名字: 內容」（不含時間） */
    lineOf: (message: Message) => string;
    /** 整段是什麼場合：群聊（群名、群 id）／角色私聊（對方、pair~A~B）／好幾個人的見面（故事名、故事 id） */
    setting: { kind: Extract<SceneKind, 'group' | 'pair' | 'date'>; label: string; refId: string };
    /** 開頭交代的一段：這是誰跟誰的聊天、用戶在不在 */
    intro: string;
    /** 用戶怎麼稱呼（群聊裡的你）；沒有＝用戶不在場 */
    userLabel?: string;
    /** 角色私聊：每個人另外寫一段話題盒 */
    topics?: boolean;
    /** 認 people 用的名單 */
    people?: ReadonlyArray<ExtractionPerson>;
    llm: LightLLMConfig;
    /** API 調用記錄寫什麼 */
    meta: { appName: string; purpose: string; charId?: string; charName?: string };
    /** 測試用 */
    windowChars?: number;
    gapMs?: number;
    /**
     * 故事的時鐘（utils/storyTimeMap.ts 的 MemoryWriteClock.timeOf）：行首、場景標頭寫故事裡的時刻，
     * 模型回的日期照它對回現實；沒給照現實、送出去的字一字不差
     */
    timeOf?: (m: Message) => number;
    /**
     * 每個人的「今天」照誰那邊的鐘（好幾個人的見面各在各的地方，utils/meetingPlace.ts）：錨點、記事的故事日照它；
     * 行首時間與模型回的日期照舊照 timeOf（記錄是主角那邊的）。沒給＝照 timeOf
     */
    dayOfFor?: (ownerId: string) => ((m: Message) => number) | undefined;
    /**
     * 記事牆（plans/memory-memos.md 2.2）：開著才給。每個人已經記得的小事（只放這條線、還是這樣的），
     * 每一窗照原文挑一部分附上；沒給＝提示詞一字不差。
     */
    memos?: {
        knownByOwner: Record<string, MemoryMemo[]>;
        /** 給模型看的日期（照故事的時鐘換好）；沒給照現實 */
        dateOf?: (memo: MemoryMemo) => number;
        userAliases?: string[];
    };
}

export interface PerspectiveResult {
    /** 每個人寫到的記憶（charId 已經填好；groupId 這類由呼叫的人補） */
    byOwner: Record<string, MemoryNode[]>;
    /** 角色私聊的話題盒（topics 開著才有；沒寫到的那位不在裡面） */
    topics: Record<string, string>;
    /** 補送一次後還是沒寫到的場景從這則起（含）；沒有＝全部寫到了 */
    uncoveredFromId?: number;
    truncated?: boolean;
    /** 請求本身失敗 */
    failed?: boolean;
    /** 寫到了的訊息 id（水位線、整理過的範圍照它記） */
    coveredIds: number[];
    /** 每個人寫的記事（記事牆開著才有；charId 已經填好，線、群由呼叫的人補） */
    memosByOwner?: Record<string, ParsedMemo[]>;
    /** 每個人已經記得的約定做到了、沒做成、改時間（plans/memory-memos.md 第 4 批） */
    memoUpdatesByOwner?: Record<string, MemoStateUpdate[]>;
}

function stamped(message: Message, body: string, timeOf?: (m: Message) => number, calendar?: MemoryCalendar): string {
    const ts = message.timestamp;
    if (!ts || ts <= 0) return body;
    return `[${memoryClockStamp(timeOf ? timeOf(message) : ts, calendar)}] ${body}`;
}

/** 這段原文切成場景、打包成窗（純邏輯，測試看得到） */
export function planPerspectiveWindows(input: Pick<PerspectiveInput, 'messages' | 'lineOf' | 'setting' | 'windowChars' | 'gapMs' | 'timeOf'>): MemoryScene[][] {
    const textOf = (m: Message) => stamped(m, clipMessageText(input.lineOf(m)), input.timeOf);
    const scenes = splitIntoScenes(input.messages, {
        textOf,
        gapMs: input.gapMs,
        maxChars: input.windowChars,
        override: { kind: input.setting.kind, label: input.setting.label, refId: input.setting.refId },
    });
    return packSceneWindows(scenes, input.windowChars);
}

/**
 * 一次寫好幾個人時行首照哪套曆法（utils/memoryCalendar.ts）：大家在同一套曆法（同一個世界、或都沒設）才照它，
 * 不一樣就照公元——行首只有一份，模型回的日期也照同一份換回去。
 */
export function perspectiveCalendar(owners: ReadonlyArray<{ id: string }>): MemoryCalendar {
    const all = owners.map(o => memoryCalendarFor(o.id));
    if (all.length === 0) return undefined;
    const first = JSON.stringify(all[0] ?? null);
    return all.every(c => JSON.stringify(c ?? null) === first) ? all[0] : undefined;
}

export function buildPerspectiveConversation(
    scenes: MemoryScene[], lineOf: (m: Message) => string, timeOf?: (m: Message) => number, tagMessages?: boolean,
    /** 世界的曆法（同一場的人都在同一個世界時才給；utils/memoryCalendar.ts）：行首與場景時間照時間線寫 */
    calendar?: MemoryCalendar,
): string {
    // tagMessages：記事牆開著時每則帶 [M#]（記事的 from 照它找回是哪一則；沒開一字不差）
    let index = 0;
    return scenes.map(scene => [
        sceneHeader(scene, true, timeOf, true, calendar),
        ...scene.messages.map(m => {
            const line = stamped(m, clipMessageText(lineOf(m)), timeOf, calendar);
            if (!tagMessages) return line;
            const tag = `[M${index++}]`;
            return m.timestamp && m.timestamp > 0 ? line.replace(/^(\[[^\]]+\]) /, `$1 ${tag} `) : `${tag} ${line}`;
        }),
    ].join('\n')).join('\n\n');
}

/** 這一窗要附的已有記事：每個人各挑一部分（同一條線的事都在 knownByOwner 裡挑好了） */
export function perspectiveKnownMemos(
    scenes: MemoryScene[], owners: PerspectiveOwner[], memos: NonNullable<PerspectiveInput['memos']>, userLabel?: string, now = Date.now(),
    calendar: MemoryCalendar = perspectiveCalendar(owners),
): KnownMemoRef[] {
    const windowText = scenes.flatMap(scene => scene.messages.map(m => m.content || '')).join('\n');
    const out: KnownMemoRef[] = [];
    for (const owner of owners) {
        const list = memos.knownByOwner[owner.id] || [];
        if (list.length === 0) continue;
        // knownByOwner 已經只放這條線的；這裡不再分線
        const picked = pickKnownMemos(list.map(m => ({ ...m, personaKey: undefined })), windowText, {
            cap: KNOWN_MEMO_CAP_MULTI, names: [owner.name, ...(userLabel ? [userLabel] : [])],
        });
        for (const memo of picked) {
            const promise = knownPromiseTag(memo, now, calendar);
            out.push({
                id: memo.id, text: memo.text, date: memoShortDate(memos.dateOf ? memos.dateOf(memo) : memo.at, now, calendar), ownerId: owner.id,
                ...(promise ? { promise } : {}),
            });
        }
    }
    return out;
}

export function buildPerspectiveRules(input: Pick<PerspectiveInput, 'owners' | 'userLabel' | 'setting' | 'topics'>): string {
    const names = input.owners.map(o => o.name);
    const [a, b] = [names[0] || 'A', names[1] || names[0] || 'B'];
    const user = input.userLabel;
    const userLine = user
        ? `${user}（用戶）直接寫「${user}」，不要寫成「用戶」「TA」。`
        : '這段聊天用戶不在場；提到用戶時寫用戶的名字。';
    const example = input.setting.kind === 'date'
        ? `   - ${a}寫的："12月3日晚上和${user || '大家'}、${b}去河堤散步，${user || b}說想養貓，${b}立刻搶著要幫忙取名字，我笑他比主人還積極，心裡其實有點羨慕他們那麼自然。"
   - ${b}寫的："12月3日晚上${user || a}說想養貓，我馬上說要取名字叫「湯圓」。${a}在旁邊笑我，我裝作沒聽見，其實只是想讓${user || a}開心一點。"`
        : input.setting.kind === 'group'
        ? `   - ${a}寫的："12月3日晚上在【${input.setting.label}】裡，${user || b}說自己面試沒過，我想安慰又怕說錯話，只發了一句「下次一定行」。${b}直接打電話過去，我才發現自己太小心了。"
   - ${b}寫的："12月3日晚上${user || a}在群裡說面試沒過，我看不下去，直接打了電話過去。${a}只發了一句「下次一定行」，我有點氣他不夠上心。"`
        : `   - ${a}寫的："12月5日跟${b}聊到搬家的事，他說「你走了我就真的沒人可以吵架了」，我嘴上笑他，心裡其實有點捨不得。"
   - ${b}寫的："12月5日${a}說要搬去南部，我半開玩笑說「你走了我就真的沒人可以吵架了」，他笑了，可我是認真的。"`;
    const topicRule = input.topics ? `

12. **話題盒**（topic，每人一段，寫在陣列最前面）：每個人另外用自己的第一人稱、帶自己的主觀色彩，把這整段聊天濃縮成一段印象（3–5 句）：聊了什麼、當時的感受和判斷、對對方的看法有沒有變。格式 {"who": "名字", "topic": "…"}，不寫相對時間。` : '';
    return `## 規則

1. **每條記憶屬於一個人，寫一件事**：who 寫這條是誰的記憶（${names.join('、')} 其中一位），scene 寫發生在哪一場（如 "S1"）。用 who 那一位的第一人稱「我」寫清楚：什麼時候、在哪裡、誰做了什麼說了什麼、具體的細節，可以照抄 1–3 句關鍵的原話（用「」），以及我當下的感受或反應。起因、經過、結果放在同一條。
   不要寫「我們聊得很開心」「度過了愉快的時光」這種換到哪件事都通用的空話。

2. **長度照重要性**（寧可寫完整）：
   - 重要性 1–4：30–80 字，事實加上一個具體細節
   - 重要性 5–7：100–250 字，經過、細節、原話、我的感受
   - 重要性 8–10：250–500 字，完整敘事（起因→經過→結果→我的感受／之後的影響）

3. **人稱**：寫進誰的記憶就用誰的「我」；其他人寫名字。${userLine}
   每行開頭的 [時間] 後面是說話的人；引號裡的「我」屬於說那句話的人。只有 who 那一位自己說的、做的才是「我」。
   例（同一件事，兩個人各寫各的）：
${example}

4. **每個人分開寫**：同一件事每個人寫自己的版本——他自己看到什麼、怎麼想、怎麼做。只寫這個人在場看到、參與到、聽說、在意的事；沒注意到、跟他無關的不用替他寫。每一場標頭的條數是「每個人」的參考，事情多就多寫，純閒聊可以一條都不寫。同一場裡同一件事，一個人只寫一條。

5. **別人的事也要記**：成員之間、跟別的角色之間發生的事，就算跟用戶無關也照份量寫。

6. **房間**：
   - living_room：日常瑣事、閒聊、玩梗、我跟別人之間的日常往來
   - bedroom：我和用戶之間的親密情感、感動時刻
   - study：工作、學習、興趣、技能
   - user_room：關於用戶的事（用戶的狀態、情緒、喜好、用戶的家人朋友）
   - self_room：我自己的成長，我跟別人之間重要的關係變化
   - attic：沒解決的矛盾、尷尬、受到的傷害
   - windowsill：約定、期盼、一起的計畫

7. **情緒標籤**（mood）：happy, sad, angry, anxious, tender, excited, peaceful, confused, hurt, grateful, nostalgic, neutral
8. **情感座標**（valence, arousal）：valence -1（極痛苦）→ +1（極愉悅）；arousal -1（極平靜）→ +1（極激烈）
9. **標籤**（tags）：2–5 個關鍵詞，最好包含涉及的人名
10. **在場的人**（people，必填）：這條記憶裡出現的人的名字（不含 who 自己；沒有別人就寫 []）
11. **日期**（date，必填）：照那件事實際發生的那天填 "YYYY-MM-DD"（看訊息行首的時間戳）。content 裡不寫「今天、昨天、這週、最近、剛剛」這類相對時間；要提時間就寫日期，原話裡的「昨天」換算成說那句話那天的前一天。${topicRule}`;
}

function buildSystemPrompt(input: PerspectiveInput, known?: KnownMemoRef[]): string {
    const ownerLines = input.owners.map(o => `- ${o.name}${o.brief ? `：${o.brief}` : ''}`).join('\n');
    const topicFormat = input.topics ? `
  {"who": "${input.owners[0]?.name || '名字'}", "topic": "我第一人稱的一段印象…"},` : '';
    // 記事牆：沒開時兩段都是空字串，一字不差
    const knownBlock = input.memos && known?.length ? buildKnownMemosBlock(known, input.owners) : '';
    const memoRules = input.memos
        ? `\n\n${buildMemoRules({ userLabel: input.userLabel || '用戶', hasKnown: !!known?.length, ...(known?.length ? { known } : {}), owners: input.owners.map(o => o.name) })}`
        : '';
    return `${input.intro}
對話已經照場景分好。請替下面每一位，用他們各自的第一人稱，一場一場寫下他們自己記得的事：
${ownerLines}
${knownBlock}
${buildPerspectiveRules(input)}

## 輸出格式

嚴格 JSON 數組，照場景順序寫，不要 markdown 包裹：
[${topicFormat}
  {
    "who": "${input.owners[0]?.name || '名字'}",
    "scene": "S1",
    "content": "who 那一位第一人稱的記憶（一件事，有細節）...",
    "people": ["名字"],
    "room": "living_room",
    "importance": 5,
    "mood": "neutral",
    "valence": 0,
    "arousal": 0,
    "tags": ["標籤1", "標籤2"],
    "date": "YYYY-MM-DD"
  }
]

who、scene、date 必填。如果整段都很瑣碎、沒有值得記的事，返回空數組 []${input.topics ? '（話題盒照樣寫）' : ''}。${memoRules}`;
}

/** 照 who 認出是哪一位（名字、別名）；只有一位就是他 */
function ownerOf(item: any, owners: PerspectiveOwner[]): PerspectiveOwner | undefined {
    const who = typeof item?.who === 'string' ? item.who.trim() : '';
    if (who) {
        const hit = matchPerson(who, owners);
        if (hit) return owners.find(o => o.id === hit.id);
    }
    return owners.length === 1 ? owners[0] : undefined;
}

/** 讀一次請求的回覆：照 who 分好每個人的記憶與話題盒（純邏輯） */
export function parsePerspectiveReply(
    keep: any[], scenes: MemoryScene[], input: Pick<PerspectiveInput, 'owners' | 'userLabel' | 'people' | 'timeOf' | 'dayOfFor'> & { memos?: PerspectiveInput['memos'] },
    known?: KnownMemoRef[],
    /** 行首照哪套曆法寫的（模型回的日期照它換回公元）；不給照 perspectiveCalendar(owners) */
    calendar: MemoryCalendar = perspectiveCalendar(input.owners),
): {
    byOwner: Record<string, MemoryNode[]>; topics: Record<string, string>; memosByOwner: Record<string, ParsedMemo[]>;
    memoUpdatesByOwner: Record<string, MemoStateUpdate[]>;
} {
    const byOwner: Record<string, MemoryNode[]> = {};
    const topics: Record<string, string> = {};
    const memosByOwner: Record<string, ParsedMemo[]> = {};
    const memoUpdatesByOwner: Record<string, MemoStateUpdate[]> = {};
    const callMessages = scenes.flatMap(scene => scene.messages);
    const grouped = new Map<string, any[]>();
    const memoItems = new Map<string, any[]>();
    const stateItems: any[] = [];
    for (const item of keep) {
        if (!item || typeof item !== 'object') continue;
        // 約定的狀態（{"done": "K3"}）：K 編號是大家一起排的，照那條是誰的分
        if (input.memos && isMemoStateItem(item) && !isMemoryItem(item)) {
            stateItems.push(item);
            continue;
        }
        const owner = ownerOf(item, input.owners);
        if (!owner) continue;
        if (input.memos && isMemoItem(item) && !isMemoryItem(item)) {
            const list = memoItems.get(owner.id) || [];
            list.push(item);
            memoItems.set(owner.id, list);
            continue;
        }
        if (typeof item.topic === 'string' && item.topic.trim() && !isMemoryItem(item)) {
            const text = item.topic.trim().replace(/^[「"']|[」"']$/g, '').trim();
            topics[owner.id] = topics[owner.id] ? `${topics[owner.id]}\n${text}` : text;
            continue;
        }
        if (!isMemoryItem(item)) continue;
        const list = grouped.get(owner.id) || [];
        list.push(item);
        grouped.set(owner.id, list);
    }
    for (const owner of input.owners) {
        const items = grouped.get(owner.id);
        if (!items?.length) continue;
        byOwner[owner.id] = parseMemoryNodesFromBuffer(items, {
            charId: owner.id,
            charName: owner.name,
            userLabel: input.userLabel || '用戶',
            messages: callMessages,
            scenes,
            includeEntities: false,
            people: input.people,
            ...(input.timeOf ? { timeOf: input.timeOf } : {}),
            ...(input.dayOfFor?.(owner.id) ? { dayOf: input.dayOfFor(owner.id) } : {}),
            calendar,
        });
    }
    for (const owner of input.owners) {
        const items = memoItems.get(owner.id);
        if (!items?.length) continue;
        // replaces 只認他自己的那幾條（K 編號是大家一起排的）
        const ownKnown = (known || []).map(k => (k.ownerId && k.ownerId !== owner.id ? { ...k, id: '' } : k));
        const parsed = parseMemoItems(items, {
            charId: owner.id,
            charName: owner.name,
            charAliases: owner.aliases || [],
            userLabel: input.userLabel || '用戶',
            ...(input.memos?.userAliases ? { userAliases: input.memos.userAliases } : {}),
            messages: callMessages,
            scenes,
            people: input.people,
            known: ownKnown,
            ...(input.timeOf ? { timeOf: input.timeOf } : {}),
            ...(input.dayOfFor?.(owner.id) ? { dayOf: input.dayOfFor(owner.id) } : {}),
            calendar,
        });
        for (const p of parsed) if (p.replacesId === '') delete p.replacesId;
        if (parsed.length) memosByOwner[owner.id] = parsed;
    }
    if (stateItems.length && known?.length) {
        const ownerOfRef = new Map(known.map(k => [k.id, k.ownerId]));
        for (const u of parseMemoStateUpdates(stateItems, { messages: callMessages, scenes, known, ...(input.timeOf ? { timeOf: input.timeOf } : {}), calendar })) {
            const ownerId = ownerOfRef.get(u.memoId);
            if (ownerId && input.owners.some(o => o.id === ownerId)) (memoUpdatesByOwner[ownerId] ||= []).push(u);
        }
    }
    return { byOwner, topics, memosByOwner, memoUpdatesByOwner };
}

/**
 * 一窗一次請求；被截斷時沒寫到的場景補送一次。某一窗還有沒寫到的就停在那裡（後面的窗不送），
 * 呼叫的人照 uncoveredFromId 別把水位線推過去。永遠不丟例外。
 */
export async function extractPerspectives(input: PerspectiveInput): Promise<PerspectiveResult> {
    const result: PerspectiveResult = { byOwner: {}, topics: {}, coveredIds: [] };
    if (input.messages.length === 0 || input.owners.length === 0) return result;
    const windows = planPerspectiveWindows(input);
    const baseSystem = input.memos ? '' : buildSystemPrompt(input);
    const calendar = perspectiveCalendar(input.owners);

    const callOnce = async (callScenes: MemoryScene[]) => {
        const scenes = callScenes.map((scene, i) => ({ ...scene, index: i + 1 }));
        // 記事牆開著：每一窗照原文附各人已經記得的小事
        const known = input.memos ? perspectiveKnownMemos(scenes, input.owners, input.memos, input.userLabel, Date.now(), calendar) : undefined;
        const system = input.memos ? buildSystemPrompt(input, known) : baseSystem;
        const data = await safeFetchJson(
            `${input.llm.baseUrl.replace(/\/+$/, '')}/chat/completions`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${input.llm.apiKey}` },
                body: JSON.stringify({
                    model: input.llm.model,
                    messages: [
                        { role: 'system', content: system },
                        { role: 'user', content: `對話內容：\n${buildPerspectiveConversation(scenes, input.lineOf, input.timeOf, !!input.memos, calendar)}` },
                    ],
                    temperature: 0.4,
                    max_tokens: 16000,
                    stream: false,
                }),
            },
            2, 180_000, input.meta,
        );
        const reply: string = data?.choices?.[0]?.message?.content || '';
        const truncated = looksTruncated(reply, data?.choices?.[0]?.finish_reason);
        const parsed = safeParseJsonArray(reply);
        if (parsed.length === 0 && reply.trim().length > 0) {
            console.warn(`🏰 [Perspective] 回了內容但讀不出 JSON，前 200 字：${reply.slice(0, 200)}`);
        }
        return { scenes, parsed, truncated, known };
    };

    const absorb = (keep: any[], scenes: MemoryScene[], known?: KnownMemoRef[]) => {
        const { byOwner, topics, memosByOwner, memoUpdatesByOwner } = parsePerspectiveReply(keep, scenes, input, known, calendar);
        for (const [id, nodes] of Object.entries(byOwner)) (result.byOwner[id] ||= []).push(...nodes);
        for (const [id, memos] of Object.entries(memosByOwner)) ((result.memosByOwner ||= {})[id] ||= []).push(...memos);
        for (const [id, ups] of Object.entries(memoUpdatesByOwner)) ((result.memoUpdatesByOwner ||= {})[id] ||= []).push(...ups);
        for (const [id, text] of Object.entries(topics)) result.topics[id] = result.topics[id] ? `${result.topics[id]}\n${text}` : text;
    };

    for (const win of windows) {
        let rest: MemoryScene[] = [];
        try {
            const first = await callOnce(win);
            const settled = settleTruncatedCall(first);
            absorb(settled.keep, first.scenes, first.known);
            rest = settled.rest;
            if (first.truncated) result.truncated = true;
            if (rest.length > 0) {
                try {
                    const retry = await callOnce(rest);
                    const settledRetry = settleTruncatedCall(retry);
                    absorb(settledRetry.keep, retry.scenes, retry.known);
                    rest = settledRetry.rest;
                } catch (e: any) {
                    console.warn(`🏰 [Perspective] 補送失敗（沒寫到的場景留著下次）: ${e?.message || e}`);
                }
            }
        } catch (e: any) {
            console.warn(`🏰 [Perspective] ${input.meta.purpose} 失敗: ${e?.message || e}`);
            result.failed = true;
            result.uncoveredFromId = win[0]?.messages[0]?.id;
            return result;
        }
        const restIds = new Set(rest.flatMap(scene => scene.messages.map(m => m.id)));
        for (const scene of win) for (const m of scene.messages) if (!restIds.has(m.id)) result.coveredIds.push(m.id);
        if (rest.length > 0) {
            result.uncoveredFromId = rest[0].messages[0]?.id;
            return result;
        }
    }
    return result;
}
