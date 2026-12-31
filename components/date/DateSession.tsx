import DateMomentDeveloping from './DateMomentDeveloping';
import { languageLabel, resolveChatLanguage, ttsLangCode } from '../../utils/chatLanguage';
import { dateToStoryOf, joinProposalOf, joinersText } from '../../utils/companionToStoryMeta';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import { ArrowsClockwise, Lightbulb } from '@phosphor-icons/react';
import { CharacterProfile, Message, DateState, UserProfile, type DateObservation } from '../../types';
import { matchPerson } from '../../utils/personMatch';
import Modal from '../../components/os/Modal';
import { useOS } from '../../context/OSContext';
import { DB } from '../../utils/db';
import { isPrimaryLine, lineOf, linePatchForChar } from '../../utils/chatLine';
import DateSettings from './DateSettings';
import DateTimePage from './DateTimePage';
import type { TimeJumpRecord } from '../common/TimeJumpPanel';
import { formatCalendarClock, resolveCharCalendar } from '../../utils/worldCalendar';
import { resolveCharTimeZone } from '../../utils/timezone';
import ChatApiSettingsPanel from '../chat/ChatApiSettingsPanel';
import DateApiPicker from './DateApiPicker';
import { useBlobRefUrl } from '../../utils/blobRef';
import TokenImg from '../os/TokenImg';
import { clearDateResumeAttempt } from '../../utils/dateSessionRecovery';
import {
    canSynthesizeSpeech,
    cleanTextForTtsProvider,
    stripTtsMarkupForDisplay,
    synthesizeSpeech,
} from '../../utils/ttsRouter';
import { applyDateVoiceTags, parseDateBody } from '../../utils/dateVoiceTags';
import { planNovelLoadMore } from '../../utils/dateSessionHistory';
import { getPendingReplyText } from '../../utils/pendingReply';
import { fetchBlobForShare } from '../../utils/shareExport';
import VoiceFavoriteActionSheet from '../voice/VoiceFavoriteActionSheet';
import { playVoiceAudio, primeVoiceAudio, shouldRegenerateAfterPlaybackError, stopVoiceAudio, voicePlaybackErrorMessage } from '../../utils/voicePlayback';
import { getVoiceFavorite, removeVoiceFavorite, saveVoiceFavorite } from '../../utils/voiceFavorites';
import { MEETING_CONTINUE_DISPLAY_TEXT } from '../../utils/meetingContinue';
import type { StoryPresent } from '../../utils/storyPresence';
import { meetingDefaultWriterKeys, meetingWriterName, meetingWriters, meetingYouLabel } from '../../utils/meetingPresence';
import { PresenceFace } from './MeetingPresencePicker';
import { currentSessionMessages } from '../../utils/dateEntry';
import { VOICE_LANGUAGE_OPTIONS, voiceLanguageAnalyticsValue, voiceLanguageLabel, voiceLanguagePromptLabel } from '../../utils/voiceLanguage';
import { trackEvent } from '../../utils/analytics';
import { SARSpeechSwitch } from '../sar/SARSpeechSwitch';
import DecorationFrame from './DecorationFrame';
import { DateReplyTags, DateRerollSheet } from './DateReplyTrace';
import EmotionStatusPanel from '../chat/EmotionStatusPanel';
import { liveBuffs, type EmotionTime } from '../../utils/emotionDecay';
import { dateDrafts, type DateQuickLeaveTarget } from '../../utils/dateSuspend';
import DateQuickChatSheet from './DateQuickChatSheet';
import { describeMomentLock } from '../../utils/dateMoment';
import { buildDateAppearanceCss, resolveDateBackdrop, scopeDateCss } from '../../utils/dateAppearance';
import { applyRegexScripts, REGEX_PLACEMENT } from '../../utils/meetingPreset/regex';
import { cleanDisplayText } from '../../utils/meetingPreset/display';
import { aiDisplayParts, displaySeedOf } from '../../utils/dateDisplayParts';
import { isLegacyTheaterRow } from '../../utils/legacyTheaterMeta';
import LegacyTheaterOutput from './LegacyTheaterOutput';
import { cardKeyPrefix, cardOrdinalOf, cardStateKey } from '../../utils/decorationCardState';
import { useDateLiveSeed } from './useDateLive';
import DateLiveSlot from './DateLiveSlot';
import { useStickToBottom } from './useStickToBottom';
import DateScrollNav from './DateScrollNav';
import { resolveScrollNavMode } from '../../utils/dateScrollNav';
import { createDisplayCache, regexDepthBucket, regexUsesDepth } from '../../utils/dateDisplayCache';
import type { MeetingRegexScript } from '../../utils/meetingPreset/types';
import type { EmotionState } from '../../utils/emotionApply';
import { extractObservations, hasObservation, isObserveActive } from '../../utils/dateObserve';
import ObserveHUD from './ObserveHUD';

import { withApiCallMeta } from '../../utils/apiCallLog';
import { affinityMacroValues } from '../../utils/affinity/presetMacros';
import { arrivalText, castChangeText } from '../../utils/meetingCast';
import { dateArrivalOf, dateCastChangeOf } from '../../utils/meetingCastMeta';
// 用戶輸入的顯示：去掉方括號標記（跟以前一樣），其餘原樣
const cleanUserTextForDisplay = (text: string) => text.replace(/\[.*?\]/g, '').trim();

const getSARSurface = (message: Message): string | undefined => {
    const value = message.metadata?.sarModuleSurface?.surface;
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
};

/**
 * 見面記錄的閱讀頁（plans/date-story-list.md）：同一個見面畫面，只讀——沒有輸入框、繼續、重新生成、時間、拍照、完結；
 * 從頭往下讀、合併過的畫篇章、選單換成閱讀用的那幾顆。
 */
export interface DateReaderOptions {
    title: string;
    /** 標題下面那行小字：131 條 · 已完結 */
    subtitle: string;
    /** 哪一則前面畫篇章（utils/dateStoryList.ts 的 chapterBreaks） */
    chapters: Map<number, string>;
    /** 從羈絆、記憶宮殿跳回來要捲到的那則 */
    focusMessageId?: number | null;
    /** 讀到最後一則下面那句 */
    endNote: string;
    onClose: () => void;
    /** 選單裡多的按鈕（整場總結、改名、導出、接著見面…） */
    menu: Array<{ key: string; label: string; onClick: () => void }>;
    /** 只能讀：沒有編輯、刪除（被找去的多人見面，原文在主角那邊，plans/meeting-merge.md） */
    readOnly?: boolean;
}

interface DateSessionProps {
    char: CharacterProfile;
    userProfile: UserProfile;
    messages: Message[]; // The DB messages for the reading view
    /** 進行中的那場故事（utils/dateEntry.ts 的 currentSessionMessages）：直接見面還沒開口時，不把上一場露出來 */
    sessionStoryId?: string | null;
    /** 直接見面、這場還一則都沒有：顯示「TA 就在你面前」，留空送出＝「繼續」讓 TA 先開口 */
    awaitingFirstTurn?: boolean;
    peekStatus: string;  // Initial text from the Peek phase
    initialState?: DateState; // Resume state
    /** writers：在場兩位以上時這段是誰寫的（身份鍵 'persona:…'，plans/meeting-merge.md 7.2） */
    onSendMessage: (text: string, kind?: 'continue', writers?: string[]) => Promise<string>; // Returns AI content
    /** note：使用者寫的重新生成說明（附說明重 Roll） */
    onReroll: (note?: string) => Promise<string>;
    /** 這個角色現在用的自訂預設（沒用就是內建規則） */
    presetName?: string;
    onExit: (currentState: DateState) => void;
    onEditMessage: (msg: Message) => void;
    onDeleteMessage: (msg: Message) => void;
    onDeleteMessages: (ids: number[]) => Promise<void>;
    /** 收存到羈絆（plans/bond-batch2.md 3.1）；沒傳就不顯示 */
    onCollectToBond?: (ids: number[]) => void;
    onSettings: () => void;
    /** 閱讀視圖「加載更早」鋪滿已加載部分後，回庫裡取下一批（limit 遞增式重取）。 */
    onLoadMoreHistory?: (nextLimit: number) => Promise<void>;
    /** 當前查詢用的 limit（配合 onLoadMoreHistory 遞增）。 */
    historyLoadLimit?: number;
    /** 庫裡的見面記錄是否已經取完。 */
    historyReachedEnd?: boolean;
    /** 用自訂預設時，預設的正則：顯示前跑「只改顯示」的那些，HTML 結果放進沙盒 iframe */
    presetRegex?: MeetingRegexScript[];
    /** 有進行中的故事才給：選單多一顆「完結故事」 */
    onFinishStory?: () => void;
    /** 線下情緒獨立時這場故事的情緒（utils/dateEmotion.ts）；沒給就讀角色身上私聊那份 */
    emotion?: EmotionState | null;
    /** 面板裡刪條、改總結、重置寫回故事那份；沒給就寫角色 */
    onEmotionChange?: (patch: Partial<EmotionState>) => void;
    /** 情緒照這場見面的時鐘褪（utils/emotionDecay.ts 的 dateEmotionTime）；沒給照私聊的時鐘 */
    emotionTimeAt?: (realNow: number) => EmotionTime;
    /** 好幾個人的見面：其他在場角色這一刻的情緒（面板能切換看每一位；時鐘照主角那個 emotionTimeAt） */
    guestEmotions?: MeetingGuestEmotion[];
    /** 設成 true 就不再自動存檔：故事完結後離開會話，別把舊的角色資料（含存檔、進行中的故事）寫回去 */
    suppressAutoSaveRef?: React.MutableRefObject<boolean>;
    /** 拍下這一刻（utils/dateMoment.ts） */
    onCaptureMoment?: () => void;
    capturingMoment?: boolean;
    /** 點拍下這一刻的照片：開全螢幕照片頁（components/date/DateMomentPage.tsx） */
    onOpenMoment?: (msg: Message) => void;
    /** 選單裡「回桌面」「去私聊」：見面掛著，頂端那條點一下回來（見 docs/date-quick-leave.md） */
    onQuickLeave?: (target: DateQuickLeaveTarget) => void;
    /** 走開時還在生成的那一輪還沒落定：照樣顯示「正在輸入」、不讓再送一次 */
    externalTyping?: boolean;
    /** 這場見面的時間跳轉（utils/timeJumpRun.ts 的 meetingJumps）：閱讀視圖畫分隔線 */
    timeJumps?: TimeJumpRecord[];
    /** 時間跳轉那條線照哪個時區寫（好幾個人的見面在同一個地方設了時區，utils/meetingPlace.ts 的 meetingClockTz）；沒給照主角那邊 */
    clockTz?: string;
    /** 給了就是見面記錄的閱讀頁（只讀） */
    reader?: DateReaderOptions;
    /** 加人（plans/meeting-merge.md 第 6 節，取代以前的「轉成劇情」）：選單那顆、頂端演員列的「＋」 */
    onAddPeople?: () => void;
    /** AI 寫到有人來了，小卡按「讓 TA 加入」 */
    onAcceptJoin?: (messageId: number) => void;
    /** AI 提議小卡的「先不用」 */
    onDismissJoin?: (messageId: number) => void;
    /** 名單變化那條分隔線的「撤回」：AI 寫的離開／回來改回去（只改名單） */
    onUndoCastChange?: (messageId: number) => void;
    /** 點以前「轉到劇情」那條分隔線：打開那齣劇情（轉成劇情退場前留下的舊紀錄） */
    onOpenStoryTheater?: (theaterId: string) => void;
    /** 好幾個人的見面：頂端那排演員；一對一不給 */
    actors?: MeetingActorView[];
    /** 好幾個人的見面：名單上每位的角色卡（主角是這條線的那張）。台詞 `[@名字]` 照這份挑聲音、觀測卡照這份寫是誰 */
    castChars?: CharacterProfile[];
    /** 點頭像：請 TA 先離開／請回來（從下一段起） */
    onToggleActor?: (id: string) => void;
    /** 長按頭像：名片 */
    onActorCard?: (id: string) => void;
    /** 每變一次就照「繼續」跑一輪（加人頁的「加進來，接著寫 TA 到場」） */
    continueRequest?: number;
    /** 上面蓋著別的全螢幕頁（加人、名片）：返回鍵先給它，回 true 就算處理了 */
    backOverride?: () => boolean;
    /** 「幫我回覆」（utils/dateReplyDrafts.ts）：partial 是輸入框裡已經打的字，回三個草稿；writers 是這段選好的執筆者 */
    onRequestReplyDrafts?: (partial: string, writers?: string[]) => Promise<string[]>;
    /** 在場的你（plans/meeting-merge.md 7.2）：這場設過才給；[]＝旁觀 */
    presence?: StoryPresent[];
    /** 點「你」的頭像：開在場的你選人頁（從下一段起） */
    onOpenPresence?: () => void;
    /** 這場是演的（plans/meeting-merge.md 7.3）：演員列最前面標「演戲中」 */
    playing?: { carryMemory: boolean };
    /** 點了某個草稿放進輸入框 */
    onReplyDraftPicked?: () => void;
}

/** 好幾個人的見面裡某位客人的情緒（char 已換上 TA 在這場的那份；沒開獨立就是私聊那份，onChange 不給＝寫回角色） */
export interface MeetingGuestEmotion {
    id: string;
    char: CharacterProfile;
    onChange?: (patch: Partial<EmotionState>) => void;
}

/** 見面頂端演員列的一位（plans/meeting-merge.md 第 6 節） */
export interface MeetingActorView {
    id: string;
    name: string;
    avatar?: string;
    /** 現在不在場（先離開了） */
    offstage: boolean;
    /** 這場的主角（掛在 TA 的線上） */
    host: boolean;
    /** 剛加進來、下一段才寫到場 */
    arriving?: boolean;
}

/** 演員列的一顆頭像：點＝離開／回來、長按（半秒）＝名片 */
const MeetingActorChip: React.FC<{ actor: MeetingActorView; light: boolean; onTap: () => void; onHold: () => void }> = ({ actor, light, onTap, onHold }) => {
    const timer = useRef<number | null>(null);
    const held = useRef(false);
    const clear = () => { if (timer.current !== null) { window.clearTimeout(timer.current); timer.current = null; } };
    useEffect(() => clear, []);
    return (
        <button type="button" data-meeting-actor={actor.id} data-offstage={actor.offstage ? true : undefined}
            aria-label={`${actor.name}${actor.offstage ? '（先離開了，點了請回來）' : '（點了請 TA 先離開，長按看名片）'}`}
            onContextMenu={e => e.preventDefault()}
            onPointerDown={e => { e.stopPropagation(); held.current = false; clear(); timer.current = window.setTimeout(() => { held.current = true; timer.current = null; onHold(); }, 500); }}
            onPointerUp={e => { e.stopPropagation(); clear(); }}
            onPointerLeave={clear}
            onPointerCancel={clear}
            onClick={e => { e.stopPropagation(); if (held.current) { held.current = false; return; } onTap(); }}
            className="date-actor shrink-0 w-11 flex flex-col items-center gap-0.5 select-none touch-manipulation">
            <span className={`relative block w-9 h-9 rounded-full overflow-hidden ring-2 shadow-md transition ${actor.offstage ? 'opacity-40 grayscale' : ''} ${actor.host ? (light ? 'ring-violet-400/80' : 'ring-violet-300/70') : (light ? 'ring-white/90' : 'ring-white/40')}`}>
                {actor.avatar
                    ? <TokenImg value={actor.avatar} alt="" className="w-full h-full object-cover" draggable={false} />
                    : <span className={`w-full h-full flex items-center justify-center text-xs font-bold ${light ? 'bg-stone-200 text-stone-500' : 'bg-white/15 text-white/80'}`}>{actor.name.slice(0, 1)}</span>}
            </span>
            {actor.arriving && !actor.offstage && <span aria-hidden="true" className="absolute mt-0 ml-8 w-2.5 h-2.5 rounded-full bg-emerald-400 ring-2 ring-black/40" />}
            <span className={`max-w-full truncate text-[9px] leading-tight ${actor.offstage ? 'line-through opacity-60' : ''} ${light ? 'text-stone-600' : 'text-white/80'}`}>{actor.name}</span>
        </button>
    );
};

// Long replies can expand into many DOM lines. Keeping a smaller reading window
// materially reduces iOS WebKit content-process crashes while older entries
// remain available through the existing "加載更早" button.
const NOVEL_MESSAGE_WINDOW_SIZE = 40;
/** 鋪滿已加載部分後，每次回庫多取多少條見面消息。 */
const NOVEL_HISTORY_FETCH_STEP = 220;
const NOVEL_MESSAGE_LOAD_STEP = 40;

type DateSpeechResult = { url: string; spokenText: string };
type DateVoiceFavoriteTarget = {
    /** 那一句在畫面上的 key（重新生成完要在那個播放鍵上轉圈、播放） */
    lineKey: string;
    sourceKey: string;
    originalText: string;
    sourceTimestamp: number;
    voiceTags: string[];
    /** 好幾個人的見面：念這句的人（不是主角時才有） */
    speakerId?: string;
};

/** 語音快取鍵：同一句台詞換了語氣標籤、換了人念，合成出來的就不是同一段 */
const voiceCacheKey = (text: string, tags: string[], speakerId?: string) => `${speakerId ? `${speakerId}#` : ''}${tags.join(',')}|${text}`;

const ReadingAvatar: React.FC<{ src?: string; name: string; light: boolean }> = ({ src, name, light }) => {
    const [imageFailed, setImageFailed] = useState(false);
    useEffect(() => setImageFailed(false), [src]);

    // TokenImg 會把 blobref 令牌解析成可用 url，這裡只判「有沒有頭像」和「加載失敗沒」
    const canShowImage = !!src && !imageFailed;
    return (
        <div
            className={`mt-1 h-9 w-9 shrink-0 overflow-hidden rounded-full ring-1 shadow-sm ${
                light ? 'bg-stone-200 text-stone-500 ring-stone-300/70' : 'bg-white/10 text-white/70 ring-white/15'
            }`}
            aria-hidden="true"
        >
            {canShowImage ? (
                <TokenImg
                    value={src}
                    alt=""
                    className="h-full w-full object-cover"
                    loading="lazy"
                    decoding="async"
                    referrerPolicy="no-referrer"
                    onError={() => setImageFailed(true)}
                />
            ) : (
                <span className="flex h-full w-full items-center justify-center text-xs font-bold">
                    {(name || '·').trim().slice(0, 1) || '·'}
                </span>
            )}
        </div>
    );
};

const DateSession: React.FC<DateSessionProps> = ({
    onLoadMoreHistory,
    historyLoadLimit = 0,
    historyReachedEnd = true,
    char,
    userProfile,
    messages,
    sessionStoryId,
    awaitingFirstTurn: awaitingFirstTurnProp = false,
    peekStatus,
    onSendMessage,
    onReroll,
    presetName,
    onExit,
    onEditMessage,
    onDeleteMessage,
    onDeleteMessages,
    onCollectToBond,
    presetRegex,
    onFinishStory,
    emotion,
    emotionTimeAt,
    onEmotionChange,
    guestEmotions,
    suppressAutoSaveRef,
    onCaptureMoment,
    capturingMoment,
    onOpenMoment,
    onQuickLeave,
    externalTyping,
    timeJumps,
    clockTz,
    reader,
    onAddPeople,
    onAcceptJoin,
    onDismissJoin,
    onUndoCastChange,
    onOpenStoryTheater,
    actors,
    castChars,
    onToggleActor,
    onActorCard,
    continueRequest = 0,
    backOverride,
    onRequestReplyDrafts,
    onReplyDraftPicked,
    presence,
    onOpenPresence,
    playing,
}) => {
    const isReader = !!reader;
    const { addToast, registerBackHandler, apiConfig, updateCharacter, apiPresets } = useOS();

    // 背景字段存的是原始值（令牌 / data: / 外鏈），渲染這一刻才解析成能喂 CSS 的 url
    const bgImageUrl = useBlobRefUrl(char.dateBackground || '');
    const light = !!char.dateLightReading;
    const appearance = char.dateAppearance;
    const backdrop = resolveDateBackdrop(appearance, light);
    // 字級／字色在前、用戶自訂 CSS 在後，用戶寫的能蓋過去
    const appearanceCss = useMemo(
        () => [buildDateAppearanceCss(appearance, light), scopeDateCss(appearance?.customCss)].filter(Boolean).join('\n'),
        [appearance, light],
    );
    const decorationDarkCard = light && appearance?.decorationDarkCard === true;
    /** 右側跳轉鈕；一直顯示時閱讀區右邊多留位置，按鈕才不會壓到字（寫 inline style：Tailwind 執行期晚一步補新 class，掛上後才變窄會整頁重排、跟著最新的位置跑掉） */
    const scrollNavMode = resolveScrollNavMode(appearance);
    const [showEmotion, setShowEmotion] = useState(false);
    /** 情緒面板在看誰：null＝主角 */
    const [emotionWho, setEmotionWho] = useState<string | null>(null);
    const emotionChar = emotion ? { ...char, ...emotion } : char;
    const emotionNow = liveBuffs(emotionChar.activeBuffs, emotionTimeAt?.(Date.now()));
    // 好幾個人：其他在場、有開情緒的人也看得到（時鐘照這場）
    const guestEmotionOn = (guestEmotions || []).filter(g => g.char.emotionConfig?.enabled);
    const guestEmotionNow = guestEmotionOn.map(g => ({ g, buffs: liveBuffs(g.char.activeBuffs, emotionTimeAt?.(Date.now())) }));
    const hostEmotionShown = !!char.emotionConfig?.enabled && emotionNow.length > 0;
    const firstGuestEmotion = guestEmotionNow.find(x => x.buffs.length > 0);
    const emotionGuest = emotionWho ? guestEmotionOn.find(g => g.id === emotionWho) : undefined;

    // Interaction State
    // 沒送出的字按角色記在記憶體裡：中途去私聊再回來，打到一半的還在
    const [input, setInputState] = useState(() => dateDrafts.get(char.id));
    const setInput = (text: string) => { setInputState(text); dateDrafts.set(char.id, text); };
    // 輸入框跟著字數長高：先歸零量 scrollHeight，再設回去；上限交給 max-h-36，超過就在框裡捲
    const inputRef = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
        const el = inputRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
    }, [input]);
    const [localTyping, setIsTyping] = useState(false); // Waiting for API
    const isTyping = localTyping || !!externalTyping;
    const [showQuickChat, setShowQuickChat] = useState(false);
    const [showExitModal, setShowExitModal] = useState(false);
    // API 失敗時本地記住本輪輸入，不依賴父組件的 DB 刷新是否已經完成；用戶可直接點重試。
    const [pendingRetryText, setPendingRetryText] = useState('');
    // 「幫我回覆」的草稿條：換一批時舊的先留著，晚回來的那批（已經收起或又按了一次）不認
    const [replyDrafts, setReplyDrafts] = useState<{ loading: boolean; drafts: string[]; error?: string } | null>(null);
    const replyDraftReqRef = useRef(0);
    const closeReplyDrafts = () => { replyDraftReqRef.current++; setReplyDrafts(null); };
    const requestReplyDrafts = async () => {
        if (!onRequestReplyDrafts || isTyping) return;
        const req = ++replyDraftReqRef.current;
        setReplyDrafts(prev => ({ loading: true, drafts: prev?.drafts || [] }));
        try {
            const drafts = await onRequestReplyDrafts(input.trim(), activeWriterKeys);
            if (req !== replyDraftReqRef.current) return;
            setReplyDrafts(drafts.length
                ? { loading: false, drafts }
                : { loading: false, drafts: [], error: '沒想出來，再試一次' });
        } catch (e: any) {
            if (req !== replyDraftReqRef.current) return;
            setReplyDrafts({ loading: false, drafts: [], error: e?.message || '沒想出來，再試一次' });
        }
    };
    const pickReplyDraft = (draft: string) => {
        setInput(draft);
        closeReplyDrafts();
        onReplyDraftPicked?.();
        // 游標放到最後，直接接著改
        requestAnimationFrame(() => {
            const el = inputRef.current;
            if (!el) return;
            el.focus();
            el.setSelectionRange(draft.length, draft.length);
        });
    };
    const [sarTruthMessageIds, setSarTruthMessageIds] = useState<Set<number>>(new Set());

    useEffect(() => {
        if (!getPendingReplyText(messages)) setPendingRetryText('');
    }, [messages]);

    // Settings Overlay State (Internal)
    const [showSettings, setShowSettings] = useState(false);
    // 時間頁（plans/time-jump.md）：選單「見面設定」下面那顆
    const [showTime, setShowTime] = useState(false);
    // 換模型：上面選這一場用哪組（utils/dateStoryApi.ts），下面是私聊的對話模型（char.chatApi）；API 掛了或想換不用先存檔退出
    const [showApiPanel, setShowApiPanel] = useState(false);

    // 頂欄摺疊菜單：常駐只留「輸入」+「菜單」兩鈕，低頻操作全收進來
    const [showMenu, setShowMenu] = useState(false);

    // Edit Msg Logic
    const [modalType, setModalType] = useState<'none' | 'options'>('none');
    const [selectedMessage, setSelectedMessage] = useState<Message | null>(null);
    const [isBatchSelectMode, setIsBatchSelectMode] = useState(false);
    const [selectedMsgIds, setSelectedMsgIds] = useState<Set<number>>(new Set());
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const touchStartRef = useRef<{x: number, y: number} | null>(null);
    const novelScrollRef = useRef<HTMLDivElement>(null);

    // Voice TTS
    const [showVoiceLangPicker, setShowVoiceLangPicker] = useState(false);
    const voiceCacheRef = useRef<Record<string, DateSpeechResult>>({});
    const [novelVoiceLoading, setNovelVoiceLoading] = useState<Set<string>>(new Set());
    const [novelPlayingId, setNovelPlayingId] = useState<string | null>(null);
    const [novelVisibleCount, setNovelVisibleCount] = useState(NOVEL_MESSAGE_WINDOW_SIZE);
    const dateAudioRef = useRef<HTMLAudioElement | null>(null);
    const voiceEnabled = !!char.dateVoiceEnabled;
    const voiceLang = char.dateVoiceLang || '';
    // 沒另外指定語種時跟著聊天語言：台詞本來就是說話語言寫的，直接念，不用再翻（plans/chat-language.md 第 4 批）
    const followLang = !voiceLang ? resolveChatLanguage(char.chatLanguage).speak : undefined;
    // 好幾個人的見面（plans/meeting-merge.md 第 5 節）：台詞的 `[@名字]`、觀測卡的「對象」照名單認人；認不出來＝主角
    const castPerson = (name?: string): CharacterProfile | null =>
        name && castChars && castChars.length > 1 ? matchPerson(name, castChars) : null;
    /** 這一句誰念：說話的人的聲音（主角以外的人語種照自己的聊天語言，另外指定了語種就大家都照它） */
    const voiceOf = (speakerId?: string): CharacterProfile => (speakerId && speakerId !== char.id && castChars?.find(c => c.id === speakerId)) || char;
    const [voiceFavoriteTarget, setVoiceFavoriteTarget] = useState<DateVoiceFavoriteTarget | null>(null);
    const [voiceFavoriteSaved, setVoiceFavoriteSaved] = useState(false);
    const [voiceFavoriteBusy, setVoiceFavoriteBusy] = useState(false);
    const voiceFavoriteLongPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const voiceFavoriteLongPressTriggered = useRef(false);
    // 播不出來時已經自動重新生成過的句子（語音快取鍵）：同一句只自動重做一次，再壞就請用戶長按「重新生成語音」
    const voiceRetriedRef = useRef<Set<string>>(new Set());
    // 上一次合成失敗的原因，提示時帶上（以前只說「請稍後重試」，看不出是 Key、額度還是網路）
    const lastTtsErrorRef = useRef('');

    // 語氣標籤在翻譯之後才按服務商放回去（utils/dateVoiceTags.ts），翻譯模型看不到也改不壞它們
    // fresh：跳過共享 TTS 快取一定重新合成（「重新生成語音」、播放失敗自動重做）
    const translateAndSpeak = async (text: string, tags: string[], fresh = false, speakerId?: string): Promise<DateSpeechResult | null> => {
        lastTtsErrorRef.current = '';
        const speaker = voiceOf(speakerId);
        if (!canSynthesizeSpeech(speaker, apiConfig)) { lastTtsErrorRef.current = speaker.id === char.id ? '這個角色還沒配好語音' : `${speaker.name}還沒配好語音`; return null; }
        const langCode = voiceLang || ttsLangCode(speaker.id === char.id ? followLang : resolveChatLanguage(speaker.chatLanguage).speak);
        try {
            let ttsText = cleanTextForTtsProvider(text, apiConfig);
            if (!ttsText || ttsText.length < 2) return null;
            if (voiceLang) {
                const langLabel = voiceLanguagePromptLabel(voiceLang);
                try {
                    const transRes = await fetch(`${apiConfig.baseUrl}/chat/completions`, withApiCallMeta({
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiConfig.apiKey}` },
                        body: JSON.stringify({
                            model: apiConfig.model,
                            messages: [{ role: 'system', content: `Translate the following text to ${langLabel}. Output ONLY the translation, nothing else.` }, { role: 'user', content: ttsText }],
                            temperature: 0.3,
                        }),
                    }, { charId: speaker.id, charName: speaker.name, purpose: '見面台詞翻譯' }));
                    const transData = await transRes.json();
                    const translated = transData?.choices?.[0]?.message?.content?.trim();
                    if (translated) ttsText = translated;
                } catch { /* use original */ }
            }
            const voiced = applyDateVoiceTags(ttsText, tags, apiConfig);
            const url = await synthesizeSpeech(voiced.text, speaker, apiConfig, {
                languageBoost: langCode || undefined,
                groupId: apiConfig.minimaxGroupId || undefined,
                emotion: voiced.emotion,
                fresh,
            });
            return {
                url,
                spokenText: stripTtsMarkupForDisplay(ttsText, apiConfig),
            };
        } catch (err: any) {
            console.warn('Date TTS failed:', err?.message);
            lastTtsErrorRef.current = err?.message || '';
            return null;
        }
    };

    const prepareDateAudio = () => {
        if (!dateAudioRef.current) dateAudioRef.current = new Audio();
        return dateAudioRef.current;
    };

    const ttsFailToast = () => {
        const reason = lastTtsErrorRef.current;
        addToast(reason ? `語音合成失敗：${reason}` : '語音合成失敗，請稍後重試', 'error');
    };

    // 播放失敗（這句生成時出了問題、舊鏈接過期）就跳過快取重新合成一次、合完直接播；
    // 同一句只自動做一次，再失敗才請用戶長按播放鍵「重新生成語音」。瀏覽器擋播放不算壞，不重做。
    const playAudio = (url: string, lineKey: string, line?: { text: string; tags: string[]; speakerId?: string }) => {
        void playVoiceAudio(prepareDateAudio(), url, {
            onPlaying: () => setNovelPlayingId(lineKey),
            onStopped: () => setNovelPlayingId(prev => (prev === lineKey ? null : prev)),
            onError: error => {
                const key = line ? voiceCacheKey(line.text, line.tags, line.speakerId) : '';
                if (line && shouldRegenerateAfterPlaybackError(error) && !voiceRetriedRef.current.has(key)) {
                    voiceRetriedRef.current.add(key);
                    addToast('這句語音播不出來，正在重新生成…', 'info');
                    void regenerateDateLine(lineKey, line.text, line.tags, line.speakerId);
                    return;
                }
                addToast(voicePlaybackErrorMessage(error, '播放鍵', '長按播放鍵選「重新生成語音」'), 'info');
            },
        });
    };

    /** 跳過快取重新合成這一句、合完直接播（長按「重新生成語音」、播放失敗自動重做都走這裡） */
    const regenerateDateLine = async (lineKey: string, dialogueText: string, tags: string[], speakerId?: string) => {
        if (novelVoiceLoading.has(lineKey)) return;
        const key = voiceCacheKey(dialogueText, tags, speakerId);
        const old = voiceCacheRef.current[key];
        delete voiceCacheRef.current[key];
        if (old?.url.startsWith('blob:')) { try { URL.revokeObjectURL(old.url); } catch { /* ignore */ } }
        setNovelVoiceLoading(prev => new Set(prev).add(lineKey));
        const speech = await translateAndSpeak(dialogueText, tags, true, speakerId);
        setNovelVoiceLoading(prev => { const n = new Set(prev); n.delete(lineKey); return n; });
        if (!speech) { ttsFailToast(); return; }
        voiceCacheRef.current[key] = speech;
        playAudio(speech.url, lineKey, { text: dialogueText, tags, speakerId });
    };

    // 逐句播放：同一句（連同語氣標籤）合成過就走快取，也會命中 ttsCache 的持久快取
    const handleNovelLinePlay = async (lineKey: string, dialogueText: string, tags: string[], speakerId?: string) => {
        const audio = prepareDateAudio();
        if (novelPlayingId === lineKey) {
            stopVoiceAudio(audio);
            setNovelPlayingId(null);
            return;
        }
        const line = { text: dialogueText, tags, speakerId };
        const key = voiceCacheKey(dialogueText, tags, speakerId);
        const cached = voiceCacheRef.current[key];
        if (cached) { playAudio(cached.url, lineKey, line); return; }
        // 點下去的當下先解鎖播放（iOS 等合成完才 play() 會被擋）
        primeVoiceAudio(audio);
        setNovelVoiceLoading(prev => new Set(prev).add(lineKey));
        const speech = await translateAndSpeak(dialogueText, tags, false, speakerId);
        setNovelVoiceLoading(prev => { const n = new Set(prev); n.delete(lineKey); return n; });
        if (!speech) { ttsFailToast(); return; }
        voiceCacheRef.current[key] = speech;
        playAudio(speech.url, lineKey, line);
    };

    const openDateVoiceFavorite = async (target: DateVoiceFavoriteTarget | null) => {
        if (!target) return;
        setVoiceFavoriteTarget(target);
        setVoiceFavoriteBusy(false);
        setVoiceFavoriteSaved(!!await getVoiceFavorite('date', target.sourceKey).catch(() => null));
    };

    const startDateVoiceLongPress = (event: React.TouchEvent, target: DateVoiceFavoriteTarget | null) => {
        event.stopPropagation();
        if (!target) return;
        voiceFavoriteLongPressTriggered.current = false;
        if (voiceFavoriteLongPressTimer.current) clearTimeout(voiceFavoriteLongPressTimer.current);
        voiceFavoriteLongPressTimer.current = setTimeout(() => {
            voiceFavoriteLongPressTriggered.current = true;
            void openDateVoiceFavorite(target);
        }, 450);
    };

    const endDateVoiceLongPress = (event: React.SyntheticEvent) => {
        event.stopPropagation();
        if (voiceFavoriteLongPressTimer.current) clearTimeout(voiceFavoriteLongPressTimer.current);
        voiceFavoriteLongPressTimer.current = null;
    };

    const toggleDateVoiceFavorite = async () => {
        const target = voiceFavoriteTarget;
        if (!target || voiceFavoriteBusy) return;
        setVoiceFavoriteBusy(true);
        try {
            if (voiceFavoriteSaved) {
                await removeVoiceFavorite('date', target.sourceKey);
                setVoiceFavoriteSaved(false);
                addToast('已取消收藏語音', 'info');
                return;
            }
            const key = voiceCacheKey(target.originalText, target.voiceTags, target.speakerId);
            let speech: DateSpeechResult | undefined = voiceCacheRef.current[key];
            const speaker = voiceOf(target.speakerId);
            if (!speech) {
                speech = await translateAndSpeak(target.originalText, target.voiceTags, false, target.speakerId) || undefined;
                if (speech) voiceCacheRef.current[key] = speech;
            }
            if (!speech) throw new Error(lastTtsErrorRef.current ? `語音合成失敗：${lastTtsErrorRef.current}` : '語音合成失敗，請稍後重試');
            const blob = await fetchBlobForShare(speech.url, 'audio/mpeg');
            await saveVoiceFavorite({
                source: 'date',
                sourceKey: target.sourceKey,
                charId: speaker.id,
                charName: speaker.name,
                sourceTimestamp: target.sourceTimestamp,
                originalText: target.originalText,
                spokenText: speech.spokenText !== target.originalText ? speech.spokenText : undefined,
                language: voiceLang || undefined,
                blob,
            });
            setVoiceFavoriteSaved(true);
            addToast('已收藏見面語音', 'success');
        } catch (error: any) {
            addToast(error?.message || '收藏失敗，請檢查瀏覽器存儲空間', 'error');
        } finally {
            setVoiceFavoriteBusy(false);
        }
    };

    // Back Handler
    useEffect(() => {
        const unregister = registerBackHandler(() => {
            if (backOverride?.()) return true;
            if (replyDrafts) {
                closeReplyDrafts();
                return true;
            }
            if (voiceFavoriteTarget) {
                if (!voiceFavoriteBusy) setVoiceFavoriteTarget(null);
                return true;
            }
            if (showTime) {
                setShowTime(false);
                return true;
            }
            if (showSettings) {
                setShowSettings(false);
                return true;
            }
            if (showApiPanel) {
                setShowApiPanel(false);
                return true;
            }
            if (showQuickChat) {
                setShowQuickChat(false);
                return true;
            }
            if (showMenu) {
                setShowMenu(false);
                setShowVoiceLangPicker(false);
                return true;
            }
            if (showExitModal) {
                setShowExitModal(false);
                return true;
            }
            if (reader) {
                reader.onClose();
                return true;
            }
            setShowExitModal(true);
            return true;
        });
        return unregister;
    }, [backOverride, replyDrafts, reader, voiceFavoriteTarget, voiceFavoriteBusy, showTime, showSettings, showApiPanel, showQuickChat, showMenu, showExitModal, registerBackHandler]);

    // Show only the current session: from the LAST message with `isOpening: true` onwards（utils/dateEntry.ts）。
    // 閱讀頁整場都讀；那則開場是別場的（直接見面還沒開口）就只列這場的
    const sessionMessages = React.useMemo(
        () => currentSessionMessages(messages, { storyId: sessionStoryId, reader: isReader }),
        [messages, isReader, sessionStoryId],
    );
    // 「幫我回覆」的草稿是照當時那一段想的：這場的訊息變了（重新生成、改、刪、又寫了一則）就收起來，免得舊草稿又跳回來
    const replyDraftsBasis = React.useMemo(
        () => `${sessionMessages.length}:${sessionMessages[sessionMessages.length - 1]?.id ?? ''}:${sessionMessages.reduce((n, m) => n + (typeof m.content === 'string' ? m.content.length : 0), 0)}`,
        [sessionMessages],
    );
    const replyDraftsBasisRef = useRef(replyDraftsBasis);
    useEffect(() => {
        if (replyDraftsBasisRef.current === replyDraftsBasis) return;
        replyDraftsBasisRef.current = replyDraftsBasis;
        closeReplyDrafts();
    }, [replyDraftsBasis]);
    // 直接見面、還沒有任何一則：留空送出＝「繼續」，讓 TA 先開口
    const awaitingFirstTurn = awaitingFirstTurnProp && !isReader && sessionMessages.length === 0;
    // 在場的你（plans/meeting-merge.md 7.2）：旁觀＝[]；兩位以上時送出前選「這段是誰」，沒點過照上一段你寫的那幾位
    const spectating = !!presence && presence.length === 0;
    const [writerPick, setWriterPick] = useState<string[] | null>(null);
    const activeWriterKeys = React.useMemo(
        () => (presence && presence.length >= 2 ? meetingWriters(presence, writerPick ?? meetingDefaultWriterKeys(presence, sessionMessages)).map(p => p.key) : undefined),
        [presence, writerPick, sessionMessages],
    );
    // 頂端那排：好幾個角色、或設過在場的你
    const topBarShown = (!!actors && actors.length > 1) || !!presence || !!playing;
    const toggleWriter = (key: string) => {
        if (!activeWriterKeys) return;
        setWriterPick(activeWriterKeys.includes(key) ? activeWriterKeys.filter(k => k !== key) : [...activeWriterKeys, key]);
    };

    // 正則的 depth 從最後一則往回數，最後一則是 0
    const depthById = React.useMemo(
        () => new Map(sessionMessages.map((m, i) => [m.id, sessionMessages.length - 1 - i])),
        [sessionMessages],
    );
    const displayEnv = { charName: char.name, userName: userProfile.name, vars: {}, globalVars: {}, affinity: affinityMacroValues(char) };
    // 觀測協議（utils/dateObserve.ts）：只在內建規則下顯示卡片；不管開不開，正文裡的觀測塊都先剝掉
    const observeActive = isObserveActive(char, !!presetName);
    // 好幾個人的見面：每位在場角色各一塊（「對象｜名字」），一塊一張卡、卡上寫是誰
    const splitObserve = (text: string) => {
        const { observations, rest } = extractObservations(text || '', { lenient: observeActive, custom: char.dateObserve?.custom });
        return { observation: observations, rest };
    };
    const observeCard = (observations: DateObservation[] | null | undefined) => {
        const list = observeActive ? (observations || []).filter(hasObservation) : [];
        if (!list.length) return null;
        return <>{list.map((observation, i) => (
            <div key={i} className="date-observe-card mb-3" data-observe-who={observation.who ? (castPerson(observation.who)?.id || observation.who) : undefined}>
                <ObserveHUD observation={observation} variant="card" charName={observation.who ? (castPerson(observation.who)?.name || observation.who) : char.name} config={char.dateObserve} />
            </div>
        ))}</>;
    };
    const presetDisplay = (text: string, placement: number, msgId: number): string => (presetRegex?.length
        ? applyRegexScripts(text, presetRegex, { placement, stage: 'display', depth: depthById.get(msgId), env: displayEnv })
        : text);

    // 每則訊息的顯示結果算一次就記住（utils/dateDisplayCache.ts）：重畫時不再整串重跑正則、
    // 也不會因為 {{random}} 之類的巨集每次結果不同，把裝飾卡片的 iframe 拆掉重建
    const depthMatters = useMemo(() => regexUsesDepth(presetRegex), [presetRegex]);
    const observeCustomKey = JSON.stringify(char.dateObserve?.custom ?? null);
    const displayCache = useMemo(
        () => createDisplayCache(),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [presetRegex, observeActive, observeCustomKey, char.name, userProfile.name],
    );
    // 看深度的正則：照「這個深度下哪幾條會跑」分桶，不照深度本身（新的一則進來，大多數訊息不用重算）
    const depthKey = (msgId: number) => (depthMatters ? regexDepthBucket(presetRegex, depthById.get(msgId)) : '');
    const userDisplayText = (msg: Message, shown: string): string => displayCache.get(
        `u|${msg.id}|${depthKey(msg.id)}|${shown}`,
        () => cleanUserTextForDisplay(presetRegex ? cleanDisplayText(presetDisplay(shown, REGEX_PLACEMENT.userInput, msg.id)) : shown),
    );
    // 這則的亂數種子（metadata.dateDisplaySeed）帶進去：{{random}} 跟生成中、存檔時的結果一樣（plans/date-performance.md 第 6 節）
    const aiDisplay = (msg: Message, source: string) => displayCache.get(`a|${msg.id}|${depthKey(msg.id)}|${source}`, () => {
        const { observation, rest: shown } = splitObserve(source);
        const seed = displaySeedOf(msg.metadata);
        const parts = aiDisplayParts(shown || '', {
            regex: presetRegex,
            env: seed === undefined ? displayEnv : { ...displayEnv, randomSeed: seed },
            depth: depthById.get(msg.id),
        });
        return { observation, parts };
    });

    // 生成中的那一則（utils/dateLive.ts）：列表裡已經有同一個種子的那則（正式的換上了）就不再畫。
    // 這裡只看有沒有（種子），字交給 DateLiveSlot 自己訂閱、自己畫：字長的時候整個見面畫面不跟著重畫
    const liveSeed = useDateLiveSeed(char.id, 'reply');
    const landedSeeds = useMemo(
        () => new Set(sessionMessages.map(m => displaySeedOf(m.metadata)).filter((seed): seed is number => seed !== undefined)),
        [sessionMessages],
    );
    const hasLiveReply = !isReader && liveSeed !== null && !landedSeeds.has(liveSeed);
    const isLanded = React.useCallback((seed: number) => landedSeeds.has(seed), [landedSeeds]);

    const visibleSessionMessages = React.useMemo(() => {
        // 閱讀頁從頭往下讀，往下一批一批開；見面中從最後往前開
        return isReader ? sessionMessages.slice(0, novelVisibleCount) : sessionMessages.slice(-novelVisibleCount);
    }, [sessionMessages, novelVisibleCount, isReader]);
    const hiddenNovelMessageCount = Math.max(0, sessionMessages.length - visibleSessionMessages.length);
    // 每則是這段見面記錄的第幾則（標籤列的 #）
    const messageOrdinal = React.useMemo(() => new Map(sessionMessages.map((m, i) => [m.id, i] as const)), [sessionMessages]);

    useEffect(() => {
        setNovelVisibleCount(NOVEL_MESSAGE_WINDOW_SIZE);
    }, [char.id]);

    // 跟著最新的字捲（components/date/useStickToBottom.ts）：照使用者自己捲到哪決定跟不跟，
    // 往上翻著在看的時候不會被拉回底部；跟著的時候內容一長高（字、卡片、圖片）就捲到底
    const novelContentRef = useRef<HTMLDivElement>(null);
    const stick = useStickToBottom(novelScrollRef, novelContentRef, !isReader);

    // 多了一則：自己剛送出的、或本來就跟著底部，捲到底；往上翻著在看的不拉回去
    useEffect(() => {
        if (isReader) return;
        const last = visibleSessionMessages[visibleSessionMessages.length - 1];
        if (last?.role !== 'user' && !stick.followingRef.current) return;
        stick.jumpToLatest();
        // 新掛上的元件（沖洗中的相片、照片）樣式由 Tailwind 執行期稍後才補上，高度那時才撐開：過一下再捲一次
        const late = window.setTimeout(() => { if (stick.followingRef.current) stick.toBottom(); }, 180);
        return () => window.clearTimeout(late);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [visibleSessionMessages.length, capturingMoment]);

    // 閱讀頁跳到某一則：先把窗開到它，再捲過去、亮一下
    const focusId = reader?.focusMessageId ?? null;
    const [flashId, setFlashId] = useState<number | null>(null);
    useEffect(() => {
        if (!isReader || focusId === null) return;
        const index = sessionMessages.findIndex(m => m.id === focusId);
        if (index < 0) return;
        setNovelVisibleCount(count => Math.max(count, index + 10));
        setFlashId(focusId);
        const scroll = window.setTimeout(() => {
            novelScrollRef.current?.querySelector(`[data-date-msg-id="${focusId}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }, 250);
        const clear = window.setTimeout(() => setFlashId(null), 3200);
        return () => { window.clearTimeout(scroll); window.clearTimeout(clear); };
        // 只在要跳的那則換了時跑
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isReader, focusId]);

    const closeMenu = () => { setShowMenu(false); setShowVoiceLangPicker(false); };

    const submitTurn = async (kind?: 'continue') => {
        if (isTyping) return;
        const inputText = input.trim();
        // 本地失敗輸入優先，DB 時間線兜底。這樣即使父組件刷新尚未落到這一幀，重試鍵也不會失效。
        const retryText = pendingRetryText || getPendingReplyText(messages);
        if (kind !== 'continue' && !inputText && !retryText) return;
        closeReplyDrafts();
        const text = kind === 'continue' ? MEETING_CONTINUE_DISPLAY_TEXT : (inputText || retryText);
        if (kind !== 'continue' && inputText) {
            setInput('');
        }
        setIsTyping(true);

        try {
            await onSendMessage(text, kind, kind === 'continue' ? undefined : activeWriterKeys);
            setPendingRetryText('');
            // 下一段的預設照這段記下的
            setWriterPick(null);
        } catch (e: any) {
            // onSendMessage 內部含 API 調用 + 回覆後處理, 拋錯不一定是網絡。用中性文案, 不誤導成"連接中斷"。
            setPendingRetryText(text);
            addToast(`出錯了：${e?.message || '未知錯誤'}`, 'error');
        } finally {
            setIsTyping(false);
        }
    };

    const handleSend = () => { void submitTurn(); };
    const handleContinue = () => { void submitTurn('continue'); };
    // 加人頁按了「接著寫 TA 到場」：照「繼續」跑一輪（只認變了的那次，回來重掛不重跑）
    const continueSeen = useRef(continueRequest);
    useEffect(() => {
        if (continueRequest === continueSeen.current) return;
        continueSeen.current = continueRequest;
        if (!isReader) handleContinue();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [continueRequest]);

    const [showRerollSheet, setShowRerollSheet] = useState(false);
    const handleRerollClick = async (note?: string) => {
        if (isTyping) return;
        setShowRerollSheet(false);
        setIsTyping(true);
        try {
            await onReroll(note);
        } catch(e: any) {
            // 父級 handleReroll 只拋不提示；這裡不給反饋的話，點了「重新生成」沒動靜用戶會以為沒點上
            addToast(`重新生成失敗: ${e?.message || '未知錯誤'}`, 'error');
        } finally {
            setIsTyping(false);
        }
    };

    const buildCurrentState = (): DateState => ({
        timestamp: Date.now(),
        peekStatus,
    });

    const handleExitClick = () => {
        onExit(buildCurrentState());
    };

    // Auto-save: persist date state so refresh/close doesn't lose progress
    const stateRef = useRef<() => DateState>(buildCurrentState);
    stateRef.current = buildCurrentState;
    const charRef = useRef(char);
    charRef.current = char;

    useEffect(() => {
        // 閱讀頁不是一場進行中的見面：不存檔、不碰「繼續上次」的哨兵
        if (reader) return;
        // Direct DB save — works during beforeunload when React state updates are useless
        // fresh：卸載時手上那份角色可能比資料庫舊（離開那一下 DateApp 才剛寫了別的欄位，例如私聊接上見面的時間），
        // 讀出原角色卡只補存檔，不整張蓋回去（2026-12-23）
        const saveStateToDB = (fresh = false) => {
            if (suppressAutoSaveRef?.current) return;
            try {
                const state = stateRef.current();
                const view = charRef.current;
                const line = lineOf(view);
                if (isPrimaryLine(line) && fresh) {
                    void DB.getCharacter(view.id).then(raw => {
                        if (raw) return DB.saveCharacter({ ...raw, savedDateState: state });
                    });
                } else if (isPrimaryLine(line)) {
                    DB.saveCharacter({ ...view, savedDateState: state });
                } else {
                    // 關係線：char 是那條線的視圖，不能整張存回去；讀出原角色卡，把存檔寫進那條線
                    void DB.getCharacter(view.id).then(raw => {
                        if (raw) return DB.saveCharacter({ ...raw, ...linePatchForChar(raw, line, { savedDateState: state }) });
                    });
                }
            } catch (e) { /* best-effort */ }
        };

        // beforeunload: catch page refresh / tab close
        const handleBeforeUnload = () => { saveStateToDB(); };
        // visibilitychange: catch tab switch / app background (more reliable on mobile)
        const handleVisibilityChange = () => { if (document.visibilityState === 'hidden') saveStateToDB(); };
        window.addEventListener('beforeunload', handleBeforeUnload);
        document.addEventListener('visibilitychange', handleVisibilityChange);

        // Periodic auto-save every 30s
        const interval = setInterval(() => saveStateToDB(), 30000);

        // 見面「繼續上次」崩潰自愈：只要會話穩定掛載並渲染了一小段時間沒崩，
        // 就撤銷 DateApp 在恢復前武裝的哨兵——證明這份快照能安全加載。若 iOS WebKit
        // 在此之前把內容進程撐崩（進程級崩潰，不會跑下面的卸載 cleanup），哨兵留存，
        // 下次進見面即被檢出並丟棄這份有毒快照。新會話（無 initialState）無哨兵，clear 為空操作。
        const settleTimer = setTimeout(() => clearDateResumeAttempt(), 2500);

        return () => {
            window.removeEventListener('beforeunload', handleBeforeUnload);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            clearInterval(interval);
            clearTimeout(settleTimer);
            // 乾淨卸載（SPA 內導航離開會話）= 非崩潰，撤銷哨兵。
            clearDateResumeAttempt();
            // 卸載時只把進度直接落庫，絕不調用 onExit。onExit 會執行「用戶主動退出」的
            // 導航（setMode('select') + 彈「進度已保存」），而卸載在很多非用戶意圖的場景
            // 都會發生 —— 尤其 React.StrictMode (dev) 的「掛載→卸載→重掛載」探測：
            // 一進正式見面就被自己的卸載副作用導航回選擇頁，並彈兩次「進度已保存」。
            // 直接 DB 持久化與其它自動保存路徑（beforeunload / visibilitychange / 定時）一致。
            saveStateToDB(true);
        };
    }, []);

    // Message Touch Logic (Robust version for scrollable lists)
    const handleMsgTouchStart = (e: React.TouchEvent | React.MouseEvent, msg: Message) => {
        // If already in batch select mode, don't start a new long press timer
        if (isBatchSelectMode) return;
        if ('touches' in e) {
            touchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
        } else {
            touchStartRef.current = { x: e.clientX, y: e.clientY };
        }

        longPressTimer.current = setTimeout(() => {
            setSelectedMessage(msg);
            setModalType('options');
        }, 600);
    };

    const handleMsgTouchMove = (e: React.TouchEvent | React.MouseEvent) => {
        if (!longPressTimer.current || !touchStartRef.current) return;

        let clientX, clientY;
        if ('touches' in e) {
            clientX = e.touches[0].clientX;
            clientY = e.touches[0].clientY;
        } else {
            clientX = e.clientX;
            clientY = e.clientY;
        }

        const dx = Math.abs(clientX - touchStartRef.current.x);
        const dy = Math.abs(clientY - touchStartRef.current.y);

        // If moved more than 10px, assume scrolling and cancel long press
        if (dx > 10 || dy > 10) {
            if (longPressTimer.current) clearTimeout(longPressTimer.current);
            longPressTimer.current = null;
        }
    };

    const handleMsgTouchEnd = () => {
        if (longPressTimer.current) clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
    };

    const toggleSelectedMsg = (id: number) => {
        setSelectedMsgIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const exitBatchMode = () => {
        setIsBatchSelectMode(false);
        setSelectedMsgIds(new Set());
    };

    const handleBatchDelete = async () => {
        if (selectedMsgIds.size === 0) return;
        await onDeleteMessages(Array.from(selectedMsgIds));
        exitBatchMode();
    };

    // Determine if we can reroll (last message is assistant)
    const canReroll = messages.length > 0 && messages[messages.length - 1].role === 'assistant';

    const menuButton = 'h-9 px-3.5 rounded-full flex items-center gap-2 text-xs font-bold border shadow-lg active:scale-95 transition-all bg-black/40 backdrop-blur-md border-white/15 text-white hover:bg-white/20';

    // 訊息列表另外記住：串流每冒一段字、輸入框每打一個字，整頁都會重畫，列表沒變就不用跟著重畫
    // （2026-12-11：套了美化正則的見面聊三十則就卡到滑不動）。用到的函式走 h.current 拿最新的，
    // 列表只在下面這些會改變畫面的值變了才重算。
    const h = useRef({ toggleSelectedMsg, handleMsgTouchStart, handleMsgTouchEnd, handleMsgTouchMove, startDateVoiceLongPress, endDateVoiceLongPress, openDateVoiceFavorite, handleNovelLinePlay, onOpenMoment, onAcceptJoin, onDismissJoin, onOpenStoryTheater, onUndoCastChange });
    h.current = { toggleSelectedMsg, handleMsgTouchStart, handleMsgTouchEnd, handleMsgTouchMove, startDateVoiceLongPress, endDateVoiceLongPress, openDateVoiceFavorite, handleNovelLinePlay, onOpenMoment, onAcceptJoin, onDismissJoin, onOpenStoryTheater, onUndoCastChange };
    // 有人加進來（plans/meeting-merge.md 第 6 節）：AI 提議的小卡只在見面中給按、閱讀頁只看
    const canJoin = !isReader && !!onAcceptJoin;
    const canUndoCast = !isReader && !!onUndoCastChange;
    // 名單變化那幾條線要叫名字：照這場的演員（一對一沒有，分隔線也不會出現）
    const actorNameOf = useMemo(() => {
        const names = new Map((actors || []).map(actor => [actor.id, actor.name] as const));
        return (id: string) => names.get(id);
    }, [actors]);
    const hasOpenMoment = !!onOpenMoment;
    // 時間跳轉的分隔線（plans/time-jump.md）：AI 跳的接在那段後面，你按的照跳的那一刻放在當時最後一則後面
    const jumpsAfter = useMemo(() => {
        const map = new Map<number, TimeJumpRecord[]>();
        if (!timeJumps?.length || visibleSessionMessages.length === 0) return map;
        const ids = new Set(visibleSessionMessages.map(m => m.id));
        for (const jump of timeJumps) {
            let anchorId: number | undefined;
            if (jump.messageId !== undefined) anchorId = ids.has(jump.messageId) ? jump.messageId : undefined;
            else {
                const before = visibleSessionMessages.filter(m => typeof m.timestamp === 'number' && m.timestamp <= jump.at);
                anchorId = before.length ? before[before.length - 1].id : undefined;
            }
            if (anchorId === undefined) continue;
            map.set(anchorId, [...(map.get(anchorId) || []), jump].sort((a, b) => a.at - b.at));
        }
        return map;
    }, [timeJumps, visibleSessionMessages]);
    const jumpTz = clockTz ?? resolveCharTimeZone(char);
    const jumpTimeline = resolveCharCalendar(char);
    const chapters = reader?.chapters;
    const messageListNodes = useMemo(() => visibleSessionMessages.map((msg) => (
                <React.Fragment key={msg.id}>
                {(() => {
                    // 你改的名單（加人、點頭像）寫到了的那段：上面一條線說誰來了、誰走了
                    const arrival = msg.role === 'assistant' ? dateArrivalOf(msg) : undefined;
                    const text = arrival ? arrivalText(arrival, actorNameOf) : '';
                    if (!text) return null;
                    return (
                        <div data-date-arrival className={`date-cast-line flex items-center gap-3 pt-3 pb-1 text-[10px] tracking-wider ${light ? 'text-stone-400' : 'text-white/40'}`}>
                            <span className={`h-px flex-1 ${light ? 'bg-stone-300/70' : 'bg-white/15'}`} />
                            <span className="shrink-0 max-w-[80%] truncate">{text}</span>
                            <span className={`h-px flex-1 ${light ? 'bg-stone-300/70' : 'bg-white/15'}`} />
                        </div>
                    );
                })()}
                {chapters?.get(msg.id) && (
                    <div data-date-chapter className={`date-chapter flex items-center gap-3 pt-6 pb-2 ${light ? 'text-stone-500' : 'text-white/60'}`}>
                        <span className={`h-px flex-1 ${light ? 'bg-stone-300' : 'bg-white/20'}`} />
                        <span className="shrink-0 max-w-[75%] truncate font-serif text-sm tracking-widest">{chapters.get(msg.id)}</span>
                        <span className={`h-px flex-1 ${light ? 'bg-stone-300' : 'bg-white/20'}`} />
                    </div>
                )}
                <div
                    data-date-msg-id={msg.id}
                    className={`${flashId === msg.id ? (light ? 'bg-amber-100/70 ' : 'bg-white/10 ') : ''}date-message ${msg.role === 'user' ? 'date-message-user' : 'date-message-ai'} group relative rounded-xl transition-colors -mx-4 px-4 py-2 ${isBatchSelectMode ? 'pl-10' : ''} ${light ? 'active:bg-stone-100' : 'active:bg-white/5'}`}
                    onClick={(e) => {
                        if (!isBatchSelectMode) return;
                        e.stopPropagation();
                        h.current.toggleSelectedMsg(msg.id);
                    }}
                    onTouchStart={(e) => h.current.handleMsgTouchStart(e, msg)}
                    onTouchEnd={() => h.current.handleMsgTouchEnd()}
                    onTouchMove={(e) => h.current.handleMsgTouchMove(e)}
                    onMouseDown={(e) => h.current.handleMsgTouchStart(e, msg)}
                    onMouseUp={() => h.current.handleMsgTouchEnd()}
                    onMouseMove={(e) => h.current.handleMsgTouchMove(e)}
                    onMouseLeave={() => h.current.handleMsgTouchEnd()}
                    onContextMenu={(e) => { e.preventDefault(); if (!isBatchSelectMode) { setSelectedMessage(msg); setModalType('options'); } }}
                >
                    {isBatchSelectMode && (
                        <div className={`absolute left-0 top-1/2 -translate-y-1/2 w-5 h-5 rounded-full border-2 flex items-center justify-center ${selectedMsgIds.has(msg.id) ? 'bg-primary border-primary' : 'bg-white border-stone-300'}`}>
                            {selectedMsgIds.has(msg.id) && <span className="text-white text-[10px]">✓</span>}
                        </div>
                    )}
                    {msg.role === 'user' ? (() => {
                        const sarSurface = getSARSurface(msg);
                        const sarRevealed = sarTruthMessageIds.has(msg.id);
                        const shown = sarSurface && !sarRevealed ? sarSurface : msg.content;
                        return (
                        <div className="flex min-w-0 items-start justify-end gap-3">
                            <p
                                className={`date-line-user min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] font-serif text-[16px] text-right leading-loose tracking-wide italic pr-4 ${light ? 'text-stone-400 border-r-2 border-stone-300/50' : 'text-slate-400 border-r-2 border-slate-600/50'}`}
                            >{userDisplayText(msg, shown)} <span className="date-line-name text-[10px] uppercase font-sans not-italic ml-2 opacity-50">{meetingWriterName(msg) || userProfile.name}</span></p>
                            {char.dateReadingShowAvatars && (
                                <ReadingAvatar
                                    // userProfile 傳進來時已經按角色分身份卡解析過（resolveUserProfileForChar），
                                    // .avatar 已經是該疊的都疊好的最終結果——這裡不能再疊一次 perCharAvatars，
                                    // 否則指定了具體身份卡時會被原始整體頭像覆蓋回去。
                                    src={userProfile.avatar}
                                    name={userProfile.name}
                                    light={light}
                                />
                            )}
                        </div>
                        ); })() : msg.type === 'image' ? (
                        // 拍下這一刻的照片（utils/dateMoment.ts）：不算一輪回覆，不給重擲／語音
                        <figure className="date-photo my-2">
                            <button type="button" className="block w-full p-0 bg-transparent border-0 cursor-zoom-in" aria-label="打開這張照片" data-testid="date-moment-photo"
                                onClick={hasOpenMoment ? () => h.current.onOpenMoment?.(msg) : undefined}>
                                <TokenImg value={msg.content} alt="拍下這一刻" className={`w-full rounded-xl object-cover shadow-lg ${light ? 'ring-1 ring-stone-200' : 'ring-1 ring-white/10'}`} />
                            </button>
                            {msg.metadata?.dateMoment && (
                                <figcaption className={`mt-1.5 text-[10px] text-center ${light ? 'text-stone-400' : 'text-white/40'}`}>
                                    {describeMomentLock(msg.metadata.momentLock, msg.metadata.momentLockError)}
                                </figcaption>
                            )}
                        </figure>
                        ) : isLegacyTheaterRow(msg) ? (
                        // 從劇情搬過來的舊段落（plans/meeting-merge.md 第 6 批）：照劇情原本的面板畫，不過見面的正則
                        <div className="flex min-w-0 items-start gap-3">
                            {char.dateReadingShowAvatars && (
                                <ReadingAvatar src={char.avatar} name={char.name} light={light} />
                            )}
                            <div className="min-w-0 flex-1">
                                <DateReplyTags msg={msg} index={(messageOrdinal.get(msg.id) ?? 0) + 1} light={light} />
                                <LegacyTheaterOutput message={msg} onChoose={isReader ? undefined : setInput} />
                            </div>
                        </div>
                        ) : (() => {
                        const sarSurface = getSARSurface(msg);
                        const sarRevealed = sarTruthMessageIds.has(msg.id);
                        const { observation, parts } = aiDisplay(msg, sarSurface && !sarRevealed ? sarSurface : msg.content);
                        return (
                        <div className="flex min-w-0 items-start gap-3">
                            {char.dateReadingShowAvatars && (
                                <ReadingAvatar src={char.avatar} name={char.name} light={light} />
                            )}
                            <div className="min-w-0 flex-1">
                                <DateReplyTags msg={msg} index={(messageOrdinal.get(msg.id) ?? 0) + 1} light={light} />
                                {observeCard(observation)}
                                {parts.map((part, partIdx) => part.type === 'html'
                                    ? (
                                        <div key={`html-${partIdx}`} className={`date-decoration-card ${decorationDarkCard ? 'rounded-2xl bg-[#1c1b22] px-3 py-px my-3' : ''}`}>
                                            {/* 點開過的區塊照這則的種子＋第幾張卡記著：生成中點開的落進來還開著，捲遠了再回來也是 */}
                                            <DecorationFrame html={part.html} light={light && !decorationDarkCard}
                                                stateKey={cardStateKey(cardKeyPrefix({ seed: displaySeedOf(msg.metadata), id: msg.id }), cardOrdinalOf(parts, partIdx))} />
                                        </div>
                                    )
                                    : part.lines.map((line, idx) => {
                                const lineKey = partIdx === 0 ? `${msg.id}-${idx}` : `${msg.id}-${partIdx}-${idx}`;
                                // 開場那則現在也是角色自己演出來的（不再是固定的場景說明），台詞一樣能念
                                const canVoice = voiceEnabled && line.isDialogue && !!line.spoken;
                                // 好幾個人的見面：`[@名字]` 標的人念（認不出來＝主角）
                                const speakerId = castPerson(line.speaker)?.id;
                                const voiceTarget: DateVoiceFavoriteTarget = {
                                    lineKey,
                                    sourceKey: `${char.id}:${lineKey}`,
                                    originalText: line.spoken,
                                    sourceTimestamp: msg.timestamp,
                                    voiceTags: line.tags,
                                    speakerId: speakerId && speakerId !== char.id ? speakerId : undefined,
                                };
                                return (
                                    <div
                                        key={`${partIdx}-${idx}`}
                                        className="flex items-start gap-1 mb-4 last:mb-0"
                                        onClick={(e) => {
                                            if (!voiceFavoriteLongPressTriggered.current) return;
                                            e.stopPropagation();
                                            voiceFavoriteLongPressTriggered.current = false;
                                        }}
                                        onTouchStart={canVoice ? (e) => h.current.startDateVoiceLongPress(e, voiceTarget) : undefined}
                                        onTouchMove={canVoice ? (e: React.SyntheticEvent) => h.current.endDateVoiceLongPress(e) : undefined}
                                        onTouchEnd={canVoice ? (e: React.SyntheticEvent) => h.current.endDateVoiceLongPress(e) : undefined}
                                        onMouseDown={canVoice ? (e) => e.stopPropagation() : undefined}
                                        onContextMenu={canVoice ? (e) => { e.preventDefault(); e.stopPropagation(); void h.current.openDateVoiceFavorite(voiceTarget); } : undefined}
                                    >
                                        <p
                                            data-speaker={voiceTarget.speakerId}
                                            // 台詞深、旁白淺一階，一眼分得出誰在說話；class 名是之後畫面美化自訂 CSS 的鉤子
                                            className={`date-line ${line.isDialogue ? 'date-line-dialogue' : 'date-line-narration'} min-w-0 flex-1 whitespace-pre-wrap [overflow-wrap:anywhere] font-serif text-[18px] text-justify leading-loose tracking-wide pl-4 border-l-2 ${light
                                                ? `border-stone-200 ${line.isDialogue ? 'text-stone-800' : 'text-stone-500'}`
                                                : `drop-shadow-md border-white/10 ${line.isDialogue ? 'text-slate-100' : 'text-slate-400'}`}`}
                                        >{line.text}</p>
                                        {/* 語音鍵：只給台詞行（開場那則也有） */}
                                        {canVoice && (
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    if (voiceFavoriteLongPressTriggered.current) { voiceFavoriteLongPressTriggered.current = false; return; }
                                                    h.current.handleNovelLinePlay(lineKey, line.spoken, line.tags, voiceTarget.speakerId);
                                                }}
                                                onTouchStart={(e) => h.current.startDateVoiceLongPress(e, voiceTarget)}
                                                onTouchMove={(e) => h.current.endDateVoiceLongPress(e)}
                                                onTouchEnd={(e) => h.current.endDateVoiceLongPress(e)}
                                                onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); void h.current.openDateVoiceFavorite(voiceTarget); }}
                                                title="播放；長按可重新生成或收藏"
                                                className={`shrink-0 mt-2 w-7 h-7 rounded-full flex items-center justify-center transition-all active:scale-90 select-none ${
                                                    novelPlayingId === lineKey
                                                        ? (light ? 'bg-emerald-100 text-emerald-600' : 'bg-emerald-500/20 text-emerald-300')
                                                        : (light ? 'bg-stone-100 text-stone-400 hover:bg-stone-200' : 'bg-white/5 text-white/40 hover:bg-white/10')
                                                }`}
                                            >
                                                {novelVoiceLoading.has(lineKey) ? (
                                                    <svg className="animate-spin h-3 w-3" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"></path></svg>
                                                ) : novelPlayingId === lineKey ? (
                                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3"><path d="M5.75 3a.75.75 0 0 0-.75.75v12.5c0 .414.336.75.75.75h1.5a.75.75 0 0 0 .75-.75V3.75A.75.75 0 0 0 7.25 3h-1.5ZM12.75 3a.75.75 0 0 0-.75.75v12.5c0 .414.336.75.75.75h1.5a.75.75 0 0 0 .75-.75V3.75a.75.75 0 0 0-.75-.75h-1.5Z" /></svg>
                                                ) : (
                                                    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3"><path d="M6.3 2.84A1.5 1.5 0 0 0 4 4.11v11.78a1.5 1.5 0 0 0 2.3 1.27l9.344-5.891a1.5 1.5 0 0 0 0-2.538L6.3 2.841Z" /></svg>
                                                )}
                                            </button>
                                        )}
                                    </div>
                                );
                                }))}
                            </div>
                        </div>
                        ); })()}
                    {getSARSurface(msg) && (
                        <div className="sar-date-speech-control" style={{ color: light ? '#57534e' : '#cbd5e1' }}>
                            <SARSpeechSwitch truth={sarTruthMessageIds.has(msg.id)} moduleTitle={msg.metadata?.sarModuleSurface?.moduleTitle}
                                onToggle={() => setSarTruthMessageIds(previous => {
                                    const next = new Set(previous);
                                    if (next.has(msg.id)) next.delete(msg.id); else next.add(msg.id);
                                    return next;
                                })} />
                        </div>
                    )}
                </div>
                {(() => {
                    // AI 寫到有人來了：那則底下一張小卡，你按了才加進這場（以前轉過劇情的、按過的不再出現）
                    const proposal = msg.role === 'assistant' ? joinProposalOf(msg) : null;
                    if (!proposal || proposal.dismissed || proposal.joined || proposal.theaterId || !canJoin) return null;
                    const who = joinersText(proposal.names);
                    return (
                        <div data-date-join-proposal className={`date-join-proposal my-2 flex items-center gap-3 rounded-2xl border px-3 py-2.5 ${light ? 'bg-violet-50 border-violet-200 text-stone-700' : 'bg-white/5 border-white/15 text-white/80'}`}>
                            <span className="min-w-0 flex-1 text-[12px] leading-5">{who}來了{proposal.how ? `（${proposal.how}）` : ''}，讓 TA 加入這場見面嗎？</span>
                            <button type="button" onClick={(e) => { e.stopPropagation(); h.current.onDismissJoin?.(msg.id); }} className={`shrink-0 h-8 px-3 rounded-full text-[11px] font-bold ${light ? 'text-stone-500' : 'text-white/50'}`}>先不用</button>
                            <button type="button" onClick={(e) => { e.stopPropagation(); h.current.onAcceptJoin?.(msg.id); }} className="shrink-0 h-8 px-3 rounded-full bg-violet-600 text-white text-[11px] font-bold" data-date-join-accept>讓 TA 加入</button>
                        </div>
                    );
                })()}
                {(() => {
                    // AI 這段讓人離開／回來：底下一條線，可以撤回（只改名單，正文不動）
                    const change = msg.role === 'assistant' ? dateCastChangeOf(msg) : undefined;
                    const text = change ? castChangeText(change, actorNameOf) : '';
                    if (!change || !text) return null;
                    return (
                        <div data-date-cast-change className={`date-cast-line flex items-center gap-3 py-2 text-[10px] tracking-wider ${light ? 'text-stone-400' : 'text-white/40'}`}>
                            <span className={`h-px flex-1 ${light ? 'bg-stone-300/70' : 'bg-white/15'}`} />
                            <span className={`shrink-0 max-w-[70%] truncate ${change.undone ? 'line-through' : ''}`}>{text}</span>
                            {change.undone
                                ? <span className="shrink-0">已撤回</span>
                                : canUndoCast && (
                                    <button type="button" data-date-cast-undo onClick={(e) => { e.stopPropagation(); h.current.onUndoCastChange?.(msg.id); }}
                                        className={`shrink-0 underline underline-offset-2 ${light ? 'text-stone-500' : 'text-white/60'}`}>撤回</button>
                                )}
                            <span className={`h-px flex-1 ${light ? 'bg-stone-300/70' : 'bg-white/15'}`} />
                        </div>
                    );
                })()}
                {(jumpsAfter.get(msg.id) || []).map(jump => (
                    <button key={jump.id} type="button" data-date-time-jump onClick={(e) => { e.stopPropagation(); if (!isReader) setShowTime(true); }}
                        className={`date-time-jump w-full flex items-center gap-3 py-2 text-[10px] tracking-wider ${light ? 'text-stone-400' : 'text-white/40'}`}>
                        <span className={`h-px flex-1 ${light ? 'bg-stone-300/70' : 'bg-white/15'}`} />
                        <span className="shrink-0">時間跳到 {formatCalendarClock(jump.to, jumpTz, jumpTimeline)}</span>
                        <span className={`h-px flex-1 ${light ? 'bg-stone-300/70' : 'bg-white/15'}`} />
                    </button>
                ))}
                {(() => {
                    // 以前這之後轉成了劇情：分隔線，點了打開那齣搬成的見面（見面合併第 6 批；閱讀頁只看）
                    const toStory = dateToStoryOf(msg);
                    if (!toStory) return null;
                    return (
                        <button type="button" data-date-to-story onClick={(e) => { e.stopPropagation(); if (!isReader) h.current.onOpenStoryTheater?.(toStory.theaterId); }}
                            className={`date-to-story w-full flex items-center gap-3 py-3 text-[10px] tracking-wider ${light ? 'text-violet-500' : 'text-violet-300/70'}`}>
                            <span className={`h-px flex-1 ${light ? 'bg-violet-200' : 'bg-violet-300/20'}`} />
                            <span className="shrink-0 max-w-[80%] truncate">{joinersText(toStory.joinerNames)}加進來了 → 劇情《{toStory.title}》</span>
                            <span className={`h-px flex-1 ${light ? 'bg-violet-200' : 'bg-violet-300/20'}`} />
                        </button>
                    );
                })()}
                </React.Fragment>
    )),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canJoin, canUndoCast, actorNameOf, chapters, flashId, isReader, jumpsAfter, jumpTz, jumpTimeline, visibleSessionMessages, displayCache, depthMatters, depthById, isBatchSelectMode, selectedMsgIds, sarTruthMessageIds, light, decorationDarkCard,
        voiceEnabled, novelPlayingId, novelVoiceLoading, messageOrdinal, hasOpenMoment, observeActive, observeCustomKey,
        char.id, char.name, char.avatar, char.dateReadingShowAvatars, char.dateObserve, userProfile.name, userProfile.avatar]);

    return (
        <div className={`h-full w-full relative overflow-hidden font-sans select-none ${light ? 'bg-[#faf8f5]' : 'bg-black'}`} onClick={() => { if (showMenu) closeMenu(); }}>
            {appearanceCss && <style>{appearanceCss}</style>}
            {/* .date-root 只包見面畫面本身；設定、換模型、彈窗放在外面，用戶自訂 CSS 碰不到 */}
            <div className={`date-root ${light ? 'date-theme-light' : 'date-theme-dark'} absolute inset-0 overflow-hidden ${light ? 'bg-[#faf8f5]' : 'bg-black'}`}>

            {/* Background Layer */}
            <div
                className={`date-background absolute inset-0 bg-cover bg-center ${backdrop.backgroundBlur ? 'blur-xl' : ''}`}
                style={{ backgroundImage: bgImageUrl ? `url(${bgImageUrl})` : 'none', opacity: backdrop.backgroundOpacity }}
            ></div>

            {/* 當下情緒：一行小字，點開看完整列表（情緒會褪色，見 utils/emotionDecay.ts） */}
            {/* 閱讀頁：左上角回清單 */}
            {isReader && (
                <button type="button" aria-label="回見面記錄" data-testid="date-reader-back"
                    onClick={(e) => { e.stopPropagation(); reader!.onClose(); }}
                    className={`absolute top-0 left-0 z-[100] mt-12 ml-3 w-10 h-10 rounded-full flex items-center justify-center border backdrop-blur-md shadow-lg active:scale-95 transition ${light ? 'bg-white/70 border-stone-200 text-stone-600' : 'bg-black/30 border-white/20 text-white'}`}>
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                </button>
            )}
            {/* 好幾個人的見面：左上一排演員（點＝離開／回來、長按＝名片、＋＝加人）；設過在場的你，旁邊多一格「你」 */}
            {!isReader && topBarShown && (
                <div className={`date-actors absolute top-0 left-0 z-[95] mt-12 ml-2 max-w-[56%] flex items-start gap-0.5 overflow-x-auto no-scrollbar rounded-2xl px-1 pt-1 pb-0.5 ${light ? 'bg-white/90' : 'bg-black/80'}`} data-testid="date-actors" onClick={e => e.stopPropagation()}>
                    {actors && actors.length > 1 && actors.map(actor => (
                        <MeetingActorChip key={actor.id} actor={actor} light={light}
                            onTap={() => onToggleActor?.(actor.id)}
                            onHold={() => onActorCard?.(actor.id)} />
                    ))}
                    {actors && actors.length > 1 && onAddPeople && (
                        <button type="button" aria-label="加人" data-testid="date-actors-add" onClick={e => { e.stopPropagation(); onAddPeople(); }}
                            className={`shrink-0 mt-0.5 w-9 h-9 rounded-full flex items-center justify-center border border-dashed text-lg ${light ? 'border-stone-400 text-stone-500 bg-white/60' : 'border-white/40 text-white/70 bg-black/25'}`}>＋</button>
                    )}
                    {presence && (
                        <button type="button" data-testid="date-you" aria-label={`在場的你：${meetingYouLabel(presence)}，點了改`}
                            onClick={e => { e.stopPropagation(); onOpenPresence?.(); }}
                            className={`shrink-0 flex flex-col items-center gap-0.5 px-1 ${actors && actors.length > 1 ? `ml-1 pl-1.5 border-l ${light ? 'border-stone-200' : 'border-white/15'}` : ''}`}>
                            <span className="relative h-9 flex items-center">
                                {/* 這場是演的：「你」上面掛一個「戲」 */}
                                {playing && (
                                    <span data-testid="date-playing" title={playing.carryMemory ? '這場是演的：演員帶著自己的記憶' : '這場是演的：戲裡的事不算真的發生過'}
                                        className={`absolute bottom-0 -left-0.5 z-10 w-4 h-4 rounded-full bg-amber-300 text-amber-900 text-[9px] font-bold grid place-items-center border ${light ? 'border-white' : 'border-black'}`}>戲</span>
                                )}
                                {presence.length === 0
                                    ? <span className={`w-9 h-9 rounded-full grid place-items-center text-[10px] font-bold border border-dashed ${light ? 'border-stone-400 text-stone-500' : 'border-white/40 text-white/70'}`}>旁觀</span>
                                    : <span className="flex">{presence.slice(0, 3).map((p, i) => <span key={p.key} className={i > 0 ? '-ml-3' : ''}><PresenceFace name={p.name} avatar={p.avatar} className={`w-9 h-9 border-2 ${light ? 'border-white' : 'border-black'}`} /></span>)}</span>}
                            </span>
                            <span className={`max-w-[5rem] truncate text-[9px] ${playing ? (light ? 'text-amber-700' : 'text-amber-200/80') : light ? 'text-stone-500' : 'text-white/60'}`}>{presence.length === 0 ? (playing ? '你當導演' : '你在旁觀') : presence.length === 1 ? (presence[0].name || '你') : `你 ×${presence.length}`}</span>
                        </button>
                    )}
                </div>
            )}
            {!isReader && (hostEmotionShown || firstGuestEmotion) && (
                <button
                    onClick={(e) => { e.stopPropagation(); setEmotionWho(hostEmotionShown ? null : firstGuestEmotion!.g.id); setShowEmotion(true); }}
                    className={`date-emotion-line absolute top-0 left-0 z-[90] ${topBarShown ? 'mt-[6.5rem]' : 'mt-14'} ml-4 max-w-[45%] truncate rounded-full px-3 py-1 text-[11px] backdrop-blur-md border ${light ? 'bg-white/70 border-stone-200 text-stone-500' : 'bg-black/30 border-white/15 text-white/70'}`}
                    aria-label="看當下情緒"
                >
                    {hostEmotionShown
                        ? emotionNow.slice(0, 3).map(buff => `${buff.emoji || ''}${buff.label}`).join(' · ')
                        : `${firstGuestEmotion!.g.char.name}：${firstGuestEmotion!.buffs.slice(0, 2).map(buff => `${buff.emoji || ''}${buff.label}`).join(' · ')}`}
                </button>
            )}

            {/* Menu Layer — 繼續按鈕單獨在左；菜單 / 輸入上下疊在最右列。
                這樣第二行的輸入按鈕貼右，不會壓住批量操作欄的中間區域。 */}
            <div className="absolute top-0 right-0 p-4 pt-12 z-[100] flex flex-col items-end gap-2 pointer-events-auto">
                <div className="flex items-start gap-3">
                    {!isReader && (
                    <button
                        onClick={(e) => { e.stopPropagation(); closeMenu(); handleContinue(); }}
                        disabled={isTyping}
                        className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center border bg-black/30 backdrop-blur-md border-white/20 text-white shadow-lg active:scale-95 transition-all hover:bg-white/20 disabled:opacity-40"
                        title={`本輪不主動行動，讓${char.name}繼續陪伴並推進見面`}
                        aria-label="繼續當前見面"
                    >
                        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="currentColor" className="w-3.5 h-3.5"><path fillRule="evenodd" d="M4.5 5.653c0-1.427 1.529-2.33 2.779-1.643l11.54 6.347c1.295.712 1.295 2.573 0 3.286L7.28 19.99c-1.25.687-2.779-.217-2.779-1.643V5.653Z" clipRule="evenodd" /></svg>
                    </button>
                    )}
                    <div className="flex flex-col gap-2">
                        <button aria-label={showMenu ? '收起見面菜單' : '打開見面菜單'} onClick={(e) => { e.stopPropagation(); setShowMenu(prev => !prev); setShowVoiceLangPicker(false); }} className={`w-10 h-10 rounded-full flex items-center justify-center border transition-all shadow-lg active:scale-95 ${showMenu ? 'bg-white text-black border-white' : 'bg-black/30 backdrop-blur-md border-white/20 text-white hover:bg-white/20'}`}>
                            {showMenu ? (
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
                            ) : (
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M6.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM12.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0ZM18.75 12a.75.75 0 1 1-1.5 0 .75.75 0 0 1 1.5 0Z" /></svg>
                            )}
                        </button>
                    </div>
                </div>

                {showMenu && (
                    <div className="flex flex-col items-end gap-1.5 animate-fade-in" onClick={(e) => e.stopPropagation()}>
                        <div className="date-preset-label max-w-[14rem] truncate rounded-full bg-black/40 px-3 py-1 text-[10px] font-bold text-white/80 backdrop-blur-md" title={presetName || '內建規則'}>
                            預設：{presetName || '內建規則'}
                        </div>
                        {!isReader && !isTyping && canReroll && (
                            <button onClick={() => { closeMenu(); setShowRerollSheet(true); }} className={menuButton}>
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" /></svg>
                                重新生成
                            </button>
                        )}

                        {/* 語音：未開啟時點擊直接開啟並展開語種；開啟時點擊展開/收起語種選擇（含關閉項） */}
                        <button onClick={() => {
                                if (voiceEnabled) {
                                    setShowVoiceLangPicker(prev => !prev);
                                } else {
                                    updateCharacter(char.id, { dateVoiceEnabled: true });
                                    addToast('語音已開啟', 'info');
                                    setShowVoiceLangPicker(true);
                                }
                            }}
                            className={`h-9 px-3.5 rounded-full flex items-center gap-2 text-xs font-bold border shadow-lg active:scale-95 transition-all backdrop-blur-md ${voiceEnabled ? 'bg-emerald-600/70 border-emerald-300/40 text-white' : 'bg-black/40 border-white/15 text-white/60 hover:bg-white/20'}`}>
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4">
                                {voiceEnabled
                                    ? <path strokeLinecap="round" strokeLinejoin="round" d="M19.114 5.636a9 9 0 0 1 0 12.728M16.463 8.288a5.25 5.25 0 0 1 0 7.424M6.75 8.25l4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z" />
                                    : <path strokeLinecap="round" strokeLinejoin="round" d="M17.25 9.75 19.5 12m0 0 2.25 2.25M19.5 12l2.25-2.25M19.5 12l-2.25 2.25m-10.5-6 4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z" />}
                            </svg>
                            語音{voiceEnabled ? (voiceLang ? ` · ${voiceLanguageLabel(voiceLang)}` : followLang ? ` · ${languageLabel(followLang)}` : ' · 開') : ' · 關'}
                        </button>
                        {voiceEnabled && showVoiceLangPicker && (
                            <div className="flex flex-wrap justify-end gap-1 max-w-[200px] animate-fade-in">
                                {VOICE_LANGUAGE_OPTIONS.map(opt => (
                                    <button key={opt.value} onClick={() => { updateCharacter(char.id, { dateVoiceLang: opt.value }); trackEvent('设置见面语音语种', { 语种: voiceLanguageAnalyticsValue(opt.value) }); setShowVoiceLangPicker(false); }}
                                        className={`h-7 px-2.5 rounded-full text-[10px] font-bold transition-all active:scale-95 whitespace-nowrap ${voiceLang === opt.value ? 'bg-white/30 text-white shadow-md' : 'bg-black/30 backdrop-blur-md text-white/60 border border-white/10'}`}>
                                        {opt.value === '' ? '跟著聊天語言' : opt.label}
                                    </button>
                                ))}
                                <button onClick={() => { updateCharacter(char.id, { dateVoiceEnabled: false }); setShowVoiceLangPicker(false); addToast('語音已關閉', 'info'); }}
                                    className="h-7 px-2.5 rounded-full text-[10px] font-bold transition-all active:scale-95 whitespace-nowrap bg-red-500/50 text-white border border-red-300/40 shadow-md">
                                    關閉語音
                                </button>
                            </div>
                        )}

                        {!isBatchSelectMode && (
                            <button onClick={() => { setIsBatchSelectMode(true); closeMenu(); }} className={menuButton}>
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>
                                多選刪除
                            </button>
                        )}

                        {!isReader && <button onClick={() => { setShowApiPanel(true); closeMenu(); }} className={menuButton}>
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12H3m18 0h-1.5m-15 3.75H3m18 0h-1.5M8.25 19.5V21M12 3v1.5m0 15V21m3.75-18v1.5m0 15V21m-9-1.5h10.5a2.25 2.25 0 0 0 2.25-2.25V6.75a2.25 2.25 0 0 0-2.25-2.25H6.75A2.25 2.25 0 0 0 4.5 6.75v10.5a2.25 2.25 0 0 0 2.25 2.25Zm.75-12h9v9h-9v-9Z" /></svg>
                            模型
                        </button>}

                        <button onClick={() => { setShowSettings(true); closeMenu(); }} className={menuButton}>
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 0 1 1.37.49l1.296 2.247a1.125 1.125 0 0 1-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 0 1 0 2.555c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 0 1-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 0 1-.22.128c-.331.183-.581.495-.644.869l-.212 1.281c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 0 1-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 0 1-1.369-.49l-1.297-2.247a1.125 1.125 0 0 1 .26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 0 1 0-2.555c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 0 1-.26-1.43l1.297-2.247a1.125 1.125 0 0 1 1.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z" /></svg>
                            見面設定
                        </button>

                        {!isReader && (
                        <button onClick={() => { setShowTime(true); closeMenu(); }} className={menuButton} data-date-menu-time>
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" /></svg>
                            時間
                        </button>
                        )}

                        {reader?.menu.map(entry => (
                            <button key={entry.key} onClick={() => { closeMenu(); entry.onClick(); }} className={menuButton} data-date-reader-menu={entry.key}>
                                {entry.label}
                            </button>
                        ))}

                        {!isReader && onAddPeople && (
                            <button onClick={() => { closeMenu(); onAddPeople(); }} className={menuButton} data-date-menu-add>
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M18 18.72a9.094 9.094 0 0 0 3.741-.479 3 3 0 0 0-4.682-2.72m.94 3.198.001.031c0 .225-.012.447-.037.666A11.944 11.944 0 0 1 12 21c-2.17 0-4.207-.576-5.963-1.584A6.062 6.062 0 0 1 6 18.719m12 0a5.971 5.971 0 0 0-.941-3.197m0 0A5.995 5.995 0 0 0 12 12.75a5.995 5.995 0 0 0-5.058 2.772m0 0a3 3 0 0 0-4.681 2.72 8.986 8.986 0 0 0 3.74.477m.94-3.197a5.971 5.971 0 0 0-.94 3.197M15 6.75a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm6 3a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Zm-13.5 0a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Z" /></svg>
                                加人
                            </button>
                        )}

                        {/* 在場的你（好幾張卡、旁觀；plans/meeting-merge.md 7.2）：從下一段起 */}
                        {!isReader && onOpenPresence && (
                            <button onClick={() => { closeMenu(); onOpenPresence(); }} className={menuButton} data-date-menu-presence>
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 6a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0ZM4.501 20.118a7.5 7.5 0 0 1 14.998 0A17.933 17.933 0 0 1 12 21.75c-2.676 0-5.216-.584-7.499-1.632Z" /></svg>
                                在場的你
                            </button>
                        )}

                        {!isReader && onCaptureMoment && (
                            <button onClick={() => { closeMenu(); onCaptureMoment(); }} disabled={capturingMoment} className={`${menuButton} disabled:opacity-50`}>
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M6.827 6.175A2.31 2.31 0 0 1 5.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 0 0-1.134-.175 2.31 2.31 0 0 1-1.64-1.055l-.822-1.316a2.192 2.192 0 0 0-1.736-1.039 48.774 48.774 0 0 0-5.232 0 2.192 2.192 0 0 0-1.736 1.039l-.821 1.316Z" /><path strokeLinecap="round" strokeLinejoin="round" d="M16.5 12.75a4.5 4.5 0 1 1-9 0 4.5 4.5 0 0 1 9 0Z" /></svg>
                                {capturingMoment ? '洗照片中…' : '拍下這一刻'}
                            </button>
                        )}

                        {!isReader && onFinishStory && (
                            <button onClick={() => { closeMenu(); onFinishStory(); }} className={menuButton}>
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M12 6.042A8.967 8.967 0 0 0 6 3.75c-1.052 0-2.062.18-3 .512v14.25A8.987 8.987 0 0 1 6 18c2.305 0 4.408.867 6 2.292m0-14.25a8.966 8.966 0 0 1 6-2.292c1.052 0 2.062.18 3 .512v14.25A8.987 8.987 0 0 0 18 18a8.967 8.967 0 0 0-6 2.292m0-14.25v14.25" /></svg>
                                完結故事
                            </button>
                        )}

                        {!isReader && onQuickLeave && (
                            <>
                                <button onClick={() => { closeMenu(); setShowQuickChat(true); }} className={menuButton}>
                                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M8.625 12a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H8.25m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0H12m4.125 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Zm0 0h-.375M21 12c0 4.556-4.03 8.25-9 8.25a9.764 9.764 0 0 1-2.555-.337A5.972 5.972 0 0 1 5.41 20.97a5.969 5.969 0 0 1-.474-.065 4.48 4.48 0 0 0 .978-2.025c.09-.457-.133-.901-.467-1.226C3.93 16.178 3 14.189 3 12c0-4.556 4.03-8.25 9-8.25s9 3.694 9 8.25Z" /></svg>
                                    去私聊
                                </button>
                                <button onClick={() => { closeMenu(); onQuickLeave({ kind: 'home' }); }} className={menuButton}>
                                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="m2.25 12 8.954-8.955c.44-.439 1.152-.439 1.591 0L21.75 12M4.5 9.75v10.125c0 .621.504 1.125 1.125 1.125H9.75v-4.875c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125V21h4.125c.621 0 1.125-.504 1.125-1.125V9.75M8.25 21h8.25" /></svg>
                                    回桌面
                                </button>
                            </>
                        )}

                        <button onClick={() => { closeMenu(); if (reader) reader.onClose(); else setShowExitModal(true); }} className="h-9 px-3.5 rounded-full flex items-center gap-2 text-xs font-bold border shadow-lg active:scale-95 transition-all bg-red-500/70 backdrop-blur-md border-white/20 text-white hover:bg-red-600">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 9V5.25A2.25 2.25 0 0 0 13.5 3h-6a2.25 2.25 0 0 0-2.25 2.25v13.5A2.25 2.25 0 0 0 7.5 21h6a2.25 2.25 0 0 0 2.25-2.25V15M12 9l-3 3m0 0 3 3m-3-3h12.75" /></svg>
                            離開
                        </button>
                    </div>
                )}
            </div>

            {/* Reading View */}
            <div ref={novelScrollRef} data-decoration-root className={`date-reading absolute inset-0 z-20 overflow-y-auto overflow-x-hidden no-scrollbar pt-24 px-8 mask-image-gradient overscroll-contain ${backdrop.overlayColor ? '' : light ? 'bg-[#faf8f5]/90' : 'bg-black/80 backdrop-blur-sm'}`} style={{ paddingBottom: isReader ? 'calc(var(--safe-bottom, 0px) + 3rem)' : 'calc(var(--safe-bottom, 0px) + 8.5rem)', ...(scrollNavMode === 'always' ? { paddingRight: '3rem' } : {}), ...(backdrop.overlayColor ? { backgroundColor: backdrop.overlayColor } : {}) }} onClick={(e) => { e.stopPropagation(); if (showMenu) closeMenu(); }}>
                <div className={`min-h-full flex flex-col ${isReader ? 'justify-start' : 'justify-end'}`}>
                    <div ref={novelContentRef} className="max-w-2xl mx-auto w-full animate-fade-in space-y-6">
                        {isBatchSelectMode && (
                            <div className="sticky top-0 z-20 flex items-center justify-between bg-white/90 border border-stone-200 rounded-xl px-3 py-2 text-xs text-stone-700">
                                <span>已選 {selectedMsgIds.size} 條</span>
                                <div className="flex gap-2">
                                    <button
                                        onClick={(e) => { e.stopPropagation(); exitBatchMode(); }}
                                        className="px-3 py-1 rounded-full bg-stone-200 text-stone-600"
                                    >完成</button>
                                    {onCollectToBond && (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); const ids = Array.from(selectedMsgIds); exitBatchMode(); onCollectToBond(ids); }}
                                            disabled={selectedMsgIds.size === 0}
                                            className="px-3 py-1 rounded-full bg-[#f6f1e9] text-[#8c4a52] border border-[#e3d9cc] disabled:opacity-40"
                                        >收存</button>
                                    )}
                                    {!reader?.readOnly && (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); handleBatchDelete(); }}
                                            disabled={selectedMsgIds.size === 0}
                                            className="px-3 py-1 rounded-full bg-red-500 text-white disabled:opacity-40"
                                        >刪除</button>
                                    )}
                                </div>
                            </div>
                        )}
                        {sessionMessages.length === 0 && peekStatus && (() => {
                            const { observation, rest } = splitObserve(peekStatus);
                            return (
                                <div className={`date-opening italic text-center text-sm mb-8 px-4 ${light ? 'text-stone-400' : 'text-slate-200/50'}`}>
                                    {observeCard(observation)}
                                    {parseDateBody(presetRegex ? cleanDisplayText(rest) : rest).map((line, idx) => <p key={idx} className="whitespace-pre-wrap leading-relaxed tracking-wide my-2">{line.text}</p>)}
                                </div>
                            );
                        })()}
                        {awaitingFirstTurn && !isTyping && (
                            <div className={`date-direct-empty text-center font-serif text-sm leading-7 tracking-wider px-6 pt-10 pb-6 ${light ? 'text-stone-400' : 'text-white/45'}`} data-testid="date-direct-empty">
                                {(() => {
                                    // 好幾個人一起：寫在場的那幾位、「讓他們先說」
                                    const here = (actors || []).filter(actor => !actor.offstage).map(actor => actor.name);
                                    const many = here.length > 1;
                                    return (<>
                                        <p>{many ? here.join('、') : char.name} 就在你面前。</p>
                                        <p>你先開口，或留空按「繼續」讓{many ? '他們' : ' TA '}先說。</p>
                                    </>);
                                })()}
                            </div>
                        )}
                        {isReader && (
                            <header className={`date-reader-title text-center pb-2 ${light ? 'text-stone-700' : 'text-white/90'}`} data-testid="date-reader-title">
                                <h1 className="font-serif text-xl tracking-wider leading-snug break-words">{reader!.title}</h1>
                                <p className={`mt-1.5 text-[11px] tracking-wide ${light ? 'text-stone-400' : 'text-white/40'}`}>{reader!.subtitle}</p>
                            </header>
                        )}
                        {!isReader && sessionMessages.length > 0 && (hiddenNovelMessageCount > 0 || !historyReachedEnd) && (
                            <div className="flex justify-center">
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        // 本地還有沒顯示的就只開窗；已經鋪滿則回庫裡取更早的一批，
                                        // 否則初始窗口以外的見面記錄在閱讀視圖裡永遠夠不著。
                                        const plan = planNovelLoadMore({
                                            loadedCount: sessionMessages.length,
                                            visibleCount: novelVisibleCount,
                                            windowStep: NOVEL_MESSAGE_LOAD_STEP,
                                            loadLimit: historyLoadLimit,
                                            loadStep: NOVEL_HISTORY_FETCH_STEP,
                                            reachedDbEnd: historyReachedEnd,
                                        });
                                        setNovelVisibleCount(plan.nextVisibleCount);
                                        if (plan.nextLoadLimit !== null) void onLoadMoreHistory?.(plan.nextLoadLimit);
                                    }}
                                    className={`px-4 py-2 rounded-full text-xs font-bold border active:scale-95 transition-transform ${
                                        light
                                            ? 'bg-stone-100 text-stone-500 border-stone-200'
                                            : 'bg-white/10 text-white/60 border-white/10'
                                    }`}
                                >
                                    加載更早見面記錄{hiddenNovelMessageCount > 0 ? ` (${hiddenNovelMessageCount})` : ''}
                                </button>
                            </div>
                        )}
                        {messageListNodes}
                        <DateLiveSlot<DateObservation[]>
                            charId={char.id}
                            kind="reply"
                            hidden={isReader || !isTyping}
                            landed={isLanded}
                            regex={presetRegex}
                            env={displayEnv}
                            splitObserve={splitObserve}
                            deps={[observeActive, observeCustomKey]}
                            renderObservation={observations => observeCard(observations ?? null)}
                            light={light}
                            decorationDarkCard={!!decorationDarkCard}
                        />
                        {capturingMoment && <DateMomentDeveloping light={light} />}
                        {isReader && (hiddenNovelMessageCount > 0 ? (
                            <div className="flex justify-center">
                                <button onClick={(e) => { e.stopPropagation(); setNovelVisibleCount(count => count + NOVEL_MESSAGE_LOAD_STEP); }}
                                    data-testid="date-reader-more"
                                    className={`px-4 py-2 rounded-full text-xs font-bold border active:scale-95 transition-transform ${light ? 'bg-stone-100 text-stone-500 border-stone-200' : 'bg-white/10 text-white/60 border-white/10'}`}>
                                    繼續往下讀（還有 {hiddenNovelMessageCount} 則）
                                </button>
                            </div>
                        ) : (
                            <div className={`text-center font-serif text-xs tracking-[0.3em] pt-4 ${light ? 'text-stone-400' : 'text-white/35'}`}>{reader!.endNote}</div>
                        ))}
                    </div>
                </div>
            </div>

            {/* 右側跳轉鈕：最頂端／上一則／下一則／最底部（utils/dateScrollNav.ts）；選單開著時先收起 */}
            <DateScrollNav scrollRef={novelScrollRef} mode={scrollNavMode} light={light} hidden={showMenu}
                where={isReader ? '阅读' : '见面'}
                onBeforeJump={isReader ? undefined : stick.detach}
                onBottom={isReader ? undefined : stick.jumpToLatest} />

            {showRerollSheet && <DateRerollSheet onCancel={() => setShowRerollSheet(false)} onReroll={note => void handleRerollClick(note)} />}

            {/* Input Layer */}
            {/* 閱讀頁沒有輸入框 */}
            {!isReader && (<>
            {/* 輸入框常駐在底部（2026-12-10 用戶回報：要點按鈕才叫得出來不直覺）；不自動彈鍵盤 */}
            <div className="absolute inset-x-0 bottom-0 z-40 flex justify-center pointer-events-none">
                {isTyping && stick.detached && hasLiveReply && (
                    <button type="button" data-testid="date-jump-latest"
                        onClick={(e) => { e.stopPropagation(); stick.jumpToLatest(); }}
                        className={`date-jump-latest absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-50 pointer-events-auto rounded-full border px-4 py-1.5 text-[11px] font-bold tracking-widest shadow-xl backdrop-blur-md active:scale-95 transition ${light ? 'bg-white/90 border-stone-200 text-stone-600' : 'bg-black/70 border-white/20 text-white/80'}`}>
                        回到最新 ↓
                    </button>
                )}
                {isTyping && !hasLiveReply && (
                    <div className="absolute bottom-full mb-3 left-1/2 -translate-x-1/2 z-50 flex flex-col items-center gap-2 pointer-events-auto">
                        <div className="bg-black/80 backdrop-blur-md px-6 py-3 rounded-full border border-white/20 shadow-2xl animate-pulse flex items-center gap-3">
                             <div className="flex gap-1.5"><div className="w-2 h-2 bg-white rounded-full animate-bounce"></div><div className="w-2 h-2 bg-white rounded-full animate-bounce delay-75"></div><div className="w-2 h-2 bg-white rounded-full animate-bounce delay-150"></div></div>
                             <span className="text-xs text-white font-bold tracking-widest uppercase">Typing...</span>
                        </div>
                    </div>
                )}
                {replyDrafts && !isTyping && (
                    <div role="region" aria-label="回覆草稿" data-testid="date-reply-drafts"
                        className={`date-reply-drafts absolute bottom-full mb-2 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-lg rounded-2xl border px-3 pb-3 pt-1.5 shadow-2xl backdrop-blur-xl pointer-events-auto ${light ? 'bg-stone-100/95 border-stone-300 text-stone-500' : 'bg-black/60 border-white/15 text-white/60'}`}
                        onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1 text-[11px] font-bold"><Lightbulb size={13} weight="fill" /> 靈感提示 · 點一個放進輸入框</span>
                            <div className="-mr-1.5 flex items-center">
                                <button type="button" aria-label="換一批草稿" disabled={replyDrafts.loading} onMouseDown={e => e.preventDefault()} onClick={() => void requestReplyDrafts()}
                                    className={`flex h-8 items-center gap-1 rounded-full px-2 text-[11px] font-bold disabled:opacity-40 ${light ? 'hover:bg-stone-200' : 'hover:bg-white/10'}`}>
                                    <ArrowsClockwise size={13} weight="bold" className={replyDrafts.loading ? 'animate-spin' : ''} /> 換一批
                                </button>
                                <button type="button" aria-label="收起回覆草稿" onClick={closeReplyDrafts}
                                    className={`flex h-8 w-8 items-center justify-center rounded-full text-base ${light ? 'hover:bg-stone-200' : 'hover:bg-white/10'}`}>×</button>
                            </div>
                        </div>
                        <div className="mt-1 flex max-h-[40vh] flex-col gap-2 overflow-y-auto overscroll-contain">
                            {replyDrafts.loading && !replyDrafts.drafts.length && [0, 1, 2].map(i => (
                                <div key={i} className={`h-12 animate-pulse rounded-xl border ${light ? 'bg-white border-stone-200' : 'bg-white/10 border-white/10'}`} />
                            ))}
                            {replyDrafts.error && !replyDrafts.loading && (
                                <div className={`rounded-xl px-3 py-2 text-[12px] ${light ? 'text-rose-500' : 'text-rose-300'}`}>{replyDrafts.error}</div>
                            )}
                            {replyDrafts.drafts.map((draft, i) => (
                                <button key={`${i}-${draft}`} type="button" disabled={replyDrafts.loading}
                                    onMouseDown={e => e.preventDefault()}
                                    onClick={() => pickReplyDraft(draft)}
                                    className={`date-reply-draft rounded-xl border px-3.5 py-2.5 text-left text-[14px] leading-relaxed whitespace-pre-wrap active:scale-[0.98] transition-transform motion-reduce:transition-none ${light ? 'bg-white text-stone-700 border-stone-200' : 'bg-white/10 text-white/90 border-white/10'} ${replyDrafts.loading ? 'opacity-50' : ''}`}>
                                    {draft}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
                {!isTyping && (activeWriterKeys || spectating) && (
                    <div className={`date-writer-row absolute bottom-full mb-2 left-1/2 -translate-x-1/2 w-[calc(100%-1.5rem)] max-w-lg flex items-center gap-1.5 overflow-x-auto no-scrollbar pointer-events-auto ${replyDrafts ? 'hidden' : ''}`}
                        onClick={e => e.stopPropagation()} role={activeWriterKeys ? 'group' : undefined} aria-label={activeWriterKeys ? '這段是誰寫的' : undefined}
                        data-testid={activeWriterKeys ? 'date-writer-picker' : 'date-spectate-note'}>
                        {activeWriterKeys && presence ? (<>
                            <span className={`shrink-0 text-[10px] font-bold ${light ? 'text-stone-500' : 'text-white/60'}`}>這段是誰</span>
                            {presence.map(p => {
                                const on = activeWriterKeys.includes(p.key);
                                return (
                                    <button key={p.key} type="button" aria-pressed={on} onMouseDown={e => e.preventDefault()} onClick={() => toggleWriter(p.key)}
                                        data-testid="date-writer" data-writer-key={p.key}
                                        className={`shrink-0 h-7 pl-0.5 pr-2.5 rounded-full border flex items-center gap-1.5 text-[11px] font-bold backdrop-blur-md transition ${on ? (light ? 'bg-stone-700 border-stone-700 text-white' : 'bg-white border-white text-black') : (light ? 'bg-white/80 border-stone-300 text-stone-500' : 'bg-black/40 border-white/20 text-white/70')}`}>
                                        <PresenceFace name={p.name} avatar={p.avatar} className="w-6 h-6" />
                                        <span className="max-w-[6rem] truncate">{p.name}</span>
                                    </button>
                                );
                            })}
                        </>) : (
                            <span className={`rounded-full px-3 py-1 text-[11px] backdrop-blur-md border ${light ? 'bg-white/80 border-stone-200 text-stone-500' : 'bg-black/40 border-white/15 text-white/70'}`}>旁觀中：你寫的是旁白和指示，角色們過自己的時間</span>
                        )}
                    </div>
                )}
                {(
                    <div className={`date-input-bar w-[calc(100%-1.5rem)] min-w-0 max-w-lg backdrop-blur-xl rounded-2xl p-2 flex items-end gap-2 shadow-2xl pointer-events-auto ${light ? 'bg-stone-100 border border-stone-300' : 'bg-white/10 border border-white/20'}`} style={{ marginBottom: 'calc(var(--safe-bottom, 0px) + 0.75rem)' }} onClick={(e) => e.stopPropagation()}>
                        {/* iOS Safari 不理 autocomplete="off"，會照欄位的標籤、提示字猜這格是什麼；沒有標籤時拿提示字猜，「輸入對話」的「話」很可能被當成電話，
                            鍵盤上方才會跳「自動填寫」、還建議手機號碼。給它一個看不見的中性標籤、提示字不帶「話」（2026-12-17） */}
                        {onRequestReplyDrafts && (
                            <button type="button" aria-label="幫我回覆" title="幫我回覆" data-testid="date-reply-drafts-button"
                                onMouseDown={e => e.preventDefault()}
                                onClick={() => (replyDrafts ? closeReplyDrafts() : void requestReplyDrafts())}
                                disabled={isTyping}
                                className={`date-reply-drafts-button shrink-0 w-10 h-14 flex items-center justify-center rounded-xl disabled:opacity-40 transition-colors ${replyDrafts ? (light ? 'text-amber-500' : 'text-amber-300') : (light ? 'text-stone-400 hover:text-stone-600' : 'text-white/50 hover:text-white/80')}`}>
                                <Lightbulb size={20} weight={replyDrafts ? 'fill' : 'regular'} />
                            </button>
                        )}
                        <label htmlFor="date-message-input" className="sr-only">Message</label>
                        <textarea id="date-message-input" ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} placeholder={isTyping ? "等待回應..." : spectating ? "寫旁白、指示，或想看到的事…" : "想說些什麼…"} disabled={isTyping} rows={1} autoComplete="off" data-testid="date-input" className={`date-input min-w-0 flex-1 bg-transparent px-3 sm:px-4 py-3 outline-none font-light resize-none min-h-[3.5rem] max-h-36 overflow-y-auto overscroll-contain no-scrollbar leading-tight select-text ${light ? 'text-stone-800 placeholder:text-stone-400' : 'text-white placeholder:text-white/30'}`} />
                        {(() => {
                            const retryText = pendingRetryText || getPendingReplyText(messages);
                            const canRetry = !input.trim() && !isTyping && !!retryText;
                            // 直接見面第一句：留空就是「繼續」，讓 TA 先開口
                            const canStart = !input.trim() && !isTyping && !canRetry && awaitingFirstTurn;
                            return (
                                <button
                                    onClick={canStart ? handleContinue : handleSend}
                                    disabled={(!input.trim() && !canRetry && !canStart) || isTyping}
                                    data-testid="date-send"
                                    className="shrink-0 px-4 sm:px-6 bg-white text-black rounded-xl font-bold text-sm hover:bg-slate-200 disabled:opacity-50 transition-colors h-14 flex items-center justify-center"
                                >
                                    {canRetry ? '重試' : canStart ? '繼續' : '發送'}
                                </button>
                            );
                        })()}
                    </div>
                )}
            </div>
            </>)}
            </div>

            {/* 換模型：這一場用的模型（只管這場）＋私聊的對話模型（跟聊天設定同一個面板、同一個欄位），存了下一句就用新的 */}
            {showApiPanel && (
                <div className="absolute inset-0 z-[200] animate-slide-up bg-white flex flex-col">
                    <div className="shrink-0 flex items-center gap-3 px-4 pb-3 border-b border-slate-100" style={{ paddingTop: 'max(1rem, var(--safe-top))' }}>
                        <button onClick={() => setShowApiPanel(false)} aria-label="返回" className="p-2 -ml-2 text-slate-500 active:scale-95">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                        </button>
                        <div className="min-w-0">
                            <div className="text-sm font-bold text-slate-700">換模型</div>
                            <div className="text-[11px] text-slate-400">選了下一句就生效</div>
                        </div>
                    </div>
                    <div className="flex-1 overflow-y-auto p-4 space-y-5 bg-slate-50" style={{ paddingBottom: 'calc(var(--safe-bottom) + 1rem)' }}>
                        {/* 這一場用哪組（utils/dateStoryApi.ts）：只管這一場 */}
                        <section className="bg-white rounded-2xl border border-slate-100 shadow-sm px-4 py-4" data-testid="date-session-api">
                            <h3 className="text-xs font-bold text-slate-400 mb-2">這一場用的模型</h3>
                            <DateApiPicker char={char} where="见面里" />
                        </section>
                        {/* 私聊的對話模型：私聊、之後沒另外選的見面都用它 */}
                        <section className="bg-white rounded-2xl border border-slate-100 shadow-sm px-4 py-4">
                            <h3 className="text-xs font-bold text-slate-400 mb-1">私聊的對話模型</h3>
                            <p className="text-[11px] text-slate-400 mb-3 leading-relaxed">私聊、之後沒另外選模型的見面都用它；上面選了別組，這場照上面的。</p>
                            <ChatApiSettingsPanel
                                char={char}
                                apiPresets={apiPresets || []}
                                onSave={(chatApi) => {
                                    updateCharacter(char.id, { chatApi });
                                    addToast(chatApi?.baseUrl ? `私聊的對話模型換成 ${chatApi.model || '自訂模型'}` : '私聊的對話模型改回跟隨全域 API', 'success');
                                }}
                            />
                        </section>
                    </div>
                </div>
            )}

            {/* 時間頁（跳轉＋時間設定） */}
            {showTime && (
                <div className="absolute inset-0 z-[200] animate-slide-up bg-slate-50">
                    <DateTimePage char={char} onBack={() => setShowTime(false)} />
                </div>
            )}

            {/* Settings Overlay */}
            {showSettings && (
                <div className="absolute inset-0 z-[200] animate-slide-up bg-white">
                    <DateSettings char={char} onBack={() => setShowSettings(false)} />
                </div>
            )}

            <VoiceFavoriteActionSheet
                open={!!voiceFavoriteTarget}
                favorited={voiceFavoriteSaved}
                busy={voiceFavoriteBusy}
                title="見面語音"
                preview={voiceFavoriteTarget?.originalText}
                onToggle={() => void toggleDateVoiceFavorite()}
                onRegenerate={() => {
                    const target = voiceFavoriteTarget;
                    if (!target || voiceFavoriteBusy) return;
                    setVoiceFavoriteTarget(null);
                    // 用戶自己按的：之後再播不出來還能自動救一次
                    voiceRetriedRef.current.delete(voiceCacheKey(target.originalText, target.voiceTags, target.speakerId));
                    // 重新生成會先停掉正在播的，並趁這一下點擊先解鎖播放（合完才 play() 在 iOS 會被擋）
                    const audio = prepareDateAudio();
                    stopVoiceAudio(audio);
                    setNovelPlayingId(null);
                    primeVoiceAudio(audio);
                    void regenerateDateLine(target.lineKey, target.originalText, target.voiceTags, target.speakerId);
                }}
                onClose={() => { if (!voiceFavoriteBusy) setVoiceFavoriteTarget(null); }}
            />

            <Modal isOpen={showEmotion} title={emotionGuest
                ? `${emotionGuest.char.name}此刻的情緒${emotionGuest.onChange ? '（這場故事）' : ''}`
                : `${char.name}此刻的情緒${emotion ? '（這場故事）' : ''}`} onClose={() => setShowEmotion(false)}>
                {guestEmotionOn.length > 0 && (
                    // 好幾個人：切換看每一位（主角在最前面）
                    <div className="flex flex-wrap gap-1.5 mb-3" data-testid="date-emotion-who">
                        {[{ id: null as string | null, name: char.name }, ...guestEmotionOn.map(g => ({ id: g.id as string | null, name: g.char.name }))].map(p => (
                            <button key={p.id ?? '__host'} type="button" onClick={() => setEmotionWho(p.id)}
                                className={`px-3 py-1 rounded-full text-xs border ${(emotionGuest ? emotionGuest.id : null) === p.id ? 'bg-stone-800 text-white border-stone-800' : 'bg-white text-stone-600 border-stone-200'}`}>
                                {p.name}
                            </button>
                        ))}
                    </div>
                )}
                {emotionGuest ? (
                    <EmotionStatusPanel key={emotionGuest.id} char={emotionGuest.char} alwaysShow onUpdate={emotionGuest.onChange} timeAt={emotionTimeAt} onClearBuffs={() => {
                        const cleared = { activeBuffs: [], buffInjection: '' };
                        if (emotionGuest.onChange) emotionGuest.onChange(cleared); else updateCharacter(emotionGuest.id, cleared);
                        setShowEmotion(false);
                        addToast('情緒狀態已重置', 'info');
                    }} />
                ) : (
                    <EmotionStatusPanel key="__host" char={emotionChar} alwaysShow onUpdate={onEmotionChange} timeAt={emotionTimeAt} onClearBuffs={() => {
                        const cleared = { activeBuffs: [], buffInjection: '' };
                        if (onEmotionChange) onEmotionChange(cleared); else updateCharacter(char.id, cleared);
                        setShowEmotion(false);
                        addToast('情緒狀態已重置', 'info');
                    }} />
                )}
            </Modal>

            {/* Exit Modal */}
            {onQuickLeave && (
                <DateQuickChatSheet
                    isOpen={showQuickChat}
                    onClose={() => setShowQuickChat(false)}
                    onPickChat={charId => { setShowQuickChat(false); onQuickLeave({ kind: 'chat', charId }); }}
                    onAllMessages={() => { setShowQuickChat(false); onQuickLeave({ kind: 'messages' }); }}
                />
            )}
            <Modal isOpen={showExitModal} title="暫時離開?" onClose={() => setShowExitModal(false)} footer={<div className="flex gap-3 w-full"><button onClick={() => setShowExitModal(false)} className="flex-1 py-3 bg-slate-100 rounded-2xl text-slate-600 font-bold">留在這裡</button><button onClick={handleExitClick} className="flex-1 py-3 bg-slate-800 text-white rounded-2xl font-bold">保存並退出</button></div>}>
                <div className="text-center text-slate-500 text-sm py-2 leading-relaxed">選擇“保存並退出”將保留當前對話進度。<br/>下次見面時，你可以選擇繼續話題。</div>
            </Modal>

            {/* Message Options Modal */}
            <Modal isOpen={modalType === 'options'} title="操作" onClose={() => setModalType('none')}>
                <div className="space-y-3">
                    <button onClick={() => {
                        if (selectedMessage) {
                            setIsBatchSelectMode(true);
                            setSelectedMsgIds(new Set([selectedMessage.id]));
                        }
                        setModalType('none');
                    }} className="w-full py-3 bg-slate-50 text-slate-700 font-medium rounded-2xl">多選</button>
                    <button onClick={() => {
                        if (selectedMessage) {
                            const clean = selectedMessage.role === 'user'
                                ? cleanUserTextForDisplay(selectedMessage.content || '')
                                : parseDateBody(splitObserve(selectedMessage.content || '').rest).map(line => line.text).join('\n');
                            navigator.clipboard.writeText(clean).then(() => addToast('已複製', 'success')).catch(() => addToast('複製失敗', 'error'));
                        }
                        setModalType('none');
                    }} className="w-full py-3 bg-slate-50 text-slate-700 font-medium rounded-2xl">複製文本</button>
                    {onCollectToBond && selectedMessage && (
                        <button onClick={() => { const id = selectedMessage.id; setModalType('none'); onCollectToBond([id]); }} className="w-full py-3 bg-[#f6f1e9] text-[#8c4a52] font-medium rounded-2xl">收存到羈絆</button>
                    )}
                    {!reader?.readOnly && (
                        <>
                            <button onClick={() => { onEditMessage(selectedMessage!); setModalType('none'); }} className="w-full py-3 bg-slate-50 text-slate-700 font-medium rounded-2xl">編輯內容</button>
                            <button onClick={() => { onDeleteMessage(selectedMessage!); setModalType('none'); }} className="w-full py-3 bg-red-50 text-red-500 font-medium rounded-2xl">刪除記錄</button>
                        </>
                    )}
                </div>
            </Modal>
        </div>
    );
};

export default DateSession;
