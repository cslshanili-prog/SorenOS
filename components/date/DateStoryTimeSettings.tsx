import React, { useEffect, useState } from 'react';
import type { CharacterProfile, DateStory, DateStoryTime } from '../../types';
import { patchDateStory } from '../../utils/dateStory';
import { formatStoryClock, isDefaultStoryTime, storyTimeIsOwn } from '../../utils/dateStoryTime';
import { charWorldTime, followsWorldTime, lineChatTime } from '../../utils/worldTime';
import { backfillOption, templateFromTime, timeModeView } from '../../utils/timeModeEdit';
import { resolveCharTimeZone, tzShortLabel } from '../../utils/timezone';
import { isApartMeeting, meetingClockTz } from '../../utils/meetingPlace';
import { resolveCharCalendar } from '../../utils/worldCalendar';
import TimeModeFields from '../common/TimeModeFields';

// 見面設定的「時間」：真實／自定義／關閉 × 流動／靜止 × 故事裡現在幾點（欄位本身在 components/common/TimeModeFields.tsx）。
// 進行中的故事改這場的：改了都是從改的那一刻起，之前的訊息照原本的時間（utils/timeModeEdit.ts）；
// 沒有進行中的故事就是下一場的範本，開新故事時從故事開始那一刻起算。
// 「關閉」取代了角色卡上舊的「線下時間感知」開關：舊資料還是 false 的，這裡顯示成關閉；改過一次來源就清掉舊開關。
// 見面沒另外設就跟著私聊的時鐘（plans/time-system.md 第 6 節）；在這裡改過就不跟了，「改回跟著私聊」能清掉。

interface Props {
    char: CharacterProfile;
    story: DateStory | null;
    updateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
    addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
    Section: React.FC<{ title: string; defaultOpen?: boolean; children: React.ReactNode }>;
}

const DateStoryTimeSettings: React.FC<Props> = ({ char, story, updateCharacter, addToast, Section }) => {
    const tz = resolveCharTimeZone(char);
    const timeline = resolveCharCalendar(char);
    const legacyOff = char.dateTimeAwarenessEnabled === false;
    const own = storyTimeIsOwn(char, story);
    // 私聊的時間設定（私聊沒設、世界設了自定義時間的是世界那份，utils/worldTime.ts）
    const chatNow = lineChatTime(char);
    const viaWorld = followsWorldTime(char) ? charWorldTime(char) : null;
    const followingChat = !own && !legacyOff && !!chatNow && chatNow.source !== 'off';
    const template = !story;
    const realNow = Date.now();
    // 跟著私聊：進行中的這場抄私聊那份（連同起算點與紀錄，之前的訊息照原本的時間）；下一場抄私聊現在的樣子
    const saved: DateStoryTime | undefined = (story ? story.time : char.dateNextStoryTime)
        ?? (legacyOff ? { source: 'off', flow: 'flowing' }
            : followingChat ? (template ? templateFromTime(chatNow, { tz, timeline, realNow }) : chatNow)
                : undefined);
    // 每 30 秒走一次
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);
    const view = timeModeView(saved, { tz, timeline, realNow, template });
    // 好幾個人的見面在同一個地方、設了那邊的時區（utils/meetingPlace.ts）：「現在是」照那邊填、照那邊顯示
    const clockTz = story ? meetingClockTz(story, char) : tz;
    const placeTz = clockTz !== tz ? clockTz : undefined;
    const apart = isApartMeeting(story);
    const nowText = formatStoryClock({ now: view.now }, clockTz, timeline);
    const whose = placeTz ? `${tzShortLabel(placeTz)}的時間` : `${char.name}那邊的時間`;

    const save = (next: DateStoryTime | undefined) => {
        // 跳過的、在時間設定裡改過的（jumps）不算預設：要留著那串，之前的訊息才照原本的時間
        // 從私聊抄來的「自己照現實走」記號（own）是私聊才看的，見面不帶
        const { own: _own, ...plain } = next ?? ({} as DateStoryTime);
        const value: DateStoryTime | undefined = !next || isDefaultStoryTime(next) ? undefined : plain as DateStoryTime;
        if (story) void patchDateStory(story.id, { time: value });
        else updateCharacter(char.id, { dateNextStoryTime: value ? templateOnly(value) : undefined });
        // 舊的線下時間感知開關：改過一次來源就不再看它
        if (legacyOff) updateCharacter(char.id, { dateTimeAwarenessEnabled: undefined });
    };
    const backToChat = () => {
        if (story) void patchDateStory(story.id, { time: undefined });
        else updateCharacter(char.id, { dateNextStoryTime: undefined });
    };
    const off = view.source === 'off';

    return (
        <Section title="時間 (Time)">
            <p className="text-[11px] text-slate-400 mt-1 mb-3 leading-relaxed">{story ? '這場故事' : '下一場故事'}裡是幾點。自定義的時間是{whose}。{apart ? '大家各在各的地方，其他人當地幾點照這個換。' : ''}{story ? '完結後開新的故事也沿用這個設定，改了才變。' : ''}</p>
            <div className="space-y-3">
                {followingChat && (
                    <p className="text-[10px] text-slate-400 leading-relaxed">沒另外設，跟著私聊的時間走{viaWorld ? `（私聊跟著世界「${viaWorld.name}」的時間）` : ''}；在這裡改了就不跟。{!template && backfillOption(chatNow, { tz, timeline, realNow })?.on === false ? `${viaWorld ? '世界' : '私聊'}的時間是後來才改的，那以前聊的要照故事時間往前推，到${viaWorld ? '神經鏈接「世界與分組」' : '私聊的時間設定'}勾。` : ''}</p>
                )}
                <TimeModeFields value={saved} onChange={save} tz={tz} timeline={timeline} allowOff template={template} hideBackfill={followingChat}
                    {...(placeTz ? { fieldTz: placeTz, fieldNote: `照${tzShortLabel(placeTz)}的時間填。` } : {})}
                    {...(template && followingChat && chatNow ? { liveValue: chatNow } : {})}
                    nowLabel={story ? '故事裡現在是' : followingChat ? '跟著私聊，現在是' : '下一場從'}
                    onNowCommitted={() => addToast('故事時間已更新', 'success')} />
                {!off && (
                    <p className="text-[10px] text-slate-400 leading-relaxed" data-story-clock>
                        {view.source === 'real' && view.flow === 'flowing' && (isDefaultStoryTime(saved) ? '跟著現實時間走（原本的樣子）。' : '跟著現實時間走。')}
                        {view.source === 'real' && view.flow === 'frozen' && (story ? <>停在 <span className="font-bold text-slate-500">{nowText}</span>。</> : '停在故事開始那一刻。')}
                        {view.source === 'custom' && view.flow === 'flowing' && (story ? '上面的時間跟著現實往前走。' : followingChat ? '私聊的時間正跟著現實往前走，下一場從那時候接著。' : '故事開始時從上面的時間起，跟著現實往前走。')}
                        {view.source === 'custom' && view.flow === 'frozen' && (story ? '時間停著不走。' : '故事開始時停在上面的時間。')}
                    </p>
                )}
                {own && !!chatNow && (
                    <button type="button" onClick={backToChat} className="text-[11px] font-bold text-slate-500 underline underline-offset-2">改回跟著私聊的時間</button>
                )}
            </div>
        </Section>
    );
};

/** 下一場的範本不帶起算點和紀錄（開場時才從開場那一刻起算） */
const templateOnly = (time: DateStoryTime): DateStoryTime => {
    const { anchorAt: _anchor, jumps: _jumps, own: _own, ...rest } = time;
    return rest;
};

export default DateStoryTimeSettings;
