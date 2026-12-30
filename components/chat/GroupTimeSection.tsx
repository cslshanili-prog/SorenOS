import React, { useEffect, useState } from 'react';
import type { GroupProfile } from '../../types';
import { formatStoryClock, isDefaultStoryTime } from '../../utils/dateStoryTime';
import { jumpsOf, withoutJump } from '../../utils/timeJump';
import { jumpCount } from '../../utils/timeModeEdit';
import { trackEvent } from '../../utils/analytics';
import {
    groupClockFor, groupClockMembers, groupOwnFromCurrent, groupOwnTimeline, groupTimeFromPatch, groupTimePatch, groupTimeSource, groupTimeWithJump, memberGroupLine,
    type GroupClockEnv,
} from '../../utils/groupChat/groupClock';
import TimeModeFields from '../common/TimeModeFields';
import { charWorldTime, followsWorldTime } from '../../utils/worldTime';
import TimeJumpPanel from '../common/TimeJumpPanel';

/**
 * 群設定的「時間」（2026-12-24，Liora：群聊還沒接上自訂時間；規則在 utils/groupChat/groupClock.ts）。
 * 預設自動跟著成員跟你私聊的時鐘（看群裡那張卡的那條線）：只有一位設了就跟那位、好幾位不一樣跟最早的、
 * 都照現實就照現實。也能指定跟著哪一位，或自己設（欄位跟私聊、角色私聊同一套，能跳轉）。改了當下就存。
 * 群裡跳時間只動群，成員的私聊不跟著動；訊息旁邊顯示的時間照現實。
 */
const GroupTimeSection: React.FC<{
    env: GroupClockEnv;
    onSave: (patch: Pick<GroupProfile, 'time' | 'timeFrom'>) => Promise<void> | void;
    addToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ env, onSave, addToast }) => {
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);
    const [showJump, setShowJump] = useState(false);
    const { group } = env;
    const members = groupClockMembers(env);
    const src = groupTimeSource(env);
    const gc = groupClockFor(env);
    const choice: string = src.mode === 'own' ? 'own' : src.auto ? 'auto' : (group.timeFrom || 'auto');
    const ownTimeline = groupOwnTimeline(env);
    const current = src.mode === 'own' ? src.time : undefined;
    const choices: Array<[string, string]> = [['auto', '自動'], ...members.map(m => [m.id, `跟著 ${m.name}`] as [string, string]), ['own', '自己設']];
    const pick = (v: string) => {
        if (v === choice) return;
        // 換成自己設：從群現在的時間接著走（以前一律變回現實）
        void onSave(v === 'own' ? groupOwnFromCurrent(env) : groupTimeFromPatch(v));
        trackEvent('改群聊时间', { 项目: '时间来源', 来源: v === 'own' ? '自己设' : v === 'auto' ? '自动' : '跟着成员' });
    };
    // 真的跟著一條有設時間的線才寫「跟著誰」；指定的那位照現實、或不認識群裡的你，群裡照現實
    const followName = src.mode === 'follow' && src.follow ? src.member?.name : undefined;
    const pickedStranger = src.mode === 'follow' && !src.auto && !!src.member && !memberGroupLine(src.member, env);
    // 跟著成員＝那位的時區（沒設就是裝置的），自己設＝群裡那張卡的所在地
    const tz = gc ? gc.tz : env.userTz;
    const timeline = gc ? gc.timeline : ownTimeline;
    const ownJumps = src.mode === 'own' ? jumpsOf(src.time) : [];
    const jumped = jumpCount(current);
    // 跳了之後一定是自己設，照你這邊（群裡那張卡的所在地）說；跟著的那位在別的時區時先講清楚
    const jumpTz = env.userTz;
    const jumpTimeline = ownTimeline;
    const tzDiffers = src.mode === 'follow' && !!gc && (gc.tz || '') !== (env.userTz || '');

    return (
        <div className="pt-2 border-t border-slate-100 space-y-2.5" data-group-time>
            <div>
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1 block">時間</label>
                <p className="text-[9px] text-slate-500 leading-tight">群裡現在幾點。預設跟著成員跟你私聊的時間（看群裡這張卡的那條線）：只有一位設了時間就跟那位，好幾位設了又不一樣就跟最早的那位，都照現實就照現實。也可以指定跟著哪一位，或自己設。成員的「時間感知」調成「不知道」，那位照舊不帶時間。</p>
            </div>
            <div role="radiogroup" aria-label="群的時間跟著誰" className="flex flex-wrap gap-1.5" data-group-time-from>
                {choices.map(([v, text]) => (
                    <button key={v} type="button" role="radio" aria-checked={choice === v} onClick={() => pick(v)}
                        className={`rounded-full px-3 py-1.5 text-xs transition border ${choice === v ? 'bg-violet-50 border-violet-300 text-violet-600 font-bold' : 'bg-slate-50 border-slate-100 text-slate-500'}`}>{text}</button>
                ))}
            </div>
            {choice === 'own' && (
                <TimeModeFields value={current} tz={env.userTz} timeline={ownTimeline}
                    onChange={next => {
                        void onSave(groupTimePatch(next));
                        trackEvent('改群聊时间', { 项目: '时间', 开关: isDefaultStoryTime(next) ? '关' : '开' });
                    }} />
            )}
            <p className="text-[10px] leading-relaxed text-slate-400" data-group-clock>
                {src.mode === 'follow' && !followName && (src.auto ? '成員跟你私聊都照現實時間，群裡也照現實。'
                    : pickedStranger ? `${src.member?.name} 不認識群裡的你，沒有那條私聊可以跟，群裡照現實。`
                    : `${src.member?.name || '那位'} 跟你私聊照現實時間，群裡也照現實。`)}
                {src.mode === 'follow' && followName && `跟著 ${followName} 跟你私聊的時間${src.follow && followsWorldTime(src.follow) ? `（那條私聊跟著世界「${charWorldTime(src.follow)?.name}」）` : ''}${gc?.clock.frozen ? '（停著）' : ''}：`}
                {src.mode === 'own' && !gc && '跟著現實時間走。'}
                {src.mode === 'own' && gc && !gc.clock.custom && (gc.clock.frozen ? '時間停著不走：' : '跟著現實時間走。')}
                {src.mode === 'own' && gc?.clock.custom && (gc.clock.frozen ? '時間停著不走。' : '上面的時間跟著現實往前走。')}
                {gc && !(src.mode === 'own' && (gc.clock.custom || !gc.clock.frozen)) && <span className="font-bold text-slate-500"> 群裡現在是 {formatStoryClock(gc.clock, tz, timeline)}</span>}
            </p>
            <button type="button" onClick={() => setShowJump(true)} data-group-time-jump
                className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-left active:scale-[0.99] transition">
                <span className="text-[11px] font-bold text-slate-600">時間跳轉</span>
                <span className="text-[10px] text-slate-400">{jumped ? `跳過 ${jumped} 次` : '例如跳到隔天早上'}</span>
            </button>
            <p className="text-[9px] text-slate-400 leading-tight">成員的「現在幾點」、隔了多久、群裡記錄的時間、群記憶的日期、私聊裡看到的群聊都照這裡；群裡跳時間不會動到成員跟你的私聊。訊息旁邊顯示的時間照現實。</p>
            {showJump && (
                <div className="fixed inset-0 z-[120] flex flex-col bg-slate-50 animate-slide-up" onClick={e => e.stopPropagation()}>
                    <div className="min-h-16 flex items-center justify-between px-4 pb-2 border-b border-slate-200 bg-white shrink-0" style={{ paddingTop: 'max(0.5rem, var(--safe-top))' }}>
                        <button onClick={() => setShowJump(false)} className="p-2 -ml-2 text-slate-600 active:scale-95 transition-transform" aria-label="返回">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                        </button>
                        <span className="font-bold text-slate-700">群的時間跳轉</span>
                        <div className="w-8"></div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-5" style={{ paddingBottom: 'calc(var(--safe-bottom) + 2rem)' }}>
                        <div className="bg-white rounded-2xl border border-slate-100 shadow-sm px-4 py-4">
                            <TimeJumpPanel
                                storyNow={gc?.clock.now ?? Date.now()}
                                tz={jumpTz}
                                timeline={jumpTimeline}
                                scopeNote={`跳了馬上生效，只動這個群，成員跟你的私聊不跟著跳。${src.mode === 'follow' ? `這個群現在${followName ? `跟著 ${followName} 的時間` : '照現實'}，跳了之後改成自己設、從群裡現在的時刻接著走${tzDiffers ? '，時間改照你這邊的時區說' : ''}。` : ''}`}
                                jumps={ownJumps.map(j => ({ ...j })).reverse()}
                                onJump={async to => {
                                    await onSave(groupTimeWithJump(env, to));
                                    trackEvent('时间跳转', { 场景: '群聊', 来源: '手动', 私聊一起跳: '否' });
                                    addToast(`群裡的時間跳到 ${formatStoryClock({ now: to }, jumpTz, jumpTimeline)}`, 'success');
                                }}
                                onUndo={async jump => {
                                    if (src.mode !== 'own') return;
                                    const next = withoutJump(src.time, jump.id);
                                    await onSave({ timeFrom: 'own', time: next && !isDefaultStoryTime(next) ? next : undefined });
                                    addToast(jump.kind ? '已撤回這次改動' : '已撤回這次跳轉', 'success');
                                }}
                            />
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default GroupTimeSection;
