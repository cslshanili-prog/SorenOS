import React from 'react';
import type { DateStory } from '../../types';
import { patchDateStory } from '../../utils/dateStory';
import { isMultiMeeting, meetingCastAuto } from '../../utils/meetingCast';
import { trackEvent } from '../../utils/analytics';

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

const DateMeetingSettings: React.FC<{
    story: DateStory | null;
    Section: React.FC<{ title: string; defaultOpen?: boolean; children: React.ReactNode }>;
    addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ story, Section, addToast }) => {
    if (!story) return null;
    const multi = isMultiMeeting(story);
    const castAuto = meetingCastAuto(story);
    const knowledge = story.returnKnowledge === 'gist' ? 'gist' : 'told';
    const recent = typeof story.actorRecentLimit === 'number' && story.actorRecentLimit >= 0 ? Math.floor(story.actorRecentLimit) : undefined;

    const save = async (patch: Partial<DateStory>, setting: '人来去' | '回来知道多少' | '最近私聊') => {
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

                <div>
                    <div className="text-sm text-slate-700 font-bold">每位帶幾則最近私聊</div>
                    <p className="text-[10px] text-slate-400 mt-0.5 mb-2 leading-relaxed">好幾個人的時候，每位角色（主角也是）的檔案裡帶幾則 TA 跟你最近的私聊（這場以外）。照各自設定＝照那個角色自己聊天設定的上下文範圍。</p>
                    <div className="flex flex-wrap gap-2">
                        {RECENT_OPTIONS.map(option => (
                            <button key={option.label} type="button" data-testid={`date-meeting-recent-${option.value ?? 'auto'}`} className={chip(recent === option.value)}
                                onClick={() => void save({ actorRecentLimit: option.value }, '最近私聊')}>{option.label}</button>
                        ))}
                    </div>
                </div>
            </div>
        </Section>
    );
};

export default DateMeetingSettings;
