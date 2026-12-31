import React, { useEffect, useState } from 'react';
import { sideRate, sideSwitchOn, sideSwitchValue, SIDE_RATE_LINE_DEFAULT } from '../../utils/sideRate';
import SideRateSlider from './SideRateSlider';
import { createPortal } from 'react-dom';
import { isPersonaLinesEnabled } from '../../utils/devDebug';
import { lineArgOf } from '../../utils/chatLine';
import { CaretLeft, CalendarBlank } from '@phosphor-icons/react';
import TokenImg from '../os/TokenImg';
import KnownPersonasSection from './KnownPersonasSection';
import { Row, Toggle } from './ChatSettingsControls';
import ReadNoReplySettingsPanel from './ReadNoReplySettings';
import DelayedReplySettingsPanel from './DelayedReplySettings';
import ChatLanguageSettings from './ChatLanguageSettings';
import ChatTimeSettings from './ChatTimeSettings';
import SettingsGroup from './SettingsGroup';
import { cleanChatLanguage } from '../../utils/chatLanguage';
import { normalizeDelayedReply } from '../../utils/delayedReply';
import { DB } from '../../utils/db';
import { getLocalDateKey } from '../../utils/localDate';
import { nowInTimeZone, resolveCharTimeZone } from '../../utils/timezone';
import { acquaintanceDays, RELATIONSHIP_MAX_LENGTH } from '../../utils/chatRelationship';
import { CHAR_BLOCK_COOLDOWNS } from '../../utils/chatBlock';
import { DEFAULT_TEMP_CHAT_LIMITS, normalizeTempChatLimits, TEMP_CHAT_LIMIT_RANGES } from '../../utils/tempChat';
import type { CharBlockCooldown, CharacterProfile, ChatLanguageConfig, DateStoryTime, DelayedReplySettings, ReadNoReplySettings, TempChatLimits } from '../../types';
import type { MeetingPresetRecord } from '../../utils/meetingPreset/types';
import { BUILTIN_PRESET, scenesOfPreset } from '../../utils/presetBinding';
import { useOS } from '../../context/OSContext';

import { appReturn, bondLaunch } from '../../utils/appLaunch';
import { bondIdForChar } from '../../utils/bond/model';
import { AppID } from '../../types';
/** 「完成」時一起存的欄位：Relationship 一排與 Scenario。 */
export type ChatSettingsPatch = Pick<CharacterProfile,
    'chatNickname' | 'userNickname' | 'userViewRelationship' | 'charViewRelationship'
    | 'allowCharChangeRelationship' | 'acquaintanceStartDate' | 'readNoReply' | 'delayedReply'
    | 'dateInvite' | 'onlineActions' | 'charCall' | 'allowCharBlockUser' | 'charBlockCooldown' | 'tempChatLimits'
    | 'replyDrafts' | 'sideMessagesOff' | 'sideMessagesRate' | 'chatPresetId' | 'callPresetId' | 'chatLanguage' | 'chatTime'>;

/** 拉黑是當下就生效的動作，不等「完成」。 */
export type ChatBlockAction = 'block' | 'unblock' | 'forceUnblock';

interface Props {
    isOpen: boolean;
    char: CharacterProfile;
    /** 這個私聊裡生效的「你」（分角色身份／頭像已經套好）。 */
    chatUser: { name: string; avatar: string };
    onClose: () => void;
    /** 「完成」：把 Relationship、Scenario 的改動連同下方其它設定一起存。 */
    onSave: (patch: ChatSettingsPatch) => void;
    /** 下方原有的設定分組（AI 模型、輸入與發送、上下文與記憶……）。 */
    children: React.ReactNode;
    /** 拉黑／解除拉黑（不給就不顯示拉黑區）。 */
    onBlockAction?: (action: ChatBlockAction) => void;
}

const TextValue: React.FC<{ value: string; placeholder: string; onChange: (v: string) => void; label: string }> = ({ value, placeholder, onChange, label }) => (
    <input
        value={value}
        onChange={e => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={RELATIONSHIP_MAX_LENGTH}
        aria-label={label}
        className="w-[45%] min-w-0 bg-transparent text-right text-[15px] text-slate-700 placeholder:text-slate-300 outline-none focus:text-slate-900"
    />
);

const clean = (v: string) => v.trim() || undefined;

/** 存檔前整理：空字串拿掉；從沒打開過的角色不寫這個欄位。 */
const cleanReadNoReply = (v: ReadNoReplySettings): ReadNoReplySettings | undefined => {
    const quietSlots = (v.quietSlots || []).map(s => ({ ...s, title: clean(s.title || '') }));
    const next: ReadNoReplySettings = {
        enabled: v.enabled,
        charDecides: v.charDecides || undefined,
        aiGenerated: v.aiGenerated || undefined,
        busyText: clean(v.busyText || ''),
        sleepText: clean(v.sleepText || ''),
        normalText: clean(v.normalText || ''),
        quietSlots: quietSlots.length ? quietSlots : undefined,
    };
    const touched = next.enabled || next.charDecides || next.aiGenerated || next.busyText || next.sleepText || next.normalText || next.quietSlots;
    return touched ? next : undefined;
};

/**
 * 全螢幕聊天設定（取代原本的「聊天設置」彈窗）。
 *
 * 上半部是這一版新加的：兩人頭像、「我們已相識 N 天」、Relationship 一排（暱稱、稱呼、雙方認為的
 * 關係、允許角色自主改關係）。這些先記在本頁草稿裡，按「完成」才連同下方原有設定一起存；
 * 按返回則全部放棄，跟原本彈窗的「關掉不存」一致。
 * Scenario（已讀不回、延遲自動回覆、主動通話……）照路線圖分批加在這一排下面。
 */
const ChatSettingsPage: React.FC<Props> = ({ isOpen, char, chatUser, onClose, onSave, children, onBlockAction }) => {
    const [nickname, setNickname] = useState('');
    const [userNickname, setUserNickname] = useState('');
    const [userView, setUserView] = useState('');
    const [charView, setCharView] = useState('');
    const [allowChange, setAllowChange] = useState(false);
    const [startDate, setStartDate] = useState('');
    const [firstMessageKey, setFirstMessageKey] = useState<string | null>(null);
    const [editingDate, setEditingDate] = useState(false);
    const [readNoReply, setReadNoReply] = useState<ReadNoReplySettings>({ enabled: false });
    const [delayedReply, setDelayedReply] = useState<DelayedReplySettings>(normalizeDelayedReply(undefined));
    const [chatLanguage, setChatLanguage] = useState<ChatLanguageConfig>({});
    const [dateInvite, setDateInvite] = useState(false);
    const [onlineActions, setOnlineActions] = useState(false);
    const [charCall, setCharCall] = useState(false);
    const [allowBlock, setAllowBlock] = useState(false);
    const [sideOn, setSideOn] = useState(false);
    const [sideRateValue, setSideRateValue] = useState(SIDE_RATE_LINE_DEFAULT);
    const [blockCooldown, setBlockCooldown] = useState<CharBlockCooldown>('normal');
    const [confirmBlock, setConfirmBlock] = useState(false);
    const [tempLimits, setTempLimits] = useState<TempChatLimits>(DEFAULT_TEMP_CHAT_LIMITS);
    const [replyDrafts, setReplyDrafts] = useState(false);
    const [draftActions, setDraftActions] = useState(false);
    // 私聊用哪份預設（plans/preset-library.md 第 2 批）：'' 跟著預設 App、'builtin' 內建、其它是 id
    const { userProfileBase, openApp } = useOS();
    const [presetChoice, setPresetChoice] = useState('');
    const [callPresetChoice, setCallPresetChoice] = useState('');
    // 這條線的時鐘（plans/time-system.md 第 2b 節）：草稿，按「完成」才存
    const [chatTime, setChatTime] = useState<DateStoryTime | undefined>(undefined);
    const [allPresets, setAllPresets] = useState<MeetingPresetRecord[]>([]);
    const chatPresets = allPresets.filter(p => scenesOfPreset(p).includes('chat') || p.id === char.chatPresetId);
    const callPresets = allPresets.filter(p => scenesOfPreset(p).includes('call') || p.id === char.callPresetId);

    // 每次打開都從角色目前的值重新載入草稿（角色可能剛自己改過關係）
    useEffect(() => {
        if (!isOpen) return;
        setNickname(char.chatNickname || '');
        setUserNickname(char.userNickname || '');
        setUserView(char.userViewRelationship || '');
        setCharView(char.charViewRelationship || '');
        setAllowChange(!!char.allowCharChangeRelationship);
        setStartDate(char.acquaintanceStartDate || '');
        setEditingDate(false);
        setReadNoReply(char.readNoReply ? { ...char.readNoReply } : { enabled: false });
        setDelayedReply(normalizeDelayedReply(char.delayedReply));
        setChatLanguage({ ...(char.chatLanguage || {}) });
        setDateInvite(!!char.dateInvite);
        setOnlineActions(!!char.onlineActions);
        setCharCall(!!char.charCall);
        setAllowBlock(!!char.allowCharBlockUser);
        setSideOn(sideSwitchOn(char.sideMessagesOff));
        setSideRateValue(sideRate(char.sideMessagesRate, SIDE_RATE_LINE_DEFAULT));
        setBlockCooldown(char.charBlockCooldown || 'normal');
        setConfirmBlock(false);
        setTempLimits(normalizeTempChatLimits(char.tempChatLimits));
        setReplyDrafts(!!char.replyDrafts?.enabled);
        setDraftActions(!!char.replyDrafts?.withActions);
        setPresetChoice(char.chatPresetId || '');
        setCallPresetChoice(char.callPresetId || '');
        setChatTime(char.chatTime);
        let cancelled = false;
        DB.getMeetingPresets()
            .then(list => { if (!cancelled) setAllPresets(list); })
            .catch(() => { if (!cancelled) setAllPresets([]); });
        DB.getFirstMessageTimestamp(lineArgOf(char))
            .then(ts => { if (!cancelled) setFirstMessageKey(ts ? getLocalDateKey(new Date(ts)) : null); })
            .catch(() => { if (!cancelled) setFirstMessageKey(null); });
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, char.id]);

    if (!isOpen) return null;

    const todayKey = getLocalDateKey(nowInTimeZone(resolveCharTimeZone(char)));
    const effectiveStart = startDate || firstMessageKey || undefined;
    const days = acquaintanceDays(effectiveStart, todayKey);

    const sceneDefaultName = (scene: 'chat' | 'call') => {
        const id = userProfileBase.presetSceneDefaults?.[scene];
        return !id || id === BUILTIN_PRESET ? '內建' : (allPresets.find(p => p.id === id)?.name || '內建');
    };
    const sceneDefaultLabel = presetChoice ? '' : `（跟著預設 App：目前是「${sceneDefaultName('chat')}」）`;
    const callSceneDefaultLabel = callPresetChoice ? '' : `（跟著預設 App：目前是「${sceneDefaultName('call')}」）`;

    // 各段收起時那一行（SettingsGroup）
    const presetLabel = (choice: string, scene: 'chat' | 'call') => !choice ? `跟著預設 App（${sceneDefaultName(scene)}）`
        : choice === BUILTIN_PRESET ? '內建' : (allPresets.find(p => p.id === choice)?.name || '內建');
    const presetSummary = `私聊：${presetLabel(presetChoice, 'chat')}　電話：${presetLabel(callPresetChoice, 'call')}`;
    const relationSummary = [
        nickname.trim() ? `暱稱「${nickname.trim()}」` : '',
        `你認為：${userView.trim() || '未設定'}`,
        `TA 認為：${charView.trim() || '未設定'}`,
    ].filter(Boolean).join('　');
    const scenarioOn = [
        readNoReply.enabled && '已讀不回',
        delayedReply.enabled && '延遲自動回覆',
        charCall && '主動打電話',
        dateInvite && '線下邀請',
        onlineActions && '動作描寫',
        replyDrafts && 'AI 幫我回覆',
        isPersonaLinesEnabled() && sideOn && '私下找別人',
        allowBlock && '可以拉黑你',
    ].filter(Boolean) as string[];
    const scenarioSummary = scenarioOn.length ? `開著：${scenarioOn.join('、')}` : '都沒開';

    const handleDone = () => {
        onSave({
            chatNickname: clean(nickname),
            userNickname: clean(userNickname),
            userViewRelationship: clean(userView),
            charViewRelationship: clean(charView),
            allowCharChangeRelationship: allowChange || undefined,
            acquaintanceStartDate: startDate || undefined,
            readNoReply: cleanReadNoReply(readNoReply),
            // 從沒打開過的角色不寫這個欄位
            delayedReply: delayedReply.enabled || char.delayedReply ? normalizeDelayedReply(delayedReply) : undefined,
            dateInvite: dateInvite || undefined,
            onlineActions: onlineActions || undefined,
            charCall: charCall || undefined,
            allowCharBlockUser: allowBlock || undefined,
            // 沒設＝關（plans/side-messages-lively.md 第 10 節）：開＝false；從沒打開過又沒開的不寫
            sideMessagesOff: sideOn ? sideSwitchValue(true) : (char.sideMessagesOff !== undefined ? sideSwitchValue(false) : undefined),
            sideMessagesRate: sideRateValue === SIDE_RATE_LINE_DEFAULT && char.sideMessagesRate === undefined ? undefined : sideRateValue,
            charBlockCooldown: allowBlock && blockCooldown !== 'normal' ? blockCooldown : undefined,
            tempChatLimits: tempLimits.daily === DEFAULT_TEMP_CHAT_LIMITS.daily && tempLimits.maxChars === DEFAULT_TEMP_CHAT_LIMITS.maxChars
                ? undefined : tempLimits,
            // 從沒打開過的角色不寫這個欄位；關掉時留著「帶動作旁白」的選擇，下次打開不用重選
            replyDrafts: replyDrafts || char.replyDrafts
                ? { enabled: replyDrafts, withActions: draftActions || undefined } : undefined,
            chatPresetId: presetChoice || undefined,
            callPresetId: callPresetChoice || undefined,
            // 沒改就照舊；改了照草稿存：時間設定那幾格的改動是從改的那一刻起加的一段（utils/timeModeEdit.ts），
            // 起算點不再蓋成按「完成」的那刻（蓋了之前的訊息會被新設定重算）
            // 時間跳轉在跳轉頁就直接存了，草稿跟著換過，比內容不比參照（plans/time-jump.md）
            chatTime: chatTime === char.chatTime || JSON.stringify(chatTime ?? null) === JSON.stringify(char.chatTime ?? null) ? char.chatTime : chatTime,
            chatLanguage: cleanChatLanguage(chatLanguage),
        });
    };

    // 掛到 body 上：聊天頁本身在 .sully-chat-root 裡，白框 CSS 常寫 `.sully-chat-root button {…}`，
    // 設定頁留在裡面的話開關、返回鍵都會被染成同一個樣子（開關看不出開還是關）。
    return createPortal(
        <div className="fixed inset-0 z-[100] flex flex-col bg-slate-50 animate-fade-in" onClick={e => e.stopPropagation()}>
            {/* Header */}
            <div className="shrink-0 bg-white/85 backdrop-blur-md border-b border-slate-100" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="relative flex items-center justify-between px-3 py-3">
                    <button onClick={onClose} className="p-1.5 rounded-full hover:bg-black/5 active:scale-90 transition-transform" aria-label="返回，不儲存">
                        <CaretLeft size={22} className="text-slate-700" />
                    </button>
                    <h1 className="absolute left-1/2 -translate-x-1/2 text-base font-bold text-slate-800">聊天設定</h1>
                    <button onClick={handleDone} className="px-3 py-1.5 text-[15px] font-bold text-primary active:opacity-60">完成</button>
                </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto" style={{ paddingBottom: 'calc(2rem + var(--safe-bottom))' }}>
                {/* 兩人頭像 + 相識天數 */}
                <div className="flex flex-col items-center pt-8 pb-6">
                    <div className="relative flex items-center justify-center h-32 w-72">
                        <div
                            aria-hidden="true"
                            className="absolute left-2 right-2 top-1/2 h-12 -translate-y-1/4 rounded-[50%] border-2 border-amber-300/70"
                            style={{ borderTopColor: 'transparent', boxShadow: '0 6px 14px -8px rgba(245,158,11,0.55)' }}
                        />
                        <TokenImg value={char.avatar} className="relative w-28 h-28 rounded-full object-cover bg-slate-100 ring-4 ring-white shadow-lg -mr-5" alt="" />
                        <TokenImg value={chatUser.avatar} className="relative w-28 h-28 rounded-full object-cover bg-slate-100 ring-4 ring-white shadow-lg -ml-5" alt="" />
                    </div>
                    <div className="mt-3 grid grid-cols-2 w-72 text-center">
                        <span className="text-lg font-bold text-slate-800 truncate px-2">{nickname.trim() || char.name}</span>
                        <span className="text-lg font-bold text-slate-800 truncate px-2">{chatUser.name}</span>
                    </div>
                    <button
                        onClick={() => setEditingDate(v => !v)}
                        className="mt-3 flex items-center gap-1.5 rounded-full bg-white border border-amber-100 px-4 py-1.5 text-xs font-bold text-amber-700 shadow-sm active:scale-95 transition-transform"
                    >
                        <CalendarBlank size={14} />
                        {days !== null ? `我們已相識 ${days} 天` : '設定你們認識的那一天'}
                    </button>
                    {!char.altOf && (
                        <button
                            type="button"
                            onClick={() => {
                                // 羈絆空間（plans/bond-batch1.md 3.1）：這條線的那段，關掉回聊天
                                bondLaunch.request({ bondId: bondIdForChar(char) });
                                appReturn.set(AppID.Bond, () => openApp(AppID.Chat));
                                openApp(AppID.Bond);
                            }}
                            className="mt-2 text-[11px] font-bold text-rose-400 active:opacity-70"
                        >
                            羈絆空間 ›
                        </button>
                    )}
                    {editingDate && (
                        <div className="mt-3 w-72 rounded-2xl bg-white border border-slate-100 p-3 shadow-sm space-y-2">
                            <label className="block text-[11px] font-bold text-slate-400">自定義起始日期</label>
                            <input
                                type="date"
                                value={startDate || firstMessageKey || ''}
                                max={todayKey}
                                onChange={e => setStartDate(e.target.value)}
                                className="w-full rounded-xl bg-slate-50 border border-slate-100 px-3 py-2 text-sm text-slate-700 outline-none"
                            />
                            <p className="text-[10px] leading-relaxed text-slate-400">
                                {startDate
                                    ? '設了之後角色也會知道你們認識多久了。'
                                    : firstMessageKey
                                        ? `目前從第一則訊息那天（${firstMessageKey}）算起；自己設一個日期，角色也會知道你們認識多久了。`
                                        : '還沒有聊天記錄；設一個日期，角色也會知道你們認識多久了。'}
                            </p>
                            {startDate && (
                                <button onClick={() => setStartDate('')} className="text-[11px] font-bold text-slate-500 underline underline-offset-2">
                                    改回從第一則訊息算
                                </button>
                            )}
                        </div>
                    )}
                </div>

                <div className="px-4 space-y-4">
                    {/* 認識的你：關係線預覽開著才出現 */}
                    <KnownPersonasSection char={char} />

                    {/* Relationship */}
                    <SettingsGroup id="relationship" title="關係" summary={relationSummary}>
                        <div className="bg-white rounded-[1.75rem] border border-slate-100 shadow-[0_10px_30px_-18px_rgba(80,70,120,0.25)] divide-y divide-slate-100">
                            <Row label="暱稱" hint="你給 TA 取的名字，聊天頂部會顯示這個">
                                <TextValue value={nickname} placeholder={char.name} onChange={setNickname} label="暱稱" />
                            </Row>
                            <Row label="你的暱稱" hint="角色會這樣稱呼你">
                                <TextValue value={userNickname} placeholder={chatUser.name} onChange={setUserNickname} label="你的暱稱" />
                            </Row>
                            <Row label="你認為的關係" hint="角色看得到">
                                <TextValue value={userView} placeholder="未設定" onChange={setUserView} label="你認為的關係" />
                            </Row>
                            <Row label="角色認為的關係">
                                <TextValue value={charView} placeholder="未設定" onChange={setCharView} label="角色認為的關係" />
                            </Row>
                            <Row label="允許角色自主更改關係" hint="開啟後，角色可在聊天過程中根據劇情自行更改「角色認為的關係」">
                                <Toggle on={allowChange} onToggle={() => setAllowChange(v => !v)} label="允許角色自主更改關係" />
                            </Row>
                        </div>
                        <p className="px-3 pt-2 text-[11px] leading-relaxed text-slate-400">
                            這裡是你們現在算什麼關係，只在這條線、會隨劇情變。不會變的身份（妹妹、表哥、青梅竹馬）寫在神經鏈接角色頁的「關係」，那邊可以給 TA 認識的每一張身份卡各寫一條，每條線都看得到。
                        </p>
                    </SettingsGroup>

                    {/* 聊天語言：說話語言、夾雜第二語言、翻譯成（plans/chat-language.md） */}
                    <ChatLanguageSettings value={chatLanguage} onChange={setChatLanguage} />

                    {/* 時間：這條線現在幾點（plans/time-system.md 第 2b 節） */}
                    <ChatTimeSettings char={char} value={chatTime} onChange={setChatTime} />

                    {/* 預設：私聊、電話各照哪份（plans/preset-library.md） */}
                    <SettingsGroup id="presets" title="預設" summary={presetSummary}>
                        <div className="bg-white rounded-[1.75rem] border border-slate-100 shadow-[0_10px_30px_-18px_rgba(80,70,120,0.25)] divide-y divide-slate-100">
                            <Row label="私聊預設" hint={`TA 私聊時照哪份預設說話。預設在桌面的「預設」App 管理，匯入的 ST 預設文風照它的，表情包、轉帳這些功能照常。${sceneDefaultLabel}`}>
                                <select aria-label="私聊預設" value={presetChoice} onChange={e => setPresetChoice(e.target.value)}
                                    className="max-w-[45%] min-w-0 truncate rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-[13px] text-slate-700">
                                    <option value="">跟著預設 App</option>
                                    <option value={BUILTIN_PRESET}>內建</option>
                                    {chatPresets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                </select>
                            </Row>
                            <Row label="電話預設" hint={`TA 講電話（語音、視訊）時照哪份預設。電話要短句，長篇的 ST 預設套上來常常太囉嗦，可以另外選一份短的。${callSceneDefaultLabel}`}>
                                <select aria-label="電話預設" value={callPresetChoice} onChange={e => setCallPresetChoice(e.target.value)}
                                    className="max-w-[45%] min-w-0 truncate rounded-xl border border-slate-200 bg-slate-50 px-2 py-1.5 text-[13px] text-slate-700">
                                    <option value="">跟著預設 App</option>
                                    <option value={BUILTIN_PRESET}>內建</option>
                                    {callPresets.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                </select>
                            </Row>
                        </div>
                    </SettingsGroup>

                    {/* Scenario：已讀不回、延遲自動回覆、主動通話、線下邀請、動作描寫、允許角色拉黑你 */}
                    <SettingsGroup id="scenario" title="場景與玩法" summary={scenarioSummary}>
                        <div className="bg-white rounded-[1.75rem] border border-slate-100 shadow-[0_10px_30px_-18px_rgba(80,70,120,0.25)] divide-y divide-slate-100">
                            <ReadNoReplySettingsPanel value={readNoReply} onChange={setReadNoReply} charTimeZone={resolveCharTimeZone(char)} />
                            <DelayedReplySettingsPanel value={delayedReply} onChange={setDelayedReply} />
                            <Row label="允許角色主動打電話／視訊" hint="開啟後，角色偶爾會自己打給你（語音或視訊，由角色決定）。你開著 App 時會跳出來電畫面，沒開著就記成未接來電，可以回撥。打過一次後一小時內不會再打">
                                <Toggle on={charCall} onToggle={() => setCharCall(v => !v)} label="允許角色主動打電話／視訊" />
                            </Row>
                            <Row label="允許角色自動線下邀請" hint="開啟後，角色覺得時機合適時會約你見面，聊天裡出現一張邀請卡；按「赴約」直接進入見面">
                                <Toggle on={dateInvite} onToggle={() => setDateInvite(v => !v)} label="允許角色自動線下邀請" />
                            </Row>
                            <Row label="線上模式動作描寫" hint="開啟後，線上聊天時角色可以用括號帶一點神態或小動作，例如「（揉了揉眼睛）剛睡醒」；關閉時只傳純文字訊息">
                                <Toggle on={onlineActions} onToggle={() => setOnlineActions(v => !v)} label="線上模式動作描寫" />
                            </Row>
                            {/* AI 幫我回覆：見 utils/replyDrafts.ts */}
                            <div>
                                <Row label="啟用 AI 幫我回覆" hint="開啟後，輸入欄「+」會多出一顆按鈕，AI 會替你想幾種回覆方向；點一個就放進輸入框，改完再發">
                                    <Toggle on={replyDrafts} onToggle={() => setReplyDrafts(v => !v)} label="啟用 AI 幫我回覆" />
                                </Row>
                                {replyDrafts && (
                                    <>
                                        <div className="border-t border-slate-100">
                                            <Row label="草稿帶動作旁白" hint="草稿句首可以帶一個動作描寫，例如「（咬了口糖葫蘆）不去……除非你求我」，選了就跟旁白一起發出去；關掉只出說出口的話">
                                                <Toggle on={draftActions} onToggle={() => setDraftActions(v => !v)} label="草稿帶動作旁白" />
                                            </Row>
                                        </div>
                                        <p className="border-t border-slate-100 px-5 py-3 text-[11px] leading-relaxed text-slate-400">
                                            API 來源：優先使用副 API（記憶宮殿設定的那組），沒設定副 API 才用這個角色的對話 API，避免佔用主回覆的額度
                                        </p>
                                    </>
                                )}
                            </div>
                            {isPersonaLinesEnabled() && (
                                <div>
                                    <Row label="允許 TA 私下找別人" hint="預設關。TA 會自己去找人、可能惹出事情：聊到有衝突、有戲、好玩的、搞不懂的，就私下去找你的其他身份、或私訊別的角色（只找得到 TA 的朋友：關係清單上有對方，或通訊錄裡是好友），對方會回、可能來回幾句。回你的當下會找，聊完停下來（3 分鐘沒說話、或你離開聊天頁）TA 也會想一次要不要去找誰。私訊別的角色那段在訊息列表「角色私聊」，有未讀數字。群聊在群設定、角色私聊在那段私聊右上的齒輪另外開關">
                                        <Toggle on={sideOn} onToggle={() => setSideOn(v => !v)} label="允許 TA 私下找別人" />
                                    </Row>
                                    {sideOn && (
                                        <div className="px-5 pb-4 -mt-1">
                                            <SideRateSlider value={sideRateValue} onCommit={setSideRateValue} where="私聊" kind="全部" unit="段" />
                                        </div>
                                    )}
                                </div>
                            )}
                            <div>
                                <Row label="允許角色拉黑你" hint="開啟後，角色真的被你氣到時可以把你拉黑：你的訊息會被拒收、不送給模型。冷靜期過了角色會自己想要不要解除">
                                    <Toggle on={allowBlock} onToggle={() => setAllowBlock(v => !v)} label="允許角色拉黑你" />
                                </Row>
                                {allowBlock && (
                                    <div className="px-5 pb-4 -mt-1">
                                        <div className="text-[11px] font-bold text-slate-500 mb-2">消氣要多久</div>
                                        <div className="flex gap-2">
                                            {(Object.keys(CHAR_BLOCK_COOLDOWNS) as CharBlockCooldown[]).map(key => {
                                                const c = CHAR_BLOCK_COOLDOWNS[key];
                                                const range = c.maxHours > 48 ? `${c.minHours / 24}–${c.maxHours / 24} 天` : `${c.minHours}–${c.maxHours} 小時`;
                                                return (
                                                    <button key={key} type="button" onClick={() => setBlockCooldown(key)}
                                                        className={`flex-1 rounded-2xl border px-2 py-2 text-center transition ${blockCooldown === key ? 'border-slate-800 bg-slate-800 text-white' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
                                                        <div className="text-[13px] font-bold">{c.label}</div>
                                                        <div className={`text-[10px] ${blockCooldown === key ? 'text-white/70' : 'text-slate-400'}`}>{range}</div>
                                                    </button>
                                                );
                                            })}
                                        </div>
                                        <p className="mt-2 text-[10px] leading-relaxed text-slate-400">冷靜期到了打一次 API 讓角色決定；不解除就隔天再想一次。</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </SettingsGroup>

                    {/* 原有的設定分組 */}
                    <section>
                        <h2 className="px-2 pb-2 text-[11px] font-bold tracking-widest text-slate-400">更多設定</h2>
                        <div className="space-y-3">{children}</div>
                    </section>

                    {/* 拉黑：當下就生效，不等「完成」（見 plans/block-temp-chat-design.md） */}
                    {onBlockAction && (
                        <section className="pb-6">
                            <div className="bg-white rounded-[1.75rem] border border-slate-100 shadow-[0_10px_30px_-18px_rgba(80,70,120,0.25)] px-5 py-4">
                                {char.chatBlock?.by === 'user' ? (
                                    <div className="flex items-center gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="text-[15px] font-bold text-slate-800">你已把 TA 拉黑</div>
                                            <div className="mt-0.5 text-[11px] text-slate-400">TA 的訊息都進不來，也不會主動找你</div>
                                        </div>
                                        <button onClick={() => onBlockAction('unblock')} className="shrink-0 rounded-full bg-slate-800 px-4 py-2 text-[13px] font-bold text-white active:scale-95">解除拉黑</button>
                                    </div>
                                ) : char.chatBlock?.by === 'char' ? (
                                    <div className="flex items-center gap-3">
                                        <div className="min-w-0 flex-1">
                                            <div className="text-[15px] font-bold text-rose-500">TA 把你拉黑了</div>
                                            <div className="mt-0.5 text-[11px] text-slate-400">你的訊息會被拒收；冷靜期過了 TA 會自己考慮要不要解除。劇情卡住或誤觸時可以強制解除（TA 會知道是你按的）</div>
                                        </div>
                                        <button onClick={() => onBlockAction('forceUnblock')} className="shrink-0 text-[12px] font-bold text-slate-500 underline underline-offset-2">強制解除</button>
                                    </div>
                                ) : confirmBlock ? (
                                    <div>
                                        <div className="text-[15px] font-bold text-slate-800">確定拉黑 TA？</div>
                                        <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">拉黑期間 TA 的訊息一律進不來（主動訊息、延遲回覆、雲端推播都停），你也不能傳訊息給 TA，直到你解除為止。</div>
                                        <div className="mt-3 flex gap-2">
                                            <button onClick={() => setConfirmBlock(false)} className="flex-1 rounded-full bg-slate-100 py-2 text-[13px] font-bold text-slate-600">取消</button>
                                            <button onClick={() => { setConfirmBlock(false); onBlockAction('block'); }} className="flex-1 rounded-full bg-rose-500 py-2 text-[13px] font-bold text-white">拉黑</button>
                                        </div>
                                    </div>
                                ) : (
                                    <button onClick={() => setConfirmBlock(true)} className="w-full text-center text-[15px] font-bold text-rose-500 active:opacity-60">拉黑 TA</button>
                                )}
                                {/* 臨時會話上限：拉黑期間雙方唯一的窄管道（按「完成」才存） */}
                                <div className="mt-4 border-t border-slate-100 pt-3">
                                    <div className="text-[13px] font-bold text-slate-700">臨時會話</div>
                                    <div className="mt-0.5 text-[11px] leading-relaxed text-slate-400">拉黑期間雙方唯一能傳話的地方，雙方各算各的，照角色那邊的日期每天重算</div>
                                    <div className="mt-2 flex gap-3">
                                        {([
                                            { key: 'daily', label: '每天', unit: '次', step: 1 },
                                            { key: 'maxChars', label: '每次', unit: '字', step: TEMP_CHAT_LIMIT_RANGES.maxChars.step },
                                        ] as const).map(({ key, label, unit, step }) => (
                                            <div key={key} className="flex flex-1 items-center justify-between rounded-2xl bg-slate-50 px-3 py-2">
                                                <span className="shrink-0 whitespace-nowrap text-[12px] text-slate-500">{label}</span>
                                                <div className="flex items-center gap-2">
                                                    <button type="button" aria-label={`${label}減少`} onClick={() => setTempLimits(l => normalizeTempChatLimits({ ...l, [key]: l[key] - step }))} className="h-6 w-6 rounded-full bg-white text-slate-600 shadow-sm active:scale-90">−</button>
                                                    <span className="min-w-[3.2em] text-center text-[13px] font-bold text-slate-800">{tempLimits[key]} {unit}</span>
                                                    <button type="button" aria-label={`${label}增加`} onClick={() => setTempLimits(l => normalizeTempChatLimits({ ...l, [key]: l[key] + step }))} className="h-6 w-6 rounded-full bg-white text-slate-600 shadow-sm active:scale-90">＋</button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </section>
                    )}
                </div>
            </div>
        </div>,
        document.body,
    );
};

export default ChatSettingsPage;
