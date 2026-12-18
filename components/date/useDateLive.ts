import { useDeferredValue, useMemo, useSyncExternalStore } from 'react';
import { getDateLive, reportDateLiveCost, subscribeDateLive, type DateLiveKind, type DateLiveState } from '../../utils/dateLive';
import { liveReplySource } from '../../utils/dateLiveView';
import { aiDisplayParts, type AiDisplayPart } from '../../utils/dateDisplayParts';
import type { MacroEnv } from '../../utils/meetingPreset/macros';
import type { MeetingRegexScript } from '../../utils/meetingPreset/types';

/** 這個角色生成中的那一則（utils/dateLive.ts）；只要某一種（開場／回覆） */
export function useDateLiveState(charId: string | undefined, kind: DateLiveKind): DateLiveState | null {
    const live = useSyncExternalStore(subscribeDateLive, () => getDateLive(charId));
    return live && live.kind === kind ? live : null;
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

/**
 * 生成中那一則照寫完的樣子算段落（plans/date-performance.md 第 6 節）：補結尾、存檔正則、觀測塊、顯示正則、切卡片。
 * 慢一拍算（useDeferredValue），不擋打字和捲動；算一次花多久回報給 utils/dateLive.ts 調節奏。
 */
export function useDateLiveDisplay<O = undefined>(live: DateLiveState | null, options: LiveDisplayOptions<O>): {
    live: DateLiveState | null;
    observation?: O;
    parts: AiDisplayPart[] | null;
} {
    const deferred = useDeferredValue(live);
    const computed = useMemo(() => {
        if (!deferred) return null;
        const started = performance.now();
        const env = { ...options.env, randomSeed: deferred.seed };
        const source = liveReplySource(deferred.text, { regexScripts: options.regex, env, hide: deferred.hide });
        const split = options.splitObserve ? options.splitObserve(source) : { observation: undefined as O | undefined, rest: source };
        // 寫完會是最後一則：depth 0
        const parts = deferred.hide ? null : aiDisplayParts(split.rest, { regex: options.regex, env, depth: 0 });
        reportDateLiveCost(performance.now() - started);
        return { observation: split.observation, parts };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [deferred, options.regex, options.env.charName, options.env.userName, ...(options.deps || [])]);
    return { live: deferred, observation: computed?.observation, parts: computed?.parts ?? null };
}
