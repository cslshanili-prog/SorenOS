import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CaretLeft, ChatsCircle, FileText, Gear, Paperclip, PaperPlaneRight, Plus, SmileyWink, Stop, Trash, X } from '@phosphor-icons/react';
import { useOS } from '../context/OSContext';
import { AppID, type AssistantCssProposal, type AssistantDecorationProposal, type AssistantMessage, type AssistantPresetBinding, type AssistantProposal, type AssistantSession } from '../types';
import { DB } from '../utils/db';
import { ActiveMsgStore } from '../utils/activeMsgStore';
import { trackEvent } from '../utils/analytics';
import { runSoreTurn, SORE_IMAGE_MESSAGES_SENT } from '../utils/assistant/engine';
import { describeSoreImages, dropFailedNotes, failedImageCount, hasAnyImageNote, imagesHandled } from '../utils/assistant/vision';
import { loadSorePrefs, resolveSoreApi, saveSorePrefs, type SoreApiSource } from '../utils/assistant/api';
import { makeSoreCall, testApiConnection } from '../utils/assistant/client';
import type { SoreToolContext } from '../utils/assistant/tools';
import { type CssData, type CssWrite, findCssLocation, resolveCssTarget } from '../utils/assistant/cssLocations';
import { buildSoreEntryNote, nonCssEntryLabel, takeSoreHandoff } from '../utils/assistant/handoff';
import {
    applyCssProposal, applyPresetProposal, applyWorldbookProposal, changedSinceApply, presetChangedSinceApply, type PresetWriter,
    restoreCssProposal, restorePresetProposal, restoreWorldbookProposal, worldbookChangedSinceApply, type WorldbookWriter,
    applyWidgetProposal, restoreWidgetProposal, widgetChangedSinceApply, type WidgetWriter,
} from '../utils/assistant/applyProposal';
import type { WidgetData } from '../utils/assistant/widgetOps';
import { cancelWidgetPlacement, requestWidgetPlacement } from '../utils/assistant/widgetPlacement';
import { buildWidgetSrcDoc, type CustomWidgetTemplate } from '../utils/customWidget';
import { removeCustomWidgetsOf } from '../utils/launcherLayout';
import type { WorldbookData } from '../utils/assistant/worldbookOps';
import type { PresetData } from '../utils/assistant/presetOps';
import { MEETING_PRESET_UPDATED_EVENT } from '../utils/meetingPreset/store';
import ProposalCard from '../components/assistant/ProposalCard';
import SoreMessageText, { CopyButton, SELECTABLE_TEXT } from '../components/assistant/SoreMessageText';
import ExpandableTextarea from '../components/common/ExpandableTextarea';
import { buildProposalPreview, canPreviewProposal } from '../utils/assistant/preview';
import { processImage } from '../utils/file';
import DecorationPreview from '../components/decoration/DecorationPreview';
import { applyDecorationProposal, decorationChangedSinceApply, decorationPreviewSim, restoreDecorationProposal, type DecorationData, type DecorationWriter } from '../utils/assistant/decorationOps';
import { DECORATION_TEMPLATES_CHANGED_EVENT, loadDecorationTemplates, saveDecorationTemplates } from '../utils/decorationTemplateStore';
import type { DecorationTemplate } from '../utils/decorationTemplates';
import { linePatchForChar, lineView } from '../utils/chatLine';
import { keepOwnBubble } from '../utils/decorationTemplates';
import { classifySoreFile, lineCountOf, readSoreTextFile, SORE_MAX_FILES, type SoreFileAttachment } from '../utils/assistant/attachments';

/**
 * AI 助手 Sore（plans/ai-assistant.md）。第 1 批答疑、第 2 批美化 CSS。
 * 對話存在 assistant_sessions；Sore 用哪組 API 存在這台裝置（utils/assistant/api.ts）。
 * 工具結果在畫面上只顯示一行小字，內容只給模型看；寫的工具出提案卡片，按「套用」才寫，快照跟著卡片存。
 */

/** 從編輯頁的「請 Sore 幫忙」進來時的建議 */
const ENTRY_SUGGESTIONS = ['幫我重新設計一套', '看看現在的 CSS 哪裡有問題', '顏色換暖一點就好'];
const PRESET_ENTRY_SUGGESTIONS = ['這份預設在幹嘛？幫我看看', '文風改得更口語一點', '加個正則把星號拿掉'];
const WORLDBOOK_ENTRY_SUGGESTIONS = ['幫我整理一下這組', '補幾條地點和勢力的設定', '把這組掛給角色'];
const WIDGET_ENTRY_SUGGESTIONS = ['幫我做得更好看', '加一個點一下會變的互動', '看看哪裡跑版了'];
const DECORATION_ENTRY_SUGGESTIONS = ['整套換成溫柔一點的感覺', '頭像改方形、字大一點', '幫我寫一段頂欄的 CSS'];
const entrySuggestions = (location: string) => (location === 'preset' ? PRESET_ENTRY_SUGGESTIONS
    : location === 'worldbook' ? WORLDBOOK_ENTRY_SUGGESTIONS : location === 'widget' ? WIDGET_ENTRY_SUGGESTIONS
    : location === 'decoration' ? DECORATION_ENTRY_SUGGESTIONS : ENTRY_SUGGESTIONS);

const SUGGESTIONS = ['角色怎麼都不回我？', 'API 要怎麼設？', '主動消息怎麼開？', '怎麼備份資料？', '預設 App 是幹嘛的？'];

/** 一次最多附幾張圖 */
const MAX_IMAGES = 3;
/** 輸入框最高長到多高（px，約七行） */
const INPUT_MAX_HEIGHT = 168;
/** 觸控螢幕上 Enter 是換行（軟鍵盤沒有 Shift+Enter），送出用旁邊那顆鈕 */
const enterMakesNewline = () => {
    try { return typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches === true; } catch { return false; }
};

const newSessionId = () => `as_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
const newMessageId = () => `am_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

const sessionTitle = (messages: AssistantMessage[]) => {
    const first = messages.find(m => m.role === 'user')?.text.trim() || '新對話';
    return first.length > 24 ? `${first.slice(0, 24)}…` : first;
};

const sourceEventLabel = (source: SoreApiSource) => (source === 'auto' ? '自动' : source === 'global' ? '全域' : 'API库');

// 埋點屬性是固定枚舉（docs/analytics.md），用簡體
const LOCATION_EVENT_LABEL: Record<string, string> = {
    chat_chrome_global: '白框全域', chat_chrome_char: '白框角色', chat_chrome_group: '白框群',
    bubble_theme: '气泡', date: '见面', thinking_chain: '心象卡', journal: '交换日记', schedule: '日程',
};

const SoreAvatar: React.FC<{ size?: number }> = ({ size = 32 }) => (
    <div className="shrink-0 rounded-full bg-gradient-to-br from-amber-300 to-orange-400 flex items-center justify-center text-white shadow-sm" style={{ width: size, height: size }}>
        <SmileyWink size={size * 0.6} weight="fill" />
    </div>
);

const formatTime = (at: number) => {
    const d = new Date(at);
    const now = new Date();
    const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return d.toDateString() === now.toDateString() ? hm : `${d.getMonth() + 1}/${d.getDate()} ${hm}`;
};

const AssistantApp: React.FC = () => {
    const {
        closeApp, openApp, addToast, apiConfig, apiPresets, memoryPalaceConfig, characters, groups, userProfileBase,
        theme, customThemes, updateTheme, updateCharacter, updateGroup, addCustomTheme, removeCustomTheme, updateUserProfile,
        worldbooks, addWorldbook, updateWorldbook, deleteWorldbooks, userProfile,
    } = useOS();
    const [sessions, setSessions] = useState<AssistantSession[]>([]);
    const [current, setCurrent] = useState<AssistantSession | null>(null);
    const [input, setInput] = useState('');
    const [running, setRunning] = useState(false);
    /** 識圖 API 正在替 Sore 看圖（還沒輪到 Sore 想） */
    const [looking, setLooking] = useState(false);
    /** 點開看識圖轉述的那則 */
    const [notesOpen, setNotesOpen] = useState('');
    const [error, setError] = useState('');
    const [panel, setPanel] = useState<'none' | 'sessions' | 'settings'>('none');
    const [prefs, setPrefs] = useState(loadSorePrefs);
    const abortRef = useRef<AbortController | null>(null);
    const listRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [proposalBusy, setProposalBusy] = useState('');
    const [pendingImages, setPendingImages] = useState<string[]>([]);
    const [pendingFiles, setPendingFiles] = useState<SoreFileAttachment[]>([]);
    /** 這次選的檔有哪些沒收、為什麼：留在輸入欄上面看得到，不只閃一下 */
    const [attachNotes, setAttachNotes] = useState<string[]>([]);
    const [preview, setPreview] = useState<{ proposal: AssistantCssProposal; which: 'after' | 'before' } | null>(null);
    const [widgetPreview, setWidgetPreview] = useState<CustomWidgetTemplate | null>(null);
    const [decorationPreview, setDecorationPreview] = useState<{ proposal: AssistantDecorationProposal; which: 'after' | 'before' } | null>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);
    // 工具和套用都讀最新的那份（轉一輪的中途用戶可能在別處改過）
    const cssDataRef = useRef<CssData>({ theme, characters, groups, customThemes });
    cssDataRef.current = { theme, characters, groups, customThemes };
    const widgetDataRef = useRef<WidgetData>({ templates: theme.launcherCustomWidgets || [], layout: theme.launcherLayout });
    widgetDataRef.current = { templates: theme.launcherCustomWidgets || [], layout: theme.launcherLayout };
    const worldbookDataRef = useRef<WorldbookData>({ worldbooks, characters });
    worldbookDataRef.current = { worldbooks, characters };
    // 裝扮模板（plans/decoration-app.md 第 7 節）：存在 assets，打開時讀一次，裝扮 App 改了會發事件
    const decorationTemplatesRef = useRef<DecorationTemplate[]>([]);
    useEffect(() => {
        let alive = true;
        const load = () => void loadDecorationTemplates({ existingBubbles: cssDataRef.current.customThemes, addBubble: addCustomTheme })
            .then(r => { if (alive) decorationTemplatesRef.current = r.templates; }).catch(() => {});
        load();
        window.addEventListener(DECORATION_TEMPLATES_CHANGED_EVENT, load);
        return () => { alive = false; window.removeEventListener(DECORATION_TEMPLATES_CHANGED_EVENT, load); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    const decorationData = (): DecorationData => ({ ...cssDataRef.current, templates: decorationTemplatesRef.current });
    const sceneDefaultsRef = useRef(userProfileBase.presetSceneDefaults);
    sceneDefaultsRef.current = userProfileBase.presetSceneDefaults;

    /** 預設的現況：每次都從 DB 讀（預設 App 可能剛改過），角色、群、場景預設用最新的 */
    const loadPresetData = useCallback(async (): Promise<PresetData> => {
        const [general, story, theaters] = await Promise.all([
            DB.getMeetingPresets().catch(() => []),
            DB.getStoryTheaterPresets().catch(() => []),
            DB.getStoryTheaters().catch(() => []),
        ]);
        return {
            general,
            story: story.filter(p => !p.builtIn),
            characters: cssDataRef.current.characters,
            groups: cssDataRef.current.groups,
            storyTheaters: theaters.map(t => ({ id: t.id, title: t.title, presetId: t.presetId })),
            sceneDefaults: { ...(sceneDefaultsRef.current || {}) },
        };
    }, []);

    // 輸入框跟著內容長高
    useLayoutEffect(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${Math.min(el.scrollHeight, INPUT_MAX_HEIGHT)}px`;
    }, [input]);

    const lightLLM = memoryPalaceConfig?.lightLLM;
    const api = useMemo(() => resolveSoreApi(prefs.apiSource, { apiConfig, lightLLM, apiPresets }), [prefs.apiSource, apiConfig, lightLLM, apiPresets]);

    // 從編輯頁捷徑來的：開一段新對話、記住要改哪裡，返回鍵回原本的 App
    const [returnTo, setReturnTo] = useState<AppID | null>(null);
    useEffect(() => {
        const handoff = takeSoreHandoff();
        const otherLabel = handoff ? nonCssEntryLabel(handoff) : null;
        if (handoff && otherLabel) {
            const now = Date.now();
            const target = handoff.targetId || handoff.targetName || '';
            setCurrent({ id: newSessionId(), title: otherLabel, messages: [], createdAt: now, updatedAt: now, entry: { location: handoff.location, target, label: otherLabel } });
            if (handoff.from && handoff.from !== AppID.Assistant) setReturnTo(handoff.from);
        } else if (handoff) {
            const loc = findCssLocation(handoff.location);
            if (loc) {
                const target = handoff.targetId || handoff.targetName || '';
                const resolved = resolveCssTarget(loc, target, cssDataRef.current, { allowNew: true });
                const label = 'error' in resolved ? loc.label : resolved.label;
                const now = Date.now();
                setCurrent({ id: newSessionId(), title: label, messages: [], createdAt: now, updatedAt: now, entry: { location: loc.id, target, label } });
            }
            if (handoff.from && handoff.from !== AppID.Assistant) setReturnTo(handoff.from);
        }
        void DB.getAssistantSessions().then(list => {
            setSessions(list);
            if (list[0] && !handoff) setCurrent(list[0]);
        }).catch(() => { /* 讀不到就從空的開始 */ });
        return () => abortRef.current?.abort();
    }, []);

    useEffect(() => {
        const el = listRef.current;
        if (el) el.scrollTop = el.scrollHeight;
    }, [current?.messages.length, running]);

    const persist = useCallback(async (session: AssistantSession) => {
        setCurrent(session);
        setSessions(prev => [session, ...prev.filter(s => s.id !== session.id)]);
        try { await DB.saveAssistantSession(session); } catch { /* 存不了不擋對話 */ }
    }, []);

    const toolContext = useMemo<SoreToolContext>(() => ({
        settings: async () => {
            const global = await ActiveMsgStore.getGlobalConfig().catch(() => undefined);
            return {
                apiConfig,
                lightLLM,
                apiPresetCount: apiPresets.length,
                characters,
                groups,
                presetSceneDefaults: userProfileBase.presetSceneDefaults as Record<string, string | undefined> | undefined,
                amsgWorkerUrl: global?.workerUrl,
                soreApiLabel: api?.label,
            };
        },
        testApi: async target => testApiConnection(target === 'light' ? lightLLM : apiConfig),
        cssData: () => cssDataRef.current,
        presetData: loadPresetData,
        worldbookData: () => worldbookDataRef.current,
        widgetData: () => widgetDataRef.current,
        decorationData,
    }), [apiConfig, lightLLM, apiPresets, characters, groups, userProfileBase.presetSceneDefaults, api?.label]);

    /**
     * 附件鈕：圖片照舊壓縮；文字檔（.md、.html、.css、.json…）讀成文字（Key 換掉）；
     * 沒見過的副檔名讀開頭看是不是文字；讀不了的（PDF、Word…）在輸入欄上面留一行說明
     */
    const addAttachments = async (files: FileList | null) => {
        const all = Array.from(files || []);
        if (!all.length) return;
        const notes: string[] = [];
        const images: File[] = [];
        const texts: File[] = [];
        for (const file of all) {
            const kind = classifySoreFile(file);
            if (kind.kind === 'image') images.push(file);
            else if (kind.kind === 'unreadable') notes.push(kind.reason);
            else texts.push(file);
        }
        const pickedImages = images.slice(0, Math.max(0, MAX_IMAGES - pendingImages.length));
        const pickedTexts = texts.slice(0, Math.max(0, SORE_MAX_FILES - pendingFiles.length));
        if (images.length > pickedImages.length) notes.push(`圖一次最多 ${MAX_IMAGES} 張，多的沒附上。`);
        if (texts.length > pickedTexts.length) notes.push(`檔案一次最多 ${SORE_MAX_FILES} 個，多的沒附上。`);
        if (pickedImages.length) {
            try {
                const urls = await Promise.all(pickedImages.map(file => processImage(file, { maxWidth: 1280, quality: 0.8, forceJpeg: true })));
                setPendingImages(prev => [...prev, ...urls].slice(0, MAX_IMAGES));
            } catch (err: any) {
                notes.push(err?.message || '圖片讀不進來。');
            }
        }
        if (pickedTexts.length) {
            const keys = [apiConfig?.apiKey, lightLLM?.apiKey, ...apiPresets.map(p => p.config?.apiKey)];
            // 一個一個讀：一個讀不了不連累其他的
            const results = await Promise.allSettled(pickedTexts.map(file => readSoreTextFile(file, keys)));
            const read: SoreFileAttachment[] = [];
            results.forEach((r, idx) => {
                if (r.status === 'fulfilled') read.push(r.value);
                else notes.push(r.reason?.message || `「${pickedTexts[idx].name}」讀不進來。`);
            });
            read.filter(f => f.truncated).forEach(f => notes.push(`「${f.name}」太長，只附了前面一段。`));
            if (read.length) setPendingFiles(prev => [...prev, ...read].slice(0, SORE_MAX_FILES));
        }
        setAttachNotes(notes);
    };

    const send = async (text: string, images: string[] = [], files: SoreFileAttachment[] = []) => {
        const content = text.trim() || (files.length ? '（看附件）' : images.length ? '（看圖）' : '');
        if (!content || running) return;
        if (!api) { setError('還沒有能用的 API：先去「設置 → API 設定」填好，或在記憶宮殿設定副 API。'); return; }
        setError('');
        setInput('');
        if (images.length) setPendingImages([]);
        if (files.length) setPendingFiles([]);
        setAttachNotes([]);
        const now = Date.now();
        const base: AssistantSession = current || { id: newSessionId(), title: '新對話', messages: [], createdAt: now, updatedAt: now };
        const userMessage: AssistantMessage = { id: newMessageId(), role: 'user', text: content, at: now, ...(images.length ? { images } : {}), ...(files.length ? { files } : {}) };
        let session: AssistantSession = { ...base, messages: [...base.messages, userMessage], updatedAt: now };
        session.title = sessionTitle(session.messages);
        await persist(session);
        trackEvent('向Sore提问', { 入口: session.entry ? '捷径' : '桌面', 附图: images.length ? '有' : '没有', 附档: files.length ? '有' : '没有' });

        const controller = new AbortController();
        abortRef.current = controller;
        setRunning(true);
        try {
            // 識圖 API 開著：圖先轉成文字，轉述跟著訊息存，同一張只識別一次（utils/assistant/vision.ts）。
            // 沒成功不擋：原因記在那則訊息上，Sore 照樣回答（它知道哪張沒看到），之後也不會每輪自動再試
            if (apiConfig.visionApi?.enabled === true) {
                setLooking(true);
                try {
                    const seen = await describeSoreImages(session.messages, apiConfig.visionApi, { limit: SORE_IMAGE_MESSAGES_SENT, signal: controller.signal });
                    if (seen.changed) { session = { ...session, messages: seen.messages }; await persist(session); }
                    if (seen.failed) addToast(`有 ${seen.failed} 張圖識圖沒成功，Sore 先照文字回答`, 'info');
                } finally { setLooking(false); }
            } else {
                // 識圖關掉了：之前整則沒成功的改成直接送原圖
                const cleared = dropFailedNotes(session.messages);
                if (cleared.changed) { session = { ...session, messages: cleared.messages }; await persist(session); }
            }
            await runSoreTurn({
                history: session.messages,
                call: makeSoreCall(api, controller.signal),
                ctx: toolContext,
                entryNote: session.entry ? buildSoreEntryNote(session.entry) : undefined,
                signal: controller.signal,
                onMessage: async message => {
                    session = { ...session, messages: [...session.messages, message], updatedAt: Date.now() };
                    if (!controller.signal.aborted) await persist(session);
                },
            });
        } catch (err: any) {
            // 只有用戶自己按停才不顯示；逾時也是 AbortError，那個要讓人看到
            if (!controller.signal.aborted) {
                // 直接送圖就失敗，多半是這組模型不收圖（過了識圖的不算，那是純文字）
                const sentImages = session.messages.some(m => m.role === 'user' && m.images?.length && !imagesHandled(m));
                setError(`${err?.message || String(err)}${sentImages ? '\n\n有附圖的話：可能是這組模型看不了圖。點右上角齒輪換一組能看圖的，或到「設置 → API 配置 → 識圖」接一組識圖模型，圖會先轉成文字給 Sore。' : ''}`);
            }
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
            setRunning(false);
        }
    };

    const writeCss = async (write: CssWrite) => {
        if (write.kind === 'theme') await updateTheme(write.patch);
        else if (write.kind === 'character') await updateCharacter(write.id, write.patch);
        else if (write.kind === 'group') await updateGroup(write.id, write.patch);
        else if (write.kind === 'chatTheme') await addCustomTheme(write.theme);
        else await removeCustomTheme(write.id);
    };

    const notifyPresets = () => { try { window.dispatchEvent(new Event(MEETING_PRESET_UPDATED_EVENT)); } catch { /* 沒有 window 就算了 */ } };
    const presetWriter: PresetWriter = {
        saveGeneral: async record => { await DB.saveMeetingPreset(record); notifyPresets(); },
        deleteGeneral: async id => { await DB.deleteMeetingPreset(id); notifyPresets(); },
        saveStory: preset => DB.saveStoryTheaterPreset(preset),
        deleteStory: id => DB.deleteStoryTheaterPreset(id),
        setBinding: async (binding: AssistantPresetBinding, value: string | undefined) => {
            if (binding.kind === 'scene') updateUserProfile(prev => ({ presetSceneDefaults: { ...(prev.presetSceneDefaults || {}), [binding.scene]: value } }));
            else if (binding.kind === 'group') await updateGroup(binding.groupId, { presetId: value });
            else await updateCharacter(binding.charId, binding.field === 'chat' ? { chatPresetId: value } : binding.field === 'call' ? { callPresetId: value } : { dateMeetingPresetId: value });
        },
    };

    const worldbookWriter: WorldbookWriter = {
        add: book => addWorldbook(book),
        update: (id, patch) => updateWorldbook(id, patch),
        remove: ids => deleteWorldbooks(ids),
        setMounted: (charId, mounted) => updateCharacter(charId, { mountedWorldbooks: mounted }),
    };

    const decorationWriter: DecorationWriter = {
        saveTemplates: async templates => { decorationTemplatesRef.current = templates; await saveDecorationTemplates(templates); },
        writeTarget: (target, patch) => (target.kind === 'global' ? updateTheme(patch)
            : target.kind === 'group' ? updateGroup(target.id, patch)
                : target.line ? updateCharacter(target.id, prev => { const line = { charId: target.id, personaKey: target.line! }; return linePatchForChar(prev, line, keepOwnBubble(lineView(prev, line), patch)); })
                    : updateCharacter(target.id, patch)),
    };

    const widgetWriter: WidgetWriter = {
        setTemplates: (templates, removePlacedOf) => {
            const layout = widgetDataRef.current.layout;
            return updateTheme({
                launcherCustomWidgets: templates,
                ...(removePlacedOf && layout ? { launcherLayout: removeCustomWidgetsOf(layout, removePlacedOf) } : {}),
            });
        },
        requestPlacement: requestWidgetPlacement,
        cancelPlacement: cancelWidgetPlacement,
    };

    const actOnProposal = async (messageId: string, action: 'apply' | 'reject' | 'restore') => {
        const session = current;
        const message = session?.messages.find(m => m.id === messageId);
        const proposal = message?.proposal;
        if (!session || !proposal || proposalBusy) return;
        const cssData = cssDataRef.current;
        const presetData = proposal.kind === 'preset' ? await loadPresetData() : null;
        const wbData = worldbookDataRef.current;
        const changedSince = proposal.kind === 'css' ? changedSinceApply(proposal, cssData)
            : proposal.kind === 'worldbook' ? worldbookChangedSinceApply(proposal, wbData)
            : proposal.kind === 'widget' ? widgetChangedSinceApply(proposal, widgetDataRef.current)
            : proposal.kind === 'decoration' ? decorationChangedSinceApply(proposal, decorationData())
            : presetChangedSinceApply(proposal, presetData!);
        if (action === 'restore' && changedSince
            && !window.confirm('套用之後這裡又被改過了，還原會把那些改動一起蓋掉。還是要還原？')) return;
        setProposalBusy(messageId);
        try {
            let next: AssistantProposal;
            if (action === 'reject') next = { ...proposal, status: 'rejected' };
            else if (proposal.kind === 'css') {
                next = action === 'apply' ? await applyCssProposal(proposal, cssData, writeCss) : await restoreCssProposal(proposal, cssData, writeCss);
            } else if (proposal.kind === 'widget') {
                next = action === 'apply' ? await applyWidgetProposal(proposal, widgetDataRef.current, widgetWriter) : await restoreWidgetProposal(proposal, widgetDataRef.current, widgetWriter);
            } else if (proposal.kind === 'decoration') {
                next = action === 'apply' ? await applyDecorationProposal(proposal, decorationData(), decorationWriter) : await restoreDecorationProposal(proposal, decorationData(), decorationWriter);
            } else if (proposal.kind === 'worldbook') {
                next = action === 'apply' ? await applyWorldbookProposal(proposal, wbData, worldbookWriter) : await restoreWorldbookProposal(proposal, wbData, worldbookWriter);
            } else {
                next = action === 'apply' ? await applyPresetProposal(proposal, presetData!, presetWriter) : await restorePresetProposal(proposal, presetData!, presetWriter);
            }
            await persist({
                ...session,
                messages: session.messages.map(m => (m.id === messageId ? { ...m, proposal: next } : m)),
                updatedAt: Date.now(),
            });
            if (action === 'apply') addToast(proposal.kind === 'css' && !proposal.css ? '清掉了'
                : proposal.kind === 'widget' && proposal.isNew && proposal.place ? '存好了，回桌面就會看到它；不喜歡可以按還原'
                : '套用了，去那頁看看；不喜歡可以按還原', 'success');
            if (action === 'restore') addToast('還原了', 'success');
            const where = proposal.kind === 'css' ? LOCATION_EVENT_LABEL[proposal.location] || '其他'
                : proposal.kind === 'worldbook' ? '世界书'
                : proposal.kind === 'widget' ? '小组件'
                : proposal.kind === 'decoration' ? '装扮'
                : proposal.presetKind === 'story' ? '剧情预设' : '通用预设';
            trackEvent('处理Sore的提案', { 动作: action === 'apply' ? '套用' : action === 'restore' ? '还原' : '不要', 位置: where });
        } catch (err: any) {
            addToast(err?.message || String(err), 'error');
        } finally {
            setProposalBusy('');
        }
    };

    const stop = () => {
        abortRef.current?.abort();
        abortRef.current = null;
        setRunning(false);
    };

    /** 圖下面的「重試」：只把那則沒成功的圖再識別一次，不叫 Sore；成功了再問一句它就看得到 */
    const retryVision = async (messageId: string) => {
        if (!current || running || apiConfig.visionApi?.enabled !== true) return;
        const controller = new AbortController();
        abortRef.current = controller;
        setError('');
        setRunning(true);
        setLooking(true);
        try {
            const seen = await describeSoreImages(current.messages, apiConfig.visionApi, { limit: 0, retryIds: [messageId], signal: controller.signal });
            if (seen.changed && !controller.signal.aborted) await persist({ ...current, messages: seen.messages, updatedAt: Date.now() });
            addToast(seen.failed ? '這次還是沒成功，原因寫在圖下面' : '看到了，再問 Sore 一次就行', seen.failed ? 'error' : 'success');
        } catch (err: any) {
            if (!controller.signal.aborted) setError(err?.message || String(err));
        } finally {
            if (abortRef.current === controller) abortRef.current = null;
            setLooking(false);
            setRunning(false);
        }
    };

    const startNew = () => {
        if (running) stop();
        setCurrent(null);
        setError('');
        setPanel('none');
        setTimeout(() => textareaRef.current?.focus(), 50);
    };

    const removeSession = async (id: string) => {
        if (!window.confirm('刪掉這段對話？')) return;
        try { await DB.deleteAssistantSession(id); } catch { /* 下次讀就沒了 */ }
        setSessions(prev => prev.filter(s => s.id !== id));
        if (current?.id === id) setCurrent(null);
    };

    const chooseSource = (source: SoreApiSource) => {
        const next = { ...prefs, apiSource: source };
        setPrefs(next);
        saveSorePrefs(next);
        trackEvent('切换Sore的API', { 选择: sourceEventLabel(source) });
    };

    const messages = current?.messages || [];
    const toolLines = new Map<string, AssistantMessage[]>();
    // 工具結果掛在它前面那則助手訊息下面顯示
    let anchor = '';
    for (const m of messages) {
        if (m.role === 'assistant') anchor = m.id;
        else if (m.role === 'tool' && anchor) toolLines.set(anchor, [...(toolLines.get(anchor) || []), m]);
    }
    // 只叫了工具、沒說話的那則也要留著：工具那行和提案卡片掛在它下面
    const visible = messages.filter(m => m.role !== 'tool' && !(m.role === 'assistant' && !m.text.trim() && !toolLines.has(m.id)));

    return (
        <div className="h-full w-full flex flex-col bg-amber-50/40 text-slate-800" data-sore-app>
            <div className="shrink-0 bg-white/90 backdrop-blur border-b border-slate-100" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="relative flex items-center justify-between px-3 py-3">
                    <button type="button" onClick={() => (returnTo ? openApp(returnTo) : closeApp())} aria-label="返回" className="p-1.5 rounded-full hover:bg-black/5"><CaretLeft size={22} weight="bold" className="text-slate-600" /></button>
                    <div className="absolute left-1/2 -translate-x-1/2 flex flex-col items-center leading-tight">
                        <h1 className="text-base font-bold">Sore</h1>
                        <span className="text-[10px] text-slate-400">{api ? api.label : '還沒有 API'}</span>
                    </div>
                    <div className="flex items-center gap-0.5">
                        <button type="button" onClick={() => setPanel('sessions')} aria-label="對話列表" className="p-2 rounded-full hover:bg-black/5"><ChatsCircle size={20} className="text-slate-600" /></button>
                        <button type="button" onClick={() => setPanel('settings')} aria-label="Sore 設定" className="p-2 rounded-full hover:bg-black/5"><Gear size={20} className="text-slate-600" /></button>
                        <button type="button" onClick={startNew} aria-label="新對話" className="p-2 rounded-full hover:bg-black/5"><Plus size={20} weight="bold" className="text-slate-600" /></button>
                    </div>
                </div>
            </div>

            <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-3" data-sore-messages>
                {current?.entry && (
                    <div className="mx-auto w-fit max-w-full rounded-full bg-amber-100/70 px-3 py-1 text-[11px] font-bold text-amber-800 truncate" data-sore-entry>
                        正在改：{current.entry.label}
                    </div>
                )}
                {visible.length === 0 && current?.entry && (
                    <div className="pt-4 flex flex-col items-center text-center gap-3">
                        <SoreAvatar size={48} />
                        <p className="text-[13px] leading-relaxed text-slate-600 max-w-[270px]">{current.entry.location === 'preset'
                            ? '來啦。想讓它哪裡不一樣？說說角色現在哪裡不對勁，我先翻翻這份預設 📜'
                            : current.entry.location === 'worldbook' ? '來啦。要補設定、整理，還是掛給誰？先說好，條目我只能停用不能刪 📚'
                            : current.entry.location === 'widget' ? '來啦。想讓它長怎樣、會做什麼？丟張參考圖也行 🧩'
                            : current.entry.location === 'decoration' ? '來啦。這份模板想改成什麼感覺？用它的聊天會一起變，先說好 🎀'
                            : '來啦。想改成什麼樣？說個感覺、丟張截圖都行，我先看看現在長怎樣 🎨'}</p>
                        <div className="flex flex-wrap justify-center gap-2 pt-1">
                            {entrySuggestions(current.entry.location).map(s => (
                                <button key={s} type="button" disabled={running} onClick={() => void send(s)}
                                    className="rounded-full bg-white border border-amber-200 px-3 py-1.5 text-[12px] text-amber-700 shadow-sm active:scale-95 transition disabled:opacity-40">{s}</button>
                            ))}
                        </div>
                    </div>
                )}
                {visible.length === 0 && !current?.entry && (
                    <div className="pt-6 flex flex-col items-center text-center gap-3">
                        <SoreAvatar size={56} />
                        <div className="text-[15px] font-bold">我是 Sore 👋</div>
                        <p className="text-[12px] leading-relaxed text-slate-500 max-w-[260px]">手機哪裡怪怪的、不知道功能在哪，丟過來就對了。我看得到你有沒有設 API，看不到 Key，放心。</p>
                        <div className="flex flex-wrap justify-center gap-2 pt-2">
                            {SUGGESTIONS.map(s => (
                                <button key={s} type="button" disabled={running} onClick={() => void send(s)}
                                    className="rounded-full bg-white border border-amber-200 px-3 py-1.5 text-[12px] text-amber-700 shadow-sm active:scale-95 transition disabled:opacity-40">{s}</button>
                            ))}
                        </div>
                    </div>
                )}
                {visible.map(m => (m.role === 'user' ? (
                    <div key={m.id} className="flex justify-end">
                        <div className="max-w-[80%] flex flex-col items-end gap-1">
                            {!!m.images?.length && (
                                <div className="flex flex-wrap justify-end gap-1" data-sore-user-images>
                                    {m.images.map((url, i) => <img key={i} src={url} alt={`附圖 ${i + 1}`} className="h-24 w-24 rounded-xl object-cover border border-slate-200" />)}
                                </div>
                            )}
                            {hasAnyImageNote(m) && (
                                <div className="flex max-w-full flex-col items-end gap-1" data-sore-image-notes>
                                    <button type="button" onClick={() => setNotesOpen(prev => (prev === m.id ? '' : m.id))}
                                        className="text-[11px] text-slate-400 underline decoration-dotted underline-offset-2">{notesOpen === m.id ? '收起識圖轉述' : '識圖已轉成文字給 Sore · 看轉述'}</button>
                                    {notesOpen === m.id && (
                                        <div className="max-h-60 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white px-3 py-2 text-left text-[12px] leading-relaxed text-slate-600 whitespace-pre-wrap break-words" style={SELECTABLE_TEXT}>
                                            {m.images!.map((_, i) => `【附圖 ${i + 1}】\n${(m.imageNotes?.[i] || '').trim() || `沒成功：${m.imageNoteErrors?.[i] || '不明原因'}`}`).join('\n\n')}
                                        </div>
                                    )}
                                </div>
                            )}
                            {failedImageCount(m) > 0 && (
                                <div className="flex max-w-full flex-col items-end gap-1 text-right" data-sore-image-failed>
                                    <div className="text-[11px] leading-snug text-amber-700" style={SELECTABLE_TEXT}>
                                        {failedImageCount(m) === m.images!.length ? '識圖沒成功，Sore 沒看到圖' : `有 ${failedImageCount(m)} 張識圖沒成功，Sore 沒看到`}：{m.imageNoteErrors?.find(Boolean)}
                                    </div>
                                    {apiConfig.visionApi?.enabled === true && (
                                        <button type="button" disabled={running} onClick={() => void retryVision(m.id)}
                                            className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-bold text-amber-700 active:scale-95 transition disabled:opacity-40">重試識圖</button>
                                    )}
                                </div>
                            )}
                            {!!m.files?.length && (
                                <div className="flex flex-wrap justify-end gap-1" data-sore-user-files>
                                    {m.files.map((f, i) => (
                                        <div key={i} className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-600">
                                            <FileText size={14} className="text-amber-500" />
                                            <span className="max-w-[160px] truncate">{f.name}</span>
                                            <span className="text-slate-400">{lineCountOf(f.text)} 行{f.truncated ? '・截斷' : ''}</span>
                                        </div>
                                    ))}
                                </div>
                            )}
                            <div className="rounded-2xl rounded-br-md bg-slate-800 text-white px-3.5 py-2 text-[14px] leading-relaxed whitespace-pre-wrap break-words" style={SELECTABLE_TEXT}>{m.text}</div>
                        </div>
                    </div>
                ) : (
                    <div key={m.id} className="flex items-start gap-2" data-sore-reply>
                        <SoreAvatar />
                        <div className="max-w-[80%] min-w-0 flex-1 space-y-1">
                            {!!m.text.trim() && (
                                <div className="w-fit max-w-full min-w-0 rounded-2xl rounded-tl-md bg-white border border-slate-100 shadow-sm px-3.5 py-2 text-[14px] leading-relaxed" data-sore-bubble>
                                    <SoreMessageText text={m.text} />
                                </div>
                            )}
                            {(toolLines.get(m.id) || []).map(t => (t.proposal ? (
                                <ProposalCard key={t.id} proposal={t.proposal} busy={!!proposalBusy}
                                    onApply={() => void actOnProposal(t.id, 'apply')}
                                    onReject={() => void actOnProposal(t.id, 'reject')}
                                    onRestore={() => void actOnProposal(t.id, 'restore')}
                                    onPreview={canPreviewProposal(t.proposal) ? () => { const p = t.proposal as AssistantCssProposal; setPreview({ proposal: p, which: p.css ? 'after' : 'before' }); }
                                        : t.proposal.kind === 'widget' ? () => setWidgetPreview((t.proposal as { template: CustomWidgetTemplate }).template)
                                        : t.proposal.kind === 'decoration' ? () => setDecorationPreview({ proposal: t.proposal as AssistantDecorationProposal, which: 'after' }) : undefined} />
                            ) : (
                                <div key={t.id} className="text-[11px] text-slate-400 pl-1" data-sore-tool>
                                    {t.toolOk ? '🔍' : '⚠️'} {t.toolName === '系統' ? '查太多次，先停下' : `${t.toolName}${t.toolOk ? '' : '（沒成功）'}`}
                                </div>
                            )))}
                            <div className="flex items-center gap-2 pl-1 text-[10px] text-slate-300">
                                <span>{formatTime(m.at)}</span>
                                {!!m.text.trim() && (
                                    <CopyButton text={m.text} label="複製這則回覆" size={12}
                                        className="flex items-center gap-1 rounded-md px-1 py-0.5 text-[11px] text-slate-400 hover:bg-black/5 active:scale-95 transition">複製</CopyButton>
                                )}
                            </div>
                        </div>
                    </div>
                )))}
                {running && (
                    <div className="flex items-center gap-2 text-[12px] text-slate-400" data-sore-thinking>
                        <SoreAvatar size={24} />
                        <span className="animate-pulse">{looking ? '識圖模型正在看圖…' : 'Sore 正在想…'}</span>
                    </div>
                )}
                {error && (
                    <div className="rounded-xl bg-rose-50 border border-rose-100 px-3 py-2 text-[12px] text-rose-600 whitespace-pre-wrap break-words" data-sore-error style={SELECTABLE_TEXT}>{error}</div>
                )}
            </div>

            <div className="shrink-0 bg-white/95 border-t border-slate-100 px-3 pt-2" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 0.5rem)' }}>
                {pendingImages.length > 0 && (
                    <div className="flex gap-2 pb-2" data-sore-pending-images>
                        {pendingImages.map((url, i) => (
                            <div key={i} className="relative">
                                <img src={url} alt={`要附的圖 ${i + 1}`} className="h-14 w-14 rounded-lg object-cover border border-slate-200" />
                                <button type="button" aria-label={`拿掉第 ${i + 1} 張圖`} onClick={() => setPendingImages(prev => prev.filter((_, j) => j !== i))}
                                    className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-slate-700 text-white flex items-center justify-center"><X size={10} weight="bold" /></button>
                            </div>
                        ))}
                    </div>
                )}
                {attachNotes.length > 0 && (
                    <div className="mb-2 flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-100 px-3 py-2 text-[11px] text-amber-700 leading-relaxed" data-sore-attach-notes role="status">
                        <div className="min-w-0 flex-1 space-y-0.5">{attachNotes.map((note, i) => <p key={i}>{note}</p>)}</div>
                        <button type="button" aria-label="關掉附件說明" onClick={() => setAttachNotes([])} className="shrink-0 -mr-1 h-5 w-5 rounded-full flex items-center justify-center text-amber-500"><X size={12} weight="bold" /></button>
                    </div>
                )}
                {pendingFiles.length > 0 && (
                    <div className="flex flex-wrap gap-2 pb-2" data-sore-pending-files>
                        {pendingFiles.map((f, i) => (
                            <div key={i} className="relative flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 pl-2 pr-6 py-1.5 text-[11px] text-slate-600">
                                <FileText size={14} className="text-amber-500" />
                                <span className="max-w-[150px] truncate">{f.name}</span>
                                <span className="text-slate-400">{lineCountOf(f.text)} 行</span>
                                <button type="button" aria-label={`拿掉 ${f.name}`} onClick={() => setPendingFiles(prev => prev.filter((_, j) => j !== i))}
                                    className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-slate-700 text-white flex items-center justify-center"><X size={10} weight="bold" /></button>
                            </div>
                        ))}
                    </div>
                )}
                {/* 不設 accept：iPhone 照 accept 過濾，認不得的類型（.md 這種）會變灰點不下去；收進來再分（classifySoreFile） */}
                <input ref={imageInputRef} type="file" multiple className="hidden" aria-label="選圖片或檔案給 Sore"
                    onChange={e => { void addAttachments(e.target.files); e.target.value = ''; }} />
                <div className="flex items-end gap-2">
                    <button type="button" onClick={() => imageInputRef.current?.click()} disabled={running || (pendingImages.length >= MAX_IMAGES && pendingFiles.length >= SORE_MAX_FILES)} aria-label="附圖或檔案"
                        className="shrink-0 h-9 w-9 rounded-full hover:bg-black/5 flex items-center justify-center disabled:opacity-40"><Paperclip size={20} className="text-slate-500" /></button>
                    {/* 跟著內容長高（到約七行），右上角 ⤢ 開全螢幕寫長的；手機上 Enter 是換行、按送出鈕才送，有實體鍵盤的 Enter 送出 */}
                    <ExpandableTextarea inlineRef={textareaRef} value={input} onChange={setInput} title="問 Sore" rows={1}
                        wrapperClassName="flex-1 min-w-0"
                        placeholder={api ? '問點什麼…' : '先設好 API 才能問我'}
                        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !enterMakesNewline()) { e.preventDefault(); void send(input, pendingImages, pendingFiles); } }}
                        className="block w-full resize-none overflow-y-auto rounded-2xl bg-slate-100 pl-3.5 py-2 text-[14px] leading-relaxed outline-none focus:ring-2 focus:ring-amber-200" />
                    {running ? (
                        <button type="button" onClick={stop} aria-label="停下來" className="shrink-0 h-9 w-9 rounded-full bg-slate-200 flex items-center justify-center"><Stop size={16} weight="fill" className="text-slate-600" /></button>
                    ) : (
                        <button type="button" onClick={() => void send(input, pendingImages, pendingFiles)} disabled={!input.trim() && !pendingImages.length && !pendingFiles.length} aria-label="送出" className="shrink-0 h-9 w-9 rounded-full bg-amber-400 flex items-center justify-center disabled:opacity-40"><PaperPlaneRight size={16} weight="fill" className="text-white" /></button>
                    )}
                </div>
            </div>

            {preview && (() => {
                const doc = buildProposalPreview(preview.proposal, cssDataRef.current, preview.which);
                const hasBefore = !!preview.proposal.before.trim() || preview.proposal.location.startsWith('chat_chrome_');
                return (
                    <div className="absolute inset-0 z-40 bg-slate-900/95 backdrop-blur flex flex-col" style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom, 0px)' }} data-sore-preview>
                        <div className="flex items-center justify-between px-4 py-3 text-white">
                            <div className="min-w-0">
                                <div className="text-[13px] font-bold truncate">{preview.proposal.targetLabel}</div>
                                <div className="text-[10px] opacity-70">示範畫面，不是你真的聊天；網址圖片在這裡看不到</div>
                            </div>
                            <button type="button" onClick={() => setPreview(null)} aria-label="關閉預覽" className="p-1.5 rounded-full hover:bg-white/10"><X size={20} /></button>
                        </div>
                        {hasBefore && !!preview.proposal.css && (
                            <div className="flex justify-center gap-2 pb-2">
                                {(['after', 'before'] as const).map(which => (
                                    <button key={which} type="button" onClick={() => setPreview({ ...preview, which })}
                                        className={`rounded-full px-3 py-1 text-[12px] font-bold ${preview.which === which ? 'bg-white text-slate-800' : 'bg-white/15 text-white'}`}>
                                        {which === 'after' ? '改了之後' : '原本的'}
                                    </button>
                                ))}
                            </div>
                        )}
                        <div className="flex-1 min-h-0 px-4 pb-4">
                            {doc ? <iframe title="提案預覽" sandbox="" srcDoc={doc} className="h-full w-full rounded-[24px] border-0 bg-white" /> : null}
                        </div>
                    </div>
                );
            })()}

            {decorationPreview && (() => {
                const sim = decorationPreviewSim(decorationPreview.proposal, decorationData(), decorationPreview.which);
                return (
                    <div className="absolute inset-0 z-40 bg-slate-900/95 backdrop-blur flex flex-col" style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom, 0px)' }} data-sore-decoration-preview>
                        <div className="flex items-center gap-2 px-4 py-3 text-white">
                            <div className="min-w-0 flex-1 text-[13px] font-bold truncate">{decorationPreview.proposal.targetLabel}</div>
                            <div className="flex rounded-full bg-white/10 p-0.5 text-[12px]">
                                {(['after', 'before'] as const).map(w => (
                                    <button key={w} type="button" onClick={() => setDecorationPreview({ ...decorationPreview, which: w })}
                                        className={`rounded-full px-3 py-1 ${decorationPreview.which === w ? 'bg-white text-slate-800 font-bold' : 'text-white/70'}`}>{w === 'after' ? '套用後' : '原本的'}</button>
                                ))}
                            </div>
                            <button type="button" onClick={() => setDecorationPreview(null)} aria-label="關閉預覽" className="p-1.5 rounded-full hover:bg-white/10"><X size={20} /></button>
                        </div>
                        <div className="flex-1 min-h-0 px-3 pb-3">
                            {sim ? <DecorationPreview simTheme={sim.simTheme} simChar={sim.simChar} customThemes={customThemes} userAvatar={userProfile?.avatar} className="h-full rounded-2xl" />
                                : <div className="text-center text-white/60 text-[13px] pt-10">這份已經不在了，看不到原本的樣子</div>}
                        </div>
                    </div>
                );
            })()}

            {widgetPreview && (
                <div className="absolute inset-0 z-40 bg-slate-900/95 backdrop-blur flex flex-col" style={{ paddingTop: 'var(--safe-top)', paddingBottom: 'var(--safe-bottom, 0px)' }} data-sore-widget-preview>
                    <div className="flex items-center justify-between px-4 py-3 text-white">
                        <div className="min-w-0">
                            <div className="text-[13px] font-bold truncate">{widgetPreview.name}</div>
                            <div className="text-[10px] opacity-70">{widgetPreview.w}×{widgetPreview.h} 格 · 欄位用預設值；圖片要放上桌面後自己加</div>
                        </div>
                        <button type="button" onClick={() => setWidgetPreview(null)} aria-label="關閉預覽" className="p-1.5 rounded-full hover:bg-white/10"><X size={20} /></button>
                    </div>
                    <div className="flex-1 min-h-0 flex items-center justify-center p-4" style={{ background: 'radial-gradient(circle at 30% 20%, #6b7fd7 0%, #3b2a63 55%, #1b1530 100%)' }}>
                        <iframe title="小組件預覽" sandbox="allow-scripts"
                            srcDoc={buildWidgetSrcDoc({ template: widgetPreview, imageUrls: {}, userName: userProfileBase.name, size: { w: widgetPreview.w, h: widgetPreview.h }, contentColor: theme.contentColor })}
                            className="border-0 bg-transparent" style={{ width: Math.round(widgetPreview.w * 84), height: Math.round(widgetPreview.h * 92) }} />
                    </div>
                </div>
            )}

            {panel !== 'none' && (
                <div className="absolute inset-0 z-30 bg-black/30 flex flex-col justify-end" onClick={() => setPanel('none')}>
                    <div className="bg-white rounded-t-3xl max-h-[75%] flex flex-col" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 1rem)' }} onClick={e => e.stopPropagation()}>
                        <div className="flex items-center justify-between px-5 pt-4 pb-2">
                            <div className="text-[15px] font-bold">{panel === 'sessions' ? '對話' : 'Sore 設定'}</div>
                            <button type="button" onClick={() => setPanel('none')} aria-label="關閉" className="p-1.5 rounded-full hover:bg-black/5"><X size={18} className="text-slate-500" /></button>
                        </div>
                        {panel === 'sessions' ? (
                            <div className="overflow-y-auto px-3 pb-2 space-y-1" data-sore-sessions>
                                <button type="button" onClick={startNew} className="w-full flex items-center gap-2 rounded-xl px-3 py-2.5 text-[13px] font-bold text-amber-700 hover:bg-amber-50"><Plus size={16} weight="bold" /> 新對話</button>
                                {sessions.length === 0 && <div className="px-3 py-6 text-center text-[12px] text-slate-400">還沒聊過</div>}
                                {sessions.map(s => (
                                    <div key={s.id} className={`flex items-center gap-2 rounded-xl px-3 py-2.5 ${current?.id === s.id ? 'bg-amber-50' : 'hover:bg-slate-50'}`}>
                                        <button type="button" className="flex-1 min-w-0 text-left" onClick={() => { if (running) stop(); setCurrent(s); setError(''); setPanel('none'); }}>
                                            <div className="text-[13px] font-medium truncate">{s.title}</div>
                                            <div className="text-[10px] text-slate-400">{formatTime(s.updatedAt)}</div>
                                        </button>
                                        <button type="button" onClick={() => void removeSession(s.id)} aria-label={`刪除對話 ${s.title}`} className="p-1.5 rounded-full hover:bg-black/5"><Trash size={16} className="text-slate-400" /></button>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className="overflow-y-auto px-5 pb-2 space-y-3" data-sore-settings>
                                <label className="block space-y-1.5">
                                    <span className="text-[12px] font-bold text-slate-600">Sore 用哪組 API</span>
                                    <select aria-label="Sore 用哪組 API" value={prefs.apiSource} onChange={e => chooseSource(e.target.value as SoreApiSource)}
                                        className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-[13px]">
                                        <option value="auto">自動（副 API 優先，沒設用全域）</option>
                                        <option value="global">全域 API</option>
                                        {apiPresets.map(p => <option key={p.id} value={`preset:${p.id}`}>API 庫 · {p.name}</option>)}
                                    </select>
                                </label>
                                <p className="text-[11px] leading-relaxed text-slate-400">
                                    現在用的是：{api ? `${api.label}（${api.model}）` : '沒有能用的'}。選的那組沒填好會自動往下退。答疑不需要太強的模型，便宜快的就夠。
                                </p>
                                <p className="text-[11px] leading-relaxed text-slate-400" data-sore-vision-note>
                                    {apiConfig.visionApi?.enabled
                                        ? `看圖：識圖 API 開著（${apiConfig.visionApi.model || '模型沒填'}），你傳的圖會先轉成文字再給 Sore，所以上面這組不用能看圖。`
                                        : '看圖：圖會直接交給上面這組模型，它要能看圖才行。看不了的話換一組，或到「設置 → API 配置 → 識圖」接一組識圖模型。'}
                                </p>
                                <p className="text-[11px] leading-relaxed text-slate-400">Sore 看得到設定有沒有填、模型名，看不到 API Key；會改你東西的功能都要你按「套用」才會寫進去。</p>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

export default AssistantApp;
