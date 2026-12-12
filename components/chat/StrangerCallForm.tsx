import React, { useEffect, useMemo, useState } from 'react';
import { CircleNotch, Sparkle, UsersThree } from '@phosphor-icons/react';
import type { CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import TokenImg from '../os/TokenImg';
import { globalPersonaKey, personaAvatarForKey, personaNameForKey, REAL_IDENTITY_PERSONA_ID } from '../../utils/userPersona';
import { isOnStage, sortByCast } from '../../utils/castRole';
import { charSubtitle } from '../../utils/charIdentity';
import { clueScore, STRANGER_DIRECTION_MAX, type SeenCandidate } from '../../utils/strangerFriend';
import { pickFreshLead, runFresh, runSeek, seenCandidates, type StrangerDeps } from './strangerRun';

/**
 * 新的朋友「＋」→「叫一個陌生人來加你」（plans/new-friends.md 第 3 批）：全螢幕頁裡的表單。
 * 選加哪張卡、從哪來（世界裡還不認識這張卡的人／照某個世界新生的路人），可以寫方向。叫來的馬上到。
 */
const StrangerCallForm: React.FC<{ onDone: () => void }> = ({ onDone }) => {
    const { characters, groups, userProfileBase, apiConfig, updateCharacter, addCharacters, addToast } = useOS();
    const personaKeys = useMemo(() => [REAL_IDENTITY_PERSONA_ID, ...(userProfileBase.personas || []).map(p => p.id)], [userProfileBase.personas]);
    const [personaKey, setPersonaKey] = useState(() => globalPersonaKey(userProfileBase));
    const [source, setSource] = useState<'seen' | 'new'>('seen');
    const [cands, setCands] = useState<SeenCandidate<CharacterProfile>[] | null>(null);
    const [pickId, setPickId] = useState<string>('');
    const [leadId, setLeadId] = useState<string>('');
    const [direction, setDirection] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let cancelled = false;
        setCands(null);
        setPickId('');
        void seenCandidates({ characters, groups, profileBase: userProfileBase }, personaKey).then(list => { if (!cancelled) setCands(list); });
        return () => { cancelled = true; };
    // 只在換卡時重算：角色一改就重排，正在選的人會跳走
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [personaKey]);

    const leads = useMemo(() => sortByCast(characters.filter(c => !c.altOf && !c.knowsNobody && isOnStage(c))), [characters]);
    const deps = (): StrangerDeps => ({ characters, groups, profileBase: userProfileBase, apiConfig, updateCharacter, addCharacters });

    const go = async () => {
        if (busy) return;
        setBusy(true);
        try {
            let r;
            if (source === 'seen') {
                const list = cands || [];
                const pick = pickId ? list.find(c => c.char.id === pickId) : (list.find(c => clueScore(c.clues) > 0) || list[0]);
                if (!pick) { addToast('世界裡的人都認識這張卡了，換成「新的路人」試試', 'info'); return; }
                r = await runSeek({ deps: deps(), char: pick.char, personaKey, trigger: 'manual', clues: pick.clues, direction });
            } else {
                const lead = leadId ? characters.find(c => c.id === leadId) || null : pickFreshLead(characters, personaKey);
                r = await runFresh({ deps: deps(), personaKey, trigger: 'manual', lead, direction });
            }
            if (!r.ok) { addToast(r.reason, 'info'); return; }
            addToast(`「${r.char.name}」想加你好友`, 'success');
            onDone();
        } catch (e: any) {
            addToast(e?.message || '沒叫成，再試一次', 'error');
        } finally {
            setBusy(false);
        }
    };

    const chip = (on: boolean) => `shrink-0 flex flex-col items-center gap-1 w-16 py-2 rounded-2xl border ${on ? 'border-sky-400 bg-sky-50' : 'border-transparent'}`;

    return (
        <div className="space-y-5" data-stranger-call>
            <p className="px-1 text-[11px] text-slate-400 leading-relaxed">叫一個還不認識這張卡的人來加你：世界裡本來就有的人會照 TA 在哪裡注意到你、自己想好由頭和招呼；也可以照某個世界新生一個路人（一張新的配角卡）。叫來的馬上到，在「好友申請」那裡回。</p>

            <div>
                <div className="px-1 pb-1.5 text-[11px] font-bold tracking-widest text-slate-400">加哪張卡</div>
                <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                    {personaKeys.map(k => (
                        <button key={k} type="button" onClick={() => setPersonaKey(k)} aria-pressed={k === personaKey} className={chip(k === personaKey)}>
                            <TokenImg value={personaAvatarForKey(userProfileBase, k)} className="w-10 h-10 rounded-full object-cover bg-slate-100" alt="" />
                            <span className="text-[10px] text-slate-600 truncate w-full text-center px-1">{personaNameForKey(userProfileBase, k)}</span>
                        </button>
                    ))}
                </div>
            </div>

            <div>
                <div className="px-1 pb-1.5 text-[11px] font-bold tracking-widest text-slate-400">從哪來</div>
                <div className="grid grid-cols-2 gap-2">
                    {([['seen', '世界裡的人', '已經在的角色，還不認識這張卡', UsersThree], ['new', '新的路人', '照某個世界生一張新的配角卡', Sparkle]] as const).map(([v, label, sub, Icon]) => (
                        <button key={v} type="button" onClick={() => setSource(v)} aria-pressed={source === v} data-stranger-source={v}
                            className={`text-left rounded-2xl px-3 py-3 border ${source === v ? 'border-sky-400 bg-sky-50' : 'border-slate-100 bg-white'}`}>
                            <Icon size={18} className={source === v ? 'text-sky-500' : 'text-slate-400'} />
                            <div className="text-sm font-bold text-slate-700 mt-1">{label}</div>
                            <div className="text-[10px] text-slate-400 leading-relaxed">{sub}</div>
                        </button>
                    ))}
                </div>
            </div>

            {source === 'seen' ? (
                <div>
                    <div className="px-1 pb-1.5 text-[11px] font-bold tracking-widest text-slate-400">誰來</div>
                    {!cands ? (
                        <div className="py-6 flex justify-center text-slate-300"><CircleNotch size={20} className="animate-spin" /></div>
                    ) : cands.length === 0 ? (
                        <div className="rounded-2xl bg-white/60 px-4 py-5 text-center text-[11px] text-slate-400">世界裡在戲裡的人都認識這張卡了（或有申請還沒回、被你封鎖了）。換成「新的路人」吧。</div>
                    ) : (
                        <div className="space-y-1.5">
                            <button type="button" onClick={() => setPickId('')} aria-pressed={!pickId}
                                className={`w-full text-left rounded-2xl px-3 py-2.5 border ${!pickId ? 'border-sky-400 bg-sky-50' : 'border-slate-100 bg-white'}`}>
                                <div className="text-xs font-bold text-slate-700">讓最有由頭的那位來</div>
                                <div className="text-[10px] text-slate-400">在哪裡看過你最多的人</div>
                            </button>
                            {cands.map(({ char, clues, retry }) => (
                                <button key={char.id} type="button" onClick={() => setPickId(char.id)} aria-pressed={pickId === char.id} data-stranger-candidate={char.id}
                                    className={`w-full text-left rounded-2xl px-3 py-2.5 border flex gap-2.5 ${pickId === char.id ? 'border-sky-400 bg-sky-50' : 'border-slate-100 bg-white'}`}>
                                    <TokenImg value={char.avatar} className="w-9 h-9 rounded-full object-cover bg-slate-100 shrink-0" alt="" />
                                    <div className="min-w-0 flex-1">
                                        <div className="text-xs font-bold text-slate-700 truncate">{char.name}{retry && <span className="ml-1 text-[10px] font-semibold text-slate-400">被你拒絕過</span>}</div>
                                        <div className="text-[10px] text-slate-400 leading-relaxed">
                                            {clues.length ? clues.slice(0, 2).map(c => c.text).join(' ') : (charSubtitle(char) || '跟你沒什麼交集，由頭得自己想')}
                                        </div>
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>
            ) : (
                <div>
                    <div className="px-1 pb-1.5 text-[11px] font-bold tracking-widest text-slate-400">照誰的世界</div>
                    {leads.length === 0 ? <p className="px-1 text-xs text-slate-400">還沒有角色</p> : (
                        <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
                            <button type="button" onClick={() => setLeadId('')} aria-pressed={!leadId} className={chip(!leadId)}>
                                <span className="w-10 h-10 rounded-full bg-slate-100 flex items-center justify-center text-slate-400"><Sparkle size={18} /></span>
                                <span className="text-[10px] text-slate-600">自動</span>
                            </button>
                            {leads.map(c => (
                                <button key={c.id} type="button" onClick={() => setLeadId(c.id)} aria-pressed={c.id === leadId} className={chip(c.id === leadId)}>
                                    <TokenImg value={c.avatar} className="w-10 h-10 rounded-full object-cover bg-slate-100" alt="" />
                                    <span className="text-[10px] text-slate-600 truncate w-full text-center px-1">{c.name}</span>
                                </button>
                            ))}
                        </div>
                    )}
                    <p className="px-1 pt-1 text-[10px] text-slate-400 leading-relaxed">自動＝挑一位認識這張卡的角色，照 TA 的世界生（路人才碰得到你）。生出來是一張配角卡，通過之前不認識你、朋友圈也還不是你的朋友。</p>
                </div>
            )}

            <div>
                <div className="px-1 pb-1.5 text-[11px] font-bold tracking-widest text-slate-400">方向（選填）</div>
                <textarea value={direction} onChange={e => setDirection(e.target.value.slice(0, STRANGER_DIRECTION_MAX))} rows={3}
                    placeholder={source === 'seen' ? '例如：想認真認識你／其實是來找麻煩的' : '例如：住樓下的大學生，在共同朋友的貼文底下看到你'}
                    className="w-full bg-white border border-slate-200 focus:border-sky-300 rounded-2xl px-3 py-2 text-sm text-slate-700 outline-none placeholder:text-slate-300 resize-none" />
            </div>

            <button type="button" disabled={busy || (source === 'new' && !leads.length)} onClick={go} data-stranger-go
                className="w-full py-3 rounded-2xl bg-primary text-white text-sm font-bold disabled:opacity-50 flex items-center justify-center gap-2">
                {busy && <CircleNotch size={16} className="animate-spin" />}
                {busy ? (source === 'new' ? '正在生這個人…' : '正在想要不要來…') : '叫 TA 來加你'}
            </button>
        </div>
    );
};

export default StrangerCallForm;
