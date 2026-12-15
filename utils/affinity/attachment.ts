/**
 * 依戀類型（plans/affinity-retreat.md）：角色卡的設定 → 實際用的值、回撤什麼時候觸發、回撤那幾筆事件長什麼樣子。
 * 純函式、零依賴（只引型別和 engine）。結算本身在 engine（settleFact 的波動與總閘、settleRetreat）。
 *
 * 難度管「多快」，依戀類型管「曲線長什麼樣子」：
 * - 安全型：什麼都不配（＝沒開）；
 * - 焦慮型：波動 1.5＋會想多（中性的事可能想歪、之後能澄清，第 2 批）；
 * - 恐懼迴避型：回撤開、相處自在 tiny、情感牽掛 +tiny。
 */
import type {
    AffinityAttachment, AffinityDimKey, AffinityEvent, AffinityLevel, AffinityRetreatForm, AffinitySnapshot, CharacterAffinitySettings,
} from '../../types';
import {
    RETREAT_COOLDOWN, RETREAT_MAX_ROUNDS, RULES_VERSION, STAGE_NAMES, VOLATILITY_MAX, VOLATILITY_MIN, retreatEaseAmount, retreatFormOf,
} from './engine';

export const ATTACHMENTS: AffinityAttachment[] = ['secure', 'anxious', 'fearful'];
export const ATTACHMENT_LABEL: Record<AffinityAttachment, string> = { secure: '安全型', anxious: '焦慮型', fearful: '恐懼迴避型' };
export const ATTACHMENT_HINT: Record<AffinityAttachment, string> = {
    secure: '平穩地往上走，不另外加起伏（跟沒選一樣）',
    anxious: '容易被哄開心、也容易炸：漲得快，掉得也快；中性的小事也可能想多',
    fearful: '越靠近越想逃：關係往前走、被看穿的時候會自己退半步，給他空間才會回來',
};
export const RETREAT_FORM_LABEL: Record<AffinityRetreatForm, string> = { cold: '冷下來', excuse: '找理由退', named: '說得出口' };

export interface ResolvedRetreat {
    onStageUp: boolean;
    onDeep: boolean;
    thresholds: number[];
    ease: 'tiny' | 'clear';
    care: boolean;
    why: string;
}

export interface ResolvedAttachment {
    /** 選了哪一型；沒選＝null */
    type: AffinityAttachment | null;
    /** 1＝不放大 */
    volatility: number;
    /** 沒開回撤＝null */
    retreat: ResolvedRetreat | null;
    /** 會想多：中性的事可能想歪（評估段才教 misread） */
    misread: boolean;
}

export function cleanVolatility(v: unknown, fallback = 1): number {
    const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback;
    return Math.round(Math.max(VOLATILITY_MIN, Math.min(VOLATILITY_MAX, n)) * 10) / 10;
}

export function cleanThresholds(v: unknown): number[] {
    if (!Array.isArray(v)) return [];
    const out = v.map(Number).filter(n => Number.isFinite(n) && n >= 1 && n <= 100).map(n => Math.round(n));
    return [...new Set(out)].sort((a, b) => a - b).slice(0, 5);
}

/** 角色卡上的設定 → 實際用的值（類型是預設，進階的每一格設了就以設的為準） */
export function resolveAttachment(s?: CharacterAffinitySettings | null): ResolvedAttachment {
    const type = s?.attachment && ATTACHMENTS.includes(s.attachment) ? s.attachment : null;
    const volatility = cleanVolatility(s?.volatility, type === 'anxious' ? 1.5 : 1);
    const r = s?.retreat;
    const on = r?.enabled ?? type === 'fearful';
    const retreat: ResolvedRetreat | null = on ? {
        onStageUp: r?.onStageUp ?? true,
        onDeep: r?.onDeep ?? true,
        thresholds: cleanThresholds(r?.thresholds),
        ease: r?.ease === 'clear' ? 'clear' : 'tiny',
        care: r?.care ?? type === 'fearful',
        why: (r?.why || '').trim().slice(0, 60),
    } : null;
    const misread = s?.misread ?? type === 'anxious';
    return { type, volatility, retreat, misread };
}

/** 這個角色有沒有開任何依戀的東西（畫面「進階」要不要預設展開、Sore 說明用） */
export const attachmentActive = (a: ResolvedAttachment) => a.volatility !== 1 || !!a.retreat || a.misread;

/** 新事件要記的規則 */
export function rulesFor(a: Pick<ResolvedAttachment, 'volatility'>): NonNullable<AffinityEvent['rules']> {
    return { v: RULES_VERSION, ...(a.volatility !== 1 ? { vol: a.volatility } : {}) };
}

// ─── 觸發（plans/affinity-retreat.md 5.1） ───

export interface RetreatHit {
    key: string;
    /** 同一次一起命中、也算用掉的 */
    alsoKeys: string[];
    /** 觸發它的那筆事件 */
    relates: string;
    trigger: 'stage' | 'deep' | 'th';
    deepTag?: 'understood' | 'vulnerable';
    stage: number;
}

const DEEP_LEVELS = new Set<AffinityLevel>(['clear', 'shift', 'major']);
/** 這一批裡會觸發的事件：不算回撤自己那幾筆、撤回的、撐不起來的 */
const liveFacts = (batch: AffinityEvent[]) => batch.filter(e => e.kind === 'fact' && !e.deletedAt && !e.voided && !(e.retreat && e.retreat.kind !== 'press'));

/**
 * 一次評估落地之後，要不要退。before／after 是這一批落地前後的狀態，batch 是這一批結算過的事件，
 * rounds 是這條線現在結算到第幾輪。正在退、冷卻中、key 都用過：回 null（冷卻中碰到的就不退，不補退）。
 */
export function detectRetreat(cfg: ResolvedRetreat | null, before: AffinitySnapshot, after: AffinitySnapshot, batch: AffinityEvent[], rounds: number): RetreatHit | null {
    if (!cfg || after.retreat) return null;
    if ((after.retreatCooldownUntil ?? 0) > rounds) return null;
    const used = new Set(after.retreatUsed || []);
    const live = liveFacts(batch);
    const hits: Array<Omit<RetreatHit, 'alsoKeys' | 'stage'>> = [];
    if (cfg.onStageUp) {
        for (const e of live) if (e.stageTo) hits.push({ key: `stage:${e.stageTo}`, relates: e.id, trigger: 'stage' });
    }
    if (cfg.onDeep) {
        const e = live.find(x => (x.tag === 'understood' || x.tag === 'vulnerable') && x.applied?.some(d => d.dir > 0 && DEEP_LEVELS.has(d.level)));
        if (e) hits.push({ key: `deep:${after.stage}`, relates: e.id, trigger: 'deep', deepTag: e.tag as 'understood' | 'vulnerable' });
    }
    for (const v of cfg.thresholds) {
        if (!(before.actual < v && after.actual >= v)) continue;
        const e = live.find(x => (x.before?.actual ?? Infinity) < v && (x.after?.actual ?? -Infinity) >= v) || live[live.length - 1];
        if (e) hits.push({ key: `th:${v}`, relates: e.id, trigger: 'th' });
    }
    const fresh = hits.filter(h => !used.has(h.key));
    if (!fresh.length) return null;
    const first = fresh[0];
    const alsoKeys = [...new Set(fresh.slice(1).map(h => h.key))].filter(k => k !== first.key);
    return { ...first, alsoKeys, stage: after.stage };
}

/** 這次為什麼退（給事件、提示詞、紀錄頁；不帶名字） */
export function retreatReason(hit: Pick<RetreatHit, 'trigger' | 'deepTag' | 'stage' | 'key'>): string {
    if (hit.trigger === 'stage') {
        const n = Number(hit.key.split(':')[1]) || hit.stage;
        return `關係往前走了一步（${STAGE_NAMES[n] || '下一個階段'}）之後，察覺自己放了太多防備`;
    }
    if (hit.trigger === 'deep') {
        return hit.deepTag === 'vulnerable' ? '對方把心裡的事交過來之後，察覺兩個人靠得太近了' : '被說中心事之後，覺得自己被看得太清楚';
    }
    return '察覺自己越來越在意對方，心裡的警鈴響了';
}

export interface RetreatEventBase {
    id: string;
    recordId: string;
    at: number;
    /** 這條線結算到第幾輪（AffinityRecord.rounds，落地這一輪之後的） */
    round: number;
}

/** 開始退的那筆（同一次落地裡立刻追加，不另外叫模型） */
export function retreatStartEvent(hit: RetreatHit, cfg: ResolvedRetreat, base: RetreatEventBase): AffinityEvent {
    const form = retreatFormOf(hit.stage);
    const reason = retreatReason(hit);
    const easeAmt = retreatEaseAmount(form, cfg.ease);
    const dims: Array<{ key: AffinityDimKey; level: AffinityLevel; dir: 1 | -1; amount: number; why: string }> = [
        { key: 'ease', level: easeAmt <= 3 ? 'tiny' : 'clear', dir: -1, amount: easeAmt, why: '警鈴響了，想拉開一點距離' },
    ];
    if (cfg.care) dims.push({ key: 'care', level: 'tiny', dir: 1, amount: 1, why: '退開的同時，心裡還是掛著' });
    return {
        id: base.id, recordId: base.recordId, at: base.at, kind: 'fact', scene: 'retreat',
        fact: `${reason}，想拉開一點距離`, relates: hit.relates,
        input: { dims }, rules: { v: RULES_VERSION },
        retreat: {
            kind: 'start', key: hit.key, ...(hit.alsoKeys.length ? { alsoKeys: hit.alsoKeys } : {}),
            form, reason, ...(cfg.why ? { why: cfg.why } : {}), startRound: base.round,
        },
    };
}

/** 結束退：回暖（對方給了空間）或自己平復（退太久了）。沒在退回 null */
export function retreatEndEvent(kind: 'warm' | 'calm', state: AffinitySnapshot, base: RetreatEventBase): AffinityEvent | null {
    const rt = state.retreat;
    if (!rt) return null;
    return {
        id: base.id, recordId: base.recordId, at: base.at, kind: 'fact', scene: 'retreat',
        fact: kind === 'warm' ? '對方給了空間、沒有逼問，慢慢鬆下來了' : '一個人待了一陣子，自己平復下來了',
        relates: rt.eventId, input: { dims: [] }, rules: { v: RULES_VERSION },
        retreat: { kind, until: base.round + RETREAT_COOLDOWN },
    };
}

/** 退太久了（超過那個退法的最多輪數），該自己平復 */
export function retreatOverdue(state: AffinitySnapshot | undefined, rounds: number): boolean {
    const rt = state?.retreat;
    return !!rt && rounds - rt.startRound >= RETREAT_MAX_ROUNDS[rt.form];
}

/** 紀錄頁：這筆回撤怎麼標 */
export function retreatEventLabel(ev: Pick<AffinityEvent, 'retreat' | 'voided'>): string {
    const r = ev.retreat;
    if (!r) return '';
    if (ev.voided) return '（沒成立：觸發它的那件事不在了）';
    if (r.kind === 'start') return `（TA 自己的心防・${RETREAT_FORM_LABEL[r.form || 'cold']}）`;
    if (r.kind === 'warm') return '（回暖）';
    if (r.kind === 'calm') return '（自己平復）';
    return '（被逼得退更遠）';
}
