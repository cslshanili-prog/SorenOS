import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretLeft, CaretRight, MagnifyingGlass, Plus, UserCirclePlus, UserPlus } from '@phosphor-icons/react';
import { AppID, type CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import TokenImg from '../os/TokenImg';
import AltRow from '../character/AltRow';
import AltDraftForm from '../character/AltDraftForm';
import { altOverview, altOwnerCandidates, friendInbox, heldFriendRequestCount, strangerAddsOn, type FriendInboxItem } from '../../utils/newFriends';
import {
    incomingEntries, incomingStatusText, nextStrangerAt, STRANGER_FREQUENCY_LABELS, strangerAddsSettings, unblockIncomingRequest, type StrangerFrequency,
} from '../../utils/strangerFriend';
import { answerIncomingRequest } from '../../utils/strangerFriendActions';
import StrangerCallForm from './StrangerCallForm';
import { altThoughtActionText, recentAltThoughts } from '../../utils/altDecide';
import { listAltDecidePending, strangerCloudStatus } from './newFriendsCloud';
import { altSelfRoom, altsOf } from '../../utils/charAlt';
import { type AltRequestAction } from '../../utils/altFriend';
import { answerAltRequest } from '../../utils/altFriendActions';
import { friendRequestRequired } from '../../utils/friendRequest';
import { globalPersonaKey, personaNameForKey, REAL_IDENTITY_PERSONA_ID } from '../../utils/userPersona';
import { charSubtitle } from '../../utils/charIdentity';
import { sortByCast } from '../../utils/castRole';
import { chatReturnTarget } from '../../utils/chatReturnTarget';
import { characterLaunch } from '../../utils/characterLaunch';
import { appReturn, newFriendsLaunch } from '../../utils/appLaunch';
import { trackEvent } from '../../utils/analytics';

const Switch: React.FC<{ on: boolean }> = ({ on }) => (
    <span className={`w-11 h-6 rounded-full p-1 flex items-center shrink-0 transition-colors ${on ? 'bg-primary' : 'bg-slate-200'}`}>
        <span className={`w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${on ? 'translate-x-5' : ''}`} />
    </span>
);

/**
 * 「新的朋友」（plans/new-friends.md）：全螢幕。兩個開關（陌生人與小號、先加好友才能對話）、陌生人多久來一次、
 * 到了的好友申請（小號和陌生人一起）、陌生人與小號的總覽（上帝視角），右上角「＋」幫某個角色開一個小號、
 * 或叫一個陌生人來加你。訊息列表頂端那列和「我的檔案」都開這一頁。
 */
const NewFriendsPage: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const {
        characters, updateCharacter, userProfileBase, updateUserProfile, addToast,
        setActivePersonaId, setActiveCharacterId, openApp, activeApp,
    } = useOS();
    const [now, setNow] = useState(() => Date.now());
    const [busy, setBusy] = useState<string | null>(null);
    const [view, setView] = useState<'main' | 'add' | 'stranger' | 'pick' | { owner: string }>('main');
    const [query, setQuery] = useState('');
    useEffect(() => {
        const t = window.setInterval(() => setNow(Date.now()), 30_000);
        return () => window.clearInterval(t);
    }, []);

    const addsOn = strangerAddsOn(userProfileBase);
    const friendGate = friendRequestRequired(userProfileBase);
    const activeKey = globalPersonaKey(userProfileBase);
    const requests = friendInbox(characters, now, userProfileBase);
    const strangerSettings = strangerAddsSettings(userProfileBase);
    const strangers = useMemo(() => incomingEntries(characters).filter(e => e.req.status !== 'accepted' || Date.now() - (e.req.decidedAt || 0) < 7 * 86400_000).slice(0, 30), [characters]);
    const held = heldFriendRequestCount(characters, userProfileBase);
    const groups = useMemo(() => altOverview(characters), [characters]);
    const thoughts = useMemo(() => recentAltThoughts(characters, Date.now()), [characters]);
    // 第 4 批：交給雲端、過一陣子才想的（上帝視角）；陌生人那條雲端在不在接手
    const thinking = useMemo(() => listAltDecidePending(now).filter(p => characters.some(c => c.id === p.ownerId)), [characters, now]);
    const strangerCloud = strangerCloudStatus(userProfileBase, now);
    const owners = useMemo(() => {
        const q = query.trim().toLowerCase();
        return sortByCast(altOwnerCandidates(characters)).filter(c => !q || c.name.toLowerCase().includes(q) || (c.aliases || []).some(a => a.toLowerCase().includes(q)));
    }, [characters, query]);

    const back = () => {
        if (view === 'main') onClose();
        else if (view === 'add') setView('main');
        else if (view === 'pick' || view === 'stranger') setView('add');
        else setView('pick');
    };

    const answer = async (item: FriendInboxItem<CharacterProfile>, action: AltRequestAction) => {
        if (busy) return;
        const alt = item.char;
        setBusy(item.key);
        try {
            const personaKey = item.personaKey;
            const patch = item.kind === 'alt' ? await answerAltRequest(alt, action) : await answerIncomingRequest(alt, personaKey, action);
            if (!patch) return;
            updateCharacter(alt.id, patch);
            const result = action === 'accept' ? '通过' : action === 'reject' ? '拒绝' : '封锁';
            if (item.kind === 'alt') trackEvent('回复小号好友申请', { 结果: result });
            else trackEvent('回复陌生人好友申请', { 结果: result, 来源: item.req.source === 'new' ? '新的路人' : '世界里的人' });
            if (action !== 'accept') {
                addToast(action === 'block' ? `封鎖了「${alt.name}」` : `拒絕了「${alt.name}」`, 'info');
                return;
            }
            // 加的是別張卡：先切成那張卡，再打開它的私聊
            if (personaKey !== activeKey) {
                await setActivePersonaId(personaKey === REAL_IDENTITY_PERSONA_ID ? undefined : personaKey);
                addToast(`已切換成 ${personaNameForKey(userProfileBase, personaKey)}`, 'info');
            }
            const from = activeApp;
            onClose();
            setActiveCharacterId(alt.id);
            chatReturnTarget.set(from);
            openApp(AppID.Chat);
        } finally {
            setBusy(null);
        }
    };

    // 點小號（或來加過你的人）：開它的角色頁，按返回再回到這一頁
    const openAlt = (alt: CharacterProfile) => {
        const from = activeApp;
        characterLaunch.request({ charId: alt.id, backToCaller: true });
        appReturn.set(AppID.Character, () => { newFriendsLaunch.request(true); openApp(from); });
        onClose();
        openApp(AppID.Character);
    };

    const toggleAdds = () => {
        updateUserProfile({ strangerAddsEnabled: !addsOn });
        trackEvent('改陌生人与小号开关', { 开关: addsOn ? '关' : '开' });
    };

    const setFrequency = (frequency: StrangerFrequency) => {
        if (frequency === strangerSettings.frequency) return;
        // 換了頻率就從現在重新排下一次
        updateUserProfile(prev => ({ strangerAdds: { ...prev.strangerAdds, frequency, nextAt: nextStrangerAt(frequency, Date.now()) } }));
        trackEvent('改陌生人来加你频率', { 频率: frequency === 'off' ? '不自己来' : frequency === 'rare' ? '偶尔' : frequency === 'sometimes' ? '有时' : '常常' });
    };
    const toggleSource = (key: 'seen' | 'fresh') => updateUserProfile(prev => ({ strangerAdds: { ...prev.strangerAdds, [key]: !strangerAddsSettings(prev)[key] } }));
    const unblock = (char: CharacterProfile, personaKey: string) => updateCharacter(char.id, prev => {
        const req = prev.incomingFriendRequests?.[personaKey];
        return req ? { incomingFriendRequests: { ...prev.incomingFriendRequests, [personaKey]: unblockIncomingRequest(req) } } : {};
    });

    const pickedOwner = typeof view === 'object' ? characters.find(c => c.id === view.owner) || null : null;
    const title = view === 'main' ? '新的朋友' : view === 'add' ? '新增' : view === 'stranger' ? '叫一個陌生人來加你' : view === 'pick' ? '幫誰開一個小號' : `幫 ${pickedOwner?.name || ''} 開小號`;

    return createPortal(
        <div className="fixed inset-0 z-[110] flex flex-col bg-slate-50 animate-fade-in" data-new-friends>
            <div className="flex items-center gap-2 px-3 bg-white border-b border-slate-100 shrink-0" style={{ paddingTop: 'calc(0.6rem + var(--safe-top))', paddingBottom: '0.6rem' }}>
                <button onClick={back} aria-label="返回" className="w-9 h-9 rounded-full flex items-center justify-center text-slate-600 hover:bg-slate-100">
                    <CaretLeft size={20} weight="bold" />
                </button>
                <div className="flex-1 min-w-0 text-sm font-bold text-slate-800 truncate">{title}</div>
                {view === 'main' && (
                    <button onClick={() => setView('add')} aria-label="新增" data-new-friends-plus className="w-9 h-9 rounded-full flex items-center justify-center bg-sky-50 text-sky-500 active:scale-95">
                        <Plus size={18} weight="bold" />
                    </button>
                )}
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4" style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom))' }}>
                {view === 'main' && <>
                    {/* 兩個開關 */}
                    <div className="bg-white rounded-[1.75rem] shadow-sm divide-y divide-slate-100 mb-5">
                        <button type="button" role="switch" aria-checked={addsOn} onClick={toggleAdds} data-new-friends-adds
                            className="w-full flex items-center gap-3 px-4 py-4 text-left active:bg-slate-50 rounded-t-[1.75rem]">
                            <div className="min-w-0 flex-1">
                                <div className="text-sm font-bold text-slate-700">陌生人與小號</div>
                                <div className="text-[11px] text-slate-400 leading-relaxed mt-0.5">
                                    {addsOn
                                        ? '角色可以主動來加你：小號、世界裡還不認識你這張卡的人、新的路人都會來，被拒了要不要再來由 TA 決定'
                                        : held ? `關著：誰都不會來加你。有 ${held} 則申請先擱著，打開就會出現` : '關著：誰都不會來加你，角色照樣能開小號'}
                                </div>
                            </div>
                            <Switch on={addsOn} />
                        </button>
                        <button type="button" role="switch" aria-checked={friendGate} onClick={() => updateUserProfile({ friendRequestRequired: !friendGate })}
                            className="w-full flex items-center gap-3 px-4 py-4 text-left active:bg-slate-50 rounded-b-[1.75rem]">
                            <div className="min-w-0 flex-1">
                                <div className="text-sm font-bold text-slate-700">先加好友才能對話</div>
                                <div className="text-[11px] text-slate-400 leading-relaxed mt-0.5">
                                    {friendGate ? '找還不認識這張身份卡的角色（例如換個身份找同一個角色），會先跳加好友、要對方通過才能聊；已經聊過的不受影響' : '關著：找還不認識你的角色就直接聊，他會直接認識這張卡'}
                                </div>
                            </div>
                            <Switch on={friendGate} />
                        </button>
                    </div>

                    {/* 陌生人多久來一次（第 3 批） */}
                    {addsOn && (
                        <div className="bg-white rounded-[1.75rem] shadow-sm px-4 py-4 mb-5" data-new-friends-frequency>
                            <div className="text-sm font-bold text-slate-700">陌生人多久來一次</div>
                            <div className="text-[11px] text-slate-400 leading-relaxed mt-0.5">世界裡還不認識你現在這張卡的人、或照世界新生的路人，會帶著由頭來加你。關掉自己來，你還是可以按右上角「＋」叫。</div>
                            <div className="grid grid-cols-2 gap-1.5 mt-3">
                                {(['off', 'rare', 'sometimes', 'often'] as StrangerFrequency[]).map(f => (
                                    <button key={f} type="button" onClick={() => setFrequency(f)} aria-pressed={strangerSettings.frequency === f} data-stranger-frequency={f}
                                        className={`rounded-xl px-2.5 py-2 text-[11px] font-bold text-left ${strangerSettings.frequency === f ? 'bg-sky-50 text-sky-600 ring-1 ring-sky-300' : 'bg-slate-50 text-slate-500'}`}>
                                        {STRANGER_FREQUENCY_LABELS[f]}
                                    </button>
                                ))}
                            </div>
                            {strangerSettings.frequency !== 'off' && <>
                                <div className="mt-3 divide-y divide-slate-100">
                                    {([['seen', '世界裡的人', '已經在的角色，在群裡、朋友圈、共同朋友那裡注意到你'], ['fresh', '新的路人', '照世界新生一張配角卡，帶著由頭來加你']] as const).map(([k, label, sub]) => (
                                        <button key={k} type="button" role="switch" aria-checked={strangerSettings[k]} onClick={() => toggleSource(k)} className="w-full flex items-center gap-3 py-2.5 text-left">
                                            <div className="min-w-0 flex-1">
                                                <div className="text-xs font-bold text-slate-600">{label}</div>
                                                <div className="text-[10px] text-slate-400 leading-relaxed">{sub}</div>
                                            </div>
                                            <Switch on={strangerSettings[k]} />
                                        </button>
                                    ))}
                                </div>
                                {strangerSettings.nextAt && (strangerSettings.seen || strangerSettings.fresh) && (
                                    <div className="text-[10px] text-slate-400 mt-1">{strangerSettings.nextAt <= now ? '下一次：快了' : `下一次大約在 ${new Date(strangerSettings.nextAt).toLocaleDateString('zh-TW', { month: 'numeric', day: 'numeric' })}`}{strangerCloud ? `（交給雲端了：每天 ${strangerCloud.fireAt} 看一次，App 關著也會來）` : '（App 開著才會來）'}</div>
                                )}
                            </>}
                        </div>
                    )}

                    {/* 好友申請 */}
                    <h3 className="px-2 pb-2 text-[11px] font-bold tracking-widest text-slate-400">好友申請</h3>
                    {requests.length === 0 ? (
                        <div className="mb-5 rounded-2xl bg-white/60 px-4 py-5 text-center text-[11px] text-slate-400">{addsOn ? '現在沒有人在等你回覆' : '「陌生人與小號」關著'}</div>
                    ) : (
                        <div className="mb-5 space-y-2" data-new-friends-requests>
                            {requests.map(item => {
                                const alt = item.char;
                                const toOther = item.personaKey !== activeKey;
                                return (
                                    <div key={item.key} className="bg-white rounded-2xl px-3 py-2.5 shadow-sm" data-new-friends-request={item.kind}>
                                        <div className="flex items-center gap-3">
                                            <TokenImg value={alt.avatar} className="w-11 h-11 rounded-2xl object-cover bg-slate-100 shrink-0" alt="" />
                                            <div className="min-w-0 flex-1">
                                                <div className="text-sm font-bold text-slate-800 truncate">{alt.name}<span className="ml-1.5 text-[10px] font-semibold text-slate-400">想加你好友{toOther ? `（加的是${personaNameForKey(userProfileBase, item.personaKey)}）` : ''}</span></div>
                                                {charSubtitle(alt) && <div className="text-[10px] text-slate-400 truncate">{charSubtitle(alt)}</div>}
                                                <div className="text-xs text-slate-600 mt-0.5 break-words">{item.greeting ? `「${item.greeting}」` : '（沒有附招呼）'}</div>
                                                {item.kind === 'incoming' && item.req.reason && <div className="text-[10px] text-slate-400 mt-0.5 break-words leading-relaxed">上帝視角：{item.req.reason}</div>}
                                            </div>
                                        </div>
                                        <div className="flex gap-2 mt-2">
                                            <button disabled={!!busy} onClick={() => answer(item, 'block')} className="px-3 py-1.5 rounded-xl bg-slate-100 text-[11px] font-bold text-rose-400 disabled:opacity-50">封鎖</button>
                                            <button disabled={!!busy} onClick={() => answer(item, 'reject')} className="px-3 py-1.5 rounded-xl bg-slate-100 text-[11px] font-bold text-slate-500 disabled:opacity-50">拒絕</button>
                                            <button disabled={!!busy} onClick={() => answer(item, 'accept')} className="flex-1 py-1.5 rounded-xl bg-primary text-white text-[11px] font-bold disabled:opacity-50">通過</button>
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {/* 角色最近想過（第 2 批：每日總結之後想一次要不要開小號、要不要來加你） */}
                    {(thoughts.length > 0 || thinking.length > 0) && <>
                        <h3 className="px-2 pb-1 text-[11px] font-bold tracking-widest text-slate-400">角色最近想過</h3>
                        <p className="px-2 pb-2 text-[10px] text-slate-400 leading-relaxed">每天的總結寫好之後，角色會自己想一次要不要開小號、要不要用小號來加你。</p>
                        <div className="mb-5 space-y-1.5" data-new-friends-thoughts>
                            {thinking.map(p => {
                                const c = characters.find(x => x.id === p.ownerId)!;
                                return (
                                    <div key={p.jobId} className="bg-white/70 rounded-2xl px-3 py-2 flex items-center gap-2.5" data-new-friends-thinking>
                                        <TokenImg value={c.avatar} className="w-8 h-8 rounded-full object-cover bg-slate-200 shrink-0" alt="" />
                                        <div className="min-w-0 flex-1 text-[11px] text-slate-500">
                                            <span className="font-bold text-slate-700">{c.name}</span>
                                            {p.fireAt > now ? ` 會在 ${new Date(p.fireAt).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false })} 左右想一想` : ' 正在想'}（雲端，App 關著也會想）
                                        </div>
                                    </div>
                                );
                            })}
                            {thoughts.map(c => {
                                const t = c.altThought!;
                                return (
                                    <div key={c.id} className="bg-white rounded-2xl px-3 py-2.5 shadow-sm flex gap-2.5">
                                        <TokenImg value={c.avatar} className="w-8 h-8 rounded-full object-cover bg-slate-200 shrink-0" alt="" />
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-baseline gap-1.5">
                                                <span className="text-xs font-bold text-slate-700 truncate">{c.name}</span>
                                                <span className="text-[10px] text-slate-400 shrink-0">{t.date.slice(5).replace('-', '/')} 的總結之後</span>
                                            </div>
                                            <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{altThoughtActionText(t)}</div>
                                            {t.thought && <div className="text-[11px] text-slate-600 mt-0.5 break-words leading-relaxed">「{t.thought}」</div>}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </>}

                    {/* 陌生人與配角（第 3 批，上帝視角） */}
                    {strangers.length > 0 && <>
                        <h3 className="px-2 pb-1 text-[11px] font-bold tracking-widest text-slate-400">陌生人與配角</h3>
                        <p className="px-2 pb-2 text-[10px] text-slate-400 leading-relaxed">來加過你的人和 TA 的由頭（上帝視角）。點進去開 TA 的角色頁。</p>
                        <div className="mb-5 space-y-1.5" data-new-friends-strangers>
                            {strangers.map(({ char, req }) => (
                                <div key={`${char.id}:${req.personaKey}`} className="bg-white rounded-2xl px-3 py-2.5 shadow-sm flex gap-2.5">
                                    <button type="button" onClick={() => openAlt(char)} className="shrink-0" aria-label={`開 ${char.name} 的角色頁`}>
                                        <TokenImg value={char.avatar} className="w-9 h-9 rounded-full object-cover bg-slate-200" alt="" />
                                    </button>
                                    <div className="min-w-0 flex-1">
                                        <button type="button" onClick={() => openAlt(char)} className="flex items-baseline gap-1.5 max-w-full text-left">
                                            <span className="text-xs font-bold text-slate-700 truncate">{char.name}</span>
                                            <span className="text-[10px] text-slate-400 shrink-0">{req.source === 'new' ? '新的路人' : '世界裡的人'} · 加{personaNameForKey(userProfileBase, req.personaKey)}</span>
                                        </button>
                                        <div className="text-[11px] font-semibold text-slate-500 mt-0.5">{incomingStatusText(req, now)}</div>
                                        {req.reason && <div className="text-[11px] text-slate-600 mt-0.5 break-words leading-relaxed">由頭：{req.reason}</div>}
                                        {req.status === 'blocked' && (
                                            <button type="button" onClick={() => unblock(char, req.personaKey)} className="mt-1.5 px-2.5 py-1 rounded-lg bg-slate-100 text-[10px] font-bold text-slate-500">解除封鎖</button>
                                        )}
                                    </div>
                                </div>
                            ))}
                        </div>
                    </>}

                    {/* 小號總覽 */}
                    <h3 className="px-2 pb-1 text-[11px] font-bold tracking-widest text-slate-400">小號</h3>
                    <p className="px-2 pb-2 text-[10px] text-slate-400 leading-relaxed">你是上帝視角看得到；聊天、朋友圈裡的你不知道這些帳號是誰。點小號進它的角色頁。</p>
                    {groups.length === 0 ? (
                        <div className="rounded-2xl bg-white/60 px-4 py-5 text-center text-[11px] text-slate-400 leading-relaxed">
                            還沒有角色開小號。<br />角色每天的總結寫好之後會自己想要不要開；也可以按右上角「＋」幫某個角色開一個。角色頁的「小號」那一區可以設 TA 自己最多開幾個。
                        </div>
                    ) : (
                        <div className="space-y-4" data-new-friends-alts>
                            {groups.map(({ owner, alts }) => {
                                const room = altSelfRoom(owner, characters);
                                return (
                                    <div key={owner.id}>
                                        <div className="flex items-center gap-2 px-2 pb-1.5">
                                            <TokenImg value={owner.avatar} className="w-6 h-6 rounded-full object-cover bg-slate-200 shrink-0" alt="" />
                                            <span className="text-xs font-bold text-slate-600 truncate">{owner.name}</span>
                                            <span className="text-[10px] text-slate-400 shrink-0">{alts.length} 個小號{room > 0 ? ` · 自己還能開 ${room} 個` : ' · 自己不會再開'}</span>
                                        </div>
                                        <div className="space-y-1.5">
                                            {alts.map(a => <AltRow key={a.id} alt={a} onOpen={() => openAlt(a)} />)}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}
                </>}

                {view === 'add' && (
                    <div className="space-y-2" data-new-friends-add>
                        <button type="button" onClick={() => setView('stranger')} data-new-friends-add-stranger
                            className="w-full flex items-center gap-3 bg-white rounded-2xl px-4 py-4 shadow-sm text-left active:bg-slate-50">
                            <span className="w-11 h-11 rounded-2xl bg-sky-50 text-sky-500 flex items-center justify-center shrink-0"><UserPlus size={22} /></span>
                            <div className="min-w-0 flex-1">
                                <div className="text-sm font-bold text-slate-800">叫一個陌生人來加你</div>
                                <div className="text-[11px] text-slate-400 leading-relaxed">世界裡還不認識你這張卡的人，或照世界新生的路人</div>
                            </div>
                            <CaretRight size={16} className="text-slate-300 shrink-0" />
                        </button>
                        <button type="button" onClick={() => { setQuery(''); setView('pick'); }} data-new-friends-add-alt
                            className="w-full flex items-center gap-3 bg-white rounded-2xl px-4 py-4 shadow-sm text-left active:bg-slate-50">
                            <span className="w-11 h-11 rounded-2xl bg-violet-50 text-violet-500 flex items-center justify-center shrink-0"><UserCirclePlus size={22} /></span>
                            <div className="min-w-0 flex-1">
                                <div className="text-sm font-bold text-slate-800">幫角色開一個小號</div>
                                <div className="text-[11px] text-slate-400 leading-relaxed">選本人，自己填或讓 AI 想；寫了招呼就會來加你</div>
                            </div>
                            <CaretRight size={16} className="text-slate-300 shrink-0" />
                        </button>
                    </div>
                )}

                {/* 叫來的馬上到：時鐘跟著刷新，不然要等下一次 30 秒的 tick 才列出來 */}
                {view === 'stranger' && <StrangerCallForm onDone={() => { setNow(Date.now()); setView('main'); }} />}

                {view === 'pick' && <>
                    <div className="relative mb-3">
                        <MagnifyingGlass size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜尋角色…"
                            className="w-full bg-white rounded-2xl pl-10 pr-4 py-3 text-sm text-slate-700 outline-none shadow-sm placeholder:text-slate-400" />
                    </div>
                    {owners.length === 0 ? (
                        <div className="py-16 text-center text-xs text-slate-400">{characters.length ? '沒有符合的角色' : '還沒有角色'}</div>
                    ) : (
                        <div className="space-y-1">
                            {owners.map(c => {
                                const n = altsOf(c.id, characters).length;
                                return (
                                    <button key={c.id} onClick={() => setView({ owner: c.id })}
                                        className="w-full flex items-center gap-3 px-2 py-2.5 rounded-2xl hover:bg-white active:bg-slate-100 transition-colors text-left">
                                        <TokenImg value={c.avatar} className="w-11 h-11 rounded-full object-cover bg-slate-100 shrink-0" alt="" />
                                        <div className="min-w-0 flex-1">
                                            <div className="text-sm font-bold text-slate-800 truncate">{c.name}</div>
                                            <p className="text-[11px] text-slate-400 truncate mt-0.5">{n ? `已經有 ${n} 個小號` : (charSubtitle(c) || '還沒有小號')}</p>
                                        </div>
                                        <CaretRight size={16} className="text-slate-300 shrink-0" />
                                    </button>
                                );
                            })}
                        </div>
                    )}
                </>}

                {pickedOwner && <>
                    <div className="flex items-center gap-3 mb-4 px-1">
                        <TokenImg value={pickedOwner.avatar} className="w-12 h-12 rounded-full object-cover bg-slate-100 shrink-0" alt="" />
                        <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-800 truncate">{pickedOwner.name}</div>
                            <p className="text-[11px] text-slate-400 leading-relaxed">小號的人設和記憶都是 TA 的，對外只換名字、頭像和簡介。寫了招呼就會過一陣子來加你。</p>
                        </div>
                    </div>
                    <AltDraftForm owner={pickedOwner} source="新的朋友" onDone={() => setView('main')} onCancel={() => setView('pick')} />
                </>}
            </div>
        </div>,
        document.body,
    );
};

export default NewFriendsPage;
