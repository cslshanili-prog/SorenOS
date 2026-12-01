/**
 * 查手機：把一個自訂 App 裝到其他角色（全螢幕頁，不是半窗）。
 * 兩個地方會開：安裝彈窗的「也裝到其他角色」（只回選了誰，按安裝才寫）、
 * 長按已安裝的 App →「裝到其他角色」（按確定就寫）。規矩在 utils/phoneCustomAppInstall.ts。
 *
 * 掛到 body：它要疊在安裝彈窗上面。
 */
import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretLeft, Check, MagnifyingGlass } from '@phosphor-icons/react';
import type { CharacterGroup, CharacterProfile, PhoneCustomApp } from '../../types';
import TokenImg from '../os/TokenImg';
import { CharacterGroupFilterBar, filterCharactersByGroup, GROUP_FILTER_ALL } from '../character/CharacterGroupFilter';
import { charAliases, charSubtitle } from '../../utils/charIdentity';
import { appInstallTargets, defaultInstallSelection } from '../../utils/phoneCustomAppInstall';

export interface PhoneAppTargetsPageProps {
    app: Pick<PhoneCustomApp, 'id' | 'name' | 'icon' | 'color'>;
    characters: CharacterProfile[];
    groups: CharacterGroup[];
    /** 現在在看誰的手機（不列在清單裡） */
    currentChar: CharacterProfile;
    /** 上一次選的（安裝彈窗再點進來時帶著）；沒給就預設勾所有還沒有的 */
    initialSelected?: string[];
    /** 確定鈕上的字：安裝彈窗是「確定」，長按選單是「裝到這些角色」 */
    confirmVerb: string;
    onClose: () => void;
    onConfirm: (charIds: string[]) => void;
}

const PhoneAppTargetsPage: React.FC<PhoneAppTargetsPageProps> = ({ app, characters, groups, currentChar, initialSelected, confirmVerb, onClose, onConfirm }) => {
    const targets = useMemo(() => appInstallTargets(characters, currentChar.id, app), [characters, currentChar.id, app]);
    const installedIds = useMemo(() => new Set(targets.filter(t => t.installed).map(t => t.char.id)), [targets]);
    const [selected, setSelected] = useState<Set<string>>(() => new Set(initialSelected ?? defaultInstallSelection(targets)));
    const [groupId, setGroupId] = useState(GROUP_FILTER_ALL);
    const [query, setQuery] = useState('');

    // 照世界篩、照戲份排（跟查手機選角色是同一套），再照搜尋字過一遍
    const shown = useMemo(() => {
        const q = query.trim().toLowerCase();
        const pool = filterCharactersByGroup(targets.map(t => t.char), groups, groupId);
        if (!q) return pool;
        return pool.filter(c => [c.name, ...charAliases(c), charSubtitle(c)].some(text => (text || '').toLowerCase().includes(q)));
    }, [targets, groups, groupId, query]);

    const toggle = (id: string) => setSelected(prev => { const next = new Set(prev); if (next.has(id)) next.delete(id); else next.add(id); return next; });
    const allShownOn = shown.length > 0 && shown.every(c => selected.has(c.id));
    const toggleShown = () => setSelected(prev => {
        const next = new Set(prev);
        for (const c of shown) { if (allShownOn) next.delete(c.id); else next.add(c.id); }
        return next;
    });

    const count = selected.size;
    const replacing = [...selected].filter(id => installedIds.has(id)).length;

    const page = (
        <div className="fixed inset-0 z-[140] flex flex-col text-white animate-fade-in" role="dialog" aria-modal="true" aria-label="裝到其他角色" data-phone-app-targets
            style={{ background: 'radial-gradient(120% 80% at 50% 0%, #161826 0%, #0a0b10 60%)' }}>
            <div className="flex shrink-0 items-center gap-3 px-4 pb-2" style={{ paddingTop: 'max(0.75rem, var(--safe-top))' }}>
                <button type="button" onClick={onClose} aria-label="返回"
                    className="grid h-9 w-9 shrink-0 place-items-center rounded-full border border-white/[0.08] bg-white/[0.05] text-white/80 active:scale-90 transition"><CaretLeft size={18} weight="bold" /></button>
                <div className="min-w-0 flex-1">
                    <div className="text-[15px] font-semibold">裝到其他角色</div>
                    <div className="truncate text-[11px] text-white/50">除了{currentChar.name}，還要裝給誰</div>
                </div>
            </div>

            <div className="mx-4 mt-1 flex shrink-0 items-center gap-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] px-3.5 py-3">
                <div className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/10 text-2xl"
                    style={{ background: `linear-gradient(135deg, ${app.color}55, ${app.color}15)` }}>{app.icon}</div>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-[14px] font-semibold">{app.name || '還沒取名的 App'}</div>
                    <div className="text-[11px] leading-relaxed text-white/50">裝過去的是同一份設定。每個角色的記錄各自生成、各自存。</div>
                </div>
            </div>

            <div className="mx-4 mt-3 flex shrink-0 items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.04] px-3">
                <MagnifyingGlass size={15} className="shrink-0 text-white/40" />
                <input value={query} onChange={e => setQuery(e.target.value)} placeholder="找角色（名字、別名、身份）" aria-label="找角色"
                    className="min-w-0 flex-1 bg-transparent py-2.5 text-[13px] text-white placeholder:text-white/35 outline-none" />
            </div>
            <CharacterGroupFilterBar characters={targets.map(t => t.char)} groups={groups} dark value={groupId} onChange={setGroupId} className="px-4 pt-2 shrink-0" />

            <div className="flex shrink-0 items-center justify-between px-5 pb-1.5 pt-3 text-[12px] text-white/55">
                <span>{shown.length} 位{query.trim() || groupId !== GROUP_FILTER_ALL ? '（篩選後）' : ''}</span>
                {shown.length > 0 && <button type="button" onClick={toggleShown} className="font-semibold text-violet-300 active:opacity-60">{allShownOn ? '這些都不選' : '這些全選'}</button>}
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto no-scrollbar px-4 pb-3">
                {targets.length === 0 ? (
                    <p className="px-4 py-16 text-center text-[13px] leading-relaxed text-white/45">沒有別的角色可以裝。</p>
                ) : shown.length === 0 ? (
                    <p className="px-4 py-16 text-center text-[13px] leading-relaxed text-white/45">沒有符合的角色。</p>
                ) : (
                    <ul className="space-y-1.5">
                        {shown.map(c => {
                            const on = selected.has(c.id);
                            const installed = installedIds.has(c.id);
                            const subtitle = charSubtitle(c);
                            return (
                                <li key={c.id}>
                                    <button type="button" role="checkbox" aria-checked={on} onClick={() => toggle(c.id)} data-target-char={c.id}
                                        className={`flex w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors ${on ? 'border-violet-400/50 bg-violet-500/[0.12]' : 'border-white/[0.07] bg-white/[0.03]'}`}>
                                        <TokenImg value={c.avatar} alt="" className="h-10 w-10 shrink-0 rounded-full bg-white/10 object-cover" />
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-[14px] font-medium">{c.name}</span>
                                            {installed
                                                ? <span className="block text-[11px] leading-snug text-amber-300/90">{on ? '已經有這個 App，會換成這份設定（記錄留著）' : '已經有這個 App，不選就不動它'}</span>
                                                : subtitle && <span className="block truncate text-[11px] text-white/45">{subtitle}</span>}
                                        </span>
                                        <span aria-hidden="true" className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border ${on ? 'border-violet-400 bg-violet-500 text-white' : 'border-white/25 text-transparent'}`}><Check size={14} weight="bold" /></span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>

            <div className="shrink-0 border-t border-white/[0.07] px-4 pt-3" style={{ paddingBottom: 'max(0.9rem, var(--safe-bottom))' }}>
                {replacing > 0 && <p className="mb-2 text-center text-[11px] text-amber-300/90">其中 {replacing} 位已經有這個 App，會換成這份設定。</p>}
                <button type="button" onClick={() => onConfirm([...selected])} data-targets-confirm
                    className="w-full rounded-2xl bg-violet-500 py-3.5 text-[14px] font-bold text-white active:scale-[0.99] transition">
                    {count > 0 ? `${confirmVerb}（${count} 位）` : '一位都不選'}
                </button>
            </div>
        </div>
    );
    return typeof document === 'undefined' ? page : createPortal(page, document.body);
};

export default PhoneAppTargetsPage;
