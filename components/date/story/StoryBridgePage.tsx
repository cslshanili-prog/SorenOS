import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowSquareOut, Minus, Plus, Sparkle, SpinnerGap } from '@phosphor-icons/react';
import type { CharacterProfile, DateStoryTime, Message, StoryTheaterEntry, UserProfile } from '../../../types';
import TokenImg from '../../os/TokenImg';
import ExpandableTextarea from '../../common/ExpandableTextarea';
import {
    BRIDGE_TAIL_DEFAULT, BRIDGE_TAIL_MAX, bridgePersonas, bridgeTail, buildBridgeRecapPrompt, clampRecap, segmentsActorSaw,
    type DateBridgeMeta,
} from '../../../utils/storyBridge';
import type { StoryPresent } from '../../../utils/storyPresence';
import { personaNameForKey } from '../../../utils/userPersona';
import { fromCompanionOf } from '../../../utils/companionToStory';
import { lineFor, lineView } from '../../../utils/chatLine';

/** 帶去陪伴（plans/story-to-companion.md）：見面那頭收到這個就切卡、切到陪伴、帶著走感知 */
export interface StoryBridgeRequest {
    charId: string;
    personaKey: string;
    bridge: DateBridgeMeta;
    /** 劇情的時間帶過去（plans/story-time.md）：陪伴那場從同一刻接著走；劇情時間關著就沒有 */
    time?: DateStoryTime;
    /** 接回原本那場（plans/companion-to-story.md 第 5 節）：這齣是從那場陪伴轉過來的、那場還在進行，就接著它走，不開新的 */
    rejoinStoryId?: string;
}

interface Props {
    entry: StoryTheaterEntry;
    actors: CharacterProfile[];
    onStage: string[];
    present: StoryPresent[];
    profileBase: UserProfile;
    linesOn: boolean;
    /** 這齣劇情的段落（照順序） */
    messages: Message[];
    callCompletion: (payload: Array<{ role: string; content: string }>) => Promise<string>;
    onCancel: () => void;
    onBring: (request: StoryBridgeRequest) => void;
}

const StoryBridgePage: React.FC<Props> = ({ entry, actors, onStage, present, profileBase, linesOn, messages, callCompletion, onCancel, onBring }) => {
    const ordered = useMemo(() => [...actors].sort((a, b) => Number(!onStage.includes(a.id)) - Number(!onStage.includes(b.id))), [actors, onStage]);
    const [charId, setCharId] = useState(() => ordered[0]?.id || '');
    const actor = ordered.find(a => a.id === charId) || ordered[0];
    const check = actor ? bridgePersonas(actor, present, linesOn) : { ok: false as const, reason: '這齣劇情沒有演員' };
    const [pickedKey, setPickedKey] = useState('');
    const personaKey = check.ok ? (check.personaKeys.includes(pickedKey) ? pickedKey : check.personaKeys[0]) : '';
    const userName = personaKey ? personaNameForKey(profileBase, personaKey) : '你';
    const fiction = !entry.writesToCharacterMemory;
    const [recap, setRecap] = useState('');
    const [tailCount, setTailCount] = useState(BRIDGE_TAIL_DEFAULT);
    const [writing, setWriting] = useState(false);
    const [error, setError] = useState('');
    // 這齣是從陪伴轉過來的：帶原本那位、同一張卡回去，那場又還在進行，就能接回去（預設接回）
    const from = fromCompanionOf(entry);
    const canRejoin = !!(from?.dateStoryId && actor && actor.id === from.charId && personaKey === from.personaKey
        && lineView(actor, lineFor(actor, personaKey)).activeDateStoryId === from.dateStoryId);
    const [rejoinPick, setRejoinPick] = useState(true);
    const rejoin = canRejoin && rejoinPick;

    const seen = useMemo(() => actor ? segmentsActorSaw(messages, actor.id) : [], [actor, messages]);
    const tail = useMemo(() => fiction && actor ? bridgeTail(messages, actor.id, tailCount, userName) : '', [actor, fiction, messages, tailCount, userName]);

    const pickActor = (id: string) => { setCharId(id); setRecap(''); setError(''); };

    const writeRecap = async () => {
        if (!actor || writing) return;
        setWriting(true);
        setError('');
        try {
            const prompt = buildBridgeRecapPrompt({
                title: entry.title,
                premise: entry.premise,
                actorName: actor.name,
                userName,
                seen: seen.filter(m => !m.metadata?.theaterArchived).slice(-30),
                summaries: entry.archives.flatMap(a => a.summary ? [a.summary] : []),
                othersGone: actors.filter(a => a.id !== actor.id).map(a => a.name),
            });
            const text = await callCompletion([{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }]);
            setRecap(clampRecap(text));
        } catch (e: any) {
            setError(`前情沒寫成：${e?.message || e}`);
        } finally {
            setWriting(false);
        }
    };

    const bring = () => {
        if (!actor || !check.ok || !personaKey) return;
        onBring({
            charId: actor.id,
            personaKey,
            bridge: { theaterId: entry.id, title: entry.title, recap: clampRecap(recap), ...(tail ? { tail } : {}) },
            ...(rejoin && from?.dateStoryId ? { rejoinStoryId: from.dateStoryId } : {}),
        });
    };

    return <div className='absolute inset-0 z-40 flex flex-col bg-stone-100 text-slate-800' data-testid='story-bridge-page'>
        <header className='story-safe-header shrink-0 border-b border-slate-200'>
            <div className='h-16 px-4 flex items-center gap-3'>
                <button onClick={onCancel} className='w-9 h-9 rounded-full grid place-items-center' aria-label='返回'><ArrowLeft size={20} /></button>
                <div className='min-w-0 flex-1'><div className='text-[9px] tracking-[.24em] uppercase font-bold text-violet-500'>To companion</div><h1 className='font-serif font-semibold truncate'>帶去陪伴</h1></div>
            </div>
        </header>
        <main className='flex-1 overflow-y-auto px-5 py-6'>
            <div className='max-w-2xl mx-auto space-y-7'>
                <p className='text-[11px] leading-5 text-slate-500'>接著《{entry.title}》這一刻，跟其中一位單獨待一會兒。劇情不會結束，之後照樣能回來接著演。</p>

                <section>
                    <div className='text-sm font-semibold'>跟誰</div>
                    <div className='mt-3 grid grid-cols-2 gap-2.5'>{ordered.map(a => {
                        const selected = a.id === actor?.id;
                        const away = !onStage.includes(a.id);
                        return <button key={a.id} type='button' onClick={() => pickActor(a.id)} aria-pressed={selected}
                            className={`flex items-center gap-3 p-3 rounded-2xl border text-left ${selected ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}>
                            <TokenImg value={a.avatar} alt='' className={`w-10 h-10 rounded-full object-cover ${away ? 'grayscale opacity-60' : ''}`} />
                            <span className='min-w-0 flex-1'><span className='block text-sm font-semibold truncate'>{a.name}</span>{away && <span className='block text-[9px] text-slate-400'>不在場</span>}</span>
                            <span className={`w-4 h-4 rounded-full border-2 ${selected ? 'bg-violet-600 border-violet-600' : 'border-slate-300'}`} />
                        </button>;
                    })}</div>
                    {actor && !onStage.includes(actor.id) && <p className='mt-2 text-[10px] leading-5 text-slate-500'>{actor.name}現在不在場：前情照他知道的寫，他不在時的事他不知道。</p>}
                </section>

                {!check.ok ? <section className='p-4 rounded-2xl bg-amber-50 border border-amber-200 text-[11px] leading-5 text-amber-800' data-testid='story-bridge-blocked'>{check.reason}</section> : <>
                    {check.personaKeys.length > 1 && <section>
                        <div className='text-sm font-semibold'>你是哪一位</div>
                        <p className='mt-1 text-[10px] text-slate-500'>陪伴裡的你是身份卡；不是現在這張的話，帶過去時會切過去。</p>
                        <div className='mt-3 flex flex-wrap gap-2'>{check.personaKeys.map(key => <button key={key} type='button' onClick={() => setPickedKey(key)} aria-pressed={key === personaKey}
                            className={`h-8 px-3 rounded-full border text-[11px] font-bold ${key === personaKey ? 'bg-violet-600 border-violet-600 text-white' : 'bg-white border-slate-200 text-slate-500'}`}>{personaNameForKey(profileBase, key)}</button>)}</div>
                    </section>}

                    {canRejoin && <section data-testid='story-bridge-rejoin'>
                        <div className='text-sm font-semibold'>回到哪一場</div>
                        <p className='mt-1 text-[10px] text-slate-500'>這齣是從你們的陪伴《{from?.dateTitle}》轉過來的，那場還沒結束。</p>
                        <div className='mt-3 grid grid-cols-2 gap-2'>
                            {([[true, '接回原本那場', '接著那場往下走，前面的都還在'], [false, '開一場新的', '原本那場先收起來（會問你要不要完結）']] as const).map(([value, label, hint]) =>
                                <button key={label} type='button' onClick={() => setRejoinPick(value)} aria-pressed={rejoinPick === value}
                                    className={`p-3 rounded-2xl border text-left ${rejoinPick === value ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}>
                                    <span className='block text-[12px] font-bold'>{label}</span>
                                    <span className='block mt-1 text-[10px] leading-4 text-slate-500'>{hint}</span>
                                </button>)}
                        </div>
                    </section>}

                    <section>
                        <div className='flex items-center justify-between gap-3'>
                            <div><div className='text-sm font-semibold'>前情</div><p className='mt-1 text-[10px] text-slate-500'>開場和整場陪伴都會帶著它；可以留空。</p></div>
                            <button type='button' onClick={() => void writeRecap()} disabled={writing || seen.length === 0} className='shrink-0 h-8 px-3 rounded-full bg-violet-600 text-white text-[11px] font-bold inline-flex items-center gap-1.5 disabled:opacity-40' data-testid='story-bridge-write'>
                                {writing ? <SpinnerGap size={13} className='animate-spin' /> : <Sparkle size={13} weight='fill' />}{recap ? '重寫' : '讓 AI 寫'}
                            </button>
                        </div>
                        <ExpandableTextarea title='前情' wrapperClassName='mt-3' value={recap} onChange={setRecap} rows={6} placeholder={`例如：晚餐散了，小林先回公司，${actor?.name || 'TA'}送${userName}到捷運站……`}
                            className='w-full min-h-32 rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-6 outline-none resize-y' />
                        {error && <p className='mt-2 text-[10px] text-rose-600'>{error}</p>}
                    </section>

                    {fiction && <section>
                        <div className='flex items-center justify-between gap-3'>
                            <div><div className='text-sm font-semibold'>附上最後幾段原文</div><p className='mt-1 text-[10px] text-slate-500'>只挑{actor?.name}在場的段落。</p></div>
                            <div className='shrink-0 flex items-center gap-2'>
                                <button type='button' aria-label='少一段' onClick={() => setTailCount(n => Math.max(0, n - 1))} className='w-8 h-8 rounded-full bg-white border border-slate-200 grid place-items-center'><Minus size={13} /></button>
                                <strong className='w-6 text-center text-sm'>{tailCount}</strong>
                                <button type='button' aria-label='多一段' onClick={() => setTailCount(n => Math.min(BRIDGE_TAIL_MAX, n + 1))} className='w-8 h-8 rounded-full bg-white border border-slate-200 grid place-items-center'><Plus size={13} /></button>
                            </div>
                        </div>
                        {tail && <pre className='mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-2xl bg-white border border-slate-200 p-4 text-[11px] leading-5 text-slate-500 font-sans'>{tail}</pre>}
                        <p className='mt-3 p-3 rounded-xl bg-amber-50 border border-amber-200 text-[10px] leading-5 text-amber-800' data-testid='story-bridge-fiction-note'>這齣是虛構劇場：帶過去之後，這段就變成{actor?.name}真的經歷過的事（陪伴會寫進 TA 的記憶）。</p>
                    </section>}
                </>}
            </div>
        </main>
        <footer className='story-safe-footer shrink-0 px-4 pt-3 border-t border-slate-200'>
            <div className='max-w-2xl mx-auto'>
                <button type='button' onClick={bring} disabled={!check.ok || writing} className='w-full py-4 rounded-2xl bg-slate-900 text-white text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-30' data-testid='story-bridge-go'>
                    <ArrowSquareOut size={17} />{rejoin ? `帶${actor?.name || ''}回原本那場` : `帶${actor?.name || ''}過去`}
                </button>
            </div>
        </footer>
    </div>;
};

export default StoryBridgePage;
