import React, { useMemo, useRef, useState } from 'react';
import type { CharacterProfile, DateObservation } from '../../types';
import { matchPerson } from '../../utils/personMatch';
import type { MeetingRegexScript } from '../../utils/meetingPreset/types';
import { extractObservations, hasObservation, isObserveActive } from '../../utils/dateObserve';
import { aiDisplayParts } from '../../utils/dateDisplayParts';
import { affinityMacroValues } from '../../utils/affinity/presetMacros';
import ObserveHUD from './ObserveHUD';
import { DateLiveReply, DateReplyParts, Elapsed } from './DateReplyTrace';
import { cardKeyPrefix } from '../../utils/decorationCardState';
import { useDateLiveDisplay, useDateLiveState } from './useDateLive';
import { useStickToBottom } from './useStickToBottom';
import { ChatCircle, House } from '@phosphor-icons/react';

const LEAVE_BUTTON = 'h-10 px-5 rounded-full border border-neutral-600 flex items-center gap-1.5 text-[12px] text-neutral-200 tracking-widest hover:text-white hover:border-neutral-400 active:scale-95 transition';

/**
 * 感知頁的開場（plans/date-performance.md 第 6 節）：
 * 還在寫時照寫完的樣子一段一段顯示（utils/dateLive.ts 的 'opening' 那份），還沒出字就顯示等了多久；
 * 寫好了跟見面畫面同一套顯示（顯示正則、裝飾卡片、觀測卡片，這則的亂數種子），走過去時不會換個樣子。
 */
export interface DatePeekOpeningProps {
    char: CharacterProfile;
    userName: string;
    /** 這場用的預設的正則；內建規則是 null */
    regex: MeetingRegexScript[] | null;
    hasPreset: boolean;
    loading: boolean;
    /** 寫好的開場（存檔正則跑過的那份）或失敗訊息 */
    status: string;
    /** 寫好那則的亂數種子（metadata.dateDisplaySeed） */
    seed?: number;
    /** 還沒出字時那行（「正在感知...」「TA 正在過來...」） */
    waitingLabel: string;
    /** 好幾個人的見面：名單上每位的角色卡（觀測卡照「對象」寫是誰）；一對一不給 */
    castChars?: CharacterProfile[];
    /** 「不等了，悄悄離開」：真的中止這次請求（跟左上角返回一樣） */
    onCancel: () => void;
    /** 還在寫時「回桌面」「去私聊」：走開不中止，開場照樣寫完、頂端那條會說（docs/date-quick-leave.md）；沒給就不顯示 */
    onGoHome?: () => void;
    onGoChat?: () => void;
}

const DatePeekOpening: React.FC<DatePeekOpeningProps> = ({ char, userName, regex, hasPreset, loading, status, seed, waitingLabel, castChars, onCancel, onGoHome, onGoChat }) => {
    // 沒有生成中那份時（剛按下去、或這組 API 沒串流）照這一刻起算等了多久
    const [mountedAt] = useState(() => Date.now());
    const observeActive = isObserveActive(char, hasPreset);
    const observeCustomKey = JSON.stringify(char.dateObserve?.custom ?? null);
    const env = useMemo(
        () => ({ charName: char.name, userName, vars: {}, globalVars: {}, affinity: affinityMacroValues(char) }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [char.id, char.name, userName],
    );
    // 好幾個人的見面：每位在場角色各一張（DateSession 同一套）
    const splitObserve = (text: string) => {
        const { observations, rest } = extractObservations(text || '', { lenient: observeActive, custom: char.dateObserve?.custom });
        return { observation: observations, rest };
    };
    const whoName = (o: DateObservation) => (o.who ? ((castChars && castChars.length > 1 ? matchPerson(o.who, castChars)?.name : '') || o.who) : char.name);
    const observeCard = (observations: DateObservation[] | undefined) => {
        const list = observeActive ? (observations || []).filter(hasObservation) : [];
        if (!list.length) return null;
        return <>{list.map((observation, i) => (
            <div key={i} className="date-observe-card mb-6"><ObserveHUD observation={observation} variant="card" charName={whoName(observation)} config={char.dateObserve} /></div>
        ))}</>;
    };

    const liveState = useDateLiveState(char.id, 'opening');
    const live = loading ? liveState : null;
    const liveDisplay = useDateLiveDisplay(live, { regex, env, splitObserve, deps: [observeActive, observeCustomKey] });

    // 跟著最新的字捲；往上翻著看的時候不拉回去（components/date/useStickToBottom.ts）。
    // 出了字才有那一塊捲動區：有了才掛上
    const peekScrollRef = useRef<HTMLDivElement>(null);
    const peekContentRef = useRef<HTMLDivElement>(null);
    const peekLiveShown = !!live && !!(live.text || live.reasoning);
    const peekStick = useStickToBottom(peekScrollRef, peekContentRef, peekLiveShown);

    const finished = useMemo(() => {
        if (loading || !status) return null;
        const { observation, rest } = splitObserve(status);
        const parts = aiDisplayParts(rest || '', { regex, env: seed === undefined ? env : { ...env, randomSeed: seed }, depth: 0 });
        return { observation, parts };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [loading, status, seed, regex, env, observeActive, observeCustomKey]);

    // 還在寫時底下那塊：先去做別的（回桌面、去私聊，開場照樣寫完）＋不等了（中止）。
    // 以前只有一行「可以先去做別的」卻沒有按鈕，只剩左上角返回，用戶按了以為會在背景寫完，其實是中止（2026-12-26）
    const leaveControls = (
        <div className="pointer-events-auto flex flex-col items-center gap-3" data-testid="date-peek-leave">
            {onGoHome || onGoChat ? (
                <>
                    <p className="text-[11px] text-neutral-500 tracking-wider text-center">先去做別的也行，開場照樣寫完，好了頂端那條會告訴你</p>
                    <div className="flex gap-2">
                        {onGoHome && <button type="button" onClick={onGoHome} data-testid="date-peek-home" className={LEAVE_BUTTON}><House size={15} weight="light" aria-hidden="true" />回桌面</button>}
                        {onGoChat && <button type="button" onClick={onGoChat} data-testid="date-peek-chat" className={LEAVE_BUTTON}><ChatCircle size={15} weight="light" aria-hidden="true" />去私聊</button>}
                    </div>
                </>
            ) : (
                <p className="text-[11px] text-neutral-600 tracking-wider text-center">可以先去做別的，寫好了頂端那條會告訴你</p>
            )}
            <button type="button" onClick={onCancel} data-testid="date-peek-cancel" className="mt-1 px-3 py-1.5 text-[11px] text-neutral-600 tracking-widest hover:text-neutral-300 active:scale-95 transition">不等了，悄悄離開</button>
        </div>
    );

    if (loading) {
        const shown = liveDisplay.live;
        if (shown && (shown.text || shown.reasoning)) {
            return (
                <div className="flex-1 min-h-0 flex flex-col px-8 pb-10 z-10 animate-fade-in">
                    <div ref={peekScrollRef} data-decoration-root className="relative flex-1 overflow-y-auto overflow-x-hidden no-scrollbar mb-6 mask-image-gradient pt-8" data-testid="date-peek-live">
                        <div ref={peekContentRef}>
                            <DateLiveReply live={shown} parts={liveDisplay.parts} observation={observeCard(liveDisplay.observation)} light={false} decorationDarkCard={false} />
                        </div>
                    </div>
                    {peekStick.detached && (
                        <button type="button" data-testid="date-jump-latest" onClick={peekStick.jumpToLatest}
                            className="date-jump-latest shrink-0 self-center -mt-4 mb-3 rounded-full border border-white/20 bg-black/70 px-4 py-1.5 text-[11px] font-bold tracking-widest text-white/80 active:scale-95 transition">
                            回到最新 ↓
                        </button>
                    )}
                    <div className="shrink-0">{leaveControls}</div>
                </div>
            );
        }
        return (
            /* 這塊往上拉了 80px（-mt-20），會疊在上面那排開場方式上：本身不收點擊，只有裡面的按鈕收 */
            <div className="flex-1 flex flex-col items-center justify-center -mt-20 z-10 pointer-events-none">
                <div className="w-12 h-[1px] bg-neutral-800 mb-12"></div>
                <div className="w-[1px] h-12 bg-gradient-to-b from-transparent via-white to-transparent animate-pulse mb-6"></div>
                <p className="text-sm font-light text-neutral-500 italic tracking-widest">{waitingLabel}</p>
                <p className="mt-3 text-[11px] font-mono text-neutral-600 tracking-wider" data-testid="date-peek-elapsed">
                    已等 <Elapsed since={shown?.startedAt ?? mountedAt} />
                    {shown && !shown.streaming ? ' · 這組 API 沒開串流，寫完才看得到' : ''}
                </p>
                <div className="mt-10">{leaveControls}</div>
            </div>
        );
    }

    if (!finished) return null;
    return (
        <div data-decoration-root className="flex-1 overflow-y-auto overflow-x-hidden no-scrollbar mb-8 mask-image-gradient pt-8" data-testid="date-peek-opening">
            <div className="min-h-full flex flex-col justify-center">
                {observeCard(finished.observation)}
                <DateReplyParts parts={finished.parts} light={false} decorationDarkCard={false} cardKeyPrefix={cardKeyPrefix({ seed })} />
            </div>
        </div>
    );
};

export default DatePeekOpening;
