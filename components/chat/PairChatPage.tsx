import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretLeft, ChatsCircle, GearSix } from '@phosphor-icons/react';
import type { CharacterProfile, Message } from '../../types';
import { useOS } from '../../context/OSContext';
import TokenImg from '../os/TokenImg';
import { sortByCast } from '../../utils/castRole';
import { pairLineId, pairSpeakerOf, parsePairLineId } from '../../utils/pairLine';
import { settlePairRound, trailingImpersonatedIds } from '../affinity/pairSettleRun';
import { addImpersonatedPairMessage, archivePairIfNeeded, commitPairToPhones, loadPairMessages, nextOpener, runPairRound } from '../../utils/pairChatRun';
import { personaKeyForChar, resolveUserProfileForChar } from '../../utils/userPersona';
import { trackEvent } from '../../utils/analytics';
import { resolveCharacterAmsgApi } from '../../utils/characterApi';
import { buildSideMessagePrompt, newSideBudget, sideTargets } from '../../utils/sideMessage';
import { deliverSideBatch, PAIR_UNREAD_EVENT, setViewingPair, type PairUnreadDetail } from '../../utils/sideMessageRun';
import { noteSideThinkScene, rollSideRoundNow, sideMotiveOf } from '../../utils/sideThink';
import { sideRate, sideSwitchOn, sideSwitchValue, SIDE_RATE_LINE_DEFAULT } from '../../utils/sideRate';
import SideRateSlider from './SideRateSlider';
import PairMessageMenu from './PairMessageMenu';
import { copyText } from '../../utils/assistant/richText';
import { dispatchPairAltTags, pairAltNote } from './altDecideRun';
import { ownerOf, pairClockFor, pairOwnFromCurrent, pairSettingsFor, pairTimeFromPatch, pairTimePatch, pairTimeSource, updatePairSettings, type PairLineSettings } from '../../utils/pairSettings';
import TimeModeFields from '../common/TimeModeFields';
import { formatStoryClock, isDefaultStoryTime } from '../../utils/dateStoryTime';
import { resolveCharTimeZone } from '../../utils/timezone';
import { resolveCharCalendar } from '../../utils/worldCalendar';
import { charWorldTime, followsWorldTime } from '../../utils/worldTime';
import { useStickToBottom } from '../date/useStickToBottom';
import { applyPairEdit, clearPairLine, planDeleteMessages, planEditMessage, planRewindFrom, sortPairMessages, type PairEditPlan } from '../../utils/pairLineEdit';
import { canTranslatePairLine, PAIR_TRANSLATED_EVENT, pairCopyText, pairDisplaySegments, pairTranslationOf, translateFreshPairLines, translatePairMessages, type PairTranslatedDetail } from '../../utils/pairTranslate';

const LONG_PRESS_MS = 480;

/**
 * 角色私聊（plans/persona-line-batch6.md 第 2 節）：兩個角色之間的那條線。你只能看、按「讓他們聊一輪」、
 * 或冒充其中一個人說一句；它們不知道你看得到。不傳 pairId 就先挑兩個人。
 */
const PairChatPage: React.FC<{
    pairId?: string;
    onClose: () => void;
    /** 從羈絆的拾光跳回來：捲到這則、閃一下（plans/bond-batch2.md 6.1） */
    focusMessageId?: number;
    /** 按「收存到羈絆」之後怎麼回到這頁（ChatHub 會重開這條私聊） */
    onCollect?: (pairId: string, messageIds: number[]) => void;
}> = ({ pairId: initialPairId, onClose, focusMessageId, onCollect }) => {
    const { characters, apiConfig, userProfileBase, updateCharacter, addToast, clearUnread } = useOS();
    // 收存到羈絆：點「收存」進入挑選，點訊息勾選
    const [collecting, setCollecting] = useState(false);
    const [chosen, setChosen] = useState<Set<number>>(new Set());
    const [flashId, setFlashId] = useState<number | null>(null);
    const [pairId, setPairId] = useState<string | null>(initialPairId || null);
    const [picked, setPicked] = useState<string[]>([]);
    const [msgs, setMsgs] = useState<Message[]>([]);
    const [busy, setBusy] = useState(false);
    const [asId, setAsId] = useState<string>('');
    const [draft, setDraft] = useState('');
    // 劇情方向（2026-12-02，照群聊旁觀那個）：幕後給的，只管下一輪，按了就清掉
    const [direction, setDirection] = useState('');
    const [showDirection, setShowDirection] = useState(false);
    // 這一對自己的設定（私下找人、動作描寫）：全螢幕頁
    const [settingsOpen, setSettingsOpen] = useState(false);
    // 刪改（2026-12-01）：長按一則跳選單（多選也從那裡進）；清空整段在設定頁最下面（2026-12-28，右上「⋯」換成齒輪）
    const [menuFor, setMenuFor] = useState<Message | null>(null);
    const [editing, setEditing] = useState<{ id: number; text: string } | null>(null);
    const [selecting, setSelecting] = useState(false);
    const [picks, setPicks] = useState<Set<number>>(new Set());
    /** 上帝視角：點開看那則私訊為什麼找（plans/side-messages-lively.md 第 2 批） */
    const [openMotive, setOpenMotive] = useState<Set<number>>(new Set());
    /** 聊天語言的譯文（plans/chat-language.md 第 10 節）：切到譯文看的那幾則、正在翻的那幾則 */
    const [showTr, setShowTr] = useState<Set<number>>(new Set());
    const [trBusy, setTrBusy] = useState<Set<number>>(new Set());
    const [confirm, setConfirm] = useState<{ title: string; message: string; label: string; run: () => Promise<void> } | null>(null);
    const press = useRef<{ timer: number; x: number; y: number; fired: boolean } | null>(null);

    const ids = pairId ? parsePairLineId(pairId) : null;
    const left = ids ? characters.find(c => c.id === ids[0]) : undefined;
    const right = ids ? characters.find(c => c.id === ids[1]) : undefined;
    const charOf = (id: string) => characters.find(c => c.id === id);

    // 打開就在最新那則、有新的跟著捲；往上翻著看就不拉回去，右下角「回到最新」（2026-12-23，Liora：
    // 「進去位置定位在最頭部，每次都需滑到最底部」）。跳到某一則的時候一開始先不跟。
    const scrollRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const stick = useStickToBottom(scrollRef, contentRef, !!(pairId && left && right), !focusMessageId);

    const reload = useCallback(async () => {
        if (!ids) return;
        setMsgs(await loadPairMessages(ids[0], ids[1]));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [pairId]);
    useEffect(() => { void reload(); }, [reload]);
    // 正開著這段：私訊落在這裡不算未讀、有新的就重讀（plans/side-messages-lively.md 2.7）
    useEffect(() => {
        if (!pairId) return;
        setViewingPair(pairId);
        clearUnread(pairId);
        const onUnread = (e: Event) => {
            if ((e as CustomEvent<PairUnreadDetail>).detail?.pairId === pairId) void reload();
        };
        // 譯文補好（或沒補成）也重讀，「翻譯中…」跟著收掉
        const onTranslated = (e: Event) => {
            if ((e as CustomEvent<PairTranslatedDetail>).detail?.pairId !== pairId) return;
            setTrBusy(new Set());
            void reload();
        };
        window.addEventListener(PAIR_UNREAD_EVENT, onUnread);
        window.addEventListener(PAIR_TRANSLATED_EVENT, onTranslated);
        return () => {
            setViewingPair(null);
            window.removeEventListener(PAIR_UNREAD_EVENT, onUnread);
            window.removeEventListener(PAIR_TRANSLATED_EVENT, onTranslated);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- clearUnread 穩定
    }, [pairId, reload]);
    // 跳回某一則：訊息載好後捲過去、閃一下
    useEffect(() => {
        if (!focusMessageId || !msgs.some(m => m.id === focusMessageId)) return;
        const t = window.setTimeout(() => {
            document.getElementById(`pair-msg-${focusMessageId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
            setFlashId(focusMessageId);
            window.setTimeout(() => setFlashId(null), 2200);
        }, 120);
        return () => window.clearTimeout(t);
    }, [focusMessageId, msgs]);

    /**
     * 讓他們聊一輪；或 replyTo＝你代說的那位，只讓另一位回（你代說的那幾條已經存進線上了）。
     */
    const run = async (replyTo?: string) => {
        if (!left || !right || busy) return;
        // 你按了就是想看他們聊：捲到最新、接著跟
        stick.jumpToLatest();
        // 讓 X 回：A＝回話的那位，B＝你代說的那位；不然誰最後說話就換另一個先開口
        const [aId, bId] = replyTo ? [replyTo === left.id ? right.id : left.id, replyTo] : nextOpener(msgs, left.id, right.id);
        const a = charOf(aId) as CharacterProfile;
        const b = charOf(bId) as CharacterProfile;
        // 兩個人各用自己的主動消息 API（角色自己開的 ＞ 系統設置的 ＞ 角色的對話模型 ＞ 主 API）
        const apiA = resolveCharacterAmsgApi(a, apiConfig);
        const apiB = resolveCharacterAmsgApi(b, apiConfig);
        if (!apiA.apiKey || (!replyTo && !apiB.apiKey)) { addToast('請先配置 API', 'error'); return; }
        const plot = direction.trim();
        // 私下找人照這一對自己的設定（不看兩人聊天設定裡的那顆，那顆只管 TA 跟你的私聊）；
        // 沒設＝關，開著也要這一輪擲中（多常，plans/side-messages-lively.md 第 10 節）：沒中就不教、聊完也不想
        const roll = rollSideRoundNow(pairSettingsFor(a, b), SIDE_RATE_LINE_DEFAULT);
        const allowPrivate = roll.private;
        const allowDm = roll.dm;
        setBusy(true);
        try {
            // 私下找人（plans/side-messages.md）：對面那位不算
            const noteFor = (self: CharacterProfile, other: CharacterProfile) => buildSideMessagePrompt({
                targets: sideTargets(self, { characters, profileBase: userProfileBase, multiPersona: true }),
                allowPrivate, allowDm, excludeCharId: other.id,
            });
            const round = await runPairRound({
                a, b, api: apiA, apiB,
                userA: resolveUserProfileForChar(userProfileBase, a), userB: resolveUserProfileForChar(userProfileBase, b),
                samePersona: personaKeyForChar(userProfileBase, a) === personaKeyForChar(userProfileBase, b),
                aReplyOnly: !!replyTo,
                plotDirection: plot,
                sideNoteA: noteFor(a, b),
                sideNoteB: replyTo ? '' : noteFor(b, a),
                // 你的小號（plans/new-friends.md 第 2 批）：聊著聊著起了念頭可以開小號、用小號（再）加你
                altNoteA: pairAltNote(a, b, characters, userProfileBase),
                altNoteB: replyTo ? '' : pairAltNote(b, a, characters, userProfileBase),
            });
            if (!round.added) { addToast(replyTo ? `${a.name} 沒回，再試一次` : '他們沒說話，再試一次', 'error'); return; }
            commitPairToPhones({ a, b, round, updateCharacter });
            // 好感度（plans/affinity.md 13.3）：兩個方向各結算一次，你代說的那幾句算在這一輪
            void settlePairRound({ a, b, messageIds: [...(replyTo ? trailingImpersonatedIds(msgs) : []), ...round.savedIds], apiConfig, updateCharacter });
            // 照說話那位的「翻譯成」補譯文（寫完再翻；翻好發 PAIR_TRANSLATED_EVENT，這頁重讀）
            setTrBusy(new Set(round.savedIds));
            void translateFreshPairLines({ pairId: pairLineId(a.id, b.id), ids: round.savedIds, speakers: [a, b], apiConfig })
                .catch(e => console.warn('[角色私聊] 譯文沒補成', e))
                .finally(() => setTrBusy(new Set()));
            const budget = newSideBudget();
            const common = { budget, characters, profileBase: userProfileBase, multiPersona: true, apiConfig, updateCharacter, from: { pairId: pairLineId(a.id, b.id) } };
            // 關掉的那種就算模型自己寫了也不送
            const allowed = (side: typeof round.result.sideA) => side && {
                privates: allowPrivate ? side.privates : [], dms: allowDm ? side.dms : [],
            };
            await deliverSideBatch({ ...common, speaker: a, side: allowed(round.result.sideA), excludeCharId: b.id });
            if (!replyTo) await deliverSideBatch({ ...common, speaker: b, side: allowed(round.result.sideB), excludeCharId: a.id });
            // 聊完一輪也想一想（plans/side-messages-lively.md 第 2 批）：停下來之後各自想要不要再去找誰
            if (allowPrivate || allowDm) {
                const pid = pairLineId(a.id, b.id);
                const sentOf = (side: typeof round.result.sideA) => [...(side?.privates || []).map(x => x.name || ''), ...(side?.dms || []).map(x => x.to)];
                noteSideThinkScene(a.id, { kind: 'pair', pairId: pid, otherId: b.id, allow: roll }, Date.now(), sentOf(round.result.sideA));
                if (!replyTo) noteSideThinkScene(b.id, { kind: 'pair', pairId: pid, otherId: a.id, allow: roll }, Date.now(), sentOf(round.result.sideB));
            }
            dispatchPairAltTags(a, round.result.altA, userProfileBase);
            if (!replyTo) dispatchPairAltTags(b, round.result.altB, userProfileBase);
            void archivePairIfNeeded({ a, b, aFull: round.aFull, api: apiConfig as any, apiA, apiB, updateCharacter })
                .then(mark => { if (mark) addToast(`更早的 ${mark} 條已經整理成兩邊的話題記憶`, 'info'); });
            trackEvent('让他们聊一轮', { 方式: replyTo ? '代说后回复' : '聊一轮' });
            if (plot) { setDirection(''); setShowDirection(false); trackEvent('角色私聊给剧情方向'); }
            await reload();
        } catch (e: any) {
            console.error(e);
            addToast(e?.message || '沒聊成，再試一次', 'error');
        } finally {
            setBusy(false);
        }
    };

    /** 翻這一則（長按的「翻譯」、沒翻成再點一下）：你代說的也翻，翻好直接切到譯文 */
    const translateOne = async (m: Message) => {
        if (!pairId || !left || !right || trBusy.has(m.id)) return;
        setTrBusy(prev => new Set(prev).add(m.id));
        try {
            const r = await translatePairMessages({ pairId, messages: [m], speakers: [left, right], apiConfig, withImpersonated: true });
            if (r.failed) addToast('沒翻成，看一下翻譯 API 的設定', 'error');
            else if (r.done && !(charOf(pairSpeakerOf(m) || '')?.chatLanguage?.expanded)) setShowTr(prev => new Set(prev).add(m.id));
            trackEvent('角色私聊翻译', { 方式: m.metadata?.translationFailed ? '重翻' : '手动' });
        } finally {
            setTrBusy(prev => { const next = new Set(prev); next.delete(m.id); return next; });
            await reload();
        }
    };

    /** 你代某位說一句：只存進線（不叫 AI），可以連發好幾條、也能換人說，發完再按「讓 TA 回」 */
    const sendAs = async () => {
        const text = draft.trim();
        if (!left || !right || !asId || !text || busy) return;
        setBusy(true);
        try {
            await addImpersonatedPairMessage({ a: left, b: right, speakerId: asId, text, updateCharacter });
            setDraft('');
            stick.jumpToLatest();
            await reload();
        } catch (e: any) {
            console.error(e);
            addToast(e?.message || '沒送出，再試一次', 'error');
        } finally {
            setBusy(false);
        }
    };
    const otherOf = (id: string) => (left && id === left.id ? right : left);
    /** 你代說了、對方還沒回的那幾條（最後面連續的你代說的） */
    const pendingAs = (() => {
        let n = 0;
        for (let i = msgs.length - 1; i >= 0 && msgs[i].metadata?.impersonated; i--) n++;
        return n;
    })();

    const candidates = useMemo(() => sortByCast(characters), [characters]);

    /** 照計畫刪改線上的訊息，兩邊查手機的抄本跟著重寫 */
    const applyPlan = async (plan: PairEditPlan | null, done: string, action: '编辑' | '删除' | '从这里重来' | '多选删除') => {
        if (!plan || !left || !right || busy) return;
        setBusy(true);
        try {
            setMsgs(await applyPairEdit({ a: left, b: right, plan, updateCharacter }));
            addToast(done, 'success');
            trackEvent('改角色私聊', { 动作: action });
        } catch (e: any) {
            console.error(e);
            addToast(e?.message || '沒改成，再試一次', 'error');
        } finally {
            setBusy(false);
        }
    };
    const viewerId = left?.id || '';
    const exitSelect = () => { setSelecting(false); setPicks(new Set()); };
    const cancelPress = () => { if (press.current) window.clearTimeout(press.current.timer); };
    // 長按（或右鍵）一則訊息跳選單；挑選模式（收存、多選刪除）時是點一下勾選
    const pressHandlers = (m: Message) => (collecting || selecting) ? {} : {
        onPointerDown: (e: React.PointerEvent) => {
            if (e.button !== 0) return;
            press.current = {
                x: e.clientX, y: e.clientY, fired: false,
                timer: window.setTimeout(() => {
                    if (press.current) press.current.fired = true;
                    setMenuFor(m);
                    try { navigator.vibrate?.(12); } catch { /* 不支援就算了 */ }
                }, LONG_PRESS_MS),
            };
        },
        onPointerMove: (e: React.PointerEvent) => {
            const p = press.current;
            if (p && !p.fired && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress();
        },
        onPointerUp: cancelPress,
        onPointerLeave: cancelPress,
        onPointerCancel: cancelPress,
        onContextMenu: (e: React.MouseEvent) => { e.preventDefault(); cancelPress(); setMenuFor(m); },
    };
    const afterCount = (id: number) => {
        const sorted = sortPairMessages(msgs);
        const at = sorted.findIndex(x => x.id === id);
        return at < 0 ? 0 : sorted.length - at;
    };

    const header = (
        <div className="flex items-center gap-2 px-3 bg-white border-b border-slate-100 shrink-0" style={{ paddingTop: 'calc(0.6rem + var(--safe-top))', paddingBottom: '0.6rem' }}>
            <button onClick={onClose} aria-label="返回" className="w-9 h-9 rounded-full flex items-center justify-center text-slate-600 hover:bg-slate-100">
                <CaretLeft size={20} weight="bold" />
            </button>
            {left && right ? (
                <div className="min-w-0 flex-1 flex items-center gap-2">
                    <div className="relative w-10 h-8 shrink-0">
                        <TokenImg value={left.avatar} className="absolute left-0 top-0 w-7 h-7 rounded-full object-cover bg-slate-100 border-2 border-white" alt="" />
                        <TokenImg value={right.avatar} className="absolute right-0 bottom-0 w-7 h-7 rounded-full object-cover bg-slate-100 border-2 border-white" alt="" />
                    </div>
                    <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-800 truncate">{left.name} × {right.name}</div>
                        <div className="text-[10px] text-slate-400">角色私聊 · 他們不知道你看得到</div>
                    </div>
                </div>
            ) : <div className="text-sm font-bold text-slate-800">讓兩個角色聊聊</div>}
            {left && right && !collecting && (
                <button type="button" onClick={() => setSettingsOpen(true)} aria-label="這段私聊的設定" title="這段私聊的設定"
                    className="shrink-0 w-9 h-9 rounded-full flex items-center justify-center text-slate-500 hover:bg-slate-100">
                    <GearSix className="w-5 h-5" weight="bold" />
                </button>
            )}
            {left && right && onCollect && msgs.length > 0 && !selecting && (
                <button type="button" onClick={() => { setCollecting(v => !v); setChosen(new Set()); }}
                    className={`shrink-0 px-3 py-1.5 rounded-full text-[11px] font-bold border ${collecting ? 'bg-[#8c4a52] border-[#8c4a52] text-white' : 'bg-[#f6f1e9] border-[#e3d9cc] text-[#8c4a52]'}`}>
                    {collecting ? '取消' : '收存'}
                </button>
            )}
        </div>
    );

    if (!pairId || !left || !right) {
        return createPortal(
            <div className="fixed inset-0 z-[110] flex flex-col bg-slate-50 animate-fade-in">
                {header}
                <div className="flex-1 overflow-y-auto px-5 py-5">
                    <p className="text-[11px] text-slate-400 mb-3">挑兩個人（{picked.length}/2）</p>
                    <div className="grid grid-cols-4 gap-3">
                        {candidates.map(c => {
                            const on = picked.includes(c.id);
                            return (
                                <button key={c.id} aria-pressed={on}
                                    onClick={() => setPicked(prev => (on ? prev.filter(x => x !== c.id) : prev.length < 2 ? [...prev, c.id] : [prev[1], c.id]))}
                                    className={`flex flex-col items-center gap-1 py-2 rounded-2xl border ${on ? 'border-violet-400 bg-violet-50' : 'border-transparent'}`}>
                                    <TokenImg value={c.avatar} className="w-12 h-12 rounded-full object-cover bg-slate-100" alt="" />
                                    <span className="text-[11px] font-bold text-slate-600 truncate max-w-full px-1">{c.name}</span>
                                </button>
                            );
                        })}
                    </div>
                </div>
                <div className="px-5 pt-2 shrink-0" style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}>
                    <button disabled={picked.length !== 2}
                        onClick={() => { const id = pairLineId(picked[0], picked[1]); setPairId(id); setAsId(''); }}
                        className="w-full py-3 rounded-2xl bg-violet-500 text-white text-sm font-bold disabled:opacity-50">打開他們的私聊</button>
                </div>
            </div>,
            document.body,
        );
    }

    return createPortal(
        <div className="fixed inset-0 z-[110] flex flex-col bg-slate-50 animate-fade-in">
            {header}
            <div className="relative flex min-h-0 flex-1 flex-col">
            <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4" data-pair-scroll>
            <div ref={contentRef} className="space-y-2">
                {msgs.length === 0 && <div className="py-16 text-center text-xs text-slate-400">他們還沒私下聊過，按下面讓他們聊一輪</div>}
                {msgs.map(m => {
                    const speaker = pairSpeakerOf(m);
                    const isLeft = speaker !== right.id;
                    const who = charOf(speaker || '') || (isLeft ? left : right);
                    const motive = sideMotiveOf(m.metadata);
                    const motiveOpen = openMotive.has(m.id);
                    const target = who.id === left.id ? right : left;
                    // 聊天語言的譯文：展開顯示的直接接在原文底下，沒展開的點「翻譯」切換（plans/chat-language.md 第 10 節）
                    const segs = pairDisplaySegments(m);
                    const hasTr = segs.some(s => s.translated);
                    const expanded = !!who.chatLanguage?.expanded;
                    const showing = hasTr && !expanded && showTr.has(m.id);
                    const trFailed = !hasTr && !!m.metadata?.translationFailed;
                    const trRunning = !hasTr && trBusy.has(m.id) && canTranslatePairLine(m, [left, right]);
                    const lineColor = isLeft ? 'rgba(127,127,127,0.16)' : 'rgba(255,255,255,0.32)';
                    return (
                        <div key={m.id} id={`pair-msg-${m.id}`}
                            {...pressHandlers(m)}
                            onClick={collecting ? () => setChosen(prev => { const next = new Set(prev); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; })
                                : selecting ? () => setPicks(prev => { const next = new Set(prev); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; })
                                : undefined}
                            style={{ WebkitTouchCallout: 'none' }}
                            className={`flex items-end gap-2 rounded-2xl transition-colors select-none ${isLeft ? '' : 'flex-row-reverse'} ${collecting || selecting ? 'cursor-pointer' : ''} ${chosen.has(m.id) || flashId === m.id ? 'bg-[#ecdcd8]/70' : ''} ${picks.has(m.id) ? 'bg-rose-100/80' : ''}`}>
                            <TokenImg value={who.avatar} className="w-8 h-8 rounded-full object-cover bg-slate-100 shrink-0" alt={who.name} />
                            <div className={`max-w-[72%] ${isLeft ? '' : 'text-right'}`}>
                                <div className="text-[10px] text-slate-400 mb-0.5">{who.name}{m.metadata?.impersonated ? ' · 你代說的' : ''}{motive ? ` · 私下找來的${motive.hop && motive.hop > 1 ? `（第 ${motive.hop} 手）` : ''}` : ''}</div>
                                {motive && (motive.why || motive.thought) && !collecting && !selecting && (
                                    <div className="mb-1">
                                        <button type="button"
                                            onClick={e => { e.stopPropagation(); setOpenMotive(prev => { const next = new Set(prev); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; }); }}
                                            className="text-[10px] font-bold text-violet-400 active:opacity-60">{motiveOpen ? '收起' : `為什麼找${target.name}`}</button>
                                        {motiveOpen && (
                                            <div className={`mt-1 inline-block max-w-full px-2.5 py-1.5 rounded-xl bg-violet-50 text-[11px] leading-relaxed text-slate-500 whitespace-pre-wrap text-left`}>
                                                {motive.why && <span className="font-bold text-violet-500">{motive.why}</span>}
                                                {motive.why && motive.thought && '　'}
                                                {motive.thought && <span className="italic">{motive.thought}</span>}
                                                <div className="text-[9px] text-slate-400 mt-0.5">{motive.after ? '聊完想了一下才找的' : '說話當下順手找的'}・只有你看得到</div>
                                            </div>
                                        )}
                                    </div>
                                )}
                                {/* 動作描寫不畫氣泡：斜體淡色，跟說出口的話分開（utils/chatAction.ts） */}
                                <div className={`flex flex-col gap-1 ${isLeft ? 'items-start' : 'items-end'}`}>
                                    {segs.map((seg, i) => seg.kind === 'action'
                                        ? <div key={i} className="sully-chat-action-text px-1 text-[12px] italic leading-relaxed tracking-wide text-slate-400 whitespace-pre-wrap">{seg.text}</div>
                                        : (
                                            <div key={i} className={`inline-block text-left px-3 py-2 rounded-2xl text-sm leading-relaxed whitespace-pre-wrap ${isLeft ? 'bg-white text-slate-700 rounded-bl-md' : 'bg-violet-500 text-white rounded-br-md'}`}>
                                                {showing && seg.translated ? seg.translated : seg.text}
                                                {expanded && seg.translated && (
                                                    <div data-pair-translation className="mt-1.5 pt-1.5 text-[13px] opacity-75" style={{ borderTop: `1px solid ${lineColor}` }}>{seg.translated}</div>
                                                )}
                                            </div>
                                        ))}
                                    {!collecting && !selecting && (hasTr && !expanded || trFailed || trRunning) && (
                                        <div className="px-1">
                                            {hasTr && !expanded ? (
                                                <button type="button" data-pair-translate-toggle
                                                    onClick={e => { e.stopPropagation(); setShowTr(prev => { const next = new Set(prev); if (next.has(m.id)) next.delete(m.id); else next.add(m.id); return next; }); }}
                                                    className="text-[10px] font-bold text-slate-400 active:opacity-60">{showing ? '原文' : '翻譯'}</button>
                                            ) : trRunning ? (
                                                <span className="text-[10px] text-slate-400">翻譯中…</span>
                                            ) : (
                                                <button type="button" data-pair-retry-translation title={String(m.metadata?.translationFailed)}
                                                    onClick={e => { e.stopPropagation(); void translateOne(m); }}
                                                    className="text-[10px] font-bold text-slate-400 active:opacity-60">沒翻成，點一下再翻</button>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>
            </div>
            {stick.detached && msgs.length > 0 && (
                <button type="button" onClick={stick.jumpToLatest} data-pair-latest
                    className="absolute bottom-3 right-3 rounded-full bg-white/95 px-3 py-1.5 text-[11px] font-bold text-violet-500 shadow-md border border-violet-100 active:opacity-70">
                    回到最新 ↓
                </button>
            )}
            </div>
            {selecting ? (
                <div className="shrink-0 bg-white border-t border-slate-100 px-4 pt-3" style={{ paddingBottom: 'calc(0.8rem + var(--safe-bottom))' }}>
                    <div className="text-[11px] text-slate-400 mb-2">點訊息挑要刪的那幾則；兩人查手機裡的聊天也會跟著刪</div>
                    <div className="flex gap-2">
                        <button type="button" onClick={exitSelect} className="px-4 py-2.5 rounded-2xl bg-slate-100 text-sm font-bold text-slate-500">取消</button>
                        <button type="button" disabled={picks.size === 0 || busy}
                            onClick={() => setConfirm({
                                title: `刪掉這 ${picks.size} 則？`, message: '兩人查手機裡的這段聊天也會一起改掉，刪了不能復原。', label: '刪除',
                                run: async () => { await applyPlan(planDeleteMessages(msgs, viewerId, [...picks]), `刪了 ${picks.size} 則`, '多选删除'); exitSelect(); },
                            })}
                            className="flex-1 py-2.5 rounded-2xl bg-rose-500 text-white text-sm font-bold disabled:opacity-50">刪除選中（{picks.size}）</button>
                    </div>
                </div>
            ) : collecting ? (
                <div className="shrink-0 bg-white border-t border-slate-100 px-4 pt-3" style={{ paddingBottom: 'calc(0.8rem + var(--safe-bottom))' }}>
                    <div className="text-[11px] text-slate-400 mb-2">點訊息挑要收存的那幾則</div>
                    <button type="button" disabled={chosen.size === 0}
                        onClick={() => { if (pairId && onCollect) onCollect(pairId, [...chosen].sort((x, y) => x - y)); }}
                        className="w-full py-2.5 rounded-2xl bg-[#8c4a52] text-white text-sm font-bold disabled:opacity-50">收存到羈絆（{chosen.size}）</button>
                </div>
            ) : (
            <div className="shrink-0 bg-white border-t border-slate-100 px-4 pt-3 space-y-2" style={{ paddingBottom: 'calc(0.8rem + var(--safe-bottom))' }}>
                {/* 劇情方向：幕後給的，下一輪（聊一輪或讓 TA 回）往這裡推 */}
                {showDirection && (
                    <textarea value={direction} onChange={e => setDirection(e.target.value.slice(0, 300))} rows={2} autoFocus
                        placeholder="下一輪往哪裡走？例如：小雨不小心說漏嘴，對方開始追問。只管下一輪，按了就清掉；他們不知道有人在指揮。"
                        className="w-full bg-amber-50/60 border border-amber-100 rounded-2xl px-3 py-2 text-xs leading-relaxed resize-none outline-none focus:border-amber-300" />
                )}
                <div className="flex gap-2">
                    <button onClick={() => run()} disabled={busy}
                        className="flex-1 py-2.5 rounded-2xl bg-violet-500 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-60">
                        <ChatsCircle size={18} weight="fill" />{busy ? '他們在聊…' : '讓他們聊一輪'}
                    </button>
                    <button type="button" onClick={() => setShowDirection(v => !v)} aria-pressed={showDirection}
                        className={`shrink-0 px-3 rounded-2xl text-[11px] font-bold border ${direction.trim() ? 'bg-amber-100 border-amber-200 text-amber-700' : showDirection ? 'bg-amber-50 border-amber-200 text-amber-600' : 'bg-white border-slate-200 text-slate-500'}`}>
                        劇情方向{direction.trim() ? ' ✓' : ''}
                    </button>
                </div>
                <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-slate-400 shrink-0">代</span>
                    {[left, right].map(c => (
                        <button key={c.id} onClick={() => setAsId(asId === c.id ? '' : c.id)} aria-pressed={asId === c.id}
                            className={`shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold border ${asId === c.id ? 'bg-violet-500 border-violet-500 text-white' : 'bg-white border-slate-200 text-slate-500'}`}>{c.name}</button>
                    ))}
                    <span className="text-[10px] font-bold text-slate-400 shrink-0">說話</span>
                </div>
                {asId && (
                    <>
                        <div className="flex gap-2">
                            <input value={draft} onChange={e => setDraft(e.target.value.slice(0, 300))}
                                onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && draft.trim()) { e.preventDefault(); void sendAs(); } }}
                                placeholder={`以「${charOf(asId)?.name}」的身份說…`}
                                className="flex-1 min-w-0 bg-slate-100 rounded-2xl px-4 py-2.5 text-sm outline-none" />
                            <button onClick={() => void sendAs()} disabled={busy || !draft.trim()}
                                className="px-4 rounded-2xl bg-slate-800 text-white text-xs font-bold disabled:opacity-50">送出</button>
                        </div>
                        <button type="button" onClick={() => run(asId)} disabled={busy}
                            className="w-full py-2 rounded-2xl border border-violet-200 bg-violet-50 text-violet-600 text-[13px] font-bold disabled:opacity-50">
                            {busy ? `${otherOf(asId)?.name} 在回…` : `讓「${otherOf(asId)?.name}」回${pendingAs ? `（你代說了 ${pendingAs} 條）` : ''}`}
                        </button>
                        <p className="text-[9px] text-slate-400 leading-tight">送出只會存起來、不會馬上有人回：可以連發好幾條，也能換人說；發完按上面那顆讓對方回。你代說的會記成「{charOf(asId)?.name}」說的，TA 之後也會記得自己說過。</p>
                    </>
                )}
            </div>
            )}

            {/* 長按一則的選單（置中小卡，圖示排；放開手指那一下不算點，見 PairMessageMenu） */}
            {menuFor && (
                <PairMessageMenu
                    preview={String(menuFor.content || '')}
                    onClose={() => setMenuFor(null)}
                    onCopy={() => {
                        // 照畫面上看到的複製：切到譯文就是譯文、展開顯示就是原文接譯文
                        const who = charOf(pairSpeakerOf(menuFor) || '');
                        const view = !pairTranslationOf(menuFor) ? 'original' : who?.chatLanguage?.expanded ? 'both' : showTr.has(menuFor.id) ? 'translated' : 'original';
                        const text = pairCopyText(menuFor, view);
                        setMenuFor(null);
                        void copyText(text).then(ok => addToast(ok ? '複製好了' : '沒複製成功，長按文字自己選看看', ok ? 'success' : 'error'));
                    }}
                    onTranslate={canTranslatePairLine(menuFor, [left, right]) ? () => { const m = menuFor; setMenuFor(null); void translateOne(m); } : undefined}
                    onEdit={() => { setEditing({ id: menuFor.id, text: String(menuFor.content || '') }); setMenuFor(null); }}
                    onSelect={() => { setPicks(new Set([menuFor.id])); setSelecting(true); setCollecting(false); setMenuFor(null); }}
                    onDelete={() => {
                        const id = menuFor.id; setMenuFor(null);
                        setConfirm({
                            title: '刪掉這則？', message: '兩人查手機裡的這段聊天也會一起改掉，刪了不能復原。', label: '刪除',
                            run: () => applyPlan(planDeleteMessages(msgs, viewerId, [id]), '刪了這則', '删除'),
                        });
                    }}
                    onRewind={() => {
                        const id = menuFor.id; const n = afterCount(id); setMenuFor(null);
                        setConfirm({
                            title: `從這則開始刪掉 ${n} 則？`, message: '這則和它後面的全部刪掉，退回到這之前重來。兩人查手機裡的聊天也會跟著改，刪了不能復原。', label: '刪掉重來',
                            run: () => applyPlan(planRewindFrom(msgs, viewerId, id), `刪了 ${n} 則，可以重新讓他們聊`, '从这里重来'),
                        });
                    }}
                />
            )}

            {settingsOpen && (
                <PairSettingsPage left={left} right={right} settings={pairSettingsFor(left, right)}
                    onChange={patch => updatePairSettings(left, right, patch, updateCharacter)}
                    onClose={() => setSettingsOpen(false)}
                    msgCount={msgs.length}
                    onClear={() => setConfirm({
                        title: '清空這段角色私聊？', label: '清空',
                        message: `${left.name} 和 ${right.name} 私下聊過的 ${msgs.length} 則全部刪掉，兩人查手機裡的這段聊天、從這段整理出來的話題記憶也一起清，這個視窗會從訊息列表消失。好感度、記憶宮殿和羈絆的拾光不動。刪了不能復原。`,
                        run: async () => {
                            setBusy(true);
                            try {
                                await clearPairLine({ a: left, b: right, updateCharacter });
                                addToast('已清空這段角色私聊', 'success');
                                trackEvent('改角色私聊', { 动作: '清空' });
                                setSettingsOpen(false);
                                onClose();
                            } catch (e: any) {
                                addToast(e?.message || '沒清成，再試一次', 'error');
                            } finally { setBusy(false); }
                        },
                    })} />
            )}

            {/* 編輯一則 */}
            {editing && (
                <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/35 px-6 animate-fade-in" onClick={() => setEditing(null)}>
                    <div className="w-full max-w-[360px] rounded-3xl bg-white p-4 shadow-2xl space-y-3" onClick={e => e.stopPropagation()}>
                        <div className="text-sm font-bold text-slate-700">編輯這則</div>
                        <textarea value={editing.text} onChange={e => setEditing({ ...editing, text: e.target.value.slice(0, 2000) })} rows={6} autoFocus
                            className="w-full bg-slate-50 rounded-2xl p-3 text-sm leading-relaxed outline-none border border-slate-100 focus:border-violet-300 resize-none" />
                        <p className="text-[10px] text-slate-400">說話的人不變；兩人查手機裡的聊天也會跟著改。</p>
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setEditing(null)} className="flex-1 py-2.5 rounded-2xl bg-slate-100 text-sm font-bold text-slate-500">取消</button>
                            <button type="button" disabled={!editing.text.trim() || busy}
                                onClick={() => { const ed = editing; setEditing(null); void applyPlan(planEditMessage(msgs, viewerId, ed.id, ed.text), '改好了', '编辑'); }}
                                className="flex-1 py-2.5 rounded-2xl bg-violet-500 text-white text-sm font-bold disabled:opacity-50">存</button>
                        </div>
                    </div>
                </div>
            )}

            {/* 二次確認：清空是從設定頁（另外掛到 body、z-[320]）問的，這個也掛到 body、蓋在它上面；
                留在這頁裡面會被關在這頁 z-[110] 的層裡，壓在設定頁底下看不到 */}
            {confirm && createPortal(
                <div className="fixed inset-0 z-[330] flex items-center justify-center bg-black/40 px-8 animate-fade-in" onClick={() => setConfirm(null)}>
                    <div className="w-full max-w-[300px] rounded-3xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="text-[15px] font-bold text-slate-800">{confirm.title}</div>
                        <p className="mt-2 text-[12px] leading-relaxed text-slate-500">{confirm.message}</p>
                        <div className="mt-4 flex gap-2">
                            <button type="button" onClick={() => setConfirm(null)} className="flex-1 py-2.5 rounded-2xl bg-slate-100 text-sm font-bold text-slate-500">取消</button>
                            <button type="button" onClick={() => { const c = confirm; setConfirm(null); void c.run(); }}
                                className="flex-1 py-2.5 rounded-2xl bg-rose-500 text-white text-sm font-bold">{confirm.label}</button>
                        </div>
                    </div>
                </div>,
                document.body,
            )}
        </div>,
        document.body,
    );
};

/**
 * 這段私聊的時間（2026-12-12，Liora）：跟私聊的「時間」同一套欄位。自定義照存設定那位（id 排前面）那邊的時間填，
 * 兩人共用同一個時刻；不在同一個時區就各自看到自己那邊的鐘點。改了當下就存、從這一刻起算。
 * 2026-12-23：沒設＝跟著兩人跟你私聊的時間（utils/pairSettings.ts 的 pairTimeSource），也能指定跟著哪一位或自己設。
 */
const PairTimeSection: React.FC<{ left: CharacterProfile; right: CharacterProfile; settings: PairLineSettings; onChange: (patch: PairLineSettings) => void }> = ({ left, right, settings, onChange }) => {
    const [owner, other] = ownerOf(left, right);
    const tz = resolveCharTimeZone(owner);
    const timeline = resolveCharCalendar(owner);
    const [, tick] = useState(0);
    useEffect(() => { const t = setInterval(() => tick(n => n + 1), 30_000); return () => clearInterval(t); }, []);
    const src = pairTimeSource(left, right);
    const choice: 'auto' | 'own' | string = src.mode === 'own' ? 'own' : src.auto ? 'auto' : (settings.timeFrom || 'auto');
    const current = src.mode === 'own' ? src.time : undefined;
    const clock = pairClockFor(left, right);
    const otherTz = resolveCharTimeZone(other);
    const otherTimeline = resolveCharCalendar(other);
    const sameClock = (otherTz || '') === (tz || '') && JSON.stringify(otherTimeline ?? null) === JSON.stringify(timeline ?? null);
    const choices: Array<[string, string]> = [['auto', '自動'], [left.id, `跟著 ${left.name}`], [right.id, `跟著 ${right.name}`], ['own', '自己設']];
    const pick = (v: string) => {
        if (v === choice) return;
        // 換成自己設：從這一對現在的時間接著走（以前一律變回現實）
        onChange(v === 'own' ? pairOwnFromCurrent(left, right) : pairTimeFromPatch(v));
        trackEvent('改角色私聊设定', { 项目: '时间来源', 来源: v === 'own' ? '自己设' : v === 'auto' ? '自动' : '跟着角色' });
    };
    const followName = src.mode === 'follow' ? src.follow?.name : undefined;
    return (
        <div className="rounded-[1.5rem] bg-white border border-slate-100 px-5 py-4 space-y-3" data-pair-time>
            <div>
                <div className="text-[15px] font-bold text-slate-800">時間</div>
                <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
                    他們聊天時現在幾點。預設跟著兩人跟你私聊的時間走（見面往前跳、私聊跟著跳，這裡也跟著）：只有一位設了時間就跟那位，兩位都設了又不一樣就跟比較早的那位，都照現實就照現實。也可以指定跟著哪一位，或自己設。哪位的「時間感知」調成「不知道」，那位就照舊不帶時間。
                </div>
            </div>
            <div role="radiogroup" aria-label="時間跟著誰" className="flex flex-wrap gap-1.5" data-pair-time-from>
                {choices.map(([v, text]) => (
                    <button key={v} type="button" role="radio" aria-checked={choice === v} onClick={() => pick(v)}
                        className={`rounded-full px-3 py-1.5 text-xs transition border ${choice === v ? 'bg-primary/10 border-primary/30 text-primary font-bold' : 'bg-slate-50 border-slate-100 text-slate-500'}`}>{text}</button>
                ))}
            </div>
            {choice === 'own' && (
                <TimeModeFields value={current} tz={tz} timeline={timeline}
                    onChange={next => { onChange(pairTimePatch(next)); trackEvent('改角色私聊设定', { 项目: '时间', 开关: isDefaultStoryTime(next) ? '关' : '开' }); }} />
            )}
            <p className="text-[10px] leading-relaxed text-slate-400" data-pair-clock>
                {src.mode === 'follow' && !followName && (src.auto ? `${left.name} 和 ${right.name} 跟你私聊都照現實時間，這裡也照現實。` : '那位跟你私聊照現實時間，這裡也照現實。')}
                {src.mode === 'follow' && followName && `跟著 ${followName} 跟你私聊的時間${src.follow && followsWorldTime(src.follow) ? `（那條私聊跟著世界「${charWorldTime(src.follow)?.name}」）` : ''}：`}
                {src.mode === 'own' && !clock && '跟著現實時間走。'}
                {src.mode === 'own' && clock && !clock.custom && (clock.frozen ? '時間停著不走：' : '跟著現實時間走：')}
                {src.mode === 'own' && clock?.custom && (clock.frozen ? '時間停著不走：' : '跟著現實往前走：')}
                {clock && <span className="font-bold text-slate-500"> {owner.name} 那邊現在是 {formatStoryClock(clock, tz, timeline)}{!sameClock ? `，${other.name} 那邊是 ${formatStoryClock(clock, otherTz, otherTimeline)}` : ''}</span>}
            </p>
            <p className="text-[10px] leading-relaxed text-slate-400">查手機裡讓他們聊、群聊裡私訊過去回的那句也照這裡。訊息旁邊顯示的時間照現實。</p>
        </div>
    );
};

/**
 * 這段私聊的設定（全螢幕）：私下找人兩顆、動作描寫一顆、時間；改了當下就存。
 * 右上齒輪直接開這頁（2026-12-28，Liora：「⋯」小選單太小容易誤按）；清空整段放最下面，還有訊息才出現。
 */
const PairSettingsPage: React.FC<{
    left: CharacterProfile; right: CharacterProfile; settings: PairLineSettings;
    onChange: (patch: PairLineSettings) => void; onClose: () => void;
    /** 這段現在幾則（0 就不出現清空） */
    msgCount: number;
    /** 清空這段私聊（外面會再問一次） */
    onClear: () => void;
}> = ({ left, right, settings, onChange, onClose, msgCount, onClear }) => {
    type Row = {
        key: '私下找你' | '私讯别的角色' | '动作描写'; label: string; hint: string; on: boolean; patch: (on: boolean) => PairLineSettings;
        /** 多常（開著才出現；plans/side-messages-lively.md 第 10 節） */
        rate?: { value: number; patch: (v: number) => PairLineSettings; kind: '私下找你' | '私讯角色' };
    };
    const rows: Row[] = [
        {
            key: '私下找你', label: '可以私下找你', on: sideSwitchOn(settings.sidePrivateOff),
            hint: `預設關。${left.name} 或 ${right.name} 會自己私下找你的某張身份卡（只找得到他們認識的），可能惹出事情：聊到你、有事想問、想爆料都算。一輪最多一則。`,
            patch: on => ({ sidePrivateOff: sideSwitchValue(on) }),
            rate: { value: sideRate(settings.sidePrivateRate, SIDE_RATE_LINE_DEFAULT), patch: v => ({ sidePrivateRate: v }), kind: '私下找你' },
        },
        {
            key: '私讯别的角色', label: '可以私訊別的角色', on: sideSwitchOn(settings.sideDmOff),
            hint: '預設關。他們會自己去私訊別的角色（只找得到朋友：關係清單上有對方，或通訊錄裡是好友），可能是告狀、爆料、對質、分享；對方會回、可能來回幾句，那段會出現在他們之間的角色私聊裡、列表有未讀數字。一輪最多一則。',
            patch: on => ({ sideDmOff: sideSwitchValue(on) }),
            rate: { value: sideRate(settings.sideDmRate, SIDE_RATE_LINE_DEFAULT), patch: v => ({ sideDmRate: v }), kind: '私讯角色' },
        },
        {
            key: '动作描写', label: '動作描寫', on: !!settings.onlineActions,
            hint: '兩邊都可以用括號帶一點神態或小動作，例如「（揉了揉眼睛）剛睡醒」；關掉就只傳純文字。查手機裡讓他們聊也照這裡。',
            patch: on => ({ onlineActions: on }),
        },
    ];
    return createPortal(
        <div className="fixed inset-0 z-[320] flex flex-col bg-slate-50 animate-fade-in" role="dialog" aria-label="這段私聊的設定">
            <div className="flex items-center gap-2 px-3 bg-white border-b border-slate-100 shrink-0" style={{ paddingTop: 'calc(0.6rem + var(--safe-top))', paddingBottom: '0.6rem' }}>
                <button onClick={onClose} aria-label="返回" className="w-9 h-9 rounded-full flex items-center justify-center text-slate-600 hover:bg-slate-100">
                    <CaretLeft size={20} weight="bold" />
                </button>
                <div className="min-w-0">
                    <div className="text-sm font-bold text-slate-800 truncate">這段私聊的設定</div>
                    <div className="text-[10px] text-slate-400 truncate">{left.name} × {right.name}</div>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto px-4 pt-4 space-y-3" style={{ paddingBottom: 'calc(1.5rem + var(--safe-bottom, 0px))' }}>
                <div className="rounded-[1.5rem] bg-white border border-slate-100 divide-y divide-slate-100">
                    {rows.map(r => (
                        <div key={r.key} className="flex items-start gap-3 px-5 py-4">
                            <div className="min-w-0 flex-1">
                                <div className="text-[15px] font-bold text-slate-800">{r.label}</div>
                                <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{r.hint}</div>
                                {r.on && r.rate && (
                                    <SideRateSlider value={r.rate.value} onCommit={v => onChange(r.rate!.patch(v))} where="角色私聊" kind={r.rate.kind} />
                                )}
                            </div>
                            <button type="button" role="switch" aria-checked={r.on} aria-label={r.label}
                                onClick={() => { onChange(r.patch(!r.on)); trackEvent('改角色私聊设定', { 项目: r.key, 开关: !r.on ? '开' : '关' }); }}
                                className={`relative mt-0.5 w-11 h-6 shrink-0 rounded-full transition-colors ${r.on ? 'bg-violet-500' : 'bg-slate-200'}`}>
                                <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${r.on ? 'left-[22px]' : 'left-0.5'}`} />
                            </button>
                        </div>
                    ))}
                </div>
                <PairTimeSection left={left} right={right} settings={settings} onChange={onChange} />
                <p className="px-2 text-[11px] leading-relaxed text-slate-400">
                    這裡只管 {left.name} 和 {right.name} 之間這段。他們跟你私聊時，照各自聊天設定裡的「允許 TA 私下找別人」和「線上模式動作描寫」；群聊在群設定另外開關。拉黑中的那條線一律不會收到私訊。
                </p>
                {msgCount > 0 && (
                    <div className="pt-3 mt-2 border-t border-slate-200/70" data-pair-clear>
                        <button type="button" onClick={onClear}
                            className="w-full rounded-2xl border border-red-200 bg-white py-3 text-sm font-bold text-red-500 active:bg-red-50">清空這段私聊…</button>
                        <p className="mt-2 px-2 text-center text-[10px] leading-relaxed text-slate-400">
                            刪掉他們私下聊過的 {msgCount} 則，兩人查手機裡的這段、從這段整理出來的話題記憶也一起清；會再問一次。想只刪幾則，長按那則訊息選「多選」。
                        </p>
                    </div>
                )}
            </div>
        </div>,
        document.body,
    );
};

export default PairChatPage;
