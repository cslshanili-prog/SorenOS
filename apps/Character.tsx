import WorldTimeEditor from '../components/character/WorldTimeEditor';
import { TIME_AWARENESS_OPTIONS, resolveTimeAwareness, timeAwarenessPatch } from '../utils/timeAwareness';
import { loadCharacterContextMessages } from '../utils/chatContextRange';
import { liveStyleId, STYLE_NONE, styleLabel } from '../utils/imageStyle';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { useOS } from '../context/OSContext';
import { AppID, CharacterProfile, CharacterExportData, UserImpression, MemoryFragment, type CharacterGroup, type LineField } from '../types';
import { groupForSwitcher, newSectionId } from '../utils/worldSections';
import WorldSectionsEditor from '../components/character/WorldSectionsEditor';
import { Books, BookOpen } from '@phosphor-icons/react';
import Modal from '../components/os/Modal';
import { processImage } from '../utils/file';
import { DB } from '../utils/db';
import { ContextBuilder } from '../utils/context';
import { chatMemoryTimeFor, lineMemoryWriteClock } from '../utils/lineStoryTimeLoad';
import { storyDateLabel } from '../utils/storyTimeMap';
import { resolveCharCalendar } from '../utils/worldCalendar';
import { chatMemoryTime, describeClockNote, makeChatClock } from '../utils/dateStoryTime';
import { memoryCalendarFor } from '../utils/memoryCalendar';
import { archiveDayView } from '../utils/archiveStoryTime';
import { fragmentDayLabel, fragmentStoryDay, storyDateFields, withStoryDate } from '../utils/memoryFragmentDate';
import { resolveCharacterChatApi } from '../utils/characterApi';
import { buildSARMemoryBoundaryInstruction, buildStoryMirrorBoundaryInstruction, formatMessageWithTime, formatMessageForPrompt } from '../utils/messageFormat';
import { DEFAULT_ARCHIVE_PROMPTS } from '../components/chat/ChatConstants';
import ImpressionPanel from '../components/character/ImpressionPanel';
import { isSupporting, sortByCast } from '../utils/castRole';
import CastGeneratorPage from '../components/character/CastGeneratorPage';
import AltAccountsSection from '../components/character/AltAccountsSection';
import ExpandableTextarea from '../components/common/ExpandableTextarea';
import StCardImport, { StCardImportButton, type StCardImportHandle } from '../components/character/StCardImport';
import CharacterImageGenPanel from '../components/character/CharacterImageGenPanel';
import RoomPlatePanel from '../components/character/RoomPlatePanel';
import MemoryArchivist from '../components/character/MemoryArchivist';
import { resolveLinkedArchives, useLinkedArchives } from '../utils/memoryPalace/linkedArchive';
import { editMemorySummary } from '../utils/memoryArchiveEdit';
import { applyLinkedArchiveDeletion, LINKED_ARCHIVE_DELETED, type LinkedArchiveDeletionDetail } from '../utils/memoryPalace/linkedArchiveDeletion';
import ChibiStudio, { ChibiShelfPanel } from '../components/character/ChibiStudio';
import CharacterSpriteManager, { CharacterSpritePanel } from '../components/character/CharacterSpriteManager';
import TokenImg from '../components/os/TokenImg';
import { resolveBlobRefsDeep, migrateDataUrlToRef } from '../utils/blobRef';
import { characterLaunch } from '../utils/characterLaunch';
import { CharacterRelationTab } from '../components/affinity/CharacterRelationTab';
import { changedCharFields, charFormSavable } from '../utils/charFormPatch';
import { appReturn, memoryPalaceLaunch } from '../utils/appLaunch';
import { safeFetchJson, extractContent } from '../utils/safeApi';
import VoiceProfileFields from '../components/voice/VoiceProfileFields';
import { CharRelationsField, PrimaryPersonaField } from '../components/character/CastLineFields';
import { normalizeUserImpression } from '../utils/impression';
import { parseGeneratedImpression } from '../utils/impressionGeneration';
import { injectMemoryPalace } from '../utils/memoryPalace/pipeline';
import { charTimeZoneSource, COMMON_TIMEZONES, resolveCharBaseTimeZone, tzLabel } from '../utils/timezone';
import { resolveCharPlaceWithSource } from '../utils/location';
import LocationFields from '../components/common/LocationFields';
import { toMountedWorldbook } from '../utils/worldbook';
import { stripSensitiveCardFields } from '../utils/characterCard';
import { shareOrDownloadFile } from '../utils/shareExport';
import { readShareText } from '../utils/pngShare';
import { confirmExportSafety } from '../utils/exportGuard';
import { trackEvent } from '../utils/analytics';
import BriefPersonaField from '../components/character/BriefPersonaField';
import IdentityFields from '../components/character/IdentityFields';
import ProfileBasicsFields from '../components/common/ProfileBasicsFields';
import IdentityBatchFillPage from '../components/character/IdentityBatchFillPage';
import DialogueExamplesField from '../components/character/DialogueExamplesField';
import ChatGreetingsField from '../components/character/ChatGreetingsField';
import AddFriendPage from '../components/chat/AddFriendPage';
import { knowPersonaDirectly, strangerAction } from '../utils/friendRequest';
import { greetingsOf, greetingsPatch } from '../utils/greetings';
import { sortCharacterGroups, GROUP_FILTER_UNGROUPED } from '../components/character/CharacterGroupFilter';
import {
    EXTERNAL_MEMORY_MAX_CHARS,
    extractExternalMemoryText,
    getExternalMemoryLengthInfo,
    getExternalMemoryOverLimitMessage,
} from '../utils/memoryPalace/externalMemory';
import { resolveUserProfileForChar, globalPersonaKey } from '../utils/userPersona';
import { isPrimaryLine, lineArgOf, linePatchForChar, lineView } from '../utils/chatLine';
import LinePersonaPicker from '../components/user/LinePersonaPicker';
import ContextInsightPanel from '../components/character/ContextInsightPanel';
import { CharacterTile, NewCharacterTile } from '../components/character/CharacterTile';
import { loadTileLayout, loadWorldFilters, resolveWorldFilter, saveTileLayout, saveWorldFilters, tilePageSize, withWorldFilter, worldFilterChips, worldFilterSlot, worldHasFilter, worldListBlocks, type TileLayout, type WorldListFilter } from '../utils/characterListView';
import CardFaceField from '../components/character/CardFaceField';

// ── 神經鏈接 · 列表頁視覺件（淡紫留白風）────────────────────
// 之前的「星點 + 玻璃飾帶 + 華麗頭像框」看久了眼花、低端機也重繪卡。
// 改成留白為主的乾淨版：純淡紫底、圓角方鈕、樸素圓頭像、素白卡片。
// 無常駐動畫 / 無 filter / 無大模糊陰影，既清爽又省電。僅列表頁，編輯頁不動。

/** 頂欄圓角方鈕（squircle）：白底細紫描邊 + 線性圖標 + 底部小字標籤 */
const ToolButton: React.FC<{ label: string; title?: string; onClick: () => void; children: React.ReactNode }> = ({ label, title, onClick, children }) => (
    <button onClick={onClick} title={title} className="flex flex-col items-center gap-1.5 active:scale-90 transition-transform">
        <span className="w-12 h-12 flex items-center justify-center rounded-2xl bg-white border border-violet-200/80 text-violet-500 shadow-[0_2px_6px_rgba(140,120,200,0.10)]">
            {children}
        </span>
        <span className="text-[11px] text-violet-400/90 font-medium tracking-wider">{label}</span>
    </button>
);

/**
 * embedded：角色名片的「設定」分頁把這一頁的「設定」直接嵌進去（components/chat/CharacterCard.tsx，
 * plans/character-card.md）。只有那一個角色、只有「設定」那些欄位，沒有頂欄和其他分頁；
 * 存檔只寫改過的欄位（utils/charFormPatch.ts）。
 */
export interface CharacterEmbedProps {
  charId: string;
  /** 記憶、印象、形象這些在完整的角色頁：名片負責跳過去再回來 */
  onOpenFull?: () => void;
}

/**
 * 歸檔某日、批量總結時核心上下文的時間：「現在」和記憶的日期照這條線故事的時鐘（私聊設了時間、或見面自己設了時間）；
 * 都沒設回空的，跟以前一字不差。
 */
async function archiveTimeOptions(lineChar: CharacterProfile): Promise<{ now?: number; clockNote?: string; memoryTime?: Awaited<ReturnType<typeof chatMemoryTimeFor>> }> {
    const clock = makeChatClock(lineChar);
    const memoryTime = await chatMemoryTimeFor(lineChar).catch(() => undefined);
    return { ...(clock ? { now: clock.now, clockNote: describeClockNote(clock) } : {}), ...(memoryTime ? { memoryTime } : {}) };
}

const Character: React.FC<{ embedded?: CharacterEmbedProps }> = ({ embedded }) => {
  const { closeApp, openApp, characters, activeCharacterId, setActiveCharacterId, addCharacter, updateCharacter, updateLine, activeLineFor, deleteCharacter, characterGroups, createCharacterGroup, renameCharacterGroup, setCharacterGroupStyle, updateCharacterGroup, setCharacterGroupSections, deleteCharacterGroup, apiConfig, addToast, userProfile: globalUserProfile, userProfileBase, worldbooks, addWorldbook, apiPresets, personaLinesEnabled, setCharBenched } = useOS();
  const launchIntent = embedded ? null : characterLaunch.peek();
  const launchedBackToCaller = useRef(!!launchIntent?.backToCaller);
  // 神經鏈接頂部「主角 / 配角」分頁（配角是同一張表的角色，plans/persona-line-batch6.md）
  const [topTab, setTopTab] = useState<'characters' | 'supporting'>(() => launchIntent?.tab || 'characters');
  // 關係線預覽開著：主角／配角分開列（配角是同一張表的角色，plans/persona-line-batch6.md）；關著照舊全列
  const [showCastGenerator, setShowCastGenerator] = useState(false);
  // 批次補別名與身份（plans/character-identity-fields.md 3.6）
  const [showIdentityBatch, setShowIdentityBatch] = useState(false);
  // 小號不單獨列，在本人編輯頁的「小號」那一區（關係線第 7 批）
  const listChars = personaLinesEnabled
      ? sortByCast(characters.filter(c => !c.altOf && (topTab === 'supporting') === isSupporting(c)))
      : characters.filter(c => !c.altOf);
  const [view, setView] = useState<'list' | 'detail'>(() => embedded || launchIntent?.charId ? 'detail' : 'list');
  const [charPage, setCharPage] = useState(0); // 角色列表分頁（大卡每頁 6 個、小卡 12 個，僅未建分組時）
  // 卡的大小（一排兩張大卡／三張小卡）、世界裡怎麼看（依分組／全部／某一組），都記在這台裝置（utils/characterListView.ts）
  const [tileLayout, setTileLayoutState] = useState<TileLayout>(loadTileLayout);
  const setTileLayout = (layout: TileLayout) => { setTileLayoutState(layout); saveTileLayout(layout); };
  const compactTiles = tileLayout === 'small';
  const tileGrid = compactTiles ? 'grid grid-cols-3 gap-2' : 'grid grid-cols-2 gap-3';
  const [worldFilters, setWorldFilters] = useState<Record<string, WorldListFilter>>(loadWorldFilters);
  const setWorldFilter = (slot: string, value: WorldListFilter) => setWorldFilters(prev => {
      const next = withWorldFilter(prev, slot, value);
      saveWorldFilters(next);
      return next;
  });
  // 分組展開狀態：存"已展開"的分組 id（未記錄 = 收起）。跨會話記住，key 見下
  const [expandedGroups, setExpandedGroups] = useState<string[]>(() => {
      try {
          const raw = localStorage.getItem('os_char_groups_expanded');
          if (raw) {
              const arr = JSON.parse(raw);
              if (Array.isArray(arr)) return arr;
          }
      } catch {}
      return [GROUP_FILTER_UNGROUPED]; // 首次進入只展開「未分組」，命名分組默認收起
  });
  const toggleGroupExpanded = (id: string) => {
      setExpandedGroups(prev => {
          const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
          try { localStorage.setItem('os_char_groups_expanded', JSON.stringify(next)); } catch {}
          return next;
      });
  };
  const [detailTab, setDetailTab] = useState<'identity' | 'memory' | 'impression' | 'relation' | 'plates' | 'chibi' | 'context'>(() => launchIntent?.openChibiStudio ? 'chibi' : launchIntent?.detailTab || 'identity');
  // QQ捏人工坊（手辦櫃）全屏覆蓋層
  const [showChibiStudio, setShowChibiStudio] = useState(() => !!launchIntent?.openChibiStudio);
  const [showSpriteManager, setShowSpriteManager] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(() => embedded?.charId || launchIntent?.charId || null);
  const [formData, setFormData] = useState<CharacterProfile | null>(null);
  // 身份照這個角色的綁定走（角色自己指定 > 世界預設 > 全域默認），見 utils/userPersona.ts
  // 關係線（plans/persona-line-batch3.md）：神經鏈接的印象、月度總結、激活月份、手動整理傳統記憶都照「現在的我」那條線。
  // formData 一直是原角色卡（編輯頁會整張自動存回去）；這幾個欄位改讀 editView、改寫走 handleLineChange。
  const editLine = useMemo(() => (formData ? activeLineFor(formData) : null),
      // eslint-disable-next-line react-hooks/exhaustive-deps
      [formData?.id, formData?.knownPersonaKeys, formData?.primaryPersonaKey, activeLineFor]);
  const editView = useMemo(() => (formData && editLine ? lineView(formData, editLine) : formData), [formData, editLine]);
  // 神經鏈接「記憶」照這條線故事裡的日子分天（utils/memoryFragmentDate.ts）；世界有曆法時照世界的寫
  const archiveLineTime = useMemo(() => (editView ? chatMemoryTime(editView) : undefined), [editView]);
  const archiveCalendar = useMemo(() => memoryCalendarFor(formData?.id), [formData?.id, formData?.groupId]);
  const userProfile = useMemo(() => (editView ? resolveUserProfileForChar(userProfileBase, editView) : globalUserProfile), [editView, userProfileBase, globalUserProfile]);
  const memoryCharacter = characters.find(character => character.id === formData?.id) || formData;
  // 上下文分頁：照存好的角色、這條線算（plans/context-insight.md）
  const { groups: chatGroups } = useOS();
  const insightChar = useMemo(() => {
      const saved = characters.find(character => character.id === formData?.id);
      return saved && editLine ? lineView(saved, editLine) : saved || null;
  }, [characters, formData?.id, editLine]);
  const insightUser = useMemo(() => (insightChar ? resolveUserProfileForChar(userProfileBase, insightChar) : null), [insightChar, userProfileBase]);
  const linkedMemoryEnabled = !!memoryCharacter?.memoryPalaceEnabled;
  const archiveMemories = useLinkedArchives(formData?.id, formData?.memories, linkedMemoryEnabled);
  const { memoryPalaceConfig, remoteVectorConfig } = useOS();
  useEffect(() => {
      const applyDeletion = (event: Event) => {
          const detail = (event as CustomEvent<LinkedArchiveDeletionDetail>).detail;
          if (!detail?.nodeId || !['delete', 'keep'].includes(detail.choice)) return;
          setFormData(previous => previous?.id === detail.charId
              ? { ...previous, memories: applyLinkedArchiveDeletion(previous.memories || [], detail.nodeId, detail.choice) }
              : previous);
      };
      window.addEventListener(LINKED_ARCHIVE_DELETED, applyDeletion);
      return () => window.removeEventListener(LINKED_ARCHIVE_DELETED, applyDeletion);
  }, []);
  const [expandedMountedBookIds, setExpandedMountedBookIds] = useState<Set<string>>(new Set());
  const [isCompressing, setIsCompressing] = useState(false);
  // 頭像 URL 輸入的 draft, 不逐字 commit 到 formData.avatar —— 否則每輸入一個字符,
  // 所有引用 char.avatar 的 <img> 都會拿到不完整字符串當相對路徑請求根目錄,
  // 導致打字時瘋狂 GET / 和滿屏破圖. 失焦 / 回車才校驗 + commit.
  const [avatarUrlDraft, setAvatarUrlDraft] = useState('');
  // 生活紀錄 App「⋯」裡關掉的模塊——對應的小開關行直接不顯示
  const [hiddenLifeModules, setHiddenLifeModules] = useState<string[]>([]);
  useEffect(() => {
      DB.getLifeRecordSettings()
          .then(s => setHiddenLifeModules(s?.hiddenModules || []))
          .catch(() => {});
  }, []);
  useEffect(() => {
      // 內嵌在名片裡時不碰字條：那張字條是給真的打開角色頁用的
      if (!embedded) characterLaunch.consume();
  }, []);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cardImportRef = useRef<HTMLInputElement>(null);
  
  // Race Condition Guards
  const editingIdRef = useRef<string | null>(null);
  
  // Modals
  const [showImportModal, setShowImportModal] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  const [showBatchModal, setShowBatchModal] = useState(false); 
  const [deleteConfirmTarget, setDeleteConfirmTarget] = useState<string | null>(null);
  // 雲端 amsg2 任務沒清乾淨、本地刪除被攔下的角色 → 彈「重試 / 仍然刪除」二次確認。
  const [cloudCleanupFailTarget, setCloudCleanupFailTarget] = useState<string | null>(null);
  // 刪除要先 await 雲端任務取消（名下有 amsg2 任務時），期間鎖住按鈕防連點。
  const [isDeleting, setIsDeleting] = useState(false);
  const [showWorldbookModal, setShowWorldbookModal] = useState(false); // New Modal
  // 掛載世界書彈窗：搜索詞 + 當前展開的分組（分組默認摺疊，避免全量條目一次性渲染卡爆）
  const [wbModalSearch, setWbModalSearch] = useState('');
  const [wbModalExpandedCategory, setWbModalExpandedCategory] = useState<string | null>(null);
  const [showGroupModal, setShowGroupModal] = useState(false); // 世界與分組管理
  const [sectionDraft, setSectionDraft] = useState<string | null>(null); // 編輯頁「新建分組並指派」
  const [newGroupName, setNewGroupName] = useState('');
  const [pendingWorldDelete, setPendingWorldDelete] = useState<string | null>(null); // 刪世界要按兩下
  // 編輯頁「新建分組並指派」的內聯輸入
  const [detailGroupDraft, setDetailGroupDraft] = useState<string | null>(null);

  const [importText, setImportText] = useState('');
  const [exportText, setExportText] = useState('');
  const [isProcessingMemory, setIsProcessingMemory] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const importLengthInfo = useMemo(() => getExternalMemoryLengthInfo(importText), [importText]);

  // Batch Summarize State
  const [batchRange, setBatchRange] = useState({ start: '', end: '' });
  const [isBatchProcessing, setIsBatchProcessing] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');

  // Archive Prompts State (shared with ChatApp)
  const [archivePrompts, setArchivePrompts] = useState<{id: string, name: string, content: string}[]>(DEFAULT_ARCHIVE_PROMPTS);
  const [selectedPromptId, setSelectedPromptId] = useState<string>('preset_rational');
  const [editingPrompt, setEditingPrompt] = useState<{id: string, name: string, content: string} | null>(null);
  const [showPromptEditor, setShowPromptEditor] = useState(false);

  // Impression State

  const [isGeneratingImpression, setIsGeneratingImpression] = useState(false);
  // Load archive prompts from localStorage (shared with ChatApp)
  useEffect(() => {
      const savedPrompts = localStorage.getItem('chat_archive_prompts');
      if (savedPrompts) {
          try {
              const parsed = JSON.parse(savedPrompts);
              const merged = [...DEFAULT_ARCHIVE_PROMPTS, ...parsed.filter((p: any) => !p.id.startsWith('preset_'))];
              setArchivePrompts(merged);
          } catch(e) {}
      }
      const savedId = localStorage.getItem('chat_active_archive_prompt_id');
      if (savedId) setSelectedPromptId(savedId);
  }, []);

  // Sync Ref with State
  useEffect(() => {
      editingIdRef.current = editingId;
  }, [editingId]);

  // CRITICAL FIX: Breaking the render loop.
  // We only sync from global 'characters' to local 'formData' when:
  // 1. We enter edit mode (view becomes detail)
  // 2. We switch character IDs
  useEffect(() => {
    if (editingId && view === 'detail') {
        // Only if formData is not set OR the ID doesn't match
        if (!formData || formData.id !== editingId) {
            const target = characters.find(c => c.id === editingId);
            if (target) setFormData(target);
        }
    }
  }, [editingId, view]);

  // 切換角色時把 URL draft 同步成該角色當前 https 頭像 (若有), 否則清空.
  // 不監聽 formData.avatar 的每次變化 —— 文件上傳走 data URL 路徑時 draft 應保持原樣.
  useEffect(() => {
    if (!editingId) return;
    const target = characters.find(c => c.id === editingId);
    const av = target?.avatar || '';
    setAvatarUrlDraft(/^https?:\/\/.+/i.test(av) ? av : '');
  }, [editingId]);

  // EXTERNAL-UPDATE SYNC: pull in memories/refinedMemories written by other apps
  // (e.g. Chat archive calling updateCharacter) so stale formData doesn't overwrite them.
  useEffect(() => {
    // 內嵌模式不用：那裡只寫改過的欄位，記憶不會被表單手上的舊快照蓋掉
    if (embedded) return;
    if (!editingId || !formData || formData.id !== editingId) return;
    const latest = characters.find(c => c.id === editingId);
    if (!latest) return;
    const latestMemCount = latest.memories?.length ?? 0;
    const localMemCount = formData.memories?.length ?? 0;
    const latestRefKeys = Object.keys(latest.refinedMemories || {}).length;
    const localRefKeys = Object.keys(formData.refinedMemories || {}).length;
    if (latestMemCount > localMemCount || latestRefKeys > localRefKeys) {
        setFormData(prev => prev && prev.id === editingId
            ? { ...prev, memories: latest.memories, refinedMemories: latest.refinedMemories }
            : prev);
    }
  }, [characters, editingId]);

  // 內嵌模式：上一次存的那份表單，用來比出這次改了哪些欄位
  const savedFormRef = useRef<CharacterProfile | null>(null);
  // Auto-save Effect with Safety Guard
  useEffect(() => {
    if (formData && editingId) {
        // SAFETY GUARD: Only save if the formData ID matches the currently active editing ID.
        // This prevents overwriting Character B with Character A's data if a delayed async call updates formData.
        if (formData.id === editingId) {
            // 關係線：lines 不從編輯頁整份寫回（非主線的改動已經由 handleLineChange 直接寫進去了）
            // 下戲、主動消息的留底和任務清單是別處（下戲按鈕、見面、主動消息）在寫的，編輯頁不碰；
            // 整份寫回會拿舊的蓋掉剛停下來的任務
            // 小號的好友申請與好友狀態（關係線第 7 批 7c）也是別處在寫（訊息列表、本人那一區）
            if (embedded) {
                // 名片開在聊天上面，聊天那頭隨時在寫這張卡（情緒、心聲、記憶）：只寫這裡改過的欄位，剛載入不寫
                const patch = changedCharFields(savedFormRef.current, formData);
                savedFormRef.current = formData;
                if (Object.keys(patch).length) updateCharacter(editingId, patch);
                return;
            }
            updateCharacter(editingId, charFormSavable(formData));
        } else {
            console.warn(`Race condition prevented: Tried to save data for ${formData.id} into slot ${editingId}`);
        }
    }
  }, [formData]);

  const handleBack = () => {
      // 從角色名片直接進來編輯的：返回就回聊天，不先繞到角色清單（utils/appLaunch.ts）
      if (view === 'detail' && launchedBackToCaller.current) { launchedBackToCaller.current = false; closeApp(); return; }
      if (view === 'detail') {
          setView('list');
          setEditingId(null);
      } else closeApp();
  };

  const handleAddGroup = async () => {
      const name = newGroupName.trim();
      if (!name) return;
      if (characterGroups.some(g => g.name === name)) {
          addToast('已有同名的世界', 'error');
          return;
      }
      await createCharacterGroup(name);
      setNewGroupName('');
  };

  // 新建角色：建完直接進「設定」編輯頁（而非停在列表往未分組裡塞一張空白卡，
  // 那樣反直覺——用戶點新建就是想馬上填人設）。editingId 一設，下方 sync effect
  // 會從 characters 裡找到這張新卡填進 formData。
  const handleAddCharacter = async () => {
      let created = await addCharacter();
      // 在配角分頁新建的就是配角（主動消息本來就預設關）
      if (personaLinesEnabled && topTab === 'supporting') {
          created = { ...created, castRole: 'supporting' };
          updateCharacter(created.id, { castRole: 'supporting' });
      }
      setEditingId(created.id);
      setFormData(created); // 直接填好，避免跳轉瞬間 characters 還沒同步導致詳情頁閃白
      setDetailTab('identity');
      setView('detail');
  };

  // 匯入 ST 角色卡：建完一樣直接進編輯頁（plans/chat-import-export.md 第 5 節）
  const openCreated = (created: CharacterProfile) => {
      setEditingId(created.id);
      setFormData(created);
      setDetailTab('identity');
      setView('detail');
  };
  const stCardRef = useRef<StCardImportHandle>(null);
  /** 「發消息」點到一個還不認識現在這張卡的角色、而且要先加好友：加好友頁 */
  const [addFriendFor, setAddFriendFor] = useState<string | null>(null);
  const openChatWith = (charId: string) => {
      const raw = characters.find(c => c.id === charId);
      const action = raw ? strangerAction(raw, userProfileBase) : 'open';
      if (action === 'befriend') { setAddFriendFor(charId); return; }
      if (action === 'direct') {
          updateCharacter(charId, prev => knowPersonaDirectly(prev, globalPersonaKey(userProfileBase)));
          trackEvent('跳过好友申请直接聊天', { 来源: '开关关闭' });
      }
      setActiveCharacterId(charId);
      openApp(AppID.Chat);
  };
  const stCardImport = <StCardImportButton onClick={() => stCardRef.current?.chooseFile()} />;

  const handleChange = (field: keyof CharacterProfile, value: any) => {
      // Functional update to prevent stale state issues in simple closures
      setFormData(prev => {
          if (!prev) return null;
          return { ...prev, [field]: value };
      });
  };

  /**
   * 跟著線走的欄位（印象、月度總結、激活月份）：主線照舊改 formData；非主線直接寫進那條線（updateLine），
   * 同時更新本地的 lines 給畫面看。自動存檔不寫 lines（見下面），免得舊的 lines 蓋掉別處剛寫的。
   */
  const handleLineChange = (field: LineField, value: any) => {
      if (!formData || !editLine || isPrimaryLine(editLine)) { handleChange(field, value); return; }
      const view = lineView(formData, editLine);
      updateLine(view, { [field]: value });
      setFormData(prev => (prev ? { ...prev, ...linePatchForChar(prev, editLine, { [field]: value }) } : prev));
  };

  // Worldbook Logic
  const mountWorldbook = (bookId: string) => {
      if (!formData) return;
      const book = worldbooks.find(b => b.id === bookId);
      if (!book) return;

      const currentBooks = formData.mountedWorldbooks || [];
      if (currentBooks.some(b => b.id === book.id)) {
          addToast('已掛載該世界書', 'info');
          return;
      }

      // CACHE THE CONTENT, include category
      const newBookEntry = toMountedWorldbook(book);
      handleChange('mountedWorldbooks', [...currentBooks, newBookEntry]);
      setShowWorldbookModal(false);
      addToast(`已掛載: ${book.title}`, 'success');
      trackEvent('给角色挂载世界书');
  };

  // New: Mount entire category
  const mountCategory = (category: string) => {
      if (!formData) return;
      const booksToMount = worldbooks.filter(b => (b.category || '未分類設定 (General)') === category);
      if (booksToMount.length === 0) return;

      const currentBooks = formData.mountedWorldbooks || [];
      const newEntries = [];
      let addedCount = 0;

      for (const book of booksToMount) {
          if (!currentBooks.some(b => b.id === book.id)) {
              newEntries.push(toMountedWorldbook(book));
              addedCount++;
          }
      }

      if (addedCount > 0) {
          handleChange('mountedWorldbooks', [...currentBooks, ...newEntries]);
          addToast(`已批量掛載 ${addedCount} 本世界書`, 'success');
      } else {
          addToast('該組世界書已全部掛載', 'info');
      }
      setShowWorldbookModal(false);
  };

  const unmountWorldbook = (bookId: string) => {
      if (!formData) return;
      const currentBooks = formData.mountedWorldbooks || [];
      handleChange('mountedWorldbooks', currentBooks.filter(b => b.id !== bookId));
  };

  // 掛載彈窗的分組數據。必須 useMemo：之前這段 reduce 內聯在 JSX 裡，
  // 彈窗沒打開時整個編輯表單每敲一個字都會重新分組一遍全部世界書。
  const wbModalGroups = useMemo(() => {
      const groups: Record<string, typeof worldbooks> = {};
      worldbooks.forEach(wb => {
          const cat = wb.category || '未分類設定 (General)';
          if (!groups[cat]) groups[cat] = [];
          groups[cat].push(wb);
      });
      return Object.entries(groups);
  }, [worldbooks]);

  // 搜索態：按標題/分組名過濾，最多展示前 60 條避免長列表卡頓。
  const WB_SEARCH_LIMIT = 60;
  const wbModalSearchResults = useMemo(() => {
      const query = wbModalSearch.trim().toLowerCase();
      if (!query) return null;
      const matched = worldbooks.filter(wb =>
          wb.title.toLowerCase().includes(query) ||
          (wb.category || '未分類設定 (General)').toLowerCase().includes(query)
      );
      return { books: matched.slice(0, WB_SEARCH_LIMIT), total: matched.length };
  }, [worldbooks, wbModalSearch]);

  const openWorldbookModal = () => {
      setWbModalSearch('');
      setWbModalExpandedCategory(null);
      setShowWorldbookModal(true);
      trackEvent('打开挂载世界书弹窗');
  };

  // ... (Other handlers unchanged)
  const handleToggleActiveMonth = (year: string, month: string) => {
      if (!formData) return;
      const key = `${year}-${month}`;
      const current = editView?.activeMemoryMonths || [];
      const next = current.includes(key) ? current.filter(k => k !== key) : [...current, key];
      handleLineChange('activeMemoryMonths', next);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) {
          try {
              setIsCompressing(true);
              const processedBase64 = await processImage(file);
              // 頭像存令牌，二進制單獨躺在 blob_assets 裡（省掉 base64 那 ~33% 的膨脹）。
              // 同一張圖之前存過就複用它的令牌；轉不動時原樣還回這條 data URL，圖不會丟。
              handleChange('avatar', await migrateDataUrlToRef(processedBase64));
              // 清空 URL draft, 否則用戶之後再觸發 URL input 的 onBlur 會用髒舊 URL
              // 把剛上傳的 data URL 頭像蓋掉. 不走 effect 監聽 avatar 的方案 —— 那會
              // 在用戶正在打 URL 時吃掉 draft.
              setAvatarUrlDraft('');
              addToast('頭像上傳成功', 'success');
          } catch (error: any) { 
              addToast(error.message || '圖片處理失敗', 'error'); 
          } finally {
              setIsCompressing(false);
              if (fileInputRef.current) fileInputRef.current.value = '';
          }
      }
  };
  
  const handleRefineMonth = async (year: string, month: string, rawText: string, formattedPrompt?: string) => {
      if (!formData) return;
      // 優先用這個角色自己的對話模型 API（角色專屬 chatApi），沒設才退回全局主 API——
      // 之前是直接打全局，角色明明配了專屬 API，全局一掛這個角色的月度總結也跟著掛。
      const refineApi = resolveCharacterChatApi(formData, apiConfig);
      if (!refineApi.apiKey) { addToast('請先配置 API Key', 'error'); return; }

      const targetId = formData.id; // LOCK ID
      const refineLine = editLine; // 關係線：開始時是哪條線，背景寫回也寫那條
      trackEvent('提炼当月核心记忆');

      // 這條線設了故事時間：每日碎片行首的日期、這個月寫成故事裡的（存的月份 key 照舊是現實的）
      const refineTime = await chatMemoryTimeFor(editView || formData).catch(() => undefined);
      const monthKey = `${year}-${month}`;
      // 架空曆法的世界：日期照時間線寫（utils/memoryCalendar.ts），沒有曆法一字不差
      const refineCalendar = resolveCharCalendar(editView || formData);
      const monthText = storyDateLabel(monthKey, refineTime, refineCalendar);
      // 每日碎片行首的日期由檔案室照故事的日子寫好（storyDayOf／dayLabel，改過的 storyDate 也照它；utils/memoryFragmentDate.ts），這裡不再換一次
      const storyRawText = rawText;
      const storyPrompt = formattedPrompt && monthText !== monthKey ? formattedPrompt.split(monthKey).join(monthText) : formattedPrompt;

      // Build lightweight character identity context (no memories - we're generating those)
      let identityContext = `[角色身份]\n名字: ${formData.name}\n`;
      if (formData.systemPrompt) identityContext += `核心性格/指令:\n${formData.systemPrompt}\n`;
      if (formData.worldview?.trim()) identityContext += `世界觀設定: ${formData.worldview}\n`;
      identityContext += `互動對象: ${userProfile.name}`;
      if (userProfile.bio) identityContext += ` (${userProfile.bio})`;
      identityContext += '\n\n';

      // Gemini 3.1 preview 對"人設堆 3000+ token → 遲到任務句"的 all-in-one user 消息
      // 會靜默拒答（completion_tokens=0，代理回 "Token count: N" stub 汙染記憶庫）。
      // 兩條對抗措施一起上：
      //   (A) 任務聲明放最前，明確這是總結不是角色扮演
      //   (B) 拆 system+user：規則/身份/任務走 system，原始日記走 user，
      //       讓模型看清哪段是指令、哪段是數據
      const taskPreamble = `### 任務（最優先，請先讀此段再讀後文）
你正在執行"月度記憶精煉"：把 user 消息裡提供的【${monthText} 每日記憶碎片】壓縮成一份簡潔的月度核心記憶。
這是**總結寫作任務**，不是角色扮演對話——不要進入聊天模式、不要等待對方發言、不要只輸出空白或沉默，直接輸出總結正文。`;
      const sarMemoryBoundary = buildSARMemoryBoundaryInstruction(storyRawText);

      const systemContent = storyPrompt
          ? `${taskPreamble}${sarMemoryBoundary ? `\n\n${sarMemoryBoundary}` : ''}\n\n### 角色視角（僅供寫作口吻參考）\n${identityContext}### 詳細規則與輸出格式\n${storyPrompt}`
          : `${taskPreamble}${sarMemoryBoundary ? `\n\n${sarMemoryBoundary}` : ''}\n\n### 角色視角（僅供寫作口吻參考）\n${identityContext}### 詳細規則\n以該角色的第一人稱寫作，使用與日記相同的語言（中文），輸出一段精簡的月度核心記憶。`;
      const userContent = storyRawText;

      const refineUrl = `${refineApi.baseUrl.replace(/\/+$/, '')}/chat/completions`;
      const t0 = performance.now();
      try {
          const data = await safeFetchJson(refineUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${refineApi.apiKey}` },
              body: JSON.stringify({
                  model: refineApi.model,
                  messages: [
                      { role: 'system', content: systemContent },
                      { role: 'user', content: userContent },
                  ],
                  temperature: 0.3,
              })
          }, 0, undefined, { appName: '神經鏈接', charId: formData?.id, charName: formData?.name, purpose: '精煉月度記憶' });
          const dt = Math.round(performance.now() - t0);
          const summary = extractContent(data);
          if (!summary) {
              // 失敗時留一條診斷 warn：Gemini 3.1 preview 在某些 prompt 下會靜默拒答
              // （completion_tokens=0，代理回 "Token count: N" stub），這些信息能幫
              // 之後快速確認是不是同一個坑復發
              const msg = data?.choices?.[0]?.message;
              const rawContent = typeof msg?.content === 'string' ? msg.content : '';
              const finishReason = data?.choices?.[0]?.finish_reason;
              console.warn(`🧠 [Refine ${year}-${month}] 模型返回空: dt=${dt}ms finish=${finishReason} content.length=${rawContent.length} preview=${rawContent.slice(0, 120)} usage=`, data?.usage);
              addToast(`精煉失敗: 模型返回為空 (${dt}ms, finish=${finishReason || 'n/a'})，詳情見控制台`, 'error');
              return;
          }
          const key = `${year}-${month}`;

          // CHECK IF USER SWITCHED
          if (editingIdRef.current === targetId) {
              // Still on same page
              handleLineChange('refinedMemories', { ...(editView?.refinedMemories || {}), [key]: summary });
              addToast(`${year}年${month}月記憶精煉完成`, 'success');
          } else {
              // Switched page - Save to DB directly（關係線：寫回開始精煉時那條線）
              const raw = characters.find(c => c.id === targetId);
              const view = raw && refineLine ? lineView(raw, refineLine) : raw;
              const currentRefined = view?.refinedMemories || {};
              if (view && refineLine) updateLine(view, { refinedMemories: { ...currentRefined, [key]: summary } });
              else updateCharacter(targetId, { refinedMemories: { ...currentRefined, [key]: summary } });
              addToast('後台任務完成：記憶已保存到原角色', 'success');
          }
      } catch (e: any) { addToast(`精煉失敗: ${e.message}`, 'error'); }
  };

  const handleDeleteMemories = (ids: string[]) => { if (!formData) return; handleChange('memories', (formData.memories || []).filter(m => !ids.includes(m.id))); addToast(`已刪除 ${ids.length} 條記憶`, 'success'); };
  const handleUpdateMemory = async (id: string, newSummary: string, storyDate?: string) => {
      if (!formData) return;
      const targetId = formData.id;
      const memory = formData.memories?.find(item => item.id === id);
      // 跟羈絆的拾光共用同一條路（utils/memoryArchiveEdit.ts）：宮殿關著時改過的變成獨立傳統記錄，重開宮殿不會被蓋回去；
      // 只改了日期就不動正文（不重算向量）
      const summaryUpdate = memory && memory.summary === newSummary ? null : await editMemorySummary({
          charId: targetId, memory, summary: newSummary, linkedEnabled: linkedMemoryEnabled,
          embedding: memoryPalaceConfig.embedding, remote: remoteVectorConfig,
      });
      // 故事裡的日期（utils/memoryFragmentDate.ts）：跟照時間設定算出來的一樣就不存
      const lineTime = editView ? chatMemoryTime(editView) : undefined;
      const update = (list: MemoryFragment[]): MemoryFragment[] => {
          const next = summaryUpdate ? summaryUpdate(list) : list;
          if (storyDate === undefined) return next;
          return next.map(item => item.id === id ? withStoryDate(item, storyDate, fragmentStoryDay({ date: item.date }, lineTime)) : item);
      };
      if (editingIdRef.current === targetId) setFormData(previous => previous?.id === targetId ? { ...previous, memories: update(previous.memories || []) } : previous);
      else {
          const latest = (await DB.getAllCharacters()).find(character => character.id === targetId);
          if (latest) updateCharacter(targetId, { memories: update(latest.memories || []) });
      }
      addToast('記憶已更新', 'success');
  };

  /**
   * 按指定日期強制重新總結：讀原始聊天記錄（忽略 hideBeforeMessageId），LLM 總結，
   * upsert 同日期的 'archive' MemoryFragment（'palace' 自動歸檔的不動，保持並存）。
   * 這是自動化的兜底路徑：即使 4.5 已經被 palace 處理+隱藏+向量化，用戶依然能讓 AI
   * 重新閱讀 4.5 原始聊天做一版手動總結。
   */
  /**
   * @param overridePromptId 用戶在 MemoryArchivist 的重總結彈窗裡現場選的模板 id；
   *                        沒提供則退回到當前 selectedPromptId
   */
  const handleForceArchiveDate = async (dateStr: string, overridePromptId?: string): Promise<void> => {
      if (!apiConfig.apiKey || !formData) { addToast('請先配置 API Key', 'error'); return; }
      const targetId = formData.id;
      try {
          const allMsgs = await DB.getMessagesByCharId(editView ? lineArgOf(editView) : targetId, true);
          // 忽略 hideBeforeMessageId —— 這是強制重總結的關鍵
          const dayMsgs = allMsgs.filter(m => {
              const d = new Date(m.timestamp);
              const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
              return key === dateStr;
          });
          if (dayMsgs.length === 0) { addToast(`${dateStr} 當天無消息可總結`, 'info'); return; }

          const timeFmt = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
          // 這條線故事的時鐘：「當前日期」、每則的時刻、記憶的日期照故事裡的寫，存的日期照舊是現實那天（utils/archiveStoryTime.ts）
          const lineChar = editView || formData;
          const storyClock = await lineMemoryWriteClock(lineChar).catch(() => undefined);
          const { dateText, rawLog, storyAt } = archiveDayView(dayMsgs, dateStr, storyClock,
              m => formatMessageWithTime(m, formData.name, userProfile.name, timeFmt));

          // 模板優先級：override（彈窗現場選）→ 當前 state → 默認 preset
          const effectivePromptId = overridePromptId || selectedPromptId;
          const templateObj = archivePrompts.find(p => p.id === effectivePromptId) || DEFAULT_ARCHIVE_PROMPTS[0];
          const baseContext = ContextBuilder.buildCoreContext(formData, userProfile, true, undefined, undefined, await archiveTimeOptions(lineChar));
          let prompt = baseContext + '\n\n' + templateObj.content;
          const sarMemoryBoundary = buildSARMemoryBoundaryInstruction(rawLog);
          if (sarMemoryBoundary) prompt = `${sarMemoryBoundary}\n\n${prompt}`;
          const storyBoundary = buildStoryMirrorBoundaryInstruction(rawLog, formData.name);
          if (storyBoundary) prompt = `${storyBoundary}\n\n${prompt}`;
          prompt = prompt.replace(/\$\{dateStr\}/g, dateText);
          prompt = prompt.replace(/\$\{char\.name\}/g, formData.name);
          prompt = prompt.replace(/\$\{userProfile\.name\}/g, userProfile.name);
          prompt = prompt.replace(/\$\{rawLog.*?\}/g, rawLog.substring(0, 200000));

          const data = await safeFetchJson(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
              body: JSON.stringify({ model: apiConfig.model, messages: [{ role: 'user', content: prompt }], temperature: 0.5, max_tokens: 8000, stream: false }),
          }, 0, undefined, { appName: '神經鏈接', charId: formData?.id, charName: formData?.name, purpose: '歸檔某日記憶' });
          let summary = extractContent(data).replace(/^["']|["']$/g, '');
          if (!summary) throw new Error('空響應');

          // upsert：同日期的 mood='archive' 替換；'palace' 自動歸檔不碰
          // 關係線：同一天的手動整理只換掉同一條線的那份
          const fragLine = editLine?.personaKey;
          const sameLine = (m: MemoryFragment) => (m.personaKey || undefined) === fragLine;
          const existing = formData.memories || [];
          const kept = existing.filter(m => !(m.date === dateStr && (m.mood === 'archive' || !m.mood) && sameLine(m)));
          const newFrag: MemoryFragment = {
              id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              date: dateStr,
              summary,
              mood: 'archive',
              ...(fragLine ? { personaKey: fragLine } : {}),
              personaName: userProfile.name,
              ...storyDateFields(storyAt),
          };

          if (editingIdRef.current === targetId) {
              handleChange('memories', [...kept, newFrag]);
          } else {
              // 用戶切角色了 —— 直接寫回目標角色
              const currentMems = characters.find(c => c.id === targetId)?.memories || [];
              const curKept = currentMems.filter(m => !(m.date === dateStr && (m.mood === 'archive' || !m.mood) && sameLine(m)));
              updateCharacter(targetId, { memories: [...curKept, newFrag] });
          }
          addToast(`${dateStr} 已強制重新總結`, 'success');
      } catch (e: any) {
          addToast(`重總結失敗: ${e.message || '未知錯誤'}`, 'error');
      }
  };

  // NEW: Core Memory Handlers
  const handleUpdateRefinedMemory = (year: string, month: string, newContent: string) => {
      if (!formData) return;
      const key = `${year}-${month}`;
      handleLineChange('refinedMemories', { ...(editView?.refinedMemories || {}), [key]: newContent });
      addToast('核心記憶已更新', 'success');
  };

  const handleDeleteRefinedMemory = (year: string, month: string) => {
      if (!formData || !editView?.refinedMemories) return;
      const key = `${year}-${month}`;
      const newRefined = { ...editView.refinedMemories };
      delete newRefined[key];
      handleLineChange('refinedMemories', newRefined);
      addToast('核心記憶已刪除', 'success');
  };

  const handleExportPreview = async () => { if (!formData) return; let mems: MemoryFragment[]; try { mems = linkedMemoryEnabled ? await resolveLinkedArchives(formData.id, formData.memories || [], true) : (formData.memories || []); } catch { addToast("讀取關聯記憶失敗，請重試", "error"); return; } if (!mems || mems.length === 0) { addToast('暫無記憶數據可導出', 'info'); return; } const sortedMemories = [...mems].sort((a, b) => a.date.localeCompare(b.date)); let text = `【角色檔案】\nName: ${formData.name}\nExported: ${new Date().toLocaleString()}\n\n`; if (formData.refinedMemories) { text += `=== 核心記憶 ===\n`; Object.entries(formData.refinedMemories).sort().forEach(([k, v]) => { text += `[${k}]: ${v}\n`; }); text += `\n=== 詳細日誌 ===\n`; } let currentYear = '', currentMonth = ''; sortedMemories.forEach(mem => { const match = mem.date.match(/(\d{4})[-/年](\d{1,2})/); if (match) { const y = match[1], m = match[2]; if (y !== currentYear) { text += `\n[ ${y}年 ]\n`; currentYear = y; currentMonth = ''; } if (m !== currentMonth) { text += `\n-- ${parseInt(m)}月 --\n\n`; currentMonth = m; } } text += `${mem.date} ${mem.mood ? `(#${mem.mood})` : ''}\n${mem.summary}\n\n--------------------------\n\n`; }); setExportText(text); setShowExportModal(true); navigator.clipboard.writeText(text).then(() => addToast('內容已自動複製到剪貼板', 'info')).catch(() => {}); };
  const handleExportMemoryFile = async () => {
      if (!exportText) return;
      try {
          const result = await shareOrDownloadFile({
              content: exportText,
              fileName: `${formData?.name || 'character'}_memories.txt`,
              mimeType: 'text/plain;charset=utf-8',
              shareTitle: '記憶檔案',
          });
          addToast(result === 'shared' ? '已打開記憶檔案分享面板' : '記憶檔案已導出', 'success');
      } catch (error) {
          console.error('Memory export failed', error);
          addToast('文件導出失敗，請直接複製文本', 'error');
      }
  };
  
  const handleImportMemories = async () => { 
      if (!importText.trim() || !apiConfig.apiKey) { addToast('請檢查輸入內容或 API 設置', 'error'); return; } 
      if (!formData) return;
      if (importLengthInfo.overLimit) {
          const message = getExternalMemoryOverLimitMessage(importText);
          setImportStatus(message);
          addToast(`內容超過 5 萬字，建議分 ${importLengthInfo.suggestedBatches} 批導入`, 'error');
          return;
      }
      
      const targetId = formData.id; // LOCK ID
      setIsProcessingMemory(true); 
      setImportStatus('準備清洗：只整理時間和結構，不壓縮內容…');
      trackEvent('执行记忆导入清洗');
      
      try { 
          const result = await extractExternalMemoryText(
              importText,
              targetId,
              formData.name,
              userProfile.name,
              {
                  baseUrl: apiConfig.baseUrl,
                  apiKey: apiConfig.apiKey,
                  model: apiConfig.model,
              },
              stage => setImportStatus(stage),
          );
          const failedBatch = result.batches.find(batch => !batch.ok);
          if (failedBatch) {
              throw new Error(
                  `第 ${failedBatch.index}/${failedBatch.total} 批未能無損清洗：${failedBatch.error || '完整性校驗失敗'}。本次沒有寫入任何記憶`,
              );
          }
          if (result.memories.length === 0) {
              throw new Error('沒有整理出可導入的記憶');
          }

          const pad2 = (value: number) => String(value).padStart(2, '0');
          const newMems: MemoryFragment[] = result.memories.map(memory => {
              const date = new Date(memory.createdAt);
              return {
                  id: `mem-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
                  date: `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`,
                  // content 是保真清洗後的完整事件，不再二次概括成短 summary。
                  summary: memory.content,
                  mood: memory.mood || '記錄',
                  ...(editLine?.personaKey ? { personaKey: editLine.personaKey } : {}),
                  personaName: userProfile.name,
              };
          });
          if (editingIdRef.current === targetId) {
              handleChange('memories', [...(formData.memories || []), ...newMems]);
              setShowImportModal(false);
              setImportText('');
              addToast(`成功導入 ${newMems.length} 條記憶`, 'success');
          } else {
              // Background update
              const currentMems = characters.find(c => c.id === targetId)?.memories || [];
              updateCharacter(targetId, { memories: [...currentMems, ...newMems] });
              addToast(`後台任務完成：已保存 ${newMems.length} 條導入記憶`, 'success');
          }
      } catch (e: any) { setImportStatus(`錯誤: ${e.message || '未知錯誤'}`); addToast('記憶清洗失敗', 'error'); } finally { setIsProcessingMemory(false); } 
  };
  
  const handleBatchSummarize = async () => {
        if (!apiConfig.apiKey || !formData) return;
        
        const targetId = formData.id; // LOCK ID
        setIsBatchProcessing(true);
        setBatchProgress('Initializing...');
        trackEvent('执行批量记忆总结');
        
        try {
            const msgs = await DB.getMessagesByCharId(editView ? lineArgOf(editView) : targetId, true);
            const validMsgs = msgs.filter(m => !formData.hideBeforeMessageId || m.id >= formData.hideBeforeMessageId);
            const msgsByDate: Record<string, any[]> = {};
            
            msgs.forEach(m => {
                const d = new Date(m.timestamp);
                const year = d.getFullYear();
                const month = String(d.getMonth() + 1).padStart(2, '0');
                const day = String(d.getDate()).padStart(2, '0');
                const dateStr = `${year}-${month}-${day}`;
                
                if (batchRange.start && dateStr < batchRange.start) return;
                if (batchRange.end && dateStr > batchRange.end) return;
                
                if (!msgsByDate[dateStr]) msgsByDate[dateStr] = [];
                msgsByDate[dateStr].push(m);
            });

            const dates = Object.keys(msgsByDate).sort();
            const newMemories: MemoryFragment[] = [];

            // 這條線故事的時鐘：每天的「當前日期」、每則的時刻、記憶的日期照故事裡的寫，存的日期照舊是現實那天（utils/archiveStoryTime.ts）
            const lineChar = editView || formData;
            const storyClock = await lineMemoryWriteClock(lineChar).catch(() => undefined);
            const archiveTime = await archiveTimeOptions(lineChar);
            await injectMemoryPalace(formData, undefined, undefined, undefined, archiveTime.memoryTime ? { storyTime: archiveTime.memoryTime } : undefined);
            const baseContext = ContextBuilder.buildCoreContext(formData, userProfile, true, undefined, undefined, archiveTime);

            for (let i = 0; i < dates.length; i++) {
                const date = dates[i];
                setBatchProgress(`Processing ${date} (${i+1}/${dates.length})`);
                
                const dayMsgs = msgsByDate[date];
                const timeFmt = (ts: number) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
                const { dateText, rawLog, storyAt } = archiveDayView(dayMsgs, date, storyClock,
                    m => formatMessageWithTime(m, formData.name, userProfile.name, timeFmt));

                // Use selected template (same as ChatApp) with variable substitution
                const templateObj = archivePrompts.find(p => p.id === selectedPromptId) || DEFAULT_ARCHIVE_PROMPTS[0];
                let prompt = baseContext + '\n\n' + templateObj.content;
                const sarMemoryBoundary = buildSARMemoryBoundaryInstruction(rawLog);
                if (sarMemoryBoundary) prompt = `${sarMemoryBoundary}\n\n${prompt}`;
                const storyBoundary = buildStoryMirrorBoundaryInstruction(rawLog, formData.name);
                if (storyBoundary) prompt = `${storyBoundary}\n\n${prompt}`;
                prompt = prompt.replace(/\$\{dateStr\}/g, dateText);
                prompt = prompt.replace(/\$\{char\.name\}/g, formData.name);
                prompt = prompt.replace(/\$\{userProfile\.name\}/g, userProfile.name);
                prompt = prompt.replace(/\$\{rawLog.*?\}/g, rawLog.substring(0, 200000));

                let data: any = null;
                try {
                    data = await safeFetchJson(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
                        body: JSON.stringify({
                            model: apiConfig.model,
                            messages: [{ role: "user", content: prompt }],
                            max_tokens: 8000,
                            temperature: 0.5
                        })
                    }, 0, undefined, { appName: '神經鏈接', charId: formData?.id, charName: formData?.name, purpose: '批量總結記憶' });
                } catch {
                    // 單天失敗軟跳過，繼續後面的日期（與原 if(response.ok) 的語義一致）
                }

                if (data) {
                    let summary = extractContent(data);
                    summary = summary.replace(/^["']|["']$/g, '').trim();

                    if (summary) {
                        newMemories.push({
                            id: `mem-${Date.now()}-${Math.random()}`,
                            date: date,
                            summary: summary,
                            mood: 'auto',
                            ...(editLine?.personaKey ? { personaKey: editLine.personaKey } : {}),
                            personaName: userProfile.name,
                            ...storyDateFields(storyAt),
                        });
                    }
                }
                await new Promise(r => setTimeout(r, 500));
            }

            const totalDays = dates.length;
            const okCount = newMemories.length;
            const toastLevel: 'success' | 'info' | 'error' =
                okCount === 0 ? 'error' : okCount < totalDays ? 'info' : 'success';
            const toastMsg = okCount === 0
                ? `批量總結失敗：${totalDays} 天均未生成記憶（請檢查 API/模型）`
                : okCount < totalDays
                    ? `批量總結完成：${okCount}/${totalDays} 天成功（部分失敗）`
                    : `批量總結完成：已生成 ${okCount} 條記憶`;

            if (editingIdRef.current === targetId) {
                if (okCount > 0) handleChange('memories', [...(formData.memories || []), ...newMemories]);
                setBatchProgress('Done!');
                setTimeout(() => {
                    setIsBatchProcessing(false);
                    setShowBatchModal(false);
                    addToast(toastMsg, toastLevel);
                }, 1000);
            } else {
                // Background update
                if (okCount > 0) {
                    const currentMems = characters.find(c => c.id === targetId)?.memories || [];
                    updateCharacter(targetId, { memories: [...currentMems, ...newMemories] });
                }
                setIsBatchProcessing(false);
                setShowBatchModal(false);
                addToast(`${formData.name}：${toastMsg}`, toastLevel);
            }

        } catch (e: any) {
            setBatchProgress(`Error: ${e.message}`);
            setIsBatchProcessing(false);
            setShowBatchModal(false);
            addToast(`批量總結失敗: ${e.message}`, 'error');
        }
    };

  const handleGenerateImpression = async (type: 'initial' | 'update') => {
      if (!formData || !apiConfig.apiKey) {
          addToast('請先配置 API Key', 'error');
          return;
      }
      
      const targetId = formData.id; // LOCK ID
      const impressionLine = editLine; // 關係線：開始時是哪條線，背景寫回也寫那條
      setIsGeneratingImpression(true);
      trackEvent('生成角色印象', { type });
      try {
          const charName = formData.name;
          const boundUser = userProfile;

          // 構建完整角色上下文（包含人設、世界觀、用戶檔案、精煉記憶等宏觀信息）
          // 這條線設了故事時間：「現在是」、記憶與召回的日期照故事裡的（沒設一字不差）
          const impressionTime = await archiveTimeOptions(editView || formData);
          await injectMemoryPalace(formData, undefined, undefined, undefined, impressionTime.memoryTime ? { storyTime: impressionTime.memoryTime } : undefined);
          // 關係線：印象是這條線的，上下文也用這條線看到的角色卡（月度總結、激活月份是那條線的）
          const fullContext = ContextBuilder.buildCoreContext(editView || formData, userProfile, true, undefined, undefined, impressionTime);

          let messagesToAnalyze = "";

          // 第一層：完整上下文 —— 宏觀人格分析的基石
          messagesToAnalyze += `\n【完整角色上下文 (Full Context - 宏觀分析的基石)】:\n${fullContext}\n`;

          // 第二層：最近聊天 —— 僅用於檢測近期變化
          // 記憶部分已包含在 buildCoreContext 中（精煉月度總結 + 點亮月份的詳細記憶），
          // 與聊天時角色能看到的記憶完全一致，不再額外抓取。
          // 重置模式下大幅減少近期聊天的數量，避免近因偏差
          const recentMsgs = await loadCharacterContextMessages(formData).then(messages => messages.slice(-(type === 'initial' ? 15 : 50)));
          const msgText = recentMsgs
              .map(m => formatMessageForPrompt(m, charName, boundUser.name))
              .join('\n');

          if (msgText) messagesToAnalyze += `\n【最近的聊天記錄 (Recent Chats - 僅用於檢測近期變化)】:\n${msgText}\n`;
          const sarMemoryBoundary = buildSARMemoryBoundaryInstruction(messagesToAnalyze);

          // 重置時不傳舊印象，避免模型錨定在舊內容上
          const normalizedCurrentImpression = normalizeUserImpression(editView?.impression);
          const currentProfileJSON = (type === 'initial') ? "null" : (normalizedCurrentImpression ? JSON.stringify(normalizedCurrentImpression, null, 2) : "null");
          const isInitialGeneration = type === 'initial' || !normalizedCurrentImpression;
          
          const summaryInstruction = isInitialGeneration 
              ? "用一段話（100字以內）概括你對TA的【宏觀整體印象】。不要侷限於最近的對話，而是定義TA本質上是個什麼樣的人，以及TA對你意味著什麼。必須第一人稱。"
              : "基於舊的總結，結合新發現，更新你對TA的【宏觀整體印象】。請保持長期視角的連貫性，除非發生了重大轉折，否則不要因為一兩句閒聊就徹底推翻對TA的本質判斷。必須第一人稱。";
              
          const listInstruction = isInitialGeneration ? `"項目1", "項目2"` : `"保留舊項目", "新項目"`;
          const changesInstruction = isInitialGeneration ? "" : `"描述變化1", "描述變化2"`;

          const prompt = `
當前檔案（你過去的觀察）
\`\`\`json
${currentProfileJSON}
\`\`\`
${messagesToAnalyze}${sarMemoryBoundary ? `\n${sarMemoryBoundary}\n` : ''}

【重要：語氣與視角】
你【就是】"${charName}"。這份檔案是你寫的【私人筆記】。
因此，所有總結性的字段（如 \`core_values\`, \`summary\`, \`emotion_summary\` 等），【必須】使用你的第一人稱（"我"）視角來撰寫。

【核心指令：數據層級與權重分配】
1. **完整角色上下文 (Full Context)**: 這是你【最重要的分析基礎】。它包含了你的人設、世界觀、用戶檔案、以及你的全部記憶（月度核心總結 + 激活月份的每日詳細回憶）。你對TA的核心性格、核心價值觀、互動模式、人格特質的判斷，必須主要基於這些跨越完整時間線的宏觀數據。你必須【平等對待】早期記憶和近期記憶，從整段關係的完整弧線中提煉人格特徵。
2. **近期聊天 (Recent Chats)**: 這【僅僅】代表TA當下的狀態切片。它的作用【嚴格限定】在更新 [behavior_profile.emotion_summary] 和 [observed_changes] 兩個字段。除非發生了重大事件（如價值觀衝突、人生轉折），否則【絕對不要】因為最近幾次聊天的情緒波動就改變對TA本質人格的判斷。
${isInitialGeneration ? `
【重置模式特別指令 - CRITICAL】
這是一次【完全重置】，你需要從零開始，基於所有可用的宏觀數據重新構建對TA的完整認知。
- 你的分析必須覆蓋從最早記憶到最新記憶的【完整時間跨度】
- 早期記憶和近期記憶擁有【相同的權重】——不要因為某些記憶發生得更近就賦予它們更大的影響
- personality_core、value_map、emotion_schema 必須反映TA在【整段關係中】展現出的穩定特徵，而非僅僅是近期狀態
- 如果早期記憶和近期記憶中TA的表現有差異，請在 observed_changes 中記錄這種演變，但 personality_core 應反映最持久穩定的特質
` : ''}
【反面教材 - 嚴禁出現】
- ❌ 僅根據最近聊天就總結"TA是一個喜歡討論XX話題的人" —— 這是把近期話題當成了人格特質
- ❌ personality_core.summary 裡出現"最近"、"這幾天"等時間限定詞 —— summary 應該是跨越所有記憶的宏觀總結
- ✅ 正確做法：personality_core 基於完整上下文和長期記憶，observed_changes 基於近期聊天與長期印象的對比

分析指令：五維畫像更新 (第一人稱視角)
根據【強制對比協議】和你自己的視角，分析新消息，並${isInitialGeneration ? '【生成】' : '【增量更新】'}以下JSON結構。

輸出JSON結構v3.0（嚴格遵守, 不要用markdown代碼塊包裹，直接返回JSON）
{
  "version": 3.0,
  "lastUpdated": ${Date.now()},
  "value_map": {
    "likes": [${listInstruction}],
    "dislikes": [${listInstruction}],
    "core_values": "..."
  },
  "behavior_profile": {
    "tone_style": "...",
    "emotion_summary": "...",
    "response_patterns": "..."
  },
  "emotion_schema": {
    "triggers": { 
        "positive": [${listInstruction}],
        "negative": [${listInstruction}]
    },
    "comfort_zone": "...",
    "stress_signals": [${listInstruction}]
  },
  "personality_core": {
    "observed_traits": [${listInstruction}],
    "interaction_style": "...",
    "summary": "..."
  },
  "mbti_analysis": {
    "type": "XXXX",
    "reasoning": "...",
    "dimensions": {
        "e_i": 50,
        "s_n": 50,
        "t_f": 50,
        "j_p": 50
    }
  },
  "observed_changes": [
    ${changesInstruction}
  ]
}
注意：observed_changes 的每一項必須是純字符串（string），例如 ["最近變得更開朗了", "開始主動分享日常"]。嚴禁使用對象格式如 {"period": "...", "description": "..."}。`;

          const data = await safeFetchJson(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
              body: JSON.stringify({
                  model: apiConfig.model,
                  messages: [{ role: "user", content: prompt }],
                  max_tokens: 8000,
                  temperature: 0.5,
                  // 與「設置 → API → 流式輸出」保持一致，不在印象功能裡強制覆蓋用戶選擇。
                  // 流式響應由 safeResponseJson 拼回完整對象，下游 extractContent 無需改動。
                  stream: apiConfig.stream === true
              })
          }, 0, undefined, { appName: '神經鏈接', charId: formData?.id, charName: formData?.name, purpose: '生成印象' });
          const parsed = parseGeneratedImpression(data);

          if (editingIdRef.current === targetId) {
              handleLineChange('impression', parsed);
              addToast(isInitialGeneration ? '印象檔案已生成' : '印象檔案已更新', 'success');
          } else {
              // 用戶切走了：寫回原角色那條線
              const raw = characters.find(c => c.id === targetId);
              if (raw && impressionLine) updateLine(lineView(raw, impressionLine), { impression: parsed });
              else updateCharacter(targetId, { impression: parsed });
              addToast('後台任務完成：印象已更新到原角色', 'success');
          }

      } catch (e: any) {
          console.error(e);
          addToast(`生成失敗: ${e.message}`, 'error');
      } finally {
          setIsGeneratingImpression(false);
      }
  };

  // 真正執行刪除。名下有 amsg2 任務的角色 deleteCharacter 會先 await 雲端清理，
  // 清不掉返回 cloud-cleanup-failed 且本地未刪 → 轉進「重試 / 仍然刪除」彈窗；
  // force=true 是用戶在那個彈窗裡選了「仍然刪除」，放行本地刪除。
  const runDeleteCharacter = async (targetId: string, force = false) => {
      setIsDeleting(true);
      try {
          const result = await deleteCharacter(targetId, force ? { force: true } : undefined);
          if (result.status === 'cloud-cleanup-failed') {
              setDeleteConfirmTarget(null);
              setCloudCleanupFailTarget(targetId);
              return;
          }
          setDeleteConfirmTarget(null);
          setCloudCleanupFailTarget(null);
          addToast('連接已斷開', 'success');
      } finally {
          setIsDeleting(false);
      }
  };

  const confirmDeleteCharacter = () => {
      if (deleteConfirmTarget && !isDeleting) {
          void runDeleteCharacter(deleteConfirmTarget);
      }
  };

  const handleExportCard = async () => {
      if (!formData) return;
      
      const {
          id, memories, refinedMemories, activeMemoryMonths, impression, guidebookInsights,
          ...rest
      } = formData;

      // 只導出「角色」本身：憑據 / 美化 / 語言偏好 / 運行時狀態一律剝離，
      // 絕不把發卡人的 API 密鑰等私密字段打包進卡里。清單見 utils/characterCard.ts。
      const cardProps = stripSensitiveCardFields(rest);

      const exportData: CharacterExportData = {
          ...cardProps,
          version: 1,
          type: 'sully_character_card'
      };

      // 導出前明文密鑰體檢 + 二次確認：正常為「安全，可分享」；若意外檢出密鑰則中止並提示上報。
      if (!(await confirmExportSafety(exportData))) return;

      // 角色身上的圖（Q 版形象 sprites、見面皮膚 dateSkinSets）存的是令牌，令牌只有本機認得，
      // 原樣導出對方只會拿到一串死字符串、圖全空。所以先在一份深拷貝上把令牌換回內嵌的 data URL
      // （resolveBlobRefsDeep 是原地改的，絕不能拿 formData 去喂，那等於把用戶自己的角色圖改沒了）。
      const portableData: CharacterExportData =
          typeof structuredClone === 'function'
              ? structuredClone(exportData)
              : JSON.parse(JSON.stringify(exportData));
      try {
          await resolveBlobRefsDeep(portableData);
      } catch {
          addToast('導出失敗：角色身上的圖讀取不出來', 'error');
          return;
      }

      trackEvent('导出角色卡');

      const json = JSON.stringify(portableData, null, 2);
      const fileName = `${formData.name || 'Character'}_Card.json`;

      try {
          const result = await shareOrDownloadFile({
              card: { kind: 'character', title: formData.name, previewUrl: /^(data:|blob:|https?:|\/)/.test(portableData.avatar || '') ? portableData.avatar : undefined },
              content: json,
              fileName,
              mimeType: 'application/json;charset=utf-8',
              shareTitle: '導出角色卡',
          });
          if (result === 'cancelled') return;
          addToast(result === 'shared' ? '已打開角色卡分享面板' : '角色卡已生成並導出', 'success');
      } catch (error: any) { addToast(error?.message || '角色卡導出失敗', 'error'); }
  };

  const handleImportCard = async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      try {
          // 不是 Soren 自己的卡：試試 SillyTavern 角色卡（PNG／JSON），是的話交給匯入預覽
          let data: CharacterExportData | null = null;
          try {
              data = JSON.parse(await readShareText(file, 'character'));
          } catch { data = null; }
          if (!data || data.type !== 'sully_character_card') {
              try {
                  await stCardRef.current?.pick(file);
                  return;
              } catch {
                  throw new Error('無效的角色卡文件（Soren 角色卡或 SillyTavern 角色卡都不是）');
              }
          }

          // 導入側同樣剝離憑據 / 美化 / 語言 / 運行時狀態：即便對方給的是舊版
          // 角色卡（把 API 密鑰等私密字段一起打包了），也不會被寫進本地角色，
          // 不會用發卡人的 key / 主題 / 語言偏好覆蓋你自己的。清單見 utils/characterCard.ts。
          const safeData = stripSensitiveCardFields(data);

          // Sync mounted worldbooks into the global worldbook app so they
          // appear under their original category (or the character's name
          // as a sensible fallback when the card has no category set).
          const incomingMounted = (data.mountedWorldbooks || []).map(wb => ({ ...wb }));
          const fallbackCategory = `${data.name || '導入角色'} 的世界書`;
          let importedWbCount = 0;
          for (const wb of incomingMounted) {
              if (!wb.id || worldbooks.some(existing => existing.id === wb.id)) continue;
              const category = wb.category && wb.category.trim() ? wb.category : fallbackCategory;
              wb.category = category;
              await addWorldbook({
                  ...wb,
                  id: wb.id,
                  title: wb.title || '未命名設定',
                  content: wb.content || '',
                  category,
                  createdAt: Date.now(),
                  updatedAt: Date.now(),
              });
              importedWbCount++;
          }

          const newChar: CharacterProfile = {
              ...safeData,
              id: `char-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
              memories: [],
              refinedMemories: {},
              activeMemoryMonths: [],
              mountedWorldbooks: incomingMounted,
          } as CharacterProfile;

          await DB.saveCharacter(newChar);
          trackEvent('导入角色卡');
          // 不要調用 addCharacter()——它不是"刷新"，而是真的新建一個空白
          // "New Character" 並寫進 DB，reload 後就會多出一張空白卡。
          // 導入的角色已經存進了 DB（上一行），reload 時 OSContext 會從
          // DB 重新讀全部角色，導入的角色自然會出現，無需手動刷新 state。
          setTimeout(() => window.location.reload(), 500);

          const wbToastSuffix = importedWbCount > 0 ? `，並同步 ${importedWbCount} 本世界書` : '';
          addToast(`角色 ${newChar.name} 導入成功${wbToastSuffix}`, 'success');

      } catch (err: any) {
          console.error(err);
          addToast(err.message || '導入失敗', 'error');
      } finally {
          if (cardImportRef.current) cardImportRef.current.value = '';
      }
  };

  return (
    <div className="h-full w-full bg-slate-50/30 font-light relative">
       {view === 'list' ? (
           <div className="flex flex-col h-full animate-fade-in relative"
                style={{ background: 'linear-gradient(180deg, #f5f2fb 0%, #ece6f6 100%)' }}>
               {/* safe-area: pt 用 max(3.5rem, 劉海高度)，保呼吸感同時更高劉海設備不被擋 */}
               <div className="px-6 pb-4 shrink-0 flex items-start justify-between" style={{ paddingTop: 'max(3.5rem, var(--safe-top))' }}>
                   <div className="relative">
                       <span className="absolute -top-3 -left-2 text-violet-300 text-xs select-none">✦</span>
                       <span className="absolute -top-1 left-9 text-violet-200 text-[10px] select-none">✦</span>
                       <h1 className="text-[30px] font-serif font-bold tracking-wide leading-tight text-slate-800">神經鏈接</h1>
                       <p className="text-xs text-violet-400/90 mt-2">已建立 <span className="font-bold text-violet-500">{characters.filter(c => !c.altOf).length}</span> 個角色連接</p>
                       {personaLinesEnabled && topTab === 'supporting' && (
                           <p className="text-[10px] text-violet-400/80 mt-1 max-w-[14rem] leading-relaxed">配角跟主角能做的事一樣，主動消息預設關；不用的時候可以下戲。</p>
                       )}
                   </div>
                   <div className="flex gap-3 pt-1">
                        <ToolButton label="世界" title="世界與分組" onClick={() => { setShowGroupModal(true); trackEvent('打开角色分组管理弹窗'); }}>
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 12.75V12A2.25 2.25 0 0 1 4.5 9.75h15A2.25 2.25 0 0 1 21.75 12v.75m-8.69-6.44-2.12-2.12a1.5 1.5 0 0 0-1.061-.44H4.5A2.25 2.25 0 0 0 2.25 6v12a2.25 2.25 0 0 0 2.25 2.25h15A2.25 2.25 0 0 0 21.75 18V9a2.25 2.25 0 0 0-2.25-2.25h-5.379a1.5 1.5 0 0 1-1.06-.44Z" />
                            </svg>
                        </ToolButton>
                        <ToolButton label="導入" title="導入角色卡" onClick={() => cardImportRef.current?.click()}>
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5">
                                <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75V16.5m-13.5-9L12 3m0 0 4.5 4.5M12 3v13.5" />
                            </svg>
                        </ToolButton>
                        <ToolButton label="關閉" title="關閉" onClick={closeApp}>
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.8} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
                        </ToolButton>
                        <input type="file" ref={cardImportRef} className="hidden" accept=".json,.png,application/json,image/png" onChange={handleImportCard} />
                        <StCardImport ref={stCardRef} onCreated={openCreated} supporting={personaLinesEnabled && topTab === 'supporting'} />
                   </div>
               </div>
               <div className="px-6 pb-3 shrink-0 flex gap-2">
                   <button
                       onClick={() => setTopTab('characters')}
                       className={`px-4 py-1.5 rounded-full text-xs font-bold ${topTab === 'characters' ? 'bg-violet-600 text-white shadow-sm' : 'bg-white/60 text-violet-500 border border-violet-200'}`}
                   >
                       主角
                   </button>
                   {personaLinesEnabled && (
                       <button
                           onClick={() => setTopTab('supporting')}
                           className={`px-4 py-1.5 rounded-full text-xs font-bold ${topTab === 'supporting' ? 'bg-violet-600 text-white shadow-sm' : 'bg-white/60 text-violet-500 border border-violet-200'}`}
                       >
                           配角{characters.some(isSupporting) ? ` (${characters.filter(isSupporting).length})` : ''}
                       </button>
                   )}
                   <span className="flex-1" />
                   <button
                       onClick={() => setShowIdentityBatch(true)}
                       className="px-3 py-1.5 rounded-full text-xs font-bold bg-white/60 text-violet-500 border border-violet-200"
                   >
                       補別名與身份
                   </button>
                   {/* 卡的大小：一排兩張大卡／一排三張小卡 */}
                   <div className="shrink-0 flex items-center rounded-full bg-white/60 border border-violet-200 p-0.5" role="group" aria-label="卡片大小">
                       {(['large', 'small'] as const).map(layout => (
                           <button
                               key={layout}
                               type="button"
                               data-tile-layout={layout}
                               aria-pressed={tileLayout === layout}
                               aria-label={layout === 'large' ? '大卡，一排兩張' : '小卡，一排三張'}
                               title={layout === 'large' ? '大卡，一排兩張' : '小卡，一排三張'}
                               onClick={() => setTileLayout(layout)}
                               className={`w-7 h-6 rounded-full flex items-center justify-center transition-colors ${tileLayout === layout ? 'bg-violet-600 text-white shadow-sm' : 'text-violet-400'}`}
                           >
                               <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="currentColor" aria-hidden>
                                   {layout === 'large'
                                       ? <><rect x="2" y="2" width="5.2" height="12" rx="1.3" /><rect x="8.8" y="2" width="5.2" height="12" rx="1.3" /></>
                                       : <><rect x="1" y="3.5" width="3.8" height="9" rx="1" /><rect x="6.1" y="3.5" width="3.8" height="9" rx="1" /><rect x="11.2" y="3.5" width="3.8" height="9" rx="1" /></>}
                               </svg>
                           </button>
                       ))}
                   </div>
               </div>
               {showIdentityBatch && (
                   <IdentityBatchFillPage
                       characters={characters}
                       api={memoryPalaceConfig?.lightLLM?.baseUrl?.trim() && memoryPalaceConfig.lightLLM.model?.trim() ? memoryPalaceConfig.lightLLM : apiConfig}
                       onSave={(id, patch) => updateCharacter(id, patch)}
                       onClose={() => setShowIdentityBatch(false)}
                       addToast={addToast}
                   />
               )}
               {personaLinesEnabled && topTab === 'supporting' && (
                   <div className="px-5 pb-2 shrink-0 flex justify-end">
                       {/* 小顆的膠囊：別佔一整排（2026-11-30 Liora） */}
                       <button onClick={() => setShowCastGenerator(true)}
                           className="px-3.5 py-1.5 rounded-full bg-white/80 border border-violet-200 text-violet-600 text-xs font-bold flex items-center gap-1.5 active:scale-95 transition-transform">
                           ✦ AI 生成配角
                       </button>
                   </div>
               )}
               {showCastGenerator && (
                   <CastGeneratorPage
                       onClose={() => setShowCastGenerator(false)}
                       onCreated={n => { setShowCastGenerator(false); addToast(`建好 ${n} 個配角了`, 'success'); }}
                   />
               )}
               <div className="flex-1 overflow-y-auto px-5 pb-20 no-scrollbar flex flex-col gap-3">
                   {(() => {
                       // 建過分組 → 按組摺疊展開（不再分頁，分組本身就把列表變短了）；
                       // 沒建過分組 → 維持原來的分頁列表，零變化。
                       if (characterGroups.length > 0) {
                           const knownGroupIds = new Set(characterGroups.map(g => g.id));
                           const sections = [
                               ...sortCharacterGroups(characterGroups).map(g => ({
                                   id: g.id,
                                   name: g.name,
                                   world: g as CharacterGroup | undefined,
                                   chars: listChars.filter(c => c.groupId === g.id),
                               })),
                               {
                                   id: GROUP_FILTER_UNGROUPED,
                                   name: '沒有世界',
                                   world: undefined as CharacterGroup | undefined,
                                   // groupId 指向已刪世界的角色也歸到這裡，不會憑空消失
                                   chars: listChars.filter(c => !c.groupId || !knownGroupIds.has(c.groupId)),
                               },
                           ].filter(s => s.id !== GROUP_FILTER_UNGROUPED || s.chars.length > 0);
                           return (
                               <>
                                   {sections.map(section => {
                                       const expanded = expandedGroups.includes(section.id);
                                       return (
                                           <div key={section.id} className="shrink-0">
                                               {/* 分組條：乾淨的圓角白卡，左摺疊箭頭 + 組名 + 數量膠囊，右側 ">" 指示可展開 */}
                                               <button onClick={() => toggleGroupExpanded(section.id)}
                                                   className={`w-full h-14 flex items-center gap-3 px-5 rounded-2xl bg-white border transition-colors active:scale-[0.99] ${expanded ? 'border-violet-200' : 'border-slate-100 hover:border-violet-200'} shadow-[0_2px_10px_rgba(140,120,200,0.07)]`}>
                                                   <svg viewBox="0 0 12 12" className={`w-3 h-3 text-violet-400 transition-transform ${expanded ? '' : '-rotate-90'}`}>
                                                       <path d="M2 4l4 5 4-5z" fill="currentColor" />
                                                   </svg>
                                                   <span className="text-base font-bold text-slate-700 tracking-wide truncate">{section.name}</span>
                                                   <span className="min-w-[26px] px-2 py-0.5 rounded-full bg-violet-100/70 text-[12px] text-violet-500 text-center font-medium tabular-nums">{section.chars.length}</span>
                                                   <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className={`w-4 h-4 ml-auto text-slate-300 transition-transform ${expanded ? 'rotate-90' : ''}`}><path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" /></svg>
                                               </button>
                                               {expanded && (() => {
                                                   // 世界底下有分組（plans/chat-switcher.md）就照分組列，每組一條小標題；
                                                   // 分在兩塊以上時上面一排篩選：依分組／全部（攤平、不分組）／只看某一組，照分頁 × 世界記住
                                                   const parts = groupForSwitcher(section.chars, section.world ? [section.world] : []).flatMap(w => w.sections);
                                                   const hasSections = !!section.world?.sections?.length;
                                                   const filterable = !!section.world && worldHasFilter(hasSections, parts);
                                                   const slot = worldFilterSlot(topTab, section.id);
                                                   const filter = filterable ? resolveWorldFilter(worldFilters[slot], parts) : 'grouped';
                                                   return (
                                                       <div className="flex flex-col gap-3 mt-3">
                                                           {filterable && (
                                                               <div className="-mx-1 px-1 flex gap-1.5 overflow-x-auto no-scrollbar" role="tablist" aria-label={`${section.name}怎麼看`} data-world-filter-row>
                                                                   {worldFilterChips(parts).map(chip => {
                                                                       const on = chip.value === filter;
                                                                       return (
                                                                           <button
                                                                               key={chip.value}
                                                                               type="button"
                                                                               role="tab"
                                                                               aria-selected={on}
                                                                               data-world-filter={chip.value}
                                                                               onClick={() => setWorldFilter(slot, chip.value)}
                                                                               className={`shrink-0 px-3 py-1 rounded-full text-[11.5px] font-bold transition-colors ${on ? 'bg-violet-500 text-white shadow-sm' : 'bg-white/70 text-violet-500 border border-violet-100'}`}
                                                                           >
                                                                               {chip.label}
                                                                               {chip.count !== undefined && <span className={`ml-1 font-normal tabular-nums ${on ? 'text-white/80' : 'text-slate-300'}`}>{chip.count}</span>}
                                                                           </button>
                                                                       );
                                                                   })}
                                                               </div>
                                                           )}
                                                           {worldListBlocks(parts, filter, hasSections).map(block => (
                                                               <React.Fragment key={block.key}>
                                                                   {block.heading && (
                                                                       <div className="px-2 pt-1 text-[11px] font-bold text-violet-400" data-world-section-heading>{block.heading.name}<span className="ml-1.5 font-normal text-slate-300">{block.heading.count}</span></div>
                                                                   )}
                                                                   <div className={tileGrid}>
                                                                       {block.chars.map(char => (
                                                                           <CharacterTile
                                                                               key={char.id}
                                                                               char={char}
                                                                               compact={compactTiles}
                                                                               active={char.id === activeCharacterId}
                                                                               onOpen={() => { setEditingId(char.id); setView('detail'); }}
                                                                               onChat={() => openChatWith(char.id)}
                                                                               onDelete={() => setDeleteConfirmTarget(char.id)}
                                                                           />
                                                                       ))}
                                                                   </div>
                                                               </React.Fragment>
                                                           ))}
                                                           {section.chars.length === 0 && (
                                                               <div className="text-xs text-violet-300 px-3 pb-1">還沒有人——在角色「設定」頁裡選世界</div>
                                                           )}
                                                       </div>
                                                   );
                                               })()}
                                           </div>
                                       );
                                   })}
                                   <button onClick={handleAddCharacter} className="w-full py-4 rounded-3xl border border-dashed border-violet-300/70 text-violet-400 text-sm bg-white/50 hover:bg-white transition-colors flex items-center justify-center gap-2 shrink-0">
                                       <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>{personaLinesEnabled && topTab === 'supporting' ? '新建配角' : '新建鏈接'}
                                   </button>
                                   {stCardImport}
                               </>
                           );
                       }
                       const PAGE_SIZE = tilePageSize(tileLayout);
                       const totalPages = Math.max(1, Math.ceil(listChars.length / PAGE_SIZE));
                       const page = Math.min(charPage, totalPages - 1);
                       const pageChars = listChars.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);
                       return (
                           <>
                               {/* 卡面兩欄或三欄（plans/character-tiles.md）：圖片鋪滿、名字壓在圖上；新建是最後一張虛線空卡 */}
                               <div className={`${tileGrid} shrink-0`}>
                                   {pageChars.map(char => (
                                       <CharacterTile
                                           key={char.id}
                                           char={char}
                                           compact={compactTiles}
                                           active={char.id === activeCharacterId}
                                           onOpen={() => { setEditingId(char.id); setView('detail'); }}
                                           onChat={() => openChatWith(char.id)}
                                           onDelete={() => setDeleteConfirmTarget(char.id)}
                                       />
                                   ))}
                                   <NewCharacterTile compact={compactTiles} label={personaLinesEnabled && topTab === 'supporting' ? '新建配角' : '新建鏈接'} onClick={handleAddCharacter} />
                               </div>
                               {stCardImport}
                               {totalPages > 1 && (
                                   <div className="flex items-center justify-center gap-3 pt-2 shrink-0">
                                       <button onClick={() => setCharPage(Math.max(0, page - 1))} disabled={page === 0}
                                           className="w-9 h-9 rounded-full bg-white/70 border border-violet-100 shadow-sm flex items-center justify-center text-violet-400 disabled:opacity-30 active:scale-90 transition-all">
                                           <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                                       </button>
                                       <span className="text-sm text-violet-500 font-medium tabular-nums min-w-[40px] text-center">{page + 1}/{totalPages}</span>
                                       <button onClick={() => setCharPage(Math.min(totalPages - 1, page + 1))} disabled={page >= totalPages - 1}
                                           className="w-9 h-9 rounded-full bg-white/70 border border-violet-100 shadow-sm flex items-center justify-center text-violet-400 disabled:opacity-30 active:scale-90 transition-all">
                                           <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" /></svg>
                                       </button>
                                   </div>
                               )}
                           </>
                       );
                   })()}
               </div>
           </div>
       ) : formData && (
           <div className={`flex flex-col h-full animate-fade-in relative ${embedded ? '' : 'bg-slate-50/50'}`} data-char-embed={embedded ? formData.id : undefined}>
               {embedded && (
                   <div className="sully-char-card-title shrink-0 border-b border-slate-200/70 pb-2.5 pl-3 pr-12 pt-4">
                       <div className="truncate text-[12px] tracking-wider text-slate-400">{formData.name}</div>
                       <h2 className="text-[20px] font-bold leading-tight tracking-wide text-slate-800">角色設定</h2>
                   </div>
               )}
               {/* safe-area: OUTER 保留漸變背景 + 模糊 + sticky，劉海高度由 paddingTop 讓位；
                   INNER 不再用 h-32 沉底——那是老的「做高欄 + 內容沉底」狀態欄預留寫法，會和 safe-top 疊加出一大塊空白。
                   改為內容自然高度、直接貼在 safe-top 下方。 */}
               {/* 頂欄 paddingTop 用 max(2.75rem, safe-top) 保底：--safe-top 為 0 的環境
                   （無劉海/某些 WebView）下也留出狀態欄高度，避免「列表/發消息」貼到狀態欄。
                   與列表頁及全項目 detail 頂欄慣例（max(rem, var(--safe-top))）一致。 */}
               {!embedded && <div className="bg-gradient-to-b from-white/90 to-transparent backdrop-blur-sm shrink-0 z-40 sticky top-0" style={{ paddingTop: 'max(2.75rem, var(--safe-top))' }}>
                 <div className="flex flex-col px-5 pt-2 pb-2">
                   <div className="flex justify-between items-center mb-3">
                       <button onClick={handleBack} className="p-2 -ml-2 rounded-full hover:bg-white/60 flex items-center gap-1 text-slate-600"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg><span className="text-sm font-medium">{launchedBackToCaller.current ? "返回" : "列表"}</span></button>
                       <button data-guide={formData.id === 'preset-sully-v2' ? 'sully-message' : undefined} onClick={() => openChatWith(formData.id)} className="text-xs px-3 py-1.5 bg-primary text-white rounded-full font-bold shadow-sm shadow-primary/30 flex items-center gap-1 active:scale-95 transition-transform"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3"><path d="M3.105 2.288a.75.75 0 0 0-.826.95l1.414 4.926H16.5a.75.75 0 0 1 0 1.5H3.693l-1.414 4.926a.75.75 0 0 0 .826.95 28.897 28.897 0 0 0 15.293-7.155.75.75 0 0 0 0-1.114A28.897 28.897 0 0 0 3.105 2.288Z" /></svg>發消息</button>
                       {addFriendFor && (
                           <AddFriendPage
                               char={characters.find(c => c.id === addFriendFor) || null}
                               onClose={() => setAddFriendFor(null)}
                               onAccepted={(charId) => { setAddFriendFor(null); setActiveCharacterId(charId); openApp(AppID.Chat); }}
                           />
                       )}
                   </div>
                   <div className="flex gap-6 text-sm font-medium text-slate-400 pl-1 overflow-x-auto no-scrollbar whitespace-nowrap">
                       <button onClick={() => { setDetailTab('identity'); trackEvent('切换角色详情标签页', { tab: 'identity' }); }} className={`pb-2 transition-colors relative ${detailTab === 'identity' ? 'text-slate-800' : ''}`}>設定{detailTab === 'identity' && <div className="absolute bottom-0 left-0 w-full h-0.5 bg-primary rounded-full"></div>}</button>
                       <button onClick={() => { setDetailTab('memory'); trackEvent('切换角色详情标签页', { tab: 'memory' }); }} className={`pb-2 transition-colors relative ${detailTab === 'memory' ? 'text-slate-800' : ''}`}>記憶 ({(formData.memories || []).length}){detailTab === 'memory' && <div className="absolute bottom-0 left-0 w-full h-0.5 bg-primary rounded-full"></div>}</button>
                       <button onClick={() => { setDetailTab('impression'); trackEvent('切换角色详情标签页', { tab: 'impression' }); }} className={`pb-2 transition-colors relative ${detailTab === 'impression' ? 'text-slate-800' : ''}`}>印象{detailTab === 'impression' && <div className="absolute bottom-0 left-0 w-full h-0.5 bg-primary rounded-full"></div>}</button>
                       <button onClick={() => { setDetailTab('relation'); trackEvent('切换角色详情标签页', { tab: 'relation' }); }} className={`pb-2 transition-colors relative ${detailTab === 'relation' ? 'text-slate-800' : ''}`}>關係{detailTab === 'relation' && <div className="absolute bottom-0 left-0 w-full h-0.5 bg-primary rounded-full"></div>}</button>
                       <button onClick={() => { setDetailTab('plates'); trackEvent('切换角色详情标签页', { tab: 'plates' }); }} className={`pb-2 transition-colors relative ${detailTab === 'plates' ? 'text-slate-800' : ''}`}>門牌{detailTab === 'plates' && <div className="absolute bottom-0 left-0 w-full h-0.5 bg-primary rounded-full"></div>}</button>
                       <button onClick={() => { setDetailTab('chibi'); trackEvent('切换角色详情标签页', { tab: 'chibi' }); }} className={`pb-2 transition-colors relative ${detailTab === 'chibi' ? 'text-slate-800' : ''}`}>形象{detailTab === 'chibi' && <div className="absolute bottom-0 left-0 w-full h-0.5 bg-primary rounded-full"></div>}</button>
                       <button onClick={() => { setDetailTab('context'); trackEvent('切换角色详情标签页', { tab: 'context' }); }} className={`pb-2 transition-colors relative shrink-0 ${detailTab === 'context' ? 'text-slate-800' : ''}`}>上下文{detailTab === 'context' && <div className="absolute bottom-0 left-0 w-full h-0.5 bg-primary rounded-full"></div>}</button>
                   </div>
                 </div>
               </div>}
               <div className={`flex-1 overflow-y-auto no-scrollbar ${embedded ? 'sully-char-card-body px-3 pt-4 pb-9' : 'p-5 pb-10'}`}>
                   {/* 關係線：印象、記憶照「現在的我」那條線，這裡就地換線看 */}
                   {(detailTab === 'memory' || detailTab === 'impression' || detailTab === 'context') && (
                       <div className="relative z-30 mb-4">
                           <LinePersonaPicker char={formData} label="這條線" align="left" />
                       </div>
                   )}
                   {detailTab === 'identity' && (
                       <div className="space-y-6 animate-fade-in">
                           <div className="flex items-center gap-5">
                               <div className="relative group cursor-pointer w-24 h-24 shrink-0" onClick={() => fileInputRef.current?.click()}>
                                   <div className="w-full h-full rounded-[2rem] shadow-md bg-white border-4 border-white overflow-hidden relative"><TokenImg value={formData.avatar} className={`w-full h-full object-cover ${isCompressing ? 'opacity-50 blur-sm' : ''}`} alt="A" /></div>
                                   <input type="file" ref={fileInputRef} className="hidden" accept="image/*" onChange={handleFileChange} />
                               </div>
                               <div className="flex-1 space-y-3">
                                   <input value={formData.name} onChange={(e) => handleChange('name', e.target.value)} className="w-full bg-transparent py-1 text-xl font-medium text-slate-800 border-b border-slate-300 placeholder:text-slate-400" placeholder="名稱" />
                                   {/* 頭像 URL 入口: 與左側上傳文件平級. 走 draft -> 失焦/回車 commit,
                                       避免逐字 commit 導致所有引用 char.avatar 的 <img> 在打字時瘋狂
                                       請求不完整 URL. https URL 會作為主動消息的通知圖標傳到 worker;
                                       本地上傳 (data URL) 僅本地顯示, 不進 push payload. */}
                                   <input
                                       type="url"
                                       value={avatarUrlDraft}
                                       onChange={(e) => setAvatarUrlDraft(e.target.value)}
                                       onBlur={() => {
                                           const v = avatarUrlDraft.trim();
                                           // 空 draft 分兩種情況:
                                           //  - 當前 avatar 是 https URL: 用戶清空 = 想移除這個 URL, commit '' 讓頭像清空
                                           //  - 當前 avatar 是 data URL / emoji / 空: input 本就為空, 不動 (避免誤清已上傳的圖)
                                           if (!v) {
                                               if (/^https?:\/\//i.test(formData.avatar || '')) {
                                                   handleChange('avatar', '');
                                                   addToast('頭像 URL 已移除', 'info');
                                               }
                                               return;
                                           }
                                           try {
                                               const u = new URL(v);
                                               if (!/^https?:$/.test(u.protocol)) throw new Error();
                                           } catch {
                                               addToast('請填寫有效的 http(s) 圖片鏈接', 'error');
                                               return;
                                           }
                                           if (v !== formData.avatar) {
                                               handleChange('avatar', v);
                                               addToast('頭像 URL 已保存', 'success');
                                           }
                                       }}
                                       onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                                       aria-label="頭像圖片網址"
                                       placeholder="頭像圖片網址（貼上後按 Enter）"
                                       className="w-full bg-transparent py-1 text-xs text-slate-600 border-b border-slate-300 placeholder:text-slate-500"
                                   />
                               </div>
                           </div>

                           {/* 卡面（plans/character-tiles.md）：列表那張直式卡的圖和取景 */}
                           <CardFaceField char={formData} onChange={handleChange} addToast={addToast} />

                           {/* 別名、身份、簡介（plans/character-identity-fields.md）：以前是名字下面那一格「描述」 */}
                           <IdentityFields
                                char={formData}
                                api={memoryPalaceConfig?.lightLLM?.baseUrl?.trim() && memoryPalaceConfig.lightLLM.model?.trim() ? memoryPalaceConfig.lightLLM : apiConfig}
                                addToast={addToast}
                                // 撞名提醒只看同一個世界的人（認人的名單多半也是同世界）
                                others={characters.filter(c => c.id !== formData.id && (c.groupId || '') === (formData.groupId || ''))}
                                // 「AI 幫我填」途中切去別的角色：結果不能寫到別人身上
                                onChange={(patch) => setFormData(prev => prev && prev.id === formData.id ? { ...prev, ...patch } : prev)}
                           />

                           {/* 性別、國籍、生日（plans/profile-basics.md）：生日會出現在行事曆，TA 自己和認識 TA 的人快到時會知道 */}
                           <ProfileBasicsFields
                                value={{ gender: formData.gender, nationality: formData.nationality, birthday: formData.birthday }}
                                onChange={(patch) => setFormData(prev => prev && prev.id === formData.id ? { ...prev, ...patch } : prev)}
                           />

                           <div>
                               <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 block">世界</label>
                               <div className="flex gap-2 items-center">
                                   <select
                                       aria-label="世界"
                                       value={formData.groupId && characterGroups.some(g => g.id === formData.groupId) ? formData.groupId : ''}
                                       onChange={e => { handleChange('groupId', e.target.value || undefined); handleChange('worldSectionId', undefined); }}
                                       className="flex-1 bg-white rounded-2xl px-4 py-2.5 text-sm text-slate-700 shadow-sm focus:ring-1 focus:ring-primary/20 outline-none appearance-none"
                                   >
                                       <option value="">沒有世界</option>
                                       {sortCharacterGroups(characterGroups).map(g => (
                                           <option key={g.id} value={g.id}>{g.name}</option>
                                       ))}
                                   </select>
                                   {detailGroupDraft === null ? (
                                       <button onClick={() => setDetailGroupDraft('')} className="px-3 py-2.5 rounded-2xl bg-white text-xs text-slate-500 shadow-sm active:scale-95 transition-transform shrink-0">＋新建</button>
                                   ) : (
                                       <input
                                           autoFocus
                                           value={detailGroupDraft}
                                           onChange={e => setDetailGroupDraft(e.target.value)}
                                           onBlur={async () => {
                                               const name = detailGroupDraft.trim();
                                               setDetailGroupDraft(null);
                                               if (!name) return;
                                               const existing = characterGroups.find(g => g.name === name);
                                               // 同名世界直接指派進去，不重複創建
                                               const group = existing || await createCharacterGroup(name);
                                               if (group) { handleChange('groupId', group.id); handleChange('worldSectionId', undefined); }
                                           }}
                                           onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                                           placeholder="世界名，回車確認"
                                           className="w-36 px-3 py-2.5 rounded-2xl bg-white text-xs text-slate-700 shadow-sm outline-none focus:ring-1 focus:ring-primary/20 shrink-0"
                                       />
                                   )}
                               </div>
                           </div>

                           {/* 世界底下的分組（plans/chat-switcher.md）：一個角色只屬於一個分組 */}
                           {(() => {
                               const world = characterGroups.find(g => g.id === formData.groupId);
                               if (!world) return null;
                               const sections = world.sections || [];
                               return (
                                   <div>
                                       <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 block">分組</label>
                                       <div className="flex gap-2 items-center">
                                           <select
                                               aria-label="分組"
                                               value={formData.worldSectionId && sections.some(s => s.id === formData.worldSectionId) ? formData.worldSectionId : ''}
                                               onChange={e => handleChange('worldSectionId', e.target.value || undefined)}
                                               className="flex-1 bg-white rounded-2xl px-4 py-2.5 text-sm text-slate-700 shadow-sm focus:ring-1 focus:ring-primary/20 outline-none appearance-none"
                                           >
                                               <option value="">沒分組</option>
                                               {sections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                                           </select>
                                           {sectionDraft === null ? (
                                               <button onClick={() => setSectionDraft('')} className="px-3 py-2.5 rounded-2xl bg-white text-xs text-slate-500 shadow-sm active:scale-95 transition-transform shrink-0">＋新建</button>
                                           ) : (
                                               <input
                                                   autoFocus
                                                   value={sectionDraft}
                                                   onChange={e => setSectionDraft(e.target.value)}
                                                   onBlur={async () => {
                                                       const name = sectionDraft.trim();
                                                       setSectionDraft(null);
                                                       if (!name) return;
                                                       const existing = sections.find(s => s.name === name);
                                                       const section = existing || { id: newSectionId(), name };
                                                       if (!existing) await setCharacterGroupSections(world.id, [...sections, section]);
                                                       handleChange('worldSectionId', section.id);
                                                   }}
                                                   onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                                                   placeholder="分組名，回車確認"
                                                   className="w-36 px-3 py-2.5 rounded-2xl bg-white text-xs text-slate-700 shadow-sm outline-none focus:ring-1 focus:ring-primary/20 shrink-0"
                                               />
                                           )}
                                       </div>
                                       <p className="text-[10px] text-slate-400 mt-1.5 leading-relaxed">「{world.name}」底下的分組，例如家族、勢力。切換聊天和角色列表會照分組收起來。</p>
                                   </div>
                               );
                           })()}

                           {personaLinesEnabled && formData.altOf && (() => {
                               const owner = characters.find(c => c.id === formData.altOf);
                               return (
                                   <div className="rounded-2xl bg-violet-50 border border-violet-100 px-4 py-3 space-y-2">
                                       <div className="text-xs font-bold text-violet-600">這是「{owner?.name || '已刪除的角色'}」的小號</div>
                                       <p className="text-[10px] text-violet-500/80 leading-relaxed">人設、記憶都是{owner?.name || '本人'}的，下面的核心指令不用填；這裡只管對外的名字、頭像、簡介。戲份跟著本人。</p>
                                       <textarea value={formData.altPurpose || ''} onChange={e => handleChange('altPurpose', e.target.value.slice(0, 200))} rows={2}
                                           placeholder="開這個小號的真實理由（只有 TA 自己知道）"
                                           className="w-full bg-white rounded-xl px-3 py-2 text-xs text-slate-700 outline-none resize-none" />
                                       {owner && <button onClick={() => { setEditingId(owner.id); setFormData(owner); }} className="text-[11px] font-bold text-violet-600">← 回到 {owner.name}</button>}
                                   </div>
                               );
                           })()}

                           {personaLinesEnabled && !formData.altOf && (
                               <AltAccountsSection
                                   owner={formData}
                                   onOpenAlt={a => { setEditingId(a.id); setFormData(a); }}
                                   onChangeLimit={n => handleChange('altSelfLimit', n)}
                               />
                           )}

                           {personaLinesEnabled && !formData.altOf && (
                               <div>
                                   <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 block">戲份</label>
                                   <div className="flex gap-2 items-center flex-wrap">
                                       <span className={`px-3 py-2 rounded-2xl text-xs font-bold ${formData.castRole === 'supporting' ? 'bg-violet-100 text-violet-600' : 'bg-violet-500 text-white'}`}>
                                           {formData.castRole === 'supporting' ? '配角' : '主角'}
                                       </span>
                                       {/* 配角升主角（劇情需要時）、主角退成配角：只換戲份，記憶、聊天、設定都不動 */}
                                       <button
                                           onClick={() => {
                                               const promote = formData.castRole === 'supporting';
                                               handleChange('castRole', promote ? undefined : 'supporting');
                                               addToast(promote ? `${formData.name} 升為主角了，在「主角」那頁` : `${formData.name} 改成配角了，在「配角」那頁`, 'success');
                                           }}
                                           className="px-4 py-2 rounded-2xl text-xs font-bold shadow-sm bg-white text-violet-600 active:scale-95 transition-transform">
                                           {formData.castRole === 'supporting' ? '提升為主角' : '改成配角'}
                                       </button>
                                       <button
                                           onClick={async () => {
                                               const latest = characters.find(c => c.id === formData.id);
                                               const next = !latest?.benchedAt;
                                               await setCharBenched(formData.id, next);
                                               addToast(next ? `${formData.name} 先下戲了，記憶和紀錄都留著` : `${formData.name} 回來了`, 'success');
                                           }}
                                           className={`ml-auto px-4 py-2 rounded-2xl text-xs font-bold shadow-sm ${characters.find(c => c.id === formData.id)?.benchedAt ? 'bg-amber-100 text-amber-700' : 'bg-white text-slate-500'}`}>
                                           {characters.find(c => c.id === formData.id)?.benchedAt ? '叫回來' : '下戲'}
                                       </button>
                                   </div>
                                   <p className="text-[10px] text-slate-400 mt-1.5 leading-relaxed">
                                       {characters.find(c => c.id === formData.id)?.benchedAt
                                           ? '下戲中：主動消息、日程、情緒、自動發朋友圈都停著，你找它照常能聊。叫回來就恢復。'
                                           : '配角在神經鏈接裡另外一頁，主動消息預設關。提升為主角或改成配角只換戲份，記憶、聊天、設定都不動。下戲會停掉它自己跑的東西（主動消息、日程、情緒、自動發朋友圈），記憶和紀錄都留著。'}
                                   </p>
                               </div>
                           )}

                           {personaLinesEnabled && !formData.altOf && (
                               <PrimaryPersonaField char={formData} onChange={handleChange} />
                           )}

                           {!formData.altOf && <CharRelationsField char={formData} onChange={handleChange} />}

                           <div>
                               <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 block">核心指令 (System Prompt)</label>
                               <ExpandableTextarea title="核心指令（System Prompt）" value={formData.systemPrompt} onChange={v => handleChange('systemPrompt', v)} className="w-full h-40 bg-white rounded-3xl p-5 text-sm shadow-sm resize-none focus:ring-1 focus:ring-primary/20 transition-all vr-reader-scroll" placeholder="設定..." />
                           </div>

                           <DialogueExamplesField
                                char={formData}
                                apiConfig={apiConfig}
                                addToast={addToast}
                                // 拆範例途中切去別的角色：結果不能寫到別人身上
                                onChange={(patch) => setFormData(prev => prev && prev.id === formData.id ? { ...prev, ...patch } : prev)}
                           />

                           <ChatGreetingsField
                                greetings={greetingsOf(formData)}
                                onChange={next => setFormData(prev => prev && prev.id === formData.id ? { ...prev, ...greetingsPatch(next, { keepBlank: true }) } : prev)}
                           />

                           <div>
                               <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 block">世界觀 / 設定補充 (Worldview & Lore)</label>
                               <ExpandableTextarea
                                    title="世界觀／設定補充"
                                    value={formData.worldview || ''}
                                    onChange={v => handleChange('worldview', v)}
                                    className="w-full h-24 bg-white rounded-3xl p-5 text-sm shadow-sm resize-none focus:ring-1 focus:ring-primary/20 transition-all vr-reader-scroll"
                                    placeholder="在這個世界裡，魔法是存在的..."
                                />
                                {(formData.worldview || '').length > 1500 && (
                                    <p className="mt-1.5 px-2 text-[11px] leading-relaxed text-slate-400">
                                        這格每一輪都會整段送給 AI。不常用到的段落可以拆成世界書條目、設關鍵詞觸發，聊到才帶，比較省 token。
                                    </p>
                                )}
                           </div>

                           <BriefPersonaField
                                char={formData}
                                apiConfig={apiConfig}
                                addToast={addToast}
                                // 生成途中切去別的角色：結果不能寫到別人身上
                                onChange={(patch) => setFormData(prev => prev && prev.id === formData.id ? { ...prev, ...patch } : prev)}
                           />

                           {/* 時間感知 & 時區（plans/time-system.md 第 2d 節）：時間感知三檔 + 自定義時區。
                               見面的時間在見面設定的「時間」那節（真實／自定義／關閉），舊的「線下時間感知」開關併進去了 */}
                           <div className="bg-white rounded-3xl p-4 shadow-sm border border-slate-100 space-y-4">
                               <div>
                                   <label className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest block">時間感知 & 時區</label>
                                   <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">改完即時生效（下一條回覆起算）。見面裡幾點、要不要帶時間，在見面設定的「時間」那節調。</p>
                               </div>

                               {/* 1. 時間感知三檔 */}
                               <div className="border-t border-slate-100 pt-3">
                                   <p className="text-xs font-bold text-slate-700">時間感知</p>
                                   <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">這個角色對時間有多敏感。</p>
                                   <div role="radiogroup" aria-label="時間感知" className="mt-2 flex rounded-full bg-slate-100 p-1 text-xs">
                                       {TIME_AWARENESS_OPTIONS.map(opt => (
                                           <button key={opt.value} type="button" role="radio" aria-checked={resolveTimeAwareness(formData) === opt.value}
                                               onClick={() => setFormData(prev => prev ? { ...prev, ...timeAwarenessPatch(opt.value) } : prev)}
                                               className={`flex-1 rounded-full px-3 py-1.5 transition ${resolveTimeAwareness(formData) === opt.value ? 'bg-white text-primary font-bold shadow-sm' : 'text-slate-400'}`}>{opt.label}</button>
                                       ))}
                                   </div>
                                   <p className="text-[10px] text-slate-400 mt-2 leading-relaxed">{TIME_AWARENESS_OPTIONS.find(o => o.value === resolveTimeAwareness(formData))?.hint}</p>
                               </div>

                               {/* 2. 自定義時區（異國戀等） */}
                               <div className="border-t border-slate-100 pt-3">
                                   <div className="flex items-center justify-between gap-3">
                                       <div className="min-w-0">
                                           <p className="text-xs font-bold text-slate-700">自定義時區</p>
                                           <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">默認關（跟隨本機）。開啟后角色活在自己的時區裡，按所選時區過日子，也知道和你有時差——適合異國戀、角色身處異國。</p>
                                       </div>
                                       <button
                                           onClick={() => handleChange('customTimezoneEnabled', !formData.customTimezoneEnabled)}
                                           className={`w-12 h-7 rounded-full transition-colors relative shrink-0 ${formData.customTimezoneEnabled ? 'bg-primary' : 'bg-slate-200'}`}
                                       >
                                           <div className={`absolute top-0.5 left-0 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${formData.customTimezoneEnabled ? 'translate-x-5' : 'translate-x-0.5'}`}></div>
                                       </button>
                                   </div>
                                   {/* 現在照哪一層（plans/location-weather.md）：角色自己的 ＞ 世界的 ＞ 設備 */}
                                   {(() => {
                                       const world = characterGroups.find(g => g.id === formData.groupId);
                                       const source = charTimeZoneSource(formData);
                                       const line = source === 'fictional' ? `「${world?.name || '所在世界'}」用的是架空曆法，時區不看（時分照設備）。`
                                           : source === 'own' && world?.timezone ? `照這裡選的。「${world.name}」的預設是 ${tzLabel(world.timezone)}，這個角色不跟。`
                                           : source === 'world' && world?.timezone ? `現在跟著「${world.name}」的預設：${tzLabel(world.timezone)}。這個角色不在那裡的話，打開上面的開關另外選。`
                                           : '';
                                       return line ? <p className="mt-2 rounded-xl bg-indigo-50/70 px-3 py-2 text-[10.5px] leading-relaxed text-indigo-600" data-char-tz-source={source}>{line}</p> : null;
                                   })()}
                                   {formData.customTimezoneEnabled && (
                                       <select
                                           value={formData.customTimezone || ''}
                                           onChange={(e) => handleChange('customTimezone', e.target.value)}
                                           className="mt-3 w-full bg-slate-50 rounded-2xl px-3 py-2.5 text-xs border border-slate-200 outline-none focus:ring-1 focus:ring-primary/30"
                                       >
                                           <option value="">請選擇角色所在時區…</option>
                                           {COMMON_TIMEZONES.map(tz => (
                                               <option key={tz.id} value={tz.id}>{tz.label}</option>
                                           ))}
                                       </select>
                                   )}
                               </div>

                               {/* 3. 所在城市（plans/location-weather.md）：天氣照這個城市查；沒填＝跟世界的，世界也沒填＝跟你同一個地方 */}
                               <div className="border-t border-slate-100 pt-3" data-char-location>
                                   <p className="text-xs font-bold text-slate-700">所在城市</p>
                                   <p className="text-[10px] text-slate-400 mt-0.5 mb-2 leading-relaxed">這個角色人在哪：天氣照這個城市查，你那邊的天氣另外給，角色分得清哪個是自己窗外的。只填城市、不開上面的時區，就是天氣照那邊、時間跟你同步。</p>
                                   <LocationFields
                                       city={formData.locationCity} name={formData.locationName}
                                       onChange={patch => setFormData(prev => prev && prev.id === formData.id ? { ...prev, ...patch } : prev)}
                                       timezone={resolveCharBaseTimeZone(formData)}
                                       onApplyTimezone={charTimeZoneSource(formData) === 'fictional' ? undefined : tz => setFormData(prev => prev && prev.id === formData.id ? { ...prev, customTimezoneEnabled: true, customTimezone: tz } : prev)}
                                   />
                                   {(() => {
                                       const world = characterGroups.find(g => g.id === formData.groupId);
                                       const { place, source } = resolveCharPlaceWithSource(formData);
                                       const line = source === 'trip' && place ? `旅行中，這段期間天氣照目的地「${place.name}」查。`
                                           : source === 'world' && place ? `現在跟著「${world?.name || '所在世界'}」的：${place.name}。這個角色不在那裡的話，上面另外填。`
                                           : source === 'same' ? '現在沒另外設：當作跟你在同一個地方，天氣只給一份。'
                                           : '';
                                       return line ? <p className="mt-2 rounded-xl bg-indigo-50/70 px-3 py-2 text-[10.5px] leading-relaxed text-indigo-600" data-char-place-source={source}>{line}</p> : null;
                                   })()}
                               </div>

                           </div>

                           {/* 生活紀錄注入：總開關 + 4 個模塊小開關（數據在「生活紀錄」App；它的「⋯」也能開同一組開關） */}
                           <div className="bg-white rounded-3xl p-4 shadow-sm border border-slate-100 space-y-4">
                               <div>
                                   <label className="text-[10px] font-bold text-rose-500 uppercase tracking-widest block">生活紀錄注入</label>
                                   <p className="text-[11px] text-slate-400 mt-1 leading-relaxed">把你在「生活紀錄」App 裡的生理期 / 藥盒 / 記帳 / 鍛鍊作為潛意識背景注入給該角色；你明確說出相關事實時，ta 還能幫你順手記一筆（聊天裡會出卡片，可確認 / 否決）。</p>
                               </div>

                               {/* 總開關 */}
                               <div className="border-t border-slate-100 pt-3">
                                   <div className="flex items-center justify-between gap-3">
                                       <div className="min-w-0">
                                           <p className="text-xs font-bold text-slate-700">總開關</p>
                                           <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">默認關。關閉時不注入任何生活紀錄內容，連代記指令的用法都不會教給角色。</p>
                                       </div>
                                       <button
                                           onClick={() => { handleChange('lifeRecordEnabled', !formData.lifeRecordEnabled); trackEvent('开启角色生活记录注入', { state: formData.lifeRecordEnabled ? 'off' : 'on' }); }}
                                           className={`w-12 h-7 rounded-full transition-colors relative shrink-0 ${formData.lifeRecordEnabled ? 'bg-primary' : 'bg-slate-200'}`}
                                       >
                                           <div className={`absolute top-0.5 left-0 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${formData.lifeRecordEnabled ? 'translate-x-5' : 'translate-x-0.5'}`}></div>
                                       </button>
                                   </div>
                               </div>

                               {/* 模塊小開關（總開關關閉時整體置灰） */}
                               <div className={`border-t border-slate-100 pt-3 space-y-3 ${formData.lifeRecordEnabled ? '' : 'opacity-40 pointer-events-none'}`}>
                                   {([
                                       ['lifeRecordPeriodEnabled', 'period', '生理期', '經期狀態 / 週期預測 + 代記「來了 / 結束了」'],
                                       ['lifeRecordMedEnabled', 'med', '藥盒', '今日用藥計劃與打卡情況 + 代記「吃了 xx 藥」'],
                                       ['lifeRecordExpenseEnabled', 'expense', '記帳', '今日支出與收入（你現實的錢，跟銀行 App 的錢包分開）+ 代記「花了／收到 xx 錢」'],
                                       ['lifeRecordExerciseEnabled', 'exercise', '鍛鍊', '今日 / 本週鍛鍊情況 + 代記「做了 xx 運動」'],
                                   ] as const).filter(([, moduleKey]) => !hiddenLifeModules.includes(moduleKey)).map(([field, , label, desc]) => (
                                       <div key={field} className="flex items-center justify-between gap-3">
                                           <div className="min-w-0">
                                               <p className="text-xs font-bold text-slate-700">{label}</p>
                                               <p className="text-[10px] text-slate-400 mt-0.5 leading-relaxed">{desc}</p>
                                           </div>
                                           <button
                                               onClick={() => handleChange(field, formData[field] === false)}
                                               className={`w-12 h-7 rounded-full transition-colors relative shrink-0 ${formData[field] !== false ? 'bg-primary' : 'bg-slate-200'}`}
                                           >
                                               <div className={`absolute top-0.5 left-0 w-6 h-6 bg-white rounded-full shadow-md transition-transform ${formData[field] !== false ? 'translate-x-5' : 'translate-x-0.5'}`}></div>
                                           </button>
                                       </div>
                                   ))}
                               </div>
                           </div>

                           <VoiceProfileFields
                               value={formData.voiceProfile}
                               onChange={(next) => handleChange('voiceProfile', next)}
                               apiConfig={apiConfig}
                               addToast={addToast}
                               speakerName={formData.name}
                               onOpenDesigner={() => { setActiveCharacterId(formData.id); openApp(AppID.VoiceDesigner); }}
                               onVoiceApplied={(source) => trackEvent('应用音色到角色', { source })}
                           />

                           {/* Image Generation Section — 該角色專屬生圖設定 */}
                           <div>
                               <CharacterImageGenPanel
                                   charName={formData.name}
                                   value={formData.imageGenCharConfig}
                                   onChange={(v) => handleChange('imageGenCharConfig', v)}
                                   globalImageGenEnabled={!!apiConfig.imageGenConfig?.charImageGenEnabled}
                                   stylePresets={apiConfig.imageGenConfig?.stylePresets || []}
                                   styleFallbackLabel={(() => {
                                       const cfg = apiConfig.imageGenConfig;
                                       const world = characterGroups.find(g => g.id === formData.groupId);
                                       if (world?.imageStyleId) return `跟世界「${world.name}」：${styleLabel(cfg, world.imageStyleId, '全域')}`;
                                       return `跟全域：${styleLabel(cfg, cfg?.globalStyleId, '不套畫風')}`;
                                   })()}
                                   styleLockedNote={formData.altOf ? `小號的畫風跟本人「${characters.find(c => c.id === formData.altOf)?.name || '本人'}」。` : undefined}
                               />
                           </div>

                           {/* Worldbook Section */}
                           <div>
                               <div className="flex justify-between items-center mb-2 px-1">
                                   <label className="text-[10px] font-bold text-indigo-500 uppercase tracking-widest block flex items-center gap-1"><Books size={12} /> 擴展設定 (Worldbooks)</label>
                                   <button onClick={openWorldbookModal} className="text-[10px] bg-indigo-50 text-indigo-600 px-2 py-1 rounded font-bold hover:bg-indigo-100">+ 掛載</button>
                                </div>
                                <div className="space-y-2">
                                   {formData.mountedWorldbooks && formData.mountedWorldbooks.length > 0 ? (
                                       [...formData.mountedWorldbooks.reduce((groups, book) => {
                                           const category = book.category || '未分類設定 (General)';
                                           groups.set(category, [...(groups.get(category) || []), book]);
                                           return groups;
                                       }, new Map<string, NonNullable<CharacterProfile['mountedWorldbooks']>>())].map(([category, books]) => (
                                           <details key={category} className="rounded-2xl border border-indigo-50 bg-white overflow-hidden" data-mounted-worldbook-group={category}>
                                               <summary className="cursor-pointer px-4 py-3 text-xs font-bold text-slate-700 break-words">{category} <span className="font-normal text-slate-400">· {books.length} 條</span></summary>
                                               <div className="px-4 pb-3">
                                                   <div className="mb-2 flex justify-end"><button type="button" onClick={() => {
                                                       const ids = new Set(books.map(book => book.id));
                                                       setFormData(prev => prev ? { ...prev, mountedWorldbooks: (prev.mountedWorldbooks || []).filter(book => !ids.has(book.id)) } : prev);
                                                   }} className="py-1 text-[11px] text-rose-400">整組取消掛載</button></div>
                                                   {books.map(wb => <div key={wb.id} className="flex items-start gap-2 border-t border-slate-100 py-2">
                                                       <details className="min-w-0 flex-1" onToggle={event => {
                                                           const open = event.currentTarget.open;
                                                           setExpandedMountedBookIds(prev => { const next = new Set(prev); if (open) next.add(wb.id); else next.delete(wb.id); return next; });
                                                       }}>
                                                           <summary className="cursor-pointer text-xs text-slate-600 break-words">{wb.title}</summary>
                                                           {expandedMountedBookIds.has(wb.id) && <p className="mt-2 whitespace-pre-wrap break-words text-[11px] leading-relaxed text-slate-500">{wb.content}</p>}
                                                       </details>
                                                       <button type="button" aria-label={'取消掛載 ' + wb.title} onClick={() => unmountWorldbook(wb.id)} className="shrink-0 px-2 text-slate-400">×</button>
                                                   </div>)}
                                               </div>
                                           </details>
                                       ))
                                   ) : (
                                       <div className="text-center py-4 bg-slate-50 rounded-2xl border border-dashed border-slate-200 text-slate-400 text-xs">
                                           暫未掛載任何世界書
                                       </div>
                                   )}
                                   {/* 全局啟用的組（utils/globalWorldbooks.ts）：每個角色都讀得到，這裡只列出來看，開關在世界書 App */}
                                   {(() => {
                                       const globalBooks = worldbooks.filter(book => book.global);
                                       if (!globalBooks.length) return null;
                                       const byCat = new Map<string, typeof globalBooks>();
                                       for (const book of globalBooks) { const c = book.category || '未分類設定 (General)'; byCat.set(c, [...(byCat.get(c) || []), book]); }
                                       return (
                                           <div className="rounded-2xl border border-emerald-100 bg-emerald-50/40 px-4 py-3" data-global-worldbooks>
                                               <div className="text-[11px] font-bold text-emerald-700">全局啟用（每個角色都讀得到）</div>
                                               <p className="mt-0.5 text-[10px] leading-relaxed text-emerald-700/60">不用掛也會帶上；要關掉到世界書 App 那一組的「全局啟用」。上面掛的跟這裡重複的只送一次。</p>
                                               {[...byCat].map(([category, books]) => (
                                                   <details key={category} className="mt-2">
                                                       <summary className="cursor-pointer text-xs font-bold text-slate-600 break-words">{category} <span className="font-normal text-slate-400">· {books.length} 條</span></summary>
                                                       <ul className="mt-1 space-y-0.5 pl-3">
                                                           {books.map(book => <li key={book.id} className={`text-[11px] break-words ${book.disable ? 'text-slate-300 line-through' : 'text-slate-500'}`}>{book.title}</li>)}
                                                       </ul>
                                                   </details>
                                               ))}
                                           </div>
                                       );
                                   })()}
                               </div>
                           </div>

                           {/* 名片裡嵌的角色頁沒有分頁列：好感度的設定直接放在這裡（plans/affinity.md 6.3） */}
                           {embedded && formData.id && (
                               <div className="pt-2">
                                   <h3 className="mb-2 px-1 text-[13px] font-bold text-slate-700">關係（好感度）</h3>
                                   <CharacterRelationTab char={formData}
                                       onChange={patch => setFormData(prev => prev && prev.id === formData.id ? { ...prev, ...patch } : prev)} />
                               </div>
                           )}

                           {/* Export Card Button */}
                           <div className="pt-4">
                               <button
                                   onClick={handleExportCard}
                                   className="w-full py-4 bg-slate-800 text-white rounded-2xl text-xs font-bold shadow-lg flex items-center justify-center gap-2 hover:bg-slate-700 active:scale-95 transition-all"
                               >
                                   <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4">
                                       <path strokeLinecap="round" strokeLinejoin="round" d="M7.217 10.907a2.25 2.25 0 1 0 0 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186 9.566-5.314m-9.566 7.5 9.566 5.314m0 0a2.25 2.25 0 1 0 3.935 2.186 2.25 2.25 0 0 0-3.935-2.186Zm0-12.814a2.25 2.25 0 1 0 3.933-2.185 2.25 2.25 0 0 0-3.933 2.185Z" />
                                   </svg>
                                   分享 / 導出角色卡
                               </button>
                               <p className="text-[10px] text-slate-400 text-center mt-2">導出內容不包含記憶庫和聊天記錄</p>
                           </div>

                           {embedded?.onOpenFull && (
                               <button type="button" onClick={embedded.onOpenFull} data-char-embed-full
                                   className="flex w-full items-center justify-end gap-1 pt-1 text-[12px] font-bold text-slate-500 active:opacity-60">
                                   記憶、印象、門牌、形象、上下文在完整的角色頁
                                   <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="h-3.5 w-3.5"><path strokeLinecap="round" strokeLinejoin="round" d="m8.25 4.5 7.5 7.5-7.5 7.5" /></svg>
                               </button>
                           )}
                       </div>
                   )}
                   
                   {detailTab === 'memory' && (
                       <div className="space-y-4 animate-fade-in">
                           <div className="flex justify-center gap-2 mb-4">
                               <button onClick={() => { setShowBatchModal(true); trackEvent('打开批量记忆总结弹窗'); }} className="px-4 py-2 bg-white rounded-full text-xs font-semibold text-slate-500 shadow-sm border border-slate-100">批量總結（可指定日期）</button>
                               <button onClick={() => setShowImportModal(true)} className="px-4 py-2 bg-white rounded-full text-xs font-semibold text-slate-500 shadow-sm border border-slate-100">導入/清洗</button>
                               <button onClick={handleExportPreview} className="px-4 py-2 bg-white rounded-full text-xs font-semibold text-slate-500 shadow-sm border border-slate-100">備份</button>
                           </div>
                           <MemoryArchivist
                               // 關係線：只列現在這條線的記憶片段（別條線的切到那張卡就看得到）
                               memories={(archiveMemories || []).filter(m => (m.personaKey || undefined) === editLine?.personaKey)}
                               linkedMemoryEnabled={linkedMemoryEnabled}
                               refinedMemories={editView?.refinedMemories || {}}
                               activeMemoryMonths={editView?.activeMemoryMonths || []}
                               charName={formData.name || ''}
                               userName={userProfile.name}
                               onRefine={handleRefineMonth}
                               onDeleteMemories={handleDeleteMemories}
                               onUpdateMemory={handleUpdateMemory}
                               onToggleActiveMonth={handleToggleActiveMonth}
                               onUpdateRefinedMemory={handleUpdateRefinedMemory}
                               onDeleteRefinedMemory={handleDeleteRefinedMemory}
                               onForceArchiveDate={handleForceArchiveDate}
                               forceArchiveTemplates={archivePrompts}
                               forceArchiveDefaultPromptId={selectedPromptId}
                               // 照故事裡的日子分天、能改（utils/memoryFragmentDate.ts）；沒有時間設定＝照現實那天
                               storyDayOf={m => fragmentStoryDay(m, archiveLineTime)}
                               computedStoryDayOf={m => fragmentStoryDay({ date: m.date }, archiveLineTime)}
                               dayLabel={archiveCalendar ? (day => fragmentDayLabel(day, archiveCalendar)) : undefined}
                           />
                       </div>
                   )}

                   {/* 好感度（plans/affinity.md 6.3）：開關、難度、權重、每條線的起始關係 */}
                   {detailTab === 'relation' && formData.id && (
                       <CharacterRelationTab char={formData}
                           onChange={patch => setFormData(prev => prev && prev.id === formData.id ? { ...prev, ...patch } : prev)} />
                   )}
                   {detailTab === 'impression' && (
                       <ImpressionPanel
                           impression={editView?.impression}
                           isGenerating={isGeneratingImpression}
                           onGenerate={handleGenerateImpression}
                           onUpdateImpression={(newImp) => handleLineChange('impression', newImp)}
                           onDelete={() => handleLineChange('impression', undefined)}
                       />
                   )}

                   {detailTab === 'chibi' && formData.id && (
                       <div className="space-y-4">
                           <ChibiShelfPanel charId={formData.id} onOpen={() => { setShowChibiStudio(true); trackEvent('打开QQ捏人工坊'); }} />
                           <CharacterSpritePanel charId={formData.id} onOpen={() => setShowSpriteManager(true)} />
                       </div>
                   )}

                   {detailTab === 'plates' && formData.id && (
                       <RoomPlatePanel charId={formData.id} userName={userProfile.name} />
                   )}

                   {detailTab === 'context' && insightChar && (
                       <ContextInsightPanel char={insightChar} userProfile={insightUser || userProfile} apiConfig={apiConfig} groups={chatGroups}
                           profileBase={userProfileBase} characters={characters} personaLinesEnabled={personaLinesEnabled}
                           onJump={to => {
                               if (to === 'identity' || to === 'memory' || to === 'impression' || to === 'plates') { setDetailTab(to); return; }
                               const backHere = () => { characterLaunch.request({ charId: insightChar.id, detailTab: 'context' }); openApp(AppID.Character); };
                               if (to === 'worldbook') { appReturn.set(AppID.Worldbook, backHere); openApp(AppID.Worldbook); return; }
                               memoryPalaceLaunch.request({ charId: insightChar.id });
                               appReturn.set(AppID.MemoryPalace, backHere);
                               openApp(AppID.MemoryPalace);
                           }} />
                   )}
               </div>
           </div>
       )}
       
       {/* QQ捏人工坊：直接寫庫（sprites / vrState / specialMomentRecords / chibiStudio），
           關閉時把最新角色數據拉回 formData——否則後續編輯會用舊副本 auto-save 蓋掉工坊成果 */}
       {showChibiStudio && formData && (
           <ChibiStudio
               charId={formData.id}
               onClose={() => {
                   setShowChibiStudio(false);
                   const latest = characters.find(c => c.id === formData.id);
                   if (latest) setFormData(latest);
               }}
           />
       )}

       {/* 角色立繪：跟工坊一樣直接寫庫，關閉時把最新角色數據拉回 formData */}
       {showSpriteManager && formData && (
           <CharacterSpriteManager
               charId={formData.id}
               onClose={() => {
                   setShowSpriteManager(false);
                   const latest = characters.find(c => c.id === formData.id);
                   if (latest) setFormData(latest);
               }}
           />
       )}

       {/* Modals ... */}
       <Modal isOpen={showImportModal} title="記憶導入/清洗" onClose={() => setShowImportModal(false)} footer={<><button onClick={() => setShowImportModal(false)} className="flex-1 py-3 bg-slate-100 text-slate-500 font-bold rounded-2xl">取消</button><button onClick={handleImportMemories} disabled={isProcessingMemory || importLengthInfo.overLimit} className={`flex-1 py-3 text-white font-bold rounded-2xl shadow-lg flex items-center justify-center gap-2 ${importLengthInfo.overLimit ? 'bg-slate-300 cursor-not-allowed shadow-none' : 'bg-primary shadow-primary/30'}`}>{isProcessingMemory && <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>}{isProcessingMemory ? '處理中...' : importLengthInfo.overLimit ? '請先分批' : '開始執行'}</button></>}>
           <div className="space-y-3">
               <div className="text-xs text-slate-400 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-100">
                   適合從其它應用“搬家”。最多 5 萬字，字數只在本地統計；AI 只整理時間與事件結構，不摘要、不合並、不省略原有細節。5 萬字以內會自動分批，無需手動切。
               </div>
               {importStatus && <div className="text-xs text-primary font-medium">{importStatus}</div>}
               <ExpandableTextarea
                   title="記憶導入"
                   value={importText}
                   onChange={setImportText}
                   placeholder="在此粘貼從別處帶來的記憶文本…"
                   className="w-full h-40 bg-slate-100 border-none rounded-2xl px-4 py-3 text-sm text-slate-700 resize-none focus:ring-2 focus:ring-primary/20 transition-all"
               />
               {importLengthInfo.overLimit && (
                   <div className="text-xs leading-relaxed rounded-xl border border-amber-200 bg-amber-50 p-3 text-amber-700">
                       {getExternalMemoryOverLimitMessage(importText)}
                   </div>
               )}
               <div className={`text-right text-[10px] ${importLengthInfo.overLimit ? 'text-red-500 font-bold' : 'text-slate-400'}`}>
                   {importLengthInfo.count.toLocaleString()} / {EXTERNAL_MEMORY_MAX_CHARS.toLocaleString()} 字（本地統計）
               </div>
           </div>
       </Modal>

       <Modal isOpen={showBatchModal} title="批量記憶總結" onClose={() => { setShowBatchModal(false); setShowPromptEditor(false); }} footer={
           isBatchProcessing ?
           <div className="w-full py-3 bg-slate-100 text-primary font-bold rounded-2xl text-center flex items-center justify-center gap-2"><div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin"></div>{batchProgress}</div> :
           <button onClick={handleBatchSummarize} className="w-full py-3 bg-primary text-white font-bold rounded-2xl">開始生成</button>
       }>
           <div className="space-y-3">
               <p className="text-xs text-slate-400">將遍歷所有聊天記錄，按天使用所選提示詞模板生成記憶總結。</p>
               {/* Prompt Selection */}
               <div className="bg-indigo-50 p-3 rounded-xl border border-indigo-100">
                   <label className="text-[10px] font-bold text-indigo-400 uppercase mb-2 block">選擇提示詞模板</label>
                   <div className="flex flex-col gap-2">
                       {archivePrompts.map(p => (
                           <div key={p.id} onClick={() => { setSelectedPromptId(p.id); localStorage.setItem('chat_active_archive_prompt_id', p.id); }} className={`p-2.5 rounded-lg border cursor-pointer flex items-center justify-between ${selectedPromptId === p.id ? 'bg-white border-indigo-500 shadow-sm ring-1 ring-indigo-500' : 'bg-white/50 border-indigo-200 hover:bg-white'}`}>
                               <span className={`text-xs font-bold ${selectedPromptId === p.id ? 'text-indigo-700' : 'text-slate-600'}`}>{p.name}</span>
                               <div className="flex gap-1.5">
                                   <button onClick={(e) => { e.stopPropagation(); setEditingPrompt(p); setShowPromptEditor(true); }} className="text-[10px] text-slate-400 hover:text-indigo-500 px-2 py-0.5 rounded bg-slate-100 hover:bg-indigo-50">查看</button>
                                   {!p.id.startsWith('preset_') && (
                                       <button onClick={(e) => { e.stopPropagation(); const next = archivePrompts.filter(ap => ap.id !== p.id); setArchivePrompts(next); localStorage.setItem('chat_archive_prompts', JSON.stringify(next.filter(ap => !ap.id.startsWith('preset_')))); if (selectedPromptId === p.id) setSelectedPromptId('preset_rational'); }} className="text-[10px] text-red-300 hover:text-red-500 px-1.5 py-0.5 rounded hover:bg-red-50">x</button>
                                   )}
                               </div>
                           </div>
                       ))}
                   </div>
                   <button onClick={() => { const newP = { id: `custom_${Date.now()}`, name: '新自定義模板', content: DEFAULT_ARCHIVE_PROMPTS[0].content }; setEditingPrompt(newP); setShowPromptEditor(true); }} className="mt-2 w-full py-1.5 text-xs font-bold text-indigo-500 border border-dashed border-indigo-300 rounded-lg hover:bg-indigo-100">+ 新建自定義提示詞</button>
               </div>
               {/* Date Range */}
               <div className="flex gap-2">
                   <div className="flex-1"><label className="text-[10px] uppercase text-slate-400 font-bold">開始日期 (可選)</label><input type="date" value={batchRange.start} onChange={e => setBatchRange({...batchRange, start: e.target.value})} className="w-full bg-slate-100 rounded-xl px-3 py-2 text-xs" /></div>
                   <div className="flex-1"><label className="text-[10px] uppercase text-slate-400 font-bold">結束日期 (可選)</label><input type="date" value={batchRange.end} onChange={e => setBatchRange({...batchRange, end: e.target.value})} className="w-full bg-slate-100 rounded-xl px-3 py-2 text-xs" /></div>
               </div>
               <div className="text-[10px] text-slate-400 bg-slate-50 p-2.5 rounded-xl leading-relaxed">
                   支持變量: <code>{'${dateStr}'}</code>, <code>{'${char.name}'}</code>, <code>{'${userProfile.name}'}</code>, <code>{'${rawLog}'}</code>
               </div>
           </div>
       </Modal>

       {/* Prompt Editor Modal */}
       <Modal isOpen={showPromptEditor} title="編輯提示詞" onClose={() => setShowPromptEditor(false)} footer={<button onClick={() => {
           if (!editingPrompt) return;
           const isNew = !archivePrompts.some(p => p.id === editingPrompt.id);
           const next = isNew ? [...archivePrompts, editingPrompt] : archivePrompts.map(p => p.id === editingPrompt.id ? editingPrompt : p);
           setArchivePrompts(next);
           setSelectedPromptId(editingPrompt.id);
           localStorage.setItem('chat_archive_prompts', JSON.stringify(next.filter(p => !p.id.startsWith('preset_'))));
           localStorage.setItem('chat_active_archive_prompt_id', editingPrompt.id);
           setShowPromptEditor(false);
           addToast('提示詞已保存', 'success');
       }} className="w-full py-3 bg-primary text-white font-bold rounded-2xl">保存</button>}>
           <div className="space-y-3">
               <input
                   value={editingPrompt?.name || ''}
                   onChange={e => setEditingPrompt(prev => prev ? {...prev, name: e.target.value} : null)}
                   placeholder="預設名稱"
                   className="w-full px-4 py-2 bg-slate-100 rounded-xl text-sm font-bold text-slate-700 outline-none focus:ring-2 focus:ring-primary/20"
                   readOnly={editingPrompt?.id.startsWith('preset_')}
               />
               <ExpandableTextarea
                   title={editingPrompt?.name || '提示詞內容'}
                   mono
                   value={editingPrompt?.content || ''}
                   onChange={v => setEditingPrompt(prev => prev ? {...prev, content: v} : null)}
                   className="w-full h-64 bg-slate-100 rounded-xl p-3 text-xs font-mono resize-none focus:outline-none focus:ring-2 focus:ring-primary/20 leading-relaxed"
                   placeholder="輸入提示詞內容..."
                   readOnly={editingPrompt?.id.startsWith('preset_')}
               />
               {editingPrompt?.id.startsWith('preset_') && (
                   <p className="text-[10px] text-slate-400 text-center">預設模板不可編輯（僅查看）</p>
               )}
           </div>
       </Modal>

       <Modal isOpen={showExportModal} title="導出文本" onClose={() => setShowExportModal(false)} footer={<div className="flex gap-2 w-full"><button onClick={() => { navigator.clipboard.writeText(exportText); addToast('已複製', 'success'); }} className="flex-1 py-3 bg-slate-100 text-slate-600 font-bold rounded-2xl">複製全文</button><button onClick={handleExportMemoryFile} className="flex-1 py-3 bg-slate-800 text-white font-bold rounded-2xl shadow-lg flex items-center justify-center gap-2"><svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M7.217 10.907a2.25 2.25 0 1 0 0 2.186m0-2.186c.18.324.283.696.283 1.093s-.103.77-.283 1.093m0-2.186 9.566-5.314m-9.566 7.5 9.566 5.314m0 0a2.25 2.25 0 1 0 3.935 2.186 2.25 2.25 0 0 0-3.935-2.186Zm0-12.814a2.25 2.25 0 1 0 3.933-2.185 2.25 2.25 0 0 0-3.933 2.185Z" /></svg>導出文件</button></div>}>
           <div className="bg-slate-50 rounded-2xl p-3 border border-slate-100 space-y-2"><div className="text-[10px] text-slate-400">已自動複製到剪貼板。如果分享失敗，請直接手動複製。</div><textarea value={exportText} readOnly className="w-full h-40 bg-transparent border-none text-[10px] font-mono text-slate-600 resize-none focus:ring-0 leading-relaxed select-all" onClick={(e) => e.currentTarget.select()}/></div>
       </Modal>

        {/* Worldbook Select Modal */}
        <Modal 
            isOpen={showWorldbookModal} 
            title="掛載世界書" 
            onClose={() => setShowWorldbookModal(false)} 
        >
            <div className="max-h-[50vh] overflow-y-auto no-scrollbar space-y-3 p-1">
                {worldbooks.length === 0 ? (
                    <div className="text-center text-slate-400 text-xs py-8">
                        還沒有世界書，請去桌面【世界書】App 創建。
                    </div>
                ) : (
                    <>
                        <input
                            value={wbModalSearch}
                            onChange={e => setWbModalSearch(e.target.value)}
                            placeholder="搜索世界書標題或分組..."
                            className="w-full px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm text-slate-700 outline-none focus:bg-white focus:border-indigo-300 transition-all"
                        />
                        {wbModalSearchResults ? (
                            // 搜索態：扁平結果列表
                            <div className="space-y-2">
                                {wbModalSearchResults.books.length === 0 ? (
                                    <div className="text-center text-slate-400 text-xs py-6">沒有匹配的世界書。</div>
                                ) : (
                                    wbModalSearchResults.books.map(wb => {
                                        const isMounted = formData?.mountedWorldbooks?.some(m => m.id === wb.id);
                                        return (
                                            <button
                                                key={wb.id}
                                                onClick={() => !isMounted && mountWorldbook(wb.id)}
                                                disabled={isMounted}
                                                className={`w-full p-3 rounded-xl border text-left transition-all ${isMounted ? 'bg-slate-50 border-slate-200 opacity-50 cursor-not-allowed' : 'bg-white border-indigo-100 hover:border-indigo-300 shadow-sm active:scale-95'}`}
                                            >
                                                <div className="flex justify-between items-center gap-2">
                                                    <span className="font-bold text-slate-700 text-sm truncate">{wb.title}</span>
                                                    {isMounted && <span className="text-[10px] text-slate-400 shrink-0">已掛載</span>}
                                                </div>
                                                <div className="text-[10px] text-slate-400 truncate mt-0.5">{wb.category || '未分類設定 (General)'}</div>
                                            </button>
                                        );
                                    })
                                )}
                                {wbModalSearchResults.total > wbModalSearchResults.books.length && (
                                    <div className="text-center text-[10px] text-slate-400 py-1">
                                        共 {wbModalSearchResults.total} 條匹配，僅顯示前 {wbModalSearchResults.books.length} 條，請繼續輸入縮小範圍。
                                    </div>
                                )}
                            </div>
                        ) : (
                            // 默認態：分組手風琴，只渲染展開分組的條目
                            wbModalGroups.map(([category, books]) => {
                                const isExpanded = wbModalExpandedCategory === category;
                                return (
                                    <div key={category} className="rounded-xl border border-slate-100 bg-slate-50/50 overflow-hidden">
                                        <div
                                            onClick={() => setWbModalExpandedCategory(isExpanded ? null : category)}
                                            className="flex items-center gap-2 px-3 py-2.5 cursor-pointer select-none"
                                        >
                                            <span className={`transition-transform duration-200 text-slate-400 ${isExpanded ? 'rotate-90' : ''}`}>
                                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5"><path fillRule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clipRule="evenodd" /></svg>
                                            </span>
                                            <h4 className="flex-1 min-w-0 text-xs font-bold text-slate-500 truncate">{category}</h4>
                                            <span className="text-[10px] text-slate-400 shrink-0">{books.length}</span>
                                            <button
                                                onClick={(e) => { e.stopPropagation(); mountCategory(category); }}
                                                className="text-[10px] bg-indigo-50 text-indigo-600 px-2 py-0.5 rounded font-bold hover:bg-indigo-100 shrink-0"
                                            >
                                                掛載整組
                                            </button>
                                        </div>
                                        {isExpanded && (
                                            <div className="px-2 pb-2 space-y-2">
                                                {books.map(wb => {
                                                    const isMounted = formData?.mountedWorldbooks?.some(m => m.id === wb.id);
                                                    return (
                                                        <button
                                                            key={wb.id}
                                                            onClick={() => !isMounted && mountWorldbook(wb.id)}
                                                            disabled={isMounted}
                                                            className={`w-full p-3 rounded-xl border text-left transition-all ${isMounted ? 'bg-slate-50 border-slate-200 opacity-50 cursor-not-allowed' : 'bg-white border-indigo-100 hover:border-indigo-300 shadow-sm active:scale-95'}`}
                                                        >
                                                            <div className="flex justify-between items-center gap-2">
                                                                <span className="font-bold text-slate-700 text-sm truncate">{wb.title}</span>
                                                                {isMounted && <span className="text-[10px] text-slate-400 shrink-0">已掛載</span>}
                                                            </div>
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </>
                )}
            </div>
        </Modal>

        {/* 世界與分組（plans/chat-switcher.md）：全螢幕，不用彈窗 */}
        {showGroupModal && (
            <div className="fixed inset-0 z-[100] flex flex-col bg-slate-50 animate-fade-in" data-world-manager>
                <div className="shrink-0 bg-white/90 backdrop-blur-md border-b border-slate-100" style={{ paddingTop: 'var(--safe-top)' }}>
                    <div className="relative flex items-center justify-between px-3 py-3">
                        <button type="button" onClick={() => { setShowGroupModal(false); setNewGroupName(''); setPendingWorldDelete(null); }} aria-label="返回" className="p-1.5 rounded-full hover:bg-black/5">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-5 h-5 text-slate-600"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                        </button>
                        <h1 className="absolute left-1/2 -translate-x-1/2 text-base font-bold text-slate-800">世界與分組</h1>
                        <span className="w-8" />
                    </div>
                    <div className="flex gap-2 px-4 pb-3">
                        <input
                            value={newGroupName}
                            onChange={e => setNewGroupName(e.target.value)}
                            onKeyDown={e => { if (e.key === 'Enter') handleAddGroup(); }}
                            placeholder="新世界名稱"
                            aria-label="新世界名稱"
                            className="flex-1 min-w-0 px-4 py-2.5 bg-slate-100 rounded-2xl text-sm text-slate-700 outline-none focus:ring-2 focus:ring-primary/20"
                        />
                        <button onClick={handleAddGroup} className="px-4 py-2.5 bg-primary text-white text-sm font-bold rounded-2xl shadow-sm shadow-primary/30 active:scale-95 transition-transform shrink-0">新增世界</button>
                    </div>
                </div>
                <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 space-y-3" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 24px)' }}>
                    {characterGroups.length === 0 ? (
                        <div className="text-center text-sm text-slate-400 py-16 leading-relaxed">還沒有世界。建一個試試——<br />角色列表和各處選角色的地方都會照世界收起來，<br />世界底下還能再分組（例如家族、勢力）。</div>
                    ) : sortCharacterGroups(characterGroups).map(g => {
                        const charCount = characters.filter(c => c.groupId === g.id).length;
                        return (
                            <section key={g.id} className="rounded-3xl bg-white border border-slate-100 p-4 space-y-3" data-world-card={g.name}>
                                <div className="flex items-center gap-2">
                                    <input
                                        defaultValue={g.name}
                                        aria-label={`世界「${g.name}」的名字`}
                                        onBlur={e => { const v = e.target.value.trim(); if (v && v !== g.name) renameCharacterGroup(g.id, v); else e.target.value = g.name; }}
                                        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                                        className="flex-1 min-w-0 bg-transparent text-[16px] font-bold text-slate-800 outline-none border-b border-transparent focus:border-slate-300 py-0.5"
                                    />
                                    <span className="text-xs text-slate-400 tabular-nums shrink-0">{charCount} 個角色</span>
                                    {pendingWorldDelete === g.id ? (
                                        <button
                                            onClick={() => { setPendingWorldDelete(null); deleteCharacterGroup(g.id); addToast(`世界「${g.name}」已刪除，裡面的角色回到沒有世界`, 'info'); }}
                                            className="shrink-0 rounded-full bg-red-500 px-3 py-1 text-[11px] font-bold text-white"
                                        >
                                            確定刪
                                        </button>
                                    ) : (
                                        <button
                                            aria-label={`刪掉世界「${g.name}」`}
                                            onClick={() => { setPendingWorldDelete(g.id); setTimeout(() => setPendingWorldDelete(cur => (cur === g.id ? null : cur)), 3000); }}
                                            className="p-1.5 rounded-full text-slate-300 hover:bg-red-50 hover:text-red-400 transition-all shrink-0"
                                        >
                                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" /></svg>
                                        </button>
                                    )}
                                </div>
                                {/* 世界的畫風（plans/image-style-presets.md）：這個世界的人生圖都用這套，角色自己指定的優先 */}
                                <div className="flex items-center gap-2">
                                    <span className="text-[11px] font-bold text-slate-400 shrink-0 w-8">畫風</span>
                                    <select aria-label={`${g.name}的畫風`} value={g.imageStyleId && g.imageStyleId !== STYLE_NONE ? (liveStyleId(apiConfig.imageGenConfig, g.imageStyleId) || '') : (g.imageStyleId || '')} onChange={e => { void setCharacterGroupStyle(g.id, e.target.value || undefined); }}
                                        className="flex-1 min-w-0 bg-slate-50 border border-slate-200/60 rounded-xl px-2.5 py-1.5 text-[12px] text-slate-600">
                                        <option value="">跟全域</option>
                                        <option value={STYLE_NONE}>不套畫風</option>
                                        {(apiConfig.imageGenConfig?.stylePresets || []).map(st => <option key={st.id} value={st.id}>{st.name}</option>)}
                                    </select>
                                </div>
                                {/* 世界的曆法與時區（plans/time-system.md 第 2a、2c 節）：現實曆法選時區（預設值，成員自己設的優先）；架空曆法填對應點和年份寫法，時區不看 */}
                                <WorldTimeEditor world={g} onChange={patch => { void updateCharacterGroup(g.id, patch); }} />
                                <WorldSectionsEditor world={g} />
                            </section>
                        );
                    })}
                    <p className="text-[11px] text-slate-400 leading-relaxed px-1">刪除世界不會刪除角色，裡面的都會回到「沒有世界」；刪除世界底下的分組，裡面的角色回到沒分組。給角色選世界和分組：進入角色的「設定」頁。</p>
                </div>
            </div>
        )}

        <Modal
            isOpen={!!deleteConfirmTarget}
            title="斷開連接"
            onClose={() => setDeleteConfirmTarget(null)}
            footer={<div className="flex gap-2 w-full"><button onClick={() => setDeleteConfirmTarget(null)} className="flex-1 py-3 bg-slate-100 text-slate-500 rounded-2xl font-bold">保留</button><button onClick={confirmDeleteCharacter} disabled={isDeleting} className="flex-1 py-3 bg-red-500 text-white font-bold rounded-2xl shadow-lg shadow-red-200 disabled:opacity-50">{isDeleting ? '斷開中...' : '確認斷開'}</button></div>}
        >
            <div className="flex flex-col items-center gap-3 py-4">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-12 h-12 text-slate-300"><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m9-.75a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 3.75h.008v.008H12v-.008Z" /></svg>
                <p className="text-sm text-slate-600 text-center leading-relaxed">
                    確定要刪除與該角色的所有連接嗎？<br/>
                    <span className="text-xs text-red-400 font-bold">該操作不可恢復，記憶將被清空。</span><br/>
                    <span className="text-[10px] text-slate-400">僅對 ta 可見的專屬表情分類也會一併刪除。</span>
                </p>
            </div>
        </Modal>

        {/* 雲端 amsg2 任務沒清乾淨時刪除會被攔下（不然已刪角色的推送之後還會彈出來），
            在這裡給出重試或強行放行的選擇。 */}
        <Modal
            isOpen={!!cloudCleanupFailTarget}
            title="雲端還有任務沒清掉"
            onClose={() => setCloudCleanupFailTarget(null)}
            footer={<div className="flex gap-2 w-full">
                <button
                    onClick={() => { if (cloudCleanupFailTarget && !isDeleting) void runDeleteCharacter(cloudCleanupFailTarget); }}
                    disabled={isDeleting}
                    className="flex-1 py-3 bg-slate-100 text-slate-600 rounded-2xl font-bold disabled:opacity-50"
                >{isDeleting ? '重試中...' : '重試'}</button>
                <button
                    onClick={() => { if (cloudCleanupFailTarget && !isDeleting) void runDeleteCharacter(cloudCleanupFailTarget, true); }}
                    disabled={isDeleting}
                    className="flex-1 py-3 bg-red-500 text-white font-bold rounded-2xl shadow-lg shadow-red-200 disabled:opacity-50"
                >仍然刪除</button>
            </div>}
        >
            <p className="text-sm text-slate-600 leading-relaxed py-2">
                ta 名下還有主動消息 2.0 任務沒能在雲端取消（可能是斷網或 Worker 沒響應），角色暫時沒有刪除。<br/>
                <span className="text-xs text-red-400 font-bold">選「仍然刪除」的話，殘留的任務之後可能仍會到點推送</span>
                <span className="text-xs text-slate-400">——屆時可去設置裡「清除雲端狀態」兜底。</span>
            </p>
        </Modal>
    </div>
  );
};
export default Character;
