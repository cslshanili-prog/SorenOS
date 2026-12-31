/**
 * Memory Palace — 召回結果格式化（EventBox 感知）
 *
 * 輸入：hybridSearch + spreadActivation 後排序好的 ScoredMemory[]
 * 輸出：注入 system prompt 的 markdown 文本
 *
 * 關鍵規則：
 *  - 命中盒內任一活節點 → 整盒（summary + 所有活節點）作為 1 個名額
 *  - 命中獨立記憶（無 eventBoxId）→ 1 個名額
 *  - 同一 box 多次命中只算 1 次（按 box id 去重）
 *  - 總名額上限 MAX_OUTPUT_ITEMS（默認 15）
 *  - 便利貼置頂不佔名額
 */

import type { Anticipation, EventBox, MemoryNode, ScoredMemory } from './types';
import { memoryLineLabel, type MemoryLineLabels } from './lineLabels';
import { ROOM_CONFIGS, getRoomLabel } from './types';
import { MemoryNodeDB, EventBoxDB } from './db';
import { recordRecallReceipt } from './recallReceipts';
import { formatMemoryDateWithDistance, formatMemorySpanWithDistance, memorySpan } from './memoryDate';
import { storyAtFor, type StoryTimeMap } from '../storyTimeMap';
import { memoryCalendarFor, type MemoryCalendar } from '../memoryCalendar';
import { memoryContentForRecall } from './relativeTime';
import { displayMemoryContent, memorySourceText, stripSourcePrefix } from './sourceLabel';
import { getCharNameById } from '../charNameRegistry';

/**
 * 召回時日期前面標來源（plans/memory-palace-detail.md 4.1）：「見面〈雨夜的書店〉 · 2026年12月3日（約11天前）」。
 * 推不出來就只有日期；標了來源的，內容開頭那句一樣意思的〔…〕拿掉。
 */
function sourcedDateAndContent(node: MemoryNode, date: string, content: string, userName?: string): { head: string; content: string } {
    // 角色之間的事寫「誰不在場」：這條線你的名字（2026-12-28 不寫「用戶」）
    const src = memorySourceText(node, {
        ownerId: node.charId, nameOf: id => getCharNameById(id) || undefined,
        ...(userName?.trim() ? { absentNames: [userName.trim()] } : {}),
    });
    return src ? { head: `${src} · ${date}`, content: stripSourcePrefix(content) } : { head: date, content };
}

const DEFAULT_MAX_OUTPUT_ITEMS = 15;
const MAX_LIVE_NODES_PER_BOX = 8; // 單盒最多展開多少條活節點（防止超大盒汙染）

interface RenderItem {
    /** 精確信號命中項在普通 score 排序前保底進入。 */
    guaranteed: boolean;
    /** 用於排序：取該 item 內最高的 finalScore */
    score: number;
    /** 用於按房間分組的代表房間 */
    room: string;
    /** 渲染好的內容文本塊（不含 room 頭） */
    body: string;
    /** 創建時間（用於次級排序） */
    createdAt: number;
    /** 重要性（用於次級排序） */
    importance: number;
    /** 調試日誌用 */
    debugLabel: string;
    /** 實際落到 prompt 裡的 memoryId 列表（事件盒會展開成 summary + 活節點） */
    sourceIds: string[];
}

/**
 * 話題盒展開 + 格式化為 Markdown
 *
 * 1. 加載便利貼置頂（不佔 15 條名額）
 * 2. 把 ScoredMemory 按 eventBoxId 去重分組：
 *    - 命中帶 eventBoxId 的記憶 → 整盒展開（summary + 活節點）
 *    - 獨立記憶 → 單條展開
 * 3. 佔用 MAX_OUTPUT_ITEMS 個名額，按 score 排序後按房間渲染
 */
export async function expandAndFormat(
    results: ScoredMemory[],
    charId: string,
    anticipations: Anticipation[] = [],
    userName?: string,
    /** 注入上限。rerank 啟用時傳 15 + topN，讓 rerank 額外召回的不被切。 */
    maxOutputItems: number = DEFAULT_MAX_OUTPUT_ITEMS,
    /** 關係線：別條線的記憶加標籤（只有一條線的角色不傳）。見 lineLabels.ts */
    lineLabels?: MemoryLineLabels,
    /**
     * 故事的時鐘（utils/storyTimeMap.ts）：日期、「約幾天前的事」、內文〔〕裡的日期照故事裡的時間說。
     * 只有說「現在是」也照故事時鐘的地方（私聊、見面）才給；沒給照現實、一字不差。便利貼的「剩餘幾天」照舊是現實。
     */
    storyTime?: StoryTimeMap,
): Promise<string> {
    const MAX_OUTPUT_ITEMS = maxOutputItems;
    // 0. 加載便利貼置頂記憶（pinnedUntil > now，不佔 15 條名額）
    const now = Date.now();
    const dates = recallDates(now, storyTime, memoryCalendarFor(charId));
    const allCharNodes = await MemoryNodeDB.getByCharId(charId);
    const pinnedNodes = allCharNodes.filter(n => n.pinnedUntil && n.pinnedUntil > now && !n.archived);
    const pinnedIds = new Set(pinnedNodes.map(n => n.id));

    if (results.length === 0 && anticipations.length === 0 && pinnedNodes.length === 0) return '';

    // 1. 按 eventBoxId 去重分組（同一 box 多次命中合併；保留命中裡最高分作 box 分）
    //    boxItem: { boxId, topScore, hitNodeIds[] }
    const boxHits = new Map<string, { topScore: number; hitNodeIds: Set<string>; sample: ScoredMemory; guaranteed: boolean }>();
    const standaloneItems: ScoredMemory[] = [];

    for (const r of results) {
        if (pinnedIds.has(r.node.id)) continue; // 已置頂不再下沉到列表裡
        if (r.node.archived) continue;          // 防禦：理論上 archived 不會到這裡

        const ebId = r.node.eventBoxId;
        if (ebId) {
            const cur = boxHits.get(ebId);
            if (!cur) {
                boxHits.set(ebId, {
                    topScore: r.finalScore,
                    hitNodeIds: new Set([r.node.id]),
                    sample: r,
                    guaranteed: r.recallGuarantee === 'explicit_entity',
                });
            } else {
                if (r.finalScore > cur.topScore) cur.topScore = r.finalScore;
                cur.hitNodeIds.add(r.node.id);
                if (r.recallGuarantee === 'explicit_entity') cur.guaranteed = true;
            }
        } else {
            standaloneItems.push(r);
        }
    }

    // 2. 加載所有 box 的完整內容
    const renderItems: RenderItem[] = [];
    const localNodeMap = new Map(allCharNodes.map(n => [n.id, n]));

    for (const [boxId, hit] of boxHits) {
        const box = await EventBoxDB.getById(boxId);
        if (!box) {
            // box 丟失 → 退化為單條命中
            renderItems.push(buildStandaloneItem(hit.sample, dates, lineLabels, userName));
            continue;
        }
        const item = await buildBoxItem(box, hit.topScore, localNodeMap, dates, hit.guaranteed, lineLabels, userName);
        if (item) renderItems.push(item);
    }

    for (const r of standaloneItems) {
        renderItems.push(buildStandaloneItem(r, dates, lineLabels, userName));
    }

    // 3. 排序（finalScore 降序，同分時較新者優先）+ 截斷到 MAX_OUTPUT_ITEMS
    renderItems.sort((a, b) => {
        if (a.guaranteed !== b.guaranteed) return a.guaranteed ? -1 : 1;
        if (b.score !== a.score) return b.score - a.score;
        return b.createdAt - a.createdAt;
    });
    const finalItems = renderItems.slice(0, MAX_OUTPUT_ITEMS);
    const cutItems = renderItems.slice(MAX_OUTPUT_ITEMS);

    // ── 召回回執：把這次實際注入 prompt 的 memoryId 落到 localStorage ──
    // 用途見 ./recallReceipts.ts。便利貼也算注入（用戶對某條便利貼可能糾正）。
    // 截斷/過期記憶不計入（cut 部分沒進 prompt，pinnedIds 已經過 archived 過濾）。
    try {
        const injectedIds: string[] = [];
        for (const it of finalItems) injectedIds.push(...it.sourceIds);
        for (const id of pinnedIds) injectedIds.push(id);
        recordRecallReceipt(charId, injectedIds);
    } catch (e) {
        // 回執只是 extraction 階段的輔助，寫失敗不影響本次召回輸出
        console.warn('🏰 [MemoryPalace] recordRecallReceipt failed:', e);
    }

    // ─── 調試：打印最終注入 prompt 的完整列表 ─────────────
    //
    // 打開控制台展開這個 group，能看到：
    //  - 每條的 rank / score / 所屬房間 / 完整文字 / 字數
    //  - 是獨立記憶還是事件盒（盒子會打印 summary + 所有活節點完整內容，
    //    驗證盒內成員有沒有真的一起出來）
    //  - 被截斷的 item 也會列出來（標 ✂️），方便判斷是不是應該注入的事件盒被擠掉了
    const finalTotalChars = finalItems.reduce((s, it) => s + it.body.length, 0);
    const pinnedTotalChars = pinnedNodes.reduce((s, n) => s + n.content.length, 0);
    console.groupCollapsed(
        `🏰 [MemoryPalace] 最終注入 prompt：${finalItems.length} 條 · ${finalTotalChars} 字`
        + `（便利貼 ${pinnedNodes.length}/${pinnedTotalChars}字 | 盒子 ${boxHits.size} | 獨立 ${standaloneItems.length}`
        + `${cutItems.length > 0 ? ` | ✂️ cut ${cutItems.length}` : ''}）`
    );
    if (pinnedNodes.length > 0) {
        console.groupCollapsed(`📌 便利貼置頂（不佔 ${MAX_OUTPUT_ITEMS} 條名額）${pinnedNodes.length} 條 · ${pinnedTotalChars} 字`);
        for (const p of pinnedNodes) {
            const daysLeft = Math.ceil((p.pinnedUntil! - now) / (24 * 60 * 60 * 1000));
            console.log(
                `📌 [${p.room}] 剩餘 ${daysLeft} 天 · ${p.content.length} 字\n${p.content}`
            );
        }
        console.groupEnd();
    }
    finalItems.forEach((it, i) => {
        const isBox = it.debugLabel.startsWith('box ');
        const scoreStr = it.score.toFixed(3);
        const chars = it.body.length;
        if (isBox) {
            // 從 boxHits 裡找到具體是哪個盒子 + 命中了幾條
            const boxId = it.debugLabel.slice(4).split(' ')[0];
            const hit = boxHits.get(boxId);
            const hitCount = hit?.hitNodeIds.size ?? 0;
            const meta = it.debugLabel.slice(4 + boxId.length + 1); // "(N live + summary)"
            console.log(
                `#${i + 1} [${it.room}] score=${scoreStr}`
                + ` 📦 ${boxId} ${meta} · 命中 ${hitCount} 條 · ${chars} 字\n${it.body}`
            );
        } else {
            const nodeId = it.debugLabel.slice(4); // "mem xxx" → "xxx"
            console.log(
                `#${i + 1} [${it.room}] score=${scoreStr}`
                + ` 🔹 獨立 ${nodeId} · ${chars} 字\n${it.body}`
            );
        }
    });
    if (cutItems.length > 0) {
        console.groupCollapsed(`✂️ 被截斷的 ${cutItems.length} 條（排在 15 名之外，不注入）`);
        cutItems.forEach((it, i) => {
            console.log(
                `#${MAX_OUTPUT_ITEMS + i + 1} [${it.room}] score=${it.score.toFixed(3)}`
                + ` ${it.debugLabel.startsWith('box ') ? '📦' : '🔹'} ${it.debugLabel} · ${it.body.length} 字`
            );
        });
        console.groupEnd();
    }
    console.groupEnd();

    // 4. 按房間分組渲染
    let output = `### 記憶宮殿 (Memory Palace)\n`;
    output += `以下是你腦海中浮現的相關記憶片段，它們可能影響你此刻的感受和反應。`;
    // 每條前面的日期是「那件事」發生的時間。原文被歸檔到只剩幾條時，模型容易把最早那條的
    // 「N 天前」當成兩個人多久沒聯絡（2026-10-05 回報的 72 天），這裡先講清楚。
    output += `每條前面的日期是那件事發生的時間，跟你們最近有沒有聯絡無關；你們最近一次說話是什麼時候，以聊天記錄為準。內文裡如果出現「今天、昨天、上週」，指的是那條記憶當時，不是現在（後面〔〕裡是換算好的日期）。\n\n`;

    // 4a. 便利貼置頂記憶
    if (pinnedNodes.length > 0) {
        output += `📌 **便利貼（近期重要事項）**\n`;
        // 便利貼不佔名額、每輪全量注入，置頂最長 30 天。沒有這句分寸，「記著一件事」
        // 會退化成每段結尾都追問一遍進展、催對方快去辦。同倉庫裡 Notion 筆記塊
        // （chatPrompts 的「不要每次都提」）和用藥提醒（lifeRecords 的「別反覆催」）
        // 早就配了同類措辭，這裡補齊。
        output += `（這些是你這幾天一直記著的事。記著不等於要一直說——話趕到那兒了順口提一句就夠了，沒趕到就讓它待在心裡；同一件事不必每次聊天都追問進展，也不必替 ta 安排什麼時候去做。）\n`;
        for (const node of pinnedNodes) {
            const daysLeft = Math.ceil((node.pinnedUntil! - now) / (24 * 60 * 60 * 1000));
            const pLabel = memoryLineLabel(node, lineLabels);
            output += `- [${dates.day(node.createdAt, node)}]${pLabel ? ` ${pLabel}` : ''} ${displayMemoryContent(dates.content(node), userName?.trim() ? [userName.trim()] : undefined)}（剩餘 ${daysLeft} 天）\n`;
        }
        output += `\n`;
        console.log(`📌 [MemoryPalace] 便利貼置頂 ${pinnedNodes.length} 條`);
    }

    // 按房間分組（保持房間顯示順序：臥室 > 客廳 > 書房 > 用戶房間 > 自我房間 > 閣樓 > 窗台）
    const byRoom = new Map<string, RenderItem[]>();
    for (const it of finalItems) {
        const arr = byRoom.get(it.room) || [];
        arr.push(it);
        byRoom.set(it.room, arr);
    }
    const roomOrder = ['bedroom', 'living_room', 'study', 'user_room', 'self_room', 'attic', 'windowsill'];
    for (const room of roomOrder) {
        const items = byRoom.get(room);
        if (!items || items.length === 0) continue;
        const roomLabel = getRoomLabel(room as any, userName);
        const roomDesc = ROOM_CONFIGS[room as keyof typeof ROOM_CONFIGS]?.description || '';
        for (const it of items) {
            output += `**[${roomLabel} · ${roomDesc}]** ${it.body}\n\n`;
        }
    }

    // 5. 窗台期盼
    const activeAnticipations = anticipations.filter(a => a.status === 'active' || a.status === 'anchor');
    if (activeAnticipations.length > 0) {
        output += `> **窗台期盼**:\n`;
        // 同便利貼：active/anchor 的期盼每輪全量注入，anchor 更是長期掛著。
        output += `> （這是你心裡盼著的事，不是待辦清單。它影響你的心情多過你的話頭，不必每次都提起來。）\n`;
        for (const ant of activeAnticipations) {
            const label = ant.status === 'anchor' ? '🔒 錨點' : '✨ 期盼';
            output += `> - ${label}: ${ant.content}\n`;
        }
        output += `\n`;
    }

    const trimmed = output.trim();
    console.log(`🏰 [MemoryPalace] 本次召回 ${finalItems.length} 條 (${boxHits.size} 個 box + ${standaloneItems.length} 條獨立)，${trimmed.length} 字`);
    return trimmed;
}

// ─── 子渲染：單條獨立記憶 ──────────────────────────────

/** 召回裡的日期怎麼寫：有故事的時鐘就照故事裡的時間（日期、約幾天前、內文〔〕），沒有照現實 */
interface RecallDates {
    /** node 給了就照它的來源挑尺（見面來的照那場見面的時鐘） */
    day: (createdAt: number, node?: Pick<MemoryNode, 'source'>) => string;
    span: (start: number, end: number, node?: Pick<MemoryNode, 'source'>) => string;
    content: (node: MemoryNode, fallbackAt?: number) => string;
}

/**
 * calendar：角色所在世界的曆法（utils/memoryCalendar.ts，2026-12-31）——架空曆法的世界日期照時間線寫、
 * 年份寫法的世界換年份；跟有沒有時鐘無關（照現實的架空世界「現在是」也是時間線的日子）。沒有＝公元、一字不差。
 */
export function recallDates(realNow: number, storyTime?: StoryTimeMap, calendar?: MemoryCalendar): RecallDates {
    if (!storyTime) {
        return {
            day: ts => formatMemoryDateWithDistance(ts, realNow, calendar),
            span: (start, end) => formatMemorySpanWithDistance(start, end, realNow, calendar),
            content: (node, fallbackAt) => memoryContentForRecall(node, fallbackAt, undefined, calendar),
        };
    }
    const { now } = storyTime;
    return {
        day: (ts, node) => formatMemoryDateWithDistance(storyAtFor(storyTime, node?.source)(ts), now, calendar),
        span: (start, end, node) => {
            const at = storyAtFor(storyTime, node?.source);
            return formatMemorySpanWithDistance(at(start), at(end), now, calendar);
        },
        content: (node, fallbackAt) => memoryContentForRecall(node, fallbackAt, storyAtFor(storyTime, node.source), calendar),
    };
}

function buildStandaloneItem(r: ScoredMemory, dates: RecallDates, lineLabels?: MemoryLineLabels, userName?: string): RenderItem {
    const node = r.node;
    const label = memoryLineLabel(node, lineLabels);
    const { head, content } = sourcedDateAndContent(node, dates.day(node.createdAt, node), dates.content(node), userName);
    const body = `(${head}, 重要性: ${node.importance})${label ? ` ${label}` : ''}\n${content}`;
    return {
        guaranteed: r.recallGuarantee === 'explicit_entity',
        score: r.finalScore,
        room: node.room,
        body,
        createdAt: node.createdAt,
        importance: node.importance,
        debugLabel: `mem ${node.id}`,
        sourceIds: [node.id],
    };
}

// ─── 子渲染：整個 EventBox（summary + 活節點） ──────────

/**
 * 整合回憶涵蓋的時間：盒裡已封存的成員（被壓進摘要的那些）最早～最晚；
 * 本機沒有成員資料時用摘要自己記的起訖，再沒有就用摘要的 createdAt。
 */
function summaryDateSpan(box: EventBox, summary: MemoryNode, localNodeMap: Map<string, MemoryNode>): { start: number; end: number } {
    const members = (box.archivedMemoryIds || [])
        .map(id => localNodeMap.get(id))
        .filter((n): n is MemoryNode => Boolean(n && !n.isBoxSummary));
    return memorySpan(members)
        ?? (summary.spanStart && summary.spanEnd ? { start: summary.spanStart, end: summary.spanEnd } : null)
        ?? { start: summary.createdAt, end: summary.createdAt };
}

/** 摘要照哪場的時鐘換日期：自己記了來源照它，沒記而碎片全是同一場見面就借那場的來源 */
function summaryTimeNode(box: EventBox, summary: MemoryNode, localNodeMap: Map<string, MemoryNode>, live: MemoryNode[]): MemoryNode {
    if (summary.source) return summary;
    const members = [...(box.archivedMemoryIds || []).map(id => localNodeMap.get(id)), ...live]
        .filter((n): n is MemoryNode => Boolean(n && !n.isBoxSummary));
    const first = members[0]?.source;
    if (!first || first.kind !== 'date' || !first.refId) return summary;
    if (!members.every(n => n.source?.kind === 'date' && n.source.refId === first.refId)) return summary;
    return { ...summary, source: { kind: 'date', refId: first.refId } };
}

async function buildBoxItem(
    box: EventBox,
    topScore: number,
    localNodeMap: Map<string, MemoryNode>,
    dates: RecallDates,
    guaranteed: boolean = false,
    lineLabels?: MemoryLineLabels,
    userName?: string,
): Promise<RenderItem | null> {
    // 加載 summary（如有）
    let summary: MemoryNode | null = null;
    if (box.summaryNodeId) {
        const s = localNodeMap.get(box.summaryNodeId) || (await MemoryNodeDB.getById(box.summaryNodeId)) || null;
        if (s) summary = s;
    }
    // 加載活節點（按時間升序）
    const liveNodes: MemoryNode[] = [];
    for (const id of box.liveMemoryIds) {
        const n = localNodeMap.get(id) || (await MemoryNodeDB.getById(id));
        if (n && !n.archived) liveNodes.push(n);
    }
    liveNodes.sort((a, b) => a.createdAt - b.createdAt);

    if (!summary && liveNodes.length === 0) return null; // 空盒，跳過

    // 決定房間：summary 優先；否則用最重要的活節點的房間
    const repNode = summary || liveNodes.reduce((acc, n) => (n.importance > acc.importance ? n : acc), liveNodes[0]);
    const room = repNode.room;
    const importance = repNode.importance;
    // 摘要的日期照盒裡成員算（舊的摘要 createdAt 是整合那天，照成員算才對得上那件事）
    const summarySpan = summary ? summaryDateSpan(box, summary, localNodeMap) : null;
    // 整合回憶沒記來源：盒裡的碎片都是同一場見面來的，日期照那場見面的時鐘（私聊照現實、那場自己設了時間時才有差）
    const summaryKey = summary ? summaryTimeNode(box, summary, localNodeMap, liveNodes) : null;
    const lastLive = liveNodes[liveNodes.length - 1]?.createdAt;
    const createdAt = Math.max(summarySpan?.end || 0, lastLive || 0) || box.updatedAt;

    // 渲染：盒子標題 + summary（如有）+ 活節點條目
    const liveToShow = liveNodes.slice(0, MAX_LIVE_NODES_PER_BOX);
    const omitted = liveNodes.length - liveToShow.length;

    let body = `📦 **事件盒：${box.name}**`;
    if (box.tags.length > 0) body += `  〈${box.tags.slice(0, 6).join(' · ')}〉`;
    body += '\n';

    if (summary) {
        const sDate = dates.span(summarySpan!.start, summarySpan!.end, summaryKey!);
        const sLabel = memoryLineLabel(summary, lineLabels);
        body += `_整合回憶_ (${sDate}, 重要性 ${summary.importance}, 已壓縮 ${box.compressionCount} 次)${sLabel ? ` ${sLabel}` : ''}\n`;
        body += `${dates.content(summaryKey!, summarySpan!.end)}\n`;
    }

    if (liveToShow.length > 0) {
        body += summary ? `_新增片段_：\n` : '';
        for (const n of liveToShow) {
            const nLabel = memoryLineLabel(n, lineLabels);
            const { head, content } = sourcedDateAndContent(n, dates.day(n.createdAt, n), dates.content(n), userName);
            body += `- [${head}]${nLabel ? ` ${nLabel}` : ''} ${content}\n`;
        }
        if (omitted > 0) body += `（另有 ${omitted} 條同盒活節點未展示）\n`;
    }

    const sourceIds: string[] = [];
    if (summary) sourceIds.push(summary.id);
    for (const n of liveToShow) sourceIds.push(n.id);

    return {
        guaranteed,
        score: topScore,
        room,
        body: body.trimEnd(),
        createdAt,
        importance,
        debugLabel: `box ${box.id} (${liveNodes.length} live${summary ? ' + summary' : ''})`,
        sourceIds,
    };
}
