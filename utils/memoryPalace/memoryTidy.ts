/**
 * 整理舊記憶（plans/memory-palace-cleanup.md 第 3 節）——純邏輯，不碰資料庫。
 *
 * 四種檢查：
 * - 時間：內文還寫「今天、昨天、最近」的，照那條的日期改寫成日期
 * - 人稱：一律是角色自己的第一人稱「我」（plans/memory-palace-detail.md 第 4、5.2 節）：把你寫成「我」、用名字叫自己、
 *   「你」看不出是誰、群聊記憶寫成旁觀的第三人稱的，都改成角色自己的視角；見面總覽和匯入的人稱不動
 * - 重複：很像的幾條分成一群，請 AI 提議合併成一條、綁成同一件事、或不是重複
 * - 事件盒日期：照盒裡成員重算摘要的日期（不用 AI）
 *
 * 跑完是一張提議清單，用戶勾了才改（收下與撤回在 tidyRun.ts）。
 */

import type { EventBox, MemoryEntity, MemoryNode } from './types';
import { hasRelativeTime, absolutizeRelativeTime } from './relativeTime';
import { formatMemoryDateWithDistance, memorySpan } from './memoryDate';
import { getLocalDateKey, parseLocalDateKey } from '../localDate';
import { nodeStoryAt, type MemoryNodeTime } from '../storyTimeMap';
import { memoryCalendarFor, memoryKeyText } from '../memoryCalendar';

// ─── 提議的形狀 ─────────────────────────────────────────

export type TidyCheck = 'time' | 'person' | 'dup' | 'span';
export type TidyFix = 'time' | 'person';

export interface TidyChecks {
    time: boolean;
    person: boolean;
    dup: boolean;
    span: boolean;
}

export const DEFAULT_TIDY_CHECKS: TidyChecks = { time: true, person: true, dup: true, span: true };

/** 提議裡記下的一條記憶（顯示「原本」用，收下時拿來比對有沒有被改過） */
export interface TidyMemberView {
    id: string;
    content: string;
    createdAt: number;
    room: MemoryNode['room'];
    eventBoxId?: string | null;
}

export interface TidyRewriteProposal {
    kind: 'rewrite';
    id: string;
    nodeId: string;
    createdAt: number;
    before: string;
    after: string;
    fixes: TidyFix[];
    note?: string;
    /** AI 沒改到、照日期機械換算的 */
    auto?: boolean;
}

export interface TidyMergeProposal {
    kind: 'merge';
    id: string;
    members: TidyMemberView[];
    after: string;
    note?: string;
}

export interface TidyBindProposal {
    kind: 'bind';
    id: string;
    members: TidyMemberView[];
    note?: string;
}

export interface TidySpanValue {
    createdAt: number;
    spanStart?: number;
    spanEnd?: number;
}

export interface TidySpanProposal {
    kind: 'span';
    id: string;
    boxId: string;
    boxName: string;
    summaryId: string;
    before: TidySpanValue;
    after: Required<TidySpanValue>;
}

export type TidyProposal = TidyRewriteProposal | TidyMergeProposal | TidyBindProposal | TidySpanProposal;

/** 提議 id 照內容定：同一件事重掃一次 id 不變（勾選、撤回紀錄對得上） */
export const rewriteProposalId = (nodeId: string) => `rw~${nodeId}`;
export const groupKey = (ids: string[]) => [...ids].sort().join('+');
export const mergeProposalId = (ids: string[]) => `mg~${groupKey(ids)}`;
export const bindProposalId = (ids: string[]) => `bd~${groupKey(ids)}`;
export const spanProposalId = (boxId: string) => `sp~${boxId}`;

export function memberView(node: MemoryNode): TidyMemberView {
    return { id: node.id, content: node.content, createdAt: node.createdAt, room: node.room, eventBoxId: node.eventBoxId ?? null };
}

// ─── 哪些記憶要看 ─────────────────────────────────────────

/** 這些說不出確切哪天，機械換算不了，交給 AI 照日期改寫或拿掉 */
const SOFT_RELATIVE = /這週|這禮拜|這個月|剛剛|剛才|最近|前幾天|前陣子|這幾天|今早|今天早上|昨天早上|上禮拜|下週|下禮拜|下個月|明年|前年|今年/;

export function hasAnyRelativeTime(content: string): boolean {
    return hasRelativeTime(content) || SOFT_RELATIVE.test(content);
}

/** 整理的對象：還會被想起的記憶（含事件盒摘要），封存的不看 */
export function tidyTextCandidates(nodes: MemoryNode[], checks: Pick<TidyChecks, 'time' | 'person'>): MemoryNode[] {
    return nodes
        .filter(n => !n.archived && (n.content || '').trim())
        .filter(n => checks.person || (checks.time && hasAnyRelativeTime(n.content)))
        .sort((a, b) => a.createdAt - b.createdAt);
}

/**
 * 換算相對時間用哪天：有原訊息來源照它（準），沒有照記憶日期（大概）。
 * time：記憶照故事的時鐘（utils/storyTimeMap.ts 的 MemoryNodeTime）——「昨天」是故事裡的昨天；沒給照現實、一字不差。
 */
export function timeReference(node: MemoryNode, time?: MemoryNodeTime): { key: string; approximate: boolean } | null {
    const anchor = node.relativeTimeAnchor?.dateKey;
    if (anchor && parseLocalDateKey(anchor) && !node.isBoxSummary) {
        if (!time) return { key: anchor, approximate: false };
        const written = node.relativeTimeAnchor?.storyDateKey;
        if (written && parseLocalDateKey(written)) return { key: written, approximate: false };
        const noon = parseLocalDateKey(anchor)!.getTime() + 12 * 3600_000;
        return { key: getLocalDateKey(new Date(nodeStoryAt(time, node, noon))), approximate: false };
    }
    const at = node.isBoxSummary && node.spanEnd ? node.spanEnd : node.createdAt;
    if (!Number.isFinite(at) || at <= 0) return null;
    return { key: getLocalDateKey(new Date(nodeStoryAt(time, node, at))), approximate: true };
}

/** 給 AI 看的記憶日期（照故事的時鐘；沒有照現實；架空曆法的世界照時間線寫） */
function tidyDate(node: MemoryNode, now: number, time?: MemoryNodeTime): string {
    const calendar = memoryCalendarFor(node.charId);
    return time
        ? formatMemoryDateWithDistance(nodeStoryAt(time, node, node.createdAt), time.now(node), calendar)
        : formatMemoryDateWithDistance(node.createdAt, now, calendar);
}

function chineseKey(key: string, charId?: string): string {
    const text = memoryKeyText(key, memoryCalendarFor(charId));
    if (text) return text;
    const [y, m, d] = key.split('-').map(Number);
    return `${y}年${m}月${d}日`;
}

// ─── 時間＋人稱：一批交給 AI ─────────────────────────────────

export const TIDY_TEXT_BATCH = 20;

export interface TidyPeople {
    charName: string;
    /** 這條記憶那條線上的「你」叫什麼 */
    userNameFor: (node: MemoryNode) => string;
    /** 角色認識的所有身份卡名字（給 AI 對人用） */
    userNames: string[];
}

function textLine(node: MemoryNode, i: number, people: TidyPeople, now: number, time?: MemoryNodeTime): string {
    const ref = timeReference(node, time);
    const refText = ref
        ? (ref.approximate ? `記憶日期 ${chineseKey(ref.key, node.charId)}` : `說這件事的那天 ${chineseKey(ref.key, node.charId)}`)
        : '日期不詳';
    const kind = node.isBoxSummary ? '一件事的整合回憶'
        : node.origin === 'digestion' ? `${people.charName}的內心獨白`
        : node.source?.overview ? '見面總覽（人稱照原樣不改）'
        : node.source?.kind === 'import' ? '匯入的記憶（人稱照原樣不改）'
        : node.groupId || node.source?.kind === 'group' ? '群聊記憶'
        : '一般記憶';
    const flags = hasAnyRelativeTime(node.content) ? '［有相對時間］' : '';
    return `T${i}（${kind}；跟「${people.userNameFor(node)}」的事；${refText}；${tidyDate(node, now, time).replace(/^.*?（/, '（')}）${flags}\n${node.content.replace(/\s+/g, ' ').trim()}`;
}

export function buildTidyTextPrompt(nodes: MemoryNode[], people: TidyPeople, checks: Pick<TidyChecks, 'time' | 'person'>, now: number = Date.now(), time?: MemoryNodeTime): string {
    const others = people.userNames.filter(Boolean);
    const sections: string[] = [];
    if (checks.time) sections.push(`【時間】標了［有相對時間］的那幾條，把「今天、昨天、前天、明天、後天、今晚、昨晚、這週、上週、下週、這個月、上個月、剛剛、最近、前幾天、去年」這類相對說法換成具體日期：
- 照那條給的日期算（「說這件事的那天」最準；只有「記憶日期」的，換出來的日期前面加「約」）。
- 寫成「12月1日」「12月1日晚上」；跟記憶日期不同年要寫年份（「2025年12月1日」）。
- 「最近、前幾天、前陣子」這種說不出哪一天的，寫成「X月X日前後」，或乾脆拿掉時間。
- 只改時間的字，其他每個字照原文。`);
    if (checks.person) sections.push(`【人稱】這些是${people.charName}自己的記憶，一律用${people.charName}的第一人稱寫：「我」就是${people.charName}；對方寫名字（「${others.join('」「') || '對方'}」，每條標了是跟誰的事），其他人也寫名字。
要改的是：
- 「我」指的不是${people.charName}（把「${others[0] || '對方'}」寫成「我」）→ 對方換成名字、${people.charName}自己的部分寫成「我」。
- 用「${people.charName}」這個名字叫自己、整段是第三人稱的（「${people.charName}覺得…」「${people.charName}和${others[0] || '對方'}…」）→ 照${people.charName}的口吻改成第一人稱，意思和細節不變。
- 「你」「他」「她」看不出是誰 → 照上下文換成名字。
- 把${people.charName}做的事、說的話寫成對方的（或反過來），而且從內文本身就看得出來。
- 名字寫錯人。
- 標「群聊記憶」的：原本多半是旁觀的口吻、第三人稱寫大家，改成${people.charName}自己在群裡的視角——${people.charName}說的、做的寫「我」；${people.charName}只是看到、聽到的照實寫成「我看到／我聽到」；不要編${people.charName}沒說過、沒做過的事。
標「人稱照原樣不改」的那幾條只看時間，人稱不動。已經是${people.charName}的第一人稱、人也沒寫錯的不要列。
只改人稱與指稱，其他每個字照原文；拿不準是誰就不要動。`);
    const list = nodes.map((n, i) => textLine(n, i, people, now, time)).join('\n\n');
    return `你在幫${people.charName}整理舊記憶，找出要修正的地方。

${sections.join('\n\n')}

沒有問題的那條不要列出來。改寫時保留原本的意思、細節和語氣，不要加原文沒有的事，也不要縮短。

${list}

只輸出嚴格 JSON 數組（不要 markdown 包裹），沒有要改的就輸出 []：
[{"id": "T0", "fix": [${[checks.time ? '"time"' : '', checks.person ? '"person"' : ''].filter(Boolean).join(', ')}], "content": "改好的整段內文", "note": "一句話說改了什麼"}]`;
}

/** 改出來的長度太離譜（只剩一半、多出一倍）就當 AI 改壞了 */
function sensibleRewrite(before: string, after: string): boolean {
    const a = before.trim().length;
    const b = after.trim().length;
    if (!b) return false;
    return b >= a * 0.5 && b <= a * 2 + 40;
}

/** 照日期把還沒換掉的相對時間補成日期（AI 漏的、或改完還殘留的） */
export function settleRewrite(node: MemoryNode, content: string, time?: MemoryNodeTime): string {
    if (!hasRelativeTime(content)) return content;
    const ref = timeReference(node, time);
    return ref ? absolutizeRelativeTime(content, ref.key, ref.approximate, memoryCalendarFor(node.charId)) : content;
}

export function parseTidyTextReply(
    parsed: unknown[],
    nodes: MemoryNode[],
    checks: Pick<TidyChecks, 'time' | 'person'>,
    time?: MemoryNodeTime,
): TidyRewriteProposal[] {
    const out = new Map<string, TidyRewriteProposal>();
    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const m = typeof row.id === 'string' ? /^T(\d+)$/.exec(row.id.trim()) : null;
        const node = m ? nodes[Number(m[1])] : undefined;
        if (!node || out.has(node.id)) continue;
        const rawFix = Array.isArray(row.fix) ? row.fix : typeof row.fix === 'string' ? [row.fix] : [];
        const fixes = [...new Set(rawFix.filter((f): f is TidyFix => (f === 'time' && checks.time) || (f === 'person' && checks.person)))];
        if (!fixes.length) continue;
        const raw = typeof row.content === 'string' ? row.content.trim() : '';
        if (!raw || !sensibleRewrite(node.content, raw)) continue;
        const after = settleRewrite(node, raw, time);
        if (after === node.content) continue;
        out.set(node.id, {
            kind: 'rewrite',
            id: rewriteProposalId(node.id),
            nodeId: node.id,
            createdAt: node.createdAt,
            before: node.content,
            after,
            fixes,
            ...(typeof row.note === 'string' && row.note.trim() ? { note: row.note.trim().slice(0, 120) } : {}),
        });
    }
    return [...out.values()];
}

/** 有「昨天」這種換算得出來的、AI 卻沒改到的，照日期機械換一次 */
export function autoTimeRewrites(nodes: MemoryNode[], covered: Set<string>, time?: MemoryNodeTime): TidyRewriteProposal[] {
    const out: TidyRewriteProposal[] = [];
    for (const node of nodes) {
        if (covered.has(node.id) || node.archived || !hasRelativeTime(node.content)) continue;
        const after = settleRewrite(node, node.content, time);
        if (after === node.content) continue;
        out.push({
            kind: 'rewrite', id: rewriteProposalId(node.id), nodeId: node.id, createdAt: node.createdAt,
            before: node.content, after, fixes: ['time'], auto: true, note: '照日期換算',
        });
    }
    return out;
}

// ─── 重複：分群 ─────────────────────────────────────────

export const TIDY_DUP_LOW = 0.8;
export const TIDY_DUP_HIGH = 0.9;
/** 0.80～0.90 的，兩條日期相差幾天以內才算可能重複（再遠多半是不同天的同類事） */
export const TIDY_DUP_WINDOW_DAYS = 14;
export const TIDY_DUP_MAX_GROUP = 6;
export const TIDY_DUP_BATCH = 6;

export const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

export interface DupGroup {
    ids: string[];
    maxSim: number;
}

/** 同一條線、同一個來處（私聊／某個群）的才比 */
function bucketOf(node: MemoryNode): string {
    return `${node.personaKey || ''}::${node.groupId ? `g:${node.groupId}` : 'p'}`;
}

function norm(v: Float32Array): number {
    let s = 0;
    for (let i = 0; i < v.length; i++) s += v[i] * v[i];
    return Math.sqrt(s);
}

/**
 * 把很像的記憶分成一群一群。
 * 邊：相似度 ≥ 0.90，或 ≥ 0.80 且日期相差 14 天內；不是重複的（用戶或 AI 說過）不連。
 * 從最像的邊開始併，一群最多 6 條，免得一路串成一大坨。
 * 每比完一段讓出主執行緒（記憶上千條時要算好幾秒）。
 */
export async function groupDuplicates(
    nodes: MemoryNode[],
    vectors: Map<string, Float32Array>,
    opts: { dismissed?: Set<string>; signal?: AbortSignal; yieldEvery?: number } = {},
): Promise<DupGroup[]> {
    const dismissed = opts.dismissed || new Set<string>();
    const pool = nodes.filter(n => !n.archived && !n.isBoxSummary && vectors.has(n.id) && (n.content || '').trim());
    // 換過向量模型的舊向量維度不同，只比多數那一種
    const dimCount = new Map<number, number>();
    for (const n of pool) { const d = vectors.get(n.id)!.length; dimCount.set(d, (dimCount.get(d) || 0) + 1); }
    const dim = [...dimCount.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const buckets = new Map<string, MemoryNode[]>();
    for (const n of pool) {
        if (vectors.get(n.id)!.length !== dim) continue;
        const k = bucketOf(n);
        buckets.set(k, [...(buckets.get(k) || []), n]);
    }

    const edges: { a: string; b: string; sim: number }[] = [];
    const windowMs = TIDY_DUP_WINDOW_DAYS * 24 * 60 * 60 * 1000;
    const yieldEvery = opts.yieldEvery ?? 40;
    let rows = 0;
    for (const list of buckets.values()) {
        const vecs = list.map(n => vectors.get(n.id)!);
        const norms = vecs.map(norm);
        for (let i = 0; i < list.length; i++) {
            if (opts.signal?.aborted) throw new DOMException('stopped', 'AbortError');
            const vi = vecs[i];
            const ni = norms[i];
            if (!ni) continue;
            for (let j = i + 1; j < list.length; j++) {
                const nj = norms[j];
                if (!nj) continue;
                const vj = vecs[j];
                let dot = 0;
                for (let k = 0; k < vi.length; k++) dot += vi[k] * vj[k];
                const sim = dot / (ni * nj);
                if (sim < TIDY_DUP_LOW) continue;
                const close = Math.abs(list[i].createdAt - list[j].createdAt) <= windowMs;
                if (sim < TIDY_DUP_HIGH && !close) continue;
                if (dismissed.has(pairKey(list[i].id, list[j].id))) continue;
                edges.push({ a: list[i].id, b: list[j].id, sim });
            }
            if (++rows % yieldEvery === 0) await new Promise(r => setTimeout(r, 0));
        }
    }

    edges.sort((x, y) => y.sim - x.sim);
    const parent = new Map<string, string>();
    const size = new Map<string, number>();
    const best = new Map<string, number>();
    const find = (x: string): string => {
        let r = x;
        while (parent.get(r) && parent.get(r) !== r) r = parent.get(r)!;
        let c = x;
        while (parent.get(c) && parent.get(c) !== r) { const next = parent.get(c)!; parent.set(c, r); c = next; }
        return r;
    };
    const touch = (x: string) => { if (!parent.has(x)) { parent.set(x, x); size.set(x, 1); best.set(x, 0); } };
    for (const { a, b, sim } of edges) {
        touch(a); touch(b);
        const ra = find(a), rb = find(b);
        if (ra === rb) continue;
        if ((size.get(ra)! + size.get(rb)!) > TIDY_DUP_MAX_GROUP) continue;
        parent.set(rb, ra);
        size.set(ra, size.get(ra)! + size.get(rb)!);
        best.set(ra, Math.max(best.get(ra)!, best.get(rb)!, sim));
    }
    const groups = new Map<string, string[]>();
    for (const id of parent.keys()) {
        const r = find(id);
        groups.set(r, [...(groups.get(r) || []), id]);
    }
    const created = new Map(pool.map(n => [n.id, n.createdAt]));
    return [...groups.entries()]
        .filter(([, ids]) => ids.length >= 2)
        .map(([r, ids]) => ({ ids: ids.sort((x, y) => (created.get(x)! - created.get(y)!) || x.localeCompare(y)), maxSim: best.get(r) || 0 }))
        .sort((x, y) => y.maxSim - x.maxSim);
}

// ─── 重複：交給 AI ─────────────────────────────────────────

function dupLine(node: MemoryNode, label: string, boxNames: Map<string, string>, now: number, time?: MemoryNodeTime): string {
    const box = node.eventBoxId ? boxNames.get(node.eventBoxId) : undefined;
    const where = box ? `；在「${box}」這件事裡` : '';
    return `  ${label}（${tidyDate(node, now, time)}；重要性${node.importance}${where}）${node.content.replace(/\s+/g, ' ').trim()}`;
}

export function buildTidyDupPrompt(
    groups: MemoryNode[][],
    people: { charName: string },
    boxNames: Map<string, string>,
    now: number = Date.now(),
    time?: MemoryNodeTime,
): string {
    const blocks = groups.map((members, g) => [
        `G${g}`,
        ...members.map((n, m) => dupLine(n, `G${g}-M${m}`, boxNames, now, time)),
    ].join('\n')).join('\n\n');
    return `你在幫${people.charName}整理舊記憶。下面每一群（G）是向量上很像的幾條記憶，請判斷它們是不是在記同一件事：

- "merge"：記的是**同一件事**，彼此大半重複（同一次經歷被記了好幾遍、換句話說又寫一次）→ 合併成一條。
  content 寫合併後的那一條：把每條裡的事實、細節、感受都留下來，不要漏；用日期不用「昨天、今天」；用${people.charName}的第一人稱「我」寫，其他人寫名字。
- "bind"：**同一件事**但各自是不同階段、不同進展（例如先約好、後來去了、事後的感想）→ 不合併，綁成同一件事。
- "distinct"：只是主題、人物、心情像，其實是**不同的事**（不同天的另一次、另一個情境）→ 不動。

一群裡可能只有幾條是重複的：用 ids 寫這個判斷適用哪幾條（至少兩條），一群可以給好幾個判斷；沒寫到的那幾條當作 distinct。
拿不準就選 "distinct"——寧可留著，也不要把兩件事合成一件。

${blocks}

只輸出嚴格 JSON 數組（不要 markdown 包裹）：
[{"g": "G0", "verdict": "merge", "ids": ["G0-M0", "G0-M2"], "content": "合併後的整條記憶", "note": "一句話說為什麼"}, {"g": "G1", "verdict": "distinct", "ids": ["G1-M0", "G1-M1"]}]`;
}

export interface TidyDupResult {
    proposals: (TidyMergeProposal | TidyBindProposal)[];
    /** 一起判斷過、沒被放在同一個 merge／bind 裡的兩兩組合：之後不再提 */
    distinctPairs: string[];
    /** 這幾群有拿到判斷（沒拿到的下次再問） */
    judgedGroups: number[];
}

export function parseTidyDupReply(parsed: unknown[], groups: MemoryNode[][]): TidyDupResult {
    const proposals: (TidyMergeProposal | TidyBindProposal)[] = [];
    const judged = new Set<number>();
    /** 每群裡被放進同一個 merge／bind 的組 */
    const together = new Map<number, string[][]>();
    for (const item of parsed) {
        if (!item || typeof item !== 'object') continue;
        const row = item as Record<string, unknown>;
        const g = typeof row.g === 'string' ? /^G(\d+)$/.exec(row.g.trim()) : null;
        const gi = g ? Number(g[1]) : -1;
        const members = groups[gi];
        if (!members) continue;
        const verdict = row.verdict;
        if (verdict !== 'merge' && verdict !== 'bind' && verdict !== 'distinct') continue;
        judged.add(gi);
        if (verdict === 'distinct') continue;
        const used = new Set((together.get(gi) || []).flat());
        const rawIds = Array.isArray(row.ids) ? row.ids : [];
        const picked: MemoryNode[] = [];
        for (const raw of rawIds) {
            const m = typeof raw === 'string' ? /(?:^|-)M(\d+)$/.exec(raw.trim()) : null;
            const node = m ? members[Number(m[1])] : undefined;
            if (node && !used.has(node.id) && !picked.includes(node)) picked.push(node);
        }
        // 沒寫 ids 就是整群
        const chosen = rawIds.length ? picked : members.filter(n => !used.has(n.id));
        if (chosen.length < 2) continue;
        const ids = chosen.map(n => n.id);
        const note = typeof row.note === 'string' && row.note.trim() ? { note: row.note.trim().slice(0, 120) } : {};
        if (verdict === 'merge') {
            const raw = typeof row.content === 'string' ? row.content.trim() : '';
            if (!raw) continue;
            const earliest = chosen.reduce((a, b) => (a.createdAt <= b.createdAt ? a : b));
            const after = settleRewrite({ ...earliest, relativeTimeAnchor: undefined, isBoxSummary: false }, raw);
            proposals.push({ kind: 'merge', id: mergeProposalId(ids), members: chosen.map(memberView), after, ...note });
        } else {
            // 已經全在同一個事件盒裡，綁了也沒變化
            const boxes = new Set(chosen.map(n => n.eventBoxId || `solo:${n.id}`));
            if (boxes.size === 1 && chosen[0].eventBoxId) continue;
            proposals.push({ kind: 'bind', id: bindProposalId(ids), members: chosen.map(memberView), ...note });
        }
        together.set(gi, [...(together.get(gi) || []), ids]);
    }
    const distinctPairs: string[] = [];
    for (const gi of judged) {
        const sets = together.get(gi) || [];
        const ids = groups[gi].map(n => n.id);
        for (let i = 0; i < ids.length; i++) {
            for (let j = i + 1; j < ids.length; j++) {
                if (sets.some(s => s.includes(ids[i]) && s.includes(ids[j]))) continue;
                distinctPairs.push(pairKey(ids[i], ids[j]));
            }
        }
    }
    return { proposals, distinctPairs, judgedGroups: [...judged].sort((a, b) => a - b) };
}

/** 合併出來的那條：日期取最早那條（事情最初被記下的那天），房間、心情跟最重要的那條 */
export function buildMergedNode(members: MemoryNode[], content: string, id: string, now: number = Date.now()): MemoryNode {
    const top = [...members].sort((a, b) => (b.importance - a.importance) || (a.createdAt - b.createdAt))[0];
    const earliest = Math.min(...members.map(n => n.createdAt));
    const tags = [...new Set(members.flatMap(n => n.tags || []))].slice(0, 10);
    const entityMap = new Map<string, MemoryEntity>();
    for (const n of members) for (const e of n.entities || []) if (e?.name && !entityMap.has(e.name)) entityMap.set(e.name, e);
    const withKeys = [...new Set(members.flatMap(n => n.withPersonaKeys || []))];
    const node: MemoryNode = {
        id,
        charId: top.charId,
        content,
        room: top.room,
        tags,
        importance: Math.max(...members.map(n => n.importance)),
        mood: top.mood,
        embedded: false,
        createdAt: earliest,
        lastAccessedAt: now,
        accessCount: 0,
        origin: top.origin || 'extraction',
    };
    if (top.personaKey) node.personaKey = top.personaKey;
    if (withKeys.length) node.withPersonaKeys = withKeys;
    if (entityMap.size) node.entities = [...entityMap.values()];
    if (top.valence !== undefined) node.valence = top.valence;
    if (top.arousal !== undefined) node.arousal = top.arousal;
    if (top.groupId) { node.groupId = top.groupId; if (top.groupName) node.groupName = top.groupName; }
    const pinned = members.map(n => n.pinnedUntil || 0).filter(t => t > now);
    if (pinned.length) node.pinnedUntil = Math.max(...pinned);
    return node;
}

// ─── 事件盒摘要日期 ─────────────────────────────────────────

/** 盒裡成員（封存的＋活的，不含摘要）照日期重算摘要的日期；已經對了回 null */
export function boxSpanFix(box: EventBox, summary: MemoryNode | undefined, members: MemoryNode[]): TidySpanProposal | null {
    if (!summary || !summary.isBoxSummary) return null;
    const span = memorySpan(members.filter(n => n.id !== summary.id && !n.isBoxSummary));
    if (!span) return null;
    if (summary.createdAt === span.end && summary.spanStart === span.start && summary.spanEnd === span.end) return null;
    return {
        kind: 'span',
        id: spanProposalId(box.id),
        boxId: box.id,
        boxName: box.name || '',
        summaryId: summary.id,
        before: {
            createdAt: summary.createdAt,
            ...(summary.spanStart !== undefined ? { spanStart: summary.spanStart } : {}),
            ...(summary.spanEnd !== undefined ? { spanEnd: summary.spanEnd } : {}),
        },
        after: { createdAt: span.end, spanStart: span.start, spanEnd: span.end },
    };
}

export function boxSpanFixes(boxes: EventBox[], nodes: MemoryNode[]): TidySpanProposal[] {
    const byId = new Map(nodes.map(n => [n.id, n]));
    const out: TidySpanProposal[] = [];
    for (const box of boxes) {
        if (!box.summaryNodeId) continue;
        const ids = [...new Set([...(box.archivedMemoryIds || []), ...(box.liveMemoryIds || [])])];
        const members = ids.map(id => byId.get(id)).filter((n): n is MemoryNode => !!n);
        const fix = boxSpanFix(box, byId.get(box.summaryNodeId), members);
        if (fix) out.push(fix);
    }
    return out;
}

// ─── 清單排列 ─────────────────────────────────────────

const KIND_ORDER: Record<TidyProposal['kind'], number> = { merge: 0, bind: 1, rewrite: 2, span: 3 };

/** 同一條記憶只留一個提議（改寫和合併撞到時，合併優先：合併的內文已經照日期寫好） */
export function settleProposals(list: TidyProposal[]): TidyProposal[] {
    const byId = new Map<string, TidyProposal>();
    for (const p of list) byId.set(p.id, p);
    const inGroups = new Set<string>();
    for (const p of byId.values()) if (p.kind === 'merge') p.members.forEach(m => inGroups.add(m.id));
    return [...byId.values()]
        .filter(p => !(p.kind === 'rewrite' && inGroups.has(p.nodeId)))
        .sort((a, b) => KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
}

export function proposalNodeIds(p: TidyProposal): string[] {
    if (p.kind === 'rewrite') return [p.nodeId];
    if (p.kind === 'span') return [p.summaryId];
    return p.members.map(m => m.id);
}
