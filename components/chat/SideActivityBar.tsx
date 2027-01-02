/**
 * 訊息列表頂端「私下找人進行中」那條（plans/side-messages-lively.md 第 11 節）：
 * 最近有人私下找過人、私訊還在來回、雲端還有在等的、有人正在想、或這陣子想了好幾次（沒找人也算，想一次就是一次 API），就出現；可以「全部停下」（這一波停掉，開關不動），
 * 或「全部關掉」（每個角色、每個群、每段角色私聊的私下找人開關都關，再停下）。
 */
import React, { useEffect, useState } from 'react';
import { useOS } from '../../context/OSContext';
import { trackEvent } from '../../utils/analytics';
import { sideSwitchOn, sideSwitchValue } from '../../utils/sideRate';
import { pendingSideThinks, sideActsWithin, sideThinkingNow, sideThinksWithin, SIDE_ACTIVITY_EVENT, stopAllSide } from '../../utils/sideThink';
import { runningSideDms } from '../../utils/sideMessageRun';
import { cancelSideCloudQueue, sideCloudWaiting } from './sideCloud';

/** 最近多久內找過人就顯示 */
const RECENT_MS = 15 * 60_000;
/** 想幾次以上才算「這陣子一直在想」：聊完想一次是常態，不用一直掛著 */
const THINKS_SHOWN = 2;
const POLL_MS = 10_000;

const SideActivityBar: React.FC = () => {
    const { characters, groups, updateCharacter, updateGroup, addToast } = useOS();
    const [, setTick] = useState(0);
    const [confirmOff, setConfirmOff] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        const bump = () => setTick(t => t + 1);
        window.addEventListener(SIDE_ACTIVITY_EVENT, bump);
        const id = window.setInterval(bump, POLL_MS);
        return () => { window.removeEventListener(SIDE_ACTIVITY_EVENT, bump); window.clearInterval(id); };
    }, []);

    const now = Date.now();
    const recent = sideActsWithin(now, RECENT_MS);
    const running = runningSideDms();
    const waiting = sideCloudWaiting();
    const thinking = sideThinkingNow();
    const thinks = sideThinksWithin(now, RECENT_MS);
    if (!recent && !running && !waiting && !thinking && thinks < THINKS_SHOWN) return null;
    const pending = pendingSideThinks().length;

    const bits = [
        thinking ? `${thinking} 正在想要不要找人` : '',
        thinks >= THINKS_SHOWN ? `最近 15 分鐘想了 ${thinks} 次要不要找人` : '',
        recent ? `最近 15 分鐘找了 ${recent} 次人` : '',
        running ? `${running} 段私訊還在來回` : '',
        waiting ? `雲端還有 ${waiting} 份在等` : '',
        pending ? `${pending} 段等著想要不要找人` : '',
    ].filter(Boolean);

    const stopNow = async (): Promise<number> => {
        const n = stopAllSide(Date.now());
        const c = await cancelSideCloudQueue();
        return n + c;
    };

    const onStop = async () => {
        if (busy) return;
        setBusy(true);
        try {
            await stopNow();
            trackEvent('停下私下找人', { 动作: '停下' });
            addToast(running ? '停下了：還在來回的私訊說完這一句就停' : '停下了', 'success');
        } finally {
            setBusy(false);
        }
    };

    const onAllOff = async () => {
        if (busy) return;
        setBusy(true);
        try {
            let n = 0;
            for (const c of characters) {
                const pairs = Object.entries(c.pairLineSettings || {});
                const pairOn = pairs.some(([, s]) => sideSwitchOn(s.sidePrivateOff) || sideSwitchOn(s.sideDmOff));
                if (!sideSwitchOn(c.sideMessagesOff) && !pairOn) continue;
                n += 1;
                updateCharacter(c.id, cur => ({
                    sideMessagesOff: sideSwitchValue(false),
                    ...(cur.pairLineSettings ? {
                        pairLineSettings: Object.fromEntries(Object.entries(cur.pairLineSettings).map(([id, s]) => [id, {
                            ...s, sidePrivateOff: sideSwitchValue(false), sideDmOff: sideSwitchValue(false),
                        }])),
                    } : {}),
                }));
            }
            for (const g of groups) {
                if (!sideSwitchOn(g.sidePrivateOff) && !sideSwitchOn(g.sideDmOff)) continue;
                n += 1;
                await updateGroup(g.id, { sidePrivateOff: sideSwitchValue(false), sideDmOff: sideSwitchValue(false) });
            }
            await stopNow();
            trackEvent('停下私下找人', { 动作: '全部关掉' });
            addToast(n ? '全部關掉了，要用再一個一個打開' : '本來就都關著；正在跑的停下了', 'success');
            setConfirmOff(false);
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <div className="mb-3 rounded-2xl bg-rose-50 border border-rose-100 px-4 py-3">
                <div className="flex items-center gap-2">
                    <span className="relative flex h-2 w-2 shrink-0">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-60" />
                        <span className="relative inline-flex h-2 w-2 rounded-full bg-rose-500" />
                    </span>
                    <div className="text-xs font-bold text-rose-700">私下找人進行中</div>
                </div>
                <div className="mt-1 text-[11px] leading-relaxed text-rose-600/80">{bits.join('・')}</div>
                <div className="mt-2.5 flex gap-2">
                    <button
                        onClick={() => void onStop()}
                        disabled={busy}
                        className="flex-1 rounded-xl bg-rose-500 py-2 text-xs font-bold text-white active:scale-[0.98] disabled:opacity-60"
                    >
                        全部停下
                    </button>
                    <button
                        onClick={() => setConfirmOff(true)}
                        disabled={busy}
                        className="flex-1 rounded-xl bg-white py-2 text-xs font-bold text-rose-600 border border-rose-200 active:scale-[0.98] disabled:opacity-60"
                    >
                        全部關掉
                    </button>
                </div>
            </div>
            {confirmOff && (
                <div className="fixed inset-0 z-[130] flex items-center justify-center bg-slate-900/45 p-6 animate-fade-in" onClick={() => !busy && setConfirmOff(false)}>
                    <div className="w-full max-w-sm rounded-3xl bg-white p-5 shadow-xl" onClick={e => e.stopPropagation()}>
                        <div className="text-base font-bold text-slate-800">全部關掉私下找人？</div>
                        <div className="mt-2 text-xs leading-relaxed text-slate-500">
                            每個角色聊天設定裡的「允許 TA 私下找別人」、每個群的「成員可以私下找你」「成員之間可以私訊」、每段角色私聊的兩個開關都會關掉，正在跑的也一起停下。已經收到的訊息不動。之後想要，再到各自的設定一個一個打開。
                        </div>
                        <div className="mt-5 flex gap-2">
                            <button onClick={() => setConfirmOff(false)} disabled={busy} className="flex-1 rounded-xl bg-slate-100 py-2.5 text-sm font-bold text-slate-500">取消</button>
                            <button onClick={() => void onAllOff()} disabled={busy} className="flex-1 rounded-xl bg-rose-500 py-2.5 text-sm font-bold text-white disabled:opacity-60">全部關掉</button>
                        </div>
                    </div>
                </div>
            )}
        </>
    );
};

export default SideActivityBar;
