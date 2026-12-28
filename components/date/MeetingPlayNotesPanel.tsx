import React, { useCallback, useEffect, useState } from 'react';
import type { CharacterProfile, DateStory } from '../../types';
import { useOS } from '../../context/OSContext';
import { dateSummaryApiSource, resolveDateSummaryApi } from '../../utils/dateSummary';
import { dateChatApiFor } from '../../utils/dateStoryApi';
import { meetingPlayNotesAutoOn } from '../../utils/meetingPlayMemory';
import { useMeetingMasks } from './meetingMasks';
import {
    loadMeetingPlayNotesState, MEETING_PLAY_NOTES_EVENT, meetingPlayNotesStatus, subscribeMeetingPlayNotes, writeMeetingPlayNotes,
    type MeetingPlayActorState, type MeetingPlayNotesStatus,
} from './meetingPlayNotesRun';
import TokenImg from '../os/TokenImg';

/**
 * 見面設定「這場見面」裡演的那場的「演後筆記」（plans/meeting-merge.md 7.4）：
 * 自動開關、現在寫一則、各演員寫到哪（點開看最近一則）。
 */
const MeetingPlayNotesPanel: React.FC<{
    /** 這場的主角 */
    char: CharacterProfile;
    story: DateStory;
    onToggleAuto: () => void;
    addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ char, story, onToggleAuto, addToast }) => {
    const { characters, userProfileBase, apiConfig, memoryPalaceConfig, apiPresets } = useOS();
    const masks = useMeetingMasks();
    const [rows, setRows] = useState<MeetingPlayActorState[] | null>(null);
    const [status, setStatus] = useState<MeetingPlayNotesStatus>(() => meetingPlayNotesStatus(story.id));
    const [openId, setOpenId] = useState<string | null>(null);
    const auto = meetingPlayNotesAutoOn(story);

    const reload = useCallback(() => {
        void loadMeetingPlayNotesState(story, characters).then(setRows).catch(() => setRows([]));
    }, [story, characters]);

    useEffect(() => { reload(); }, [reload]);
    useEffect(() => subscribeMeetingPlayNotes(story.id, next => {
        setStatus(next);
        if (!next.running) reload();
    }), [story.id, reload]);
    useEffect(() => {
        const onWritten = (e: Event) => { if ((e as CustomEvent).detail?.storyId === story.id) reload(); };
        window.addEventListener(MEETING_PLAY_NOTES_EVENT, onWritten);
        return () => window.removeEventListener(MEETING_PLAY_NOTES_EVENT, onWritten);
    }, [story.id, reload]);

    const pendingTotal = (rows || []).reduce((sum, r) => sum + r.pending, 0);
    const writeNow = async () => {
        const host = characters.find(c => c.id === story.charId) || char;
        // 記憶副 API 填好了用它，沒有用這一場的模型（沒另外選就是主角的對話模型，2026-12-23 Liora）
        const light = dateSummaryApiSource(memoryPalaceConfig?.lightLLM) === 'memory';
        const api = resolveDateSummaryApi(memoryPalaceConfig?.lightLLM, host, apiConfig, dateChatApiFor(host, story, apiConfig, apiPresets || []).api);
        if (!api.baseUrl || (!light && !api.apiKey)) { addToast('還沒設好記憶副 API 或對話 API，寫不了', 'error'); return; }
        const out = await writeMeetingPlayNotes({
            story, characters, profileBase: userProfileBase, masks, api, trigger: '手动',
        });
        if (!out.attempted) { addToast('正在寫，或已經寫到最新了', 'info'); return; }
        if (out.done.length && !out.failed.length) addToast(`${out.done.join('、')}寫好了演後筆記`, 'success');
        else if (out.done.length) addToast(`${out.done.join('、')}寫好了；${out.failed.join('、')}沒寫成，可以再按一次`, 'info');
        else addToast(`演後筆記沒寫成${out.error ? `（${out.error}）` : ''}，可以再按一次`, 'error');
    };

    return (
        <div className="space-y-3 pt-1 border-t border-amber-200/70" data-testid="date-meeting-play-notes">
            <div className="flex items-center justify-between gap-3 pt-2">
                <div className="min-w-0">
                    <div className="text-sm text-slate-700 font-bold">演後筆記</div>
                    <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">每位演員寫一則「一起演過的戲」，落在 TA 私聊裡，之後聊天會記得這次一起演過；戲裡的事不會當成真的。開著：你離開見面、完結時寫，演的時候某位累積 12 段也先補一則。</p>
                </div>
                <button
                    type="button"
                    data-testid="date-meeting-play-auto"
                    aria-pressed={auto}
                    onClick={onToggleAuto}
                    className={`w-12 h-7 rounded-full transition-colors relative shrink-0 ${auto ? 'bg-primary' : 'bg-slate-200'}`}
                >
                    <div className={`absolute top-0.5 left-0 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${auto ? 'translate-x-5' : 'translate-x-0.5'}`}></div>
                </button>
            </div>

            <div className="space-y-1.5" data-testid="date-meeting-play-actors">
                {rows === null && <div className="text-[11px] text-slate-400">讀取中…</div>}
                {rows && rows.length === 0 && <div className="text-[11px] text-slate-400">還沒演到東西。</div>}
                {(rows || []).map(row => {
                    const open = openId === row.actorId;
                    const writing = status.running;
                    return (
                        <div key={row.actorId} className="rounded-xl bg-white/80 border border-amber-100" data-testid="date-meeting-play-actor" data-actor-id={row.actorId}>
                            <button type="button" disabled={!row.latest} onClick={() => setOpenId(open ? null : row.actorId)}
                                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-left disabled:cursor-default">
                                {row.avatar
                                    ? <TokenImg value={row.avatar} alt="" className="w-7 h-7 rounded-full object-cover shrink-0" />
                                    : <div className="w-7 h-7 rounded-full bg-amber-100 text-amber-700 text-[11px] font-bold flex items-center justify-center shrink-0">{row.name.slice(0, 1)}</div>}
                                <div className="min-w-0 flex-1">
                                    <div className="text-[12px] font-bold text-slate-700 truncate">{row.name}</div>
                                    <div className="text-[10px] text-slate-400" data-testid="date-meeting-play-progress">
                                        {row.recapCount ? `寫過 ${row.recapCount} 則` : '還沒寫過'}
                                        {row.pending ? ` · 還有 ${row.pending} 段沒寫進去` : row.recapCount ? ' · 寫到最新了' : ''}
                                        {writing && row.pending ? ' · 寫的時候一起' : ''}
                                    </div>
                                </div>
                                {row.latest && <span className="text-[10px] text-amber-600 font-bold shrink-0">{open ? '收起' : '看最近一則'}</span>}
                            </button>
                            {open && row.latest && (
                                <p className="px-3 pb-2.5 text-[11px] text-slate-600 leading-relaxed whitespace-pre-wrap" data-testid="date-meeting-play-latest">{row.latest.content}</p>
                            )}
                        </div>
                    );
                })}
            </div>

            <button
                type="button"
                data-testid="date-meeting-play-write"
                disabled={status.running || pendingTotal === 0}
                onClick={() => void writeNow()}
                className="w-full h-9 rounded-xl bg-amber-500 text-white text-[12px] font-bold active:opacity-80 disabled:bg-slate-200 disabled:text-slate-400"
            >
                {status.running ? '正在寫演後筆記…' : pendingTotal === 0 ? '都寫到最新了' : '現在寫一則'}
            </button>
        </div>
    );
};

export default MeetingPlayNotesPanel;
