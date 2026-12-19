import React, { useMemo, useState } from 'react';
import { Check, Eye, UserCircle } from '@phosphor-icons/react';
import type { CharacterProfile, StoryTheaterMaskSelection, UserProfile } from '../../types';
import TokenImg from '../os/TokenImg';
import { personaOptions } from '../../utils/calendarView';
import { profileForPersonaKey } from '../../utils/userPersona';
import { knowsPersona } from '../../utils/chatLine';
import { selectionKey } from '../../utils/storyPresence';
import { MeetingPeopleShell } from './MeetingPeoplePicker';

/**
 * 見面裡在場的你（plans/meeting-merge.md 7.2）：身份卡多選，一張都不選＝旁觀（你只當作者）。
 * 票券頁的「你」、見面畫面的「你」頭像、見面設定「在場的你」都開這一頁。
 * 不是演的那場只能選身份卡：寫進記憶的必須是真的你。
 */
export const MeetingPresencePickerPage: React.FC<{
    host: CharacterProfile;
    /** 這場的角色（主角第一位）：每張卡底下寫誰認識 */
    cast: CharacterProfile[];
    profileBase: UserProfile;
    /** 這場那條線的那張卡 */
    lineKey: string | undefined;
    /** 現在選的（[]＝旁觀） */
    initial: StoryTheaterMaskSelection[];
    /** 見面已經開始：改了從下一段起 */
    started?: boolean;
    onCancel: () => void;
    onDone: (selections: StoryTheaterMaskSelection[]) => void;
    /** 蓋在見面畫面上的由見面那頭接返回鍵 */
    ownBack?: boolean;
}> = ({ host, cast, profileBase, lineKey, initial, started = false, onCancel, onDone, ownBack = true }) => {
    const personas = useMemo(() => personaOptions(profileBase), [profileBase]);
    const keyOf = (s: StoryTheaterMaskSelection) => selectionKey(s, profileBase);
    const [picked, setPicked] = useState<string[]>(() => {
        const valid = new Set(personas.map(p => `persona:${p.key}`));
        return initial.map(keyOf).filter(key => valid.has(key));
    });
    const spectate = picked.length === 0;
    const toggle = (personaKey: string) => {
        const key = `persona:${personaKey}`;
        setPicked(list => list.includes(key) ? list.filter(x => x !== key) : [...list, key]);
    };
    const pickedPersonas = picked.flatMap(key => {
        const p = personas.find(x => `persona:${x.key}` === key);
        return p ? [p] : [];
    });
    const done = () => onDone(pickedPersonas.map(p => ({ type: 'persona', key: p.key } as StoryTheaterMaskSelection)));
    const knownBy = (personaKey: string): string[] => cast.filter(c => knowsPersona(c, personaKey)).map(c => c.name);

    return (
        <MeetingPeopleShell
            title="在場的你"
            subtitle={started ? '改了從下一段起' : `跟${host.name}這場見面，你是誰`}
            onBack={onCancel}
            ownBack={ownBack}
            testId="meeting-presence-picker"
            footer={<>
                <div className="text-[11px] text-violet-600 truncate" data-testid="meeting-presence-summary">
                    {spectate ? '旁觀：你不在場，寫的是旁白和指示' : pickedPersonas.map(p => p.name || '你').join('、')}
                </div>
                <button type="button" onClick={done} className="h-12 rounded-2xl bg-slate-800 text-white text-sm font-bold" data-testid="meeting-presence-done">
                    {spectate ? '好了（旁觀）' : pickedPersonas.length === 1 ? '好了' : `好了（在場 ${pickedPersonas.length} 位）`}
                </button>
            </>}
        >
            <p className="text-[11px] leading-5 text-slate-500">
                可以好幾張卡一起在場，各是各的人，都由你執筆；每個角色照自己認識的那張看你、記這場。一張都不選就是旁觀：角色們過自己的時間，你寫旁白和指示。
            </p>
            <section>
                <h3 className="px-1 text-[10px] font-bold text-slate-400 tracking-wider">身份卡</h3>
                <div className="mt-2 space-y-2">
                    {personas.map(p => {
                        const on = picked.includes(`persona:${p.key}`);
                        const bio = profileForPersonaKey(profileBase, p.key).bio;
                        const knowers = knownBy(p.key);
                        const line = p.key === lineKey;
                        return (
                            <button key={p.key} type="button" onClick={() => toggle(p.key)} aria-pressed={on}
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
                                    <span className={`block mt-0.5 text-[10px] truncate ${knowers.length ? 'text-violet-500' : 'text-slate-400'}`}>
                                        {knowers.length ? `${knowers.join('、')}認識` : '在場的人都不認識'}
                                    </span>
                                </span>
                                <span className={`w-5 h-5 shrink-0 rounded-full border-2 grid place-items-center ${on ? 'bg-violet-600 border-violet-600 text-white' : 'border-slate-300'}`}>{on && <Check size={11} weight="bold" />}</span>
                            </button>
                        );
                    })}
                </div>
            </section>
            <section>
                <button type="button" onClick={() => setPicked([])} aria-pressed={spectate} data-testid="meeting-presence-spectate"
                    className={`w-full flex items-center gap-3 p-3 rounded-2xl border text-left ${spectate ? 'bg-violet-50 border-violet-300' : 'bg-white border-slate-200'}`}>
                    <span className="w-10 h-10 rounded-full shrink-0 bg-slate-100 text-slate-500 grid place-items-center"><Eye size={20} /></span>
                    <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">旁觀：我不在場</span>
                        <span className="block mt-0.5 text-[10px] text-slate-400">角色們自己的時間；你寫的是旁白和指示，不會有一個「你」出現。對你的好感不評。</span>
                    </span>
                    <span className={`w-5 h-5 shrink-0 rounded-full border-2 grid place-items-center ${spectate ? 'bg-violet-600 border-violet-600 text-white' : 'border-slate-300'}`}>{spectate && <Check size={11} weight="bold" />}</span>
                </button>
            </section>
        </MeetingPeopleShell>
    );
};

/** 頭像小圓：在場的你（票券頁、見面畫面共用） */
export const PresenceFace: React.FC<{ name: string; avatar?: string; className?: string }> = ({ name, avatar, className = 'w-6 h-6' }) => (avatar
    ? <TokenImg value={avatar} alt="" className={`${className} rounded-full object-cover`} />
    : <span className={`${className} rounded-full bg-violet-100 text-violet-700 text-[10px] font-bold grid place-items-center`} aria-hidden="true">{(name || '你').slice(0, 1)}</span>);
