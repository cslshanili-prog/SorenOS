import { charSubtitle } from '../utils/charIdentity';
import { resolveCharCalendar } from '../utils/worldCalendar';
import { normalizeLibraryDescription } from '../utils/library';
import { dateChatApiFor, noteMeetingApi, type DateApiView } from '../utils/dateStoryApi';
import { loadCharacterContextMessages } from '../utils/chatContextRange';

import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { knowsPersona, lineArgOf, lineKey, lineMsgFields, lineOf, lineView, lineViewPersonaKey } from '../utils/chatLine';
import { bondIdForChar } from '../utils/bond/model';
import LinePersonaPicker from '../components/user/LinePersonaPicker';
import { useOS } from '../context/OSContext';
import { DB } from '../utils/db';
import { CharacterProfile, Message, DateState, AppID } from '../types';
import { appReturn, bondLaunch, dateJumpLaunch, dateOpenLaunch } from '../utils/appLaunch';
import { type DateOpeningMode, type DateMeetup, ApiMessage } from '../utils/datePrompts';
import DatePeekOpening from '../components/date/DatePeekOpening';
import DateQuickChatSheet from '../components/date/DateQuickChatSheet';
import { peekNameStyle } from '../utils/nameFit';
import { dateEmotionState, isDateEmotionIndependent, patchDateEmotion, patchMeetingGuestEmotion, runDateEmotionEval, withMeetingEmotion, withStoryEmotion } from '../utils/dateEmotion';
import { dateEmotionTime } from '../utils/emotionDecay';
import { rollbackAffinityForMessages } from '../utils/affinity/store';
import { affinityMacroValues } from '../utils/affinity/presetMacros';
import { expandGreeting, pickGreeting } from '../utils/dateExtras';
import { buildDateRecap, resolveDateSummaryApi, resolveDateSummaryConfig, runDateSummary, shouldAutoSummarize } from '../utils/dateSummary';
import { dropQueuedDateSummary, guestOutcomeText, resolveDatePalaceConfig, sendSummaryToUnsentGuests, type GuestPalaceOutcome } from '../utils/dateSummaryPalace';
import { extractDateStoryToPalace } from '../utils/dateStoryPalace';
import { formatStoryClock, makeDateClock, nextStoryTimeAfter, storyClock, storyTimeDraftBack, type DateClock } from '../utils/dateStoryTime';
import { extractTimeJumpTags, stripTimeJumpTags, jumpsOf } from '../utils/timeJump';
import { applyAiMeetingJump, applyMeetingJump, catchUpMeetingFollowers, chatCatchUpToMeeting, chatWithoutCatchUps, dropFollowerCatchUps, meetingFollowerLines, meetingJumps, meetingWithoutMessageJumps, undoMeetingJumpsForMessages, type MeetingFollowers } from '../utils/timeJumpRun';
import { settleLineChatTime } from '../utils/worldTime';
import { canCaptureDateMoment, captureDateMoment, describeMomentLock, paintDateMoment, reviseMomentScene, type MomentLock } from '../utils/dateMoment';
import DateMomentPage from '../components/date/DateMomentPage';
import { pickOptions, type ImageStylePick } from '../components/image/ImageStylePicker';
import { deleteBlobRefIfUnreferenced, getBlobForRef, isBlobRef, migrateDataUrlToRef } from '../utils/blobRef';
import { getLocalDateKey } from '../utils/localDate';
import { meetingClockTz } from '../utils/meetingPlace';
import { isOnlinePaused, pauseAmsgForStory, resumeAmsgAfterStory } from '../utils/dateOffline';
import { finishDateStoryWithSummary, markDateFinalInPalace, queueDateFinalForPalace, sendDateFinalToPalace, writeDateFinalSummary, type DatePalaceOutcome } from '../utils/dateStoryFinish';
import { deleteDateRow, deleteDateRows, editDateRowContent, loadJoinedMeetings, loadPlayThreadRows, mirrorIdsOnLine, saveDateRow } from '../utils/meetingMirrorRun';
import { arriveMeeting, isFictionMeeting, isGroupMeeting, isMultiMeeting, leaveMeeting, meetingCast, meetingOnStage, meetingThreadOf, meetingWithLabel, pendingArrival, undoCastChange } from '../utils/meetingCast';
import { affinityScopeOf, dateArrivalOf, dateCastChangeOf, dateOnStageOf, meetingStoryIdOf } from '../utils/meetingCastMeta';
import { needsTheaterArchive, recallTheaterArchive, withTheaterArchive } from '../components/date/theaterArchiveRecall';
import { meetingArrivalNoteFor, meetingAtStage, meetingNamesLabel, planMeetingReply } from '../utils/meetingPrompt';
import { extractCastTags } from '../utils/storyCast';
import { buildMeetingPeekPayload, buildMeetingPresetOpeningPayload, buildMeetingTurnPayload, meetingPresentFor, meetingTurnIsGroup, type MeetingMultiTurn, type MeetingTurnEnv } from '../components/date/meetingTurnRun';
import { writeMeetingPlayNotes, type MeetingPlayNotesTrigger } from '../components/date/meetingPlayNotesRun';
import { MEETING_PLAY_NOTE_EVERY, meetingPlayNotesAutoOn } from '../utils/meetingPlayMemory';
import { isPersonaSelection, presentStamps, type StoryPresent } from '../utils/storyPresence';
import { runMeetingEval } from '../components/date/meetingEvalRun';
import { buildNewDateStory, completeDateStory, DATE_STORY_UPDATED_EVENT, dateStoryLabel, discardDateStory, loadActiveDateStory, patchDateStory, migrateLegacyDateStory, startDateStory, storyTag, withStoryScenario } from '../utils/dateStory';
import StChatImport, { type StChatImportHandle } from '../components/date/StChatImport';
import { buildStChatJsonl, exportFileName } from '../utils/chatExport';
import { dateGreetingsOf } from '../utils/greetings';
import type { DateStory, DateStoryTime, MeetingArrival, StoryTheaterMaskSelection, UserProfile } from '../types';
import { meetingIdentityName, meetingLinePersonaKey, meetingPlayedCharacterIds, meetingPresenceSelections, meetingWriters, meetingYouLabel, presenceToStore, resolveMeetingPresence } from '../utils/meetingPresence';
import { applyRegexScripts, REGEX_PLACEMENT } from '../utils/meetingPreset/regex';
import { MEETING_PRESET_UPDATED_EVENT } from '../utils/meetingPreset/store';
import { keepSameRegexScripts } from '../utils/meetingPreset/edit';
import type { MeetingPresetGeneration, MeetingPresetRecord } from '../utils/meetingPreset/types';
import { processNewMessagesWithAutoArchive } from '../utils/memoryPalace/autoArchive';
import { prepareMeetingHistory } from '../utils/meetingHistoryView';
import type { PipelineResult } from '../utils/memoryPalace/pipeline';
import { incrementDigestRound, runCognitiveDigestion } from '../utils/memoryPalace';
import { getRoomLabel } from '../utils/memoryPalace/types';
import { safeFetchJson } from '../utils/safeApi';
import { appendDateRerollNote, contentFromDateRaw, dateReplyMeta, readDateReply, type DateReply } from '../utils/dateReply';
import { appendBeforePrefill } from '../utils/presetPrefill';
import { beginDateLive, clearDateLive, finishDateLive, pushDateLive, settleDateLive, type DateLiveKind } from '../utils/dateLive';
import { newDisplaySeed } from '../utils/meetingPreset/seed';
import { isStreamRejection, markDateStreamUnsupported, shouldStreamDate } from '../utils/dateStream';
import { displaySeedOf } from '../utils/dateDisplayParts';
import Modal from '../components/os/Modal';
import ExpandableTextarea from '../components/common/ExpandableTextarea';
import TokenImg from '../components/os/TokenImg';
import DateSession from '../components/date/DateSession';
import DateSettings from '../components/date/DateSettings';
import { armDateResumeAttempt, clearDateResumeAttempt, takeCrashedDateResume } from '../utils/dateSessionRecovery';
import { BookOpen, Sparkle, CaretLeft, GearSix } from '@phosphor-icons/react';
import { CharacterGroupFilterBar, filterCharactersByGroup, GROUP_FILTER_ALL } from '../components/character/CharacterGroupFilter';
import { trimHistoryThrough } from '../utils/dateSessionHistory';
import { trackEvent } from '../utils/analytics';
import { markAmsgStateDirty } from '../utils/amsgStateSync';
import { bridgeOf, type DateBridgeMeta } from '../utils/storyBridge';
import { materializeVisionDescriptions } from '../utils/visionApi';
import { shareOrDownloadBlob, shareOrDownloadFile } from '../utils/shareExport';
import { buildInPersonContinueInstruction, buildSpectateContinueInstruction } from '../utils/meetingContinue';
import { globalPersonaKey, personaNameForKey, profileForPersonaKey, REAL_IDENTITY_PERSONA_ID, resolveUserProfileForChar } from '../utils/userPersona';
import { dateSuspend, dateInflight, datePeekRuns, type DateQuickLeaveTarget, type DatePeekContext, type DatePeekOutcome, type SuspendedDate } from '../utils/dateSuspend';
import { chatReturnTarget } from '../utils/chatReturnTarget';
import {
    advanceSARModuleAfterReply,
    createSARModuleEventMeta,
    createSARModuleSurfaceMeta,
    getSARModuleRuntimePlan,
    parseSARModuleReply,
} from '../utils/vrWorld/sarModuleRuntime';
import { makeDateHistoryFileName } from '../utils/dateHistory';
import { theaterStoryId } from '../utils/theaterMigration';
import { buildDateStoryList, chapterBreaks, formatStoryListExport, itemOfMessage, joinedHostOf, storyStatusText, type DateStoryListItem, type DateStoryListStatus } from '../utils/dateStoryList';
import DateStoryListPage, { StoryExportModal, StoryRenameModal, type StoryExportFormat } from '../components/date/DateStoryListPage';
import { deleteListItems, mergeListItems, renameListItem } from '../components/date/dateStoryListRun';
import DateStorySummaryPage from '../components/date/DateStorySummaryPage';
import MeetingAddPage, { type MeetingAddRequest } from '../components/date/MeetingAddPage';
import CharacterCard from '../components/chat/CharacterCard';
import type { MeetingActorView, MeetingGuestEmotion } from '../components/date/DateSession';
import type { EmotionState } from '../utils/emotionApply';
import { joinProposalOf } from '../utils/companionToStoryMeta';
import { buildJoinRule, extractJoinTags, joinCandidates, joinProposalPool, resolveJoinProposal, stripJoinTags } from '../utils/companionToStory';
import { listDateLabel } from '../utils/dateStoryList';
import { buildDirectFirstTurnNote, buildDirectStartInstruction, canDiscardDirectStory, currentSessionMessages, DIRECT_OPENING_META, entryChoiceFor, entryChoiceLabel, isDirectFirstTurn, loadRememberedEntry, rememberEntry, type DateEntryChoice } from '../utils/dateEntry';
import { generateDateReplyDrafts, type DraftYou } from '../utils/dateReplyDrafts';
import DateEntryPage from '../components/date/DateEntryPage';
import { MeetingPresencePickerPage } from '../components/date/MeetingPresencePicker';
import { useMeetingMasks } from '../components/date/meetingMasks';
import { BUILTIN_PRESET, sceneDefault } from '../utils/presetBinding';

import { bondById, bondForChar } from '../utils/bond/registry';
import { updateBond } from '../utils/bond/store';
import { withOutputEvent } from '../utils/bond/output';
import { bondFinalLock } from '../utils/bond/prompt';
/** 上次自己選的開場方式（赴約那次臨時用的「我走過去」不算；直接見面不寫開場，感知時當成我走過去）。 */
/** 生成中顯示這一則（utils/dateLive.ts）：開場還是回覆、亂數種子、誰（感知時可能還不是目前選的角色）、這輪要不要藏正文 */
interface DateLiveRequest { kind: DateLiveKind; seed: number; char?: CharacterProfile; hide?: boolean }

const loadRememberedOpening = (): DateOpeningMode => (loadRememberedEntry() === 'invite' ? 'invite' : 'approach');

const DateApp: React.FC = () => {
    const { closeApp, openApp, characters: rawCharacters, activeCharacterId, setActiveCharacterId, setActivePersonaId, apiConfig, addToast, updateCharacter: updateCharacterRaw, activeLineFor, updateLine, personaLinesEnabled, updateUserProfile, virtualTime, userProfile, userProfileBase, memoryPalaceConfig, remoteVectorConfig, dateAutoStartCharId, dateAutoStartMeetup, consumeDateAutoStart, characterGroups, groups, realtimeConfig, apiPresets } = useOS();

    // 關係線（plans/persona-line-batch1-2.md）：見面裡的角色一律是「現在的我」那條線的視圖——
    // 讀到的見面存檔、故事、設定都是那條線的；讀寫見面訊息用 lineArgOf / lineMsgFields；
    // 改角色卡走下面的 updateCharacter（寫到那條線上）。
    const characters = useMemo(() => rawCharacters.map(c => lineView(c, activeLineFor(c))), [rawCharacters, activeLineFor]);
    const charactersForLineRef = useRef(characters);
    charactersForLineRef.current = characters;
    const updateCharacter = useCallback((id: string, updates: Parameters<typeof updateCharacterRaw>[1]) => {
        const view = charactersForLineRef.current.find(c => c.id === id);
        return view ? updateLine(view, updates) : updateCharacterRaw(id, updates);
    }, [updateLine, updateCharacterRaw]);

    // 是否由聊天「見面」按鈕進入：為真時，退出見面流程回到聊天而非見面選擇頁/桌面。
    // 用本地 state（而非 context）承載：DateApp 切走即卸載，標記隨之消失，不會洩漏到
    // 之後從桌面直接打開的見面會話裡。
    const [cameFromChat, setCameFromChat] = useState(false);

    // 見面中途走開（docs/date-quick-leave.md）：掛著的那場在這次打開時直接接回去，不經過選角色和「繼續上次」。
    const [resuming, setResuming] = useState(() => !!dateSuspend.get());
    // 走開時還在生成的那一輪：回來後畫面接著等它落定
    const [resumeTyping, setResumeTyping] = useState(false);
    const mountedRef = useRef(true);
    // 卸載時判斷要不要掛起：會話階段、不是主動退出的才掛
    const leavingOnPurposeRef = useRef(false);

    // 記憶宮殿（與聊天側共用同一套上下文：同 charId、同高水位線）
    // 見面流也需要在 AI 回覆後跑一次緩衝區檢查 + 自動歸檔，否則只有"讀"沒有"寫"。
    const [memoryPalaceStatus, setMemoryPalaceStatus] = useState<string>('');
    const [memoryPalaceResult, setMemoryPalaceResult] = useState<PipelineResult | null>(null);
    const memoryPalaceStatusRef = useRef(memoryPalaceStatus);
    memoryPalaceStatusRef.current = memoryPalaceStatus;

    // characters ref：見面 hook 跑完後用戶可能已經在 MemoryPalaceApp 裡關掉了宮殿，
    // 直接閉包裡的 charForHook 是回覆開始時捕獲的，會讀到 stale memoryPalaceEnabled=true。
    const charactersRef = useRef(characters);
    charactersRef.current = characters;
    
    // Modes: 'select' -> 'entry'（三張票，utils/dateEntry.ts）-> 'peek' -> 'session' | 'settings' | 'history'
    const [mode, setMode] = useState<'select' | 'entry' | 'peek' | 'session' | 'settings' | 'history'>('select');
    // Track previous mode for Settings back navigation
    const [previousMode, setPreviousMode] = useState<'select' | 'entry' | 'peek'>('select');
    const modeRef = useRef(mode);
    modeRef.current = mode;
    const previousModeRef = useRef(previousMode);
    previousModeRef.current = previousMode;

    // 選擇頁分頁（6 個角色一頁，橫向翻頁）
    const SELECT_PAGE_SIZE = 6;
    const DATE_SESSION_MESSAGE_LIMIT = 220;
    const pagerRef = useRef<HTMLDivElement>(null);
    const [selectPage, setSelectPage] = useState(0);
    const [selectGroupId, setSelectGroupId] = useState(GROUP_FILTER_ALL); // 選擇頁的分組篩選
    const onPagerScroll = () => {
        const el = pagerRef.current;
        if (!el || el.clientWidth === 0) return;
        const p = Math.round(el.scrollLeft / el.clientWidth);
        setSelectPage(prev => (prev === p ? prev : p));
    };
    const goSelectPage = (pi: number) => {
        const el = pagerRef.current;
        if (!el) return;
        el.scrollTo({ left: pi * el.clientWidth, behavior: 'smooth' });
    };

    const [peekStatus, setPeekStatus] = useState<string>('');
    // 開場用預設生成時的原文、思考、預設名（utils/dateReply.ts），存開場那則時一起寫進 metadata
    const [peekMeta, setPeekMeta] = useState<Record<string, any> | undefined>(undefined);
    const [peekLoading, setPeekLoading] = useState(false);
    
    // 見面記錄（plans/date-story-list.md）：整條線的見面訊息＋故事，一場一列；點一場用見面畫面讀
    const [listMessages, setListMessages] = useState<Message[]>([]);
    const [listStories, setListStories] = useState<DateStory[]>([]);
    const [listLoading, setListLoading] = useState(false);
    const [listOrder, setListOrder] = useState<'newest' | 'oldest'>('newest');
    const stChatImportRef = useRef<StChatImportHandle>(null);
    const [historyBusy, setHistoryBusy] = useState(false);
    /** 正在讀的那一場（清單上的 key）；從羈絆、記憶宮殿跳回來時帶要捲到的那則 */
    const [readerKey, setReaderKey] = useState<string | null>(null);
    const [readerFocusId, setReaderFocusId] = useState<number | null>(null);
    const [readerPanel, setReaderPanel] = useState<null | 'summary' | 'rename' | 'export'>(null);
    
    // Resume Logic State
    const [pendingSessionChar, setPendingSessionChar] = useState<CharacterProfile | null>(null);

    // --- NEW: Editing State lifted to here for DB sync ---
    const [dateMessages, setDateMessages] = useState<Message[]>([]);
    // 這一窗讀回來了沒（直接見面「還一則都沒有」要等讀完才算，免得接著上次時閃一下空畫面的提示）
    const [dateMessagesReady, setDateMessagesReady] = useState(false);
    // 閱讀模式「加載更早」用：當前查詢 limit 與「庫裡已經沒有更早的了」。
    const [dateLoadLimit, setDateLoadLimit] = useState(DATE_SESSION_MESSAGE_LIMIT);
    const [dateHistoryReachedEnd, setDateHistoryReachedEnd] = useState(false);
    const [hasSavedOpening, setHasSavedOpening] = useState(false);
    // 開場方式：我走過去／讓 ta 來找我（2026-10-12）。記住上次選的。
    const [openingMode, setOpeningMode] = useState<DateOpeningMode>(loadRememberedOpening);
    // 入口那頁選中的票（utils/dateEntry.ts）；從入口確認進去的感知，返回時回到入口
    const [entryChoice, setEntryChoice] = useState<DateEntryChoice>(loadRememberedEntry);
    // 入口底下的「場景與微調」頁（components/date/DateSceneTunePage.tsx）開著沒：去見面設定再回來還停在那頁
    const [entryTuneOpen, setEntryTuneOpen] = useState(false);
    // 入口選的「一起見面」（plans/meeting-merge.md 第 6 節）：主角以外的人；感知開場、走過去開的那場、直接見面都帶這份名單
    // 赴約、從劇情帶過來的不經過入口，一律清掉
    const [entryGuests, setEntryGuestsState] = useState<string[]>([]);
    const entryGuestsRef = useRef<string[]>([]);
    const setEntryGuests = (ids: string[]) => { entryGuestsRef.current = ids; setEntryGuestsState(ids); };
    // 入口選的在場的你（plans/meeting-merge.md 7.2）：沒有＝這條線那張卡一位（一對一）；[]＝旁觀。赴約、從劇情帶過來的一律清掉
    const [entryPresence, setEntryPresenceState] = useState<StoryTheaterMaskSelection[] | undefined>(undefined);
    const entryPresenceRef = useRef<StoryTheaterMaskSelection[] | undefined>(undefined);
    const setEntryPresence = (v: StoryTheaterMaskSelection[] | undefined) => { entryPresenceRef.current = v; setEntryPresenceState(v); };
    // 入口選了「演一場戲」（plans/meeting-merge.md 7.3）：沒有＝真的見面；開始後不能改。赴約、從劇情帶過來的一律清掉
    const [entryPlay, setEntryPlayState] = useState<{ carryMemory: boolean } | undefined>(undefined);
    const entryPlayRef = useRef<{ carryMemory: boolean } | undefined>(undefined);
    const setEntryPlay = (v: { carryMemory: boolean } | undefined) => { entryPlayRef.current = v; setEntryPlayState(v); };
    // 原創人物（面具）：演的那場在場的你可以選，跟劇情共用（選人頁新建、改了會廣播，這裡跟著重讀）
    const meetingMasks = useMeetingMasks();
    const peekFromEntryRef = useRef(false);
    // 切換開場方式時舊的感知請求晚回來不能蓋掉新的
    const peekRequestRef = useRef(0);
    // 開場生成中的那個請求：離開、重新感知、換開場方式時真的中止它（不只是丟掉結果），免得白燒一次
    const peekAbortRef = useRef<AbortController | null>(null);
    // 這次感知是誰的、在什麼情境下開的：走開時掛起（開場照樣寫完，utils/dateSuspend.ts 的 datePeekRuns），回來照它擺回去
    const peekCharIdRef = useRef<string | null>(null);
    const peekContextRef = useRef<DatePeekContext | null>(null);
    // 從角色的見面邀請卡赴約時帶過來的約定；這一次見面的開場都照它寫，換角色就清掉
    const [peekMeetup, setPeekMeetup] = useState<DateMeetup | null>(null);
    /** 感知用的時鐘：照「下一場故事」的設定 */
    const peekClockFor = (c: CharacterProfile) => makeDateClock(c, null);
    // 用開場白庫開場時，這次挑到的是哪一條（重新感知就換一條）
    const [peekGreetingId, setPeekGreetingId] = useState<string | undefined>(undefined);
    // 這個角色進行中的線下故事（見 utils/dateStory.ts）；ref 給存訊息時讀最新的
    const [activeStory, setActiveStoryState] = useState<DateStory | null>(null);
    const activeStoryRef = useRef<DateStory | null>(null);
    const setActiveStory = (story: DateStory | null) => { activeStoryRef.current = story; setActiveStoryState(story); };
    // 「發現進度」彈窗：進行中的那場、是否在問「要結束這段嗎」
    const [pendingStory, setPendingStory] = useState<DateStory | null>(null);
    const [confirmEndStory, setConfirmEndStory] = useState(false);
    // 完結故事：正在寫整場總結時擋住按鈕；會話裡的「完結故事」確認窗
    const [finishingStory, setFinishingStory] = useState(false);
    const [showFinishModal, setShowFinishModal] = useState(false);
    // 會話卸載時會把手上的角色資料連存檔寫回庫；完結後離開要擋掉，不然進行中的故事又被寫回去
    const suppressSessionSaveRef = useRef(false);

    // Edit Modal State
    const [isEditModalOpen, setIsEditModalOpen] = useState(false);
    const [editTargetMsg, setEditTargetMsg] = useState<Message | null>(null);
    const [editContent, setEditContent] = useState('');

    const char = characters.find(c => c.id === activeCharacterId);
    // 這場見面的時間跳轉（閱讀視圖的分隔線；列表有記住，別每次重畫都給新陣列）
    const sessionTimeJumps = useMemo(
        () => (char && activeStory ? meetingJumps(char, activeStory).filter(j => !j.storyId || j.storyId === activeStory.id) : []),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [char?.chatTime, activeStory?.id, activeStory?.time],
    );
    const sessionCharRef = useRef<{ id: string; name: string } | null>(null);
    if (mode === 'session' && char) sessionCharRef.current = { id: char.id, name: char.name };
    const cameFromChatRef = useRef(cameFromChat);
    cameFromChatRef.current = cameFromChat;

    // 會話中被卸載（回桌面、去私聊、來電、點通知跳走……），又不是點「保存並退出」或完結：掛起
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            if (leavingOnPurposeRef.current) return;
            const current = sessionCharRef.current;
            if (modeRef.current === 'session' && current) {
                dateSuspend.suspend({ charId: current.id, charName: current.name, cameFromChat: cameFromChatRef.current });
                return;
            }
            // 感知頁（或從感知頁點進見面設定）走開：開場是模型在寫的就不中止，掛起來，寫好了頂端那條會說
            const inPeek = modeRef.current === 'peek' || (modeRef.current === 'settings' && previousModeRef.current === 'peek');
            const peekCharId = peekCharIdRef.current;
            const peekCtx = peekContextRef.current;
            const peekChar = peekCharId ? charactersRef.current.find(c => c.id === peekCharId) : undefined;
            if (inPeek && peekChar && peekCtx && datePeekRuns.get(peekChar.id)) {
                dateSuspend.suspend({ charId: peekChar.id, charName: peekChar.name, cameFromChat: cameFromChatRef.current, phase: 'peek', peek: peekCtx });
                trackEvent('见面开场离开不中止', { 开场: datePeekRuns.get(peekChar.id)?.outcome ? '已写好' : '还在写' });
            }
        };
    }, []);

    // 這個角色見面用的預設：角色自己選的 > 預設 App 的見面場景預設 > 內建（utils/presetBinding.ts）。
    // 預設在別處被改過會發事件，這裡重讀；正則內容沒變就沿用原本的陣列（keepSameRegexScripts），
    // 見面畫面的顯示快取才不會整串重算、裝飾卡片不會重建。
    const [activePreset, setActivePreset] = useState<MeetingPresetRecord | null>(null);
    /** 照優先順序找；選的那份被刪了就往下一層退 */
    const loadPresetFor = async (c: CharacterProfile): Promise<MeetingPresetRecord | null> => {
        const tryLoad = async (id: string | undefined) => (id ? (await DB.getMeetingPreset(id).catch(() => undefined)) || null : null);
        const own = c.dateMeetingPresetId;
        if (own === BUILTIN_PRESET) return null;
        const fromOwn = await tryLoad(own);
        if (fromOwn) return fromOwn;
        const def = sceneDefault(userProfileBase, 'date');
        return def && def !== BUILTIN_PRESET ? tryLoad(def) : null;
    };
    const presetKey = `${char?.dateMeetingPresetId || ''}|${sceneDefault(userProfileBase, 'date') || ''}`;
    useEffect(() => {
        let cancelled = false;
        const load = () => {
            if (!char) { setActivePreset(null); return; }
            loadPresetFor(char).then(record => { if (!cancelled) setActivePreset(prev => keepSameRegexScripts(prev, record)); }).catch(() => {});
        };
        load();
        window.addEventListener(MEETING_PRESET_UPDATED_EVENT, load);
        return () => { cancelled = true; window.removeEventListener(MEETING_PRESET_UPDATED_EVENT, load); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [char?.id, presetKey]);
    // 見面跟隨「個人檔案 → 分角色身份指定」——見面跟私聊/查手機/記憶宮殿是同一種
    // "你與這個角色的關係"，不單獨開一套指定入口，避免同一個角色在不同場景裡認出不同的你。
    const dateUserProfile = useMemo(
        () => char ? resolveUserProfileForChar(userProfileBase, char) : userProfile,
        [char, userProfileBase, userProfile],
    );
    /** 見面記錄裡多人那場的頭像與名字 */
    const listPeople = useMemo(
        () => new Map(characters.map(c => [c.id, { name: c.name, avatar: c.avatar }] as const)),
        [characters],
    );
    const storyItems = useMemo(
        () => buildDateStoryList(listMessages, listStories, char?.activeDateStoryId, listOrder, s => characters.find(c => c.id === s.charId)),
        [listMessages, listStories, char?.activeDateStoryId, listOrder, characters],
    );
    const readerItem = readerKey ? storyItems.find(item => item.key === readerKey) ?? null : null;
    // 好幾個人的見面：其他人的私聊也跟著這場的時間走（utils/timeJumpRun.ts 的 meetingFollowerLines，2026-12-23 Liora）
    const rawCharactersRef = useRef(rawCharacters);
    rawCharactersRef.current = rawCharacters;
    const followersOf = (story: DateStory | null | undefined): MeetingFollowers | undefined => {
        const lines = meetingFollowerLines(story, rawCharactersRef.current, userProfileBase);
        return lines.length ? { lines, updateLine } : undefined;
    };
    /** 照訊息記的那場找故事：進行中那場、閱讀中那場、見面記錄裡的 */
    const followersOfStoryId = (storyId: string | undefined): MeetingFollowers | undefined => {
        if (!storyId) return undefined;
        const story = activeStoryRef.current?.id === storyId ? activeStoryRef.current
            : readerItem?.story?.id === storyId ? readerItem.story
                : storyItems.find(item => item.story?.id === storyId)?.story;
        return followersOf(story);
    };
    const readerChapters = useMemo(() => chapterBreaks(readerItem?.story, readerItem?.messages || []), [readerItem]);
    // 被找去的多人見面（plans/meeting-merge.md）：原文在主角線上，讀的時候照主角那場（角色、預設、時間）
    const readerHostId = char && readerItem ? joinedHostOf(readerItem, char.id, lineOf(char)) : undefined;
    // 主角那場掛的那條線（主角別條線那場、被找去的那場都照它：預設、時間跟著那條線）
    const readerHost = useMemo(() => {
        const raw = readerHostId ? rawCharacters.find(c => c.id === readerHostId) : undefined;
        return raw && readerItem?.story ? lineView(raw, { charId: raw.id, ...(readerItem.story.personaKey ? { personaKey: readerItem.story.personaKey } : {}) }) : raw;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [readerHostId, rawCharacters, readerItem?.story?.id, readerItem?.story?.personaKey]);
    const readerJumps = useMemo(
        () => {
            const owner = readerHost || char;
            return owner && readerItem?.story ? meetingJumps(owner, readerItem.story).filter(j => !j.storyId || j.storyId === readerItem.story!.id) : [];
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [char?.chatTime, readerHost?.chatTime, readerItem?.story],
    );
    // 被找去的那場用主角的見面預設顯示（正則照主角那場跑）
    const [readerHostPreset, setReaderHostPreset] = useState<MeetingPresetRecord | null>(null);
    useEffect(() => {
        if (!readerHost) { setReaderHostPreset(null); return; }
        let cancelled = false;
        loadPresetFor(readerHost).then(record => { if (!cancelled) setReaderHostPreset(record); }).catch(() => {});
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [readerHost?.id, readerHost?.dateMeetingPresetId]);

    // 見面消息和普通聊天共用同一份歷史，也就是主動消息 2.0 雲端快照（fire_pack）的素材。
    // 每次落庫 / 刪改後打一次髒：中途殺 App 時這一場見面就不會在雲端整個丟掉，刪改過的
    // 內容也不會被角色到點又提一遍。快照裡的消息在上傳時從 DB 重讀，打髒本身很便宜。
    const markDateTurnDirty = (target = char) => {
        if (!target) return;
        markAmsgStateDirty({ char: target, userProfile: resolveUserProfileForChar(userProfileBase, target), groups, realtimeConfig });
    };

    // 演的那場（plans/meeting-merge.md 7.3）：這場的訊息在演戲線程（meet-play:<故事 id>），不在誰的線上
    const storyLineArg = (c: CharacterProfile, story: DateStory | null | undefined) =>
        story && isFictionMeeting(story) && story.charId === c.id ? meetingThreadOf(story) : lineArgOf(c);
    /** 這條線進行中的那場是演的：回那場（手上那份還沒讀回來就讀庫） */
    const playStoryOf = async (view: CharacterProfile | undefined): Promise<DateStory | null> => {
        const id = view?.activeDateStoryId;
        if (!id) return null;
        const cur = activeStoryRef.current;
        const story = cur?.id === id ? cur : await DB.getDateStory(id).catch(() => undefined);
        return story && isFictionMeeting(story) && story.charId === view?.id ? story : null;
    };
    /** 組提示詞的訊息：演的那場再補上演戲線程裡這場的那幾則（多人那套只從這裡挑這場的正本） */
    const withPlayRows = async (msgs: Message[], story: DateStory | null | undefined): Promise<Message[]> => {
        if (!story || !isFictionMeeting(story)) return msgs;
        const rows = await DB.getRecentMessagesByCharIdAndSource(meetingThreadOf(story), 'date', 2000).catch(() => [] as Message[]);
        const seen = new Set(msgs.map(m => m.id));
        return [...msgs, ...rows.filter(m => !seen.has(m.id)).sort((a, b) => a.timestamp - b.timestamp || a.id - b.id)];
    };

    const loadRecentDateMessages = async (charId: string, limit = DATE_SESSION_MESSAGE_LIMIT) => {
        const view = charactersForLineRef.current.find(c => c.id === charId);
        const play = await playStoryOf(view);
        const [own, played] = await Promise.all([
            DB.getRecentMessagesByCharIdAndSource(view ? lineArgOf(view) : charId, 'date', limit),
            play ? DB.getRecentMessagesByCharIdAndSource(meetingThreadOf(play), 'date', limit).catch(() => [] as Message[]) : Promise.resolve([] as Message[]),
        ]);
        const all = [...own, ...played].sort((a, b) => a.timestamp - b.timestamp || a.id - b.id);
        return played.length ? all.slice(-limit) : all;
    };

    // 「幫我回覆」（utils/dateReplyDrafts.ts）：只看這一場，套上預設「只改送出」的正則，跟主模型看到的一樣
    const requestDateReplyDrafts = async (partial: string, writerKeys?: string[]): Promise<string[]> => {
        if (!char) throw new Error('沒有見面對象');
        trackEvent('打开见面回复草稿');
        const story = activeStoryRef.current;
        const recent = await loadRecentDateMessages(char.id).catch(() => dateMessages);
        const session = currentSessionMessages(recent, { storyId: story?.id });
        // depthOffset 1：主模型送出時你那句才是最新一則，草稿看到的要跟它一樣
        const history = await prepareMeetingHistory(session, char, dateUserProfile?.name, { skipStoryId: story?.id, depthOffset: 1 }).catch(() => session);
        return generateDateReplyDrafts({
            char,
            user: dateUserProfile,
            apiConfig,
            lightLLM: memoryPalaceConfig?.lightLLM,
            messages: history,
            partial,
            scenario: story ? story.scenario : char.dateScenario,
            firstTurn: isDirectFirstTurn(story, recent),
            // 好幾個人的見面、好幾個你、旁觀：知道這場有誰、現在誰在場、這段是誰寫的（plans/meeting-merge.md 第 5 節、7.2）
            meeting: meetingTurnIsGroup(turnEnv(), story, char) ? (() => {
                const present = meetingPresentFor(turnEnv(), story, char);
                const line = meetingLinePersonaKey(story, char, userProfileBase);
                const youOf = (p: StoryPresent): DraftYou => ({ name: p.name, bio: p.description || undefined, line: p.personaKey === line || undefined });
                return {
                    hostId: char.id,
                    names: Object.fromEntries(meetingCast(story).map(id => [id, id === char.id ? char.name : (rawCharacters.find(c => c.id === id)?.name || '')]).filter(([, name]) => name)),
                    onStage: meetingOnStage(story).flatMap(id => {
                        const c = id === char.id ? char : rawCharacters.find(x => x.id === id);
                        return c ? [c] : [];
                    }),
                    you: present?.map(youOf),
                    writers: present && present.length >= 2 ? meetingWriters(present, writerKeys).map(youOf) : undefined,
                };
            })() : undefined,
        });
    };

    // --- Data Loading ---
    const loadDateMessages = async (limit = dateLoadLimit) => {
        if (char) {
            // 見面記錄只取最近窗口，不再把該角色全部聊天 getAll 進內存。
            // TODO(date-assets): 後續把角色立繪/背景本體遷到 assets store 後，這裡還能再把 limit 放寬。
            const filtered = await loadRecentDateMessages(char.id, limit);
            setDateMessages(filtered);
            setDateMessagesReady(true);
            // 拿回來的比要的少 = 庫裡的見面記錄已經取完，閱讀模式不用再往前翻了。
            setDateHistoryReachedEnd(filtered.length < limit);
            
            // 檢查數據庫中是否已經包含當前的 peekStatus（通過內容比對），避免重複保存
            if (peekStatus && filtered.some(m => m.content === peekStatus && m.role === 'assistant')) {
                setHasSavedOpening(true);
            }
        }
    };

    useEffect(() => {
        if (char && mode === 'session') {
            setDateMessagesReady(false);
            // 進會話 / 換角色都從初始窗口重來。limit 必須顯式傳：setState 是異步的，
            // 靠 dateLoadLimit 閉包會讀到上一個角色翻開的深度，和重置後的 state 對不上。
            setDateLoadLimit(DATE_SESSION_MESSAGE_LIMIT);
            setDateHistoryReachedEnd(false);
            loadDateMessages(DATE_SESSION_MESSAGE_LIMIT);
        }
    }, [char, mode]);


    /** 閱讀模式要更早的記錄：limit 遞增重取（反向游標，limit 越大夠得越遠）。 */
    const handleLoadMoreDateHistory = async (nextLimit: number) => {
        setDateLoadLimit(nextLimit);
        await loadDateMessages(nextLimit);
    };

    // 見面「繼續上次」崩潰自愈：若上次恢復會話時把 iOS WebKit 內容進程撐崩了
    // (表現為反覆灰屏/白屏「此網頁反覆出現問題」，非可捕獲的 JS 異常)，那份重快照
    // 的哨兵會殘留到本次進見面。這裡檢出後丟棄有毒的 savedDateState（僅清恢復快照，
    // 消息歷史不動），避免用戶永久卡在閃退死循環裡。只在 DateApp 掛載時跑一次。
    useEffect(() => {
        const crashedCharId = takeCrashedDateResume();
        if (!crashedCharId) return;
        const crashed = characters.find(c => c.id === crashedCharId);
        trackEvent('检出见面存档崩溃并清理', { 处理结果: crashed?.savedDateState ? '已清理存档' : '无存档可清' });
        if (crashed?.savedDateState) {
            updateCharacter(crashedCharId, { savedDateState: undefined });
            addToast('上次見面異常退出，已清理存檔，可重新開始', 'info');
        }
    }, []); // 僅掛載時檢查一次

    // --- Navigation Helpers ---
    /** 開場還在生成就離開：作廢這一次（晚到的結果不落地）、中止請求、收掉「正在感知」 */
    const cancelPeek = () => {
        peekRequestRef.current += 1;
        peekAbortRef.current?.abort();
        peekAbortRef.current = null;
        // 走開又回來的那次：請求掛在 datePeekRuns，從那裡中止
        if (peekCharIdRef.current) datePeekRuns.cancel(peekCharIdRef.current);
        peekCharIdRef.current = null;
        peekContextRef.current = null;
        setPeekLoading(false);
    };

    const handleBack = () => {
        if (mode === 'peek') {
            // 生成到一半也能走：作廢這一次、中止請求，回上一頁
            cancelPeek();
            setPeekStatus('');
            // 從入口選票進來的：回到三張票那頁，換一種見面方式
            if (peekFromEntryRef.current) { setMode('entry'); return; }
            // 來自聊天：從感知頁退出直接回聊天，不落在見面選擇頁
            if (cameFromChat) { returnToChat(); return; }
            setMode('select');
        } else if (mode === 'entry') {
            peekFromEntryRef.current = false;
            if (cameFromChat) { returnToChat(); return; }
            setMode('select');
        } else if (mode === 'history') {
            setMode('select');
        } else closeApp();
    };

    const formatTime = () => `${virtualTime.hours.toString().padStart(2, '0')}:${virtualTime.minutes.toString().padStart(2, '0')}`;

    /**
     * 這一場用的模型（utils/dateStoryApi.ts，2026-12-29 Liora：入口、見面設定就能選，只管這一場）：
     * 有進行中的故事看那場選的；還沒開故事（感知頁寫開場）看入口選的下一場；沒選＝私聊的對話模型（沒設就是主 API）。
     * 每次送出前從庫裡讀那場，見面設定剛改的下一句就生效。
     */
    const meetingApiView = async (c: CharacterProfile): Promise<DateApiView> => {
        const liveC = charactersRef.current.find(x => x.id === c.id) || c;
        const story = await loadActiveDateStory(liveC).catch(() => null);
        return dateChatApiFor(liveC, story, apiConfig, apiPresets || []);
    };
    /** 總結、演後筆記沒設記憶副 API 時退回的那組：那一場選的模型 */
    const summaryFallbackOf = (c: CharacterProfile, story: DateStory | null | undefined) =>
        dateChatApiFor(c, story ?? null, apiConfig, apiPresets || []).api;

    // peek / send / reroll 共用的 LLM 調用（提示詞構建統一在 utils/datePrompts.ts）
    // 用這一場的模型（上面的 meetingApiView）：沒選就跟私聊同一個「對話模型」，沒設才落到全局 API
    // 生成中的那一則放在 utils/dateLive.ts（照角色存、離開再回來還看得到），畫面照寫完的樣子顯示；
    // 寫完不清，等正式那則落庫換上去（呼叫的地方 settleDateLive）
    // 見面預設串流（utils/dateStream.ts）：中轉不收就當場改成不串流再送一次、記住這組 API
    // bondLock：好幾個人的見面換成在場每一位的關係底線（utils/bond/scene.ts），沒給照主角那條
    // prefill：自訂預設的預填（messages 最後一則）；底線插在它前面，預填留在最後（utils/presetPrefill.ts）
    const callLLMReply = async (messages: ApiMessage[], temperature: number, generation?: MeetingPresetGeneration, signal?: AbortSignal, live?: DateLiveRequest, bondLockOverride?: string, prefill?: ApiMessage): Promise<DateReply> => {
        const target = live?.char ?? char;
        const view = target ? await meetingApiView(target) : null;
        const chatApi = view ? view.api : apiConfig;
        // 這場選了別的模型：記給攔截器，掛了先退回對話模型再退主 API（utils/apiFailover.ts 的 date 那一層）
        if (target) noteMeetingApi(target.id, view);
        const seed = live?.seed ?? newDisplaySeed();
        const liveId = live && target ? target.id : null;
        // 羈絆的關係底線（友情、親情）：貼在最後，預設蓋不掉（plans/bond-batch1.md 2.2）
        const bondLock = bondLockOverride !== undefined
            ? bondLockOverride
            : target ? bondFinalLock(bondForChar(target), resolveUserProfileForChar(userProfileBase, target).name) : '';
        if (bondLock) messages = appendBeforePrefill(messages, [{ role: 'system', content: bondLock } as ApiMessage], prefill);
        const startedAt = Date.now();
        let firstTokenAt: number | undefined;
        let firstReasoningAt: number | undefined;
        const send = (stream: boolean) => safeFetchJson(`${chatApi.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${chatApi.apiKey}` },
            ...(signal ? { signal } : {}),
            body: JSON.stringify({
                model: chatApi.model,
                messages,
                // 用自訂預設時，生成參數照預設（沒填的項目照舊）
                temperature: generation?.temperature ?? temperature,
                ...(generation?.topP !== undefined ? { top_p: generation.topP } : {}),
                ...(generation?.frequencyPenalty ? { frequency_penalty: generation.frequencyPenalty } : {}),
                ...(generation?.presencePenalty ? { presence_penalty: generation.presencePenalty } : {}),
                // max_tokens 是 Claude 原生 API 的必填字段；缺了它，糯米機/Csy 等
                // OpenAI→Claude 中轉會被上游打回，再包成 502 / bad_response_status_code。
                // 與私聊 (useChatAI.ts) 對齊，統一帶 8000（預設有填就照預設）。
                max_tokens: generation?.maxTokens || 8000,
                stream,
                ...(stream ? { stream_options: { include_usage: true } } : {}),
            })
        }, 0, 0, { appName: '見面', charId: target?.id, charName: target?.name, purpose: live?.kind === 'opening' ? '見面開場' : '見面回覆' }, stream ? {
            onDelta: (_delta, full) => {
                if (firstTokenAt === undefined) firstTokenAt = Date.now();
                if (liveId) pushDateLive(liveId, { text: full });
            },
            onReasoningDelta: (_delta, full) => {
                if (firstReasoningAt === undefined) firstReasoningAt = Date.now();
                if (liveId) pushDateLive(liveId, { reasoning: full });
            },
        } : undefined);
        let stream = shouldStreamDate(chatApi);
        if (liveId) beginDateLive({ charId: liveId, kind: live!.kind, seed, hide: live!.hide, streaming: stream, now: startedAt });
        try {
            let data: any;
            try {
                data = await send(stream);
            } catch (e) {
                // 中轉不收串流：還沒出字就被 4xx 擋下（那一次沒生成，不會重複扣費），改成不串流再送一次
                if (!stream || !isStreamRejection(e, firstTokenAt !== undefined || firstReasoningAt !== undefined, !!signal?.aborted)) throw e;
                console.warn('[見面] 串流被拒，改成不串流再送一次', e);
                stream = false;
                if (liveId) beginDateLive({ charId: liveId, kind: live!.kind, seed, hide: live!.hide, streaming: false, now: startedAt });
                data = await send(false);
                markDateStreamUnsupported(chatApi);
                trackEvent('见面串流退回', { 结果: '改成不串流' });
            }
            // 思考型渠道會把正文塞進 reasoning_content、content 留空——直接取 content
            // 會拿到空串且不報錯：感知頁黑屏卡死（無按鈕可退），會話裡則落庫空消息。
            // 原文和原生思考另外留著（utils/dateReply.ts），畫面上看得到預設有沒有在跑
            const reply = readDateReply(data);
            if (!reply.content) throw new Error('模型返回了空回覆，請重試或檢查渠道/模型設置');
            if (liveId) finishDateLive(liveId, { text: reply.raw || reply.content, reasoning: reply.reasoning });
            return {
                ...reply,
                seed,
                timing: {
                    elapsedMs: Date.now() - startedAt,
                    ...(firstTokenAt !== undefined ? { firstTokenMs: firstTokenAt - startedAt } : {}),
                    ...(firstReasoningAt !== undefined ? { firstReasoningMs: firstReasoningAt - startedAt } : {}),
                },
            };
        } catch (e) {
            if (liveId) clearDateLive(liveId, seed);
            throw e;
        }
    };

    // 好幾個人的見面（plans/meeting-merge.md 第 4 節）：這一輪走一對一還是多人，在 components/date/meetingTurnRun.ts 選
    const turnEnv = (): MeetingTurnEnv => ({ characters: rawCharacters, profileBase: userProfileBase, vision: apiConfig.visionApi?.enabled === true, masks: meetingMasks });
    /** 新開的那場掛在哪條線（那張卡） */
    const entryLineKey = (c: CharacterProfile): string | undefined => meetingLinePersonaKey({ personaKey: lineViewPersonaKey(c) }, c, userProfileBase);
    /**
     * 入口選的換成開新故事帶的欄位：一起見面的人（還在、不是主角自己的才算）→ cast；在場的你（不只這條線那張卡、或旁觀）→ presence；
     * 演一場戲 → fiction＋carryMemory（不是演的那場只留身份卡；你演的角色不能同時一起見面）。
     * 都沒有＝一對一，什麼都不帶。
     */
    const guestCastFor = (c: CharacterProfile, guests: string[], presence?: StoryTheaterMaskSelection[], play?: { carryMemory: boolean }): Partial<DateStory> => {
        const kept = play ? presence : presence?.filter(isPersonaSelection);
        const played = new Set(play ? (kept || []).flatMap(s => (s.type === 'character' ? [s.id] : [])) : []);
        const ids = guests.filter(id => id !== c.id && !played.has(id) && rawCharacters.some(x => x.id === id));
        const stored = kept ? presenceToStore(kept, entryLineKey(c), userProfileBase) : undefined;
        return {
            ...(ids.length ? { cast: [c.id, ...ids] } : {}),
            ...(stored ? { presence: stored } : {}),
            ...(play ? { fiction: true as const, carryMemory: play.carryMemory } : {}),
        };
    };
    /** 演的那場開始的那一刻記一次（埋點只有固定選項） */
    const trackPlayStart = (fields: Partial<DateStory>) => {
        if (!fields.fiction) return;
        const actors = fields.cast?.length || 1;
        const present = fields.presence;
        const who = !present ? '身份卡' : present.length === 0 ? '旁观' : present.length > 1 ? '好几位'
            : present[0].type === 'character' ? '演角色' : present[0].type === 'custom' ? '原创人物' : '身份卡';
        trackEvent('开始演戏见面', { 演员人数: actors <= 1 ? '1' : actors === 2 ? '2' : '3+', 你是谁: who, 带不带记忆: fields.carryMemory ? '带着' : '不带' });
    };
    /** 在場的你設好的那一刻記一次（埋點只有固定選項） */
    const trackPresence = (presence: StoryTheaterMaskSelection[], from: '入口' | '见面中' | '设定') =>
        trackEvent('见面在场的你', { 人数: presence.length === 0 ? '旁观' : presence.length === 1 ? '1' : presence.length === 2 ? '2' : '3+', 来源: from });
    /** 感知頁上的名字：主角，加上一起來的人 */
    const entryGuestNames = (ids: string[]): string[] => ids.flatMap(id => { const name = rawCharacters.find(x => x.id === id)?.name; return name ? [name] : []; });
    /** 「繼續」、直接見面那幾句指示裡的你：設過在場的你照那份（好幾位用頓號接、旁觀是作者），沒設照這條線那張卡 */
    const turnYouFor = (c: CharacterProfile, story: DateStory | null | undefined): { name: string | undefined; spectate: boolean } => {
        const present = story ? meetingPresentFor(turnEnv(), story, c) : undefined;
        if (!present) return { name: dateUserProfile?.name, spectate: false };
        return present.length === 0 ? { name: '作者', spectate: true } : { name: meetingIdentityName(present), spectate: false };
    };
    /** 「繼續」那句：旁觀時是角色們自己接下去 */
    const continueInstructionFor = (c: CharacterProfile, story: DateStory | null | undefined, directFirst: boolean, label: string): string => {
        const you = turnYouFor(c, story);
        if (directFirst) return buildDirectStartInstruction(you.name, label, you.spectate);
        return you.spectate ? buildSpectateContinueInstruction(label) : buildInPersonContinueInstruction(you.name, label);
    };
    /** 「繼續」、直接見面那幾句指示裡的名字：多人時是現在在場的人 */
    const castLabelFor = (c: CharacterProfile, story: DateStory | null | undefined): string => {
        if (!story || !isMultiMeeting(story)) return c.name;
        const names = meetingOnStage(story)
            .map(id => (id === c.id ? c.name : rawCharacters.find(x => x.id === id)?.name))
            .filter((name): name is string => !!name);
        return meetingNamesLabel(names) || c.name;
    };

    /**
     * 角色選了自訂預設：開場也照預設跑（以前開場一律走內建的感知提示詞，預設要的格式、結構都不會出現）。
     * 開場指示當成這一輪的用戶輸入；歷史照原樣（尾巴補一則佔位，buildDateHistory 會把它當成本輪拿掉）。
     * story 是好幾個人的那場時寫 TA 們一起（meetingTurnRun）。
     */
    const generatePresetOpening = async (input: {
        preset: MeetingPresetRecord;
        char: CharacterProfile;
        userProfile: UserProfile;
        msgs: Message[];
        openingMode: DateOpeningMode;
        meetup?: DateMeetup;
        clock: ReturnType<typeof makeDateClock>;
        temperature: number;
        signal?: AbortSignal;
        bridge?: DateBridgeMeta | null;
        /** 生成中顯示（感知頁、重擲開場） */
        live?: DateLiveRequest;
        story?: DateStory | null;
    }): Promise<{ content: string; meta: Record<string, any> }> => {
        const emojis = await DB.getEmojis();
        const { messages, generation, multi, prefill } = await buildMeetingPresetOpeningPayload(turnEnv(), {
            story: input.story ?? null, preset: input.preset, host: input.char, userProfile: input.userProfile, allMsgs: input.msgs, emojis,
            openingMode: input.openingMode, meetup: input.meetup, clock: input.clock, bridge: input.bridge,
            model: (await meetingApiView(input.char)).api.model,
        });
        const reply = await callLLMReply(messages, input.temperature, generation, input.signal, input.live ? { ...input.live, char: input.char } : undefined, multi?.bondLock, prefill);
        const env = { charName: multi?.charLabel ?? input.char.name, userName: input.userProfile.name || '', vars: {}, globalVars: {}, affinity: affinityMacroValues(input.char), ...(typeof reply.seed === 'number' ? { randomSeed: reply.seed } : {}) };
        const content = applyRegexScripts(reply.content, input.preset.doc.regexScripts, { placement: REGEX_PLACEMENT.aiOutput, stage: 'store', env });
        return { content, meta: dateReplyMeta(reply, content, input.preset.doc.name) };
    };

    useEffect(() => {
        let cancelled = false;
        const load = () => { loadActiveDateStory(char).then(story => { if (!cancelled) setActiveStory(story); }).catch(() => {}); };
        load();
        window.addEventListener(DATE_STORY_UPDATED_EVENT, load);
        return () => { cancelled = true; window.removeEventListener(DATE_STORY_UPDATED_EVENT, load); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [char?.id, char?.activeDateStoryId]);

    // 故事進行中關閉線上功能（utils/dateOffline.ts）：故事開始／完結、開關切換之後，把主動消息停下或排回去。
    // 同一個角色同時只跑一次；排回去失敗的（resuming）這次掛載只再試一次，免得網路壞時每次重繪都打一輪。
    const offlineSyncRef = useRef<Set<string>>(new Set());
    const offlineRetriedRef = useRef<Set<string>>(new Set());
    useEffect(() => {
        for (const c of characters) {
            // 下戲也算停著（共用同一份留底），不然這裡會在下戲中把任務排回去
            const shouldPause = isOnlinePaused(c);
            const pause = c.dateOfflinePause;
            const needsPause = shouldPause && (!pause || pause.resuming);
            const needsResume = !shouldPause && !!pause;
            if ((!needsPause && !needsResume) || offlineSyncRef.current.has(c.id)) continue;
            const retryKey = `${c.id}:${pause?.since ?? 0}`;
            if (needsResume && pause?.resuming) {
                if (offlineRetriedRef.current.has(retryKey)) continue;
                offlineRetriedRef.current.add(retryKey);
            }
            offlineSyncRef.current.add(c.id);
            const run = needsPause
                ? pauseAmsgForStory(c, updateCharacter).then(r => {
                    if (r.paused) addToast(`${c.name}的 ${r.paused} 條主動消息先停下來了，故事完結後排回去`, 'info');
                    if (r.failed) addToast(`有 ${r.failed} 條主動消息沒停成，到點可能還是會響`, 'error');
                })
                : resumeAmsgAfterStory(c, updateCharacter, { userProfile: resolveUserProfileForChar(userProfileBase, c), groups, realtimeConfig, apiConfig }).then(r => {
                    if (r.restored) addToast(`${c.name}的 ${r.restored} 條主動消息排回去了`, 'success');
                    if (r.failed) addToast(`有 ${r.failed} 條主動消息還沒排回去，下次打開見面再試`, 'error');
                });
            run.catch(e => console.error('[DateOffline] 同步失敗', e)).finally(() => { offlineSyncRef.current.delete(c.id); });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [characters]);

    // --- Resume / Start Logic ---
    // 赴約進來（帶 meetup）時這一次固定「我走過去」：角色在約好的地方、你赴約。只用這一次，不改你記住的偏好。
    const handleCharClick = async (c: CharacterProfile, meetup: DateMeetup | null = null) => {
        setEntryGuests([]);
        setEntryPresence(undefined);
        setEntryPlay(undefined);
        setPeekMeetup(meetup);
        peekFromEntryRef.current = false;
        const ongoing = await loadActiveDateStory(c).catch(() => null);
        if (c.savedDateState || ongoing) {
            setPendingStory(ongoing);
            setConfirmEndStory(false);
            setPendingSessionChar(c);
        } else if (meetup) {
            // 赴約：不經過入口，這一次固定「我走過去」
            startPeek(c, 'approach', meetup, false);
        } else {
            openEntry(c);
        }
    };

    /** 見面入口：三張票選一張（utils/dateEntry.ts） */
    const openEntry = (c: CharacterProfile) => {
        cancelPeek();
        peekFromEntryRef.current = false;
        setEntryChoice(loadRememberedEntry());
        setEntryTuneOpen(false);
        setEntryGuests([]);
        setEntryPresence(undefined);
        setEntryPlay(undefined);
        setActiveCharacterId(c.id);
        setPeekStatus('');
        setMode('entry');
    };

    /** 入口按了「確認進入」：靠近／讓 TA 靠近照舊感知寫開場；直接見面不寫開場，開一場新故事直接進去 */
    const handleEntryConfirm = async (picked: DateEntryChoice) => {
        if (!char) return;
        // 旁觀沒有「讓 TA 靠近」
        const choice = entryChoiceFor(picked, entryPresenceRef.current?.length === 0);
        rememberEntry(choice);
        const guestCount = entryGuestsRef.current.length;
        trackEvent('选择见面方式', { 方式: choice === 'approach' ? '靠近TA' : choice === 'invite' ? '让TA靠近' : '直接见面', 人数: guestCount === 0 ? '1' : guestCount === 1 ? '2' : '3+' });
        if (choice !== 'direct') {
            peekFromEntryRef.current = true;
            void startPeek(char, choice, null, false);
            return;
        }
        await enterDirectSession(char);
    };

    const enterDirectSession = async (c: CharacterProfile) => {
        cancelPeek();
        const guests = entryGuestsRef.current;
        const fields = guestCastFor(c, guests, entryPresenceRef.current, entryPlayRef.current);
        const started = await startDateStory(c, { openingMode: 'direct', ...fields });
        if (fields.cast) trackEvent('开始多人见面', { 人数: fields.cast.length === 2 ? '2' : '3+', 方式: '直接见面' });
        if (fields.presence) trackPresence(fields.presence, '入口');
        trackPlayStart(fields);
        updateCharacter(c.id, started.charPatch);
        setActiveStory(started.story);
        clearDateResumeAttempt();
        dateSuspend.clear(c.id);
        peekFromEntryRef.current = false;
        setPeekStatus('');
        setPeekMeta(undefined);
        setPeekGreetingId(undefined);
        setHasSavedOpening(false);
        setDateMessagesReady(false);
        suppressSessionSaveRef.current = false;
        setMode('session');
        trackEvent('走过去开始见面会话');
        await loadDateMessages(DATE_SESSION_MESSAGE_LIMIT);
    };

    /**
     * 直接見面沒開口就離開（或要開新的一場）：這場是空的，收回去，大綱和時間設定還給下一場。
     * 回 true＝收掉了。有訊息、跳過時間的照常留著。
     */
    const discardEmptyDirectStory = async (c: CharacterProfile, story: DateStory | null): Promise<boolean> => {
        if (!story || story.openingMode !== 'direct') return false;
        const recent = await DB.getRecentMessagesByCharIdAndSource(storyLineArg(c, story), 'date', 40).catch(() => null);
        if (!recent) return false;
        const live = charactersRef.current.find(x => x.id === c.id) || c;
        // 快速離開時私聊為它接上的那筆不算「跳過時間」，收掉時一起拿掉
        if (!canDiscardDirectStory(story, recent, jumpsOf(live.chatTime).filter(j => !j.catchUp))) return false;
        const chatBackRaw = chatWithoutCatchUps(live.chatTime, story.id);
        // 從世界那份抄來接上的，接上的那筆拿掉後又跟世界一樣就收回成跟著世界（utils/worldTime.ts）
        const chatBack = chatBackRaw !== live.chatTime ? settleLineChatTime(live, chatBackRaw) : chatBackRaw;
        dropFollowerCatchUps(followersOf(story), story.id);
        // 見面畫面卸載時會把手上那份角色（還掛著這場）整張存回去，先擋掉，不然下面清掉的又被寫回來
        suppressSessionSaveRef.current = true;
        await discardDateStory(story.id);
        updateCharacter(c.id, {
            activeDateStoryId: undefined,
            savedDateState: undefined,
            dateScenario: story.scenario,
            dateNextStoryTime: storyTimeDraftBack(live, story),
            // 這場選的模型也還回去，下一次進來還是它
            dateNextApi: story.api,
            dateNextTitle: story.title,
            ...(chatBack !== live.chatTime ? { chatTime: chatBack } : {}),
        });
        if (activeStoryRef.current?.id === story.id) setActiveStory(null);
        trackEvent('直接见面没开口就离开');
        return true;
    };

    // 從聊天「見面」按鈕跳進來：等同於在選擇頁點擊該角色（有存檔則彈繼續/新開，否則直接感知）
    // 並記住「來自聊天」，退出見面時回到聊天。
    useEffect(() => {
        if (!dateAutoStartCharId) return;
        const target = characters.find(c => c.id === dateAutoStartCharId);
        const meetup = dateAutoStartMeetup;
        consumeDateAutoStart();
        startFromOutside(target, meetup);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dateAutoStartCharId]);

    // 從羈絆的事件卡「在見面開演」跳進來（utils/appLaunch.ts 的 dateOpenLaunch）：跟從聊天來一樣直接進這個角色，
    // 不停在選人頁；退出時 returnToChat 看到 appReturn 登記了見面，回羈絆而不是聊天
    const openedFromSlipRef = useRef(false);
    useEffect(() => {
        const open = dateOpenLaunch.consume();
        if (!open || dateAutoStartCharId) return;
        openedFromSlipRef.current = true;
        startFromOutside(characters.find(c => c.id === open.charId));
        // 只在打開那一刻讀一次字條
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    function startFromOutside(target: CharacterProfile | undefined, meetup?: DateMeetup | null) {
        setCameFromChat(true);
        // 掛著的就是這個角色、又不是拿邀請卡赴約：回到那場。換了別人就把掛著的那場放掉（進度照樣在存檔裡）
        const suspended = dateSuspend.get();
        if (suspended && target && suspended.charId === target.id && !meetup) {
            void resumeSuspended(target, true);
            return;
        }
        if (suspended) {
            // 換了別人：掛著的那次開場沒有路回去了，還在寫就中止
            if (suspended.phase === 'peek') datePeekRuns.cancel(suspended.charId);
            dateSuspend.clear();
            setResuming(false);
        }
        if (target) handleCharClick(target, meetup ?? null);
    }

    // 退出見面流程：來自聊天則回聊天，否則回見面選擇頁/桌面（由調用方決定）；
    // 從別處直接進來、登記了回去的路（羈絆的事件卡）就回那裡
    const returnToChat = () => {
        leavingOnPurposeRef.current = true;
        setCameFromChat(false);
        if (appReturn.pending(AppID.Date)) { closeApp(); return; }
        openApp(AppID.Chat);
    };

    /** 舊版的存檔還沒有故事：先轉一場出來（見 migrateLegacyDateStory） */
    const ensureStoryFor = async (c: CharacterProfile): Promise<DateStory | null> => {
        const existing = await loadActiveDateStory(c).catch(() => null);
        if (existing) return existing;
        const dateMsgs = await DB.getRecentMessagesByCharIdAndSource(lineArgOf(c), 'date', 400).catch(() => [] as Message[]);
        const migrated = await migrateLegacyDateStory(c, dateMsgs).catch(() => null);
        if (!migrated) return null;
        updateCharacter(c.id, migrated.charPatch);
        return migrated.story;
    };

    /** 接著進行中的那場見面（「繼續上次」、見面記錄裡點進行中的那場） */
    const resumeSessionFor = async (target: CharacterProfile) => {
        const story = await ensureStoryFor(target);
        setActiveStory(story);
        // 每天定時總結：頁面關著時錯過的那次，進來補
        void maybeAutoSummarize(target);
        // 恢復嘗試開始前先武裝崩潰哨兵：若這份重快照在 iOS 上把內容進程撐崩，
        // 哨兵會殘留到下次進見面被檢出並清理（見掛載時的自愈 effect）。
        armDateResumeAttempt(target.id);
        setActiveCharacterId(target.id);
        suppressSessionSaveRef.current = false;
        setMode('session');
        dateSuspend.clear(target.id);
        watchInflightReply(target.id);
    };

    const handleResumeSession = async () => {
        if (!pendingSessionChar) return;
        await resumeSessionFor(pendingSessionChar);
        setPendingSessionChar(null);
        addToast('已恢復上次進度', 'success');
        trackEvent('选择见面存档处理方式', { choice: 'resume' });
        trackEvent('恢复上次见面进度');
    };

    /** 走開時那一輪還沒生成完：畫面顯示「正在輸入」、不讓再送，落定後重讀一次記錄 */
    const watchInflightReply = (charId: string) => {
        const pending = dateInflight.get(charId);
        if (!pending) return;
        setResumeTyping(true);
        pending.catch(() => {}).finally(async () => {
            if (!mountedRef.current) return;
            setResumeTyping(false);
            setDateMessages(await loadRecentDateMessages(charId).catch(() => [] as Message[]));
        });
    };

    /** 接回掛著的那場：跟「繼續上次」同一套，只是不問、不彈提示 */
    const resumeStartedRef = useRef(false);
    const resumeSuspended = async (target: CharacterProfile, fromChat: boolean) => {
        if (resumeStartedRef.current) return;
        resumeStartedRef.current = true;
        try {
            // 掛在感知頁那一步（開場正在寫／寫好了還沒走過去）：回到感知頁
            const suspended = dateSuspend.get();
            if (suspended?.charId === target.id && suspended.phase === 'peek' && suspended.peek) {
                await resumePeek(target, suspended, fromChat);
                return;
            }
            const story = await ensureStoryFor(target);
            if (!mountedRef.current) return;
            setActiveStory(story);
            void maybeAutoSummarize(target);
            armDateResumeAttempt(target.id);
            setActiveCharacterId(target.id);
            suppressSessionSaveRef.current = false;
            setCameFromChat(fromChat);
            setMode('session');
            dateSuspend.clear(target.id);
            trackEvent('回到挂起的见面');
            watchInflightReply(target.id);
        } finally {
            if (mountedRef.current) setResuming(false);
        }
    };

    // 從桌面、頂端那條、或任何入口打開見面：有掛著的就直接接回去（從私聊「見面」進來的由上面那段處理）
    useEffect(() => {
        if (!resuming || dateAutoStartCharId || openedFromSlipRef.current) return;
        const suspended = dateSuspend.get();
        const target = suspended && characters.find(c => c.id === suspended.charId);
        if (!suspended || !target) { dateSuspend.clear(); setResuming(false); return; }
        void resumeSuspended(target, suspended.cameFromChat);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /**
     * 收存到羈絆（plans/bond-batch2.md 3.1）：掛起這場見面、帶著選到的那幾則去羈絆的收存頁，
     * 存好或取消都回到見面（重開時照掛起接回）。
     */
    const handleCollectToBond = (messageIds: number[], storyId: string | undefined = activeStory?.id) => {
        if (!char || !storyId || !messageIds.length) return;
        const bondId = bondIdForChar(char);
        bondLaunch.request({
            bondId, page: 'collect',
            collect: { kind: 'date', bondId, lineId: lineKey(lineOf(char)), charId: char.id, storyId, messageIds: [...messageIds].sort((x, y) => x - y) },
        });
        appReturn.set(AppID.Bond, () => { setActiveCharacterId(char.id); openApp(AppID.Date); });
        openApp(AppID.Bond);
    };

    /**
     * 見面結束了（存檔離開、完結故事）：記成這條線的事件，日記、隨筆、願望、信可以提早寫（plans/bond-batch3.md 1.5）。
     * 快速離開是掛起，不算結束；沒有羈絆空間的不開。
     */
    const noteDateEnded = (c: CharacterProfile) => {
        const bondId = bondIdForChar(c);
        if (!bondById(bondId)) return;
        void updateBond(bondId, b => withOutputEvent(b, { kind: 'date_end', at: Date.now() })).catch(() => undefined);
    };

    /**
     * 見面結束或離開時私聊接上這場的時間（utils/timeJumpRun.ts 的 chatCatchUpToMeeting，2026-12-23 Liora）：
     * 這場自己設了時間、私聊是故事時間線、這場比私聊晚才接。回傳要一起存的 patch（沒要接是空的）。
     */
    const chatCatchUpPatch = (c: CharacterProfile, story: DateStory | null | undefined, when: '完结' | '离开' | '快速离开'): Partial<CharacterProfile> => {
        const live = charactersRef.current.find(x => x.id === c.id) || c;
        // 好幾個人的見面：其他人的私聊也接上（直接寫到那幾條線）
        const others = catchUpMeetingFollowers(live, story, followersOf(story));
        if (others.length) trackEvent('见面结束私聊接上', { 时机: when, 谁: '其他人' });
        const chatTime = chatCatchUpToMeeting(live, story);
        if (!chatTime) return {};
        trackEvent('见面结束私聊接上', { 时机: when, 谁: '主角' });
        return { chatTime };
    };

    /**
     * 演的那場的演後筆記（plans/meeting-merge.md 7.4，components/date/meetingPlayNotesRun.ts）：自動開著才寫，背景跑、不擋畫面。
     * 離開、完結寫所有還沒寫的；演的過程中某位累積 12 段沒寫就先補（minPending）。所有演員一次請求寫完；
     * 用記憶副 API，沒設才用主角的對話 API（2026-12-23 Liora，utils/dateSummary.ts 的 resolveDateSummaryApi）。
     */
    const autoPlayNotes = (story: DateStory | null | undefined, trigger: MeetingPlayNotesTrigger, minPending = 1) => {
        if (!story || !meetingPlayNotesAutoOn(story)) return;
        const host = rawCharacters.find(c => c.id === story.charId);
        if (!host) return;
        void writeMeetingPlayNotes({
            story, characters: rawCharacters, profileBase: userProfileBase, masks: meetingMasks,
            api: resolveDateSummaryApi(memoryPalaceConfig?.lightLLM, host, apiConfig, summaryFallbackOf(host, story)), trigger, minPending,
        }).then(out => {
            // 演到一半補的那次不打擾；離開、完結的那次說一聲
            if (out.done.length && trigger !== '累积') addToast(`${out.done.join('、')}寫好了這場戲的演後筆記`, 'success');
        }).catch(() => undefined);
    };

    /** 感知頁還在寫開場時「回桌面」「去私聊」：不中止，卸載時照舊掛成 phase 'peek'（上面那個卸載的 effect），開場照樣寫完 */
    const [peekQuickChat, setPeekQuickChat] = useState(false);
    const handlePeekLeave = (target: DateQuickLeaveTarget) => {
        setPeekQuickChat(false);
        trackEvent('见面开场先去做别的', { 去向: target.kind === 'home' ? '桌面' : target.kind === 'chat' ? '私聊' : '所有消息' });
        if (target.kind === 'home') { closeApp(); return; }
        if (target.kind === 'chat') {
            setActiveCharacterId(target.charId);
            chatReturnTarget.set(AppID.ChatHub);
            openApp(AppID.Chat);
            return;
        }
        openApp(AppID.ChatHub);
    };

    /** 見面選單「回桌面」「去私聊」：先掛起，再走 */
    const handleQuickLeave = (target: DateQuickLeaveTarget) => {
        if (!char) return;
        dateSuspend.suspend({ charId: char.id, charName: char.name, cameFromChat });
        leavingOnPurposeRef.current = true;
        autoPlayNotes(activeStoryRef.current, '离开');
        const catchUp = chatCatchUpPatch(char, activeStoryRef.current, '快速离开');
        if (catchUp.chatTime) updateCharacter(char.id, catchUp);
        trackEvent('见面快速离开', { 去向: target.kind === 'home' ? '桌面' : target.kind === 'chat' ? '私聊' : '所有消息' });
        if (target.kind === 'home') { closeApp(); return; }
        if (target.kind === 'chat') {
            setActiveCharacterId(target.charId);
            chatReturnTarget.set(AppID.ChatHub);
            openApp(AppID.Chat);
            return;
        }
        openApp(AppID.ChatHub);
    };

    const palaceToast = (outcome: DatePalaceOutcome) => {
        if (outcome === 'stored') addToast('整場總結已送進記憶宮殿', 'success');
        else if (outcome === 'duplicate') addToast('宮殿裡有一條很像的，整場總結先沒存；在見面記錄的整場總結裡可以看是哪條、還是存進去', 'info');
        else if (outcome === 'queued') addToast('記憶宮殿正在整理別的，整場總結先排進待存記憶，等一下會自動送進去', 'info');
        else if (outcome === 'busy') addToast('記憶宮殿正在整理別的，整場總結之後可以在見面記錄裡再送', 'info');
        else if (outcome === 'error') addToast('整場總結沒送進記憶宮殿，之後可以在見面記錄裡再送', 'error');
    };

    const guestToast = (out: Record<string, GuestPalaceOutcome | 'queued'>) => {
        const text = guestOutcomeText(out, id => rawCharacters.find(x => x.id === id)?.name || '');
        if (text) addToast(`整場總結${text}`, 'info');
        for (const r of Object.values(out)) trackEvent('总结送进记忆宫殿', { 范围: '整场', 方式: '其他人', 结果: r === 'stored' ? '存了' : r === 'duplicate' ? '很像没存' : r === 'busy' || r === 'queued' ? '忙' : '失败' });
    };

    /** 完結一場故事；withSummary 就先寫整場總結（失敗就不完結，回 false）。完結了回存進角色的時間那幾格（下一場的時間、私聊接上） */
    const finishStory = async (c: CharacterProfile, story: DateStory, withSummary: boolean, entry: '开新故事' | '见面菜单'): Promise<false | Pick<CharacterProfile, 'dateNextStoryTime'> & Partial<Pick<CharacterProfile, 'chatTime'>>> => {
        setFinishingStory(true);
        // 下一場從哪裡接（utils/dateStoryTime.ts 的 nextStoryTimeAfter）＋私聊接上這場的時間（照手上最新的那份角色）
        const liveC = charactersRef.current.find(x => x.id === c.id) || c;
        const timeForNext = { dateNextStoryTime: nextStoryTimeAfter(liveC, story), ...chatCatchUpPatch(c, story, '完结') };
        try {
            if (withSummary) {
                const msgs = await DB.getRecentMessagesByCharIdAndSource(storyLineArg(c, story), 'date', 2000);
                const done = await finishDateStoryWithSummary({
                    char: c, story, userName: resolveUserProfileForChar(userProfileBase, c).name,
                    api: resolveDateSummaryApi(memoryPalaceConfig?.lightLLM, c, apiConfig, summaryFallbackOf(c, story)), messages: msgs,
                    palace: resolveDatePalaceConfig(c, memoryPalaceConfig, apiConfig),
                    // 好幾個人的見面：故事總覽也送給全程在場、開了宮殿的其他人
                    guests: { characters: rawCharacters, configFor: x => resolveDatePalaceConfig(x, memoryPalaceConfig, apiConfig) },
                });
                updateCharacter(c.id, { ...done.charPatch, ...timeForNext });
                addToast(`「${dateStoryLabel(done.story, c)}」完結了`, 'success');
                palaceToast(done.palace);
                if (done.guests) guestToast(done.guests);
            } else {
                const done = await completeDateStory(story);
                updateCharacter(c.id, { ...done.charPatch, ...timeForNext });
            }
            // 這一場的原文照場景整理進記憶宮殿（plans/memory-palace-detail.md 3.3）：背景跑，不擋完結
            // 好幾個人的見面一次替每個在場的人各寫一份（utils/meetingPalace.ts）
            void extractDateStoryToPalace({
                char: c, story, config: resolveDatePalaceConfig(c, memoryPalaceConfig, apiConfig),
                userName: resolveUserProfileForChar(userProfileBase, c).name,
                characters: rawCharacters, configFor: x => resolveDatePalaceConfig(x, memoryPalaceConfig, apiConfig),
            }).then(outcome => {
                if (outcome === 'stored') addToast(`「${dateStoryLabel(story, c)}」照場景整理進記憶宮殿了`, 'success');
            });
            trackEvent('完结线下故事', { 方式: withSummary ? '完结并总结' : '直接结束', 入口: entry });
            noteDateEnded(c);
            if (isFictionMeeting(story)) autoPlayNotes(story, '完结');
            if (activeStoryRef.current?.id === story.id) setActiveStory(null);
            return timeForNext;
        } catch (e: any) {
            addToast(`整場總結沒寫成（${e?.message || '未知錯誤'}），故事還沒完結：可以重試，或直接結束`, 'error');
            return false;
        } finally {
            setFinishingStory(false);
        }
    };

    // 結束進行中的故事、開新的一場
    const handleStartNewSession = async (withSummary = false) => {
        if (!pendingSessionChar || finishingStory) return;
        let story = await ensureStoryFor(pendingSessionChar);
        // 上次直接見面、一句都沒說：那場收回去，不用完結
        if (story && await discardEmptyDirectStory(pendingSessionChar, story)) {
            story = null;
        }
        // 轉舊存檔時大綱已搬進那場故事；感知用的角色要跟著改，免得新故事的開場還讀到舊大綱
        let nextChar: CharacterProfile = story && !pendingSessionChar.activeDateStoryId ? { ...pendingSessionChar, dateScenario: undefined } : pendingSessionChar;
        if (story) {
            const timeAfter = await finishStory(pendingSessionChar, story, withSummary, '开新故事');
            if (!timeAfter) return;
            // 新會話沒有恢復快照可重放，撤銷任何殘留哨兵。
            clearDateResumeAttempt();
            // 手上這份是點角色時的快照，剛完結那場留下的時間設定（下一場的時間、私聊接上）要跟著帶上，感知頁的時鐘才對
            nextChar = { ...nextChar, activeDateStoryId: undefined, savedDateState: undefined, ...timeAfter };
        } else {
            clearDateResumeAttempt();
            updateCharacter(pendingSessionChar.id, { savedDateState: undefined });
            nextChar = { ...nextChar, savedDateState: undefined };
        }
        setActiveStory(null);
        dateSuspend.clear(pendingSessionChar.id);
        trackEvent('选择见面存档处理方式', { choice: 'new' });
        trackEvent('见面存档选重新开始');
        // 赴約的照舊直接「我走過去」；其他到入口選見面方式
        if (peekMeetup) startPeek(nextChar, 'approach', peekMeetup, false);
        else openEntry(nextChar);
        setPendingSessionChar(null);
        setConfirmEndStory(false);
    };

    // --- 關鍵修復: 進入 Session 時立即歸檔開場白 ---
    const handleEnterSession = async () => {
        if (!char) return;
        // 開場用掉了：感知那次不用再留著等人回來
        datePeekRuns.forget(char.id);
        peekCharIdRef.current = null;
        peekContextRef.current = null;

        // 1. 如果有開場白且未保存，立即保存到數據庫
        // 這確保了 user 發送第一句話時，AI 能在歷史記錄裡讀到這個開場
        // UPDATE: 添加 isOpening 標記，用於區分新會話
        if (peekStatus && !hasSavedOpening) {
            try {
                // 新的開場就是新的一場故事
                // 手上那份要是跟角色記的對不上（例如剛完結、非同步讀到舊的），一律當沒有
                let story = activeStoryRef.current && activeStoryRef.current.id === char.activeDateStoryId ? activeStoryRef.current : null;
                if (!story) {
                    // 入口選了一起見面的人：開的這場帶名單
                    const guestCast = peekMeetup ? {} : guestCastFor(char, entryGuestsRef.current, entryPresenceRef.current, entryPlayRef.current);
                    const started = await startDateStory(char, guestCast);
                    updateCharacter(char.id, started.charPatch);
                    story = started.story;
                    setActiveStory(story);
                    if (guestCast.cast) trackEvent('开始多人见面', { 人数: guestCast.cast.length === 2 ? '2' : '3+', 方式: openingMode === 'invite' ? '让他们靠近' : '靠近他们' });
                    if (guestCast.presence) trackPresence(guestCast.presence, '入口');
                    trackPlayStart(guestCast);
                }
                await saveDateRow({
                    ...lineMsgFields(char),
                    role: 'assistant',
                    type: 'text',
                    content: peekStatus,
                    metadata: { source: 'date', ...(peekMeta || {}), isOpening: true, ...(openingMode === 'invite' ? { dateOpeningMode: 'invite' } : {}), ...(peekMeetup ? { dateMeetup: peekMeetup } : {}), ...(peekGreetingId ? { dateGreetingId: peekGreetingId } : {}), ...storyTag(story) } // Added Flag
                }, story);
                setHasSavedOpening(true);
            } catch (e) {
                console.error("Failed to save opening", e);
                // 落庫失敗不能靜默：開場白進不了 DB，閱讀模式/見面記錄會缺這次開場，
                // 表現和「閱讀模式播舊劇情」一樣，讓用戶知道出了什麼事
                addToast('開場白保存失敗，本次開場可能不會出現在閱讀模式', 'error');
            }
        }

        // 2. 切換模式並刷新數據
        suppressSessionSaveRef.current = false;
        setMode('session');
        trackEvent('走过去开始见面会话');
        await loadDateMessages(DATE_SESSION_MESSAGE_LIMIT);
    };

    // --- Peek (Generation) Logic ---
    /** 感知寫出來的結果擺上畫面（正文或失敗訊息、開場那則要帶的 metadata、開場白庫挑的那條） */
    const applyPeekOutcome = (outcome: DatePeekOutcome) => {
        setPeekStatus(outcome.status);
        setPeekMeta(outcome.meta);
        setPeekGreetingId(outcome.greetingId);
    };

    const startPeek = async (
        c: CharacterProfile,
        selectedOpening: DateOpeningMode = openingMode,
        meetup: DateMeetup | null = peekMeetup,
        rememberOpening = true,
        sourceOverride?: 'generate' | 'greeting',
    ) => {
        const requestId = ++peekRequestRef.current;
        // 上一次還在跑（重新感知、生成到一半換開場方式）就中止它
        peekAbortRef.current?.abort();
        if (peekCharIdRef.current) datePeekRuns.cancel(peekCharIdRef.current);
        datePeekRuns.cancel(c.id);
        const abort = new AbortController();
        peekAbortRef.current = abort;
        if (selectedOpening !== openingMode) {
            setOpeningMode(selectedOpening);
            if (rememberOpening) {
                try { localStorage.setItem('soren-date-opening-mode-v1', selectedOpening); } catch { /* localStorage may be unavailable */ }
            }
        }
        setActiveCharacterId(c.id);
        setMode('peek');
        setPeekLoading(true);
        setPeekStatus('');
        setHasSavedOpening(false);
        trackEvent('进入见面感知页');

        // 開場白庫：選了「用開場白」又有寫，就直接用，不叫模型（赴約那次照舊讓模型寫，才接得上邀約）
        const source = sourceOverride ?? c.dateOpeningSource;
        peekCharIdRef.current = c.id;
        // 入口選了一起見面的人（赴約的不算）：開場寫 TA 們一起，開場白是寫給一對一的不用
        const guests = meetup ? [] : entryGuestsRef.current;
        // 在場的你（好幾位、旁觀）也一樣：赴約的照這條線那張卡
        const presence = meetup ? undefined : entryPresenceRef.current;
        const play = meetup ? undefined : entryPlayRef.current;
        peekContextRef.current = {
            openingMode: selectedOpening === 'invite' ? 'invite' : 'approach',
            meetup, fromEntry: peekFromEntryRef.current,
            ...(guests.length ? { guests } : {}),
            ...(presence ? { presence } : {}),
            ...(play ? { play } : {}),
        };
        const presenceDraft = guestCastFor(c, [], presence).presence;
        const greeting = source === 'greeting' && !meetup && guests.length === 0 && !presenceDraft && !play ? pickGreeting(dateGreetingsOf(c), peekGreetingId) : undefined;
        if (greeting) {
            // 開場白不花時間也不花錢：走開就算了，不掛起
            peekCharIdRef.current = null;
            applyPeekOutcome({ status: expandGreeting(greeting.text, c.name, resolveUserProfileForChar(userProfileBase, c).name), greetingId: greeting.id });
            setPeekLoading(false);
            return;
        }
        setPeekGreetingId(undefined);
        setPeekMeta(undefined);

        // 開場交給 datePeekRuns：走開見面不中止，寫好了留著，回來接上（按返回、「不等了」才中止）
        const seed = newDisplaySeed();
        const live: DateLiveRequest = { kind: 'opening', seed, char: c };
        const run = (async (): Promise<DatePeekOutcome> => {
            try {
                const msgs = await loadCharacterContextMessages(c);
                // 進行中的那場是好幾個人的（plans/meeting-merge.md 第 4 節）：開場寫 TA 們一起，也帶著那場的大綱和情緒
                const ongoing = await loadActiveDateStory(c).catch(() => null);
                // 入口選了一起見面的人、還沒開場：照名單擬一場還沒存的故事來寫開場（走過去時才真的開）
                const draftCast = !ongoing ? guestCastFor(c, guests, presence, play) : {};
                const draftStory = draftCast.cast || draftCast.presence || draftCast.fiction ? buildNewDateStory(c, Date.now(), draftCast) : null;
                // 好幾個角色、好幾個你、旁觀（plans/meeting-merge.md 7.1）都照那場寫
                const multiStory = ongoing && isGroupMeeting(ongoing) ? ongoing : draftStory;
                const storyForPeek = ongoing && isGroupMeeting(ongoing) ? ongoing : null;
                const peekChar = storyForPeek ? withStoryEmotion(withStoryScenario(c, storyForPeek), storyForPeek) : c;
                // 以前完結、整理進宮殿的那幾場收成總覽＋最後幾輪（utils/meetingHistoryView.ts；見面自己會跑正則，這裡不清）
                const preparedMsgs = await prepareMeetingHistory(await materializeVisionDescriptions(await withPlayRows(msgs, multiStory), apiConfig.visionApi, { appName: '見面', charId: c.id, charName: c.name, purpose: '識圖' }), c, undefined, { regex: false, ...(storyForPeek ? { skipStoryId: storyForPeek.id } : {}) });
                const preset = await loadPresetFor(c);
                if (preset) {
                    const opening = await generatePresetOpening({
                        preset, char: peekChar, userProfile: resolveUserProfileForChar(userProfileBase, c), msgs: preparedMsgs,
                        openingMode: selectedOpening, meetup: meetup || undefined, clock: peekClockFor(c),
                        temperature: apiConfig.temperature ?? 0.85,
                        signal: abort.signal,
                        live,
                        story: multiStory,
                    });
                    return { status: opening.content, meta: opening.meta };
                }
                const emojis = await DB.getEmojis();
                const { messages, multi } = await buildMeetingPeekPayload(turnEnv(), {
                    story: multiStory,
                    host: peekChar,
                    // 這裡不能用上面的 dateUserProfile：c 是剛傳入的目標角色，setActiveCharacterId(c.id)
                    // 還沒被 React 提交，char/dateUserProfile 這一輪渲染仍是切換前的舊值。
                    userProfile: resolveUserProfileForChar(userProfileBase, c),
                    allMsgs: preparedMsgs,
                    emojis,
                    openingMode: selectedOpening,
                    meetup: meetup || undefined,
                    // 新故事的開場：時間照「下一場故事」的設定
                    clock: peekClockFor(c),
                });
                const reply = await callLLMReply(messages, apiConfig.temperature ?? 0.85, undefined, abort.signal, live, multi?.bondLock);
                return { status: reply.content, meta: dateReplyMeta(reply, reply.content) };
            } catch (e: any) {
                // 按了返回、換了開場方式：中止的不算失敗，交給呼叫的那頭丟掉
                if (abort.signal.aborted) throw e;
                return { status: `(無法感知狀態: ${e?.message || e})`, failed: true };
            } finally {
                // 寫完了（或失敗）：生成中那份交給畫面換成寫好的樣子；感知頁不靠落庫收
                settleDateLive(c.id, seed);
            }
        })();
        datePeekRuns.track(c.id, run, abort);
        try {
            const outcome = await run;
            if (requestId === peekRequestRef.current && mountedRef.current) applyPeekOutcome(outcome);
        } catch {
            /* 中止了：新的那次自己會擺 */
        } finally {
            if (requestId === peekRequestRef.current && mountedRef.current) setPeekLoading(false);
        }
    };

    /** 回到掛著的感知頁：情境照原樣擺回去，開場寫好了直接擺上，還在寫就接著等；那次不見了（重新整理過）就重新感知 */
    const resumePeek = async (target: CharacterProfile, suspended: SuspendedDate, fromChat: boolean) => {
        const ctx = suspended.peek!;
        setCameFromChat(fromChat);
        setActiveCharacterId(target.id);
        setOpeningMode(ctx.openingMode);
        setPeekMeetup((ctx.meetup as DateMeetup | null) ?? null);
        peekFromEntryRef.current = ctx.fromEntry;
        setEntryGuests(ctx.guests || []);
        setEntryPresence(ctx.presence as StoryTheaterMaskSelection[] | undefined);
        setEntryPlay(ctx.play);
        dateSuspend.clear(target.id);
        trackEvent('回到挂起的见面开场', { 开场: datePeekRuns.get(target.id)?.outcome ? '已写好' : datePeekRuns.get(target.id) ? '还在写' : '重新感知' });
        const existing = datePeekRuns.get(target.id);
        if (!existing) {
            void startPeek(target, ctx.openingMode, (ctx.meetup as DateMeetup | null) ?? null, false);
            return;
        }
        const requestId = ++peekRequestRef.current;
        peekCharIdRef.current = target.id;
        peekContextRef.current = ctx;
        peekAbortRef.current = null;
        setHasSavedOpening(false);
        setMode('peek');
        if (existing.outcome) {
            applyPeekOutcome(existing.outcome);
            setPeekLoading(false);
            return;
        }
        setPeekStatus('');
        setPeekMeta(undefined);
        setPeekGreetingId(undefined);
        setPeekLoading(true);
        existing.promise.then(
            outcome => { if (requestId === peekRequestRef.current && mountedRef.current) applyPeekOutcome(outcome); },
            () => { /* 中止了 */ },
        ).finally(() => { if (requestId === peekRequestRef.current && mountedRef.current) setPeekLoading(false); });
    };

    // 與聊天側 useChatAI 完全一致的 Memory Palace 後台流程：
    // 觸發緩衝區處理 + 自動歸檔（如開啟） + 50 輪認知消化。
    const runMemoryPalacePostHook = useCallback(async (charForHook: CharacterProfile) => {
        // 用 charactersRef 讀最新狀態，避免見面流程中用戶去 MemoryPalaceApp 關掉宮殿後
        // 這裡仍然按 charForHook 閉包裡的舊 enabled 觸發一次 LLM 總結
        const liveBefore = charactersRef.current.find(c => c.id === charForHook.id) || null;
        if (!liveBefore?.memoryPalaceEnabled) return;
        const mpEmb = memoryPalaceConfig?.embedding;
        const mpLLMConfigured = memoryPalaceConfig?.lightLLM;
        const mpLLM = (mpLLMConfigured?.baseUrl)
            ? mpLLMConfigured
            : { baseUrl: apiConfig.baseUrl, apiKey: apiConfig.apiKey, model: apiConfig.model };
        if (!mpEmb?.baseUrl || !mpEmb?.apiKey || !mpLLM.baseUrl) return;

        // charForHook 未必等於當前渲染的 char（回調可能在切換角色後才跑完），按它自己的 id 單獨解析
        const hookUserName = resolveUserProfileForChar(userProfileBase, charForHook).name;
        const recentMsgs = await DB.getRecentMessagesByCharId(lineArgOf(charForHook), 50);
        try {
            const pipelineResult = await processNewMessagesWithAutoArchive(
                recentMsgs,
                charForHook.id,
                charForHook.name,
                mpEmb,
                mpLLM,
                hookUserName || '',
                false,
                (stage) => setMemoryPalaceStatus(stage),
            );

            // pipeline 跑的過程中用戶可能又關了宮殿，再 check 一次
            const liveAfter = charactersRef.current.find(c => c.id === charForHook.id) || null;
            if (!liveAfter?.memoryPalaceEnabled) return;

            if (pipelineResult && pipelineResult.stored > 0) {
                setMemoryPalaceResult(pipelineResult);
            }

            // 50 輪自動認知消化（與聊天側共享計數器，按 charId 持久化）
            const shouldAutoDigest = incrementDigestRound(charForHook.id);
            if (shouldAutoDigest) {
                setMemoryPalaceStatus(`${charForHook.name}閉上眼睛，開始整理內心…`);
                const persona = [liveAfter.systemPrompt || '', liveAfter.worldview || ''].filter(Boolean).join('\n');
                await runCognitiveDigestion(charForHook.id, charForHook.name, persona, mpLLM, false, hookUserName, mpEmb);
            }
        } catch (e: any) {
            console.error('❌ [DateApp MemoryPalace] 後台處理異常:', e?.message || e);
            addToast('記憶整理失敗', 'error');
        } finally {
            const current = memoryPalaceStatusRef.current;
            if (current && current.includes('完成')) {
                addToast(current, 'success');
            }
            setMemoryPalaceStatus('');
        }
    }, [memoryPalaceConfig, apiConfig, userProfileBase, updateCharacter, addToast]);

    // 自動總結：每輪回覆之後、進見面時檢查（見 utils/dateSummary.ts）。在背景跑，不擋對話
    const maybeAutoSummarize = async (charForRun: CharacterProfile) => {
        const story = activeStoryRef.current;
        if (!story || story.charId !== charForRun.id) return;
        const live = charactersRef.current.find(c => c.id === charForRun.id) || charForRun;
        const config = resolveDateSummaryConfig(live);
        try {
            const dateMsgs = await DB.getRecentMessagesByCharIdAndSource(storyLineArg(live, story), 'date', 600);
            if (!shouldAutoSummarize(config, story, dateMsgs)) return;
            const done = await runDateSummary({
                char: live, story, userName: resolveUserProfileForChar(userProfileBase, live).name,
                api: resolveDateSummaryApi(memoryPalaceConfig?.lightLLM, live, apiConfig, summaryFallbackOf(live, story)), messages: dateMsgs, kind: 'auto',
            });
            if (!done) return;
            if (activeStoryRef.current?.id === done.story.id) setActiveStory(done.story);
        } catch (e: any) {
            console.error('[DateSummary] 自動總結失敗', e?.message || e);
            addToast(`自動總結沒成功（${e?.message || '未知錯誤'}），下一輪會再試；設置的錯誤記錄裡有詳情`, 'info');
        }
    };

    // 陪伴裡有人加進來（plans/companion-to-story.md 第 1 節）：教 [[加入|名字]]、落庫前剝掉變成那則底下的小卡
    const joinPlanFor = (c: CharacterProfile) => {
        if (c.dateJoinSuggest === false) return { rule: '', pool: [] as CharacterProfile[] };
        const pool = joinProposalPool(rawCharacters.find(x => x.id === c.id) || c, rawCharacters);
        return { rule: buildJoinRule(pool), pool };
    };
    const takeJoinTags = (text: string, pool: CharacterProfile[]) => {
        const { cleaned, tags } = extractJoinTags(text);
        const proposal = tags.length && pool.length ? resolveJoinProposal(tags, pool) : null;
        return { cleaned, meta: proposal ? { dateJoinProposal: proposal } : {} };
    };

    // --- Session API Logic ---
    // AI 在這段寫了 [[時間|…]]：時鐘跟著跳（plans/time-jump.md），右上「時間」能撤回
    const landReplyJump = async (replyId: number, raws: string[], clock: DateClock | null) => {
        if (!char || raws.length === 0) return;
        try {
            const done = await applyAiMeetingJump({
                char, story: activeStoryRef.current, raws, replyId,
                storyNow: storyClock(clock)?.now ?? Date.now(),
                updateCharacter,
                followers: followersOf(activeStoryRef.current),
                saveMeta: async (id, meta) => { await DB.updateMessageMetadata(id, prev => ({ ...(prev || {}), ...meta })); },
            });
            if (!done) return;
            trackEvent('时间跳转', { 场景: '见面', 来源: 'AI', 私聊一起跳: done.host === 'chat' || done.chatJump ? '是' : '否', 其他人跟着跳: done.followed?.length ? '是' : '否' });
            addToast(`故事時間跳到 ${formatStoryClock({ now: done.jump.to }, meetingClockTz(activeStoryRef.current, char), resolveCharCalendar(char))}${done.followed?.length ? `，${done.followed.join('、')}的私聊也跟著跳` : ''}（右上「時間」能撤回）`, 'info');
        } catch (e) {
            console.warn('[時間跳轉] 見面落地失敗', e);
        }
    };

    // 好幾個人的見面：AI 在這段讓人離開／回來，這段存好之後把這場的名單改過去（撤回照那則的 dateCastChange）
    const landMeetingCast = async (landing: ReturnType<typeof planMeetingReply> | null, previous?: ReturnType<typeof dateCastChangeOf>) => {
        const story = activeStoryRef.current;
        if (!story || !landing) return;
        // 沒有新的變化、但被換掉的那段有（而且你沒撤回過）：名單回到那段開始時的樣子
        const patch = landing.offstage ?? (previous && !previous.undone ? { offstageIds: meetingAtStage(story, previous.before).offstageIds } : null);
        if (!patch) return;
        try {
            const next = await patchDateStory(story.id, patch);
            if (next && activeStoryRef.current?.id === next.id) setActiveStory(next);
            const change = landing.meta.dateCastChange;
            if (change) trackEvent('见面名单变化', { 来源: 'AI', 变化: change.exits.length && change.enters.length ? '都有' : change.exits.length ? '离开' : '回来' });
        } catch (e) {
            console.warn('[見面] 名單變化沒存成', e);
        }
    };
    /** 剛改的名單寫到了：故事上清掉（中途你又加了人、請了人走，那筆比這筆新，留著） */
    const settleArrival = async (arrival: MeetingArrival) => {
        const story = activeStoryRef.current;
        if (!story) return;
        try {
            const next = await patchDateStory(story.id, prev => prev.arrival && prev.arrival.at === arrival.at ? { arrival: undefined } : {});
            if (next && activeStoryRef.current?.id === next.id) setActiveStory(next);
        } catch (e) {
            console.warn('[見面] 剛到的名單沒清成', e);
        }
    };
    // 生成中那份（SAR 外殼）回給畫面前剝掉所有不顯示的標籤
    const surfaceWithoutTags = (surface: string) => {
        const base = stripJoinTags(stripTimeJumpTags(surface));
        return isMultiMeeting(activeStoryRef.current) ? extractCastTags(base).cleanedText : base;
    };

    // 每輪之後的評估：一對一照舊（utils/dateEmotion.ts）；好幾個人的見面一次評所有在場的角色（components/date/meetingEvalRun.ts）
    const evaluateMeetingTurn = (messages: ApiMessage[], reply: string, messageIds: number[], multi: MeetingMultiTurn | undefined, stage: string[] | undefined) => {
        if (!char) return;
        const story = activeStoryRef.current;
        // 演的那場不評估：戲裡的情緒和好感不是角色真的（plans/meeting-merge.md 7.3）；某位累積 12 段沒寫進演後筆記就先補一則（7.4）
        if (story && isFictionMeeting(story)) { autoPlayNotes(story, '累积', MEETING_PLAY_NOTE_EVERY); return; }
        if (multi && story && isGroupMeeting(story)) {
            void runMeetingEval({
                story, gathered: multi.gathered, characters, host: char, userName: multi.gathered.present ? multi.gathered.identityName : (dateUserProfile?.name || ''),
                messages, reply, apiConfig, messageIds, stage, updateCharacter,
            }).catch(() => {});
            return;
        }
        void runDateEmotionEval({ char, story, userProfile: dateUserProfile, messages, reply, apiConfig, messageIds }).catch(() => {});
    };

    // 舊劇情向量召回要的東西（components/date/theaterArchiveRecall.ts）：照這場的段落找
    const theaterRecallInput = (story: DateStory | null | undefined, query: string, msgs: Message[]) => ({
        story, query,
        recent: story ? msgs.filter(m => meetingStoryIdOf(m) === story.id && (!m.type || m.type === 'text')) : [],
        embedding: memoryPalaceConfig?.embedding, remote: remoteVectorConfig, userName: dateUserProfile?.name,
    });

    const handleSendMessage = async (text: string, kind?: 'continue', writerKeys?: string[]): Promise<string> => {
        if (!char) throw new Error("No char");
        const sarModulePlan = getSARModuleRuntimePlan(char, dateUserProfile);
        const preset = await loadPresetFor(char);
        // 這場故事的劇情大綱（提示詞讀 char.dateScenario）
        const storyChar = withStoryEmotion(withStoryScenario(char, activeStoryRef.current), activeStoryRef.current);
        const recap = buildDateRecap(activeStoryRef.current);
        // 這場故事的時間（真實＋流動是 null，照原本走）
        const clock = makeDateClock(char, activeStoryRef.current);
        const regexEnv = { charName: char.name, userName: dateUserProfile?.name || '', vars: {}, globalVars: {}, affinity: affinityMacroValues(char) };
        // 預設的正則：兩個「只…」都沒勾的，改的是存下來的原文（同 ST）
        const storedText = preset && kind !== 'continue'
            ? applyRegexScripts(text, preset.doc.regexScripts, { placement: REGEX_PLACEMENT.userInput, stage: 'store', env: regexEnv })
            : text;

        // 重發場景：如果 DB 裡最後一條已經是這條 user 消息（上一輪發送後 API 失敗 / 網絡抖動等），
        // 就跳過重複落庫，直接走 API。與 chat app 行為對齊，讓用戶按發送鍵即可重新觸發 LLM。
        const recentCheck = await DB.getRecentMessagesByCharIdAndSource(storyLineArg(char, activeStoryRef.current), 'date', 1);
        const isRetry = recentCheck.length > 0
            && recentCheck[0].role === 'user'
            && recentCheck[0].content === storedText
            && recentCheck[0].metadata?.source === 'date';
        // API 中斷後的重試只會帶回顯示文本；從已落庫標記恢復“繼續”的完整語義。
        const isContinueTurn = kind === 'continue'
            || (isRetry && recentCheck[0].metadata?.meetingContinue === true);
        // 直接見面的第一幕（utils/dateEntry.ts）：這則是這場的起點，模型那頭另外說明沒有開場
        // 直接從庫裡看（手上那一窗可能還沒讀回來）；只有直接見面開的那場才去查
        const directStory = activeStoryRef.current?.openingMode === 'direct' ? activeStoryRef.current : null;
        const directFirst = isRetry
            ? recentCheck[0].metadata?.dateOpeningMode === 'direct'
            : !!directStory && isDirectFirstTurn(directStory, await DB.getRecentMessagesByCharIdAndSource(storyLineArg(char, directStory), 'date', 40).catch(() => dateMessages));

        let userMessageId = isRetry ? recentCheck[0]?.id : undefined;
        if (!isRetry) {
            // 在場兩位以上時你選的「這段是誰」（沒選由 saveDateRow 照上一段補，plans/meeting-merge.md 7.1）
            const sendPresent = activeStoryRef.current && !isContinueTurn && writerKeys?.length ? meetingPresentFor(turnEnv(), activeStoryRef.current, char) : undefined;
            const writerMeta = sendPresent && sendPresent.length >= 2 ? { dateWriters: presentStamps(meetingWriters(sendPresent, writerKeys)) } : {};
            // 1. Save User Msg
            userMessageId = await saveDateRow({
                ...lineMsgFields(char),
                role: 'user',
                type: 'text',
                content: storedText,
                metadata: { source: 'date', ...(isContinueTurn ? { meetingContinue: true } : {}), ...(directFirst ? DIRECT_OPENING_META : {}), ...writerMeta, ...storyTag(activeStoryRef.current) },
            }, activeStoryRef.current);
            markDateTurnDirty(char);
        }

        // 2. Prepare Context
        // Re-fetch messages. Since we saved the opening in handleEnterSession,
        // 'allMsgs' will now correctly contain: [History..., Opening, UserMsg]
        const allMsgs = await withPlayRows(await loadCharacterContextMessages(char), activeStoryRef.current);
        const preparedAllMsgs = await prepareMeetingHistory(await materializeVisionDescriptions(allMsgs, apiConfig.visionApi, { appName: '見面', charId: char.id, charName: char.name, purpose: '識圖' }), char, undefined, { regex: false, skipStoryId: activeStoryRef.current?.id });

        // Update local state for display
        setDateMessages(await loadRecentDateMessages(char.id));

        const emojis = await DB.getEmojis();
        // 好幾個人的見面：指示裡的名字是現在在場的人（一對一就是角色名）
        const castLabel = castLabelFor(char, activeStoryRef.current);
        const modelText = isContinueTurn
            ? continueInstructionFor(char, activeStoryRef.current, directFirst, castLabel)
            : storedText;
        const joinPlan = joinPlanFor(char);
        // 你剛改的名單（加人、點頭像、加入小卡）還沒寫到：這一段交代誰來了、誰走了，寫完記在那則回覆上、故事上清掉
        const arrival = activeStoryRef.current && isMultiMeeting(activeStoryRef.current) ? pendingArrival(activeStoryRef.current) : null;
        // 從劇情搬過來、有封存成向量的舊正文：從那齣戲的分區召回一段接在前情提要後面（沒標的不查，一字不差）
        const sendRecap = needsTheaterArchive(activeStoryRef.current)
            ? withTheaterArchive(recap, await recallTheaterArchive(theaterRecallInput(activeStoryRef.current, modelText, preparedAllMsgs)))
            : recap;
        // 一對一照舊；名單超過一位走多人版（components/date/meetingTurnRun.ts）
        const built = await buildMeetingTurnPayload(turnEnv(), {
            story: activeStoryRef.current, preset, host: storyChar, userProfile: dateUserProfile, allMsgs: preparedAllMsgs, emojis,
            userText: modelText, variant: 'send', recap: sendRecap, clock, model: (await meetingApiView(char)).api.model, joinRule: joinPlan.rule,
            arrival: meetingArrivalNoteFor(arrival, castNameOf) || undefined,
        });
        const { generation, multi } = built;
        // 直接見面、你先開口的那一句：附一段說明（沒有開場、這是第一幕）；按繼續的已經換成起頭的指令
        const messages: ApiMessage[] = directFirst && !isContinueTurn
            ? appendBeforePrefill(built.messages, [{ role: 'system', content: buildDirectFirstTurnNote(turnYouFor(char, activeStoryRef.current).name, castLabel, turnYouFor(char, activeStoryRef.current).spectate) } as ApiMessage], built.prefill)
            : built.messages;
        // 這則的亂數種子：生成中、存檔、顯示的 {{random}} 都一樣（utils/dateLiveView.ts）
        const seed = newDisplaySeed();
        const reply = await callLLMReply(messages, apiConfig.temperature ?? 0.85, generation, undefined, { kind: 'reply', seed, hide: sarModulePlan.requiresEnvelope }, multi?.bondLock, built.prefill);
        try {
            const rawContent = reply.content;
            const parsed = parseSARModuleReply(preset
                ? applyRegexScripts(rawContent, preset.doc.regexScripts, { placement: REGEX_PLACEMENT.aiOutput, stage: 'store', env: { ...regexEnv, ...(multi ? { charName: multi.charLabel } : {}), randomSeed: seed } })
                : rawContent, sarModulePlan);
            const sarModuleEvents = createSARModuleEventMeta(sarModulePlan);
            const userSurface = sarModulePlan.user?.phase === 'active' && parsed.userSurface
                ? createSARModuleSurfaceMeta(sarModulePlan.user, parsed.userSurface)
                : undefined;
            if (userMessageId && (sarModuleEvents.length > 0 || userSurface)) {
                await DB.updateMessageMetadata(userMessageId, previous => ({
                    ...(previous || {}),
                    ...(userSurface ? { sarModuleSurface: userSurface } : {}),
                    ...(sarModuleEvents.length > 0 ? { sarModuleEvents } : {}),
                }));
            }
            const assistantSurface = sarModulePlan.character?.phase === 'active' && parsed.assistantSurface
                ? createSARModuleSurfaceMeta(sarModulePlan.character, parsed.assistantSurface)
                : undefined;

            // 3. Save AI Response（時間跳轉的標籤先剝掉，落庫後再跳）
            const jumpTags = extractTimeJumpTags(parsed.canonical);
            // 好幾個人的見面：離席／入場／加入一起讀（這段的在場、之後誰不在）；一對一照舊只讀加入
            const landing = multi && activeStoryRef.current
                ? planMeetingReply({ story: activeStoryRef.current, cast: multi.gathered.castRefs, joinPool: multi.gathered.joinPool, text: jumpTags.cleaned })
                : null;
            const joinTags = landing ? { cleaned: landing.cleaned, meta: landing.meta } : takeJoinTags(jumpTags.cleaned, joinPlan.pool);
            const replyContent = joinTags.cleaned;
            const replyId = await saveDateRow({ ...lineMsgFields(char), role: 'assistant', type: 'text', content: replyContent, metadata: { source: 'date', ...dateReplyMeta(reply, replyContent, preset?.doc.name), ...(assistantSurface ? { sarModuleSurface: assistantSurface } : {}), ...storyTag(activeStoryRef.current), ...joinTags.meta, ...(arrival ? { dateArrival: arrival } : {}) } }, activeStoryRef.current, landing ? { stage: landing.stage } : undefined);
            if (joinTags.meta.dateJoinProposal) trackEvent('见面有人加入提议', { 选择: '出现' });
            await landMeetingCast(landing);
            if (arrival) await settleArrival(arrival);
            await landReplyJump(replyId, jumpTags.raws, clock);
            // 這則回覆落庫後評估一次：情緒（線下情緒獨立時只寫進這場故事）＋好感度（utils/dateEmotion.ts）；好幾個人一次評所有在場的
            evaluateMeetingTurn(messages, replyContent, [userMessageId as number, replyId], multi, landing?.stage);
            if (sarModulePlan.character) {
                updateCharacter(char.id, previous => ({
                    vrState: { ...(previous.vrState || { enabled: false, intervalMinutes: 120 }), sarModule: advanceSARModuleAfterReply(previous.vrState?.sarModule, sarModulePlan.character) },
                }));
            }
            if (sarModulePlan.user) {
                updateUserProfile(previous => ({
                    vrState: { ...(previous.vrState || { enabled: false }), sarModule: advanceSARModuleAfterReply(previous.vrState?.sarModule, sarModulePlan.user) },
                }));
            }
            markDateTurnDirty(char);

            // Refresh local state
            setDateMessages(await loadRecentDateMessages(char.id));

            // Memory Palace 後台流程（不阻塞返回，與聊天側一致）
            runMemoryPalacePostHook(char);
            void maybeAutoSummarize(char);

            return parsed.assistantSurface ? surfaceWithoutTags(parsed.assistantSurface) : replyContent;
        } finally {
            // 正式那則換上去了（或落庫失敗）：生成中那份收掉
            settleDateLive(char.id, seed);
        }
    };

    const handleReroll = async (rerollNote?: string): Promise<string> => {
        if (!char || dateMessages.length === 0) throw new Error("No context");

        // 拍下這一刻的照片不算一輪回覆：重擲的是它前面那則
        const rerollable = dateMessages.filter(m => !m.metadata?.dateMoment);
        const lastMsg = rerollable[rerollable.length - 1];
        if (!lastMsg || lastMsg.role !== 'assistant') throw new Error("Cannot reroll user message");

        // Keep the old reply until the replacement request succeeds.
        const allMsgs = await withPlayRows(await loadCharacterContextMessages(char), activeStoryRef.current);
        const validMsgs = allMsgs.filter(m => m.id !== lastMsg.id);
        const preparedValidMsgs = await prepareMeetingHistory(await materializeVisionDescriptions(validMsgs, apiConfig.visionApi), char, undefined, { regex: false, skipStoryId: activeStoryRef.current?.id });
        const emojis = await DB.getEmojis();

        // 重擲的是開場白（isOpening 錨點消息）：走感知同款 payload 重新生成開場。
        // 不能走下面的普通 reroll 路徑——開場白前面沒有觸發它的 user 消息。舊邏輯會
        // 先刪消息再報 "Context lost"（開場白被吞），即使上一條恰好是 user 僥倖續上，
        // 新消息也不帶 isOpening，閱讀模式會從上一次見面的開場開始切片，表現為
        // 「新見面只有立繪模式是新劇情，閱讀模式全是舊劇情」。
        // 接回原本那場的那段（dateRejoin）也是感知寫的開場，照開場重擲，只是不帶 isOpening
        if (lastMsg.metadata?.isOpening === true || lastMsg.metadata?.dateRejoin === true) {
            const rerollOpening: DateOpeningMode = lastMsg.metadata?.dateOpeningMode === 'invite' ? 'invite' : 'approach';
            // 這段開場是從開場白庫挑的：重擲就換一條開場白，不叫模型
            const previousGreetingId: string | undefined = lastMsg.metadata?.dateGreetingId;
            const nextGreeting = previousGreetingId ? pickGreeting(dateGreetingsOf(char), previousGreetingId) : undefined;
            if (nextGreeting) {
                const content = expandGreeting(nextGreeting.text, char.name, dateUserProfile.name);
                await deleteDateRow(lastMsg);
                await saveDateRow({ ...lineMsgFields(char), role: 'assistant', type: 'text', content, metadata: { ...lastMsg.metadata, dateGreetingId: nextGreeting.id } }, activeStoryRef.current);
                markDateTurnDirty(char);
                trackEvent('重掷见面回复', { 目标: '开场白' });
                setPeekGreetingId(nextGreeting.id);
                setPeekStatus(content);
                setDateMessages(await loadRecentDateMessages(char.id));
                return content;
            }
            // 生成中照最後的樣子顯示（見面畫面讀 'reply' 那份），寫完等新開場落庫才收
            const openingSeed = newDisplaySeed();
            const openingLive: DateLiveRequest = { kind: 'reply', seed: openingSeed };
            try {
                // 好幾個人的那場：開場照這段開始時的名單寫 TA 們一起
                const openingStage = dateOnStageOf(lastMsg);
                const openingStory = activeStoryRef.current && isGroupMeeting(activeStoryRef.current)
                    ? (openingStage ? meetingAtStage(activeStoryRef.current, openingStage) : activeStoryRef.current)
                    : null;
                const openingPreset = await loadPresetFor(char);
                const presetOpening = openingPreset ? await generatePresetOpening({
                    preset: openingPreset, char: withStoryEmotion(withStoryScenario(char, activeStoryRef.current), activeStoryRef.current), userProfile: dateUserProfile, msgs: preparedValidMsgs,
                    openingMode: rerollOpening, meetup: lastMsg.metadata?.dateMeetup, clock: makeDateClock(char, activeStoryRef.current),
                    temperature: Math.max(apiConfig.temperature ?? 0.85, 0.9),
                    bridge: bridgeOf(lastMsg),
                    live: openingLive,
                    story: openingStory,
                }) : null;
                const peekBuilt = presetOpening ? null : await buildMeetingPeekPayload(turnEnv(), {
                    story: openingStory,
                    host: withStoryEmotion(withStoryScenario(char, activeStoryRef.current), activeStoryRef.current),
                    userProfile: dateUserProfile,
                    allMsgs: preparedValidMsgs,
                    emojis,
                    openingMode: rerollOpening,
                    meetup: lastMsg.metadata?.dateMeetup,
                    clock: makeDateClock(char, activeStoryRef.current),
                    bridge: bridgeOf(lastMsg),
                });
                const builtinReply = peekBuilt ? await callLLMReply(peekBuilt.messages, Math.max(apiConfig.temperature ?? 0.85, 0.9), undefined, undefined, openingLive, peekBuilt.multi?.bondLock) : null;
                const content = presetOpening ? presetOpening.content : builtinReply!.content;
                const openingMeta = presetOpening ? presetOpening.meta : dateReplyMeta(builtinReply!, content);
                // 生成成功後才動庫：先刪舊開場、再帶 isOpening 落新開場，請求失敗時原劇情不丟
                await deleteDateRow(lastMsg);
                await saveDateRow({ ...lineMsgFields(char), role: 'assistant', type: 'text', content, metadata: { source: 'date', ...openingMeta, ...(lastMsg.metadata?.dateRejoin === true ? { dateRejoin: true } : { isOpening: true }), ...(rerollOpening === 'invite' ? { dateOpeningMode: 'invite' } : {}), ...(lastMsg.metadata?.dateMeetup ? { dateMeetup: lastMsg.metadata.dateMeetup } : {}), ...(lastMsg.metadata?.dateBridge ? { dateBridge: lastMsg.metadata.dateBridge } : {}), ...(lastMsg.metadata?.dateStoryId ? { dateStoryId: lastMsg.metadata.dateStoryId } : {}) } }, activeStoryRef.current, { stage: dateOnStageOf(lastMsg) });
                markDateTurnDirty(char);
                trackEvent('重掷见面回复', { 目标: '开场白' });
                // 閱讀模式空會話時頂部渲染的開場 & 退出快照裡的 peekStatus 同步成新開場
                setPeekStatus(content);

                setDateMessages(await loadRecentDateMessages(char.id));
                return content;
            } finally {
                settleDateLive(char.id, openingSeed);
            }
        }

        const validDateMsgs = preparedValidMsgs.filter(m => m.metadata?.source === 'date');
        const lastUserMsg = validDateMsgs[validDateMsgs.length - 1];
        if (!lastUserMsg || lastUserMsg.role !== 'user') throw new Error("Context lost");

        // Call API logic（與 handleSendMessage 共用 buildSessionPayload，只差 variant）
        // 歷史裁到被重擲的那一輪為止：見面回覆之後用戶又在普通聊天裡發過消息時，
        // validMsgs（全來源）的尾巴不是這條 date user，直接傳進去會把那條聊天消息當成
        // 「待重發的最後一條」砍掉，同時 date user 又被追加一次（丟一條、重一條）。
        const preset = await loadPresetFor(char);
        // 這場故事的劇情大綱（提示詞讀 char.dateScenario）
        const storyChar = withStoryEmotion(withStoryScenario(char, activeStoryRef.current), activeStoryRef.current);
        const recap = buildDateRecap(activeStoryRef.current);
        // 這場故事的時間（真實＋流動是 null，照原本走）；被換掉的那段帶來的時間跳轉不算（成功後撤回）
        const rerollBase = meetingWithoutMessageJumps(char, activeStoryRef.current, [lastMsg.id]);
        const clock = makeDateClock(rerollBase.char, rerollBase.story);
        const rerollMsgs = trimHistoryThrough(preparedValidMsgs, lastUserMsg.id);
        // 直接見面的第一幕（那則帶 dateOpeningMode 'direct'）：重擲也照第一幕寫
        const rerollDirectFirst = lastUserMsg.metadata?.dateOpeningMode === 'direct';
        const rerollContinue = lastUserMsg.metadata?.meetingContinue === true;
        // 好幾個人的見面：照被換掉那段開始時的名單重寫（那段讓人離開／回來的不算，成功後名單一起改回）
        const previousCast = dateCastChangeOf(lastMsg);
        const rerollStage = previousCast?.before ?? dateOnStageOf(lastMsg);
        const rerollStory = activeStoryRef.current && isGroupMeeting(activeStoryRef.current) && rerollStage
            ? meetingAtStage(activeStoryRef.current, rerollStage)
            : activeStoryRef.current;
        const rerollLabel = castLabelFor(char, rerollStory);
        const rerollText = rerollContinue
            ? continueInstructionFor(char, rerollStory, rerollDirectFirst, rerollLabel)
            : lastUserMsg.content;
        const joinPlan = joinPlanFor(char);
        // 被換掉的那段交代過誰來了、誰走了：新的一版照樣交代
        const rerollArrival = rerollStory && isMultiMeeting(rerollStory) ? dateArrivalOf(lastMsg) : undefined;
        // 內建規則以前這裡帶的是 lastUserMsg.content：「繼續」那輪重擲時模型只看到「（繼續）」四個字，改成跟送出時同一段指令
        const rerollRecap = needsTheaterArchive(rerollStory)
            ? withTheaterArchive(recap, await recallTheaterArchive(theaterRecallInput(rerollStory, rerollText, rerollMsgs)))
            : recap;
        const rerollBuilt = await buildMeetingTurnPayload(turnEnv(), {
            story: rerollStory, preset, host: storyChar, userProfile: dateUserProfile, allMsgs: rerollMsgs, emojis,
            userText: rerollText, variant: 'reroll', recap: rerollRecap, clock, model: (await meetingApiView(char)).api.model, joinRule: joinPlan.rule,
            arrival: meetingArrivalNoteFor(rerollArrival, castNameOf) || undefined,
        });
        const { generation, multi } = rerollBuilt;
        const messages: ApiMessage[] = rerollDirectFirst && !rerollContinue
            ? appendBeforePrefill(rerollBuilt.messages, [{ role: 'system', content: buildDirectFirstTurnNote(turnYouFor(char, rerollStory).name, rerollLabel, turnYouFor(char, rerollStory).spectate) } as ApiMessage], rerollBuilt.prefill)
            : rerollBuilt.messages;
        // Reroll 略調高溫度求多樣性，但絕不低於用戶配置的基線（用預設時照預設的溫度）。
        const sarPlan = getSARModuleRuntimePlan(char, dateUserProfile);
        const seed = newDisplaySeed();
        const reply = await callLLMReply(rerollNote ? appendDateRerollNote(messages, rerollNote) : messages, Math.max(apiConfig.temperature ?? 0.85, 0.9), generation, undefined, { kind: 'reply', seed, hide: sarPlan.requiresEnvelope }, multi?.bondLock, rerollBuilt.prefill);
        try {
            const rawContent = reply.content;
            const regexEnv = { charName: multi?.charLabel ?? char.name, userName: dateUserProfile?.name || '', vars: {}, globalVars: {}, affinity: affinityMacroValues(char), randomSeed: seed };
            const parsed = parseSARModuleReply(preset
                ? applyRegexScripts(rawContent, preset.doc.regexScripts, { placement: REGEX_PLACEMENT.aiOutput, stage: 'store', env: regexEnv })
                : rawContent, sarPlan);
            const sarModuleEvents = createSARModuleEventMeta(sarPlan);
            const userSurface = sarPlan.user?.phase === 'active' && parsed.userSurface
                ? createSARModuleSurfaceMeta(sarPlan.user, parsed.userSurface)
                : undefined;
            if (sarModuleEvents.length > 0 || userSurface) {
                await DB.updateMessageMetadata(lastUserMsg.id, previous => ({
                    ...(previous || {}),
                    ...(userSurface ? { sarModuleSurface: userSurface } : {}),
                    ...(sarModuleEvents.length > 0 ? { sarModuleEvents } : {}),
                }));
            }
            const assistantSurface = sarPlan.character?.phase === 'active' && parsed.assistantSurface
                ? createSARModuleSurfaceMeta(sarPlan.character, parsed.assistantSurface)
                : undefined;

            // 生成成功後才刪舊回覆：以前先刪後調 API，請求一失敗上一條劇情就永久消失
            // 舊回覆那一輪記下的好感度先撤回（plans/affinity.md 第 2 批），新回覆再評一次
            await rollbackAffinityForMessages(affinityScopeOf(char.id, [lastMsg]), [lastMsg.id, lastUserMsg.id], 'regenerate').catch(e => console.warn('[好感度] 見面重擲撤回失敗', e));
            await undoMeetingJumpsForMessages({ char, storyId: activeStoryRef.current?.id, messageIds: [lastMsg.id], updateCharacter, followers: followersOf(activeStoryRef.current) }).catch(e => console.warn('[時間跳轉] 重擲撤回失敗', e));
            await deleteDateRow(lastMsg);
            const jumpTags = extractTimeJumpTags(parsed.canonical);
            const landing = multi && rerollStory
                ? planMeetingReply({ story: rerollStory, cast: multi.gathered.castRefs, joinPool: multi.gathered.joinPool, text: jumpTags.cleaned, onStage: rerollStage })
                : null;
            const joinTags = landing ? { cleaned: landing.cleaned, meta: landing.meta } : takeJoinTags(jumpTags.cleaned, joinPlan.pool);
            const replyContent = joinTags.cleaned;
            const replyId = await saveDateRow({ ...lineMsgFields(char), role: 'assistant', type: 'text', content: replyContent, metadata: { source: 'date', ...dateReplyMeta(reply, replyContent, preset?.doc.name), ...(assistantSurface ? { sarModuleSurface: assistantSurface } : {}), ...storyTag(activeStoryRef.current), ...joinTags.meta, ...(rerollArrival ? { dateArrival: rerollArrival } : {}) } }, activeStoryRef.current, { stage: landing ? landing.stage : dateOnStageOf(lastMsg) });
            if (joinTags.meta.dateJoinProposal) trackEvent('见面有人加入提议', { 选择: '出现' });
            await landMeetingCast(landing, previousCast);
            await landReplyJump(replyId, jumpTags.raws, clock);
            // 這則回覆落庫後評估一次：情緒（線下情緒獨立時只寫進這場故事）＋好感度（utils/dateEmotion.ts）；好幾個人一次評所有在場的
            evaluateMeetingTurn(messages, replyContent, [lastUserMsg.id, replyId], multi, landing?.stage);
            markDateTurnDirty(char);
            trackEvent('重掷见面回复', { 目标: '回复', 附说明: rerollNote?.trim() ? '有' : '没有' });

            // Sync
            setDateMessages(await loadRecentDateMessages(char.id));

            // Memory Palace 後台流程（Reroll 也算一輪新輸出）
            runMemoryPalacePostHook(char);
            void maybeAutoSummarize(char);

            return parsed.assistantSurface ? surfaceWithoutTags(parsed.assistantSurface) : replyContent;
        } finally {
            settleDateLive(char.id, seed);
        }
    };

    // --- Editing & Deletion ---
    // 刪改同樣要打髒（對齊 Chat.tsx 的同款處理器）：雲端快照裡帶著最近對話原文，
    // 不刷的話角色到點還會提起這條已經被刪掉 / 已經改過的消息。
    const handleDeleteMessage = async (msg: Message) => {
        await deleteDateRow(msg);
        if (char) void rollbackAffinityForMessages(affinityScopeOf(char.id, [msg]), [msg.id], 'message').catch(() => {});
        if (char) void undoMeetingJumpsForMessages({ char, storyId: msg.metadata?.dateStoryId, messageIds: [msg.id], updateCharacter, followers: followersOfStoryId(msg.metadata?.dateStoryId) }).catch(() => {});
        setDateMessages(prev => prev.filter(m => m.id !== msg.id));
        markDateTurnDirty();
        trackEvent('删除一条见面消息');
    };

    const handleDeleteMessages = async (ids: number[]) => {
        if (ids.length === 0) return;
        // 多人見面的段落連副本一起刪（utils/meetingMirrorRun.ts）；一對一就是照 id 刪
        await deleteDateRows(ids.map(id => dateMessages.find(m => m.id === id) || { id, metadata: undefined }));
        if (char) void rollbackAffinityForMessages(affinityScopeOf(char.id, ids.map(id => dateMessages.find(m => m.id === id))), ids, 'message').catch(() => {});
        if (char) void undoMeetingJumpsForMessages({ char, storyId: activeStoryRef.current?.id, messageIds: ids, updateCharacter, followers: followersOf(activeStoryRef.current) }).catch(() => {});
        setDateMessages(prev => prev.filter(m => !ids.includes(m.id)));
        markDateTurnDirty();
        addToast(`已刪除 ${ids.length} 條記錄`, 'success');
        trackEvent('批量删除见面消息');
    };

    const confirmEditMessage = async () => {
        if (!editTargetMsg) return;
        const rawEdit = typeof editTargetMsg.metadata?.dateRaw === 'string';
        if (rawEdit) {
            // 改的是模型原文（含思維鏈、結構標籤）：存回原文，正文照收到回覆時那套換出來
            const preset = char ? await loadPresetFor(char) : null;
            // 原本那則的亂數種子照用：改原文重跑正則，{{random}} 抽到的跟當初一樣
            const editSeed = displaySeedOf(editTargetMsg.metadata);
            const env = { charName: char?.name || '', userName: dateUserProfile?.name || '', vars: {}, globalVars: {}, affinity: affinityMacroValues(char), ...(editSeed !== undefined ? { randomSeed: editSeed } : {}) };
            const content = contentFromDateRaw(editContent, preset?.doc.regexScripts, env);
            await editDateRowContent(editTargetMsg, content, { dateRaw: editContent });
            const patchOne = (m: Message) => (m.id === editTargetMsg.id ? { ...m, content, metadata: { ...(m.metadata || {}), dateRaw: editContent } } : m);
            setDateMessages(prev => prev.map(patchOne));
            setListMessages(prev => prev.map(patchOne));
        } else {
            await editDateRowContent(editTargetMsg, editContent);
            const patchOne = (m: Message) => (m.id === editTargetMsg.id ? { ...m, content: editContent } : m);
            setDateMessages(prev => prev.map(patchOne));
            setListMessages(prev => prev.map(patchOne));
        }
        markDateTurnDirty();
        setIsEditModalOpen(false);
        setEditTargetMsg(null);
        addToast('已修改', 'success');
        trackEvent('编辑一条见面消息');
    };

    // --- 見面記錄的閱讀頁：刪訊息（照那則所屬的故事撤回跳轉） ---
    const readerDeleteMessage = async (msg: Message) => {
        if (!char) return;
        await deleteDateRow(msg);
        void rollbackAffinityForMessages(affinityScopeOf(char.id, [msg]), [msg.id], 'message').catch(() => {});
        void undoMeetingJumpsForMessages({ char, storyId: msg.metadata?.dateStoryId, messageIds: [msg.id], updateCharacter, followers: followersOfStoryId(msg.metadata?.dateStoryId) }).catch(() => {});
        setListMessages(prev => prev.filter(m => m.id !== msg.id));
        setDateMessages(prev => prev.filter(m => m.id !== msg.id));
        markDateTurnDirty();
        addToast('已刪除', 'success');
        trackEvent('删除见面记录里的一条消息');
    };

    const readerDeleteMessages = async (ids: number[]) => {
        if (!char || ids.length === 0) return;
        await deleteDateRows(ids.map(id => listMessages.find(m => m.id === id) || { id, metadata: undefined }));
        void rollbackAffinityForMessages(affinityScopeOf(char.id, ids.map(id => listMessages.find(m => m.id === id))), ids, 'message').catch(() => {});
        void undoMeetingJumpsForMessages({ char, storyId: readerItem?.story?.id, messageIds: ids, updateCharacter, followers: followersOf(readerItem?.story) }).catch(() => {});
        setListMessages(prev => prev.filter(m => !ids.includes(m.id)));
        setDateMessages(prev => prev.filter(m => !ids.includes(m.id)));
        markDateTurnDirty();
        addToast(`已刪除 ${ids.length} 條記錄`, 'success');
        trackEvent('批量删除见面消息');
    };

    // 拍下這一刻（utils/dateMoment.ts）：只有用戶自己按
    const [capturingMoment, setCapturingMoment] = useState(false);
    /** 照片裡的角色：主角用這條線的那張，其他人照角色卡（找不到的略過） */
    const momentPeople = (ids: string[]): CharacterProfile[] => ids.flatMap(id => {
        const c = char && id === char.id ? char : rawCharacters.find(x => x.id === id);
        return c ? [c] : [];
    });
    /** 合照那則記的名單（重洗、改描述照它）；一對一沒有 */
    const momentCastOf = (msg: Message | undefined): CharacterProfile[] | undefined => {
        const ids = msg?.metadata?.momentCast;
        return Array.isArray(ids) && ids.length ? momentPeople(ids.filter((id: unknown): id is string => typeof id === 'string')) : undefined;
    };
    /** 合照裡的你：設過在場的你才有（記在那則的 momentYou，'persona:<鍵>'）；只剩這條線那張卡＝照舊一位你，不記 */
    const momentYouKeysFor = (story: DateStory | null | undefined): string[] | undefined => {
        if (!char || !story) return undefined;
        const present = meetingPresentFor(turnEnv(), story, char);
        if (!present) return undefined;
        const line = meetingLinePersonaKey(story, char, userProfileBase);
        if (present.length === 1 && present[0].personaKey === line) return undefined;
        return present.flatMap(p => (p.personaKey ? [p.key] : []));
    };
    const momentYousOf = (keys: string[] | undefined): UserProfile[] | undefined =>
        keys ? keys.flatMap(key => (key.startsWith('persona:') ? [profileForPersonaKey(userProfileBase, key.slice('persona:'.length))] : [])) : undefined;
    const momentYouOf = (msg: Message | undefined): UserProfile[] | undefined => {
        const keys = msg?.metadata?.momentYou;
        return Array.isArray(keys) ? momentYousOf(keys.filter((k: unknown): k is string => typeof k === 'string')) : undefined;
    };
    const momentLockLabel = (lock: MomentLock): string =>
        lock === 'both' ? '两张' : lock === 'all' ? '全部' : lock === 'some' ? '部分' : lock === 'none' ? '没锁' : '一张';
    const handleCaptureMoment = async () => {
        if (!char || capturingMoment) return;
        const imageConfig = apiConfig.imageGenConfig;
        if (!canCaptureDateMoment(imageConfig)) { addToast('先到「系統設置 → API 配置 → 生圖」填好，並打開「開啟角色生圖」', 'info'); return; }
        setCapturingMoment(true);
        // 不跳提示：見面記錄最下面會出現一張「相片正在沖洗……」的佔位照片（DateMomentDeveloping）
        try {
            const story = activeStoryRef.current;
            const msgs = await DB.getRecentMessagesByCharIdAndSource(storyLineArg(char, story), 'date', 200);
            const clock = storyClock(makeDateClock(char, story));
            // 好幾個人的見面是合照：拍的那一刻在場的角色＋你（plans/meeting-merge.md 第 5 節）；
            // 設過在場的你：每位你都入鏡，旁觀只拍角色（7.2）
            const groupShot = !!story && meetingTurnIsGroup(turnEnv(), story, char);
            const people = groupShot && story ? momentPeople(meetingOnStage(story)) : undefined;
            const youKeys = groupShot ? momentYouKeysFor(story) : undefined;
            const yous = momentYousOf(youKeys);
            const result = await captureDateMoment({
                char, user: dateUserProfile, story, messages: msgs,
                // 拍照寫畫面也用這一場的模型
                chatApi: (await meetingApiView(char)).api, imageConfig,
                timeText: clock ? formatStoryClock(clock, meetingClockTz(story, char), resolveCharCalendar(char)) : undefined,
                people,
                castNames: groupShot && story ? Object.fromEntries(momentPeople(meetingCast(story)).map(c => [c.id, c.name])) : undefined,
                ...(yous ? { yous } : {}),
            });
            const stored = await migrateDataUrlToRef(result.dataUrl);
            const messageId = await saveDateRow({
                ...lineMsgFields(char), role: 'assistant', type: 'image', content: stored,
                metadata: {
                    source: 'date', dateMoment: true, aiGenerated: true,
                    imagePrompt: result.scene, visionDescription: result.scene,
                    momentLock: result.lock, ...(result.lockError ? { momentLockError: result.lockError } : {}),
                    ...(people ? { momentCast: people.map(c => c.id) } : {}),
                    ...(youKeys ? { momentYou: youKeys } : {}),
                    ...storyTag(story),
                },
            }, story);
            // 相簿是附帶記錄：存不進去不影響見面記錄裡那張
            try {
                await DB.saveGalleryImage({
                    id: `img-${Date.now()}-${Math.random()}`, charId: char.id, url: stored, timestamp: Date.now(),
                    ...(lineViewPersonaKey(char) ? { personaKey: lineViewPersonaKey(char) } : {}),
                    sourceMessageId: messageId, sender: 'char', origin: 'date_moment', savedDate: getLocalDateKey(new Date()),
                    ...(normalizeLibraryDescription(result.scene) ? { description: normalizeLibraryDescription(result.scene) } : {}),
                });
            } catch (e) { console.warn('[DateMoment] 存資料庫失敗', e); }
            await loadDateMessages();
            addToast(`拍好了，也存進資料庫了（${describeMomentLock(result.lock, result.lockError)}）`, 'success');
            const shotTotal = (people?.length || 1) + (yous ? yous.length : 1);
            trackEvent('拍下见面这一刻', { 锁脸: momentLockLabel(result.lock), 人数: shotTotal <= 1 ? '1' : shotTotal === 2 ? '2' : shotTotal === 3 ? '3' : '4+' });
        } catch (e: any) {
            addToast(`照片沒拍成：${e?.message || '未知錯誤'}`, 'error');
        } finally {
            setCapturingMoment(false);
        }
    };

    // 拍下這一刻的照片頁（components/date/DateMomentPage.tsx）：點照片打開；重洗蓋掉見面記錄和資料庫那張，
    // 沒離開照片頁前留著上一張能換回去，離開時上一張沒人用了才刪
    interface MomentShot { content: string; scene: string; lock?: MomentLock; lockError?: string }
    const [momentView, setMomentView] = useState<{ msgId: number; previous?: MomentShot } | null>(null);
    const momentMsg = momentView ? dateMessages.find(m => m.id === momentView.msgId) : undefined;
    const shotOf = (msg: Message): MomentShot => ({
        content: msg.content,
        scene: typeof msg.metadata?.imagePrompt === 'string' ? msg.metadata.imagePrompt : '',
        ...(msg.metadata?.momentLock ? { lock: msg.metadata.momentLock } : {}),
        ...(msg.metadata?.momentLockError ? { lockError: msg.metadata.momentLockError } : {}),
    });
    const writeMomentShot = async (msg: Message, shot: MomentShot) => {
        await editDateRowContent(msg, shot.content);
        await DB.updateMessageMetadata(msg.id, prev => {
            const next = { ...(prev || {}), imagePrompt: shot.scene, visionDescription: shot.scene, momentEditedAt: Date.now() } as Record<string, any>;
            if (shot.lock) next.momentLock = shot.lock; else delete next.momentLock;
            if (shot.lockError) next.momentLockError = shot.lockError; else delete next.momentLockError;
            return next;
        });
        // 資料庫那張跟著換（附帶記錄：找不到或寫不進去不影響見面記錄）
        if (char) {
            try {
                const saved = await DB.findGalleryImageBySourceMessageId(char.id, msg.id);
                const description = normalizeLibraryDescription(shot.scene);
                if (saved) await DB.updateGalleryImage(saved.id, { url: shot.content, ...(description ? { description } : {}) });
            } catch (e) { console.warn('[DateMoment] 資料庫那張沒跟著換', e); }
        }
        setDateMessages(prev => prev.map(m => m.id === msg.id ? {
            ...m, content: shot.content,
            metadata: { ...m.metadata, imagePrompt: shot.scene, visionDescription: shot.scene, momentLock: shot.lock, momentLockError: shot.lockError },
        } : m));
        markDateTurnDirty();
    };
    const closeMomentView = () => {
        const previous = momentView?.previous;
        setMomentView(null);
        if (previous) void deleteBlobRefIfUnreferenced(previous.content);
    };
    const handleMomentRepaint = async (scene: string, pick: ImageStylePick, how: 'same' | 'edited' | 'revised'): Promise<boolean> => {
        if (!char || !momentMsg) return false;
        const imageConfig = apiConfig.imageGenConfig;
        if (!canCaptureDateMoment(imageConfig)) throw new Error('先到「系統設置 → API 配置 → 生圖」填好，並打開「開啟角色生圖」');
        const result = await paintDateMoment({ char, user: dateUserProfile, scene, imageConfig, style: pickOptions(pick), people: momentCastOf(momentMsg), yous: momentYouOf(momentMsg) });
        const stored = await migrateDataUrlToRef(result.dataUrl);
        const before = shotOf(momentMsg);
        await writeMomentShot(momentMsg, { content: stored, scene: result.scene, lock: result.lock, ...(result.lockError ? { lockError: result.lockError } : {}) });
        // 只留一層上一張：再上一張這時才清
        const dropped = momentView?.previous;
        setMomentView({ msgId: momentMsg.id, previous: before });
        if (dropped) void deleteBlobRefIfUnreferenced(dropped.content);
        if (result.apiFallbackFrom) addToast(`「${result.apiFallbackFrom}」沒回應，這張改用全域那組 API`, 'info');
        addToast(`洗好了（${describeMomentLock(result.lock, result.lockError)}）`, 'success');
        trackEvent('重洗见面照片', { 方式: how === 'same' ? '同一段描述' : how === 'revised' ? 'AI改写描述' : '自己改描述', 换画风: pick.styleId || pick.apiId ? '有' : '没有', 锁脸: momentLockLabel(result.lock) });
        return true;
    };
    const handleMomentRevert = async () => {
        if (!momentMsg || !momentView?.previous) return;
        const current = shotOf(momentMsg);
        await writeMomentShot(momentMsg, momentView.previous);
        setMomentView({ msgId: momentMsg.id });
        void deleteBlobRefIfUnreferenced(current.content);
        addToast('換回上一張了', 'success');
        trackEvent('换回见面照片的上一张');
    };
    const handleMomentRevise = (scene: string, instruction: string) => {
        if (!char) return Promise.reject(new Error('沒有角色'));
        return meetingApiView(char).then(view => reviseMomentScene({ chatApi: view.api, scene, instruction, charName: char.name, userName: dateUserProfile.name, names: momentCastOf(momentMsg)?.map(c => c.name), yous: momentYouOf(momentMsg)?.map(u => u.name || '對方') }));
    };
    const handleMomentSave = async () => {
        if (!char || !momentMsg) return;
        const blob = isBlobRef(momentMsg.content) ? await getBlobForRef(momentMsg.content) : await (await fetch(momentMsg.content)).blob();
        if (!blob) throw new Error('圖片已丟失，沒辦法保存');
        const result = await shareOrDownloadBlob({ blob, fileName: `見面-${char.name}-${momentMsg.id}.png`, shareTitle: `和${char.name}的這一刻` });
        if (result !== 'cancelled') addToast(result === 'shared' ? '已打開保存面板' : '已保存到本地', 'success');
    };
    const handleMomentDelete = async () => {
        if (!momentMsg) return;
        const previous = momentView?.previous;
        await handleDeleteMessage(momentMsg);
        setMomentView(null);
        if (previous) void deleteBlobRefIfUnreferenced(previous.content);
        addToast('從見面記錄刪掉了，資料庫那張還在', 'success');
    };

    const handleFinishFromSession = async (withSummary: boolean) => {
        const story = activeStoryRef.current;
        if (!char || !story || finishingStory) return;
        suppressSessionSaveRef.current = true;
        // 直接見面一句都沒說就完結：沒有東西可總結，收回去就好
        const discarded = await discardEmptyDirectStory(char, story);
        if (!discarded && !(await finishStory(char, story, withSummary, '见面菜单'))) { suppressSessionSaveRef.current = false; return; }
        setShowFinishModal(false);
        clearDateResumeAttempt();
        dateSuspend.clear(char.id);
        if (cameFromChat) { returnToChat(); return; }
        setMode('select');
        setPeekStatus('');
        setHasSavedOpening(false);
    };

    // --- 加人、請人先離開／回來（plans/meeting-merge.md 第 6 節，取代以前的「轉成劇情」）---
    const [addPeopleOpen, setAddPeopleOpen] = useState(false);
    const [addPeopleBusy, setAddPeopleBusy] = useState(false);
    // 在場的你選人頁（plans/meeting-merge.md 7.2）：見面畫面的「你」頭像打開，從下一段起
    const [presenceOpen, setPresenceOpen] = useState(false);
    // 選人頁裡又開了原創人物編輯頁：見面接的返回鍵先回到選人頁
    const presenceBackRef = useRef<(() => void) | null>(null);
    // 「加進來，接著寫 TA 到場」：見面畫面看到它變了就照「繼續」跑一輪
    const [continueRequest, setContinueRequest] = useState(0);
    // 長按演員列的頭像：那位的名片
    const [actorCardId, setActorCardId] = useState<string | null>(null);
    /**
     * 以前「轉到劇情」那條分隔線：那齣劇情已經搬成一場見面（plans/meeting-merge.md 第 6 批），
     * 這場存好、留著，到那場主角的見面記錄打開讀
     */
    const openMigratedTheater = async (theaterId: string) => {
        if (!char) return;
        const story = await DB.getDateStory(theaterStoryId(theaterId)).catch(() => undefined);
        const host = story ? characters.find(c => c.id === story.charId) : undefined;
        if (!story || !host) { addToast('那齣劇情不在了', 'info'); return; }
        clearDateResumeAttempt();
        dateSuspend.clear(char.id);
        updateCharacter(char.id, { savedDateState: { timestamp: Date.now(), peekStatus } });
        setCameFromChat(false);
        setPeekStatus('');
        setHasSavedOpening(false);
        const loaded = await openHistory(host);
        const item = buildDateStoryList(loaded.msgs, loaded.stories, host.activeDateStoryId, 'newest', s => characters.find(c => c.id === s.charId)).find(i => i.story?.id === story.id);
        if (item) setReaderKey(item.key);
        trackEvent('从见面打开搬过来的剧情');
    };

    const castNameOf = (id: string): string | undefined => (char && id === char.id ? char.name : rawCharacters.find(x => x.id === id)?.name);

    /** 這場的名單改了（加人、點頭像、加入小卡）：存回故事、畫面跟著換 */
    const patchMeetingCast = async (patch: Partial<DateStory>): Promise<DateStory | null> => {
        const story = activeStoryRef.current;
        if (!story) return null;
        const next = await patchDateStory(story.id, patch);
        if (next && activeStoryRef.current?.id === next.id) setActiveStory(next);
        if (char) markDateTurnDirty(char);
        return next;
    };

    /** 見面中改在場的你：開始之後一律存陣列（之前有好幾個你的段落，之後照好幾個你的寫法）；沒設過、又只選回這條線那張卡就不動 */
    const saveMeetingPresence = async (selections: StoryTheaterMaskSelection[], from: '见面中' | '设定') => {
        const story = activeStoryRef.current;
        if (!char || !story) return;
        const line = meetingLinePersonaKey(story, char, userProfileBase);
        const stored = presenceToStore(selections, line, userProfileBase, Array.isArray(story.presence));
        if (!story.presence && !stored) return;
        try {
            await patchMeetingCast({ presence: stored });
            trackPresence(stored || [], from);
            addToast(stored && stored.length === 0 ? '從下一段起旁觀：你寫的是旁白和指示' : '在場的你改好了，從下一段起', 'success');
        } catch (e: any) {
            addToast(`沒存成：${e?.message || e}`, 'error');
        }
    };

    const openAddPeople = () => {
        if (!activeStoryRef.current) { addToast('這場見面還沒開始，先說一句再加人', 'info'); return; }
        setAddPeopleOpen(true);
        trackEvent('打开见面加人', { 人数: isMultiMeeting(activeStoryRef.current) ? '多人' : '一对一' });
    };

    const addPeople = async (request: MeetingAddRequest) => {
        const story = activeStoryRef.current;
        if (!char || !story || addPeopleBusy) return;
        setAddPeopleBusy(true);
        try {
            const ids = request.ids.filter(id => rawCharacters.some(c => c.id === id));
            const patch = arriveMeeting(story, ids, request.how, Date.now());
            setAddPeopleOpen(false);
            if (!patch) return;
            await patchMeetingCast(patch);
            const names = ids.map(castNameOf).filter(Boolean).join('、');
            trackEvent('见面加人', { 入口: '加人页', 人数: ids.length === 1 ? '1' : '2+', 怎么来的: request.how ? '有' : '没有', 接着写: request.write ? '是' : '否' });
            if (request.write) {
                addToast(`${names}加進來了`, 'success');
                setContinueRequest(n => n + 1);
            } else {
                addToast(`${names}加進來了，下一段寫 TA 到場`, 'success');
            }
        } catch (e: any) {
            addToast(`沒加成：${e?.message || e}`, 'error');
        } finally {
            setAddPeopleBusy(false);
        }
    };

    /** 點演員列的頭像：在場的請 TA 先離開、離開的請回來（從下一段起，下一段順手交代） */
    const toggleActor = async (id: string) => {
        const story = activeStoryRef.current;
        if (!char || !story) return;
        const leaving = meetingOnStage(story).includes(id);
        const now = Date.now();
        const patch = leaving ? leaveMeeting(story, id, now) : arriveMeeting(story, [id], undefined, now);
        if (!patch) { if (leaving) addToast('至少要留一位在場', 'info'); return; }
        try {
            await patchMeetingCast(patch);
            const name = castNameOf(id) || 'TA';
            addToast(leaving ? `${name}先離開了（下一段起），再點一次請回來` : `${name}回來了（下一段起）`, 'info');
            trackEvent('见面名单变化', { 来源: '你', 变化: leaving ? '离开' : '回来' });
        } catch (e: any) {
            addToast(`名單沒改成：${e?.message || e}`, 'error');
        }
    };

    /** AI 寫到有人來了，小卡按「讓 TA 加入」：加進這場（那段已經寫到 TA 出現，下一段直接一起） */
    const acceptJoinProposal = async (messageId: number) => {
        const story = activeStoryRef.current;
        const msg = dateMessages.find(m => m.id === messageId);
        const proposal = joinProposalOf(msg);
        if (!char || !story || !proposal) return;
        try {
            const ids = proposal.ids.filter(id => rawCharacters.some(c => c.id === id));
            const patch = arriveMeeting(story, ids, proposal.how, Date.now(), true);
            if (patch) await patchMeetingCast(patch);
            const join = (meta: any) => meta?.dateJoinProposal ? { ...meta, dateJoinProposal: { ...meta.dateJoinProposal, joined: true } } : meta;
            await DB.updateMessageMetadata(messageId, join);
            setDateMessages(prev => prev.map(m => m.id === messageId ? { ...m, metadata: join(m.metadata) } : m));
            trackEvent('见面有人加入提议', { 选择: '让TA加入' });
            trackEvent('见面加人', { 入口: 'AI提议', 人数: ids.length === 1 ? '1' : '2+', 怎么来的: proposal.how ? '有' : '没有', 接着写: '否' });
            addToast(`${ids.map(castNameOf).filter(Boolean).join('、')}加進這場見面了`, 'success');
        } catch (e: any) {
            addToast(`沒加成：${e?.message || e}`, 'error');
        }
    };

    /** 撤回 AI 寫的名單變化：那次離開的請回來、回來的請走（只改名單，正文不動），那條分隔線劃掉 */
    const undoMeetingCast = async (messageId: number) => {
        const story = activeStoryRef.current;
        const msg = dateMessages.find(m => m.id === messageId);
        const change = dateCastChangeOf(msg);
        if (!char || !story || !change || change.undone) return;
        try {
            const patch = undoCastChange(story, change);
            const undo = (meta: any) => meta?.dateCastChange ? { ...meta, dateCastChange: { ...meta.dateCastChange, undone: true } } : meta;
            await DB.updateMessageMetadata(messageId, undo);
            setDateMessages(prev => prev.map(m => m.id === messageId ? { ...m, metadata: undo(m.metadata) } : m));
            if (patch) await patchMeetingCast(patch);
            trackEvent('见面名单变化', { 来源: '撤回', 变化: change.exits.length && change.enters.length ? '都有' : change.exits.length ? '离开' : '回来' });
            addToast('名單改回去了（從下一段起）', 'info');
        } catch (e: any) {
            addToast(`沒撤回成：${e?.message || e}`, 'error');
        }
    };

    /** AI 提議小卡按「先不用」 */
    const dismissJoinProposal = async (messageId: number) => {
        const dismiss = (meta: any) => meta?.dateJoinProposal ? { ...meta, dateJoinProposal: { ...meta.dateJoinProposal, dismissed: true } } : meta;
        await DB.updateMessageMetadata(messageId, dismiss);
        setDateMessages(prev => prev.map(m => m.id === messageId ? { ...m, metadata: dismiss(m.metadata) } : m));
        trackEvent('见面有人加入提议', { 选择: '先不用' });
    };

    const onExitSession = async (finalState: DateState) => {
        // 用戶主動保存並退出 = 乾淨退出，撤銷恢復哨兵。
        clearDateResumeAttempt();
        if (char) dateSuspend.clear(char.id);
        // 直接見面一句都沒說就走：這場收回去，不留空的故事和存檔
        const discarded = char ? await discardEmptyDirectStory(char, activeStoryRef.current) : false;
        if (char && discarded) {
            addToast('還沒開口就走了，這場不留紀錄', 'info');
        } else if (char) {
            updateCharacter(char.id, { savedDateState: finalState, ...chatCatchUpPatch(char, activeStoryRef.current, '离开') });
            addToast('進度已保存', 'success');
            if (activeStoryRef.current) noteDateEnded(char);
            autoPlayNotes(activeStoryRef.current, '离开');
        }
        // 來自聊天：退出見面回聊天
        if (cameFromChat) { returnToChat(); return; }
        setMode('select');
        setPeekStatus('');
        setHasSavedOpening(false);
    };

    // 從選擇頁直接進設置（不用先進見面再點菜單），改完文風／背景等即時生效
    const openSettings = (c: CharacterProfile) => {
        setActiveCharacterId(c.id);
        setPreviousMode('select');
        setMode('settings');
        trackEvent('打开见面设置面板', { from: 'select' });
    };

    // 見面記錄裡補寫／補送整場總結（直接結束的故事、或當時宮殿在忙）
    const [historyStoryBusy, setHistoryStoryBusy] = useState<string | null>(null);
    const refreshHistoryStory = async (id: string) => {
        const fresh = await DB.getDateStory(id);
        if (fresh) setListStories(list => list.map(item => (item.id === id ? fresh : item)));
        return fresh;
    };
    /** 好幾個人的見面：整場總結也送給全程在場、還沒送過的其他人（主角沒開宮殿也照送）；回傳送了幾位 */
    const sendFinalGuestsForHistory = async (story: DateStory, msgs: Message[], happenedAt: number, userName?: string): Promise<number> => {
        if (!char) return 0;
        const latest = (await DB.getDateStory(story.id)) || story;
        const out = await sendSummaryToUnsentGuests({
            host: char, story: latest, messages: msgs, characters: rawCharacters,
            configFor: x => resolveDatePalaceConfig(x, memoryPalaceConfig, apiConfig), happenedAt, ...(userName ? { userName } : {}),
        }).catch(() => ({} as Record<string, GuestPalaceOutcome | 'queued'>));
        guestToast(out);
        return Object.keys(out).length;
    };
    const sendFinalForHistory = async (story: DateStory, quietIfUnset = false, force = false) => {
        if (!char) return;
        const palace = resolveDatePalaceConfig(char, memoryPalaceConfig, apiConfig);
        if (!palace) {
            // 主角沒開宮殿：其他在場的人照送
            let sent = 0;
            if (!force && story.finalSummary) {
                setHistoryStoryBusy(story.id);
                try {
                    const msgs = await DB.getRecentMessagesByCharIdAndSource(storyLineArg(char, story), 'date', 2000);
                    const last = msgs.filter(m => m.metadata?.dateStoryId === story.id).sort((a, b) => a.id - b.id).pop();
                    sent = await sendFinalGuestsForHistory(story, msgs, last?.timestamp ?? story.completedAt ?? Date.now(), dateUserProfile?.name || undefined);
                    if (sent) await refreshHistoryStory(story.id);
                } finally {
                    setHistoryStoryBusy(null);
                }
            }
            if (!sent && !quietIfUnset) addToast('這個角色沒開記憶宮殿，或還沒設 Embedding', 'info');
            return;
        }
        setHistoryStoryBusy(story.id);
        try {
            const msgs = await DB.getRecentMessagesByCharIdAndSource(storyLineArg(char, story), 'date', 2000);
            const last = msgs.filter(m => m.metadata?.dateStoryId === story.id).sort((a, b) => a.id - b.id).pop();
            const happenedAt = last?.timestamp ?? story.completedAt ?? Date.now();
            const userName = dateUserProfile?.name || undefined;
            // 自己按的送：排著的那筆拿掉（不然背景之後又送一次）
            await dropQueuedDateSummary(story.id);
            let outcome: DatePalaceOutcome = await sendDateFinalToPalace({ char, story, config: palace, happenedAt, userName, force });
            // 宮殿正忙、沒送成：排進待存記憶，背景會自動再送（plans/memory-palace-detail.md 5.6）
            if (outcome === 'busy' || outcome === 'error') {
                const queued = await queueDateFinalForPalace({ char, story: (await DB.getDateStory(story.id)) || story, happenedAt, userName, ...(force ? { force: true } : {}), ...(outcome === 'busy' ? { busy: true } : {}) }).catch(() => false);
                if (queued) {
                    trackEvent('总结送进记忆宫殿', { 范围: '整场', 方式: force ? '还是存' : '一般', 结果: outcome === 'busy' ? '忙' : '失败' });
                    outcome = 'queued';
                }
            }
            // 在整場總結頁上按的：撞上很像的就直接看得到那條，不用 toast 叫人去找
            if (outcome === 'duplicate' && readerPanel === 'summary') addToast('宮殿裡有一條很像的，整場總結先沒存', 'info');
            else if (outcome === 'queued') addToast('記憶宮殿正在整理別的、或剛剛沒送成，整場總結排進待存記憶了，等一下會自動送進去', 'info');
            else palaceToast(outcome);
            if (outcome !== 'skipped' && outcome !== 'queued') trackEvent('总结送进记忆宫殿', { 范围: '整场', 方式: force ? '还是存' : '一般', 结果: outcome === 'stored' ? '存了' : outcome === 'duplicate' ? '很像没存' : outcome === 'busy' ? '忙' : '失败' });
            // 好幾個人的見面：順手送給全程在場、還沒送過的其他人
            if (!force) await sendFinalGuestsForHistory(story, msgs, happenedAt, userName);
            await refreshHistoryStory(story.id);
        } finally {
            setHistoryStoryBusy(null);
        }
    };
    const acceptFinalForHistory = async (story: DateStory) => {
        await dropQueuedDateSummary(story.id);
        await markDateFinalInPalace(story.id);
        trackEvent('总结送进记忆宫殿', { 范围: '整场', 方式: '算已在', 结果: '算已在' });
        await refreshHistoryStory(story.id);
    };
    const writeFinalForHistory = async (story: DateStory) => {
        if (!char) return;
        setHistoryStoryBusy(story.id);
        let written: DateStory | null = null;
        try {
            const msgs = await DB.getRecentMessagesByCharIdAndSource(storyLineArg(char, story), 'date', 2000);
            written = await writeDateFinalSummary({ char, story, userName: dateUserProfile?.name || '', api: resolveDateSummaryApi(memoryPalaceConfig?.lightLLM, char, apiConfig, summaryFallbackOf(char, story)), messages: msgs });
            await refreshHistoryStory(story.id);
            if (!written?.finalSummary) addToast('這場沒有內容可以總結', 'info');
            else addToast('整場總結寫好了', 'success');
        } catch (e: any) {
            addToast(`整場總結沒寫成（${e?.message || '未知錯誤'}）`, 'error');
        } finally {
            setHistoryStoryBusy(null);
        }
        // 照總結設定：選了「完結時送一份故事總覽」才順手送
        if (written?.finalSummary && resolveDateSummaryConfig(char).palaceMode === 'final') await sendFinalForHistory(written, true);
    };

    // ── 見面記錄（plans/date-story-list.md） ──
    const STATUS_ANALYTICS: Record<DateStoryListStatus, string> = { active: '进行中', ongoing: '未完结', completed: '已完结', legacy: '旧见面' };

    /** 重讀清單：整條線的見面訊息都讀（要算每場幾條，合併、刪除要拿整場） */
    const reloadStoryList = async (c: CharacterProfile) => {
        const [ownMsgs, ownStories, joined] = await Promise.all([
            DB.getRecentMessagesByCharIdAndSource(lineArgOf(c), 'date', Number.MAX_SAFE_INTEGER).catch(() => [] as Message[]),
            DB.getDateStories(lineArgOf(c)).catch(() => [] as DateStory[]),
            // 被找去的多人見面：那場在主角線上，這裡也列出來（只能讀）
            // 主角自己在別條線上、這條線的卡也在場過的那場也列（plans/meeting-merge.md 7.2）
            loadJoinedMeetings(c.id, { line: lineOf(c), cardKey: entryLineKey(c) }).catch(() => ({ stories: [] as DateStory[], messages: [] as Message[] })),
        ]);
        // 演的那場（plans/meeting-merge.md 7.4）：訊息在演戲線程裡，不在這條線上
        const playRows = await loadPlayThreadRows(ownStories);
        const own = playRows.length ? [...ownMsgs, ...playRows] : ownMsgs;
        const msgs = joined.messages.length ? [...own, ...joined.messages] : own;
        const stories = joined.stories.length ? [...ownStories, ...joined.stories] : ownStories;
        setListMessages(msgs);
        setListStories(stories);
        return { msgs, stories };
    };

    const openHistory = async (c: CharacterProfile) => {
        setActiveCharacterId(c.id);
        setReaderKey(null);
        setReaderFocusId(null);
        setReaderPanel(null);
        setListOrder('newest');
        setListLoading(true);
        setMode('history');
        trackEvent('打开见面记录');
        try {
            return await reloadStoryList(c);
        } finally {
            setListLoading(false);
        }
    };

    // 從羈絆的拾光、記憶宮殿跳回見面記錄的那則：見面沒有掛起中的才跳（掛起中的照舊接回那場見面）
    useEffect(() => {
        const jump = dateJumpLaunch.peek();
        if (!jump) return;
        dateJumpLaunch.consume();
        if (dateSuspend.get()) { addToast('有一場見面還沒結束，先回到那場見面', 'info'); return; }
        const target = characters.find(c => c.id === jump.charId);
        if (!target) return;
        void (async () => {
            const { msgs, stories } = await openHistory(target);
            const item = itemOfMessage(buildDateStoryList(msgs, stories, target.activeDateStoryId, 'newest', s => characters.find(c => c.id === s.charId)), jump.messageId);
            if (!item) { addToast('那則見面訊息已經不在了', 'info'); return; }
            setReaderFocusId(jump.messageId);
            setReaderKey(item.key);
            trackEvent('打开见面故事', { 状态: STATUS_ANALYTICS[item.status], 来源: '跳回原文' });
        })();
        // 只在打開那一刻讀一次字條
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    /** 點一場：進行中的那場直接接著見面，其他的用見面畫面讀（唯讀） */
    const openStoryItem = (item: DateStoryListItem) => {
        if (!char) return;
        if (item.status === 'active') {
            trackEvent('打开见面故事', { 状态: STATUS_ANALYTICS[item.status], 来源: '清单' });
            void resumeSessionFor(char);
            return;
        }
        setReaderFocusId(null);
        setReaderPanel(null);
        setReaderKey(item.key);
        trackEvent('打开见面故事', { 状态: STATUS_ANALYTICS[item.status], 来源: '清单' });
    };

    /** 閱讀頁裡「接著見面」：還沒完結的那場設成進行中，接著演 */
    const continueStoryItem = (item: DateStoryListItem) => {
        if (!char || !item.story || item.story.status !== 'ongoing') return;
        const target = item.story.id === char.activeDateStoryId ? char : { ...char, activeDateStoryId: item.story.id, savedDateState: undefined };
        if (target !== char) updateCharacter(char.id, { activeDateStoryId: item.story.id, savedDateState: undefined });
        setReaderKey(null);
        trackEvent('接着见面故事', { 原本进行中: item.status === 'active' ? '是' : '否' });
        void resumeSessionFor(target);
    };

    const renameStoryItem = async (item: DateStoryListItem, title: string) => {
        if (!char || joinedHostOf(item, char.id, lineOf(char))) return;
        const key = await renameListItem(char, item, title);
        await reloadStoryList(char);
        setReaderKey(current => (current === item.key ? key : current));
        trackEvent('改见面故事名', { 旧见面: item.story ? '否' : '是', 留空: title.trim() ? '否' : '是' });
    };

    const mergeStoryItems = async (items: DateStoryListItem[]): Promise<string | null> => {
        // 被找去的多人見面只在主角那邊合併、刪除
        if (!char || items.length < 2 || items.some(i => joinedHostOf(i, char.id, lineOf(char)))) return null;
        setHistoryBusy(true);
        try {
            const story = await mergeListItems(char, items, updateCharacter, followersOf);
            if (!story) return null;
            if (activeStory && items.some(i => i.story?.id === activeStory.id)) setActiveStory(story.status === 'ongoing' ? story : null);
            await reloadStoryList(char);
            markDateTurnDirty();
            addToast(`合併好了，共 ${items.length} 章`, 'success');
            trackEvent('合并见面故事', {
                场数: items.length === 2 ? '两场' : items.length === 3 ? '三场' : '四场以上',
                含进行中: items.some(i => i.status === 'active') ? '是' : '否',
                含旧见面: items.some(i => i.status === 'legacy') ? '是' : '否',
            });
            return `story:${story.id}`;
        } catch (e: any) {
            addToast(`合併失敗（${e?.message || '未知錯誤'}）`, 'error');
            return null;
        } finally {
            setHistoryBusy(false);
        }
    };

    const deleteStoryItems = async (items: DateStoryListItem[]) => {
        if (!char) return;
        items = items.filter(i => !joinedHostOf(i, char.id, lineOf(char)));
        if (!items.length) return;
        setHistoryBusy(true);
        try {
            const result = await deleteListItems(char, items, updateCharacter, followersOf);
            if (activeStory && items.some(i => i.story?.id === activeStory.id)) setActiveStory(null);
            await reloadStoryList(char);
            markDateTurnDirty();
            setReaderKey(current => (current && items.some(i => i.key === current) ? null : current));
            addToast(`刪掉 ${items.length} 場（${result.messages} 則）`, 'success');
            trackEvent('删除见面故事', { 数量: items.length === 1 ? '一场' : '多场', 含进行中: items.some(i => i.status === 'active') ? '是' : '否' });
        } catch (e: any) {
            addToast(`刪除失敗（${e?.message || '未知錯誤'}）`, 'error');
        } finally {
            setHistoryBusy(false);
        }
    };

    /** 導出：一場可以選 SillyTavern 聊天檔；好幾場（或全部）照時間接成一份文字 */
    const exportStoryItems = async (items: DateStoryListItem[], format: StoryExportFormat, scope: 'selected' | 'all' = 'selected') => {
        if (!char || !items.length || historyBusy) return;
        setHistoryBusy(true);
        try {
            const ordered = [...items].sort((a, b) => a.startAt - b.startAt);
            const single = ordered.length === 1 ? ordered[0] : null;
            if (format === 'st' && single) {
                const result = await shareOrDownloadFile({
                    content: buildStChatJsonl({ charName: (joinedHostOf(single, char.id, lineOf(char)) && characters.find(c => c.id === joinedHostOf(single, char.id, lineOf(char)))?.name) || char.name, userName: resolveUserProfileForChar(userProfileBase, char).name || 'User', messages: single.messages }),
                    fileName: exportFileName(`${char.name}_${single.title}`, 'SillyTavern', 'jsonl'),
                    mimeType: 'application/jsonl',
                    shareTitle: `${char.name}的見面故事`,
                });
                addToast(result === 'shared' ? '已打開分享面板' : '已匯出成 SillyTavern 聊天檔', 'success');
                trackEvent('导出聊天记录', { 类型: '见面故事', 格式: 'ST jsonl', 范围: '全部', 含记忆: '否' });
                return;
            }
            const result = await shareOrDownloadFile({
                // 被找去的那場：角色那段是主角那場寫的，標主角
                content: formatStoryListExport(char.name, ordered, undefined, item => {
                    const host = joinedHostOf(item, char.id, lineOf(char));
                    return host ? characters.find(c => c.id === host)?.name || char.name : char.name;
                }),
                fileName: makeDateHistoryFileName(char.name, scope === 'all' ? '全部' : single ? single.title : `${ordered.length}場`),
                mimeType: 'text/plain;charset=utf-8',
                shareTitle: `${char.name}的見面記錄`,
            });
            addToast(result === 'shared' ? '已打開分享面板' : '見面記錄已導出', 'success');
            if (scope === 'all') trackEvent('导出全部见面记录', { 整理方式: '按故事' });
            else trackEvent('导出见面记录', { 范围: single ? '一场' : '多场', 整理方式: '按故事' });
        } catch (error) {
            console.error('Export Date Story Error', error);
            addToast('見面記錄導出失敗', 'error');
        } finally {
            setHistoryBusy(false);
        }
    };

    // --- Render ---

    // 改一則見面訊息（見面中、見面記錄的閱讀頁共用）
    const editMessageModal = (
        <Modal isOpen={isEditModalOpen} title="編輯內容" onClose={() => setIsEditModalOpen(false)} footer={<><button onClick={() => setIsEditModalOpen(false)} className="flex-1 py-3 bg-slate-100 rounded-2xl">取消</button><button onClick={confirmEditMessage} className="flex-1 py-3 bg-primary text-white font-bold rounded-2xl">保存</button></>}>
            {typeof editTargetMsg?.metadata?.dateRaw === 'string' && (
                <p className="mb-2 text-[11px] leading-relaxed text-slate-400">這是模型回來的完整原文（思考過程、結構標籤都在）。存檔後照目前的預設重新整理顯示。</p>
            )}
            <ExpandableTextarea title="編輯內容" value={editContent} onChange={setEditContent} className={`w-full ${typeof editTargetMsg?.metadata?.dateRaw === 'string' ? 'h-[46vh]' : 'h-[50vh]'} min-h-[12rem] bg-slate-100 rounded-2xl p-4 resize-none focus:ring-1 focus:ring-primary/20 transition-all text-sm leading-relaxed`} />
        </Modal>
    );


    // 正在接回掛著的那場：先黑一下，不閃選角色頁
    if (resuming) return <div className="h-full w-full bg-black" />;

    if (mode === 'select' || !char) {
        // 6 個角色一頁，橫向翻頁（先按分組篩選，再切頁）
        // 關係線預覽：選角色頁只列認識現在這張卡的角色
        const pickable = personaLinesEnabled ? characters.filter(c => knowsPersona(c, globalPersonaKey(userProfileBase))) : characters;
        const selectChars = filterCharactersByGroup(pickable, characterGroups, selectGroupId);
        const pages: CharacterProfile[][] = [];
        for (let i = 0; i < selectChars.length; i += SELECT_PAGE_SIZE) pages.push(selectChars.slice(i, i + SELECT_PAGE_SIZE));
        if (pages.length === 0) pages.push([]);
        // 淺色主題（參考「小屋 · 小小窩」房間）：薰衣草淺背景 + 柔星點 + 襯線標題 + 羅盤環角色卡
        const th = {
            pageBg: 'linear-gradient(180deg,#efe9f7 0%,#f4eff9 45%,#f7f2fb 100%)',
            stars: 'radial-gradient(1.5px 1.5px at 14% 16%,rgba(190,160,225,.45),transparent),radial-gradient(1px 1px at 80% 12%,rgba(220,190,235,.5),transparent),radial-gradient(1.5px 1.5px at 42% 28%,rgba(180,200,240,.4),transparent),radial-gradient(1px 1px at 86% 42%,rgba(200,175,230,.4),transparent),radial-gradient(1px 1px at 22% 66%,rgba(210,185,235,.35),transparent),radial-gradient(1px 1px at 66% 80%,rgba(200,210,240,.35),transparent)',
            title: '#6a5790', titleShadow: 'rgba(170,150,220,.4)', line: 'rgba(150,120,190,.5)',
            cardBorder: 'rgba(170,140,210,.3)', cardShadow: '0 8px 22px rgba(150,120,200,.18)',
            inner: 'rgba(170,140,210,.22)', gem: 'rgba(190,160,220,.85)',
            tick: 'rgba(170,140,210,.16)', halo: 'rgba(200,175,235,.3)',
            ring1: 'rgba(180,150,215,.5)', ring2: 'rgba(180,150,215,.25)', avGlow: 'rgba(190,160,235,.4)',
        };
        // 每張卡片按序循環的柔色底——粉/薰衣草/淺藍漸變（同小小窩淺色卡）
        const CARD_TINTS = [
            'linear-gradient(180deg,rgba(250,212,228,.85),rgba(242,228,246,.8))',
            'linear-gradient(180deg,rgba(232,228,248,.85),rgba(242,238,250,.8))',
            'linear-gradient(180deg,rgba(226,216,246,.85),rgba(238,230,249,.8))',
            'linear-gradient(180deg,rgba(212,230,247,.85),rgba(234,240,250,.8))',
            'linear-gradient(180deg,rgba(226,212,245,.85),rgba(238,228,249,.8))',
            'linear-gradient(180deg,rgba(234,231,242,.88),rgba(242,240,247,.82))',
        ];
        return (
            <div className="h-full w-full relative overflow-hidden flex flex-col font-light" style={{ background: th.pageBg }}>
                {/* 柔星點氛圍 */}
                <div className="absolute inset-0 pointer-events-none opacity-70" style={{ backgroundImage: th.stars }} />

                {/* 頂欄 + 標題（z-20：「現在的我」的下拉要蓋過下面的角色卡） */}
                <div className="relative z-20 shrink-0" style={{ paddingTop: 'max(1.25rem, var(--safe-top))' }}>
                    <div className="relative flex items-center justify-center px-5 pt-2">
                        <button onClick={() => { if (cameFromChat) { returnToChat(); } else { closeApp(); } }}
                                className="absolute left-4 w-9 h-9 rounded-full flex items-center justify-center active:scale-90 transition-all"
                                style={{ color: '#8f7bb5', background: 'rgba(255,255,255,0.6)', boxShadow: '0 2px 8px rgba(150,120,200,0.15)' }}>
                            <CaretLeft size={19} weight="bold" />
                        </button>
                        <div className="text-center">
                            <h1 className="text-[26px] tracking-[0.14em]" style={{ fontFamily: `'Noto Serif SC',serif`, color: th.title, textShadow: `0 2px 18px ${th.titleShadow}` }}>選擇見面對象</h1>
                            <div className="flex items-center justify-center gap-2 mt-1.5">
                                <span className="h-px w-10" style={{ background: `linear-gradient(90deg,transparent,${th.line})` }} />
                                <span className="text-[9px] tracking-[0.4em] font-bold" style={{ color: 'rgba(150,120,190,0.75)' }}>✦ CHOOSE CHARACTER ✦</span>
                                <span className="h-px w-10" style={{ background: `linear-gradient(270deg,transparent,${th.line})` }} />
                            </div>
                        </div>
                    </div>
                    {/* 關係線：就地換「現在的我」，下面只列認識這張卡的角色 */}
                    <div className="relative z-20 flex justify-center mt-3">
                        <LinePersonaPicker characters={rawCharacters} accent="#8f7bb5" />
                    </div>
                    <div className='mb-3' />
                    {/* 分組篩選（沒建分組時不渲染）。切組後回到第一頁 */}
                    <CharacterGroupFilterBar characters={characters} groups={characterGroups} dark
                        value={selectGroupId}
                        onChange={(id) => { setSelectGroupId(id); setSelectPage(0); pagerRef.current?.scrollTo({ left: 0 }); }}
                        className="px-4 mb-3" />
                </div>

                {/* 分頁卡片區 */}
                {selectChars.length === 0 ? (
                    <div className="relative z-10 flex-1 flex flex-col items-center justify-center gap-3" style={{ color: 'rgba(150,120,190,0.7)' }}>
                        <Sparkle size={40} weight="light" />
                        <span className="text-xs tracking-wider">{characters.length ? '該分組下沒有角色' : '還沒有可見面的角色'}</span>
                    </div>
                ) : (
                    <div ref={pagerRef} onScroll={onPagerScroll}
                         className="relative z-10 flex-1 min-h-0 flex overflow-x-auto snap-x snap-mandatory no-scrollbar"
                         style={{ scrollSnapType: 'x mandatory' }}>
                        {pages.map((page, pi) => (
                            <div key={pi} className="w-full shrink-0 snap-start h-full overflow-y-auto no-scrollbar px-5 pt-4">
                                <div className="grid grid-cols-2 gap-4 pb-6">
                                    {page.map((c, idx) => {
                                        const tint = CARD_TINTS[(pi * SELECT_PAGE_SIZE + idx) % CARD_TINTS.length];
                                        return (
                                        <div key={c.id} onClick={() => handleCharClick(c)}
                                             className="group relative rounded-2xl px-3 pt-8 pb-5 flex flex-col items-center active:scale-95 transition-all overflow-hidden"
                                             style={{ background: tint, border: `1px solid ${th.cardBorder}`, boxShadow: th.cardShadow }}>
                                            {/* 內描框 + 四角寶石 */}
                                            <div className="absolute inset-[7px] rounded-xl pointer-events-none" style={{ border: `1px solid ${th.inner}` }} />
                                            <span className="absolute top-[10px] left-[10px] w-1.5 h-1.5 rotate-45" style={{ background: th.gem }} />
                                            <span className="absolute top-[10px] right-[10px] w-1.5 h-1.5 rotate-45" style={{ background: th.gem }} />
                                            <span className="absolute bottom-[10px] left-[10px] w-1.5 h-1.5 rotate-45" style={{ background: th.gem }} />
                                            <span className="absolute bottom-[10px] right-[10px] w-1.5 h-1.5 rotate-45" style={{ background: th.gem }} />
                                            {/* 在線徽標 */}
                                            <div className="absolute top-2.5 left-2.5 flex items-center gap-1 px-1.5 py-0.5 rounded-full z-10"
                                                 style={{ background: 'rgba(255,255,255,0.8)', border: '1px solid rgba(120,200,160,0.4)', boxShadow: '0 1px 4px rgba(120,90,170,0.12)' }}>
                                                <span className="relative flex h-1.5 w-1.5">
                                                    <span className="absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60 animate-ping" />
                                                    <span className="relative inline-flex rounded-full h-1.5 w-1.5 bg-emerald-500" />
                                                </span>
                                                <span className="text-[8px] font-bold text-emerald-600 tracking-wider">在線</span>
                                            </div>
                                            {/* 設置 / 記錄（豎排） */}
                                            <div className="absolute top-2 right-2 flex flex-col gap-1 z-20">
                                                <button onClick={(e) => { e.stopPropagation(); openSettings(c); }} title="見面設定"
                                                        className="w-7 h-7 rounded-lg text-purple-500 flex items-center justify-center active:scale-90 transition-all"
                                                        style={{ background: 'rgba(255,255,255,0.88)', boxShadow: '0 1px 5px rgba(120,90,170,0.2)' }}>
                                                    <GearSix size={15} weight="fill" />
                                                </button>
                                                <button onClick={(e) => { e.stopPropagation(); openHistory(c); }} title="見面記錄"
                                                        className="w-7 h-7 rounded-lg text-purple-500 flex items-center justify-center active:scale-90 transition-all"
                                                        style={{ background: 'rgba(255,255,255,0.88)', boxShadow: '0 1px 5px rgba(120,90,170,0.2)' }}>
                                                    <BookOpen size={15} weight="fill" />
                                                </button>
                                            </div>
                                            {/* 頭像 + 羅盤環 + 雙層環 + 光暈 */}
                                            <div className="relative w-[92px] h-[92px] flex items-center justify-center mt-1">
                                                <div className="absolute w-[124px] h-[124px] rounded-full" style={{ background: `repeating-conic-gradient(from 0deg, ${th.tick} 0deg 2.4deg, transparent 2.4deg 9deg)`, WebkitMaskImage: 'radial-gradient(circle, transparent 40%, #000 44%, #000 50%, transparent 55%)', maskImage: 'radial-gradient(circle, transparent 40%, #000 44%, #000 50%, transparent 55%)' }} />
                                                <div className="absolute w-[110px] h-[110px] rounded-full" style={{ background: `radial-gradient(circle, ${th.halo}, transparent 62%)` }} />
                                                <div className="absolute inset-[8px] rounded-full" style={{ border: `1px solid ${th.ring1}` }} />
                                                <div className="absolute inset-[12px] rounded-full" style={{ border: `1px solid ${th.ring2}` }} />
                                                <div className="w-[70px] h-[70px] rounded-full overflow-hidden" style={{ boxShadow: `0 0 18px ${th.avGlow}` }}>
                                                    <TokenImg value={c.avatar} className="w-full h-full object-cover" alt={c.name} />
                                                </div>
                                                {(c.savedDateState || c.activeDateStoryId) && (
                                                    <div title="有進行中的故事" className="absolute bottom-0 right-1.5 w-[22px] h-[22px] rounded-full flex items-center justify-center" style={{ background: '#fbbf24', boxShadow: '0 1px 5px rgba(180,120,20,0.4)' }}>
                                                        <Sparkle size={12} weight="fill" className="text-white" />
                                                    </div>
                                                )}
                                            </div>
                                            {/* 名字 + 簡介 */}
                                            <span className="mt-3 text-[14px] font-semibold tracking-wide truncate max-w-full" style={{ color: '#4b3b6b', fontFamily: `'Noto Serif SC',serif` }}>{c.name}</span>
                                            <span className="mt-0.5 text-[10px] truncate max-w-full" style={{ color: charSubtitle(c) ? 'rgba(120,95,160,0.78)' : 'rgba(150,130,185,0.6)' }}>{charSubtitle(c) || '走過去見 ta'}</span>
                                        </div>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>
                )}

                {/* 頁碼點 */}
                {pages.length > 1 && (
                    <div className="relative z-10 shrink-0 flex justify-center items-center gap-2 py-3">
                        {pages.map((_, pi) => (
                            <button key={pi} onClick={() => goSelectPage(pi)} aria-label={`第 ${pi + 1} 頁`}
                                    className="h-2 rounded-full transition-all"
                                    style={{ width: pi === selectPage ? 24 : 8, background: pi === selectPage ? '#a78bd6' : 'rgba(170,140,210,0.35)' }} />
                        ))}
                    </div>
                )}

                <Modal isOpen={!!pendingSessionChar} title={confirmEndStory ? '結束這段故事？' : '發現進度'} onClose={() => { setPendingSessionChar(null); setConfirmEndStory(false); if (cameFromChat) returnToChat(); }} footer={confirmEndStory
                    ? <div className="flex flex-col gap-2 w-full">
                        <button onClick={() => void handleStartNewSession(true)} disabled={finishingStory} className="w-full py-3 bg-slate-800 text-white rounded-2xl font-bold disabled:opacity-60">{finishingStory ? '正在寫整場總結…' : '完結並總結'}</button>
                        <div className="flex gap-2">
                            <button onClick={() => setConfirmEndStory(false)} disabled={finishingStory} className="flex-1 py-3 bg-slate-100 rounded-2xl text-slate-600 font-bold disabled:opacity-60">取消</button>
                            <button onClick={() => void handleStartNewSession(false)} disabled={finishingStory} className="flex-1 py-3 bg-slate-100 rounded-2xl text-slate-600 font-bold disabled:opacity-60">直接結束</button>
                        </div>
                    </div>
                    : <div className="flex gap-3 w-full"><button onClick={() => setConfirmEndStory(true)} className="flex-1 py-3 bg-slate-100 rounded-2xl text-slate-600 font-bold">開始新的故事</button><button onClick={handleResumeSession} className="flex-1 py-3 bg-green-500 text-white rounded-2xl font-bold shadow-lg shadow-green-200">繼續上次</button></div>}>
                    {confirmEndStory ? (
                        <div className="text-center text-slate-500 text-sm py-4 leading-relaxed">
                            {pendingSessionChar?.name}和你的「{pendingStory ? dateStoryLabel(pendingStory, pendingSessionChar) : '上一段見面'}」會收進已完結，之後在見面記錄的「按故事」裡回看。
                            <span className="block text-xs text-slate-400 mt-2">「完結並總結」會寫一份整場的回顧，照總結設定送進記憶宮殿。</span>
                        </div>
                    ) : (
                        <div className="text-center text-slate-500 text-sm py-4">
                            {pendingSessionChar?.name}有一段還沒結束的故事{pendingStory ? `「${dateStoryLabel(pendingStory, pendingSessionChar)}」` : ''}。
                            {pendingSessionChar?.savedDateState?.timestamp && <span className="text-xs text-slate-400 mt-2 block">(存檔時間: {new Date(pendingSessionChar.savedDateState.timestamp).toLocaleString()})</span>}
                        </div>
                    )}
                </Modal>
            </div>
        );
    }

    if (mode === 'history') {
        if (readerItem) {
            const story = readerItem.story;
            const chapterCount = story?.chapters?.length || 0;
            // 被找去的多人見面：原文在主角那邊，這裡只能讀、導出、收存（plans/meeting-merge.md）
            const joined = !!readerHostId;
            const withLabel = story ? meetingWithLabel(story, char.id, id => characters.find(c => c.id === id)?.name) : '';
            const menu: Array<{ key: string; label: string; onClick: () => void }> = [];
            if (!joined && story?.status === 'ongoing') menu.push({ key: 'continue', label: '接著見面', onClick: () => continueStoryItem(readerItem) });
            if (!joined && story) menu.push({ key: 'summary', label: '整場總結', onClick: () => setReaderPanel('summary') });
            if (!joined) menu.push({ key: 'rename', label: '改名', onClick: () => setReaderPanel('rename') });
            menu.push({ key: 'export', label: '導出', onClick: () => setReaderPanel('export') });
            const readerPreset = joined ? readerHostPreset : activePreset;
            const collect = story
                ? (joined
                    ? (ids: number[]) => void (async () => {
                        const own = await mirrorIdsOnLine(ids, lineKey(lineOf(char)));
                        if (!own.length) { addToast(`這幾段${char.name}不在場，收存不到${char.name}的羈絆裡`, 'info'); return; }
                        handleCollectToBond(own, story.id);
                    })()
                    : (ids: number[]) => handleCollectToBond(ids, story.id))
                : undefined;
            const closeReader = () => { setReaderKey(null); setReaderFocusId(null); setReaderPanel(null); };
            return (
                <>
                    <DateSession
                        key={readerItem.key}
                        char={readerHost || char}
                        userProfile={dateUserProfile}
                        messages={readerItem.messages}
                        peekStatus=""
                        presetRegex={readerPreset?.doc.regexScripts}
                        presetName={readerPreset?.doc.name}
                        onSendMessage={async () => ''}
                        onReroll={async () => ''}
                        onExit={closeReader}
                        onEditMessage={(msg) => { setEditTargetMsg(msg); setEditContent(typeof msg.metadata?.dateRaw === 'string' ? msg.metadata.dateRaw : msg.content); setIsEditModalOpen(true); }}
                        onDeleteMessage={readerDeleteMessage}
                        onDeleteMessages={readerDeleteMessages}
                        onSettings={() => {}}
                        timeJumps={readerJumps}
                        {...(readerItem.story && (readerHost || char) ? { clockTz: meetingClockTz(readerItem.story, (readerHost || char)!) } : {})}
                        onCollectToBond={collect}
                        reader={{
                            title: readerItem.title,
                            subtitle: `${readerItem.messages.length} 條 · ${listDateLabel(readerItem.startAt)} · ${storyStatusText(readerItem.status)}${chapterCount > 1 ? ` · ${chapterCount} 章` : ''}${withLabel ? ` · ${withLabel}` : ''}`,
                            readOnly: joined,
                            chapters: readerChapters,
                            focusMessageId: readerFocusId,
                            endNote: readerItem.status === 'completed' ? '— 全文完 —' : readerItem.status === 'legacy' ? '— 這次見面到這裡 —' : '— 未完待續 —',
                            onClose: closeReader,
                            menu,
                        }}
                    />
                    {readerPanel === 'summary' && story && !joined && (
                        <DateStorySummaryPage
                            story={story}
                            host={char}
                            messages={readerItem.messages}
                            userName={dateUserProfile?.name || ''}
                            title={readerItem.title}
                            busy={historyStoryBusy === story.id}
                            palaceEnabled={!!resolveDatePalaceConfig(char, memoryPalaceConfig, apiConfig)}
                            onBack={() => setReaderPanel(null)}
                            onWrite={() => void writeFinalForHistory(story)}
                            onSend={() => void sendFinalForHistory(story, false, !!story.finalSummary?.palaceQueuedAt && !!story.finalSummary?.palaceDup)}
                            onForce={() => void sendFinalForHistory(story, false, true)}
                            onAccept={() => void acceptFinalForHistory(story)}
                        />
                    )}
                    <StoryRenameModal item={readerPanel === 'rename' && !joined ? readerItem : null} onClose={() => setReaderPanel(null)} onSave={renameStoryItem} />
                    <StoryExportModal item={readerPanel === 'export' ? readerItem : null} onClose={() => setReaderPanel(null)} onExport={(items, format) => void exportStoryItems(items, format)} />
                    {editMessageModal}
                </>
            );
        }
        return (
            <>
                <DateStoryListPage
                    charName={char.name}
                    viewerId={char.id}
                    viewerLine={lineOf(char)}
                    lineNameOf={story => personaNameForKey(userProfileBase, meetingLinePersonaKey(story, char, userProfileBase) || globalPersonaKey(userProfileBase))}
                    people={listPeople}
                    items={storyItems}
                    loading={listLoading}
                    busy={historyBusy}
                    order={listOrder}
                    onToggleOrder={() => setListOrder(order => (order === 'newest' ? 'oldest' : 'newest'))}
                    onBack={handleBack}
                    onOpen={openStoryItem}
                    onRename={renameStoryItem}
                    onExport={(items, format) => void exportStoryItems(items, format)}
                    onExportAll={() => void exportStoryItems(storyItems, 'txt', 'all')}
                    onMerge={mergeStoryItems}
                    onDelete={deleteStoryItems}
                    onImportSt={() => stChatImportRef.current?.open()}
                />
                <StChatImport ref={stChatImportRef} char={char}
                    onSetActive={storyId => updateCharacter(char.id, { activeDateStoryId: storyId })}
                    onDone={() => { void reloadStoryList(char); }} />
            </>
        );
    }

    if (mode === 'entry' && char) {
        const greetingsOn = dateGreetingsOf(char).some(g => g.text.trim());
        const entryLine = entryLineKey(char);
        const entryPresent = resolveMeetingPresence({ charId: char.id, presence: entryPresence, ...(entryPlay ? { fiction: true as const } : {}) }, entryLine, userProfileBase, rawCharacters, meetingMasks);
        return (
            <DateEntryPage
                key={char.id}
                char={char}
                choice={entryChoice}
                onChoice={setEntryChoice}
                hasGreetings={greetingsOn}
                openingSource={char.dateOpeningSource || 'generate'}
                onOpeningSource={value => updateCharacter(char.id, { dateOpeningSource: value })}
                onBack={handleBack}
                onSettings={() => { setPreviousMode('entry'); setMode('settings'); trackEvent('打开见面设置面板', { from: 'entry' }); }}
                onConfirm={handleEntryConfirm}
                tuneOpen={entryTuneOpen}
                onTune={open => { setEntryTuneOpen(open); if (open) trackEvent('打开见面场景与微调'); }}
                onTuneSettings={() => { setPreviousMode('entry'); setMode('settings'); trackEvent('打开见面设置面板', { from: 'tune' }); }}
                guests={entryGuests}
                onGuests={ids => { setEntryGuests(ids); trackEvent('见面入口选一起的人', { 人数: ids.length === 0 ? '1' : ids.length === 1 ? '2' : '3+' }); }}
                candidates={joinCandidates(rawCharacters.find(x => x.id === char.id) || char, rawCharacters)}
                groups={characterGroups}
                present={entryPresent}
                presenceSelections={meetingPresenceSelections({ presence: entryPresence }, entryLine)}
                profileBase={userProfileBase}
                lineKey={entryLine}
                onPresence={selections => {
                    const stored = presenceToStore(selections, entryLine, userProfileBase);
                    setEntryPresence(stored);
                    // 旁觀沒有「讓 TA 靠近」
                    if (stored && stored.length === 0) setEntryChoice(entryChoiceFor(entryChoice, true));
                    trackPresence(stored ?? selections, '入口');
                }}
                fiction={!!entryPlay}
                onFiction={on => {
                    setEntryPlay(on ? { carryMemory: entryPlay?.carryMemory ?? false } : undefined);
                    // 改回真的見面：只留身份卡（你演的角色、原創人物只有演的那場能選）
                    if (!on && entryPresence?.some(s => !isPersonaSelection(s))) {
                        const kept = entryPresence.filter(isPersonaSelection);
                        setEntryPresence(kept.length ? presenceToStore(kept, entryLine, userProfileBase) : undefined);
                    }
                }}
                carryMemory={entryPlay?.carryMemory ?? false}
                onCarryMemory={carry => setEntryPlay({ carryMemory: carry })}
                characters={rawCharacters}
            />
        );
    }

    if (mode === 'peek') {
        // 入口選了一起見面的人：名字底下列出來（赴約、從劇情帶過來的沒有）
        const peekGuestNames = peekMeetup ? [] : entryGuestNames(entryGuests);
        // 入口選的在場的你（好幾位、旁觀）：名字底下寫出來，開場白不給選
        const peekPresence = peekMeetup ? undefined : entryPresence;
        const peekPlay = peekMeetup ? undefined : entryPlay;
        const peekPresent = peekPresence ? resolveMeetingPresence({ charId: char.id, presence: peekPresence, ...(peekPlay ? { fiction: true as const } : {}) }, entryLineKey(char), userProfileBase, rawCharacters, meetingMasks) : null;
        const peekSpectate = !!peekPresent && peekPresent.length === 0;
        return (
            <div className="h-full w-full bg-black relative flex flex-col font-sans overflow-hidden">
                {/* 隨時能走：開場還在生成也能按（會中止那次請求）。位置跟選人頁的返回鍵同一條式子（從 --safe-top 往下放，別壓到系統狀態列） */}
                <button type="button" onClick={handleBack} aria-label="返回上一頁" data-testid="date-peek-back"
                    className="absolute left-3 z-20 p-2 rounded-full text-neutral-400 hover:text-white hover:bg-white/10 active:scale-90 transition"
                    style={{ top: 'calc(max(1.25rem, var(--safe-top)) + 0.5rem)' }}>
                    <CaretLeft size={22} weight="bold" />
                </button>
                <div className="pt-24 flex flex-col items-center z-10 shrink-0">
                     <div className="text-xs font-mono text-neutral-500 mb-2 tracking-[0.2em] font-medium">{virtualTime.day.toUpperCase()} {formatTime()}</div>
                     {/* 名字一律排一行，長了縮小（utils/nameFit.ts）；以前英文名折兩行、貼著螢幕左邊 */}
                     <div className="w-full" style={{ containerType: 'inline-size' }}>
                         <h2 title={char.name} data-testid="date-peek-name" className="mx-auto font-light text-white uppercase text-center whitespace-nowrap overflow-hidden text-ellipsis leading-[1.3]" style={{ maxWidth: '88cqw', ...peekNameStyle(char.name) }}>{char.name}</h2>
                     </div>
                     {peekGuestNames.length > 0 && <div className="mt-3 text-[11px] tracking-[0.25em] text-neutral-400" data-testid="date-peek-guests">和 {peekGuestNames.join('、')}</div>}
                     {peekPresent && <div className="mt-2 text-[11px] tracking-[0.2em] text-neutral-500" data-testid="date-peek-you">{peekSpectate ? '旁觀 · 你不在場' : meetingYouLabel(peekPresent)}</div>}
                     {peekPlay && <div className="mt-2 text-[11px] tracking-[0.2em] text-amber-200/70" data-testid="date-peek-play">演一場戲{peekPlay.carryMemory ? ' · 演員帶著自己的記憶' : ''}</div>}
                     {!peekMeetup ? (
                         /* 從入口選了票進來的：方式在入口選，這裡只標出來；要換按返回回到入口 */
                         <button type="button" onClick={handleBack} className="mt-6 px-4 py-1.5 rounded-full border border-neutral-800 bg-neutral-950 text-[11px] tracking-wider text-neutral-400 hover:text-neutral-200 transition" data-testid="date-opening-label">
                             {entryChoiceLabel(openingMode === 'invite' ? 'invite' : 'approach', peekGuestNames.length > 0, peekSpectate)} · 換一種
                         </button>
                     ) : <div className="mt-6 grid grid-cols-2 rounded-full border border-neutral-800 bg-neutral-950 p-1 text-[11px] tracking-wider" role="radiogroup" aria-label="開場方式" data-testid="date-opening-mode">
                         {([['approach', '我走過去'], ['invite', '讓 ta 來找我']] as const).map(([value, label]) => (
                             <button
                                 key={value}
                                 role="radio"
                                 aria-checked={openingMode === value}
                                 onClick={() => { if (openingMode !== value) startPeek(char, value); }}
                                 className={`rounded-full px-4 py-1.5 transition ${openingMode === value ? 'bg-white text-black font-bold' : 'text-neutral-500 hover:text-neutral-300'}`}
                             >
                                 {label}
                             </button>
                         ))}
                     </div>}
                </div>
                {dateGreetingsOf(char).some(g => g.text.trim()) && !peekMeetup && peekGuestNames.length === 0 && !peekPresent && (
                    <div className="relative z-10 flex justify-center -mt-1 mb-2">
                        <div role="radiogroup" aria-label="開場怎麼來" className="flex rounded-full border border-neutral-800 bg-neutral-900/80 p-1 text-xs">
                            {([['generate', '模型寫開場'], ['greeting', '用開場白']] as const).map(([value, label]) => {
                                const active = (char.dateOpeningSource || 'generate') === value;
                                return (
                                    <button key={value} type="button" role="radio" aria-checked={active}
                                        onClick={() => { if (active) return; updateCharacter(char.id, { dateOpeningSource: value }); startPeek(char, openingMode, peekMeetup, true, value); }}
                                        className={`rounded-full px-4 py-1.5 transition disabled:opacity-50 ${active ? 'bg-white text-black font-bold' : 'text-neutral-500 hover:text-neutral-300'}`}>
                                        {label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}
                {(peekLoading || peekStatus) && (
                    <div className={peekLoading ? 'contents' : 'flex-1 min-h-0 flex flex-col px-8 pb-10 z-10 animate-fade-in'}>
                        <DatePeekOpening
                            char={char}
                            userName={dateUserProfile.name || ''}
                            regex={activePreset?.doc.regexScripts ?? null}
                            hasPreset={!!activePreset}
                            loading={peekLoading}
                            status={peekStatus}
                            seed={displaySeedOf(peekMeta)}
                            waitingLabel={openingMode === 'invite' ? `${[char.name, ...peekGuestNames].join('、')} 正在過來...` : '正在感知...'}
                            castChars={peekGuestNames.length ? [char, ...entryGuests.flatMap(id => rawCharacters.filter(x => x.id === id))] : undefined}
                            onCancel={handleBack}
                            onGoHome={() => handlePeekLeave({ kind: 'home' })}
                            onGoChat={() => setPeekQuickChat(true)}
                        />
                        {!peekLoading && peekStatus && (
                            <>
                                <div className="shrink-0 flex flex-col items-center gap-6">
                                     <div className="w-full flex gap-3">
                                         {/* 修改這裡：調用 handleEnterSession 確保開場白被保存 */}
                                         <button onClick={handleEnterSession} className="flex-1 h-14 bg-white text-black rounded-full font-bold tracking-[0.1em] text-sm shadow-[0_0_20px_rgba(255,255,255,0.1)] active:scale-95 transition-transform hover:bg-neutral-200">{peekSpectate ? '接著看 (Watch)' : openingMode === 'invite' ? '回應 ta (Meet)' : '走過去 (Approach)'}</button>
                                         <button onClick={() => { trackEvent('重新感知一次角色状态'); startPeek(char); }} className="w-14 h-14 bg-neutral-800 text-white rounded-full flex items-center justify-center border border-neutral-700 shadow-lg active:scale-90 transition-transform"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99" /></svg></button>
                                     </div>
                                     <div className="flex flex-col items-center gap-3 text-[10px] text-neutral-600 font-medium tracking-wider"><button onClick={() => { setPreviousMode('peek'); setMode('settings'); trackEvent('打开见面设置面板', { from: 'peek' }); }} className="hover:text-neutral-400 transition-colors">見面設定</button><button onClick={handleBack} className="hover:text-neutral-400 transition-colors">悄悄離開</button></div>
                                </div>
                            </>
                        )}
                    </div>
                )}
                {/* 兜底：感知結束但 peekStatus 為空（歷史上模型空回覆會走到這）——
                    以前這裡什麼都不渲染，頁面只剩角色名的純黑屏，連退出按鈕都沒有 */}
                {!peekLoading && !peekStatus && (
                    <div className="flex-1 flex flex-col items-center justify-center gap-8 -mt-20 z-10 animate-fade-in pointer-events-none [&>button]:pointer-events-auto">
                        <p className="text-sm font-light text-neutral-500 italic tracking-widest">未能感知到 {char.name} 的狀態</p>
                        <button onClick={() => { trackEvent('重新感知一次角色状态'); startPeek(char); }} className="h-12 px-10 bg-white text-black rounded-full font-bold tracking-[0.1em] text-sm active:scale-95 transition-transform hover:bg-neutral-200">重新感知</button>
                        <button onClick={handleBack} className="text-[10px] text-neutral-600 font-medium tracking-wider hover:text-neutral-400 transition-colors">悄悄離開</button>
                    </div>
                )}
                {/* 還在寫開場時「去私聊」：跟見面選單同一張小表（最多 5 人＋所有訊息） */}
                <DateQuickChatSheet
                    isOpen={peekQuickChat}
                    onClose={() => setPeekQuickChat(false)}
                    onPickChat={charId => handlePeekLeave({ kind: 'chat', charId })}
                    onAllMessages={() => handlePeekLeave({ kind: 'messages' })}
                />
            </div>
        );
    }

    if (mode === 'settings') {
        return <DateSettings char={char} onBack={() => setMode(previousMode)} />;
    }

    if (mode === 'session') {
        // 好幾個人的見面：頂端那排演員（名單順序、主角第一位；刪掉的角色不列）
        const meetingActors: MeetingActorView[] | undefined = activeStory && isMultiMeeting(activeStory) ? (() => {
            const on = meetingOnStage(activeStory);
            const arriving = pendingArrival(activeStory)?.ids || [];
            return meetingCast(activeStory).flatMap(id => {
                const c = id === char.id ? char : rawCharacters.find(x => x.id === id);
                return c ? [{ id, name: c.name, avatar: c.avatar, offstage: !on.includes(id), host: id === activeStory.charId, arriving: arriving.includes(id) }] : [];
            });
        })() : undefined;
        const actorCard = actorCardId ? rawCharacters.find(x => x.id === actorCardId) : undefined;
        // 在場的你（plans/meeting-merge.md 7.2）：這場設過才給畫面（沒設過照一對一，不多一格）
        const sessionLineKey = activeStory ? meetingLinePersonaKey(activeStory, char, userProfileBase) : undefined;
        // 演的那場一律顯示「你」：沒設過也能點了換成你演的角色或原創人物
        const sessionPresence = activeStory
            ? meetingPresentFor(turnEnv(), activeStory, char) ?? (isFictionMeeting(activeStory) ? resolveMeetingPresence(activeStory, sessionLineKey, userProfileBase, rawCharacters, meetingMasks) : undefined)
            : undefined;
        // 好幾個人：其他在場的人這一刻的情緒（開了線下情緒獨立的讀這場那份、改也寫這場）
        // 好幾個人的見面：名單上每位的角色卡（主角是這條線的那張），台詞照說話的人念、觀測卡寫是誰
        const castChars: CharacterProfile[] | undefined = activeStory && isMultiMeeting(activeStory)
            ? meetingCast(activeStory).flatMap(id => {
                const c = id === char.id ? char : rawCharacters.find(x => x.id === id);
                return c ? [c] : [];
            })
            : undefined;
        const guestEmotions: MeetingGuestEmotion[] | undefined = activeStory && isMultiMeeting(activeStory)
            ? meetingOnStage(activeStory).filter(id => id !== char.id).flatMap(id => {
                const c = rawCharacters.find(x => x.id === id);
                if (!c) return [];
                const storyId = activeStory.id;
                return [{ id, char: withMeetingEmotion(c, activeStory), onChange: isDateEmotionIndependent(c) ? (patch: Partial<EmotionState>) => { void patchMeetingGuestEmotion(c, storyId, patch); } : undefined }];
            })
            : undefined;
        return (
            <>
                <DateSession
                    char={char}
                    userProfile={dateUserProfile}
                    messages={dateMessages}
                    sessionStoryId={activeStory?.id}
                    onRequestReplyDrafts={requestDateReplyDrafts}
                    onReplyDraftPicked={() => trackEvent('使用见面回复草稿')}
                    awaitingFirstTurn={dateMessagesReady && isDirectFirstTurn(activeStory, dateMessages)}
                    peekStatus={peekStatus}
                    initialState={char.savedDateState}
                    presetRegex={activePreset?.doc.regexScripts}
                    onSendMessage={(text, kind, writers) => dateInflight.track(char.id, handleSendMessage(text, kind, writers))}
                    onReroll={note => dateInflight.track(char.id, handleReroll(note))}
                    onExit={onExitSession}
                    onQuickLeave={handleQuickLeave}
                    externalTyping={resumeTyping}
                    onEditMessage={(msg) => { setEditTargetMsg(msg); setEditContent(typeof msg.metadata?.dateRaw === 'string' ? msg.metadata.dateRaw : msg.content); setIsEditModalOpen(true); }}
                    presetName={activePreset?.doc.name}
                    onDeleteMessage={handleDeleteMessage}
                    onDeleteMessages={handleDeleteMessages}
                    timeJumps={sessionTimeJumps}
                    {...(activeStory ? { clockTz: meetingClockTz(activeStory, char) } : {})}
                    onSettings={() => {}} // Removed parent state change, DateSession handles it internally now
                    onLoadMoreHistory={handleLoadMoreDateHistory}
                    historyLoadLimit={dateLoadLimit}
                    historyReachedEnd={dateHistoryReachedEnd}
                    onFinishStory={activeStory ? () => setShowFinishModal(true) : undefined}
                    emotion={dateEmotionState(char, activeStory)}
                    emotionTimeAt={realNow => dateEmotionTime(char, activeStory, realNow)}
                    onEmotionChange={activeStory && dateEmotionState(char, activeStory) ? patch => { void patchDateEmotion(char, activeStory.id, patch); } : undefined}
                    guestEmotions={guestEmotions}
                    castChars={castChars}
                    suppressAutoSaveRef={suppressSessionSaveRef}
                    onCollectToBond={activeStory ? (ids => handleCollectToBond(ids)) : undefined}
                    onCaptureMoment={handleCaptureMoment}
                    capturingMoment={capturingMoment}
                    onOpenMoment={msg => { setMomentView({ msgId: msg.id }); trackEvent('打开见面照片'); }}
                    onAddPeople={activeStory ? openAddPeople : undefined}
                    onAcceptJoin={id => void acceptJoinProposal(id)}
                    onDismissJoin={id => void dismissJoinProposal(id)}
                    onUndoCastChange={id => void undoMeetingCast(id)}
                    onOpenStoryTheater={id => void openMigratedTheater(id)}
                    actors={meetingActors}
                    onToggleActor={id => void toggleActor(id)}
                    onActorCard={id => { setActorCardId(id); }}
                    continueRequest={continueRequest}
                    presence={sessionPresence}
                    onOpenPresence={activeStory ? () => setPresenceOpen(true) : undefined}
                    playing={activeStory && isFictionMeeting(activeStory) ? { carryMemory: activeStory.carryMemory === true } : undefined}
                    backOverride={addPeopleOpen
                        ? () => { if (!addPeopleBusy) setAddPeopleOpen(false); return true; }
                        : presenceOpen ? () => { (presenceBackRef.current || (() => setPresenceOpen(false)))(); return true; }
                        : actorCardId ? () => { setActorCardId(null); return true; } : undefined}
                />

                {presenceOpen && activeStory && (
                    <MeetingPresencePickerPage
                        host={char}
                        cast={meetingCast(activeStory).flatMap(id => { const c = id === char.id ? char : rawCharacters.find(x => x.id === id); return c ? [c] : []; })}
                        profileBase={userProfileBase}
                        lineKey={sessionLineKey}
                        initial={meetingPresenceSelections(activeStory, sessionLineKey)}
                        started
                        fiction={isFictionMeeting(activeStory)}
                        carryMemory={activeStory.carryMemory === true}
                        characters={rawCharacters}
                        ownBack={false}
                        backRef={presenceBackRef}
                        onCancel={() => setPresenceOpen(false)}
                        onDone={selections => { setPresenceOpen(false); void saveMeetingPresence(selections, '见面中'); }}
                    />
                )}

                {addPeopleOpen && activeStory && (
                    <MeetingAddPage
                        host={char}
                        candidates={joinCandidates(rawCharacters.find(x => x.id === char.id) || char, rawCharacters).filter(c => !meetingCast(activeStory).includes(c.char.id) && !meetingPlayedCharacterIds(activeStory).includes(c.char.id))}
                        groups={characterGroups}
                        busy={addPeopleBusy}
                        onCancel={() => setAddPeopleOpen(false)}
                        onAdd={request => void addPeople(request)}
                    />
                )}

                {actorCard && (
                    <CharacterCard
                        // 線下情緒獨立時看的是這場見面裡的情緒（每位一份，story.emotions）
                        char={withMeetingEmotion(actorCard, activeStory)}
                        from="date"
                        onClose={() => setActorCardId(null)}
                        // 名片裡跳去別的 App：先把這場掛起，回來接著（跟「回桌面」同一套，docs/date-quick-leave.md）
                        beforeLeave={() => { dateSuspend.suspend({ charId: char.id, charName: char.name, cameFromChat }); leavingOnPurposeRef.current = true; }}
                        returnHere={() => { setActiveCharacterId(char.id); openApp(AppID.Date); }}
                    />
                )}

                {momentMsg && (
                    <DateMomentPage
                        key={momentMsg.id}
                        char={char}
                        userName={dateUserProfile.name}
                        msg={momentMsg}
                        imageConfig={apiConfig.imageGenConfig}
                        canRevert={!!momentView?.previous}
                        onClose={closeMomentView}
                        onSave={handleMomentSave}
                        onRepaint={handleMomentRepaint}
                        onRevise={handleMomentRevise}
                        onRevert={handleMomentRevert}
                        onDelete={handleMomentDelete}
                    />
                )}

                <Modal isOpen={showFinishModal} title="完結這場故事？" onClose={() => { if (!finishingStory) setShowFinishModal(false); }} footer={
                    <div className="flex flex-col gap-2 w-full">
                        <button onClick={() => void handleFinishFromSession(true)} disabled={finishingStory} className="w-full py-3 bg-slate-800 text-white rounded-2xl font-bold disabled:opacity-60">{finishingStory ? '正在寫整場總結…' : '完結並總結'}</button>
                        <div className="flex gap-2">
                            <button onClick={() => setShowFinishModal(false)} disabled={finishingStory} className="flex-1 py-3 bg-slate-100 rounded-2xl text-slate-600 font-bold disabled:opacity-60">取消</button>
                            <button onClick={() => void handleFinishFromSession(false)} disabled={finishingStory} className="flex-1 py-3 bg-slate-100 rounded-2xl text-slate-600 font-bold disabled:opacity-60">直接完結</button>
                        </div>
                    </div>
                }>
                    <div className="text-center text-slate-500 text-sm py-2 leading-relaxed">
                        「{activeStory ? dateStoryLabel(activeStory, char) : ''}」會收進已完結，下次見面就是新的故事。
                        <span className="block text-xs text-slate-400 mt-2">「完結並總結」會寫一份整場的回顧，照總結設定送進記憶宮殿。</span>
                    </div>
                </Modal>

                {/* 記憶整理中 — 頂部浮動膠囊（與聊天側外觀一致） */}
                {memoryPalaceStatus && (
                    <div
                        className="absolute top-[76px] left-1/2 z-[150] animate-fade-in"
                        style={{ transform: 'translateX(-50%)', pointerEvents: 'none', willChange: 'transform, opacity' }}
                    >
                        <div
                            className="flex items-center gap-2.5 pl-2.5 pr-3.5 py-2 max-w-[18rem]"
                            style={{
                                background: 'rgba(255,255,255,0.88)',
                                borderRadius: 999,
                                border: '1px solid rgba(99,102,241,0.18)',
                                boxShadow: '0 6px 18px -6px rgba(15,23,42,0.22)',
                            }}
                        >
                            <span
                                className="shrink-0 inline-block w-3.5 h-3.5 rounded-full border-2 border-slate-200 animate-spin"
                                style={{ borderTopColor: '#6366f1', animationDuration: '0.9s' }}
                            />
                            <span className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                                {char.name}正在沉思
                            </span>
                            <span className="text-[10px] text-slate-400 truncate">{memoryPalaceStatus}</span>
                        </div>
                    </div>
                )}

                {/* 記憶整理結果 — 彈窗 */}
                {memoryPalaceResult && (
                    <div
                        className="absolute inset-0 z-[200] flex items-center justify-center p-4 animate-fade-in"
                        style={{ pointerEvents: 'all', background: 'rgba(15,23,42,0.55)' }}
                        onClick={() => setMemoryPalaceResult(null)}
                    >
                        <div
                            className="w-full max-w-sm max-h-[82vh] overflow-hidden flex flex-col relative"
                            style={{
                                background: 'linear-gradient(160deg, #ffffff 0%, #f8fafc 100%)',
                                borderRadius: 28,
                                border: '1px solid rgba(148,163,184,0.18)',
                                boxShadow: '0 20px 50px -20px rgba(15,23,42,0.35)',
                            }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            <div
                                className="absolute top-0 left-0 right-0 h-[2px] pointer-events-none"
                                style={{ background: 'linear-gradient(90deg, transparent, #6366f1, #a5b4fc, #6366f1, transparent)' }}
                            />
                            <div className="px-6 pt-7 pb-4 text-center">
                                <div
                                    className="w-14 h-14 mx-auto rounded-2xl flex items-center justify-center mb-3"
                                    style={{
                                        background: 'linear-gradient(135deg, rgba(99,102,241,0.12), rgba(129,140,248,0.06))',
                                        border: '1px solid rgba(99,102,241,0.15)',
                                    }}
                                >
                                    <span style={{ fontSize: 26 }}>🗂️</span>
                                </div>
                                <div className="text-[10px] tracking-[0.25em] uppercase font-semibold" style={{ color: '#6366f1' }}>Memory Palace</div>
                                <p className="text-[17px] font-bold mt-1" style={{ color: '#0f172a' }}>記憶整理完成</p>
                                <p className="text-[11px] text-slate-400 mt-1">
                                    新增 {memoryPalaceResult.stored} 條 · 去重跳過 {memoryPalaceResult.skipped} 條
                                    {memoryPalaceResult.batches.length > 1 && ` · ${memoryPalaceResult.batches.length} 批`}
                                </p>
                                {memoryPalaceResult.batches.some(b => !b.ok) && (
                                    <p className="text-[10px] text-red-500 mt-1">
                                        {memoryPalaceResult.batches.filter(b => !b.ok).map(b => `第 ${b.index} 批失敗`).join(', ')}
                                    </p>
                                )}
                            </div>
                            <div className="flex-1 overflow-y-auto px-5 pb-4 space-y-2 no-scrollbar">
                                {memoryPalaceResult.memories.map((m, i) => {
                                    const roomMeta: Record<string, { label: string; color: string }> = {
                                        living_room: { label: '客廳', color: '#f59e0b' },
                                        bedroom: { label: '臥室', color: '#8b5cf6' },
                                        study: { label: '書房', color: '#0ea5e9' },
                                        user_room: { label: '用戶房間', color: '#ec4899' },
                                        self_room: { label: '自我房間', color: '#10b981' },
                                        attic: { label: '閣樓', color: '#6366f1' },
                                        windowsill: { label: '窗台', color: '#14b8a6' },
                                    };
                                    const meta = roomMeta[m.room] || { label: m.room, color: '#64748b' };
                                    const roomLabel = getRoomLabel(m.room as any, dateUserProfile?.name) || meta.label;
                                    return (
                                        <div
                                            key={i}
                                            className="p-3 rounded-2xl"
                                            style={{
                                                background: 'rgba(255,255,255,0.75)',
                                                border: `1px solid ${meta.color}22`,
                                                boxShadow: `0 2px 8px ${meta.color}14, inset 0 1px 0 rgba(255,255,255,0.8)`,
                                            }}
                                        >
                                            <div className="flex items-center gap-2 mb-1.5">
                                                <span className="text-[10px] px-2 py-0.5 rounded-full font-semibold"
                                                    style={{ background: `${meta.color}18`, color: meta.color }}
                                                >
                                                    {roomLabel}
                                                </span>
                                                <span className="text-[10px] text-slate-400">{m.mood}</span>
                                                <span className="text-[10px] font-bold ml-auto" style={{ color: '#f59e0b' }}>{'★'.repeat(Math.min(m.importance, 5))}</span>
                                            </div>
                                            <p className="text-[12px] text-slate-700 leading-relaxed">{m.content}</p>
                                            {m.tags.length > 0 && (
                                                <div className="flex gap-1 mt-2 flex-wrap">
                                                    {m.tags.map((t, j) => (
                                                        <span key={j} className="text-[9px] px-1.5 py-0.5 rounded-full"
                                                            style={{ background: 'rgba(148,163,184,0.15)', color: '#64748b' }}
                                                        >{t}</span>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                                {memoryPalaceResult.memories.length === 0 && (
                                    <p className="text-center text-xs text-slate-400 py-4">本次未提取到新記憶</p>
                                )}
                            </div>
                            <div className="px-6 pb-6 pt-2">
                                <button
                                    onClick={() => setMemoryPalaceResult(null)}
                                    className="w-full py-3 text-white text-[13px] font-bold rounded-2xl active:scale-[0.98] transition-transform"
                                    style={{
                                        background: 'linear-gradient(135deg, #6366f1, #4f46e5)',
                                        boxShadow: '0 6px 18px -6px rgba(79,70,229,0.5)',
                                    }}
                                >
                                    確認
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {editMessageModal}
            </>
        );
    }

    return null;
};

export default DateApp;
