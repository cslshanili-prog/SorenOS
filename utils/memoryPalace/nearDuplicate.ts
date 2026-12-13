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
 */

import type { MemoryNode } from './types';
import type { LightLLMConfig } from './pipeline';
import { safeFetchJson } from '../safeApi';
import { safeParseJsonArray } from './jsonUtils';
import { formatMemoryDateWithDistance } from './memoryDate';
import { memoryContentForRecall } from './relativeTime';

/** 相似度落在 [NEAR_DUP_LOW, 0.90] 才問模型 */
export const NEAR_DUP_LOW = 0.8;
/** 每條新記憶最多帶幾條最像的舊記憶去比 */
export const NEAR_DUP_MAX_MATCHES = 3;
/** 一次請求最多問幾條（再多分批） */
export const NEAR_DUP_BATCH = 12;

export type NearDupVerdict = 'new' | 'dup' | 'same_event';

export interface NearDupMatch {
    node: MemoryNode;
    similarity: number;
}

export interface NearDupCandidate {
    node: MemoryNode;
    matches: NearDupMatch[];
}

export interface NearDupDecision {
    verdict: NearDupVerdict;
    /** dup／same_event 指向的那條舊記憶 */
    targetId?: string;
}

export interface NearDupJudge {
    llm: LightLLMConfig;
    charId?: string;
    charName?: string;
}

/** 給模型看的一條記憶：日期＋內文（舊記憶裡的「昨天」補上日期，免得拿錯的日子去比） */
function memoryLine(node: MemoryNode, now: number): string {
    return `[${formatMemoryDateWithDistance(node.createdAt, now)}] ${memoryContentForRecall(node).replace(/\s+/g, ' ').trim().slice(0, 400)}`;
}

export function buildNearDupPrompt(candidates: NearDupCandidate[], charName?: string, now: number = Date.now()): string {
    const who = charName ? `${charName}的` : '';
    const blocks = candidates.map((c, i) => [
        `N${i}（新）${memoryLine(c.node, now)}`,
        ...c.matches.map((m, j) => `  N${i}-O${j}（舊）${memoryLine(m.node, now)}`),
    ].join('\n')).join('\n\n');
    return `你在幫忙整理${who}記憶。下面每一組是一條剛寫好的新記憶（N），和幾條很像的舊記憶（O）。
請判斷每條新記憶要不要存：

- "dup"：舊記憶已經記過這件事，新的這條沒有新的事實、進展或細節，只是換句話說 → 不存。target 寫是哪一條舊記憶。
- "same_event"：跟某條舊記憶是**同一件事**，但新的這條有新進展、結果或重要的新細節 → 要存，並跟那條舊記憶歸成同一件事。target 寫是哪一條。
- "new"：只是主題、人物或心情像，其實是**不同的事**（不同天發生的另一次、另一個情境）→ 照常存。

判斷原則：
- 日期不同、內容像，多半是不同的事（例如每天都會發生的日常），除非明顯是同一件事的後續。
- 拿不準就選 "new"——多存一條比漏掉一件事好。

${blocks}

只輸出嚴格 JSON 數組，每條新記憶一項，不要 markdown 包裹：
[{"n": "N0", "verdict": "dup", "target": "N0-O1"}, {"n": "N1", "verdict": "new"}]`;
}

/** 讀模型的回覆；讀不懂的那一條就當沒判斷（＝new） */
export function parseNearDupReply(parsed: unknown[], candidates: NearDupCandidate[]): Map<string, NearDupDecision> {
    const out = new Map<string, NearDupDecision>();
    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const n = typeof row.n === 'string' ? /^N(\d+)$/.exec(row.n.trim()) : null;
        if (!n) continue;
        const candidate = candidates[Number(n[1])];
        if (!candidate) continue;
        const verdict = row.verdict;
        if (verdict !== 'dup' && verdict !== 'same_event' && verdict !== 'new') continue;
        if (verdict === 'new') { out.set(candidate.node.id, { verdict }); continue; }
        // target 可以寫 "N0-O1" 或只寫 "O1"
        const t = typeof row.target === 'string' ? /(?:^|-)O(\d+)$/.exec(row.target.trim()) : null;
        const match = t ? candidate.matches[Number(t[1])] : candidate.matches.length === 1 ? candidate.matches[0] : undefined;
        if (!match) continue; // 說是重複卻沒說跟誰 → 不採信，照常存
        out.set(candidate.node.id, { verdict, targetId: match.node.id });
    }
    return out;
}

/**
 * 問模型。回傳每條新記憶（id）的判斷；問不到的不在 Map 裡（呼叫端當 new）。
 * 永遠不丟例外。
 */
export async function judgeNearDuplicates(
    candidates: NearDupCandidate[],
    judge: NearDupJudge,
): Promise<Map<string, NearDupDecision>> {
    const result = new Map<string, NearDupDecision>();
    if (candidates.length === 0) return result;
    if (!judge.llm?.baseUrl || !judge.llm.apiKey || !judge.llm.model) return result;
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
                        messages: [{ role: 'user', content: buildNearDupPrompt(batch, judge.charName) }],
                        temperature: 0.1,
                        max_tokens: 2000,
                        stream: false,
                    }),
                },
                2, 60_000, { appName: '記憶宮殿', charId: judge.charId, charName: judge.charName, purpose: '記憶查重' },
            );
            const reply = data.choices?.[0]?.message?.content || '';
            for (const [id, decision] of parseNearDupReply(safeParseJsonArray(reply), batch)) result.set(id, decision);
        } catch (e: any) {
            console.warn(`♻️ [NearDup] 判斷失敗，這批照常存入: ${e?.message || e}`);
        }
    }
    return result;
}
