import React, { useState } from 'react';
import { CaretRight } from '@phosphor-icons/react';
import type { CharacterProfile, DateStory, StoryTheaterMaskSelection } from '../../types';
import { patchDateStory } from '../../utils/dateStory';
import { isFictionMeeting, isMultiMeeting, meetingCast, meetingCastAuto } from '../../utils/meetingCast';
import { meetingLinePersonaKey, meetingPresenceSelections, meetingYouLabel, presenceToStore, resolveMeetingPresence } from '../../utils/meetingPresence';
import { trackEvent } from '../../utils/analytics';
import { useOS } from '../../context/OSContext';
import { MeetingPresencePickerPage, PresenceFace } from './MeetingPresencePicker';
import { useMeetingMasks } from './meetingMasks';
import MeetingPlayNotesPanel from './MeetingPlayNotesPanel';
import { meetingPlayNotesAutoOn } from '../../utils/meetingPlayMemory';
import { COMMON_TIMEZONES, resolveCharTimeZone, tzShortLabel } from '../../utils/timezone';
import { resolveCharCalendar, isFictionalCalendar } from '../../utils/worldCalendar';
import { MeetingLocalTimesList, useMeetingLocalRows } from './MeetingLocalTimes';

/**
 * 見面設定「這場見面」（plans/meeting-merge.md 第 6 節）：跟著進行中的這場走，存在 DateStory 上。
 * 一對一也能先設好，之後加人就照這份；沒有進行中的那場就不出現。
 */
const RECENT_OPTIONS: { value: number | undefined; label: string }[] = [
    { value: undefined, label: '照各自設定' },
    { value: 0, label: '不帶' },
    { value: 10, label: '10 則' },
    { value: 20, label: '20 則' },
    { value: 40, label: '40 則' },
    { value: 80, label: '80 則' },
];

/** 「同一個地方」能選的時區：常用清單再補台北、香港（清單裡只有北京 / 上海） */
const PLACE_ZONES = [{ id: 'Asia/Taipei', label: '台北 (UTC+8)' }, { id: 'Asia/Hong_Kong', label: '香港 (UTC+8)' }, ...COMMON_TIMEZONES];

const DateMeetingSettings: React.FC<{
    /** 這場的主角（這條線的那張角色卡） */
    char: CharacterProfile;
    story: DateStory | null;
    Section: React.FC<{ title: string; defaultOpen?: boolean; children: React.ReactNode }>;
    addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ char, story, Section, addToast }) => {
    const { characters, userProfileBase } = useOS();
    const [picking, setPicking] = useState(false);
    const masks = useMeetingMasks();
    const localRows = useMeetingLocalRows(char, story);
    if (!story) return null;
    const multi = isMultiMeeting(story);
    // 這場是演的（plans/meeting-merge.md 7.3）：開始之後不能改；演員帶不帶記憶可以改
    const fiction = isFictionMeeting(story);
    const carry = story.carryMemory === true;
    // 在場的你（plans/meeting-merge.md 7.2）：沒設過＝這條線那張卡
    const lineKey = meetingLinePersonaKey(story, char, userProfileBase);
    const present = resolveMeetingPresence(story, lineKey, userProfileBase, characters, masks);
    const presenceSet = Array.isArray(story.presence);
    const castChars = meetingCast(story).flatMap(id => {
        const c = id === char.id ? char : characters.find(x => x.id === id);
        return c ? [c] : [];
    });
    const savePresence = async (selections: StoryTheaterMaskSelection[]) => {
        setPicking(false);
        const stored = presenceToStore(selections, lineKey, userProfileBase, presenceSet);
        if (!presenceSet && !stored) return;
        try {
            await patchDateStory(story.id, { presence: stored });
            trackEvent('见面在场的你', { 人数: !stored || stored.length === 1 ? '1' : stored.length === 0 ? '旁观' : stored.length === 2 ? '2' : '3+', 来源: '设定' });
            addToast(stored && stored.length === 0 ? '從下一段起旁觀：你寫的是旁白和指示' : '在場的你改好了，從下一段起', 'success');
        } catch (e: any) {
            addToast(`沒存成：${e?.message || e}`, 'error');
        }
    };
    const castAuto = meetingCastAuto(story);
    const knowledge = story.returnKnowledge === 'gist' ? 'gist' : 'told';
    const recent = typeof story.actorRecentLimit === 'number' && story.actorRecentLimit >= 0 ? Math.floor(story.actorRecentLimit) : undefined;

    // 大家在哪（utils/meetingPlace.ts）：沒設＝同一個地方、照主角那邊
    const placeMode = story.place?.mode === 'apart' ? 'apart' : 'together';
    const placeTz = story.place?.mode === 'together' ? story.place.tz : undefined;
    const hostTz = resolveCharTimeZone(char);
    const hasCalendar = isFictionalCalendar(resolveCharCalendar(char));
    const hostTzLabel = hostTz ? tzShortLabel(hostTz) : '跟設備';
    const savePlace = (mode: 'together' | 'apart', tz?: string) => {
        const place: DateStory['place'] = mode === 'apart' ? { mode: 'apart' } : tz && tz !== hostTz ? { mode: 'together', tz } : undefined;
        void save({ place }, '大家在哪');
    };

    const save = async (patch: Partial<DateStory>, setting: '人来去' | '回来知道多少' | '最近私聊' | '演员记忆' | '演后笔记自动' | '大家在哪') => {
        try {
            await patchDateStory(story.id, patch);
            trackEvent('见面这场设定', { 设定: setting, 人数: multi ? '多人' : '一对一' });
        } catch (e: any) {
            addToast(`沒存成：${e?.message || e}`, 'error');
        }
    };

    const chip = (active: boolean) => `px-3 h-8 rounded-full text-[11px] font-bold transition-colors ${active ? 'bg-primary text-white' : 'bg-slate-100 text-slate-500 active:bg-slate-200'}`;

    return (
        <Section title="這場見面 (This meeting)">
            <div className="space-y-5" data-testid="date-meeting-settings">
                <p className="text-[10px] text-slate-400 leading-relaxed">
                    {multi ? '跟著現在這場走，換一場見面要重設。' : '現在是一對一；先設好，之後在見面裡「加人」就照這份。換一場見面要重設。'}
                </p>

                {fiction && (
                    <div className="rounded-2xl bg-amber-50 border border-amber-200 p-3 space-y-3" data-testid="date-meeting-fiction">
                        <div>
                            <div className="text-sm text-amber-800 font-bold">這場是演的</div>
                            <p className="text-[10px] text-amber-700/80 mt-0.5 leading-relaxed">大家在演一齣戲：戲裡的身份、情節、關係都是演的，不當成誰的真實經歷、不評情緒和好感（演員只會記得「一起演過這齣戲」，見下面的演後筆記）。開始之後不能改成真的見面。</p>
                        </div>
                        <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                                <div className="text-sm text-slate-700 font-bold">演員帶著自己的記憶</div>
                                <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">開著：演員記得現實裡跟你的事（召回、最近私聊、印象、關係），但知道那是戲外的事。關著：只帶人設、世界觀和說話方式。從下一段起。</p>
                            </div>
                            <button
                                type="button"
                                data-testid="date-meeting-carry"
                                aria-pressed={carry}
                                onClick={() => void save({ carryMemory: carry ? undefined : true }, '演员记忆')}
                                className={`w-12 h-7 rounded-full transition-colors relative shrink-0 ${carry ? 'bg-primary' : 'bg-slate-200'}`}
                            >
                                <div className={`absolute top-0.5 left-0 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${carry ? 'translate-x-5' : 'translate-x-0.5'}`}></div>
                            </button>
                        </div>
                        <MeetingPlayNotesPanel
                            char={char}
                            story={story}
                            addToast={addToast}
                            onToggleAuto={() => void save({ playMemoryAuto: meetingPlayNotesAutoOn(story) ? false : undefined }, '演后笔记自动')}
                        />
                    </div>
                )}

                <button type="button" data-testid="date-meeting-presence" onClick={() => setPicking(true)}
                    className="w-full flex items-center justify-between gap-3 text-left active:opacity-70">
                    <div className="min-w-0">
                        <div className="text-sm text-slate-700 font-bold">在場的你</div>
                        <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">
                            {present.length === 0
                                ? '旁觀：你不在場，寫的是旁白和指示，角色們過自己的時間。'
                                : present.length >= 2
                                    ? `${meetingYouLabel(present)}同時在場，每段選是誰寫的；角色照自己認識的卡看你們。`
                                    : `${present[0].name}${presenceSet && present[0].personaKey !== lineKey ? (present[0].personaKey ? '（不是這條線那張卡）' : '（戲裡的人物）') : ''}。${fiction ? '可以選身份卡、你演的角色或原創人物，好幾個一起；一個都不選＝旁觀。' : '可以多選幾張身份卡，或一張都不選＝旁觀。'}`}
                        </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                        {present.length === 0
                            ? <span className="text-[11px] font-bold text-slate-400">旁觀</span>
                            : present.slice(0, 3).map(p => <PresenceFace key={p.key} name={p.name} avatar={p.avatar} className="w-6 h-6 -ml-1 first:ml-0 ring-2 ring-white" />)}
                        <CaretRight size={14} className="text-slate-300" />
                    </div>
                </button>

                <div data-testid="date-meeting-place">
                    <div className="text-sm text-slate-700 font-bold">大家在哪</div>
                    <p className="text-[10px] text-slate-400 mt-0.5 mb-2 leading-relaxed">
                        同一個地方：大家在同一處見面，時間照{placeTz ? tzShortLabel(placeTz) : `${char.name}那邊`}。各在各的地方：在線上見（視訊、通話、線上會議），每個人照自己那邊的時間，記憶的日期也照自己那邊；這場設的時間是{char.name}那邊的。{multi ? '' : '一對一時照' + char.name + '那邊；之後加人就照這份。'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" data-testid="date-meeting-place-together" className={chip(placeMode === 'together')}
                            onClick={() => placeMode !== 'together' && savePlace('together')}>同一個地方</button>
                        <button type="button" data-testid="date-meeting-place-apart" className={chip(placeMode === 'apart')}
                            onClick={() => placeMode !== 'apart' && savePlace('apart')}>各在各的地方（線上）</button>
                    </div>
                    {placeMode === 'together' && !hasCalendar && (
                        <div className="mt-3">
                            <label className="text-[10px] font-bold text-slate-400 mb-1 block" htmlFor="date-meeting-place-tz">在哪裡（時區）</label>
                            <select id="date-meeting-place-tz" data-testid="date-meeting-place-tz" value={placeTz || ''}
                                onChange={e => savePlace('together', e.target.value || undefined)}
                                className="w-full bg-slate-50 border border-slate-100 focus:border-primary/30 rounded-xl px-3 py-2 text-sm text-slate-700 outline-none appearance-none">
                                <option value="">照{char.name}那邊（{hostTzLabel}）</option>
                                {PLACE_ZONES.filter(z => z.id !== hostTz).map(z => <option key={z.id} value={z.id}>{z.label}</option>)}
                            </select>
                            <p className="text-[10px] text-slate-400 mt-1 leading-relaxed">例如大家一起飛去巴黎：時間頁照巴黎的時間填、角色看到的也是巴黎的時間。</p>
                        </div>
                    )}
                    {placeMode === 'apart' && localRows.length > 0 && (
                        <div className="mt-3 space-y-1">
                            <div className="text-[10px] font-bold text-slate-400">現在各自那邊是</div>
                            <MeetingLocalTimesList rows={localRows} hostId={char.id} />
                        </div>
                    )}
                </div>

                <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <div className="text-sm text-slate-700 font-bold">AI 能讓人來去</div>
                        <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">開著：AI 可以照劇情讓在場的人先離開、離開的人回來（那段底下有一條線，按「撤回」改回去）。關著：只有你能改名單。</p>
                    </div>
                    <button
                        type="button"
                        data-testid="date-meeting-cast-auto"
                        onClick={() => void save({ castAuto: castAuto ? false : undefined }, '人来去')}
                        className={`w-12 h-7 rounded-full transition-colors relative shrink-0 ${castAuto ? 'bg-primary' : 'bg-slate-200'}`}
                    >
                        <div className={`absolute top-0.5 left-0 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${castAuto ? 'translate-x-5' : 'translate-x-0.5'}`}></div>
                    </button>
                </div>

                <div>
                    <div className="text-sm text-slate-700 font-bold">回來的人知道多少</div>
                    <p className="text-[10px] text-slate-400 mt-0.5 mb-2 leading-relaxed">先離開又回來的人，對錯過的那段知道多少。</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" data-testid="date-meeting-knowledge-told" className={chip(knowledge === 'told')}
                            onClick={() => void save({ returnKnowledge: undefined }, '回来知道多少')}>只知道別人告訴 TA 的</button>
                        <button type="button" data-testid="date-meeting-knowledge-gist" className={chip(knowledge === 'gist')}
                            onClick={() => void save({ returnKnowledge: 'gist' }, '回来知道多少')}>大概知道發生了什麼</button>
                    </div>
                </div>

                {(!fiction || carry) && <div>
                    <div className="text-sm text-slate-700 font-bold">每位帶幾則最近私聊</div>
                    <p className="text-[10px] text-slate-400 mt-0.5 mb-2 leading-relaxed">好幾個人的時候，每位角色（主角也是）的檔案裡帶幾則 TA 跟你最近的私聊（這場以外）。照各自設定＝照那個角色自己聊天設定的上下文範圍。</p>
                    <div className="flex flex-wrap gap-2">
                        {RECENT_OPTIONS.map(option => (
                            <button key={option.label} type="button" data-testid={`date-meeting-recent-${option.value ?? 'auto'}`} className={chip(recent === option.value)}
                                onClick={() => void save({ actorRecentLimit: option.value }, '最近私聊')}>{option.label}</button>
                        ))}
                    </div>
                </div>}
            </div>
            {picking && (
                <MeetingPresencePickerPage
                    host={char}
                    cast={castChars}
                    profileBase={userProfileBase}
                    lineKey={lineKey}
                    initial={meetingPresenceSelections(story, lineKey)}
                    started
                    fiction={fiction}
                    carryMemory={carry}
                    characters={characters}
                    onCancel={() => setPicking(false)}
                    onDone={selections => void savePresence(selections)}
                />
            )}
        </Section>
    );
};

export default DateMeetingSettings;
