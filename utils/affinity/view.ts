/**
 * 好感度畫面用的文字（頭像卡「關係」分頁、全螢幕紀錄頁、角色頁「關係」分頁共用）。純函式。
 */
import type { AffinityEvent, AffinityIndicators, AffinityRecord, AffinitySnapshot } from '../../types';
import { DIFFICULTY_LABEL, DIM_LABEL, STAGE_MARK, STAGE_NAMES, stageCap, validWeights, GENERAL_WEIGHTS, DIM_KEYS, affinityTagLabel } from './engine';

export const INDICATOR_KEYS: Array<keyof AffinityIndicators> = ['attraction', 'desire', 'curiosity', 'romance'];
export const INDICATOR_LABEL: Record<keyof AffinityIndicators, string> = {
    attraction: '吸引力', desire: '性慾', curiosity: '好奇心', romance: '戀愛意願',
};

export const SCENE_LABEL: Record<AffinityEvent['scene'], string> = {
    chat: '私聊', date: '見面', call: '電話', group: '群聊', story: '劇情', pair: '角色私聊', summary: '每日總結', manual: '手動調整',
    retreat: 'TA 自己的心防',
};

export const BUILD_HOW_LABEL: Record<NonNullable<AffinityRecord['start']>['how'], string> = {
    estimate: '自動估的', manual: '自己設的', fresh: '第一印象',
};

export const signed = (n: number, digits = 1): string => {
    const r = Math.round(n * 10 ** digits) / 10 ** digits;
    return r > 0 ? `+${r}` : `${r}`;
};

export const stageLabel = (stage: number): string => `${STAGE_MARK[stage] || ''} ${STAGE_NAMES[stage] || ''}`.trim();

/** 「② 首次相處 · 上限 20」 */
export function stageChipText(state: Pick<AffinitySnapshot, 'stage' | 'difficulty'>): string {
    return `${stageLabel(state.stage)} · 上限 ${stageCap(state.stage, state.difficulty)}`;
}

export function weightsLabel(state: Pick<AffinitySnapshot, 'weights'>): string {
    const w = state.weights;
    if (!validWeights(w)) return '通用權重';
    return DIM_KEYS.every(k => w[k] === GENERAL_WEIGHTS[k]) ? '通用權重' : '專屬權重';
}

export const difficultyText = (state: Pick<AffinitySnapshot, 'difficulty'>) => DIFFICULTY_LABEL[state.difficulty];

/** 被擋住的是哪一條 */
export function limitedText(ev: Pick<AffinityEvent, 'limitedBy' | 'before'>): string {
    if (!ev.limitedBy) return '';
    if (ev.limitedBy === 'negCap') return '單次負向上限';
    if (ev.limitedBy === 'room') return '已到這一階的上限';
    if (ev.limitedBy === 'turnCap') return '一輪最多漲多少（總閘）';
    if (ev.limitedBy === 'dayCap') return '一天最多漲多少（總閘）';
    if (ev.limitedBy === 'misreadDay') return '一天最多想多一次（這次不扣）';
    return ev.before ? `${DIFFICULTY_LABEL[ev.before.difficulty]}單次上限` : '單次上限';
}

/** 「信任 +5、相處自在 -8」（防刷後真的動到的量；amount 是大小，方向看 dir） */
export function dimChangesText(ev: Pick<AffinityEvent, 'applied'>): string {
    return (ev.applied || []).filter(a => a.amount).map(a => `${DIM_LABEL[a.key]} ${signed(a.dir < 0 ? -a.amount : a.amount)}`).join('、');
}

/** 手動調整寫了什麼 */
export function manualText(ev: Pick<AffinityEvent, 'set'>): string {
    const s = ev.set;
    if (!s) return '';
    const parts: string[] = [];
    if (typeof s.stage === 'number') parts.push(`階段改成${stageLabel(s.stage)}`);
    if (s.difficulty) parts.push(`難度改成${DIFFICULTY_LABEL[s.difficulty]}`);
    if (s.weights) parts.push('換了權重');
    if (s.dims) {
        const d = Object.entries(s.dims).map(([k, v]) => `${DIM_LABEL[k as keyof typeof DIM_LABEL]} ${v === null ? '未判定' : signed(v as number, 0)}`);
        if (d.length) parts.push(`六維：${d.join('、')}`);
    }
    return parts.join('；');
}

/** 一筆事件的標題（事實、或手動調整那句理由、或只更新了指標） */
export function eventTitle(ev: AffinityEvent): string {
    if (ev.legacy) return ev.fact || '（舊的紀錄）';
    if (ev.kind === 'fact') return ev.fact || '（沒寫事實）';
    if (ev.kind === 'manual') return ev.set?.reason || '手動調整';
    return ev.conduct ? '更新了關係分寸' : '更新了此刻的感覺';
}

export const tagLabel = (tag?: string) => affinityTagLabel(tag);

/** 從羈絆「親近與信任」搬過來的那筆：原本動了多少（只留著看，第 3 批） */
export function legacyText(ev: Pick<AffinityEvent, 'legacy'>): string {
    const l = ev.legacy;
    if (!l) return '';
    const d = [l.delta.closeness ? `親近 ${signed(l.delta.closeness, 0)}` : '', l.delta.trust ? `信任 ${signed(l.delta.trust, 0)}` : ''].filter(Boolean).join('、');
    return `舊的親近與信任紀錄（不另計）${d ? `：${d}` : ''}`;
}

/**
 * 起點以前的事件（重估以前記的、從羈絆搬過來的舊紀錄）：重放不算它們，只留著看（2026-12-26）。
 * 沒有起點＝都不算起點以前。
 */
export const isBeforeStart = (record: Pick<AffinityRecord, 'start'> | null | undefined, ev: Pick<AffinityEvent, 'at'>) =>
    !!record?.start && ev.at <= record.start.at;

/** 只更新了此刻的感覺或分寸、沒動分數的那種（紀錄頁預設收起來） */
export const isQuietEvent = (ev: Pick<AffinityEvent, 'kind'>) => ev.kind === 'state';

/** 畫面上列的事件：沒撤回的、照時間新到舊 */
export const visibleEvents = (events: AffinityEvent[]) =>
    [...events].filter(e => !e.deletedAt).sort((a, b) => b.at - a.at || (b.id < a.id ? -1 : 1));

/** 實際好感那個大字底下要不要另外寫「看法」（兩個不一樣時才寫） */
export const showWeighted = (state: Pick<AffinitySnapshot, 'actual' | 'weighted'>) => Math.abs(state.actual - Math.round(state.weighted * 10) / 10) >= 0.1;

/**
 * 好感大字旁邊那句（2026-12-26，網友回報好感 +50 高過上限 35 時還寫「先停在上限」）：
 * 高過這一階的上限（換了更難的難度、角色卡寫明的分數）→ 先留著、不再往上加；
 * 真的頂到上限、看法更高 → 先停在上限；看法和好感不一樣的其他情況 → 好感跟著發生的事走；都沒有回空字串。
 */
export function weightedNote(state: Pick<AffinitySnapshot, 'actual' | 'weighted' | 'stage' | 'difficulty'>): string {
    const cap = stageCap(state.stage, state.difficulty);
    if (state.actual > cap + 0.05) return `比這一階的上限 ${cap} 高，先留著，暫停往上加`;
    if (!showWeighted(state)) return '';
    if (Math.abs(state.actual - cap) < 0.05 && state.weighted > state.actual) return '經歷還不夠，先停在上限';
    return '好感跟著發生的事慢慢動，不直接等於看法';
}

/** 手動調整把好感壓到新上限時，紀錄上那句（撤回那筆就回來） */
export function capCutText(ev: Pick<AffinityEvent, 'kind' | 'change' | 'after'>): string {
    if (ev.kind !== 'manual' || !ev.after || typeof ev.change !== 'number' || ev.change >= 0) return '';
    return `上限變低了，好感降到 ${signed(ev.after.actual)}（撤回這筆就回來）`;
}
