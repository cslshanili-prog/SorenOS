import React, { useEffect, useState } from 'react';
import { useOS } from '../../context/OSContext';
import type { CharacterProfile, DateStory } from '../../types';
import { DATE_STORY_UPDATED_EVENT, loadActiveDateStory } from '../../utils/dateStory';
import { chatHasStoryTime, makeDateClock, storyClock } from '../../utils/dateStoryTime';
import { resolveCharTimeZone } from '../../utils/timezone';
import { resolveCharCalendar, formatCalendarClock } from '../../utils/worldCalendar';
import { applyMeetingJump, meetingFollowerLines, meetingJumpHost, meetingJumps, undoMeetingJump, type MeetingFollowers } from '../../utils/timeJumpRun';
import { trackEvent } from '../../utils/analytics';
import TimeJumpPanel from '../common/TimeJumpPanel';
import DateStoryTimeSettings from './DateStoryTimeSettings';
import { isApartMeeting, meetingClockTz, meetingPlaceLabel } from '../../utils/meetingPlace';
import { MeetingLocalTimesList, useMeetingLocalRows } from './MeetingLocalTimes';

/**
 * 見面的「時間」頁（plans/time-jump.md）：右上選單「見面設定」下面那顆、見面設定裡的「時間」都開這頁。
 * 上面是時間跳轉（有進行中的故事才有），下面是原本見面設定裡的時間設定（真實／自定義／關閉 × 流動／靜止）。
 */

const Card: React.FC<{ title: string; defaultOpen?: boolean; children: React.ReactNode }> = ({ title, children }) => (
    <section className="bg-white rounded-2xl border border-slate-100 shadow-sm px-4 py-4">
        <h3 className="text-xs font-bold text-slate-400 mb-2">{title}</h3>
        {children}
    </section>
);

const DateTimePage: React.FC<{ char: CharacterProfile; onBack: () => void }> = ({ char, onBack }) => {
    const { updateCharacter: updateCharacterRaw, updateLine, addToast, characters, userProfileBase } = useOS();
    // char 是這場那條線的視圖：時間那幾格（chatTime、dateNextStoryTime）跟著線走，寫回那條線
    const updateCharacter = (id: string, patch: Partial<CharacterProfile>) => (id === char.id ? updateLine(char, patch) : updateCharacterRaw(id, patch));
    const [story, setStory] = useState<DateStory | null>(null);
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);
    useEffect(() => {
        let cancelled = false;
        const load = () => { loadActiveDateStory(char).then(next => { if (!cancelled) setStory(next); }).catch(() => {}); };
        load();
        window.addEventListener(DATE_STORY_UPDATED_EVENT, load);
        return () => { cancelled = true; window.removeEventListener(DATE_STORY_UPDATED_EVENT, load); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [char.id, char.activeDateStoryId]);

    // 大家在哪（utils/meetingPlace.ts）：跳轉照這場的鐘讀（同一個地方設了時區照那邊，其餘照主角那邊）
    const tz = story ? meetingClockTz(story, char) : resolveCharTimeZone(char);
    const timeline = resolveCharCalendar(char);
    const apart = isApartMeeting(story);
    const localRows = useMeetingLocalRows(char, story);
    // 好幾個人的見面：其他人的私聊也跟著這場的時間走（utils/timeJumpRun.ts 的 meetingFollowerLines）
    const followerLines = meetingFollowerLines(story, characters, userProfileBase);
    const followers: MeetingFollowers | undefined = followerLines.length ? { lines: followerLines, updateLine } : undefined;
    const followerChatNames = [...new Set(followerLines.filter(v => chatHasStoryTime(v)).map(v => v.name))];
    const host = meetingJumpHost(char, story);
    const clock = story ? makeDateClock(char, story) : null;
    const storyNow = host === 'none' ? null : (storyClock(clock)?.now ?? Date.now());
    const disabledReason = !story
        ? '還沒開始故事：開始之後才能跳時間。下面的設定是下一場故事的。'
        : '這場故事的時間關著（純架空），沒有時間可以跳。要跳先在下面把時間打開。';
    const scopeNote = host === 'chat'
        ? `見面跟著私聊的時間走，私聊也會一起跳：回私聊時${char.name}也知道過了多久。`
        : host === 'story'
            ? (story?.fiction === true ? '只跳這場（這場是演的，戲裡過了多久不算私聊的）。'
                : chatHasStoryTime(char) ? `這場自己設了時間；往前跳時私聊也跟著跳到同一刻（私聊已經比較晚就不動），見面結束時私聊也會接上這場的時間。`
                    : '只跳這場見面，私聊照現實走、不跟著跳。')
            : undefined;
    const followNote = host !== 'none' && story?.fiction !== true && followerChatNames.length
        ? `${followerChatNames.join('、')}的私聊也是故事時間，會一起往前跳、見面結束時接上。`
        : '';
    const placeNote = story && tz !== resolveCharTimeZone(char) ? `這場在${meetingPlaceLabel(story, char).replace(/^同一個地方：/, '')}，時間照那邊。` : '';
    const apartNote = apart ? `大家各在各的地方：跳轉照${char.name}那邊的時間，其他人那邊一起往前。` : '';
    const fullScopeNote = [placeNote, apartNote, scopeNote, followNote].filter(Boolean).join('') || undefined;

    return (
        <div className="h-full w-full bg-slate-50 flex flex-col" data-date-time-page>
            <div className="min-h-16 flex items-center justify-between px-4 pb-2 border-b border-slate-200 bg-white shrink-0 z-20" style={{ paddingTop: 'max(0.5rem, var(--safe-top))' }}>
                <button onClick={onBack} className="p-2 -ml-2 text-slate-600 active:scale-95 transition-transform" aria-label="返回">
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                </button>
                <span className="font-bold text-slate-700">時間</span>
                <div className="w-8"></div>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-5" style={{ paddingBottom: 'calc(var(--safe-bottom) + 2rem)' }}>
                <Card title="時間跳轉">
                    <TimeJumpPanel
                        storyNow={storyNow}
                        tz={tz}
                        timeline={timeline}
                        disabledReason={disabledReason}
                        scopeNote={fullScopeNote}
                        jumps={meetingJumps(char, story, followerLines).filter(j => !j.storyId || j.storyId === story?.id)}
                        onJump={async to => {
                            if (!story) return;
                            const done = await applyMeetingJump({ char, story, to, by: 'user', updateCharacter, followers });
                            if (!done) { addToast('這場故事現在不能跳時間', 'error'); return; }
                            trackEvent('时间跳转', { 场景: '见面', 来源: '手动', 私聊一起跳: done.host === 'chat' || done.chatJump ? '是' : '否', 其他人跟着跳: done.followed?.length ? '是' : '否' });
                            addToast(`故事時間跳到 ${formatCalendarClock(to, tz, timeline)}${done.followed?.length ? `（${done.followed.join('、')}的私聊也跟著跳）` : ''}`, 'success');
                        }}
                        onUndo={async jump => {
                            const ok = await undoMeetingJump({ char, storyId: story?.id, jumpId: jump.id, updateCharacter, followers });
                            addToast(ok ? (jump.kind ? '已撤回這次改動' : '已撤回這次跳轉') : '找不到這次跳轉', ok ? 'success' : 'error');
                        }}
                    />
                </Card>
                {apart && localRows.length > 0 && (
                    <Card title="大家那邊現在幾點">
                        <p className="text-[10px] text-slate-400 mb-2 leading-relaxed">各在各的地方（線上）：這場的時間是{char.name}那邊的，其他人照各自的時區換。</p>
                        <MeetingLocalTimesList rows={localRows} hostId={char.id} />
                    </Card>
                )}
                <DateStoryTimeSettings char={char} story={story} updateCharacter={updateCharacter} addToast={addToast} Section={Card} />
            </div>
        </div>
    );
};

export default DateTimePage;
