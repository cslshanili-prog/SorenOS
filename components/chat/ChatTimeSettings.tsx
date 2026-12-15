import React, { useEffect, useState } from 'react';
import { useOS } from '../../context/OSContext';
import type { CharacterProfile, DateStoryTime } from '../../types';
import { clockFromTime, formatStoryClock, makeChatClock } from '../../utils/dateStoryTime';
import { jumpsOf, withoutJump } from '../../utils/timeJump';
import { chatTimeWithJump } from '../../utils/timeJumpRun';
import { trackEvent } from '../../utils/analytics';
import TimeJumpPanel from '../common/TimeJumpPanel';
import { resolveCharTimeZone } from '../../utils/timezone';
import { resolveCharCalendar } from '../../utils/worldCalendar';
import TimeModeFields, { DEFAULT_TIME_MODE } from '../common/TimeModeFields';
import SettingsGroup from './SettingsGroup';

/**
 * 聊天設定的「時間」（plans/time-system.md 第 2b 節）：這條私聊線現在幾點。
 * 真實＝跟著現實（之後第 3 批接世界的曆法和時區）；自定義＝從填的時間起，流動或靜止。
 * 草稿由 ChatSettingsPage 管、按「完成」才存（起算點那時才定）；沒設就是真實＋流動。
 */
const ChatTimeSettings: React.FC<{
    char: CharacterProfile;
    value: DateStoryTime | undefined;
    onChange: (next: DateStoryTime | undefined) => void;
}> = ({ char, value, onChange }) => {
    const { updateCharacter, addToast } = useOS();
    const tz = resolveCharTimeZone(char);
    const timeline = resolveCharCalendar(char);
    const current = value || DEFAULT_TIME_MODE;
    const isDefault = current.source === 'real' && current.flow === 'flowing' && !jumpsOf(current).length;
    // 時間跳轉（plans/time-jump.md）：馬上寫進角色，不等「完成」；設定頁的草稿跟著換成新的跳轉紀錄
    const [showJump, setShowJump] = useState(false);
    const syncDraft = (saved: DateStoryTime | undefined) => {
        const draftChanged = JSON.stringify(value ?? null) !== JSON.stringify(char.chatTime ?? null);
        if (!draftChanged) { onChange(saved); return; }
        const { jumps: _old, ...draft } = value ?? DEFAULT_TIME_MODE;
        onChange(saved?.jumps?.length ? { ...draft, jumps: saved.jumps } : draft);
    };
    const savedClock = makeChatClock(char);
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);
    // 預覽：還沒存的草稿沒有起算點，就當現在起算；存過的照存的
    const preview = isDefault ? null : clockFromTime(current, tz, Date.now(), undefined, timeline);
    const summary = isDefault ? '跟著現實時間'
        : current.source === 'real' ? '現實時間，停在按「完成」的那一刻'
        : `自定義${current.flow === 'frozen' ? '，停住' : '，往前走'}${preview ? `：現在是 ${formatStoryClock(preview, tz, timeline)}` : ''}`;

    return (
        <SettingsGroup id="chat-time" title="時間" summary={summary}>
            <div className="bg-white rounded-[1.75rem] border border-slate-100 shadow-[0_10px_30px_-18px_rgba(80,70,120,0.25)] px-4 py-4 space-y-3">
                <p className="text-[11px] text-slate-400 leading-relaxed">這條聊天裡現在幾點。自定義的時間是{char.name}那邊的時間；見面沒另外設就跟著這裡。角色要完全沒時間概念，去神經鏈接把「時間感知」調成「不知道」。</p>
                <TimeModeFields value={current} onChange={next => onChange(next.source === 'real' && next.flow === 'flowing' && !jumpsOf(next).length ? undefined : next)} tz={tz} timeline={timeline} />
                <p className="text-[10px] text-slate-400 leading-relaxed" data-chat-clock>
                    {isDefault && '跟著現實時間走（原本的樣子）。'}
                    {current.source === 'real' && current.flow === 'frozen' && '停在按「完成」的那一刻；記錄不再標時間。'}
                    {current.source === 'custom' && current.flow === 'flowing' && '從填的時間起，跟著現實往前走，記錄上的時間也換算過去：'}
                    {current.source === 'custom' && current.flow === 'frozen' && '停在填的時間；記錄不再標時間：'}
                    {preview && current.source === 'custom' && <span className="font-bold text-slate-500"> 現在是 {formatStoryClock(preview, tz, timeline)}</span>}
                </p>
                <button type="button" onClick={() => setShowJump(true)} data-chat-time-jump
                    className="w-full flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-left active:scale-[0.99] transition">
                    <span className="text-[11px] font-bold text-slate-600">時間跳轉</span>
                    <span className="text-[10px] text-slate-400">{jumpsOf(char.chatTime).length ? `跳過 ${jumpsOf(char.chatTime).length} 次` : '例如跳到隔天早上'}</span>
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
                                storyNow={savedClock?.now ?? Date.now()}
                                tz={tz}
                                timeline={timeline}
                                scopeNote={`跳了馬上生效，不用按「完成」。見面沒另外設時間的話，見面也跟著這裡。${isDefault ? '這條聊天現在跟著現實走，跳過之後就照故事裡的時間往下算。' : ''}`}
                                jumps={jumpsOf(char.chatTime).map(j => ({ ...j })).reverse()}
                                onJump={to => {
                                    const next = chatTimeWithJump(char, to);
                                    updateCharacter(char.id, { chatTime: next });
                                    syncDraft(next);
                                    trackEvent('时间跳转', { 场景: '私聊', 来源: '手动', 私聊一起跳: '是' });
                                    addToast(`聊天的時間跳到 ${formatStoryClock({ now: to }, tz, timeline)}`, 'success');
                                }}
                                onUndo={jump => {
                                    const next = withoutJump(char.chatTime, jump.id);
                                    updateCharacter(char.id, { chatTime: next });
                                    syncDraft(next);
                                    addToast('已撤回這次跳轉', 'success');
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
