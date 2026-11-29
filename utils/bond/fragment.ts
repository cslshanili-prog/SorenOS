/**
 * 拾光片段（plans/bond-moments-v2.md）：從這條線真的發生過的對話生成的時間線。純邏輯，有測試。
 *
 * - 主體是這條線的私聊、見面（角色之間是他們的私聊），不讀記憶；
 *   另外可以從群聊、TA 私下跟別人提起你、TA 的一天、朋友圈、心聲挑（素材在 ./fragmentSources.ts）。
 * - 一則片段＝一個時刻：tag、TA 的一兩句心裡話、照抄的一句原話（點了跳回那則；一天、朋友圈、心聲沒有原話）。
 * - 一天一天寫：照故事日期分組；寫過哪幾天記在 bonds.fragmentDays。
 */
import type { BondEntry, BondEventDate, BondFragment, BondFragmentFrom, BondRoute, BondSource, Message } from '../../types';
import { messagePlainText } from './collect';
import { newBondEntryId } from './ids';
import { parseJsonObject } from './outputPromptCore';
import type { FragmentMaterial } from './fragmentSources';

// ─── tag ─────────────────────────────────────────

const COMMON_TAGS = ['日常', '爭執', '和好', '里程碑', '約定', '禮物', '低潮', '驚喜'];

/** 每條路線 AI 可以挑的 tag（照這個順序顯示）；你手動改的不限 */
export const FRAGMENT_TAGS: Record<BondRoute | 'none', string[]> = {
    romance: ['日常', '心動', '曖昧', '約會', ...COMMON_TAGS.slice(1)],
    friendship: ['日常', '出遊', '並肩', ...COMMON_TAGS.slice(1)],
    family: ['日常', '團聚', '關心', ...COMMON_TAGS.slice(1)],
    none: ['日常', '見面', ...COMMON_TAGS.slice(1)],
};

export const fragmentTagsFor = (route: BondRoute | undefined): string[] => FRAGMENT_TAGS[route || 'none'];

export type FragmentTone =
    | 'cherry' | 'cranberry' | 'mauve' | 'blush'
    | 'peach' | 'lilac' | 'rose' | 'gold' | 'apricot' | 'sage' | 'sky' | 'slate' | 'coral' | 'olive' | 'teal';

/**
 * tag 的顏色（2026-11-29 Liora：心動、曖昧、約會、驚喜以前都是同一個紅，分不出來）：
 * 每個 tag 一個色相，同一條路線的 tag 不撞色；大事黑櫻桃、爭執灰紫、日常淡粉照舊。色票在 bondUi 的 BOND_CSS。
 */
const TAG_TONE: Record<string, FragmentTone> = {
    里程碑: 'cherry', 爭執: 'mauve', 日常: 'blush',
    心動: 'peach', 曖昧: 'lilac', 約會: 'rose', 驚喜: 'gold', 禮物: 'apricot',
    和好: 'sky', 約定: 'sage', 低潮: 'slate',
    出遊: 'teal', 並肩: 'olive', 團聚: 'coral', 關心: 'peach', 見面: 'coral',
};

export function tagTone(tag: string | undefined): FragmentTone {
    return TAG_TONE[String(tag || '')] || 'blush';
}

// ─── 分天 ─────────────────────────────────────────

export interface FragmentDay<T> {
    dayKey: string;
    messages: T[];
}

/** 照故事日期分組，天從舊到新，每天的訊息照 id */
export function groupByDay<T extends { id: number; timestamp: number }>(msgs: T[], toKey: (ts: number) => string): FragmentDay<T>[] {
    const map = new Map<string, T[]>();
    for (const m of [...msgs].sort((a, b) => a.id - b.id)) {
        const k = toKey(m.timestamp);
        const list = map.get(k);
        if (list) list.push(m); else map.set(k, [m]);
    }
    return [...map.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([dayKey, messages]) => ({ dayKey, messages }));
}

/** 一次交給 AI 的上限；一天聊太多就分段寫（每段各挑） */
export const FRAGMENT_PART_LIMIT = 240;

export function splitParts<T>(msgs: T[], limit = FRAGMENT_PART_LIMIT): T[][] {
    if (msgs.length <= limit) return msgs.length ? [msgs] : [];
    const parts: T[][] = [];
    for (let i = 0; i < msgs.length; i += limit) parts.push(msgs.slice(i, i + limit));
    return parts;
}

/** 一段至少要有這麼多則、而且兩邊都說過話，才值得寫（一則招呼不算一個時刻） */
export function dayWorthWriting(msgs: Array<Pick<Message, 'role' | 'type' | 'content' | 'metadata'>>, pair = false): boolean {
    const said = msgs.filter(m => m.type !== 'system' && messagePlainText(m).trim());
    if (said.length < 2) return false;
    if (pair) return true;
    return said.some(m => m.role === 'user') && said.some(m => m.role === 'assistant');
}

/** 還沒寫過的天（有對話、值得寫的那些） */
export function pendingDays(days: string[], done: Record<string, number> | undefined): string[] {
    return days.filter(d => !done?.[d]);
}

// ─── 提示詞 ─────────────────────────────────────────

export function fragmentTranscript(
    msgs: Array<Pick<Message, 'type' | 'content' | 'metadata' | 'role' | 'charId'> & { timestamp: number }>,
    nameOf: (m: Pick<Message, 'role' | 'charId' | 'metadata'>) => string,
    timeOf: (ts: number) => string,
    maxCharsPerLine = 240,
    /** 編號從幾開始（一次寫好幾天時接續編號） */
    start = 1,
): string {
    return msgs.map((m, i) => {
        const t = messagePlainText(m).replace(/\s+/g, ' ').trim();
        return `#${i + start} [${timeOf(m.timestamp)}] ${nameOf(m)}：${t.length > maxCharsPerLine ? `${t.slice(0, maxCharsPerLine)}…` : t}`;
    }).join('\n');
}

// ─── 一次寫好幾天（2026-11-28 Liora：一鍵補全一天一次 API，角色的上下文每次都重送） ─────────────

/** 一次請求最多帶幾天、對話＋素材最多多少字（角色本身的上下文另算，常常就十萬 token 上下） */
export const FRAGMENT_BATCH_MAX_DAYS = 10;
export const FRAGMENT_BATCH_CHAR_BUDGET = 24_000;

/**
 * 把要寫的日子（舊到新）照順序打包：一包不超過 maxDays 天、字數不超過 budget；
 * 單獨一天就超過的（solo）自己一包，照一天一段一段寫。
 */
export function planFragmentBatches<T extends { chars: number; solo?: boolean }>(days: T[], budget = FRAGMENT_BATCH_CHAR_BUDGET, maxDays = FRAGMENT_BATCH_MAX_DAYS): T[][] {
    const out: T[][] = [];
    let cur: T[] = [];
    let size = 0;
    const flush = () => { if (cur.length) out.push(cur); cur = []; size = 0; };
    for (const d of days) {
        if (d.solo || d.chars > budget) { flush(); out.push([d]); continue; }
        if (cur.length >= maxDays || size + d.chars > budget) flush();
        cur.push(d);
        size += d.chars;
    }
    flush();
    return out;
}

/** 一次寫好幾天的提示詞：每天一節（日期、對話、素材、這天最多幾則），規則跟一天的一樣 */
export function buildFragmentBatchPrompt(args: {
    selfName: string;
    otherName: string;
    pair?: boolean;
    tags: string[];
    route?: BondRoute;
    days: Array<{ label: string; transcript: string; materials?: string; max: number }>;
    already?: string[];
}): string {
    const routeHint = ROUTE_HINT[args.route || 'none'];
    const who = args.pair ? `${args.selfName}和${args.otherName}` : `你和${args.otherName}`;
    const already = args.already?.length ? `\n已經記下的（不要重複同一件事，也不要寫一樣的心裡話）：\n${args.already.map(a => `- ${a}`).join('\n')}\n` : '';
    const sections = args.days.map(d => [
        `=== ${d.label}（這天最多挑 ${d.max} 則）===`,
        d.transcript.trim() ? d.transcript.trim() : `（這天${args.pair ? '他們' : '你們'}沒有私聊）`,
        d.materials?.trim() ? d.materials.trim() : '',
    ].filter(Boolean).join('\n')).join('\n\n');
    const whoLine = args.pair ? `\n- who：寫心裡話的人，「${args.selfName}」或「${args.otherName}」，選那一刻比較有感觸的那位` : '';
    const nameRule = args.pair
        ? '- 提到對方時寫名字，不要只寫「她」「他」'
        : `- 提到${args.otherName}時寫名字（或你平常怎麼叫${args.otherName}），不要只寫「她」「他」，也不要用「用戶」；以後回頭看才知道說的是誰`;
    return `下面是${who}這幾天的紀錄${args.pair ? '（用戶不在場）' : ''}，一天一節。對話的編號（#n）、素材的編號（例如 D2-G1）整段都不重複。

${sections}
${already}
請一天一天挑出值得記下的時刻，每天不超過那天標的數量（平淡的一天挑 1 個就好；真的什麼都沒有就不挑）。
每個時刻：
- n：對話那一則的編號；從素材挑的不寫 n，改寫 ref（素材編號）
- quote：照抄那一則裡的一句話，不超過 40 字，一個字都不要改；一天、朋友圈、心聲沒有原話，quote 留空
- tag：從這些裡選一個：${args.tags.join('、')}${whoLine}
- note：${args.pair ? 'who' : '你'}當下的心裡話，第一人稱，一兩句，不超過 60 字；說感受和在意的點，不要重述對話，也不要把素材原文抄一遍
${nameRule}
- 素材只挑跟${args.pair ? '他們兩個的關係' : args.otherName}有關的，或${args.pair ? '其中一位' : '你'}會想說給${args.pair ? '對方' : args.otherName}聽的；純粹自己過日子的不要挑
- 角度要混：那天有別的素材時，對話引文不要超過一半
- 每一則的心裡話都要不一樣，不同天也不要寫一樣的話
${routeHint ? `\n${routeHint}` : ''}
只輸出 JSON：{"pick":[{"n":3,"quote":"…","tag":"日常",${args.pair ? `"who":"${args.selfName}",` : ''}"note":"…"},{"ref":"D2-L1","quote":"","tag":"日常",${args.pair ? `"who":"${args.otherName}",` : ''}"note":"…"}]}`;
}

const ROUTE_HINT: Record<BondRoute | 'none', string> = {
    romance: '',
    friendship: '你們是朋友（友情線），心裡話不要往戀愛的方向寫。',
    family: '你們是家人（親情線），心裡話不要往戀愛的方向寫。',
    none: '',
};

/** 多角度那段的規則（有素材才加） */
function anglesRule(pair: boolean, otherName: string, hasDialogue: boolean): string {
    const who = pair ? '跟他們兩個的關係' : `跟${otherName}`;
    return `
除了${hasDialogue ? '對話' : '上面'}，也可以從其他角度挑（寫 ref 編號，例如 "ref":"G2"）：
- 只挑${who}有關的，或${pair ? '其中一位' : '你'}會想說給${pair ? '對方' : otherName}聽的（看到什麼、遇到什麼、想到${pair ? '對方' : otherName}的時候）；純粹自己過日子、跟${pair ? '對方' : otherName}無關的不要挑
- 群聊、私下聊到的那幾則要寫 quote（照抄那一則裡的一句話）；一天、朋友圈、心聲沒有原話，quote 留空
- 角度要混：有別的素材時，對話引文不要超過一半${hasDialogue ? '' : '\n- 這天沒有' + (pair ? '他們的私聊' : '你們的私聊') + '，只從這些素材挑'}`;
}

/**
 * 身份卡 × 角色：角色本人寫（system 是角色自己的核心上下文），從那天的對話挑幾個時刻。
 * 角色之間：旁觀的寫法，心裡話由那一刻比較有感觸的那位寫（who 填名字）。
 * materials：多角度的素材（utils/bond/fragmentSources.ts 的 materialsBlock）；沒有就跟以前一樣只看對話。
 */
export function buildFragmentPrompt(args: {
    /** persona：角色名；pair：兩位 */
    selfName: string;
    otherName: string;
    pair?: boolean;
    dayLabel: string;
    from: 'chat' | 'date';
    /** 對話紀錄；這天沒有對話、只有素材時給空字串 */
    transcript: string;
    tags: string[];
    route?: BondRoute;
    /** 這段最多挑幾則 */
    max: number;
    /** 同一天已經寫過的（分段寫時，後面幾段不要重複） */
    already?: string[];
    /** 多角度素材（已編號） */
    materials?: string;
}): string {
    const where = args.from === 'date' ? '見面' : args.pair ? '私下聊天' : '聊天';
    const already = args.already?.length ? `\n已經記下的（不要重複同一件事，也不要寫一樣的心裡話）：\n${args.already.map(a => `- ${a}`).join('\n')}\n` : '';
    const routeHint = ROUTE_HINT[args.route || 'none'];
    const hasDialogue = !!args.transcript.trim();
    const mats = args.materials?.trim() ? `\n${args.materials.trim()}\n` : '';
    const angles = mats ? anglesRule(!!args.pair, args.otherName, hasDialogue) : '';
    const nLine = (extra: string) => hasDialogue
        ? `- n：那個時刻最有代表性的那一則對話的編號${extra}${mats ? '（從其他角度挑的不寫 n，改寫 ref）' : ''}`
        : '- ref：素材的編號';
    const quoteLine = hasDialogue || mats ? '- quote：照抄那一則裡的一句話，不超過 40 字，一個字都不要改' : '';
    if (args.pair) {
        const head = hasDialogue
            ? `下面是${args.selfName}和${args.otherName}在${args.dayLabel}的${where}紀錄（用戶不在場）。\n\n${args.transcript}\n`
            : `下面是${args.selfName}和${args.otherName}在${args.dayLabel}的一些片段（用戶不在場）。\n`;
        return `${head}${mats}${already}
請挑出值得記下的時刻，最多 ${args.max} 個（平淡的一天挑 1 個就好；真的什麼都沒有就不挑）。
每個時刻：
${nLine('')}
${quoteLine}
- tag：從這些裡選一個：${args.tags.join('、')}
- who：寫心裡話的人，「${args.selfName}」或「${args.otherName}」，選那一刻比較有感觸的那位
- note：who 當下的心裡話，第一人稱，一兩句，不超過 60 字；說感受，不要重述對話，也不要把素材原文抄一遍
- 提到對方時寫名字，不要只寫「她」「他」；每一則的心裡話要不一樣，不要跟已經記下的重複${angles}
${routeHint ? `\n${routeHint}` : ''}
只輸出 JSON：{"pick":[{${hasDialogue ? '"n":3' : '"ref":"G1"'},"quote":"…","tag":"日常","who":"${args.selfName}","note":"…"}${mats && hasDialogue ? ',{"ref":"L1","quote":"","tag":"日常","who":"' + args.otherName + '","note":"…"}' : ''}]}`;
    }
    const head = hasDialogue
        ? `下面是你和${args.otherName}在${args.dayLabel}的${where}紀錄。\n\n${args.transcript}\n`
        : `${args.dayLabel}你和${args.otherName}沒有私聊，但這天有這些。\n`;
    return `${head}${mats}${already}
請挑出你想記下的時刻，最多 ${args.max} 個（平淡的一天挑 1 個就好；真的什麼都沒有就不挑）。
每個時刻：
${nLine(`（${args.otherName}說的、你說的都可以）`)}
${quoteLine}
- tag：從這些裡選一個：${args.tags.join('、')}
- note：你當下的心裡話，第一人稱，一兩句，不超過 60 字；說你的感受和在意的點，不要重述對話，也不要把素材原文抄一遍
- 提到${args.otherName}時寫名字（或你平常怎麼叫${args.otherName}），不要只寫「她」「他」，也不要用「用戶」；以後回頭看才知道說的是誰
- 每一則的心裡話要不一樣，不要跟已經記下的重複${angles}
${routeHint ? `\n${routeHint}` : ''}
只輸出 JSON：{"pick":[{${hasDialogue ? '"n":3' : '"ref":"G1"'},"quote":"…","tag":"日常","note":"…"}${mats && hasDialogue ? ',{"ref":"L1","quote":"","tag":"日常","note":"…"}' : ''}]}`;
}

// ─── 解析 ─────────────────────────────────────────

export interface FragmentPick<T> {
    /** 對話裡的那一則（從其他角度挑的沒有） */
    msg?: T;
    /** 從其他角度挑的素材 */
    material?: FragmentMaterial;
    tag: string;
    /** 原話；沒有原話的素材是空字串 */
    quote: string;
    note: string;
    /** pair：寫心裡話的人的名字（照 AI 回的） */
    who?: string;
}

const squash = (s: string) => s.replace(/\s+/g, '').replace(/[「」『』"“”]/g, '');
const QUOTE_MAX = 60;

export function cleanNote(raw: unknown): string {
    return String(raw ?? '')
        .replace(/```[a-z]*|```/gi, '')
        .replace(/^\s*[-*•]\s*/, '')
        .replace(/^["「『“]+|["」』”]+$/g, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160);
}

/** 只是個佔位（[圖片]、[語音]、[貼圖]…）不算原話 */
export const isPlaceholderQuote = (q: string): boolean => !q.trim() || /^[\[［【(（][^\]］】)）]{1,8}[\]］】)）]$/.test(q.trim());

const norm = (s: string) => String(s || '').replace(/[\s\p{P}\p{S}]/gu, '');
const bigrams = (s: string) => { const out = new Set<string>(); for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2)); return out; };

/** 兩段心裡話幾乎一樣（一字不差、一段包住另一段、或字組重疊八成以上） */
export function nearDuplicate(a: string, b: string): boolean {
    const x = norm(a); const y = norm(b);
    if (!x || !y) return false;
    if (x === y) return true;
    if (Math.min(x.length, y.length) >= 12 && (x.includes(y) || y.includes(x))) return true;
    const bx = bigrams(x); const by = bigrams(y);
    if (bx.size < 4 || by.size < 4) return false;
    let hit = 0; for (const g of bx) if (by.has(g)) hit++;
    return (2 * hit) / (bx.size + by.size) >= 0.8;
}

/** 原話一定要真的在那則訊息裡；對不上就取那則的開頭 */
export function settleQuote(said: string, messageText: string): string {
    const text = messageText.replace(/\s+/g, ' ').trim();
    const q = cleanNote(said);
    if (q && squash(text).includes(squash(q))) return q.length > QUOTE_MAX ? `${q.slice(0, QUOTE_MAX)}…` : q;
    return text.length > QUOTE_MAX ? `${text.slice(0, QUOTE_MAX)}…` : text;
}

function pickArray(raw: string): unknown[] {
    const obj = parseJsonObject(raw);
    if (obj && Array.isArray(obj.pick)) return obj.pick;
    // 退一步：整段是個陣列
    const s = String(raw || '').replace(/```(?:json)?/gi, '');
    const a = s.indexOf('['); const b = s.lastIndexOf(']');
    if (a >= 0 && b > a) {
        try { const arr = JSON.parse(s.slice(a, b + 1)); if (Array.isArray(arr)) return arr; } catch { /* 下面當沒有 */ }
    }
    return [];
}

export function parseFragmentPick<T extends Pick<Message, 'type' | 'content' | 'metadata'>>(
    raw: string, msgs: T[], tags: string[], max = 6, materials: FragmentMaterial[] = [],
): FragmentPick<T>[] {
    const out: FragmentPick<T>[] = [];
    const used = new Set<string>();
    const byRef = new Map(materials.map(m => [m.ref.toUpperCase(), m]));
    for (const it of pickArray(raw)) {
        if (!it || typeof it !== 'object') continue;
        const o = it as Record<string, unknown>;
        const note = cleanNote(o.note);
        if (!note) continue;
        const tag = typeof o.tag === 'string' && tags.includes(o.tag.trim()) ? o.tag.trim() : tags[0] || '日常';
        const who = typeof o.who === 'string' && o.who.trim() ? { who: o.who.trim() } : {};
        // ref 可能寫成 "G2"、"#3"、或數字
        const refRaw = typeof o.ref === 'string' ? o.ref.trim().toUpperCase().replace(/^[\[【]|[\]】]$/g, '') : '';
        const mat = refRaw ? byRef.get(refRaw) : undefined;
        if (mat) {
            if (used.has(mat.ref)) continue;
            used.add(mat.ref);
            const quote = mat.quotable ? settleQuote(String(o.quote ?? ''), mat.text) : '';
            out.push({ material: mat, tag, quote, note, ...who });
        } else {
            const nRaw = o.n ?? (refRaw.startsWith('#') ? refRaw.slice(1) : /^\d+$/.test(refRaw) ? refRaw : undefined);
            const n = Number(nRaw);
            if (!Number.isInteger(n) || n < 1 || n > msgs.length || used.has(`#${n}`)) continue;
            used.add(`#${n}`);
            const msg = msgs[n - 1];
            out.push({ msg, tag, quote: settleQuote(String(o.quote ?? ''), messagePlainText(msg)), note, ...who });
        }
        if (out.length >= max) break;
    }
    return out;
}

// ─── 卡 ─────────────────────────────────────────

export function newFragmentEntry(input: {
    bondId: string;
    dayKey: string;
    tag: string;
    note: string;
    quote?: BondFragment['quote'];
    voice: string;
    time?: string;
    at: number;
    from: BondFragmentFrom;
    context?: string;
    /** 一天、心聲沒有可以跳回去的地方 */
    source?: BondSource;
    now?: number;
}): BondEntry {
    const now = input.now ?? Date.now();
    const eventDate: BondEventDate = { precision: 'day', date: input.dayKey };
    return {
        id: newBondEntryId(),
        bondId: input.bondId,
        kind: 'moment',
        author: input.voice,
        text: input.note,
        eventDate,
        writtenAt: now,
        sources: input.source ? [input.source] : [],
        links: [],
        status: 'published',
        createdBy: 'ai',
        fragment: {
            tag: input.tag,
            ...(input.time ? { time: input.time } : {}),
            at: input.at,
            ...(input.quote ? { quote: input.quote } : {}),
            voice: input.voice,
            from: input.from,
            ...(input.context ? { context: input.context } : {}),
        },
        updatedAt: now,
    };
}

export const isFragment = (e: BondEntry): boolean => e.kind === 'moment' && !!e.fragment;

/** 「清空 AI 寫的」會刪的：AI 生成的片段（你寫的片刻、里程碑不動） */
export const clearableFragments = (entries: BondEntry[]): BondEntry[] => entries.filter(e => isFragment(e) && e.createdBy === 'ai');

/** 這一天的片段（重寫某一天時先刪掉這些） */
export const fragmentsOfDay = (entries: BondEntry[], dayKey: string): BondEntry[] =>
    entries.filter(e => isFragment(e) && e.createdBy === 'ai' && e.eventDate.precision === 'day' && e.eventDate.date === dayKey);

/** 片段的排序鍵：同一天照時間（沒有時間的照原訊息時間戳） */
export const fragmentTieBreak = (e: BondEntry): number => e.fragment?.at ?? e.writtenAt;
