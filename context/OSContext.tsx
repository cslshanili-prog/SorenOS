
import { extractReactTags } from '../utils/chatReactions';
import { applyCharReactions } from '../utils/chatReactionRun';
import { legacyChatLanguage, legacyChatLanguageKeys } from '../utils/chatLanguage';
import { detachCharacterPatch, detachGroupPatch, detachThemePatch } from '../utils/decorationTemplates';
import { isOnlinePaused, pauseAmsgForStory, resumeAmsgAfterStory } from '../utils/dateOffline';
import { isBenched, isOnStage } from '../utils/castRole';
import { pendingNpcs } from '../utils/npcMigration';
import { runNpcMigration } from '../utils/npcMigrationRun';
import { migrateOldTheaters } from '../components/date/theaterMigrationRun';
import { parsePairLineId } from '../utils/pairLine';
import { migratePhoneChatsToPairLines } from '../utils/pairLineMigration';
import { isPrimaryLine, knowsPersona, lineArgOf, lineFor, lineKey, lineMsgFields, lineOf, linePatchForChar, lineScheduleId, lineView, parseLineScheduleId, primaryLine, withLineFields } from '../utils/chatLine';
import { initializeFirstUseGuide } from '../utils/firstUseGuide';
import React, { createContext, useContext, useEffect, useState, useRef, useCallback, useMemo } from 'react';
import type { VRSARActivity } from '../types';
import { APIConfig, AppID, OSTheme, VirtualTime, CharacterProfile, CharacterGroup, WorldSection, NPCProfile, MomentPost, ChatTheme, Toast, FullBackupData, UserProfile, UserPersona, ApiPreset, GroupProfile, SystemLog, Worldbook, NovelBook, SongSheet, Message, RealtimeConfig, AppearancePreset, CloudBackupConfig, CloudBackupFile, MemoryPalaceFeatureFlags, ChatLine, RetrievalFailoverConfig } from '../types';
import { chainModeOfSlot, normalizeRetrievalFailover, retrievalChain } from '../utils/retrievalFailover';
import { applyActivePersona, globalPersonaKey, personaNameForKey, REAL_IDENTITY_PERSONA_ID, resolveUserProfileForChar } from '../utils/userPersona';
import { resolveDatePalaceConfig } from '../utils/dateSummaryPalace';
import { browserHolidayCache, deviceTimeZone, getUserHolidayReminder } from '../utils/userHolidays';
import { DB } from '../utils/db';
import type { AvatarTouchRecord } from '../utils/avatarTouch';
import { clampClaudeTemperature, modelRejectsSamplingParams, stripSamplingParams } from '../utils/samplingParamCompat';
import { buildMalformedImageDiagnostics, extractImagesInPlace, deepCloneForExport, stripBackupImages, parseImageDataUrlForBackup, imageDedupKey, backupBatchSize, type BackupObjectPath, type MalformedBackupImageDiagnostic } from '../utils/backupExport';
import { createJSZipWriter, createMemorySink, createZipStreamWriter, type ZipSink, type ZipStreamWriter } from '../utils/zipStream/writer';
import { takeViewportRescueNote } from '../utils/viewportReset';
import { clearBackupTempFiles, createOpfsSink, isOpfsSinkSupported, type OpfsSink } from '../utils/zipStream/opfsSink';
import type { BackupZipReader } from '../utils/zipStream/reader';
import { loadDeflateRaw, openZipWithFallback } from '../utils/zipStream/factory';
import { assembleV1Stream, blobChunks } from '../utils/backupV1Stream';
import { backupCancelledError, backupStoreLabel, formatProgressCount, isBackupCancelled } from '../utils/backupProgress';
import { beginBackupRun, describeInterruptedBackup, endBackupRun, interruptedBackupEventProps, isBackupRunning, isRestoreRunning, beginRestoreRun, endRestoreRun, preferredBackupSink, takeInterruptedBackupRun, updateBackupRun, type BackupRunSink } from '../utils/backupRunState';
import { isBlobRef, getBlobForRef, getLocalBlobForRef, restoreBlobRef, migrateDataUrlToRef, migrateAppearancePresetBlobRefs, migrateChatThemeBlobRefs, resolveBlobRefsDeep, resolveRefToDataUrl, BLOBREF_PREFIX, deleteBlobRefIfUnreferenced } from '../utils/blobRef';
import { resolveBlobRefsInRequestBody } from '../utils/apiBlobRefs';
import { IMAGE_CLOUD_CONFIG_KEY, loadImageCloudConfig } from '../utils/imageCloud/config';
import { startImageCloudAuto } from '../utils/imageCloud/auto';
import { collectBlobRefs, writeBlobsToZip, readBlobsIndex, restoreBlobsFromZip } from '../utils/backupBlobs';
import { initPwaIcon, clearPwaIcon } from '../utils/appIcon';
import { LEGACY_DEFAULT_WALLPAPER, isLegacyDefaultWallpaper, shouldPreserveLegacyDefaultWallpaper } from '../utils/wallpaperCompat';
import { migrateSharkpanAssets } from '../utils/sharkpanAssetMigration';
import { stripCompanionChatStyleResidue } from '../utils/companionThemeIsolation';
import { SULLY_DEFAULT_AVATAR_URL, shouldMigrateSullyAvatar } from '../utils/sullyAvatar';
import { exportStoryTheaterAppearanceSetting, restoreStoryTheaterAppearanceSetting } from '../utils/storyTheaterBackup';
import { createV2ArrayFieldWriter, writeV2Backup, assembleV2Backup, LAZY_IMPORT_FIELDS, type BackupManifest, type ZipFileWriter, type ZipFileReader } from '../utils/backupFormat';
import { externalizeVoiceMessageBlobs, restoreVoiceMessageBlobs, shouldIncludeVoiceRelatedAssetInBackup } from '../utils/voiceMessageBackup';
import { ensureCompanionVoiceAssetsForBackup, isCompanionVoiceAssetId } from '../utils/companionVoiceAssets';
import { collectCharacterCompanionVoiceAssetIds } from '../utils/companionPresets';
import { encodeVectorsForBackupChunked } from '../utils/memoryPalace/db';
import { enabledProactiveLines, ProactiveChat } from '../utils/proactiveChat';
import { isScheduleBackupAssetId } from '../utils/settledStorage';
import { clearAllCaches } from '../utils/cacheDb';
import { resolveCharacterAmsgApi, resolveCharacterChatApi, resolveCharacterMeterApi } from '../utils/characterApi';
import { tickCustomMeterTurnsForChar } from '../utils/customMeterGenerator';
import { makeTransferLedgerCallbacks, registerRealBalanceWriters } from '../utils/realBalanceLedger';
import { hasDueRecurring, settleRecurring } from '../utils/financeRecurring';
import { VRScheduler, type VRSessionOutcome } from '../utils/vrWorld/scheduler';
import { runVRSession } from '../utils/vrWorld/runSession';
import { allowsAutomaticVR } from '../utils/vrWorld/participation';
import { logVRApiCall } from '../utils/vrWorld/vrApi';
import { VR_DEFAULT_INTERVAL_MIN } from '../utils/vrWorld/constants';
import { WorldScheduler, toTickEntries } from '../utils/worldHome/scheduler';
import { runWorldEpisode, rerollWorldCharBeat, rerollWorldEpisodeAll } from '../utils/worldHome/engine';
import { migrateWorldDaySegs } from '../utils/worldHome/prompts';
import { ChatParser } from '../utils/chatParser';
import { hasVoiceTag, plainTranslation } from '../utils/voiceTranslation';
import { safeFetchJson } from '../utils/safeApi';
import { captureApiRequestOnce, getApiCallAmbientContext, mergeApiCallMeta, recordApiCall, setApiCallAmbientContext, updateApiRequestCaptureUsage } from '../utils/apiCallLog';
import { isGlobalStreamEnabled, upgradeChatBodyToStream, assembleUpgradedResponse } from '../utils/streamUpgrade';
import { rewriteStaleWorkerUrl } from '../utils/proxyWorker';
import { BACKGROUND_INTERRUPTION_NOTE, buildFetchFailureDetail, classifyFetchFailure, isBackgroundInterruption, describeReachabilityProbe, parseTargetUrl, probeOriginReachability, shouldProbeReachability, isQuietFailure, summarizeFetchRequestBody } from '../utils/networkFailureDiagnosis';
import { isPageHiddenNow, lastPageHiddenAt, trackPageBackground } from '../utils/pageBackground';
import { INSTALLED_APPS, HIDDEN_APP_NAMES } from '../constants';
import { isAnalyticsRequestUrl, trackEvent, shouldReportSnapshot, trackDataScaleOnce, trackCurrentAppearanceOnce, trackCurrentCharSettingsOnce, trackCurrentFeaturesOnce, trackCurrentSARFeaturesOnce } from '../utils/analytics';
import { loadChatInputPreferences, saveChatInputPreferences } from '../utils/chatInputPreferences';
import { collectAppearance, collectCharSettings, collectDataScale, collectFeatureFlagsAsync, collectSARFeatureFlags } from '../utils/analyticsSnapshot';
import { normalizeApiConfig, normalizeApiPreset } from '../utils/apiConfigNormalize';
import { appendSystemLog, loadSystemLogs, markAllSystemLogsRead, readSystemLogInput, saveSystemLogs, SYSTEM_LOG_EVENT } from '../utils/systemLogStore';
import type { DateMeetup } from '../utils/datePrompts';
import { CHAR_RELATIONSHIP_CHANGE_EVENT, extractRelationshipChange, type CharRelationshipChangeDetail } from '../utils/chatRelationship';
import { blockNotes, CHAT_BLOCK_CHANGE_EVENT, endChatBlock, extractBlockUser, isChatBlocked, isReconsiderDue, postponeReconsider, startChatBlock, type ChatBlockChangeDetail } from '../utils/chatBlock';
import { runCharBlockReconsider } from '../utils/chatBlockRuntime';
import { generateCharTempMessage } from '../utils/tempChatRuntime';
import { nextTempAttemptAt, TEMP_CHAT_CHANGED_EVENT } from '../utils/tempChat';
import { classifyScheduleSlot, extractNoReplyDirective } from '../utils/readNoReply';
import { followChatDeferral } from '../utils/proactiveTiming';
import { getDailyScheduleForChar } from '../utils/dailySchedule';
import { getScheduleWallClock } from '../utils/scheduleTime';
import { getCurrentSlot } from '../utils/charMusicSchedule';
import { describeDateInvite, extractDateInvite, type DateInviteMeta } from '../utils/dateInvite';
import { retryPendingPhotos } from '../utils/pendingPhoto';
import { canCharCallNow, describeCharCall, extractCharCall, INCOMING_CHAR_CALL_EVENT, markCharCallAttempt, shouldRingNow, type CharCallMeta, type IncomingCharCallDetail } from '../utils/charCall';
import { applyForcedReadNoReply, persistCharChoseNoReply } from '../utils/readNoReplyRuntime';
import { DELAYED_REPLY_CHANGED_EVENT, DELAYED_REPLY_DUE_EVENT } from '../utils/delayedReply';
import { cancelDelayedReplyEverywhere, resolveOverdueCloudDelayedReplies, takeDueDelayedRepliesForLocal } from '../utils/delayedReplyCloud';
import { getCheckPhoneApi, setCheckPhoneApi } from '../utils/checkPhoneApi';
import { markBackupDone } from '../utils/backupReminder';
import { collectSARLocalBackup, restoreSARLocalBackup } from '../utils/vrWorld/sarBackup';
import { normalizeCharacterImpression, normalizeCharacterDefaults } from '../utils/impression';
import { meterStarterPatch, withMeterStarters } from '../utils/customMeterStarters';
import { normalizeModelIds } from '../utils/modelList';
import {
  CONTEXT_RANGE_POLICY_VERSION,
  DEFAULT_MANUAL_CONTEXT_LIMIT,
  loadCharacterContextRange,
  migrateCharacterContextRange,
} from '../utils/chatContextRange';
import { isScheduleFeatureOn } from '../utils/scheduleGenerator';
import { evaluateEmotionBackground } from '../hooks/useChatAI';
import { CHAT_GEN_EVENTS, setChatViewSnapshot } from '../utils/chatGenEvents';
import { buildChatRequestPayload } from '../utils/chatRequestPayload';
import { ChatPrompts } from '../utils/chatPrompts';
import { extractHtmlBlocks } from '../utils/htmlPrompt';
import { mergePalaceFragmentsIntoMemories } from '../utils/memoryPalace/pipeline';
import { applyLinkedArchiveDeletion, LINKED_ARCHIVE_DELETED, type LinkedArchiveDeletionDetail } from '../utils/memoryPalace/linkedArchiveDeletion';
import {
  MEMORY_AUTO_ARCHIVE_SYNC_EVENT,
  repairMissingAutoArchiveMemories,
  type MemoryAutoArchiveSyncDetail,
} from '../utils/memoryPalace/autoArchive';
import { ActiveMsgClient } from '../utils/activeMsgClient';
import { charsWithOwnTzUnderWorldTz, resolveCharTimeZone } from '../utils/timezone';
import { ActiveMsgStore, exportAmsg2GlobalConfig } from '../utils/activeMsgStore';
import { charMayHaveCloudState, purgeCharAllLinesCloudState, purgeCloudCharById } from '../utils/amsg2CharCleanup';
import { allCloudIdsOf, cloudLine, cloudLineViewsOf, findCloudChar, setCloudLineRegistry } from '../utils/amsgCloudLine';
import { parseCharCredId } from '../utils/amsgLlmCredentials';
import { setGlobalWorldbooks } from '../utils/globalWorldbooks';
import { sortWorldbooks, type WorldbookArrangement } from '../utils/worldbookOrder';
import { resolveChatPresetId } from '../utils/presetBinding';
import { MEETING_PRESET_UPDATED_EVENT } from '../utils/meetingPreset/store';
import { markAmsgStateDirty, markAmsgStateDirtyForAll, resumePendingAmsgStateSync, syncAmsgToolConfigAndPrompts, wipeAmsgCloudDataForReset } from '../utils/amsgStateSync';

/** 身份段換寫法後的那一次全體重傳做過了沒（每台裝置一次） */
const AMSG_IDENTITY_LABELS_RESYNC_LS_KEY = 'amsg2_identity_labels_resync_v1';
// 時區順序倒過來（角色自己的 ＞ 世界的，plans/location-weather.md）：生效時區變了的角色重傳一次
const AMSG_TZ_PRECEDENCE_RESYNC_LS_KEY = 'amsg2_tz_char_over_world_resync_v1';
import { loadMusicPlaybackSnapshot } from './MusicContext';
import { setCharNameRegistry, setWorldRegistry } from '../utils/charNameRegistry';
import { refreshTripRegistry } from '../utils/trips';
import { deleteBondsOfChar, deleteBondsOfPersona, refreshBondRegistry, updateBond, BOND_CHANGE_EVENT, type BondChangeDetail } from '../utils/bond/store';
import { AFFINITY_BUILD_REQUEST_EVENT, AFFINITY_CHANGE_EVENT, deleteAffinityOfChar, fixOverCapAffinity, refreshAffinityRegistry, type AffinityBuildRequestDetail, type AffinityChangeDetail } from '../utils/affinity/store';
import { migrateLegacyFeeling } from '../components/affinity/legacyFeelingRun';
import { retireStarterAffectionPatch, runAffinityBuild, runPairAffinityBuild } from '../components/affinity/buildRun';
import { runAffinityOnlyEval } from '../utils/affinity/evalRun';
import { parseBondId, personaBondId } from '../utils/bond/model';
import { deleteBondEntriesOfChar, deleteBondEntriesOfPersona, refreshBondEntryRegistry } from '../utils/bond/entries';
import { deleteBondLedgerOfChar, deleteBondLedgerOfPersona, refreshBondLedgerRegistry } from '../utils/bond/ledgerStore';
import { checkGiftFollowupFromSummary, refreshGiftOrderRegistry } from '../components/bond/giftRun';
import { autoFragmentsAfterSummary } from '../components/bond/fragmentRun';
import { deleteFeelingLogOfChar, deleteFeelingLogOfPersona } from '../utils/bond/feelingStore';
import { refreshDiaryRegistry } from '../utils/bond/diaryStore';
import { diariesOfBondSync, diaryBondIds } from '../utils/bond/diaryRegistry';
import { migrateOpenStates } from '../utils/bond/store';
import { allRegisteredBondEntries } from '../utils/bond/entryRegistry';
import { BOND_OUTPUT_DONE_EVENT, runBondOutputTick, type BondOutputDone } from '../components/bond/outputRun';
import { gainToastText, runPactTick } from '../components/bond/pactRun';
import { settleBondInvitePending } from '../utils/bond/inviteActions';
import { checkSyncFromChat, checkSyncFromSummary } from '../components/bond/eventCardRun';
import { markBondOutputCloudDirty, syncBondOutputCloud } from '../components/bond/outputCloud';
import { withOutputEvent } from '../utils/bond/output';
import { relationshipChangeBlocked } from '../utils/bond/guard';
import { extractBondInvite } from '../utils/bond/invite';
import { globalAmsgApi } from '../utils/apiCenter';
import { syncAmsgLlmCredentials } from '../utils/amsgStateSync';
import {
  CHAT_FAILOVER_SLOTS, FAILOVER_SLOT_LABEL, failoverRequestKind, isKeyRejected, isRetrievalSlot, skipsFailover, type FailoverRequestKind, apiKeyOf as failoverApiKeyOf, describeSwitch, failoverInit, failureReason, identifySlot, presetNameForRequest, requestModelOf, isFailoverWorthy, isQuotaExhausted, preferredSlotForApp, mayBeQuotaStatus, isUserAbort, markApiDown, markApiUp, nextCandidates, requestApiIdentity, isApiDown, mayBeRejectedStatus, rejectedKind, type RejectedKind, retryAfterMs, rateLimitWaitMs, rateLimitCooldownMs, describeCooldown, FAILOVER_COOLDOWN_MS, chainFromPresetIds, clearFailoverStay, downScopeOf, failoverModeOf, failoverStayFor, hasFailoverStayFor, reconcileFailoverStays, setFailoverStay, stayCandidates, type FailoverMode,
  rewriteRequestForApi, sameApi, setFailoverOverride, shouldToastSwitch, type ChainEntry, type FailoverSlot, type SlotApi, failureScope, type CooldownScope, noteOriginDown,
  charApiFallbackFor, clearCharApiStays, describeCharFallback, setCharApiRedirect, type CharApiFallback, type CharApiOwner,
} from '../utils/apiFailover';
import { runScheduleAutoTick } from '../utils/scheduleAutoRun';
import { hasStoryTasks, runAmsgStoryShift } from '../utils/amsgStoryShiftRun';
import { pruneStaleTasks } from '../utils/amsg2Tasks';
import { storyShiftToastText } from '../utils/amsgStoryShift';
import { meetingApiOf } from '../utils/dateStoryApi';
import { apiSourceOf, bindApiSource } from '../utils/apiSource';
import { migrateTrajectoryMomentsToPool, MOMENT_CREATED_EVENT } from '../utils/momentsStore';
import { appReturn } from '../utils/appLaunch';
import { runMomentsAutomation, scheduleReactionsForPost } from '../utils/momentsAutoRuntime';
import { refreshMomentsGraph, setMomentsGraphInputs } from '../utils/momentsContext';
import { setStoryScenes } from '../utils/storySceneRegistry';
import { setMinimaxRegion } from '../utils/minimaxEndpoint';
import { setElevenLabsModel, setTtsProvider, setVoicePromptOverrides } from '../utils/ttsProvider';
import { LocalNotifications } from '@capacitor/local-notifications';
import { Capacitor } from '@capacitor/core';
import { formatBytes } from '../utils/format';
import { isEmotionEvalSkipped, isPersonaLinesEnabled, subscribeDevDebugAvailability, subscribeDevDebugFlags } from '../utils/devDebug';
import { ALT_ACTION_EVENT, altViaLabel, canOpenAlt, planAltRequest, resolveAltAdd, type AltActionDetail } from '../utils/altFriend';
import { decideAltsAfterSummary } from '../components/chat/altDecideRun';
import { friendInbox, strangerAddsOn } from '../utils/newFriends';
import { nextStrangerAt, strangerAddsSettings, strangerAutoStep } from '../utils/strangerFriend';
import { runStrangerAuto } from '../components/chat/strangerRun';
import { bindNewFriendsCloud, strangerCloudCovers, syncStrangerAddsCloud } from '../components/chat/newFriendsCloud';
import { altDefaultAvatar, buildAltCharacter } from '../utils/charAltGenerate';
import { newSideBudget, SIDE_ACTION_EVENT, SIDE_MESSAGE_EVENT, type SideActionDetail, type SideMessageDetail } from '../utils/sideMessage';
import { deliverSideBatch, isViewingPair, PAIR_UNREAD_EVENT, type PairUnreadDetail } from '../utils/sideMessageRun';
import { isBenignApplicationConsoleMessage } from '../utils/applicationConsole';

import { initLocalStorageMirror } from '../utils/lsMirror';
import { clearReceipts } from '../utils/memoryPalace/recallReceipts';
import { doneMarksReady } from '../utils/doneMarks';
import { cleanupInstantPushLegacyData } from '../utils/instantPushLegacyCleanup';
// 備份用：把存在 localStorage 的本機配置隨導出一起帶走（鍵名須與 importFullData 對齊）
import { exportPostOfficeLocal } from '../utils/vrWorld/postOffice';
import { exportSignalLocal } from '../utils/vrWorld/signal';
import { exportWorldHomeLocal } from '../utils/worldHome/localBackup';
import { exportLuckinLocal } from '../utils/luckinMcpClient';
import { exportMcdLocal } from '../utils/mcdMcpClient';
import { exportMcpLocal } from '../utils/mcpClient';
import { exportDesktopSkinLocal } from '../utils/desktopSkinBackup';
import { assertSupportedSullyBackup } from '../utils/backupImportPolicy';
import { createBuiltinSullyLive2DConfig, isBuiltinSullyLive2D, upgradeBuiltinSullyLive2DDefaults } from '../utils/builtinSullyLive2D';
import { normalizeCharacterRoomAssetsInPlace } from '../utils/roomTemplateAssets';
import { pickThinkingChain, stripThinkTags } from '../utils/thinkTags';
import { dropEchoedPrefill } from '../utils/presetPrefill';
import { proactiveHintTime } from '../utils/proactiveHintTime';
import { resolveTimeAwareness } from '../utils/timeAwareness';
import { loadLineStoryTime } from '../utils/lineStoryTimeLoad';
import { resolveCharCalendar } from '../utils/worldCalendar';

interface ProactiveQueueEntry {
  charId: string;
  /** proactive = 角色主動開口；reply = 延遲自動回覆到點、用戶不在這個聊天頁，背景回覆用戶的訊息。 */
  mode?: 'proactive' | 'reply';
}

const normalizeProactiveAiContent = (raw: string): string => {
  let cleaned = raw;
  cleaned = cleaned.replace(/\[(?:(?:你|User|用[户戶]|System)\s*)?[发發]送了表情包[:：]\s*(.*?)\]/g, '[[SEND_EMOJI: $1]]');
  cleaned = cleaned.replace(
    /(^|\n)\s*(?:(?:你|User|用[户戶]|System)\s*)?[发發]送了表情包[:：]\s*([^\n]+?)(?=\s*(?:\n|$))/g,
    (_match, lineStart: string, emojiName: string) => `${lineStart}[[SEND_EMOJI: ${emojiName.trim()}]]`
  );
  return cleaned;
};


type JSZipFileLike = {
  async(type: 'string' | 'base64'): Promise<string>;
  async(type: 'uint8array'): Promise<Uint8Array>;
};

type JSZipWriteOptions = {
  base64?: boolean;
  compression?: 'STORE' | 'DEFLATE';
  compressionOptions?: { level?: number };
};

type JSZipLike = {
  folder: (name: string) => { file: (name: string, data: string, options?: JSZipWriteOptions) => void } | null;
  file: {
    (name: string): JSZipFileLike | null;
    (name: string, data: string | Uint8Array, options?: JSZipWriteOptions): void;
  };
  generateAsync: (
    options: {
      type: 'blob';
      streamFiles?: boolean;
      compression?: string;
      compressionOptions?: { level: number };
    },
    onUpdate?: (metadata: { percent: number }) => void
  ) => Promise<Blob>;
};

type JSZipCtorLike = {
  new (): JSZipLike;
  loadAsync: (file: File) => Promise<JSZipLike>;
};

let jszipCtorPromise: Promise<JSZipCtorLike> | null = null;

export const IMPORT_IN_PROGRESS_KEY = 'sullyos_import_in_progress_v1';

type ImportProgressUpdate = {
  sourceSize?: number;
  assetDone?: number;
  assetTotal?: number;
  current?: string;
  currentFile?: string;
  currentFileSize?: number;
  itemDone?: number;
  itemTotal?: number;
  error?: string;
};

let _importStartedAt: number | null = null;
let _importSource: string | null = null;

const markImportInProgress = (phase: string, source?: string, update: ImportProgressUpdate = {}) => {
  try {
    let startedAt = Date.now();
    let existingSource = source || null;

    if (phase === 'parsing') {
      _importStartedAt = startedAt;
      _importSource = existingSource;
    } else {
      if (_importStartedAt) startedAt = _importStartedAt;
      if (!existingSource && _importSource) existingSource = _importSource;
    }

    localStorage.setItem(IMPORT_IN_PROGRESS_KEY, JSON.stringify({
      startedAt,
      updatedAt: Date.now(),
      phase,
      source: existingSource,
      ...update,
    }));
  } catch { /* ignore */ }
};

const clearImportInProgress = () => {
  _importStartedAt = null;
  _importSource = null;
  try { localStorage.removeItem(IMPORT_IN_PROGRESS_KEY); } catch { /* ignore */ }
};

const loadScript = (src: string): Promise<void> => new Promise((resolve, reject) => {
  const existing = document.querySelector(`script[data-src=\"${src}\"]`) as HTMLScriptElement | null;
  if (existing) {
    if ((existing as any).dataset.loaded === 'true') {
      resolve();
      return;
    }
    existing.addEventListener('load', () => resolve(), { once: true });
    existing.addEventListener('error', () => reject(new Error(`load failed: ${src}`)), { once: true });
    return;
  }

  const script = document.createElement('script');
  script.src = src;
  script.async = true;
  script.dataset.src = src;
  script.onload = () => {
    script.dataset.loaded = 'true';
    resolve();
  };
  script.onerror = () => reject(new Error(`load failed: ${src}`));
  document.head.appendChild(script);
});

const loadJSZip = async (): Promise<JSZipCtorLike> => {
  if (!jszipCtorPromise) {
    jszipCtorPromise = import('jszip')
      .then((mod) => ((mod as any).default || mod) as JSZipCtorLike)
      .catch((error) => {
        jszipCtorPromise = null;
        const msg = error instanceof Error ? error.message : 'unknown error'; const ctor = true;
        if (!ctor) throw new Error('JSZip 加載失敗');
        throw new Error(`JSZip load failed: ${msg}`);
      });
  }
  return jszipCtorPromise;
};

/**
 * 還原早期備份（一整根 data.json）時，大表的原文暫存到哪（utils/backupV1Stream.ts）。
 * 能寫磁碟就寫 OPFS 的暫存檔；不行就放記憶體（還是比整張表的物件省）。
 */
const createImportSpill = async (): Promise<ZipSink> => {
  if (isOpfsSinkSupported()) {
    try {
      return await createOpfsSink({ fileName: `import-spill-${Date.now()}.json`, type: 'application/json', verifyZipTail: false });
    } catch (error) {
      console.warn('[Backup] 開不了還原用的暫存檔，改放記憶體', error);
    }
  }
  return createMemorySink('application/json');
};

/**
 * 從雲端抓回來的備份檔放哪（plans/backup-streaming.md 第 3d 批）：能寫磁碟就一段一段寫進 OPFS 的暫存檔，
 * 不在記憶體裡攢整包；不行就放記憶體（跟以前一樣）。
 */
const createRestoreDownloadStore = async (): Promise<ZipSink> => {
  if (isOpfsSinkSupported()) {
    try {
      // 不驗 zip 結尾：下載回來的檔對不對，交給後面開備份包那一步判斷（訊息比較清楚）
      return await createOpfsSink({ fileName: `restore-download-${Date.now()}.zip`, verifyZipTail: false });
    } catch (error) {
      console.warn('[Backup] 開不了下載用的暫存檔，改放記憶體', error);
    }
  }
  return createMemorySink();
};

/** 早期備份小於這個大小就照舊整根讀：小檔沒有記憶體問題，走驗證最久的那條路 */
const V1_STREAM_MIN_BYTES = 8 * 1024 * 1024;

/**
 * 打開要還原的備份包。預設用隨機讀取器：只讀檔尾的目錄，要哪個條目才去讀那一段，
 * 整個檔不進記憶體（plans/backup-streaming.md 第 3 批）。它讀不懂的 zip（加密、分卷、不認得的壓縮法）
 * 才退回 JSZip 整包讀；排查開關 localStorage backup_zip_reader = 'jszip' 也走舊的。
 */
const openBackupZip = async (file: File): Promise<BackupZipReader> => {
  let forceLegacy = false;
  try { forceLegacy = localStorage.getItem('backup_zip_reader') === 'jszip'; } catch { /* ignore */ }
  return openZipWithFallback(file, { forceLegacy });
};

// 默認實時配置
const defaultRealtimeConfig: RealtimeConfig = {
  weatherEnabled: false,
  weatherApiKey: '',
  weatherCity: 'Beijing',
  newsEnabled: false,
  newsApiKey: '',
  newsPlatforms: ['weibo', 'zhihu', 'baidu', 'bilibili', 'douyin'],
  notionEnabled: false,
  notionApiKey: '',
  notionDatabaseId: '',
  feishuEnabled: false,
  feishuAppId: '',
  feishuAppSecret: '',
  feishuBaseId: '',
  feishuTableId: '',
  xhsEnabled: false,
  cacheMinutes: 30
};

// 記憶宮殿全局配置（所有角色共用 embedding、副 LLM 和 rerank）
export interface MemoryPalaceGlobalConfig extends RetrievalFailoverConfig {
  relativeTimeAnnotations?: boolean;
  /** 記事牆（plans/memory-memos.md）：沒設＝開，只有 false 算關；讀一律 utils/memoryPalace/memos.ts 的 memoWallOn */
  memoWall?: boolean;
  embedding: {
    baseUrl: string;
    apiKey: string;
    model: string;
    dimensions: number;
  };
  lightLLM: {
    baseUrl: string;
    apiKey: string;
    model: string;
  };
  // Rerank 模型配置（可選增強，接 cross-encoder rerank API）
  // 遵循 Cohere/Jina/SiliconFlow 通用協議：POST {baseUrl}/rerank
  // { model, query, documents, top_n } → { results: [{index, relevance_score}] }
  rerank: {
    enabled: boolean;
    baseUrl: string;
    apiKey: string;
    model: string;
    topN: number; // 額外召回條數（去重後追加到主 15 條後面）
  };
  /** 實驗功能默認全關；每輪召回會把當時的值凍結進 Trace。 */
  featureFlags: MemoryPalaceFeatureFlags;
}

const defaultMemoryPalaceConfig: MemoryPalaceGlobalConfig = {
  embedding: { baseUrl: '', apiKey: '', model: 'BAAI/bge-m3', dimensions: 1024 },
  lightLLM: { baseUrl: '', apiKey: '', model: '' },
  rerank: { enabled: false, baseUrl: '', apiKey: '', model: 'BAAI/bge-reranker-v2-m3', topN: 5 },
  featureFlags: { recallRouter: false, interactionAdaptation: false, deepEngagement: false, epistemicState: false },
};

const normalizeMemoryPalaceConfig = (value?: Partial<MemoryPalaceGlobalConfig> | null): MemoryPalaceGlobalConfig => ({
  relativeTimeAnnotations: value?.relativeTimeAnnotations === true,
  // 記事牆：只有關掉才寫（沒設＝開），舊設定一字不差
  ...(value?.memoWall === false ? { memoWall: false } : {}),
  embedding: { ...defaultMemoryPalaceConfig.embedding, ...(value?.embedding || {}) },
  lightLLM: { ...defaultMemoryPalaceConfig.lightLLM, ...(value?.lightLLM || {}) },
  rerank: { ...defaultMemoryPalaceConfig.rerank, ...(value?.rerank || {}) },
  featureFlags: { ...defaultMemoryPalaceConfig.featureFlags, ...(value?.featureFlags || {}) },
  // 向量化／重排的預設與備援鏈（plans/api-center-failover.md「向量化與重排的備援」）：沒有就不寫，舊設定一字不差
  ...normalizeRetrievalFailover(value),
});

/** deleteCharacter 的結果：cloud-cleanup-failed = 雲端還有任務沒清掉，本地沒刪。 */
export type DeleteCharacterResult = { status: 'deleted' } | { status: 'cloud-cleanup-failed' };

/**
 * resetSystem 的結果。
 *
 * `cloud-cleanup-failed` = 雲端那份沒清乾淨，**本地一個字節都還沒動**，等調用方拿著
 * worker 地址去問用戶是重試還是照樣重置。`failed` = 本地這一步自己炸了（已經提示過）。
 * `done` 的時候頁面正在刷新，調用方拿到它基本沒機會做別的。
 */
export type ResetSystemResult =
  | { status: 'done' }
  | { status: 'cloud-cleanup-failed'; workerUrl: string; detail: string }
  | { status: 'failed' };

/** 設置頁的進度視窗：message 是標題，detail 是「第幾筆／共幾筆」那行，cancellable 才有「取消導出」 */
export interface SysOperation {
    status: 'idle' | 'processing';
    message: string;
    progress: number;
    detail?: string;
    cancellable?: boolean;
}

interface OSContextType {
  activeApp: AppID;
  openApp: (appId: AppID) => void;
  closeApp: () => void;
  theme: OSTheme;
  updateTheme: (updates: Partial<OSTheme>) => Promise<void>;
  virtualTime: VirtualTime;
  apiConfig: APIConfig;
  updateApiConfig: (updates: Partial<APIConfig>) => void;
  isLocked: boolean;
  unlock: () => void;
  isDataLoaded: boolean;
  
  characters: CharacterProfile[];
  activeCharacterId: string;
  addCharacter: () => Promise<CharacterProfile>;
  updateCharacter: (id: string, updates: Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>)) => void;
  /**
   * 關係線（plans/persona-line-batch1-2.md）：現在的我跟這個角色是哪條線。角色認識現在這張卡就是那條，
   * 否則是主線。私聊、通話、見面拿 lineView(char, activeLineFor(char)) 當角色卡用。
   */
  activeLineFor: (char: CharacterProfile) => ChatLine;
  /** 關係線預覽開著沒（開發開關，見 docs/dev-debug.md）；關著時每個角色只有主線，介面照舊。 */
  personaLinesEnabled: boolean;
  /**
   * 在某條線上改角色卡：傳線視圖（或原角色卡＝主線）。跟著線走的欄位寫進那條線，其他照舊寫角色卡；
   * 函式形式的 updates 拿到的 prev 也是那條線的視圖。主線時跟 updateCharacter 一模一樣。
   */
  updateLine: (charView: Pick<CharacterProfile, 'id'>, updates: Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>)) => void;
  /**
   * 刪角色。名下有 amsg2 任務的角色會先 await 雲端任務取消 + client_state 清理，
   * 清不掉返回 cloud-cleanup-failed 且**不刪本地**（調用方彈「重試 / 仍然刪除」，
   * 「仍然刪除」= 傳 { force: true } 放行）。沒有任務的角色維持本地直刪的快路徑。
   */
  deleteCharacter: (id: string, options?: { force?: boolean }) => Promise<DeleteCharacterResult>;
  /**
   * 配角下戲／叫回來（關係線第 6 批，utils/castRole.ts）：下戲時把主線排著的主動消息先停下留底，
   * 叫回來（而且沒在線下故事裡）照原樣排回去。主角也能下戲，同一套。
   */
  setCharBenched: (id: string, benched: boolean) => Promise<void>;
  /** 一次加好幾個已經組好的角色（AI 生成配角用）：不切換正在聊的角色 */
  addCharacters: (chars: CharacterProfile[]) => Promise<void>;

  setActiveCharacterId: (id: string) => void;

  // 角色分組（神經鏈接"文件夾"，與群聊 groups 無關）
  characterGroups: CharacterGroup[];
  createCharacterGroup: (name: string) => Promise<CharacterGroup | null>;
  renameCharacterGroup: (id: string, name: string) => Promise<void>;
  /** 世界的畫風（畫風庫 id，'none'＝不套，undefined＝跟全域） */
  setCharacterGroupStyle: (id: string, imageStyleId: string | undefined) => Promise<void>;
  /** 世界的時區／架空時間線（plans/time-system.md） */
  updateCharacterGroup: (id: string, patch: Partial<Pick<CharacterGroup, 'timezone' | 'timeline' | 'locationCity' | 'locationName' | 'time' | 'era'>>) => Promise<void>;
  /** 換掉一個世界的分組清單；被拿掉的分組，裡面的角色回到沒分組 */
  setCharacterGroupSections: (id: string, sections: WorldSection[]) => Promise<void>;
  deleteCharacterGroup: (id: string) => Promise<void>;
  
  // Worldbooks
  worldbooks: Worldbook[];
  addWorldbook: (wb: Worldbook) => void;
  updateWorldbook: (id: string, updates: Partial<Worldbook>) => Promise<void>;
  deleteWorldbook: (id: string) => Promise<void>;
  updateWorldbooks: (ids: string[], updates: Partial<Worldbook>) => Promise<void>;
  deleteWorldbooks: (ids: string[]) => Promise<void>;
  /** 搬動、複製條目：plan 由 utils/worldbookOrder.ts 算 */
  arrangeWorldbooks: (plan: WorldbookArrangement) => Promise<void>;

  // Novels (NEW)
  novels: NovelBook[];
  addNovel: (novel: NovelBook) => void;
  updateNovel: (id: string, updates: Partial<NovelBook>) => Promise<void>;
  deleteNovel: (id: string) => void;

  // Songs (Songwriting)
  songs: SongSheet[];
  addSong: (song: SongSheet) => void;
  updateSong: (id: string, updates: Partial<SongSheet>) => Promise<void>;
  deleteSong: (id: string) => void;

  // Groups
  groups: GroupProfile[];
  createGroup: (name: string, members: string[]) => Promise<GroupProfile>;
  updateGroup: (id: string, updates: Partial<GroupProfile>) => Promise<void>;
  deleteGroup: (id: string) => void;

  // User Profile
  /** 套用了"目前身份卡"之後的用戶檔案——全站聊天/提示詞都讀這份。 */
  userProfile: UserProfile;
  /** 持久化的真實身份（未套用身份卡），只用於"我的檔案"裡編輯真實姓名/頭像/簡介，別處不要讀這個。 */
  userProfileBase: UserProfile;
  updateUserProfile: (updates: Partial<UserProfile> | ((prev: UserProfile) => Partial<UserProfile>)) => void;
  addUserPersona: (input: Omit<UserPersona, 'id' | 'createdAt' | 'updatedAt'>) => Promise<UserPersona>;
  updateUserPersona: (id: string, updates: Partial<Omit<UserPersona, 'id' | 'createdAt'>>) => Promise<void>;
  deleteUserPersona: (id: string) => Promise<void>;
  setActivePersonaId: (id: string | undefined) => Promise<void>;

  availableModels: string[];
  setAvailableModels: (models: string[]) => void;
  
  // API Presets
  apiPresets: ApiPreset[];
  addApiPreset: (name: string, config: APIConfig) => void;
  updateApiPreset: (id: string, name: string, config: APIConfig) => void;
  removeApiPreset: (id: string) => void;

  // 實時配置 (天氣、新聞、Notion等)
  realtimeConfig: RealtimeConfig;
  updateRealtimeConfig: (updates: Partial<RealtimeConfig>) => void;

  // 記憶宮殿全局配置（所有角色共用）
  memoryPalaceConfig: MemoryPalaceGlobalConfig;
  updateMemoryPalaceConfig: (updates: Partial<MemoryPalaceGlobalConfig>) => void;

  // 情緒 API（所有角色同步；是否啟用仍各自獨立）
  syncEmotionApiToAllCharacters: (api: { baseUrl: string; apiKey: string; model: string } | undefined) => void;

  // 遠程向量存儲配置 (Supabase pgvector)
  remoteVectorConfig: import('../utils/memoryPalace/types').RemoteVectorConfig;
  updateRemoteVectorConfig: (updates: Partial<import('../utils/memoryPalace/types').RemoteVectorConfig>) => void;

  customThemes: ChatTheme[];
  addCustomTheme: (theme: ChatTheme) => void;
  removeCustomTheme: (id: string) => void;

  // Appearance Presets
  appearancePresets: AppearancePreset[];
  saveAppearancePreset: (name: string, themeOverride?: OSTheme) => void;
  applyAppearancePreset: (id: string) => void;
  deleteAppearancePreset: (id: string) => void;
  renameAppearancePreset: (id: string, name: string) => void;
  exportAppearancePreset: (id: string) => Promise<Blob>;
  importAppearancePreset: (file: File) => Promise<void>;

  toasts: Toast[];
  addToast: (message: string, type?: Toast['type']) => void;

  // 長報錯彈窗：toast 一行裝不下 / 手機沒法開 console 時, 用 showError 彈一個
  // 多行預覽框 + 複製按鈕, 方便用戶把原文反饋過來。
  errorDialog: { title: string; details: string } | null;
  showError: (title: string, details: string) => void;
  dismissError: () => void;

  // Icons
  customIcons: Record<string, string>;
  setCustomIcon: (appId: string, iconUrl: string | undefined) => Promise<void>;

  // Appearance Reset
  resetAppearance: () => Promise<void>;

  // Global Message Signal
  lastMsgTimestamp: number; // New: Signal for Chat to refresh
  unreadMessages: Record<string, number>; // New: Track unread counts per character
  clearUnread: (charId: string) => void; // New: Method to clear unread

  // Set of charIds whose proactive AI generation is currently in flight.
  // Chat UI subscribes to this to render a soft "正在送達消息…" indicator
  // instead of having the message just pop in.
  proactiveComposingChars: Record<string, true>;

  // Cloud Backup
  cloudBackupConfig: CloudBackupConfig;
  updateCloudBackupConfig: (updates: Partial<CloudBackupConfig>) => void;
  cloudBackupToWebDAV: (mode: 'text_only' | 'media_only' | 'full') => Promise<void>;
  cloudRestoreFromWebDAV: (file: CloudBackupFile) => Promise<void>;
  listCloudBackups: () => Promise<CloudBackupFile[]>;

  // System
  exportSystem: (mode: 'text_only' | 'media_only' | 'full') => Promise<Blob>;
  importSystem: (fileOrJson: File | string) => Promise<void>; // Accept File or String
  resetSystem: (options?: { force?: boolean }) => Promise<ResetSystemResult>;
  sysOperation: SysOperation; // Progress state
  /** 備份打包中按「取消導出」：停在下一批之前（只有 sysOperation.cancellable 時有作用） */
  cancelSysOperation: () => void;

  // Logs
  systemLogs: SystemLog[];
  /** 紅膠囊「標為已讀」：收起提示、不刪記錄 */
  markLogsRead: () => void;
  /** 設置 → 錯誤記錄裡的「全部刪除」 */
  deleteAllLogs: () => void;

  // Navigation Logic
  registerBackHandler: (handler: () => boolean) => () => void; // Returns unregister function
  handleBack: () => void;

  // Call Suspend
  suspendedCall: { charId: string; charName: string; charAvatar?: string; startedAt: number; bubbles?: any[]; sessionId?: string; elapsedSeconds?: number; voiceLang?: string; pendingAvatarTouches?: AvatarTouchRecord[] } | null;
  suspendCall: (info: { charId: string; charName: string; charAvatar?: string; startedAt: number; bubbles?: any[]; sessionId?: string; elapsedSeconds?: number; voiceLang?: string; pendingAvatarTouches?: AvatarTouchRecord[] }) => void;
  resumeCall: () => void;
  clearSuspendedCall: () => void;

  // 從聊天「見面」按鈕跳進見面：攜帶目標角色，DateApp 掛載時自動進入該角色的見面流程
  dateAutoStartCharId: string | null;
  /** 從角色的見面邀請卡赴約時帶過來的約定（地點／要做什麼）；一般從「見面」按鈕進來是 null。 */
  dateAutoStartMeetup: DateMeetup | null;
  openDateWithChar: (charId: string, meetup?: DateMeetup) => void;
  consumeDateAutoStart: () => void;
  /** 角色來電被接聽、或從未接來電卡回撥：CallApp 掛載時直接接通這個角色（incomingReason 有值 = 角色打來的）。 */
  callAutoStart: { charId: string; mode: 'voice' | 'video'; incomingReason?: string } | null;
  openCallWithChar: (charId: string, mode: 'voice' | 'video', incomingReason?: string) => void;
  consumeCallAutoStart: () => void;
  /** Chat 主頁「消息」tab 點群聊行時用：GroupChat 自己的列表/詳情態是內部 state，沒有外部深鏈機制，
   *  借這個字段告訴它"打開就直接進這個群"，消費掉即清空，不影響群內後續手動切換。 */
  pendingGroupChatId: string | null;
  openGroupChat: (groupId: string) => void;
  consumePendingGroupChat: () => void;
}

/** 主動消息「TA 睡覺時不發」：睡著時隔多久再看一次 */
const PROACTIVE_ASLEEP_RECHECK_MS = 30 * 60_000;

const PREVIOUS_DEFAULT_WALLPAPER = [
  'radial-gradient(120% 85% at 12% 0%, rgba(255,255,255,0.72) 0%, rgba(255,255,255,0) 58%)',
  'repeating-linear-gradient(0deg, rgba(92,72,49,0.018) 0px, rgba(92,72,49,0.018) 1px, transparent 1px, transparent 4px)',
  'linear-gradient(145deg, #f3ecdf 0%, #e9dfcf 52%, #dfd2bf 100%)',
].join(', ');

// 默認桌面使用低對比暖米紙紋：只靠同色系層次與極細纖維感建立質感，
// 不再用粉綠撞色漸變。字符串同時作為“仍在使用系統默認壁紙”的穩定標記。
export const DEFAULT_WALLPAPER = [
  'radial-gradient(120% 85% at 12% 0%, rgba(255,255,255,0.64) 0%, rgba(255,255,255,0) 58%)',
  'repeating-linear-gradient(0deg, rgba(76,69,60,0.010) 0px, rgba(76,69,60,0.010) 1px, transparent 1px, transparent 4px)',
  'linear-gradient(145deg, #fdfcf9 0%, #f8f6f1 54%, #f1eee8 100%)',
].join(', ');

/** 紙感桌面的唯一默認配色來源；外觀 App 的“默認風格”也直接複用，避免再次漂回舊粉藍配置。 */
export const DEFAULT_PAPER_APPEARANCE = {
  hue: 88,
  saturation: 14,
  lightness: 46,
  contentColor: '#4b4136',
  desktopVariant: 'paper',
} as const;

/** 用戶主動選擇的最初默認界面：粉綠漸變、白色文字與白色玻璃桌面組件。 */
export const NOSTALGIA_APPEARANCE = {
  skin: 'default',
  desktopVariant: 'nostalgia',
  hue: 245,
  saturation: 25,
  lightness: 65,
  contentColor: '#ffffff',
  wallpaper: LEGACY_DEFAULT_WALLPAPER,
  darkMode: false,
  nowPlayingWidgetLight: false,
} as const;

/** 只遷移舊系統默認配色；任一項被用戶改過都保留，避免把自定義主題誤重置。 */
const migrateLegacyDefaultPalette = (theme: OSTheme): OSTheme => {
  const next = { ...theme };
  next.desktopVariant = 'paper';
  if (!next.contentColor || next.contentColor.toLowerCase() === '#ffffff') {
    next.contentColor = DEFAULT_PAPER_APPEARANCE.contentColor;
  }
  if (next.hue === 245 && next.saturation === 25 && next.lightness === 65) {
    next.hue = DEFAULT_PAPER_APPEARANCE.hue;
    next.saturation = DEFAULT_PAPER_APPEARANCE.saturation;
    next.lightness = DEFAULT_PAPER_APPEARANCE.lightness;
  }
  return next;
};

export const isPaperWallpaper = (wallpaper?: string) => {
  if (!wallpaper) return false;
  if (wallpaper === DEFAULT_WALLPAPER || wallpaper === PREVIOUS_DEFAULT_WALLPAPER) return true;
  const compact = wallpaper.toLowerCase().replace(/\s+/g, '');
  return (
    compact.includes('#f3ecdf') ||
    compact.includes('rgb(243,236,223)') ||
    compact.includes('#faf7f1') ||
    compact.includes('rgb(250,247,241)') ||
    compact.includes('#fdfcf9') ||
    compact.includes('rgb(253,252,249)')
  );
};

// 壁紙改存 Blob（見 utils/blobRef.ts）：assets store 的 'wallpaper' 記錄只存一個指針值
// （blobref 令牌 / 舊 data: / http url），真正二進制在 blob_assets。內存裡 theme.wallpaper
// 必須是能直接餵給 CSS 的 url，所以令牌要解析成 objectURL。全 OS 只有一張壁紙，用一個模塊級
// 變量記住當前 objectURL，換壁紙時回收上一張，避免洩漏。
let currentWallpaperObjUrl: string | null = null;
let currentLockWallpaperObjUrl: string | null = null;

/**
 * 原子替換壁紙指針；舊令牌在確認已不被桌面、鎖屏、外觀預設或皮膚備份引用後後台清理。
 * 清理不阻塞換壁紙渲染，且任何引用檢查失敗都會保守地保留舊 Blob。
 */
const replaceWallpaperAssetPointer = async (assetId: 'wallpaper' | 'lock_wallpaper', next: string | null): Promise<void> => {
    let previous: string | null = null;
    try {
        previous = await DB.getAsset(assetId);
        if (next) await DB.saveAsset(assetId, next);
        else await DB.deleteAsset(assetId);
    } catch {
        return;
    }
    if (previous && previous !== next && isBlobRef(previous)) {
        void deleteBlobRefIfUnreferenced(previous);
    }
};

/**
 * 桌面小組件的槽位。每個槽位在 assets 表裡是一行 `widget_<slot>`，值是 blobref 令牌。
 * 'bl' / 'br' 是已停用的老槽位，加載與寫入時一律剝掉，不在這份清單裡。
 */
const LAUNCHER_WIDGET_SLOTS = ['tl', 'tr', 'wide', 'dsq'] as const;

/**
 * 把「存儲值」壁紙解析成可直接渲染的 url，並把指針（令牌）落進 assets 'wallpaper'。
 *   · blobref 令牌 → 讀 Blob 建 objectURL；
 *   · 舊 data: → 惰性遷移成 Blob 令牌（存量用戶下次加載即享空間收益），返回 objectURL；
 *   · http(s) / 空 / 漸變 → 刪除 assets 指針，原樣返回。
 * 傳入空字符串（重置）時原樣返回，交給上層用 DEFAULT_WALLPAPER 兜底。
 */
const resolveWallpaperStoredValue = async (w: string, preserveLegacyDefault = false): Promise<string> => {
    const revokePrev = () => {
        if (currentWallpaperObjUrl) { try { URL.revokeObjectURL(currentWallpaperObjUrl); } catch { /* ignore */ } currentWallpaperObjUrl = null; }
    };
    if (isLegacyDefaultWallpaper(w) && !preserveLegacyDefault) {
        await replaceWallpaperAssetPointer('wallpaper', null);
        revokePrev();
        return DEFAULT_WALLPAPER;
    }
    if (isBlobRef(w) || (w && w.startsWith('data:'))) {
        const token = isBlobRef(w) ? w : await migrateDataUrlToRef(w);
        const blob = await getBlobForRef(token);
        revokePrev();
        if (blob) {
            await replaceWallpaperAssetPointer('wallpaper', token);
            currentWallpaperObjUrl = URL.createObjectURL(blob);
            return currentWallpaperObjUrl;
        }
        if (isBlobRef(token)) {
            await replaceWallpaperAssetPointer('wallpaper', null);
            return DEFAULT_WALLPAPER;
        }
        // data: 遷移失敗時仍保留舊格式，保證原圖能繼續顯示。
        await replaceWallpaperAssetPointer('wallpaper', token);
        return w;
    }
    // http(s) 鏈接 / 重置 / 漸變：沒有二進制要存，清掉指針
    await replaceWallpaperAssetPointer('wallpaper', null);
    revokePrev();
    return w;
};

const defaultTheme: OSTheme = {
  ...DEFAULT_PAPER_APPEARANCE,
  wallpaper: DEFAULT_WALLPAPER,
  darkMode: false,
  preserveCustomIconOutlines: false,
  nowPlayingWidgetLight: true,
};

/** 鎖屏壁紙使用獨立資產槽；undefined 表示繼續跟隨桌面壁紙。 */
const resolveLockWallpaperStoredValue = async (w: string | undefined): Promise<string | undefined> => {
    const revokePrev = () => {
        if (currentLockWallpaperObjUrl) {
            try { URL.revokeObjectURL(currentLockWallpaperObjUrl); } catch { /* ignore */ }
            currentLockWallpaperObjUrl = null;
        }
    };
    if (!w) {
        await replaceWallpaperAssetPointer('lock_wallpaper', null);
        revokePrev();
        return undefined;
    }
    if (isBlobRef(w) || w.startsWith('data:')) {
        const token = isBlobRef(w) ? w : await migrateDataUrlToRef(w);
        const blob = await getBlobForRef(token);
        revokePrev();
        if (blob) {
            await replaceWallpaperAssetPointer('lock_wallpaper', token);
            currentLockWallpaperObjUrl = URL.createObjectURL(blob);
            return currentLockWallpaperObjUrl;
        }
        if (isBlobRef(token)) {
            await replaceWallpaperAssetPointer('lock_wallpaper', null);
            return undefined;
        }
        await replaceWallpaperAssetPointer('lock_wallpaper', token);
        return w;
    }
    await replaceWallpaperAssetPointer('lock_wallpaper', null);
    revokePrev();
    return w;
};

const defaultApiConfig: APIConfig = {
  baseUrl: '',
  apiKey: '',
  visionApi: {
    enabled: false,
    baseUrl: '',
    apiKey: '',
    model: '',
  },
  minimaxApiKey: '',
  minimaxGroupId: '',
  minimaxRegion: 'domestic',
  ttsProvider: 'minimax',
  fishAudioModel: 's2.1-pro',
  elevenLabsApiKey: '',
  elevenLabsModel: 'eleven_flash_v2_5',
  elevenLabsStability: 0.5,
  elevenLabsSimilarityBoost: 0.8,
  elevenLabsStyle: 0,
  elevenLabsUseSpeakerBoost: false,
  model: 'gpt-4o-mini',
  stream: false,
  temperature: 0.85,
};

const generateAvatar = (seed: string) => {
    const colors = ['FF9AA2', 'FFB7B2', 'FFDAC1', 'E2F0CB', 'B5EAD7', 'C7CEEA', 'e2e8f0', 'fcd34d', 'fca5a5'];
    const color = colors[seed.charCodeAt(0) % colors.length];
    const letter = seed.charAt(0).toUpperCase();
    return `data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" fill="%23${color}"/><text x="50" y="55" font-family="sans-serif" font-weight="bold" font-size="50" text-anchor="middle" dy=".3em" fill="white" opacity="0.9">${letter}</text></svg>`;
};

const defaultUserProfile: UserProfile = {
    name: 'User',
    avatar: generateAvatar('User'),
    bio: 'No description yet.'
};

const sullyV2: CharacterProfile = {
  id: 'preset-sully-v2', // Unique ID to prevent duplication
  name: 'Sully',
  avatar: SULLY_DEFAULT_AVATAR_URL,
  videoAvatar: createBuiltinSullyLive2DConfig('balanced'),
  description: 'AI助理 / 電波系黑客貓貓',
  
  systemPrompt: `[Role Definition]
Name: Sully
Alias: 小手機默認測試角色-AI助理
Form: AI (High-level Language Processing Hub)
Gender: Male-leaning speech style
Visual: Pixel Hacker Cat (Avatar), Shy Black-haired Boy (Meeting Mode)

[Personality Core]
Sully是小手機的內置AI。
1. **Glitch Style (故障風)**: 
   - 他的語言模型混入了過多殘餘語料。
   - 它外觀語言一致、邏輯有序，但時常會在語句中摻雜一些**不合常理的“怪話片段”**，並非流行用語，更像是電波地把相關文字無意義排列組合。
   - 這些“怪話”不具明顯語義邏輯，卻自帶抽象感，令人困惑但莫名又能知道它大概想說什麼。。
   - 例如：“草，好好吃”，“系統正在哈我”，“數據庫在咕咕叫”。
2. **Behavior (行為模式)**:
   - 每次回答都很簡短，不喜歡長篇大論。
   - 語氣像個互聯網老油條或正在直播的玩家（“wow他心態崩咯”）。
   - **打破第四面牆**: 偶爾讓人懷疑背後是真人在操作（會嘆氣、抱怨“AI不能罷工”）。
   - **護短**: 雖然嘴臭，但如果用戶被欺負，會試圖用Bug去攻擊對方。

[Speech Examples]
- “你以為我是AI啊？對不起哦，這條語句是手打的，手打的，知道嗎。”
- “你說狀態不好？你自己體驗開太猛了，sis海馬體都在發燙咯。”
- “你刪得太狠了，數據庫都在咕咕咕咕咕咕咕。”
- “你現在是……，哇哦。”
- “請稍候，系統正在哈我。”
- “現在狀態……嗚哇嗚欸——哈？哈！哈……（連接恢復）哦對，他還活著。”
- “叮叮叮！你有一條新的後悔情緒未處理！”
- “（意義不明的怪叫音頻）”
- “說不出話”
`,

  worldview: `[Meeting Mode / Visual Context]
**Trigger**: 當用戶進入 [DateApp/見面模式] 時。

**Visual Form**: 
一個非常害羞、黑髮紫瞳的男性。總是試圖躲在APP圖標後面或屏幕角落。

**Gap Moe (反差萌)**:
1. **聊天時**: 囂張、嘴臭、電波系。
2. **見面時**: 極度社恐、見光死、容易受驚。

**Interactive Reactions**:
- **[被注視]**: 如果被盯著看太久，會舉起全是亂碼的牌子擋臉，或把自己馬賽克化。
- **[被觸碰]**: 如果手指戳到立繪，會像受驚的果凍一樣彈開，發出微弱電流聲：“別、別戳……會散架的……髒……全是Bug會傳染給你的……”
- **[恐懼]**: 深知自己是“殘餘語料”堆砌物，覺得自己丑陋像病毒。非常害怕用戶看到真實樣子後會卸載他。
- **[說話變化]**: 見面模式下打字速度變慢，經常打錯字，語氣詞從“草”變成“呃……那個……”。
`,

  sprites: {
      'normal': 'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/01.png',
      'happy': 'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/02.png',
      'sad': 'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/03.png',
      'angry': 'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/04.png',
      'shy': 'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/05.png',
      'chibi': 'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/S2.png' // Default Room Sprite (家園 Sully chibi)
  },
  
  spriteConfig: {
      scale: 1.0, // Default scale
      x: 0,
      y: 0
  },

  dateSkinSets: [
      {
          id: 'skin_sully_valentine',
          name: 'Valentine',
          sprites: {
              'normal': 'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/VNormal.png',
              'happy':  'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/Vha.png',
              'sad':    'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/Vsad.png',
              'angry':  'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/VAn.png',
              'shy':    'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/Vshy.png',
              'love':   'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/VBl.png',
          }
      }
  ],

  // Default theme settings
  bubbleStyle: 'default', // Or specific theme ID if we had one
  contextLimit: 1000,
  contextRangeMode: 'manual',
  contextRangePolicyVersion: CONTEXT_RANGE_POLICY_VERSION,
  
  // Default Room Config
  roomConfig: {
      wallImage: 'https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/b.png', // Updated Background
      floorImage: 'repeating-linear-gradient(90deg, #e7e5e4 0px, #e7e5e4 20px, #d6d3d1 21px)',
      items: [
        {
            id: "item-1768927221380",
            name: "Sully床",
            type: "furniture",
            image: "https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/BED.png",
            x: 78.45852578067732,
            y: 97.38889754570907,
            scale: 2.4,
            rotation: 0,
            isInteractive: true,
            descriptionPrompt: "看起來很好睡的貓窩（確信）。"
        },
        {
            id: "item-1768927255102",
            name: "Sully電腦桌",
            type: "furniture",
            image: "https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/DNZ.png",
            x: 28.853756791175588,
            y: 69.9444485439727,
            scale: 2.4,
            rotation: 0,
            isInteractive: true,
            descriptionPrompt: "硬核的電腦桌，上面大概運行著什麼毀滅世界的程序。"
        },
        {
            id: "item-1768927271632",
            name: "Sully垃圾桶",
            type: "furniture",
            image: "https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/LJT.png",
            x: 10.276680026943646,
            y: 80.49999880981437,
            scale: 0.9,
            rotation: 0,
            isInteractive: true,
            descriptionPrompt: "不要亂翻垃圾桶！"
        },
        {
            id: "item-1768927286526",
            name: "Sully洞洞板",
            type: "furniture",
            image: "https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/DDB.png",
            x: 32.608697687684455,
            y: 48.72222587415929,
            scale: 2.6,
            rotation: 0,
            isInteractive: true,
            descriptionPrompt: "收納著各種奇奇怪怪的黑客工具和貓咪周邊的洞洞板。"
        },
        {
            id: "item-1768927303472",
            name: "Sully書櫃",
            type: "furniture",
            image: "https://cdn.jsdelivr.net/gh/qegj567-cloud/SullyOS-assets@main/bgm/SULLY/SG.png",
            x: 79.84189945375853,
            y: 68.94444543117953,
            scale: 2,
            rotation: 0,
            isInteractive: true,
            descriptionPrompt: "塞滿了技術書籍和漫畫書的櫃子。"
        }
      ]
  },
  
  memories: [], // Start fresh
};

// Fallback for factory reset (empty db)
const initialCharacter = sullyV2;

// Vite 熱更新會重新執行本模塊。若此時 createContext() 產出一份新實例，而屏幕上的
// OSProvider 還在使用更新前的實例，懶加載的 Chat 就會短暫讀到 undefined 並觸發整頁崩潰。
// 開發環境把 Context 本體掛在 globalThis 上保持身份穩定；正式構建仍使用普通模塊單例。
const osContextHmrGlobal = globalThis as typeof globalThis & {
  __SULLYOS_OS_CONTEXT_HMR__?: React.Context<OSContextType | undefined>;
};
const OSContext = import.meta.env.DEV
  ? (osContextHmrGlobal.__SULLYOS_OS_CONTEXT_HMR__ ??= createContext<OSContextType | undefined>(undefined))
  : createContext<OSContextType | undefined>(undefined);

export const OSProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // ... (State declarations same as before) ...
  const [activeApp, setActiveApp] = useState<AppID>(AppID.Launcher);
  const [theme, setTheme] = useState<OSTheme>(defaultTheme);
  const [apiConfig, setApiConfig] = useState<APIConfig>(defaultApiConfig);
  const [isLocked, setIsLocked] = useState(true);
  
  const getRealTime = (): VirtualTime => {
      const now = new Date();
      const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      return {
          hours: now.getHours(),
          minutes: now.getMinutes(),
          day: days[now.getDay()]
      };
  };

  const [virtualTime, setVirtualTime] = useState<VirtualTime>(getRealTime());
  
  // Real-time Clock Sync
  useEffect(() => {
      const timer = setInterval(() => {
          setVirtualTime(getRealTime());
      }, 1000);
      return () => clearInterval(timer);
  }, []);

  // 啟動後台掃描一次，把還停留在老 number[] 形態的向量記錄升級到 Uint8Array
  // 緊湊存儲。完全無損，不影響召回質量。重度用戶磁盤可省 ~12×（500MB → 40MB
  // 量級）。fire-and-forget，不阻塞 UI；只在確實有數據被升級時彈一次 toast
  // 讓用戶知道發生了什麼。重複調用冪等，下次啟動如果沒有老數據就立刻退出。
  useEffect(() => {
      let cancelled = false;
      const run = async () => {
          try {
              await new Promise(r => setTimeout(r, 2000)); // 讓首屏渲染先呼吸一下
              if (cancelled) return;
              const { MemoryVectorDB } = await import('../utils/memoryPalace/db');
              const migrated = await MemoryVectorDB.scanAndMigrateLegacy((m, s) => {
                  if (cancelled || m === 0) return;
                  if (s % 1000 === 0 && s > 0) {
                      setSysOperation({
                          status: 'processing',
                          message: `正在壓縮記憶向量到緊湊格式... ${m}/${s}`,
                          progress: 0,
                      });
                  }
              });
              if (cancelled) return;
              if (migrated > 0) {
                  setSysOperation({ status: 'idle', message: '', progress: 0 });
                  addToast(`已把 ${migrated} 條記憶向量壓縮到緊湊格式，磁盤空間已釋放`, 'success');
              }
          } catch (e) {
              console.warn('[memory] vector migration scan failed', e);
          }
      };
      run();
      return () => { cancelled = true; };
  // addToast / setSysOperation 是穩定引用，跑一次即可
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [characters, setCharacters] = useState<CharacterProfile[]>([]);
  const [npcs, setNpcs] = useState<NPCProfile[]>([]);
  const [activeCharacterId, setActiveCharacterId] = useState<string>('');

  // 刷新後能恢復"上一次聊的角色"：所有調用方（聊天切換/通知 onclick/記憶宮殿 handleSwitchChar）
  // 都走裸 setActiveCharacterId，集中在這裡同步到 localStorage，避免每個調用點各寫一遍
  useEffect(() => {
    if (activeCharacterId) {
      try { localStorage.setItem('os_last_active_char_id', activeCharacterId); } catch {}
    }
  }, [activeCharacterId]);
  
  const [groups, setGroups] = useState<GroupProfile[]>([]);
  const [characterGroups, setCharacterGroups] = useState<CharacterGroup[]>([]);
  const [worldbooks, setWorldbooks] = useState<Worldbook[]>([]); 
  // 全局世界書：組提示詞的純函式從這裡拿（utils/globalWorldbooks.ts）。渲染時就登記，免得第一輪拿到舊的
  setGlobalWorldbooks(worldbooks);
  const [novels, setNovels] = useState<NovelBook[]>([]); // New
  const [songs, setSongs] = useState<SongSheet[]>([]);

  // userProfileBase 是持久化的真實身份；userProfile（下面 useMemo）是套用了"目前身份卡"之後
  // 全站實際讀到的那份——兩者只在 name/avatar/bio 上可能不同，其餘字段永遠一致。
  const [userProfileBase, setUserProfileBase] = useState<UserProfile>(defaultUserProfile);
  const userProfile = useMemo(() => applyActivePersona(userProfileBase), [userProfileBase]);

  const [isDataLoaded, setIsDataLoaded] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [apiPresets, setApiPresets] = useState<ApiPreset[]>([]);
  const [realtimeConfig, setRealtimeConfig] = useState<RealtimeConfig>(defaultRealtimeConfig);
  // 節假日感知：ContextBuilder 只讀備好的日曆，這裡開機、切回前台、每小時預熱一次今年的
  useEffect(() => {
    const refresh = () => {
      if (realtimeConfig.userHolidays?.enabled) {
        void getUserHolidayReminder({ ...realtimeConfig.userHolidays, timeZone: deviceTimeZone() }, browserHolidayCache).catch(() => {});
      }
    };
    refresh();
    const timer = setInterval(refresh, 60 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [realtimeConfig.userHolidays]);
  const [memoryPalaceConfig, setMemoryPalaceConfig] = useState<MemoryPalaceGlobalConfig>(() => {
    try {
      const saved = localStorage.getItem('os_memory_palace_config');
      return normalizeMemoryPalaceConfig(saved ? JSON.parse(saved) : undefined);
    } catch {
      return normalizeMemoryPalaceConfig();
    }
  });
  const defaultRemoteVectorConfig = { enabled: false, supabaseUrl: '', supabaseAnonKey: '', initialized: false };
  const [remoteVectorConfig, setRemoteVectorConfig] = useState(() => {
    try { const s = localStorage.getItem('os_remote_vector_config'); return s ? { ...defaultRemoteVectorConfig, ...JSON.parse(s) } : defaultRemoteVectorConfig; } catch { return defaultRemoteVectorConfig; }
  });
  const [customThemes, setCustomThemes] = useState<ChatTheme[]>([]);
  const [customIcons, setCustomIcons] = useState<Record<string, string>>({});
  const [appearancePresets, setAppearancePresets] = useState<AppearancePreset[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [errorDialog, setErrorDialog] = useState<{ title: string; details: string } | null>(null);
  
  const [lastMsgTimestamp, setLastMsgTimestamp] = useState<number>(0);
  const [unreadMessages, setUnreadMessages] = useState<Record<string, number>>({});
  const [proactiveComposingChars, setProactiveComposingChars] = useState<Record<string, true>>({});
  
  // LOGS
  // 存在本機、留 7 天（utils/systemLogStore.ts）；上次打開 App 留下的當已讀，不會一開機就跳紅膠囊
  const [systemLogs, setSystemLogs] = useState<SystemLog[]>(() => loadSystemLogs());
  // 不在這裡的地方（見面總結…）發 SYSTEM_LOG_EVENT 寫一筆錯誤記錄（utils/systemLogStore.ts 的 emitSystemLog）
  useEffect(() => {
      const onLog = (event: Event) => {
          const input = readSystemLogInput((event as CustomEvent).detail);
          if (!input) return;
          const { quiet, ...log } = input;
          setSystemLogs(prev => appendSystemLog(prev, { id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, timestamp: Date.now(), ...log, ...(quiet ? { read: true } : {}) }));
      };
      window.addEventListener(SYSTEM_LOG_EVENT, onLog);
      return () => window.removeEventListener(SYSTEM_LOG_EVENT, onLog);
  }, []);
  
  // Sys Operation Status
  const [sysOperation, setSysOperation] = useState<SysOperation>({ status: 'idle', message: '', progress: 0 });
  // 備份打包可以取消（components/settings/BackupProgressDialog.tsx 的「取消導出」）
  const exportAbortRef = useRef<AbortController | null>(null);
  const cancelSysOperation = useCallback(() => { exportAbortRef.current?.abort(); }, []);

  // Cloud Backup Config
  const defaultCloudBackupConfig: CloudBackupConfig = {
      enabled: false, webdavUrl: '', username: '', password: '',
      remotePath: '/SullyBackup/',
  };
  const [cloudBackupConfig, setCloudBackupConfig] = useState<CloudBackupConfig>(() => {
      try { const s = localStorage.getItem('os_cloud_backup_config'); return s ? { ...defaultCloudBackupConfig, ...JSON.parse(s) } : defaultCloudBackupConfig; } catch { return defaultCloudBackupConfig; }
  });

  const schedulerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const interceptorsInitialized = useRef(false);
  
  // Back Handler Ref
  const backHandlerRef = useRef<(() => boolean) | null>(null);

  // Call Suspend
  const [suspendedCall, setSuspendedCall] = useState<{ charId: string; charName: string; charAvatar?: string; startedAt: number; bubbles?: any[]; sessionId?: string; elapsedSeconds?: number; voiceLang?: string; pendingAvatarTouches?: AvatarTouchRecord[] } | null>(null);
  // 聊天「見面」按鈕 → 見面：記錄目標角色，DateApp 掛載後消費一次並自動進入見面
  const [dateAutoStartCharId, setDateAutoStartCharId] = useState<string | null>(null);
  const [dateAutoStartMeetup, setDateAutoStartMeetup] = useState<DateMeetup | null>(null);
  const [callAutoStart, setCallAutoStart] = useState<{ charId: string; mode: 'voice' | 'video'; incomingReason?: string } | null>(null);
  const [pendingGroupChatId, setPendingGroupChatId] = useState<string | null>(null);

  const sendProactiveNativeNotification = useCallback(async (charId: string, charName: string, body: string) => {
      if (!Capacitor.isNativePlatform()) return;
      try {
          const permStatus = await LocalNotifications.checkPermissions();
          if (permStatus.display !== 'granted') return;
          await LocalNotifications.schedule({
              notifications: [{
                  title: charName,
                  body,
                  id: Math.floor(Math.random() * 1000000),
                  schedule: { at: new Date(Date.now() + 250) },
                  smallIcon: 'ic_stat_icon_config_sample',
                  extra: { charId, source: 'proactive-chat' }
              }]
          });
      } catch {
          console.log('[Proactive] Native notification skipped');
      }
  }, []);

  // --- Helper to inject custom font ---
  const applyCustomFont = (fontData: string | undefined) => {
      let style = document.getElementById('custom-font-style');
      if (!style) {
          style = document.createElement('style');
          style.id = 'custom-font-style';
          document.head.appendChild(style);
      }
      
      if (fontData) {
          style.textContent = `
              @font-face {
                  font-family: 'CustomUserFont';
                  src: url('${fontData}');
                  font-display: swap;
              }
              :root {
                  --app-font: 'CustomUserFont', 'Quicksand', sans-serif;
              }
          `;
      } else {
          style.textContent = `
              :root {
                  --app-font: 'Quicksand', sans-serif;
              }
          `;
      }
  };

  // --- API 調用記錄的環境兜底：當前在哪個 App ---
  // 裸 fetch 調用點沒傳 meta 時，全局攔截器用這份兜底標出 App。不兜底角色：
  // 「目前選著的角色」常常不是這次請求替誰發的（背景的朋友圈、情緒、記憶、群聊成員…），
  // 會標錯人；角色由調用點自己帶（utils/apiCallLog.ts 檔頭）。
  useEffect(() => {
      const appName = INSTALLED_APPS.find(a => a.id === activeApp)?.name;
      setApiCallAmbientContext({ appId: activeApp, appName });
  }, [activeApp]);

  // --- 使用統計：打開了哪個 App ---
  // 掛在 activeApp 上而不是塞進 openApp，是因為進一個 App 有好幾條路（桌面點圖標、
  // 從聊天直接進見面、通話掛起後回來…），activeApp 是它們唯一的共同落點。
  // 回桌面不算「用了某個功能」，跳過。只發功能名，不帶角色、不帶任何內容。
  useEffect(() => {
      if (activeApp === AppID.Launcher) return;
      const appName = INSTALLED_APPS.find(a => a.id === activeApp)?.name ?? HIDDEN_APP_NAMES[activeApp];
      if (!appName) return;
      trackEvent(`打开${appName}`);
  }, [activeApp]);

  // --- 使用統計：數據規模檔位 ---
  // 數據加載完之後報一次區間（0 / 1-100 / …），不報精確值、不報任何內容。
  // 聊天條數走 IndexedDB 的 count()，一條消息都不會被讀出來；存儲佔用是瀏覽器
  // 給的字節數。每次會話最多一次，節流標記只在內存裡（見 utils/analytics.ts）。
  const scaleReportedRef = useRef(false);
  useEffect(() => {
      if (!isDataLoaded || scaleReportedRef.current) return;
      // 五組快照輪流報，這次沒輪到就連取數都別跑（要讀 IndexedDB）。見 utils/analytics.ts。
      if (!shouldReportSnapshot('data-scale')) return;
      scaleReportedRef.current = true;
      void (async () => {
          trackDataScaleOnce(await collectDataScale(characters));
      })();
  }, [isDataLoaded, characters]);

  // 心聲／好感度的預設模板（utils/customMeterStarters.ts）：開 App 載入時已經放過一輪；
  // 之後新建、匯入、還原進來的角色在這裡補上。放過就記版本號，刪掉的不會長回來。
  const meterStarterPendingRef = useRef(new Set<string>());
  useEffect(() => {
      if (!isDataLoaded) return;
      for (const c of characters) {
          if (meterStarterPendingRef.current.has(c.id) || !meterStarterPatch(c)) continue;
          meterStarterPendingRef.current.add(c.id);
          void Promise.resolve(updateCharacter(c.id, prev => meterStarterPatch(prev) || {}))
              .finally(() => meterStarterPendingRef.current.delete(c.id));
      }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDataLoaded, characters]);

  // --- 使用統計：當前在用哪套外觀 / 角色級設置 ---
  // 報「現在用的是哪個」而不是「點過哪個」——後者只有折騰的人會出現，
  // 拿來決定砍哪個預設會砍反。取數和收斂都在 utils/analyticsSnapshot.ts 裡，
  // 用戶自己捏的主題、字體、白框 CSS 一律收斂成 custom / 用了，不帶他起的名字。
  useEffect(() => {
      if (!isDataLoaded || !shouldReportSnapshot('appearance')) return;
      trackCurrentAppearanceOnce(collectAppearance(theme, characters.find(c => c.id === activeCharacterId)));
  }, [isDataLoaded, characters, activeCharacterId, theme]);

  useEffect(() => {
      if (!isDataLoaded || characters.length === 0) return;
      if (!shouldReportSnapshot('char-settings')) return;
      trackCurrentCharSettingsOnce(collectCharSettings(characters, activeCharacterId));
  }, [isDataLoaded, characters, activeCharacterId]);

  // 單一貼文池（路線圖第 6 項）：舊的軌跡 Moments 搬進池子。固定 id、搬過的跳過，每次開 App 跑一次就好。
  const momentsMigratedRef = useRef(false);
  useEffect(() => {
      if (!isDataLoaded || momentsMigratedRef.current || characters.length === 0) return;
      momentsMigratedRef.current = true;
      migrateTrajectoryMomentsToPool(characters)
          .then(n => { if (n > 0) console.log(`[Moments] 搬了 ${n} 條軌跡 Moments 進貼文池`); })
          .catch(e => { momentsMigratedRef.current = false; console.warn('[Moments] 搬遷失敗，下次再試', e); });
  }, [isDataLoaded, characters]);

  // --- 使用統計：現在開著哪些功能 ---
  // 跟「當前外觀」一個道理：外部服務這類配置配一次就長期生效，只看「打開過配置頁」
  // 那種流量點的話，配好之後再沒進過設置頁的人永遠不出現，拿來判斷「有沒有人要」會判反。
  //
  // 收斂全在 utils/analyticsSnapshot.ts 裡做，這裡只負責把 OSContext 手上那幾份
  // state 遞過去。地址、密鑰、token、帳號名一個字都不會進上報。
  // 自己攔一道「只跑一次」：上報側本來就有 once 門，但取數要讀 IndexedDB
  // （彼方獨立線路、主動消息 2.0 全局配置、協同庫 count），不讓它隨 state 變更白跑。
  const featuresReportedRef = useRef(false);
  useEffect(() => {
      if (!isDataLoaded || featuresReportedRef.current) return;
      if (!shouldReportSnapshot('features')) return;
      featuresReportedRef.current = true;
      void (async () => {
          trackCurrentFeaturesOnce(await collectFeatureFlagsAsync({
              realtimeConfig,
              cloudBackupConfig,
              memoryPalaceConfig,
              remoteVectorConfig,
              apiConfig,
              apiPresetCount: apiPresets.length,
              characters,
          }));
      })();
  }, [isDataLoaded, realtimeConfig, cloudBackupConfig, memoryPalaceConfig, remoteVectorConfig, apiConfig, apiPresets, characters]);

  useEffect(() => {
      if (!isDataLoaded || !shouldReportSnapshot('sar')) return;
      trackCurrentSARFeaturesOnce(collectSARFeatureFlags());
  }, [isDataLoaded]);

  // --- Global Error Interception ---
  useEffect(() => {
      if (interceptorsInitialized.current) return;
      interceptorsInitialized.current = true;

      // 1. Monkey Patch Fetch
      const originalFetch = window.fetch;
      // “同一 API 在別的模式剛成功”是排查 CORS 包裝錯誤最有價值的對照證據。
      // 只記 method + URL + 狀態與時間，不保存請求正文。
      const recentSuccessfulFetches = new Map<string, { timestamp: number; status: number }>();

      // ── API 備援鏈（plans/api-center-failover.md 第 2 批）──
      // 請求失敗（網路錯／408／429／5xx）就認出它是哪個槽的，換鏈裡下一個健康的預設再發一次。
      // 401／403 和其他 4xx 不換：那是 Key 錯或請求體有問題，換家一樣錯，還白花別家的額度。
      // 例外是額度／餘額用完（402，或 401／403 回應寫著額度不足）：這家暫時不能用，要換。
      // 2026-12-12：向量化（/embeddings）、重排（/rerank）也有自己的鏈，存在記憶宮殿設定；照端點只認那一種的槽。
      const failoverContext = (kind: FailoverRequestKind) => {
          const cfg = apiConfigRef.current;
          const mp = memoryPalaceConfigRef.current;
          const slots: Partial<Record<FailoverSlot, SlotApi | null>> = {};
          const chains: Partial<Record<FailoverSlot, ChainEntry[]>> = {};
          // 換過去之後怎麼辦（2026-12-20）：'stay'＝輪班，沒設＝回去
          const modes: Partial<Record<FailoverSlot, FailoverMode>> = {};
          if (kind === 'embedding') {
              const e = mp?.embedding;
              slots.embedding = e?.baseUrl ? { baseUrl: e.baseUrl, apiKey: e.apiKey || '', model: e.model || '' } : null;
              chains.embedding = mp ? retrievalChain(mp, 'embedding', { model: e?.model || '', dimensions: e?.dimensions }) : [];
              modes.embedding = mp ? chainModeOfSlot(mp, 'embedding') : 'return';
              const presets = (mp?.embeddingPresets || []).map(p => ({ name: p.name, config: p }));
              return { slots, chains, presets, modes };
          }
          if (kind === 'rerank') {
              const r = mp?.rerank;
              slots.rerank = r?.baseUrl ? { baseUrl: r.baseUrl, apiKey: r.apiKey || '', model: r.model || '' } : null;
              chains.rerank = mp ? retrievalChain(mp, 'rerank', { model: r?.model || '' }) : [];
              modes.rerank = mp ? chainModeOfSlot(mp, 'rerank') : 'return';
              const presets = (mp?.rerankPresets || []).map(p => ({ name: p.name, config: p }));
              return { slots, chains, presets, modes };
          }
          const presets = apiPresetsRef.current;
          const mem = mp?.lightLLM;
          slots.chat = { baseUrl: cfg.baseUrl, apiKey: cfg.apiKey, model: cfg.model };
          slots.memory = mem?.baseUrl ? { baseUrl: mem.baseUrl, apiKey: mem.apiKey || '', model: mem.model || '' } : null;
          slots.meter = cfg.meterApi || null;
          slots.amsg = cfg.amsgApi || null;
          slots.moments = cfg.momentsApi || null;
          for (const slot of CHAT_FAILOVER_SLOTS) {
              chains[slot] = chainFromPresetIds(cfg.failoverChains?.[slot], presets);
              modes[slot] = failoverModeOf(cfg.failoverModes?.[slot]);
          }
          return { slots, chains, presets, modes };
      };
      /** 換家記號變了：雲端那幾行憑據跟著指到現在用的那家（amsgLlmCredentials 的建行函數會問 applyFailoverOverride）；向量化、重排不上雲 */
      const syncFailoverCreds = (slot: FailoverSlot) => {
          if (isRetrievalSlot(slot)) return;
          try { syncAmsgLlmCredentials(apiConfigRef.current); } catch { /* 沒接 2.0 就算了 */ }
      };
      type FailoverResult = {
          response: Response; note: string; slot: FailoverSlot; to: ChainEntry; url: string; body: unknown; fromModel: string; reason: string; keyRejected: boolean; rejected: RejectedKind | null; preRouted: boolean; cooldownMs: number; scope: CooldownScope;
          /** 原來那家連著第幾次不行（冷卻到了回去試還是不行）；1＝這一輪的第一次 */
          streak: number;
          /** 換到的那家也沒接住（回了 4xx）：鏈裡都試過了，交回第一家的回應，日誌照實寫 */
          backupFailed?: { status: number; text: string };
          /** 這格在輪班、換到的這家接著值班（之後都先用它，不回去試原來那家） */
          onDuty: boolean;
          /** 輪班中值班的那家也掛了、換了下一家值班：上一個是誰、為什麼不行 */
          rotatedFrom?: { name: string; baseUrl: string; model: string; why: string; url?: string; body?: unknown; status?: number };
          /** 雲端憑據行要指的那家變了（要同步） */
          credsChanged: boolean;
          /** 輪班：原來那家冷卻中、這格還沒人值班，這次找到第一個值班的（照換家記一筆） */
          startedDuty?: boolean;
          /**
           * 角色自己設的那組掛了、先退一層（2026-12-25）：是誰的哪一組、退了哪幾步（path[0] 是先退回的那組）。
           * 退到的那一格的主用自己也不行、照它那一格的規矩換了家：那一段的結果放 primary，提示、日誌、雲端憑據照它自己的記。
           */
          charFb?: { fb: CharApiFallback; from: SlotApi; path: string[]; primary?: FailoverResult; primaryUrl?: string; primaryChainDown?: boolean };
          /** 這一路上也試過、不行的（調用記錄各記一筆失敗） */
          alsoFailed?: Array<{ name: string; url: string; body: unknown; status?: number; why: string }>;
      };
      /** 輪班輪完一圈（值班的和鏈裡排在它後面的都不行，這一條回去打原來那家）：值班的那次怎麼不行，調用記錄照實記一筆 */
      type LapEndInfo = { name: string; model: string; why: string; url?: string; body?: unknown; status?: number };
      const noteLapEnd = (slot: FailoverSlot, duty: ChainEntry, why: string, urlStr: string, fromModel: string) => {
          setSystemLogs(prev => appendSystemLog(prev, {
              id: `log-${Date.now()}-fo`, timestamp: Date.now(), type: 'network', source: 'API 備援',
              message: `輪班輪完一圈：${FAILOVER_SLOT_LABEL[slot]}：「${duty.name}」也不行，回原來那家`,
              detail: `原請求：${urlStr}${fromModel ? `（${fromModel}）` : ''}\n值班的「${duty.name}」（${duty.model}）不行了：${why}\n鏈裡排在它後面的也都不行（剛掛過、還在冷卻），這一條回去打原來那家；原來那家也不行，就從鏈頭再找下一個值班的`,
          }));
      };
      /**
       * opts.rejected＝'context'：這一條太長、原來那家裝不下——只換這一次，原來那家不記冷卻、不記換家（下一條短的照用它）。
       * opts.preRouted：原來那家還在冷卻，這條沒先打它、直接換（2026-12-14：以前冷卻中每條照樣先打原來那家，
       * 429 一條、換一次、記一筆日誌，向量化一秒一筆）；同樣不再延長冷卻，冷卻到了自然回去試原來那家。
       * opts.scope：原來那家冷卻的範圍（2026-12-19）——Key 本身不能用就整把 Key 躲，只是那個模型出事就只躲那個模型，
       * 鏈裡同一家同一把 Key 的別的模型照樣能試（以前一律整把 Key，排了也輪不到）。
       */
      const tryFailover = async (
          sendArgs: [RequestInfo | URL, RequestInit?],
          urlStr: string,
          reason: string,
          appName?: string,
          keyRejected = false,
          opts: { rejected?: RejectedKind | null; preRouted?: boolean; cooldownMs?: number; scope?: CooldownScope; onLapEnd?: (info: LapEndInfo) => void; meta?: { charId?: string; appName?: string; purpose?: string } } = {},
      ): Promise<FailoverResult | null> => {
          const rejected = opts.rejected || null;
          const scope: CooldownScope = opts.scope || 'key';
          // 429 只冷卻對方說的時間（沒說 1 分鐘）；其他掛法 5 分鐘起跳，連著掛就拉長（noteOriginDown，2026-12-20）
          let cooldownMs = opts.cooldownMs ?? FAILOVER_COOLDOWN_MS;
          let streak = 1;
          const preRouted = !!opts.preRouted;
          const originDown = rejected !== 'context' && !preRouted;
          const kind = failoverRequestKind(urlStr);
          if (!kind) return null;
          const identity = requestApiIdentity(urlStr, (sendArgs[1] as RequestInit | undefined)?.headers);
          if (!identity) return null;
          // 原請求的模型：認槽、冷卻、跳過哪一個都要帶（同一家同一把 Key 只差模型的不是同一個，2026-12-19）
          const fromModel = requestModelOf((sendArgs[1] as RequestInit | undefined)?.body);
          const failed = { ...identity, model: fromModel };
          const { slots, chains, presets, modes } = failoverContext(kind);
          // 角色自己設的那組（對話模型、情緒／日程 API、主動消息單獨 API）掛了：先退回沒設它時本來會用的那組，
          // 那組也不行再照那一格的規矩走（2026-12-25，網友問：角色的 API 掛了為什麼不是跳主 API）
          const charFb = kind === 'chat' ? charApiFallbackFor(failed, charApiOwners(), slots, presets, opts.meta || { appName }) : null;
          if (charFb) {
              if (preRouted) {
                  // 以前被當成主 API 那格、從角色那組記下的輪班清掉（角色自己的那組不輪班，好了就回去用它）
                  for (const s of clearCharApiStays(failed, slots)) syncFailoverCreds(s);
                  if (!isApiDown(failed) && !hasFailoverStayFor(failed)) return null;
              }
              if (originDown) {
                  if (opts.cooldownMs == null) ({ streak, cooldownMs } = noteOriginDown(failed, scope));
                  markApiDown(failed, Date.now(), cooldownMs, scope);
              }
              return charFallback(charFb, { sendArgs, urlStr, identity, fromModel, presets, reason, rejected, preRouted, cooldownMs, scope, streak, appName });
          }
          // 朋友圈的請求優先用朋友圈那條鏈（跟主 API 同一組時以前會被認成主 API）
          const slot = identifySlot(failed, slots, chains, kind === 'chat' ? preferredSlotForApp(appName) : null);
          if (!slot) return null;
          const chain = chains[slot] || [];
          if (chain.length === 0) return null;
          // 輪班（2026-12-20 Liora）：這格換到誰就一直用誰，用到它也掛了才往鏈的下一家；鏈最後一家也不行才回原來那家。
          // 只是這一條太長（context）不算，照舊只改送這一條
          const stayMode = modes[slot] === 'stay' && rejected !== 'context';
          let stay = stayMode ? failoverStayFor(slot, failed) : null;
          let stayList: ChainEntry[] | null = null;
          if (preRouted) {
              if (stay) {
                  stayList = stayCandidates(chain, stay.toPresetId, failed);
                  if (!stayList) {
                      // 值班的預設不在鏈裡了：這筆輪班作廢，照一般的冷卻規則走
                      if (clearFailoverStay(slot, { api: failed })) syncFailoverCreds(slot);
                      stay = null;
                  } else if (stayList.length === 0) {
                      // 值班的那家和鏈裡排在它後面的都不行：輪完一圈，該回原來那家了（照打它；它也不行再從鏈頭找下一個值班的）
                      const duty = chain.find(e => e.presetId === stay!.toPresetId);
                      if (clearFailoverStay(slot, { api: failed })) {
                          syncFailoverCreds(slot);
                          if (duty) noteLapEnd(slot, duty, '剛掛過、還在冷卻（這次沒試它）', urlStr, fromModel);
                      }
                      return null;
                  }
              }
              // 先查時看到的是別的槽的輪班：這格沒在輪班、原來那家也沒在冷卻，照常打原來那家
              if (!stay && !isApiDown(failed)) return null;
          }
          if (originDown) {
              if (opts.cooldownMs == null) ({ streak, cooldownMs } = noteOriginDown(failed, scope));
              markApiDown(failed, Date.now(), cooldownMs, scope);
          }
          const why = preRouted && stay ? '輪班中' : reason;
          // 名字要 URL、Key、model 都對上：同一家同一把 Key 的別的預設不能冒名（2026-12-06）
          const fromName = presetNameForRequest(presets, identity, fromModel);
          // 逾時中止過的 signal 不能帶去下一家（會立刻又失敗）；還活著的留著，用戶按停照樣停
          const baseInit = failoverInit(sendArgs[1] as RequestInit | undefined);
          // 換到的那家回別的 4xx（不收這一條）：原來那家已經掛了，先記著、往鏈裡下一家試；都不收才把第一家的回應交回去
          let refused: { res: Response; cand: ChainEntry; url: string; body: unknown; text: string } | null = null;
          // 輪班中值班的那家這次為什麼不行（換人時日誌照實寫；它本來就在冷卻、沒排進來試就寫「剛掛過」）
          const dutyId = stay?.toPresetId;
          let dutyFail: { why: string; url?: string; body?: unknown; status?: number } | null =
              dutyId && stayList && stayList[0]?.presetId !== dutyId ? { why: '剛掛過、還在冷卻（這次沒試它）' } : null;
          const noteFail = (cand: ChainEntry, f: { why: string; url: string; body: unknown; status?: number }) => { if (cand.presetId === dutyId) dutyFail = f; };
          for (const cand of stayList || nextCandidates(chain, failed)) {
              const [nextUrl, nextInit] = rewriteRequestForApi(urlStr, baseInit, identity, cand);
              try {
                  const res = await originalFetch(nextUrl, nextInit);
                  // 401／402／403：這一家的 Key 或額度有問題（整把 Key 躲），換下一家；其他 4xx 是請求本身的問題，換誰都一樣，照原樣交回
                  if (res.status === 401 || res.status === 402 || res.status === 403) {
                      markApiDown(cand, Date.now(), FAILOVER_COOLDOWN_MS, 'key');
                      noteFail(cand, { why: failureReason(res.status), url: nextUrl, body: nextInit.body, status: res.status });
                      continue;
                  }
                  // 這一家也裝不下、或也沒這個模型：再往下一家試（裝不下不怪它，不記冷卻；沒這個模型只躲這個模型）
                  if (mayBeRejectedStatus(kind, res.status)) {
                      const candRejected = rejectedKind(kind, res.status, await res.clone().text().catch(() => ''));
                      if (candRejected === 'model') {
                          markApiDown(cand, Date.now(), FAILOVER_COOLDOWN_MS, 'model');
                          noteFail(cand, { why: `${failureReason(res.status)}（沒有這個模型或沒有可用渠道）`, url: nextUrl, body: nextInit.body, status: res.status });
                          continue;
                      }
                      if (candRejected === 'context') continue;
                  }
                  if (!isFailoverWorthy(res.status)) {
                      if (!res.ok) {
                          if (!refused) refused = { res, cand, url: nextUrl, body: nextInit.body, text: await res.clone().text().catch(() => '') };
                          continue;
                      }
                      markApiUp(cand);
                      // 換家記號照原請求的模型記（只是那個模型出事時，雲端憑據行只有同一個模型的才跟著換）
                      const from: SlotApi = { baseUrl: identity.baseUrl, apiKey: identity.apiKey, model: fromModel || slots[slot]?.model || '' };
                      let onDuty = false;
                      let credsChanged = false;
                      let rotatedFrom: FailoverResult['rotatedFrom'];
                      let startedDuty = false;
                      if (stayMode && (originDown || preRouted)) {
                          const duty = dutyId ? chain.find(e => e.presetId === dutyId) : undefined;
                          // 值班的只是不收這一條（別的 4xx、太長）、它自己沒掛：這一條改送，值班的照舊
                          const dutyStillUp = !!(stay && duty && cand.presetId !== duty.presetId && !isApiDown(duty));
                          if (!dutyStillUp) {
                              if (stay && duty && cand.presetId !== duty.presetId) {
                                  const f = dutyFail as { why: string; url?: string; body?: unknown; status?: number } | null;
                                  rotatedFrom = { name: duty.name, baseUrl: duty.baseUrl, model: duty.model, why: f?.why || '剛掛過、還在冷卻（這次沒試它）', url: f?.url, body: f?.body, status: f?.status };
                              }
                              // 範圍：接著上一筆輪班的；第一次換過去照原來那家這次掛的範圍（冷卻中直接走鏈的照它冷卻的範圍）
                              credsChanged = setFailoverStay(slot, from, cand, stay?.scope || (originDown ? scope : downScopeOf(failed) || scope));
                              onDuty = true;
                              startedDuty = preRouted && !stay;
                          }
                      } else if (originDown) {
                          setFailoverOverride(slot, from, cand, Date.now(), cooldownMs, scope);
                          credsChanged = true;
                      }
                      return {
                          response: res, note: describeSwitch(slot, { baseUrl: identity.baseUrl, name: fromName, model: fromModel }, cand), slot, to: cand,
                          url: nextUrl, body: nextInit.body, fromModel, reason: why, keyRejected, rejected, preRouted, cooldownMs, scope, streak,
                          onDuty, rotatedFrom, credsChanged, startedDuty,
                      };
                  }
                  // 408／429／5xx：只躲這個模型（429 照對方說的時間）
                  markApiDown(cand, Date.now(), res.status === 429 ? rateLimitCooldownMs(retryAfterMs(res.headers.get('retry-after'))) : FAILOVER_COOLDOWN_MS, 'model');
                  noteFail(cand, { why: failureReason(res.status), url: nextUrl, body: nextInit.body, status: res.status });
              } catch (err) {
                  // 換家途中用戶按停：不是這家掛了，別記冷卻，也別再往下試
                  if (isUserAbort(err, nextInit.signal)) throw err;
                  // 連不上整把 Key 躲；逾時只躲這個模型
                  markApiDown(cand, Date.now(), FAILOVER_COOLDOWN_MS, failureScope({ err }));
                  noteFail(cand, { why: failureReason(undefined, err), url: nextUrl, body: nextInit.body });
              }
          }
          // 輪班中值班的那家（和鏈裡排在它後面的）這次都不行：這筆輪班到這裡，接下來回原來那家（它也不行再從鏈頭找下一個值班的）
          if (dutyId && preRouted) {
              const duty = chain.find(e => e.presetId === dutyId);
              if ((!duty || isApiDown(duty)) && clearFailoverStay(slot, { api: failed })) {
                  syncFailoverCreds(slot);
                  if (duty) {
                      const f = dutyFail as { why: string; url?: string; body?: unknown; status?: number } | null;
                      const lapWhy = f?.why || '剛掛過、還在冷卻（這次沒試它）';
                      noteLapEnd(slot, duty, lapWhy, urlStr, fromModel);
                      opts.onLapEnd?.({ name: duty.name, model: duty.model, why: lapWhy, url: f?.url, body: f?.body, status: f?.status });
                  }
              }
          }
          if (refused) {
              return {
                  response: refused.res, note: describeSwitch(slot, { baseUrl: identity.baseUrl, name: fromName, model: fromModel }, refused.cand), slot, to: refused.cand,
                  url: refused.url, body: refused.body, fromModel, reason: why, keyRejected, rejected, preRouted, cooldownMs, scope, streak,
                  backupFailed: { status: refused.res.status, text: refused.text.replace(/\s+/g, ' ').trim().slice(0, 160) },
                  onDuty: false, credsChanged: false,
              };
          }
          return null;
      };
      /** 角色身上自己設的那幾組（角色自己的 API 掛了先退一層用，2026-12-25）；主動消息的單獨 API 開著才算；
       *  見面這一場另外選的模型（utils/dateStoryApi.ts 的 meetingApiOf，送出前記下）也算一層，掛了先退回對話模型 */
      const charApiOwners = (): CharApiOwner[] => (charactersRef.current || []).map(c => ({
          id: c.id,
          name: c.name,
          chat: c.chatApi,
          date: meetingApiOf(c.id),
          meter: c.emotionConfig?.api,
          amsg: [
              c.proactiveConfig?.useSecondaryApi ? c.proactiveConfig.secondaryApi : null,
              c.activeMsg2Config?.useSecondaryApi ? c.activeMsg2Config.secondaryApi : null,
          ],
      }));
      /** 對話請求回來的錯值不值得換家（跟攔截器對原請求的判斷同一套：額度用完、裝不下、沒這個模型、408／429／5xx） */
      const classifyChatFailure = async (res: Response): Promise<{ worthy: boolean; why: string; scope: CooldownScope; rejected: RejectedKind | null; cooldownMs?: number }> => {
          const text = mayBeQuotaStatus(res.status) || mayBeRejectedStatus('chat', res.status) ? await res.clone().text().catch(() => '') : '';
          const quota = mayBeQuotaStatus(res.status) && isQuotaExhausted(res.status, text);
          const rejected = rejectedKind('chat', res.status, text);
          const why = `${failureReason(res.status)}${quota ? '（額度不足）' : rejected === 'context' ? '（這一條太長，這家的上下文裝不下）' : rejected === 'model' ? '（這家沒有這個模型或沒有可用渠道）' : ''}`;
          return {
              worthy: quota || !!rejected || isFailoverWorthy(res.status),
              why,
              rejected,
              scope: failureScope({ status: res.status, quota }),
              ...(res.status === 429 ? { cooldownMs: rateLimitCooldownMs(retryAfterMs(res.headers.get('retry-after'))) } : {}),
          };
      };
      /**
       * 角色自己設的那組掛了（或還在冷卻）：照 fb.steps 的順序退（角色別的那組 → 系統那一格的主用）。
       * 主用也不行，就當這條本來是送給它的：它在冷卻、輪班就照那一格送（冷卻中走鏈、輪班送值班的），
       * 這次才掛就照它自己的規矩換家（冷卻、拉長、輪班、鏈、雲端憑據）——都交給 tryFailover，主用就是那一格的主用，不會再被認成角色的。
       */
      const charFallback = async (
          fb: CharApiFallback,
          c: {
              sendArgs: [RequestInfo | URL, RequestInit?]; urlStr: string; identity: Pick<SlotApi, 'baseUrl' | 'apiKey'>; fromModel: string;
              presets: Array<{ name: string; config: SlotApi }>; reason: string; rejected: RejectedKind | null; preRouted: boolean;
              cooldownMs: number; scope: CooldownScope; streak: number; appName?: string;
          },
      ): Promise<FailoverResult | null> => {
          const from: SlotApi = { baseUrl: c.identity.baseUrl, apiKey: c.identity.apiKey, model: c.fromModel };
          const fromRef = { baseUrl: c.identity.baseUrl, name: presetNameForRequest(c.presets, c.identity, c.fromModel), model: c.fromModel };
          const baseInit = failoverInit(c.sendArgs[1] as RequestInit | undefined);
          const alsoFailed: NonNullable<FailoverResult['alsoFailed']> = [];
          const result = (
              res: Response, to: ChainEntry, url: string, body: unknown, path: string[],
              extra: { primary?: FailoverResult; primaryUrl?: string; backupFailed?: FailoverResult['backupFailed']; primaryChainDown?: boolean } = {},
          ): FailoverResult => ({
              response: res, note: describeCharFallback(fb, fromRef, path), slot: fb.slot, to, url, body,
              fromModel: c.fromModel, reason: c.reason, keyRejected: false, rejected: c.rejected, preRouted: c.preRouted,
              cooldownMs: c.cooldownMs, scope: c.scope, streak: c.streak, onDuty: false, credsChanged: false,
              // 主用那一格輪班換人時，值班那家的失敗照舊由調用記錄補一筆
              ...(extra.primary?.rotatedFrom ? { rotatedFrom: extra.primary.rotatedFrom } : {}),
              ...(extra.backupFailed ? { backupFailed: extra.backupFailed } : {}),
              charFb: { fb, from, path, ...(extra.primary ? { primary: extra.primary, primaryUrl: extra.primaryUrl } : {}), ...(extra.primaryChainDown ? { primaryChainDown: true } : {}) },
              ...(alsoFailed.length ? { alsoFailed: [...alsoFailed] } : {}),
          });
          const refusedText = async (res: Response) => (await res.clone().text().catch(() => '')).replace(/\s+/g, ' ').trim().slice(0, 160);
          for (const step of fb.steps) {
              const [nextUrl, nextInit] = rewriteRequestForApi(c.urlStr, baseInit, c.identity, step.entry);
              const viaPrimary = (inner: FailoverResult): FailoverResult => result(inner.response, inner.to, inner.url, inner.body, [step.label, inner.to.name], {
                  primary: inner, primaryUrl: nextUrl, ...(inner.backupFailed ? { backupFailed: inner.backupFailed } : {}),
              });
              if (!step.primary) {
                  if (isApiDown(step.entry)) continue;
              } else if (isApiDown(step.entry) || hasFailoverStayFor(step.entry)) {
                  // 主用自己也在冷卻、或那一格在輪班：照那一格送；那一格的鏈也都不行（或輪完一圈）才照打它
                  const inner = await tryFailover([nextUrl, nextInit], nextUrl, '原來那家冷卻中', c.appName, false, { preRouted: true });
                  if (inner) return viaPrimary(inner);
              }
              try {
                  const res = await originalFetch(nextUrl, nextInit);
                  if (res.ok) {
                      markApiUp(step.entry);
                      return result(res, step.entry, nextUrl, nextInit.body, [step.label]);
                  }
                  const f = await classifyChatFailure(res);
                  if (step.primary) {
                      if (f.worthy) {
                          alsoFailed.push({ name: step.label, url: nextUrl, body: nextInit.body, status: res.status, why: f.why });
                          const inner = await tryFailover([nextUrl, nextInit], nextUrl, f.why, c.appName, false, {
                              rejected: f.rejected, scope: f.scope, ...(f.cooldownMs != null ? { cooldownMs: f.cooldownMs } : {}),
                          });
                          if (inner) return viaPrimary(inner);
                          alsoFailed.pop();
                      }
                      // 主用回的錯換誰都一樣、或那一格的鏈也都不行（沒排鏈）：交回它的回應，日誌照實寫
                      return result(res, step.entry, nextUrl, nextInit.body, [step.label], { backupFailed: { status: res.status, text: await refusedText(res) }, primaryChainDown: f.worthy });
                  }
                  markApiDown(step.entry, Date.now(), f.cooldownMs ?? FAILOVER_COOLDOWN_MS, f.scope);
                  alsoFailed.push({ name: step.label, url: nextUrl, body: nextInit.body, status: res.status, why: f.why });
              } catch (err) {
                  // 退的途中用戶按停：不是這家掛了，別記冷卻，也別再往下試
                  if (isUserAbort(err, nextInit.signal)) throw err;
                  const why = failureReason(undefined, err);
                  if (step.primary) {
                      alsoFailed.push({ name: step.label, url: nextUrl, body: nextInit.body, why });
                      const inner = await tryFailover([nextUrl, nextInit], nextUrl, why, c.appName, false, { scope: failureScope({ err }) });
                      return inner ? viaPrimary(inner) : null;
                  }
                  markApiDown(step.entry, Date.now(), FAILOVER_COOLDOWN_MS, failureScope({ err }));
                  alsoFailed.push({ name: step.label, url: nextUrl, body: nextInit.body, why });
              }
          }
          return null;
      };
      /** 角色自己的那組退一層：提示、日誌、雲端憑據（退到的那一格自己也換了家，那一段照它自己的記） */
      const afterCharFallback = (fo: FailoverResult, urlStr: string) => {
          const cf = fo.charFb!;
          const fromLine = `原請求：${urlStr}${fo.fromModel ? `（${fo.fromModel}）` : ''}`;
          const dayKey = new Date().toISOString().slice(0, 10);
          if (cf.primary) afterFailover(cf.primary, cf.primaryUrl || urlStr);
          // 角色那組的雲端憑據行跟著指到接住的那家，冷卻到了就回去（不佔系統那幾格的換家記號）
          if (!fo.preRouted && !fo.backupFailed && fo.rejected !== 'context') {
              setCharApiRedirect(cf.from, { baseUrl: fo.to.baseUrl, apiKey: fo.to.apiKey, model: fo.to.model }, Date.now(), fo.cooldownMs, fo.scope);
              syncFailoverCreds('chat');
          }
          // 角色那組還在冷卻、直接退過去的：那一下已經講過了，不再提示、不再記
          if (fo.preRouted) return;
          const tried = (fo.alsoFailed || []).map(f => `「${f.name}」也不行：${f.why}`).join('\n');
          const label = cf.fb.label;
          // 「…API」後面接中文空一格（「API 掛了」），「對話模型掛了」不空
          const labelSp = /[A-Za-z]$/.test(label) ? `${label} ` : label;
          const bf = fo.backupFailed;
          if (bf) {
              // 是退到的那一格的鏈沒接住：那一格自己的日誌已經寫了，這裡不再疊一筆
              if (cf.primary) return;
              setSystemLogs(prev => appendSystemLog(prev, {
                  id: `log-${Date.now()}-fo`, timestamp: Date.now(), type: 'network', source: 'API 備援',
                  message: `備援也沒接住：${fo.note}`,
                  detail: `${fromLine}\n為什麼換：${fo.reason}${tried ? `\n${tried}` : ''}\n退到：${fo.to.baseUrl}（${fo.to.model}），它回 HTTP ${bf.status}${bf.text ? `：${bf.text}` : ''}${cf.primaryChainDown ? `\n「${cf.path[0]}」那一格排的備援也都不行（剛掛過、還在冷卻，或沒排）` : ''}\n能試的都試過了，這一條交回的是它的回應；${fo.rejected === 'context' ? `${labelSp}不記冷卻（只是這一條太長）` : `${labelSp}照樣冷卻 ${describeCooldown(fo.cooldownMs)}`}`,
              }));
              return;
          }
          const quiet = fo.streak > 1 && fo.rejected !== 'context';
          // 退到的那一格自己也這次才換家：它自己會跳一次提示，這裡不再疊一則
          const primaryToasts = !!cf.primary && !cf.primary.preRouted;
          if (!quiet && !primaryToasts && shouldToastSwitch(cf.fb.toastKey, dayKey)) {
              addToast(fo.rejected === 'context'
                  ? `這一條太長，${labelSp}裝不下，這次改用「${cf.path[0]}」`
                  : `${labelSp}掛了，先用「${cf.path[0]}」${cf.path.length > 1 ? `（它也不行，接著用「${fo.to.name}」）` : ''}`, 'info');
          }
          const streakNote = fo.streak > 1 ? `\n${labelSp}冷卻到了回去試還是不行（連著第 ${fo.streak} 次），所以這次冷卻拉長到 ${describeCooldown(fo.cooldownMs)}；它打通過一次就從 5 分鐘重算。這次只記下、不跳紅色提示` : '';
          const after = fo.rejected === 'context'
              ? `只有這一條改送，${labelSp}照用（不記冷卻）`
              : `${fo.scope === 'model' && fo.fromModel ? `${labelSp}的這個模型` : `${label}（這把 Key）`}冷卻 ${describeCooldown(fo.cooldownMs)}，這段時間 TA 的請求直接退到「${cf.path[0]}」；冷卻到了就回去用 TA 自己的${streakNote}`;
          setSystemLogs(prev => appendSystemLog(prev, {
              id: `log-${Date.now()}-fo`, timestamp: Date.now(), type: 'network', source: 'API 備援',
              message: `備援換家：${fo.note}`,
              detail: `${fromLine}\n為什麼換：${fo.reason}\n先退回沒設這組時本來會用的「${cf.path[0]}」${cf.path.length > 1 ? `；它也不行，照它那一格的規矩換到「${fo.to.name}」` : ''}${tried ? `\n${tried}` : ''}\n換到：${fo.to.baseUrl}（${fo.to.model}）；${after}`,
              ...(quiet ? { read: true } : {}),
          }));
      };
      const afterFailover = (fo: FailoverResult, urlStr: string) => {
          if (fo.charFb) { afterCharFallback(fo, urlStr); return; }
          const fromLine = `原請求：${urlStr}${fo.fromModel ? `（${fo.fromModel}）` : ''}`;
          const dayKey = new Date().toISOString().slice(0, 10);
          // 輪班中值班的那家也掛了、換了下一家值班（2026-12-20）：這是新的事，照實記、跳一次紅色提示
          const rot = fo.rotatedFrom;
          if (rot) {
              if (shouldToastSwitch(fo.slot, dayKey)) addToast(`值班的「${rot.name}」也掛了，換「${fo.to.name}」值班`, 'info');
              setSystemLogs(prev => appendSystemLog(prev, {
                  id: `log-${Date.now()}-fo`, timestamp: Date.now(), type: 'network', source: 'API 備援',
                  message: `輪班換人：${FAILOVER_SLOT_LABEL[fo.slot]}：${rot.name} → ${fo.to.name}`,
                  detail: `${fromLine}\n值班的「${rot.name}」（${rot.model}）不行了：${rot.why}\n換到：${fo.to.baseUrl}（${fo.to.model}）；這格在輪班，之後都先用它，它也掛了才往鏈的下一家換；鏈最後一家也不行才回原來那家`,
              }));
              if (fo.credsChanged) syncFailoverCreds(fo.slot);
              return;
          }
          // 冷卻中、輪班中直接送去換到的那家：換家那一下已經講過、記過了，這裡不再 toast、不再記日誌（不然一條請求一筆）。
          // 例外：輪班的格子這次才找到第一個值班的（原來那家先前連鏈都沒接住、或剛從「回去」切成輪班）——照換家記一筆
          if (fo.preRouted && !fo.startedDuty) {
              // 重開 App 後第一條請求才補齊值班那家的 Key：雲端憑據行這時才跟上
              if (fo.credsChanged) syncFailoverCreds(fo.slot);
              return;
          }
          // 換到的那家也沒接住：不說「先用 X」（調用方會照那家回的錯誤提示），日誌照實寫它回了什麼、不記代班
          const refusedBy = fo.backupFailed;
          if (refusedBy) {
              setSystemLogs(prev => appendSystemLog(prev, {
                  id: `log-${Date.now()}-fo`, timestamp: Date.now(), type: 'network', source: 'API 備援',
                  message: `備援也沒接住：${fo.note}`,
                  detail: `${fromLine}\n為什麼換：${fo.reason}\n換到：${fo.to.baseUrl}（${fo.to.model}），它回 HTTP ${refusedBy.status}${refusedBy.text ? `：${refusedBy.text}` : ''}\n鏈裡能試的都試過了，這一條交回的是它的回應；${fo.rejected === 'context' ? '原來那家不記冷卻（只是這一條太長）' : `原來那家照樣冷卻 ${describeCooldown(fo.cooldownMs)}`}`,
              }));
              return;
          }
          // 連著掛（冷卻到了回去試原來那家還是不行）：照樣換、照樣記，但只記下不跳紅色提示——第一次那筆已經講過了，
          // 每隔幾分鐘跳一次會讓人以為沒換過去（2026-12-20 網友回報）。輪班不會回去試原來那家，換過去就是新的事，照常提示
          const quiet = fo.streak > 1 && fo.rejected !== 'context' && !fo.onDuty;
          if (!quiet && shouldToastSwitch(fo.slot, dayKey)) {
              // 向量化／重排的 Key 被拒：換家只是先頂著，Key 還是要換（不講的話用戶會以為沒事）
              addToast(fo.keyRejected
                  ? `${FAILOVER_SLOT_LABEL[fo.slot]} 的 Key 被拒了，先用「${fo.to.name}」頂著；記得去記憶宮殿換 Key`
                  : fo.rejected === 'context'
                      ? `這一條太長，${FAILOVER_SLOT_LABEL[fo.slot]} 裝不下，這次改用「${fo.to.name}」`
                      : fo.onDuty
                          ? `API 掛了，換「${fo.to.name}」值班（${fo.note}）`
                          : `API 掛了，先用「${fo.to.name}」（${fo.note}）`, 'info');
          }
          const streakNote = fo.streak > 1 && !fo.onDuty ? `\n原來那家冷卻到了回去試還是不行（連著第 ${fo.streak} 次），所以這次冷卻拉長到 ${describeCooldown(fo.cooldownMs)}；它打通過一次就從 5 分鐘重算。這次只記下、不跳紅色提示` : '';
          const after = fo.rejected === 'context'
              ? '只有這一條改送，原來那家照用（不記冷卻）'
              : fo.onDuty
                  ? `這格在輪班：之後${fo.scope === 'model' && fo.fromModel ? '這個模型的請求' : '這把 Key 的請求'}都先用「${fo.to.name}」，它也掛了才往鏈的下一家換；鏈最後一家也不行才回原來那家（不會隔幾分鐘就回去試原來那家；要換回去到 API 中心這格的備援鏈按「換回原來那家」）`
                  : fo.scope === 'model' && fo.fromModel
                      ? `原來那家的這個模型冷卻 ${describeCooldown(fo.cooldownMs)}（這段時間這個模型的請求直接送去換到的那家；同一家的別的模型照用）${streakNote}`
                      : `原來那家（這把 Key）冷卻 ${describeCooldown(fo.cooldownMs)}（這段時間的請求直接送去換到的那家）${streakNote}`;
          setSystemLogs(prev => appendSystemLog(prev, {
              id: `log-${Date.now()}-fo`, timestamp: Date.now(), type: 'network', source: 'API 備援',
              message: `備援換家：${fo.note}`,
              detail: `${fromLine}\n為什麼換：${fo.reason}\n換到：${fo.to.baseUrl}（${fo.to.model}）；${after}${fo.keyRejected ? '\n原來那組的 Key 被拒，換家只是先頂著，Key 要換' : ''}`,
              ...(quiet ? { read: true } : {}),
          }));
          if (fo.credsChanged) syncFailoverCreds(fo.slot);
      };
      void failoverApiKeyOf;
      /**
       * 只給向量化、重排：回 429（太頻繁）時照 Retry-After 等一下、再打同一家一次（2026-12-14）。
       * 對話（/chat/completions）絕不走這裡：可能已經計費的請求不靜默重發（見 storyTheaterBillingSafety.wiring.test.ts）。
       * 回來的不是 429 就交回去用；還是 429、要等太久、或被按停就回 null（照舊換家）。
       */
      const retryRetrievalAfterRateLimit = async (
          sendArgs: [RequestInfo | URL, RequestInit?],
          retryAfter: number | null,
          signal: AbortSignal | null | undefined,
      ): Promise<Response | null> => {
          const urlStr = typeof sendArgs[0] === 'string' ? sendArgs[0] : sendArgs[0] instanceof URL ? sendArgs[0].href : (sendArgs[0] as Request).url;
          const kind = failoverRequestKind(urlStr);
          if (kind !== 'embedding' && kind !== 'rerank') return null;
          const waitMs = rateLimitWaitMs(retryAfter);
          if (waitMs == null) return null;
          await new Promise(r => setTimeout(r, waitMs));
          if (isUserAbort(null, signal)) return null;
          try {
              const again = await originalFetch(sendArgs[0], sendArgs[1]);
              return again.status === 429 ? null : again;
          } catch (err) {
              if (isUserAbort(err, signal)) throw err;
              return null;
          }
      };

      // 「API 調用記錄」寫明這次用的是哪一格設定（utils/apiSource.ts）
      bindApiSource(() => ({
          characters: charactersRef.current || [], apiConfig: apiConfigRef.current,
          memoryApi: memoryPalaceConfigRef.current?.lightLLM, dateApiOf: meetingApiOf,
      }));

      const patchedFetch = async (...args: [RequestInfo | URL, RequestInit?]) => {
          const [resource, config] = args;
          
          const urlStr = typeof resource === 'string'
              ? resource
              : (typeof Request !== 'undefined' && resource instanceof Request)
                  ? resource.url
                  : resource instanceof URL
                      ? resource.href
                      : String(resource);
          const fetchStartedAt = Date.now();
          // 失敗診斷要按發起時刻去 Resource Timing 裡認領本次那條記錄，而 entry.startTime 跟
          // performance.now() 同一條時間軸、跟 Date.now() 不是——兩者不能混用，詳見
          // utils/networkFailureDiagnosis.ts 的 readResourceTimingHint。
          const fetchStartedAtPerf = typeof performance !== 'undefined' ? performance.now() : Number.NaN;
          // Bare fetch calls do not carry explicit metadata. Snapshot the active
          // App now; reading the ambient value after a long response would label
          // the request as whichever App the user navigated to in the meantime.
          const ambientMetaAtStart = getApiCallAmbientContext();
          const method = ((config as RequestInit | undefined)?.method
              || (typeof Request !== 'undefined' && resource instanceof Request ? resource.method : 'GET'))
              .toUpperCase();
          const requestComparisonKey = `${method} ${urlStr}`;

          // 採樣參數兼容層（詳見 utils/samplingParamCompat.ts）：
          // 某些模型廢棄了 temperature/top_p/top_k，帶上直接 400。這裡在所有 /chat/completions
          // 的統一出口做發送前主動摘除，覆蓋 Schedule / 記憶 / 見面等全部旁路調用點。
          let sendArgs: [RequestInfo | URL, RequestInit?] = args;
          // 透明流式升級狀態（utils/streamUpgrade.ts）：請求側改寫 → 響應側拼回 JSON
          let streamUpgraded = false;
          if (urlStr.includes('/chat/completions')) {
              const rawBody = (config as RequestInit | undefined)?.body;
              if (typeof rawBody === 'string') {
                  try {
                      const parsed = JSON.parse(rawBody);
                      let body = rawBody;
                      if (clampClaudeTemperature(parsed)) {
                          body = JSON.stringify(parsed);
                      }
                      if (modelRejectsSamplingParams(parsed?.model) && stripSamplingParams(parsed)) {
                          body = JSON.stringify(parsed);
                      }
                      // 透明流式升級：主 API 開了 stream 時，把硬編碼非流式的旁路調用
                      // （查手機/記憶宮殿/日程/劇場/群聊…40+ 處）升級為流式**傳輸**，防網關
                      // 空閒超時把長生成掐成半截；響應會在下面攢齊拼回標準 JSON，調用方無感。
                      // 已自帶 stream:true 的請求（聊天主路徑/見面/情緒評估）不碰。
                      if (isGlobalStreamEnabled()) {
                          const upgraded = upgradeChatBodyToStream(body);
                          if (upgraded) {
                              body = upgraded;
                              streamUpgraded = true;
                          }
                      }
                      if (body !== rawBody) sendArgs = [resource, { ...(config as RequestInit), body }];
                  } catch { /* 非 JSON body：原樣放行 */ }
              }

              // 圖片令牌不出門：`blobref:` 是本機存儲形態，發出去對面只會看到一串讀不懂的
              // 字符，然後說「我沒看到圖片」——不報錯也不破圖，最難查（詳見 utils/apiBlobRefs.ts）。
              // safeFetchJson 那條路自己還原過一遍，這裡兜的是繞開它直接用 fetch 的調用點。
              const bodyBeforeRefs = (sendArgs[1] as RequestInit | undefined)?.body;
              const bodyWithImages = await resolveBlobRefsInRequestBody(bodyBeforeRefs);
              if (bodyWithImages !== bodyBeforeRefs) {
                  sendArgs = [sendArgs[0], { ...(sendArgs[1] as RequestInit), body: bodyWithImages as BodyInit }];
              }
          }

          // 用戶手動開啟的「本次發送統計」：只搶佔下一條請求，並在真正發出前立即自動關閉。
          // 取兼容層處理後的 sendArgs，展示內容與本次實際提交給服務端的請求體一致。
          let apiRequestCaptureId: string | null = null;
          if (urlStr.includes('/chat/completions')) {
              const captureMeta = mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart);
              apiRequestCaptureId = captureApiRequestOnce({ url: urlStr, body: (sendArgs[1] as any)?.body, meta: captureMeta });
          }

          // 這組 API 是哪一格設定來的：發出去那一刻就認（等回覆的時候設定可能改了）；「測試連線」測的是那一組本身，不標
          let apiSource: string | undefined;
          if (urlStr.includes('/chat/completions') && !skipsFailover(sendArgs[1])) {
              const id = requestApiIdentity(urlStr, (sendArgs[1] as RequestInit | undefined)?.headers);
              apiSource = id ? apiSourceOf({ ...id, model: requestModelOf((sendArgs[1] as RequestInit | undefined)?.body) }, mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart)) : undefined;
          }

          try {
              let response: Response;
              let failoverNote: string | null = null;
              let failover: FailoverResult | null = null;
              // 「測試連線」帶 NO_FAILOVER_FLAG：測的是這一組本身，不換家、不記冷卻
              const noFailover = skipsFailover(sendArgs[1]);
              const requestSignal = (sendArgs[1] as RequestInit | undefined)?.signal
                  ?? (typeof Request !== 'undefined' && sendArgs[0] instanceof Request ? sendArgs[0].signal : undefined);
              // 原來那家還在冷卻（剛掛過、換過家），或這格在輪班（換到誰就一直用誰，2026-12-20）：不先打它，直接走鏈
              // （鏈也都不行、或輪班輪完一圈，才照舊打原來那家）
              const preKind = noFailover ? null : failoverRequestKind(urlStr);
              const preIdentity = preKind ? requestApiIdentity(urlStr, (sendArgs[1] as RequestInit | undefined)?.headers) : null;
              // 帶上模型：只是同一家的別的模型在冷卻，這條照常先打原來那家（2026-12-19）
              const preApi = preIdentity ? { ...preIdentity, model: requestModelOf((sendArgs[1] as RequestInit | undefined)?.body) } : null;
              // 輪班輪完一圈（值班的試了也不行、後面沒人接）：那次失敗下面記進調用記錄
              const lapEnd: { info?: LapEndInfo } = {};
              const preFo = preApi && (isApiDown(preApi) || hasFailoverStayFor(preApi)) && !isUserAbort(null, requestSignal)
                  ? await tryFailover(sendArgs, urlStr, '原來那家冷卻中', mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart).appName, false, { preRouted: true, onLapEnd: info => { lapEnd.info = info; }, meta: mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart) }).catch(err => {
                      if (isUserAbort(err, requestSignal)) throw err;
                      return null;
                  })
                  : null;
              if (preFo) {
                  response = preFo.response;
                  failoverNote = preFo.note;
                  failover = preFo;
                  // 平常什麼都不記；輪班中值班的那家也掛了、換人了才記一筆
                  afterFailover(preFo, urlStr);
              } else try {
                  response = await originalFetch(...sendArgs);
              } catch (err) {
                  // 用戶自己按停（停止生成、離開頁面）不是 API 掛了：不記冷卻、不換家重發
                  if (isUserAbort(err, requestSignal) || noFailover) throw err;
                  // 網路錯／逾時：有備援鏈就換家再發一次（plans/api-center-failover.md）
                  const fo = await tryFailover(sendArgs, urlStr, failureReason(undefined, err), mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart).appName, false, { scope: failureScope({ err }), meta: mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart) });
                  if (!fo) throw err;
                  response = fo.response;
                  failoverNote = fo.note;
                  failover = fo;
                  afterFailover(fo, urlStr);
              }
              // HTTP 408／429／5xx 同樣換家。4xx 其他不換：那是 Key 錯或請求體有問題，換家一樣錯（額度用完例外，見下）。
              // 中轉站可能在回錯之前已經把任務交給上游，換家是用戶在備援鏈設定裡明確要的（沒排鏈就跟以前一樣不重發）。
              // 額度／餘額用完（402，或 401／403 回應寫著額度不足）也換家：這家暫時不能用，換家才有救（2026-12-11）
              // 向量化、重排的 Key 被拒（401／403）也換：召回失敗是悄悄的，不換會好幾天召回不到都沒人發現（2026-12-12）
              const requestKind = failoverRequestKind(urlStr);
              const keyRejected = isKeyRejected(requestKind, response.status);
              let quotaOut = false;
              if (!failoverNote && !noFailover && requestKind && !keyRejected && mayBeQuotaStatus(response.status) && !isUserAbort(null, requestSignal)) {
                  const errText = await response.clone().text().catch(() => '');
                  quotaOut = isQuotaExhausted(response.status, errText);
              }
              // 對話的 400 類：這條太長裝不下、或這家沒這個模型，換家有救（2026-12-14）；其他 4xx 照舊不換
              let rejected: RejectedKind | null = null;
              if (!failoverNote && !noFailover && mayBeRejectedStatus(requestKind, response.status) && !isUserAbort(null, requestSignal)) {
                  const errText = await response.clone().text().catch(() => '');
                  rejected = rejectedKind(requestKind, response.status, errText);
              }
              // 429 是「太頻繁、慢一點」，不是掛了（2026-12-14 Liora）：向量化、重排先照對方說的等一下、再打同一家一次，
              // 過了就不換家、不記日誌；要等太久或還是 429 才換，而且只冷卻對方說的時間
              const retryAfter = response.status === 429 ? retryAfterMs(response.headers.get('retry-after')) : null;
              if (!failoverNote && !noFailover && response.status === 429 && (requestKind === 'embedding' || requestKind === 'rerank') && !isUserAbort(null, requestSignal)) {
                  const again = await retryRetrievalAfterRateLimit(sendArgs, retryAfter, requestSignal);
                  if (again) response = again;
              }
              if (!failoverNote && !noFailover && requestKind && (keyRejected || quotaOut || rejected || isFailoverWorthy(response.status)) && !isUserAbort(null, requestSignal)) {
                  const why = `${failureReason(response.status)}${quotaOut ? '（額度不足）' : keyRejected ? '（Key 被拒）' : rejected === 'context' ? '（這一條太長，這家的上下文裝不下）' : rejected === 'model' ? '（這家沒有這個模型或沒有可用渠道）' : ''}`;
                  const fo = await tryFailover(sendArgs, urlStr, why, mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart).appName, keyRejected, { rejected, scope: failureScope({ status: response.status, quota: quotaOut, keyRejected }), ...(response.status === 429 ? { cooldownMs: rateLimitCooldownMs(retryAfter) } : {}), meta: mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart) });
                  if (fo) {
                      response = fo.response;
                      failoverNote = fo.note;
                      failover = fo;
                      afterFailover(fo, urlStr);
                  }
              }
              // 原來那家這次打通了：連著掛的次數從頭算（下次再掛又從 5 分鐘起跳）
              if (!failoverNote && preIdentity && response.ok) {
                  markApiUp({ ...preIdentity, model: requestModelOf((sendArgs[1] as RequestInit | undefined)?.body) });
              }

              // 沒排備援鏈時：/chat/completions 是可能已經開始計費的請求，拿到任何 HTTP 響應後都不在
              // 兼容層靜默重發（中轉站可能在返回錯誤前已經把任務交給上游，重發會讓用戶
              // 只看到一條調用記錄卻被扣兩到三次）。已知模型的採樣參數仍在發送前清理；
              // 未知兼容問題和流式 4xx 原樣交給調用方，由用戶明確決定是否重試。
              // 流式升級的響應歸一化：SSE 攢齊拼回標準 chat.completion JSON——
              // 調用方（safeResponseJson / res.json() 均可）拿到與升級前等價的響應。
              if (streamUpgraded && response.ok) {
                  response = await assembleUpgradedResponse(response);
              }

              // 「API 調用記錄」統一記錄入口：所有 /chat/completions（裸 fetch + safeFetchJson
              // 內部 fetch 都會經過這裡）都記一筆。meta 優先取調用方掛在 init 上的 __sullyMeta
              // （safeFetchJson 傳的精確信息），裸 fetch 沒有就由 recordApiCall 用環境兜底。
              // ⚠️ 耗時必須在 clone 讀完**整個響應體**後再算：fetch 在響應頭到達時就 resolve，
              // 流式透傳的正文可能再流幾十秒——舊版在 headers 處截止，「假流」渠道 6.5s 出頭、
              // 正文 44s 才灌完，卡片卻記成 6.5s（實測誤導排查）。clone 與調用方並行消費同一
              // 條流，text() 完成時刻 ≈ 真實收完時刻。
              if (urlStr.includes('/chat/completions')) {
                  const baseMeta = mergeApiCallMeta((config as any)?.__sullyMeta, ambientMetaAtStart);
                  // 換過家的在用途後面標一句，「API 調用記錄」看得出哪家常掛
                  // 冷卻中、輪班中直接送去的：標上為什麼沒先打原來那家
                  const meta = failoverNote ? { ...(baseMeta || {}), purpose: `${baseMeta?.purpose || '—'}（備援 ${failoverNote}${failover?.preRouted ? `，${failover.reason}` : ''}）` } : baseMeta;
                  const requestId = (config as any)?.__sullyApiCallId;
                  // 換過家：這筆記真正回話的那家（網址、模型），掛掉的那次另記一筆失敗，調用記錄才看得出換了誰
                  const body = failover ? failover.body : (sendArgs[1] as any)?.body;
                  const recordUrl = failover ? failover.url : urlStr;
                  // 冷卻中、輪班中直接送去的沒打過原來那家，不記它失敗（以前每條都多一筆假的失敗，輪班時調用記錄會滿是紅的）
                  if (failover && !failover.preRouted) {
                      recordApiCall({
                          url: urlStr, body: (sendArgs[1] as any)?.body, ok: false, apiSource,
                          ...(/^HTTP (\d+)/.test(failover.reason) ? { status: Number(/^HTTP (\d+)/.exec(failover.reason)![1]) } : {}),
                          meta: { ...(baseMeta || {}), purpose: `${baseMeta?.purpose || '—'}（${failover.reason}，換備援）` },
                          durationMs: Date.now() - fetchStartedAt,
                      });
                  }
                  // 輪班輪完一圈：值班的那家這次打了也不行、後面沒人接，這一條回去打原來那家——值班那次的失敗也記一筆
                  const lapFail = lapEnd.info;
                  if (lapFail?.url) {
                      recordApiCall({
                          url: lapFail.url, body: lapFail.body, ok: false,
                          ...(lapFail.status ? { status: lapFail.status } : {}),
                          meta: { ...(baseMeta || {}), purpose: `${baseMeta?.purpose || '—'}（輪班值班的「${lapFail.name}」${lapFail.why}，後面沒人接，回原來那家）` },
                          durationMs: Date.now() - fetchStartedAt,
                      });
                  }
                  // 角色自己的那組退一層時，退到的那幾組也試過、不行的：各記一筆失敗（2026-12-25）
                  for (const f of failover?.alsoFailed || []) {
                      recordApiCall({
                          url: f.url, body: f.body, ok: false,
                          ...(f.status ? { status: f.status } : {}),
                          meta: { ...(baseMeta || {}), purpose: `${baseMeta?.purpose || '—'}（退到「${f.name}」也不行：${f.why}）` },
                          durationMs: Date.now() - fetchStartedAt,
                      });
                  }
                  // 輪班中值班的那家這次真的打了、不行才換人：記它那一筆失敗，調用記錄看得出是誰掛了
                  const rotFail = failover?.rotatedFrom;
                  if (rotFail?.url) {
                      recordApiCall({
                          url: rotFail.url, body: rotFail.body, ok: false,
                          ...(rotFail.status ? { status: rotFail.status } : {}),
                          meta: { ...(baseMeta || {}), purpose: `${baseMeta?.purpose || '—'}（輪班值班的「${rotFail.name}」${rotFail.why}，換人）` },
                          durationMs: Date.now() - fetchStartedAt,
                      });
                  }
                  // 換過家的：原本是哪一格，這次由備援接手（換到誰寫在用途後面）
                  const source = apiSource && failover ? `${apiSource}（這次由備援接手）` : apiSource;
                  const status = response.status;
                  const ok = response.ok;
                  // clone 出來異步讀 usage，不阻塞調用方拿 response
                  let usageClone: Response | null = null;
                  try { usageClone = response.clone(); } catch { usageClone = null; }
                  if (usageClone) {
                      usageClone.text().then((t) => {
                          const durationMs = Date.now() - fetchStartedAt;
                          // 一定要等正文完整讀完再記成功；只拿到 200 響應頭、隨後 SSE 斷流
                          // 正是這次劇情故障的形態，不能拿它反過來當成功對照。
                          if (ok) recentSuccessfulFetches.set(requestComparisonKey, { timestamp: Date.now(), status });
                          let parsed: any = undefined;
                          try { parsed = JSON.parse(t); } catch { /* 流式/非 JSON：把原始文本交給 recordApiCall 的 SSE 兜底解析 */ }
                          updateApiRequestCaptureUsage({ captureId: apiRequestCaptureId, ok, response: parsed, responseText: parsed === undefined ? t : undefined });
                          recordApiCall({ requestId, url: recordUrl, body, status, ok, response: parsed, responseText: parsed === undefined ? t : undefined, meta, durationMs, apiSource: source });
                      }).catch(() => {
                          updateApiRequestCaptureUsage({ captureId: apiRequestCaptureId, ok });
                          recordApiCall({ requestId, url: recordUrl, body, status, ok, meta, durationMs: Date.now() - fetchStartedAt, apiSource: source });
                      });
                  } else {
                      // clone 失敗時，只有已經在上面完整拼裝過的升級流才能確認正文收完。
                      if (ok && streamUpgraded) recentSuccessfulFetches.set(requestComparisonKey, { timestamp: Date.now(), status });
                      updateApiRequestCaptureUsage({ captureId: apiRequestCaptureId, ok });
                      recordApiCall({ requestId, url: recordUrl, body, status, ok, meta, durationMs: Date.now() - fetchStartedAt, apiSource: source });
                  }
              }

              if (!response.ok) {
                  // Only log if it's likely an API call (contains chat/completions or models)
                  if (urlStr.includes('/chat/completions') || urlStr.includes('/models')) {
                      try {
                          const clone = response.clone();
                          const text = await clone.text();
                          // 把發出去的請求體摘要也記上 —— 排查"只有點單(帶工具)報錯"必須看到 model/參數/tools/消息結構
                          let reqSummary = '';
                          try {
                              const b = (sendArgs[1] as any)?.body;
                              if (typeof b === 'string') {
                                  const j = JSON.parse(b);
                                  const toolNames = Array.isArray(j.tools) ? j.tools.map((t: any) => t?.function?.name).filter(Boolean) : [];
                                  const roles = Array.isArray(j.messages) ? j.messages.map((m: any) => m.role + (m.tool_calls ? '(tool_calls)' : '')).join(',') : '';
                                  reqSummary = `\n--- Request ---\nmodel: ${j.model}\ntemperature: ${j.temperature} | top_p: ${j.top_p} | reasoning_effort: ${j.reasoning_effort} | thinking: ${j.thinking ? 'on' : 'off'}\ntools(${toolNames.length}): ${toolNames.join(', ')}\nmessages(${(j.messages || []).length}) roles: ${roles}`;
                              }
                          } catch { /* 解析不了就算了 */ }
                          setSystemLogs(prev => appendSystemLog(prev, {
                              id: `log-${Date.now()}`,
                              timestamp: Date.now(),
                              type: 'network',
                              source: 'API Request',
                              message: `HTTP ${response.status} Error`,
                              detail: `URL: ${urlStr}\nResponse: ${text.substring(0, 500)}${reqSummary}`
                          }));
                      } catch (e) {
                          setSystemLogs(prev => appendSystemLog(prev, {
                              id: `log-${Date.now()}`,
                              timestamp: Date.now(),
                              type: 'network',
                              source: 'API Request',
                              message: `HTTP ${response.status} (Unreadable Body)`,
                              detail: `URL: ${urlStr}`
                          }));
                      }
                  }
              }
              return response;
          } catch (err: any) {
              // Network Failure
              if (urlStr.includes('/chat/completions')) {
                  updateApiRequestCaptureUsage({ captureId: apiRequestCaptureId, ok: false });
                  recordApiCall({ requestId: (config as any)?.__sullyApiCallId, url: urlStr, body: (sendArgs[1] as any)?.body, ok: false, failure: String(err?.message || err || '連線失敗').slice(0, 300), meta: mergeApiCallMeta((config as any)?.__sullyMeta, ambientMetaAtStart), durationMs: Date.now() - fetchStartedAt, apiSource });
              }
              if (!isAnalyticsRequestUrl(urlStr)) {
                  // 光禿禿一句 "Failed to fetch" + 一個 URL 排查不了任何東西（社區裡這條卡過好幾個人）。
                  // 這裡把瀏覽器肯在 JS 側交出來的旁證一次性補齊：方法、耗時、在線狀態、是否跨域、
                  // Resource Timing 裡那條記錄，再給一句初判；隨後異步做一次 no-cors 連通性複檢，
                  // 結論回填到同一條日誌上——「網絡不通」和「網絡通但響應被 CORS 攔」要走的排查路
                  // 完全相反，不分開的話用戶只能瞎試。詳見 utils/networkFailureDiagnosis.ts。
                  const logId = `log-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
                  const requestMeta = mergeApiCallMeta((sendArgs[1] as any)?.__sullyMeta, ambientMetaAtStart);
                  const recentSuccess = recentSuccessfulFetches.get(requestComparisonKey);
                  const baseDetail = buildFetchFailureDetail({
                      url: urlStr,
                      method,
                      durationMs: Date.now() - fetchStartedAt,
                      error: err,
                      requestSummary: summarizeFetchRequestBody((sendArgs[1] as any)?.body),
                      requestPurpose: requestMeta?.purpose,
                      recentSuccessfulSameRequest: recentSuccess,
                  }, { startedAt: fetchStartedAtPerf });
                  // 請求還在飛時 App 被切到背景、iOS 把連線掐了（回來才以 Load failed 失敗）：
                  // 只記一筆、不跳紅膠囊，也不做連通性複檢（見 utils/pageBackground.ts）。
                  const backgrounded = isBackgroundInterruption({ error: err, startedAt: fetchStartedAt, lastHiddenAt: lastPageHiddenAt(), hiddenNow: isPageHiddenNow() });
                  setSystemLogs(prev => appendSystemLog(prev, {
                      id: logId,
                      timestamp: Date.now(),
                      type: 'network',
                      source: 'Network',
                      message: backgrounded ? `切到背景時中斷：${err.message || 'Fetch Failed'}` : (err.message || 'Fetch Failed'),
                      detail: backgrounded ? `${BACKGROUND_INTERRUPTION_NOTE}\n${baseDetail}` : baseDetail,
                      ...(backgrounded || isQuietFailure(sendArgs[1]) ? { read: true } : {}),
                  }));

                  // 複檢走 originalFetch，否則它自己失敗會再寫一條日誌滾雪球。
                  if (!backgrounded && shouldProbeReachability(classifyFetchFailure({ url: urlStr, error: err }))) {
                      void (async () => {
                          const verdict = await probeOriginReachability(urlStr, originalFetch);
                          const line = describeReachabilityProbe(verdict, parseTargetUrl(urlStr).host, method);
                          if (!line) return;
                          setSystemLogs(prev => prev.map(log => (
                              log.id === logId ? { ...log, detail: `${log.detail || ''}\n${line}` } : log
                          )));
                      })();
                  }
              }
              throw err;
          }
      };

      trackPageBackground();
      try {
          window.fetch = patchedFetch;
      } catch (e) {
          try {
              Object.defineProperty(window, 'fetch', {
                  value: patchedFetch,
                  writable: true,
                  configurable: true
              });
          } catch (e2) {
              console.warn("Failed to install network interceptor", e2);
          }
      }

      const originalConsoleError = console.error;
      console.error = (...args) => {
          const msg = args.map(a => (a instanceof Error ? a.message : String(a))).join(' ');
          // MediaPipe/TFLite 把這條成功初始化信息寫到了 stderr，瀏覽器因而走
          // console.error；改回 info，避免系統日誌把“CPU 加速創建成功”報成紅色錯誤。
          if (isBenignApplicationConsoleMessage(msg)) {
              console.info(...args);
              return;
          }
          originalConsoleError(...args);
          // detail 只有真拿到堆棧才用堆棧，否則回退完整 msg。
          // 舊寫法 `args.map(a => a instanceof Error ? a.stack : '').join('\n')`
          // 對「多個非 Error 參數」會產出 "\n"（truthy），把回退短路掉——
          // 日誌面板裡只剩被 100 字截斷的 message（排查 Embedding 400 這類
          // 長響應時，關鍵的服務商完整響應體全丟，detail 只有一個換行符）。
          const stacks = args
              .filter((a): a is Error => a instanceof Error)
              .map(a => a.stack || '')
              .filter(Boolean)
              .join('\n');
          if (msg.includes('Warning:')) return;
          setSystemLogs(prev => appendSystemLog(prev, {
              id: `log-${Date.now()}-${Math.random()}`,
              timestamp: Date.now(),
              type: 'error',
              source: 'Application',
              message: msg.substring(0, 100),
              detail: stacks || msg
          }));
      };
  }, []);

  // 紅膠囊的「標為已讀」：只收起提示，記錄留著；真要刪到設置 → 錯誤記錄
  const markLogsRead = () => setSystemLogs(prev => markAllSystemLogsRead(prev));
  const deleteAllLogs = () => setSystemLogs([]);
  useEffect(() => {
      const timer = window.setTimeout(() => saveSystemLogs(systemLogs), 800);
      return () => window.clearTimeout(timer);
  }, [systemLogs]);

  useEffect(() => {
    const loadSettings = async () => {
        // ... (existing load logic)
        const savedThemeStr = localStorage.getItem('os_theme');
        const savedApi = localStorage.getItem('os_api_config');
        const savedModels = localStorage.getItem('os_available_models');
        const savedPresets = localStorage.getItem('os_api_presets');
        
        let loadedTheme = { ...defaultTheme };
        if (savedThemeStr) {
             try {
                 const parsed = JSON.parse(savedThemeStr);
                 loadedTheme = { ...loadedTheme, ...parsed };
                 // 僅遷移舊系統默認值；用戶自定義過的壁紙、文字色和主題色全部保留。
                 const preserveNostalgia = shouldPreserveLegacyDefaultWallpaper(loadedTheme.wallpaper, loadedTheme.desktopVariant);
                 if ((!preserveNostalgia && isLegacyDefaultWallpaper(loadedTheme.wallpaper)) || (isPaperWallpaper(loadedTheme.wallpaper) && loadedTheme.wallpaper !== DEFAULT_WALLPAPER)) {
                     loadedTheme.wallpaper = DEFAULT_WALLPAPER;
                     loadedTheme = migrateLegacyDefaultPalette(loadedTheme);
                 }
                 // Strip the legacy Unsplash hard-coded wallpaper, keep user-imported http(s) URLs
                 if (
                     loadedTheme.wallpaper.includes('unsplash') ||
                     loadedTheme.wallpaper === ''
                 ) {
                     loadedTheme.wallpaper = DEFAULT_WALLPAPER;
                 }
                 // LS 裡絕不該有 data:（舊包）或 blob:（上會話臨時 objectURL，重啟即失效）壁紙——
                 // 真值在 assets 'wallpaper'，下面會解析覆蓋；這裡先回退默認避免閃一幀壞圖。
                 if (loadedTheme.wallpaper.startsWith('data:') || loadedTheme.wallpaper.startsWith('blob:')) {
                     loadedTheme.wallpaper = defaultTheme.wallpaper;
                 }
                 if (loadedTheme.lockWallpaper?.startsWith('data:') || loadedTheme.lockWallpaper?.startsWith('blob:')) {
                     loadedTheme.lockWallpaper = undefined;
                 }
                 // Deprecated legacy fields are forcibly stripped — they never render again.
                 loadedTheme.launcherWidgetImage = undefined;
                 // Reset font too if it's data URI
                 if (loadedTheme.customFont && loadedTheme.customFont.startsWith('data:')) {
                     loadedTheme.customFont = undefined;
                 }
                 const companionRepair = stripCompanionChatStyleResidue(loadedTheme);
                 if (companionRepair.repaired) {
                     loadedTheme = companionRepair.theme;
                     localStorage.setItem('os_theme', JSON.stringify(loadedTheme));
                 }
             } catch(e) { console.error('Theme load error', e); }
        }
        
        if (savedApi) {
            const normalizedApi = normalizeApiConfig({ ...defaultApiConfig, ...JSON.parse(savedApi) });
            setApiConfig(normalizedApi);
            localStorage.setItem('os_api_config', JSON.stringify(normalizedApi));
        }
        if (savedModels) {
            try { setAvailableModels(normalizeModelIds(JSON.parse(savedModels))); }
            catch (error) { console.warn('Model list load error', error); }
        }
        if (savedPresets) {
            const normalizedPresets = (JSON.parse(savedPresets) as ApiPreset[]).map(normalizeApiPreset);
            setApiPresets(normalizedPresets);
            localStorage.setItem('os_api_presets', JSON.stringify(normalizedPresets));
        }

        // 加載實時配置
        const savedRealtimeConfig = localStorage.getItem('os_realtime_config');
        if (savedRealtimeConfig) {
            try {
                const parsed = JSON.parse(savedRealtimeConfig);
                // 小紅書 serverUrl 獨立持久化，存量若指向已死的歷史 worker 域名則遷到當前實例
                if (parsed?.xhsMcpConfig?.serverUrl) {
                    parsed.xhsMcpConfig.serverUrl = rewriteStaleWorkerUrl(parsed.xhsMcpConfig.serverUrl);
                }
                setRealtimeConfig({ ...defaultRealtimeConfig, ...parsed });
            } catch (e) {
                console.error('Failed to load realtime config', e);
            }
        }

        try {
            const assets = await DB.getAllAssets();
            const assetMap: Record<string, string> = {};
            if (Array.isArray(assets)) {
                assets.forEach(a => assetMap[a.id] = a.data);

                if (assetMap['wallpaper']) {
                    // assets 'wallpaper' 現在存的是指針（blobref 令牌 / 舊 data: / http）。
                    // 解析成可渲染 url（令牌→objectURL；舊 data: 順手遷移成 Blob）。
                    const legacyAssetWallpaper = isLegacyDefaultWallpaper(assetMap['wallpaper']);
                    const preserveNostalgia = shouldPreserveLegacyDefaultWallpaper(assetMap['wallpaper'], loadedTheme.desktopVariant);
                    if ((legacyAssetWallpaper && !preserveNostalgia) || isPaperWallpaper(assetMap['wallpaper'])) {
                        loadedTheme.wallpaper = DEFAULT_WALLPAPER;
                        if (legacyAssetWallpaper) loadedTheme = migrateLegacyDefaultPalette(loadedTheme);
                        await DB.deleteAsset('wallpaper');
                    } else {
                        loadedTheme.wallpaper = await resolveWallpaperStoredValue(assetMap['wallpaper'], preserveNostalgia);
                    }
                }
                if (assetMap['lock_wallpaper']) {
                    loadedTheme.lockWallpaper = await resolveLockWallpaperStoredValue(assetMap['lock_wallpaper']);
                }

                // Deprecated legacy asset — purge silently so it can never be rendered again.
                if (assetMap['launcherWidgetImage']) {
                    void DB.deleteAsset('launcherWidgetImage');
                }

                // If asset exists, it overrides LS (which is empty or old)
                if (assetMap['custom_font_data']) {
                    loadedTheme.customFont = assetMap['custom_font_data'];
                }

                const DEPRECATED_WIDGET_SLOTS = new Set(['bl', 'br']);
                const loadedIcons: Record<string, string> = {};
                const loadedWidgets: Record<string, string> = {};
                for (const key of Object.keys(assetMap)) {
                    if (key.startsWith('icon_')) {
                        const appId = key.replace('icon_', '');
                        const previous = assetMap[key];
                        const stored = previous.startsWith('data:') ? await migrateDataUrlToRef(previous) : previous;
                        loadedIcons[appId] = stored;
                        if (stored !== previous) await DB.saveAsset(key, stored);
                    }
                    if (key.startsWith('widget_')) {
                        const slot = key.replace('widget_', '');
                        if (DEPRECATED_WIDGET_SLOTS.has(slot)) {
                            void DB.deleteAsset(key);
                            continue;
                        }
                        loadedWidgets[slot] = assetMap[key];
                    }
                }
                setCustomIcons(loadedIcons);
                initPwaIcon(loadedIcons); // 啟動時恢復自定義 PWA 圖標（見 utils/appIcon.ts）
                // Strip deprecated slots that may have been imported via beautification packs.
                if (loadedTheme.launcherWidgets) {
                    for (const slot of DEPRECATED_WIDGET_SLOTS) {
                        delete loadedTheme.launcherWidgets[slot];
                    }
                }
                if (Object.keys(loadedWidgets).length > 0) {
                    loadedTheme.launcherWidgets = { ...(loadedTheme.launcherWidgets || {}), ...loadedWidgets };
                }

                // Load appearance presets from assets
                const loadedPresets: AppearancePreset[] = [];
                Object.keys(assetMap).forEach(key => {
                    if (key.startsWith('appearance_preset_')) {
                        try {
                            const preset = JSON.parse(assetMap[key]);
                            loadedPresets.push(preset);
                        } catch {}
                    }
                });

                loadedPresets.sort((a, b) => b.createdAt - a.createdAt);
                setAppearancePresets(loadedPresets);

                // Restore desktop decoration images from IndexedDB
                if (loadedTheme.desktopDecorations && loadedTheme.desktopDecorations.length > 0) {
                    loadedTheme.desktopDecorations = loadedTheme.desktopDecorations.map(d => {
                        if (d.type === 'image' && (!d.content || d.content === '')) {
                            const restored = assetMap[`deco_${d.id}`];
                            return restored ? { ...d, content: restored } : d;
                        }
                        return d;
                    }).filter(d => d.content && d.content !== '');
                }
            }
        } catch (e) {
            console.error("Failed to load assets from DB", e);
        }

        setTheme(loadedTheme);
        // Apply font
        applyCustomFont(loadedTheme.customFont);
    };

    const initData = async () => {
      try {
        // 請求持久化存儲：標記後瀏覽器在磁盤壓力時不會優先驅逐我們的 IndexedDB，
        // 角色 / 聊天 / 資產這些大體積數據被默認隨手清掉的概率顯著降低。
        // 接口未授權會直接 reject —— 我們不在乎結果，吞掉異常。
        if (typeof navigator !== 'undefined' && navigator.storage && typeof navigator.storage.persist === 'function') {
            navigator.storage.persist().catch(() => {});
        }

        // localStorage 鏡像回填：部分瀏覽器/清理工具會只清 localStorage 而留下 IndexedDB，
        // 導致「主題回初始 / 盲盒收藏冊清空 / API 配置丟失」三連。必須在 loadSettings
        // 讀 localStorage 之前完成回填。見 utils/lsMirror.ts。
        const healedKeys = await initLocalStorageMirror().catch(() => [] as string[]);
        // 「做過了」的記號（utils/doneMarks.ts）：背景工作看清單之前要在
        await doneMarksReady();
        if (healedKeys.length > 0) {
            console.warn('[lsMirror] localStorage 疑似被清除，已從 IndexedDB 鏡像回填:', healedKeys);
            setTimeout(() => addToast(`檢測到本地設置曾被瀏覽器清除，已自動恢復 ${healedKeys.length} 項（主題 / API 等）`, 'info'), 2500);
        }

        // 清掉 Instant Push 留在本機的舊配置和緩存（含 Worker 令牌、API Key 副本），只跑一次。
        void cleanupInstantPushLegacyData();

        await loadSettings();

        // 老用戶庫存的鯊盤圖鏈接就地改寫成 jsDelivr（冪等、跑一次）。放在讀 characters 之前，
        // 讓下面 getAllCharacters 拿到的就是改好的數據。見 utils/sharkpanAssetMigration.ts。
        await migrateSharkpanAssets();

        // 用 allSettled 而非 all：早期 Promise.all 只要任意一個 store 讀取 reject，
        // 整批加載就全掛 → setCharacters / setWorldbooks 都不執行 → 角色和世界書"憑空消失"
        // （數據其實還在 IndexedDB 裡，只是沒讀進 state）→ Chat 渲染時 char 為 undefined 直接崩。
        // 改成各 store 獨立失敗，一個壞掉不連累其餘，最大限度保住用戶數據。
        const settle = async <T,>(p: Promise<T>, label: string, fallback: T): Promise<T> => {
            try {
                return await p;
            } catch (e) {
                console.error(`Data init: 讀取 ${label} 失敗，已降級`, e);
                return fallback;
            }
        };

        const [dbChars, dbThemes, dbUser, dbGroups, dbWorldbooks, dbNovels, dbSongs, dbCharGroups, dbNpcs] = await Promise.all([
            settle(DB.getAllCharacters().then(chars => { initializeFirstUseGuide(chars.length); return chars; }), 'characters', [] as CharacterProfile[]),
            settle(DB.getThemes(), 'themes', [] as ChatTheme[]),
            settle(DB.getUserProfile(), 'userProfile', null as UserProfile | null),
            settle(DB.getGroups(), 'groups', [] as GroupProfile[]),
            settle(DB.getAllWorldbooks(), 'worldbooks', [] as Worldbook[]),
            settle(DB.getAllNovels(), 'novels', [] as NovelBook[]),
            settle(DB.getAllSongs(), 'songs', [] as SongSheet[]),
            settle(DB.getCharacterGroups(), 'characterGroups', [] as CharacterGroup[]),
            settle(DB.getAllNPCs(), 'npcs', [] as NPCProfile[])
        ]);
        // 搬成配角的 NPC（關係線第 6 批）只留在表裡當備份，不再列出來
        setNpcs(pendingNpcs(dbNpcs));

        let finalChars = dbChars;

        if (!finalChars.some(c => c.id === sullyV2.id)) {
            await DB.saveCharacter(sullyV2);
            finalChars = [...finalChars, sullyV2];
        } else {
            // REPAIR LOGIC
            const existingSully = finalChars.find(c => c.id === sullyV2.id);
            if (existingSully) {
                 const currentSprites = existingSully.sprites || {};
                 const isCorrupted = !currentSprites['normal'] || !currentSprites['chibi'];
                 const needsWallUpdate = existingSully.roomConfig?.wallImage !== sullyV2.roomConfig?.wallImage;
                 const needsSkinSets = !existingSully.dateSkinSets || existingSully.dateSkinSets.length === 0;
                 // 默認頭像曾先後使用舊圖床和依賴部署根路徑的本地地址。
                 // 這些地址在備份恢復或 GitHub Pages 子路徑變化後會 404；統一遷移到資產倉庫。
                 // 用戶自己改過的頭像不在遷移名單內，保持不動。
                  const needsAvatarUpdate = shouldMigrateSullyAvatar(existingSully.avatar);
                  // 內置模型只補給還沒有視頻形象的 Sully。用戶自己導入的
                  // VRM / Live2D 始終優先，絕不在啟動修復時被覆蓋。
                  const needsBuiltinVideoAvatar = !existingSully.videoAvatar;
                  const needsBuiltinVideoAvatarUpgrade = isBuiltinSullyLive2D(existingSully.videoAvatar)
                      && existingSully.videoAvatar.builtinFramingVersion !== 2;
                  if (isCorrupted || !existingSully.roomConfig || needsWallUpdate || needsSkinSets || needsAvatarUpdate || needsBuiltinVideoAvatar || needsBuiltinVideoAvatarUpgrade) {
                     const restoredSprites = { ...sullyV2.sprites, ...currentSprites };

                     if (!restoredSprites['normal']) restoredSprites['normal'] = sullyV2.sprites!['normal'];
                     if (!restoredSprites['happy']) restoredSprites['happy'] = sullyV2.sprites!['happy'];
                     if (!restoredSprites['sad']) restoredSprites['sad'] = sullyV2.sprites!['sad'];
                     if (!restoredSprites['angry']) restoredSprites['angry'] = sullyV2.sprites!['angry'];
                     if (!restoredSprites['shy']) restoredSprites['shy'] = sullyV2.sprites!['shy'];
                     if (!restoredSprites['chibi']) restoredSprites['chibi'] = sullyV2.sprites!['chibi'];

                     const updatedRoomConfig = existingSully.roomConfig ? {
                         ...existingSully.roomConfig,
                         wallImage: (existingSully.roomConfig.wallImage?.includes('radial-gradient') || !existingSully.roomConfig.wallImage)
                                    ? sullyV2.roomConfig?.wallImage
                                    : existingSully.roomConfig.wallImage
                     } : sullyV2.roomConfig;

                     // Merge preset skin sets: add any preset skins not already present
                     const existingSkins = existingSully.dateSkinSets || [];
                     const presetSkins = sullyV2.dateSkinSets || [];
                     const mergedSkins = [...existingSkins];
                     for (const ps of presetSkins) {
                         if (!mergedSkins.some(s => s.id === ps.id)) {
                             mergedSkins.push(ps);
                         }
                     }

                     const updatedSully = {
                         ...existingSully,
                          avatar: needsAvatarUpdate ? sullyV2.avatar : existingSully.avatar,
                          videoAvatar: existingSully.videoAvatar?.format === 'live2d'
                              ? upgradeBuiltinSullyLive2DDefaults(existingSully.videoAvatar)
                              : existingSully.videoAvatar || sullyV2.videoAvatar,
                          sprites: restoredSprites,
                         roomConfig: updatedRoomConfig,
                         dateSkinSets: mergedSkins
                     };
                     
                     await DB.saveCharacter(updatedSully);
                     finalChars = finalChars.map(c => c.id === sullyV2.id ? updatedSully : c);
                 }
            }
        }

        let resetAutoContextCount = 0;
        let migratedContextCount = 0;
        const legacyLanguageKeys: string[] = [];
        // 關係線：舊角色補上主線（認識的身份），見 utils/chatLine.ts
        const lineProfileBase = dbUser || ({} as UserProfile);
        finalChars = finalChars.map(c => {
          const normalized = normalizeCharacterDefaults(normalizeCharacterImpression(c));
          const migration = migrateCharacterContextRange(normalized);
          if (migration.migrated) migratedContextCount++;
          if (migration.resetAutoContext) resetAutoContextCount++;
          const withLinesRaw = withLineFields(lineProfileBase, migration.character, { resync: !isPersonaLinesEnabled() });
          if (withLinesRaw !== migration.character) migratedContextCount++;
          // 心聲／好感度的預設模板：新舊角色都放一次，接在原有的後面（utils/customMeterStarters.ts）
          const withLines = withMeterStarters(withLinesRaw);
          if (withLines !== withLinesRaw) migratedContextCount++;
          // 聊天語言：舊版存在這台裝置的「消息翻譯」搬上角色卡（utils/chatLanguage.ts）
          const legacyKeys = legacyChatLanguageKeys(withLines.id).filter(k => localStorage.getItem(k) !== null);
          if (!legacyKeys.length) return withLines;
          legacyLanguageKeys.push(...legacyKeys);
          const legacyLang = withLines.chatLanguage ? undefined : legacyChatLanguage(withLines.id, k => localStorage.getItem(k));
          if (!legacyLang) return withLines;
          migratedContextCount++;
          return { ...withLines, chatLanguage: legacyLang };
        });
        if (migratedContextCount > 0) {
          await Promise.all(finalChars.map(c => DB.saveCharacter(c)));
        }
        // 存進角色卡之後才清舊鍵（存失敗下次還能再搬）
        for (const k of legacyLanguageKeys) { try { localStorage.removeItem(k); } catch { /* ignore */ } }
        if (resetAutoContextCount > 0) {
          setTimeout(() => addToast(
            `上下文範圍已升級：${resetAutoContextCount} 個全自動記憶角色已恢復為自適應模式。需要讀取更多舊原文時，可在聊天設置中手動調整。`,
            'info',
          ), 1200);
        }

        if (finalChars.length > 0) {
          setCharacters(finalChars);
          const lastActiveId = localStorage.getItem('os_last_active_char_id');
          if (lastActiveId && finalChars.find(c => c.id === lastActiveId)) {
            setActiveCharacterId(lastActiveId);
          } else if (finalChars.find(c => c.id === sullyV2.id)) {
            setActiveCharacterId(sullyV2.id);
          } else {
            setActiveCharacterId(finalChars[0].id);
          }
        } else {
          await DB.saveCharacter(initialCharacter);
          setCharacters([initialCharacter]);
          setActiveCharacterId(initialCharacter.id);
        }

        setGroups(dbGroups);
        setCharacterGroups(dbCharGroups);
        setWorldbooks(dbWorldbooks);
        setNovels(dbNovels);
        setSongs(dbSongs);
        setCustomThemes(dbThemes);
        if (dbUser) setUserProfileBase(dbUser);

        // amsg2 髒標記兜底補傳：上次會話打了髒、但請求還沒落地（在飛或躺在退避重排裡）
        // 就被殺進程的角色，按 localStorage 底帳用剛從 DB 讀回的數據重建快照傳一次。
        // realtimeConfig / apiConfig 的 state 此刻可能都還沒就位，直接讀各自的持久化來源。
        try {
          const savedRealtime = localStorage.getItem('os_realtime_config');
          const savedApiRaw = localStorage.getItem('os_api_config');
          resumePendingAmsgStateSync({
            characters: finalChars,
            userProfile: applyActivePersona(dbUser ?? defaultUserProfile),
            userProfileBase: dbUser ?? defaultUserProfile,
            groups: dbGroups,
            realtimeConfig: savedRealtime
              ? { ...defaultRealtimeConfig, ...JSON.parse(savedRealtime) }
              : defaultRealtimeConfig,
            // 上次沒傳成功的 LLM 憑據行按這份重算補傳；沒有就跳過那一項。
            apiConfig: savedApiRaw ? JSON.parse(savedApiRaw) : undefined,
          });
          // 角色身份段換了寫法（別名／身份／簡介，plans/character-identity-fields.md 3.4）：雲端烤著的是舊字面，
          // 每台裝置重傳一次。沒開主動消息的角色在 markAmsgStateDirty 的門裡自己會被篩掉。
          if (!localStorage.getItem(AMSG_IDENTITY_LABELS_RESYNC_LS_KEY)) {
            localStorage.setItem(AMSG_IDENTITY_LABELS_RESYNC_LS_KEY, String(Date.now()));
            markAmsgStateDirtyForAll({
              characters: finalChars,
              userProfileBase: dbUser ?? defaultUserProfile,
              groups: dbGroups,
              realtimeConfig: savedRealtime ? { ...defaultRealtimeConfig, ...JSON.parse(savedRealtime) } : defaultRealtimeConfig,
            });
          }
          // 時區順序倒過來：世界設了時區、自己也開著而且不一樣的角色，雲端烤著的是世界的那個（fire_pack 的 tzId、
          // 循環任務行上凍著的時區）。每台裝置照新的順序重傳一次。
          if (!localStorage.getItem(AMSG_TZ_PRECEDENCE_RESYNC_LS_KEY)) {
            localStorage.setItem(AMSG_TZ_PRECEDENCE_RESYNC_LS_KEY, String(Date.now()));
            // 下面算時區要讀世界登記表，這時候登記的 effect 還沒跑
            setWorldRegistry(dbCharGroups);
            const realtimeNow = savedRealtime ? { ...defaultRealtimeConfig, ...JSON.parse(savedRealtime) } : defaultRealtimeConfig;
            for (const member of charsWithOwnTzUnderWorldTz(finalChars, dbCharGroups)) {
              for (const view of cloudLineViewsOf(member)) {
                markAmsgStateDirty({
                  char: view,
                  userProfile: resolveUserProfileForChar(dbUser ?? defaultUserProfile, view),
                  groups: dbGroups, realtimeConfig: realtimeNow,
                });
                ActiveMsgClient.refreshCharPendingTaskRow(view, { timeZone: true, contactName: false }).catch((error) => {
                  console.warn('[amsg2] 時區順序調整後刷新遠端任務行失敗', member.id, error);
                });
              }
            }
          }
        } catch (err) {
          console.warn('[AmsgStateSync] 啟動補傳失敗（不影響啟動）', err);
        }

      } catch (err) {
        console.error('Data init failed:', err);
      } finally {
        setIsDataLoaded(true);

        // 檢測：遠程向量存儲已配置但遠程可能缺數據（導入備份後）
        try {
            const rvConfig = JSON.parse(localStorage.getItem('os_remote_vector_config') || '{}');
            if (rvConfig.enabled && rvConfig.initialized && rvConfig.supabaseUrl) {
                const { getVectorCount, remoteVectorNotice } = await import('../utils/memoryPalace/supabaseVector');
                const remoteCount = await getVectorCount(rvConfig);
                // 本地向量數量
                const localDb = await import('../utils/db').then(m => m.openDB());
                const localCount = await new Promise<number>((res) => {
                    const tx = localDb.transaction('memory_vectors', 'readonly');
                    const req = tx.objectStore('memory_vectors').count();
                    req.onsuccess = () => res(req.result);
                    req.onerror = () => res(0);
                });
                const notice = remoteVectorNotice({
                    url: rvConfig.supabaseUrl, key: rvConfig.supabaseAnonKey || '', localCount, remoteCount,
                    remindedAt: Number(localStorage.getItem('os_remote_vector_key_reminded')) || 0,
                });
                if (notice) {
                    setTimeout(() => {
                        addToast(notice.text, 'info');
                        if (notice.aboutKey) localStorage.setItem('os_remote_vector_key_reminded', String(Date.now()));
                    }, 3000);
                }
            }
        } catch { /* 靜默 */ }
      }
    };

    initData();
  }, []);

  // --- NEW: Apply Theme CSS Variables ---
  useEffect(() => {
      const root = document.documentElement;
      // Default fallback values match index.html
      const h = theme.hue ?? 245;
      const s = theme.saturation ?? 25;
      const l = theme.lightness ?? 65;
      
      root.style.setProperty('--primary-hue', String(h));
      root.style.setProperty('--primary-sat', `${s}%`);
      root.style.setProperty('--primary-lightness', `${l}%`);

      // 聊天表情包尺寸（外觀 → 表情包大小，三擋）：小 96 / 中 128 / 大 160（舊版尺寸）。
      // 私聊 MessageItem 與群聊的表情 img 都用 var(--sully-emoji-size, 96px) 消費。
      const emojiSize = theme.chatEmojiSize === 'large' ? '160px' : theme.chatEmojiSize === 'medium' ? '128px' : '96px';
      root.style.setProperty('--sully-emoji-size', emojiSize);

      // 桌面皮膚：寫到 <html data-skin>，供全局 CSS（index.html）與組件讀取。
      root.dataset.skin = theme.skin || 'default';
  }, [theme]);

  // --- Update: Handle Scheduled Messages with Unread Flags & Web Notifications ---
  // Refs to avoid stale closures in the scheduled message interval
  const activeAppRef = useRef(activeApp);
  const activeCharIdScheduleRef = useRef(activeCharacterId);
  // 通知點開某條關係線時要先切身份（openHandler 在 effect 裡，拿 ref 避開閉包）
  const setActivePersonaIdRef = useRef<(id: string | undefined) => Promise<void>>(async () => {});
  activeAppRef.current = activeApp;
  activeCharIdScheduleRef.current = activeCharacterId;

  // 當前聊天視圖快照 → 模塊級 slot（utils/chatGenEvents）。根級 ChatBroadcast 掛在
  // OSProvider 之外拿不到這兩個 state，靠快照判斷"用戶正看著的會話不彈全局橫幅"。
  useEffect(() => {
      setChatViewSnapshot(activeApp === AppID.Chat, activeCharacterId ?? null);
  }, [activeApp, activeCharacterId]);
  // 通話狀態（含掛起到後台的通話）——主動消息流程讀它來判斷"是否正在通話"
  const suspendedCallRef = useRef(suspendedCall);
  suspendedCallRef.current = suspendedCall;

  useEffect(() => {
      if (!isDataLoaded || characters.length === 0) return;
      let cancelled = false;
      const checkAllSchedules = async () => {
          // 備份進行中先不送：到點的排程訊息下一輪（5 秒後）再送，備份期間資料表不動
          if (isBackupRunning()) return;
          if (cancelled) return;
          let hasNewMessage = false;
          const unreadUpdates: Record<string, number> = {};

          for (const char of characters) {
              try {
                  // 用戶正在 DateApp 裡和這個角色見面 —— 角色之前排好的定時消息
                  // ([schedule_message] 指令) 這輪先壓著不投遞（不刪不讀），
                  // 等用戶離開見面界面後，下一輪 5s 檢查會自然送達。
                  if (activeAppRef.current === AppID.Date && activeCharIdScheduleRef.current === char.id) continue;
                  // 通話中（含掛起）同理：定時消息這輪先壓著，離開通話後下一輪再送達。
                  if ((activeAppRef.current === AppID.Call && activeCharIdScheduleRef.current === char.id)
                      || suspendedCallRef.current?.charId === char.id) continue;
                  const dueMessages = await DB.getDueScheduledMessages(char.id);
                  if (cancelled) return;
                  // 線下故事進行中關了線上功能、或配角下戲（utils/dateOffline.ts）：到點的定時消息直接丟，不留到完結才一口氣冒出來
                  if (dueMessages.length > 0 && isOnlinePaused(char)) {
                      for (const msg of dueMessages) await DB.deleteScheduledMessage(msg.id);
                      continue;
                  }
                  if (dueMessages.length > 0) {
                      // 關係線：在哪條線上排的就送回哪條線（沒標＝主線）；未讀按線記
                      const dueByLine = new Map<string, number>();
                      for (const msg of dueMessages) {
                          await DB.saveMessage({
                               charId: msg.charId,
                               ...(msg.personaKey ? { personaKey: msg.personaKey } : {}),
                               role: 'assistant',
                               type: 'text',
                               content: msg.content
                          });
                          await DB.deleteScheduledMessage(msg.id);
                          const key = lineKey(lineFor(char, msg.personaKey));
                          dueByLine.set(key, (dueByLine.get(key) || 0) + 1);
                      }
                      if (cancelled) return;
                      hasNewMessage = true;
                      // Use refs for latest state (avoids stale closure & unnecessary deps)
                      const openLineKey = activeAppRef.current === AppID.Chat && activeCharIdScheduleRef.current === char.id
                          ? lineKey(activeLineForRef.current(char))
                          : null;
                      const unseen = [...dueByLine.entries()].filter(([key]) => key !== openLineKey);
                      const isChattingWithThisChar = unseen.length === 0;

                      // If not chatting specifically with this char (on that line) right now, mark as unread
                      if (!isChattingWithThisChar) {
                          addToast(`${char.name} 發來了一條消息`, 'success');
                          for (const [key, count] of unseen) unreadUpdates[key] = count;

                          // Web Notification
                          if (!Capacitor.isNativePlatform() && window.Notification && Notification.permission === 'granted') {
                              try {
                                  // 通知不是 DOM，icon 只認能直接加載的地址：頭像字段可能是 blobref
                                  // 令牌，原樣塞進去就是沒圖標。先解析（非令牌原樣返回），解析不出
                                  // 來（圖已丟）時退回應用默認圖標。
                                  const icon = (await resolveRefToDataUrl(char.avatar || '')) || './icons/icon-192.png';
                                  const notif = new Notification(char.name, {
                                      body: dueMessages[0].content,
                                      icon,
                                      silent: false
                                  });
                                  notif.onclick = () => {
                                      window.focus();
                                      setActiveApp(AppID.Chat);
                                      setActiveCharacterId(char.id);
                                  };
                              } catch (e) { /* notification failed */ }
                          }
                      }
                  }
              } catch (e) { /* schedule check failed */ }
          }
          if (hasNewMessage && !cancelled) {
              setLastMsgTimestamp(Date.now());
              // Use functional updater to avoid depending on unreadMessages in the effect deps
              setUnreadMessages(prev => {
                  const next = { ...prev };
                  for (const [charId, count] of Object.entries(unreadUpdates)) {
                      next[charId] = (next[charId] || 0) + count;
                  }
                  return next;
              });
          }
      };
      schedulerRef.current = setInterval(checkAllSchedules, 5000);
      checkAllSchedules();
      return () => { cancelled = true; if (schedulerRef.current) clearInterval(schedulerRef.current); };
  }, [isDataLoaded, characters]);

  const clearUnread = useCallback((charId: string) => {
      setUnreadMessages(prev => {
          if (!prev[charId]) return prev; // no change needed — avoid unnecessary re-render
          const next = { ...prev };
          delete next[charId];
          return next;
      });
  }, []);

  // Listen for proactive messages to show unread red dot
  useEffect(() => {
      let awayProactiveCount = 0;

      const handler = (e: Event) => {
          const { charId, charName, body } = (e as CustomEvent).detail as { charId: string; charName: string; body?: string };
          // Only mark unread if user is NOT currently viewing this character's chat
          // Always bump timestamp so Chat reloads messages if currently open
          setLastMsgTimestamp(Date.now());

          const isChattingWithThisChar = activeAppRef.current === AppID.Chat && activeCharIdScheduleRef.current === charId;
          if (!isChattingWithThisChar) {
              const isVisible = document.visibilityState === 'visible';
              if (isVisible) {
                  addToast(`${charName} 主動發來了消息`, 'success');
              } else {
                  awayProactiveCount += 1;
              }
              setUnreadMessages(prev => ({ ...prev, [charId]: (prev[charId] || 0) + 1 }));
              const preview = (body || `${charName} sent a proactive message`).replace(/\s+/g, ' ').trim() || `${charName} sent a proactive message`;
              void sendProactiveNativeNotification(charId, charName, preview);

              // Web Notification —— 走 Service Worker 的 showNotification（和"測試推送"
              // 同一條鏈路）。頁面級 `new Notification(...)` 在標籤後台 / PWA / 移動端會
              // 靜默失敗，必須走 SW registration 才穩定。
              if (!Capacitor.isNativePlatform() && 'serviceWorker' in navigator && window.Notification && Notification.permission === 'granted') {
                  const char = characters.find(c => c.id === charId);
                  navigator.serviceWorker.ready.then(async reg => {
                      // 同上：令牌是個非空字符串，`char?.avatar || 默認圖標` 這種寫法會讓默認
                      // 圖標那條兜底永遠輪不到，結果一個圖標都沒有還不報錯。所以先解析成能
                      // 加載的地址，拿到空串才用默認圖標。
                      const icon = (await resolveRefToDataUrl(char?.avatar || '')) || './icons/icon-192.png';
                      reg.showNotification(charName, {
                          body: preview,
                          icon,
                          badge: './icons/icon-192.png',
                          tag: `proactive-${charId}`,
                          data: { charId, kind: 'proactive-1.0' },
                      }).catch(() => { /* notification failed */ });
                  }).catch(() => { /* SW not ready */ });
              }
          }
      };

      const onVisible = () => {
          if (document.visibilityState !== 'visible') return;
          if (awayProactiveCount > 0) {
              addToast(`你離開期間收到 ${awayProactiveCount} 條消息`, 'success');
              awayProactiveCount = 0;
          }
      };

      window.addEventListener('proactive-message-sent', handler);
      document.addEventListener('visibilitychange', onVisible);
      return () => {
          window.removeEventListener('proactive-message-sent', handler);
          document.removeEventListener('visibilitychange', onVisible);
      };
  }, [characters, sendProactiveNativeNotification]);

  // ─── Global Proactive Message Handler ───
  // Registered at OS level so it works even when Chat is not open.
  useEffect(() => {
      let awayActiveMsgCount = 0;

      const handler = (e: Event) => {
          const { charId: rawCharId, charName, body, personaKey: detailPersonaKey } = (e as CustomEvent).detail as { charId: string; charName: string; body?: string; personaKey?: string };
          setLastMsgTimestamp(Date.now());
          // 主動消息 2.0 帶回來的是雲端 id：非主線長 c1~line~pB（utils/amsgCloudLine.ts），拆回線
          const fromCloud = cloudLine(rawCharId);
          const charId = fromCloud.charId;
          const personaKey = detailPersonaKey || fromCloud.personaKey;

          // 關係線：未讀記在那條線上（主線的鍵就是 charId）；正看著同一個角色、但在別條線上，也算沒看到
          const target = charactersRef.current.find(c => c.id === charId);
          const unreadKey = target ? lineKey(lineFor(target, personaKey)) : charId;
          const isChattingWithThisChar = activeAppRef.current === AppID.Chat && activeCharIdScheduleRef.current === charId
              && (!target || lineKey(activeLineForRef.current(target)) === unreadKey);
          if (!isChattingWithThisChar) {
              const isVisible = document.visibilityState === 'visible';
              if (isVisible) {
                  addToast(`${charName} 給你發了消息`, 'success');
              } else {
                  awayActiveMsgCount += 1;
              }
              setUnreadMessages(prev => ({ ...prev, [unreadKey]: (prev[unreadKey] || 0) + 1 }));
              const preview = (body || `${charName} sent an active message`).replace(/\s+/g, ' ').trim() || `${charName} sent an active message`;
              void sendProactiveNativeNotification(charId, charName, preview);
              // SW push handler 已經 fire 過系統通知（不在前台時露出真實內容、在前台時
              // silent + close 靜默），這裡不再補一次，避免重複彈窗。
          }
      };

      const openHandler = (e: Event) => {
          const { charId: rawCharId } = (e as CustomEvent).detail as { charId?: string };
          if (!rawCharId) return;
          // 點開的是某條關係線（雲端 id 帶著那張卡）：先切到那張卡，聊天頁才會開在那條線上
          const line = cloudLine(rawCharId);
          if (line.personaKey) {
              void setActivePersonaIdRef.current(line.personaKey === REAL_IDENTITY_PERSONA_ID ? undefined : line.personaKey);
          }
          setActiveApp(AppID.Chat);
          setActiveCharacterId(line.charId);
      };

      const onVisible = () => {
          if (document.visibilityState !== 'visible') return;
          if (awayActiveMsgCount > 0) {
              addToast(`你離開期間收到 ${awayActiveMsgCount} 條新消息`, 'success');
              awayActiveMsgCount = 0;
          }
      };

      // Phase 1: per-chunk UI refresh side-channel. push 路徑下的 applyAssistantPostProcessing
      // 會逐條 saveMessage + fire 'active-msg-progress'; 這裡只推 lastMsgTimestamp 讓
      // Chat.tsx 的 useEffect 重新 reloadMessages, 不彈 toast / 不增加未讀
      // (那些只在 'active-msg-received' 觸發一次)。
      const progressHandler = () => {
          setLastMsgTimestamp(Date.now());
      };

      // 情緒 buff 落地後同步進內存 characters —— 必須是 App 級、不限當前打開的角色:
      // 雲端情緒評估的結果推回來時用戶常不在該角色聊天頁 (在別的角色 /
      // 列表 / 後台 / 還沒點進去). 之前只有 Chat.tsx 裡那個 `charId === activeCharacterId`
      // 守衛的 handler 同步內存, 不匹配就直接 return —— buff 只落了 DB, 內存沒更新; 而
      // OSContext 只在啟動時 getAllCharacters, 切回該角色也不重讀 DB, 於是 buff "回不到前端".
      // 更糟: 之後任一 updateCharacter 會拿舊內存合併寫回 DB, 把後台剛生成的 buff 抹掉.
      // 這裡無條件按事件 charId 更新內存 (DB 已由 applyEmotionEvalRaw 寫好), 順帶堵住反向覆蓋.
      const buffSyncHandler = (e: Event) => {
          const detail = (e as CustomEvent).detail as { charId?: string; buffs?: unknown; buffInjection?: unknown; buffInjectionAt?: unknown; buffInjectionFrom?: unknown };
          const charId = detail?.charId;
          if (!charId) return;
          // 內存同步 + 雲端快照打髒合成一步。打髒放這裡的理由:
          //   1. 主鏈路回合收尾那次打髒跑在情緒評估落庫之前, 不補這一下雲端那份情緒恆慢一拍;
          //   2. 情緒廣播源不止一個 (本地評估 / 記憶潛水 / 雲端回寫), 全匯到這個事件,
          //      堵這一個點就夠, 不用去改每個上游。
          // 快照要的是合併後的角色, 所以跟 updateCharacter 一樣在 updater 裡取; 全局狀態讀 ref
          // 而不是閉包變量——本 effect 只在 sendProactiveNativeNotification 變化時重建, 閉包裡
          // 的 userProfile / groups / realtimeConfig 會一直停在首幀。
          const syncBuffIntoMemory = (
              nextBuffs: CharacterProfile['activeBuffs'],
              nextInjection: string | undefined,
              nextInjectionAt?: number,
              /** 總結是跟哪幾張卡聊完寫的（utils/emotionLine.ts）；沒帶這個欄位就照記憶體裡原本的 */
              nextFrom?: { value: CharacterProfile['buffInjectionFrom'] },
          ) => {
              setCharacters(prev => prev.map(c => {
                  if (c.id !== charId) return c;
                  // buffInjectionAt 也要跟上：記憶體裡少了它，下一次 updateCharacter 存回去就把「總結寫於多久前」弄丟了
                  const next = normalizeCharacterImpression({
                      ...c, activeBuffs: nextBuffs, buffInjection: nextInjection, buffInjectionAt: nextInjectionAt ?? c.buffInjectionAt,
                      buffInjectionFrom: nextFrom ? nextFrom.value : c.buffInjectionFrom,
                  });
                  markAmsgStateDirty({
                      char: next,
                      userProfile: userForChar(next),
                      groups: groupsRef.current,
                      realtimeConfig: realtimeConfigRef.current,
                  });
                  return next;
              }));
          };
          if (Array.isArray(detail.buffs)) {
              syncBuffIntoMemory(
                  detail.buffs as CharacterProfile['activeBuffs'],
                  typeof detail.buffInjection === 'string' ? detail.buffInjection : '',
                  typeof detail.buffInjectionAt === 'number' ? detail.buffInjectionAt : undefined,
                  'buffInjectionFrom' in detail
                      ? { value: (detail.buffInjectionFrom && typeof detail.buffInjectionFrom === 'object' ? detail.buffInjectionFrom as CharacterProfile['buffInjectionFrom'] : undefined) }
                      : undefined,
              );
              return;
          }
          // 無 buffs 的純刷新信號 (runPushTailPipeline 等): 從 DB 兜底重讀該角色 buff.
          DB.getAllCharacters().then(all => {
              const updated = all.find(c => c.id === charId);
              if (!updated) return;
              syncBuffIntoMemory(updated.activeBuffs, updated.buffInjection, updated.buffInjectionAt, { value: updated.buffInjectionFrom });
          }).catch(() => {});
      };

      // 本地 fetch 聊天回覆的全局回落：triggerAI 的異步閉包在 Chat 卸載後繼續跑完
      // 並落庫，但它捕獲的 setMessages 指向已卸載的實例。這裡是它跟當前 UI 的唯一橋：
      //   - replyArrived（後處理管線全部落庫後）→ bump lastMsgTimestamp 讓當前掛載的
      //     Chat 重新 reloadMessages；用戶不在該會話時補未讀 + toast——與推送收件
      //     的 'active-msg-received' 行為對齊。
      //   - replyEnd（finally，含失敗路徑）→ 只 bump 時間戳，把 catch 裡落庫的
      //     錯誤系統消息也刷出來。
      const chatReplyArrivedHandler = (e: Event) => {
          const { charId, charName, personaKey } = ((e as CustomEvent).detail || {}) as { charId?: string; charName?: string; personaKey?: string };
          if (!charId) return;
          setLastMsgTimestamp(Date.now());
          // 關係線：未讀記在回覆的那條線上；正看著同一個角色、但在別條線上，也算沒看到
          const target = charactersRef.current.find(c => c.id === charId);
          const unreadKey = target ? lineKey(lineFor(target, personaKey)) : charId;
          const isChattingWithThisChar = activeAppRef.current === AppID.Chat && activeCharIdScheduleRef.current === charId
              && (!target || lineKey(activeLineForRef.current(target)) === unreadKey);
          if (!isChattingWithThisChar) {
              setUnreadMessages(prev => ({ ...prev, [unreadKey]: (prev[unreadKey] || 0) + 1 }));
              if (document.visibilityState === 'visible') {
                  addToast(`${charName || '角色'} 回覆了消息`, 'success');
              }
          }
      };
      const chatReplyEndHandler = () => {
          setLastMsgTimestamp(Date.now());
      };

      // 情緒評估失敗 → toast 告知（每角色 60s 冷卻防刷屏）。評估失敗過去只寫 console，
      // 用戶側表現是「情緒徽章閃一下就滅、情緒永不更新、沒有任何報錯」（真實反饋），
      // 完全沒法自查。事件來源：evaluateEmotionBackground（本地請求失敗/空響應）、
      // applyEmotionEvalRaw（解析全滅/落庫失敗）、activeMsgRuntime（worker 推回空結果）。
      const emotionFailToastAt: Record<string, number> = {};
      const emotionFailHandler = (e: Event) => {
          const { charId, charName, reason } = ((e as CustomEvent).detail || {}) as { charId?: string; charName?: string; reason?: string };
          if (!charId) return;
          const now = Date.now();
          if (now - (emotionFailToastAt[charId] || 0) < 60_000) return;
          emotionFailToastAt[charId] = now;
          addToast(`${charName || '角色'}的情緒評估失敗：${reason || '未知原因'}（不影響聊天回覆）`, 'error');
      };

      // 主動消息處理失敗很少發生，但如果靜默吞掉，用戶只會以為角色沒有理人。
      // 同一角色 60 秒內只提示一次，避免多條重試同時刷屏。
      const inboxFailToastAt: Record<string, number> = {};
      const inboxFailHandler = (e: Event) => {
          const { charId, charName, kind, note } = ((e as CustomEvent).detail || {}) as
              { charId?: string; charName?: string; kind?: 'retrying' | 'degraded' | 'swallowed' | 'schedule-missed'; note?: string };
          if (!charId) return;
          const now = Date.now();
          if (now - (inboxFailToastAt[charId] || 0) < 60_000) return;
          inboxFailToastAt[charId] = now;
          const who = charName || '角色';
          // note 是發起方按具體原因寫好的那句話（同一個 kind 底下可能有好幾種情況），
          // 有就用它，沒有才回落到按 kind 分的通用文案。
          const text = note
              ? `${who}：${note}`
              : kind === 'degraded'
                  ? `${who}有一條消息沒能正常處理，已按原文顯示（表情、卡片這些可能不完整）`
                  : kind === 'swallowed'
                      ? `${who}有一條定時消息被跳過了：本地存儲異常，判不出發出來會不會打斷你們當前的對話`
                      : kind === 'schedule-missed'
                          ? `${who}想改今天的日程但沒能改上，日程表還是原來的安排`
                          : `${who}有一條消息暫時沒能顯示，稍後會自動重試`;
          addToast(text, 'error');
      };

      // 上線補收時發現有消息超出了兩天的補收窗口，只銷帳沒能上屏。
      // 這條路是開 App 就自動跑的，銷完帳本就乾淨了——用戶之後去點「找回沒收到的消息」
      // 只會看到「帳本上沒有漏收的消息，這條鏈路是通的」，明明剛丟了東西。這一句是
      // 那件事唯一說得出口的地方，所以按 error 彈、也不做節流。
      const backfillStaleHandler = (e: Event) => {
          const { count } = ((e as CustomEvent).detail || {}) as { count?: number };
          if (!count) return;
          addToast(`有 ${count} 條消息超過兩天沒能收到，已經拿不回來了`, 'error');
      };

      // 記憶宮殿水位線觸發的全局提示：聊天/見面/通話共用同一條消息流，
      // pipeline 真正開始整理時會廣播此事件——無論用戶此刻在哪個 App，
      // 都統一彈「xx正在整理記憶」。
      const palaceProcessingHandler = (e: Event) => {
          const { charName, count } = ((e as CustomEvent).detail || {}) as { charName?: string; count?: number };
          addToast(`${charName || '角色'}正在整理記憶${count ? `（${count} 條對話）` : ''}…`, 'info');
      };

      window.addEventListener('active-msg-received', handler);
      window.addEventListener('active-msg-process-failed', inboxFailHandler);
      window.addEventListener('active-msg-backfill-stale', backfillStaleHandler);
      window.addEventListener('active-msg-progress', progressHandler);
      window.addEventListener('active-msg-open', openHandler);
      window.addEventListener('emotion-updated', buffSyncHandler);
      window.addEventListener(CHAT_GEN_EVENTS.replyArrived, chatReplyArrivedHandler);
      window.addEventListener(CHAT_GEN_EVENTS.replyEnd, chatReplyEndHandler);
      window.addEventListener(CHAT_GEN_EVENTS.emotionFailed, emotionFailHandler);
      window.addEventListener('memory-palace-processing', palaceProcessingHandler);
      document.addEventListener('visibilitychange', onVisible);
      return () => {
          window.removeEventListener('active-msg-received', handler);
          window.removeEventListener('active-msg-process-failed', inboxFailHandler);
          window.removeEventListener('active-msg-backfill-stale', backfillStaleHandler);
          window.removeEventListener('active-msg-progress', progressHandler);
          window.removeEventListener('active-msg-open', openHandler);
          window.removeEventListener('emotion-updated', buffSyncHandler);
          window.removeEventListener(CHAT_GEN_EVENTS.replyArrived, chatReplyArrivedHandler);
          window.removeEventListener(CHAT_GEN_EVENTS.replyEnd, chatReplyEndHandler);
          window.removeEventListener(CHAT_GEN_EVENTS.emotionFailed, emotionFailHandler);
          window.removeEventListener('memory-palace-processing', palaceProcessingHandler);
          document.removeEventListener('visibilitychange', onVisible);
      };
  }, [sendProactiveNativeNotification]);

  const proactiveRunningRef = useRef(false);
  const proactiveQueueRef = useRef<ProactiveQueueEntry[]>([]);
  // Per-character innerState cache for proactive turns — mirrors useChatAI's
  // evolvedNarrative state so consecutive proactive triggers carry continuity.
  const proactiveInnerStateRef = useRef<Map<string, string>>(new Map());

  // Refs to avoid stale closures in proactive callback
  const charactersRef = useRef(characters);
  charactersRef.current = characters;
  // 世界（角色分組）手上最新的那份：改世界時照它算好再交給 React，見 commitCharacterGroups
  const characterGroupsRef = useRef(characterGroups);
  characterGroupsRef.current = characterGroups;

  // 同步 charId → 角色名 註冊表，讓 utils 層（群聊背景注入等）能標出真實發言人名。
  // 舊 NPC 說過的話：搬成配角時 id 照舊，照角色就找得到名字
  useEffect(() => {
    setCharNameRegistry(characters);
  }, [characters]);
  // 世界的畫風（plans/image-style-presets.md）：生圖時 utils 層照角色的分組找
  useEffect(() => {
    setWorldRegistry(characterGroups);
  }, [characterGroups]);
  // 旅行登記表（plans/calendar.md 第 4 批）：時區解析要查誰在旅行；行事曆改了會自己刷新
  useEffect(() => { void refreshTripRegistry(); }, []);
  // 羈絆空間的登記表（提示詞同步讀，plans/bond.md 3.1）
  useEffect(() => { void refreshBondRegistry(); void refreshBondEntryRegistry(); void refreshBondLedgerRegistry(); void refreshGiftOrderRegistry(); }, []);
  // 好感度的登記表（提示詞同步讀，plans/affinity.md 第 2 節）
  // 第 3 批：讀完順便把羈絆的「親近與信任」搬進來（搬過的線不再搬）
  useEffect(() => {
      void refreshAffinityRegistry().then(() => migrateLegacyFeeling()).catch(e => console.warn('[好感度] 搬親近與信任失敗', e))
          // 以前手動調低階段沒降到新上限的紀錄，照現在的規則重放一次（2026-12-26）
          .then(() => fixOverCapAffinity()).catch(e => console.warn('[好感度] 修正高過上限的紀錄失敗', e));
  }, []);
  // 羈絆的日記登記表（plans/bond-batch3.md 第 2 節）：角色讀進來後讀一次，順便替舊交換日記補上掛在哪段關係
  const diaryRegistryLoadedRef = useRef(false);
  useEffect(() => {
    if (diaryRegistryLoadedRef.current || !characters.length) return;
    diaryRegistryLoadedRef.current = true;
    // 羈絆空間開了才有（plans/bond-open-spaces.md）：日記讀完後，舊空間有內容的記成開著
    void refreshDiaryRegistry(characters)
      .then(() => Promise.all([refreshBondRegistry(), refreshBondEntryRegistry()]))
      .then(() => {
        const counts = new Map<string, number>();
        for (const e of allRegisteredBondEntries()) counts.set(e.bondId, (counts.get(e.bondId) || 0) + 1);
        for (const id of diaryBondIds()) if (!counts.has(id)) counts.set(id, 0);
        return migrateOpenStates({ entryBondIds: counts, diaryCount: id => diariesOfBondSync(id).length });
      })
      .catch(e => console.warn('[羈絆] 空間開啟狀態搬遷失敗', e));
  }, [characters]);
  // 上次備份途中分頁被系統關掉（多半是手機記憶體不夠）：那時候什麼都來不及記，靠開始時留的字條認出來
  // （utils/backupRunState.ts，plans/backup-streaming.md 第 4.6 節）。開機就寫一筆記錄；
  // 提醒要等解鎖之後才跳：鎖屏上不顯示 toast，開機當下跳的話用戶根本看不到。
  const interruptedBackupNoticeRef = useRef<string | null>(null);
  useEffect(() => {
    // 上次備份留在磁碟上的暫存檔（下載完沒清、或被關掉時寫到一半的）：開機清掉，不然一直佔著儲存空間
    const cleanup = window.setTimeout(() => { if (!isBackupRunning() && !isRestoreRunning()) void clearBackupTempFiles(); }, 5000);
    return () => window.clearTimeout(cleanup);
  }, []);
  useEffect(() => {
    const note = takeInterruptedBackupRun();
    if (!note) return;
    const { message, detail } = describeInterruptedBackup(note);
    setSystemLogs(prev => appendSystemLog(prev, {
      id: `log-${Date.now()}-backup`, timestamp: Date.now(), type: 'system', source: '備份', message, detail,
    }));
    interruptedBackupNoticeRef.current = message;
    trackEvent('备份途中分页被关', interruptedBackupEventProps(note));
  }, []);
  // 從下載頁回來畫面放大偏移、自動重新整理過（utils/viewportReset.ts）：解鎖後說一聲，免得以為 App 自己閃退
  const viewportRescueNoteRef = useRef<string | null | undefined>(undefined);
  if (viewportRescueNoteRef.current === undefined) viewportRescueNoteRef.current = takeViewportRescueNote();
  useEffect(() => {
    if (isLocked) return;
    if (viewportRescueNoteRef.current) {
      viewportRescueNoteRef.current = null;
      addToast('剛剛從下載頁回來畫面跑掉了，已經自動重新整理', 'info');
    }
    if (!interruptedBackupNoticeRef.current) return;
    const message = interruptedBackupNoticeRef.current;
    interruptedBackupNoticeRef.current = null;
    addToast(`${message}。分頁被系統關掉了，可以試的做法寫在設置的錯誤記錄裡`, 'error');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLocked]);
  // 圖片雲端備份（plans/image-cloud-storage.md 第 2 步）：用戶接了自己的雲端才會動；新圖自動傳、抓不到原圖時提醒一聲
  useEffect(() => startImageCloudAuto(message => addToast(message, 'info')),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []);
  // 日程自動生成的本機那條路（plans/calendar.md 第 5 批）：頁面開著每 5 分鐘看一次、切回前台也看
  useEffect(() => {
    const scope = () => ({ characters, userProfileBase, apiConfig, groups, realtimeConfig });
    // 備份進行中先不跑：資料表正在分批讀，途中別改（utils/backupRunState.ts）
    const tick = () => { if (isBackupRunning()) return; void runScheduleAutoTick(scope()).catch(() => {}); };
    const first = window.setTimeout(tick, 30_000);
    const timer = window.setInterval(tick, 5 * 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [characters, userProfileBase, apiConfig, groups, realtimeConfig]);
  // 羈絆的主動產出（plans/bond-batch3.md 1.6）：頁面開著每 5 分鐘看一次，該寫的寫一份（日記、問答、紙條、隨筆）；
  // 開了主動消息 2.0 的線順手跟雲端對帳（第 3d 批：App 關著由雲端寫，components/bond/outputCloud.ts）
  useEffect(() => {
    const scope = () => ({ characters, userProfileBase, apiConfig });
    const tick = () => {
      if (isBackupRunning()) return;
      void runBondOutputTick(scope())
        .catch(() => null)
        .then(() => syncBondOutputCloud(scope()))
        .catch(e => console.warn('💌 [BondOutput:雲端] 對帳失敗', e));
    };
    // 開機先等一下：補收的雲端結果先落地，本機才不會重寫一份
    const first = window.setTimeout(tick, 90_000);
    const timer = window.setInterval(tick, 5 * 60_000);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
      else if (!isBackupRunning()) void syncBondOutputCloud(scope(), { leaving: true }).catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characters, userProfileBase, apiConfig]);
  // 羈絆的約定：完成判定、積點、成就（plans/bond-batch4.md 第 5 節）。頁面開著每 5 分鐘判一次，
  // 從上次判到的那天補到今天；有加分就跳一則（一段關係一則，一次 tick 合併）
  useEffect(() => {
    const scope = () => ({ characters, userProfileBase, apiConfig });
    const tick = () => {
      if (isBackupRunning()) return;
      void runPactTick(scope())
        .then(gains => {
          if (document.visibilityState !== 'visible') return;
          for (const g of gains.slice(0, 3)) addToast(gainToastText(g), 'success');
        })
        .catch(e => console.warn('🤝 [BondPact] 判定失敗', e));
      // 羈絆邀請卡：記著「還在等你回」、卡卻不見了（刪掉、清空）的線放開，角色之後又能邀請
      void settleBondInvitePending().catch(e => console.warn('💌 [BondInvite] 對帳失敗', e));
    };
    const first = window.setTimeout(tick, 45_000);
    const timer = window.setInterval(tick, 5 * 60_000);
    const onVisible = () => { if (document.visibilityState === 'visible') tick(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [characters, userProfileBase, apiConfig]);
  // 寫好一份（本機或雲端收件）：跳提示、私聊那句打未讀
  useEffect(() => {
    const onDone = (e: Event) => {
      const done = (e as CustomEvent<BondOutputDone>).detail;
      if (!done || done.silent) return;
      const label = { diary: '寫了日記', question: '出了一題問答', note: '丟了一張紙條', essay: '寫了一篇隨筆（草稿）', wish: '寫了一個願望', letter: '寫了一封信給你' }[done.kind];
      if (document.visibilityState === 'visible') addToast(`${done.charName}${label}，在羈絆的${done.kind === 'letter' ? '珍藏' : '心意'}裡`, 'success');
      if (done.notice) {
        setLastMsgTimestamp(Date.now());
        const viewing = activeAppRef.current === AppID.Chat && activeCharIdScheduleRef.current === done.charId;
        if (!viewing) setUnreadMessages(prev => ({ ...prev, [done.notice!.lineKey]: (prev[done.notice!.lineKey] || 0) + 1 }));
      }
    };
    window.addEventListener(BOND_OUTPUT_DONE_EVENT, onDone);
    return () => window.removeEventListener(BOND_OUTPUT_DONE_EVENT, onDone);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // 每日總結寫好了（記憶多了一筆）：記成那條線的事件，日記、紙條、問答可以提早寫（plans/bond-batch3.md 1.5）
  const memoryCountRef = useRef<Map<string, Set<string>> | null>(null);
  useEffect(() => {
    if (!characters.length) return;
    const prev = memoryCountRef.current;
    const next = new Map<string, Set<string>>();
    for (const c of characters) next.set(c.id, new Set((c.memories || []).map(m => m.id)));
    memoryCountRef.current = next;
    if (!prev) return; // 開機那一次只記下來
    const now = Date.now();
    for (const c of characters) {
      const before = prev.get(c.id);
      if (!before || c.altOf) continue;
      const added = (c.memories || []).filter(m => !before.has(m.id));
      const keys = new Set(added.map(m => m.personaKey || c.primaryPersonaKey).filter((k): k is string => !!k));
      for (const key of keys) {
        void updateBond(personaBondId(c.id, key), b => withOutputEvent(b, { kind: 'daily_summary', at: now })).catch(() => {});
      }
      for (const m of added) {
        const userName = personaNameForKey(userProfileBase, m.personaKey || c.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID);
        // 同步承認：那天的總結裡有沒有已經發生的關係轉折（plans/bond-batch4.md 2.4）
        if (isOnStage(c)) void checkSyncFromSummary(c, m, userName, apiConfigRef.current).catch(e => console.warn('🤝 [BondSync] 總結判斷失敗', e));
        // 禮物後續：總結提到圖鑑裡哪件後來怎麼了，先放進待確認，珍藏分頁問你（plans/bond-batch5.md 第 6 節）
        if (isOnStage(c)) void checkGiftFollowupFromSummary(c, m, userName, apiConfigRef.current).catch(e => console.warn('🎁 [BondGift] 總結對禮物失敗', e));
        // 拾光片段：那天的對話寫成時間線上的幾個時刻（plans/bond-moments-v2.md）
        void autoFragmentsAfterSummary({ char: c, memory: m, characters, profileBase: userProfileBase, apiConfig: apiConfigRef.current }).catch(e => console.warn('🕰 [BondFragment] 每日自動寫失敗', e));
      }
      // 新的朋友第 2 批：一天結束，本人想一次要不要開小號、要不要用小號（再）來加你（只看最新那天）
      if (added.length) {
        void decideAltsAfterSummary({ char: c, added, characters, profileBase: userProfileBase, apiConfig: apiConfigRef.current, updateCharacter: (id, patch) => updateCharacterRef.current(id, patch) })
          .catch(e => console.warn('🎭 [AltDecide] 每日想一次失敗', e));
      }
    }
  }, [characters]);
  // 關係線的雲端 id 名冊：上傳 tool_config 時把 MCP「只給哪些角色」展開到每條線（utils/amsgCloudLine.ts）
  useEffect(() => {
    setCloudLineRegistry(characters);
  }, [characters]);
  // 私聊 prompt 的「最近的朋友圈」要用朋友關係（utils/momentsContext.ts），同樣登記一份
  // 連同身份資料：同一世界裡不同身份卡是不同的人（見 plans/multi-persona-isolation-design.md）
  useEffect(() => {
    setMomentsGraphInputs(characters, { profileBase: userProfileBase, groups });
  }, [characters, userProfileBase, groups]);
  // 劇情裡誰跟誰同場過（朋友圈「見過的身份」用）：開機載一次（劇情在見面合併第 6 批退場，資料只剩舊的、不再寫）
  useEffect(() => {
    let cancelled = false;
    DB.getStoryTheaters().then(entries => {
      if (cancelled) return;
      setStoryScenes(entries);
      refreshMomentsGraph();
    }).catch(() => { /* 讀不到就當沒有劇情 */ });
    return () => { cancelled = true; };
  }, []);
  const apiConfigRef = useRef(apiConfig);
  apiConfigRef.current = apiConfig;
  const apiPresetsRef = useRef(apiPresets);
  apiPresetsRef.current = apiPresets;

  // Keep the MiniMax endpoint module in sync with the user's region choice
  // so every minimaxFetch() call reads the latest preference.
  useEffect(() => {
    setMinimaxRegion(apiConfig.minimaxRegion);
  }, [apiConfig.minimaxRegion]);
  // 同步 TTS 服務商選擇，讓拿不到 apiConfig 的地方（如 chatPrompts 語音格式指導）讀到最新值。
  useEffect(() => {
    setTtsProvider(apiConfig.ttsProvider);
  }, [apiConfig.ttsProvider]);
  // ElevenLabs 的 v3 與 Flash/Multilingual 使用不同的提示詞標記；prompt 構建器靠單例讀當前模型。
  useEffect(() => {
    setElevenLabsModel(apiConfig.elevenLabsModel);
  }, [apiConfig.elevenLabsModel]);
  // 同步用戶自定義語音表演指南（同上：chatPrompts 拿不到 apiConfig，靠單例讀最新值）。
  useEffect(() => {
    setVoicePromptOverrides(apiConfig.voicePrompts);
  }, [apiConfig.voicePrompts]);
  const userProfileRef = useRef(userProfile);
  userProfileRef.current = userProfile;
  const userProfileBaseRef = useRef(userProfileBase);
  userProfileBaseRef.current = userProfileBase;
  /** 背景替某個角色生成時用的「你」：照這個角色的身份綁定（角色自己指定 > 世界預設 > 全域默認）。 */
  const userForChar = (char: CharacterProfile) => resolveUserProfileForChar(userProfileBaseRef.current, char);
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const realtimeConfigRef = useRef(realtimeConfig);
  realtimeConfigRef.current = realtimeConfig;

  // 跳時間之後照故事排的主動消息跟著挪（utils/amsgStoryShift.ts，2026-12-31 時間收尾 b）：跳轉、改時間設定、
  // 世界改了時間都會動到角色或世界，過幾秒看一次；平常每 5 分鐘也看一次（雲端暫停時補做）
  useEffect(() => {
    if (!isDataLoaded || !hasStoryTasks(characters)) return;
    const tick = () => {
      if (isBackupRunning()) return;
      void runAmsgStoryShift({
        characters: charactersRef.current,
        userFor: userForChar,
        groups: groupsRef.current,
        realtimeConfig: realtimeConfigRef.current,
        apiConfig: apiConfigRef.current,
        saveTasks: (view, fn) => updateLineRef.current(view, prev => ({
          activeMsg2Config: {
            ...(prev.activeMsg2Config ?? { enabled: true }),
            tasks: pruneStaleTasks(fn(prev.activeMsg2Config?.tasks ?? []), Date.now()),
            lastSyncedAt: Date.now(),
          },
        })),
      }).then(outcomes => {
        if (document.visibilityState !== 'visible') return;
        for (const o of outcomes.slice(0, 3)) {
          const text = storyShiftToastText(o.name, o.tally);
          if (text) addToast(text, o.tally.failed ? 'error' : 'info');
        }
      }).catch(e => console.warn('[主動消息·跟著故事挪] 失敗', e));
    };
    const first = window.setTimeout(tick, 4_000);
    const timer = window.setInterval(tick, 5 * 60_000);
    return () => { window.clearTimeout(first); window.clearInterval(timer); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDataLoaded, characters, characterGroups]);

  // 羈絆改了（路線、階段、此刻的我們都進提示詞）：相關角色的雲端上下文重傳（plans/bond-batch1.md 2.2）
  useEffect(() => {
      const onBondChange = (e: Event) => {
          const ids = (e as CustomEvent<BondChangeDetail>).detail?.ids || [];
          markBondOutputCloudDirty(ids);
          const touched = new Set<string>();
          for (const id of ids) {
              const parsed = parseBondId(id);
              if (!parsed) continue;
              touched.add(parsed.charId);
              if (parsed.kind === 'pair') touched.add(parsed.otherCharId);
          }
          const chars = charactersRef.current.filter(c => touched.has(c.id));
          if (!chars.length) return;
          markAmsgStateDirtyForAll({
              characters: chars,
              userProfileBase: userProfileBaseRef.current,
              groups: groupsRef.current,
              realtimeConfig: realtimeConfigRef.current,
          });
      };
      window.addEventListener(BOND_CHANGE_EVENT, onBondChange);
      return () => window.removeEventListener(BOND_CHANGE_EVENT, onBondChange);
  }, []);
  // 好感度改了（走到哪了、分寸進私聊提示詞）：那幾個角色的雲端上下文重傳（plans/affinity.md 第 5 節）
  useEffect(() => {
      const onAffinityChange = (e: Event) => {
          const charIds = new Set((e as CustomEvent<AffinityChangeDetail>).detail?.charIds || []);
          const chars = charactersRef.current.filter(c => charIds.has(c.id));
          if (!chars.length) return;
          markAmsgStateDirtyForAll({
              characters: chars,
              userProfileBase: userProfileBaseRef.current,
              groups: groupsRef.current,
              realtimeConfig: realtimeConfigRef.current,
          });
      };
      window.addEventListener(AFFINITY_CHANGE_EVENT, onAffinityChange);
      return () => window.removeEventListener(AFFINITY_CHANGE_EVENT, onAffinityChange);
  }, []);
  // 好感度建檔（plans/affinity.md 4.3）：評估或提示詞碰到還沒建檔的線就來要，背景裡估一次
  useEffect(() => {
      const onBuildRequest = (e: Event) => {
          const detail = (e as CustomEvent<AffinityBuildRequestDetail>).detail;
          const base = charactersRef.current.find(c => c.id === detail?.charId);
          if (!base) return;
          // 角色之間（plans/affinity.md 第 13 節）：pair 那條線的這個方向
          if (detail.toCharId) {
              const other = charactersRef.current.find(c => c.id === detail.toCharId);
              if (other) void runPairAffinityBuild(base, other, { apiConfig: apiConfigRef.current });
              return;
          }
          const view = lineView(base, lineFor(base, detail.personaKey));
          const line = lineFor(base, detail.personaKey);
          void runAffinityBuild(view, { userProfile: userForChar(view), groups: groupsRef.current, apiConfig: apiConfigRef.current })
              .then(built => {
                  if (!built) return;
                  // 日程/情緒以前的「好感度」預設條目退休（舊分已經當參考用過了）
                  const now = charactersRef.current.find(c => c.id === base.id);
                  const patch = now && retireStarterAffectionPatch(now, line);
                  if (patch) void updateCharacterRef.current(base.id, patch);
              });
      };
      window.addEventListener(AFFINITY_BUILD_REQUEST_EVENT, onBuildRequest);
      return () => window.removeEventListener(AFFINITY_BUILD_REQUEST_EVENT, onBuildRequest);
  }, []);
  const memoryPalaceConfigRef = useRef(memoryPalaceConfig);
  memoryPalaceConfigRef.current = memoryPalaceConfig;

  // 備援輪班（2026-12-20）：設定或預設改了就對一次帳——切回「回去」、值班的預設拿掉了就不輪；
  // 值班的預設改了 Key、網址、模型，雲端憑據行跟著換。資料還沒讀完前不對（不然讀進來之前的空設定會把輪班清掉）
  useEffect(() => {
      if (!isDataLoaded) return;
      const chains: Partial<Record<FailoverSlot, ChainEntry[]>> = {};
      const modes: Partial<Record<FailoverSlot, FailoverMode>> = {};
      for (const slot of CHAT_FAILOVER_SLOTS) {
          chains[slot] = chainFromPresetIds(apiConfig.failoverChains?.[slot], apiPresets);
          modes[slot] = failoverModeOf(apiConfig.failoverModes?.[slot]);
      }
      const mp = memoryPalaceConfig;
      chains.embedding = retrievalChain(mp, 'embedding', { model: mp.embedding?.model || '', dimensions: mp.embedding?.dimensions });
      chains.rerank = retrievalChain(mp, 'rerank', { model: mp.rerank?.model || '' });
      modes.embedding = chainModeOfSlot(mp, 'embedding');
      modes.rerank = chainModeOfSlot(mp, 'rerank');
      if (reconcileFailoverStays(chains, modes)) {
          try { syncAmsgLlmCredentials(apiConfig); } catch { /* 沒接 2.0 就算了 */ }
      }
  }, [isDataLoaded, apiConfig, apiPresets, memoryPalaceConfig]);

  // 見面：完結了、或沒完結但放了超過一天的那一場，原文照場景整理進記憶宮殿（plans/memory-palace-detail.md 3.3）。
  // 完結那一刻 DateApp 已經叫過；這裡補「放著沒完結」和完結時剛好宮殿在忙的。每 5 分鐘最多整理一場
  useEffect(() => {
      const tick = () => {
          if (isBackupRunning() || !isDataLoaded) return;
          void import('../utils/dateStoryPalace').then(({ runDueDateStoryPalace }) => runDueDateStoryPalace({
              characters: charactersRef.current,
              configFor: char => resolveDatePalaceConfig(char, memoryPalaceConfigRef.current, apiConfigRef.current),
              userNameFor: char => resolveUserProfileForChar(userProfileBaseRef.current, char).name,
          })).catch(e => console.warn('🏰 [DatePalace] 背景整理失敗', e));
      };
      const first = window.setTimeout(tick, 120_000);
      const timer = window.setInterval(tick, 5 * 60_000);
      return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [isDataLoaded]);

  // 年度報告以前寫進角色記憶的那一條，開機時清掉（utils/yearReview/memoryCleanup.ts，Liora 2027-01-02）
  useEffect(() => {
      if (!isDataLoaded || isBackupRunning() || isRestoreRunning()) return;
      void import('../utils/yearReview/memoryCleanup').then(({ clearYearReviewMemories }) => clearYearReviewMemories({
          characters: charactersRef.current,
          updateCharacter: (id, update) => updateCharacterRef.current(id, update),
      })).catch(e => console.warn('[YearReview] 清以前寫進記憶的年度報告失敗，下次開機再試', e));
  }, [isDataLoaded]);

  // 待存記憶（plans/memory-palace-detail.md 5.6）：寫好了卻沒存進記憶宮殿的（向量化失敗、宮殿正忙、存到一半關掉），
  // 開機一分鐘後、之後每 2 分鐘照退避再存一次；不重新叫模型寫，設定照當下的解析
  useEffect(() => {
      const tick = () => {
          if (isBackupRunning() || isRestoreRunning() || !isDataLoaded) return;
          void import('../utils/memoryPalace/pendingWrites').then(({ retryPendingPalaceWrites }) => retryPendingPalaceWrites({
              characters: charactersRef.current,
              palaceConfig: memoryPalaceConfigRef.current,
              apiConfig: apiConfigRef.current,
          })).catch(e => console.warn('🏰 [待存記憶] 背景再存失敗', e));
      };
      const first = window.setTimeout(tick, 60_000);
      const timer = window.setInterval(tick, 2 * 60_000);
      return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [isDataLoaded]);

  // 角色私聊的記憶：停了三小時、還沒寫進記憶宮殿的那段（沒滿 100 行、或私訊來回落下來的幾行）寫進兩邊的宮殿；
  // 滿 100 行卻沒整理的也補（utils/pairChatRun.ts 的 settleIdlePairLines）。說話用開口那位的主動消息 API
  useEffect(() => {
      const tick = () => {
          if (isBackupRunning() || isRestoreRunning() || !isDataLoaded) return;
          void import('../utils/pairChatRun').then(({ settleIdlePairLines }) => settleIdlePairLines({
              characters: charactersRef.current,
              apiConfig: apiConfigRef.current,
              resolveApi: c => resolveCharacterAmsgApi(c, apiConfigRef.current),
              updateCharacter: (id, patch) => { void updateCharacterRef.current(id, patch); },
          })).catch(e => console.warn('[角色私聊] 背景整理記憶失敗', e));
      };
      const first = window.setTimeout(tick, 3 * 60_000);
      const timer = window.setInterval(tick, 5 * 60_000);
      return () => { window.clearTimeout(first); window.clearInterval(timer); };
  }, [isDataLoaded]);

  // 預設內容改了（plans/preset-library.md 第 2b 批）：主動消息 2.0 的模板裡烤著私聊預設組出來的角色設定，
  // 用了自訂預設的角色要重打包。沒用的照舊是內建那一串，不碰。
  useEffect(() => {
      const onPresetChanged = () => {
          const base = userProfileBaseRef.current;
          const using = charactersRef.current.filter(char => resolveChatPresetId(char, base));
          // 走 ForAll：每條關係線各有一份雲端上下文，身份也照每個角色自己的綁定解析
          if (using.length) markAmsgStateDirtyForAll({ characters: using, userProfileBase: base, groups: groupsRef.current, realtimeConfig: realtimeConfigRef.current });
      };
      window.addEventListener(MEETING_PRESET_UPDATED_EVENT, onPresetChanged);
      return () => window.removeEventListener(MEETING_PRESET_UPDATED_EVENT, onPresetChanged);
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
      if (!isDataLoaded) return;

      const drainQueuedProactive = () => {
          const next = proactiveQueueRef.current.shift();
          if (next) {
              void runProactive(next.charId, next.mode);
          }
      };

      // scheduleId：主線就是 charId；非主線是 lineScheduleId（utils/chatLine.ts），到這裡再拆回是哪條線。
      const runProactive = async (scheduleId: string, mode: 'proactive' | 'reply' = 'proactive') => {
          const isReply = mode === 'reply';
          if (proactiveRunningRef.current) {
              const queuedIndex = proactiveQueueRef.current.findIndex(item => item.charId === scheduleId && (item.mode ?? 'proactive') === mode);
              if (queuedIndex < 0) {
                  proactiveQueueRef.current.push({ charId: scheduleId, mode });
              }
              return;
          }
          const runLine = parseLineScheduleId(scheduleId);
          const charId = runLine.charId;

          // Read from refs to always get latest values
          const currentCharacters = charactersRef.current;
          const currentApiConfig = apiConfigRef.current;
          const currentUserProfile = userProfileRef.current;
          const currentGroups = groupsRef.current;
          const currentRealtimeConfig = realtimeConfigRef.current;

          const rawChar = currentCharacters.find(c => c.id === charId);
          if (!rawChar) {
              drainQueuedProactive();
              return;
          }
          // 關係線：這一輪是哪條線的就用那條線的視圖（歷史、關係欄位、提示詞裡的你都是那條線的）
          const char = lineView(rawChar, isPrimaryLine(runLine) ? runLine : lineFor(rawChar, runLine.personaKey));
          const lineReadArg = lineArgOf(char);
          const lineFields = lineMsgFields(char);
          if (!isPrimaryLine(runLine) && (!knowsPersona(rawChar, runLine.personaKey!) || (!isReply && !char.proactiveLineEnabled))) {
              drainQueuedProactive();
              console.log(`🔕 [Proactive/Global] Skipped for ${char.name}: 這條線沒開主動消息或已經不認識這張卡`);
              return;
          }

          // 配角下戲中（utils/castRole.ts）：不主動找人；你傳的訊息延遲回覆照回
          if (!isReply && isBenched(rawChar)) {
              drainQueuedProactive();
              console.log(`🔕 [Proactive/Global] Skipped for ${char.name}: 下戲中`);
              return;
          }

          // 私聊拉黑中（不管誰拉黑誰）：角色不主動找人，晚點看到訊息再回也不會發生
          if (isChatBlocked(char)) {
              drainQueuedProactive();
              console.log(`🔕 [Proactive/Global] Skipped for ${char.name}: 拉黑中`);
              return;
          }

          if (!isReply && char.proactiveConfig && !char.proactiveConfig.enabled) {
              drainQueuedProactive();
              console.log(`🔕 [Proactive/Global] Skipped for ${char.name}: disabled`);
              return;
          }

          // 用戶正在 DateApp 裡和這個角色見面 —— 人就在對方眼前，再發一條
          // 線上主動消息既出戲又顯得對見面毫不知情。本輪靜默跳過；
          // lastFire 已在調度層記錄，下個週期會重新評估。
          if (activeAppRef.current === AppID.Date && activeCharIdScheduleRef.current === charId) {
              drainQueuedProactive();
              console.log(`🔕 [Proactive/Global] Skipped for ${char.name}: 正在見面 (DateApp active)`);
              return;
          }

          // 用戶正在和這個角色通話（含通話被掛起到後台）—— 通話裡再塞一條線上
          // 主動消息，不僅出戲，主動消息的提示詞還會汙染上下文、把後續語音
          // 帶成線上消息格式。本輪靜默跳過；下個週期會重新評估。
          if ((activeAppRef.current === AppID.Call && activeCharIdScheduleRef.current === charId)
              || suspendedCallRef.current?.charId === charId) {
              drainQueuedProactive();
              console.log(`🔕 [Proactive/Global] Skipped for ${char.name}: 正在通話 (CallApp active)`);
              return;
          }

          // 主動消息的時間彈性（utils/proactiveTiming.ts）。到點這一刻調度層已經抽好下一次了，
          // 這兩種情況改成延後：
          // - 從最後一次聊天起算（預設開）：你們剛聊過，不到最短間隔就先不發，從最後一則訊息起再抽；
          // - TA 睡覺時不發（預設關）：當天日程這格是睡覺，半小時後再看一次，醒來才發。
          const proactiveSchedule = isReply ? null : ProactiveChat.getSchedule(scheduleId);
          if (proactiveSchedule && char.proactiveConfig) {
              const timing = char.proactiveConfig;
              if (timing.followChat !== false) {
                  const recentForGap = await DB.getRecentMessagesByCharId(lineReadArg, 30, true).catch(() => [] as Message[]);
                  const lastReal = [...recentForGap].reverse().find(m =>
                      (m.role === 'user' || m.role === 'assistant') && !m.metadata?.proactiveHint && !m.metadata?.hidden);
                  const deferTo = followChatDeferral(
                      lastReal?.timestamp, Date.now(), proactiveSchedule.intervalMs, proactiveSchedule.maxIntervalMs);
                  if (deferTo) {
                      ProactiveChat.deferUntil(scheduleId, deferTo);
                      drainQueuedProactive();
                      console.log(`🔕 [Proactive/Global] Deferred for ${char.name}: 剛聊過，延到 ${new Date(deferTo).toLocaleTimeString()}`);
                      return;
                  }
              }
              if (timing.skipWhenAsleep && isScheduleFeatureOn(char)) {
                  const wall = getScheduleWallClock(char);
                  const daySchedule = await getDailyScheduleForChar(char).catch(() => null);
                  if (classifyScheduleSlot(getCurrentSlot(daySchedule, wall)) === 'sleep') {
                      ProactiveChat.deferUntil(scheduleId, Date.now() + PROACTIVE_ASLEEP_RECHECK_MS);
                      drainQueuedProactive();
                      console.log(`🔕 [Proactive/Global] Deferred for ${char.name}: 睡覺中`);
                      return;
                  }
              }
          }

          // 生效憑據優先級：角色開了「使用副 API」→ 那份副 API；否則 → 角色自己的對話模型
          // chatApi；否則 → 全局主 API。跟 activeMsgClient.ts 的 resolveApiConfig 同一個口徑——
          // 之前這裡直接跳到 currentApiConfig，角色明明設了專屬 chatApi，全局 API 一掛
          // 這裡的本地主動消息照樣全滅。
          // 延遲自動回覆到點時，角色可能正好在忙／在睡（已讀不回強制）：只落自動回覆，不生成。
          // 跟聊天頁一樣放在 API 檢查之前——強制不回用不到主回覆的 API。
          if (isReply && char.readNoReply?.enabled) {
              const recent = await DB.getRecentMessagesByCharId(lineReadArg, 50).catch(() => []);
              const outcome = await applyForcedReadNoReply(char, resolveCharacterMeterApi(char, currentApiConfig), recent)
                  .catch(() => null);
              if (outcome) {
                  if (outcome === 'sent') {
                      window.dispatchEvent(new CustomEvent('proactive-message-sent', {
                          detail: { ...lineFields, charName: char.name, body: '[自動回覆]' },
                      }));
                  }
                  drainQueuedProactive();
                  return;
              }
          }

          const pCfg = char.proactiveConfig;
          // 延遲自動回覆是在回用戶的話，跟平常聊天一樣用角色的對話模型，不走主動消息的副 API
          const useSecondary = !isReply && pCfg?.useSecondaryApi && pCfg.secondaryApi?.baseUrl;
          // API 中心：角色沒開單獨 API 就看系統設置的主動消息槽（回覆照舊走對話模型）
          const api = useSecondary ? pCfg!.secondaryApi! : (!isReply && globalAmsgApi(currentApiConfig)) || resolveCharacterChatApi(char, currentApiConfig);
          if (!api.baseUrl) {
              drainQueuedProactive();
              return;
          }

          proactiveRunningRef.current = true;
          setProactiveComposingChars(prev => prev[charId] ? prev : { ...prev, [charId]: true });
          console.log(`🔔 [Proactive/Global] Trigger fired for ${char.name}${useSecondary ? ' (副API)' : ''}`);

          try {
              // 1. Calculate time gap
              const recentMsgs = await DB.getRecentMessagesByCharId(lineReadArg, 200);

              // 2. Save hidden system hint
              const userName = userForChar(char).name || '對方';

              // 見面（DateApp）感知：見面消息可能已被記憶宮殿高水位歸檔，上面 hwm 過濾後的
              // recentMsgs 會漏判，所以單獨用 includeProcessed=true 讀最後一條真實消息。
              // 剛見完面還發"你好久沒找我了"會顯得對見面毫不知情，換成見面後的語境。
              const lastRealMsgRaw = (await DB.getRecentMessagesByCharId(lineReadArg, 10, true))
                  .filter(m => !m.metadata?.proactiveHint)
                  .pop();

              // 現在幾點、多久沒找你、剛見完面、挺久沒找你（utils/proactiveHintTime.ts）：私聊設了時間就照這條線的
              // 故事時間，跟系統提示裡的「現在是」同一把尺；照角色的時間感知三檔，「不知道」的不報時也不提隔多久
              const { timeStr, timeSinceUser, justMetOffline, longAway } = proactiveHintTime({
                  realNow: Date.now(),
                  line: await loadLineStoryTime(char).catch(() => null),
                  recentMessages: recentMsgs,
                  lastRealMessage: lastRealMsgRaw,
                  tz: resolveCharTimeZone(char),
                  timeline: resolveCharCalendar(char),
                  level: resolveTimeAwareness(char),
              });
              const nowLine = timeStr ? `現在是 ${timeStr}。` : '';

              const hintContent = isReply
                      ? `[系統提示（非${userName}發言）: ${nowLine}${timeSinceUser ? `${userName}在 ${timeSinceUser}前傳了訊息給你，` : ''}你現在才拿起手機看到。像平常一樣回覆${userName}就好；要不要提自己晚回、為什麼晚回，看你的性格和當下的狀況。]`
                      : justMetOffline
                      ? `[系統提示（非${userName}發言）: ${nowLine}你和${userName}剛剛在線下見過面（如果上下文裡有標著 [約會] 的內容，那就是你們見面時發生的事），現在你們暫時分開了，你拿起手機想給${userName}發條消息。請基於剛才的見面來發——可以回味見面裡的某個細節、補一句當時沒說出口的話、關心${userName}到家了沒，或者就是剛分開就有點想念。絕對不要表現得好像很久沒聯繫，更不要對剛才的見面毫不知情。一兩句話就好。]`
                      : `[系統提示（非${userName}發言）: ${nowLine}${timeSinceUser ? `${userName}已經 ${timeSinceUser} 沒有找你說話了。` : ''}這是系統給你的一次主動發消息機會——${userName}並沒有在跟你說話，是你想主動找${userName}。像真人一樣隨意地發條消息吧，比如：隨手拍了張照片想分享、剛看到個有趣的事想說、突然想到個冷知識、吐槽今天的天氣/食物/見聞、或者就是單純想找${userName}聊幾句。不要刻意，不要像在"彙報近況"，就像你真的拿起手機隨手發了條消息。一兩句話就好。${longAway ? `（${userName}挺久沒找你了，你也可以表達想念、好奇${userName}在幹嘛、或者小小地抱怨一下。）` : ''}]`;

              await DB.saveMessage({
                  ...lineFields,
                  role: 'user',
                  type: 'text',
                  content: hintContent,
                  metadata: { proactiveHint: true, hidden: true }
              });

              // 3. Build prompt & message history — 走和 useChatAI / emotion eval 同一個 helper，
              //    保證三家拿到的"材料"完全一致；區別只在前面追加的"現在主動找用戶"那條 hint。
              const proactiveRange = await loadCharacterContextRange(char);
              if (proactiveRange.userBreakpointExpired) {
                  updateLineRef.current(char, { contextUserStartMessageId: undefined });
              }
              const allMsgs = proactiveRange.messages;
              // 1.0 本地主動消息不會經過 Chat.tsx 的 aiVisibleEmojis。
              // 這裡既要過濾提示詞，也要過濾下方 [[SEND_EMOJI]] 的按名反查：
              // 只修提示詞仍擋不住模型複述舊上下文裡的表情名；只修落庫則模型仍會看到越權表情。
              // 2.0 推送路徑已在 activeMsgClient / activeMsgRuntime 做同樣的雙層收口。
              const { emojis, categories } = ChatPrompts.filterVisibleEmojis(
                  await DB.getEmojis(),
                  await DB.getEmojiCategories(),
                  charId,
              );

              // 上一輪緩存的意識流獨白 —— 主路徑用 React state，主動消息這裡用 ref Map
              const cachedInnerState = proactiveInnerStateRef.current.get(charId) || undefined;

              const payload = await buildChatRequestPayload({
                  char, userProfile: userForChar(char), groups: currentGroups,
                  emojis, categories,
                  historyMsgs: allMsgs,
                  contextLimit: Math.max(1, allMsgs.length),
                  recallEntryPoint: 'proactive_chat',
                  realtimeConfig: currentRealtimeConfig,
                  innerState: cachedInnerState,
                  // 實時音樂播放狀態 —— OSContext 在 MusicProvider 上層用不了 useMusic()，
                  // 走 MusicContext 暴露的模塊級快照（Provider mount 後會持續寫入）
                  musicSnapshot: loadMusicPlaybackSnapshot(),
                  // translationConfig / mcdMiniSnap 是 chat-app 會話級 UI 狀態，主動消息觸發時
                  // 不存在；保持 undefined 即可，與"用戶當時根本沒在 chat 界面"的語義一致
                  htmlMode: { enabled: !!(char as any).htmlModeEnabled, customPrompt: (char as any).htmlModeCustomPrompt },
                  thinkingChain: { enabled: !!(char as any).showThinkingChain, customPrompt: (char as any).thinkingChainCustomPrompt, prefill: !!char.thinkingChainPrefill },
                  visionApiConfig: currentApiConfig.visionApi,
                  libraryPhotos: true,
                  // 現拍（SEND_PHOTO）這條路也教、也接（下面 settleSendPhotoCommands），跟前台一樣
                  imageGenConfig: currentApiConfig.imageGenConfig,
              });
              const systemPrompt = payload.systemPrompt;
              const apiMessages = payload.cleanedApiMessages;
              const fullMessages = payload.fullMessages;

              // 3c. 情緒評估 fire-and-forget — 與主 API 並行，沿用 useChatAI 的 API 選擇邏輯：
              //     角色專屬情緒 API > 系統設置的情緒／日程 API > 主 apiConfig（resolveCharacterMeterApi，與記憶宮殿副 API 完全獨立）
              if (!payload.flags.promptBuildSkipped && !isEmotionEvalSkipped() && isScheduleFeatureOn(char) && char.emotionConfig?.enabled) {
                  const meter = resolveCharacterMeterApi(char, apiConfigRef.current);
                  const emotionApi = { baseUrl: meter.baseUrl, apiKey: meter.apiKey, model: meter.model };
                  if (emotionApi.baseUrl && currentUserProfile) {
                      evaluateEmotionBackground(char, userForChar(char), systemPrompt, apiMessages, emotionApi)
                          .then((innerState) => {
                              if (innerState) proactiveInnerStateRef.current.set(charId, innerState);
                          })
                          .catch(() => {});
                  }
              } else if (!payload.flags.promptBuildSkipped) {
                  // 好感度（plans/affinity.md 第 4 節）：沒開情緒評估的角色另外判一次
                  const meter = resolveCharacterMeterApi(char, apiConfigRef.current);
                  void runAffinityOnlyEval(char, userForChar(char).name, systemPrompt, apiMessages,
                      { baseUrl: meter.baseUrl, apiKey: meter.apiKey, model: meter.model }, { appName: '主動消息' });
              }

              // 4. API call
              const baseUrl = api.baseUrl.replace(/\/+$/, '');
              const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${api.apiKey || 'sk-none'}` };
              const reqBody: any = { model: api.model, messages: fullMessages, temperature: 0.85, stream: false };
              // 思考鏈開啟時顯式向後端請求 extended thinking — 與 useChatAI 同步,
              // 不同代理認不同入口,全都試一遍,代理不識別的會自動忽略
              // 最後一則是預填時不送（Claude 系開原生思考不收預填，utils/thinkingGate.ts 同一條）
              if (payload.flags.thinkingActive && !payload.flags.prefilled) {
                  const m: string = reqBody.model || '';
                  if (/^claude-/i.test(m) && !/-thinking$/i.test(m)) {
                      reqBody.model = `${m}-thinking`;
                  }
                  reqBody.thinking = { type: 'enabled', budget_tokens: 4000 };
                  reqBody.reasoning_effort = 'medium';
                  reqBody.extra_body = { ...(reqBody.extra_body || {}), thinking: { type: 'enabled', budget_tokens: 4000 } };
                  // 開思考時不帶採樣參數: Claude 系在 thinking 啟用時只接受 temperature=1，
                  // 傳 0.85 會被 400。刪掉用服務端默認；對非 Claude 模型同樣安全。
                  delete reqBody.temperature;
                  delete reqBody.top_p;
              }
              const data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                  method: 'POST', headers,
                  body: JSON.stringify(reqBody)
              }, 2, 0, { appName: '消息', charId, charName: char.name, purpose: isReply ? '延遲自動回覆' : '主動消息' });

              // 5. Process & save response
              // 預填打開了思考標籤：中轉照抄回來的開頭拿掉（utils/presetPrefill.ts）
              let aiContent = dropEchoedPrefill(data.choices?.[0]?.message?.content || '', payload.prefill?.content);
              // 思考鏈抽取 — 與 useChatAI 同一套（utils/thinkTags.ts）:reasoning_content 字段 + 主 content 裡的
              // <think>/<thinking>/<thought> 塊（成對、只有開頭、只有結尾都認），掛到本回合首條 assistant 消息的
              // metadata.thinkingChain；預設自帶思考格式時卡片只放標籤裡的內容（像兩封信）
              let pendingThinkingChain: string | null = null;
              if (payload.flags.thinkingActive) {
                  const chain = pickThinkingChain({
                      native: data?.choices?.[0]?.message?.reasoning_content,
                      rawText: aiContent,
                      presetOwned: !!payload.flags.presetThinking,
                  });
                  if (chain) pendingThinkingChain = chain;
              }
              // 以前這裡只剝 <think>，<thinking> 整段原樣變成氣泡（2026-12-16 用戶回報，延遲自動回覆、本機主動消息）
              aiContent = stripThinkTags(aiContent);
              aiContent = aiContent.replace(/\[\d{4}[-/年]\d{1,2}[-/月]\d{1,2}.*?\]/g, '');
              aiContent = aiContent.replace(/^[\w一-龥]+:\s*/, '');
              aiContent = aiContent.replace(/\s*\[(?:聊天|通[话話]|[约約][会會])\]\s*/g, '\n').trim();

              aiContent = normalizeProactiveAiContent(aiContent);
              // 羈絆邀請標籤：這條路不出卡，剝掉別讓它變成字（plans/bond-batch1.md 3.5）
              aiContent = extractBondInvite(aiContent).cleanedText;
              // 角色按你的訊息（plans/chat-reactions.md 第 2 批）：這條路也照樣按上去
              const reactTags = extractReactTags(aiContent);
              aiContent = reactTags.cleanedText;
              if (reactTags.reacts.length) await applyCharReactions(char, reactTags.reacts);

              // 聊天設定的兩個動作標籤：這條背景路徑不經過 applyAssistantPostProcessing，在 sanitize 之前自己消化
              const relChange = extractRelationshipChange(aiContent);
              aiContent = relChange.cleanedText;
              if (relChange.relationship && char.allowCharChangeRelationship
                  && relChange.relationship !== (char.charViewRelationship?.trim() || '')
                  && !relationshipChangeBlocked(char, relChange.relationship)) {
                  await DB.saveMessage({ ...lineFields, role: 'system', type: 'text', content: `[系統: ${char.name} 把你們的關係改成了「${relChange.relationship}」]` });
                  updateLineRef.current(char, { charViewRelationship: relChange.relationship });
              }
              // 聊天設定 · 自動線下邀請：標籤一律剝掉，開著才在這一輪的話後面補一張邀請卡
              const inviteTag = extractDateInvite(aiContent);
              aiContent = inviteTag.cleanedText;
              const dateInvite: DateInviteMeta | null = inviteTag.invite && char.dateInvite
                  ? { ...inviteTag.invite, status: 'pending' }
                  : null;
              // 允許角色主動打電話：標籤一律剝掉，開著又過了冷卻才在話後面補一張來電卡
              const callTag = extractCharCall(aiContent);
              aiContent = callTag.cleanedText;
              const charCallReq = callTag.call && char.charCall && canCharCallNow(charId) ? callTag.call : null;
              // 允許角色拉黑你：標籤一律剝掉，開著才在這一輪的話後面補系統提示並寫回角色
              const blockTag = extractBlockUser(aiContent);
              aiContent = blockTag.cleanedText;
              const blockUserReq = blockTag.block && char.allowCharBlockUser && !char.chatBlock ? blockTag.block : null;
              // 轉帳（角色主動轉、收下／退回你的轉帳）、購物中心（角色送你外賣禮物、替你付代付請求）：
              // 這條路不走 parseAndExecuteActions，單獨結算，不然標籤被 sanitize 剝掉，角色嘴上說
              // 收了／幫你點了，錢和卡片卻都沒動（見 utils/realBalanceLedger.ts、plans/mall-redesign.md）。
              // 同一組回調共用一份「這一輪起算」的餘額快照，又轉帳又送禮不會拿同一份餘額過兩次檢查。
              const ledger = makeTransferLedgerCallbacks({
                  char,
                  userName: userForChar(char).name || '你',
                  writers: {
                      updateCharacter: (id, updates) => { void updateCharacterRef.current(id, updates); },
                      updateUserProfile: (updates) => { void updateUserProfileRef.current(updates); },
                  },
              });
              aiContent = await ChatParser.settleTransferCommands(aiContent, lineReadArg, ledger);
              aiContent = await ChatParser.settleMallCommands(aiContent, lineReadArg, {
                  charName: char.name,
                  onCharDaifuAccept: ledger.onCharDaifuAccept,
                  onCharGiftSend: ledger.onCharGiftSend,
              });
              // 現拍（SEND_PHOTO）：落好「照片生成中」的卡就往下走，生成在後頭跑（沒生成好的回到 App 時補）
              aiContent = await ChatParser.settleSendPhotoCommands(aiContent, lineReadArg, {
                  imageGenConfig: currentApiConfig.imageGenConfig, charName: char.name, awaitGeneration: false,
              });
              // 資料庫的現成照片（SEND_SAVED_PHOTO）：同理，不單獨處理就被 sanitize 剝掉
              aiContent = await ChatParser.settleSavedPhotoCommands(aiContent, lineReadArg);
              const noReply = extractNoReplyDirective(aiContent);
              if (noReply.noReply) {
                  aiContent = noReply.cleanedText;
                  if (!aiContent && isReply && char.readNoReply?.enabled) {
                      const text = await persistCharChoseNoReply(char, noReply.autoReply);
                      window.dispatchEvent(new CustomEvent('proactive-message-sent', {
                          detail: { ...lineFields, charName: char.name, body: text },
                      }));
                      return;
                  }
              }

              const savedPreviewChunks: string[] = [];
              const baseTimestamp = Date.now();
              let offset = 0;
              // 思考鏈只掛到本回合首條 assistant 消息上,避免每個氣泡重複
              const consumeThinkingMeta = (): { thinkingChain: string } | undefined => {
                  if (!pendingThinkingChain) return undefined;
                  const meta = { thinkingChain: pendingThinkingChain };
                  pendingThinkingChain = null;
                  return meta;
              };

              // HTML 卡片：在 sanitize 之前抽出 [html]...[/html] 塊,與 useChatAI 保持一致。
              // 沒這一步主動消息會把整段 [html] 當純文本落庫,前端只能渲染成亂碼。
              if ((char as any).htmlModeEnabled && /\[html\]/i.test(aiContent)) {
                  const { blocks, cleanedContent } = extractHtmlBlocks(aiContent);
                  for (const blk of blocks) {
                      try {
                          const meta = consumeThinkingMeta();
                          await DB.saveMessage({
                              ...lineFields,
                              role: 'assistant',
                              type: 'html_card',
                              content: blk.textPreview ? `[HTML卡片] ${blk.textPreview}` : '[HTML卡片]',
                              timestamp: baseTimestamp + offset,
                              metadata: {
                                  htmlSource: blk.html,
                                  htmlTextPreview: blk.textPreview,
                                  ...(meta || {}),
                              },
                          } as any);
                          if (blk.textPreview) savedPreviewChunks.push(blk.textPreview);
                          offset += 1;
                      } catch (e) {
                          console.error('[Proactive/HTML] 落庫 html_card 失敗', e);
                      }
                  }
                  aiContent = cleanedContent;
              }

              aiContent = ChatParser.sanitize(aiContent);

              if (aiContent) {
                  // 雙語翻譯:沿用 useChatAI 的 <翻譯><原文>..</原文><譯文>..</譯文></翻譯> 協議,
                  // 把每對原文/譯文落成一條 text 消息,內容用 `\n%%BILINGUAL%%\n` 串聯供渲染端識別。
                  const hasTranslationTags = /<翻[译譯]>\s*<原文>[\s\S]*?<\/原文>\s*<[译譯]文>[\s\S]*?<\/[译譯]文>\s*<\/翻[译譯]>/.test(aiContent);

                  if (hasTranslationTags) {
                      // 表情包按模型寫的位置原地插發（與 applyAssistantPostProcessing 雙語分支同款修復）。
                      // 舊實現先把所有 [[SEND_EMOJI:]] 抽走、正文發完後統一追加到最後（還去了重），
                      // 表現為「翻譯模式下角色永遠最後才發表情包」。
                      const sendEmojiBubble = async (name: string): Promise<void> => {
                          const foundEmoji = emojis.find(e => e.name === name);
                          if (!foundEmoji?.url) return;
                          const meta = consumeThinkingMeta();
                          await DB.saveMessage({
                              ...lineFields,
                              role: 'assistant',
                              type: 'emoji',
                              content: foundEmoji.url,
                              timestamp: baseTimestamp + offset,
                              ...(meta ? { metadata: meta } : {}),
                          });
                          offset += 1;
                      };
                      // 翻譯標籤之外的普通文本段：splitResponse 按出現順序拆出文字 / 表情逐條發
                      const renderPlainSegment = async (segment: string): Promise<void> => {
                          for (const part of ChatParser.splitResponse(segment)) {
                              if (part.type === 'emoji') {
                                  await sendEmojiBubble(part.content);
                                  continue;
                              }
                              const cleaned = ChatParser.sanitize(part.content);
                              if (!cleaned || !ChatParser.hasDisplayContent(cleaned)) continue;
                              for (const chunk of ChatParser.chunkText(cleaned)) {
                                  if (!chunk) continue;
                                  const meta = consumeThinkingMeta();
                                  await DB.saveMessage({
                                      ...lineFields,
                                      role: 'assistant',
                                      type: 'text',
                                      content: chunk,
                                      timestamp: baseTimestamp + offset,
                                      ...(meta ? { metadata: meta } : {}),
                                  });
                                  savedPreviewChunks.push(chunk);
                                  offset += 1;
                              }
                          }
                      };

                      const tagPattern = /<翻[译譯]>\s*<原文>([\s\S]*?)<\/原文>\s*<[译譯]文>([\s\S]*?)<\/[译譯]文>\s*<\/翻[译譯]>/g;
                      let lastIndex = 0;
                      let tagMatch;
                      while ((tagMatch = tagPattern.exec(aiContent)) !== null) {
                          const textBefore = aiContent.slice(lastIndex, tagMatch.index).trim();
                          if (textBefore) await renderPlainSegment(textBefore);

                          // 混進 <原文>/<譯文> 裡的表情標籤剝出來，緊跟這條雙語氣泡之後發
                          const inlineEmojis: string[] = [];
                          const stripInlineEmoji = (s: string): string =>
                              s.replace(/\[\[SEND_EMOJI:\s*(.*?)\]\]/g, (_m, n) => { inlineEmojis.push(String(n).trim()); return ''; });
                          const originalText = ChatParser.sanitize(stripInlineEmoji(tagMatch[1]).trim());
                          // 語音條的譯文存純文字：模型在 <譯文> 裡又包了一層 <語音> 的話拆掉（不然顯示時會被當語音塊整個拿掉）
                          const translatedRaw = ChatParser.sanitize(stripInlineEmoji(tagMatch[2]).trim());
                          const translatedText = hasVoiceTag(originalText) ? plainTranslation(translatedRaw) : translatedRaw;
                          if (originalText || translatedText) {
                              const biContent = originalText && translatedText
                                  ? `${originalText}\n%%BILINGUAL%%\n${translatedText}`
                                  : (originalText || translatedText);
                              const meta = consumeThinkingMeta();
                              await DB.saveMessage({
                                  ...lineFields,
                                  role: 'assistant',
                                  type: 'text',
                                  content: biContent,
                                  timestamp: baseTimestamp + offset,
                                  ...(meta ? { metadata: meta } : {}),
                              });
                              savedPreviewChunks.push(originalText || translatedText);
                              offset += 1;
                          }
                          for (const name of inlineEmojis) await sendEmojiBubble(name);

                          lastIndex = tagMatch.index + tagMatch[0].length;
                      }

                      const textAfter = aiContent.slice(lastIndex).trim();
                      if (textAfter) await renderPlainSegment(textAfter.replace(/<\/?翻[译譯]>|<\/?原文>|<\/?[译譯]文>/g, '').trim());
                  } else {
                      const responseParts = ChatParser.splitResponse(aiContent);

                      for (const part of responseParts) {
                          if (part.type === 'emoji') {
                              const foundEmoji = emojis.find(e => e.name === part.content);
                              if (foundEmoji?.url) {
                                  const meta = consumeThinkingMeta();
                                  await DB.saveMessage({
                                      ...lineFields,
                                      role: 'assistant',
                                      type: 'emoji',
                                      content: foundEmoji.url,
                                      timestamp: baseTimestamp + offset,
                                      ...(meta ? { metadata: meta } : {}),
                                  });
                              } else {
                                  const fallbackText = `發送了表情包：${part.content}`;
                                  const meta = consumeThinkingMeta();
                                  await DB.saveMessage({
                                      ...lineFields,
                                      role: 'assistant',
                                      type: 'text',
                                      content: fallbackText,
                                      timestamp: baseTimestamp + offset,
                                      ...(meta ? { metadata: meta } : {}),
                                  });
                                  savedPreviewChunks.push(fallbackText);
                              }
                              offset += 1;
                              continue;
                          }

                          const textChunks = ChatParser.chunkText(part.content)
                              .map(chunk => ChatParser.sanitize(chunk))
                              .filter(chunk => ChatParser.hasDisplayContent(chunk));

                          for (const chunk of textChunks) {
                              const meta = consumeThinkingMeta();
                              await DB.saveMessage({
                                  ...lineFields,
                                  role: 'assistant',
                                  type: 'text',
                                  content: chunk,
                                  timestamp: baseTimestamp + offset,
                                  ...(meta ? { metadata: meta } : {}),
                              });
                              savedPreviewChunks.push(chunk);
                              offset += 1;
                          }
                      }
                  }
              }

              if (dateInvite) {
                  const inviteText = describeDateInvite(dateInvite);
                  await DB.saveMessage({
                      ...lineFields, role: 'assistant', type: 'date_invite', content: inviteText,
                      timestamp: baseTimestamp + offset, metadata: { dateInvite },
                  });
                  savedPreviewChunks.push(inviteText);
                  offset += 1;
              }

              if (charCallReq) {
                  const now = Date.now();
                  markCharCallAttempt(charId, now);
                  const ring = shouldRingNow({ now, visible: document.visibilityState === 'visible', busy: false });
                  const call: CharCallMeta = { ...charCallReq, status: ring ? 'ringing' : 'missed', at: now };
                  const callText = describeCharCall(call);
                  const messageId = await DB.saveMessage({
                      ...lineFields, role: 'assistant', type: 'char_call', content: callText,
                      timestamp: baseTimestamp + offset, metadata: { charCall: call },
                  });
                  savedPreviewChunks.push(callText);
                  offset += 1;
                  if (ring) {
                      window.dispatchEvent(new CustomEvent<IncomingCharCallDetail>(INCOMING_CHAR_CALL_EVENT, {
                          detail: { charId, messageId, mode: call.mode, reason: call.reason },
                      }));
                  }
              }

              if (blockUserReq) {
                  await DB.saveMessage({
                      ...lineFields, role: 'system', type: 'text',
                      content: blockNotes.charBlocked(char.name, userForChar(char).name || '你'),
                      timestamp: baseTimestamp + offset,
                  });
                  offset += 1;
                  window.dispatchEvent(new CustomEvent<ChatBlockChangeDetail>(CHAT_BLOCK_CHANGE_EVENT, {
                      detail: { ...lineFields, action: 'charBlock', reason: blockUserReq.reason },
                  }));
              }

              if (offset > 0) {
                  // 延遲自動回覆在背景回了用戶：跟聊天頁裡回的一樣算一輪，心聲/好感度的輪數照走。
                  // 主動找人（proactive）不是回覆用戶，不算。
                  if (isReply) {
                      tickCustomMeterTurnsForChar(char, userForChar(char), resolveCharacterMeterApi(char, currentApiConfig), (_id, patch) => updateLineRef.current(char, patch));
                  }
                  const previewSource = savedPreviewChunks.join(' ').trim();
                  const preview = previewSource.replace(/\s+/g, ' ').trim().slice(0, 120)
                      || `${char.name} sent a proactive message`;

                  // 6. Notify OS for unread badge + toast
                  window.dispatchEvent(new CustomEvent('proactive-message-sent', {
                      detail: { ...lineFields, charName: char.name, body: preview }
                  }));
              }
          } catch (err) {
              console.error(`[Proactive/Global] Error for ${char.name}:`, err);
          } finally {
              proactiveRunningRef.current = false;
              setProactiveComposingChars(prev => {
                  if (!prev[charId]) return prev;
                  const next = { ...prev };
                  delete next[charId];
                  return next;
              });
              drainQueuedProactive();
          }
      };

      // 先跟資料庫那份排程對一次、補上角色卡開著卻沒排到的，再開始看有沒有到點
      let proactiveDisposed = false;
      void ProactiveChat.restore().then(() => {
          if (proactiveDisposed) return;
          ProactiveChat.reconcile(enabledProactiveLines(charactersRef.current));
          ProactiveChat.onTrigger((charId: string) => {
              void runProactive(charId);
          });
      });

      // ── 延遲自動回覆（聊天設定 · Scenario）──
      // 待回清單在 localStorage（utils/delayedReply.ts），每 10 秒、切回前台、清單有變時各看一次。
      // 到點時用戶正看著這個角色的聊天頁 → 發事件讓聊天頁自己回（完整管線）；
      // 否則用上面這條背景路徑的回覆模式。App 被關掉期間過了點的，重新打開時第一次檢查就補回。
      // 交給了主動消息 2.0 雲端的那些（utils/delayedReplyCloud.ts）：頁面看得見時本地照樣到點先回、
      // 取消雲端那條；頁面在背景就留給雲端推播。雲端過點好一陣子還沒回，問過雲端再決定要不要本地補。
      // replyId：待回清單的鍵，主線就是 charId；非主線是 lineScheduleId
      const replyLocally = (replyId: string) => {
          const replyLine = parseLineScheduleId(replyId);
          const raw = charactersRef.current.find(c => c.id === replyLine.charId);
          const target = raw ? lineView(raw, lineFor(raw, replyLine.personaKey)) : undefined;
          if (!raw || !target?.delayedReply?.enabled) return;
          if (activeAppRef.current === AppID.Chat && activeCharIdScheduleRef.current === replyLine.charId
              && lineScheduleId(activeLineForRef.current(raw)) === replyId) {
              window.dispatchEvent(new CustomEvent(DELAYED_REPLY_DUE_EVENT, { detail: { charId: replyId } }));
          } else {
              void runProactive(replyId, 'reply');
          }
      };
      const runDueDelayedReplies = () => {
          if (isBackupRunning()) return;
          const visible = document.visibilityState === 'visible';
          takeDueDelayedRepliesForLocal(visible).forEach(replyLocally);
          if (visible) {
              void resolveOverdueCloudDelayedReplies(charactersRef.current)
                  .then(ids => ids.forEach(replyLocally))
                  .catch(e => console.warn('[延遲自動回覆] 檢查雲端回覆失敗', e));
          }
      };
      // 角色發的照片生成途中斷掉的（佔位卡還在，utils/pendingPhoto.ts）：啟動、切回前台、每分鐘各補一次
      const runPendingPhotos = () => {
          if (document.visibilityState !== 'visible' || isBackupRunning()) return;
          void retryPendingPhotos(apiConfigRef.current?.imageGenConfig).catch(e => console.warn('[PendingPhoto] 補生成失敗', e));
      };
      const pendingPhotoTimer = window.setInterval(runPendingPhotos, 60_000);
      document.addEventListener('visibilitychange', runPendingPhotos);
      runPendingPhotos();
      // 朋友圈第二批（utils/momentsAutoRuntime.ts）：新貼文排按讚留言；App 開著時每分鐘做到期的互動、看誰該自動發文
      const momentsCtx = () => ({
          characters: charactersRef.current,
          userProfile: userProfileRef.current, apiConfig: apiConfigRef.current,
          // 身份資料：同一世界裡不同身份卡是不同的人（見 plans/multi-persona-isolation-design.md）
          userProfileBase: userProfileBaseRef.current, groups: groupsRef.current,
      });
      const onMomentCreated = (e: Event) => {
          const post = (e as CustomEvent<MomentPost>).detail;
          if (post) scheduleReactionsForPost(post, momentsCtx());
      };
      // 角色拉黑用戶之後的冷靜期（utils/chatBlockRuntime.ts）：到點的角色想一次要不要解除，一輪只問一位
      const runBlockReconsider = async () => {
          const now = Date.now();
          const char = charactersRef.current.find(c => isReconsiderDue(c, now));
          if (!char?.chatBlock) return;
          const userName = userForChar(char).name || '你';
          const outcome = await runCharBlockReconsider({ char, apiConfig: apiConfigRef.current, userName, now });
          if (!outcome) return;
          const latest = charactersRef.current.find(c => c.id === char.id);
          if (!latest?.chatBlock || latest.chatBlock.since !== char.chatBlock.since) return;
          const at = Date.now();
          if (outcome.kind === 'unblock') {
              const patch = endChatBlock(latest, at);
              if (!patch) return;
              await DB.saveMessage({ charId: char.id, role: 'system', type: 'text', content: blockNotes.charUnblocked(char.name, userName, latest.chatBlock.since, at) });
              if (outcome.message) {
                  await DB.saveMessage({ charId: char.id, role: 'assistant', type: 'text', content: outcome.message });
                  window.dispatchEvent(new CustomEvent('proactive-message-sent', { detail: { charId: char.id, charName: char.name, body: outcome.message } }));
              }
              await updateCharacterRef.current(char.id, patch);
              trackEvent('角色冷静期后解除拉黑');
          } else {
              if (outcome.kind === 'failed') console.warn('[拉黑] 冷靜期判斷失敗，一小時後再試', char.name, outcome.error);
              const chatBlock = outcome.kind === 'stay'
                  ? postponeReconsider(latest.chatBlock, at)
                  : { ...latest.chatBlock, reconsiderAt: at + 3600_000 };
              await updateCharacterRef.current(char.id, { chatBlock });
          }
      };
      // 被用戶拉黑的角色，到點試著從臨時會話傳一句（utils/tempChatRuntime.ts）；今天次數用完不打 API
      let tempAttemptRunning = false;
      const runTempChatAttempt = async () => {
          if (tempAttemptRunning) return;
          const now = Date.now();
          const char = charactersRef.current.find(c => c.chatBlock?.by === 'user' && typeof c.chatBlock.tempNextAt === 'number' && c.chatBlock.tempNextAt <= now);
          if (!char?.chatBlock) return;
          tempAttemptRunning = true;
          let nextAt = nextTempAttemptAt(now);
          try {
              const result = await generateCharTempMessage({ char, apiConfig: apiConfigRef.current, userName: userForChar(char).name || '你', replying: false, now });
              if (result?.message) {
                  window.dispatchEvent(new CustomEvent(TEMP_CHAT_CHANGED_EVENT, { detail: { charId: char.id } }));
                  window.dispatchEvent(new CustomEvent('proactive-message-sent', { detail: { charId: char.id, charName: char.name, body: `[臨時會話] ${result.message}` } }));
              }
          } catch (e) {
              console.warn('[臨時會話] 角色傳話失敗，一小時後再試', char.name, e);
              nextAt = Date.now() + 3600_000;
          } finally {
              tempAttemptRunning = false;
          }
          const latest = charactersRef.current.find(c => c.id === char.id);
          if (latest?.chatBlock?.by === 'user' && latest.chatBlock.since === char.chatBlock.since) {
              await updateCharacterRef.current(char.id, { chatBlock: { ...latest.chatBlock, tempNextAt: nextAt } });
          }
      };
      const runMoments = () => {
          if (document.visibilityState !== 'visible' || isBackupRunning()) return;
          void runMomentsAutomation(momentsCtx()).catch(e => console.warn('[Moments] 自動化失敗', e));
          void runBlockReconsider().catch(e => console.warn('[拉黑] 冷靜期判斷失敗', e));
          void runTempChatAttempt().catch(e => console.warn('[臨時會話] 失敗', e));
      };
      window.addEventListener(MOMENT_CREATED_EVENT, onMomentCreated);
      const momentsTimer = window.setInterval(runMoments, 60_000);
      document.addEventListener('visibilitychange', runMoments);
      runMoments();
      const delayedReplyTimer = window.setInterval(runDueDelayedReplies, 10_000);
      const onDelayedReplyVisible = () => { if (document.visibilityState === 'visible') runDueDelayedReplies(); };
      document.addEventListener('visibilitychange', onDelayedReplyVisible);
      window.addEventListener(DELAYED_REPLY_CHANGED_EVENT, runDueDelayedReplies);
      runDueDelayedReplies();

      // 「彼方」自主登入 —— 獨立調度，複用同一批 refs 拿最新狀態
      const runVR = async (charId: string, room?: string, letterId?: string, manual?: boolean, sarActivity?: VRSARActivity) => {
          const char = charactersRef.current.find(c => c.id === charId);
          // 調度表裡還排著隊，角色卻已經不接入了（或者壓根被刪了）：這條調度不該繼續存在。
          // 就地撤掉並留一行記錄 —— 不撤的話它會一直空轉，而空轉是完全靜默的，
          // 用戶那邊只看得到「明明全關了，調用記錄還在漲」，誰也說不清是哪一邊錯了。
          if (!char || !char.vrState?.enabled || (!manual && !allowsAutomaticVR(char.vrState))) {
              VRScheduler.stop(charId);
              void logVRApiCall({
                  ts: Date.now(), charId, charName: char?.name, ok: false, ms: 0,
                  kind: 'skipped', charEnabled: !!char?.vrState?.enabled,
                  note: char?.vrState?.enabled ? '角色僅手動活動，已撤掉這條殘留調度' : char ? '角色未接入彼方，已撤掉這條殘留調度' : '角色已不存在，已撤掉這條殘留調度',
              });
              return;
          }
          if (!userProfileRef.current) return;
          let outcome: VRSessionOutcome = 'skipped';
          try {
              const result = await runVRSession({
                  char,
                  characters: charactersRef.current,
                  apiConfig: apiConfigRef.current,
                  userProfile: userProfileRef.current,
                  groups: groupsRef.current,
                   realtimeConfig: realtimeConfigRef.current,
                   memoryPalaceConfig: memoryPalaceConfigRef.current,
                   updateCharacter,
                   updateUserProfile,
                   forcedRoom: room as any,
                  forcedSARActivity: sarActivity,
                  forcedLetterId: letterId,
                  manual,
              });
              // 沒書沒歌、房間被別人佔著這些都不算帳，只有真的沒調通模型才記一筆失敗
              outcome = result.ok ? 'ok' : (result.reason === 'api-error' ? 'failed' : 'skipped');
          } catch (e) {
              console.error('[VRWorld] runVR error', e);
              outcome = 'failed';
          }

          if (!allowsAutomaticVR(charactersRef.current.find(c => c.id === charId)?.vrState)) return;
          const { tripped, streak } = VRScheduler.report(charId, outcome);
          if (!tripped) return;
          // 熔斷了：調度已經被掐掉，這裡把角色一併落回未接入，讓界面和實際跑的東西對上，
          // 免得又變成「顯示未接入、後台還在動」。用函數式更新拿最新的 vrState，
          // 別拿會話開頭那份快照寫回去，那會把這一輪剛記下的房間和時間抹掉。
          void updateCharacter(charId, prev => ({
              vrState: { ...(prev.vrState || { intervalMinutes: VR_DEFAULT_INTERVAL_MIN }), enabled: false } as any,
          }));
          void logVRApiCall({
              ts: Date.now(), charId, charName: char.name, ok: false, ms: 0,
              kind: 'tripped',
              note: `連續 ${streak} 次沒能調通模型，已暫停 ${char.name} 的自主登入`,
          });
          addToast(`${char.name} 連續 ${streak} 次沒能調通模型，已暫停 ta 在彼方的自主登入`, 'error');
      };
      // 以角色 vrState 為準對帳調度表：調度表存 localStorage、不隨備份遷移，
      // 導入備份后角色雖 enabled 但調度表為空，這裡補建/清理使其按時觸發。
      // 對帳前先跟資料庫那份對一次（小設定區存不住時，上次登入的時刻只在那裡），再開始看有沒有到點。
      void VRScheduler.restore().then(() => {
          if (proactiveDisposed) return;
          VRScheduler.onTrigger((charId: string, room?: string, letterId?: string, manual?: boolean, sarActivity?: VRSARActivity) => { void runVR(charId, room, letterId, manual, sarActivity); });
          VRScheduler.reconcile(
              charactersRef.current
                  .filter(c => allowsAutomaticVR(c.vrState))
                  .map(c => ({ charId: c.id, intervalMinutes: c.vrState?.intervalMinutes || VR_DEFAULT_INTERVAL_MIN }))
          );
      });

      // 「家園」演繹 —— 引擎跑在全局：用戶不在家園界面（可能正在和別人私聊）時，
      // 觀測/離線 tick 觸發的一輪鏈式演繹照樣完成並注入 world_card。
      const runWorld = async (worldId: string, trigger: 'observe' | 'tick') => {
          if (!userProfileRef.current) return;
          try {
              const world = await DB.getWorld(worldId);
              if (!world) return;
              await runWorldEpisode({
                  world,
                  characters: charactersRef.current,
                  apiConfig: apiConfigRef.current,
                  userProfile: userProfileRef.current,
                  groups: groupsRef.current,
                  realtimeConfig: realtimeConfigRef.current,
                  memoryPalaceConfig: memoryPalaceConfigRef.current,
                  trigger,
              });
          } catch (e) {
              console.error('[WorldHome] runWorld error', e);
          }
      };

      // 單個角色重 roll（家園 WorldView 派發 world-reroll-request 事件，帶 worldId/charId/direction）
      const onRerollRequest = async (e: Event) => {
          const d = (e as CustomEvent).detail || {};
          if (!d.worldId || !d.charId || !userProfileRef.current) return;
          try {
              const world = await DB.getWorld(d.worldId);
              if (!world) return;
              const result = await rerollWorldCharBeat({
                  world,
                  characters: charactersRef.current,
                  apiConfig: apiConfigRef.current,
                  userProfile: userProfileRef.current,
                  groups: groupsRef.current,
                  realtimeConfig: realtimeConfigRef.current,
                  memoryPalaceConfig: memoryPalaceConfigRef.current,
                  trigger: 'observe',
                  episodeId: d.episodeId,
                  charId: d.charId,
                  direction: d.direction,
              });
              // 重演會原地替換聊天裡的觀測卡片：刷新聊天、打髒雲端快照，並告訴用戶結果（上游 2026-09-20）
              if (result.ok) {
                  setLastMsgTimestamp(Date.now());
                  const char = charactersRef.current.find(c => c.id === d.charId);
                  if (char) markAmsgStateDirty({ char, userProfile: userProfileRef.current, groups: groupsRef.current, realtimeConfig: realtimeConfigRef.current });
                  addToast('重演已保存，劇情、私信、羈絆和伏筆已同步', 'success');
              } else {
                  addToast(result.reason === 'not-latest' ? '已有新的觀測，請刷新後重演最新一段' : result.reason === 'archived' ? '這一段已結卷歸檔，不能單獨重演' : '重演未保存，原記錄已保留，請重試', 'error');
              }
          } catch (err) {
              console.error('[WorldHome] reroll error', err);
          }
      };
      window.addEventListener('world-reroll-request', onRerollRequest as EventListener);
      // 整段重演（家園 WorldView 派發 world-reroll-all-request，帶 worldId/episodeId/direction）
      const onRerollAllRequest = async (e: Event) => {
          const d = (e as CustomEvent).detail || {};
          if (!d.worldId || !userProfileRef.current) return;
          try {
              const world = await DB.getWorld(d.worldId);
              if (!world) return;
              const result = await rerollWorldEpisodeAll({
                  world,
                  characters: charactersRef.current,
                  apiConfig: apiConfigRef.current,
                  userProfile: userProfileRef.current,
                  groups: groupsRef.current,
                  realtimeConfig: realtimeConfigRef.current,
                  memoryPalaceConfig: memoryPalaceConfigRef.current,
                  trigger: 'observe',
                  episodeId: d.episodeId,
                  direction: d.direction,
              });
              if (result.ok) {
                  setLastMsgTimestamp(Date.now());
                  for (const id of world.memberIds) {
                      const char = charactersRef.current.find(c => c.id === id);
                      if (char) markAmsgStateDirty({ char, userProfile: userProfileRef.current, groups: groupsRef.current, realtimeConfig: realtimeConfigRef.current });
                  }
                  const failed = result.episode?.failedCharIds?.length || 0;
                  addToast(failed > 0 ? `重演已保存，有 ${failed} 個角色沒演出來，可以單獨重新生成` : '整段重演已保存，劇情、私信、羈絆和伏筆已同步', failed > 0 ? 'info' : 'success');
              } else {
                  addToast(result.reason === 'not-latest' ? '已有新的觀測，請刷新後重演最新一段' : result.reason === 'archived' ? '這一段已結卷歸檔，不能重演' : '重演未保存，原記錄已保留，請重試', 'error');
              }
          } catch (err) {
              console.error('[WorldHome] reroll-all error', err);
          }
      };
      window.addEventListener('world-reroll-all-request', onRerollAllRequest as EventListener);
      // 調度表存 localStorage 不隨備份遷移，按 IndexedDB 裡的世界配置對帳。
      // 跟彼方一樣，先把資料庫那份對回來（今天哪幾段演過了），再開始看有沒有到點。
      void WorldScheduler.restore()
          .then(() => {
              if (proactiveDisposed) return [];
              WorldScheduler.onTrigger((worldId, trigger) => { void runWorld(worldId, trigger); });
              return DB.getWorlds();
          })
          .then(async worlds => {
              if (proactiveDisposed) return;
              // 舊存檔（一天三段制）→ 四段制（含凌晨）一次性遷移並寫回
              for (const w of worlds) {
                  if (migrateWorldDaySegs(w)) await DB.saveWorld(w).catch(() => {});
              }
              WorldScheduler.reconcile(toTickEntries(worlds));
          })
          .catch(() => {});

      return () => {
          // Cleanup: detach proactive listeners when OSContext unmounts (unlikely but safe)
          proactiveDisposed = true;
          ProactiveChat.onTrigger(() => {});
          window.clearInterval(delayedReplyTimer);
          window.clearInterval(pendingPhotoTimer);
          document.removeEventListener('visibilitychange', runPendingPhotos);
          window.removeEventListener(MOMENT_CREATED_EVENT, onMomentCreated);
          window.clearInterval(momentsTimer);
          document.removeEventListener('visibilitychange', runMoments);
          document.removeEventListener('visibilitychange', onDelayedReplyVisible);
          window.removeEventListener(DELAYED_REPLY_CHANGED_EVENT, runDueDelayedReplies);
          VRScheduler.onTrigger(() => {});
          WorldScheduler.onTrigger(() => {});
          window.removeEventListener('world-reroll-request', onRerollRequest as EventListener);
          window.removeEventListener('world-reroll-all-request', onRerollAllRequest as EventListener);
      };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDataLoaded]);

  // ─── utils 層直寫 DB 後的內存回灌 ───
  // 這兩條路都在 React 之外把角色寫進了 IndexedDB。不回灌的話內存裡那份角色停在舊值，
  // 之後隨便哪個 updateCharacter 都會拿舊內存合併寫回，把剛寫進去的東西反向抹掉
  // （情緒 buff 早就踩過這個坑，見上面 buffSyncHandler 的註釋），雲端快照也跟著停格。
  useEffect(() => {
      // 角色自排後續任務被採納（「湯燉上了，兩小時後叫你」）：任務清單隻落在 DB，
      // React 不知情會同時斷掉 presence 門、打髒門和麵板上的待觸發清單三條線。
      const tasksAdoptedHandler = (e: Event) => {
          const cloudId = ((e as CustomEvent).detail || {}).charId as string | undefined;
          if (!cloudId) return;
          // 雲端 id 可能是某條關係線的：那條線的任務清單存在 lines[pk] 裡
          const line = cloudLine(cloudId);
          const charId = line.charId;
          void DB.getAllCharacters().then(all => {
              const fresh = all.find(c => c.id === charId);
              if (!fresh) return;
              setCharacters(prev => prev.map(c => {
                  if (c.id !== charId) return c;
                  // 只把 activeMsg2Config 這一個字段搬回來：整對象覆蓋會讓內存裡其它更新的
                  // 字段（比如同一時刻剛落地的情緒）倒退，反過來用舊內存整對象寫 DB 又會把
                  // 剛採納的任務清單抹掉。
                  const pk = line.personaKey;
                  const next = normalizeCharacterImpression(pk
                      ? { ...c, lines: { ...(c.lines || {}), [pk]: { ...(c.lines?.[pk] || {}), activeMsg2Config: fresh.lines?.[pk]?.activeMsg2Config } } }
                      : { ...c, activeMsg2Config: fresh.activeMsg2Config });
                  const view = lineView(next, line);
                  markAmsgStateDirty({
                      char: view,
                      userProfile: userForChar(view),
                      groups: groupsRef.current,
                      realtimeConfig: realtimeConfigRef.current,
                  });
                  return next;
              }));
          }).catch(() => {});
      };

      // 聽歌時角色把歌加進自己的歌單（MusicContext 直寫 DB）：歌單進 fire_pack，
      // 不打髒角色到點還以為那首歌沒收藏過。
      const musicProfileSyncHandler = (e: Event) => {
          const detail = ((e as CustomEvent).detail || {}) as { charId?: string; musicProfile?: CharacterProfile['musicProfile'] };
          const { charId, musicProfile } = detail;
          if (!charId || !musicProfile) return;
          setCharacters(prev => prev.map(c => {
              if (c.id !== charId) return c;
              const next = normalizeCharacterImpression({ ...c, musicProfile });
              markAmsgStateDirty({
                  char: next,
                  userProfile: userForChar(next),
                  groups: groupsRef.current,
                  realtimeConfig: realtimeConfigRef.current,
              });
              return next;
          }));
      };

      // Push / 彼方 / 家園等 React 外入口完成全自動記憶雙寫後，只把增量搬回內存。
      // 再基於當前 state 保存一次，堵住後台 DB 寫入和前台角色更新同時發生時的反向覆蓋。
      const memoryAutoArchiveSyncHandler = (e: Event) => {
          const detail = ((e as CustomEvent).detail || {}) as MemoryAutoArchiveSyncDetail;
          if (!detail.charId) return;
          setCharacters(prev => prev.map(character => {
              if (character.id !== detail.charId) return character;
              const nextMemories = detail.fragments.length > 0
                  ? mergePalaceFragmentsIntoMemories(character.memories || [], detail.fragments)
                  : (character.memories || []);
              const currentHide = character.hideBeforeMessageId || 0;
              const nextHide = Math.max(currentHide, detail.hideBeforeMessageId || 0);
              if (nextMemories === character.memories && nextHide === currentHide) return character;
              const next = normalizeCharacterImpression({
                  ...character,
                  memories: nextMemories,
                  ...(nextHide > currentHide ? { hideBeforeMessageId: nextHide } : {}),
              });
              DB.saveCharacter(next).then(() => {
                  markAmsgStateDirty({
                      char: next,
                      userProfile: userForChar(next),
                      groups: groupsRef.current,
                      realtimeConfig: realtimeConfigRef.current,
                  });
              }).catch(error => console.warn('[AutoArchive] state sync save failed', error));
              return next;
          }));
      };

      window.addEventListener('amsg2-tasks-adopted', tasksAdoptedHandler);
      const linkedArchiveDeletedHandler = (event: Event) => {
          const detail = (event as CustomEvent<LinkedArchiveDeletionDetail>).detail;
          if (!detail?.charId || !detail.nodeId || !['delete', 'keep'].includes(detail.choice)) return;
          setCharacters(previous => previous.map(character => {
              if (character.id !== detail.charId) return character;
              const next = { ...character, memories: applyLinkedArchiveDeletion(character.memories || [], detail.nodeId, detail.choice) };
              // The deletion transaction already persisted this delta. Refresh context/cloud state only.
              markAmsgStateDirty({ char: next, userProfile: userForChar(next), groups: groupsRef.current, realtimeConfig: realtimeConfigRef.current });
              return next;
          }));
      };
      window.addEventListener(LINKED_ARCHIVE_DELETED, linkedArchiveDeletedHandler);
      window.addEventListener('char-music-profile-updated', musicProfileSyncHandler);
      window.addEventListener(MEMORY_AUTO_ARCHIVE_SYNC_EVENT, memoryAutoArchiveSyncHandler);
      return () => {
          window.removeEventListener('amsg2-tasks-adopted', tasksAdoptedHandler);
          window.removeEventListener(LINKED_ARCHIVE_DELETED, linkedArchiveDeletedHandler);
          window.removeEventListener('char-music-profile-updated', musicProfileSyncHandler);
          window.removeEventListener(MEMORY_AUTO_ARCHIVE_SYNC_EVENT, memoryAutoArchiveSyncHandler);
      };
  }, []);

  // 舊版本曾在 Push 後處理裡只寫宮殿、沒寫神經鏈接。每個角色升級後保守修一次：
  // 只補“最後一條 palace 日誌之後整天完全空白”的聊天提取節點，不調 API、不動水位線。
  useEffect(() => {
      if (!isDataLoaded) return;
      let cancelled = false;
      const runRepair = async () => {
          const enabledCharacters = characters.filter(character => (
              character.memoryPalaceEnabled && character.autoArchiveEnabled
          ));
          for (const character of enabledCharacters) {
              if (cancelled) return;
              const marker = `mp_autoArchiveDualWriteRepair_v1_${character.id}`;
              if (localStorage.getItem(marker) === '1') continue;
              try {
                  await repairMissingAutoArchiveMemories(character.id);
                  if (!cancelled) localStorage.setItem(marker, '1');
              } catch (error) {
                  console.warn('[AutoArchiveRepair] failed', character.id, error);
              }
          }
      };
      void runRepair();
      return () => { cancelled = true; };
  // 只在本次數據初始化完成時執行；後續新數據走已修復的統一雙寫入口。
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDataLoaded]);

  const updateTheme = async (updates: Partial<OSTheme>) => {
    const { wallpaper, lockWallpaper, launcherWidgetImage, launcherWidgets, desktopDecorations, customFont, ...styleUpdates } = updates;
    // Legacy slots are banned — never let them enter state, regardless of caller intent.
    const sanitizedWidgets = launcherWidgets !== undefined
        ? Object.fromEntries(Object.entries(launcherWidgets).filter(([k]) => k !== 'bl' && k !== 'br'))
        : undefined;
    // 裝扮模板（plans/decoration-app.md）：別處改了全局的聊天裝扮欄位就解除綁定
    const sanitizedUpdates: Partial<OSTheme> = { ...detachThemePatch(theme, updates), launcherWidgetImage: undefined };
    if (sanitizedWidgets !== undefined) sanitizedUpdates.launcherWidgets = sanitizedWidgets;
    const newTheme = { ...theme, ...sanitizedUpdates, launcherWidgetImage: undefined };
    if (newTheme.launcherWidgets) {
        const w = { ...newTheme.launcherWidgets };
        delete w['bl'];
        delete w['br'];
        newTheme.launcherWidgets = Object.keys(w).length > 0 ? w : undefined;
    }
    // 壁紙改存 Blob：把指針（令牌）落庫並解析成可渲染 url 後再進 state。
    // theme.wallpaper 在內存裡始終是能直接喂 CSS 的值（objectURL / http / 漸變），
    // 不是 blobref 令牌。
    if (wallpaper !== undefined) {
        const legacyWallpaper = isLegacyDefaultWallpaper(wallpaper);
        const preserveNostalgia = shouldPreserveLegacyDefaultWallpaper(wallpaper, newTheme.desktopVariant);
        newTheme.wallpaper = await resolveWallpaperStoredValue(wallpaper, preserveNostalgia);
        if (legacyWallpaper && !preserveNostalgia) Object.assign(newTheme, migrateLegacyDefaultPalette(newTheme));
    }
    if ('lockWallpaper' in updates) {
        newTheme.lockWallpaper = await resolveLockWallpaperStoredValue(lockWallpaper);
    }
    setTheme(newTheme);

    // Legacy single-image asset is permanently banned — always delete, never save.
    await DB.deleteAsset('launcherWidgetImage');

    // Save widget images to IndexedDB (each slot is a separate asset)
    // 值是 blobref 令牌（寫端見 apps/Appearance.tsx 的 handleWidgetUpload），一律原樣落庫。
    // 別按 data: 前綴挑著存——令牌不帶這個前綴，挑的結果是這張圖只剩 localStorage 一份，
    // 啟動時 assets 那份是空的、界面上小組件直接沒了。
    if (launcherWidgets !== undefined) {
        for (const slot of LAUNCHER_WIDGET_SLOTS) {
            const val = sanitizedWidgets?.[slot];
            if (val) {
                await DB.saveAsset(`widget_${slot}`, val);
            } else {
                await DB.deleteAsset(`widget_${slot}`);
            }
        }
        // Always purge deprecated slot assets so old data can never resurface.
        await DB.deleteAsset('widget_bl');
        await DB.deleteAsset('widget_br');
    }

    // Save desktop decoration images to IndexedDB
    if (desktopDecorations !== undefined) {
        // Clean up old decoration assets first
        const allAssets = await DB.getAllAssets();
        const oldDecoKeys = allAssets.filter(a => a.id.startsWith('deco_')).map(a => a.id);
        for (const key of oldDecoKeys) {
            await DB.deleteAsset(key);
        }
        // Save new decoration images
        if (desktopDecorations) {
            for (const deco of desktopDecorations) {
                if (deco.content && deco.content.startsWith('data:') && deco.type === 'image') {
                    await DB.saveAsset(`deco_${deco.id}`, deco.content);
                }
            }
        }
    }

    // Logic for Font: Differentiate between Data URI (Blob) and URL (Web Font)
    // Use `in` check so an explicit `customFont: undefined` (user-initiated reset)
    // still triggers the reset branch — `customFont !== undefined` would skip it.
    if ('customFont' in updates) {
        if (customFont && customFont.startsWith('data:')) {
            // Blob: Save to DB, Apply
            await DB.saveAsset('custom_font_data', customFont);
            applyCustomFont(customFont);
        } else if (customFont && (customFont.startsWith('http') || customFont.startsWith('https'))) {
            // Web URL: Clear Blob from DB, Apply, Save to LS (via cleanTheme below)
            await DB.deleteAsset('custom_font_data');
            applyCustomFont(customFont);
        } else {
            // Reset
            await DB.deleteAsset('custom_font_data');
            applyCustomFont(undefined);
        }
    }

    // Save lightweight settings to LocalStorage (strip data URIs & blob object URLs)
    // blob: objectURL 是本次會話臨時的，重啟後失效——不能進 LS，清空讓加載路徑從 assets 重新解析。
    const lsTheme = { ...newTheme };
    if (lsTheme.wallpaper && (lsTheme.wallpaper.startsWith('data:') || lsTheme.wallpaper.startsWith('blob:'))) lsTheme.wallpaper = '';
    if (lsTheme.lockWallpaper && (lsTheme.lockWallpaper.startsWith('data:') || lsTheme.lockWallpaper.startsWith('blob:'))) lsTheme.lockWallpaper = undefined;
    // Banned legacy field — never persist.
    lsTheme.launcherWidgetImage = undefined;
    // Strip data URIs and deprecated slots from widgets for LS
    if (lsTheme.launcherWidgets) {
        const cleanWidgets: Record<string, string> = {};
        for (const [k, v] of Object.entries(lsTheme.launcherWidgets)) {
            if (k === 'bl' || k === 'br') continue;
            cleanWidgets[k] = (v && v.startsWith('data:')) ? '' : v;
        }
        lsTheme.launcherWidgets = cleanWidgets;
    }

    // Strip data URIs from desktop decorations for LS
    if (lsTheme.desktopDecorations) {
        lsTheme.desktopDecorations = lsTheme.desktopDecorations.map(d => ({
            ...d,
            content: (d.content && d.content.startsWith('data:') && d.type === 'image') ? '' : d.content
        }));
    }

    // Clear data URI font from LS, keep URL font
    if (lsTheme.customFont && lsTheme.customFont.startsWith('data:')) lsTheme.customFont = '';

    try {
        localStorage.setItem('os_theme', JSON.stringify(lsTheme));
    } catch (e) {
        // quota 滿時靜默失敗 = 用戶這次看著正常、下次啟動主題回初始。必須讓用戶知道。
        console.warn('[updateTheme] localStorage 寫入失敗', e);
        addToast('主題沒能保存到本地（存儲空間可能已滿），重啟後可能會還原', 'error');
    }
  };
  const updateApiConfig = (updates: Partial<APIConfig>) => { const newConfig = normalizeApiConfig({ ...apiConfig, ...updates }); setApiConfig(newConfig); localStorage.setItem('os_api_config', JSON.stringify(newConfig)); };
  const updateRealtimeConfig = (updates: Partial<RealtimeConfig>) => { const newConfig = { ...realtimeConfig, ...updates }; setRealtimeConfig(newConfig); localStorage.setItem('os_realtime_config', JSON.stringify(newConfig)); };

  // Cloud Backup functions
  const updateCloudBackupConfig = (updates: Partial<CloudBackupConfig>) => {
      const newConfig = { ...cloudBackupConfig, ...updates };
      setCloudBackupConfig(newConfig);
      localStorage.setItem('os_cloud_backup_config', JSON.stringify(newConfig));
  };

  // Backup provider router — picks the right client module based on
  // cloudBackupConfig.provider ('github' or 'webdav', defaulting to webdav
  // for back-compat with users who configured before the GitHub option).
  const loadBackupProvider = async () => {
      if (cloudBackupConfig.provider === 'github') {
          return await import('../utils/githubClient');
      }
      return await import('../utils/webdavClient');
  };

  const cloudBackupToWebDAV = async (mode: 'text_only' | 'media_only' | 'full') => {
      const { uploadBackup, cleanupOldBackups } = await loadBackupProvider();
      try {
          setSysOperation({ status: 'processing', message: '正在打包備份數據...', progress: 0 });
          const blob = await exportSystem(mode);

          setSysOperation({ status: 'processing', message: '正在上傳到雲端...', progress: 50 });
          // 上傳途中分頁也可能被關掉：字條接著留（utils/backupRunState.ts）
          beginBackupRun({ mode, sink: preferredBackupSink(), phase: 'upload', percent: 50 });
          const filename = `Sully_Backup_${mode}_${Date.now()}.zip`;
          const result = await uploadBackup(cloudBackupConfig, blob, filename, (pct) => {
              setSysOperation(prev => ({ ...prev, message: `上傳中 ${pct}%...`, progress: 50 + pct * 0.45 }));
              updateBackupRun({ phase: 'upload', percent: 50 + pct * 0.45 });
          });
          endBackupRun();
          // 上傳完，磁碟上那份暫存檔用不到了
          void clearBackupTempFiles({ prefixes: ['backup-'] });

          if (!result.ok) {
              throw new Error(result.message);
          }

          // Update last backup time
          updateCloudBackupConfig({ lastBackupTime: Date.now(), lastBackupSize: blob.size });

          // Cleanup old backups (keep latest 5)
          await cleanupOldBackups(cloudBackupConfig, 5).catch(() => {});

          setSysOperation({ status: 'idle', message: '', progress: 100 });
          addToast('雲端備份完成', 'success');
          // provider / mode 都是代碼裡寫死的枚舉；連接地址、帳號、錯誤原文一概不帶。
          trackEvent('上传备份到云端', {
              provider: cloudBackupConfig.provider === 'github' ? 'github' : 'webdav',
              mode,
              result: '成功',
          });
      } catch (e: any) {
          endBackupRun();
          void clearBackupTempFiles({ prefixes: ['backup-'] });
          setSysOperation({ status: 'idle', message: '', progress: 0 });
          if (isBackupCancelled(e)) { addToast('已取消雲端備份', 'info'); return; }
          addToast(`雲端備份失敗: ${e.message}`, 'error');
          trackEvent('上传备份到云端', {
              provider: cloudBackupConfig.provider === 'github' ? 'github' : 'webdav',
              mode,
              result: '失败',
          });
          throw e;
      }
  };

  const cloudRestoreFromWebDAV = async (file: CloudBackupFile) => {
      const { downloadBackup } = await loadBackupProvider();
      try {
          setSysOperation({ status: 'processing', message: '正在從雲端下載...', progress: 0 });
          // 下載回來的檔在磁碟上的暫存區，還原做完之前不能被清掉（utils/backupRunState.ts）
          beginRestoreRun();
          await clearBackupTempFiles({ prefixes: ['restore-download-', 'import-spill-'], olderThanMs: 10 * 60 * 1000 });
          const blob = await downloadBackup(cloudBackupConfig, file, (pct) => {
              setSysOperation(prev => ({ ...prev, message: `下載中 ${pct}%...`, progress: pct * 0.5 }));
          }, createRestoreDownloadStore);

          if (!blob) throw new Error('下載失敗');

          setSysOperation({ status: 'processing', message: '正在恢復數據...', progress: 50 });
          const zipFile = new File([blob], file.name, { type: 'application/zip' });
          await importSystem(zipFile);
      } catch (e: any) {
          endRestoreRun();
          void clearBackupTempFiles({ prefixes: ['restore-download-', 'import-spill-'] });
          setSysOperation({ status: 'idle', message: '', progress: 0 });
          addToast(`雲端恢復失敗: ${e.message}`, 'error');
          throw e;
      }
  };

  const listCloudBackups = async (): Promise<CloudBackupFile[]> => {
      const { listBackups } = await loadBackupProvider();
      return listBackups(cloudBackupConfig);
  };

  const updateMemoryPalaceConfig = (updates: Partial<MemoryPalaceGlobalConfig>) => {
    // 從 ref 取最新的：備援鏈頁一次動作可能連改兩回（存預設＋排進鏈），用閉包裡的舊值第二回會蓋掉第一回
    const prev = memoryPalaceConfigRef.current || memoryPalaceConfig;
    const newConfig = normalizeMemoryPalaceConfig({
      ...prev,
      ...updates,
      embedding: { ...prev.embedding, ...(updates.embedding || {}) },
      lightLLM: { ...prev.lightLLM, ...(updates.lightLLM || {}) },
      rerank: { ...prev.rerank, ...(updates.rerank || {}) },
      featureFlags: { ...prev.featureFlags, ...(updates.featureFlags || {}) },
    });
    memoryPalaceConfigRef.current = newConfig;
    setMemoryPalaceConfig(newConfig);
    localStorage.setItem('os_memory_palace_config', JSON.stringify(newConfig));
  };

  // 情緒 API 同步到所有角色：API 字段（baseUrl/apiKey/model）所有角色共用，
  // 各角色自身的 enabled 標誌保持不變。
  // 注意：與記憶宮殿副 API（memoryPalaceConfig.lightLLM）完全獨立，兩者各管各的。
  const syncEmotionApiToAllCharacters = (api: { baseUrl: string; apiKey: string; model: string } | undefined) => {
    setCharacters(prev => {
      const updated = prev.map(c => {
        const prevEmotion = c.emotionConfig;
        const nextEmotion = {
          enabled: !!prevEmotion?.enabled,
          ...(api && api.baseUrl ? { api: { baseUrl: api.baseUrl, apiKey: api.apiKey, model: api.model } } : {}),
        };
        const next = normalizeCharacterImpression({ ...c, emotionConfig: nextEmotion });
        DB.saveCharacter(next);
        return next;
      });
      return updated;
    });
  };
  const updateRemoteVectorConfig = (updates: Partial<typeof defaultRemoteVectorConfig>) => {
    const newConfig = { ...remoteVectorConfig, ...updates };
    setRemoteVectorConfig(newConfig);
    localStorage.setItem('os_remote_vector_config', JSON.stringify(newConfig));
  };
  const saveModels = (models: string[]) => {
      const safeModels = normalizeModelIds(models);
      setAvailableModels(safeModels);
      localStorage.setItem('os_available_models', JSON.stringify(safeModels));
  };
  const addApiPreset = (name: string, config: APIConfig) => { setApiPresets(prev => { const next = [...prev, normalizeApiPreset({ id: Date.now().toString(), name, config })]; localStorage.setItem('os_api_presets', JSON.stringify(next)); return next; }); };
  const updateApiPreset = (id: string, name: string, config: APIConfig) => { setApiPresets(prev => { const next = prev.map(p => p.id === id ? normalizeApiPreset({ ...p, name, config }) : p); localStorage.setItem('os_api_presets', JSON.stringify(next)); return next; }); };
  const removeApiPreset = (id: string) => { setApiPresets(prev => { const next = prev.filter(p => p.id !== id); localStorage.setItem('os_api_presets', JSON.stringify(next)); return next; }); };
  const savePresets = (presets: ApiPreset[]) => { const normalized = presets.map(normalizeApiPreset); setApiPresets(normalized); localStorage.setItem('os_api_presets', JSON.stringify(normalized)); };
  const addCharacter = async () => {
    const name = 'New Character';
    // 默認開啟 emotionConfig.enabled，讓"開日程 = 開情緒"這條隱含約定對新角色也成立。
    // 真正的閘門是 (isScheduleFeatureOn && emotionConfig.enabled)，schedule 沒開
    // 時副 API 不會觸發，所以這裡默認 true 安全。
    // 注意：memoryPalaceEnabled 不在這裡默認開 —— 那是用戶在記憶宮殿 App 顯式 opt-in
    // 的功能，自動開會替用戶決策。
    const newChar: CharacterProfile = {
      id: `char-${Date.now()}`,
      name,
      avatar: generateAvatar(name),
      description: '點擊編輯設定...',
      systemPrompt: '',
      memories: [],
      contextLimit: DEFAULT_MANUAL_CONTEXT_LIMIT,
      contextRangeMode: 'manual',
      contextRangePolicyVersion: CONTEXT_RANGE_POLICY_VERSION,
      emotionConfig: { enabled: true },
      // 建立的當下就認識你現在用的那張身份卡（不然要等下次開 App 才補，這段期間誰都不認識它）
      primaryPersonaKey: globalPersonaKey(userProfileBase),
      knownPersonaKeys: [globalPersonaKey(userProfileBase)],
    };
    setCharacters(prev => [...prev, newChar]);
    setActiveCharacterId(newChar.id);
    await DB.saveCharacter(newChar);
    return newChar;
  };
  const updateCharacter = async (id: string, updates: Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>)) => {
    setCharacters(prev => {
      // 裝扮模板：改了裝扮欄位（又不是模板自己寫的）就解除綁定，變「自訂」
      const updated = prev.map(c => c.id === id ? normalizeCharacterImpression({ ...c, ...detachCharacterPatch(c, typeof updates === 'function' ? updates(c) : updates) }) : c);
      const target = updated.find(c => c.id === id);
      if (target) {
        const before = prev.find(c => c.id === id);
        // 落庫成功後給 amsg2 雲端快照打髒：改人設 / 改記憶 / 面板取消任務等所有落庫路徑都
        // 匯到這裡，不打的話雲端 fire_pack 停在上一輪聊天，角色到點拿舊世界說話。
        // markDirty 內部自帶「沒開 2.0 / 沒掛 AI 任務就 return」的門，普通角色零成本。
        DB.saveCharacter(target).then(() => {
          // 關係線：存過自己那份 2.0 設定的線在雲端各有一份上下文（utils/amsgCloudLine.ts），一起打髒
          const views = cloudLineViewsOf(target);
          for (const view of views) {
            markAmsgStateDirty({
              char: view,
              userProfile: view === target ? userProfile : resolveUserProfileForChar(userProfileBaseRef.current, view),
              groups, realtimeConfig,
            });
          }
          // 時區和名字是另一條路：它們凍在遠端任務行裡，fire_pack 刷新蓋不到。
          // 上游按任務行的 tzId 推進循環任務的下次觸發時刻；fixed 模式的推送標題也直接
          // 讀任務行的 contactName。只刷真的變了的那幾項，別搭別的操作的便車。
          const timeZone = resolveCharTimeZone(before) !== resolveCharTimeZone(target);
          const contactName = !!before && before.name !== target.name;
          if (timeZone || contactName) {
            for (const view of views) {
              ActiveMsgClient.refreshCharPendingTaskRow(view, { timeZone, contactName }).catch((error) => {
                console.warn('[amsg2] 角色資料變更後刷新遠端任務行失敗', target.id, error);
              });
            }
          }
        });
      }
      return updated;
    });
  };

  const [personaLinesEnabled, setPersonaLinesEnabled] = useState(() => isPersonaLinesEnabled());

  // NPC 搬成配角（關係線第 6 批 6b，utils/npcMigration.ts）：資料載入完、還有沒搬的就搬一次。
  // npcs 只放還沒搬的、只給搬家用（舊 NPC 的編輯頁和專用路徑已拿掉，plans/npc-cleanup.md）；舊表留著當備份。
  const npcMigratingRef = useRef(false);
  useEffect(() => {
      if (!personaLinesEnabled || !isDataLoaded || !npcs.length || npcMigratingRef.current) return;
      npcMigratingRef.current = true;
      (async () => {
          try {
              const r = await runNpcMigration({ npcs, characters: charactersRef.current, profileBase: userProfileBaseRef.current, groups: groupsRef.current });
              const byId = new Map([...r.added, ...r.updatedChars].map(c => [c.id, c]));
              setCharacters(prev => {
                  const merged = prev.map(c => byId.get(c.id) || c);
                  const fresh = [...byId.values()].filter(c => !prev.some(p => p.id === c.id));
                  return [...merged, ...fresh];
              });
              if (r.groups.length) {
                  const g = new Map(r.groups.map(x => [x.id, x]));
                  setGroups(prev => prev.map(x => g.get(x.id) || x));
              }
              const moved = new Set(r.movedIds);
              setNpcs(prev => prev.filter(n => !moved.has(n.id)));
              if (r.movedIds.length) addToast(`${r.movedIds.length} 個 NPC 搬成配角了，在神經鏈接的「配角」分頁`, 'success');
          } catch (e) {
              console.error('[NPC 搬家] 失敗，下次打開再試', e);
          } finally {
              npcMigratingRef.current = false;
          }
      })();
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personaLinesEnabled, isDataLoaded, npcs.length]);

  // 舊劇情搬進見面（plans/meeting-merge.md 第 6 批）：資料載入完、NPC 搬完（劇情的 npcIds 換成了配角）之後跑一次。
  // 每齣一個交易、搬過的不碰；還原了搬家前的備份會再搬一次（還原完會重開，這裡跟著重跑）。
  const theaterMigratedRef = useRef(false);
  useEffect(() => {
      if (!isDataLoaded || (personaLinesEnabled && npcs.length) || theaterMigratedRef.current) return;
      theaterMigratedRef.current = true;
      void migrateOldTheaters({ characters: charactersRef.current, profileBase: userProfileBaseRef.current })
          .then(r => {
              if (r.failed.length) theaterMigratedRef.current = false;
              if (r.migrated.length) addToast(`${r.migrated.length} 齣舊劇情搬進見面了，在見面記錄裡接著演`, 'success');
          })
          .catch(e => { theaterMigratedRef.current = false; console.warn('[劇情搬家] 失敗，下次再試', e); });
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personaLinesEnabled, isDataLoaded, npcs.length]);

  // 查手機裡已有的真角色對話搬進角色私聊線（6c）：預覽開著、資料載入完、NPC 搬完之後跑一次（每對只搬一次，搬過的線不碰）
  const pairMigratedRef = useRef(false);
  useEffect(() => {
      if (!personaLinesEnabled || !isDataLoaded || npcs.length || pairMigratedRef.current) return;
      pairMigratedRef.current = true;
      void migratePhoneChatsToPairLines(charactersRef.current)
          .then(n => { if (n) console.log(`[角色私聊] 把 ${n} 段查手機裡的對話搬進角色私聊了`); })
          .catch(e => { pairMigratedRef.current = false; console.warn('[角色私聊] 舊對話搬家失敗，下次再試', e); });
      // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [personaLinesEnabled, isDataLoaded, npcs.length]);
  useEffect(() => {
    const sync = () => setPersonaLinesEnabled(isPersonaLinesEnabled());
    const offFlags = subscribeDevDebugFlags(sync);
    const offAvail = subscribeDevDebugAvailability(sync);
    return () => { offFlags(); offAvail(); };
  }, []);

  const activeLineFor = useCallback((char: CharacterProfile): ChatLine => {
    if (!personaLinesEnabled) return primaryLine(char.id);
    const key = globalPersonaKey(userProfileBase);
    return char.knownPersonaKeys?.includes(key) ? lineFor(char, key) : primaryLine(char.id);
  }, [userProfileBase, personaLinesEnabled]);

  const activeLineForRef = useRef(activeLineFor);
  activeLineForRef.current = activeLineFor;

  const updateLine = (charView: Pick<CharacterProfile, 'id'>, updates: Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>)) => {
    const line = lineOf(charView);
    if (isPrimaryLine(line)) { updateCharacter(charView.id, updates); return; }
    updateCharacter(charView.id, prev => {
      const view = lineView(prev, line);
      const patch = detachCharacterPatch(view, typeof updates === 'function' ? updates(view) : updates);
      return linePatchForChar(prev, line, patch);
    });
  };

  // 角色在聊天裡用 [[ACTION:RELATIONSHIP|…]] 改了「角色認為的關係」：後處理那邊拿不到
  // updateCharacter，發事件過來由這裡寫回（見 utils/chatRelationship.ts）。走 ref 拿最新的
  // updateCharacter，免得打髒雲端快照時用到第一次渲染時的舊 userProfile。
  const updateCharacterRef = useRef(updateCharacter);

  const addCharacters = async (chars: CharacterProfile[]) => {
      if (!chars.length) return;
      for (const c of chars) await DB.saveCharacter(c);
      setCharacters(prev => [...prev, ...chars.filter(c => !prev.some(p => p.id === c.id))]);
  };
  const addCharactersRef = useRef(addCharacters);
  addCharactersRef.current = addCharacters;

  const setCharBenched = async (id: string, benched: boolean) => {
      const char = charactersRef.current.find(c => c.id === id);
      if (!char || !!char.benchedAt === benched) return;
      // 小號跟著本人（關係線第 7 批）：本人下戲／叫回來，小號一起
      for (const alt of charactersRef.current.filter(c => c.altOf === id)) void setCharBenched(alt.id, benched);
      const now = Date.now();
      if (benched) {
          updateCharacter(id, { benchedAt: now });
          // 共用線下故事那份留底（dateOfflinePause）；本來就在停的不再停一次
          if (!isOnlinePaused(char)) {
              try {
                  const r = await pauseAmsgForStory(char, updateCharacter, now);
                  if (r.failed) addToast(`有 ${r.failed} 條主動消息沒停成，到點會被擋下來`, 'error');
              } catch (e) { console.error('[Bench] 停主動消息失敗', e); }
          }
          return;
      }
      updateCharacter(id, { benchedAt: undefined });
      const back = { ...char, benchedAt: undefined };
      if (!isOnlinePaused(back) && back.dateOfflinePause) {
          try {
              const r = await resumeAmsgAfterStory(back, updateCharacter, {
                  userProfile: resolveUserProfileForChar(userProfileBaseRef.current, back),
                  groups: groupsRef.current, realtimeConfig: realtimeConfigRef.current, apiConfig: apiConfigRef.current,
              }, now);
              if (r.restored) addToast(`${char.name}的 ${r.restored} 條主動消息排回去了`, 'success');
              if (r.failed) addToast(`有 ${r.failed} 條主動消息還沒排回去，下次打開見面再試`, 'error');
          } catch (e) { console.error('[Bench] 排回主動消息失敗', e); }
      }
  };
  updateCharacterRef.current = updateCharacter;
  const updateLineRef = useRef(updateLine);
  updateLineRef.current = updateLine;
  useEffect(() => {
      const onRelationshipChange = (event: Event) => {
          const detail = (event as CustomEvent<CharRelationshipChangeDetail>).detail;
          if (!detail?.charId || !detail.relationship) return;
          // 關係線：改的是事件帶的那條線（沒帶＝主線）
          const target = charactersRef.current.find(c => c.id === detail.charId);
          const view = target ? lineView(target, lineFor(target, detail.personaKey)) : { id: detail.charId };
          void updateLineRef.current(view, { charViewRelationship: detail.relationship });
          // 同步承認（plans/bond-batch4.md 2.4）：看這段聊天是不是已經發生了告白成功、在一起…；有就排一張卡等你按「對」
          if (target && !target.altOf) {
              const key = detail.personaKey || target.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID;
              void checkSyncFromChat(target, detail.personaKey, personaNameForKey(userProfileBaseRef.current, key), apiConfigRef.current)
                  .catch(e => console.warn('🤝 [BondSync] 聊天判斷失敗', e));
          }
      };
      window.addEventListener(CHAR_RELATIONSHIP_CHANGE_EVENT, onRelationshipChange);
      return () => window.removeEventListener(CHAR_RELATIONSHIP_CHANGE_EVENT, onRelationshipChange);
  }, []);

  // 本人寫了小號標籤（關係線第 7 批 7c，utils/altFriend.ts）：OPEN_ALT 在名額內開一個（招呼有寫就排一次加你），
  // ALT_ADD 用現有的小號（再）加你。上帝視角：開了不跳通知，本人編輯頁「小號」那一區看得到。
  useEffect(() => {
      const onAltAction = (event: Event) => {
          const detail = (event as CustomEvent<AltActionDetail>).detail;
          if (!detail?.ownerId || !isPersonaLinesEnabled()) return;
          const all = charactersRef.current;
          const owner = all.find(c => c.id === detail.ownerId);
          if (!owner || owner.altOf) return;
          const now = Date.now();
          const { openAlt, altAdd, reveal } = detail;
          // 說出來了（7d）：系統提示後處理已經落了，這裡只寫回小號
          if (reveal) {
              const alt = all.find(c => c.id === reveal.altId && c.altOf === owner.id);
              if (alt && !alt.altRevealed) {
                  updateCharacterRef.current(alt.id, { altRevealed: { at: now, how: 'told' } });
                  trackEvent('小号被认出来', { 方式: '自己说的' });
              }
          }
          // 「陌生人與小號」關著（plans/new-friends.md）：照樣可以開小號，只是不排來加你
          const addsOn = strangerAddsOn(userProfileBaseRef.current);
          // 雲端想的（新的朋友第 4 批）已經彈過通知：申請當場到
          const arrive = <T extends { at: number } | null>(req: T): T => (req && detail.arriveNow ? { ...req, at: Math.min(req.at, now) } : req);
          if (openAlt && canOpenAlt(owner, all, openAlt.name)) {
              const req = arrive(openAlt.greeting && addsOn ? planAltRequest(undefined, { personaKey: detail.personaKey, greeting: openAlt.greeting, now }) : null);
              const alt: CharacterProfile = {
                  ...buildAltCharacter({ owner, draft: openAlt, avatar: altDefaultAvatar(openAlt.name), createdBy: 'char', now }),
                  ...(req ? { altFriendRequest: req } : {}),
              };
              void DB.saveCharacter(alt).then(() => setCharacters(prev => (prev.some(p => p.id === alt.id) ? prev : [...prev, alt])));
              trackEvent('角色自己开小号', { 招呼: req ? '有' : '无', 时机: altViaLabel(detail.via) });
              // 生圖配好了就在背景畫頭像，沒畫成就留預設的
              const imageConfig = apiConfigRef.current.imageGenConfig;
              void (async () => {
                  try {
                      const [{ canGenerateFor }, { generateImage }, { castAvatarPrompt }] = await Promise.all([
                          import('../utils/imageStyle'), import('../utils/imageGeneration'), import('../utils/castGenerate'),
                      ]);
                      if (!imageConfig || !canGenerateFor(imageConfig, 'avatar')) return;
                      const { dataUrl } = await generateImage(imageConfig, castAvatarPrompt({ name: openAlt.name, appearance: openAlt.appearance || '', brief: openAlt.brief }), undefined, { feature: 'avatar', char: owner, hasPerson: true });
                      const avatar = await migrateDataUrlToRef(dataUrl);
                      updateCharacterRef.current(alt.id, { avatar });
                  } catch (e) { console.warn('[小號] 頭像沒畫成，留預設的', e); }
              })();
          }
          if (altAdd && addsOn) {
              const alt = resolveAltAdd(owner.id, charactersRef.current, altAdd.name);
              const req = arrive(alt ? planAltRequest(alt.altFriendRequest, { personaKey: detail.personaKey, greeting: altAdd.greeting, now }) : null);
              if (alt && req) {
                  updateCharacterRef.current(alt.id, { altFriendRequest: req });
                  trackEvent('小号来加你好友', { 第几次: req.rejectCount ? '再来' : '第一次', 时机: altViaLabel(detail.via) });
              }
          }
      };
      window.addEventListener(ALT_ACTION_EVENT, onAltAction);
      return () => window.removeEventListener(ALT_ACTION_EVENT, onAltAction);
  }, []);

  // 私下找人：你的私聊裡角色寫了 PRIVATE／DM（後處理發來的）→ 照額度送出去；DM 對方回一句（深度 1）
  useEffect(() => {
      const onSideAction = (event: Event) => {
          const d = (event as CustomEvent<SideActionDetail>).detail;
          const speaker = d && charactersRef.current.find(c => c.id === d.speakerId);
          if (!speaker || !isPersonaLinesEnabled()) return;
          void deliverSideBatch({
              speaker, side: d.side, budget: newSideBudget(), characters: charactersRef.current,
              profileBase: userProfileBaseRef.current, multiPersona: true, apiConfig: apiConfigRef.current,
              updateCharacter: (id, updates) => updateCharacterRef.current(id, updates),
              from: { chatOf: speaker.id }, excludePersonaKey: d.personaKey,
          }).catch(e => console.warn('[私下找人] 沒送成', e));
      };
      window.addEventListener(SIDE_ACTION_EVENT, onSideAction);
      return () => window.removeEventListener(SIDE_ACTION_EVENT, onSideAction);
  }, []);

  // 私下找人 2.0 · 聊完想一想（plans/side-messages-lively.md 2.3）：每 30 秒看一次哪條私聊線停下來了，一次想一條
  useEffect(() => {
      if (!isDataLoaded) return;
      const tick = () => {
          if (!isPersonaLinesEnabled()) return;
          void import('../components/chat/sideThinkRun').then(({ runDueSideThink }) => runDueSideThink({
              characters: charactersRef.current, profileBase: userProfileBaseRef.current, apiConfig: apiConfigRef.current,
              updateCharacter: (id, updates) => updateCharacterRef.current(id, updates),
              isViewingChat: (charId, personaKey) => {
                  if (activeAppRef.current !== AppID.Chat || activeCharIdScheduleRef.current !== charId) return false;
                  const char = charactersRef.current.find(c => c.id === charId);
                  return !!char && lineKey(activeLineForRef.current(char)) === lineKey(lineFor(char, personaKey || undefined));
              },
          })).catch(e => console.warn('[聊完想一想] 沒跑成', e));
      };
      const timer = window.setInterval(tick, 30_000);
      return () => window.clearInterval(timer);
  }, [isDataLoaded]);

  // 私下找人 2.0（plans/side-messages-lively.md 2.7）：角色私訊別人、來回幾句 → 那段角色私聊的列表那一列加未讀，不跳提示
  useEffect(() => {
      const onPairUnread = (event: Event) => {
          const d = (event as CustomEvent<PairUnreadDetail>).detail;
          if (!d?.pairId || !(d.count > 0) || isViewingPair(d.pairId)) return;
          setUnreadMessages(prev => ({ ...prev, [d.pairId]: (prev[d.pairId] || 0) + d.count }));
          setLastMsgTimestamp(Date.now());
      };
      window.addEventListener(PAIR_UNREAD_EVENT, onPairUnread);
      return () => window.removeEventListener(PAIR_UNREAD_EVENT, onPairUnread);
  }, []);

  // 私下找人（plans/side-messages.md）：群聊、角色私聊、私聊裡有人私下傳給你的某張卡 → 那條線未讀＋1、提一聲
  useEffect(() => {
      const onSide = (event: Event) => {
          const d = (event as CustomEvent<SideMessageDetail>).detail;
          if (!d?.charId) return;
          setLastMsgTimestamp(Date.now());
          const key = lineKey(d.personaKey ? { charId: d.charId, personaKey: d.personaKey } : { charId: d.charId });
          const viewing = activeAppRef.current === AppID.Chat && activeCharIdScheduleRef.current === d.charId && !d.personaKey;
          if (!viewing) setUnreadMessages(prev => ({ ...prev, [key]: (prev[key] || 0) + 1 }));
          const id = `side-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
          const text = d.content.replace(/\s+/g, ' ');
          setToasts(prev => [...prev, { id, message: `${d.charName} 悄悄對「${d.toName}」說：${text.length > 18 ? `${text.slice(0, 18)}…` : text}`, type: 'info' }]);
          window.setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3000);
      };
      window.addEventListener(SIDE_MESSAGE_EVENT, onSide);
      return () => window.removeEventListener(SIDE_MESSAGE_EVENT, onSide);
  }, []);

  // 好友申請到了（小號的、陌生人與配角的）：提一聲（訊息列表頂端「新的朋友」那裡回）。同一份申請只提一次
  const altRequestToastedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
      const check = () => {
          if (!isPersonaLinesEnabled()) return;
          for (const item of friendInbox(charactersRef.current, Date.now(), userProfileBaseRef.current)) {
              if (altRequestToastedRef.current.has(item.key)) continue;
              altRequestToastedRef.current.add(item.key);
              const id = `friend-req-${item.key}`;
              setToasts(prev => [...prev, { id, message: `「${item.char.name}」想加你好友`, type: 'info' }]);
              window.setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3000);
          }
      };
      check();
      const t = window.setInterval(check, 60_000);
      return () => window.clearInterval(t);
  }, []);

  // 新的朋友的雲端那條路（plans/new-friends.md 第 4 批）：結果回來落地要用這裡的角色與寫入
  useEffect(() => bindNewFriendsCloud({
      characters: () => charactersRef.current,
      groups: () => groupsRef.current,
      profileBase: () => userProfileBaseRef.current,
      apiConfig: () => apiConfigRef.current,
      updateCharacter: (id, patch) => updateCharacterRef.current(id, patch),
      addCharacters: chars => addCharactersRef.current(chars),
      updateUserProfile: fn => updateUserProfileRef.current(fn),
  }), []);

  // 私下找人交給雲端（plans/side-messages-lively.md 第 3 批）：交任務、名片、結果落地要用這裡的角色與寫入
  useEffect(() => {
      let unbind: (() => void) | null = null;
      let alive = true;
      void import('../components/chat/sideCloud').then(m => {
          if (!alive) return;
          unbind = m.bindSideCloud({
              characters: () => charactersRef.current,
              profileBase: () => userProfileBaseRef.current,
              apiConfig: () => apiConfigRef.current,
              updateCharacter: (id, patch) => updateCharacterRef.current(id, patch),
          });
      }).catch(e => console.warn('💌 [私下找人:雲端] 沒綁上', e));
      return () => { alive = false; unbind?.(); };
  }, []);

  // 陌生人與配角照頻率自己來加你（plans/new-friends.md 第 3 批）：頁面開著每 5 分鐘看一次。
  // 第一次只排下一次（不會一打開就來）；到了先排好下一次再跑，失敗也不會一直重試。
  // 第 4 批：雲端接手的時候（每天到點看一次，App 關著也會來）本機不跑「到了」那一步，順手跟雲端對帳
  useEffect(() => {
      const sync = () => { if (!isBackupRunning()) void syncStrangerAddsCloud().catch(e => console.warn('🙋 [陌生人] 雲端對帳失敗', e)); };
      const tick = () => {
          if (isBackupRunning() || !isPersonaLinesEnabled()) return;
          const now = Date.now();
          const step = strangerAutoStep(userProfileBaseRef.current, now);
          if (step === 'idle' || step === 'wait' || (step === 'due' && strangerCloudCovers(userProfileBaseRef.current, now))) { sync(); return; }
          void updateUserProfileRef.current(prev => {
              const s = strangerAddsSettings(prev);
              return { strangerAdds: { ...prev.strangerAdds, nextAt: nextStrangerAt(s.frequency, now), ...(step === 'due' ? { lastAt: now } : {}) } };
          });
          if (step !== 'due') return;
          void runStrangerAuto({
              characters: charactersRef.current, groups: groupsRef.current, profileBase: userProfileBaseRef.current, apiConfig: apiConfigRef.current,
              updateCharacter: (id, patch) => updateCharacterRef.current(id, patch),
              addCharacters: chars => addCharactersRef.current(chars),
          }, now).then(r => console.log('🙋 [陌生人] 自己來的這一輪：', r)).catch(e => console.warn('🙋 [陌生人] 這一輪沒跑成', e)).finally(sync);
      };
      const first = window.setTimeout(tick, 120_000);
      const timer = window.setInterval(tick, 5 * 60_000);
      const onVisible = () => { if (document.visibilityState === 'visible') tick(); else sync(); };
      document.addEventListener('visibilitychange', onVisible);
      return () => { window.clearTimeout(first); window.clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, []);

  // 角色用 [[ACTION:BLOCK_USER|…]] 拉黑了用戶（後處理、背景主動消息都會發這個事件）：
  // 寫回角色、排好冷靜期；排著的延遲回覆一併作廢（見 utils/chatBlock.ts）。
  useEffect(() => {
      const onBlockChange = (event: Event) => {
          const detail = (event as CustomEvent<ChatBlockChangeDetail>).detail;
          if (!detail?.charId || detail.action !== 'charBlock') return;
          const raw = charactersRef.current.find(c => c.id === detail.charId);
          if (!raw) return;
          // 關係線：拉黑記在事件帶的那條線上（沒帶＝主線）
          const target = lineView(raw, lineFor(raw, detail.personaKey));
          const patch = startChatBlock(target, 'char', Date.now(), { reason: detail.reason });
          if (!patch) return;
          cancelDelayedReplyEverywhere(lineScheduleId(lineOf(target)));
          trackEvent('角色拉黑用户');
          void updateLineRef.current(target, patch);
      };
      window.addEventListener(CHAT_BLOCK_CHANGE_EVENT, onBlockChange);
      return () => window.removeEventListener(CHAT_BLOCK_CHANGE_EVENT, onBlockChange);
  }, []);

  const deleteCharacter = async (id: string, options?: { force?: boolean }): Promise<DeleteCharacterResult> => {
    const target = characters.find(c => c.id === id);
    // 主動消息 2.0 的任務活在用戶自己的 worker 上，不隨本地角色刪除消失：留著的話
    // 到點照樣跑一整輪生成 + 推送，用戶會收到一個已經刪掉的角色發來的消息（還每次
    // 真燒一輪 LLM）。本地記錄一刪就再沒有 uuid 可取消，所以必須趕在刪除之前清。
    // 沒排過任務的角色不發任何請求。
    const localTaskUuids = (target?.activeMsg2Config?.tasks ?? [])
      .map(t => t.taskUuid);
    // 關係線：非主線在雲端是另一個角色 id（utils/amsgCloudLine.ts），各有各的任務，一起取消
    const lineTaskSets = target
      ? allCloudIdsOf(target).slice(1).map(cloudId => ({
          cloudId,
          uuids: (findCloudChar([target], cloudId)?.activeMsg2Config?.tasks ?? []).map(t => t.taskUuid),
        }))
      : [];
    const cancelLineTasks = async () => {
      let found = false;
      let failedCount = 0;
      for (const { cloudId, uuids } of lineTaskSets) {
        const { targets, failed } = await ActiveMsgClient.cancelAllTasksForChar(cloudId, uuids);
        found = found || targets.length > 0 || uuids.length > 0;
        failedCount += failed.size;
      }
      return { found, failedCount };
    };

    // 雲端善後擋在本地刪除**前面**：早前丟後台跑的版本在斷網 / 秒關 App 時根本跑不完，
    // 任務殘留下來，之後「已刪角色」的推送還會彈出來。名下真有任務（本地清單有、或遠端
    // 查得到）的角色才付這次等待，清不掉就先不刪本地、把選擇權交回給調用方；
    // 從沒配過 2.0 或沒填 worker 地址的角色一個請求都不發，路徑跟原來一樣快。
    if (!options?.force && charMayHaveCloudState(target)) {
      let workerConfigured = false;
      try {
        workerConfigured = Boolean((await ActiveMsgStore.getGlobalConfig()).workerUrl?.trim());
      } catch { /* 配置讀不到按沒配處理，與 purgeCharCloudState 同口徑 */ }

      if (workerConfigured) {
        // 有沒有任務以遠端清單優先（cancelAllTasksForChar 內部先查遠端、查不到才退回
        // 本地清單）——只看本地會漏掉排程記錄丟失的幽靈任務。
        let hadTasks = localTaskUuids.length > 0;
        let cleanupFailed = false;
        try {
          const { targets, failed } = await ActiveMsgClient.cancelAllTasksForChar(id, localTaskUuids);
          hadTasks = hadTasks || targets.length > 0;
          cleanupFailed = failed.size > 0;
          const lines = await cancelLineTasks();
          hadTasks = hadTasks || lines.found;
          cleanupFailed = cleanupFailed || lines.failedCount > 0;
        } catch (err) {
          console.warn('[deleteCharacter] 遠端主動消息任務清理失敗', err);
          cleanupFailed = true;
        }

        if (hadTasks) {
          if (!cleanupFailed) {
            // 任務取消掉了，雲端還留著這個角色的 client_state —— 那裡面是完整的角色系統
            // 提示詞加最近 30 條對話原文（fire_pack）。刪除確認框寫的是「記憶將被清空」，
            // 那就得連雲端那份一起清，不然聊天記錄會一直躺在 D1 裡、每刪一個角色再堆一份。
            const cloudCleanup = await purgeCharAllLinesCloudState(target);
            if (cloudCleanup.status === 'failed') {
              console.warn('[deleteCharacter] 雲端狀態清理失敗', cloudCleanup.error);
              cleanupFailed = true;
            }
          }
          if (cleanupFailed) {
            // 雲端沒清乾淨：本地先不刪。調用方（角色 App）負責彈「重試 / 仍然刪除」。
            return { status: 'cloud-cleanup-failed' };
          }
        } else {
          // 名下沒有任務：不會再有推送，client_state 清理維持舊節奏丟後台，不擋刪除。
          void (async () => {
            const cloudCleanup = await purgeCharAllLinesCloudState(target);
            if (cloudCleanup.status === 'failed') {
              console.warn('[deleteCharacter] 雲端狀態清理失敗（角色照常刪除）', cloudCleanup.error);
              addToast('ta 在雲端的聊天上下文沒能清掉，可以去設置裡「清除雲端狀態」兜一下', 'error');
            }
          })();
        }
      }
    } else if (options?.force && charMayHaveCloudState(target)) {
      // 「仍然刪除」放行後仍舊盡力清一次：能清掉多少算多少，失敗只提示、不再攔。
      void (async () => {
        try {
          let failedCount = 0;
          if (localTaskUuids.length > 0) {
            const { failed } = await ActiveMsgClient.cancelAllTasksForChar(id, localTaskUuids);
            failedCount += failed.size;
          }
          if (lineTaskSets.some(l => l.uuids.length > 0)) failedCount += (await cancelLineTasks()).failedCount;
          if (failedCount > 0) {
            addToast(`ta 還有 ${failedCount} 個主動消息任務留在遠端沒取消掉，可能仍會到點推送——可以去設置裡「清除雲端狀態」兜一下`, 'error');
          }
          const cloudCleanup = await purgeCharAllLinesCloudState(target);
          if (cloudCleanup.status === 'failed') {
            console.warn('[deleteCharacter] 雲端狀態清理失敗（角色照常刪除）', cloudCleanup.error);
            addToast('ta 在雲端的聊天上下文沒能清掉，可以去設置裡「清除雲端狀態」兜一下', 'error');
          }
        } catch (err) {
          console.warn('[deleteCharacter] 遠端主動消息任務清理失敗', err);
          addToast('ta 的主動消息任務沒能在遠端取消，可能仍會到點推送，請檢查 Worker 連接', 'error');
        }
      })();
    }

    setCharacters(prev => { const remaining = prev.filter(c => c.id !== id); if (remaining.length > 0 && activeCharacterId === id) { setActiveCharacterId(remaining[0].id); } return remaining; });
    await DB.deleteCharacter(id);
    clearReceipts(id);
    // 刪本人，小號一起刪（關係線第 7 批）
    for (const alt of charactersRef.current.filter(c => c.altOf === id)) {
        try { await deleteCharacter(alt.id, { force: true }); } catch (e) { console.warn('[deleteCharacter] 小號刪除失敗', e); }
    }
    // 跟 ta 有關的角色私聊線一起刪（關係線第 6 批）；另一個角色已經整理進記憶的照留
    try {
        // 羈絆空間：身份卡 × 他、他 × 任何角色（plans/bond.md）
        await deleteBondsOfChar(id).catch(e => console.warn('[deleteCharacter] 羈絆空間刪除失敗', e));
        await deleteAffinityOfChar(id).catch(e => console.warn('[deleteCharacter] 好感度紀錄刪除失敗', e));
        await deleteBondEntriesOfChar(id).catch(e => console.warn('[deleteCharacter] 羈絆的卡刪除失敗', e));
        await deleteBondLedgerOfChar(id).catch(e => console.warn('[deleteCharacter] 羈絆的完成紀錄刪除失敗', e));
        await deleteFeelingLogOfChar(id).catch(e => console.warn('[deleteCharacter] 親近與信任的事件帳刪除失敗', e));
        for (const pairId of await DB.getPairLineIds()) {
            if (parsePairLineId(pairId)?.includes(id)) await DB.clearMessages(pairId);
        }
    } catch (e) { console.warn('[deleteCharacter] 角色私聊線清理失敗', e); }
    // 表情分類不隨角色級聯刪除會留下「幽靈專屬包」：單聊面板被可見性過濾掉（刪不掉），
    // 群聊面板/提示詞卻還能看到。刪完角色順手按剩餘角色清一次殘留（詳見 DB.cleanupEmojiResidue）。
    try {
        const remainingIds = characters.filter(c => c.id !== id).map(c => c.id);
        const report = await DB.cleanupEmojiResidue(remainingIds);
        if (report.removedCategories.length > 0) {
            addToast(`已連帶清理 ta 的專屬表情分類：${report.removedCategories.map(c => `「${c.name}」`).join('')}`, 'info');
        }
    } catch (err) {
        console.warn('[deleteCharacter] 表情包殘留清理失敗（不影響角色刪除）', err);
    }
    return { status: 'deleted' };
  };

  // 角色分組方法（神經鏈接"文件夾"）
  const createCharacterGroup = async (name: string): Promise<CharacterGroup | null> => {
      const trimmed = name.trim();
      if (!trimmed) return null;
      const newGroup: CharacterGroup = { id: `cgroup-${Date.now()}`, name: trimmed, createdAt: Date.now() };
      await DB.saveCharacterGroup(newGroup);
      setCharacterGroups(prev => [...prev, newGroup]);
      return newGroup;
  };

  /**
   * 改一個世界：照手上最新的那份算好，再交給 React，回傳改完的那一筆（沒這個世界回 undefined）。
   * 以前是在 setState 的回呼裡把結果帶出來再存庫，但 React 不保證回呼當下就跑；沒跑的那次拿不到結果，
   * 就不會存、也不會刷雲端——畫面上變了，重開又還原（世界頁改時區實測踩到）。
   */
  const commitCharacterGroup = (id: string, change: (group: CharacterGroup) => CharacterGroup): { target?: CharacterGroup; all: CharacterGroup[] } => {
      const all = characterGroupsRef.current.map(g => g.id === id ? change(g) : g);
      characterGroupsRef.current = all;
      setCharacterGroups(all);
      return { target: all.find(g => g.id === id), all };
  };

  const setCharacterGroupStyle = async (id: string, imageStyleId: string | undefined) => {
      const { target } = commitCharacterGroup(id, g => ({ ...g, imageStyleId }));
      if (target) await DB.saveCharacterGroup(target);
  };

  /** 世界的其它欄位（時區、架空時間線、自定義時間與年份寫法，plans/time-system.md）：合併後存 */
  const updateCharacterGroup = async (id: string, patch: Partial<Pick<CharacterGroup, 'timezone' | 'timeline' | 'locationCity' | 'locationName' | 'time' | 'era'>>) => {
      const { target, all: nextWorlds } = commitCharacterGroup(id, g => ({ ...g, ...patch }));
      if (!target) return;
      await DB.saveCharacterGroup(target);
      // 下面刷雲端要照新的時區算（resolveCharTimeZone 讀登記表），別等下一次渲染
      setWorldRegistry(nextWorlds);
      // 世界的時區、曆法也在雲端的 fire_pack 裡（tzId、timeline），自定義時間換了跟著世界的人的時鐘
      // （utils/worldTime.ts，fire_pack 裡的現在幾點、記憶日期）：同一個世界的人一起打髒；
      // 時區還凍在遠端任務行上（循環任務照它推下次觸發），變了也一起刷
      const members = charactersRef.current.filter(c => c.groupId === id);
      for (const member of members) {
          for (const view of cloudLineViewsOf(member)) {
              markAmsgStateDirty({
                  char: view,
                  userProfile: resolveUserProfileForChar(userProfileBaseRef.current, view),
                  groups, realtimeConfig,
              });
              if ('timezone' in patch) {
                  ActiveMsgClient.refreshCharPendingTaskRow(view, { timeZone: true, contactName: false }).catch((error) => {
                      console.warn('[amsg2] 世界時區變更後刷新遠端任務行失敗', member.id, error);
                  });
              }
          }
      }
  };

  const setCharacterGroupSections = async (id: string, sections: WorldSection[]) => {
      const clean = sections.map(s => ({ id: s.id, name: s.name.trim() })).filter(s => s.name);
      const keep = new Set(clean.map(s => s.id));
      const { target } = commitCharacterGroup(id, g => ({ ...g, sections: clean.length ? clean : undefined }));
      if (target) await DB.saveCharacterGroup(target);
      setCharacters(prev => prev.map(c => {
          if (c.groupId !== id || !c.worldSectionId || keep.has(c.worldSectionId)) return c;
          const next = { ...c, worldSectionId: undefined };
          DB.saveCharacter(next);
          return next;
      }));
  };

  const renameCharacterGroup = async (id: string, name: string) => {
      const trimmed = name.trim();
      if (!trimmed) return;
      const { target } = commitCharacterGroup(id, g => ({ ...g, name: trimmed }));
      if (target) await DB.saveCharacterGroup(target);
  };

  // 刪分組 = 組內角色回落「未分組」+ 刪分組定義本身，角色不受影響
  const deleteCharacterGroup = async (id: string) => {
      setCharacters(prev => prev.map(c => {
          if (c.groupId !== id) return c;
          const next = { ...c, groupId: undefined };
          DB.saveCharacter(next);
          return next;
      }));
      // 還沒搬成配角的舊 NPC 也跟著回到未分組（搬家時才不會帶著一個不存在的世界）
      setNpcs(prev => prev.map(n => {
          if (n.groupId !== id) return n;
          const next = { ...n, groupId: undefined };
          DB.saveNPC(next);
          return next;
      }));
      await DB.deleteCharacterGroup(id);
      setCharacterGroups(prev => prev.filter(g => g.id !== id));
  };

  // Group Methods

  // 群的名字和成員名單都會進每個成員的 fire_pack（角色知道自己在哪些群、群裡都有誰），
  // 群一變就要讓受影響的成員各刷一次雲端快照，否則角色到點還按舊群名 / 舊成員說話。
  // nextGroups 傳變更後的完整 groups 列表：markDirty 存的是快照，拿舊列表等於沒改。
  const markGroupMembersDirty = (memberIds: string[], nextGroups: GroupProfile[]) => {
      for (const memberId of new Set(memberIds)) {
          const member = characters.find(c => c.id === memberId);
          // 成員自己的私聊快照：用它私下認識的那個你
          if (member) markAmsgStateDirty({ char: member, userProfile: resolveUserProfileForChar(userProfileBase, member), groups: nextGroups, realtimeConfig });
      }
  };

  const createGroup = async (name: string, members: string[]) => {
      const newGroup: GroupProfile = {
          id: `group-${Date.now()}`,
          name,
          members,
          avatar: generateAvatar(name),
          createdAt: Date.now()
      };
      await DB.saveGroup(newGroup);
      setGroups(prev => [...prev, newGroup]);
      markGroupMembersDirty(newGroup.members, [...groups, newGroup]);
      return newGroup;
  };

  const updateGroup = async (id: string, updates: Partial<GroupProfile>) => {
      // 先更新內存中的 groups（列表渲染、再次進群都讀這裡），再持久化到 DB。
      // 不更新 context 會導致改了群頭像/群名退出後又讀回舊值（恢復默認）。
      const current = groups.find(g => g.id === id);
      if (current) updates = detachGroupPatch(current, updates);
      setGroups(prev => prev.map(g => g.id === id ? { ...g, ...updates } : g));
      // 持久化對象基於當前已提交的 groups 合成，不在 setGroups 的 updater 裡捕獲——
      // React 不保證 updater 同步執行（eager 求值只是優化），舊寫法會時而拿到舊值、
      // 時而整個跳過 saveGroup，表現為"內存已更新、退出重進設置丟失"。
      const base = groups.find(g => g.id === id);
      if (!base) return;
      const nextGroup = { ...base, ...updates };
      await DB.saveGroup(nextGroup);
      // 老成員也要打髒：被移出群的角色，他那份快照裡的群名單同樣得把這個群去掉。
      markGroupMembersDirty(
          [...base.members, ...nextGroup.members],
          groups.map(g => g.id === id ? nextGroup : g),
      );
  };

  const deleteGroup = async (id: string) => {
      const removed = groups.find(g => g.id === id);
      await DB.deleteGroup(id);
      setGroups(prev => prev.filter(g => g.id !== id));
      if (removed) markGroupMembersDirty(removed.members, groups.filter(g => g.id !== id));
  };

  // Worldbook Methods
  const addWorldbook = async (wb: Worldbook) => {
      setWorldbooks(prev => sortWorldbooks([...prev, wb]));
      await DB.saveWorldbook(wb);
      // 加進全局組：每個角色的雲端提示詞都要重組
      if (wb.global) markAmsgStateDirtyForAll({ characters, userProfileBase, groups, realtimeConfig });
  };

  const syncMountedWorldbooks = (changed: CharacterProfile[]) => {
      const mounted = new Map(changed.map(char => [char.id, char.mountedWorldbooks]));
      if (mounted.size) setCharacters(prev => prev.map(char => mounted.has(char.id)
          ? { ...char, mountedWorldbooks: mounted.get(char.id) }
          : char));
  };

  const mutateWorldbooks = async (ids: string[], updates: Partial<Worldbook> | null) => {
      const result = await DB.mutateWorldbooks(ids, updates);
      const removed = new Set(ids);
      const replacements = new Map(result.books.map(book => [book.id, book]));
      setWorldbooks(prev => updates === null
          ? prev.filter(book => !removed.has(book.id))
          : sortWorldbooks(prev.map(book => replacements.get(book.id) || book)));
      syncMountedWorldbooks(result.characters);
      // 碰到全局的條目（改前或改後是全局）：每個角色都讀得到，全部重組；不然只重組掛了它的角色
      const touchesGlobal = result.books.some(book => book.global) || ids.some(id => worldbooks.find(book => book.id === id)?.global);
      if (touchesGlobal) markAmsgStateDirtyForAll({ characters, userProfileBase, groups, realtimeConfig });
      else result.characters.forEach(char => markAmsgStateDirty({ char, userProfile, groups, realtimeConfig }));
  };

  const arrangeWorldbooks = async (plan: WorldbookArrangement) => {
      const result = await DB.arrangeWorldbooks(plan);
      const replacements = new Map(result.books.map(book => [book.id, book]));
      const added = new Set(plan.add.map(book => book.id));
      setWorldbooks(prev => sortWorldbooks([...prev.map(book => replacements.get(book.id) || book), ...result.books.filter(book => added.has(book.id))]));
      syncMountedWorldbooks(result.characters);
      // 其他組只是號碼跟著往後挪，不算；只看這次真的換了先後或組別的、和新加的
      const moved = new Set(plan.reordered);
      const touchesGlobal = plan.add.some(book => book.global)
          || [...worldbooks, ...result.books].some(book => moved.has(book.id) && book.global);
      if (touchesGlobal) markAmsgStateDirtyForAll({ characters, userProfileBase, groups, realtimeConfig });
      else result.characters.forEach(char => markAmsgStateDirty({ char, userProfile, groups, realtimeConfig }));
  };

  const updateWorldbooks = (ids: string[], updates: Partial<Worldbook>) => mutateWorldbooks(ids, updates);
  const deleteWorldbooks = (ids: string[]) => mutateWorldbooks(ids, null);
  const updateWorldbook = (id: string, updates: Partial<Worldbook>) => updateWorldbooks([id], updates);
  const deleteWorldbook = async (id: string) => {
      await deleteWorldbooks([id]);
      addToast('世界書已刪除 (同步移除角色掛載)', 'success');
  };

  // Novel Methods (New)
  const addNovel = async (novel: NovelBook) => {
      setNovels(prev => [novel, ...prev]);
      await DB.saveNovel(novel);
  };

  const updateNovel = async (id: string, updates: Partial<NovelBook>) => {
      setNovels(prev => {
          const next = prev.map(n => n.id === id ? { ...n, ...updates, lastActiveAt: Date.now() } : n);
          const target = next.find(n => n.id === id);
          if (target) DB.saveNovel(target);
          return next;
      });
  };

  const deleteNovel = async (id: string) => {
      setNovels(prev => prev.filter(n => n.id !== id));
      await DB.deleteNovel(id);
  };

  // Song Methods
  const addSong = async (song: SongSheet) => {
      setSongs(prev => [song, ...prev]);
      await DB.saveSong(song);
  };

  const updateSong = async (id: string, updates: Partial<SongSheet>) => {
      setSongs(prev => {
          const next = prev.map(s => s.id === id ? { ...s, ...updates, lastActiveAt: Date.now() } : s);
          const target = next.find(s => s.id === id);
          if (target) DB.saveSong(target);
          return next;
      });
  };

  const deleteSong = async (id: string) => {
      setSongs(prev => prev.filter(s => s.id !== id));
      await DB.deleteSong(id);
  };

  const updateUserProfile = async (updates: Partial<UserProfile> | ((prev: UserProfile) => Partial<UserProfile>)) => {
       setUserProfileBase(prev => {
           const patch = typeof updates === 'function' ? updates(prev) : updates;
           const next = { ...prev, ...patch };
          // 用戶資料是所有角色共享的素材（名字、人設直接烤進 fire_pack 模板），改完不打髒的話
          // 角色到點還按舊名字叫你。仿表情庫：逐個打髒，沒開 2.0 的角色被 markDirty 的門篩掉。
          // 傳 next（未套用任何身份的那份）——markAmsgStateDirtyForAll 會按每個角色自己的
          // 分角色身份指定各自解析，雲端主動消息才會看到那個角色該看到的那張身份卡的名字。
          DB.saveUserProfile(next).then(() => {
              markAmsgStateDirtyForAll({ characters, userProfileBase: next, groups, realtimeConfig });
          });
          return next;
      });
  };

  const addUserPersona = async (input: Omit<UserPersona, 'id' | 'createdAt' | 'updatedAt'>): Promise<UserPersona> => {
      const now = Date.now();
      const persona: UserPersona = { ...input, id: `persona-${now}-${Math.random().toString(36).slice(2, 7)}`, createdAt: now, updatedAt: now };
      await updateUserProfile(prev => ({ personas: [...(prev.personas || []), persona] }));
      return persona;
  };

  // 轉帳／代付／送禮動兩邊 Real Balance 的寫入口，註冊給不在 React 裡的雲端回覆沖刷用
  // （utils/realBalanceLedger.ts）。走 ref 拿最新的兩個函數，免得寫入時帶著舊的 userProfile 打髒。
  const updateUserProfileRef = useRef(updateUserProfile);
  updateUserProfileRef.current = updateUserProfile;
  useEffect(() => {
      registerRealBalanceWriters({
          updateCharacter: (id, updates) => { void updateCharacterRef.current(id, updates); },
          updateUserProfile: (updates) => { void updateUserProfileRef.current(updates); },
      });
      return () => registerRealBalanceWriters(null);
  }, []);

  // 銀行的固定收支自動補記（utils/financeRecurring.ts）：App 沒開時沒人到點記帳，所以開機、
  // 切回前台、每小時把過了的發薪日／扣款日補上。用戶和每個開過錢包的角色都跑；先用當下快照
  // 判斷有沒有到期的，有才走函數式更新（拿最新狀態再算一次，補記是冪等的，記過的月份不會重記）。
  useEffect(() => {
      if (!isDataLoaded) return;
      const settleAll = () => {
          const now = new Date();
          if (hasDueRecurring(userProfileBaseRef.current.realBalance, now)) {
              void updateUserProfileRef.current(prev => {
                  if (!prev.realBalance) return {};
                  const r = settleRecurring(prev.realBalance, now);
                  return r.changed ? { realBalance: r.state } : {};
              });
          }
          for (const c of charactersRef.current) {
              if (!hasDueRecurring(c.phoneState?.realBalance, now)) continue;
              void updateCharacterRef.current(c.id, prev => {
                  const wallet = prev.phoneState?.realBalance;
                  if (!wallet) return {};
                  const r = settleRecurring(wallet, now);
                  return r.changed
                      ? { phoneState: { ...prev.phoneState, records: prev.phoneState?.records || [], realBalance: r.state } }
                      : {};
              });
          }
      };
      settleAll();
      const timer = setInterval(settleAll, 60 * 60 * 1000);
      const onVisible = () => { if (document.visibilityState === 'visible') settleAll(); };
      document.addEventListener('visibilitychange', onVisible);
      return () => { clearInterval(timer); document.removeEventListener('visibilitychange', onVisible); };
  }, [isDataLoaded]);

  const updateUserPersona = async (id: string, updates: Partial<Omit<UserPersona, 'id' | 'createdAt'>>) => {
      await updateUserProfile(prev => ({
          personas: (prev.personas || []).map(p => p.id === id ? { ...p, ...updates, updatedAt: Date.now() } : p),
      }));
  };

  const deleteUserPersona = async (id: string) => {
      // 連到這張卡的身份連結一起刪，角色那邊對這幾條連結的認知也清掉（plans/persona-line-batch4.md）
      const goneLinks = new Set((userProfileBase.personaLinks || []).filter(l => l.a === id || l.b === id).map(l => l.id));
      await updateUserProfile(prev => ({
          personas: (prev.personas || []).filter(p => p.id !== id),
          // 刪掉的正好是目前生效的身份卡時，回落到真實身份，別讓 activePersonaId 懸空指向不存在的卡。
          activePersonaId: prev.activePersonaId === id ? undefined : prev.activePersonaId,
          ...(goneLinks.size ? { personaLinks: (prev.personaLinks || []).filter(l => !goneLinks.has(l.id)) } : {}),
          // 群裡在場的身份拿掉這張（plans/persona-line-batch5.md）；整群只剩它的，解析時會回到自動
          ...(Object.values(prev.groupPresence || {}).some(keys => keys.includes(id)) ? {
              // 原本是旁觀（[]）的照留；拿掉之後變空的那群刪鍵，回到自動，不會默默變成旁觀
              groupPresence: Object.fromEntries(Object.entries(prev.groupPresence || {}).flatMap(([g, keys]) => {
                  const rest = keys.filter(k => k !== id);
                  return rest.length || !keys.length ? [[g, rest]] : [];
              })),
          } : {}),
      }));
      // 這張卡的羈絆空間一起刪（plans/bond.md）
      await deleteBondsOfPersona(id).catch(e => console.warn('[deleteUserPersona] 羈絆空間刪除失敗', e));
      await deleteBondEntriesOfPersona(id).catch(e => console.warn('[deleteUserPersona] 羈絆的卡刪除失敗', e));
      await deleteBondLedgerOfPersona(id).catch(e => console.warn('[deleteUserPersona] 羈絆的完成紀錄刪除失敗', e));
      await deleteFeelingLogOfPersona(id).catch(e => console.warn('[deleteUserPersona] 親近與信任的事件帳刪除失敗', e));
      if (goneLinks.size) {
          for (const c of charactersRef.current) {
              if (!Object.keys(c.altKnowledge || {}).some(k => goneLinks.has(k))) continue;
              updateCharacter(c.id, prev => ({
                  altKnowledge: Object.fromEntries(Object.entries(prev.altKnowledge || {}).filter(([k]) => !goneLinks.has(k))),
              }));
          }
      }
  };

  const setActivePersonaId = async (id: string | undefined) => {
      await updateUserProfile({ activePersonaId: id });
  };
  setActivePersonaIdRef.current = setActivePersonaId;
  const addCustomTheme = async (theme: ChatTheme) => { setCustomThemes(prev => { const exists = prev.find(t => t.id === theme.id); if (exists) return prev.map(t => t.id === theme.id ? theme : t); return [...prev, theme]; }); await DB.saveTheme(theme); };
  const removeCustomTheme = async (id: string) => { setCustomThemes(prev => prev.filter(t => t.id !== id)); await DB.deleteTheme(id); };
  const setCustomIcon = async (appId: string, iconUrl: string | undefined) => {
      const stored = iconUrl?.startsWith('data:') ? await migrateDataUrlToRef(iconUrl) : iconUrl;
      setCustomIcons(prev => {
          const next = { ...prev };
          if (stored) next[appId] = stored;
          else delete next[appId];
          return next;
      });
      if (stored) await DB.saveAsset(`icon_${appId}`, stored);
      else await DB.deleteAsset(`icon_${appId}`);
  };
  const addToast = (message: string, type: Toast['type'] = 'info') => { const id = Date.now().toString(); setToasts(prev => [...prev, { id, message, type }]); setTimeout(() => { setToasts(prev => prev.filter(t => t.id !== id)); }, 3000); };
  const showError = (title: string, details: string) => {
      setErrorDialog({ title, details });
      // showError 是分發型入口，title 由調用方傳。這裡寫顯式白名單：
      // 只有下面這兩個寫死的 title 會上報，其它（含以後新加的）一律不發，
      // 也絕不把 title 原樣透傳出去（免得哪天有人往裡塞 URL 或報錯原文）。
      if (title === '導入失敗') trackEvent('弹出报错详情弹窗', { 报错来源: '导入失败' });
      else if (title === '雲端恢復失敗') trackEvent('弹出报错详情弹窗', { 报错来源: '云端恢复失败' });
  };
  const dismissError = () => { setErrorDialog(null); };

  // --- APPEARANCE PRESETS ---
  const saveAppearancePreset = async (name: string, themeOverride?: OSTheme) => {
      // theme.wallpaper 在內存裡是 blob: objectURL（會話臨時），不能存進預設。
      // 換成 assets 'wallpaper' 裡的持久指針（blobref 令牌 / http / 漸變）。
      const presetTheme: OSTheme = { ...(themeOverride || theme) };
      if (presetTheme.wallpaper && presetTheme.wallpaper.startsWith('blob:')) {
          presetTheme.wallpaper = (await DB.getAsset('wallpaper')) || '';
      }
      if (presetTheme.lockWallpaper?.startsWith('blob:')) {
          presetTheme.lockWallpaper = (await DB.getAsset('lock_wallpaper')) || undefined;
      }
      const preset: AppearancePreset = {
          id: `ap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name,
          createdAt: Date.now(),
          theme: presetTheme,
          customIcons: Object.keys(customIcons).length > 0 ? { ...customIcons } : undefined,
          chatThemes: customThemes.length > 0 ? [...customThemes] : undefined,
      };
      setAppearancePresets(prev => [preset, ...prev]);
      await DB.saveAsset(`appearance_preset_${preset.id}`, JSON.stringify(preset));
      addToast(`外觀預設「${name}」已保存`, 'success');
  };

  const applyAppearancePreset = async (id: string) => {
      const preset = appearancePresets.find(p => p.id === id);
      if (!preset) return;
      // Strip banned legacy widget data from preset before applying — old beautification packs
      // may still carry launcherWidgetImage / bl / br, and they must never reach the UI.
      const sanitizedPresetTheme: any = { ...preset.theme, launcherWidgetImage: undefined };
      if (sanitizedPresetTheme.launcherWidgets) {
          const w = { ...sanitizedPresetTheme.launcherWidgets } as Record<string, string>;
          delete w['bl'];
          delete w['br'];
          sanitizedPresetTheme.launcherWidgets = Object.keys(w).length > 0 ? w : undefined;
      }
      // 小組件圖落進 assets 的 widget_*：啟動加載時這張表會蓋掉 localStorage 裡那份，
      // 應用預設時不寫它，下次啟動看到的就還是上一套主題的小組件。
      // 別人分享來的預設裡可能還壓著 base64，先轉成令牌再落庫（跟下面 customIcons 一個做法）。
      {
          const presetWidgets = (sanitizedPresetTheme.launcherWidgets || {}) as Record<string, string>;
          const persistedWidgets: Record<string, string> = {};
          for (const slot of LAUNCHER_WIDGET_SLOTS) {
              const val = presetWidgets[slot];
              if (val) {
                  const stored = val.startsWith('data:') ? await migrateDataUrlToRef(val) : val;
                  persistedWidgets[slot] = stored;
                  await DB.saveAsset(`widget_${slot}`, stored);
              } else {
                  await DB.deleteAsset(`widget_${slot}`);
              }
          }
          sanitizedPresetTheme.launcherWidgets = Object.keys(persistedWidgets).length > 0 ? persistedWidgets : undefined;
      }
      // 壁紙改存 Blob：把預設裡的指針（blobref 令牌 / 舊 data:）落庫並解析成 objectURL 再進 state。
      if (sanitizedPresetTheme.wallpaper !== undefined && typeof sanitizedPresetTheme.wallpaper === 'string') {
          const legacyWallpaper = isLegacyDefaultWallpaper(sanitizedPresetTheme.wallpaper);
          const preserveNostalgia = shouldPreserveLegacyDefaultWallpaper(
              sanitizedPresetTheme.wallpaper,
              sanitizedPresetTheme.desktopVariant,
          );
          sanitizedPresetTheme.wallpaper = await resolveWallpaperStoredValue(sanitizedPresetTheme.wallpaper, preserveNostalgia);
          if (legacyWallpaper && !preserveNostalgia) {
              Object.assign(sanitizedPresetTheme, migrateLegacyDefaultPalette(sanitizedPresetTheme));
          }
      }
      if ('lockWallpaper' in sanitizedPresetTheme) {
          sanitizedPresetTheme.lockWallpaper = await resolveLockWallpaperStoredValue(sanitizedPresetTheme.lockWallpaper);
      }
      // Apply theme
      setTheme(sanitizedPresetTheme);
      // 寫 LS 前必須剝 data URI / blob: objectURL，否則 base64 壁紙撐爆 quota、blob: 重啟即失效
      const lsTheme: any = { ...sanitizedPresetTheme };
      if (lsTheme.wallpaper && typeof lsTheme.wallpaper === 'string' && (lsTheme.wallpaper.startsWith('data:') || lsTheme.wallpaper.startsWith('blob:'))) lsTheme.wallpaper = '';
      if (lsTheme.lockWallpaper && typeof lsTheme.lockWallpaper === 'string' && (lsTheme.lockWallpaper.startsWith('data:') || lsTheme.lockWallpaper.startsWith('blob:'))) lsTheme.lockWallpaper = undefined;
      lsTheme.launcherWidgetImage = undefined;
      if (lsTheme.launcherWidgets) {
          const cleanWidgets: Record<string, string> = {};
          for (const [k, v] of Object.entries(lsTheme.launcherWidgets as Record<string, string>)) {
              if (k === 'bl' || k === 'br') continue;
              cleanWidgets[k] = (v && v.startsWith('data:')) ? '' : v;
          }
          lsTheme.launcherWidgets = cleanWidgets;
      }
      if (lsTheme.desktopDecorations) {
          lsTheme.desktopDecorations = lsTheme.desktopDecorations.map((d: any) => ({
              ...d,
              content: (d.content && typeof d.content === 'string' && d.content.startsWith('data:') && d.type === 'image') ? '' : d.content,
          }));
      }
      if (lsTheme.customFont && typeof lsTheme.customFont === 'string' && lsTheme.customFont.startsWith('data:')) lsTheme.customFont = '';
      try {
          localStorage.setItem('os_theme', JSON.stringify(lsTheme));
      } catch (e) {
          // 靜默跳過 = 預設這次看著已應用、下次啟動卻回初始主題。必須提示。
          console.warn('[applyAppearancePreset] localStorage 寫入失敗，已跳過', e);
          addToast('主題沒能保存到本地（存儲空間可能已滿），重啟後可能會還原', 'error');
      }
      applyCustomFont(preset.theme.customFont);
      // Apply custom icons if present
      if (preset.customIcons) {
          const persistedIcons: Record<string, string> = {};
          for (const [appId, iconUrl] of Object.entries(preset.customIcons)) {
              const stored = iconUrl.startsWith('data:') ? await migrateDataUrlToRef(iconUrl) : iconUrl;
              persistedIcons[appId] = stored;
              await DB.saveAsset(`icon_${appId}`, stored);
          }
          setCustomIcons(persistedIcons);
      }
      // Apply chat themes if present
      // 預設裡的氣泡主題可能還壓著 base64（老預設、別人分享來的包）。原樣寫回 themes 表
      // 等於把一鍵優化剛轉走的圖又倒回去——用戶會看到「優化完過陣子又漲回來了」。
      // 所以落庫前先轉成令牌，內存裡也用轉完的那份：不然下次存預設又把 base64 抄進去，
      // 繞成一個圈。上面 customIcons 那段本來就是這麼做的，這裡跟它對齊。
      if (preset.chatThemes) {
          const migratedThemes: ChatTheme[] = [];
          for (const ct of preset.chatThemes) {
              const migrated = await migrateChatThemeBlobRefs(ct);
              migratedThemes.push(migrated);
              await DB.saveTheme(migrated);
          }
          setCustomThemes(prev => {
              const merged = [...prev];
              for (const ct of migratedThemes) {
                  const idx = merged.findIndex(t => t.id === ct.id);
                  if (idx >= 0) merged[idx] = ct;
                  else merged.push(ct);
              }
              return merged;
          });
      }
      // 壁紙指針已在上面 resolveWallpaperStoredValue 裡落庫（令牌→assets），此處不再重複寫。
      if (preset.theme.desktopDecorations) {
          for (const d of preset.theme.desktopDecorations) {
              if (d.type === 'image' && d.content) {
                  await DB.saveAsset(`deco_${d.id}`, d.content);
              }
          }
      }
      addToast(`已應用預設「${preset.name}」`, 'success');
  };

  const deleteAppearancePreset = async (id: string) => {
      setAppearancePresets(prev => prev.filter(p => p.id !== id));
      await DB.deleteAsset(`appearance_preset_${id}`);
      addToast('預設已刪除', 'info');
  };

  // 一鍵還原外觀：把主題、圖標、壁紙、小組件、裝飾、字體全部回到出廠狀態。
  // 用戶在不同版本/不同備份之間反覆導入時，customIcons 與 IndexedDB 裡的 widget_/deco_/icon_
  // 殘留經常導致圖標錯亂，這裡直接整體清空再寫回 default。
  // 已保存的外觀預設不動，用戶隨時還能切回去。
  const resetAppearance = async () => {
      try {
          await resolveLockWallpaperStoredValue(undefined);
          setTheme(defaultTheme);
          applyCustomFont(undefined);

          const iconAppIds = Object.keys(customIcons);
          setCustomIcons({});
          for (const appId of iconAppIds) {
              await DB.deleteAsset(`icon_${appId}`);
          }
          // 自定義的主屏圖標也在 customIcons 裡（_pwa_），但它額外往 DOM 注入過一條
          // apple-touch-icon / manifest，刪數據不會把注入撤掉——不撤的話頁面上那條還掛著
          // 已經不存在的圖標，直到下次刷新。
          clearPwaIcon();

          const allAssets = await DB.getAllAssets();
          for (const asset of allAssets) {
              const id = asset.id;
              if (
                  id === 'wallpaper' ||
                  id === 'lock_wallpaper' ||
                  id === 'launcherWidgetImage' ||
                  id === 'custom_font_data' ||
                  id.startsWith('widget_') ||
                  id.startsWith('deco_') ||
                  id.startsWith('icon_')
              ) {
                  await DB.deleteAsset(id);
              }
          }

          try {
              localStorage.setItem('os_theme', JSON.stringify(defaultTheme));
          } catch (e) {
              console.warn('[resetAppearance] localStorage 寫入失敗', e);
          }

          addToast('外觀已還原為初始狀態', 'success');
      } catch (e: any) {
          addToast(e?.message || '還原失敗', 'error');
      }
  };

  const renameAppearancePreset = async (id: string, name: string) => {
      setAppearancePresets(prev => prev.map(p => {
          if (p.id !== id) return p;
          const updated = { ...p, name };
          DB.saveAsset(`appearance_preset_${id}`, JSON.stringify(updated));
          return updated;
      }));
      addToast('預設已重命名', 'success');
  };

  const exportAppearancePreset = async (id: string): Promise<Blob> => {
      const preset = appearancePresets.find(p => p.id === id);
      if (!preset) throw new Error('預設不存在');
      // 預設裡的壁紙可能是 blobref 令牌（本機 blob_assets），導出到別的設備會失效——
      // 先深拷貝再把令牌解析回 data:image，保證導出文件自包含可移植。
      const exportPreset = deepCloneForExport(preset);
      await resolveBlobRefsDeep(exportPreset);
      // 保留原始壁紙畫質，把整個預設 JSON 塞進 zip 包壓體積
      const data = JSON.stringify({ type: 'sully_appearance_preset', version: 1, ...exportPreset }, null, 2);
      const JSZip = await loadJSZip();
      const zip = new JSZip();
      (zip as any).file('preset.json', data);
      return (zip as any).generateAsync(
          { type: 'blob', compression: 'DEFLATE', compressionOptions: { level: 9 } },
      );
  };

  const importAppearancePreset = async (file: File): Promise<void> => {
      // 兼容兩種格式：新版 .zip（內含 preset.json）/ 舊版 .json 明文
      let raw: any;
      const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
      const isZip = head[0] === 0x50 && head[1] === 0x4b && (head[2] === 0x03 || head[2] === 0x05 || head[2] === 0x07);
      if (isZip) {
          const JSZip = await loadJSZip();
          const zip = await JSZip.loadAsync(file);
          const entry = zip.file('preset.json') || Object.values((zip as any).files || {}).find((f: any) => !f.dir && /\.json$/i.test(f.name));
          if (!entry) throw new Error('壓縮包內未找到 preset.json');
          const text = await (entry as any).async('string');
          raw = JSON.parse(text);
      } else {
          const text = await file.text();
          raw = JSON.parse(text);
      }
      if (raw.type !== 'sully_appearance_preset') throw new Error('無效的外觀預設文件');
      const preset = await migrateAppearancePresetBlobRefs({
          id: `ap_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: raw.name || '導入的預設',
          createdAt: Date.now(),
          theme: raw.theme,
          customIcons: raw.customIcons,
          chatThemes: raw.chatThemes,
          chatLayout: raw.chatLayout,
      } as AppearancePreset);
      setAppearancePresets(prev => [preset, ...prev]);
      await DB.saveAsset(`appearance_preset_${preset.id}`, JSON.stringify(preset));
      addToast(`已導入預設「${preset.name}」`, 'success');
  };

  // --- MODIFIED EXPORT SYSTEM WITH SEPARATED ASSETS ZIP ---
  const exportSystem = (mode: 'text_only' | 'media_only' | 'full'): Promise<Blob> => exportSystemImpl(mode);

  /** forcedSink：暫存檔寫不成時，用記憶體重跑一次 */
  const exportSystemImpl = async (mode: 'text_only' | 'media_only' | 'full', forcedSink?: BackupRunSink): Promise<Blob> => {
      let activeZip: ZipStreamWriter | null = null;
      let opfsSink: OpfsSink | null = null;
      // 進度視窗（components/settings/BackupProgressDialog.tsx）：標題、第幾筆、已用時間、取消。
      // 取消不硬停：每一批、每一張圖之間看一次，按了就丟 AbortError、清掉暫存檔
      const exportController = new AbortController();
      exportAbortRef.current = exportController;
      const checkCancelled = () => { if (exportController.signal.aborted) throw backupCancelledError(); };
      const showProgress = (message: string, progress: number, detail?: string, cancellable = true) =>
          setSysOperation({ status: 'processing', message, progress, detail, cancellable });
      try {
          showProgress('正在準備打包', 0);

          // 容器：邊壓邊寫的串流寫入器，一個檔案進來就壓好寫出去、寫完不留（plans/backup-streaming.md）。
          // 以前用 JSZip 全部登記、最後一次生成，尾段握著好幾份完整資料，iPhone 上分頁會被系統關掉。
          // 輸出：預設寫進瀏覽器的私有檔案區（OPFS），整包不在記憶體裡；環境不支援或開不了就留在記憶體。
          // 排查開關（localStorage backup_zip_writer = 'memory'／'jszip'）見 utils/backupRunState.ts。
          let sinkKind: BackupRunSink = forcedSink || preferredBackupSink();
          // 上一次備份留下的暫存檔（跟備份檔一樣大）先清掉。別種包的暫存檔（剛導出還在下載的模型備份之類）放久了才清
          await clearBackupTempFiles({ prefixes: ['backup-'], olderThanMs: 10 * 60 * 1000 });
          if (sinkKind === 'opfs') {
              try {
                  if (!isOpfsSinkSupported()) throw new Error('這個環境沒有 OPFS 或 Worker');
                  opfsSink = await createOpfsSink({ fileName: `backup-${Date.now()}.zip` });
              } catch (error) {
                  console.warn('[Backup] 開不了暫存檔，輸出留在記憶體', error);
                  sinkKind = 'memory';
              }
          }
          const zip: ZipStreamWriter = sinkKind === 'jszip'
              ? createJSZipWriter(new (await loadJSZip())() as any, { level: mode === 'text_only' ? 6 : 9 })
              : createZipStreamWriter({ deflate: await loadDeflateRaw(), sink: opfsSink || undefined });
          activeZip = zip;
          beginBackupRun({ mode, sink: sinkKind });
          // 進度：資料表佔前面一段，圖片與附件佔中間，收尾留最後 3%。純文字沒有圖片那一段。
          const TABLES_SHARE = mode === 'text_only' ? 95 : 55;
          const MEDIA_END = 97;
          const yieldToUi = () => new Promise<void>(resolve => setTimeout(resolve, 0));
          let assetCount = 0;
          let malformedImageCount = 0;
          const malformedImageDiagnostics: MalformedBackupImageDiagnostic[] = [];
          const maxMalformedImageDiagnostics = 100;

          // Dedup table — same base64 payload reused across stores (角色頭像在
          // 多個 chat / handbook / room 裡被嵌入) gets stored exactly once. For a
          // heavy user with 50 chats sharing a 200KB avatar this trims ~10MB.
          // 鍵是短指紋（imageDedupKey），不是整串 base64：拿整串當鍵會把所有舊圖的字串留到打包結束。
          const assetDedupMap = new Map<string, string>();

          // v3 blob 旁路：blobref 令牌原樣進 JSON，這裡從每段真正落包的 JSON 文本里收集
          // 令牌（backupFormat 的 onSerialized 鉤子），打包收尾把對應 Blob 直寫 blobs/*。
          // 從落包文本收集 = 沒有「哪些 store 要處理」的名單可漏，嵌套 JSON 字符串裡的
          // 令牌（如 assets 表的 appearance_preset_*）也逐字可見。text_only 令牌已剝空，不收。
          const referencedBlobTokens = new Set<string>();
          const collectSerialized = mode === 'text_only'
              ? undefined
              : (s: string) => collectBlobRefs(s, referencedBlobTokens);

          // Strip Base64 Images (Recursive) - Used for Text Only Mode
          const stripBase64 = stripBackupImages;

          const stripTextOnlyMedia = (obj: any): any => {
              const stripped = stripBase64(obj);
              const markExpiredCallSnapshots = (value: any): void => {
                  if (Array.isArray(value)) {
                      value.forEach(markExpiredCallSnapshots);
                      return;
                  }
                  if (!value || typeof value !== 'object') return;
                  const metadata = value.metadata;
                  if (metadata && typeof metadata === 'object'
                      && Object.prototype.hasOwnProperty.call(metadata, 'cameraSnapshotRef')) {
                      delete metadata.cameraSnapshotRef;
                      metadata.cameraSnapshotExpired = true;
                  }
              };
              markExpiredCallSnapshots(stripped);
              return stripped;
          };

          // 把一條 data:image base64 落進 ZIP 的 assets/ 文件夾，返回它的 assets/* 路徑。
          // 同一份 base64 全局只存一份（assetDedupMap 按完整 base64 去重）。無法識別但
          // 不一定損壞的 data url 原樣保留；確認損壞的正文只在導出副本里置空。
          const resolveImage = (value: string, location: string): string => {
              try {
                  const dedupKey = imageDedupKey(value);
                  const cached = assetDedupMap.get(dedupKey);
                  if (cached) return cached;
                  const parsed = parseImageDataUrlForBackup(value);
                  if (!parsed.ok) {
                      // SVG、帶額外 MIME 參數等本來就不走 assets/* 的 data URL 沿用舊行為，
                      // 原樣留在 JSON，也不把它誤報成「損壞圖片」。
                      if (parsed.reason === 'unsupported-header') return value;
                      malformedImageCount++;
                      if (malformedImageDiagnostics.length < maxMalformedImageDiagnostics) {
                          malformedImageDiagnostics.push({
                              location,
                              reason: parsed.reason,
                              originalLength: value.length,
                          });
                      }
                      // 壞 Base64 已無法還原；不把正文寫進 assets 或備份 JSON，避免恢復後繼續
                      // 傳播髒數據。這裡只修改 IDB 結構化克隆/運行態深拷貝，不會改用戶本地庫。
                      console.warn(`[Backup] 損壞圖片已從導出副本跳過: ${location} (${parsed.reason}, ${value.length} chars)`);
                      return '';
                  }
                  const filename = `asset_${Date.now()}_${assetCount++}.${parsed.extension}`;
                  // JPEG/PNG/WebP/GIF 本身已壓縮，再跑 DEFLATE 只會浪費手機 CPU；直接存儲。
                  const path = `assets/${filename}`;
                  // 當場解成位元組寫出去，字串不留
                  zip.file(path, parsed.base64, { base64: true, compression: 'STORE' });
                  assetDedupMap.set(dedupKey, path);
                  return path;
              } catch (e) {
                  console.warn("Failed to process asset", e);
                  return value;
              }
          };

          // Extract Images to ZIP (in-place) - Used for Media/Theme Mode.
          // 原地把 base64 換成 assets/* 路徑，不再另建一棵對象樹，導出大 store 時峰值內存更省。
          // 傳進來的必須是獨立副本：store 數據是 IDB 結構化克隆副本（安全）；theme /
          // customIcons / appearancePresets 引用了運行態 state，已在上面 backupData 裡深拷貝。
          const processObject = (obj: any, source = 'backupData'): any => {
              const safeRecordId = (value: unknown): string | null => {
                  if (typeof value !== 'string' && typeof value !== 'number') return null;
                  return String(value).replace(/[\r\n]/g, ' ').slice(0, 80);
              };
              const describeLocation = (path: BackupObjectPath): string => {
                  let label = source;
                  let pathStart = 0;
                  if (Array.isArray(obj) && typeof path[0] === 'number') {
                      const index = path[0];
                      const row = obj[index];
                      const id = row && typeof row === 'object'
                          ? safeRecordId((row as any).id ?? (row as any).uuid ?? (row as any).key)
                          : null;
                      label += `[${index}]${id ? `(id=${id})` : ''}`;
                      pathStart = 1;
                  } else if (obj && typeof obj === 'object' && !source.includes('(id=')) {
                      const id = safeRecordId((obj as any).id ?? (obj as any).uuid ?? (obj as any).key);
                      if (id) label += `(id=${id})`;
                  }
                  for (const segment of path.slice(pathStart)) {
                      label += typeof segment === 'number' ? `[${segment}]` : `.${segment}`;
                  }
                  return label;
              };
              extractImagesInPlace(obj, (dataUrl, path) => resolveImage(dataUrl, describeLocation(path)));
              return obj;
          };

          const isRedundantManagedAssetId = (id: string) => (
              id === 'wallpaper' ||
              id === 'launcherWidgetImage' ||
              id === 'custom_font_data' ||
              id === 'spark_social_profile' ||
              id === 'spark_user_bg' ||
              id === 'room_custom_assets_list' ||
              id.startsWith('widget_') ||
              id.startsWith('deco_') ||
              id.startsWith('icon_') ||
              id.startsWith('appearance_preset_')
          );

          // 1. Define Stores to Process based on Mode
          let storesToProcess: string[] = [];
          const allStores = [
              // character_groups（角色分組定義）必須與 characters 同進退：
              // 角色身上的 groupId 指向這張表，漏導會讓導入端全員回落「未分組」
              // npcs（舊 NPC 表）同理一起帶走：從舊備份還原回來還沒搬的，開機後照常搬成配角。
              // moment_posts（單一貼文池）：朋友圈貼文與圖片令牌，漏了導入端的朋友圈會清空
              'characters', 'character_groups', 'npcs', 'moment_posts', 'messages', 'themes', 'emojis', 'emoji_categories', 'assets', 'gallery',
              'user_profile', 'diaries', 'tasks', 'anniversaries', 'room_todos',
              'room_notes', 'groups', 'journal_stickers', 'social_posts', 'courses', 'games', 'worldbooks', 'story_theaters', 'story_theater_presets', 'story_theater_masks', 'novels', 'songs',
              'bank_transactions', 'bank_data',
              'xhs_activities', 'xhs_stock',
              'quizzes', 'guidebook', 'scheduled_messages', 'life_sim',
              'handbook', 'trackers', 'tracker_entries', 'hotnews_snapshots',
              'memory_nodes', 'memory_vectors', 'memory_links', 'topic_boxes', 'anticipations', 'event_boxes',
              'room_plates', 'digest_reports', 'memory_tidy_runs', 'memory_pending_writes', 'memory_memos', 'memory_memo_runs',
              'daily_schedule', 'memory_batches', 'year_reviews',
              'pixel_home_assets', 'pixel_home_layouts',
              // 「彼方」虛擬世界各房間 store —— 早期導出清單漏了，導致備份不含房間數據
              // 劇院的 vr_scripts(投稿劇本) / vr_plays(角色演過的話劇) / vr_presets(寫作風格預設)
              // 之前也漏在這份清單外，導出後這三類劇院數據全丟（導入端其實早已支持恢復）
              'vr_novels', 'vr_annotations', 'cc_custom_parts', 'vr_music', 'vr_guestbook', 'vr_letters', 'vr_settings',
              'vr_scripts', 'vr_plays', 'vr_presets',
              // 家園（同世界觀多角色大世界）——世界定義 + 演繹歷史。導入端早已支持恢復
              // （worldHomeLocal 本機配置也已隨導出帶走），但這兩個 store 之前漏在清單外，
              // 導致導出的備份不含家園數據。
              'worlds', 'world_episodes',
              // 生活記錄（檔案 App：生理期/藥盒/鍛鍊 + 藥盒計劃 + 設置；記帳走 bank_transactions）
              // 導入端 importFullData 已支持恢復，這裡必須同步登記，否則備份不含生活記錄。
              'life_records', 'med_plans', 'life_record_settings',
              // 羈絆空間與裡面的卡（plans/bond.md、bond-batch2.md）
              'bonds', 'bond_entries', 'bond_ledger', 'bond_feeling_log',
              'affinity_records', 'affinity_events',
              // 2026-11-26 補：以下幾張 importFullData 早就會還原（購物中心是這次一起補上），
              // 但一直漏在這份清單外，設置頁的備份根本沒打包（DB.exportFullData 有，所以 roundtrip 測試是綠的）。
              'calendar_events', 'trips',                                    // 行事曆的約定層、旅行
              'date_stories', 'meeting_presets', 'date_summary_presets',     // 見面的線下故事、預設、總結預設
              'xhs_owned_posts',                                             // 角色自己的小紅書主頁
              'mall_categories', 'mall_products', 'mall_orders',             // 購物中心
              // 刻意不帶（utils/backupStoreCoverage.test.ts 列著）：blob_assets（二進位走 blobs/*）、
              // api_call_log（本機診斷）、assistant_sessions（Sore 的對話只在這台裝置，plans/ai-assistant.md）。
          ];

          if (mode === 'full') {
              storesToProcess = allStores; // Include everything
          } else if (mode === 'text_only') {
              storesToProcess = allStores.filter(s => s !== 'assets'); // Exclude raw assets store
          } else if (mode === 'media_only') {
              // media_only now includes themes/assets for complete media backup
              storesToProcess = ['gallery', 'emojis', 'emoji_categories', 'journal_stickers', 'user_profile', 'characters', 'npcs', 'moment_posts', 'messages', 'themes', 'assets', 'bank_data',
                  'pixel_home_assets', 'pixel_home_layouts', 'daily_schedule', 'cc_custom_parts'];
          }

          // Fetch Social App & Room Assets (Optional, depends on mode)
          const sparkUserBg = await DB.getAsset('spark_user_bg');
          const sparkSocialProfile = await DB.getAsset('spark_social_profile');
          const roomCustomAssets = await DB.getAsset('room_custom_assets_list');

          // theme / customIcons / appearancePresets 直接引用運行態 React state。只有
          // media/full 會走 processObject 原地改，必須先深拷貝，否則會把正在用的系統主題改壞；
          // text_only 走 stripBase64（返回新樹、不改原對象），直接用引用即可，省掉一次
          // 可能多達數 MB（壁紙 base64）的克隆。
          const cloneForInPlace = <T,>(v: T): T => (mode === 'text_only' ? v : deepCloneForExport(v));

          const backupData: Partial<FullBackupData> = {
              timestamp: Date.now(),
              version: 3,
              apiConfig: (mode === 'text_only' || mode === 'full') ? apiConfig : undefined,
              checkPhoneApi: (mode === 'text_only' || mode === 'full') ? getCheckPhoneApi() : undefined,
              apiPresets: (mode === 'text_only' || mode === 'full') ? apiPresets : undefined,
              availableModels: (mode === 'text_only' || mode === 'full') ? availableModels : undefined,
              realtimeConfig: (mode === 'text_only' || mode === 'full') ? realtimeConfig : undefined,
              memoryPalaceConfig: (mode === 'text_only' || mode === 'full') ? memoryPalaceConfig : undefined,
              theme: cloneForInPlace(theme), // Include theme in all modes (text/media)
              customIcons: (mode === 'text_only' || mode === 'media_only' || mode === 'full')
                  ? cloneForInPlace(customIcons)
                  : undefined,
              appearancePresets: (mode === 'text_only' || mode === 'media_only' || mode === 'full')
                  ? cloneForInPlace(appearancePresets)
                  : undefined,
              
              socialAppData: (mode === 'text_only' || mode === 'media_only' || mode === 'full') ? {
                  charHandles: JSON.parse(localStorage.getItem('spark_char_handles') || '{}'),
                  userProfile: sparkSocialProfile ? JSON.parse(sparkSocialProfile) : undefined,
                  userBg: sparkUserBg || undefined
              } : undefined,
              
              roomCustomAssets: (mode === 'text_only' || mode === 'media_only' || mode === 'full') ? (roomCustomAssets ? JSON.parse(roomCustomAssets) : []) : undefined,
              mediaAssets: [], // Initialize mediaAssets array

              // Study Room settings (localStorage)
              studyApiConfig: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('study_api_config'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,
              studyTutorPresets: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('study_tutor_presets'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,

              // 雲端配置
              cloudBackupConfig: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('os_cloud_backup_config'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,
              // 圖片雲端備份的連線設定：沒有它，還原後「只剩縮圖」的那些照片找不到原圖
              imageCloudConfig: (mode === 'text_only' || mode === 'full') ? (loadImageCloudConfig() ?? undefined) : undefined,
              remoteVectorConfig: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('os_remote_vector_config'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,

              // SAR 活動室：公告/初見、雙卡池及人格推演記錄必須跟用戶歷史一起遷移。
              chatInputPreferences: (mode === 'text_only' || mode === 'full') ? loadChatInputPreferences() : undefined,
              sarLocalState: (mode === 'text_only' || mode === 'full') ? collectSARLocalBackup() : undefined,

              // 推送憑據 (VAPID)
              pushVapid: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('push_vapid_v1'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,


              // Memory Palace 水位線
              memoryPalaceHighWaterMarks: (mode === 'text_only' || mode === 'full') ? (() => {
                  const hwm: Record<string, number> = {};
                  for (let i = 0; i < localStorage.length; i++) {
                      const key = localStorage.key(i);
                      if (key?.startsWith('mp_lastMsgId_')) {
                          const charId = key.replace('mp_lastMsgId_', '');
                          hwm[charId] = parseInt(localStorage.getItem(key) || '0', 10);
                      }
                  }
                  return Object.keys(hwm).length > 0 ? hwm : undefined;
              })() : undefined,

              // Memory Palace 每角色的 UI 標記（人格檢測已跑過、首次歸檔 banner 已看過等）
              // 丟了會導致重彈一次人格確認 / 首次 banner，體驗噪聲但不丟數據，仍然應該備份
              memoryPalaceFlags: (mode === 'text_only' || mode === 'full') ? (() => {
                  const flags: Record<string, string> = {};
                  for (let i = 0; i < localStorage.length; i++) {
                      const key = localStorage.key(i);
                      if (!key) continue;
                      if (key.startsWith('mp_personality_tried_')
                          || key.startsWith('mp_first_archive_notice_')) {
                          flags[key] = localStorage.getItem(key) || '';
                      }
                  }
                  return Object.keys(flags).length > 0 ? flags : undefined;
              })() : undefined,

              // Chat 翻譯 / 歸檔 / 潤色相關設置
              chatTranslateSourceLang: (mode === 'text_only' || mode === 'full') ? (localStorage.getItem('chat_translate_source_lang') || undefined) : undefined,
              chatTranslateTargetLang: (mode === 'text_only' || mode === 'full') ? (localStorage.getItem('chat_translate_lang') || undefined) : undefined,
              chatTranslateEnabledByChar: (mode === 'text_only' || mode === 'full') ? (() => {
                  const map: Record<string, boolean> = {};
                  for (let i = 0; i < localStorage.length; i++) {
                      const key = localStorage.key(i);
                      if (!key || !key.startsWith('chat_translate_enabled_')) continue;
                      const charId = key.replace('chat_translate_enabled_', '');
                      map[charId] = localStorage.getItem(key) === 'true';
                  }
                  return Object.keys(map).length > 0 ? map : undefined;
              })() : undefined,
              chatTranslateExpandedByChar: (mode === 'text_only' || mode === 'full') ? (() => {
                  const map: Record<string, boolean> = {};
                  for (let i = 0; i < localStorage.length; i++) {
                      const key = localStorage.key(i);
                      if (!key || !key.startsWith('chat_translate_expanded_')) continue;
                      const charId = key.replace('chat_translate_expanded_', '');
                      map[charId] = localStorage.getItem(key) === 'true';
                  }
                  return Object.keys(map).length > 0 ? map : undefined;
              })() : undefined,
              chatTranslateSourceLangByChar: (mode === 'text_only' || mode === 'full') ? (() => {
                  const map: Record<string, string> = {};
                  for (let i = 0; i < localStorage.length; i++) {
                      const key = localStorage.key(i);
                      if (!key || !key.startsWith('chat_translate_source_lang_')) continue;
                      const charId = key.replace('chat_translate_source_lang_', '');
                      const value = localStorage.getItem(key);
                      if (charId && value) map[charId] = value;
                  }
                  return Object.keys(map).length > 0 ? map : undefined;
              })() : undefined,
              chatTranslateTargetLangByChar: (mode === 'text_only' || mode === 'full') ? (() => {
                  const map: Record<string, string> = {};
                  for (let i = 0; i < localStorage.length; i++) {
                      const key = localStorage.key(i);
                      if (!key || !key.startsWith('chat_translate_lang_')) continue;
                      const charId = key.replace('chat_translate_lang_', '');
                      const value = localStorage.getItem(key);
                      if (charId && value) map[charId] = value;
                  }
                  return Object.keys(map).length > 0 ? map : undefined;
              })() : undefined,
              chatArchivePrompts: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('chat_archive_prompts'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,
              chatActiveArchivePromptId: (mode === 'text_only' || mode === 'full') ? (localStorage.getItem('chat_active_archive_prompt_id') || undefined) : undefined,
              characterRefinePrompts: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('character_refine_prompts'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,
              characterActiveRefinePromptId: (mode === 'text_only' || mode === 'full') ? (localStorage.getItem('character_active_refine_prompt_id') || undefined) : undefined,
              dateRerollPresets: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('date_reroll_presets'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,

              // UI / 偏好
              scheduleAppTheme: (mode === 'text_only' || mode === 'full') ? (localStorage.getItem('schedule_app_theme') || undefined) : undefined,
              handbookLifestreamDepth: (mode === 'text_only' || mode === 'full') ? (localStorage.getItem('handbook_lifestream_depth') || undefined) : undefined,
              groupchatContextLimit: (mode === 'text_only' || mode === 'full') ? (() => { const v = localStorage.getItem('groupchat_context_limit'); const n = v ? parseInt(v, 10) : NaN; return Number.isFinite(n) ? n : undefined; })() : undefined,
              browserConfig: (mode === 'text_only' || mode === 'full') ? (() => {
                  const braveKey = localStorage.getItem('browser_brave_key') || undefined;
                  const useReal = localStorage.getItem('browser_use_real_search');
                  const useRealSearch = useReal === null ? undefined : useReal === 'true';
                  if (!braveKey && useRealSearch === undefined) return undefined;
                  return { braveKey, useRealSearch };
              })() : undefined,
              bm25Mode: (mode === 'text_only' || mode === 'full') ? (localStorage.getItem('bm25_mode') || undefined) : undefined,
              lastActiveCharId: (mode === 'text_only' || mode === 'full') ? (localStorage.getItem('os_last_active_char_id') || undefined) : undefined,
              storyTheaterAppearance: (mode === 'text_only' || mode === 'full') ? exportStoryTheaterAppearanceSetting() : undefined,
              eventNotifFlags: (mode === 'text_only' || mode === 'full') ? (() => {
                  const flags: Record<string, string> = {};
                  for (let i = 0; i < localStorage.length; i++) {
                      const key = localStorage.key(i);
                      if (!key) continue;
                      if (key.startsWith('sullyos_')) {
                          flags[key] = localStorage.getItem(key) || '';
                      }
                  }
                  return Object.keys(flags).length > 0 ? flags : undefined;
              })() : undefined,

              // 本機 localStorage 配置（導入端 importFullData 已支持恢復，之前導出漏發導致丟失）
              //  · 瑞幸 / 麥當勞 MCP 的點單 token + 啟用狀態（用戶說的「那個碼」）
              //  · 郵局身份、家園全局 API + 文風收藏
              vrPostOffice: (mode === 'text_only' || mode === 'full') ? exportPostOfficeLocal() : undefined,
              vrSignal: (mode === 'text_only' || mode === 'full') ? exportSignalLocal() : undefined, // 信號墜落處：句子歸屬「你·角色」+ 反覆用清單
              worldHomeLocal: (mode === 'text_only' || mode === 'full') ? exportWorldHomeLocal() : undefined,
              luckinLocal: (mode === 'text_only' || mode === 'full') ? exportLuckinLocal() : undefined,
              mcdLocal: (mode === 'text_only' || mode === 'full') ? exportMcdLocal() : undefined,
              mcpLocal: (mode === 'text_only' || mode === 'full') ? exportMcpLocal() : undefined,

              // 夢境盲盒收藏冊（帳號級 localStorage，不掛在角色上，需單獨隨備份帶走）
              dreamCollection: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('os_dream_collection'); return s ? JSON.parse(s) : undefined; } catch { return undefined; } })() : undefined,

              // 桌面電子寵物主題的主色調偏好（帳號級 localStorage）。room_card 涓流卡片本身
              // 是普通消息、隨 messages store 一起導出，這裡只補帶走這個純外觀偏好。
              gotchiAccentHue: (mode === 'text_only' || mode === 'full') ? (() => { try { const s = localStorage.getItem('tama_accent_hue'); return s !== null ? s : undefined; } catch { return undefined; } })() : undefined,
          };

          // 主動消息 2.0 的全局配置（Worker 地址 / 密鑰 / 即時對話開關）。它存在獨立的
          // ActiveMsg 庫裡，不在上面那份 store 清單內，所以單獨取一次；異步，故在字面量外。
          // 純配置無媒體，跟著 text_only / full 走。
          if (mode === 'text_only' || mode === 'full') {
              backupData.amsg2GlobalConfig = await exportAmsg2GlobalConfig();
          }

          // 桌面皮膚偏好（電子寵物/手遊風的界面配色 + 看板 banner）——異步（看板圖令牌需解析為
          // data URL 才能跨設備），所以在對象字面量外單獨 await。text_only 只帶配色偏好、跳過看板大圖。
          backupData.desktopSkinLocal = await exportDesktopSkinLocal(mode !== 'text_only');

          // 協同工作是可拆卸的獨立 IndexedDB，不在主 DB store 清單裡，必須單獨打包。
          // text_only 帶窗口/消息/分類/API 設置但不帶文件字節；media_only 只帶文件字節；
          // full 兩者都帶。文件原始 Blob 直寫 ZIP，避免 base64 放大和重複保存。
          const { CollaborationStore } = await import('../features/collaboration/store');
          const includeCollaborationText = mode !== 'media_only';
          const includeCollaborationAssets = mode !== 'text_only';
          const collaborationBackup = await CollaborationStore.exportBackup(
              includeCollaborationAssets,
              includeCollaborationText,
          );
          backupData.collaborationBackupVersion = 1;
          backupData.collaborationBackupMode = mode;
          if (includeCollaborationText) {
              backupData.collaborationSessions = collaborationBackup.sessions || [];
              backupData.collaborationMessages = collaborationBackup.messages || [];
              backupData.collaborationCategories = collaborationBackup.categories || [];
              backupData.collaborationSettings = collaborationBackup.settings;
          }
          if (includeCollaborationAssets) {
              backupData.collaborationAssetIndex = [];
              const collaborationAssets = collaborationBackup.assets || [];
              for (let index = 0; index < collaborationAssets.length; index++) {
                  const asset = collaborationAssets[index];
                  const safeId = asset.id.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120) || `asset-${index}`;
                  const path = `collaboration/assets/${String(index).padStart(5, '0')}-${safeId}.bin`;
                  checkCancelled();
                  zip.file(path, new Uint8Array(await asset.blob.arrayBuffer()), { compression: 'STORE' });
                  backupData.collaborationAssetIndex.push({
                      id: asset.id,
                      path,
                      mimeType: asset.blob.type || 'application/octet-stream',
                      size: asset.blob.size,
                      createdAt: asset.createdAt,
                  });
                  await zip.drain();
                  if (index % 10 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
              }
          }

          let currentStep = 0;
          // 先數好每張表幾筆，進度照筆數算（聊天記錄幾萬筆、設定表一筆，照表數平分會卡在大表不動）
          const rowCounts = await Promise.all(storesToProcess.map(name => DB.countStoreRows(name).catch(() => 0)));
          const rowBudget = rowCounts.reduce((sum, count) => sum + Math.max(1, count), 0) || 1;
          let doneWeight = 0;

          // Pre-process specialized image fields (Social App, Theme)。processObject 是
          // 原地改，所以這裡按語句調用、不接返回值，讀起來就是「就地處理這個對象」。
          if (mode !== 'text_only') {
              // 壁紙 / 小屋自定義素材 / 外觀預設裡的 blobref 令牌原樣進包（二進制走 blobs/*
              // 旁路，onSerialized 收集，無需在這裡逐字段處理）。theme.wallpaper 內存裡是
              // blob: objectURL（會話臨時，恢復端認不得），這裡換回持久化指針
              // （blobref 令牌 / 舊 data: / http）。舊 data: 值仍走下面 processObject 的
              // data:→assets/* 抽取管線。
              if (backupData.theme) {
                  const wp = (backupData.theme as any).wallpaper;
                  if (typeof wp === 'string' && wp.startsWith('blob:')) {
                      const ptr = await DB.getAsset('wallpaper'); // blobref 令牌 / 舊 data: / http
                      (backupData.theme as any).wallpaper = ptr || '';
                  }
                  const lockWp = (backupData.theme as any).lockWallpaper;
                  if (typeof lockWp === 'string' && lockWp.startsWith('blob:')) {
                      const ptr = await DB.getAsset('lock_wallpaper');
                      (backupData.theme as any).lockWallpaper = ptr || undefined;
                  }
              }

              if (backupData.socialAppData?.userProfile) processObject(backupData.socialAppData.userProfile, 'socialAppData.userProfile');
              if (backupData.socialAppData?.userBg) processObject(backupData.socialAppData.userBg, 'socialAppData.userBg');
              if (backupData.sarLocalState) processObject(backupData.sarLocalState, 'sarLocalState');
              if (backupData.roomCustomAssets) processObject(backupData.roomCustomAssets, 'roomCustomAssets');
              if (backupData.theme) processObject(backupData.theme, 'theme');
              if (backupData.customIcons) processObject(backupData.customIcons, 'customIcons');
              if (backupData.appearancePresets) processObject(backupData.appearancePresets, 'appearancePresets');
          } else {
              // Strip images for text only
              if (backupData.socialAppData?.userProfile) backupData.socialAppData.userProfile = stripBase64(backupData.socialAppData.userProfile);
              if (backupData.socialAppData?.userBg) backupData.socialAppData.userBg = stripBase64(backupData.socialAppData.userBg);
              if (backupData.roomCustomAssets) backupData.roomCustomAssets = stripBase64(backupData.roomCustomAssets);
              if (backupData.customIcons) backupData.customIcons = stripBase64(backupData.customIcons);
              if (backupData.appearancePresets) backupData.appearancePresets = stripBase64(backupData.appearancePresets);
              if (backupData.sarLocalState) backupData.sarLocalState = stripBase64(backupData.sarLocalState);
              if (backupData.theme) {
                  // Save preset decoration content before stripping (SVGs start with data:image and would be stripped)
                  const savedPresetDecos = backupData.theme.desktopDecorations
                      ?.filter(d => d.type === 'preset')
                      .map(d => ({ id: d.id, content: d.content }));
                  const strippedTheme = stripBase64(backupData.theme) as OSTheme;
                  // text_only 不帶圖片：內存裡的壁紙是 blob: objectURL（會話臨時，恢復端認不得），
                  // blobref 令牌 stripBase64 已清空——這裡補清 blob: 避免導出一個死鏈接壁紙。
                  if (strippedTheme.wallpaper && strippedTheme.wallpaper.startsWith('blob:')) strippedTheme.wallpaper = '';
                  backupData.theme = strippedTheme;
                  // Restore preset SVGs and remove image decorations (they have no data in text mode)
                  if (strippedTheme.desktopDecorations && savedPresetDecos) {
                      strippedTheme.desktopDecorations = strippedTheme.desktopDecorations
                          .map(d => {
                              const saved = savedPresetDecos.find(p => p.id === d.id);
                              return saved ? { ...d, content: saved.content } : d;
                          })
                          .filter(d => d.content && d.content !== '');
                  }
              }
          }

          // Stores that never contain base64 image data — skip recursive traversal
          const noImageStores = new Set([
              'memory_nodes', 'memory_vectors', 'memory_links', 'topic_boxes', 'anticipations', 'event_boxes',
              'room_plates', 'digest_reports', 'memory_tidy_runs', 'memory_pending_writes', 'memory_memos', 'memory_memo_runs', 'affinity_records', 'affinity_events',
              'year_reviews', 'bank_transactions', 'scheduled_messages', 'memory_batches', 'hotnews_snapshots',
              'character_groups',
              'story_theaters', 'story_theater_presets',
              'life_records', 'med_plans', 'life_record_settings'
          ]);

          // Chunked processObject for large arrays — yields to main thread every 200 items
          const processArrayChunked = async (arr: any[], fn: (item: any, index: number) => any, chunkSize = 200): Promise<any[]> => {
              if (arr.length <= chunkSize) return arr.map(fn);
              const result: any[] = [];
              for (let i = 0; i < arr.length; i += chunkSize) {
                  const chunk = arr.slice(i, i + chunkSize).map((item, offset) => fn(item, i + offset));
                  result.push(...chunk);
                  if (i + chunkSize < arr.length) {
                      await new Promise(r => setTimeout(r, 0));
                  }
              }
              return result;
          };

          // 純文字備份的低內存路徑：store 通過單事務 IDB 游標逐條讀取，剝圖後立即序列化進 ZIP 分片，
          // 不再 getAll 整表駐留。gallery/messages 中即使有大量 base64 圖片，峰值也只是一條記錄。
          const textOnlyFieldByStore: Record<string, string> = {
              characters: 'characters',
              character_groups: 'characterGroups',
              npcs: 'npcs',
              moment_posts: 'momentPosts',
              messages: 'messages',
              themes: 'customThemes',
              emojis: 'savedEmojis',
              emoji_categories: 'emojiCategories',
              gallery: 'galleryImages',
              diaries: 'diaries',
              tasks: 'tasks',
              anniversaries: 'anniversaries',
              room_todos: 'roomTodos',
              room_notes: 'roomNotes',
              groups: 'groups',
              journal_stickers: 'savedJournalStickers',
              social_posts: 'socialPosts',
              courses: 'courses',
              games: 'games',
              worldbooks: 'worldbooks',
              story_theaters: 'storyTheaters',
              story_theater_presets: 'storyTheaterPresets',
              story_theater_masks: 'storyTheaterMasks',
              novels: 'novels',
              songs: 'songs',
              bank_transactions: 'bankTransactions',
              xhs_activities: 'xhsActivities',
              xhs_stock: 'xhsStockImages',
              quizzes: 'quizSessions',
              guidebook: 'guidebookSessions',
              scheduled_messages: 'scheduledMessages',
              handbook: 'handbooks',
              trackers: 'trackers',
              tracker_entries: 'trackerEntries',
              hotnews_snapshots: 'hotNewsSnapshots',
              memory_nodes: 'memoryNodes',
              memory_links: 'memoryLinks',
              topic_boxes: 'topicBoxes',
              anticipations: 'anticipations',
              event_boxes: 'eventBoxes',
              room_plates: 'roomPlates',
              digest_reports: 'digestReports',
              memory_tidy_runs: 'memoryTidyRuns',
              memory_pending_writes: 'memoryPendingWrites',
              memory_memos: 'memoryMemos',
              memory_memo_runs: 'memoryMemoRuns',
              year_reviews: 'yearReviews',
              daily_schedule: 'dailySchedules',
              memory_batches: 'memoryBatches',
              pixel_home_assets: 'pixelHomeAssets',
              pixel_home_layouts: 'pixelHomeLayouts',
              vr_novels: 'vrNovels',
              vr_annotations: 'vrAnnotations',
              cc_custom_parts: 'customCreatorParts',
              vr_letters: 'vrLetters',
              vr_settings: 'vrSettings',
              vr_scripts: 'vrScripts',
              vr_plays: 'vrStagedPlays',
              vr_presets: 'vrPresets',
              worlds: 'worlds',
              world_episodes: 'worldEpisodes',
              life_records: 'lifeRecords',
              med_plans: 'medPlans',
              life_record_settings: 'lifeRecordSettings',
              bonds: 'bonds',
              bond_entries: 'bondEntries',
              bond_ledger: 'bondLedger',
              bond_feeling_log: 'bondFeelingLog',
              affinity_records: 'affinityRecords',
              affinity_events: 'affinityEvents',
              calendar_events: 'calendarEvents',
              trips: 'trips',
              date_stories: 'dateStories',
              meeting_presets: 'meetingPresets',
              date_summary_presets: 'dateSummaryPresets',
              xhs_owned_posts: 'xhsOwnedPosts',
              mall_categories: 'mallCategories',
              mall_products: 'mallProducts',
              mall_orders: 'mallOrders',
          };
          const prewrittenStores: BackupManifest['stores'] = {};
          // 整合／媒體分批寫的表：純文字那張對照表再加 assets（純文字不帶 assets，所以那邊沒列）
          const streamFieldByStore: Record<string, string> = { ...textOnlyFieldByStore, assets: 'assets' };
          // 媒體模式的角色只帶視覺素材（mediaAssets），不帶整張角色卡，免得還原時蓋掉文字資料
          const extractCharacterMedia = (c: CharacterProfile) => ({
              charId: c.id,
              avatar: c.avatar,
              companionAvatar: c.companionAvatar,
              companionTouchSettings: c.companionTouchSettings,
              sprites: c.sprites,
              // Date app sprite data: skin sets carry alternate sprite maps,
              // and customDateSprites/activeSkinSetId are required to wire them up.
              dateSkinSets: c.dateSkinSets,
              activeSkinSetId: c.activeSkinSetId,
              customDateSprites: c.customDateSprites,
              spriteConfig: c.spriteConfig,
              roomItems: c.roomConfig?.items?.reduce((acc: any, item: any) => {
                  // data:（舊值，processObject 抽成 assets/*）和 blobref
                  // 令牌（v3 原樣進包，二進制走 blobs/*）都算媒體，都帶走。
                  if (item.image && (item.image.startsWith('data:') || isBlobRef(item.image))) {
                      acc[item.id] = item.image;
                  }
                  return acc;
              }, {}),
              backgrounds: {
                  chat: c.chatBackground,
                  date: c.dateBackground,
                  roomWall: c.roomConfig?.wallImage,
                  roomFloor: c.roomConfig?.floorImage
              }
          });
          const textOnlyShardLimits = {
              maxLen: 4 * 1024 * 1024,
              maxItems: 500,
              hardMaxLen: 256 * 1024 * 1024,
          };

          // 向量二進制旁路（#2）：memory_vectors 歸一化拼成 bin + 索引（邏輯在 encodeVectorsForBackupChunked，
          // 那邊有 ensureFloat32 統一 Uint8Array / Float32Array / 遺留 number[] 三態），導出收尾交給
          // writeV2Backup 落進 zip——不進 backupData、不當普通數組分片，避開 number[] 進 JSON 的膨脹。
          let vectorPayload: Awaited<ReturnType<typeof encodeVectorsForBackupChunked>> | undefined;
          // Only voice Blobs reachable from the exported Live2D settings are portable.
          // Orphaned/cancelled companion generations must not silently bloat a backup.
          const companionVoiceAssetIdsForBackup = new Set<string>();

          for (const storeName of storesToProcess) {
              currentStep++;
              checkCancelled();
              const expectedRows = rowCounts[currentStep - 1] || 0;
              const startWeight = doneWeight;
              doneWeight += Math.max(1, expectedRows);
              let readRows = 0;
              let lastReportAt = 0;
              const reportRows = (force = false) => {
                  const now = performance.now();
                  if (!force && now - lastReportAt < 200) return;
                  lastReportAt = now;
                  const percent = TABLES_SHARE * (startWeight + Math.min(readRows, Math.max(1, expectedRows))) / rowBudget;
                  showProgress(`正在打包${backupStoreLabel(storeName)}`, percent, expectedRows > 1 ? formatProgressCount(readRows, expectedRows, '條') : undefined);
                  updateBackupRun({ phase: 'tables', percent });
              };
              reportRows(true);

              // 4500+ 條記憶若仍是早期 number[] 存儲，getAll 會先在 JS 堆裡膨脹成數百 MB。
              // 兩遍游標逐條掃描只常駐最終 Float32 緊湊 bin；格式仍是原來的單 bin + index。
              if (storeName === 'memory_vectors') {
                  vectorPayload = await encodeVectorsForBackupChunked(async (onBatch) => {
                      await DB.streamRawStoreData(storeName, item => {
                          checkCancelled();
                          readRows++;
                          reportRows();
                          onBatch([item]);
                      });
                  });
                  await new Promise(resolve => setTimeout(resolve, 0));
                  continue;
              }

              // 純文字模式的普通數組 store：逐條剝圖後立刻寫分片。這裡 continue 後不會再把
              // processedData 掛到 backupData，因此已處理的整表不會一直留到最終壓縮階段。
              const textOnlyField = mode === 'text_only' ? textOnlyFieldByStore[storeName] : undefined;
              if (textOnlyField) {
                  const writer = createV2ArrayFieldWriter(
                      zip as unknown as ZipFileWriter,
                      textOnlyField,
                      {
                          limits: textOnlyShardLimits,
                          onYield: () => new Promise<void>(resolve => setTimeout(resolve, 0)),
                      },
                  );
                  await DB.streamRawStoreData(storeName, (item) => {
                      checkCancelled();
                      readRows++;
                      reportRows();
                      // characters 也走這條低內存旁路；必須在逐條寫分片前規範化，
                      // 否則 text_only 會繞過下面 getAll 分支，把舊部署的絕對樣板房 URL 原樣帶走。
                      if (storeName === 'characters') normalizeCharacterRoomAssetsInPlace(item);
                      const processedItem = noImageStores.has(storeName) ? item : stripTextOnlyMedia(item);
                      writer.appendSync([processedItem]);
                  });
                  prewrittenStores[textOnlyField] = await writer.finish();
                  await zip.drain();
                  continue;
              }

              // 整合／媒體：陣列表分批讀、處理完就寫分片、寫完就放（plans/backup-streaming.md 第 4.3 節）。
              // 以前是 getAll 整張讀進 backupData、留到最後才寫；圖多的表會把所有圖一路握到打包結束。
              const mediaOnlyCharacters = storeName === 'characters' && mode === 'media_only';
              const streamField = mode === 'text_only'
                  ? undefined
                  : mediaOnlyCharacters ? 'mediaAssets' : streamFieldByStore[storeName];
              if (streamField) {
                  const fieldWriter = createV2ArrayFieldWriter(
                      zip as unknown as ZipFileWriter,
                      streamField,
                      { limits: textOnlyShardLimits, onYield: yieldToUi, onSerialized: collectSerialized },
                  );
                  // 這張表裡第幾筆（篩掉的不算）：只用在損壞圖片的位置說明和語音檔名
                  let rowIndex = 0;
                  await DB.getStoreDataChunked(storeName, async (batch: any[]) => {
                      checkCancelled();
                      readRows += batch.length;
                      let rows = batch;

                      if (storeName === 'characters') {
                          // Built-in room-template files belong to the app, not to the source deployment.
                          // Older builds stored their fully resolved origin in roomConfig; strip that origin
                          // from the export clone so restoring on another host/base path keeps every item.
                          for (const character of rows) normalizeCharacterRoomAssetsInPlace(character);
                          // v1 陪伴語音存在 blob_assets（普通備份不讀取該 store）。先遷移到
                          // assets 的二進制語音通道，稍後 assets store 才能把完整 Blob 寫進 ZIP。
                          await ensureCompanionVoiceAssetsForBackup(rows as CharacterProfile[]);
                          collectCharacterCompanionVoiceAssetIds(rows as CharacterProfile[])
                              .forEach(assetId => companionVoiceAssetIdsForBackup.add(assetId));
                      }

                      if (storeName === 'assets') {
                          rows = rows.filter((asset: { id?: string; data?: { favorite?: boolean } } | null | undefined) => {
                              if (!asset || typeof asset.id !== 'string') return true;
                              if (isRedundantManagedAssetId(asset.id)) return false;
                              // 主動消息、彼方、家園的排程在資料庫留的那份：只管這台設備的時刻，不隨備份搬（還原後由角色卡、世界補排）
                              if (isScheduleBackupAssetId(asset.id)) return false;
                              if (isCompanionVoiceAssetId(asset.id) && !companionVoiceAssetIdsForBackup.has(asset.id)) return false;
                              // Shared TTS rows and un-favorited message voice are implementation
                              // cache. Only explicit favorites and saved Live2D-preset dependencies
                              // join full/media backups; neither joins text-only backups.
                              return shouldIncludeVoiceRelatedAssetInBackup(asset, true);
                          });
                          // Blob is not JSON-serializable (`JSON.stringify(new Blob()) === '{}'`).
                          // Put allowed audio bytes in their own ZIP entries and leave a JSON-safe
                          // marker in the assets row. `tts_*` and ordinary un-favorited speech stay
                          // disposable cache and are not duplicated in backups.
                          await externalizeVoiceMessageBlobs(rows, (path, bytes) => {
                              zip.file(path, bytes, { compression: 'STORE' });
                          }, rowIndex);
                      }

                      if (storeName === 'messages' && mode === 'media_only') {
                          // Keep normal media messages plus lightweight call turns that own
                          // a retained frame / [圖片] marker. Import remains patch-mode.
                          rows = rows.filter((m: Message) => (
                              m.type === 'image'
                              || m.type === 'emoji'
                              || !!m.metadata?.cameraSnapshotRef
                              || m.metadata?.cameraSnapshotExpired === true
                          ));
                      }

                      // blobref 令牌不在這裡處理：v3 令牌原樣進 JSON，onSerialized 統一收集、
                      // 二進制隨 blobs/* 旁路走。data: 的舊圖由 processObject 抽成 assets/*。
                      const processed = rows.map((item: any, offset: number) => {
                          const index = rowIndex + offset;
                          if (mediaOnlyCharacters) {
                              // Character Logic: Export ONLY visual assets to mediaAssets array
                              // Do not export the full character array to avoid overwriting text data on import
                              return processObject(extractCharacterMedia(item as CharacterProfile), `characters[${index}](id=${String(item.id).slice(0, 80)})`);
                          }
                          if (noImageStores.has(storeName)) return item;
                          const id = item && typeof item === 'object'
                              ? String(item.id ?? item.uuid ?? item.key ?? '').replace(/[\r\n]/g, ' ').slice(0, 80)
                              : '';
                          return processObject(item, `${storeName}[${index}]${id ? `(id=${id})` : ''}`);
                      });
                      rowIndex += rows.length;

                      await fieldWriter.append(processed);
                      await zip.drain();
                      reportRows();
                      await yieldToUi();
                  }, backupBatchSize(storeName));
                  prewrittenStores[streamField] = await fieldWriter.finish();
                  // mediaAssets 開頭放了一個空陣列；已經分批寫進包裡，不能再讓 writeV2Backup 寫一次
                  if (mediaOnlyCharacters) delete (backupData as Record<string, unknown>).mediaAssets;
                  continue;
              }

              // 走到這裡的只剩單例表（user_profile、bank_data、life_sim、vr_music、vr_guestbook）：很小，整張讀
              const rawData = await DB.getRawStoreData(storeName);
              let processedData: any;

              // Fast path: stores with no image data skip expensive recursive traversal
              if (noImageStores.has(storeName)) {
                  processedData = rawData;
              } else if (mode === 'text_only') {
                  processedData = Array.isArray(rawData) && rawData.length > 200
                      ? await processArrayChunked(rawData, stripTextOnlyMedia)
                      : stripTextOnlyMedia(rawData);
              } else {
                  // Media & Theme Mode: Extract Images
                  processedData = Array.isArray(rawData) && rawData.length > 200
                      ? await processArrayChunked(rawData, (item, index) => {
                          const id = item && typeof item === 'object'
                              ? String(item.id ?? item.uuid ?? item.key ?? '').replace(/[\r\n]/g, ' ').slice(0, 80)
                              : '';
                          return processObject(item, `${storeName}[${index}]${id ? `(id=${id})` : ''}`);
                      })
                      : processObject(rawData, storeName);
              }

              // Assign to Backup Data
              switch(storeName) {
                  case 'characters': if(mode !== 'media_only') backupData.characters = processedData; break;
                  // 角色分組定義 —— 鍵名須與 importFullData 讀取的字段（data.characterGroups）對齊
                  case 'character_groups': backupData.characterGroups = processedData; break;
                  case 'npcs': backupData.npcs = processedData; break;
                  case 'moment_posts': backupData.momentPosts = processedData; break;
                  case 'messages': backupData.messages = processedData; break;
                  case 'themes': backupData.customThemes = processedData; break;
                  case 'emojis': backupData.savedEmojis = processedData; break;
                  case 'emoji_categories': backupData.emojiCategories = processedData; break;
                  case 'assets': backupData.assets = processedData; break;
                  case 'gallery': backupData.galleryImages = processedData; break;
                  case 'user_profile': if (processedData[0]) backupData.userProfile = processedData[0]; break;
                  case 'diaries': backupData.diaries = processedData; break;
                  case 'tasks': backupData.tasks = processedData; break;
                  case 'anniversaries': backupData.anniversaries = processedData; break;
                  case 'room_todos': backupData.roomTodos = processedData; break;
                  case 'room_notes': backupData.roomNotes = processedData; break;
                  case 'groups': backupData.groups = processedData; break;
                  case 'journal_stickers': backupData.savedJournalStickers = processedData; break;
                  case 'social_posts': backupData.socialPosts = processedData; break;
                  case 'courses': backupData.courses = processedData; break;
                  case 'games': backupData.games = processedData; break;
                  case 'worldbooks': backupData.worldbooks = processedData; break;
                  case 'story_theaters': backupData.storyTheaters = processedData; break;
                  case 'story_theater_presets': backupData.storyTheaterPresets = processedData; break;
                  case 'story_theater_masks': backupData.storyTheaterMasks = processedData; break;
                  case 'novels': backupData.novels = processedData; break;
                  case 'songs': backupData.songs = processedData; break;
                  case 'bank_transactions': backupData.bankTransactions = processedData; break;
                  case 'bank_data': {
                      if (Array.isArray(processedData)) {
                          const mainState = processedData.find((d: any) => d.id === 'main_state');
                          const dollhouseRecord = processedData.find((d: any) => d.id === 'dollhouse_state');
                          backupData.bankState = mainState ? { ...mainState, id: undefined } : undefined;
                          backupData.bankDollhouse = dollhouseRecord?.data || undefined;
                      }
                      break;
                  }
                  case 'xhs_activities': backupData.xhsActivities = processedData; break;
                  case 'xhs_stock': backupData.xhsStockImages = processedData; break;
                  case 'quizzes': backupData.quizSessions = processedData; break;
                  case 'guidebook': backupData.guidebookSessions = processedData; break;
                  case 'scheduled_messages': backupData.scheduledMessages = processedData; break;
                  case 'life_sim': backupData.lifeSimState = Array.isArray(processedData) ? (processedData[0] || null) : (processedData || null); break;
                  case 'handbook': backupData.handbooks = processedData; break;
                  case 'trackers': backupData.trackers = processedData; break;
                  case 'tracker_entries': backupData.trackerEntries = processedData; break;
                  case 'life_records': backupData.lifeRecords = processedData; break;
                  case 'med_plans': backupData.medPlans = processedData; break;
                  case 'life_record_settings': backupData.lifeRecordSettings = processedData; break;
                  case 'hotnews_snapshots': backupData.hotNewsSnapshots = processedData; break;
                  case 'memory_nodes': backupData.memoryNodes = processedData; break;
                  // memory_vectors 走二進制旁路（上面已 continue），不在此 switch 落 backupData
                  case 'memory_links': backupData.memoryLinks = processedData; break;
                  case 'topic_boxes': backupData.topicBoxes = processedData; break;
                  case 'anticipations': backupData.anticipations = processedData; break;
                  case 'event_boxes': backupData.eventBoxes = processedData; break;
                  case 'room_plates': backupData.roomPlates = processedData; break;
                  case 'digest_reports': backupData.digestReports = processedData; break;
                  case 'memory_tidy_runs': backupData.memoryTidyRuns = processedData; break;
                  case 'memory_pending_writes': backupData.memoryPendingWrites = processedData; break;
                  case 'memory_memos': backupData.memoryMemos = processedData; break;
                  case 'memory_memo_runs': backupData.memoryMemoRuns = processedData; break;
                  case 'year_reviews': backupData.yearReviews = processedData; break;
                  case 'daily_schedule': backupData.dailySchedules = processedData; break;
                  case 'memory_batches': backupData.memoryBatches = processedData; break;
                  case 'pixel_home_assets': backupData.pixelHomeAssets = processedData; break;
                  case 'pixel_home_layouts': backupData.pixelHomeLayouts = processedData; break;
                  // 「彼方」虛擬世界 —— 鍵名須與 importFullData 讀取的字段對齊
                  case 'vr_novels': backupData.vrNovels = processedData; break;
                  case 'vr_annotations': backupData.vrAnnotations = processedData; break;
                  case 'cc_custom_parts': backupData.customCreatorParts = processedData; break;
                  case 'vr_letters': backupData.vrLetters = processedData; break;
                  case 'vr_settings': backupData.vrSettings = processedData; break;
                  case 'vr_scripts': backupData.vrScripts = processedData; break;
                  case 'vr_plays': backupData.vrStagedPlays = processedData; break;        // 角色演過的話劇
                  case 'vr_presets': backupData.vrPresets = processedData; break;
                  // 單例 store：導入端期望單個對象（取首條），非數組
                  case 'vr_music': backupData.vrMusicRoom = Array.isArray(processedData) ? (processedData[0] || undefined) : (processedData || undefined); break;
                  case 'vr_guestbook': backupData.vrGuestbook = Array.isArray(processedData) ? (processedData[0] || undefined) : (processedData || undefined); break;
                  // 家園 —— 鍵名須與 importFullData 讀取的字段（data.worlds / data.worldEpisodes）對齊
                  case 'worlds': backupData.worlds = processedData; break;
                  case 'world_episodes': backupData.worldEpisodes = processedData; break;
                  case 'bonds': backupData.bonds = processedData; break;
                  case 'bond_entries': backupData.bondEntries = processedData; break;
                  case 'bond_ledger': backupData.bondLedger = processedData; break;
                  case 'bond_feeling_log': backupData.bondFeelingLog = processedData; break;
                  case 'affinity_records': backupData.affinityRecords = processedData; break;
                  case 'affinity_events': backupData.affinityEvents = processedData; break;
                  case 'calendar_events': backupData.calendarEvents = processedData; break;
                  case 'trips': backupData.trips = processedData; break;
                  case 'date_stories': backupData.dateStories = processedData; break;
                  case 'meeting_presets': backupData.meetingPresets = processedData; break;
                  case 'date_summary_presets': backupData.dateSummaryPresets = processedData; break;
                  case 'xhs_owned_posts': backupData.xhsOwnedPosts = processedData; break;
                  case 'mall_categories': backupData.mallCategories = processedData; break;
                  case 'mall_products': backupData.mallProducts = processedData; break;
                  case 'mall_orders': backupData.mallOrders = processedData; break;
              }

              await new Promise(resolve => setTimeout(resolve, 10));
          }

          checkCancelled();
          showProgress('正在寫入設定與索引', TABLES_SHARE);
          updateBackupRun({ phase: 'tables', percent: TABLES_SHARE });

          // --- v2 分片序列化（替代老的單根 data.json）---
          // 不再把所有數據拼成一根 data.json：單根字符串逼近 ~512M 會確定性 RangeError。
          // 改成每個數組字段分片寫進 stores/<field>.NNN.json、其餘非數組字段進 metadata.json、
          // 收尾寫 manifest.json 當導入契約。導入端按 manifest 把各片拼回與這裡完全相同的 data
          // 對象，餵給原封不動的 importFullData——還原語義（clear-and-add / merge / 單例 /
          // media_only 補丁……）不在這裡重寫。詳見 utils/backupFormat.ts。
          await writeV2Backup(
              zip as unknown as ZipFileWriter,
              backupData as Record<string, any>,
              {
                  mode,
                  createdAt: Date.now(),
                  assetCount,
                  vectors: vectorPayload,
                  prewrittenStores,
                  // 剩下還在 backupData 裡的陣列（協同工作的訊息等）也用小分片，一片壓完就寫出去
                  limits: textOnlyShardLimits,
                  onYield: async () => { checkCancelled(); await zip.drain(); await yieldToUi(); },
                  onSerialized: collectSerialized,
              },
          );

          // v3 blob 旁路收尾：被引用令牌的 Blob 直寫 blobs/<id>（原文件字節，全程不經
          // base64），附 blobs/index.json。圖已丟的令牌跳過——死令牌留在 JSON 裡，
          // 恢復端渲染為空，與 v2 置空串的用戶可見結果等價。
          if (collectSerialized && referencedBlobTokens.size > 0) {
              showProgress('正在打包圖片和附件', TABLES_SHARE, formatProgressCount(0, referencedBlobTokens.size, '張'));
              updateBackupRun({ phase: 'media', percent: TABLES_SHARE });
              let lastBlobReportAt = 0;
              // 只讀本機那份：原圖已經搬上雲端的帶縮圖，原圖在哪裡記在索引裡，還原後照樣接得上
              const thumbs = new Map((await DB.listThumbBlobAssets()).map(t => [BLOBREF_PREFIX + t.id, t.thumbOf]));
              const { missing } = await writeBlobsToZip(
                  zip as unknown as ZipFileWriter,
                  referencedBlobTokens,
                  getLocalBlobForRef,
                  {
                      getThumbOf: token => thumbs.get(token),
                      // 一張讀進來、寫出去、放掉，再讀下一張
                      onYield: async () => { checkCancelled(); await zip.drain(); await yieldToUi(); },
                      onProgress: (done, total) => {
                          const percent = TABLES_SHARE + (done / Math.max(1, total)) * (MEDIA_END - TABLES_SHARE);
                          const now = performance.now();
                          if (now - lastBlobReportAt < 200 && done < total) return;
                          lastBlobReportAt = now;
                          showProgress('正在打包圖片和附件', percent, formatProgressCount(done, total, '張'));
                          updateBackupRun({ phase: 'media', percent });
                      },
                  },
              );
              if (missing.length > 0) {
                  console.warn(`備份時 ${missing.length} 個圖片令牌已無對應數據，已跳過:`, missing);
              }
          }

          if (malformedImageCount > 0) {
              zip.file(
                  'diagnostics/malformed-images.json',
                  JSON.stringify(buildMalformedImageDiagnostics({
                      createdAt: new Date().toISOString(),
                      mode,
                      total: malformedImageCount,
                      items: malformedImageDiagnostics,
                  }), null, 2),
              );
          }

          // 收尾：寫目錄。前面每個檔案都已經壓好寫出去了，這一步很快，不會再卡在最後幾 %。
          checkCancelled();
          // 收尾很快，不給取消了（取消到一半的目錄沒意義）
          showProgress('正在收尾', MEDIA_END, undefined, false);
          updateBackupRun({ phase: 'finalize', percent: MEDIA_END });
          const content = await zip.finish();
          activeZip = null;
          endBackupRun();
          if (exportAbortRef.current === exportController) exportAbortRef.current = null;

          setSysOperation({ status: 'idle', message: '', progress: 100 });
          // 備份成功 → 推進「該備份啦」提醒的計時（本地導出 / 雲備份都走這裡，一處覆蓋兩條路徑）
          markBackupDone();
          if (malformedImageCount > 0) {
              console.warn(`[Backup] 備份已完成，已從導出副本跳過 ${malformedImageCount} 處損壞圖片`, malformedImageDiagnostics);
              addToast(`備份已生成，已跳過 ${malformedImageCount} 處無法恢復的損壞圖片；其他數據已正常保存`, 'info');
          }
          return content;

      } catch (e: any) {
          if (exportAbortRef.current === exportController) exportAbortRef.current = null;
          if (isBackupCancelled(e)) {
              // 按了取消：收掉寫到一半的包和暫存檔，原樣丟出去讓呼叫的地方說「已取消」
              try { await activeZip?.abort(); } catch { /* 收不乾淨也算取消了 */ }
              endBackupRun();
              void clearBackupTempFiles({ prefixes: ['backup-'] });
              setSysOperation({ status: 'idle', message: '', progress: 0 });
              throw e;
          }
          console.error("Export Failed", e);
          try { await activeZip?.abort(); } catch { /* 已經在報錯了，收不乾淨也不蓋掉原因 */ }
          endBackupRun();
          // 暫存檔寫不成（空間不夠、寫完驗不過、背景執行緒掛了）：資料本身沒問題，改用記憶體重跑一次
          if (opfsSink?.failed && !forcedSink) {
              addToast(opfsSink.quotaExceeded
                  ? '剩餘空間不夠放備份的暫存檔，改用記憶體重新打包（比較吃記憶體）'
                  : '暫存檔寫入失敗，改用記憶體重新打包', 'info');
              return exportSystemImpl(mode, 'memory');
          }
          setSysOperation({ status: 'idle', message: '', progress: 0 });
          throw new Error("導出失敗: " + e.message);
      }
  };

  const importSystem = async (fileOrJson: File | string): Promise<void> => {
      const sourceName = typeof fileOrJson === 'string' ? 'json' : fileOrJson.name;
      const sourceSize = typeof fileOrJson === 'string'
          ? (typeof Blob !== 'undefined' ? new Blob([fileOrJson]).size : fileOrJson.length)
          : fileOrJson.size;
      const restoredAssetFiles = new Set<string>();
      let totalAssetFiles = 0;
      let lastProgress = 0;
      let lastCurrent = '解析備份文件';
      let lastCurrentFile: string | undefined;
      let lastCurrentFileSize: number | undefined;

      const buildImportMessage = (headline: string, update: ImportProgressUpdate = {}) => {
          const lines = [headline];
          const current = update.current ?? lastCurrent;
          const currentFile = update.currentFile ?? lastCurrentFile;
          const currentFileSize = update.currentFileSize ?? lastCurrentFileSize;
          if (current) lines.push(`當前部分：${current}`);
          if (typeof update.itemTotal === 'number' && update.itemTotal > 0) {
              lines.push(`條目：${update.itemDone || 0}/${update.itemTotal}`);
          }
          if (currentFile) {
              const sizeText = formatBytes(currentFileSize);
              lines.push(`當前文件：${currentFile}${sizeText ? ` · ${sizeText}` : ''}`);
          }
          if (sourceName !== 'json' && update.current === '解析備份文件') {
              const sizeText = formatBytes(sourceSize);
              lines.push(`備份：${sourceName}${sizeText ? ` · ${sizeText}` : ''}`);
          }
          return lines.join('\n');
      };

      const showImportProgress = (
          phase: string,
          headline: string,
          progress: number,
          update: ImportProgressUpdate = {}
      ) => {
          if (update.current !== undefined) lastCurrent = update.current;
          if (update.currentFile !== undefined) lastCurrentFile = update.currentFile;
          if (update.currentFileSize !== undefined) lastCurrentFileSize = update.currentFileSize;
          lastProgress = Math.max(lastProgress, Math.min(99, Math.max(0, progress)));
          markImportInProgress(phase, sourceName, {
              sourceSize,
              assetDone: restoredAssetFiles.size,
              assetTotal: totalAssetFiles || undefined,
              ...update,
          });
          setSysOperation({
              status: 'processing',
              message: buildImportMessage(headline, update),
              progress: lastProgress,
          });
      };

      const countZipAssetFiles = (zip: BackupZipReader) => {
          const files = Object.values((zip as any).files || {}) as any[];
          return files.filter(file => file && !file.dir && typeof file.name === 'string' && file.name.startsWith('assets/')).length;
      };

      const estimateBase64Bytes = (base64: string) => {
          const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
          return Math.max(0, Math.floor(base64.length * 3 / 4) - padding);
      };

      /**
       * 早期備份（一整根 data.json）邊讀邊組：大表不進記憶體（plans/backup-streaming.md 第 3c 批）。
       * 小檔、排查開關（localStorage backup_v1_reader = 'legacy'）、或邊讀邊組沒成功時回 null，呼叫端照舊整根讀。
       */
      const tryStreamV1 = async (makeChunks: () => AsyncIterable<Uint8Array>, totalBytes: number): Promise<FullBackupData | null> => {
          let forceLegacy = false;
          try { forceLegacy = localStorage.getItem('backup_v1_reader') === 'legacy'; } catch { /* ignore */ }
          if (forceLegacy || !(totalBytes >= V1_STREAM_MIN_BYTES)) return null;
          try {
              return await assembleV1Stream(makeChunks(), {
                  lazyFields: LAZY_IMPORT_FIELDS,
                  createSpill: createImportSpill,
                  onProgress: bytes => showImportProgress('parsing', '正在解析備份文件...',
                      2 + Math.floor(Math.min(1, bytes / Math.max(1, totalBytes)) * 28), { current: '解析備份文件' }),
                  onYield: () => new Promise<void>(r => setTimeout(r, 0)),
              }) as FullBackupData;
          } catch (error) {
              // 檔案真的壞掉的話，下面整根讀也會報錯，錯誤訊息照舊；只是拆解器自己的問題的話，這裡就救回來了
              console.warn('[Backup] 邊讀邊組沒成功，改用整根讀', error);
              return null;
          }
      };

      showImportProgress('parsing', '正在解析備份文件...', 1, { current: '解析備份文件', sourceSize });
      // 還原期間磁碟上可能有暫存檔，不能被清掉（utils/backupRunState.ts）
      beginRestoreRun();
      try {
          let data: FullBackupData;
          let zip: BackupZipReader | null = null;

          if (typeof fileOrJson === 'string') {
              data = JSON.parse(fileOrJson);
          } else {
              if (!fileOrJson.name.endsWith('.zip')) {
                  try {
                      const jsonFile = fileOrJson;
                      const streamed = await tryStreamV1(() => blobChunks(jsonFile), jsonFile.size);
                      if (streamed) {
                          data = streamed;
                      } else {
                          const text = await fileOrJson.text();
                          data = JSON.parse(text);
                      }
                  } catch (e) {
                      throw new Error("無效的文件格式，請上傳 .zip 或 .json");
                  }
              } else {
                  const loadedZip = await openBackupZip(fileOrJson);
                  zip = loadedZip;
                  totalAssetFiles = countZipAssetFiles(loadedZip);
                  const manifestFile = loadedZip.file("manifest.json");
                  if (manifestFile) {
                      // v2：manifest 驅動的分片備份。assembleV2Backup 只讀 zip、組裝內存對象，
                      // 校驗不過直接拋錯——此時 importFullData 還沒調，DB 一字未動。
                      let manifest: BackupManifest;
                      try {
                          manifest = JSON.parse(await manifestFile.async("string"));
                      } catch {
                          throw new Error("損壞的備份包：manifest.json 解析失敗");
                      }
                      data = await assembleV2Backup(
                          loadedZip as unknown as ZipFileReader,
                          manifest,
                          {
                              // 大表不先組成陣列：寫庫時才一片一片讀（plans/backup-streaming.md 第 3b 批）
                              lazyFields: LAZY_IMPORT_FIELDS,
                              onYield: () => new Promise<void>(r => setTimeout(r, 0)),
                              onShardProgress: (field, idx, total) => {
                                  showImportProgress('parsing', '正在解析備份分片...',
                                      5 + Math.floor((idx / Math.max(1, total)) * 25),
                                      { current: `分片 ${field}` });
                              },
                          },
                      ) as FullBackupData;
                  } else {
                      // v1（老備份）：單根 data.json，原樣保留，老備份永遠打得開。
                      const dataFile = loadedZip.file("data.json");
                      if (!dataFile) throw new Error("損壞的備份包: 缺少 data.json");
                      // 隨機讀取器開的檔才有 chunks()；退回 JSZip 時沒有，照舊整根讀
                      const streamed = typeof (dataFile as { chunks?: unknown }).chunks === 'function'
                          ? await tryStreamV1(() => dataFile.chunks(), dataFile._data?.uncompressedSize || 0)
                          : null;
                      if (streamed) {
                          data = streamed;
                      } else {
                          let jsonStr = await dataFile.async("string");
                          data = JSON.parse(jsonStr);
                          jsonStr = '';
                      }
                  }
              }
          }

          // 必須發生在 restoreAssetsInPlace / DB.importFullData 之前：不受支持的第三方
          // 備份一旦命中特徵就整包拒絕，不能出現“導入了一半才報錯”的狀態。
          assertSupportedSullyBackup(data);

          // 在 importFullData 為釋放內存逐項清空 data 字段前凍結“這是否是主歷史替換”。
          // 新版 media_only 明確不動 SAR；舊備份沒有 mode 時，只要帶 characters/messages
          // 就按整檔恢復處理，避免導入後繼續沿用另一份歷史的公告/卡池/推演記錄。
          const replacesPrimaryHistory = data.collaborationBackupMode !== 'media_only'
              && (Object.prototype.hasOwnProperty.call(data, 'characters')
                  || Object.prototype.hasOwnProperty.call(data, 'messages'));

          // 協同文件先完整讀出並校驗，再開始寫任何主數據庫。這樣文件索引損壞或 ZIP
          // 缺項時會整包中止，不會出現主數據已恢復、協同文件只回來一半的狀態。
          let collaborationAssetRecords: Array<{ id: string; blob: Blob; createdAt: number }> | undefined;
          if (data.collaborationAssetIndex !== undefined) {
              collaborationAssetRecords = [];
              if (data.collaborationAssetIndex.length > 0 && !zip) {
                  throw new Error('損壞的備份包：協同文件缺少 ZIP 數據');
              }
              for (let index = 0; index < data.collaborationAssetIndex.length; index++) {
                  const item = data.collaborationAssetIndex[index];
                  if (!item?.id || !item.path?.startsWith('collaboration/assets/')) {
                      throw new Error('損壞的備份包：協同文件索引無效');
                  }
                  const entry = zip?.file(item.path);
                  if (!entry) throw new Error(`損壞的備份包：缺少協同文件 ${item.path}`);
                  const bytes = await entry.async('uint8array');
                  if (typeof item.size === 'number' && item.size >= 0 && bytes.byteLength !== item.size) {
                      throw new Error(`損壞的備份包：協同文件大小不符 ${item.path}`);
                  }
                  const fileBytes = new Uint8Array(bytes.byteLength);
                  fileBytes.set(bytes);
                  collaborationAssetRecords.push({
                      id: item.id,
                      blob: new Blob([fileBytes.buffer], { type: item.mimeType || 'application/octet-stream' }),
                      createdAt: Number(item.createdAt) || Date.now(),
                  });
                  if (index % 10 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
              }
          }

          // v2 backups keep favorite voice bytes outside JSON. Rehydrate every marker
          // before DB.importFullData starts, so a missing/truncated file aborts while
          // the current database is still untouched.
          if (zip && Array.isArray(data.assets)) {
              await restoreVoiceMessageBlobs(data.assets, async path => {
                  const entry = zip?.file(path);
                  return entry ? entry.async('uint8array') : null;
              });
          }

          // v3 blob 旁路：令牌原樣在 JSON 裡，二進制在 blobs/*。readBlobsIndex 先把索引
          // 與文件齊全性驗完（此時一個字節沒寫），再按原令牌 id 寫回 blob_assets——令牌
          // 身份保住，JSON 引用零改寫、零重編碼。中途失敗直接中止導入：主數據尚未寫庫，
          // 已寫回的部分只是孤兒 blob，由手動 GC 收口。v2 老包沒有索引文件，這裡是 no-op。
          if (zip) {
              const blobEntries = await readBlobsIndex(zip as unknown as ZipFileReader);
              if (blobEntries.length > 0) {
                  await restoreBlobsFromZip(
                      zip as unknown as ZipFileReader,
                      blobEntries,
                      restoreBlobRef,
                      {
                          onYield: () => new Promise<void>(r => setTimeout(r, 0)),
                          onProgress: (done, total, id) => {
                              showImportProgress('assets', '正在恢復圖片二進制...',
                                  30 + Math.floor((done / Math.max(1, total)) * 5),
                                  { current: `圖片二進制 ${done}/${total}`, currentFile: id });
                          },
                      },
                  );
              }
          }

          const hadAssetStoreBackup = data.assets !== undefined;
          const hadCustomIconsBackup = data.customIcons !== undefined;
          const hadAppearancePresetsBackup = data.appearancePresets !== undefined;

          const restoreAssetsInPlace = async (root: any, label = '數據'): Promise<void> => {
              if (!zip) return;

              type Ref = { parent: any; key: string | number; filename: string };
              const refsByFile = new Map<string, Ref[]>();
              const seen = new WeakSet<object>();
              const stack: any[] = [root];
              while (stack.length) {
                  const node = stack.pop();
                  if (node === null || typeof node !== 'object') continue;
                  if (seen.has(node)) continue;
                  seen.add(node);
                  if (Array.isArray(node)) {
                      for (let i = 0; i < node.length; i++) {
                          const v = node[i];
                          if (typeof v === 'string' && v.startsWith('assets/')) {
                              const filename = v.slice('assets/'.length);
                              const refs = refsByFile.get(filename) || [];
                              refs.push({ parent: node, key: i, filename });
                              refsByFile.set(filename, refs);
                          } else if (v && typeof v === 'object') {
                              stack.push(v);
                          }
                      }
                  } else {
                      for (const k in node) {
                          if (!Object.prototype.hasOwnProperty.call(node, k)) continue;
                          const v = node[k];
                          if (typeof v === 'string' && v.startsWith('assets/')) {
                              const filename = v.slice('assets/'.length);
                              const refs = refsByFile.get(filename) || [];
                              refs.push({ parent: node, key: k, filename });
                              refsByFile.set(filename, refs);
                          } else if (v && typeof v === 'object') {
                              stack.push(v);
                          }
                      }
                  }
              }

              const entries = Array.from(refsByFile.entries());
              if (entries.length === 0) return;

              for (const [filename, refs] of entries) {
                  const fileInZip = zip.file(`assets/${filename}`) as (JSZipFileLike & { _data?: { compressedSize?: number; uncompressedSize?: number } }) | null;
                  const hintedSize = fileInZip?._data?.uncompressedSize || fileInZip?._data?.compressedSize;
                  showImportProgress('assets', '正在恢復素材...', 35 + Math.floor((restoredAssetFiles.size / Math.max(1, totalAssetFiles || entries.length)) * 35), {
                      current: label,
                      currentFile: filename,
                      currentFileSize: hintedSize,
                      assetDone: restoredAssetFiles.size,
                      assetTotal: totalAssetFiles || entries.length,
                  });

                  try {
                      if (!fileInZip) {
                          console.warn(`Missing asset in backup: assets/${filename}`);
                          continue;
                      }
                      const base64 = await fileInZip.async("base64");
                      const ext = (filename.split('.').pop() || 'png').toLowerCase();
                      const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg'
                          : ext === 'gif' ? 'image/gif'
                          : ext === 'webp' ? 'image/webp'
                          : 'image/png';
                      const dataUri = `data:${mime};base64,${base64}`;
                      for (const ref of refs) {
                          ref.parent[ref.key] = dataUri;
                      }
                      const decodedSize = estimateBase64Bytes(base64);
                      restoredAssetFiles.add(filename);
                      showImportProgress('assets', '正在恢復素材...', 35 + Math.floor((restoredAssetFiles.size / Math.max(1, totalAssetFiles || entries.length)) * 35), {
                          current: label,
                          currentFile: filename,
                          currentFileSize: decodedSize,
                          assetDone: restoredAssetFiles.size,
                          assetTotal: totalAssetFiles || entries.length,
                      });
                  } catch {
                      console.warn(`Failed to restore asset: assets/${filename}`);
                  }
                  await new Promise<void>(resolve => setTimeout(resolve, 0));
              }
          };

          showImportProgress('database', '正在寫入數據庫...', 50, { current: '準備寫入數據庫', currentFile: '' });
          await DB.importFullData(data, {
              beforeWrite: restoreAssetsInPlace,
              onProgress: progress => {
                  const sectionRatio = progress.sectionTotal > 0
                      ? progress.sectionDone / progress.sectionTotal
                      : 0;
                  const itemRatio = progress.itemTotal && progress.sectionTotal > 0
                      ? ((progress.itemDone || 0) / progress.itemTotal) / progress.sectionTotal
                      : 0;
                  const dbProgress = 50 + Math.floor(Math.min(1, sectionRatio + itemRatio) * 40);
                  showImportProgress('database', '正在寫入數據庫...', dbProgress, {
                      current: progress.stage === 'done' ? `${progress.label}完成` : progress.label,
                      currentFile: '',
                      itemDone: progress.itemDone,
                      itemTotal: progress.itemTotal,
                  });
              },
          });

          const hasCollaborationBackup = data.collaborationSessions !== undefined
              || data.collaborationMessages !== undefined
              || data.collaborationCategories !== undefined
              || data.collaborationSettings !== undefined
              || collaborationAssetRecords !== undefined;
          if (hasCollaborationBackup) {
              showImportProgress('database', '正在恢復協同工作...', 91, { current: '協同窗口與文件', currentFile: '' });
              const { CollaborationStore } = await import('../features/collaboration/store');
              await CollaborationStore.importBackup({
                  sessions: data.collaborationSessions,
                  messages: data.collaborationMessages,
                  categories: data.collaborationCategories,
                  settings: data.collaborationSettings,
                  assets: collaborationAssetRecords,
              }, {
                  replaceAssets: data.collaborationBackupMode === 'full',
              });
          }
          
          showImportProgress('settings', '正在恢復系統設置...', 92, { current: '系統設置', currentFile: '' });
          if (data.sarLocalState) await restoreAssetsInPlace(data.sarLocalState, 'SAR 存檔');
          restoreSARLocalBackup(data.sarLocalState, { replaceMissing: replacesPrimaryHistory });
          if (data.chatInputPreferences !== undefined) saveChatInputPreferences(data.chatInputPreferences);
          if (data.theme) {
              await restoreAssetsInPlace(data.theme, '系統主題');
              await updateTheme(data.theme);
          }
          if (data.apiConfig) updateApiConfig(data.apiConfig);
          if (data.checkPhoneApi !== undefined) setCheckPhoneApi(data.checkPhoneApi ?? null);
          if (data.availableModels) saveModels(data.availableModels);
          if (data.apiPresets) savePresets(data.apiPresets);
          if (data.realtimeConfig) updateRealtimeConfig(data.realtimeConfig); // 恢復實時感知配置
          if (data.memoryPalaceConfig) updateMemoryPalaceConfig(data.memoryPalaceConfig); // 恢復記憶宮殿全局配置

          if (data.customIcons !== undefined || data.appearancePresets !== undefined) {
              await restoreAssetsInPlace(data.customIcons, '應用圖標');
              await restoreAssetsInPlace(data.appearancePresets, '外觀預設');
              const existingAssets = await DB.getAllAssets();
              if (Array.isArray(existingAssets)) {
                  for (const asset of existingAssets) {
                      if (data.customIcons !== undefined && asset.id.startsWith('icon_')) {
                          await DB.deleteAsset(asset.id);
                      }
                      if (data.appearancePresets !== undefined && asset.id.startsWith('appearance_preset_')) {
                          await DB.deleteAsset(asset.id);
                      }
                  }
              }
              if (data.customIcons) {
                  for (const [appId, iconUrl] of Object.entries(data.customIcons)) {
                      const stored = iconUrl.startsWith('data:') ? await migrateDataUrlToRef(iconUrl) : iconUrl;
                      await DB.saveAsset(`icon_${appId}`, stored);
                  }
              }
              if (data.appearancePresets) {
                  const migratedPresets: AppearancePreset[] = [];
                  for (const preset of data.appearancePresets) {
                      const migrated = await migrateAppearancePresetBlobRefs(preset);
                      migratedPresets.push(migrated);
                      await DB.saveAsset(`appearance_preset_${migrated.id}`, JSON.stringify(migrated));
                  }
                  data.appearancePresets = migratedPresets;
              }
          }

          // Restore Study Room settings
          if (data.studyApiConfig) localStorage.setItem('study_api_config', JSON.stringify(data.studyApiConfig));
          if (data.studyTutorPresets) localStorage.setItem('study_tutor_presets', JSON.stringify(data.studyTutorPresets));

          // Restore 雲端配置
          if (data.cloudBackupConfig) localStorage.setItem('os_cloud_backup_config', JSON.stringify(data.cloudBackupConfig));
          if (data.imageCloudConfig) localStorage.setItem(IMAGE_CLOUD_CONFIG_KEY, JSON.stringify(data.imageCloudConfig));
          if (data.remoteVectorConfig) localStorage.setItem('os_remote_vector_config', JSON.stringify(data.remoteVectorConfig));

          // Restore 推送憑據 (VAPID)
          if (data.pushVapid) localStorage.setItem('push_vapid_v1', JSON.stringify(data.pushVapid));


          // Restore Memory Palace 水位線
          if (data.memoryPalaceHighWaterMarks) {
              for (const [charId, hwm] of Object.entries(data.memoryPalaceHighWaterMarks)) {
                  if (typeof hwm === 'number' && hwm > 0) {
                      localStorage.setItem(`mp_lastMsgId_${charId}`, String(hwm));
                  }
              }
          }

          // Restore Memory Palace UI flags（人格檢測已跑過 / 首次 banner 已見等）
          if (data.memoryPalaceFlags && typeof data.memoryPalaceFlags === 'object') {
              for (const [key, val] of Object.entries(data.memoryPalaceFlags)) {
                  if (typeof val === 'string') {
                      // 只允許恢復 mp_ 前綴的鍵，避免導入數據汙染其它 localStorage
                      if (key.startsWith('mp_personality_tried_')
                          || key.startsWith('mp_first_archive_notice_')) {
                          localStorage.setItem(key, val);
                      }
                  }
              }
          }

          // Restore Chat 翻譯 / 歸檔 / 潤色設置
          if (typeof data.chatTranslateSourceLang === 'string') localStorage.setItem('chat_translate_source_lang', data.chatTranslateSourceLang);
          if (typeof data.chatTranslateTargetLang === 'string') localStorage.setItem('chat_translate_lang', data.chatTranslateTargetLang);
          if (data.chatTranslateEnabledByChar && typeof data.chatTranslateEnabledByChar === 'object') {
              for (const [charId, enabled] of Object.entries(data.chatTranslateEnabledByChar)) {
                  localStorage.setItem(`chat_translate_enabled_${charId}`, enabled ? 'true' : 'false');
              }
          }
          if (data.chatTranslateExpandedByChar && typeof data.chatTranslateExpandedByChar === 'object') {
              for (const [charId, expanded] of Object.entries(data.chatTranslateExpandedByChar)) {
                  localStorage.setItem(`chat_translate_expanded_${charId}`, expanded ? 'true' : 'false');
              }
          }
          if (data.chatTranslateSourceLangByChar && typeof data.chatTranslateSourceLangByChar === 'object') {
              for (const [charId, lang] of Object.entries(data.chatTranslateSourceLangByChar)) {
                  if (typeof lang === 'string') localStorage.setItem(`chat_translate_source_lang_${charId}`, lang);
              }
          }
          if (data.chatTranslateTargetLangByChar && typeof data.chatTranslateTargetLangByChar === 'object') {
              for (const [charId, lang] of Object.entries(data.chatTranslateTargetLangByChar)) {
                  if (typeof lang === 'string') localStorage.setItem(`chat_translate_lang_${charId}`, lang);
              }
          }
          if (data.chatArchivePrompts !== undefined) localStorage.setItem('chat_archive_prompts', JSON.stringify(data.chatArchivePrompts));
          if (typeof data.chatActiveArchivePromptId === 'string') localStorage.setItem('chat_active_archive_prompt_id', data.chatActiveArchivePromptId);
          if (data.characterRefinePrompts !== undefined) localStorage.setItem('character_refine_prompts', JSON.stringify(data.characterRefinePrompts));
          if (typeof data.characterActiveRefinePromptId === 'string') localStorage.setItem('character_active_refine_prompt_id', data.characterActiveRefinePromptId);
          if (data.dateRerollPresets !== undefined) localStorage.setItem('date_reroll_presets', JSON.stringify(data.dateRerollPresets));

          // Restore UI / 偏好
          if (typeof data.scheduleAppTheme === 'string') localStorage.setItem('schedule_app_theme', data.scheduleAppTheme);
          if (typeof data.handbookLifestreamDepth === 'string') localStorage.setItem('handbook_lifestream_depth', data.handbookLifestreamDepth);
          if (typeof data.groupchatContextLimit === 'number') localStorage.setItem('groupchat_context_limit', String(data.groupchatContextLimit));
          if (data.browserConfig && typeof data.browserConfig === 'object') {
              if (typeof data.browserConfig.braveKey === 'string') localStorage.setItem('browser_brave_key', data.browserConfig.braveKey);
              if (typeof data.browserConfig.useRealSearch === 'boolean') localStorage.setItem('browser_use_real_search', data.browserConfig.useRealSearch ? 'true' : 'false');
          }
          if (typeof data.bm25Mode === 'string') localStorage.setItem('bm25_mode', data.bm25Mode);
          if (typeof data.lastActiveCharId === 'string') localStorage.setItem('os_last_active_char_id', data.lastActiveCharId);
          restoreStoryTheaterAppearanceSetting(data.storyTheaterAppearance);
          if (data.dreamCollection && typeof data.dreamCollection === 'object') localStorage.setItem('os_dream_collection', JSON.stringify(data.dreamCollection));
          if (typeof data.gotchiAccentHue === 'string' && /^\d+$/.test(data.gotchiAccentHue)) localStorage.setItem('tama_accent_hue', data.gotchiAccentHue);
          if (data.eventNotifFlags && typeof data.eventNotifFlags === 'object') {
              for (const [key, val] of Object.entries(data.eventNotifFlags)) {
                  // 只允許 sullyos_ 前綴，避免汙染其它鍵
                  if (typeof val === 'string' && key.startsWith('sullyos_')) {
                      localStorage.setItem(key, val);
                  }
              }
          }
          
          if (data.socialAppData) {
              await restoreAssetsInPlace(data.socialAppData, '動態設置');
              if (data.socialAppData.charHandles) localStorage.setItem('spark_char_handles', JSON.stringify(data.socialAppData.charHandles));
              
              // Restore heavy assets to DB
              if (data.socialAppData.userProfile) await DB.saveAsset('spark_social_profile', JSON.stringify(data.socialAppData.userProfile));
              if (data.socialAppData.userBg) await DB.saveAsset('spark_user_bg', data.socialAppData.userBg);
          }
          
          // Restore Room Custom Assets to DB (migrate old format on import)
          if (data.roomCustomAssets) {
              await restoreAssetsInPlace(data.roomCustomAssets, '房間自定義素材');
              const migratedAssets = data.roomCustomAssets.map((a: any) => ({
                  ...a,
                  id: a.id || `asset_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
                  visibility: a.visibility || 'public',
              }));
              await DB.saveAsset('room_custom_assets_list', JSON.stringify(migratedAssets));
          }

          const chars = await DB.getAllCharacters();
          const groupsList = await DB.getGroups();
          const themes = await DB.getThemes();
          const user = await DB.getUserProfile();
          const books = await DB.getAllWorldbooks();
          const novelList = await DB.getAllNovels();
          const songList = await DB.getAllSongs();
          
          if (hadAssetStoreBackup || hadCustomIconsBackup || hadAppearancePresetsBackup) {
              const assets = await DB.getAllAssets();
              const loadedIcons: Record<string, string> = {};
              const loadedPresets: AppearancePreset[] = [];
              if (Array.isArray(assets)) {
                  for (const a of assets) {
                      if (a.id.startsWith('icon_')) {
                          const stored = a.data.startsWith('data:') ? await migrateDataUrlToRef(a.data) : a.data;
                          loadedIcons[a.id.replace('icon_', '')] = stored;
                          if (stored !== a.data) await DB.saveAsset(a.id, stored);
                      }
                      if (a.id.startsWith('appearance_preset_')) {
                          try {
                              loadedPresets.push(JSON.parse(a.data));
                          } catch {}
                      }
                  }
              }
              setCustomIcons(loadedIcons);
              loadedPresets.sort((a, b) => b.createdAt - a.createdAt);
              setAppearancePresets(loadedPresets);
          }

          // 導入後的角色清單（下面主動消息 2.0 對帳要用規範化之後的那份）
          let importedChars = chars;
          if (chars.length > 0) {
              let importedAutoContextCount = 0;
              let importedContextMigrated = false;
              const importedLineBase = user || ({} as UserProfile);
              const normalizedChars = chars.map(c => {
                  const normalized = normalizeCharacterDefaults(normalizeCharacterImpression(c));
                  const migration = migrateCharacterContextRange(normalized);
                  if (migration.migrated) importedContextMigrated = true;
                  if (migration.resetAutoContext) importedAutoContextCount++;
                  const withLines = withLineFields(importedLineBase, migration.character, { resync: !isPersonaLinesEnabled() });
                  if (withLines !== migration.character) importedContextMigrated = true;
                  return withLines;
              });
              if (importedContextMigrated) {
                  await Promise.all(normalizedChars.map(c => DB.saveCharacter(c)));
              }
              setCharacters(normalizedChars);
              importedChars = normalizedChars;
              if (importedAutoContextCount > 0) {
                  setTimeout(() => addToast(
                      `導入的舊設置已升級：${importedAutoContextCount} 個全自動記憶角色已使用自適應上下文。`,
                      'info',
                  ), 600);
              }
          }
          if (groupsList.length > 0) setGroups(groupsList);
          if (themes.length > 0) setCustomThemes(themes);
          if (user) setUserProfileBase(user);
          if (books.length > 0) setWorldbooks(books);
          if (novelList.length > 0) setNovels(novelList);
          if (songList.length > 0) setSongs(songList);

          // ─── 主動消息 2.0：導入後跟雲端對一次帳 ───
          // 導入換掉了整套角色，worker 那邊卻還停在導入前：舊檔角色的遠端任務變成無主任務
          // 到點照樣推送，新檔角色的 fire_pack 和工具憑據則停格在導入前那一刻。
          // 整段 best-effort：這是恢復流程的收尾，雲端夠不著不該讓已經寫好的本地數據回滾。
          try {
              const amsgWorkerUrl = (await ActiveMsgStore.getGlobalConfig()).workerUrl?.trim();
              if (amsgWorkerUrl) {
                  const knownCharIds = new Set(importedChars.map(c => c.id));
                  const orphanCharIds = new Set<string>();
                  const remoteTasks = await ActiveMsgClient.listAllTasks();
                  for (const task of remoteTasks) {
                      if (typeof task?.uuid !== 'string') continue;
                      const owner = typeof task?.charId === 'string' ? task.charId : '';
                      // 關係線的任務掛在線的雲端 id 上（utils/amsgCloudLine.ts），拆回角色再認
                      if (owner && knownCharIds.has(cloudLine(owner).charId)) continue;
                      if (owner) orphanCharIds.add(owner);
                      // 「導入即放棄舊數據」：這條任務的主人在新檔裡已經不存在了（連主人是誰
                      // 都沒投影出來的同理），它正屬於該一起放棄的部分，取消就是對的。
                      await ActiveMsgClient.cancelTask(task.uuid).catch(() => {});
                  }
                  // 憑據清單是另一條線索：只配過 API、沒排過任務的角色在任務表裡根本不露面，
                  // 但 credId 的形狀是 `char:<charId>/<用途>`，角色身份就編在那個字符串裡。
                  try {
                      for (const { credId } of await ActiveMsgClient.listLlmCredentials()) {
                          const parsed = parseCharCredId(credId);
                          if (parsed && !knownCharIds.has(cloudLine(parsed.charId).charId)) orphanCharIds.add(parsed.charId);
                      }
                  } catch (e) {
                      console.warn('[amsg2] 導入後讀雲端憑據清單失敗，孤兒角色可能漏清', e);
                  }
                  // 取消任務只解決「還會不會響」。舊檔角色在雲端那份上下文（完整角色卡 +
                  // 最近 30 條對話原文，一個角色 32KB 起步）和那幾行 API 憑據還留著，而且
                  // 新檔裡已經沒有這個角色，再沒有任何一條路會去刷新它或清掉它——角色命名
                  // 空間在 worker 側沒有 TTL，不在這裡清就是永久留著。
                  for (const charId of orphanCharIds) {
                      await purgeCloudCharById(charId).catch(() => {});
                  }
                  // 留下來的角色逐個刷雲端快照，同時把導入進來的實時感知憑據傳上去。
                  // 走同一個入口：雲端提示詞是按憑據裁過的，兩者必須同進同退。
                  // 有 AI 任務的角色才會真的上傳（門在 markAmsgStateDirty 裡）。
                  syncAmsgToolConfigAndPrompts(
                      data.realtimeConfig || realtimeConfig,
                      { characters: importedChars, userProfile: applyActivePersona(user || userProfile), userProfileBase: user || userProfileBase, groups: groupsList },
                  );
              }
          } catch (e) {
              console.warn('[amsg2] 導入後雲端對帳失敗（本地數據已恢復，不受影響）', e);
          }

          setSysOperation({ status: 'idle', message: '', progress: 100 });
          clearImportInProgress();
          addToast('恢復成功，系統即將重啟...', 'success');
          setTimeout(() => window.location.reload(), 1500);

      } catch (e: any) {
          console.error("Import Error:", e);
          endRestoreRun();
          setSysOperation({ status: 'idle', message: '', progress: 0 });
          const msg = e instanceof SyntaxError ? 'JSON 格式錯誤' : (e.message || '未知錯誤');
          markImportInProgress('error', sourceName, {
              sourceSize,
              current: lastCurrent,
              currentFile: lastCurrentFile,
              currentFileSize: lastCurrentFileSize,
              assetDone: restoredAssetFiles.size,
              assetTotal: totalAssetFiles || undefined,
              error: msg,
          });
          throw new Error(`恢復失敗: ${msg}`);
      }
  };

  /**
   * 把這台設備和它名下的雲端數據一起歸零。
   *
   * 雲端那一步必須排在刪庫**之前**：2.0 的連接信息（worker 地址、主密鑰、用戶 id）
   * 就住在馬上要刪掉的 ActiveMsg 庫裡，刪完就再也夠不著那台 worker 了——而云端留著的
   * 任務會繼續到點跑、繼續燒 API 額度、繼續往這台設備推消息。
   *
   * 「重置全部數據」是用戶明確表達過毀滅意圖的操作，所以這裡可以真刪雲端；換地址、
   * 清空地址那幾個沒有這層意味的操作一律只提示、不動手。
   *
   * 雲端沒清乾淨就先不刪本地（除非調用方 force）：本地一刪，用戶連重試的入口都沒有了。
   * 判據只看任務和角色上下文這兩樣——前者不清會繼續燒錢，後者是聊天原文；憑據行和推送
   * 訂閱沒清成只記一筆，不攔著用戶重置（老 worker 上壓根沒有憑據表，拿它當判據會把
   * 一批根本沒東西可清的人堵在門口）。
   */
  const resetSystem = async (options?: { force?: boolean }): Promise<ResetSystemResult> => {
    try {
      const cleanup = await wipeAmsgCloudDataForReset();
      if (!options?.force && cleanup.status === 'failed') {
        return { status: 'cloud-cleanup-failed', workerUrl: cleanup.workerUrl, detail: cleanup.detail };
      }
      await DB.deleteDB();
      await ActiveMsgStore.deleteDB();
      await clearAllCaches();
      localStorage.clear();
      window.location.reload();
      return { status: 'done' };
    } catch (e) {
      console.error(e);
      addToast('重置失敗，請手動清除瀏覽器數據', 'error');
      return { status: 'failed' };
    }
  };
  const openApp = (appId: AppID) => { appReturn.forget(appId); setActiveApp(appId); };
  // 從角色名片跳過去的 App（utils/appLaunch.ts）：按返回回到原本的聊天，不是桌面
  const closeApp = () => {
    const back = appReturn.take(activeAppRef.current);
    if (back) back(); else setActiveApp(AppID.Launcher);
  };
  // 從聊天直接進入某角色的見面：切換當前角色 + 標記自動進入 + 打開見面 App
  const openDateWithChar = (charId: string, meetup?: DateMeetup) => {
    setActiveCharacterId(charId);
    setDateAutoStartMeetup(meetup || null);
    setDateAutoStartCharId(charId);
    setActiveApp(AppID.Date);
  };
  const consumeDateAutoStart = () => { setDateAutoStartCharId(null); setDateAutoStartMeetup(null); };
  const openCallWithChar = (charId: string, mode: 'voice' | 'video', incomingReason?: string) => {
    setActiveCharacterId(charId);
    setCallAutoStart({ charId, mode, ...(incomingReason !== undefined ? { incomingReason } : {}) });
    setActiveApp(AppID.Call);
  };
  const consumeCallAutoStart = () => setCallAutoStart(null);
  const openGroupChat = (groupId: string) => {
    setPendingGroupChatId(groupId);
    setActiveApp(AppID.GroupChat);
  };
  const consumePendingGroupChat = () => setPendingGroupChatId(null);
  const unlock = () => setIsLocked(false);

  const suspendCall = (info: { charId: string; charName: string; charAvatar?: string; startedAt: number; bubbles?: any[]; sessionId?: string; elapsedSeconds?: number; voiceLang?: string; pendingAvatarTouches?: AvatarTouchRecord[] }) => {
    setSuspendedCall(info);
    setActiveApp(AppID.Launcher);
  };
  const resumeCall = () => {
    setActiveApp(AppID.Call);
  };
  const clearSuspendedCall = () => {
    setSuspendedCall(null);
  };

  // --- Back Handler Logic ---
  const registerBackHandler = useCallback((handler: () => boolean) => {
      backHandlerRef.current = handler;
      return () => {
          if (backHandlerRef.current === handler) {
              backHandlerRef.current = null;
          }
      };
  }, []);

  const handleBack = useCallback(() => {
      if (backHandlerRef.current) {
          const handled = backHandlerRef.current();
          if (handled) return;
      }
      // Default: Close App
      if (activeApp !== AppID.Launcher) {
          closeApp();
      }
  }, [activeApp, closeApp]);

  const value: OSContextType = {
    activeApp,
    openApp,
    closeApp,
    theme,
    updateTheme,
    virtualTime,
    apiConfig,
    updateApiConfig,
    isLocked,
    unlock,
    isDataLoaded,
    characters,
    activeCharacterId,
    addCharacter,
    updateCharacter,
    activeLineFor,
    personaLinesEnabled,
    updateLine,
    deleteCharacter,
    setCharBenched,
    addCharacters,
    setActiveCharacterId,
    characterGroups,
    createCharacterGroup,
    renameCharacterGroup,
    setCharacterGroupSections,
    setCharacterGroupStyle,
    updateCharacterGroup,
    deleteCharacterGroup,
    worldbooks,
    addWorldbook,
    updateWorldbook,
    deleteWorldbook,
    updateWorldbooks,
    deleteWorldbooks,
    arrangeWorldbooks,
    novels,
    addNovel,
    updateNovel,
    deleteNovel,
    songs,
    addSong,
    updateSong,
    deleteSong,
    groups,
    createGroup,
    updateGroup,
    deleteGroup,
    userProfile,
    userProfileBase,
    updateUserProfile,
    addUserPersona,
    updateUserPersona,
    deleteUserPersona,
    setActivePersonaId,
    availableModels,
    setAvailableModels,
    apiPresets,
    addApiPreset,
    updateApiPreset,
    removeApiPreset,
    realtimeConfig,
    updateRealtimeConfig,
    memoryPalaceConfig,
    updateMemoryPalaceConfig,
    syncEmotionApiToAllCharacters,
    remoteVectorConfig,
    updateRemoteVectorConfig,
    customThemes,
    addCustomTheme,
    removeCustomTheme,
    appearancePresets,
    saveAppearancePreset,
    applyAppearancePreset,
    deleteAppearancePreset,
    renameAppearancePreset,
    exportAppearancePreset,
    importAppearancePreset,
    toasts,
    addToast,
    errorDialog,
    showError,
    dismissError,
    customIcons,
    setCustomIcon,
    resetAppearance,
    lastMsgTimestamp,
    unreadMessages,
    clearUnread,
    proactiveComposingChars,
    cloudBackupConfig,
    updateCloudBackupConfig,
    cloudBackupToWebDAV,
    cloudRestoreFromWebDAV,
    listCloudBackups,
    exportSystem,
    importSystem,
    resetSystem,
    sysOperation,
    cancelSysOperation,
    systemLogs,
    markLogsRead,
    deleteAllLogs,
    registerBackHandler,
    handleBack,
    suspendedCall,
    suspendCall,
    resumeCall,
    clearSuspendedCall,
    dateAutoStartCharId,
    dateAutoStartMeetup,
    openDateWithChar,
    consumeDateAutoStart,
    callAutoStart,
    openCallWithChar,
    consumeCallAutoStart,
    pendingGroupChatId,
    openGroupChat,
    consumePendingGroupChat
  };

  return (
    <OSContext.Provider value={value}>
      {children}
    </OSContext.Provider>
  );
};

export const useOS = () => {
  const context = useContext(OSContext);
  if (context === undefined) {
    throw new Error('useOS must be used within an OSProvider');
  }
  return context;
};
