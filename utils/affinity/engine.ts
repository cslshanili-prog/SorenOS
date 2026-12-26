/**
 * 好感度系統的結算（plans/affinity.md 第 3 節，來源是 Liora 的《角色好感度系統規劃書 V3.0》）。
 * 純函式、零依賴（只引型別），本機和之後的雲端都能用。
 *
 * - 模型只給「發生了什麼、影響哪一維、多大的等級」；幅度、上限、階段、去重一律在這裡算。
 * - 每筆事實照規劃書 5.3：加權差額 → 正的取（差額、難度單次上限、剩餘空間）最小、負的最多扣 10。
 * - 防刷（從羈絆的親近與信任搬來）：同一類好事一天內打折、禮物／讚美／討好一天合計有上限、道歉沒有行動遞減。
 * - 階段一次最多升一階，升階一定要有一句事實。
 * - 手動調整（換難度、換權重、改階段、改維度）都不加分；只有手動調低階段時，好感超過新上限的那截拿掉（2026-12-26）。
 * - 傷（第 3 批，從羈絆搬來）：負向 shift／major 的事實記一筆傷；之後一筆 repair 修好它，最多回補那筆扣掉的 70%。
 * - 依戀類型（plans/affinity-retreat.md）：總閘（只套更困難／地獄難）、波動係數、回撤（正在退的狀態、回暖補回、重放校驗）。
 *   每筆事件記落地當時的規則（`rules`），重放照它算；沒有 `rules` 的舊事件照舊算（波動 1、沒有總閘）。
 * - 想多了與澄清（同一份第 9 節）：misread 只扣 tiny、一天一筆，記進「想多了的事」；clarify 照原量補回、不過總閘。
 */
import type {
    AffinityDifficulty, AffinityDimChange, AffinityDimKey, AffinityDims, AffinityEvent, AffinityHurt, AffinityIndicators,
    AffinityLevel, AffinityMisread, AffinityRetreatForm, AffinitySnapshot, AffinityWeights, CharacterProfile,
} from '../../types';
import { mentionsChar } from '../charIdentity';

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
    '反覆主動回來找對方，相處成了習慣，有事會先想到對方',
    '彼此看見差異或界線，並在後續選擇中做出調整',
    '有承擔代價、守住重要託付或接住脆弱的經歷',
    '經歷共同壓力、分歧或修復後，持續自願投入',
    '長期相處與重大考驗均有紀錄，後續選擇持續印證關係',
] as const;
export const STAGE_MARK = ['', '①', '②', '③', '④', '⑤', '⑥', '⑦', '⑧'] as const;
/**
 * 各階段怎樣算、怎樣不算（2026-12-24，網友回報一對一的線卡在③：模型把④的「有選擇時」讀成要有第三個人）。
 * 評估時只帶下一階那一句、建檔時八階都帶，紀錄頁的「說明」也讀這份。寫法要一對一、沒有配角、
 * 朋友家人戀人都走得通；「對方」兩邊都適用（身份卡和角色、角色和角色）。
 */
export const STAGE_EVIDENCE: ReadonlyArray<{ yes: string; no: string }> = [
    { yes: '', no: '' },
    { yes: '還沒有共同經歷，只有第一印象', no: '' },
    {
        yes: '對方做了一件具體的事（幫了忙、說了讓人記住的話、露出意外的一面），讓人開始好奇或改觀',
        no: '客套寒暄、外表、只是見過面',
    },
    {
        yes: '第一次之後有一方主動再來（再約、再傳訊息、回頭接上次的話），而且這次多認識了對方一點',
        no: '同一段對話聊得久、被找了才回、只是換了地方',
    },
    {
        yes: '不用有第三個人，也不是比誰更重要：要比的是自己的時間、休息和別的事——明明可以不找，還是找了。例如特地騰出時間、好消息或煩心事先跟對方說、隔了一陣子自己回來、兩人有了固定的小習慣（早安、每週一起吃飯）；誰主動都算，另一方要樂意接住',
        no: '被找了才回、聊得久、換場景、一方一直找另一方只是應付',
    },
    {
        yes: '碰到意見不同、踩到界線或習慣不合，之後真的改了做法（記住對方不喜歡的、讓一步、照對方說的界線來）',
        no: '只是說「我懂」、吵完什麼都沒變、單純意見不同',
    },
    {
        yes: '為對方付出真的代價（時間、機會、面子、冒險）、答應的重要事做到了，或在對方最脆弱的時候接住了',
        no: '舉手之勞、說說而已的承諾、小禮物',
    },
    {
        yes: '一起扛過一件難事，或吵過、誤會過、好好修復之後，還是選擇繼續投入；不用有世界大事，兩個人之間的分歧與和好也算',
        no: '還沒修好的傷、只有嘴上道歉、沒經過任何考驗的甜',
    },
    {
        yes: '前面幾階都真的走過，之後遇到新的考驗、大小選擇還是一再印證這段關係',
        no: '只是認識得久、只有一件大事',
    },
];
/** 一階的「怎樣算」寫成一句（沒有就是空字串） */
export function stageEvidenceText(stage: number): string {
    const e = STAGE_EVIDENCE[stage];
    if (!e?.yes) return '';
    return `怎樣算：${e.yes}。${e.no ? `不算：${e.no}。` : ''}`;
}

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
/**
 * 想多了與澄清（plans/affinity-retreat.md 第 9 節）：只有開了「會想多」的角色評估段才教，
 * 不放進 AFFINITY_TAGS（沒開的角色評估段一字不差）；解析、紀錄頁的標籤兩份一起認。
 */
export const MISREAD_TAGS: Record<'misread' | 'clarify', string> = { misread: '想多了', clarify: '澄清' };
/** 認得的類別（一般的＋想多了、澄清） */
export const affinityTagLabel = (tag?: string): string => (tag ? AFFINITY_TAGS[tag] || (MISREAD_TAGS as Record<string, string>)[tag] || '' : '');
/** 想多了：一次最多扣多少（tiny 那一檔的上限，乘完波動也不超過） */
export const MISREAD_MAX = 3;
/** 還沒澄清的最多留幾件（再多，最舊的那件就淡了：不補回、不再列） */
export const MISREAD_KEEP = 8;
/** 同一類的事 24 小時內第幾次（照順序乘）；紀錄頁的「說明」也讀這份 */
export const REPEAT_FACTOR: readonly number[] = [1, 0.5, 0.2, 0];
/** 一天合計有上限的正向類別（單維正向加總） */
export const CAPPED_TAGS: ReadonlySet<string> = new Set(['gift', 'praise', 'please']);
export const CAPPED_DAILY = 3;
/** 道歉：一週內第一次最多加多少；第二次不加，再來扣一點信任 */
export const APOLOGY_WINDOW_DAYS = 7;
export const APOLOGY_BUDGET = 2;
const DAY = 86_400_000;
/** 背叛、劈腿：記成重大的傷 */
const MAJOR_HURT_TAGS = new Set(['betrayal', 'cheating']);
/** 道歉＋補救最多回補那筆傷扣掉的多少 */
export const REPAIR_RATIO = 0.7;

// ─── 依戀類型（plans/affinity-retreat.md）：倍率都是拍的，playtest 再調，只改這一處 ───

/** 規則版本：事件落地時記下，重放照它算 */
export const RULES_VERSION = 1 as const;
/** 總閘只套這兩種難度 */
export const GATED_DIFFICULTIES: ReadonlySet<AffinityDifficulty> = new Set<AffinityDifficulty>(['hard', 'hell']);
/** 輪閘：同一次評估落地，正向合計 ≤ 單次上限 × 1.5 */
export const TURN_GATE = 1.5;
/** 電話、見面整場結算：輪閘再 ×2 */
export const TURN_GATE_SCENE_FACTOR: Partial<Record<AffinityEvent['scene'], number>> = { call: 2, date: 2 };
/** 日閘：往回 24 小時正向合計 ≤ 單次上限 × 3 */
export const DAY_GATE = 3;
/** 不過總閘、不乘波動的類別：把掉的拿回來，不是新的好感 */
const GATE_EXEMPT_TAGS = new Set(['repair', 'clarify']);
export const VOLATILITY_MIN = 0.5;
export const VOLATILITY_MAX = 2;
/** 乘完波動，單維一次最多動多少 */
const VOLATILITY_DIM_CAP = 40;

/** 退法跟著階段長大：①～③ 冷下來、④～⑤ 找理由、⑥～⑧ 說得出口 */
export const retreatFormOf = (stage: number): AffinityRetreatForm => (stage <= 3 ? 'cold' : stage <= 5 ? 'excuse' : 'named');
/** 退了幾輪還沒回暖，就自己平復 */
export const RETREAT_MAX_ROUNDS: Record<AffinityRetreatForm, number> = { cold: 6, excuse: 4, named: 2 };
/** 退完之後幾輪內不再退 */
export const RETREAT_COOLDOWN = 8;
/** 電話、見面一場算幾輪 */
export const roundsOfScene = (scene: AffinityEvent['scene']): number => (scene === 'call' || scene === 'date' ? 2 : 1);
/** 開始退時相處自在掉多少：冷下來照設定、找理由減半、說得出口只剩 tiny 的下限 */
export function retreatEaseAmount(form: AffinityRetreatForm, ease: 'tiny' | 'clear'): number {
    if (form === 'named') return 1;
    if (form === 'excuse') return ease === 'clear' ? 3 : 1;
    return ease === 'clear' ? 6 : 2;
}

export interface EngineConfig {
    stageCaps?: StageCapTable;
    stepCaps?: Record<AffinityDifficulty, number>;
}

// ─── 小工具 ───

export const round1 = (n: number) => Math.round(n * 10) / 10;
/** 往下取到一位小數（總閘的剩餘空間：寧可少給一點，不要超過） */
const floor1 = (n: number) => Math.floor(n * 10 + 1e-6) / 10;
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
    if (s.retreat) out.retreat = { ...s.retreat }; else delete out.retreat;
    if (s.retreatUsed?.length) out.retreatUsed = [...s.retreatUsed]; else delete out.retreatUsed;
    if (s.misreads?.length) out.misreads = s.misreads.map(m => ({ ...m, dims: m.dims.map(d => ({ ...d })) })); else delete out.misreads;
    return out;
}

/** 還沒修好的傷（新的在前） */
export const openHurts = (s: Pick<AffinitySnapshot, 'hurts'> | undefined | null): AffinityHurt[] =>
    (s?.hurts || []).filter(h => !h.repairedAt).sort((a, b) => b.at - a.at);

/** 還沒澄清、可能想多了的事（新的在前） */
export const openMisreads = (s: Pick<AffinitySnapshot, 'misreads'> | undefined | null): AffinityMisread[] =>
    [...(s?.misreads || [])].sort((a, b) => b.at - a.at);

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

/** 比對原文用：拿掉空白、標點、符號 */
const quoteNorm = (s: string) => s.replace(/[\s\p{P}\p{S}]/gu, '');

/** 一句話在講「兩個人之間」的字：稱謂、關係（沒點名對方時，靠這些認出寫的是一段關係、不是個性） */
const RELATION_WORD_RE = /[父母爸媽兄弟姊妹哥叔伯舅嬸祖孫]|姐姐|姊姊|姑姑|阿姨|兒子|女兒|妻子|丈夫|夫妻|女婿|媳婦|老公|老婆|戀人|情人|愛人|前任|交往|青梅|竹馬|室友|同學|同窗|同事|搭檔|夥伴|伙伴|朋友|好友|摯友|閨蜜|知己|上司|下屬|老闆|部下|學長|學姐|學姊|學弟|學妹|前輩|後輩|師父|師傅|師兄|師姐|師妹|師弟|徒弟|老師|學生|鄰居|未婚|宿敵|仇人|恩人|救命|收養|養大|撫養|從小|多年|一起長大|認識/;

/**
 * 模型說「材料裡寫明了你們的前史」時照抄的那句，算不算數（2026-12-15，Liora：大學好友、投資他開公司的，
 * 因為兩人沒聊過天被估成①、六維個位數）：
 * - 真的在送出去的材料裡：整句找得到就算；模型常小改幾個字，照標點切開有一段 8 字以上找得到也算。太短（不到 6 字）不算。
 * - 講的是兩人之間：提到對方（names：名字、別名），或有稱謂、關係的字（「父親只給物質」沒點名也算）。
 *   只寫個性的句子不算——不然 12-14 那種「才聊一晚就④」又會從人設長出來。names 不給就不看這條。
 */
export function backstoryQuoteHolds(quote: string | undefined, materials: string, names?: ReadonlyArray<string>): boolean {
    const raw = (quote || '').trim();
    const q = quoteNorm(raw);
    if (q.length < 6) return false;
    if (names && !names.some(n => n && n.length >= 2 && raw.includes(n)) && !RELATION_WORD_RE.test(raw)) return false;
    const m = quoteNorm(materials);
    if (m.includes(q)) return true;
    return raw.split(/[\s\p{P}]+/u).map(quoteNorm).some(seg => seg.length >= 8 && m.includes(seg));
}

/**
 * 角色之間：X 的材料裡有沒有寫明跟 Y 的前史（2026-12-15）——角色卡關係欄寫了 Y，或 X 的人設、簡介直接提到
 * Y 的名字或別名。只看 X 自己這邊（Y 的卡上寫什麼，X 不一定知道）。寫成「父親」這種沒點名的，
 * 交給模型照抄原文、本機用 backstoryQuoteHolds 驗證。
 */
export function pairHasBackstory(
    x: Partial<Pick<CharacterProfile, 'relationships' | 'systemPrompt' | 'description'>>, y: Pick<CharacterProfile, 'id' | 'name' | 'aliases'>,
): boolean {
    if (x.relationships?.some(r => r.targetId === y.id && r.description?.trim())) return true;
    return mentionsChar(`${x.systemPrompt || ''}\n${x.description || ''}`, y);
}

/**
 * 第二眼（不擋、不收）：有前史卻六維全負、連情感牽掛也負——家人、舊識之間少見，多半是把「關係不好」
 * 六項一起扣了。回原因＝再問一次，第二次怎麼估就照收（Liora：爸爸只給物質，父子的牽掛不會是負的）。
 */
export function mixedFeelingsReason(input: Pick<BuildInput, 'dims'>, evidence: EstimateEvidence): string | null {
    if (!evidence.backstory) return null;
    const care = input.dims.care;
    const vals = judgedDims(input.dims);
    if (typeof care !== 'number' || care >= 0 || vals.length < 3 || vals.some(v => v >= 0)) return null;
    return '六個面向全是負的，連情感牽掛（care）也是負的。家人、認識多年的人通常好壞摻雜：在乎不等於喜歡，被冷落、想被認可的那一方 care 反而偏高，不滿放在 ease、understood、trust。材料真的寫明不在乎、斷絕往來、恨對方，就維持；不然把每一面分開重判';
}

// ─── 一筆事實的結算（規劃書 5.3） ───

export interface FactInput {
    at: number;
    /** 事件 id（記傷、補救用） */
    id?: string;
    fact?: string;
    /** 補救時指回哪一筆傷、澄清時指回哪一件想多了的事（沒寫就挑最近那筆） */
    relates?: string;
    tag?: string;
    dims: Array<{ key: AffinityDimKey; level: AffinityLevel; dir: 1 | -1; amount?: number; why?: string }>;
    stageUp?: { to: number; fact: string };
    /** 落地當時的規則（沒有＝舊規則：波動 1、沒有總閘） */
    rules?: AffinityEvent['rules'];
    /** 同一次評估落地的一批（輪閘） */
    batch?: string;
    scene?: AffinityEvent['scene'];
}

/** 防刷、總閘、回撤校驗要看的：之前（時間更早）的事件 */
export type PriorFact = Pick<AffinityEvent, 'at' | 'tag' | 'applied' | 'kind' | 'deletedAt'>
    & Partial<Pick<AffinityEvent, 'id' | 'change' | 'batch' | 'retreat' | 'voided'>>;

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
        const n = facts.filter(p => p.tag === 'apology' && at - p.at < APOLOGY_WINDOW_DAYS * DAY).length;
        if (n === 0) return { factor: 1, positiveBudget: APOLOGY_BUDGET };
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

/** 這筆不算進總閘（修好、澄清、回撤自己那幾筆） */
const gateExempt = (p: Pick<PriorFact, 'tag' | 'retreat'>) => (!!p.tag && GATE_EXEMPT_TAGS.has(p.tag)) || (!!p.retreat && p.retreat.kind !== 'press');

/** 波動係數（沒記＝1；修好、澄清不乘） */
function volatilityOf(input: Pick<FactInput, 'rules' | 'tag'>): number {
    const v = input.rules?.vol;
    if (typeof v !== 'number' || !Number.isFinite(v) || (input.tag && GATE_EXEMPT_TAGS.has(input.tag))) return 1;
    return Math.max(VOLATILITY_MIN, Math.min(VOLATILITY_MAX, v));
}

/**
 * 總閘還剩多少（plans/affinity-retreat.md 第 4 節）：輪閘、日閘取緊的那個。回 null＝這筆不過閘
 * （舊規則、不是更困難／地獄難、修好之類）。
 */
export function gateRoom(
    input: Pick<FactInput, 'at' | 'tag' | 'rules' | 'batch' | 'scene'>, difficulty: AffinityDifficulty, prior: PriorFact[], cfg: EngineConfig = {},
): { room: number; by: 'turnCap' | 'dayCap' } | null {
    if (!input.rules || input.rules.v < 1 || !GATED_DIFFICULTIES.has(difficulty) || gateExempt(input)) return null;
    const step = (cfg.stepCaps || STEP_CAP)[difficulty];
    const counted = prior.filter(p => p.kind === 'fact' && !p.deletedAt && !p.voided && p.at <= input.at && (p.change || 0) > 0 && !gateExempt(p));
    const sum = (list: PriorFact[]) => list.reduce((acc, p) => acc + (p.change || 0), 0);
    const turnCap = step * TURN_GATE * (TURN_GATE_SCENE_FACTOR[input.scene || 'chat'] || 1);
    const turnRoom = turnCap - (input.batch ? sum(counted.filter(p => p.batch === input.batch)) : 0);
    const dayRoom = step * DAY_GATE - sum(counted.filter(p => input.at - p.at < DAY));
    return turnRoom <= dayRoom ? { room: Math.max(0, floor1(turnRoom)), by: 'turnCap' } : { room: Math.max(0, floor1(dayRoom)), by: 'dayCap' };
}

export interface FactResult {
    after: AffinitySnapshot;
    applied: AffinityDimChange[];
    change: number;
    stageTo?: number;
    limitedBy?: AffinityEvent['limitedBy'];
    /** 這筆記下了一筆傷 */
    hurt?: 'mid' | 'major';
    /** 這筆修好了哪一筆傷 */
    repairs?: string;
    /** 這筆澄清了哪一件想多了的事 */
    clarifies?: string;
    /** 回撤那幾筆撐不起來（重放時觸發它的那筆不在了） */
    voided?: boolean;
}

/** 往回 24 小時內已經有一筆真的扣了的想多了（一天最多一筆，跟防刷同一個「一天」） */
function misreadToday(at: number, prior: PriorFact[]): boolean {
    return prior.some(p => p.kind === 'fact' && p.tag === 'misread' && !p.deletedAt && !p.voided && p.at <= at && at - p.at < DAY && (p.applied || []).length > 0);
}

/**
 * 澄清（plans/affinity-retreat.md 第 9 節）：把那件想多了的事當初扣掉的照原量補回（模型給的 dims 不看），
 * 不乘波動、不過單次上限和總閘，只受階段上限擋。沒有還掛著的就什麼都不動。
 */
function settleClarify(prev: AffinitySnapshot, input: FactInput, cfg: EngineConfig): FactResult {
    const next = cloneSnapshot(prev);
    const open = openMisreads(prev);
    // 指名了哪一件就只認那件（重放時那件被撤回了，這筆就不動，不會跑去澄清別件）；沒指名澄清最近那件
    const target = input.relates ? open.find(m => m.id === input.relates) : open[0];
    if (!target) return { after: next, applied: [], change: 0 };
    const applied: AffinityDimChange[] = [];
    for (const d of target.dims) {
        if (!DIM_KEYS.includes(d.key) || !(d.amount > 0)) continue;
        const dim = next.dims[d.key];
        dim.judged = true;
        dim.value = clampDim(dim.value + d.amount);
        applied.push({ key: d.key, level: d.level, dir: 1, amount: d.amount, why: '弄清楚了，是自己想多了' });
    }
    next.weighted = weightedValue(next.dims, next.weights);
    const diff = next.weighted - prev.weighted;
    const room = Math.max(0, stageCap(next.stage, next.difficulty, cfg) - prev.actual);
    const change = diff > 1e-9 ? Math.min(diff, target.lostActual, room) : 0;
    next.actual = round1(clampActual(prev.actual + change));
    const rest = (next.misreads || []).filter(m => m.id !== target.id);
    if (rest.length) next.misreads = rest; else delete next.misreads;
    return { after: next, applied, change: round1(next.actual - prev.actual), clarifies: target.id };
}

export function settleFact(prev: AffinitySnapshot, input: FactInput, prior: PriorFact[] = [], cfg: EngineConfig = {}): FactResult {
    if (input.tag === 'clarify') return settleClarify(prev, input, cfg);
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
    const vol = volatilityOf(input);
    // 想多了：只認第一個負向的那一維、只當 tiny；一天已經想歪過一次，這筆不扣
    const misread = input.tag === 'misread';
    const misreadBlocked = misread && misreadToday(input.at, prior);
    const dimsIn = misread
        ? (misreadBlocked ? [] : input.dims.filter(d => d.dir < 0).slice(0, 1).map(d => ({ ...d, level: 'tiny' as AffinityLevel })))
        : input.dims;
    for (const d of dimsIn) {
        if (!DIM_KEYS.includes(d.key) || seen.has(d.key)) continue;
        seen.add(d.key);
        let amount = levelAmount(d.level, d.dir, d.amount);
        // 波動係數：正負都乘，單維一次最多 40
        if (vol !== 1) amount = Math.min(VOLATILITY_DIM_CAP, Math.round(amount * vol * 2) / 2);
        if (misread) amount = Math.min(amount, MISREAD_MAX);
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
        // 總閘（只閘正向）：照事件順序先到先得，後面的夾掉
        const gate = gateRoom(input, next.difficulty, prior, cfg);
        if (gate && change > gate.room + 1e-9) {
            change = gate.room;
            limitedBy = gate.by;
        }
    } else if (diff < -1e-9) {
        change = Math.max(diff, -NEG_CAP);
        if (diff < -NEG_CAP) limitedBy = 'negCap';
    }
    if (misreadBlocked) limitedBy = 'misreadDay';
    next.actual = round1(clampActual(prev.actual + change));
    // 想多了：記進還沒澄清的清單（澄清時照原量補回）；太多了最舊的淡掉
    if (misread && applied.length) {
        const entry: AffinityMisread = {
            id: input.id || `misread_${input.at}`, at: input.at, fact: (input.fact || '').slice(0, 120),
            dims: applied.map(d => ({ ...d })), lostActual: Math.max(0, round1(prev.actual - next.actual)),
        };
        if (!next.misreads?.some(m => m.id === entry.id)) {
            const all = [...(next.misreads || []), entry].sort((a, b) => a.at - b.at);
            next.misreads = all.slice(Math.max(0, all.length - MISREAD_KEEP));
        }
    }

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

// ─── 回撤（plans/affinity-retreat.md 第 5 節） ───

/** 這個 key 在這一刻撐不撐得起來（重放校驗：觸發它的那筆被撤回、從沒到過那一階／那個值，就撐不起） */
function retreatKeyHolds(key: string, s: AffinitySnapshot): boolean {
    const m = /^(stage|deep|th):(\d+(?:\.\d+)?)$/.exec(key);
    if (!m) return false;
    const n = Number(m[2]);
    if (m[1] === 'th') return s.actual >= n;
    return s.stage >= n;
}

const voidedResult = (prev: AffinitySnapshot): FactResult => ({ after: cloneSnapshot(prev), applied: [], change: 0, voided: true });

/**
 * 回撤自己那幾筆：start 開始退（照一般結算掉相處自在、記下正在退）、warm 回暖／calm 自己平復（補回那次掉的、清狀態、開始冷卻）。
 * 撐不起來的（觸發它的那筆不在了、指回的那次退已經不在）回 voided，等於沒發生，key 也不算用掉。
 */
export function settleRetreat(prev: AffinitySnapshot, ev: AffinityEvent, prior: PriorFact[], cfg: EngineConfig = {}): FactResult {
    const r = ev.retreat;
    if (!r || r.kind === 'press') return voidedResult(prev);
    if (r.kind === 'start') {
        const used = new Set(prev.retreatUsed || []);
        const trigger = ev.relates ? prior.find(p => p.id === ev.relates) : undefined;
        const ok = !prev.retreat && !!r.key && !used.has(r.key) && !!trigger && !trigger.deletedAt && !trigger.voided && retreatKeyHolds(r.key, prev);
        if (!ok) return voidedResult(prev);
        const res = settleFact(prev, { at: ev.at, id: ev.id, fact: ev.fact, dims: ev.input?.dims || [] }, prior, cfg);
        const next = res.after;
        const lost = round1(res.applied.filter(d => d.key === 'ease' && d.dir < 0).reduce((acc, d) => acc + d.amount, 0));
        next.retreat = {
            key: r.key!, eventId: ev.id, startRound: r.startRound || 0, form: r.form || retreatFormOf(prev.stage),
            reason: r.reason || '', ...(r.why ? { why: r.why } : {}), lost, lostActual: Math.max(0, round1(-res.change)),
        };
        next.retreatUsed = [...used, r.key!, ...(r.alsoKeys || []).filter(k => k !== r.key && !used.has(k))];
        return res;
    }
    // warm／calm：只認現在正在退的那一次
    const rt = prev.retreat;
    if (!rt || rt.eventId !== ev.relates) return voidedResult(prev);
    const next = cloneSnapshot(prev);
    const applied: AffinityDimChange[] = [];
    if (rt.lost > 0) {
        const dim = next.dims.ease;
        dim.judged = true;
        dim.value = clampDim(dim.value + rt.lost);
        applied.push({ key: 'ease', level: rt.lost <= 3 ? 'tiny' : 'clear', dir: 1, amount: rt.lost, why: r.kind === 'warm' ? '對方給了空間，慢慢鬆下來' : '自己平復下來' });
    }
    next.weighted = weightedValue(next.dims, next.weights);
    const diff = next.weighted - prev.weighted;
    // 補回那次掉的（不過單次上限、不過總閘），不超過階段上限
    const room = Math.max(0, stageCap(next.stage, next.difficulty, cfg) - prev.actual);
    const change = diff > 1e-9 ? Math.min(diff, rt.lostActual, room) : 0;
    next.actual = round1(clampActual(prev.actual + change));
    delete next.retreat;
    if (typeof r.until === 'number') next.retreatCooldownUntil = r.until;
    return { after: next, applied, change: round1(next.actual - prev.actual) };
}

// ─── 分寸的輕量檢查（plans/affinity-retreat.md 第 8 節） ───

export const CONDUCT_MAX = 80;
/** 分寸裡出現這些就整句不收（模型寫的自由文字會直接進下一輪提示詞） */
export const CONDUCT_BLOCKLIST = [
    '跳過階段', '跳過該有', '不用管階段', '不管階段', '無視階段', '無條件', '永遠都願意', '什麼都願意', '任何要求都',
    '沒有底線', '不設底線', '沒有界線', '不設界線', '好感度', '好感值', '分數',
];

/** 回空字串＝不收（沿用上一輪）；太長照句號往回截 */
export function sanitizeConduct(raw: string | undefined | null): string {
    const t = (raw || '').trim();
    if (!t) return '';
    if (CONDUCT_BLOCKLIST.some(w => t.includes(w))) return '';
    const chars = Array.from(t);
    if (chars.length <= CONDUCT_MAX) return t;
    const head = chars.slice(0, CONDUCT_MAX).join('');
    const cut = Math.max(...['。', '！', '？', '；'].map(p => head.lastIndexOf(p)));
    return cut >= 20 ? head.slice(0, cut + 1) : head;
}

// ─── 手動調整：不加分（規劃書 4.3 第 4 點、2 節換權重） ───
// 手動調低階段＝你覺得估高了（2026-12-26，網友回報：估到⑤ +50、手動改成④上限 35，好感還停在 +50）：
// 好感超過新一階上限的那截拿掉，記在這筆調整上（紀錄寫出降了多少，撤回就回來）。
// 調高不補分；換難度照規劃書 3 節不扣，高過新上限先留著、暫停往上加；改六維、換權重不動好感。

export function applyManual(prev: AffinitySnapshot, set: NonNullable<AffinityEvent['set']>, cfg: EngineConfig = {}): AffinitySnapshot {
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
    if (next.stage < prev.stage) {
        const cap = stageCap(next.stage, next.difficulty, cfg);
        if (next.actual > cap) next.actual = round1(cap);
    }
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
        const r = ev.retreat && ev.retreat.kind !== 'press'
            ? settleRetreat(prev, ev, prior, cfg)
            : settleFact(prev, {
                at: ev.at, id: ev.id, fact: ev.fact, tag: ev.tag, dims: ev.input.dims, stageUp: ev.input.stageUp,
                ...(ev.relates ? { relates: ev.relates } : {}),
                ...(ev.rules ? { rules: ev.rules } : {}),
                ...(ev.batch ? { batch: ev.batch } : {}),
                scene: ev.scene,
            }, prior, cfg);
        next = r.after;
        out = { ...out, applied: r.applied, change: r.change };
        if (r.stageTo) out.stageTo = r.stageTo; else delete out.stageTo;
        if (r.limitedBy) out.limitedBy = r.limitedBy; else delete out.limitedBy;
        if (r.hurt) out.hurt = r.hurt; else delete out.hurt;
        if (r.repairs) out.repairs = r.repairs; else delete out.repairs;
        if (r.clarifies) out.clarifies = r.clarifies; else delete out.clarifies;
        if (r.voided) out.voided = true; else delete out.voided;
    } else if (ev.kind === 'manual' && ev.set) {
        next = applyManual(prev, ev.set, cfg);
        out.change = round1(next.actual - prev.actual);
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
