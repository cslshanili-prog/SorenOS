/**
 * 見面生成中那則的預設正則，交給背景執行緒跑（2026-12-19，plans/date-performance.md 第 7 節）。
 *
 * 套了大型預設的人，生成中每畫一次就要把整段寫到一半的原文跑一遍存檔正則、再跑一遍顯示正則；
 * 正則一重，主執行緒每秒被佔掉大半，畫面就是「卡幾秒、再一次全部跳出來」。這裡把兩段正則搬到 Worker：
 * - 設定（這份預設的正則、巨集環境）變了才送一次，之後每次只送字
 * - 同一時間只有一個在算；算的時候又來了新的字，等這次算完只算最新那份（中間的直接跳過）
 * - 一次算超過 hangMs 當成卡死：把 Worker 收掉、下次再開新的；連著卡兩次就不再試，畫面停在上一次算好的
 * - 開不了 Worker（舊瀏覽器、測試環境）就在主執行緒照原本那樣算
 *
 * 跟寫完那則用同一份 applyRegexScripts（utils/meetingPreset/regex.ts），結果一字不差。
 */

import type { MacroEnv } from './meetingPreset/macros';
import { applyRegexScripts, REGEX_PLACEMENT } from './meetingPreset/regex';
import type { MeetingRegexScript } from './meetingPreset/types';

export type LiveRegexStage = 'store' | 'display';

/** 主執行緒 → Worker */
export type LiveRegexRequest =
    | { type: 'config'; configId: number; scripts: MeetingRegexScript[]; env: MacroEnv }
    | { type: 'run'; id: number; configId: number; text: string; stage: LiveRegexStage; depth?: number; seed?: number };

/** Worker → 主執行緒 */
export type LiveRegexReply =
    | { id: number; text: string; ms: number }
    | { id: number; error: string };

/** Worker 裡那半：收設定、跑正則。Worker 入口（utils/dateLiveRegexWorker.ts）只接線，測試直接用這個 */
export function createLiveRegexCore(post: (reply: LiveRegexReply) => void) {
    let configId = -1;
    let scripts: MeetingRegexScript[] = [];
    let env: MacroEnv | undefined;
    return (message: LiveRegexRequest) => {
        if (message.type === 'config') {
            configId = message.configId;
            scripts = message.scripts || [];
            env = message.env;
            return;
        }
        if (message.configId !== configId) {
            post({ id: message.id, error: 'config-mismatch' });
            return;
        }
        const started = Date.now();
        try {
            const text = runLiveRegex(message.text, scripts, env, message.stage, message.depth, message.seed);
            post({ id: message.id, text, ms: Date.now() - started });
        } catch (err: any) {
            post({ id: message.id, error: String(err?.message || err) });
        }
    };
}

/** 跑一段：存檔正則（寫完存檔那條路）或顯示正則（列表顯示那條路），種子照這則的 */
export function runLiveRegex(
    text: string,
    scripts: readonly MeetingRegexScript[],
    env: MacroEnv | undefined,
    stage: LiveRegexStage,
    depth?: number,
    seed?: number,
): string {
    if (!scripts.length || !text) return text;
    const withSeed = env ? (seed === undefined ? env : { ...env, randomSeed: seed }) : undefined;
    return applyRegexScripts(text, scripts as MeetingRegexScript[], {
        placement: REGEX_PLACEMENT.aiOutput,
        stage,
        ...(stage === 'display' && depth !== undefined ? { depth } : {}),
        env: withSeed,
    });
}

/** 環境裡能傳過去的部分（亂數函式傳不過去，種子會另外帶） */
export const cloneableEnv = (env: MacroEnv): MacroEnv => {
    const { rng: _rng, ...rest } = env;
    return rest;
};

export interface WorkerLike {
    postMessage(message: LiveRegexRequest): void;
    terminate(): void;
    onmessage: ((event: { data: LiveRegexReply }) => void) | null;
    onerror: ((event: unknown) => void) | null;
}

export interface LiveRegexRunner {
    /** 換了預設或名字：下一次 run 之前送給 Worker */
    configure(scripts: readonly MeetingRegexScript[] | null | undefined, env: MacroEnv): void;
    /** 跑一段；Worker 卡死、壞掉、被收掉時 reject */
    run(text: string, stage: LiveRegexStage, opts?: { depth?: number; seed?: number }): Promise<string>;
    /** 連著卡死好幾次、不再試了 */
    readonly gaveUp: boolean;
    /** 這次是不是在背景執行緒跑的（給測試、量測看） */
    readonly offThread: boolean;
    dispose(): void;
}

export interface LiveRegexRunnerOptions {
    /** 開一個 Worker；回 null 或丟錯就在主執行緒算 */
    makeWorker?: () => WorkerLike | null;
    /** 一次算超過這麼久算卡死 */
    hangMs?: number;
    /** 連著卡死幾次就不再試 */
    maxHangs?: number;
    setTimer?: (fn: () => void, ms: number) => unknown;
    clearTimer?: (handle: unknown) => void;
}

export function createLiveRegexRunner(options: LiveRegexRunnerOptions = {}): LiveRegexRunner {
    const hangMs = options.hangMs ?? 8000;
    const maxHangs = options.maxHangs ?? 2;
    const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
    const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as any));
    let scripts: MeetingRegexScript[] = [];
    let env: MacroEnv | undefined;
    let configId = 0;
    let sentConfig = -1;
    let worker: WorkerLike | null = null;
    let workerBroken = !options.makeWorker;
    let hangs = 0;
    let gaveUp = false;
    let nextId = 1;
    const pending = new Map<number, { resolve: (text: string) => void; reject: (err: Error) => void; timer: unknown }>();

    const failAll = (reason: string) => {
        for (const [id, job] of pending) {
            clearTimer(job.timer);
            job.reject(new Error(reason));
            pending.delete(id);
        }
    };
    const dropWorker = () => {
        try { worker?.terminate(); } catch { /* 已經沒了 */ }
        worker = null;
        sentConfig = -1;
    };
    const ensureWorker = (): WorkerLike | null => {
        if (worker || workerBroken) return worker;
        try {
            worker = options.makeWorker!() ?? null;
        } catch {
            worker = null;
        }
        if (!worker) { workerBroken = true; return null; }
        worker.onmessage = (event) => {
            const reply = event.data;
            const job = pending.get(reply.id);
            if (!job) return;
            pending.delete(reply.id);
            clearTimer(job.timer);
            if ('error' in reply) job.reject(new Error(reply.error));
            else { hangs = 0; job.resolve(reply.text); }
        };
        worker.onerror = () => {
            // 模組載不起來（打包壞了、CSP）：之後都在主執行緒算
            workerBroken = true;
            dropWorker();
            failAll('worker-error');
        };
        return worker;
    };

    return {
        configure(nextScripts, nextEnv) {
            scripts = [...(nextScripts || [])];
            env = cloneableEnv(nextEnv);
            configId += 1;
        },
        run(text, stage, opts = {}) {
            if (!scripts.length || !text) return Promise.resolve(text);
            if (gaveUp) return Promise.reject(new Error('gave-up'));
            const w = ensureWorker();
            if (!w) {
                try {
                    return Promise.resolve(runLiveRegex(text, scripts, env, stage, opts.depth, opts.seed));
                } catch (err) {
                    return Promise.reject(err);
                }
            }
            if (sentConfig !== configId) {
                w.postMessage({ type: 'config', configId, scripts, env: env! });
                sentConfig = configId;
            }
            const id = nextId++;
            return new Promise<string>((resolve, reject) => {
                const timer = setTimer(() => {
                    if (!pending.has(id)) return;
                    hangs += 1;
                    if (hangs >= maxHangs) gaveUp = true;
                    dropWorker();
                    failAll('hang');
                }, hangMs);
                pending.set(id, { resolve, reject, timer });
                w.postMessage({ type: 'run', id, configId, text, stage, depth: opts.depth, seed: opts.seed });
            });
        },
        get gaveUp() { return gaveUp; },
        get offThread() { return !!worker && !workerBroken; },
        dispose() {
            failAll('disposed');
            dropWorker();
        },
    };
}
