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
 */

import type { LinkType, MemoryNode } from './types';
import type { LightLLMConfig } from './pipeline';
import { safeFetchJson } from '../safeApi';
import { safeParseJsonArray } from './jsonUtils';
import { formatMemoryDateWithDistance } from './memoryDate';
import { memoryContentForRecall } from './relativeTime';
import { MEMORY_MOODS, VA_RULE_LINES, parseMemoryMeta, roomRuleLines, type MemoryClassify, type MemoryMeta } from './classifyRules';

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
    /** 每條新記憶都送，同一次照內容分房間、標籤、心情、重要性（總結送進宮殿那條路用；好幾個人一起存時不帶） */
    classify?: MemoryClassify;
}

const DEEP_LINK_TYPES = new Set(['causal', 'person', 'metaphor']);

/** 給模型看的一條記憶：日期＋內文（舊記憶裡的「昨天」補上日期，免得拿錯的日子去比） */
function memoryLine(node: MemoryNode, now: number, limit = 400): string {
    return `[${formatMemoryDateWithDistance(node.createdAt, now)}] ${memoryContentForRecall(node).replace(/\s+/g, ' ').trim().slice(0, limit)}`;
}

/** 要分類時新記憶給全文（一段總結常常好幾百字，只看開頭分不準）；舊記憶照舊截 400 */
const CLASSIFY_CONTENT_LIMIT = 4000;

/** 分類那段（開了 classify 才有） */
function classifyBlock(classify: MemoryClassify, charName: string | undefined, withLinks: boolean, single: boolean): string {
    const userLabel = classify.userLabel || '用戶';
    const owner = charName || '記憶的主人';
    const [lo, hi] = classify.importance || [1, 10];
    return `

另外，${single ? '這條' : '這幾條'}新記憶是整理好才送進來的總結，還沒分房間、標籤和心情。照內容替每條新記憶填下面這些欄位（被判成 "dup" 的不用填）${withLinks ? '，跟 links 寫在同一項裡' : ''}：
- room：放哪個房間。下面的「我」是${owner}（這是${owner}的記憶），${userLabel}是跟${owner}說話的那個人；一段總結裡有好幾件事，照最主要的那件分：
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
): string {
    const owners = [...new Set(candidates.map(c => c.ownerName).filter((n): n is string => !!n))];
    const multi = owners.length > 0;
    const who = multi ? `${owners.join('、')}各自的` : charName ? `${charName}的` : '';
    const withLinks = linkCandidates.length > 0;
    const blocks = candidates.map((c, i) => [
        `N${i}（新${c.ownerName ? `・${c.ownerName}的記憶` : ''}）${memoryLine(c.node, now, classify ? CLASSIFY_CONTENT_LIMIT : 400)}`,
        ...c.matches.map((m, j) => `  N${i}-O${j}（舊）${memoryLine(m.node, now)}`),
        ...(c.matches.length === 0 ? [classify ? '  （沒有很像的舊記憶：verdict 寫 "new"）' : '  （沒有很像的舊記憶：verdict 寫 "new"，只看關聯）'] : []),
    ].join('\n')).join('\n\n');
    const linkBlock = withLinks ? `

另外，順便找出新記憶和舊記憶之間的深層關聯（舊記憶包括每組裡的 O，和下面「最近的記憶」L）：
- "causal"：因果（一件事導致了另一件事）
- "person"：提到了同一個人
- "metaphor"：隱喻／類比（不同的事，但情感模式相似）
只列真的有關聯的，寫在那條新記憶的 links 裡，strength 0.3–0.8；沒有就不寫 links。被判成 "dup" 的不用寫。

最近的記憶：
${linkCandidates.map((n, i) => `L${i} ${memoryLine(n, now)}`).join('\n')}` : '';
    const classified = `"room": "bedroom", "importance": 7, "mood": "tender", "valence": 0.6, "arousal": 0.2, "tags": ["舊書店", "詩集", "十年前的字"]`;
    const example = classify
        ? `[{"n": "N0", "verdict": "new", ${withLinks ? `"links": [{"to": "L2", "type": "person", "strength": 0.6}], ` : ''}${classified}}]`
        : withLinks
        ? `[{"n": "N0", "verdict": "dup", "target": "N0-O1"}, {"n": "N1", "verdict": "new", "links": [{"to": "L2", "type": "person", "strength": 0.6}]}]`
        : `[{"n": "N0", "verdict": "dup", "target": "N0-O1"}, {"n": "N1", "verdict": "new"}]`;
    return `你在幫忙整理${who}記憶。下面每一組是一條剛寫好的新記憶（N），和幾條很像的舊記憶（O）。
請判斷每條新記憶要不要存：${multi ? '\n（每組標了是誰的記憶，舊記憶 O 也是同一個人自己的；不同人記同一件事不算重複。）' : ''}

- "dup"：舊記憶已經記過這件事，新的這條沒有新的事實、進展或細節，只是換句話說 → 不存。target 寫是哪一條舊記憶。
- "same_event"：跟某條舊記憶是**同一件事**，但新的這條有新進展、結果或重要的新細節 → 要存，並跟那條舊記憶歸成同一件事。target 寫是哪一條。
- "new"：只是主題、人物或心情像，其實是**不同的事**（不同天發生的另一次、另一個情境）→ 照常存。

判斷原則：
- 日期不同、內容像，多半是不同的事（例如每天都會發生的日常），除非明顯是同一件事的後續。
- 拿不準就選 "new"——多存一條比漏掉一件事好。

${blocks}${linkBlock}${classify ? classifyBlock(classify, charName, withLinks, candidates.length === 1) : ''}

只輸出嚴格 JSON 數組，每條新記憶一項，不要 markdown 包裹：
${example}`;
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
        if (!target || target.id === candidate.node.id || out.some(x => x.targetId === target.id && x.type === row.type)) continue;
        const strength = typeof row.strength === 'number' && Number.isFinite(row.strength) ? row.strength : 0.5;
        out.push({ sourceId: candidate.node.id, targetId: target.id, type: row.type as DeepLink['type'], strength: Math.max(0.3, Math.min(0.8, strength)) });
    }
    return out;
}

export function parseNearDupReply(
    parsed: unknown[], candidates: NearDupCandidate[], linkCandidates: MemoryNode[] = [], classify?: MemoryClassify,
): Map<string, NearDupDecision> {
    const out = new Map<string, NearDupDecision>();
    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const n = typeof row.n === 'string' ? /^N(\d+)$/.exec(row.n.trim()) : null;
        if (!n) continue;
        const candidate = candidates[Number(n[1])];
        if (!candidate) continue;
        const said = candidate.matches.length === 0 ? 'new' : row.verdict;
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
                        messages: [{ role: 'user', content: buildNearDupPrompt(batch, judge.charName, Date.now(), linkCandidates, judge.classify) }],
                        temperature: 0.1,
                        max_tokens: 6000,
                        stream: false,
                    }),
                },
                2, 90_000, {
                    appName: '記憶宮殿', charId: judge.charId, charName: judge.charName,
                    purpose: judge.classify
                        ? (linkCandidates.length > 0 ? '記憶分類、查重與關聯' : '記憶分類與查重')
                        : linkCandidates.length > 0 ? '記憶查重與關聯' : '記憶查重',
                },
            );
            const reply = data.choices?.[0]?.message?.content || '';
            for (const [id, decision] of parseNearDupReply(safeParseJsonArray(reply), batch, linkCandidates, judge.classify)) decisions.set(id, decision);
            for (const c of batch) judgedIds.add(c.node.id);
        } catch (e: any) {
            console.warn(`♻️ [NearDup] 判斷失敗，這批照常存入: ${e?.message || e}`);
        }
    }
    return { decisions, judgedIds };
}

/** 只要重複判斷（舊的呼叫法） */
export async function judgeNearDuplicates(
    candidates: NearDupCandidate[],
    judge: NearDupJudge,
): Promise<Map<string, NearDupDecision>> {
    return (await judgeNearDupAndLinks(candidates, judge)).decisions;
}
