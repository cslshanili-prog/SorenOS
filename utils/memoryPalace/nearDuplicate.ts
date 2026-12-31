/**
 * 「很像但不確定」的新記憶交給模型判斷（plans/memory-palace-cleanup.md 2.2 第 2 點）。
 *
 * 向量相似度 > 0.90 的照舊直接跳過（vectorStore 的 DEDUP_THRESHOLD）；
 * 落在 0.80～0.90 的不再一律存進去——同一件事換個說法、多寫一次細節，相似度常落在這一段，
 * 以前就這樣一個故事記了好幾條。這裡把它們跟最像的舊記憶一起交給副 API 判斷：
 *
 * - dup：舊記憶已經記過、新的沒有新東西 → 不存
 * - same_event：同一件事但有新進展／新細節 → 存，並跟那條舊記憶綁進同一個事件盒
 * - new：只是主題像、其實是不同的事 → 照常存
 *
 * 判斷失敗（沒設副 API、請求出錯、回覆讀不懂）一律當 new：寧可多存一條，不能丟記憶。
 * 只拿新記憶跟「這批之前就在的」記憶比；同一批裡彼此重複由提取規則的 sameAs 與 0.90 的硬閘處理。
 *
 * 存前檢查併成一次（plans/memory-palace-detail.md 2.7）：給了 linkCandidates 時，同一次請求順便回深層關聯
 * （causal／person／metaphor），不用再為了關聯另打一次。linkAll 開著時每條新記憶都送（沒有很像的也送、只問關聯），
 * 匯入那幾條路用它取代 buildLinks 的那一次；沒開時只有本來就要問重複的那幾條順便帶關聯，不為關聯多打。
 *
 * 順便分類（classify，2026-12-21）：見面總結、角色之間的總結這種「整理好才送進來」的記憶，沒經過提取、
 * 房間標籤心情都是寫死的。開了 classify 時同一次請求照內容回 room／importance／mood／valence／arousal／tags
 * （規則跟提取同一份，classifyRules.ts），沒有很像的、沒有最近的記憶也照樣送；問不到就照原本寫死的值存。
 *
 * 總結的標準（summary，2026-12-21 Liora：里程碑那場的總結一直被當成重複，宮殿裡卻找不到像的）：
 * 總結又長、又都是同兩個人，彼此本來就很像。送總結時不走 0.90 的硬閘，0.80 以上全交給模型，
 * 照總結那套判：舊記憶「整段」講過同一段經過才算 dup，只講了其中一小段、只是人物地點心情像都不算；
 * force＝用戶看過了說還是要存，只判斷是不是同一件事、不判 dup。
 *
 * 日期照故事的時鐘（utils/storyTimeMap.ts 的 MemoryNodeTime）：每條照它那條線、那場見面換成故事裡的日子，
 * 不然在同一個現實的下午演了好幾天的故事，每條都寫「今天」，模型只好當成同一件事。整個角色都沒設時間時一字不差。
 */

import type { LinkType, MemoryNode } from './types';
import type { LightLLMConfig } from './pipeline';
import { safeFetchJson } from '../safeApi';
import { safeParseJsonArray } from './jsonUtils';
import { formatMemoryDateWithDistance } from './memoryDate';
import { memoryContentForRecall } from './relativeTime';
import { memoryCalendarFor } from '../memoryCalendar';
import { MEMORY_MOODS, VA_RULE_LINES, parseMemoryMeta, roomRuleLines, type MemoryClassify, type MemoryMeta } from './classifyRules';
import { nodeStoryAt, type MemoryNodeTime } from '../storyTimeMap';
import { loadMemoryNodeTime } from '../lineStoryTimeLoad';
import { isMemoItem, isMemoStateItem, knownMemoLine, memoKindRuleLines, type KnownMemoRef } from './memos';
import { memoOnlyWritingLines } from './memoBackfill';

/** 相似度落在 [NEAR_DUP_LOW, 0.90] 才問模型 */
export const NEAR_DUP_LOW = 0.8;
/** 每條新記憶最多帶幾條最像的舊記憶去比 */
export const NEAR_DUP_MAX_MATCHES = 3;
/** 一次請求最多問幾條（再多分批）；按次收費，一次多問一點 */
export const NEAR_DUP_BATCH = 40;

export type NearDupVerdict = 'new' | 'dup' | 'same_event';

export interface NearDupMatch {
    node: MemoryNode;
    similarity: number;
}

export interface NearDupCandidate {
    node: MemoryNode;
    /** 很像的舊記憶；沒有＝只問關聯（linkAll） */
    matches: NearDupMatch[];
    /** 好幾個人的記憶一起問時（群聊、角色私聊）：這組是誰的；舊記憶都是他自己的 */
    ownerName?: string;
}

export interface DeepLink {
    sourceId: string;
    targetId: string;
    type: Extract<LinkType, 'causal' | 'person' | 'metaphor'>;
    strength: number;
}

export interface NearDupDecision {
    verdict: NearDupVerdict;
    /** dup／same_event 指向的那條舊記憶 */
    targetId?: string;
    /** 順便判斷的深層關聯（給了 linkCandidates 才有） */
    links?: DeepLink[];
    /** 順便照內容分的類（開了 classify 才有；dup 不給） */
    meta?: MemoryMeta;
}

export interface NearDupJudge {
    llm: LightLLMConfig;
    charId?: string;
    charName?: string;
    /** 順便判斷深層關聯時拿來比的舊記憶（通常是最近 8 條） */
    linkCandidates?: MemoryNode[];
    /** 每條新記憶都送（沒有很像的也送、只問關聯）；匯入那幾條路用，取代 buildLinks 的那一次 */
    linkAll?: boolean;
    /**
     * 每條新記憶都送，同一次照內容分房間、標籤、心情、重要性（總結送進宮殿那條路用）。
     * 好幾個人一起存時（多人見面的總結送給在場的每一位）每組照標的那一位分
     */
    classify?: MemoryClassify;
    /** 送進來的是整理好的總結（見面、角色之間）：照總結的標準判斷重複 */
    summary?: NearDupSummary;
    /**
     * 同一次順便把總結裡的小事寫成記事（plans/memory-memos.md 第 3 批）。
     * 記事牆關著不給＝提示詞一字不差；好幾個人一起存時不帶
     */
    memos?: NearDupMemos;
}

export interface NearDupMemos {
    /** 用戶叫什麼（記事裡寫名字）；沒有用戶在場的總結（角色之間）留空 */
    userLabel?: string;
    /** 這條線已經記得的小事（K# 照這個排） */
    known?: ReadonlyArray<KnownMemoRef>;
}

/** 回覆裡的一條記事和它出自哪條新記憶（N#） */
export interface NearDupMemoItem {
    nodeId: string;
    item: Record<string, unknown>;
}

export interface NearDupSummary {
    /** 用戶看過了、說還是要存：不判 dup，只判斷是不是同一件事（是就歸進同一個事件盒） */
    force?: boolean;
}

/** 一條記憶照哪把時鐘（照記憶的主人）；沒有＝照現實 */
export type NodeTimeOf = (node: MemoryNode) => MemoryNodeTime | undefined;

const DEEP_LINK_TYPES = new Set(['causal', 'person', 'metaphor']);

/**
 * 給模型看的一條記憶：日期＋內文（舊記憶裡的「昨天」補上日期，免得拿錯的日子去比）。
 * time：照故事的時鐘換成故事裡的日子（沒有照現實）
 */
function memoryLine(node: MemoryNode, now: number, limit = 400, time?: MemoryNodeTime): string {
    const at = time ? nodeStoryAt(time, node, node.createdAt) : node.createdAt;
    const content = time ? memoryContentForRecall(node, undefined, time.at(node)) : memoryContentForRecall(node);
    return `[${formatMemoryDateWithDistance(at, time ? time.now(node) : now, memoryCalendarFor(node.charId))}] ${content.replace(/\s+/g, ' ').trim().slice(0, limit)}`;
}

/** 要分類時新記憶給全文（一段總結常常好幾百字，只看開頭分不準）；舊記憶照舊截 400 */
const CLASSIFY_CONTENT_LIMIT = 4000;
/** 送總結時舊記憶多給一點：只看開頭 400 字，分不出舊的那條是「整段講過」還是只講了一小段 */
const SUMMARY_MATCH_LIMIT = 1500;

/** 送總結時的判斷標準（summary 有給才換上；沒給一字不差） */
function summaryVerdictRules(summary: NearDupSummary): string {
    if (summary.force) return `這幾段是整理好的總結，用戶看過了、說一定要存，所以不判斷要不要存，只判斷它跟舊記憶的關係：

- "same_event"：跟某條舊記憶是**同一段經過**（或同一場故事的總覽和其中一段）→ 歸成同一件事。target 寫是哪一條。
- "new"：不同的經過。
不要寫 "dup"。`;
    return `這幾段是整理好的總結（一場見面、一段劇情、角色之間的一段經過），標準比一般記憶嚴：

- "dup"：舊記憶裡已經有**同一段經過**的完整記錄（例如同一段劇情的總結已經送過一次），新的這條沒有多出任何事情 → 不存。target 寫是哪一條舊記憶。
- "same_event"：跟某條舊記憶是同一段經過，但新的這條多了事情、結果或重要細節；或者是同一場故事的總覽和其中一段 → 要存，並跟那條舊記憶歸成同一件事。target 寫是哪一條。
- "new"：不同的經過——故事裡不同天、不同場見面、同一場故事裡的另一段 → 照常存。

判斷原則：
- 只有舊記憶「整段」都已經講過這段經過才算 "dup"。舊記憶只記了其中一小段，或只是提到同樣的人、地方、心情、說話方式，都不是 "dup"。
- 日期不同（方括號裡的日期、內文寫的日期）就是不同的經過，除非內文明顯是同一件事。
- 〈〉裡的故事名一樣不代表是同一段：一場故事可以有好幾段摘要，寫的是不同天、不同的事。
- 里程碑、轉折、第一次發生的事，就算跟以前的事很像也要存。
- 拿不準就選 "new"——多存一條比漏掉一段重要的經過好。`;
}

/** 分類那段（開了 classify 才有） */
function classifyBlock(classify: MemoryClassify, charName: string | undefined, withLinks: boolean, single: boolean, multi = false): string {
    const userLabel = classify.userLabel || '用戶';
    // 好幾個人一起問：每組照標的那一位分（同一段總結，各人放的房間、心情可以不一樣）
    const owner = multi ? '那一組標的那一位' : charName || '記憶的主人';
    const whose = multi
        ? `下面的「我」是每組標的那一位（每組是那一位自己的記憶，照他的角度分），${userLabel}是跟他們說話的那個人`
        : `下面的「我」是${owner}（這是${owner}的記憶），${userLabel}是跟${owner}說話的那個人`;
    const [lo, hi] = classify.importance || [1, 10];
    return `

另外，${single ? '這條' : '這幾條'}新記憶是整理好才送進來的總結，還沒分房間、標籤和心情。照內容替每條新記憶填下面這些欄位（被判成 "dup" 的不用填）${withLinks ? '，跟 links 寫在同一項裡' : ''}：
- room：放哪個房間。${whose}；一段總結裡有好幾件事，照最主要的那件分：
${roomRuleLines(userLabel)}
- importance：${lo}–${hi}，照這段經過對${owner}有多重要
- mood：${MEMORY_MOODS.join(', ')} 選一個（照${owner}在這段經過裡主要的心情）
- valence、arousal：情感座標
${VA_RULE_LINES}
- tags：2–5 個照內容寫的關鍵詞——出現的人、地點、東西、這段在講什麼事；不要寫「見面」「線下故事」「總結」這種每條都一樣的詞${classify.entities ? `
- entities：這條記憶裡明確出現的專名（人名、暱稱、地點、組織、項目、產品、帳號或域名），不要寫「朋友」「他」這種泛稱、不要猜別名。格式 {"name":"霧嵐","type":"person"}（虛構示例）` : ''}`;
}

export function buildNearDupPrompt(
    candidates: NearDupCandidate[], charName?: string, now: number = Date.now(), linkCandidates: MemoryNode[] = [],
    classify?: MemoryClassify,
    /** summary：照總結的標準判斷；timeOf：日期照故事的時鐘；memos：順便寫記事。都沒給一字不差 */
    opts: { summary?: NearDupSummary; timeOf?: NodeTimeOf; memos?: NearDupMemos } = {},
): string {
    const owners = [...new Set(candidates.map(c => c.ownerName).filter((n): n is string => !!n))];
    const multi = owners.length > 0;
    const who = multi ? `${owners.join('、')}各自的` : charName ? `${charName}的` : '';
    const withLinks = linkCandidates.length > 0;
    const { summary, timeOf } = opts;
    const memos = multi ? undefined : opts.memos;
    const line = (node: MemoryNode, limit?: number) => memoryLine(node, now, limit, timeOf?.(node));
    const blocks = candidates.map((c, i) => [
        `N${i}（新${c.ownerName ? `・${c.ownerName}的記憶` : ''}）${line(c.node, classify ? CLASSIFY_CONTENT_LIMIT : 400)}`,
        ...c.matches.map((m, j) => `  N${i}-O${j}（舊）${line(m.node, summary ? SUMMARY_MATCH_LIMIT : undefined)}`),
        ...(c.matches.length === 0 ? [classify ? '  （沒有很像的舊記憶：verdict 寫 "new"）' : '  （沒有很像的舊記憶：verdict 寫 "new"，只看關聯）'] : []),
    ].join('\n')).join('\n\n');
    // 好幾個人一起問：L 標是誰的，只能連到同一個人自己的舊記憶
    const ownerOfChar = new Map(candidates.filter(c => c.ownerName).map(c => [c.node.charId, c.ownerName!]));
    const linkOwner = (n: MemoryNode) => (multi && ownerOfChar.get(n.charId) ? `（${ownerOfChar.get(n.charId)}的）` : '');
    const linkBlock = withLinks ? `

另外，順便找出新記憶和舊記憶之間的深層關聯（舊記憶包括每組裡的 O，和下面「最近的記憶」L）：
- "causal"：因果（一件事導致了另一件事）
- "person"：提到了同一個人
- "metaphor"：隱喻／類比（不同的事，但情感模式相似）
只列真的有關聯的，寫在那條新記憶的 links 裡，strength 0.3–0.8；沒有就不寫 links。被判成 "dup" 的不用寫。${multi ? `
每條新記憶只能連到同一個人自己的舊記憶（那一組的 O、L 裡標了他名字的），不同人的記憶不互連。` : ''}

最近的記憶：
${linkCandidates.map((n, i) => `L${i}${linkOwner(n)} ${line(n)}`).join('\n')}` : '';
    const classified = `"room": "bedroom", "importance": 7, "mood": "tender", "valence": 0.6, "arousal": 0.2, "tags": ["舊書店", "詩集", "十年前的字"]`;
    const baseExample = classify
        ? `[{"n": "N0", "verdict": "new", ${withLinks ? `"links": [{"to": "L2", "type": "person", "strength": 0.6}], ` : ''}${classified}}]`
        : withLinks
        ? `[{"n": "N0", "verdict": "dup", "target": "N0-O1"}, {"n": "N1", "verdict": "new", "links": [{"to": "L2", "type": "person", "strength": 0.6}]}]`
        : `[{"n": "N0", "verdict": "dup", "target": "N0-O1"}, {"n": "N1", "verdict": "new"}]`;
    const example = memos ? `${baseExample.slice(0, -1)}, ${memoExample(memos)}]` : baseExample;
    const rules = summary ? summaryVerdictRules(summary) : `- "dup"：舊記憶已經記過這件事，新的這條沒有新的事實、進展或細節，只是換句話說 → 不存。target 寫是哪一條舊記憶。
- "same_event"：跟某條舊記憶是**同一件事**，但新的這條有新進展、結果或重要的新細節 → 要存，並跟那條舊記憶歸成同一件事。target 寫是哪一條。
- "new"：只是主題、人物或心情像，其實是**不同的事**（不同天發生的另一次、另一個情境）→ 照常存。

判斷原則：
- 日期不同、內容像，多半是不同的事（例如每天都會發生的日常），除非明顯是同一件事的後續。
- 拿不準就選 "new"——多存一條比漏掉一件事好。`;
    return `你在幫忙整理${who}記憶。下面每一組是一條剛寫好的新記憶（N），和幾條很像的舊記憶（O）。
請判斷每條新記憶要不要存：${multi ? '\n（每組標了是誰的記憶，舊記憶 O 也是同一個人自己的；不同人記同一件事不算重複。）' : ''}

${rules}

${blocks}${linkBlock}${classify ? classifyBlock(classify, charName, withLinks, candidates.length === 1, multi) : ''}${memos ? memoBlock(memos, charName) : ''}

${memos ? '只輸出嚴格 JSON 數組（每條新記憶一項，每條記事也各一項），不要 markdown 包裹：' : '只輸出嚴格 JSON 數組，每條新記憶一項，不要 markdown 包裹：'}
${example}`;
}

const memoExample = (memos: NearDupMemos) => {
    const user = memos.userLabel || '用戶';
    return `{"memo": "我把絕版相框交給${user}", "kind": "item", "about": "我", "people": ["${user}"], "of": "N0"}`;
};

/** 順便寫記事那一段（plans/memory-memos.md 第 3 批）：記事是記憶的主人自己的便條 */
function memoBlock(memos: NearDupMemos, charName?: string): string {
    const user = memos.userLabel || '用戶';
    const me = charName || '記憶的主人';
    const known = memos.known || [];
    const knownLines = known.map(knownMemoLine);
    return `

## 記事（一句話的小事）
另外，把新記憶（N）裡值得記下的**小事**寫成「記事」，放在同一個陣列裡。記事是${me}自己的便條：用${me}的口吻寫，「我」就是${me}。新記憶已經寫了整件事的經過；記事只抓裡面一個具體的點，之後聊到相關的事時用得上。種類（kind）：
${memoKindRuleLines(user).join('\n')}

寫法：
${memoOnlyWritingLines(user, 'summary', { hasKnown: known.length > 0, known }).join('\n')}
- 判成 "dup" 的那條不用寫記事。${known.length ? `

### ${me}已經記得的小事（記事）
${knownLines.join('\n')}` : ''}

記事的格式（跟上面的判斷寫在同一個陣列裡；記事不寫 n、verdict）：
${memoExample(memos)}`;
}

/** 讀模型的回覆；讀不懂的那一條就當沒判斷（＝new） */
/** 讀一條新記憶的 links：指向那組的 O 或最近的 L；類型不對、指不到的丟掉 */
function parseLinks(raw: unknown, candidate: NearDupCandidate, linkCandidates: MemoryNode[]): DeepLink[] {
    if (!Array.isArray(raw)) return [];
    const out: DeepLink[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        if (typeof row.type !== 'string' || !DEEP_LINK_TYPES.has(row.type)) continue;
        const to = typeof row.to === 'string' ? row.to.trim() : '';
        const l = /^L(\d+)$/.exec(to);
        const o = /(?:^|-)O(\d+)$/.exec(to);
        const target = l ? linkCandidates[Number(l[1])] : o ? candidate.matches[Number(o[1])]?.node : undefined;
        // 好幾個人一起問時：只能連到這條新記憶的主人自己的舊記憶
        if (!target || target.charId !== candidate.node.charId || target.id === candidate.node.id || out.some(x => x.targetId === target.id && x.type === row.type)) continue;
        const strength = typeof row.strength === 'number' && Number.isFinite(row.strength) ? row.strength : 0.5;
        out.push({ sourceId: candidate.node.id, targetId: target.id, type: row.type as DeepLink['type'], strength: Math.max(0.3, Math.min(0.8, strength)) });
    }
    return out;
}

export function parseNearDupReply(
    parsed: unknown[], candidates: NearDupCandidate[], linkCandidates: MemoryNode[] = [], classify?: MemoryClassify,
    /** 用戶說了還是要存（summary.force）：模型寫了 dup 也當同一件事收下 */
    summary?: NearDupSummary,
): Map<string, NearDupDecision> {
    const out = new Map<string, NearDupDecision>();
    for (const item of parsed) {
        // 記事、約定的狀態（{"done": "K3", "of": "N0"}）不是判斷，就算模型寫了 n
        if (!item || typeof item !== 'object' || isMemoItem(item) || isMemoStateItem(item)) continue;
        const row = item as Record<string, unknown>;
        const n = typeof row.n === 'string' ? /^N(\d+)$/.exec(row.n.trim()) : null;
        if (!n) continue;
        const candidate = candidates[Number(n[1])];
        if (!candidate) continue;
        const wrote = candidate.matches.length === 0 ? 'new' : row.verdict;
        const said = summary?.force && wrote === 'dup' ? 'same_event' : wrote;
        // 要分類時 verdict 寫壞了也當 new 收下分類與關聯（本來就是「讀不懂＝new」）
        const verdict = classify && said !== 'dup' && said !== 'same_event' ? 'new' : said;
        if (verdict !== 'dup' && verdict !== 'same_event' && verdict !== 'new') continue;
        const links = linkCandidates.length > 0 ? parseLinks(row.links, candidate, linkCandidates) : [];
        const meta = classify ? parseMemoryMeta(row, classify) : undefined;
        const withLinks = { ...(links.length > 0 ? { links } : {}), ...(meta ? { meta } : {}) };
        if (verdict === 'new') { out.set(candidate.node.id, { verdict, ...withLinks }); continue; }
        // target 可以寫 "N0-O1" 或只寫 "O1"
        const t = typeof row.target === 'string' ? /(?:^|-)O(\d+)$/.exec(row.target.trim()) : null;
        const match = t ? candidate.matches[Number(t[1])] : candidate.matches.length === 1 ? candidate.matches[0] : undefined;
        if (!match) {
            // 說是重複卻沒說跟誰 → 不採信，照常存（關聯、分類照收）
            if (links.length > 0 || meta) out.set(candidate.node.id, { verdict: 'new', ...withLinks });
            continue;
        }
        out.set(candidate.node.id, verdict === 'dup' ? { verdict, targetId: match.node.id } : { verdict, targetId: match.node.id, ...withLinks });
    }
    return out;
}

export interface NearDupJudgeResult {
    decisions: Map<string, NearDupDecision>;
    /** 真的問到了的新記憶 id（請求成功的那幾批）；關聯只對它們算數 */
    judgedIds: Set<string>;
    /** judge.memos 給了才有：順便寫的記事，照 of 對回是哪條新記憶（還沒解析，呼叫端照自己的線與時間讀） */
    memoItems?: NearDupMemoItem[];
}

/** 讀回覆裡的記事：of（或寫成 n）指回這批的第幾條；一批只有一條時沒寫也算它的 */
export function pickNearDupMemoItems(parsed: unknown[], batch: ReadonlyArray<NearDupCandidate>): NearDupMemoItem[] {
    const out: NearDupMemoItem[] = [];
    for (const item of parsed) {
        // 記事、已經記得的約定做到了（{"done": "K3", "of": "N0"}）
        if (!isMemoItem(item) && !isMemoStateItem(item)) continue;
        const row = item as Record<string, unknown>;
        const ref = typeof row.of === 'string' ? row.of : typeof row.n === 'string' ? row.n : '';
        const m = /N(\d+)/.exec(ref.trim());
        const candidate = m ? batch[Number(m[1])] : batch.length === 1 ? batch[0] : undefined;
        if (candidate) out.push({ nodeId: candidate.node.id, item: row });
    }
    return out;
}

/**
 * 問模型：重複判斷＋（給了 linkCandidates 時）深層關聯，一次請求最多 NEAR_DUP_BATCH 條。
 * 問不到的不在 decisions 裡（呼叫端當 new）。永遠不丟例外。
 */
export async function judgeNearDupAndLinks(
    candidates: NearDupCandidate[],
    judge: NearDupJudge,
): Promise<NearDupJudgeResult> {
    const decisions = new Map<string, NearDupDecision>();
    const judgedIds = new Set<string>();
    if (candidates.length === 0) return { decisions, judgedIds };
    if (!judge.llm?.baseUrl || !judge.llm.apiKey || !judge.llm.model) return { decisions, judgedIds };
    const linkCandidates = judge.linkCandidates || [];
    const timeOf = await loadNodeTimes([...candidates.flatMap(c => [c.node, ...c.matches.map(m => m.node)]), ...linkCandidates]);
    const opts = { ...(judge.summary ? { summary: judge.summary } : {}), ...(timeOf ? { timeOf } : {}), ...(judge.memos ? { memos: judge.memos } : {}) };
    const memoItems: NearDupMemoItem[] = [];
    for (let start = 0; start < candidates.length; start += NEAR_DUP_BATCH) {
        const batch = candidates.slice(start, start + NEAR_DUP_BATCH);
        try {
            const data = await safeFetchJson(
                `${judge.llm.baseUrl.replace(/\/+$/, '')}/chat/completions`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${judge.llm.apiKey}` },
                    body: JSON.stringify({
                        model: judge.llm.model,
                        messages: [{ role: 'user', content: buildNearDupPrompt(batch, judge.charName, Date.now(), linkCandidates, judge.classify, opts) }],
                        temperature: 0.1,
                        max_tokens: 6000,
                        stream: false,
                    }),
                },
                2, 90_000, {
                    appName: '記憶宮殿', charId: judge.charId, charName: judge.charName,
                    purpose: `${judge.classify
                        ? (linkCandidates.length > 0 ? '記憶分類、查重與關聯' : '記憶分類與查重')
                        : linkCandidates.length > 0 ? '記憶查重與關聯' : '記憶查重'}${judge.memos ? '＋記事' : ''}`,
                },
            );
            const reply = data.choices?.[0]?.message?.content || '';
            const rows = safeParseJsonArray(reply);
            for (const [id, decision] of parseNearDupReply(rows, batch, linkCandidates, judge.classify, judge.summary)) decisions.set(id, decision);
            if (judge.memos) memoItems.push(...pickNearDupMemoItems(rows, batch));
            for (const c of batch) judgedIds.add(c.node.id);
        } catch (e: any) {
            console.warn(`♻️ [NearDup] 判斷失敗，這批照常存入: ${e?.message || e}`);
        }
    }
    return { decisions, judgedIds, ...(judge.memos ? { memoItems } : {}) };
}

/**
 * 這幾條記憶各照誰的時鐘（照記憶的主人讀，一個人讀一次）。整批都沒有時鐘回 undefined＝照現實、一字不差。
 * 讀不到（沒有角色、資料庫出錯）就當沒有。
 */
async function loadNodeTimes(nodes: MemoryNode[]): Promise<NodeTimeOf | undefined> {
    const owners = [...new Set(nodes.map(n => n.charId).filter(Boolean))];
    const times = new Map<string, MemoryNodeTime>();
    for (const charId of owners) {
        const time = await loadMemoryNodeTime(charId).catch(() => undefined);
        if (time) times.set(charId, time);
    }
    return times.size > 0 ? node => times.get(node.charId) : undefined;
}

/** 只要重複判斷（舊的呼叫法） */
export async function judgeNearDuplicates(
    candidates: NearDupCandidate[],
    judge: NearDupJudge,
): Promise<Map<string, NearDupDecision>> {
    return (await judgeNearDupAndLinks(candidates, judge)).decisions;
}
