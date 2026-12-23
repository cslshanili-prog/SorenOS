/**
 * 虛構劇場的「寫進角色記憶」：每位演員寫一則「一起演過的戲」的演後筆記進私聊（plans/story-play-memory.md）。
 * 全螢幕，蓋在劇情頁上。落庫與背景跑法在 ./playMemoryRun.ts。
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, SpinnerGap } from '@phosphor-icons/react';
import type { APIConfig, CharacterProfile, StoryTheaterEntry, UserProfile } from '../../../types';
import type { StoryPresent } from '../../../utils/storyPresence';
import TokenImg from '../../os/TokenImg';
import { trackEvent } from '../../../utils/analytics';
import { PLAY_RECAP_AUTO_EVERY, playRecapAutoOn } from '../../../utils/storyPlayMemory';
import { loadPlayMemoryState, playMemoryStatus, subscribePlayMemory, writePlayMemory, type PlayMemoryActorState, type PlayMemoryStatus } from './playMemoryRun';

interface Props {
    entry: StoryTheaterEntry;
    actors: CharacterProfile[];
    present: StoryPresent[];
    profileBase: UserProfile;
    /** 記憶副 API，沒設是主 API（utils/dateSummary.ts 的 memoryLightOr） */
    apiConfig: Pick<APIConfig, 'baseUrl' | 'apiKey' | 'model'>;
    onEntryChange: (entry: StoryTheaterEntry) => Promise<void> | void;
    onClose: () => void;
}

const StoryPlayMemoryPage: React.FC<Props> = ({ entry, actors, present, profileBase, apiConfig, onEntryChange, onClose }) => {
    const [rows, setRows] = useState<PlayMemoryActorState[] | null>(null);
    const [picked, setPicked] = useState<string[] | null>(null);
    const [status, setStatus] = useState<PlayMemoryStatus>(() => playMemoryStatus(entry.id));
    const [openId, setOpenId] = useState<string | null>(null);
    const auto = playRecapAutoOn(entry);

    const reload = useCallback(async () => {
        const next = await loadPlayMemoryState(entry, actors);
        setRows(next);
        setPicked(prev => prev ?? next.filter(r => r.pending > 0).map(r => r.actor.id));
    }, [actors, entry]);

    useEffect(() => { void reload(); }, [reload]);
    useEffect(() => subscribePlayMemory(entry.id, s => {
        setStatus(s);
        if (!s.running) void reload();
    }), [entry.id, reload]);

    const write = async () => {
        if (!picked?.length) return;
        trackEvent('剧情写进角色记忆', { 方式: '手动' });
        await writePlayMemory({ entry, actors, profileBase, present, apiConfig, actorIds: picked });
    };

    const toggle = (id: string) => setPicked(prev => (prev || []).includes(id) ? (prev || []).filter(x => x !== id) : [...(prev || []), id]);
    const writable = (rows || []).filter(r => picked?.includes(r.actor.id) && r.pending > 0).length;

    return <div className='absolute inset-0 z-40 flex flex-col bg-stone-100 text-slate-800' data-testid='story-play-memory-page'>
        <header className='story-safe-header shrink-0 border-b border-slate-200'>
            <div className='h-16 px-4 flex items-center gap-3'>
                <button onClick={onClose} className='w-9 h-9 rounded-full grid place-items-center' aria-label='返回'><ArrowLeft size={20} /></button>
                <div className='min-w-0 flex-1'><div className='text-[9px] tracking-[.24em] uppercase font-bold text-violet-500'>Memory</div><h1 className='font-serif font-semibold truncate'>寫進角色記憶</h1></div>
            </div>
        </header>
        <main className='flex-1 overflow-y-auto px-5 py-6'>
            <div className='max-w-2xl mx-auto space-y-7'>
                <p className='text-[11px] leading-5 text-slate-500'>《{entry.title}》是虛構劇場：戲裡的事不會變成角色的真實經歷。這裡讓每位演員用自己的口吻寫一則演後筆記，記成「我們一起演了一齣戲」，放進他的私聊（聊天畫面看不到）。之後私下聊天他就記得這次演過什麼；記憶宮殿、每日總結也會照這則整理。每則只寫他在場的段落，接著上一則往下寫。</p>

                <section className='p-4 rounded-2xl bg-white border border-slate-200'>
                    <label className='flex items-start gap-3'>
                        <span className='min-w-0 flex-1'>
                            <span className='block text-sm font-semibold'>自動寫</span>
                            <span className='block mt-1 text-[10px] leading-5 text-slate-500'>離開劇情、帶去陪伴時，把還沒寫的補上；演的過程中某位累積 {PLAY_RECAP_AUTO_EVERY} 段也先補一則。</span>
                        </span>
                        <input type='checkbox' className='mt-1 w-5 h-5 accent-violet-600' checked={auto} data-testid='story-play-memory-auto'
                            onChange={e => { void onEntryChange({ ...entry, playMemoryAuto: e.target.checked, updatedAt: Date.now() }); trackEvent('改剧情演后笔记自动', { 开关: e.target.checked ? '开' : '关' }); }} />
                    </label>
                </section>

                <section>
                    <div className='text-sm font-semibold'>演員</div>
                    {!rows ? <div className='mt-4 flex justify-center text-slate-400'><SpinnerGap size={20} className='animate-spin' /></div>
                        : <div className='mt-3 space-y-2.5'>{rows.map(row => {
                            const on = !!picked?.includes(row.actor.id);
                            const writing = status.running && status.actorName === row.actor.name;
                            const expanded = openId === row.actor.id;
                            return <div key={row.actor.id} className={`rounded-2xl border ${on ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`} data-testid='story-play-memory-row'>
                                <button type='button' onClick={() => toggle(row.actor.id)} aria-pressed={on} disabled={row.pending === 0}
                                    className='w-full flex items-center gap-3 p-3 text-left disabled:cursor-default'>
                                    <TokenImg value={row.actor.avatar} alt='' className='w-10 h-10 rounded-full object-cover' />
                                    <span className='min-w-0 flex-1'>
                                        <span className='block text-sm font-semibold truncate'>{row.actor.name}</span>
                                        <span className='block mt-0.5 text-[10px] text-slate-500'>{writing ? '正在寫筆記…'
                                            : row.pending > 0 ? `${row.recapCount > 0 ? `寫過 ${row.recapCount} 則，` : '還沒寫過，'}有 ${row.pending} 段還沒記`
                                                : row.recapCount > 0 ? `都記下了（${row.recapCount} 則）` : '還沒有他在場的段落'}</span>
                                    </span>
                                    {writing ? <SpinnerGap size={16} className='animate-spin text-violet-600' />
                                        : row.pending > 0 && <span className={`w-4 h-4 rounded-full border-2 ${on ? 'bg-violet-600 border-violet-600' : 'border-slate-300'}`} />}
                                </button>
                                {row.latest && <div className='px-3 pb-3'>
                                    <button type='button' className='text-[10px] font-bold text-violet-600' onClick={() => setOpenId(expanded ? null : row.actor.id)}>{expanded ? '收起最近一則' : '看最近一則'}</button>
                                    {expanded && <p className='mt-2 text-[11px] leading-5 text-slate-600 whitespace-pre-wrap'>{row.latest.content}</p>}
                                </div>}
                            </div>;
                        })}</div>}
                </section>

                {status.failed.length > 0 && !status.running && <p className='text-[10px] leading-5 text-rose-600'>{status.failed.join('、')} 沒寫成，可以再按一次。</p>}
                {!apiConfig?.apiKey && <p className='text-[10px] leading-5 text-amber-700'>還沒設定主 API，寫不了。</p>}
            </div>
        </main>
        <footer className='shrink-0 px-5 pt-3 pb-[calc(env(safe-area-inset-bottom)+12px)] border-t border-slate-200 bg-stone-100'>
            <button type='button' disabled={status.running || writable === 0 || !apiConfig?.apiKey} onClick={() => void write()} data-testid='story-play-memory-write'
                className='w-full py-3 rounded-2xl bg-violet-600 text-white text-sm font-bold disabled:opacity-40 flex items-center justify-center gap-2'>
                {status.running && <SpinnerGap size={16} className='animate-spin' />}
                {status.running ? `正在寫${status.actorName ? `（${status.actorName}）` : ''}…` : writable > 0 ? `寫進 ${writable} 位的記憶` : '沒有要寫的'}
            </button>
        </footer>
    </div>;
};

export default StoryPlayMemoryPage;
