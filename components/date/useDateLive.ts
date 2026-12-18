import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { getDateLive, reportDateLiveCost, subscribeDateLive, type DateLiveKind, type DateLiveState } from '../../utils/dateLive';
import { liveReplyClosed, liveReplyStripped } from '../../utils/dateLiveView';
import { displayPartsAfterRegex, type AiDisplayPart } from '../../utils/dateDisplayParts';
import { cloneableEnv, createLiveRegexRunner, type LiveRegexRunner, type WorkerLike } from '../../utils/dateLiveRegex';
import type { MacroEnv } from '../../utils/meetingPreset/macros';
import type { MeetingRegexScript } from '../../utils/meetingPreset/types';

/** 這個角色生成中的那一則（utils/dateLive.ts）；只要某一種（開場／回覆） */
export function useDateLiveState(charId: string | undefined, kind: DateLiveKind): DateLiveState | null {
    const live = useSyncExternalStore(subscribeDateLive, () => getDateLive(charId));
    return live && live.kind === kind ? live : null;
}

/**
 * 只看「有沒有生成中那一則」（有就回它的種子）：字每長一段不會叫用的元件重畫。
 * 見面畫面本身很大，跟著每一段字整個重畫會卡；字交給 DateLiveSlot 自己畫。
 */
export function useDateLiveSeed(charId: string | undefined, kind: DateLiveKind): number | null {
    return useSyncExternalStore(subscribeDateLive, () => {
        const live = getDateLive(charId);
        return live && live.kind === kind ? live.seed : null;
    });
}

export interface LiveDisplayOptions<O> {
    /** 這場用的預設的正則；內建規則是 null */
    regex?: MeetingRegexScript[] | null;
    /** 巨集環境（不含種子，這裡補上這則的種子） */
    env: MacroEnv;
    /** 剝掉觀測塊（見面內建規則才有卡片）；不給就不剝 */
    splitObserve?: (text: string) => { observation: O; rest: string };
    /** 重算的依據（換預設、換觀測設定時要重算） */
    deps?: unknown[];
}

/** 開一個跑正則的 Worker；開不了回 null（照舊在主執行緒算） */
const makeLiveRegexWorker = (): WorkerLike | null => {
    if (typeof Worker === 'undefined') return null;
    return new Worker(new URL('../../utils/dateLiveRegexWorker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
};

/** 每份設定（預設的正則、巨集環境、觀測設定）一個號碼：算過了沒照它和字一起認 */
let nextConfigId = 1;

const liveKey = (live: DateLiveState) => `${live.seed}|${live.startedAt}|${live.hide ? 1 : 0}|${live.doneAt ? 1 : 0}|${live.text}`;

/**
 * 生成中那一則照寫完的樣子算段落（plans/date-performance.md 第 6、7 節）：補結尾、存檔正則、觀測塊、顯示正則、切卡片。
 *
 * 兩段正則交給背景執行緒（utils/dateLiveRegex.ts），主執行緒只做便宜的那幾步：
 * 同一時間只算一份，算的時候字又長了，算完只接著算最新那份。主執行緒花多久回報給 utils/dateLive.ts 調節奏。
 * 回傳的 live 是現在這一份（標籤列的字數、等了多久照它），parts 是最近算好的那份。
 */
export function useDateLiveDisplay<O = undefined>(live: DateLiveState | null, options: LiveDisplayOptions<O>): {
    live: DateLiveState | null;
    observation?: O;
    parts: AiDisplayPart[] | null;
} {
    // Worker 在掛上時才開、拿下時收掉（React 開發模式的 StrictMode 會掛上→拿下→再掛上一次，所以掛上時要能重開）
    const runnerRef = useRef<LiveRegexRunner | null>(null);
    const aliveRef = useRef(false);
    const configuredRef = useRef<number | null>(null);
    const doneRef = useRef<string>('');
    const [mountTick, setMountTick] = useState(0);
    useEffect(() => {
        aliveRef.current = true;
        if (!runnerRef.current) runnerRef.current = createLiveRegexRunner({ makeWorker: makeLiveRegexWorker });
        configuredRef.current = null;
        doneRef.current = '';
        setMountTick(n => n + 1);
        return () => {
            aliveRef.current = false;
            runnerRef.current?.dispose();
            runnerRef.current = null;
            configuredRef.current = null;
        };
    }, []);

    const envKey = JSON.stringify(cloneableEnv(options.env));
    // 換預設、換名字、換觀測設定：重新設定、重新算
    const config = useMemo(
        () => ({ regex: options.regex, env: options.env, id: nextConfigId++ }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [options.regex, envKey, ...(options.deps || [])],
    );
    // 觀測塊的剝法每次重畫是新的函式：用最新那份，不算設定變了
    const splitRef = useRef(options.splitObserve);
    splitRef.current = options.splitObserve;

    const [result, setResult] = useState<{ forSeed: number; forStarted: number; observation?: O; parts: AiDisplayPart[] | null } | null>(null);
    const latestRef = useRef({ live, config });
    latestRef.current = { live, config };
    const busyRef = useRef(false);

    useEffect(() => {
        const pump = async () => {
            if (busyRef.current) return;
            busyRef.current = true;
            let failedKey = '';
            let failures = 0;
            try {
                for (;;) {
                    if (!aliveRef.current) return;
                    const { live: target, config: cfg } = latestRef.current;
                    const key = target ? `${cfg.id}|${liveKey(target)}` : '';
                    if (key === doneRef.current) return;
                    if (!target) {
                        doneRef.current = key;
                        setResult(null);
                        return;
                    }
                    const runner = runnerRef.current;
                    if (!runner) return;
                    if (configuredRef.current !== cfg.id) {
                        runner.configure(cfg.regex, cfg.env);
                        configuredRef.current = cfg.id;
                    }
                    let mainMs = 0;
                    let t = performance.now();
                    const closed = liveReplyClosed(target.text, { regexScripts: cfg.regex, hide: target.hide });
                    mainMs += performance.now() - t;
                    let stored: string;
                    let displayed: string;
                    let observation: O | undefined;
                    try {
                        stored = await runner.run(closed, 'store', { seed: target.seed });
                        t = performance.now();
                        const source = liveReplyStripped(stored);
                        const split = splitRef.current ? splitRef.current(source) : { observation: undefined as O | undefined, rest: source };
                        observation = split.observation;
                        mainMs += performance.now() - t;
                        // 寫完會是最後一則：depth 0
                        displayed = target.hide ? '' : await runner.run(split.rest || '', 'display', { depth: 0, seed: target.seed });
                    } catch {
                        failures = failedKey === key ? failures + 1 : 1;
                        failedKey = key;
                        if (!aliveRef.current || !runnerRef.current || runnerRef.current.gaveUp || failures >= 2) {
                            // 預設的正則在這段寫到一半的字上跑不完（卡死、丟錯）：畫面停在上一次算好的，
                            // 字再長一段會再試；寫完照常換上正式那則
                            doneRef.current = key;
                            return;
                        }
                        continue;
                    }
                    t = performance.now();
                    const parts = target.hide ? null : displayPartsAfterRegex(displayed, !!cfg.regex);
                    mainMs += performance.now() - t;
                    reportDateLiveCost(mainMs);
                    if (!aliveRef.current) return;
                    doneRef.current = key;
                    setResult({ forSeed: target.seed, forStarted: target.startedAt, observation, parts });
                }
            } finally {
                busyRef.current = false;
            }
        };
        void pump();
    }, [live, config, mountTick]);

    const matches = !!live && !!result && result.forSeed === live.seed && result.forStarted === live.startedAt;
    return { live, observation: matches ? result!.observation : undefined, parts: matches ? result!.parts : null };
}
