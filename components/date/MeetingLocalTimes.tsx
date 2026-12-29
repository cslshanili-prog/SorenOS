import React from 'react';
import type { CharacterProfile, DateStory } from '../../types';
import { useOS } from '../../context/OSContext';
import { storyClockFor } from '../../utils/dateStory';
import { meetingCast } from '../../utils/meetingCast';
import { meetingLinePersonaKey, resolveMeetingPresence } from '../../utils/meetingPresence';
import { meetingLocalTimes, youPlaceOf, type MeetingLocalTime } from '../../utils/meetingPlace';
import { profileForPersonaKey } from '../../utils/userPersona';
import { useMeetingMasks } from './meetingMasks';

/**
 * 各在各的地方時（utils/meetingPlace.ts），每個人那邊現在幾點的小表：見面設定「大家在哪」、時間頁都放。
 * 給你看的，一律寫到分鐘（不管角色的時間感知）；這場時間關著就只寫在哪。
 */

/** 這場的名單（角色＋在場的你）照這場的時鐘，每個人那邊現在幾點 */
export function useMeetingLocalRows(host: CharacterProfile, story: DateStory | null): MeetingLocalTime[] {
    const { characters, userProfileBase } = useOS();
    const masks = useMeetingMasks();
    if (!story) return [];
    const clock = storyClockFor(host, story);
    const actors = meetingCast(story).flatMap(id => {
        const c = id === host.id ? host : characters.find(x => x.id === id);
        return c ? [c] : [];
    });
    const lineKey = meetingLinePersonaKey(story, host, userProfileBase);
    const present = resolveMeetingPresence(story, lineKey, userProfileBase, characters, masks);
    const you = present.map(p => (p.personaKey ? youPlaceOf(profileForPersonaKey(userProfileBase, p.personaKey), p.name) : { name: p.name }));
    return meetingLocalTimes({ now: clock ? clock.now : Date.now(), host, actors, you, timeOn: !!clock, precise: true });
}

export const MeetingLocalTimesList: React.FC<{ rows: MeetingLocalTime[]; hostId: string }> = ({ rows, hostId }) => (
    <ul className="rounded-xl bg-slate-50 border border-slate-100 divide-y divide-slate-100" data-testid="meeting-local-times">
        {rows.map((row, i) => (
            <li key={`${row.id || 'you'}-${i}`} className="flex items-baseline justify-between gap-3 px-3 py-2">
                <div className="min-w-0">
                    <span className="text-xs font-bold text-slate-700">{row.name}</span>
                    {row.you && <span className="ml-1 text-[10px] text-slate-400">（你）</span>}
                    {row.id === hostId && <span className="ml-1 text-[10px] text-primary/70">基準</span>}
                    {row.where && <span className="ml-1.5 text-[10px] text-slate-400">{row.where}</span>}
                </div>
                <span className="shrink-0 text-[11px] text-slate-500 tabular-nums">{row.text || '—'}</span>
            </li>
        ))}
    </ul>
);
