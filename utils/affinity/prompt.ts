/**
 * 好感度系統跟模型之間的文字（plans/affinity.md 第 4、5 節）。純函式、零依賴（只引型別和 engine）。
 *
 * - 評估段：搭情緒評估的順風車，在同一份 JSON 裡加可選的 `affinity`（做法跟親近與信任的 bondFeeling 一樣）。
 *   沒開情緒評估的角色用 `buildAffinityOnlyPrompt` 單獨跑同一段。
 * - 給角色看的：只帶關係分寸，不出現任何數字（分數一給，角色很容易出戲說「我對你好感 17」）。
 * - 建檔：讀角色卡和過往，估階段、六維、四項指標、關係分寸。
 */
import type { AffinityDimKey, AffinityEvent, AffinityIndicators, AffinityLevel, AffinitySnapshot, AffinityWeights, BondRoute } from '../../types';
import type { AffinityAttachment, AffinityRetreatForm, AffinityRetreatState } from '../../types';
import {
    AFFINITY_TAGS, DIM_KEYS, DIM_LABEL, DIM_QUESTION, LEVEL_LABEL, MISREAD_TAGS, STAGE_MARK, STAGE_NAMES, STAGE_RULES, cleanIndicators, openHurts,
    openMisreads, sanitizeConduct, stageEvidenceText, type EstimateEvidence,
} from './engine';

// ─── 程度描述（給模型看的都是字，不是數字） ───

export function dimLevelText(d: { value: number; judged: boolean }): string {
    if (!d.judged) return '還沒有依據';
    const v = d.value;
    if (v >= 70) return '很深';
    if (v >= 40) return '明顯';
    if (v >= 15) return '有一些';
    if (v > -15) return '淡淡的、中性';
    if (v > -40) return '有些反向';
    return '強烈反向';
}

const stageLine = (s: AffinitySnapshot) => `${STAGE_MARK[s.stage]}${STAGE_NAMES[s.stage]}（${STAGE_RULES[s.stage]}）`;

// ─── 評估段 ───

export interface EvalSectionInput {
    state: AffinitySnapshot;
    charName: string;
    otherName: string;
    /** 升到現在這階的那句依據 */
    stageFact?: string;
    /** 最近記過的事（id＋一句），讓它認得「這件記過了」 */
    recent: Array<Pick<AffinityEvent, 'id' | 'fact'>>;
    /** 會想多（依戀類型第 2 批）：開了才教 misread；沒開時評估段一字不差 */
    misread?: boolean;
}

/** 評估段裡「還沒弄清楚的事」最多列幾件 */
const MISREAD_EVAL_LIST = 5;
/** 角色那行「心裡還掛著的事」最多帶幾件 */
const MISREAD_PROMPT_LIST = 3;

function evalBody(input: EvalSectionInput, fieldIntro: string): string {
    const { state, charName: me, otherName: other } = input;
    const lines: string[] = [];
    lines.push(`${me}跟${other}目前的共同經歷：${stageLine(state)}${input.stageFact ? `。依據：${input.stageFact}` : ''}`);
    lines.push(`${me}對${other}六個面向的看法（只給程度）：`);
    for (const k of DIM_KEYS) lines.push(`- ${DIM_LABEL[k]}（${DIM_QUESTION[k]}）：${dimLevelText(state.dims[k])}`);
    if (state.conduct) lines.push(`現在的關係分寸：${state.conduct}`);
    const recent = input.recent.filter(r => r.fact);
    if (recent.length) {
        lines.push(`最近已經記過的事（同一件事不要再記；跨私聊、電話、見面被重提也一樣，要提就寫 sameAs）：`);
        for (const r of recent) lines.push(`- ${r.id}：${r.fact}`);
    }
    const hurts = openHurts(state);
    if (hurts.length) {
        lines.push(`還沒修好的事（${me}心裡還卡著）：`);
        for (const h of hurts) lines.push(`- ${h.id}：${h.fact}`);
        lines.push(`${other}真心道歉、而且有具體的補救行動，才寫一筆 tag 為 repair 的事實，用 "repairs" 指回上面那筆的 id；只有嘴上道歉的是 apology，不算修好。`);
    }
    if (input.misread) lines.push(misreadEvalNote(me, other));
    const misreads = openMisreads(state).slice(0, MISREAD_EVAL_LIST);
    if (misreads.length) {
        lines.push(`${me}可能想多了、還沒弄清楚的事：`);
        for (const m of misreads) lines.push(`- ${m.id}：${m.fact}`);
        lines.push(`${other}解釋清楚了、或事實證明是${me}想多了，就寫一筆 tag 為 clarify 的事實，用 "clarifies" 指回上面那筆的 id（dims 留空就好，當初扣掉的會照原量補回）。還沒弄清楚就不寫。`);
    }
    const rt = state.retreat;
    if (rt) lines.push(retreatEvalNote(rt, me, other));
    const next = state.stage < 8 ? state.stage + 1 : 0;
    const tags = { ...AFFINITY_TAGS, ...(input.misread ? { misread: MISREAD_TAGS.misread } : {}), ...(misreads.length ? { clarify: MISREAD_TAGS.clarify } : {}) };
    return `${lines.join('\n')}

${fieldIntro}
"affinity": {
  "events": [ { "fact": "對方做了什麼（一句）", "known": "${me}怎麼知道的", "tag": "類別", "dims": [ { "key": "admire|ease|values|understood|trust|care", "level": "tiny|clear|shift|major", "dir": 1 或 -1, "amount": 數字（可省略）, "why": "為什麼這一維動了" } ], "stageUp": { "to": ${next || '（已經是最高階，不要寫）'}, "fact": "支持升階、可以核對的那句事實" }, "sameAs": "已記過的事件 id（是同一件事才寫，寫了就不會再算）"${hurts.length ? ', "repairs": "修好的是哪一筆（tag 為 repair 才寫）"' : ''}${misreads.length ? ', "clarifies": "澄清的是哪一筆（tag 為 clarify 才寫）"' : ''} } ],
  "indicators": { "attraction": 0-100, "desire": 0-100, "curiosity": 0-100, "romance": 0-100 },
  "conduct": "一兩句：${me}現在願意對${other}做什麼、哪些界線還在（有變才寫）"${rt ? `,
  "retreat": "warm 或 press（${me}正在退半步，照上面那段判斷；看不出來就不寫）"` : ''}
}
規則：
- 只算${me}確實知道的新事實；聽說的、猜的、別條故事線的都不算。回憶、重述、同一件事被重提不是新事實。**沒有新事實就不寫 events**——絕大多數輪都不需要。
- 通常一件事只動一維；兩維各有不同理由才分列。dims 的 key：${DIM_KEYS.map(k => `${k}＝${DIM_LABEL[k]}`).join('、')}。
- level：tiny＝${LEVEL_LABEL.tiny}；clear＝${LEVEL_LABEL.clear}；shift＝${LEVEL_LABEL.shift}；major＝${LEVEL_LABEL.major}。
- 禮貌、送禮、外貌、正常拒絕邀約、忙、意見不同，都不會自動加減；已經知道的優點再出現一次＝不算。
- 心動、吸引、性慾、好奇只寫在 indicators，不會讓六個面向變高；過夜、親密本身不算加分，除非過程中有具體的行為改變了${me}的看法（例如聽見拒絕就停下 → 被理解）。
- 新識的人還沒被驗證，信任通常是中性；要曾被背叛、主動防備才寫負的。出於戒備而一直留意某人，不算情感牽掛。
- stageUp 只能升到下一階${next ? `（${STAGE_MARK[next]}${STAGE_NAMES[next]}：${STAGE_RULES[next]}）` : ''}，要有可以核對的事實；跨日、換場景、從見面轉私聊、聊得久、生日都不算升階。${next && stageEvidenceText(next) ? `\n- 下一階${stageEvidenceText(next)}` : ''}
- indicators 照這一刻寫，沒依據的那項省略；romance（戀愛意願）＝${me}此刻願不願意跟${other}嘗試戀愛、承擔關係責任，很喜歡對方也可以很低。
- tag 從這些挑一個：${Object.entries(tags).map(([k, v]) => `${k}＝${v}`).join('、')}。`;
}

/**
 * 會想多（plans/affinity-retreat.md 第 9 節）：中性的事可以想歪，但只能 tiny、要有事實錨、之後能澄清。
 * 措辭要跟「正常拒絕邀約、忙不扣分」分清楚：那件事本身沒錯，記下的是角色自己想多了。
 */
function misreadEvalNote(me: string, other: string): string {
    return `${me}容易想多：${other}做了本身中性的事——隔很久才回、回得很短、臨時取消或改期——${me}有時會往壞處想。真的想歪了，可以記一筆 tag 為 misread 的事實：只能是負的、只能 tiny、只動一維，fact 寫清楚${other}實際做了什麼、${me}把它想成了什麼（例如「回得很短，${me}以為是被嫌煩了」）。六個面向本來就是${me}的主觀看法，想歪了也是真實的感受；但一定要有實際發生的事當依據，之後也可能被澄清。這跟「正常拒絕邀約、忙不會自動扣分」不衝突：那件事本身沒有錯，記下的是${me}自己想多了。一天最多一筆；沒有想歪就不寫。`;
}

/** 正在退的時候，評估方向反過來（plans/affinity-retreat.md 5.4） */
function retreatEvalNote(rt: AffinityRetreatState, me: string, other: string): string {
    return `${me}正在退半步（${rt.reason || '察覺自己靠得太近'}）。這段時間判斷的方向跟平常不一樣：
- ${other}給空間、不追問、照常穩穩地在：記一筆 tag 為 boundary 的事實（相處自在或被理解，tiny 或 clear），並在 affinity 裡寫 "retreat": "warm"；
- ${other}追問、逼${me}表態、情緒勒索、拿關係施壓：記一筆 tag 為 overstep 的事實（相處自在負向），並寫 "retreat": "press"；
- 普通聊天、還看不出來：不寫 retreat。`;
}

/** 情緒評估順風車那段（接在評估提示詞後面，跟小屋動態、親近與信任同一招） */
export function buildAffinityEvalSection(input: EvalSectionInput): string {
    return `

## [可選] ${input.charName}對${input.otherName}的看法變化 (affinity)
${evalBody(input, '這一輪真的有了新依據才寫，在上述 JSON 裡額外加：')}
`;
}

/**
 * 好幾個人一次評（見面多人，plans/meeting-merge.md 第 5 節）：同一段要求，標題和「寫在哪」由呼叫端給
 * （寫在那一位的 affinity，或那一位的 pairs 底下）。
 */
export function buildAffinityEvalBlock(input: EvalSectionInput, heading: string, fieldIntro: string): string {
    return `### ${heading}
${evalBody(input, fieldIntro)}`;
}

/** 沒開情緒評估的角色：單獨跑一次同一段 */
export function buildAffinityOnlyPrompt(input: EvalSectionInput & { context: string; history: string; historyTitle?: string; sceneNote?: string }): string {
    return `${input.context}

## ${input.historyTitle || '最近的對話'}
${input.history || '（沒有）'}

## 任務：${input.charName}對${input.otherName}的看法有沒有變化
${input.sceneNote ? `${input.sceneNote}\n` : ''}${evalBody(input, '只輸出一個 JSON 物件（不要別的字）：')}
沒有新事實、指標和分寸也沒變，就輸出 {"affinity": {"events": []}}。`;
}

// ─── 解析 ───

export interface ParsedAffinityEvent {
    fact: string;
    known?: string;
    tag?: string;
    dims: Array<{ key: AffinityDimKey; level: AffinityLevel; dir: 1 | -1; amount?: number; why?: string }>;
    stageUp?: { to: number; fact: string };
    sameAs?: string;
    /** tag 為 repair 時：修好的是哪一筆傷 */
    repairs?: string;
    /** tag 為 clarify 時：澄清的是哪一件想多了的事 */
    clarifies?: string;
}
export interface ParsedAffinity {
    events: ParsedAffinityEvent[];
    indicators?: AffinityIndicators;
    conduct?: string;
    /** 正在退的時候：對方給了空間（warm）或被逼了（press） */
    retreat?: 'warm' | 'press';
}

const LEVELS: AffinityLevel[] = ['tiny', 'clear', 'shift', 'major'];
const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** 從評估結果（整份物件或只有 affinity）讀出來；沒有 affinity 回 null */
export function parseAffinityEval(obj: unknown): ParsedAffinity | null {
    if (!obj || typeof obj !== 'object') return null;
    const root = obj as Record<string, unknown>;
    const a = (root.affinity && typeof root.affinity === 'object' ? root.affinity : null) as Record<string, unknown> | null;
    if (!a) return null;
    const events: ParsedAffinityEvent[] = [];
    for (const raw of Array.isArray(a.events) ? a.events.slice(0, 4) : []) {
        if (!raw || typeof raw !== 'object') continue;
        const e = raw as Record<string, unknown>;
        const fact = str(e.fact, 200);
        const sameAs = str(e.sameAs, 60);
        const dims: ParsedAffinityEvent['dims'] = [];
        for (const d of Array.isArray(e.dims) ? e.dims : []) {
            if (!d || typeof d !== 'object') continue;
            const dd = d as Record<string, unknown>;
            const key = dd.key as AffinityDimKey;
            const level = dd.level as AffinityLevel;
            const dirN = Number(dd.dir);
            if (!DIM_KEYS.includes(key) || !LEVELS.includes(level) || !(dirN === 1 || dirN === -1)) continue;
            const amount = typeof dd.amount === 'number' && Number.isFinite(dd.amount) ? dd.amount : undefined;
            dims.push({ key, level, dir: dirN as 1 | -1, ...(amount !== undefined ? { amount } : {}), ...(str(dd.why) ? { why: str(dd.why, 120) } : {}) });
        }
        let stageUp: ParsedAffinityEvent['stageUp'];
        if (e.stageUp && typeof e.stageUp === 'object') {
            const su = e.stageUp as Record<string, unknown>;
            const to = Number(su.to);
            const sf = str(su.fact, 200);
            if (Number.isFinite(to) && sf) stageUp = { to: Math.round(to), fact: sf };
        }
        const tag = str(e.tag, 20);
        const isClarify = tag === 'clarify';
        if (!fact && !sameAs && !isClarify) continue;
        // 澄清可以不帶 dims（照原量補回）
        if (!sameAs && !dims.length && !stageUp && !isClarify) continue;
        const repairs = tag === 'repair' ? str(e.repairs, 60) : '';
        const clarifies = isClarify ? str(e.clarifies, 60) : '';
        events.push({
            fact: fact || (isClarify ? '說清楚了，是自己想多了' : fact), dims,
            ...(str(e.known) ? { known: str(e.known, 120) } : {}),
            ...(tag && (AFFINITY_TAGS[tag] || tag === 'misread' || isClarify) ? { tag } : {}),
            ...(stageUp ? { stageUp } : {}),
            ...(sameAs ? { sameAs } : {}),
            ...(repairs ? { repairs } : {}),
            ...(clarifies ? { clarifies } : {}),
        });
    }
    const indicators = cleanIndicators(a.indicators);
    const conduct = sanitizeConduct(str(a.conduct, 200));
    const rtRaw = str(a.retreat, 20).toLowerCase();
    const retreat = rtRaw === 'warm' || rtRaw === 'press' ? rtRaw : undefined;
    if (!events.length && !indicators && !conduct && !retreat) return { events: [] };
    return { events, ...(indicators ? { indicators } : {}), ...(conduct ? { conduct } : {}), ...(retreat ? { retreat } : {}) };
}

// ─── 給角色看的（私聊核心上下文的一段） ───

const LOW_NOTE: Record<AffinityDimKey, string> = {
    admire: '還沒特別欣賞 TA 什麼',
    ease: '在 TA 面前還放不太開',
    values: '還不確定 TA 的價值觀跟你合不合',
    understood: '還不覺得 TA 真的懂你',
    trust: '還沒有把私事、重要的事交給 TA 的把握',
    care: 'TA 不在的時候，你不太會特別惦記',
};
const NEG_NOTE: Record<AffinityDimKey, string> = {
    admire: '你看不太上 TA 的一些做法',
    ease: '跟 TA 相處你會累、會防著說錯話',
    values: 'TA 的一些取捨踩到你的底線',
    understood: '你覺得 TA 不懂你、也不太尊重你的界線',
    trust: '你在防著 TA，不會把要緊的事交給 TA',
    care: '你在刻意跟 TA 拉開距離',
};

const RETREAT_FORM_TEXT: Record<AffinityRetreatForm, (other: string) => string> = {
    cold: () => '你會冷下來：回得短、回得慢，把話題岔開，不接深的話，也不主動提起前幾天的事',
    excuse: () => '你會找理由退：說忙、說改天，把話題帶回安全的地方；人還在，心往後撤',
    named: other => `你會直接說出來：你需要一點空間，不是${other}的問題；話少一點，但不冷`,
};

/** 正在退的那一行（plans/affinity-retreat.md 5.4）：固定的，評估模型改不掉；一定會回，不消失 */
export function retreatPromptLine(rt: AffinityRetreatState, otherName: string): string {
    const other = otherName || '對方';
    return `你正在退半步：${rt.reason || '察覺自己靠得太近'}${rt.why ? `（你怕的是：${rt.why}）` : ''}。${RETREAT_FORM_TEXT[rt.form](other)}。不管怎麼退，${other}說話你都會回——冷一點、短一點都行，但不消失、不已讀不回。${other}給你空間、沒有逼你，你會慢慢鬆下來；被追問、被逼著表態，你會退得更遠。`;
}

/** 私聊提示詞那段（沒有數字）。state 沒有＝空陣列 */
/** 羈絆定了路線的：這段關係在乎的方式（從羈絆的親近與信任搬過來，第 3 批） */
export const AFFINITY_ROUTE_LINE: Partial<Record<BondRoute, string>> = {
    friendship: '這是友情：可以在乎、會吃醋也只是怕失去朋友；不獨佔、不曖昧。',
    romance: '這是戀愛：可以要求專一，但不能控制、查手機、威脅。',
    family: '這是親情：講責任也講界線，不情緒勒索。',
};

export function affinityPromptLines(state: AffinitySnapshot | undefined, otherName: string, stageFact?: string, route?: BondRoute): string[] {
    if (!state) return [];
    const lines: string[] = [];
    lines.push(`### 你跟${otherName}走到哪了`);
    lines.push(`- 你們目前在「${STAGE_NAMES[state.stage]}」：${STAGE_RULES[state.stage]}。${stageFact ? `（${stageFact}）` : ''}`);
    const low: string[] = [];
    const neg: string[] = [];
    for (const k of DIM_KEYS) {
        const d = state.dims[k];
        if (d.judged && d.value <= -15) neg.push(NEG_NOTE[k]);
        else if (!d.judged || d.value < 15) low.push(LOW_NOTE[k]);
    }
    if (neg.length) lines.push(`- ${neg.join('；')}。`);
    if (low.length) lines.push(`- 還沒走到的：${low.join('；')}。`);
    const r = state.indicators.romance;
    if (typeof r === 'number' && r < 30) lines.push(`- 你現在不想把這段關係定義成戀愛，也不想被逼著表態。`);
    if (state.conduct) lines.push(`- 你現在的分寸：${state.conduct}`);
    // 還沒修好的事（從羈絆的親近與信任搬過來）：卡在心裡，不會因為親近就自動原諒
    const hurts = openHurts(state);
    if (hurts.length) {
        lines.push(`- 還沒修好的事：${hurts.map(h => h.fact).filter(Boolean).join('；') || '之前那件讓你受傷的事'}。這件事還卡在你心裡：你可以冷淡、要求${otherName}道歉、要求一點空間；不可以若無其事，也不會因為親近就自動原諒。${otherName}真心道歉而且有具體的補救，你才會慢慢鬆動。`);
    }
    // 可能想多了、還沒弄清楚的事（依戀類型第 2 批）：心裡掛著，但不翻舊帳
    const misreads = openMisreads(state).slice(0, MISREAD_PROMPT_LIST);
    if (misreads.length) {
        lines.push(`- 你心裡還掛著的事：${misreads.map(m => m.fact).filter(Boolean).join('；') || '最近一件讓你多想的小事'}。可能只是你想多了，但還沒弄清楚：你會在意、忍不住多想，也許試探一下、旁敲側擊；${otherName}解釋清楚了，你就放下，不翻舊帳。`);
    }
    if (route && AFFINITY_ROUTE_LINE[route]) lines.push(`- ${AFFINITY_ROUTE_LINE[route]}`);
    if (state.retreat) lines.push(`- ${retreatPromptLine(state.retreat, otherName)}`);
    lines.push(`- 照這個分寸說話做事：可以心動、可以靠近，但別因為一時的情緒就跳過該有的經歷——告白、交往、承諾、交出私事，都要真的走到那一步。`);
    return lines;
}

// ─── 建檔（規劃書 5.2） ───

export interface EstimateInput {
    charName: string;
    otherName: string;
    /** 角色的核心上下文（人設、世界、關係…） */
    context: string;
    /** 過往：記憶、月度總結 */
    memories: string;
    /** 最近的聊天 */
    history: string;
    /** 用戶指定的起始關係 */
    setupStart?: { stage: number; reason: string };
    /** 舊數字當參考：日程/情緒的好感度、羈絆的親近與信任 */
    oldHints: string[];
    /** 上一次估得不合理的原因（退回重估時帶） */
    retryReason?: string;
    /** 兩段材料的標題（角色之間：「你們之間更早的事」「你們最近的私下聊天」；沒給照私聊那套） */
    memoriesTitle?: string;
    historyTitle?: string;
    /** 對象是另一個角色（第 4 批）：提醒不是用戶 */
    otherIsChar?: boolean;
    /** 實際相處了多少（2026-12-14）：寫給模型看，估的時候要撐得起這個量 */
    evidence?: EstimateEvidence;
}

/**
 * 「你們實際相處了多少」那段。聊天和記憶只是在這裡留下的量；材料裡寫明的前史（家人、多年好友、
 * 交付過什麼）也是真的共同經歷（2026-12-15）。已經知道有前史（角色之間的關係欄、人設提到對方）就不照量限制。
 */
export function estimateEvidenceLines(ev: EstimateEvidence, me: string, other: string, fixed: boolean): string {
    const amount = ev.occasions <= 0
        ? `幾乎沒有（${ev.messages} 則訊息）`
        : `${ev.messages} 則訊息、大約 ${ev.occasions} 段不同時間的相處${ev.memories ? `、${ev.memories} 條記憶／摘要` : ''}`;
    const lines = [`${me}和${other}在這裡留下的相處紀錄：${amount}。`];
    lines.push(`這只是聊天和記憶的量。人設、角色卡、關係欄、世界設定裡寫明的${me}跟${other}之間的前史——是家人、認識多年、一起經歷過什麼、把什麼交給過對方——也是真的共同經歷，照它判階段和六維，並把寫明前史的那句原文照抄在 backstory。只寫了個性、沒寫到跟${other}之間發生過什麼的，不算前史。`);
    if (fixed) {
        lines.push('階段是用戶給的：那段前史當成真的經歷，六維照那種關係該有的樣子判，跟這一階相稱。');
    } else if (!ev.backstory) {
        lines.push('材料沒寫明前史的話，階段和六維都要撐得起上面那個量：只相處過一段的最多②、六維多半落在 -10～30；不要想像出沒寫的經歷。');
    }
    lines.push(`人設寫了慢熱、感情迴避、戒心重、不輕易動心的，六個面向和四項指標都從更低的地方起算；好感要靠之後的相處慢慢長出來。`);
    return lines.join('\n');
}

export function buildAffinityEstimatePrompt(input: EstimateInput): string {
    const { charName: me, otherName: other } = input;
    const stages = STAGE_NAMES.slice(1).map((n, i) => {
        const ev = i + 1 > 1 ? stageEvidenceText(i + 1) : '';
        return `${STAGE_MARK[i + 1]}${n}：${STAGE_RULES[i + 1]}${ev ? `\n  ${ev}` : ''}`;
    }).join('\n');
    return `${input.context}

## ${input.memoriesTitle || `${me}的記憶與過往`}
${input.memories || '（沒有）'}

## ${input.historyTitle || '最近的對話'}
${input.history || '（沒有）'}

## 任務：替「${me}對${other}的看法」建檔
這是一份有方向的關係紀錄：只寫${me}怎麼看${other}，不替${other}決定任何心意。
${input.otherIsChar ? `${other}是另一個角色、不是用戶；${me}跟用戶之間的事不算在${other}頭上。\n` : ''}${input.evidence ? `${estimateEvidenceLines(input.evidence, me, other, !!input.setupStart)}\n` : ''}${input.setupStart ? `用戶已經指定起始關係：${STAGE_MARK[input.setupStart.stage]}${STAGE_NAMES[input.setupStart.stage]}，理由：「${input.setupStart.reason}」。階段照這個，其他照依據估。\n` : ''}${input.oldHints.length ? `舊的數字只當參考（以前是模型直接打分，容易偏高，不要照抄）：${input.oldHints.join('；')}\n` : ''}${input.retryReason ? `上一次估得不合理：${input.retryReason}。這次每一項都要有事實依據。\n` : ''}
共同經歷階段（只選有充分依據的那一階：聊天、記憶、材料裡寫明的前史都算；什麼都沒有才是①）：
${stages}

六個面向，各取 -100～100（正＝有正向經驗支持，負＝已經形成反向判斷；沒依據就寫 null＝未判定，確實無感寫 0）：
${DIM_KEYS.map(k => `- ${k}（${DIM_LABEL[k]}）：${DIM_QUESTION[k]}`).join('\n')}
一般的第一印象落在 -10～10；明顯欣賞才更高。舊愛、家人、宿敵照實際關係判。新識的人還沒被驗證，信任通常是 0。
六個面向各自分開判：在乎不等於喜歡，一個人可以很牽掛對方、在對方面前卻不自在、也不信任。負的意思是「已經形成反向判斷」，只放在真的有反向依據的那一面，不要因為關係不好就六項一起負。
care（情感牽掛）很少是負的：家人、認識多年的人，就算冷淡、有怨，通常還是記掛；被冷落、渴望對方認可的那一方，care 反而偏高，不滿寫在 ease、understood、trust。只有材料寫明真的不在乎、斷絕往來、恨對方，care 才給負。
寫明前史的家人、多年好友不是剛認識的人，照那種關係該有的分量判：願意把錢、把要緊的事交給對方的，trust 就高。

四項獨立指標（0～100，沒依據就省略）：attraction（吸引力）、desire（性慾）、curiosity（好奇心）、romance（戀愛意願：此刻願不願意嘗試戀愛並承擔關係責任）。它們不影響六個面向。

只輸出一個 JSON 物件：
{"backstory": "材料裡寫明${me}和${other}前史的那句原文，照抄；沒有就空字串", "stage": 1～8, "stageFact": "支持這一階的一句事實", "dims": {"admire": 數字或 null, "ease": …, "values": …, "understood": …, "trust": …, "care": …}, "indicators": {"attraction": …}, "conduct": "一兩句：${me}現在願意對${other}做什麼、哪些界線還在", "why": "一兩句總結"}`;
}

export interface ParsedEstimate {
    /** 模型照抄的前史原文（本機用 backstoryQuoteHolds 驗證真的在材料裡才算） */
    backstory?: string;
    stage: number;
    stageFact: string;
    dims: Partial<Record<AffinityDimKey, number | null>>;
    indicators?: AffinityIndicators;
    conduct: string;
    why: string;
}

export function parseAffinityEstimate(obj: unknown): ParsedEstimate | null {
    if (!obj || typeof obj !== 'object') return null;
    const o = obj as Record<string, unknown>;
    const stage = Math.round(Number(o.stage));
    if (!Number.isFinite(stage) || stage < 1 || stage > 8) return null;
    const dimsRaw = (o.dims && typeof o.dims === 'object' ? o.dims : {}) as Record<string, unknown>;
    const dims: ParsedEstimate['dims'] = {};
    for (const k of DIM_KEYS) {
        const v = dimsRaw[k];
        if (typeof v === 'number' && Number.isFinite(v)) dims[k] = Math.max(-100, Math.min(100, v));
        else dims[k] = null;
    }
    const indicators = cleanIndicators(o.indicators);
    const backstory = str(o.backstory, 300);
    return {
        stage, dims,
        ...(backstory ? { backstory } : {}),
        stageFact: str(o.stageFact, 200),
        conduct: sanitizeConduct(str(o.conduct, 200)),
        why: str(o.why, 300),
        ...(indicators ? { indicators } : {}),
    };
}

// ─── 權重：照人設幫我配（plans/affinity.md 6.2） ───

export function buildWeightSuggestPrompt(input: { charName: string; persona: string }): string {
    return `${input.persona}

## 任務：替${input.charName}配一組「看人時最在意什麼」的權重
六個面向（加總剛好 100，每項 0～40 的整數）：
${DIM_KEYS.map(k => `- ${k}（${DIM_LABEL[k]}）：${DIM_QUESTION[k]}`).join('\n')}
通用的配法是 admire 20、ease 20、values 15、understood 15、trust 20、care 10。照${input.charName}的個性調：例如多疑的人信任佔比高、重感情的人情感牽掛高、驕傲的人欣賞高。差不多就照通用的，不用硬改。

順便判斷${input.charName}在關係裡的依戀類型（決定好感曲線的形狀，不是快慢）：
- secure（安全型）：靠近了就自在，好感平穩往上。人設沒特別寫就選這個。
- anxious（焦慮型）：怕被丟下、敏感多想，容易被哄開心也容易炸。
- fearful（恐懼迴避型）：想靠近又怕，太靠近、被看穿就想逃，習慣用距離換安全感。
只看人設寫明的，不要腦補；拿不準就選 secure。
只輸出 JSON：{"weights":{"admire":數字,"ease":數字,"values":數字,"understood":數字,"trust":數字,"care":數字},"why":"一兩句理由，用${input.charName}的個性說明","attachment":"secure|anxious|fearful","attachmentWhy":"一句理由","fear":"選 fearful 才寫：${input.charName}怕的是什麼（一句，十來個字，不帶名字）"}`;
}

/** 解析依戀類型建議（跟權重同一次請求）；沒寫或寫錯回 null */
export function parseAttachmentSuggest(obj: unknown): { type: AffinityAttachment; why: string; fear?: string } | null {
    if (!obj || typeof obj !== 'object') return null;
    const o = obj as Record<string, unknown>;
    const type = str(o.attachment, 20).toLowerCase() as AffinityAttachment;
    if (!['secure', 'anxious', 'fearful'].includes(type)) return null;
    const fear = type === 'fearful' ? str(o.fear, 60) : '';
    return { type, why: str(o.attachmentWhy, 200), ...(fear ? { fear } : {}) };
}

/** 解析權重建議：加總不是 100 就照比例換算成 100（整數），有負數或全零回 null */
export function parseWeightSuggest(obj: unknown): { weights: AffinityWeights; why: string } | null {
    if (!obj || typeof obj !== 'object') return null;
    const o = obj as Record<string, unknown>;
    const raw = (o.weights && typeof o.weights === 'object' ? o.weights : o) as Record<string, unknown>;
    const vals = DIM_KEYS.map(k => Number(raw[k]));
    if (vals.some(v => !Number.isFinite(v) || v < 0)) return null;
    const sum = vals.reduce((a, b) => a + b, 0);
    if (sum <= 0) return null;
    const scaled = vals.map(v => Math.floor((v / sum) * 100));
    // 捨去的零頭補給小數部分最大的那幾項，加總剛好 100
    const rest = 100 - scaled.reduce((a, b) => a + b, 0);
    const order = vals.map((v, i) => [((v / sum) * 100) - scaled[i], i] as const).sort((a, b) => b[0] - a[0]);
    for (let n = 0; n < rest; n++) scaled[order[n % order.length][1]] += 1;
    const weights = Object.fromEntries(DIM_KEYS.map((k, i) => [k, scaled[i]])) as AffinityWeights;
    return { weights, why: str(o.why, 300) };
}
