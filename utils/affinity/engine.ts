/**
 * 好感度系統的結算（plans/affinity.md 第 3 節，來源是 Liora 的《角色好感度系統規劃書 V3.0》）。
 * 純函式、零依賴（只引型別），本機和之後的雲端都能用。
 *
 * - 模型只給「發生了什麼、影響哪一維、多大的等級」；幅度、上限、階段、去重一律在這裡算。
 * - 每筆事實照規劃書 5.3：加權差額 → 正的取（差額、難度單次上限、剩餘空間）最小、負的最多扣 10。
 * - 防刷（從羈絆的親近與信任搬來）：同一類好事一天內打折、禮物／讚美／討好一天合計有上限、道歉沒有行動遞減。
 * - 階段一次最多升一階，升階一定要有一句事實。
 * - 手動調整（換難度、換權重、改階段、改維度）都不加不扣實際好感。
 * - 傷（第 3 批，從羈絆搬來）：負向 shift／major 的事實記一筆傷；之後一筆 repair 修好它，最多回補那筆扣掉的 70%。
 */
import type {
    AffinityDifficulty, AffinityDimChange, AffinityDimKey, AffinityDims, AffinityEvent, AffinityHurt, AffinityIndicators,
    AffinityLevel, AffinitySnapshot, AffinityWeights,
} from '../../types';

// ─── 參數（規劃書第 2～4 節） ───

export const DIM_KEYS: AffinityDimKey[] = ['admire', 'ease', 'values', 'understood', 'trust', 'care'];
export const DIM_LABEL: Record<AffinityDimKey, string> = {
    admire: '欣賞', ease: '相處自在', values: '價值契合', understood: '被理解', trust: '信任', care: '情感牽掛',
};
/** 給評估模型看的判斷依據（規劃書第 2 節那張表） */
export const DIM_QUESTION: Record<AffinityDimKey, string> = {
    admire: '我看重 TA 哪些能力、品格或處事方式？',
    ease: '我能在 TA 面前放鬆、安靜、拒絕，還是得時時應付？',
    values: '面臨利害選擇時，我認同 TA 怎麼取捨嗎？',
    understood: 'TA 聽懂了我在意的事嗎？知道後有尊重我的界線嗎？',
    trust: 'TA 能守約、保密、承擔後果嗎？我願意把什麼交給 TA？',
    care: 'TA 不在場、我也無所求時，我仍會記得 TA 的處境嗎？',
};

export const GENERAL_WEIGHTS: AffinityWeights = { admire: 20, ease: 20, values: 15, understood: 15, trust: 20, care: 10 };

export const DIFFICULTIES: AffinityDifficulty[] = ['easy', 'normal', 'hard', 'hell'];
export const DIFFICULTY_LABEL: Record<AffinityDifficulty, string> = { easy: '更容易', normal: '一般', hard: '更困難', hell: '地獄難' };
export const DIFFICULTY_HINT: Record<AffinityDifficulty, string> = {
    easy: '短篇、輕快互動，顯著好印象能較快累積',
    normal: '日常相處，有時間展現熟悉與磨合',
    hard: '慢熱、戒備較深，需要觀察後續行動',
    hell: '長線拉扯，細小偏好先從行動流露',
};

/** 單一事件最多加多少（規劃書 4.1，只限正向） */
export const STEP_CAP: Record<AffinityDifficulty, number> = { easy: 5, normal: 3, hard: 1.5, hell: 0.8 };
/** 每件事最多扣多少 */
export const NEG_CAP = 10;

export const STAGE_NAMES = ['', '初見起點', '首次相處', '再度往來', '穩定偏好', '理解與磨合', '實際託付', '經得起考驗', '長期深厚'] as const;
/** 各階段成立條件（規劃書 4.3），評估和建檔的提示詞用 */
export const STAGE_RULES = [
    '',
    '沒有共同前史，只能依第一印象建檔',
    '已有具體行動讓角色產生興趣或改變看法',
    '在另一個獨立情境中主動延續互動，產生新的認識',
    '跨場合反覆相處，有選擇時仍願意優先找對方',
    '彼此看見差異或界線，並在後續選擇中做出調整',
    '有承擔代價、守住重要託付或接住脆弱的經歷',
    '經歷共同壓力、分歧或修復後，持續自願投入',
    '長期相處與重大考驗均有紀錄，後續選擇持續印證關係',
] as const;
export const STAGE_MARK = ['', '①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'] as const;

/** 階段上限（規劃書 4.2）：[階段][難度] */
export type StageCapTable = Record<AffinityDifficulty, number>[];
export const STAGE_CAPS: StageCapTable = [
    { easy: 0, normal: 0, hard: 0, hell: 0 },
    { easy: 25, normal: 20, hard: 15, hell: 10 },
    { easy: 35, normal: 25, hard: 20, hell: 15 },
    { easy: 45, normal: 30, hard: 25, hell: 20 },
    { easy: 60, normal: 45, hard: 40, hell: 35 },
    { easy: 75, normal: 60, hard: 55, hell: 50 },
    { easy: 90, normal: 75, hard: 70, hell: 68 },
    { easy: 96, normal: 90, hard: 86, hell: 84 },
    { easy: 100, normal: 100, hard: 100, hell: 100 },
];

/** 單維變動的等級 → 幅度範圍（規劃書 7.2）；major 只給負的 */
export const LEVEL_BAND: Record<AffinityLevel, [number, number]> = {
    tiny: [1, 3], clear: [4, 8], shift: [9, 20], major: [21, 40],
};
export const LEVEL_LABEL: Record<AffinityLevel, string> = {
    tiny: '細小但具體的印象變化', clear: '明確的新認識', shift: '足以改變原有判斷的經驗', major: '重大背叛、惡意利用或嚴重越界（只能是負的）',
};

/** 防刷的類別（跟羈絆的親近與信任同一份意思） */
export const AFFINITY_TAGS: Record<string, string> = {
    sincere: '真誠', understood: '被理解', supported: '被支持', shared: '共同經歷', vulnerable: '脆弱分享', reliable: '可靠的行動',
    competent: '能力表現', values: '價值選擇', boundary: '尊重界線', gift: '禮物', praise: '讚美', please: '討好',
    apology: '道歉', repair: '道歉並補救',
    hurt: '傷害', misunderstand: '誤解', broken: '失約', neglect: '冷落', belittle: '貶低', deceive: '欺騙', overstep: '越界',
    betrayal: '背叛', cheating: '劈腿', other: '其他',
};
const REPEAT_FACTOR = [1, 0.5, 0.2, 0];
/** 一天合計有上限的正向類別（單維正向加總） */
const CAPPED_TAGS = new Set(['gift', 'praise', 'please']);
const CAPPED_DAILY = 3;
const DAY = 86_400_000;
/** 背叛、劈腿：記成重大的傷 */
const MAJOR_HURT_TAGS = new Set(['betrayal', 'cheating']);
/** 道歉＋補救最多回補那筆傷扣掉的多少 */
export const REPAIR_RATIO = 0.7;

export interface EngineConfig {
    stageCaps?: StageCapTable;
    stepCaps?: Record<AffinityDifficulty, number>;
}

// ─── 小工具 ───

export const round1 = (n: number) => Math.round(n * 10) / 10;
const clampDim = (n: number) => Math.max(-100, Math.min(100, n));
const clampActual = (n: number) => Math.max(-100, Math.min(100, n));
const clampIndicator = (n: number) => round1(Math.max(0, Math.min(100, n)));

export function blankDims(): AffinityDims {
    const out = {} as AffinityDims;
    for (const k of DIM_KEYS) out[k] = { value: 0, judged: false };
    return out;
}

export function cloneSnapshot(s: AffinitySnapshot): AffinitySnapshot {
    const dims = {} as AffinityDims;
    for (const k of DIM_KEYS) dims[k] = { ...s.dims[k] };
    const out: AffinitySnapshot = { ...s, dims, weights: { ...s.weights }, indicators: { ...s.indicators } };
    if (s.hurts?.length) out.hurts = s.hurts.map(h => ({ ...h })); else delete out.hurts;
    return out;
}

/** 還沒修好的傷（新的在前） */
export const openHurts = (s: Pick<AffinitySnapshot, 'hurts'> | undefined | null): AffinityHurt[] =>
    (s?.hurts || []).filter(h => !h.repairedAt).sort((a, b) => b.at - a.at);

/** 權重合不合法：六格都在、都 ≥0、加總 100 */
export function validWeights(w: Partial<AffinityWeights> | undefined): w is AffinityWeights {
    if (!w) return false;
    let sum = 0;
    for (const k of DIM_KEYS) {
        const v = w[k];
        if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return false;
        sum += v;
    }
    return Math.abs(sum - 100) < 0.001;
}

/** 六維加權值（規劃書 5.1）：未判定的當 0；保留精度 */
export function weightedValue(dims: AffinityDims, weights: AffinityWeights): number {
    let sum = 0;
    for (const k of DIM_KEYS) {
        const d = dims[k];
        if (d?.judged) sum += d.value * weights[k] / 100;
    }
    return sum;
}

export function stageCap(stage: number, difficulty: AffinityDifficulty, cfg: EngineConfig = {}): number {
    const table = cfg.stageCaps || STAGE_CAPS;
    const s = Math.max(1, Math.min(8, Math.round(stage) || 1));
    return table[s][difficulty];
}

/** 把模型寫的數字夾進那一檔；沒寫取中間。major 只給負的，正的 major 當 shift 的最高 */
export function levelAmount(level: AffinityLevel, dir: 1 | -1, amount?: number): number {
    let lv = level;
    if (lv === 'major' && dir > 0) lv = 'shift';
    const [lo, hi] = LEVEL_BAND[lv];
    let n = typeof amount === 'number' && Number.isFinite(amount) ? Math.abs(amount) : (lo + hi) / 2;
    if (level === 'major' && dir > 0 && n > hi) n = hi;
    n = Math.max(lo, Math.min(hi, n));
    return Math.round(n * 2) / 2;
}

// ─── 建檔（規劃書 5.2） ───

export interface BuildInput {
    stage: number;
    difficulty: AffinityDifficulty;
    weights: AffinityWeights;
    dims: Partial<Record<AffinityDimKey, number | null>>;
    indicators?: AffinityIndicators;
    conduct?: string;
    /** 角色卡寫明的分數：有的話優先保留（仍不超過 -100～100） */
    fixedActual?: number;
}

/** 新建檔好感＝六維加權值與適用階段上限之中較小的數 */
export function buildSnapshot(input: BuildInput, cfg: EngineConfig = {}): AffinitySnapshot {
    const dims = blankDims();
    for (const k of DIM_KEYS) {
        const v = input.dims[k];
        if (typeof v === 'number' && Number.isFinite(v)) dims[k] = { value: clampDim(v), judged: true };
    }
    const stage = Math.max(1, Math.min(8, Math.round(input.stage) || 1));
    const weighted = weightedValue(dims, input.weights);
    const actual = typeof input.fixedActual === 'number' && Number.isFinite(input.fixedActual)
        ? round1(clampActual(input.fixedActual))
        : round1(clampActual(Math.min(weighted, stageCap(stage, input.difficulty, cfg))));
    return {
        dims, weighted, actual, stage, difficulty: input.difficulty, weights: { ...input.weights },
        indicators: cleanIndicators(input.indicators) || {}, conduct: (input.conduct || '').trim(),
    };
}

/**
 * 建檔時「你們實際相處了多少」（2026-12-14，Liora：才聊一次就被估成④、六維五六十）。
 * occasions＝幾段不同時間的相處（訊息照 3 小時空檔切、加上記憶／摘要的日子），
 * backstory＝有寫明的前史（角色之間的關係描述）：有的話不照量設上限，只擋極端的。
 */
export interface EstimateEvidence {
    messages: number;
    occasions: number;
    memories: number;
    backstory?: boolean;
}

const OCCASION_GAP_MS = 3 * 3600_000;

/** 照時間把訊息切成幾段相處（中間空 3 小時以上算另一段） */
export function countOccasions(times: number[], gapMs = OCCASION_GAP_MS): number {
    const ts = times.filter(t => Number.isFinite(t) && t > 0).sort((a, b) => a - b);
    if (!ts.length) return 0;
    let n = 1;
    for (let i = 1; i < ts.length; i++) if (ts[i] - ts[i - 1] >= gapMs) n++;
    return n;
}

/**
 * 湊出建檔的相處量：訊息太少（不到 4 則）不算一段；載入的只是最近一截、更早還有的話多算一段；
 * 記憶照日子算，跟訊息取大的（同一天兩邊都有不重複算）。
 */
export function estimateEvidence(input: { times: number[]; totalMessages?: number; memoryDates?: string[]; backstory?: boolean }): EstimateEvidence {
    const messages = Math.max(input.totalMessages ?? 0, input.times.length);
    const fromMsgs = messages >= 4 ? countOccasions(input.times) + (messages > input.times.length ? 1 : 0) : 0;
    const days = new Set((input.memoryDates || []).filter(Boolean)).size;
    return {
        messages, memories: (input.memoryDates || []).length,
        occasions: Math.max(fromMsgs, days),
        ...(input.backstory ? { backstory: true } : {}),
    };
}

export interface EvidenceLimits {
    /** 撐得起的最高階段 */
    maxStage: number;
    /** 有判定的六維，平均不超過 */
    avgCap: number | null;
    /** 單一面向不超過（只看正的） */
    anyCap: number | null;
    /** 四項指標（吸引力、性慾、戀愛意願）偏高要擋 */
    thin: boolean;
}

/** 用戶指定的階段當成前史：③＝至少兩段相處，以此類推；⑤以上不照量限制 */
export function occasionsImpliedByStage(stage: number): number {
    return stage >= 5 ? Infinity : Math.max(0, Math.round(stage) - 1);
}

/** 相處的量撐得起多少 */
export function evidenceLimits(ev: EstimateEvidence, fixedStage?: number): EvidenceLimits {
    const occ = ev.backstory ? Infinity : Math.max(ev.occasions, fixedStage ? occasionsImpliedByStage(fixedStage) : 0);
    if (occ <= 0) return { maxStage: 1, avgCap: 15, anyCap: 40, thin: true };
    if (occ <= 1) return { maxStage: 2, avgCap: 30, anyCap: 50, thin: true };
    if (occ <= 2) return { maxStage: 3, avgCap: 45, anyCap: 65, thin: false };
    if (occ <= 4) return { maxStage: 4, avgCap: 60, anyCap: 80, thin: false };
    return { maxStage: 8, avgCap: null, anyCap: null, thin: false };
}

const judgedDims = (dims: Partial<Record<AffinityDimKey, number | null>>) =>
    DIM_KEYS.map(k => dims[k]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

function occasionText(ev: EstimateEvidence): string {
    if (ev.occasions <= 0) return `你們幾乎沒有共同前史（${ev.messages} 則訊息）`;
    return `你們只相處過 ${ev.occasions} 段（${ev.messages} 則訊息${ev.memories ? `、${ev.memories} 條記憶` : ''}）`;
}

/**
 * 異常值檢查（規劃書案例 E，2026-12-14 改成照相處的量）。回 null＝沒問題；回字串＝原因
 * （呼叫端退回重估一次，還是一樣就用 fitEstimateToEvidence 往下收並標待確認）。
 * evidence 給 boolean 是舊的說法：false＝沒前史、true＝有前史不照量限制。
 * fixedStage＝用戶指定的階段：階段不檢查，六維照「那段前史＋實際相處」檢查。
 */
export function anomalyReason(
    input: Pick<BuildInput, 'stage' | 'dims'> & { indicators?: AffinityIndicators },
    evidence: EstimateEvidence | boolean,
    fixedStage?: number,
): string | null {
    const ev: EstimateEvidence = typeof evidence === 'boolean'
        ? { messages: evidence ? 4 : 0, occasions: evidence ? 99 : 0, memories: 0 }
        : evidence;
    const lim = evidenceLimits(ev, fixedStage);
    const vals = judgedDims(input.dims);
    if (!fixedStage && input.stage > lim.maxStage) {
        return `${occasionText(ev)}，卻填了${STAGE_MARK[Math.min(8, Math.round(input.stage))] || input.stage}（最多${STAGE_MARK[lim.maxStage]}）`;
    }
    if (lim.anyCap != null && vals.some(v => v > lim.anyCap!)) return `${occasionText(ev)}，有面向卻超過 ${lim.anyCap}`;
    if (lim.avgCap != null && vals.length) {
        const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
        if (avg > lim.avgCap) return `${occasionText(ev)}，六維平均卻有 ${Math.round(avg)}（這個量大約撐得起 ${lim.avgCap} 以內）`;
    }
    if (lim.thin && input.indicators) {
        const ind = input.indicators;
        const high = [ind.attraction, ind.desire, ind.romance].filter(v => typeof v === 'number' && v >= 80).length;
        if (high >= 2 || (typeof ind.romance === 'number' && ind.romance >= 70)) return `${occasionText(ev)}，吸引力／性慾／戀愛意願卻填得很高`;
    }
    if (vals.length >= 5 && vals.every(v => v >= 85) && (fixedStage ?? input.stage) <= 4) return '六維幾乎全滿，跟階段對不上';
    return null;
}

/**
 * 重估還是不合理時往下收（標待確認）：階段收到撐得起的最高（用戶指定的不動），
 * 單一面向收到上限、平均超過就把正的等比例往下壓；相處太少時四項指標也收。
 */
export function fitEstimateToEvidence<T extends { stage: number; dims: Partial<Record<AffinityDimKey, number | null>>; indicators?: AffinityIndicators }>(
    est: T, evidence: EstimateEvidence, fixedStage?: number,
): T {
    const lim = evidenceLimits(evidence, fixedStage);
    const anyCap = lim.anyCap ?? 84;
    const dims: Partial<Record<AffinityDimKey, number | null>> = {};
    for (const k of DIM_KEYS) {
        const v = est.dims[k];
        dims[k] = typeof v === 'number' && Number.isFinite(v) ? Math.min(v, anyCap) : (v ?? null);
    }
    if (lim.avgCap != null) {
        const vals = judgedDims(dims);
        const sum = vals.reduce((a, b) => a + b, 0);
        const pos = vals.filter(v => v > 0).reduce((a, b) => a + b, 0);
        const over = sum - lim.avgCap * vals.length;
        if (vals.length && over > 0 && pos > 0) {
            const f = Math.max(0, (pos - over) / pos);
            for (const k of DIM_KEYS) {
                const v = dims[k];
                if (typeof v === 'number' && v > 0) dims[k] = Math.floor(v * f * 10) / 10;
            }
        }
    }
    let indicators = est.indicators;
    if (lim.thin && indicators) {
        const cap = (v: number | undefined, c: number) => (typeof v === 'number' ? Math.min(v, c) : v);
        indicators = { ...indicators, attraction: cap(indicators.attraction, 70), desire: cap(indicators.desire, 60), romance: cap(indicators.romance, 50) };
        for (const k of Object.keys(indicators) as Array<keyof AffinityIndicators>) if (indicators[k] === undefined) delete indicators[k];
    }
    return {
        ...est,
        stage: fixedStage ?? Math.min(est.stage, lim.maxStage),
        dims,
        ...(indicators ? { indicators } : {}),
    };
}

// ─── 一筆事實的結算（規劃書 5.3） ───

export interface FactInput {
    at: number;
    /** 事件 id（記傷、補救用） */
    id?: string;
    fact?: string;
    /** 補救時指回哪一筆傷（沒寫就修最近那筆） */
    relates?: string;
    tag?: string;
    dims: Array<{ key: AffinityDimKey; level: AffinityLevel; dir: 1 | -1; amount?: number; why?: string }>;
    stageUp?: { to: number; fact: string };
}

/** 防刷要看的：之前（時間更早、沒撤回）的事實 */
export type PriorFact = Pick<AffinityEvent, 'at' | 'tag' | 'applied' | 'kind' | 'deletedAt'>;

interface FarmPlan {
    /** 這筆正向的倍率 */
    factor: number;
    /** 正向加總最多多少（禮物、讚美、討好的一天合計；道歉沒有行動） */
    positiveBudget?: number;
    /** 強制加的負向（第 3 次以後的空道歉：信任 −2） */
    forced?: AffinityDimChange;
}

function positiveSum(applied: AffinityDimChange[] | undefined): number {
    return (applied || []).reduce((s, d) => s + (d.dir > 0 ? d.amount : 0), 0);
}

export function farmPlan(tag: string | undefined, at: number, prior: PriorFact[]): FarmPlan {
    const facts = prior.filter(p => p.kind === 'fact' && !p.deletedAt && p.at <= at);
    const sameDay = (p: PriorFact) => at - p.at < DAY;
    if (!tag || tag === 'other') return { factor: 1 };
    if (tag === 'apology') {
        const n = facts.filter(p => p.tag === 'apology' && at - p.at < 7 * DAY).length;
        if (n === 0) return { factor: 1, positiveBudget: 2 };
        if (n === 1) return { factor: 0 };
        return { factor: 0, forced: { key: 'trust', level: 'tiny', dir: -1, amount: 2, why: '一再道歉卻沒有行動' } };
    }
    const n = facts.filter(p => p.tag === tag && sameDay(p) && positiveSum(p.applied) > 0).length;
    const factor = REPEAT_FACTOR[Math.min(n, REPEAT_FACTOR.length - 1)];
    if (CAPPED_TAGS.has(tag)) {
        const used = facts.filter(p => p.tag && CAPPED_TAGS.has(p.tag) && sameDay(p)).reduce((s, p) => s + positiveSum(p.applied), 0);
        return { factor, positiveBudget: Math.max(0, CAPPED_DAILY - used) };
    }
    return { factor };
}

export interface FactResult {
    after: AffinitySnapshot;
    applied: AffinityDimChange[];
    change: number;
    stageTo?: number;
    limitedBy?: 'step' | 'room' | 'negCap';
    /** 這筆記下了一筆傷 */
    hurt?: 'mid' | 'major';
    /** 這筆修好了哪一筆傷 */
    repairs?: string;
}

export function settleFact(prev: AffinitySnapshot, input: FactInput, prior: PriorFact[] = [], cfg: EngineConfig = {}): FactResult {
    const next = cloneSnapshot(prev);
    const plan = farmPlan(input.tag, input.at, prior);
    const applied: AffinityDimChange[] = [];
    let budget = plan.positiveBudget;
    // 道歉＋補救：修一筆還沒修好的傷，正向最多回補那筆扣掉的 70%（扣掉已經回補過的）
    const open = openHurts(prev);
    const target = input.tag === 'repair' ? (open.find(h => h.id === input.relates) || open[0]) : undefined;
    if (target) {
        const room = Math.max(0, round1(target.lost * REPAIR_RATIO - (target.recovered || 0)));
        budget = typeof budget === 'number' ? Math.min(budget, room) : room;
    }
    const seen = new Set<AffinityDimKey>();
    for (const d of input.dims) {
        if (!DIM_KEYS.includes(d.key) || seen.has(d.key)) continue;
        seen.add(d.key);
        let amount = levelAmount(d.level, d.dir, d.amount);
        if (d.dir > 0) {
            amount = round1(amount * plan.factor);
            if (typeof budget === 'number') { amount = Math.min(amount, budget); budget = round1(budget - amount); }
        }
        const dim = next.dims[d.key];
        // 有判斷就算有依據了，即使這次被防刷壓成 0
        dim.judged = true;
        if (amount <= 0) continue;
        dim.value = clampDim(dim.value + d.dir * amount);
        applied.push({ key: d.key, level: d.level, dir: d.dir, amount, ...(d.why ? { why: d.why } : {}) });
    }
    if (plan.forced) {
        const dim = next.dims[plan.forced.key];
        dim.judged = true;
        dim.value = clampDim(dim.value - plan.forced.amount);
        applied.push(plan.forced);
    }
    // 先確認新上限（一次最多升一階、不補分），再按差額結算
    let stageTo: number | undefined;
    if (input.stageUp && input.stageUp.fact?.trim() && input.stageUp.to > prev.stage && prev.stage < 8) {
        stageTo = prev.stage + 1;
        next.stage = stageTo;
    }
    next.weighted = weightedValue(next.dims, next.weights);
    const diff = next.weighted - prev.weighted;
    let change = 0;
    let limitedBy: FactResult['limitedBy'];
    if (diff > 1e-9) {
        const step = (cfg.stepCaps || STEP_CAP)[next.difficulty];
        const room = Math.max(0, stageCap(next.stage, next.difficulty, cfg) - prev.actual);
        change = Math.min(diff, step, room);
        if (change < diff - 1e-9) limitedBy = room <= step ? 'room' : 'step';
    } else if (diff < -1e-9) {
        change = Math.max(diff, -NEG_CAP);
        if (diff < -NEG_CAP) limitedBy = 'negCap';
    }
    next.actual = round1(clampActual(prev.actual + change));

    // 傷：補救的那筆標修好；重大的負面事實記一筆新的
    let repairs: string | undefined;
    if (target && next.hurts) {
        const gained = round1(positiveSum(applied));
        next.hurts = next.hurts.map(h => (h.id === target.id
            ? { ...h, repairedAt: input.at, recovered: round1((h.recovered || 0) + gained), ...(input.id ? { repairedBy: input.id } : {}) }
            : h));
        repairs = target.id;
    }
    let hurt: 'mid' | 'major' | undefined;
    const negatives = applied.filter(d => d.dir < 0);
    if (negatives.some(d => d.level === 'shift' || d.level === 'major')) {
        hurt = negatives.some(d => d.level === 'major') || (input.tag && MAJOR_HURT_TAGS.has(input.tag)) ? 'major' : 'mid';
        const lost = round1(negatives.reduce((s, d) => s + d.amount, 0));
        const hurtId = input.id || `hurt_${input.at}`;
        // 起點已經帶著這道傷（重估時留下來的）又重放到同一筆事件：不記第二次
        if (!next.hurts?.some(h => h.id === hurtId)) {
            next.hurts = [...(next.hurts || []), { id: hurtId, at: input.at, fact: (input.fact || '').slice(0, 120), severity: hurt, lost }];
        }
    }
    return {
        after: next, applied, change: round1(next.actual - prev.actual),
        ...(stageTo ? { stageTo } : {}), ...(limitedBy ? { limitedBy } : {}), ...(hurt ? { hurt } : {}), ...(repairs ? { repairs } : {}),
    };
}

// ─── 手動調整：都不加不扣實際好感（規劃書 4.3 第 4 點、2 節換權重） ───

export function applyManual(prev: AffinitySnapshot, set: NonNullable<AffinityEvent['set']>): AffinitySnapshot {
    const next = cloneSnapshot(prev);
    if (set.dims) {
        for (const k of DIM_KEYS) {
            if (!(k in set.dims)) continue;
            const v = set.dims[k];
            next.dims[k] = typeof v === 'number' && Number.isFinite(v) ? { value: clampDim(v), judged: true } : { value: 0, judged: false };
        }
    }
    if (typeof set.stage === 'number') next.stage = Math.max(1, Math.min(8, Math.round(set.stage)));
    if (set.difficulty) next.difficulty = set.difficulty;
    if (validWeights(set.weights)) next.weights = { ...set.weights };
    // 用新權重／新維度重算基準，保留實際好感
    next.weighted = weightedValue(next.dims, next.weights);
    return next;
}

export function cleanIndicators(raw: unknown): AffinityIndicators | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const out: AffinityIndicators = {};
    for (const k of ['attraction', 'desire', 'curiosity', 'romance'] as const) {
        const v = (raw as Record<string, unknown>)[k];
        if (typeof v === 'number' && Number.isFinite(v)) out[k] = clampIndicator(v);
    }
    return Object.keys(out).length ? out : undefined;
}

// ─── 重放 ───

/** 套一筆事件（fact／state／manual），回結算結果；撤回的不動 */
export function applyEvent(prev: AffinitySnapshot, ev: AffinityEvent, prior: PriorFact[], cfg: EngineConfig = {}): AffinityEvent {
    if (ev.deletedAt) return ev;
    let out: AffinityEvent = { ...ev, before: cloneSnapshot(prev) };
    let next: AffinitySnapshot;
    if (ev.kind === 'fact' && ev.input) {
        const r = settleFact(prev, {
            at: ev.at, id: ev.id, fact: ev.fact, tag: ev.tag, dims: ev.input.dims, stageUp: ev.input.stageUp,
            ...(ev.relates ? { relates: ev.relates } : {}),
        }, prior, cfg);
        next = r.after;
        out = { ...out, applied: r.applied, change: r.change };
        if (r.stageTo) out.stageTo = r.stageTo; else delete out.stageTo;
        if (r.limitedBy) out.limitedBy = r.limitedBy; else delete out.limitedBy;
        if (r.hurt) out.hurt = r.hurt; else delete out.hurt;
        if (r.repairs) out.repairs = r.repairs; else delete out.repairs;
    } else if (ev.kind === 'manual' && ev.set) {
        next = applyManual(prev, ev.set);
        out.change = 0;
        if (typeof ev.set.stage === 'number' && next.stage !== prev.stage) out.stageTo = next.stage; else delete out.stageTo;
    } else {
        next = cloneSnapshot(prev);
        out.change = 0;
    }
    if (ev.indicators) next.indicators = { ...next.indicators, ...ev.indicators };
    if (typeof ev.conduct === 'string' && ev.conduct.trim()) next.conduct = ev.conduct.trim();
    out.after = next;
    return out;
}

/** 從起點照時間重算一遍；回現在的狀態和重寫過結果的事件（撤回的原樣留著） */
export function replay(start: AffinitySnapshot, events: AffinityEvent[], cfg: EngineConfig = {}): { state: AffinitySnapshot; events: AffinityEvent[] } {
    const sorted = [...events].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    let state = cloneSnapshot(start);
    const done: AffinityEvent[] = [];
    for (const ev of sorted) {
        if (ev.deletedAt) { done.push(ev); continue; }
        const r = applyEvent(state, ev, done, cfg);
        done.push(r);
        if (r.after) state = r.after;
    }
    return { state, events: done };
}

/** 一個事件帳裡升階的那幾句（起點那階＋每次升階） */
export function stageMarks(startStage: number, startFact: string | undefined, startAt: number, events: AffinityEvent[]) {
    const marks: Array<{ stage: number; fact: string; at: number; eventId?: string }> = [{ stage: startStage, fact: startFact || '', at: startAt }];
    for (const ev of events) {
        if (ev.deletedAt || !ev.stageTo) continue;
        const fact = ev.kind === 'fact' ? (ev.input?.stageUp?.fact || ev.fact || '') : (ev.set?.reason || '手動調整');
        marks.push({ stage: ev.stageTo, fact, at: ev.at, eventId: ev.id });
    }
    return marks;
}
