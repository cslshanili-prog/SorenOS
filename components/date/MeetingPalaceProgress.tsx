import React, { useEffect, useState } from 'react';
import type { CharacterProfile, DateStory, Message } from '../../types';
import { useOS } from '../../context/OSContext';
import { trackEvent } from '../../utils/analytics';
import { resolveDatePalaceConfig } from '../../utils/dateSummaryPalace';
import { extractDateStoryToPalace } from '../../utils/dateStoryPalace';
import { loadMeetingPalaceProgress, type MeetingPalacePerson } from '../../utils/meetingPalace';
import { isFictionMeeting, isMultiMeeting } from '../../utils/meetingCast';
import { DATE_STORY_UPDATED_EVENT } from '../../utils/dateStory';

/**
 * 好幾個人的見面：照場景整理替每個在場的人寫到哪了（plans/meeting-merge.md 6.6）。
 * 整理的時候還沒開記憶宮殿、後來才開的人，在這裡補寫他在場、還沒寫的那段（只補寫，新的那段等完結時一起寫）。
 * 這場還沒整理過、不是好幾個角色、演的那場不畫。
 */
const MeetingPalaceProgress: React.FC<{
    host: CharacterProfile;
    story: DateStory;
    messages: Message[];
    userName: string;
}> = ({ host, story, messages, userName }) => {
    const { characters, memoryPalaceConfig, apiConfig, addToast } = useOS();
    const [people, setPeople] = useState<MeetingPalacePerson[] | null>(null);
    const [tick, setTick] = useState(0);
    const [busy, setBusy] = useState(false);
    const active = isMultiMeeting(story) && !isFictionMeeting(story) && ((story.palaceExtractedThroughId ?? 0) > 0 || story.status === 'completed');
    useEffect(() => {
        if (!active) { setPeople(null); return; }
        let cancelled = false;
        loadMeetingPalaceProgress({ story, characters, messages, configFor: c => resolveDatePalaceConfig(c, memoryPalaceConfig, apiConfig) })
            .then(list => { if (!cancelled) setPeople(list); })
            .catch(() => { if (!cancelled) setPeople(null); });
        return () => { cancelled = true; };
    }, [active, story, characters, messages, memoryPalaceConfig, apiConfig, tick]);
    useEffect(() => {
        const reload = () => setTick(n => n + 1);
        window.addEventListener(DATE_STORY_UPDATED_EVENT, reload);
        return () => window.removeEventListener(DATE_STORY_UPDATED_EVENT, reload);
    }, []);
    if (!active || !people?.length) return null;
    const behind = people.filter(p => p.state === 'behind');
    const catchUp = async () => {
        if (busy || !behind.length) return;
        setBusy(true);
        try {
            const outcome = await extractDateStoryToPalace({
                char: host, story, messages, config: resolveDatePalaceConfig(host, memoryPalaceConfig, apiConfig), userName,
                characters, configFor: c => resolveDatePalaceConfig(c, memoryPalaceConfig, apiConfig),
                // 沒完結：只補寫晚開宮殿的人，新的那段留給完結時；完結了：該寫的一起寫
                ...(story.status === 'completed' ? {} : { catchUpOnly: true }),
            });
            const names = behind.map(p => p.char.name).join('、');
            if (outcome === 'stored') addToast(`替${names}補寫好了`, 'success');
            else if (outcome === 'nothing') addToast(`${names}在場的那幾段沒有要記的`, 'info');
            else if (outcome === 'busy') addToast('這場正在整理，等一下再補寫', 'info');
            else addToast('補寫沒成功，等一下再試', 'error');
            trackEvent('见面多人记忆', { 人数: behind.length >= 3 ? '3+' : String(behind.length), 结果: outcome === 'stored' ? '补写' : outcome === 'nothing' ? '没有' : '失败' });
        } finally {
            setBusy(false);
            setTick(n => n + 1);
        }
    };
    return (
        <div className="rounded-xl border border-slate-100 bg-slate-50 p-3 space-y-1" data-testid="meeting-palace-progress">
            <div className="text-[11px] font-bold text-slate-500">照場景整理進記憶宮殿</div>
            {people.map(p => (
                <div key={p.char.id} className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-slate-600 truncate">{p.char.name}</span>
                    <span className={p.state === 'done' ? 'text-emerald-500 font-bold' : p.state === 'behind' ? 'text-amber-600' : 'text-slate-400'}>
                        {p.state === 'done' ? '✓ 寫好了'
                            : p.state === 'behind' ? `還有 ${p.missing} 則沒寫`
                            : p.missing > 0 ? `沒開記憶宮殿（${p.missing} 則沒寫）` : '沒開記憶宮殿'}
                    </span>
                </div>
            ))}
            <p className="text-[10px] text-slate-400 leading-relaxed">每個人只寫自己在場的那幾段、用自己的角度寫。整理的時候還沒開記憶宮殿的人，開了之後可以回來補寫。</p>
            {behind.length > 0 && (
                <div className="flex justify-end">
                    <button onClick={() => void catchUp()} disabled={busy} data-testid="meeting-palace-catchup"
                        className="text-[11px] text-primary font-bold disabled:opacity-40">{busy ? '補寫中…' : `替${behind.map(p => p.char.name).join('、')}補寫`}</button>
                </div>
            )}
        </div>
    );
};

export default MeetingPalaceProgress;
