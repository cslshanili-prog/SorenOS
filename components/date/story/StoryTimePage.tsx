import React, { useEffect, useState } from 'react';
import { ArrowLeft } from '@phosphor-icons/react';
import type { StoryTheaterEntry } from '../../../types';
import { storyTheaterClock, type StoryTimeZoneInfo } from '../../../utils/storyTheaterTime';
import { jumpsOf } from '../../../utils/timeJump';
import { theaterWithJump, theaterWithoutJumps } from '../../../utils/timeJumpRun';
import { formatCalendarClock } from '../../../utils/worldCalendar';
import { trackEvent } from '../../../utils/analytics';
import TimeJumpPanel from '../../common/TimeJumpPanel';

/**
 * 劇情的「時間」頁（plans/time-jump.md）：頂端時鐘那顆開這頁。跳轉存在 StoryTheaterEntry.time；
 * 時間設定（真實／自定義、流動／靜止）照舊在編輯頁。
 */
const StoryTimePage: React.FC<{
    entry: StoryTheaterEntry;
    zone: StoryTimeZoneInfo;
    disabled?: boolean;
    onEntryChange: (entry: StoryTheaterEntry) => Promise<void> | void;
    onOpenSettings: () => void;
    onClose: () => void;
    toast: (text: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ entry, zone, disabled, onEntryChange, onOpenSettings, onClose, toast }) => {
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);
    const clock = storyTheaterClock(entry, zone);

    return <div className='absolute inset-0 z-40 flex flex-col bg-stone-100 text-slate-800' data-testid='story-time-page'>
        <header className='story-safe-header shrink-0 border-b border-slate-200'>
            <div className='h-16 px-4 flex items-center gap-3'>
                <button onClick={onClose} className='w-9 h-9 rounded-full grid place-items-center' aria-label='返回'><ArrowLeft size={20} /></button>
                <div className='min-w-0 flex-1'><div className='text-[9px] tracking-[.24em] uppercase font-bold text-violet-500'>Story time</div><h1 className='font-serif font-semibold truncate'>時間</h1></div>
            </div>
        </header>
        <main className='flex-1 overflow-y-auto px-5 py-6'>
            <div className='max-w-2xl mx-auto space-y-5'>
                <section className='bg-white rounded-2xl border border-slate-200 px-4 py-4'>
                    <TimeJumpPanel
                        storyNow={clock ? clock.now : null}
                        tz={zone.tz}
                        timeline={zone.timeline}
                        busy={disabled}
                        disabledReason='這齣劇情的時間關著（沒設，或選了關閉），沒有時間可以跳。到劇情設定的「故事裡的時間」打開。'
                        scopeNote='只跳這齣劇情。真實時間陪伴寫進私聊的記錄，也照跳過去的時間標。'
                        jumps={jumpsOf(entry.time).slice().reverse()}
                        onJump={async to => {
                            const next = theaterWithJump(entry, { at: Date.now(), to, from: clock?.now ?? Date.now(), by: 'user' });
                            if (!next) { toast('時間關著，不能跳', 'error'); return; }
                            await onEntryChange(next);
                            trackEvent('时间跳转', { 场景: '剧情', 来源: '手动', 私聊一起跳: '否' });
                            toast(`故事時間跳到 ${formatCalendarClock(to, zone.tz, zone.timeline)}`, 'success');
                        }}
                        onUndo={async jump => {
                            await onEntryChange(theaterWithoutJumps(entry, [jump.id]));
                            toast('已撤回這次跳轉', 'success');
                        }}
                    />
                </section>
                <button type='button' onClick={onOpenSettings} className='w-full rounded-2xl border border-slate-200 bg-white px-4 py-3 text-left text-[11px] text-slate-500'>
                    時間設定（真實／自定義、流動／靜止）在劇情設定的「故事裡的時間」 →
                </button>
            </div>
        </main>
    </div>;
};

export default StoryTimePage;
