import React, { useMemo, useRef, useState } from 'react';
import { Check, Eye, FloppyDisk, MagnifyingGlass, PencilSimple, Plus, Trash, UserCircle } from '@phosphor-icons/react';
import type { CharacterProfile, StoryTheaterMask, StoryTheaterMaskSelection, UserProfile } from '../../types';
import TokenImg from '../os/TokenImg';
import ExpandableTextarea from '../common/ExpandableTextarea';
import { personaOptions } from '../../utils/calendarView';
import { globalPersonaKey, profileForPersonaKey } from '../../utils/userPersona';
import { knowsPersona } from '../../utils/chatLine';
import { isPersonaSelection, resolveStoryPresent, selectionKey, togglePresenceSelection } from '../../utils/storyPresence';
import { createStoryTheaterMaskDraft } from '../../utils/storyTheater';
import { isAltChar } from '../../utils/charAlt';
import { sortByCast } from '../../utils/castRole';
import { MeetingPeopleShell } from './MeetingPeoplePicker';
import { deleteMeetingMask, saveMeetingMask, useMeetingMasks } from './meetingMasks';

/**
 * 見面裡在場的你（plans/meeting-merge.md 7.2、7.3）：多選，一個都不選＝旁觀（你只當作者）。
 * 票券頁的「你」、見面畫面的「你」頭像、見面設定「在場的你」都開這一頁。
 * 不是演的那場只能選身份卡：寫進記憶的必須是真的你。演的那場還能選你演的角色（不能同時是這場的演員）和原創人物（面具，跟劇情共用）。
 */
export const MeetingPresencePickerPage: React.FC<{
    host: CharacterProfile;
    /** 這場的角色（主角第一位）：每張卡底下寫誰認識；演的那場這些人不能拿來演 */
    cast: CharacterProfile[];
    profileBase: UserProfile;
    /** 這場那條線的那張卡 */
    lineKey: string | undefined;
    /** 現在選的（[]＝旁觀） */
    initial: StoryTheaterMaskSelection[];
    /** 見面已經開始：改了從下一段起 */
    started?: boolean;
    /** 這場是演的：多「你演的角色」和「原創人物」 */
    fiction?: boolean;
    /** 演的那場演員帶著自己的記憶（帶著才寫誰認識哪張卡） */
    carryMemory?: boolean;
    /** 你能演的角色從這裡挑（演的那場才用） */
    characters?: CharacterProfile[];
    onCancel: () => void;
    onDone: (selections: StoryTheaterMaskSelection[]) => void;
    /** 蓋在見面畫面上的由見面那頭接返回鍵 */
    ownBack?: boolean;
    /** 見面那頭接返回鍵時，按返回該做什麼放這裡（原創人物編輯頁開著時先回到選人頁） */
    backRef?: React.MutableRefObject<(() => void) | null>;
}> = ({ host, cast, profileBase, lineKey, initial, started = false, fiction = false, carryMemory = false, characters = [], onCancel, onDone, ownBack = true, backRef }) => {
    const personas = useMemo(() => personaOptions(profileBase), [profileBase]);
    const masks = useMeetingMasks();
    const castIds = useMemo(() => new Set(cast.map(c => c.id)), [cast]);
    // 小號不單獨列（本人就能演）；這場的演員不能拿來演；主角在前、配角在後
    const playable = useMemo(() => (fiction ? sortByCast(characters.filter(c => !isAltChar(c) && !castIds.has(c.id))) : []), [fiction, characters, castIds]);
    const keyOf = (s: StoryTheaterMaskSelection) => selectionKey(s, profileBase);
    const [picked, setPicked] = useState<StoryTheaterMaskSelection[]>(() => {
        const valid = new Set(personas.map(p => `persona:${p.key}`));
        const seen = new Set<string>();
        return initial.flatMap(s => {
            const pinned: StoryTheaterMaskSelection = s.type === 'user' ? { type: 'persona', key: globalPersonaKey(profileBase) } : s;
            if (!fiction && !isPersonaSelection(pinned)) return [];
            if (pinned.type === 'persona' && !valid.has(keyOf(pinned))) return [];
            if (pinned.type === 'character' && castIds.has(pinned.id)) return [];
            const key = keyOf(pinned);
            if (seen.has(key)) return [];
            seen.add(key);
            return [pinned];
        });
    });
    const [query, setQuery] = useState('');
    const [draft, setDraft] = useState<StoryTheaterMask | null>(null);
    const pickedKeys = new Set(picked.map(keyOf));
    const has = (s: StoryTheaterMaskSelection) => pickedKeys.has(keyOf(s));
    const toggle = (s: StoryTheaterMaskSelection) => setPicked(list => togglePresenceSelection(list, s, profileBase));
    // 照選的順序解析（刪了的、這場不能選的不算）
    const pickedPresent = picked.flatMap(s => {
        if (s.type === 'character' && castIds.has(s.id)) return [];
        const p = resolveStoryPresent(s, profileBase, characters, masks);
        return p ? [{ selection: s, present: p }] : [];
    });
    const spectate = pickedPresent.length === 0;
    const done = () => onDone(pickedPresent.map(x => x.selection));
    const knownBy = (personaKey: string): string[] => cast.filter(c => knowsPersona(c, personaKey)).map(c => c.name);
    const showKnowers = !fiction || carryMemory;
    const q = query.trim().toLowerCase();
    const hit = (name: string) => !q || (name || '').toLowerCase().includes(q);

    if (backRef) backRef.current = draft ? () => setDraft(null) : onCancel;

    if (draft) return (
        <MaskEditorPage
            draft={draft}
            exists={masks.some(m => m.id === draft.id)}
            ownBack={ownBack}
            onBack={() => setDraft(null)}
            onChange={setDraft}
            onSaved={saved => {
                const target: StoryTheaterMaskSelection = { type: 'custom', id: saved.id };
                setPicked(list => (list.some(s => keyOf(s) === keyOf(target)) ? list : [...list, target]));
                setDraft(null);
            }}
            onDeleted={id => {
                setPicked(list => list.filter(s => !(s.type === 'custom' && s.id === id)));
                setDraft(null);
            }}
        />
    );

    const tick = (on: boolean) => <span className={`w-5 h-5 shrink-0 rounded-full border-2 grid place-items-center ${on ? 'bg-violet-600 border-violet-600 text-white' : 'border-slate-300'}`}>{on && <Check size={11} weight="bold" />}</span>;

    return (
        <MeetingPeopleShell
            title="在場的你"
            subtitle={started ? '改了從下一段起' : fiction ? `跟${host.name}演這場戲，你演誰` : `跟${host.name}這場見面，你是誰`}
            onBack={onCancel}
            ownBack={ownBack}
            testId="meeting-presence-picker"
            footer={<>
                <div className="text-[11px] text-violet-600 truncate" data-testid="meeting-presence-summary">
                    {spectate ? '旁觀：你不在場，寫的是旁白和指示' : pickedPresent.map(x => x.present.name || '你').join('、')}
                </div>
                <button type="button" onClick={done} className="h-12 rounded-2xl bg-slate-800 text-white text-sm font-bold" data-testid="meeting-presence-done">
                    {spectate ? '好了（旁觀）' : pickedPresent.length === 1 ? '好了' : `好了（在場 ${pickedPresent.length} 位）`}
                </button>
            </>}
        >
            <p className="text-[11px] leading-5 text-slate-500">
                {fiction
                    ? '這場是演的：你可以用身份卡上台、演某個角色，或用原創人物；可以好幾個一起，都由你執筆。戲裡的身份不會改你的檔案，也不算真的發生過。一個都不選就是旁觀：你寫旁白和指示。'
                    : '可以好幾張卡一起在場，各是各的人，都由你執筆；每個角色照自己認識的那張看你、記這場。一張都不選就是旁觀：角色們過自己的時間，你寫旁白和指示。'}
            </p>
            {fiction && (
                <label className="flex items-center gap-2 h-10 px-3 rounded-xl bg-white border border-slate-200">
                    <MagnifyingGlass size={15} className="text-slate-400" />
                    <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜尋身份卡、角色、原創人物" className="min-w-0 flex-1 bg-transparent text-xs outline-none" data-testid="meeting-presence-search" />
                </label>
            )}
            <section>
                <h3 className="px-1 text-[10px] font-bold text-slate-400 tracking-wider">身份卡</h3>
                <div className="mt-2 space-y-2">
                    {personas.filter(p => hit(p.name)).map(p => {
                        const selection: StoryTheaterMaskSelection = { type: 'persona', key: p.key };
                        const on = has(selection);
                        const bio = profileForPersonaKey(profileBase, p.key).bio;
                        const knowers = knownBy(p.key);
                        const line = p.key === lineKey;
                        return (
                            <button key={p.key} type="button" onClick={() => toggle(selection)} aria-pressed={on}
                                data-testid="meeting-presence-persona" data-persona-key={p.key}
                                className={`w-full flex items-center gap-3 p-3 rounded-2xl border text-left ${on ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}>
                                {p.avatar
                                    ? <TokenImg value={p.avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                                    : <UserCircle size={40} weight="light" className="text-slate-300 shrink-0" />}
                                <span className="min-w-0 flex-1">
                                    <span className="flex items-center gap-1.5">
                                        <span className="text-sm font-semibold truncate">{p.name || '你'}</span>
                                        {line && <span className="shrink-0 px-1.5 rounded-full bg-slate-100 text-[9px] font-bold text-slate-500">這場那條線</span>}
                                    </span>
                                    <span className="block mt-0.5 text-[10px] text-slate-400 line-clamp-1">{bio || '沒寫簡介'}</span>
                                    {showKnowers && (
                                        <span className={`block mt-0.5 text-[10px] truncate ${knowers.length ? 'text-violet-500' : 'text-slate-400'}`}>
                                            {knowers.length ? `${knowers.join('、')}認識` : '在場的人都不認識'}
                                        </span>
                                    )}
                                </span>
                                {tick(on)}
                            </button>
                        );
                    })}
                </div>
            </section>
            {fiction && (
                <section data-testid="meeting-presence-characters">
                    <h3 className="px-1 text-[10px] font-bold text-slate-400 tracking-wider">你演的角色</h3>
                    <p className="px-1 mt-1 text-[10px] text-slate-400">勾了的角色由你執筆，不會自己行動；這場的演員不能拿來演。</p>
                    {playable.length === 0
                        ? <p className="mt-3 px-1 text-[11px] text-slate-400">沒有別的角色可以演</p>
                        : <div className="mt-3 grid grid-cols-4 gap-x-2 gap-y-4">
                            {playable.filter(c => hit(c.name)).map(c => {
                                const selection: StoryTheaterMaskSelection = { type: 'character', id: c.id };
                                const on = has(selection);
                                return (
                                    <button key={c.id} type="button" onClick={() => toggle(selection)} aria-pressed={on} className="min-w-0 text-center"
                                        data-testid="meeting-presence-character" data-char-id={c.id}>
                                        <span className={`block mx-auto w-14 h-14 rounded-full p-0.5 ${on ? 'ring-2 ring-violet-500 ring-offset-2 ring-offset-stone-100' : ''}`}>
                                            {c.avatar
                                                ? <TokenImg value={c.avatar} alt="" className="w-full h-full rounded-full object-cover" />
                                                : <span className="w-full h-full rounded-full bg-slate-200 text-slate-500 grid place-items-center text-sm font-bold">{c.name.slice(0, 1)}</span>}
                                        </span>
                                        <span className={`mt-2 block text-[10px] font-semibold truncate ${on ? 'text-violet-700' : ''}`}>{c.name}</span>
                                    </button>
                                );
                            })}
                        </div>}
                </section>
            )}
            {fiction && (
                <section data-testid="meeting-presence-masks">
                    <div className="px-1 flex items-center justify-between gap-2">
                        <div>
                            <h3 className="text-[10px] font-bold text-slate-400 tracking-wider">原創人物</h3>
                            <p className="mt-1 text-[10px] text-slate-400">跟劇情共用，可以重複用。點一下加入或拿掉，筆是修改。</p>
                        </div>
                        <button type="button" onClick={() => setDraft(createStoryTheaterMaskDraft())} data-testid="meeting-presence-new-mask"
                            className="shrink-0 h-8 px-3 rounded-full bg-slate-800 text-white text-[11px] font-bold flex items-center gap-1"><Plus size={13} />新建</button>
                    </div>
                    {masks.length === 0
                        ? <button type="button" onClick={() => setDraft(createStoryTheaterMaskDraft())} className="mt-3 w-full py-6 rounded-2xl border border-dashed border-slate-300 text-xs text-slate-400">還沒有原創人物，點這裡新建</button>
                        : <div className="mt-2 space-y-2">
                            {masks.filter(m => hit(m.name)).map(m => {
                                const selection: StoryTheaterMaskSelection = { type: 'custom', id: m.id };
                                const on = has(selection);
                                return (
                                    <div key={m.id} className={`flex items-center gap-1 rounded-2xl border pr-1 ${on ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}>
                                        <button type="button" onClick={() => toggle(selection)} aria-pressed={on} data-testid="meeting-presence-mask" data-mask-id={m.id}
                                            className="min-w-0 flex-1 flex items-center gap-3 p-3 text-left">
                                            {m.avatar
                                                ? <TokenImg value={m.avatar} alt="" className="w-10 h-10 rounded-full object-cover shrink-0" />
                                                : <span className="w-10 h-10 rounded-full shrink-0 bg-violet-100 text-violet-500 grid place-items-center font-serif font-bold">{m.name.slice(0, 1)}</span>}
                                            <span className="min-w-0 flex-1">
                                                <span className="block text-sm font-semibold truncate">{m.name}</span>
                                                <span className="block mt-0.5 text-[10px] text-slate-400 truncate">{m.description || '還沒寫人物簡介'}</span>
                                            </span>
                                            {tick(on)}
                                        </button>
                                        <button type="button" onClick={() => setDraft({ ...m })} aria-label={`修改 ${m.name}`} className="w-9 h-9 shrink-0 rounded-full grid place-items-center text-slate-400"><PencilSimple size={15} /></button>
                                    </div>
                                );
                            })}
                        </div>}
                </section>
            )}
            <section>
                <button type="button" onClick={() => setPicked([])} aria-pressed={spectate} data-testid="meeting-presence-spectate"
                    className={`w-full flex items-center gap-3 p-3 rounded-2xl border text-left ${spectate ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}>
                    <span className="w-10 h-10 rounded-full shrink-0 bg-slate-100 text-slate-500 grid place-items-center"><Eye size={20} /></span>
                    <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">旁觀：我不在場</span>
                        <span className="block mt-0.5 text-[10px] text-slate-400">{fiction ? '你只當導演：寫旁白和指示，戲裡不會有一個「你」。' : '角色們自己的時間；你寫的是旁白和指示，不會有一個「你」出現。對你的好感不評。'}</span>
                    </span>
                    {tick(spectate)}
                </button>
            </section>
        </MeetingPeopleShell>
    );
};

/** 原創人物的編輯頁（全螢幕，蓋在選人頁上）：存了自動加進在場 */
const MaskEditorPage: React.FC<{
    draft: StoryTheaterMask;
    exists: boolean;
    ownBack: boolean;
    onBack: () => void;
    onChange: (draft: StoryTheaterMask) => void;
    onSaved: (mask: StoryTheaterMask) => void;
    onDeleted: (id: string) => void;
}> = ({ draft, exists, ownBack, onBack, onChange, onSaved, onDeleted }) => {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const imageInput = useRef<HTMLInputElement>(null);
    const patch = (updates: Partial<StoryTheaterMask>) => onChange({ ...draft, ...updates, updatedAt: Date.now() });
    const save = async () => {
        if (!draft.name.trim() || busy) return;
        setBusy(true); setError('');
        try {
            const next = { ...draft, name: draft.name.trim(), description: draft.description.trim(), updatedAt: Date.now() };
            await saveMeetingMask(next);
            onSaved(next);
        } catch { setError('沒存成功，再試一次'); }
        finally { setBusy(false); }
    };
    const remove = async () => {
        if (busy) return;
        setBusy(true); setError('');
        try { await deleteMeetingMask(draft.id); onDeleted(draft.id); }
        catch { setError('沒刪成功，再試一次'); }
        finally { setBusy(false); }
    };
    return (
        <MeetingPeopleShell
            title={exists ? '編輯原創人物' : '新建原創人物'}
            subtitle="見面和劇情共用"
            onBack={onBack}
            ownBack={ownBack}
            testId="meeting-mask-editor"
            footer={<>
                {error && <div className="text-[11px] text-rose-500">{error}</div>}
                <div className="flex gap-2">
                    {exists && (
                        <button type="button" onClick={() => void remove()} disabled={busy} aria-label="刪除這個原創人物"
                            className="h-12 w-12 shrink-0 rounded-2xl border border-rose-200 text-rose-500 grid place-items-center disabled:opacity-40"><Trash size={18} /></button>
                    )}
                    <button type="button" onClick={() => void save()} disabled={busy || !draft.name.trim()} data-testid="meeting-mask-save"
                        className="h-12 flex-1 rounded-2xl bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-30">
                        <FloppyDisk size={16} />{busy ? '保存中' : '保存並加入在場'}
                    </button>
                </div>
            </>}
        >
            <div className="grid grid-cols-[72px_1fr] gap-4 items-start">
                <button type="button" onClick={() => imageInput.current?.click()} aria-label="換頭像"
                    className="w-[72px] h-[72px] rounded-full overflow-hidden bg-white border border-slate-200 grid place-items-center">
                    {draft.avatar ? <TokenImg value={draft.avatar} alt="" className="w-full h-full object-cover" /> : <UserCircle size={36} className="text-slate-300" />}
                </button>
                <div className="space-y-3">
                    <input value={draft.name} onChange={e => patch({ name: e.target.value })} placeholder="人物名字" data-testid="meeting-mask-name"
                        className="w-full px-3 py-2.5 rounded-xl bg-white border border-slate-200 text-sm outline-none" />
                    <input value={draft.description} onChange={e => patch({ description: e.target.value })} placeholder="身份、外貌、與其他人的關係"
                        className="w-full px-3 py-2.5 rounded-xl bg-white border border-slate-200 text-xs outline-none" />
                </div>
            </div>
            <input ref={imageInput} type="file" accept="image/*" className="hidden" onChange={e => {
                const file = e.target.files?.[0];
                e.currentTarget.value = '';
                if (!file) return;
                const reader = new FileReader();
                reader.onload = () => patch({ avatar: String(reader.result || '') });
                reader.readAsDataURL(file);
            }} />
            <label className="block">
                <span className="text-[10px] font-bold text-slate-500">核心性格與行動邊界</span>
                <ExpandableTextarea title="核心性格與行動邊界" value={draft.coreInstruction || ''} onChange={v => patch({ coreInstruction: v })}
                    className="mt-1 w-full min-h-28 p-3 rounded-xl bg-white border border-slate-200 text-xs leading-6 resize-y outline-none" placeholder="這個人通常怎樣判斷、說話和行動？" />
            </label>
            <label className="block">
                <span className="text-[10px] font-bold text-slate-500">所屬世界觀</span>
                <ExpandableTextarea title="所屬世界觀" value={draft.worldview || ''} onChange={v => patch({ worldview: v })}
                    className="mt-1 w-full min-h-24 p-3 rounded-xl bg-white border border-slate-200 text-xs leading-6 resize-y outline-none" placeholder="時代、身份背景、特殊規則……" />
            </label>
        </MeetingPeopleShell>
    );
};

/** 頭像小圓：在場的你（票券頁、見面畫面共用） */
export const PresenceFace: React.FC<{ name: string; avatar?: string; className?: string }> = ({ name, avatar, className = 'w-6 h-6' }) => (avatar
    ? <TokenImg value={avatar} alt="" className={`${className} rounded-full object-cover`} />
    : <span className={`${className} rounded-full bg-violet-100 text-violet-700 text-[10px] font-bold grid place-items-center`} aria-hidden="true">{(name || '你').slice(0, 1)}</span>);
