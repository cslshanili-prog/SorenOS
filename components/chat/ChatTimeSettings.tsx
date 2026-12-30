import React, { useEffect, useState } from 'react';
import { useOS } from '../../context/OSContext';
import type { CharacterProfile, DateStoryTime } from '../../types';
import { formatStoryClock, isDefaultStoryTime } from '../../utils/dateStoryTime';
import { jumpsOf, withoutJump } from '../../utils/timeJump';
import { chatTimeWithJump } from '../../utils/timeJumpRun';
import { jumpCount, timeModeView } from '../../utils/timeModeEdit';
import { trackEvent } from '../../utils/analytics';
import TimeJumpPanel from '../common/TimeJumpPanel';
import { charTimeZoneLabel, deviceTimeZone, resolveCharTimeZone, tzShortLabel } from '../../utils/timezone';
import { formatCalendarText, isEraCalendar, resolveCharCalendar } from '../../utils/worldCalendar';
import TimeModeFields, { Segment } from '../common/TimeModeFields';
import SettingsGroup from './SettingsGroup';
import { charWorldTime, hasOwnChatTime, settleLineChatTime, worldChatTimeFor } from '../../utils/worldTime';

/**
 * 聊天設定的「時間」（plans/time-system.md 第 2b 節）：這條私聊線現在幾點。
 * 真實＝跟著現實；自定義＝「現在是」那格的時間，流動或靜止。改了都是從改的那一刻起，之前的訊息照原本的時間
 * （utils/timeModeEdit.ts）。草稿由 ChatSettingsPage 管、按「完成」才存；時間跳轉馬上存（連同還沒存的草稿）。
 * 所在世界設了自定義時間（utils/worldTime.ts）：多一個「跟著世界／這條聊天自己設」；跟著世界時這裡只看得到世界的時間、
 * 跳轉照樣能按（跳了就變成這條自己設），自己設的「真實＋流動」要帶 own 才不會又跟回世界。
 */
const ChatTimeSettings: React.FC<{
    char: CharacterProfile;
    value: DateStoryTime | undefined;
    onChange: (next: DateStoryTime | undefined) => void;
}> = ({ char, value, onChange }) => {
    const { updateCharacter, addToast } = useOS();
    const tz = resolveCharTimeZone(char);
    const timeline = resolveCharCalendar(char);
    const world = charWorldTime(char);
    const following = !!world && !hasOwnChatTime(value);
    // 世界設了時間時，自己照現實走要明說（不然又算跟著世界）
    const ownOf = (next: DateStoryTime | undefined): DateStoryTime | undefined => {
        if (!world) return isDefaultStoryTime(next) ? undefined : next;
        if (!next) return { source: 'real', flow: 'flowing', own: true };
        return hasOwnChatTime(next) ? next : { ...next, own: true };
    };
    // 這條聊天現在照的那份（跟著世界時是世界那份，換成這位那邊的時區）
    const effective = following ? worldChatTimeFor(char) : value;
    const isDefault = isDefaultStoryTime(effective);
    const [showJump, setShowJump] = useState(false);
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);
    // 照草稿算：改了馬上看得到（以前草稿沒有起算點，要按「完成」才變）
    const view = timeModeView(effective, { tz, timeline, realNow: Date.now() });
    // 年份寫成民國、年號的世界照那個寫（記錄上的時間戳照舊是公元）
    const clockText = (at: number, zone: string | undefined) =>
        isEraCalendar(timeline) ? formatCalendarText(at, zone, timeline, { time: true }) : formatStoryClock({ now: at }, zone, timeline);
    const nowText = clockText(view.now, tz);
    // 角色那邊是哪個時區（2026-12-30，Liora：跟著世界時也標出來；旅行中寫目的地）
    const tzNote = charTimeZoneLabel(char);
    const dev = deviceTimeZone();
    // 世界的「現在是」照世界的時區填；角色在別的時區時把世界那邊的時間也寫出來，看得出換算過
    const worldDiffers = !!world && !!tzNote && (tz || dev) !== (world.tz || dev) && clockText(view.now, tz) !== clockText(view.now, world.tz || undefined);
    const worldWhere = world?.tz ? `${tzShortLabel(world.tz)}的時間` : '你手機的時區';
    const realFlowing = view.source === 'real' && view.flow === 'flowing';
    const dirty = JSON.stringify(value ?? null) !== JSON.stringify(char.chatTime ?? null);
    const summary = following ? `跟著世界「${world!.name}」：${tzNote?.place && tzNote.source !== 'device' ? tzNote.place : ''}現在是 ${nowText}` : realFlowing ? '跟著現實時間'
        : view.source === 'real' ? `現實時間，停在 ${nowText}`
        : `自定義${view.flow === 'frozen' ? '，停住' : '，往前走'}：現在是 ${nowText}`;
    // 跳轉馬上寫進角色：照這頁現在的樣子跳（還沒按「完成」的改動一起存）
    const commit = (next: DateStoryTime | undefined) => {
        // 世界設了時間：撤回後跟世界那份一樣就收回成跟著世界；其餘照存（自己照現實走的 own 不丟）
        const clean = world ? settleLineChatTime(char, next) : isDefaultStoryTime(next) ? undefined : next;
        updateCharacter(char.id, { chatTime: clean });
        onChange(clean);
    };
    const jumps = jumpCount(following ? undefined : value);

    return (
        <SettingsGroup id="chat-time" title="時間" summary={summary}>
            <div className="bg-white rounded-[1.75rem] border border-slate-100 shadow-[0_10px_30px_-18px_rgba(80,70,120,0.25)] px-4 py-4 space-y-3">
                <p className="text-[11px] text-slate-400 leading-relaxed">這條聊天裡現在幾點。自定義的時間是{char.name}那邊{tzNote ? `（${tzNote.label}）` : ''}的時間；見面沒另外設就跟著這裡。角色要完全沒時間概念，去神經鏈接把「時間感知」調成「不知道」。</p>
                {world && (
                    <div className="space-y-1.5" data-chat-world-time>
                        <div className="flex items-center justify-between gap-3">
                            <span className="text-[11px] text-slate-500 font-bold">時間</span>
                            <Segment value={following ? 'world' : 'own'} label="跟著世界或自己設"
                                options={[['world', '跟著世界'], ['own', '自己設']] as const}
                                onPick={v => {
                                    if (v === 'world') onChange(undefined);
                                    // 從世界現在的樣子抄一份接著改
                                    else onChange(ownOf(worldChatTimeFor(char)));
                                    trackEvent('改聊天时间跟着世界', { 选择: v === 'world' ? '跟着世界' : '自己设' });
                                }} />
                        </div>
                        {following && (
                            <p className="text-[10px] text-slate-400 leading-relaxed">
                                跟著世界「{world.name}」：{char.name}那邊{tzNote ? `（${tzNote.label}）` : ''}現在是 <span className="font-bold text-slate-500" data-chat-world-now>{nowText}</span>{view.flow === 'frozen' ? '，停著不走' : '，跟著現實往前走'}。
                                {worldDiffers && <>世界的「現在是」照{worldWhere}填，那邊是 <span className="font-bold text-slate-500">{clockText(view.now, world.tz || undefined)}</span>，這裡換算成{char.name}那邊的時間。</>}
                                {tzNote?.source === 'trip' && <>{char.name}這幾天在旅行，照{tzNote.place}的時間；旅行在行事曆改。</>}
                                改世界的時間去神經鏈接的「世界與分組」；{char.name}的時區在角色頁改。在這裡跳時間的話，這條聊天就自己往前走、不再跟著世界。
                            </p>
                        )}
                    </div>
                )}
                {!following && (
                    <TimeModeFields value={value} onChange={next => onChange(ownOf(next))} tz={tz} timeline={timeline}
                        keepJumpIds={jumpsOf(char.chatTime).map(j => j.id)} />
                )}
                <p className="text-[10px] text-slate-400 leading-relaxed" data-chat-clock>
                    {!following && realFlowing && (isDefault && !world ? '跟著現實時間走（原本的樣子）。' : '從切回真實的那一刻起跟著現實時間走。')}
                    {!following && view.source === 'real' && view.flow === 'frozen' && <>停在 <span className="font-bold text-slate-500">{nowText}</span>；記錄不再標時間。</>}
                    {!following && view.source === 'custom' && view.flow === 'flowing' && '「現在是」那格跟著現實往前走，記錄上的時間也換算過去。'}
                    {!following && view.source === 'custom' && view.flow === 'frozen' && '時間停著不走；記錄不再標時間。'}
                    {dirty && <span className="font-bold text-slate-500"> 按「完成」才存。</span>}
                </p>
                <button type="button" onClick={() => setShowJump(true)} data-chat-time-jump
                    className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-left active:scale-[0.99] transition">
                    <span className="text-[11px] font-bold text-slate-600">時間跳轉</span>
                    <span className="text-[10px] text-slate-400">{jumps ? `跳過 ${jumps} 次` : '例如跳到隔天早上'}</span>
                </button>
                <p className="text-[10px] text-slate-400 leading-relaxed">主動消息、即時對話也照這裡報時（Worker 要更新到 2026-11-30 以後的版本）；排程發送的時間照現實。</p>
            </div>
            {showJump && (
                <div className="fixed inset-0 z-[120] flex flex-col bg-slate-50 animate-slide-up" onClick={e => e.stopPropagation()}>
                    <div className="min-h-16 flex items-center justify-between px-4 pb-2 border-b border-slate-200 bg-white shrink-0" style={{ paddingTop: 'max(0.5rem, var(--safe-top))' }}>
                        <button onClick={() => setShowJump(false)} className="p-2 -ml-2 text-slate-600 active:scale-95 transition-transform" aria-label="返回">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                        </button>
                        <span className="font-bold text-slate-700">時間跳轉</span>
                        <div className="w-8"></div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-5" style={{ paddingBottom: 'calc(var(--safe-bottom) + 2rem)' }}>
                        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm px-4 py-4">
                            <TimeJumpPanel
                                storyNow={view.now}
                                tz={tz}
                                timeline={timeline}
                                scopeNote={`跳了馬上生效，不用按「完成」${dirty ? '（時間設定裡還沒存的改動也一起存）' : ''}。見面沒另外設時間的話，見面也跟著這裡。${following ? `這條聊天現在跟著世界「${world!.name}」，跳了之後就自己往前走，世界和其他人不動。` : isDefault ? '這條聊天現在跟著現實走，跳過之後就照故事裡的時間往下算。' : ''}`}
                                jumps={jumpsOf(following ? undefined : value).map(j => ({ ...j })).reverse()}
                                onJump={to => {
                                    commit(chatTimeWithJump({ ...char, chatTime: value }, to));
                                    trackEvent('时间跳转', { 场景: '私聊', 来源: '手动', 私聊一起跳: '是' });
                                    addToast(`聊天的時間跳到 ${formatStoryClock({ now: to }, tz, timeline)}`, 'success');
                                }}
                                onUndo={jump => {
                                    commit(withoutJump(value, jump.id));
                                    addToast(jump.kind ? '已撤回這次改動' : '已撤回這次跳轉', 'success');
                                }}
                            />
                        </div>
                    </div>
                </div>
            )}
        </SettingsGroup>
    );
};

export default ChatTimeSettings;
