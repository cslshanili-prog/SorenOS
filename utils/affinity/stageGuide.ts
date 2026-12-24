/**
 * 好感度「說明」分頁的資料（2026-12-23，網友問「共同經歷階段怎麼升」）。純函式。
 *
 * 八個階段、每一階的條件和上限、這條線走到哪、每一階是靠哪件事走到的；還有升階、上限、
 * 漲得慢的那幾條規則用到的數字。數字一律讀 engine.ts 的常數，規則改了說明跟著變，
 * 不在畫面上另外寫一份。
 */
import type { AffinityDifficulty, AffinityStageMark } from '../../types';
import {
    APOLOGY_BUDGET, APOLOGY_WINDOW_DAYS, CAPPED_DAILY, CAPPED_TAGS, DAY_GATE, DIFFICULTIES, DIFFICULTY_LABEL, GATED_DIFFICULTIES, NEG_CAP, REPAIR_RATIO,
    REPEAT_FACTOR, STAGE_CAPS, STAGE_EVIDENCE, STAGE_MARK, STAGE_NAMES, STAGE_RULES, STEP_CAP, TURN_GATE, TURN_GATE_SCENE_FACTOR,
    affinityTagLabel,
} from './engine';

export type StageGuideStatus = 'passed' | 'current' | 'next' | 'later';

export interface StageGuideRow {
    stage: number;
    mark: string;
    name: string;
    /** 這一階成立的條件（跟評估、建檔的提示詞同一句） */
    rule: string;
    /** 怎樣算、怎樣不算（跟評估、建檔的提示詞同一份；①只有 yes、沒有 no） */
    evidence: { yes: string; no: string };
    /** 這條線的難度下，這一階的好感上限 */
    cap: number;
    /** 四種難度各自的上限 */
    caps: Record<AffinityDifficulty, number>;
    /** 還沒建檔時一律 later */
    status: StageGuideStatus;
    /** 走到這一階的那件事（最近一次）；建檔時就越過的那幾階沒有 */
    reached?: { at: number; fact: string; start: boolean };
}

export const STAGE_COUNT = STAGE_NAMES.length - 1;

/**
 * 八個階段的列。stage 沒給＝還沒建檔（只列條件和上限）。
 * stageLog 的第一筆是建檔的起點（沒有 eventId），之後每升一階、手動改一次各一筆。
 */
export function stageGuideRows(input: { stage?: number; difficulty: AffinityDifficulty; stageLog?: AffinityStageMark[] }): StageGuideRow[] {
    const cur = typeof input.stage === 'number' ? Math.max(1, Math.min(STAGE_COUNT, Math.round(input.stage))) : 0;
    const log = input.stageLog || [];
    const rows: StageGuideRow[] = [];
    for (let n = 1; n <= STAGE_COUNT; n++) {
        const status: StageGuideStatus = !cur ? 'later' : n < cur ? 'passed' : n === cur ? 'current' : n === cur + 1 ? 'next' : 'later';
        let reached: StageGuideRow['reached'];
        if (cur && n <= cur) {
            for (let i = log.length - 1; i >= 0; i--) {
                const m = log[i];
                if (m.stage !== n) continue;
                reached = { at: m.at, fact: (m.fact || '').trim(), start: i === 0 && !m.eventId };
                break;
            }
        }
        rows.push({
            stage: n, mark: STAGE_MARK[n], name: STAGE_NAMES[n], rule: STAGE_RULES[n], evidence: { ...STAGE_EVIDENCE[n] },
            cap: STAGE_CAPS[n][input.difficulty], caps: { ...STAGE_CAPS[n] },
            status, ...(reached ? { reached } : {}),
        });
    }
    return rows;
}

/** 下一階（已經最高階＝null） */
export function nextStageRow(rows: StageGuideRow[]): StageGuideRow | null {
    return rows.find(r => r.status === 'next') || null;
}

/** 看法（六個面向加起來）已經超過這一階的上限，好感停在上限 */
export function cappedByStage(state: { stage: number; actual: number; weighted: number; difficulty: AffinityDifficulty }): number | null {
    const s = Math.max(1, Math.min(STAGE_COUNT, Math.round(state.stage)));
    const cap = STAGE_CAPS[s][state.difficulty];
    return state.weighted > cap + 0.05 && state.actual >= cap - 0.05 ? cap : null;
}

const fmt = (n: number) => String(Math.round(n * 100) / 100);
const timesText = (f: number) => (f <= 0 ? '不算' : f >= 1 ? '照算' : Number.isInteger(Math.round(f * 1000) / 100) ? `只算 ${Math.round(f * 10)} 成` : `只算 ${Math.round(f * 100)}%`);

/** 一件事最多加多少：「更容易 5、一般 3、更困難 1.5、地獄難 0.8」 */
export function stepCapText(): string {
    return DIFFICULTIES.map(d => `${DIFFICULTY_LABEL[d]} ${fmt(STEP_CAP[d])}`).join('、');
}

/** 同一類的事 24 小時內再來一次：「第 2 次只算 5 成、第 3 次只算 2 成、第 4 次起不算」 */
export function repeatText(): string {
    const parts: string[] = [];
    for (let i = 1; i < REPEAT_FACTOR.length; i++) {
        const last = i === REPEAT_FACTOR.length - 1;
        parts.push(`第 ${i + 1} 次${last ? '起' : ''}${timesText(REPEAT_FACTOR[i])}`);
    }
    return parts.join('、');
}

/** 一天合計有上限的那幾類：「禮物、讚美、討好」 */
export function cappedTagsText(): string {
    return [...CAPPED_TAGS].map(t => affinityTagLabel(t) || t).join('、');
}

/** 總閘（只有更困難、地獄難）：一輪、電話與見面整場、24 小時各最多加多少，照這條線的難度算好 */
export function gateText(difficulty: AffinityDifficulty): { gated: boolean; who: string; turn: string; scene: string; day: string } {
    const who = DIFFICULTIES.filter(d => GATED_DIFFICULTIES.has(d)).map(d => DIFFICULTY_LABEL[d]).join('、');
    const step = STEP_CAP[difficulty];
    const sceneFactor = Math.max(...Object.values(TURN_GATE_SCENE_FACTOR).map(v => v || 1), 1);
    return {
        gated: GATED_DIFFICULTIES.has(difficulty),
        who,
        turn: fmt(step * TURN_GATE),
        scene: fmt(step * TURN_GATE * sceneFactor),
        day: fmt(step * DAY_GATE),
    };
}

export const GUIDE_NUMBERS = {
    negCap: NEG_CAP,
    cappedDaily: CAPPED_DAILY,
    repairPercent: Math.round(REPAIR_RATIO * 100),
    apologyDays: APOLOGY_WINDOW_DAYS,
    apologyBudget: APOLOGY_BUDGET,
} as const;
