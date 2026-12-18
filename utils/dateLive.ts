/**
 * 見面生成中的那一則（plans/date-performance.md 第 6 節）：模組層級的小倉庫，照角色存。
 *
 * - 放在模組裡、不放在 DateApp 的 state：見面畫面離開再回來（掛起、去私聊看一眼）還看得到寫到哪
 * - 串流的每一小段都先記著，**照畫面畫一次要多久決定多久交一次**（120ms～1s）：寫到後面字多、
 *   正則和卡片都要重跑，畫得慢就交得慢，不會一個字觸發一次重畫把手機卡住
 * - 寫完（finish）不清：正式那則落庫、換上去之前一直顯示，畫面才不會先空一下再跳出來；
 *   畫面看到列表裡已經有同一個種子（metadata.dateDisplaySeed）的那則，就不再畫生成中這份
 * - 沒開串流也會 begin：畫面照樣顯示「等回覆中 · 已等多久」，只是看不到字
 */

export type DateLiveKind = 'opening' | 'reply';

export interface DateLiveState {
    charId: string;
    kind: DateLiveKind;
    /** 這則回覆的亂數種子，寫完存進 metadata.dateDisplaySeed */
    seed: number;
    /** 這一輪要模型包 SAR 外殼：正文先不給看 */
    hide: boolean;
    /** 開了串流（沒開就只有「等回覆中」） */
    streaming: boolean;
    startedAt: number;
    /** 模型寫到目前的正文原文（含預設要的標籤、思維鏈） */
    text: string;
    /** 渠道另外給的原生思考 */
    reasoning: string;
    firstTextAt?: number;
    firstReasoningAt?: number;
    /** 寫完了，正在落庫 */
    doneAt?: number;
}

const MIN_INTERVAL = 120;
const MAX_INTERVAL = 1000;
/** 寫完之後最多留多久（正常情況落庫完就清了，這是保險） */
const DONE_TTL = 60_000;

const published = new Map<string, DateLiveState>();
const pending = new Map<string, DateLiveState>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
const lastEmitAt = new Map<string, number>();
const listeners = new Set<() => void>();
let interval = MIN_INTERVAL;

const notify = () => { for (const listener of Array.from(listeners)) listener(); };

const stopTimer = (charId: string) => {
    const timer = timers.get(charId);
    if (timer !== undefined) clearTimeout(timer);
    timers.delete(charId);
};

const publish = (charId: string) => {
    stopTimer(charId);
    const next = pending.get(charId);
    if (!next) return;
    pending.delete(charId);
    published.set(charId, next);
    lastEmitAt.set(charId, Date.now());
    notify();
};

export const subscribeDateLive = (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export const getDateLive = (charId: string | undefined | null): DateLiveState | null =>
    (charId ? published.get(charId) ?? null : null);

/** 開始一則：舊的（上一則沒清掉的）直接蓋掉 */
export function beginDateLive(input: { charId: string; kind: DateLiveKind; seed: number; hide?: boolean; streaming: boolean; now?: number }): DateLiveState {
    stopTimer(input.charId);
    pending.delete(input.charId);
    const state: DateLiveState = {
        charId: input.charId, kind: input.kind, seed: input.seed, hide: !!input.hide, streaming: input.streaming,
        startedAt: input.now ?? Date.now(), text: '', reasoning: '',
    };
    published.set(input.charId, state);
    lastEmitAt.set(input.charId, 0);
    notify();
    return state;
}

/** 串流來了一段：先記著，照節奏交出去 */
export function pushDateLive(charId: string, patch: { text?: string; reasoning?: string }, now = Date.now()): void {
    const base = pending.get(charId) ?? published.get(charId);
    if (!base || base.doneAt) return;
    const next: DateLiveState = { ...base };
    if (patch.text !== undefined) {
        next.text = patch.text;
        if (patch.text && next.firstTextAt === undefined) next.firstTextAt = now;
    }
    if (patch.reasoning !== undefined) {
        next.reasoning = patch.reasoning;
        if (patch.reasoning && next.firstReasoningAt === undefined) next.firstReasoningAt = now;
    }
    pending.set(charId, next);
    if (timers.has(charId)) return;
    const wait = Math.max(0, (lastEmitAt.get(charId) ?? 0) + interval - now);
    if (wait === 0) publish(charId);
    else timers.set(charId, setTimeout(() => publish(charId), wait));
}

/** 寫完了：最後一段馬上交出去，標成寫完（不清，等正式那則換上） */
export function finishDateLive(charId: string, final?: { text?: string; reasoning?: string }, now = Date.now()): void {
    const base = pending.get(charId) ?? published.get(charId);
    stopTimer(charId);
    pending.delete(charId);
    if (!base) return;
    published.set(charId, {
        ...base,
        ...(final?.text !== undefined ? { text: final.text } : {}),
        ...(final?.reasoning !== undefined ? { reasoning: final.reasoning } : {}),
        doneAt: now,
    });
    notify();
    const seed = base.seed;
    setTimeout(() => { if (published.get(charId)?.seed === seed) clearDateLive(charId); }, DONE_TTL);
}

/** 清掉（失敗、中止、正式那則已經換上） */
export function clearDateLive(charId: string, seed?: number): void {
    if (seed !== undefined && (published.get(charId) ?? pending.get(charId))?.seed !== seed) return;
    stopTimer(charId);
    pending.delete(charId);
    if (!published.delete(charId)) return;
    notify();
}

/** 正式那則換上去之後再清：留一下給畫面先畫好正式那則，不會空一格 */
export function settleDateLive(charId: string, seed?: number, delay = 80): void {
    setTimeout(() => clearDateLive(charId, seed), delay);
}

/** 畫面畫一次生成中那則花了多久（毫秒）：照它調交出去的節奏 */
export function reportDateLiveCost(ms: number): void {
    if (!Number.isFinite(ms) || ms < 0) return;
    const target = Math.min(MAX_INTERVAL, Math.max(MIN_INTERVAL, Math.round(ms * 4)));
    // 慢下來要快、快回去要慢，不會一下一下地抖
    interval = target > interval ? target : Math.round(interval * 0.8 + target * 0.2);
}

/** 測試用 */
export const dateLiveInterval = (): number => interval;
export function resetDateLiveForTest(): void {
    for (const charId of Array.from(timers.keys())) stopTimer(charId);
    published.clear();
    pending.clear();
    lastEmitAt.clear();
    interval = MIN_INTERVAL;
}
