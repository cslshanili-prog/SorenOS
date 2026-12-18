import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CaretLeft, Check, MagnifyingGlass } from '@phosphor-icons/react';
import type { CharacterGroup, CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import TokenImg from '../os/TokenImg';
import { charSubtitle } from '../../utils/charIdentity';
import { personKey } from '../../utils/personMatch';
import type { JoinCandidate } from '../../utils/companionToStory';

/**
 * 見面找人一起（plans/meeting-merge.md 第 6 節）：搜尋、朋友排前面、其餘照世界分組（跟主角同一個世界的在前）。
 * 入口頁的「一起見面」和見面中的「加人」共用這份清單。角色和配角都列，小號、下戲的不列（utils/companionToStory.ts 的 joinCandidates）。
 */
export const MeetingCandidateList: React.FC<{
    host: CharacterProfile;
    candidates: JoinCandidate[];
    groups: CharacterGroup[];
    picked: string[];
    onToggle: (id: string) => void;
    /** 一個能選的都沒有時那句 */
    emptyText?: string;
}> = ({ host, candidates, groups, picked, onToggle, emptyText }) => {
    const [query, setQuery] = useState('');
    const sections = useMemo(() => {
        const groupName = (id?: string) => (id && groups.find(g => g.id === id)?.name) || '';
        const key = personKey(query);
        const shown = candidates.filter(c => !key || personKey(c.char.name).includes(key) || (c.char.aliases || []).some(a => personKey(a).includes(key)));
        const out: Array<{ label: string; items: JoinCandidate[] }> = [];
        const friends = shown.filter(c => c.friend);
        if (friends.length) out.push({ label: `${host.name}的朋友`, items: friends });
        const byWorld = new Map<string, JoinCandidate[]>();
        for (const c of shown.filter(x => !x.friend)) {
            const label = groupName(c.char.groupId) || '沒有世界';
            byWorld.set(label, [...(byWorld.get(label) || []), c]);
        }
        const own = groupName(host.groupId);
        for (const [label, items] of [...byWorld.entries()].sort(([a], [b]) => Number(b === own) - Number(a === own))) out.push({ label, items });
        return out;
    }, [candidates, groups, host.groupId, host.name, query]);

    return (
        <div>
            <div className="flex items-center gap-2 h-10 px-3 rounded-xl bg-white border border-slate-200">
                <MagnifyingGlass size={15} className="text-slate-400" />
                <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜尋名字或別名" className="min-w-0 flex-1 bg-transparent text-sm outline-none" data-testid="meeting-people-search" />
            </div>
            {candidates.length === 0 ? (
                <p className="mt-3 text-[11px] text-slate-400">{emptyText || '還沒有別的角色能一起來。'}</p>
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
                                <button key={c.id} type="button" onClick={() => onToggle(c.id)} aria-pressed={on} data-testid="meeting-people-candidate" data-char-id={c.id}
                                    className={`flex items-center gap-2.5 p-2.5 rounded-2xl border text-left ${on ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}>
                                    {c.avatar
                                        ? <TokenImg value={c.avatar} alt="" className="w-9 h-9 rounded-full object-cover shrink-0" />
                                        : <span className="w-9 h-9 rounded-full shrink-0 bg-slate-200 text-slate-500 text-xs font-bold grid place-items-center" aria-hidden="true">{c.name.slice(0, 1)}</span>}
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
        </div>
    );
};

/** 全螢幕頁的殼：頂端返回＋標題、底下一排按鈕（返回鍵接 OS 的返回） */
export const MeetingPeopleShell: React.FC<{
    title: string;
    subtitle?: string;
    onBack: () => void;
    footer: React.ReactNode;
    children: React.ReactNode;
    testId?: string;
    /** 自己接 OS 的返回鍵（預設接）；蓋在見面畫面上的由見面那頭的 backOverride 接，這裡不搶 */
    ownBack?: boolean;
}> = ({ title, subtitle, onBack, footer, children, testId, ownBack = true }) => {
    const { registerBackHandler } = useOS();
    const backRef = useRef(onBack);
    backRef.current = onBack;
    useEffect(() => {
        if (!ownBack) return;
        return registerBackHandler(() => { backRef.current(); return true; });
    }, [registerBackHandler, ownBack]);
    return (
        <div className="absolute inset-0 z-[300] bg-stone-100 text-slate-800 flex flex-col animate-slide-up" data-testid={testId}>
            <div className="shrink-0 bg-white border-b border-slate-200" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="h-14 flex items-center gap-2 px-3">
                    <button type="button" onClick={onBack} aria-label="返回" className="p-2 rounded-full text-slate-600 hover:bg-slate-100"><CaretLeft size={22} /></button>
                    <div className="min-w-0">
                        <div className="font-bold text-slate-700 leading-tight">{title}</div>
                        {subtitle && <div className="text-[11px] text-slate-400 truncate">{subtitle}</div>}
                    </div>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-5">
                <div className="max-w-2xl mx-auto space-y-6">{children}</div>
            </div>
            <div className="shrink-0 bg-white border-t border-slate-200 px-4 pt-3" style={{ paddingBottom: 'calc(var(--safe-bottom) + 0.75rem)' }}>
                <div className="max-w-2xl mx-auto flex flex-col gap-2">{footer}</div>
            </div>
        </div>
    );
};

/**
 * 見面入口的「一起見面」：選完主角後，再找人一起來（可以不選）。選好按完成回到票券頁。
 */
export const MeetingGuestPickerPage: React.FC<{
    host: CharacterProfile;
    candidates: JoinCandidate[];
    groups: CharacterGroup[];
    initial: string[];
    onCancel: () => void;
    onDone: (ids: string[]) => void;
}> = ({ host, candidates, groups, initial, onCancel, onDone }) => {
    const [picked, setPicked] = useState<string[]>(() => initial.filter(id => candidates.some(c => c.char.id === id)));
    const toggle = (id: string) => setPicked(list => list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
    const names = picked.flatMap(id => { const c = candidates.find(x => x.char.id === id)?.char; return c ? [c.name] : []; });
    return (
        <MeetingPeopleShell
            title="一起見面"
            subtitle={`跟${host.name}一起，還有誰`}
            onBack={onCancel}
            testId="meeting-guest-picker"
            footer={<>
                {names.length > 0 && <div className="text-[11px] text-violet-600 truncate">{host.name}、{names.join('、')}</div>}
                <button type="button" onClick={() => onDone(picked)} className="h-12 rounded-2xl bg-slate-800 text-white text-sm font-bold" data-testid="meeting-guest-done">
                    {picked.length ? `好了（一起 ${picked.length + 1} 位）` : `就${host.name}一位`}
                </button>
            </>}
        >
            <p className="text-[11px] leading-5 text-slate-500">這場掛在{host.name}的見面記錄上，一起來的人也會記得這場（列在他們自己的見面記錄裡）。見面中也能再加人、請人先走。</p>
            <MeetingCandidateList host={host} candidates={candidates} groups={groups} picked={picked} onToggle={toggle} />
        </MeetingPeopleShell>
    );
};
