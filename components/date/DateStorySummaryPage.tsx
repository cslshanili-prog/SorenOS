import React, { useEffect, useRef, useState } from 'react';
import { CaretLeft } from '@phosphor-icons/react';
import type { CharacterProfile, DateStory, Message } from '../../types';
import { formatDateHistoryTime } from '../../utils/dateHistory';
import { dateStoryLabel } from '../../utils/dateStory';
import { resolveDatePalaceConfig, summaryPalaceState } from '../../utils/dateSummaryPalace';
import { usePalaceSnapshot, usePalaceSnapshots } from './usePalaceSnapshot';
import PalaceDupPage from './PalaceDupPage';
import SummaryGuestsBlock from './SummaryGuestsBlock';
import MeetingPalaceProgress from './MeetingPalaceProgress';
import { useOS } from '../../context/OSContext';
import { isFictionMeeting, isMultiMeeting, meetingGuests } from '../../utils/meetingCast';

/**
 * 見面記錄閱讀頁的「整場總結」（plans/date-story-list.md）：整場總結、送進記憶宮殿、這場的段落總結。
 * 全螢幕，蓋在閱讀頁上面。
 */
const DateStorySummaryPage: React.FC<{
    story: DateStory;
    /** 好幾個人的見面：主角、主角那條線的見面訊息、你在這場叫什麼（總結也送給其他在場的人、照場景整理補寫；沒給就不畫那兩塊） */
    host?: CharacterProfile;
    messages?: Message[];
    userName?: string;
    /** 見面記錄那列的名字（沒取名照故事裡開始的那天）；沒給照現實的那天 */
    title?: string;
    busy: boolean;
    /** 這個角色開了記憶宮殿、設好 Embedding（沒開就不去宮殿裡核對） */
    palaceEnabled?: boolean;
    onBack: () => void;
    onWrite: () => void;
    onSend: () => void;
    /** 撞上很像的：還是存進去／算它已經在宮殿裡 */
    onForce?: () => void;
    onAccept?: () => void;
}> = ({ story, host, messages, userName, title, busy, palaceEnabled = false, onBack, onWrite, onSend, onForce, onAccept }) => {
    const { characters, memoryPalaceConfig, apiConfig } = useOS();
    const final = story.finalSummary;
    // 好幾個人的見面：其他在場的人的宮殿快照一次讀好（plans/meeting-merge.md 6.6）
    const multi = !!host && !!messages && isMultiMeeting(story) && !isFictionMeeting(story);
    const guestIds = multi ? meetingGuests(story).filter(id => {
        const c = characters.find(x => x.id === id);
        return !!c && !!resolveDatePalaceConfig(c, memoryPalaceConfig, apiConfig);
    }) : [];
    const { palaces, reload: reloadGuests } = usePalaceSnapshots(guestIds);
    const segments = [...(story.summaries || [])].sort((a, b) => a.fromMessageId - b.fromMessageId);
    // 宮殿裡實際有沒有（以前撞上很像的也會打勾）
    const { palace } = usePalaceSnapshot(story.charId, palaceEnabled);
    const [showDup, setShowDup] = useState(false);
    // 在這頁按送出、剛撞上很像的：直接打開比對頁（進來時就有的不自己跳）
    const seenDupAt = useRef(final?.palaceDup?.at);
    useEffect(() => {
        const at = final?.palaceDup?.at;
        if (at && at !== seenDupAt.current) setShowDup(true);
        seenDupAt.current = at;
    }, [final?.palaceDup?.at]);
    const finalState = final ? summaryPalaceState(final, palace) : 'none';
    const segmentNote = (state: ReturnType<typeof summaryPalaceState>) =>
        state === 'in' ? ' · 已在記憶宮殿' : state === 'missing' ? ' · 宮殿裡找不到這段' : state === 'dup' ? ' · 宮殿裡有很像的、沒存' : state === 'queued' ? ' · 排隊中，等一下會自動送進記憶宮殿' : '';
    return (
        <div className="absolute inset-0 z-[300] bg-slate-50 flex flex-col animate-slide-up" data-testid="date-story-summary">
            <div className="shrink-0 bg-white border-b border-slate-200" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="h-14 flex items-center gap-2 px-3">
                    <button onClick={onBack} aria-label="返回" className="p-2 rounded-full text-slate-600 hover:bg-slate-100"><CaretLeft size={22} /></button>
                    <div className="min-w-0">
                        <div className="font-bold text-slate-700 leading-tight">整場總結</div>
                        <div className="text-[11px] text-slate-400 truncate">{title || dateStoryLabel(story)}</div>
                    </div>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto p-4 space-y-4" style={{ paddingBottom: 'calc(var(--safe-bottom) + 1.5rem)' }}>
                <section className="rounded-2xl bg-white border border-slate-100 p-4">
                    {final ? (
                        <>
                            <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{final.text}</p>
                            <div className="mt-3 flex items-center justify-between gap-3">
                                <span className="text-[10px] text-slate-400">{formatDateHistoryTime(final.createdAt, true)} 寫的</span>
                                {finalState === 'in'
                                    ? <span className="text-[11px] font-bold text-emerald-500">✓ 已在記憶宮殿</span>
                                    : finalState === 'dup'
                                        ? <button onClick={() => setShowDup(true)} disabled={busy} data-testid="palace-dup-chip" className="text-[11px] font-bold text-amber-600 disabled:opacity-40">宮殿裡有很像的、沒存 ›</button>
                                        : (
                                            <span className="flex items-center gap-2">
                                                {finalState === 'missing' && <span className="text-[10px] text-amber-600">宮殿裡找不到這段</span>}
                                                {finalState === 'queued' && <span className="text-[10px] text-slate-400" data-testid="palace-queued">排隊中，等一下會自動送進去</span>}
                                                <button onClick={onSend} disabled={busy} className="text-[11px] font-bold text-blue-500 disabled:opacity-40">{busy ? '送出中…' : finalState === 'missing' ? '再送一次' : finalState === 'queued' ? '現在送' : '送進記憶宮殿'}</button>
                                            </span>
                                        )}
                            </div>
                            {multi && host && messages && (
                                <SummaryGuestsBlock host={host} story={story} messages={messages} userName={userName}
                                    palaceOf={id => palaces[id] ?? null} disabled={busy} onChanged={reloadGuests} />
                            )}
                        </>
                    ) : story.status === 'completed' ? (
                        <div className="text-center py-4 space-y-3">
                            <p className="text-xs text-slate-400">這場是直接結束的，還沒有整場總結。</p>
                            <button onClick={onWrite} disabled={busy} className="px-4 py-2 rounded-full bg-amber-50 text-amber-700 text-xs font-bold disabled:opacity-40">{busy ? '正在寫…' : '寫整場總結'}</button>
                        </div>
                    ) : (
                        <p className="text-center py-4 text-xs text-slate-400">這場還沒完結，完結的時候可以寫一份整場總結。</p>
                    )}
                </section>

                {multi && host && messages && (
                    <MeetingPalaceProgress host={host} story={story} messages={messages} userName={userName || ''} />
                )}

                {segments.length > 0 && (
                    <section className="space-y-2">
                        <h3 className="px-1 text-[11px] font-bold text-slate-400 tracking-wider">段落總結 · {segments.length} 段</h3>
                        {segments.map(seg => (
                            <div key={seg.id} className="rounded-2xl bg-white border border-slate-100 p-4">
                                <div className="text-[10px] text-slate-400 mb-1.5">{formatDateHistoryTime(seg.createdAt, true)} · {seg.messageCount} 則{segmentNote(summaryPalaceState(seg, palace))}</div>
                                <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">{seg.text}</p>
                                {multi && host && messages && (
                                    <SummaryGuestsBlock host={host} story={story} summary={seg} messages={messages} userName={userName}
                                        palaceOf={id => palaces[id] ?? null} disabled={busy} onChanged={reloadGuests} />
                                )}
                            </div>
                        ))}
                    </section>
                )}
            </div>
            {showDup && final?.palaceDup && (
                <PalaceDupPage title="整場總結" text={final.text} dup={final.palaceDup} busy={busy}
                    onBack={() => setShowDup(false)}
                    onForce={() => onForce?.()}
                    onAccept={() => { onAccept?.(); setShowDup(false); }}
                    onSend={onSend} />
            )}
        </div>
    );
};

export default DateStorySummaryPage;
