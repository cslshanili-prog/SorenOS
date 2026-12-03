import React, { useMemo, useRef, useState } from 'react';
import ExpandableTextarea from '../../common/ExpandableTextarea';
import { ArrowLeft, DownloadSimple, UploadSimple, UserCircle } from '@phosphor-icons/react';
import TokenImg from '../../os/TokenImg';
import type { CharacterProfile, StoryTheaterEntry, StoryTheaterMask, StoryTheaterPreset, UserProfile } from '../../../types';
import { describeStoryTimeZone, storyTheaterClock, storyTimeOwner, storyTimeZoneOf, defaultStoryTheaterTime } from '../../../utils/storyTheaterTime';
import { formatStoryClock } from '../../../utils/dateStoryTime';
import TimeModeFields from '../../common/TimeModeFields';
import { dedupeTheaterWorldbooks, downloadStoryPreset, estimateStoryTokens, getPresetPromptStats, resolveStoryPresetDocument } from '../../../utils/storyTheater';
import { isPersonaSelection, joinPresentNames, presenceCharacterIds, resolveStoryPresence, storyPresenceSelections } from '../../../utils/storyPresence';

interface Props {
    initial: StoryTheaterEntry;
    characters: CharacterProfile[];
    /** 沒套身份卡的原始檔案：在場的你要照卡解析 */
    userBase: UserProfile;
    masks: StoryTheaterMask[];
    /** 劇情已經開始：誰先落筆、真實／虛構模式鎖住。在場的你不鎖，開始之後也能改 */
    maskLocked: boolean;
    presets: StoryTheaterPreset[];
    onCancel: () => void;
    onSave: (entry: StoryTheaterEntry) => Promise<void> | void;
    onImportPreset: (file: File) => Promise<StoryTheaterPreset | null>;
    onEditPreset: (preset: StoryTheaterPreset, draft: StoryTheaterEntry) => void;
    onOpenMaskBox: (draft: StoryTheaterEntry) => void;
}

const localDateTime = (timestamp = Date.now()): string => {
    const date = new Date(timestamp - new Date(timestamp).getTimezoneOffset() * 60_000);
    return date.toISOString().slice(0, 16);
};

const Toggle: React.FC<{ value: boolean; onChange: (value: boolean) => void; label?: string }> = ({ value, onChange, label }) => <button type='button' aria-label={label} aria-pressed={value} onClick={() => onChange(!value)} className={`w-11 h-6 shrink-0 rounded-full p-1 transition-colors ${value ? 'bg-violet-600' : 'bg-slate-200'}`}><span className={`block w-4 h-4 rounded-full bg-white transition-transform ${value ? 'translate-x-5' : ''}`} /></button>;

const StoryTheaterEditor: React.FC<Props> = ({ initial, characters, userBase, masks, maskLocked, presets, onCancel, onSave, onImportPreset, onEditPreset, onOpenMaskBox }) => {
    const [draft, setDraft] = useState<StoryTheaterEntry>({ ...initial });
    // 故事裡的時間（plans/story-time.md）：時區、曆法照第一位演員
    const timeOwner = storyTimeOwner(draft, characters);
    const timeZone = storyTimeZoneOf(timeOwner);
    const timePreview = storyTheaterClock(draft, timeZone);
    const timeZoneNote = describeStoryTimeZone(timeOwner);
    const filledMemoryDates = Object.values(draft.characterMemoryDates || {}).filter(Boolean).length;
    const [saving, setSaving] = useState(false);
    const fileInput = useRef<HTMLInputElement>(null);
    const actors = useMemo(() => characters.filter(char => draft.characterIds.includes(char.id)), [characters, draft.characterIds]);
    // 在場的你（好幾個、或旁觀）。寫進角色記憶的劇情只能是身份卡
    const present = useMemo(() => resolveStoryPresence(draft, userBase, characters, masks), [characters, draft, masks, userBase]);
    const playedIds = useMemo(() => new Set(draft.writesToCharacterMemory ? [] : presenceCharacterIds(draft)), [draft]);
    const memoryParticipants = useMemo(() => {
        const participantIds = new Set([...draft.characterIds, ...playedIds]);
        return characters.filter(char => participantIds.has(char.id));
    }, [characters, draft.characterIds, playedIds]);
    const books = useMemo(() => dedupeTheaterWorldbooks(actors), [actors]);
    const preset = presets.find(item => item.id === draft.presetId) || presets[0] || null;
    const effectivePreset = preset ? { ...preset, document: resolveStoryPresetDocument(preset, draft.presetOverride) } : null;
    const presetStats = getPresetPromptStats(effectivePreset);

    const update = <K extends keyof StoryTheaterEntry>(key: K, value: StoryTheaterEntry[K]) => setDraft(current => ({ ...current, [key]: value, updatedAt: Date.now() }));
    const toggleCharacter = (char: CharacterProfile) => setDraft(current => {
        const adding = !current.characterIds.includes(char.id);
        const characterIds = adding ? [...current.characterIds, char.id] : current.characterIds.filter(id => id !== char.id);
        const remaining = characters.filter(item => characterIds.includes(item.id));
        const validBooks = new Set(dedupeTheaterWorldbooks(remaining).map(book => book.id));
        return {
            ...current,
            characterIds,
            selectedWorldbookIds: adding ? Array.from(new Set([...current.selectedWorldbookIds, ...(char.mountedWorldbooks || []).map(book => book.id)])) : current.selectedWorldbookIds.filter(id => validBooks.has(id)),
            characterContextLimits: { ...current.characterContextLimits, ...(adding && !current.characterContextLimits[char.id] ? { [char.id]: 100 } : {}) },
            updatedAt: Date.now(),
        };
    });
    const tokenPreview = useMemo(() => {
        const actorText = [...present.flatMap(you => [you.name, you.description, you.extra, you.coreInstruction, you.worldview]), ...actors.map(char => [char.name, char.systemPrompt, char.worldview, draft.carryCharacterMemory ? JSON.stringify(char.memories || []) : ''].join('\n'))].join('\n');
        const bookText = books.filter(book => draft.selectedWorldbookIds.includes(book.id)).map(book => book.content).join('\n');
        const presetText = effectivePreset ? effectivePreset.document.prompts.filter(prompt => prompt.enabled).map(prompt => prompt.content).join('\n') : '';
        const archiveText = draft.archives.map(archive => archive.summary || '').join('\n');
        return { actor: estimateStoryTokens(actorText), book: estimateStoryTokens(bookText), preset: estimateStoryTokens(presetText), archive: estimateStoryTokens(archiveText) };
    }, [actors, books, draft, effectivePreset, present]);
    const save = async () => {
        if (!draft.title.trim() || draft.characterIds.length === 0) return;
        setSaving(true);
        const archiveAfter = Math.max(2, Math.min(200, Number(draft.archiveAfter) || 40));
        const archiveKeepRecent = Math.max(1, Math.min(archiveAfter - 1, Number(draft.archiveKeepRecent) || 5));
        try { await onSave({ ...draft, title: draft.title.trim(), premise: draft.premise.trim(), carryCharacterMemory: draft.writesToCharacterMemory || draft.carryCharacterMemory, archiveAfter, archiveKeepRecent, presetId: preset?.id || presets[0]?.id, updatedAt: Date.now() }); }
        finally { setSaving(false); }
    };

    return <div className='h-full w-full flex flex-col bg-stone-100 text-slate-800'>
        <header className='story-safe-header shrink-0 border-b border-slate-200'>
            <div className='h-16 px-4 flex items-center gap-3'>
                <button onClick={onCancel} className='w-9 h-9 rounded-full grid place-items-center'><ArrowLeft size={20} /></button>
                <div><div className='text-[9px] tracking-[.24em] uppercase font-bold text-violet-500'>Story setup</div><div className='font-semibold'>{initial.title ? '調整劇情沙盒' : '新增劇情'}</div></div>
                <button onClick={save} disabled={saving || !draft.title.trim() || draft.characterIds.length === 0} className='ml-auto h-9 px-4 rounded-full bg-slate-900 text-white text-xs font-bold disabled:opacity-30'>{saving ? '保存中' : '保存並進入'}</button>
            </div>
        </header>
        <main className='story-page-scroll flex-1 overflow-y-auto px-5 py-6 pb-28'><div className='max-w-2xl mx-auto space-y-8'>
            <section>
                <div className='text-[9px] tracking-[.22em] uppercase font-bold text-violet-500'>01 / Story</div>
                <label className='block mt-2'><span className='text-[10px] font-bold text-slate-500'>標題 · 必填</span><input value={draft.title} onChange={event => update('title', event.target.value)} placeholder='劇情名稱' className='mt-1 w-full bg-transparent text-3xl font-serif font-semibold outline-none placeholder:text-slate-300' /></label>
                <label className='block mt-5'><span className='text-[10px] font-bold text-slate-500'>劇情介紹 · 可選</span><ExpandableTextarea title="劇情介紹" value={draft.premise} onChange={v => update('premise', v)} placeholder='不填寫也能直接開場；也可以寫地點、衝突或必須守住的設定……' className='mt-2 w-full min-h-28 p-4 rounded-2xl bg-white border border-slate-200 text-sm leading-7 resize-y outline-none' /></label>
                <div className='mt-5'><div className='text-[10px] font-bold text-slate-500'>誰先落筆</div><div className='mt-2 grid grid-cols-2 p-1 rounded-xl bg-slate-200'><button disabled={maskLocked} onClick={() => update('openingMode', 'user')} className={`py-2.5 rounded-lg text-[11px] font-bold disabled:opacity-60 ${(draft.openingMode || 'user') === 'user' ? 'bg-white shadow-sm text-violet-700' : 'text-slate-500'}`}>我先寫</button><button disabled={maskLocked} onClick={() => update('openingMode', 'assistant')} className={`py-2.5 rounded-lg text-[11px] font-bold disabled:opacity-60 ${draft.openingMode === 'assistant' ? 'bg-white shadow-sm text-violet-700' : 'text-slate-500'}`}>故事先寫</button></div><p className='mt-2 text-[10px] text-slate-400'>{draft.openingMode === 'assistant' ? '進入後可直接讓故事根據標題與介紹寫出第一幕。' : '進入後由你用當前身份寫下第一句話。'}</p></div>
            </section>
            <section className='pt-6 border-t border-slate-200'>
                <div className='text-[9px] tracking-[.22em] uppercase font-bold text-violet-500'>02 / Cast</div><h2 className='mt-1 text-lg font-semibold'>讓誰參與</h2>
                <p className='text-[11px] text-slate-500'>先決定你是誰，再一次選好這段劇情裡的角色。你選擇的身份只由你控制，不會自行行動。</p>
                <button onClick={() => onOpenMaskBox(draft)} data-testid='story-open-mask-box' className='mt-4 w-full p-4 rounded-2xl bg-slate-900 text-white flex items-center gap-3 text-left disabled:cursor-not-allowed'>
                    <span className='flex -space-x-2 shrink-0'>{present.length === 0
                        ? <span className='w-11 h-11 rounded-full bg-white/10 grid place-items-center text-xs'>觀</span>
                        : present.slice(0, 3).map(you => you.avatar
                            ? <TokenImg key={you.key} value={you.avatar} alt='' className='w-11 h-11 rounded-full object-cover border-2 border-slate-900' />
                            : <span key={you.key} className='w-11 h-11 rounded-full bg-white/10 border-2 border-slate-900 grid place-items-center'><UserCircle size={24} /></span>)}</span>
                    <span className='min-w-0 flex-1'><span className='block text-[9px] uppercase tracking-[.18em] text-violet-200'>你{present.length >= 2 ? ` · ${present.length} 位同場` : ''}</span><strong className='block mt-1 text-sm truncate'>{present.length === 0 ? '旁觀' : present.length === 1 && present[0].selection.type === 'user' ? '本人' : joinPresentNames(present.map(you => you.name))}</strong><span className='block mt-1 text-[9px] text-slate-300 truncate'>{present.length === 0 ? '你只當作者，角色演自己的戲' : present.length >= 2 ? '各是各的人，都由你執筆' : present[0].kind === 'persona' ? (present[0].selection.type === 'user' ? '以真實的自己進入劇場' : '用這張身份卡進入劇場') : present[0].kind === 'character' ? '扮演已有角色' : '扮演原創人物'}</span></span>
                    <span className='text-[10px] font-bold text-violet-200'>{draft.writesToCharacterMemory ? '身份卡' : '面具箱'}</span>
                </button>
                <p className='mt-2 text-[10px] leading-5 text-slate-500'>{draft.writesToCharacterMemory ? '真實時間陪伴只能用身份卡：寫進角色記憶的必須是真的你。可以好幾張一起在場，每個角色照自己認識的卡記這場戲；也可以一張都不選（旁觀）。' : '可以好幾個你一起在場，也可以一個都不選（旁觀）。劇情開始之後照樣能改。'}</p>
                <div className='mt-4 grid grid-cols-2 gap-2.5'>{characters.map(char => { const selected = draft.characterIds.includes(char.id); const isMask = playedIds.has(char.id); return <button key={char.id} disabled={isMask} onClick={() => toggleCharacter(char)} className={`flex items-center gap-3 p-3 rounded-2xl border text-left disabled:opacity-45 ${selected ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}><TokenImg value={char.avatar} alt='' className='w-10 h-10 rounded-full object-cover' /><span className='min-w-0 flex-1'><span className='block text-sm font-semibold truncate'>{char.name}</span>{isMask && <span className='block text-[9px] text-violet-500'>當前由你扮演</span>}</span><span className={`w-4 h-4 rounded-full border-2 ${selected ? 'bg-violet-600 border-violet-600' : 'border-slate-300'}`} /></button>; })}</div>
                {draft.characterIds.length >= 2 && <div className='mt-5 p-4 rounded-2xl bg-white border border-slate-200 space-y-4' data-testid='story-cast-settings'>
                    <div className='flex items-start justify-between gap-5'>
                        <div><div className='text-sm font-semibold'>角色可以自己離席、到場</div><p className='mt-1 text-[10px] leading-5 text-slate-500'>故事裡有人先走、被叫走或回來，誰在場會跟著更新，那一段底下可以撤回。關掉就只有你在劇情頁頂端手動點。</p></div>
                        <Toggle label='角色可以自己離席、到場' value={draft.castAuto !== false} onChange={value => update('castAuto', value ? undefined : false)} />
                    </div>
                    <div>
                        <div className='text-sm font-semibold'>離開又回來的人</div>
                        <p className='mt-1 text-[10px] leading-5 text-slate-500'>他不在的時候發生的事，回來後知道多少。</p>
                        <div className='mt-3 grid grid-cols-2 p-1 rounded-xl bg-slate-200'>
                            <button type='button' onClick={() => update('returnKnowledge', undefined)} className={`py-2.5 rounded-lg text-[11px] font-bold ${draft.returnKnowledge !== 'gist' ? 'bg-white shadow-sm text-violet-700' : 'text-slate-500'}`}>只知道別人告訴他的</button>
                            <button type='button' onClick={() => update('returnKnowledge', 'gist')} className={`py-2.5 rounded-lg text-[11px] font-bold ${draft.returnKnowledge === 'gist' ? 'bg-white shadow-sm text-violet-700' : 'text-slate-500'}`}>回來後大概知道</button>
                        </div>
                        <p className='mt-2 text-[10px] leading-5 text-slate-500'>{draft.returnKnowledge === 'gist'
                            ? (draft.writesToCharacterMemory ? '大概知道發生了什麼，不知道細節和私下說的話。回來時會在他的私聊記一筆「你不在的時候」，之後私聊他也記得個大概。' : '大概知道發生了什麼，不知道細節和私下說的話。')
                            : '錯過的那幾段他不知道，除非故事裡有人告訴他、或他自己看得出來。'}</p>
                    </div>
                </div>}
            </section>
            <section className='pt-6 border-t border-slate-200'>
                <div className='text-[9px] tracking-[.22em] uppercase font-bold text-violet-500'>03 / Memory</div><h2 className='mt-1 text-lg font-semibold'>這段故事是真的嗎</h2>
                <div className='mt-4 grid grid-cols-2 p-1 rounded-xl bg-slate-200'><button disabled={maskLocked} onClick={() => setDraft(current => {
                    // 切到真實時間陪伴：在場的只留身份卡（都不是身份卡就回到本人）；你原本演的角色放回演員名單
                    const kept = storyPresenceSelections(current).filter(isPersonaSelection);
                    const presence = current.presence && (kept.length > 0 || current.presence.length === 0) ? kept : undefined;
                    const back = presenceCharacterIds(current).filter(id => characters.some(char => char.id === id));
                    return { ...current, mask: presence?.[0] || { type: 'user' }, presence, characterIds: [...new Set([...current.characterIds, ...back])], writesToCharacterMemory: true, carryCharacterMemory: true, time: current.time ?? defaultStoryTheaterTime(true), updatedAt: Date.now() };
                })} className={`py-3 rounded-lg text-[11px] font-bold disabled:opacity-35 ${draft.writesToCharacterMemory ? 'bg-white shadow-sm text-violet-700' : 'text-slate-500'}`}>真實時間陪伴</button><button disabled={maskLocked} onClick={() => setDraft(current => ({ ...current, writesToCharacterMemory: false, carryCharacterMemory: false, updatedAt: Date.now() }))} className={`py-3 rounded-lg text-[11px] font-bold disabled:opacity-35 ${!draft.writesToCharacterMemory ? 'bg-white shadow-sm text-violet-700' : 'text-slate-500'}`}>虛構劇場</button></div>
                {maskLocked && <p className='mt-2 text-[10px] text-slate-400'>故事開始後，真實/虛構模式也會固定；虛構劇場的記憶輸入仍可單獨調整。</p>}
                {draft.writesToCharacterMemory ? <div className='mt-5 p-4 rounded-2xl bg-amber-50 border border-amber-200'>
                    <div className='text-xs font-bold text-amber-800'>記憶輸入與輸出都會開啟</div>
                    <p className='mt-1 text-[10px] leading-5 text-amber-700'>會讀取角色既有記憶；你寫的內容與故事正文也會分別進入每位角色的正常記憶，沿用陪伴模式的水位線和總結時機。</p>
                    <p className='mt-2 pt-2 border-t border-amber-200 text-[10px] leading-5 font-semibold text-amber-800'>內置真實性保護：角色不能捏造和你的共同記憶，也不能給已有記憶添油加醋。</p>
                    {/* 每位角色另外的記憶時間（2026-12-04 Liora：預設就跟著故事的時間線，這排收起來；舊劇情填過的會自己打開） */}
                    <details className='mt-3 pt-3 border-t border-amber-200 group' open={filledMemoryDates > 0} data-testid='story-memory-dates-box'>
                        <summary className='list-none cursor-pointer flex items-center justify-between gap-3 [&::-webkit-details-marker]:hidden'>
                            <span className='min-w-0'><span className='block text-[11px] font-bold text-amber-800'>記憶裡的時間：跟著故事的時間線</span><span className='block mt-0.5 text-[10px] leading-5 text-amber-700'>{filledMemoryDates > 0 ? `有 ${filledMemoryDates} 位另外記了自己的時間` : '寫進每位角色私聊的時間，照下面「故事裡的時間」'}</span></span>
                            <span className='shrink-0 text-[10px] font-bold text-amber-700'><span className='group-open:hidden'>個別調整</span><span className='hidden group-open:inline'>收起</span></span>
                        </summary>
                        <p className='mt-2 text-[10px] leading-5 text-amber-700'>很少用到：只有某位角色要記成不同的時間（例如他人在別的時空）才需要填。</p>
                        <div className='mt-2 space-y-2' data-testid='story-memory-dates'>{memoryParticipants.map(char => {
                            const value = draft.characterMemoryDates[char.id] || '';
                            return <label key={char.id} className='flex items-center gap-3'><span className='w-20 text-xs font-semibold text-amber-900 truncate'>{char.name}</span><input type='datetime-local' value={value} onChange={event => update('characterMemoryDates', { ...draft.characterMemoryDates, [char.id]: event.target.value })} className='min-w-0 flex-1 px-3 py-2 rounded-xl bg-white border border-amber-200 text-xs' />{value
                                ? <button type='button' onClick={() => { const next = { ...draft.characterMemoryDates }; delete next[char.id]; update('characterMemoryDates', next); }} className='shrink-0 text-[10px] font-bold text-amber-700'>改回跟著</button>
                                : <span className='shrink-0 text-[10px] text-amber-600'>跟著故事</span>}</label>;
                        })}</div>
                    </details>
                </div> : <div className='mt-5 space-y-5'>
                    <div className='py-3 border-y border-slate-200 flex items-center justify-between'><div><div className='text-sm font-semibold'>記憶輸出</div><p className='mt-1 text-[10px] text-slate-500'>虛構內容絕不會寫進任何角色記憶。</p></div><span className='px-2 py-1 rounded-full bg-slate-200 text-[9px] font-bold text-slate-500'>永久關閉</span></div>
                    <div className='flex items-start justify-between gap-5'><div><div className='text-sm font-semibold'>記憶輸入</div><p className='mt-1 text-[10px] text-slate-500'>默認關閉；打開后角色會帶著既有記憶進入虛構故事。關閉時只讀取名字、核心指令和世界觀。</p></div><Toggle value={draft.carryCharacterMemory} onChange={value => update('carryCharacterMemory', value)} /></div>
                    {draft.carryCharacterMemory && <div className='space-y-2'>{memoryParticipants.map(char => <label key={char.id} className='flex items-center gap-3 text-xs'><span className='flex-1 truncate'>{char.name}{playedIds.has(char.id) ? '（你來演）' : ''} 最近原文</span><input type='number' min={0} max={500} value={draft.characterContextLimits[char.id] ?? 100} onChange={event => update('characterContextLimits', { ...draft.characterContextLimits, [char.id]: Math.max(0, Math.min(500, Number(event.target.value) || 0)) })} className='w-20 px-3 py-2 rounded-xl bg-white border border-slate-200 text-right' /><span className='text-slate-400'>條</span></label>)}</div>}
                    <div><div className='text-sm font-semibold'>歸檔方式</div><div className='mt-2 grid grid-cols-2 p-1 rounded-xl bg-slate-200'><button onClick={() => update('archiveStrategy', 'summary')} className={`py-2 rounded-lg text-[11px] font-bold ${draft.archiveStrategy === 'summary' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>事件盒</button><button onClick={() => update('archiveStrategy', 'vector')} className={`py-2 rounded-lg text-[11px] font-bold ${draft.archiveStrategy === 'vector' ? 'bg-white shadow-sm' : 'text-slate-500'}`}>獨立向量</button></div></div>
                    <div className='grid grid-cols-2 gap-3'>
                        <label><span className='block mb-2 text-[10px] text-slate-500'>累計多少層後歸檔</span><input type='number' min={2} max={200} value={draft.archiveAfter} onChange={event => update('archiveAfter', Number(event.target.value))} className='w-full px-3 py-2.5 rounded-xl bg-white border border-slate-200 text-sm' /></label>
                        <label><span className='block mb-2 text-[10px] text-slate-500'>至少保留最近幾層</span><input type='number' min={1} max={Math.max(1, Number(draft.archiveAfter) - 1)} value={draft.archiveKeepRecent ?? 5} onChange={event => update('archiveKeepRecent', Number(event.target.value))} className='w-full px-3 py-2.5 rounded-xl bg-white border border-slate-200 text-sm' /></label>
                    </div>
                    <p className='text-[10px] leading-5 text-slate-500'>先完成並顯示本輪回復，再歸檔最舊部分；默認保留最近 5 層。以後可以換策略，舊事件盒與舊向量都不會丟。</p>
                </div>}
            </section>
            <section className='pt-6 border-t border-slate-200' data-testid='story-time-settings'>
                <div className='text-[9px] tracking-[.22em] uppercase font-bold text-violet-500'>Time</div><h2 className='mt-1 text-lg font-semibold'>故事裡的時間</h2>
                <p className='mt-1 text-[10px] leading-5 text-slate-500'>跟陪伴同一套。自定義的時間照{timeOwner ? `「${timeOwner.name}」` : '第一位演員'}那邊（TA 的時區、所在世界的曆法）；關閉就不跟角色說現在幾點。</p>
                <div className='mt-4 p-4 rounded-2xl bg-white border border-slate-200'>
                    <TimeModeFields value={draft.time ?? { source: 'off', flow: 'flowing' }} onChange={next => update('time', next.source === 'off' ? undefined : { ...next, anchorAt: Date.now() })} tz={timeZone.tz} timeline={timeZone.timeline} allowOff />
                    {draft.time && <div className='mt-3 pt-3 border-t border-slate-100' data-testid='story-time-zone'>
                        <p className='text-[10px] leading-5 text-slate-500'>{timeZoneNote.line}</p>
                        {timeZoneNote.hint && <p className='mt-1 text-[10px] leading-5 text-amber-700'>{timeZoneNote.hint}</p>}
                    </div>}
                    {timePreview && <p className='mt-3 text-[10px] text-slate-500' data-testid='story-time-preview'>故事裡現在是 <strong className='text-slate-700'>{formatStoryClock(timePreview, timeZone.tz, timeZone.timeline)}</strong>{timePreview.frozen ? '，停在這一刻' : '，跟著現實往前走'}。</p>}
                </div>
            </section>
            <section className='pt-6 border-t border-slate-200'>
                <div className='text-[9px] tracking-[.22em] uppercase font-bold text-violet-500'>04 / Lore</div><h2 className='mt-1 text-lg font-semibold'>世界書沙盒</h2><p className='text-[10px] text-slate-500'>從角色掛載項同步並去重；勾選只屬於本劇情。</p>
                <div className='mt-3 divide-y divide-slate-100 border-y border-slate-200'>{books.length === 0 ? <div className='py-6 text-center text-xs text-slate-400'>所選角色沒有掛載世界書</div> : books.map(book => { const selected = draft.selectedWorldbookIds.includes(book.id); return <button key={book.id} onClick={() => update('selectedWorldbookIds', selected ? draft.selectedWorldbookIds.filter(id => id !== book.id) : [...draft.selectedWorldbookIds, book.id])} className='w-full py-3 flex items-center gap-3 text-left'><span className={`w-4 h-4 rounded border text-[10px] text-center text-white ${selected ? 'bg-violet-600 border-violet-600' : 'border-slate-300'}`}>{selected ? '✓' : ''}</span><span className='min-w-0'><span className='block text-xs font-semibold truncate'>{book.title}</span><span className='block text-[9px] text-slate-400'>{book.category || '未分類'}</span></span></button>; })}</div>
            </section>
            <section className='pt-6 border-t border-slate-200'>
                <div className='text-[9px] tracking-[.22em] uppercase font-bold text-violet-500'>05 / Preset</div><h2 className='mt-1 text-lg font-semibold'>裝載劇情預設</h2><p className='text-[10px] text-slate-500'>只接受糯米機原生 sullyos.story-preset；內置預設複製後可編輯。</p>
                <div className='mt-3 flex gap-2'><select value={preset?.id || ''} onChange={event => setDraft(current => ({ ...current, presetId: event.target.value, presetOverride: undefined, updatedAt: Date.now() }))} className='min-w-0 flex-1 px-3 py-3 rounded-xl bg-white border border-slate-200 text-xs'>{presets.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select><button onClick={() => fileInput.current?.click()} className='w-11 rounded-xl bg-white border border-slate-200 grid place-items-center'><UploadSimple size={18} /></button><button disabled={!preset} onClick={() => { if (preset) void downloadStoryPreset(preset); }} className='w-11 rounded-xl bg-white border border-slate-200 grid place-items-center disabled:opacity-30'><DownloadSimple size={18} /></button></div>
                <input ref={fileInput} type='file' accept='.json,.png,application/json,image/png' className='hidden' onChange={async event => { const file = event.target.files?.[0]; event.currentTarget.value = ''; if (!file) return; const imported = await onImportPreset(file); if (imported) setDraft(current => ({ ...current, presetId: imported.id, presetOverride: undefined, updatedAt: Date.now() })); }} />
                {preset && <div className='mt-3 flex items-center justify-between'><span className='text-[10px] text-slate-500'>啟用 {presetStats.enabled}/{presetStats.total} 條 · 按當前順序與插入位置發送</span><button onClick={() => onEditPreset(preset, draft)} className='text-[10px] font-bold text-violet-600'>打開製作器</button></div>}
                <div className='mt-5 pt-4 border-t border-slate-200'>
                    <div className='flex items-start justify-between gap-5'>
                        <div><div className='text-sm font-semibold'>不發送高級採樣參數</div><p className='mt-1 text-[10px] leading-5 text-slate-500'>默認關閉。僅當接口不接受這些字段時開啟；開啟後不發送 top_p、frequency_penalty 和 presence_penalty。</p></div>
                        <Toggle label='不發送高級採樣參數' value={draft.omitSamplingParams === true} onChange={value => update('omitSamplingParams', value)} />
                    </div>
                    {draft.omitSamplingParams && <p className='mt-3 border-l-2 border-amber-400 pl-3 text-[10px] leading-5 text-amber-700'>這會忽略當前預設中的三項參數，包括非默認值。正常支持酒館參數的接口請保持關閉。</p>}
                </div>
                <div className='mt-5 pt-4 border-t border-slate-200'>
                    <div className='flex items-start justify-between gap-5'>
                        <div><div className='text-sm font-semibold'>400 兼容模式</div><p className='mt-1 text-[10px] leading-5 text-slate-500'>僅當接口提示“最後一條消息必須是 user”時開啟。</p></div>
                        <Toggle label='400 兼容模式' value={draft.forceUserLastMessage === true} onChange={value => update('forceUserLastMessage', value)} />
                    </div>
                    {draft.forceUserLastMessage && <p className='mt-3 border-l-2 border-amber-400 pl-3 text-[10px] leading-5 text-amber-700'>開啟後會用系統指令代替原生助手預填，可能削弱格式與文風效果。優先建議更換支持該預設的模型。</p>}
                </div>
            </section>
            <section className='pt-6 border-t border-slate-200'>
                <div className='text-[9px] tracking-[.22em] uppercase font-bold text-violet-500'>06 / Budget</div>
                <div className='mt-2 flex items-end justify-between gap-4'><div><h2 className='text-lg font-semibold'>靜態配置預算</h2><p className='mt-1 text-[10px] leading-5 text-slate-500'>這裡只比較角色、世界書、預設與歸檔；劇場內會按續寫實際使用的完整上下文統計歷史、召回和本輪輸入。</p></div><strong className='text-2xl font-serif'>{Object.values(tokenPreview).reduce((sum, value) => sum + value, 0).toLocaleString()}</strong></div>
                <div className='mt-4 grid grid-cols-4 gap-2'>{Object.entries({ '角色': tokenPreview.actor, '世界書': tokenPreview.book, '預設': tokenPreview.preset, '歸檔': tokenPreview.archive }).map(([label, value]) => <div key={label} className='py-3 rounded-xl bg-white border border-slate-200 text-center'><div className='text-[9px] text-slate-400'>{label}</div><div className='mt-1 text-xs font-bold'>{value.toLocaleString()}</div></div>)}</div>
            </section>
            <button onClick={save} disabled={saving || !draft.title.trim() || draft.characterIds.length === 0} className='w-full py-4 rounded-2xl bg-slate-900 text-white text-sm font-bold disabled:opacity-30'>{saving ? '正在保存……' : '保存並進入劇情'}</button>
        </div></main>
    </div>;
};

export default StoryTheaterEditor;
