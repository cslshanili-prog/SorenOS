import React from 'react';
import type { DateLiveKind } from '../../utils/dateLive';
import type { MacroEnv } from '../../utils/meetingPreset/macros';
import type { MeetingRegexScript } from '../../utils/meetingPreset/types';
import { DateLiveReply } from './DateReplyTrace';
import { useDateLiveDisplay, useDateLiveState } from './useDateLive';

export interface DateLiveSlotProps<O> {
    charId: string;
    kind: DateLiveKind;
    /** 不畫（閱讀頁、沒在等回覆） */
    hidden?: boolean;
    /** 列表裡已經有這個種子的那則（正式的換上了）：不再畫生成中這份 */
    landed?: (seed: number) => boolean;
    regex?: MeetingRegexScript[] | null;
    env: MacroEnv;
    splitObserve?: (text: string) => { observation: O; rest: string };
    deps?: unknown[];
    renderObservation?: (observation: O | undefined) => React.ReactNode;
    light: boolean;
    decorationDarkCard: boolean;
}

/**
 * 生成中那一則自己訂閱、自己畫（2026-12-19，plans/date-performance.md 第 7 節）。
 * 見面畫面本身很大（幾十則訊息、裝飾卡片、輸入框），以前字每長一段整個見面畫面跟著重畫；
 * 搬到這個小元件之後，字長的時候只有這一塊重畫。
 */
export function DateLiveSlot<O = undefined>(props: DateLiveSlotProps<O>): React.ReactElement | null {
    const state = useDateLiveState(props.charId, props.kind);
    const live = !props.hidden && state && !props.landed?.(state.seed) ? state : null;
    const display = useDateLiveDisplay<O>(live, { regex: props.regex, env: props.env, splitObserve: props.splitObserve, deps: props.deps });
    if (!display.live) return null;
    return (
        <DateLiveReply
            live={display.live}
            parts={display.parts}
            observation={props.renderObservation?.(display.observation)}
            light={props.light}
            decorationDarkCard={props.decorationDarkCard}
        />
    );
}

export default DateLiveSlot;
