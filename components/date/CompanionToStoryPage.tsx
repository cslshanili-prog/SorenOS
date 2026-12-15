import React, { useMemo, useState } from 'react';
import { CaretLeft, FilmSlate, MagnifyingGlass, Minus, Plus, Sparkle, SpinnerGap, Check } from '@phosphor-icons/react';
import type { CharacterGroup, CharacterProfile, Message } from '../../types';
import TokenImg from '../os/TokenImg';
import ExpandableTextarea from '../common/ExpandableTextarea';
import { charSubtitle } from '../../utils/charIdentity';
import { personKey } from '../../utils/personMatch';
import {
    TO_STORY_TAIL_DEFAULT, TO_STORY_TAIL_MAX, buildToStoryRecapPrompt, clampHow, defaultToStoryTitle, joinCandidates,
    parseToStoryRecap, toStoryTail,
} from '../../utils/companionToStory';

/** 轉成劇情頁交給見面那頭的（plans/companion-to-story.md） */
export interface CompanionToStoryRequest {
    joinerIds: string[];
    title: string;
    how: string;
    scene: string;
    privateNote: string;
    tail: string;
    /** 從 AI 的提議小卡開的：那則訊息 */
    proposalMessageId?: number;
}

/** 從選單或提議小卡打開時帶進來的 */
export interface CompanionToStoryInit {
    ids?: string[];
    how?: string;
    proposalMessageId?: number;
}

interface Props {
    char: CharacterProfile;
    characters: CharacterProfile[];
    groups: CharacterGroup[];
    userName: string;
    dateTitle: string;
    /** 這場見面的段落（照順序） */
    segments: Message[];
    summaries: string[];
    init?: CompanionToStoryInit;
    busy: boolean;
    callCompletion: (messages: Array<{ role: string; content: string }>) => Promise<string>;
    onCancel: () => void;
    onConvert: (request: CompanionToStoryRequest) => void;
}

/**
 * 陪伴轉成劇情：誰加進來、劇情名、怎麼加進來、前情兩段、附上最後幾段原文。全螢幕，蓋在見面上面。
 */
const CompanionToStoryPage: React.FC<Props> = ({ char, characters, groups, userName, dateTitle, segments, summaries, init, busy, callCompletion, onCancel, onConvert }) => {
    const candidates = useMemo(() => joinCandidates(char, characters), [char, characters]);
    const [picked, setPicked] = useState<string[]>(() => (init?.ids || []).filter(id => candidates.some(c => c.char.id === id)));
    const [query, setQuery] = useState('');
    const [titleDraft, setTitleDraft] = useState<string | null>(null);
    const title = titleDraft ?? defaultToStoryTitle(char.name, dateTitle);
    const [how, setHow] = useState(init?.how || '');
    const [scene, setScene] = useState('');
    const [privateNote, setPrivateNote] = useState('');
    const [tailCount, setTailCount] = useState(TO_STORY_TAIL_DEFAULT);
    const [writing, setWriting] = useState(false);
    const [error, setError] = useState('');

    const pickedChars = picked.flatMap(id => { const c = candidates.find(x => x.char.id === id)?.char; return c ? [c] : []; });
    const tail = useMemo(() => toStoryTail(segments, tailCount, char.name, userName), [char.name, segments, tailCount, userName]);

    const groupName = (id?: string) => (id && groups.find(g => g.id === id)?.name) || '';
    const sections = useMemo(() => {
        const key = personKey(query);
        const shown = candidates.filter(c => !key || personKey(c.char.name).includes(key) || (c.char.aliases || []).some(a => personKey(a).includes(key)));
        const out: Array<{ label: string; items: typeof shown }> = [];
        const friends = shown.filter(c => c.friend);
        if (friends.length) out.push({ label: `${char.name}的朋友`, items: friends });
        const rest = shown.filter(c => !c.friend);
        const byWorld = new Map<string, typeof shown>();
        for (const c of rest) {
            const label = groupName(c.char.groupId) || '沒有世界';
            byWorld.set(label, [...(byWorld.get(label) || []), c]);
        }
        // 跟 TA 同一個世界的排前面
        const own = groupName(char.groupId);
        for (const [label, items] of [...byWorld.entries()].sort(([a], [b]) => Number(b === own) - Number(a === own))) out.push({ label, items });
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [candidates, char.groupId, char.name, groups, query]);

    const toggle = (id: string) => setPicked(list => list.includes(id) ? list.filter(x => x !== id) : [...list, id]);

    const writeRecap = async () => {
        if (writing || segments.length === 0) return;
        setWriting(true);
        setError('');
        try {
            const prompt = buildToStoryRecapPrompt({
                charName: char.name,
                userName,
                joinerNames: pickedChars.map(c => c.name),
                how: clampHow(how),
                dateTitle,
                summaries,
                segments: segments.slice(-30),
            });
            const parsed = parseToStoryRecap(await callCompletion([{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }]));
            setScene(parsed.scene);
            setPrivateNote(parsed.privateNote);
        } catch (e: any) {
            setError(`前情沒寫成：${e?.message || e}`);
        } finally {
            setWriting(false);
        }
    };

    const convert = () => {
        if (picked.length === 0 || busy || writing) return;
        onConvert({ joinerIds: picked, title: title.trim() || defaultToStoryTitle(char.name, dateTitle), how: clampHow(how), scene: scene.trim(), privateNote: privateNote.trim(), tail, ...(init?.proposalMessageId ? { proposalMessageId: init.proposalMessageId } : {}) });
    };

    return (
        <div className="absolute inset-0 z-[300] bg-stone-100 text-slate-800 flex flex-col animate-slide-up" data-testid="companion-to-story">
            <div className="shrink-0 bg-white border-b border-slate-200" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="h-14 flex items-center gap-2 px-3">
                    <button onClick={onCancel} aria-label="返回" className="p-2 rounded-full text-slate-600 hover:bg-slate-100"><CaretLeft size={22} /></button>
                    <div className="min-w-0">
                        <div className="font-bold text-slate-700 leading-tight">轉成劇情</div>
                        <div className="text-[11px] text-slate-400 truncate">有人加進來，接著這一刻變成好幾個人的劇情</div>
                    </div>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-5" style={{ paddingBottom: 'calc(var(--safe-bottom) + 1.5rem)' }}>
                <div className="max-w-2xl mx-auto space-y-7">
                    <p className="text-[11px] leading-5 text-slate-500">這場陪伴不會結束，之後照樣能回見面記錄接著，也能從劇情把 {char.name} 帶回這一場。劇情是真實時間陪伴：裡面發生的事會寫進每位演員的記憶。</p>

                    <section>
                        <div className="flex items-end justify-between gap-3">
                            <div className="text-sm font-semibold">誰加進來</div>
                            {picked.length > 0 && <div className="text-[10px] text-violet-600 truncate">{pickedChars.map(c => c.name).join('、')}</div>}
                        </div>
                        <div className="mt-3 flex items-center gap-2 h-10 px-3 rounded-xl bg-white border border-slate-200">
                            <MagnifyingGlass size={15} className="text-slate-400" />
                            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜尋名字或別名" className="min-w-0 flex-1 bg-transparent text-sm outline-none" data-testid="to-story-search" />
                        </div>
                        {candidates.length === 0 ? (
                            <p className="mt-3 text-[11px] text-slate-400">還沒有別的角色能加進來。</p>
                        ) : sections.length === 0 ? (
                            <p className="mt-3 text-[11px] text-slate-400">沒有找到。</p>
                        ) : sections.map(section => (
                            <div key={section.label} className="mt-4">
                                <div className="px-1 text-[10px] font-bold text-slate-400 tracking-wider">{section.label}</div>
                                <div className="mt-2 grid grid-cols-2 gap-2">
                                    {section.items.map(({ char: c }) => {
                                        const on = picked.includes(c.id);
                                        const sub = charSubtitle(c);
                                        return (
                                            <button key={c.id} type="button" onClick={() => toggle(c.id)} aria-pressed={on} data-testid="to-story-candidate"
                                                className={`flex items-center gap-2.5 p-2.5 rounded-2xl border text-left ${on ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}>
                                                <TokenImg value={c.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                                                <span className="min-w-0 flex-1">
                                                    <span className="block text-sm font-semibold truncate">{c.name}</span>
                                                    {sub && <span className="block text-[9px] text-slate-400 truncate">{sub}</span>}
                                                </span>
                                                <span className={`w-5 h-5 shrink-0 rounded-full border-2 grid place-items-center ${on ? 'bg-violet-600 border-violet-600 text-white' : 'border-slate-300'}`}>{on && <Check size={11} weight="bold" />}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </section>

                    <section>
                        <div className="text-sm font-semibold">劇情名</div>
                        <input value={title} onChange={e => setTitleDraft(e.target.value)} className="mt-3 w-full h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm outline-none" data-testid="to-story-title" />
                    </section>

                    <section>
                        <div className="text-sm font-semibold">怎麼加進來</div>
                        <p className="mt-1 text-[10px] text-slate-500">一句就好，可以留空。</p>
                        <input value={how} onChange={e => setHow(e.target.value)} maxLength={80} placeholder={`例如：剛好下班路過、${char.name}打電話叫來的`} className="mt-3 w-full h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm outline-none" data-testid="to-story-how" />
                    </section>

                    <section>
                        <div className="flex items-center justify-between gap-3">
                            <div><div className="text-sm font-semibold">前情</div><p className="mt-1 text-[10px] text-slate-500">照這場見面最近的原文寫；可以自己改，也可以留空。</p></div>
                            <button type="button" onClick={() => void writeRecap()} disabled={writing || segments.length === 0} className="shrink-0 h-8 px-3 rounded-full bg-violet-600 text-white text-[11px] font-bold inline-flex items-center gap-1.5 disabled:opacity-40" data-testid="to-story-write">
                                {writing ? <SpinnerGap size={13} className="animate-spin" /> : <Sparkle size={13} weight="fill" />}{scene || privateNote ? '重寫' : '讓 AI 寫'}
                            </button>
                        </div>
                        <div className="mt-3 text-[11px] font-semibold text-slate-600">眼前的場景 <span className="font-normal text-slate-400">· 剛到的人也看得到</span></div>
                        <ExpandableTextarea title="眼前的場景" wrapperClassName="mt-2" value={scene} onChange={setScene} rows={4} placeholder="例如：夜市盡頭的小攤，兩人並肩坐著，桌上剩半碗剉冰……"
                            className="w-full min-h-24 rounded-2xl border border-slate-200 bg-white p-3 text-xs leading-6 outline-none resize-y" />
                        <div className="mt-4 text-[11px] font-semibold text-slate-600">只有你們兩個知道的 <span className="font-normal text-slate-400">· 剛到的人不知道</span></div>
                        <ExpandableTextarea title="只有你們兩個知道的" wrapperClassName="mt-2" value={privateNote} onChange={setPrivateNote} rows={4} placeholder="例如：剛才說到一半的話、還沒和好的事……"
                            className="w-full min-h-24 rounded-2xl border border-slate-200 bg-white p-3 text-xs leading-6 outline-none resize-y" />
                        {error && <p className="mt-2 text-[10px] text-rose-600">{error}</p>}
                    </section>

                    <section>
                        <div className="flex items-center justify-between gap-3">
                            <div><div className="text-sm font-semibold">附上最後幾段原文</div><p className="mt-1 text-[10px] text-slate-500">給第一幕接著寫；{char.name}本來就記得這場見面。</p></div>
                            <div className="shrink-0 flex items-center gap-2">
                                <button type="button" aria-label="少一段" onClick={() => setTailCount(n => Math.max(0, n - 1))} className="w-8 h-8 rounded-full bg-white border border-slate-200 grid place-items-center"><Minus size={13} /></button>
                                <strong className="w-6 text-center text-sm">{tailCount}</strong>
                                <button type="button" aria-label="多一段" onClick={() => setTailCount(n => Math.min(TO_STORY_TAIL_MAX, n + 1))} className="w-8 h-8 rounded-full bg-white border border-slate-200 grid place-items-center"><Plus size={13} /></button>
                            </div>
                        </div>
                        {tail && <pre className="mt-3 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-2xl bg-white border border-slate-200 p-3 text-[11px] leading-5 text-slate-500 font-sans">{tail}</pre>}
                    </section>
                </div>
            </div>
            <div className="shrink-0 px-4 pt-3 border-t border-slate-200 bg-stone-100" style={{ paddingBottom: 'calc(var(--safe-bottom) + 0.75rem)' }}>
                <button type="button" onClick={convert} disabled={picked.length === 0 || busy || writing} className="w-full max-w-2xl mx-auto py-4 rounded-2xl bg-slate-900 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-30" data-testid="to-story-go">
                    {busy ? <SpinnerGap size={17} className="animate-spin" /> : <FilmSlate size={17} />}
                    {picked.length === 0 ? '先選誰加進來' : '轉成劇情'}
                </button>
            </div>
        </div>
    );
};

export default CompanionToStoryPage;
