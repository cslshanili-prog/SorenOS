
import { consumeEventScene } from '../components/bond/eventCardRun';
import { chatLanguageForCloud, resolveChatLanguage } from '../utils/chatLanguage';
import { postTranslateRecentReplies } from '../utils/chatTranslateRun';
import { isOnlinePaused } from '../utils/dateOffline';
import { lineArgOf, lineMsgFields, lineOf, lineScheduleId } from '../utils/chatLine';
import { cloudCharId } from '../utils/amsgCloudLine';
import type { EmotionTime } from '../utils/emotionDecay';
import { buildEmotionEvalPrompt } from '../utils/emotionEvalPrompt';
import { useState, useRef, useEffect, useSyncExternalStore, MutableRefObject } from 'react';
import { CharacterProfile, UserProfile, Message, Emoji, EmojiCategory, GroupProfile, RealtimeConfig, ChatLanguageConfig, CharacterBuff, Amsg2ExpiredNoticeRecord } from '../types';
import { DB } from '../utils/db';
import { ChatPrompts } from '../utils/chatPrompts';
import { safeFetchJson, safeResponseJson } from '../utils/safeApi';
import { KeepAlive } from '../utils/keepAlive';
import { ProactiveChat } from '../utils/proactiveChat';
import { ContextBuilder } from '../utils/context';
import { ChatParser } from '../utils/chatParser';
import { makeTransferLedgerCallbacks } from '../utils/realBalanceLedger';
// 思考鏈 / HTML / MCD / memoryPalace 注入已下沉到 chatRequestPayload；這裡不再直接調用
import { useMusic, loadMusicHooks } from '../context/MusicContext';
import { processNewMessagesWithAutoArchive } from '../utils/memoryPalace/autoArchive';
import { incrementDigestRound, runCognitiveDigestion, detectPersonalityStyle } from '../utils/memoryPalace';
// evolveFlowNarrative 保留為低頻深刷新備用，日常意識流由副 API 的情緒評估同輪產出（innerState 字段）
// import { evolveFlowNarrative } from '../utils/scheduleGenerator';
import { isScheduleFeatureOn } from '../utils/scheduleGenerator';
import { resolveCharacterChatApi, resolveCharacterMeterApi } from '../utils/characterApi';
import { applyForcedReadNoReply } from '../utils/readNoReplyRuntime';
import { cancelDelayedReplyEverywhere } from '../utils/delayedReplyCloud';
import { tickCustomMeterTurnsForChar } from '../utils/customMeterGenerator';
import type { DigestResult } from '../utils/memoryPalace';
// 麥當勞: useChatAI 現在只讀 McdMiniApp 當前快照注入 system prompt + 給 LLM 一個
// UI 鉤子工具 propose_cart_items。MCP 實際調用都在 McdMiniApp 組件內做, useChatAI
// 不再 import callMcdTool / normalizeMcdToolName / isMcdConfigured / 舊 prompt。
import { MCD_PROPOSE_TOOL, autoFixProposalCodesByName } from '../utils/mcdToolBridge';
// 瑞幸: 與麥當勞同構, 只讀 LuckinMiniApp 快照注入 + propose_cart_items UI 鉤子工具
import { LUCKIN_PROPOSE_TOOL, autoFixProposalCodesByName as autoFixLuckinProposalCodesByName, fetchOpenAIToolsForLuckin, inferCardKind as inferLuckinCardKind } from '../utils/luckinToolBridge';
import { callLuckinTool } from '../utils/luckinMcpClient';
import { callMcpTool, getMcpUseNativeTools, hasWorkerUnreachableMcpServer } from '../utils/mcpClient';
import { buildMcpOpenAITools, buildMcpRejectedToolsFallbackBody, buildMcpTextFallbackBody, extractTextFakedMcpCalls, formatMcpToolResult, MCP_CHAT_MAX_STALLED_ROUNDS, MCP_CHAT_MAX_TOOL_LOOPS, sanitizeMcpLeadInText, shouldRetryMcpWithoutTools, stripTextFakedMcpCalls, type FakedMcpCall } from '../utils/mcpToolBridge';
import { buildToolResultMessage, normalizeToolCallsForCompat } from '../utils/toolCallCompat';
import { toolCallFingerprint } from '../utils/agenticToolFeedback';
import { buildChatRequestPayload } from '../utils/chatRequestPayload';
import { acquireChatReply, isChatReplyActive, subscribeChatReplies } from '../utils/chatReplyLock';
import { withChatContinuation } from '../utils/chatContinuation';
import { aroundPrefill, appendBeforePrefill, dropEchoedPrefill, previewWithPrefill } from '../utils/presetPrefill';
import { splitThinkTags } from '../utils/thinkTags';
import { assertChatHasDialogue } from '../utils/chatRequestGuard';
import { applyAssistantPostProcessing, type XhsCaches } from '../utils/applyAssistantPostProcessing';
import {
    computeStreamPreviewBubbles,
    extractStreamingEmbeddedThinking,
    findNewStreamPreviewHandoverIds,
} from '../utils/streamPreview';
import { ActiveMsgStore } from '../utils/activeMsgStore';
import { markAmsgStateDirty, startAmsgChatPresence, stopAmsgChatPresence } from '../utils/amsgStateSync';
import { getLastRealUserMessageAt } from '../utils/amsg2ExpireGuard';
import { getPendingTasks, hasActiveAiTask, isAmsg2EnabledForChar } from '../utils/amsg2Tasks';
import { buildAmsg2NoticesText, buildAmsg2TaskContextText, collectAmsg2TaskContext, insertAmsg2TaskContextBlock } from '../utils/amsg2TaskContext';
import { charScheduleClock, charScheduleTz } from '../utils/amsgScheduleClock';
import { announceInstantChatRoute, getInstantChatPending, resolveInstantChatReadiness, sendInstantChatTurn, stageInstantChatExpiredNotices } from '../utils/amsgInstantChat';
// worker 模塊的常量葉子（零運行時依賴，前端引它不帶進 worker 環境）：
// 雲端 fire 的總時長上限，安全網超時從它推導，worker 調預算時前端自動跟上。
import { INSTANT_TOTAL_TIMEOUT_MS } from '../worker/amsg/src/instantChat';
import { appendInstantTraceEntry } from '../utils/instantTraceLog';
import { AMSG2_TOOL_NAMES, buildAmsg2Tools, createAmsg2ToolSession, executeAmsg2Tool, isAmsg2GlobalReady } from '../utils/amsg2ToolBridge';
import { buildLimitsBrief, resolveAmsgLimits } from '../utils/amsgLimits';
import { shouldSendThinkingParams } from '../utils/thinkingGate';
import { buildClaudeProxyCompatibilityBody, shouldRetryClaudeProxyCompatibility } from '../utils/claudeProxyCompat';
import { routeMiniAppToolCall } from '../utils/miniAppToolRoute';
import { applyEmotionEvalRaw, extractAssistantText } from '../utils/emotionApply';
import { affinityEvalSectionFor, runAffinityOnlyEval } from '../utils/affinity/evalRun';
import { announceChatGen, CHAT_GEN_EVENTS } from '../utils/chatGenEvents';
import {
    advanceSARModuleAfterReply,
    createSARModuleEventMeta,
    createSARModuleSurfaceMeta,
    getSARModuleRuntimePlan,
    parseSARModuleReply,
} from '../utils/vrWorld/sarModuleRuntime';
import { parseSARUserSurfaces, selectSARUserSurfaceTargets } from '../utils/vrWorld/sarUserSurface';
import { shouldRequestAmbient, buildAmbientEvalSection } from '../utils/roomAmbient';
import { isEmotionEvalSkipped } from '../utils/devDebug';
import {
    computeContextRangeSnapshot,
    getMemoryPalaceHighWaterMarkForContext,
    loadCharacterContextRange,
} from '../utils/chatContextRange';

// ─── 雲端情緒評估的安全網定時器（模塊級，按角色）───
// 為什麼不放 hook 裡：結論（emotionDone）是全局事件，用戶切了角色、離開聊天頁之後
// 照樣會到，而 hook 裡的監聽是跟著當前掛載角色走的——單個 ref 存定時器的話，切走再回來
// 結論到了也沒人清，安全網到點就彈「worker 可能是舊版，請重新部署」的假告警；給 B 佈防
// 還會靜默吞掉 A 的真告警。按 charId 記、模塊級監聽清，兩個都治。
const cloudEmotionTimers = new Map<string, ReturnType<typeof setTimeout>>();
const clearCloudEmotionTimer = (charId: unknown): void => {
    if (typeof charId !== 'string') return;
    const timer = cloudEmotionTimers.get(charId);
    if (timer != null) {
        clearTimeout(timer);
        cloudEmotionTimers.delete(charId);
    }
};
if (typeof window !== 'undefined') {
    // emotionDone 是「這一輪評估有結論了」（成敗都發）：flush 落結果、收尾判失敗兩條路
    // 都會廣播。不論哪個角色、Chat 掛沒掛載，結論一到就撤掉對應的安全網。
    window.addEventListener(CHAT_GEN_EVENTS.emotionDone, (e) => {
        clearCloudEmotionTimer((e as CustomEvent).detail?.charId);
    });
}

// ─── 情緒評估（副API，fire & forget）───


export async function evaluateEmotionBackground(
    charData: CharacterProfile,
    userProfile: UserProfile,
    mainSystemPrompt: string,
    apiMessages: Array<{ role: string; content: any }>,
    api: { baseUrl: string; apiKey: string; model: string; stream?: boolean },
    /**
     * 見面「線下情緒獨立」用（utils/dateEmotion.ts）：結果不落到角色身上、改由 applyRaw 落；
     * ambient=false 不要小屋動態（那會落進私聊）；appName 是 API 調用記錄裡的名字
     */
    options: {
        applyRaw?: (raw: string) => Promise<string | null>; ambient?: boolean; appName?: string;
        /** 見面照那場的時鐘算情緒褪了多少（utils/emotionDecay.ts）；沒給照私聊這條線的時鐘 */
        emotionTime?: EmotionTime;
    } = {},
): Promise<string | null> {
    // 全局橫幅「xx 正在感受…」（ChatBroadcast）。這裡是所有本地評估路徑的匯聚點
    // （主鏈路 fire & forget / OSContext 主動消息），在函數級
    // start/finally 派發一次即可全覆蓋；即時對話的 worker 評估另行點燈。
    announceChatGen(CHAT_GEN_EVENTS.emotionStart, { charId: charData.id, charName: charData.name });
    try {
        const ambientSection = (options.ambient !== false && shouldRequestAmbient(charData.id) ? buildAmbientEvalSection(charData) : '')
            // 好感度（plans/affinity.md 第 4 節）：開著、建檔好了才加；見面那條（applyRaw）也帶，由 applyRaw 自己落（utils/dateEmotion.ts）
            + affinityEvalSectionFor(charData, userProfile.name);
        const prompt = buildEmotionEvalPrompt(charData, userProfile, mainSystemPrompt, apiMessages, true, ambientSection, options.emotionTime);

        const baseUrl = api.baseUrl.replace(/\/+$/, '');
        const headers = {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${api.apiKey || 'sk-none'}`
        };

        const evalBody = {
            model: api.model,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.85,
            // 顯式給足輸出額度: 部分代理不傳 max_tokens 時默認很小 (1k~2k), eval 的
            // injection+innerState 很長, 會被截斷成半截 JSON → buff 靜默丟失.
            max_tokens: 8000,
        };
        const evalMeta = { appName: options.appName || '消息', charId: charData.id, charName: charData.name, purpose: '情緒評估' };
        let data: any;
        try {
            data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                method: 'POST',
                headers,
                body: JSON.stringify({
                    ...evalBody,
                    // 跟隨全局流式開關（響應由 safeFetchJson 透明拼裝，下游 JSON 解析不變）。
                    // 好處: ①評估動輒生成 4~5k token、跑 30~46s，非流式最容易撞網關超時；
                    // ②中轉若按流式/非流式分渠道池，評估與主聊天落同一池，行為可對比。
                    stream: !!api.stream,
                    ...(api.stream ? { stream_options: { include_usage: true } } : {}),
                })
            }, 2, 0, evalMeta);
        } catch (e: any) {
            if (!api.stream) throw e;
            // 流式自愈: 個別中轉/模型對 stream / stream_options 直接 4xx。主聊天的透明流式
            // 升級層有「用升級前原 body 重發」的回退 (OSContext), 但評估請求自帶 stream:true
            // 不經過升級層, 沒有這層兜底 —— 這裡補上同等待遇: 非流式重發一次, 行為退回
            // 「評估跟隨流式開關」(32c7be7) 之前。評估失敗過去被靜默吞掉, 用戶只看到
            // 情緒徽章閃一下就滅、情緒永不更新 (真實反饋), 這類形狀問題必須能自愈。
            console.warn('🎭 [Emotion] streamed eval failed, retrying non-stream:', e?.message);
            data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                method: 'POST',
                headers,
                body: JSON.stringify({ ...evalBody, stream: false })
            }, 1, 0, evalMeta);
        }

        // 排查販子降級路由用：把評估實際落到的後端和 token 計數打出來，
        // 和主聊天的 🔢 [Token Usage] 一對比就能看出哪個請求被擠進了備用渠道。
        console.log(`🎭 [Emotion] backend=${data?.model || '?'} | prompt=${data?.usage?.prompt_tokens ?? '?'} completion=${data?.usage?.completion_tokens ?? '?'}`);

        // content 可能是分塊數組 / 空 content + reasoning_content (個別 Claude 兼容代理), 統一走兜底提取
        const raw = extractAssistantText(data.choices?.[0]?.message);
        if (!raw) {
            console.warn('🎭 [Emotion] Empty eval response:', JSON.stringify({
                finish_reason: data.choices?.[0]?.finish_reason,
                has_message: !!data.choices?.[0]?.message,
            }));
            announceChatGen(CHAT_GEN_EVENTS.emotionFailed, {
                charId: charData.id, charName: charData.name,
                reason: `評估模型沒有輸出內容 (finish_reason: ${data.choices?.[0]?.finish_reason ?? '?'})`,
            });
            return null;
        }
        return await (options.applyRaw ? options.applyRaw(raw) : applyEmotionEvalRaw(raw, charData));
    } catch (e: any) {
        console.warn('🎭 [Emotion] Evaluation failed:', e.message);
        announceChatGen(CHAT_GEN_EVENTS.emotionFailed, {
            charId: charData.id, charName: charData.name,
            reason: e?.message || '請求失敗',
        });
        return null;
    } finally {
        announceChatGen(CHAT_GEN_EVENTS.emotionEnd, { charId: charData.id, charName: charData.name });
    }
}

interface UseChatAIProps {
    char: CharacterProfile | undefined;
    userProfile: UserProfile;
    apiConfig: any;
    groups: GroupProfile[];
    emojis: Emoji[];
    categories: EmojiCategory[];
    addToast: (msg: string, type: 'info'|'success'|'error') => void;
    /** 長報錯走彈窗 (toast 一行裝不下), 手機用戶能看清並複製反饋 */
    showError?: (title: string, details: string) => void;
    setMessages: (msgs: Message[]) => void; // Callback to update UI messages
    /** 正式消息接替流式預覽前同步登記 id，避免真實氣泡重新播放入場動畫。 */
    onStreamPreviewHandover?: (charId: string, messageIds: number[]) => void;
    realtimeConfig: RealtimeConfig; // 實時配置（amsg2 工具排程要用，兩個調用點都必傳）
    /** 聊天語言（角色卡的 chatLanguage）。 */
    chatLanguage?: ChatLanguageConfig;
    memoryPalaceConfig?: { embedding: { baseUrl: string; apiKey: string; model: string; dimensions: number }; lightLLM: { baseUrl: string; apiKey: string; model: string } };
    /** 從 OSContext 傳入，用於 palace 自動歸檔寫 char.memories + hideBeforeMessageId */
    updateCharacter: (id: string, partial: Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>)) => void;
    updateUserProfile: (updates: Partial<UserProfile> | ((prev: UserProfile) => Partial<UserProfile>)) => void;
    /** 麥當勞小程序當前快照 (cart/menu/nutrition); open=true 時把這段實時狀態追加到 system prompt 末尾, 讓 char 協同選餐 */
    mcdMiniAppRef?: MutableRefObject<import('../utils/mcdToolBridge').McdMiniAppSnapshot | undefined>;
    /** 瑞幸小程序當前快照 (cart/menu); 與麥當勞同構 */
    luckinMiniAppRef?: MutableRefObject<import('../utils/luckinToolBridge').LuckinMiniAppSnapshot | undefined>;
    /** 瑞幸聊天點單模式 (點"瑞一杯"激活): 角色直接調真實 8 工具 + 注入定位/提示詞 */
    luckinChatRef?: MutableRefObject<import('../utils/luckinToolBridge').LuckinChatState | undefined>;
}

export const useChatAI = ({
    char,
    userProfile,
    apiConfig,
    groups,
    emojis,
    categories,
    addToast,
    showError,
    setMessages,
    onStreamPreviewHandover,
    realtimeConfig,  // 新增
    chatLanguage,
    memoryPalaceConfig,
    updateCharacter,
    updateUserProfile,
    mcdMiniAppRef,
    luckinMiniAppRef,
    luckinChatRef,
}: UseChatAIProps) => {
    
    // 音樂上下文 — 用於聊天時注入"user 正在聽什麼 + 當前歌詞窗口"
    const music = useMusic();

    const [localTyping, setLocalTyping] = useState(false);
    const characterTyping = useSyncExternalStore(subscribeChatReplies, () => isChatReplyActive(char?.id), () => false);
    // 同一掛載實例仍串行使用流式預覽狀態；跨頁面重進則讀取角色的後台佔位。
    const isTyping = localTyping || characterTyping;
    // 流式預覽氣泡：stream 開啟時，已完成行與安全尾句隨增量以臨時氣泡上屏。
    // 流結束後由 applyAssistantPostProcessing 正常落庫，整輪完成才清預覽 —— 只影響展示，不改持久化。
    const [streamingBubbles, setStreamingBubbles] = useState<string[]>([]);
    const [streamingThinking, setStreamingThinking] = useState('');
    // 預覽仍在場時，這些已落庫消息暫不上屏；每輪單獨記錄，避免隱藏以前的回覆。
    const [streamingHandoverIds, setStreamingHandoverIds] = useState<number[]>([]);
    const [recallStatus, setRecallStatus] = useState<string>('');
    const [searchStatus, setSearchStatus] = useState<string>('');
    const [diaryStatus, setDiaryStatus] = useState<string>('');
    const [xhsStatus, setXhsStatus] = useState<string>('');
    const [emotionStatus, setEmotionStatus] = useState<string>('');
    const [memoryPalaceStatus, setMemoryPalaceStatus] = useState<string>('');
    const [memoryPalaceResult, setMemoryPalaceResult] = useState<import('../utils/memoryPalace/pipeline').PipelineResult | null>(null);
    const memoryPalaceStatusRef = useRef(memoryPalaceStatus);
    memoryPalaceStatusRef.current = memoryPalaceStatus;

    // triggerAI 的 finally 在 AI 流式回覆完後才跑記憶宮殿後台任務。
    // 閉包裡捕獲的 char 是 hook 調用時那一份，如果用戶在流式中途把宮殿關了，
    // 這裡讀 char.memoryPalaceEnabled 仍然是 true，導致關掉後還會再觸發一次
    // LLM 提取（+ 50 輪認知消化）。用 ref 在 finally 裡讀最新狀態。
    const charRef = useRef(char);
    charRef.current = char;

    // beforeunload 保護：記憶宮殿後台處理中時，阻止用戶意外關閉頁面
    useEffect(() => {
        const handler = (e: BeforeUnloadEvent) => {
            if (memoryPalaceStatusRef.current) {
                e.preventDefault();
            }
        };
        window.addEventListener('beforeunload', handler);
        return () => window.removeEventListener('beforeunload', handler);
    }, []);

    const [lastDigestResult, setLastDigestResult] = useState<DigestResult | null>(null);
    const [lastTokenUsage, setLastTokenUsage] = useState<number | null>(null);
    const [tokenBreakdown, setTokenBreakdown] = useState<{ prompt: number; completion: number; total: number; msgCount: number; pass: string } | null>(null);
    const [lastSystemPrompt, setLastSystemPrompt] = useState<string>('');

    // 意識流：由副 API 的情緒評估同輪產出（innerState 字段）
    // 下一輪 system prompt 會把它作為角色的內心狀態注入
    const [evolvedNarrative, setEvolvedNarrative] = useState<string>('');

    // 雲端情緒評估安全網到點時判斷「用戶現在看的還是不是佈防那個角色」用（防止過期
    // 定時器把當前角色的徽章錯熄）。定時器本體在模塊級 cloudEmotionTimers（按角色記）。
    const currentCharIdRef = useRef<string | null>(null);
    currentCharIdRef.current = char?.id ?? null;

    // 切換角色時重置
    useEffect(() => {
        setEvolvedNarrative('');
    }, [char?.id]);

    // ─── 雲端情緒評估的回程 ───────────────────────────────────────────────────
    //
    // 即時對話的情緒評估在 worker 跑 (副 API)，結果隨回覆回來後 activeMsgRuntime 落 buff 並廣播
    // innerState。這裡只把 innerState 喂回 evolvedNarrative (下一輪 system prompt 用)，再熄滅徽章。
    useEffect(() => {
        if (!char?.id) return;
        const charIdAtMount = char.id;

        const innerStateHandler = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.charId !== charIdAtMount) return;
            if (typeof detail?.innerState === 'string' && detail.innerState.trim()) {
                setEvolvedNarrative(detail.innerState.trim());
            }
        };
        window.addEventListener('emotion-innerstate-updated', innerStateHandler);

        // 上雲的評估有結論了（worker 推回後由 activeMsgRuntime / 收尾判定派發）→ 熄滅 "情緒更新中".
        const emotionDoneHandler = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail?.charId !== charIdAtMount) return;
            // 安全網定時器由模塊級監聽按 charId 清（切走了也清得到），這裡只管當前頁的徽章。
            setEmotionStatus('');
        };
        window.addEventListener(CHAT_GEN_EVENTS.emotionDone, emotionDoneHandler);

        return () => {
            window.removeEventListener('emotion-innerstate-updated', innerStateHandler);
            window.removeEventListener(CHAT_GEN_EVENTS.emotionDone, emotionDoneHandler);
        };
    }, [char?.id]);

    // 跨消息持久化的 noteId→xsecToken 緩存，避免 lastXhsNotes 局部變量每次 triggerAI 都重置
    const xsecTokenCacheRef = useRef<Map<string, string>>(new Map());
    // noteId→title 緩存，用於 detail 失敗時重新搜索拿新 token
    const noteTitleCacheRef = useRef<Map<string, string>>(new Map());
    // commentId→userId 緩存，reply_comment 需要 user_id 幫助 MCP 服務端定位評論
    const commentUserIdCacheRef = useRef<Map<string, string>>(new Map());
    // commentId→authorName 緩存，reply 降級為頂級評論時用 @authorName 讓回覆有上下文
    const commentAuthorNameCacheRef = useRef<Map<string, string>>(new Map());
    // commentId→parentCommentId 緩存，供 reply_comment 傳遞 parent_comment_id（xiaohongshu-mcp PR#440+）
    const commentParentIdCacheRef = useRef<Map<string, string>>(new Map());

    const updateTokenUsage = (data: any, msgCount: number, pass: string) => {
        if (data.usage?.total_tokens) {
            setLastTokenUsage(data.usage.total_tokens);
            const breakdown = {
                prompt: data.usage.prompt_tokens || 0,
                completion: data.usage.completion_tokens || 0,
                total: data.usage.total_tokens,
                msgCount,
                pass
            };
            setTokenBreakdown(breakdown);
            console.log(`🔢 [Token Usage] pass=${pass} | prompt=${breakdown.prompt} completion=${breakdown.completion} total=${breakdown.total} | msgs_in_context=${msgCount}`);
        }
    };

    const triggerAI = async (
        currentMsgs: Message[],
        overrideApiConfig?: { baseUrl: string; apiKey: string; model: string },
        opts?: { skipEmotionInjection?: boolean; nudge?: boolean },
    ) => {
        if (isTyping || !char) return;
        // 私聊拉黑中（見 utils/chatBlock.ts）：不管誰拉黑誰，這一輪都不生成
        if (char.chatBlock) {
            addToast(char.chatBlock.by === 'char'
                ? `${char.chatNickname?.trim() || char.name} 已把你拉黑，訊息被拒收了`
                : `你已把 ${char.chatNickname?.trim() || char.name} 拉黑，解除後才能聊天`, 'info');
            return;
        }
        // 這一輪就是在回覆了：排著的延遲自動回覆（如果有，連同交給雲端的那條）作廢，免得到點又多回一次
        cancelDelayedReplyEverywhere(lineScheduleId(lineOf(char)));
        // 聊天設定 ·「已讀不回」：命中不回訊時段、或日程忙碌／睡覺（且沒交給角色決定）時，
        // 這一輪不發主回覆請求，只落自動回覆＋旁白（見 utils/readNoReplyRuntime.ts）。
        // 放在 API 檢查之前：強制不回本來就用不到主回覆的 API。
        // 閃電「讓 TA 主動說一句」（opts.nudge）是角色自己開口，沒有要回的訊息，已讀不回不適用。
        if (char.readNoReply?.enabled && !opts?.nudge) {
            const outcome = await applyForcedReadNoReply(char, resolveCharacterMeterApi(char, apiConfig), currentMsgs)
                .catch((e) => { console.warn('[已讀不回] 判斷失敗，照常回覆', e); return null; });
            if (outcome) {
                setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200));
                if (outcome === 'repeat') addToast(`${char.chatNickname?.trim() || char.name} 還沒空，訊息已讀`, 'info');
                return;
            }
        }

        // 顯式傳入的 override > 角色專屬 API（聊天設置裡的「對話模型」）> 全局 apiConfig。
        const effectiveApi = overrideApiConfig || resolveCharacterChatApi(char, apiConfig);
        if (!effectiveApi.baseUrl) { alert("請先在設置中配置 API URL"); return; }

        // 重 roll（回溯重生）時不帶入上一輪的情緒餘波：清掉 buff 注入（buffInjection/activeBuffs）和
        // 意識流（innerState/evolvedNarrative），讓主回覆與情緒評估兩邊都從乾淨狀態獨立重新生成——
        // 否則上一次生成留下的情緒 buff 與內心獨白會被原樣再注入，兩次 roll 受同一情緒底色裹挾，失去獨立性。
        // charForGen 只是本地淺拷貝（清空 buff 字段），不落 DB，不影響角色持久化的情緒狀態——
        // 緊接著重跑的情緒評估會基於新回覆覆寫出新的 buff/innerState。
        const skipEmotionInjection = !!opts?.skipEmotionInjection;
        const charForGen: CharacterProfile = skipEmotionInjection
            ? { ...char, buffInjection: '', activeBuffs: [] }
            : char;
        // 一輪開始時凍結模塊快照：API 飛行期間的 UI 更新不能改變這一輪要不要汙染、
        // 也不能讓成功結算時多扣/少扣。重擲仍使用效果，但成功後不再次扣回合。
        const sarModulePlan = getSARModuleRuntimePlan(charForGen, userProfile);

        // 工具會話累加本輪新任務；finally 打髒時也要讀這一份最新配置。
        const amsg2Session = createAmsg2ToolSession({
            char, userProfile, groups, realtimeConfig, apiConfig, updateCharacter,
        });
        const releaseReply = acquireChatReply(char.id);
        if (!releaseReply) return;
        setLocalTyping(true);
        setStreamingBubbles([]);
        setStreamingThinking('');
        setStreamingHandoverIds([]);
        setRecallStatus('');
        // 全局橫幅「xx 正在回應…」（ChatBroadcast）。Chat 卸載後，生成佔位和這個異步
        // 閉包都會保留並繼續落庫——橫幅靠 window 事件與組件生命週期
        // 解耦，用戶切走 Chat 也能看到生成還活著。finally 裡派發 end（兩條路徑都經過）。
        announceChatGen(CHAT_GEN_EVENTS.replyStart, { charId: char.id, charName: char.name });

        // 本輪裡角色自己新排出來的任務。排程現狀塊每輪現算時靠它把這些點名標出來——不標
        // 的話角色分不清清單上哪條是自己剛排的，回頭又排一條一模一樣的。
        const amsg2CreatedThisTurn = new Set<string>();
        // 這一輪走的是即時對話、並且雲端已經受理：收尾時不要再打髒重傳一次 fire_pack。
        // POST 上去的那份就是權威的（還多帶了 chat 段），再傳一遍是同樣內容白走一趟網絡。
        let instantChatAccepted = false;
        // amsg2 工具在三個工具循環（麥當勞 / 瑞幸 / 通用）裡都可能出現，執行方式完全一樣，
        // 只有各自的 loopMessages 不同。
        const runAmsg2ToolCall = async (tc: any, fname: string, args: any, loopMessages: any[]) => {
            setSearchStatus(`正在執行：${fname}...`);
            const taskUuidsBefore = new Set(
                (amsg2Session.getConfig()?.tasks ?? []).map((t) => t.taskUuid),
            );
            const result = await executeAmsg2Tool(fname, args, amsg2Session);
            // 新增了哪幾條不看工具回話（那是給模型讀的散文），直接比對清單前後差異——
            // schedule 與 renew 都走這裡，補發/替換出來的新任務一併算進去。
            for (const task of amsg2Session.getConfig()?.tasks ?? []) {
                if (!taskUuidsBefore.has(task.taskUuid)) amsg2CreatedThisTurn.add(task.taskUuid);
            }
            // 帶上 name：Gemini 兼容層要求工具結果的 name 非空，缺了會被判 INVALID_ARGUMENT。
            loopMessages.push(buildToolResultMessage(tc, result) as any);
            setSearchStatus('');
        };

        try {
            // 初始化失敗也必須經過 finally 釋放本輪佔位。
            await KeepAlive.start();
            const baseUrl = effectiveApi.baseUrl.replace(/\/+$/, '');
            const headers = { 'Content-Type': 'application/json', 'Authorization': `Bearer ${effectiveApi.apiKey || 'sk-none'}` };

            // ── 分段計時（從用戶發送到 API 發出）──
            const perfSendT0 = performance.now();
            const perfStages: Record<string, number> = {};
            const stageT = async <T>(label: string, p: Promise<T>): Promise<T> => {
                const t0 = performance.now();
                try { return await p; }
                finally { perfStages[label] = Math.round(performance.now() - t0); }
            };

            // 0.9 歷史消息加載：最大範圍與記憶宮殿水位線徹底解耦。
            // adaptive 從 HWM 之後開始；manual 忽略 HWM 讀取最近 N 條完整原文；
            // 用戶斷點只可在最大範圍內繼續收窄，越界後自動失效。
            const contextRange = char.id
                ? await stageT('dbHistory', loadCharacterContextRange(char).catch(e => {
                    console.error('Failed to load context range from DB, using React state:', e);
                    // 即便 DB 讀取失敗，降級路徑也必須繼續遵守水位線/拉桿硬上限，不能把 React
                    // 緩存裡的更早消息意外送回模型。
                    return computeContextRangeSnapshot(
                        currentMsgs,
                        char,
                        getMemoryPalaceHighWaterMarkForContext(char.id),
                    );
                }))
                : null;
            if (contextRange?.userBreakpointExpired && updateCharacter) {
                updateCharacter(char.id, { contextUserStartMessageId: undefined });
            }
            const fullHistory = contextRange?.messages || null;
            const contextMsgs = fullHistory || currentMsgs;
            // 空範圍先報可操作的本地錯誤，避免繼續識圖/召回和發送 system-only 請求。
            // 原始消息可能是無文字圖片或卡片，此處只判角色；正文有效性在格式化後校驗。
            assertChatHasDialogue(contextMsgs.map(message => ({
                role: message.role,
                content: 'pending-format',
            })));
            const limit = Math.max(1, contextMsgs.length);
            if (fullHistory) {
                console.log(`📊 [Context] Loaded ${fullHistory.length} msgs from DB (React state had ${currentMsgs.length}, mode=${contextRange?.mode}, maxStart=${contextRange?.maxRangeStartMessageId ?? 'none'}, effectiveStart=${contextRange?.effectiveStartMessageId ?? 'none'})`);
            }

            // 1. 構造完整 chat 請求載荷（memoryPalace 召回 + system prompt + 雙語 / HTML / 思考鏈 / MCD + 歷史）
            //    — 主動消息和 emotion eval 走的是同一個 helper，保證三家拿到的"材料"完全一致。
            const mcdMiniSnap = mcdMiniAppRef?.current;
            const mcdMiniOpen = !!mcdMiniSnap?.open;
            const mcdInheritMeta = mcdMiniOpen ? { fromMcdMiniApp: true } : undefined;
            const luckinMiniSnap = luckinMiniAppRef?.current;
            const luckinMiniOpen = !!luckinMiniSnap?.open;

            // ─── 即時對話的路由在構建 payload 之前就定下來 ───
            // 走雲端的那份 prompt 不烤前端時效段（時鐘/節日/天氣/熱搜/MCP 說明由 worker
            // fire 時獨家供給），本地那份照舊全量。判定材料和下面的 payload.flags 同源：
            // luckinChatActive / mcdActive / luckinActive 就是由這三個值算出來的
            // （skipPromptBuild 那個 dev 開關下 flags 會整片置 false，那時只有這邊的 ref 是準的）。
            const luckinChatOn = !!luckinChatRef?.current?.active;
            // 本機 / 內網的 MCP 服務器（docs/mcp-client.md 教用戶填的 http://localhost:18061
            // 就是這一類）：上雲那一輪前端不注入 MCP 說明塊，而 worker 從 CF 那頭連不上這類
            // 地址、上雲清單裡壓根沒有它——兩邊都不說，角色這一輪徹底不知道自己有工具。
            // 判據就一句話：這一輪上雲會讓角色掉能力，那就別上雲。留在本地跑，工具照常用。
            // （地址夠得著的服務器不受影響，照常上雲，worker 自己跑後台 MCP。）
            const mcpWorkerUnreachable = hasWorkerUnreachableMcpServer(char.id);
            // 關係線的非主線在雲端是另一個角色 id（utils/amsgCloudLine.ts），照常可以上雲。
            const instantChatVeto: string | null = sarModulePlan.hasActiveEffect || sarModulePlan.hasAfterglow ? 'sar-module'
                : luckinChatOn ? 'luckin-chat'
                : mcdMiniOpen ? 'mcd'
                    : luckinMiniOpen ? 'luckin'
                        : mcpWorkerUnreachable ? 'mcp-worker-unreachable' : null;
            // 帶上 char：角色單獨關了即時對話（reason char-disabled）時 ready 直接為
            // false，和「全局沒開」同一待遇——下面那條 veto trace 的條件夠不到它，
            // 靜默走本地。那是用戶的主動選擇，每條消息刷一遍 warn 就成騷擾了。
            const instantChatReadiness = await resolveInstantChatReadiness(char);
            const instantChatOn = instantChatReadiness.ready;
            const instantChatRoute = instantChatOn && !instantChatVeto;
            // 「即時對話開著、這一輪卻沒上雲」的所有情形都在這一處留痕，都是留在本地跑：
            //   · SAR 模塊效果：效果與解除提示需要本地解析；
            //   · 點單流程否決：瑞幸/麥當勞是客戶端交互式循環（選城市、確認單），雲端接不了
            //     手，這一輪留在本地跑是對的；
            //   · MCP 地址 worker 夠不著：同上，留在本地才有工具（見上面那段）。
            // 幾個原因同時成立時報最前面那個——越靠前越具體，也更可能是用戶真正想問的。
            // 不留痕的話，用戶看到的是「開關亮著、消息照常出來」，查無可查——靜默分流那個坑
            // 就是這麼來的。這裡只報不攔：攔不攔已經由 instantChatRoute 說了算。
            if (instantChatOn && !instantChatRoute) {
                const skipReason = instantChatVeto;
                console.warn(
                    skipReason === 'sar-module'
                        ? '[AmsgInstantChat] SAR 模塊效果與解除提示需要本地解析，這一輪在本地生成'
                        : skipReason === 'mcp-worker-unreachable'
                        ? '[AmsgInstantChat] 這一輪沒上雲（有 MCP 服務器填的是本機/內網地址，worker 夠不著），本地生成，工具照常可用'
                        : `[AmsgInstantChat] 這一輪沒上雲（${skipReason} 點單流程需要客戶端交互），本地生成`,
                );
                appendInstantTraceEntry({
                    ts: new Date().toISOString(),
                    event: 'instant-chat-veto',
                    charId: char.id,
                    reason: skipReason,
                });
            } else if (instantChatReadiness.reason === 'worker-outdated' || instantChatReadiness.reason === 'worker-unreachable') {
                // 用戶把開關開著，是我們判定這一輪上不了雲才讓位給本地生成的
                // （見 resolveInstantChatReadiness 的同名門）。上面那條 trace 的條件
                // （instantChatOn）在這裡天然為假，所以單獨留一條：這一檔比別的更需要
                // 查得到——用戶的主觀意願是「上雲」，實際走的卻是本地，不留痕就又是一次
                // 靜默分流。攔不攔不用這裡管，readiness 已經說了 not ready，
                // 下面照常走本地生成那條路。
                //
                // 兩檔分開記：worker-outdated 是「問到了、那台 Worker 確實跑不動」（該去更新），
                // worker-unreachable 是「這一刻夠不著雲端」（多半是網絡，會自己好）。
                appendInstantTraceEntry({
                    ts: new Date().toISOString(),
                    event: instantChatReadiness.reason === 'worker-outdated'
                        ? 'instant-chat-worker-outdated'
                        : 'instant-chat-worker-unreachable',
                    charId: char.id,
                });
            } else if (instantChatReadiness.reason === 'config-unreadable') {
                // 配置根本沒讀出來（IndexedDB 被別的標籤頁 versionchange 卡住 / iOS 存儲壓力）。
                // 這不是「用戶沒開」：開關很可能開著，只是這一刻問不到。上面那條 trace 的條件
                // （instantChatOn）在這裡天然為假，所以單獨留一條，別讓這種情形在觀察窗裡查無此事。
                // 點單流程否決時例外：配置就算讀出來了這一輪也輪不到即時對話（去向由 veto 決定），
                // 照原路走本就是對的，只留痕不攔。
                const configUnreadableFailsTurn = !instantChatVeto;
                appendInstantTraceEntry({
                    ts: new Date().toISOString(),
                    event: 'instant-chat-config-unreadable',
                    charId: char.id,
                    outcome: configUnreadableFailsTurn ? 'turn-failed' : 'other-route',
                });
                if (configUnreadableFailsTurn) {
                    // 悄悄退回本地直連生成的話：用戶按「發完就自由」的心智隨手鎖屏，本地 fetch
                    // 被系統掐掉，回來時既沒有回覆也沒有報錯，設置頁還寫著「已開啟」。所以和下面
                    // sendInstantChatTurn 沒發出去同一口徑：明確落系統消息 + 彈錯，這一輪不發起
                    // 本地生成，用戶稍後重發即可。**絕不靜默退回本地生成**。收尾交給 finally
                    // （熄 isTyping / 停 KeepAlive），和那條失敗路徑同一段。
                    const reason = '即時對話暫時出了點問題：本地配置這一刻讀不出來（可能是存儲正忙）。這條沒有發出去，稍等幾秒重新發一次就好。';
                    console.warn('[AmsgInstantChat] 全局配置讀不出來，開沒開都不知道：這一輪明確報錯等重發，不悄悄退回本地生成');
                    await DB.saveMessage({ ...lineMsgFields(char), role: 'system', type: 'text', content: `[${reason}]` });
                    setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200));
                    if (showError) showError('即時對話發送失敗', reason);
                    else addToast(reason, 'error');
                    return;
                }
                console.warn('[AmsgInstantChat] 全局配置讀不出來（開沒開都不知道），但這一輪本就不走即時對話，照原路繼續');
            }

            // 這一輪到底走了哪條路，播給輸入框上方那條小提示。**每輪都發**，包括走成了雲端
            // 那一輪（reason=null，提示自己收起來）——只在出問題時發的話，用戶會一直盯著一條
            // 早就過期的提示，猜不出來「現在到底恢復了沒有」。
            announceInstantChatRoute({
                charId: char.id,
                reason: instantChatRoute ? null : (instantChatReadiness.reason ?? null),
            });

            const payload = await stageT('payload', buildChatRequestPayload({
                char: charForGen, userProfile, groups, emojis, categories,
                historyMsgs: contextMsgs,
                recentMsgsHint: currentMsgs,
                contextLimit: limit,
                contextHighWaterMark: contextRange?.hwm,
                realtimeConfig,
                innerState: skipEmotionInjection ? undefined : (evolvedNarrative || undefined),
                userListeningContext: (() => {
                    if (music.current && music.playing && music.lyric.length > 0) {
                        const idx = music.activeLyricIdx;
                        if (idx >= 0) {
                            const from = Math.max(0, idx - 2);
                            const to = Math.min(music.lyric.length, idx + 2 + 1);
                            const window = music.lyric.slice(from, to).map(l => l.text);
                            return {
                                songName: music.current.name,
                                artists: music.current.artists,
                                lyricWindow: window,
                                activeIdx: idx - from,
                            };
                        }
                    }
                    if (music.current && music.playing) {
                        return {
                            songName: music.current.name,
                            artists: music.current.artists,
                            lyricWindow: [],
                            activeIdx: -1,
                        };
                    }
                    return null;
                })(),
                isListeningTogether: !!(music.current && music.playing && music.listeningTogetherWith.includes(char.id)),
                musicCfg: music.cfg,
                recentTrackChange: music.recentTrackChange,
                // 即時對話在雲端生成：不帶雙語標籤，譯文收件後在本機補（utils/chatTranslateRun.ts）
                chatLanguage: instantChatRoute ? chatLanguageForCloud(chatLanguage) : chatLanguage,
                htmlMode: { enabled: !!(char as any).htmlModeEnabled, customPrompt: (char as any).htmlModeCustomPrompt },
                thinkingChain: { enabled: !!(char as any).showThinkingChain, customPrompt: (char as any).thinkingChainCustomPrompt, prefill: !!char.thinkingChainPrefill },
                visionApiConfig: apiConfig.visionApi,
                imageGenConfig: apiConfig.imageGenConfig,
                libraryPhotos: true,
                mcdMiniSnap: mcdMiniOpen ? mcdMiniSnap : undefined,
                luckinMiniSnap: luckinMiniOpen ? luckinMiniSnap : undefined,
                luckinChat: luckinChatOn ? luckinChatRef?.current : undefined,
                timelyByWorker: instantChatRoute,
                recallEntryPoint: 'chat_app',
            }));
            const systemPrompt = payload.systemPrompt;
            const cleanedApiMessages = payload.cleanedApiMessages;
            // 事件卡的情境只帶一輪：這一輪的提示詞組好了就清（plans/bond-batch4.md 2.3）
            void consumeEventScene(charForGen).catch(() => {});
            // 在續說補丁和本地/即時對話分流前檢查最終歷史，不能用補出來的 user 掩蓋空上下文。
            assertChatHasDialogue(payload.fullMessages);
            // 接著說看的是預填前面那串（最後一則預填是我們寫的，不是角色剛說完；utils/presetPrefill.ts）
            const fullMessages = payload.flags.promptBuildSkipped
                ? payload.fullMessages
                : aroundPrefill(payload.fullMessages, payload.prefill, body => withChatContinuation(body, userProfile.name) as typeof body);
            const promptBuildSkipped = payload.flags.promptBuildSkipped;
            if (payload.flags.mcdActive) {
                console.log(`🍔 [MCD-MiniApp] 注入協同點餐上下文 step=${mcdMiniSnap?.step} cartItems=${mcdMiniSnap?.cart?.length || 0} menuItems=${mcdMiniSnap?.menuMeals ? Object.keys(mcdMiniSnap.menuMeals).length : 0} nutrition=${mcdMiniSnap?.nutritionData ? mcdMiniSnap.nutritionData.length : 0}字`);
            }
            if (payload.flags.luckinActive) {
                console.log(`☕ [Luckin-MiniApp] 注入協同點單上下文 step=${luckinMiniSnap?.step} cartItems=${luckinMiniSnap?.cart?.length || 0} menuItems=${luckinMiniSnap?.menuItems ? Object.keys(luckinMiniSnap.menuItems).length : 0}`);
            }
            const bilingualActive = payload.flags.bilingualActive;

            // Debug: Log context composition
            const systemPromptLength = systemPrompt.length;
            const historyMsgCount = cleanedApiMessages.length;
            const historyTotalChars = cleanedApiMessages.reduce((sum: number, m: any) => sum + (typeof m.content === 'string' ? m.content.length : JSON.stringify(m.content).length), 0);
            console.log(`📊 [Context Debug] system_prompt_chars=${systemPromptLength} | history_msgs=${historyMsgCount} | history_chars=${historyTotalChars} | total_msgs_in_array=${fullMessages.length} | contextLimit=${limit}`);

            // Save for dev debug viewer
            setLastSystemPrompt(systemPrompt);

            // 3. 情緒評估 (副 API). 直接複用已 build 好的 systemPrompt 和 cleanedApiMessages，確保情緒
            //    評估和主 API 看到的上下文完全一致；同時產出 innerState（意識流），注入下一輪 system prompt。
            //    用哪組照 resolveCharacterMeterApi：角色自己的 ＞ 系統設置的情緒／日程 API ＞ 主 apiConfig
            //    （2026-12-06 Liora：設了全局情緒／日程 API，本機評估以前卻跳過它直接打主 API）。
            //    ── 路徑分叉 ──
            //    - 本地 fetch 模式: 客戶端 fire-and-forget 跑 eval (前端活著).
            //    - 即時對話: 不在客戶端跑, 改把 eval prompt + 副 API 憑據一起交給 worker, worker 跑完
            //      把結果推回來, 客戶端 flush 時落 buff —— 這樣前端被殺也算數, 且不會跟客戶端 eval
            //      雙跑雙扣費. 見下方即時對話分支 + activeMsgRuntime.
            //    走哪條跟著 instantChatRoute（構建 payload 前凍結的同一回合終值）走，這裡絕不自己
            //    再判一次，否則可能「按上雲把評估打包走了，實際卻走本地」，情緒底色悄悄停更。
            const emotionEvalEnabled = !!(!promptBuildSkipped && !isEmotionEvalSkipped() && isScheduleFeatureOn(char) && char.emotionConfig?.enabled);
            // 評估跟隨全局流式開關（專用情緒 API 自帶 stream 字段時以它為準）
            const evalStream: boolean = !!((effectiveApi as any).stream ?? apiConfig.stream ?? false);
            const emotionMeter = emotionEvalEnabled ? resolveCharacterMeterApi(char, apiConfig) : null;
            const emotionApi = emotionMeter
                ? { baseUrl: emotionMeter.baseUrl, apiKey: emotionMeter.apiKey, model: emotionMeter.model,
                    stream: char.emotionConfig?.api?.baseUrl ? ((char.emotionConfig.api as any).stream ?? evalStream) : evalStream }
                : null;
            // 本地路徑的情緒評估：主 fetch 發出後立即發射（見下方調用點）。
            // 歷史備註：曾為串行中轉做過 1.5s 錯峰（評估搶跑會把主回覆壓後一個評估時長），
            // 用戶側已排查確認當前渠道無該併發問題，2026-07 應用戶要求取消延遲。
            // 上雲模式不受影響：worker 那邊自己安排評估的時機。
            const fireLocalEmotionEval = (emotionEvalEnabled && !instantChatRoute && emotionApi) ? () => {
                setEmotionStatus('evaluating');
                evaluateEmotionBackground(charForGen, userProfile, systemPrompt, cleanedApiMessages, emotionApi)
                    .then((innerState) => {
                        if (innerState) setEvolvedNarrative(innerState);
                    })
                    .finally(() => {
                        setEmotionStatus('');
                    });
            } : null;
            // 好感度（plans/affinity.md 第 4 節）：沒開情緒評估的角色另外跑一次，跟主請求並行（本機、即時對話都是）。
            // 開了情緒評估的在評估那段一起判，這裡不跑。
            const fireAffinityOnlyEval = (!promptBuildSkipped && !emotionEvalEnabled) ? () => {
                const meter = resolveCharacterMeterApi(char, apiConfig);
                void runAffinityOnlyEval(charForGen, userProfile.name, systemPrompt, cleanedApiMessages,
                    { baseUrl: meter.baseUrl, apiKey: meter.apiKey, model: meter.model });
            } : null;
            // 交給雲端跑的那份評估配置（提示詞模板 + 副 API 憑據），即時對話把它放進任務
            // metadata.amsgEmotionEval（那份走加密信封）。
            const cloudEmotionEval = (emotionEvalEnabled && instantChatRoute && emotionApi)
                ? {
                    // includeContext=false: 不嵌 system prompt + 對話歷史 (worker 複用本次請求的 messages 作前文),
                    // 把 emotionEval 塊壓到最小, 不把上下文在請求體裡重複一份.
                    prompt: buildEmotionEvalPrompt(
                        charForGen, userProfile, systemPrompt, cleanedApiMessages, false,
                        (shouldRequestAmbient(charForGen.id) ? buildAmbientEvalSection(charForGen) : '')
                            + affinityEvalSectionFor(charForGen, userProfile.name)
                    ),
                    api: { baseUrl: emotionApi.baseUrl, apiKey: emotionApi.apiKey, model: emotionApi.model },
                }
                : undefined;

            // 上雲的情緒評估在 worker 跑 (副 API), 客戶端看不到 LLM 調用時機, 但仍要給用戶一個
            // "情緒更新中" 的可見信號 (header 徽章, 跟本地模式一致), 否則 "發送中" 消失後一片空白像死了.
            //
            // 正常的熄滅信號只有一個: worker 把結論推回來之後派發的 CHAT_GEN_EVENTS.emotionDone
            // (Chat 頁的徽章和全局橫幅各自監聽, 都不依賴本 hook 存活 —— 用戶切走 Chat 也能正常熄滅).
            // 剩下兩種情況自己收場: 這一輪壓根沒發出去 —— 下面的失敗分支當場調
            // extinguishCloudEmotionBadge; 結論永遠沒回來 (worker 被殺 / 推送丟了 / 用戶部署的是舊版)
            // —— 徽章的 setTimeout 和橫幅的 TTL 同時到點, 兩邊用的是同一個數.
            //
            // 這個數按 worker 最長能跑多久給：worker 那條 fire 的總時長上限是 INSTANT_TOTAL_TIMEOUT_MS
            // （工具循環也算在內），評估結果又是跟著主回覆的最後一條推送回來的——直接從 worker 模塊
            // import 那個數 + 一分鐘推送在途餘量，worker 側調預算時這裡自動跟上
            // （ChatBroadcast 的橫幅 TTL 同樣從它推導，見那邊註釋）。
            const cloudEvalTimeoutMs = INSTANT_TOTAL_TIMEOUT_MS + 60_000;
            /**
             * 熄滅「情緒更新中」的三件套：撤掉安全網、滅頁內徽章、滅全局橫幅。
             *
             * 這一輪沒發出去時失敗分支要調它 —— 雲端根本不會跑評估，那個正常的熄滅信號
             * 永遠不會來。少調一處的表現是：徽章亮著直到安全網到點，然後彈一句
             * 「worker 可能是舊版」的提示，而真實原因是這條消息壓根沒發出去。
             */
            const extinguishCloudEmotionBadge = () => {
                clearCloudEmotionTimer(char.id);
                setEmotionStatus('');
                announceChatGen(CHAT_GEN_EVENTS.emotionEnd, { charId: char.id, charName: char.name });
            };
            if (cloudEmotionEval) {
                setEmotionStatus('evaluating');
                // 橫幅這一條的存活上限跟徽章同一個數：不帶的話橫幅按自己那檔默認值（本地評估的
                // 量級）掃，即時對話會出現「橫幅先沒了、徽章還亮著」，看著像出了兩次故障。
                announceChatGen(CHAT_GEN_EVENTS.emotionStart, {
                    charId: char.id, charName: char.name, ttlMs: cloudEvalTimeoutMs,
                });
                // 佈防按 charId 記進模塊級 map。到點先看這一輪死沒死透：即時對話的待收
                // 記錄還在 = 雲端還沒給結論（worker 的 2/4/6 分鐘重試梯子完全可能把合法
                // 回覆拖過這個點）——這不是「無迴音」，安靜續期一小段再看，別搶在狀態機
                // 前面宣判、把一個好端端的 worker 說成舊版讓用戶白重部署。待收記錄沒了
                // 而結論（emotionDone）一直沒來，才是真的「跑完了但沒人迴音」。
                const charIdAtArm = char.id;
                // 待收記錄按雲端 id 記（非主線是那條線的 id）
                const cloudIdAtArm = cloudCharId(char);
                const charNameAtArm = char.name;
                const armCloudEmotionSafetyNet = (delayMs: number) => {
                    clearCloudEmotionTimer(charIdAtArm);
                    cloudEmotionTimers.set(charIdAtArm, setTimeout(() => {
                        cloudEmotionTimers.delete(charIdAtArm);
                        if (getInstantChatPending(cloudIdAtArm)) {
                            armCloudEmotionSafetyNet(60_000);
                            return;
                        }
                        // 徽章只熄「佈防那個角色」的：用戶已切到別的角色時，這個 setter
                        // 管的是人家的徽章，不能碰。
                        if (currentCharIdRef.current === charIdAtArm) setEmotionStatus('');
                        // 超時無迴音最常見的原因是用戶部署的 worker 版本過舊（不支持情緒評估、
                        // 壓根不會推結果回來），其次是 worker 被殺/推送丟失。過去這裡
                        // 靜默熄燈, 用戶只看到「情緒永遠不更新」—— 給一條可操作的提示。
                        announceChatGen(CHAT_GEN_EVENTS.emotionFailed, {
                            charId: charIdAtArm, charName: charNameAtArm,
                            reason: '雲端情緒評估超時無迴音——worker 可能是舊版（不支持情緒評估），請到 設置→主動消息 2.0 重新部署 worker 後重試',
                        });
                    }, delayMs));
                };
                armCloudEmotionSafetyNet(cloudEvalTimeoutMs);
            }

            // 發送前彙總計時
            const perfPreApi = Math.round(performance.now() - perfSendT0);
            const stageStr = Object.entries(perfStages)
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => `${k}=${v}ms`)
                .join(' ');
            console.log(`⏱ [send→API] pre-API=${perfPreApi}ms | ${stageStr}`);

            // 3. API Call (safe parsing: prevents "Unexpected token <" on HTML error pages)
            // 溫度 / 流式：優先讀 effectiveApi（用戶在設置裡保存的值或預設值），
            // 缺省時回退到主 apiConfig，再回退默認值（temp=0.85, stream=false）。
            // safeResponseJson 已能透明拼接 SSE 響應，所以打開 stream 後無需改下游。
            const apiT0 = performance.now();
            const userTemp = (effectiveApi as any).temperature ?? apiConfig.temperature ?? 0.85;
            const userStream = (effectiveApi as any).stream ?? apiConfig.stream ?? false;
            const baseReqBody: any = {
                model: effectiveApi.model,
                messages: fullMessages,
                temperature: userTemp,
                max_tokens: 8000,
                stream: userStream,
            };
            // 思考過程展示開啟時顯式向後端請求 extended thinking。
            // 不同代理認不同入口，全都試一遍，代理不識別的會自動忽略：
            //  - 模型名 -thinking 後綴：packycode / anyrouter 等第三方 Claude 中轉的主流約定
            //  - thinking.type='enabled' / budget_tokens：Anthropic 原生與多數官方代理
            //  - reasoning_effort：OpenAI 系（o1/o3、GLM-4.5、deepseek-reasoner 等）
            //  - extra_body.thinking：LiteLLM 系橋
            // 關掉則一個都不傳，避免無謂的 thinking token 計費。
            // ⚠️ 工具模式(瑞幸點單/麥當勞)下絕不帶 thinking/reasoning 參數: "thinking + tools" 同發
            //    Gemini 等會直接 400 INVALID_ARGUMENT —— 表現就是"開了思考鏈的角色一點單就報錯,
            //    換個沒開思考鏈的角色就好"。工具循環優先, 思考鏈這一輪讓步。
            const toolModeActive = payload.flags.luckinChatActive || payload.flags.mcdActive || payload.flags.luckinActive || payload.flags.mcpChatActive;
            // 主動消息 2.0 的工具本輪會不會注入：thinking 門要先知道這件事（工具在下面才真正
            // 拼進 tools，但參數取捨必須現在就定）。角色級開關關掉的不注入——否則被用戶顯式
            // 關掉的功能會被角色一次工具調用重新打開。
            // 線下故事進行中關了線上功能也不給（utils/dateOffline.ts）
            const amsg2ToolsInjected = isAmsg2EnabledForChar(char) && !isOnlinePaused(char) && await isAmsg2GlobalReady();
            if (shouldSendThinkingParams({
                thinkingActive: !!payload.flags.thinkingActive,
                legacyToolModeActive: !!toolModeActive,
                amsg2ToolsInjected,
                model: baseReqBody.model || '',
                prefilled: !!payload.flags.prefilled,
            })) {
                const m: string = baseReqBody.model || '';
                if (/^claude-/i.test(m) && !/-thinking$/i.test(m)) {
                    baseReqBody.model = `${m}-thinking`;
                }
                baseReqBody.thinking = { type: 'enabled', budget_tokens: 4000 };
                baseReqBody.reasoning_effort = 'medium';
                baseReqBody.extra_body = { ...(baseReqBody.extra_body || {}), thinking: { type: 'enabled', budget_tokens: 4000 } };
                // 開思考時不要帶採樣參數: Claude 系（含各種中轉 claude-*）在 thinking 啟用時
                // 只接受 temperature=1，傳 0.85 會被 400 ("temperature may only be set to 1 when
                // thinking is enabled")。刪掉讓服務端用默認即可——對其它模型(非 Claude)也安全:
                // 它們開思考時同樣不需要我們指定溫度，回退默認不影響行為。
                delete baseReqBody.temperature;
                delete baseReqBody.top_p;
            }
            // 流式時顯式要求 usage 統計隨末尾 chunk 一起返回，否則 token 徽標拿不到數據
            if (userStream) {
                baseReqBody.stream_options = { include_usage: true };
            }
            // 小程序模式: 給 LLM 一個 UI 鉤子工具 propose_cart_items, 推薦時可調用,
            // 工具不真改購物車也不調 MCP, 只是把推薦渲染成 + 加按鈕卡片讓用戶決定
            if (payload.flags.mcdActive) {
                baseReqBody.tools = [MCD_PROPOSE_TOOL];
                baseReqBody.tool_choice = 'auto';
            } else if (payload.flags.luckinActive) {
                baseReqBody.tools = [LUCKIN_PROPOSE_TOOL];
                baseReqBody.tool_choice = 'auto';
            } else if (payload.flags.luckinChatActive) {
                // 瑞幸聊天點單: 給角色真實 8 個 MCP 工具, 自己去查門店/搜商品/定規格/算價
                const luckinTools = await fetchOpenAIToolsForLuckin();
                if (luckinTools && luckinTools.length) {
                    baseReqBody.tools = luckinTools;
                    baseReqBody.tool_choice = 'auto';
                }
            }
            // 通用 MCP: 用戶自配服務器的已發現工具, 追加而不覆蓋(可與瑞幸/麥當勞共存)。
            // 工具清單讀的是設置裡持久化的發現結果, 不發網絡請求。
            let mcpToolResolve: ReturnType<typeof buildMcpOpenAITools>['resolve'] | null = null;
            if (payload.flags.mcpChatActive) {
                const { tools: mcpTools, resolve } = buildMcpOpenAITools(char.id);
                if (mcpTools.length) {
                    mcpToolResolve = resolve;
                    const mcpOnly = !payload.flags.luckinChatActive && !payload.flags.mcdActive && !payload.flags.luckinActive;
                    if (!getMcpUseNativeTools() && mcpOnly) {
                        // 用戶已明確判斷當前模型/中轉不支持 tools：首輪直接走正文兼容模式。
                        const compatibilityBody = buildMcpRejectedToolsFallbackBody({
                            ...baseReqBody,
                            tools: mcpTools,
                            tool_choice: 'auto',
                        });
                        baseReqBody.messages = compatibilityBody.messages;
                    } else {
                        baseReqBody.tools = [...(baseReqBody.tools || []), ...mcpTools];
                        if (!baseReqBody.tool_choice) baseReqBody.tool_choice = 'auto';
                    }
                }
            }
            // 主動消息 2.0 本地工具：worker 已配置 + 角色沒關掉時注入 schedule/cancel/renew/list，
            // 並注入「排程現狀」背景塊（常駐能力簡介 + 進行中任務 + 作廢待處理，角色自行判斷怎麼接）。
            // 是否注入在上面 thinking 門那裡就算好了（amsg2ToolsInjected）。
            let amsg2ExpiredIds: string[] = [];
            let amsg2Notices: Amsg2ExpiredNoticeRecord[] = [];
            if (amsg2ToolsInjected) {
                // 聊天設了故事的時間、世界是架空曆法時，send_at 照那把鐘寫（示例與說明現算）
                const scheduleNow = Date.now();
                baseReqBody.tools = [...(baseReqBody.tools || []), ...buildAmsg2Tools(
                    resolveAmsgLimits(char.activeMsg2Config),
                    { clock: charScheduleClock(char, scheduleNow), nowMs: scheduleNow },
                )];
                if (!baseReqBody.tool_choice) baseReqBody.tool_choice = 'auto';
                try {
                    // 回執這半邊是「檢出 + 落台帳」的結果，帶副作用，一輪只算一次；
                    // 進行中任務那半邊每次發請求現取（見下面的 withAmsg2TaskContext）。
                    const taskContext = await collectAmsg2TaskContext(char, userProfile.name);
                    amsg2ExpiredIds = taskContext.expiredIds;
                    amsg2Notices = taskContext.notices;
                } catch (e) {
                    // 掛掉的只是作廢回執這半邊（它要讀歷史消息和台帳）。進行中清單在內存裡，
                    // 照常渲染——角色至少知道自己名下有哪些任務，不至於一問三不知再排一條。
                    console.warn('[amsg2] 作廢回執檢出失敗，本輪只帶進行中清單', e);
                }
            }

            /**
             * 把排程現狀塊貼到 messages 末尾，每次發請求都按「此刻」的任務清單現算。
             *
             * 不寫死進 baseReqBody.messages、也不進 loopMessages，是因為工具循環裡角色會
             * 邊聊邊排：寫死的話第二輪起看到的是**排程前**那份空清單，跟工具剛回的「已創建」
             * 打架，角色於是把同一條再排一遍；攢進歷史的話則是好幾份互相矛盾的舊清單疊著。
             * 現算 + 只留一份，角色每輪讀到的都是自己名下真實的任務，本輪剛排的還會被點名。
             */
            const withAmsg2TaskContext = (messages: any[]): any[] => {
                if (!amsg2ToolsInjected) return messages;
                const now = Date.now();
                const liveConfig = amsg2Session.getConfig();
                const pending = getPendingTasks(liveConfig, now);
                // 「用戶給你定的規矩」：用戶剛開口，連發額度只剩排著還沒響的自排任務在佔。
                const limitsBrief = buildLimitsBrief({
                    limits: resolveAmsgLimits(liveConfig),
                    committedSends: pending.filter((t) => t.source === 'character').length,
                    activeTasks: pending.length,
                });
                const text = buildAmsg2TaskContextText(
                    pending,
                    amsg2Notices,
                    now,
                    charScheduleTz(char, now),
                    amsg2CreatedThisTurn,
                    userProfile.name,
                    limitsBrief,
                );
                // 常駐簡介讓這一塊總是非空：沒任務時角色也得知道自己隨時能排。
                const block = { role: 'system', content: text };
                // 插在易變尾段**之前**，不貼數組尾巴：「回到你自己」鋼印焊在 volatileTail 末尾，
                // 靠 recency 搶模型開口前的最後一眼；一份帶 promptHint 原文的清單擺在它後面，
                // 排在今晚的事會被當成本輪就該催的事（「書看到哪了」每輪問一遍的由來）。
                // 插入點在本輪用戶消息之後，前綴緩存的斷點更靠前，命中率一個 token 都不受影響。
                // 工具循環的 loopMessages 是 baseReqBody.messages 追加尾巴，前綴沒動，下標照用。
                // 沒有易變尾段可插（自訂預設沒放實時狀態）時補在最後——最後一則是預填就插在它前面
                return payload.volatileTailIndex >= 0
                    ? insertAmsg2TaskContextBlock(messages, block, payload.volatileTailIndex)
                    : appendBeforePrefill(messages, [block], payload.prefill);
            };

            // 心聲/好感度裡設了「每幾輪對話」節奏的條目：用戶每觸發一次回覆算一輪，本地路徑、
            // 即時對話（雲端）、背景延遲回覆（OSContext）都算——以前只接本地，開了即時對話的人計數一格都不走，
            // 「還差 N 輪」卡住不動、新條目連括號都不出來。雲端那條只在 POST 被收下時算，
            // 沒發出去的不算。重新生成仍在客戶端跑（worker 不管心聲），fire-and-forget。
            // API 故意不跟主回覆共用 effectiveApi：心聲/好感度走「情緒/意識流 API」（通常配便宜
            // 模型），主回覆才走角色專屬對話模型（通常更貴），兩筆帳混一起用戶的 token 會燒很快。
            const tickCustomMeterTurns = () => {
                tickCustomMeterTurnsForChar(char, userProfile, resolveCharacterMeterApi(char, apiConfig), updateCharacter);
            };

            // ─── 即時對話（主動消息 2.0 雲端生成）分支 ───
            // 這一輪的上下文 + 任務一個 POST 上雲，雲端跑完走推送回來（收件箱同一條管線入庫），
            // 客戶端發完那一刻就自由了。
            //
            // 走不走這條路，構建 payload 之前的 instantChatRoute 已經算完了，這裡只認它
            // 一個值：「這份 prompt 剝沒剝時效段」和「這一輪走不走雲端」必須是同一個判斷，
            // 各算各的話兩邊總有一天會不同意，剝過的那份 prompt 就落到別的路上去了。
            // 沒上雲的那些情形（SAR 模塊 / 點單否決 / MCP 地址夠不著）在那一段裡已經報過 trace，
            // 這邊不重複報，也不重複攔。
            //
            // MCP 刻意不在排除名單裡：worker fire 時自己解析 tool_config、自己跑後台
            // MCP（這次 POST 順手把配置傳上去了），雲端答得了。排掉它的話，只要全局配著
            // 一台 enabled 的 MCP 服務器，即時對話就永遠靜默走回本地——設置頁亮著
            // 「已開啟」、界面毫無異樣，用戶查無可查。
            if (instantChatRoute) {
                // 作廢回執跟著 chat 段上雲：檢出（collectAmsg2TaskContext，帶落台帳的副作用）
                // 在上面已經跑過了，本地路徑靠 withAmsg2TaskContext 注入的排程清單和能力
                // 簡介到點由 worker 的 instant timely block 現算現渲，唯獨回執雲端沒有——
                // 只把這一樣單獨成塊貼上，不帶清單不帶簡介，別和到點渲染的那份撞車。
                const amsg2NoticesBlock = amsg2ToolsInjected && amsg2Notices.length
                    ? buildAmsg2NoticesText(amsg2Notices, charScheduleTz(char), userProfile.name)
                    : null;
                const instantChatResult = await sendInstantChatTurn({
                    char,
                    // 雲端要發給模型的就是本地這一份，一個字不改（見 fire_pack 的 chat 段）。
                    chatMessages: (amsg2NoticesBlock
                        ? appendBeforePrefill(fullMessages, [{ role: 'system', content: amsg2NoticesBlock }], payload.prefill)
                        : fullMessages) as Array<{ role: string; content: unknown }>,
                    // 最後一則是預填：worker 補時效段、假日時插在它前面，收到的回覆照預填拿掉照抄的開頭
                    ...(payload.prefill ? { prefillTail: true } : {}),
                    // 憑據用本地這一輪的那份：換成別的等於同一句話由不同模型來答，而用戶看不出來。
                    // model / temperature 取 baseReqBody 的終值而不是 effectiveApi 的原始值：
                    // 上面那段已經按本地規則把 thinking 後綴（claude 系 -thinking）拼好、
                    // 開思考時把溫度刪掉了——雲端要的就是「本地這一輪會發出去的那份」。
                    api: { baseUrl: effectiveApi.baseUrl, apiKey: effectiveApi.apiKey, model: baseReqBody.model },
                    ...(typeof baseReqBody.temperature === 'number' ? { temperature: baseReqBody.temperature } : {}),
                    maxTokens: baseReqBody.max_tokens,
                    // 思考鏈三件套同理取終值：shouldSendThinkingParams 通過時本地會帶
                    // thinking / reasoning_effort / extra_body 三個入口（不同代理認不同的），
                    // 雲端不帶的話，凡是靠請求體參數激活思考的渠道（Anthropic 原生、
                    // OpenAI 系、LiteLLM 橋——即除了 -thinking 模型名後綴之外的全部）
                    // 一開即時對話思考就靜默消失，心象卡片跟著沒了。
                    ...(baseReqBody.thinking || baseReqBody.reasoning_effort || baseReqBody.extra_body
                        ? {
                            extraBody: {
                                ...(baseReqBody.thinking ? { thinking: baseReqBody.thinking } : {}),
                                ...(baseReqBody.reasoning_effort ? { reasoning_effort: baseReqBody.reasoning_effort } : {}),
                                ...(baseReqBody.extra_body ? { extra_body: baseReqBody.extra_body } : {}),
                            },
                        }
                        : {}),
                    userProfile, groups, realtimeConfig,
                    // 情緒評估也交給雲端：worker 到點和主回覆並行跑，結果隨最後一條推送回來
                    // （見 worker/amsg/src/emotionEval.ts）。放在這裡而不是本地 fire 一槍，
                    // 是因為用戶發完就能關頁面——留在本地的話，頁面一關情緒底色就停更了。
                    ...(cloudEmotionEval ? { emotionEval: cloudEmotionEval } : {}),
                });
                if (instantChatResult.ok) {
                    // 這次 POST 已經把權威的那份 fire_pack 傳上去了，收尾不必再打髒重傳一遍。
                    instantChatAccepted = true;
                    tickCustomMeterTurns();
                    fireAffinityOnlyEval?.();
                    // 202 只說明雲端收下了，不說明角色真的讀到過這些回執：那一輪可能空輸出被
                    // 判 skip-push，也可能 fire 重試打光標 failed。所以這裡只記帳不銷帳，等回覆
                    // 真的落庫那一刻（activeMsgRuntime 認末段到齊）再調
                    // settleInstantChatExpiredNotices 寫 notifiedAt；這一輪沒成的話
                    // failInstantChatPending 會把它們退回未告知，下一輪重新注入。
                    // 本地路徑同一口徑：回覆 applyAssistantPostProcessing 落庫之後才標記。
                    if (amsg2ExpiredIds.length && instantChatResult.uuid) {
                        stageInstantChatExpiredNotices(cloudCharId(char), instantChatResult.uuid, amsg2ExpiredIds);
                    }
                } else {
                    // 沒發出去就是沒發出去：明確落一條系統消息 + 彈錯，用戶可以直接重發。
                    // **絕不靜默退回本地生成** —— 靜默分流那種查無可查的坑踩過一次就夠了。
                    const reason = instantChatResult.error || '未知錯誤';
                    await DB.saveMessage({ ...lineMsgFields(char), role: 'system', type: 'text', content: `[${reason}]` });
                    setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200));
                    if (showError) showError('即時對話發送失敗', reason);
                    else addToast(reason, 'error');
                    // 沒發出去 → 雲端不會跑評估，那個正常的熄滅信號永不到達。當場自己熄，
                    // 否則「情緒更新中」要一直亮到 11 分鐘後安全網到點。
                    if (cloudEmotionEval) extinguishCloudEmotionBadge();
                }
                return;
            }

            // 流式預覽：僅在用戶開了 stream、且非工具/雙語模式時啟用。
            // 工具模式的首輪響應可能是 tool_calls（無正文可預覽）；雙語模式正文包在
            // 跨行 <翻譯> 標籤裡。這兩類連正文/思考鉤子都不掛，完整走原有整包路徑。
            // 語音、日記、HTML 等由內容標籤動態識別，computeStreamPreviewBubbles 會扣住控制塊，
            // 只允許標籤外確實屬於普通文字的部分預覽。
            // 每次 onDelta 基於累計全文全量重算（safeFetchJson 重試會重開流，天然重置）；
            // 正文尾句和思考內容只在累計文本確實變化時觸發重渲染。
            // SAR 的正文包在結構化容器裡，流式階段不能把 TRUE/SURFACE 控制標籤閃給用戶。
            const streamUiEligible = !!userStream && !toolModeActive && !bilingualActive && !sarModulePlan.requiresEnvelope;
            const streamPreviewEligible = streamUiEligible;
            const streamThinkingEligible = streamUiEligible && payload.flags.thinkingActive;
            // 預覽真的上過屏才置 true → 後處理落庫時跳過擬人打字延遲（instantRender），
            // 否則用戶會看到"預覽氣泡收回去、再一條條慢慢重彈"的二次播放。
            let streamPreviewShown = false;
            let streamThinkingShown = false;
            let latestStreamPreviewBubbles: string[] = [];
            let latestNativeReasoning = '';
            let latestEmbeddedThinking = '';
            // 預設自帶思考格式（utils/presetThinking.ts）：正文裡的思考塊一出現就只放它，跟落庫後的卡片一致
            const presetOwnsThinking = !!payload.flags.presetThinking;
            const publishStreamingThinking = () => {
                const combined = presetOwnsThinking && latestEmbeddedThinking.trim()
                    ? latestEmbeddedThinking.trim()
                    : [latestNativeReasoning, latestEmbeddedThinking]
                        .map(text => text.trim())
                        .filter(Boolean)
                        .join('\n\n');
                if (combined) streamThinkingShown = true;
                setStreamingThinking(prev => prev === combined ? prev : combined);
            };
            const streamHooks = (streamPreviewEligible || streamThinkingEligible) ? {
                onDelta: (_delta: string, rawFullText: string) => {
                    // 預填打開了思考標籤：還沒收到結尾以前都當思考看，不閃成氣泡（落庫照 dropEchoedPrefill）
                    const fullText = payload.flags.thinkPrefilled ? previewWithPrefill(rawFullText, payload.prefill?.content) : rawFullText;
                    if (streamPreviewEligible) {
                        const bubbles = computeStreamPreviewBubbles(fullText);
                        latestStreamPreviewBubbles = bubbles;
                        if (bubbles.length > 0) streamPreviewShown = true;
                        setStreamingBubbles(prev =>
                            (prev.length === bubbles.length && prev.every((b, i) => b === bubbles[i])) ? prev : bubbles
                        );
                    }
                    if (streamThinkingEligible) {
                        latestEmbeddedThinking = extractStreamingEmbeddedThinking(fullText);
                        publishStreamingThinking();
                    }
                },
                onReasoningDelta: (_delta: string, fullReasoning: string) => {
                    if (!streamThinkingEligible) return;
                    latestNativeReasoning = fullReasoning;
                    publishStreamingThinking();
                },
            } : undefined;

            // 主請求即將發出 → 立即並行發射情緒評估（錯峰延遲已按用戶要求取消，見定義處註釋）。
            fireLocalEmotionEval?.();
            fireAffinityOnlyEval?.();

            // 本地路徑：主請求即將發出，算一輪（雲端那條在上面送出成功時已經算過了）。
            tickCustomMeterTurns();

            // 同角色活躍會話租約：本地 fetch 路徑本輪真實消息已落庫、模型請求即將發出，
            // 啟動心跳告訴 worker「正在和這個角色聊」——到點的 expire AI 任務據此 skip，
            // 別在用戶正聊時又彈主動消息。即時對話路徑在上方已 return，天然不重複開 lease。
            // 只對已排程 AI 任務的角色開租約：其餘角色沒有 worker 消費，開了純浪費還刷 warn。
            const amsg2Cfg = char.activeMsg2Config;
            if (amsg2Cfg?.enabled && hasActiveAiTask(amsg2Cfg)) {
                startAmsgChatPresence(cloudCharId(char), getLastRealUserMessageAt(contextMsgs));
            }

            let data: any;
            try {
                data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                    method: 'POST', headers,
                    body: JSON.stringify({ ...baseReqBody, messages: withAmsg2TaskContext(baseReqBody.messages) })
                }, 2, 0, { appName: '消息', charId: char.id, charName: char.name, purpose: '聊天回覆' }, streamHooks);
            } catch (e) {
                let requestError: unknown = e;
                const attemptedBody = {
                    ...baseReqBody,
                    messages: withAmsg2TaskContext(baseReqBody.messages),
                };
                // 部分第三方 OpenAI→Claude 中轉會把請求形狀不兼容包裝成 502
                // bad_response_status_code：thinking 三種方言、tools、尾部 system 單獨都能收，
                // 組合在一起卻在上游適配層失敗。只對這一條高度特徵化的 502 降級一次：
                // tools 和正文完整保留，system 合到開頭，thinking 參數讓步。普通網絡 502、
                // 非 Claude、沒工具的請求一律不重發，避免無依據地重複計費。
                if (shouldRetryClaudeProxyCompatibility(requestError, attemptedBody)) {
                    console.warn('🧩 [Claude compat] 中轉拒絕 thinking + tools 組合，使用兼容請求體重試一次');
                    try {
                        data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                            method: 'POST', headers,
                            body: JSON.stringify(buildClaudeProxyCompatibilityBody(attemptedBody)),
                        }, 0, 0, { appName: '消息', charId: char.id, charName: char.name, purpose: 'Claude 中轉兼容重試' }, streamHooks);
                        requestError = null;
                    } catch (compatError) {
                        requestError = compatError;
                    }
                }

                if (!requestError) {
                    // Claude 兼容重試已成功，繼續走下方統一後處理。
                } else {
                // 僅通用 MCP、且沒有和其他工具模式混用時降級。部分 OpenAI 兼容中轉
                // 會對攜帶 tools 的請求直接回 4xx，而不是忽略參數；去掉 tools 後讓
                // 現有正文假調用容錯接手。真實鑑權失敗會在這次重試中再次拋出原樣錯誤。
                const mcpOnly = payload.flags.mcpChatActive
                    && !payload.flags.luckinChatActive && !payload.flags.mcdActive && !payload.flags.luckinActive;
                if (!mcpOnly || !baseReqBody.tools?.length || !shouldRetryMcpWithoutTools(requestError)) throw requestError;
                console.warn('🔌 [MCP] 當前中轉拒絕 tools 請求，降級為正文工具調用兼容模式');
                // 這條路把 tools 全刪了，角色排不了新任務；排程現狀照樣要帶——它得知道
                // 自己名下已經有哪些承諾，否則又會在正文裡許一遍。
                const fallbackBody = buildMcpRejectedToolsFallbackBody({
                    ...baseReqBody,
                    messages: withAmsg2TaskContext(baseReqBody.messages),
                });
                data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                    method: 'POST', headers,
                    body: JSON.stringify(fallbackBody)
                }, 0, 0, { appName: '消息', charId: char.id, charName: char.name, purpose: 'MCP tools 兼容重試' });
                // 後續正文工具循環必須繼續帶著兼容協議；只把它放在這次重試請求裡，下一跳
                // 又退回原 messages，會讓模型忘掉工具簽名和「每步只輸出一行」的約定。
                baseReqBody.messages = fallbackBody.messages;
                }
            }
            console.log(`⏱ [API call] ${Math.round(performance.now() - apiT0)}ms`);
            updateTokenUsage(data, historyMsgCount, 'initial');

            // MCP 多階段展示：工具前的角色文字先落庫，最終工具結果回覆仍走統一後處理。
            const displayedMcpLeadIns = new Set<string>();
            const persistMcpLeadIn = async (raw: string, fakedCalls: FakedMcpCall[] = []): Promise<void> => {
                if (!mcpToolResolve || !raw.trim()) return;
                const withoutCalls = fakedCalls.length ? stripTextFakedMcpCalls(raw, fakedCalls) : raw.trim();
                const display = ChatParser.sanitize(sanitizeMcpLeadInText(withoutCalls), { keepCitations: true }).trim();
                if (!display || !ChatParser.hasDisplayContent(display) || displayedMcpLeadIns.has(display)) return;
                displayedMcpLeadIns.add(display);
                const chunks = ChatParser.chunkText(display).filter(chunk => ChatParser.hasDisplayContent(chunk));
                for (const chunk of chunks) {
                    const cleanChunk = ChatParser.sanitize(chunk, { keepCitations: true }).trim();
                    if (!cleanChunk) continue;
                    await DB.saveMessage({
                        ...lineMsgFields(char),
                        role: 'assistant',
                        type: 'text',
                        content: cleanChunk,
                        metadata: { mcpLeadIn: true },
                    } as any);
                    setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200));
                }
            };

            // 3.4 麥當勞小程序 propose_cart_items UI 鉤子工具循環
            //     不調 MCP, 只把模型的 args 作為 mcd_card kind=proposal 落庫, 讓小程序聊天面板渲染
            //     成"+加進購物車"卡片。返回 ack 給模型繼續走它的文字 reply。
            if (payload.flags.mcdActive && data.choices?.[0]?.message?.tool_calls?.length) {
                const MAX_PROPOSE_LOOPS = 3;
                let loopMessages = [...baseReqBody.messages];
                for (let it = 0; it < MAX_PROPOSE_LOOPS; it++) {
                    const toolCalls = data.choices?.[0]?.message?.tool_calls;
                    if (!toolCalls || !toolCalls.length) break;
                    loopMessages.push({
                        role: 'assistant',
                        // 空 content + tool_calls 在 Gemini 兼容層會被判 INVALID_ARGUMENT, 給個佔位
                        content: data.choices[0].message.content || '(調用工具中)',
                        tool_calls: toolCalls,
                    } as any);
                    for (const tc of toolCalls) {
                        const fname: string = tc.function?.name || '';
                        let args: any = {};
                        try {
                            const raw = tc.function?.arguments ?? tc.arguments;
                            args = typeof raw === 'string' ? (raw ? JSON.parse(raw) : {}) : (raw || {});
                        } catch (e) {
                            console.warn('🍔 [MCD-MiniApp] propose 參數解析失敗:', e);
                        }
                        // 主動消息 2.0 的排程工具與點單工具會在同一批 tool_calls 裡出現:
                        // 先分流執行, 否則會落進下面的「畸形調用」分支被吃掉, 而續寫請求
                        // 又不帶 tools, 角色「點單時順手排個提醒」就永遠不會生效。
                        const route = routeMiniAppToolCall(fname, args);
                        if (route === 'amsg2') {
                            await runAmsg2ToolCall(tc, fname, args, loopMessages);
                            continue;
                        }
                        if (route === 'propose') {
                            // 第一步: 菜單還沒加載就直接拒, 不能讓模型瞎編 code
                            // 這是導致 calculate-price 返回空列表的根因之一: propose 在 pick 步驟被調用,
                            // 此時 menuMeals 是空的, 舊版 menuKeys.length===0 會直接跳過校驗, 爛 code 一路到 cart。
                            const menu = mcdMiniSnap?.menuMeals || {};
                            const menuKeys = Object.keys(menu);
                            if (menuKeys.length === 0) {
                                loopMessages.push({
                                    role: 'tool',
                                    tool_call_id: tc.id,
                                    content: `菜單還沒加載 (用戶當前在選模式 / 選地址門店階段, 還沒進入菜單頁)。請先用文字陪用戶聊, 等用戶在小程序裡選完地址/門店、菜單加載出來後再調 propose_cart_items。所有 code 必須從加載後的"當前門店在售"清單裡挑, 不能憑印象編。`,
                                } as any);
                                continue;
                            }
                            // 第二步: 全局名字匹配自動修 code (char 經常把"板燒雞腿堡"當 code 傳)
                            const { fixed, fixes } = autoFixProposalCodesByName(args.items, menu);
                            if (fixes.length) {
                                console.log(`🍔 [MCD-MiniApp] propose 自動修 ${fixes.length} 個 code:`,
                                    fixes.map(f => `'${f.from}' → '${f.to}' (${f.name})`).join(', '));
                            }
                            args.items = fixed;
                            // 第三步: 修完後還有非法的就退回 char 重提 (嚴格模式: 任何不在 menu 字典裡的 code 都拒)
                            const invalidItems = args.items.filter((it: any) => !it?.code || !(menu as any)[it.code]);
                            if (invalidItems.length > 0) {
                                const sample = menuKeys.slice(0, 20).map(k => `${k}=${(menu as any)[k]?.name || ''}`).join(', ');
                                const bad = invalidItems.map((i: any) => `'${i.code}'(${i.name || '?'})`).join(', ');
                                loopMessages.push({
                                    role: 'tool',
                                    tool_call_id: tc.id,
                                    content: `propose_cart_items 裡這些 code/name 在菜單裡都找不到匹配 (已嘗試名字模糊匹配但失敗): ${bad}。這些商品本店不賣, 別推。當前菜單可用 code 示例: ${sample}。請只從菜單裡挑實際有的, 重新調一次 propose。`,
                                } as any);
                                continue;
                            }
                            try {
                                await DB.saveMessage({
                                    ...lineMsgFields(char),
                                    role: 'assistant',
                                    type: 'mcd_card',
                                    content: `${args.items.length} 件推薦`,
                                    metadata: {
                                        mcdCardKind: 'proposal',
                                        mcdProposal: args,
                                        fromMcdMiniApp: true,
                                    },
                                } as any);
                                setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200));
                            } catch (e) {
                                console.warn('🍔 [MCD-MiniApp] 保存 proposal 失敗:', e);
                            }
                            const ackExtra = fixes.length
                                ? ` (我幫你把 ${fixes.length} 個 code 按名字校準到了菜單裡真實的 code, 下次 propose 時直接用菜單字典 key 別傳名字, 省一步)`
                                : '';
                            loopMessages.push({
                                role: 'tool',
                                tool_call_id: tc.id,
                                content: `OK 已把推薦展示給用戶, 用戶可以點 + 加進購物車${ackExtra}`,
                            } as any);
                        } else {
                            // 未知工具 / 空 items, 給個溫和的報錯讓模型自糾
                            loopMessages.push({
                                role: 'tool',
                                tool_call_id: tc.id,
                                content: `工具 ${fname} 調用形態不對, 期望 {items: [{code, name, qty, reason?}]}; 你這次給的是 ${JSON.stringify(args).slice(0, 200)}`,
                            } as any);
                        }
                    }
                    // 讓 char 繼續生成文字補充 (不再帶 tools, 避免無限調)
                    const followBody = { ...baseReqBody, messages: loopMessages };
                    delete followBody.tools;
                    delete followBody.tool_choice;
                    data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                        method: 'POST', headers,
                        body: JSON.stringify(followBody)
                    }, undefined, undefined, { appName: '消息', charId: char.id, charName: char.name, purpose: 'MCP 工具續寫' });
                    updateTokenUsage(data, historyMsgCount, `mcd-propose-${it + 1}`);
                    // 第二輪跳過 (我們已經禁用了 tools)
                    if (!data.choices?.[0]?.message?.tool_calls?.length) break;
                }
            }

            // 3.5 瑞幸小程序 propose_cart_items UI 鉤子工具循環 (與麥當勞同構)
            if (payload.flags.luckinActive && data.choices?.[0]?.message?.tool_calls?.length) {
                const MAX_PROPOSE_LOOPS = 3;
                let loopMessages = [...baseReqBody.messages];
                for (let it = 0; it < MAX_PROPOSE_LOOPS; it++) {
                    const toolCalls = data.choices?.[0]?.message?.tool_calls;
                    if (!toolCalls || !toolCalls.length) break;
                    loopMessages.push({
                        role: 'assistant',
                        // 空 content + tool_calls 在 Gemini 兼容層會被判 INVALID_ARGUMENT, 給個佔位
                        content: data.choices[0].message.content || '(調用工具中)',
                        tool_calls: toolCalls,
                    } as any);
                    for (const tc of toolCalls) {
                        const fname: string = tc.function?.name || '';
                        let args: any = {};
                        try {
                            const raw = tc.function?.arguments ?? tc.arguments;
                            args = typeof raw === 'string' ? (raw ? JSON.parse(raw) : {}) : (raw || {});
                        } catch (e) {
                            console.warn('☕ [Luckin-MiniApp] propose 參數解析失敗:', e);
                        }
                        // 主動消息 2.0 的排程工具與點單工具會在同一批 tool_calls 裡出現:
                        // 先分流執行, 否則會落進下面的「畸形調用」分支被吃掉, 而續寫請求
                        // 又不帶 tools, 角色「點單時順手排個提醒」就永遠不會生效。
                        const route = routeMiniAppToolCall(fname, args);
                        if (route === 'amsg2') {
                            await runAmsg2ToolCall(tc, fname, args, loopMessages);
                            continue;
                        }
                        if (route === 'propose') {
                            const menu = luckinMiniSnap?.menuItems || {};
                            const menuKeys = Object.keys(menu);
                            if (menuKeys.length === 0) {
                                loopMessages.push({
                                    role: 'tool',
                                    tool_call_id: tc.id,
                                    content: `菜單還沒加載 (用戶當前在選模式 / 選門店階段)。請先用文字陪用戶聊, 等菜單加載出來、出現"當前門店在售"清單後再調 propose_cart_items, code 必須從清單裡挑。`,
                                } as any);
                                continue;
                            }
                            const { fixed, fixes } = autoFixLuckinProposalCodesByName(args.items, menu);
                            if (fixes.length) {
                                console.log(`☕ [Luckin-MiniApp] propose 自動修 ${fixes.length} 個 code:`,
                                    fixes.map(f => `'${f.from}' → '${f.to}' (${f.name})`).join(', '));
                            }
                            args.items = fixed;
                            const invalidItems = args.items.filter((it: any) => !it?.code || !(menu as any)[it.code]);
                            if (invalidItems.length > 0) {
                                const sample = menuKeys.slice(0, 20).map(k => `${k}=${(menu as any)[k]?.name || ''}`).join(', ');
                                const bad = invalidItems.map((i: any) => `'${i.code}'(${i.name || '?'})`).join(', ');
                                loopMessages.push({
                                    role: 'tool',
                                    tool_call_id: tc.id,
                                    content: `propose_cart_items 裡這些 code/name 在菜單裡找不到匹配: ${bad}。這些商品本店不賣, 別推。當前菜單可用 code 示例: ${sample}。請只從菜單裡挑實際有的, 重新調一次 propose。`,
                                } as any);
                                continue;
                            }
                            try {
                                await DB.saveMessage({
                                    ...lineMsgFields(char),
                                    role: 'assistant',
                                    type: 'luckin_card',
                                    content: `${args.items.length} 件推薦`,
                                    metadata: {
                                        luckinCardKind: 'proposal',
                                        luckinProposal: args,
                                        fromLuckinMiniApp: true,
                                    },
                                } as any);
                                setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200));
                            } catch (e) {
                                console.warn('☕ [Luckin-MiniApp] 保存 proposal 失敗:', e);
                            }
                            const ackExtra = fixes.length
                                ? ` (我幫你把 ${fixes.length} 個 code 按名字校準到了菜單裡真實的 code)`
                                : '';
                            loopMessages.push({
                                role: 'tool',
                                tool_call_id: tc.id,
                                content: `OK 已把推薦展示給用戶, 用戶可以點 + 加進購物車${ackExtra}`,
                            } as any);
                        } else {
                            loopMessages.push({
                                role: 'tool',
                                tool_call_id: tc.id,
                                content: `工具 ${fname} 調用形態不對, 期望 {items: [{code, name, qty, reason?}]}; 你這次給的是 ${JSON.stringify(args).slice(0, 200)}`,
                            } as any);
                        }
                    }
                    const followBody = { ...baseReqBody, messages: loopMessages };
                    delete followBody.tools;
                    delete followBody.tool_choice;
                    data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                        method: 'POST', headers,
                        body: JSON.stringify(followBody)
                    }, undefined, undefined, { appName: '消息', charId: char.id, charName: char.name, purpose: 'MCP 工具續寫' });
                    updateTokenUsage(data, historyMsgCount, `luckin-propose-${it + 1}`);
                    if (!data.choices?.[0]?.message?.tool_calls?.length) break;
                }
            }

            // 3.6 客戶端工具循環 —— 兩類共用一個循環骨架:
            //     · 瑞幸聊天點單: 真實 8 工具 (queryShopList → searchProductForMcp →
            //       switchProduct → previewOrder)。結果落 luckin_card; previewOrder 落"結帳卡"(可改量+掃碼付);
            //       createOrder 被攔截 —— 下單付款必須用戶在結帳卡上點。
            //     · 通用 MCP: 工具名命中 mcpToolResolve 映射就分發給對應服務器 (utils/mcpClient),
            //       結果只回填循環不落卡片。兩類工具可同時在場, 按名字各走各的。
            if ((payload.flags.luckinChatActive || mcpToolResolve || amsg2ToolsInjected) && data.choices?.[0]?.message?.tool_calls?.length) {
                // 普通點單/排程維持 6 輪；接了通用 MCP 時允許遊戲/論壇類任務自然推進到
                // 12 輪。模型正常給正文會立刻 break，並不是固定多發 12 次請求。
                const MAX_LOOPS = mcpToolResolve ? MCP_CHAT_MAX_TOOL_LOOPS : 6;
                let loopMessages = [...baseReqBody.messages];
                const loc = luckinChatRef?.current;
                const seenMcpOutcomes = new Set<string>();
                let stalledMcpRounds = 0;
                let lastMcpCallSignature: string | null = null;
                for (let it = 0; it < MAX_LOOPS; it++) {
                    const toolCalls = normalizeToolCallsForCompat(
                        data.choices?.[0]?.message?.tool_calls,
                        `private_${it}`,
                    );
                    if (!toolCalls || !toolCalls.length) break;
                    if (mcpToolResolve && toolCalls.some((tc: any) => mcpToolResolve?.has(tc.function?.name || ''))) {
                        await persistMcpLeadIn(data.choices?.[0]?.message?.content || '');
                    }
                    loopMessages.push({
                        role: 'assistant',
                        // 空 content + tool_calls 在 Gemini 兼容層會被判 INVALID_ARGUMENT, 給個佔位
                        content: data.choices[0].message.content || '(調用工具中)',
                        tool_calls: toolCalls,
                    } as any);
                    let mcpCallsThisRound = 0;
                    let mcpProgressThisRound = false;
                    for (const tc of toolCalls) {
                        const fname: string = tc.function?.name || '';
                        let args: any = {};
                        try {
                            const raw = tc.function?.arguments ?? tc.arguments;
                            args = typeof raw === 'string' ? (raw ? JSON.parse(raw) : {}) : (raw || {});
                        } catch (e) {
                            console.warn('☕ [Luckin-Chat] 工具參數解析失敗:', e);
                        }
                        // 通用 MCP 工具: 命中映射直接分發, 不走下面的瑞幸邏輯
                        const mcpHit = mcpToolResolve?.get(fname);
                        if (mcpHit) {
                            mcpCallsThisRound += 1;
                            const callSignature = toolCallFingerprint(fname, args);
                            // 連續同名同參通常是模型卡住。先攔再執行，避免發帖 / 下單之類的
                            // 副作用真的重複發生；中間做過其他動作後同參查狀態仍會正常放行。
                            if (callSignature === lastMcpCallSignature) {
                                loopMessages.push(buildToolResultMessage(
                                    tc,
                                    `工具 ${fname} 的同一組參數剛剛已經執行過，請不要原地重複；根據已有結果選擇能推進目標的下一步，或直接回復。`,
                                ) as any);
                                continue;
                            }
                            lastMcpCallSignature = callSignature;
                            setSearchStatus(`正在調用 MCP 工具：${fname}...`);
                            let mcpResult: any;
                            try { mcpResult = await callMcpTool(mcpHit.server, mcpHit.toolName, args); }
                            catch (e: any) { mcpResult = { success: false, error: e?.message || String(e) }; }
                            const mcpMsg = mcpResult.success
                                ? `工具 ${fname} 成功。結果: ${formatMcpToolResult(mcpResult.data)}`
                                : `工具 ${fname} 失敗: ${mcpResult.error}`;
                            // 同名同參在動作前後可能得到不同狀態，結果不同就算仍在推進；只有
                            // 調用和結果都原樣重複才算原地打轉。
                            let outcomeKey = `${fname}|${JSON.stringify(args)}|${mcpMsg}`;
                            if (outcomeKey.length > 4000) outcomeKey = outcomeKey.slice(0, 4000);
                            if (!seenMcpOutcomes.has(outcomeKey)) {
                                seenMcpOutcomes.add(outcomeKey);
                                mcpProgressThisRound = true;
                            }
                            loopMessages.push(buildToolResultMessage(tc, mcpMsg) as any);
                            continue;
                        }
                        // 主動消息 2.0 工具
                        if (AMSG2_TOOL_NAMES.has(fname)) {
                            await runAmsg2ToolCall(tc, fname, args, loopMessages);
                            continue;
                        }
                        // 只開了 MCP 沒開瑞幸時, 幻覺出的未知工具名直接回錯誤讓模型自我糾正
                        if (!payload.flags.luckinChatActive) {
                            loopMessages.push(buildToolResultMessage(tc, `未知工具 ${fname}, 只能使用系統提供的工具。`) as any);
                            continue;
                        }
                        // 經緯度兜底: 角色漏傳就用激活時抓到的定位補上
                        if (/queryShopList|createOrder/i.test(fname) && loc) {
                            if (args.longitude == null && loc.longitude != null) args.longitude = loc.longitude;
                            if (args.latitude == null && loc.latitude != null) args.latitude = loc.latitude;
                        }
                        // 攔截 createOrder: 不真下單, 引導走結帳卡
                        if (/create[-_]?order/i.test(fname)) {
                            loopMessages.push(buildToolResultMessage(
                                tc,
                                '下單與支付由用戶在結帳卡上完成, 你不要調 createOrder。若還沒出結帳卡, 請先調 previewOrder 把訂單算價展示出來, 然後用角色語氣讓用戶去卡片上確認支付。',
                            ) as any);
                            continue;
                        }
                        let result: any;
                        try { result = await callLuckinTool(fname, args); }
                        catch (e: any) { result = { success: false, error: e?.message || String(e) }; }

                        const isPreview = /preview[-_]?order/i.test(fname);
                        try {
                            await DB.saveMessage({
                                ...lineMsgFields(char),
                                role: 'assistant',
                                type: 'luckin_card',
                                content: fname,
                                metadata: {
                                    luckinToolName: fname,
                                    luckinToolArgs: args,
                                    luckinToolResult: result.success ? result.data : undefined,
                                    luckinToolError: result.success ? undefined : result.error,
                                    luckinToolRawText: result.rawText,
                                    luckinCardKind: isPreview ? 'checkout' : inferLuckinCardKind(fname),
                                    luckinLoc: (loc && loc.longitude != null) ? { longitude: loc.longitude, latitude: loc.latitude } : undefined,
                                },
                            } as any);
                            setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200));
                        } catch (e) { console.warn('☕ [Luckin-Chat] 存卡片失敗:', e); }

                        const toolMsg = result.success
                            ? `工具 ${fname} 成功。結果(截斷): ${(() => { try { return JSON.stringify(result.data).slice(0, 1500); } catch { return String(result.data).slice(0, 800); } })()}`
                            : `工具 ${fname} 失敗: ${result.error}`;
                        loopMessages.push(buildToolResultMessage(tc, toolMsg) as any);
                    }
                    if (mcpCallsThisRound > 0) {
                        stalledMcpRounds = mcpProgressThisRound ? 0 : stalledMcpRounds + 1;
                    }
                    const reachedHardLimit = !!mcpToolResolve && it + 1 >= MAX_LOOPS;
                    const stalled = !!mcpToolResolve && stalledMcpRounds >= MCP_CHAT_MAX_STALLED_ROUNDS;
                    const forceWrapUp = reachedHardLimit || stalled;
                    // 繼續讓角色多步推進 (保留 tools, 允許 query→search→preview 連續走)
                    if (mcpToolResolve) setSearchStatus('正在整理 MCP 工具結果...');
                    // 排程現狀現算一次貼上：本輪剛排的任務這時才進得了清單，角色下一輪
                    // 看到的是自己名下真實的排程，不會對著排程前的空清單再排一條。
                    const followMessages = withAmsg2TaskContext(loopMessages);
                    if (forceWrapUp) {
                        followMessages.push({
                            role: 'user',
                            content: `[系統消息：工具階段${stalled ? '連續兩輪沒有產生新結果' : '已到本輪安全上限'}。請停止調用工具，基於已經拿到的結果直接用角色語氣回覆；如目標仍未完成，請如實說明卡在哪一步。不要輸出工具名、參數或這條系統消息。]`,
                        });
                    }
                    const followBody = { ...baseReqBody, messages: followMessages };
                    if (forceWrapUp) {
                        delete followBody.tools;
                        delete followBody.tool_choice;
                    }
                    data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                        method: 'POST', headers,
                        body: JSON.stringify(followBody)
                    }, undefined, undefined, { appName: '消息', charId: char.id, charName: char.name, purpose: 'MCP 工具續寫' });
                    updateTokenUsage(data, historyMsgCount, `${payload.flags.luckinChatActive ? 'luckin-chat' : 'mcp-chat'}-${it + 1}`);
                    if (forceWrapUp) break;
                }
                if (mcpToolResolve) setSearchStatus('');
            }

            // 3.6b MCP 掉格式容錯（第二層, 對標見面觀測協議的兩層容錯）:
            //     不支持 function calling 的模型會把工具調用寫成正文文字, 如
            //     ask_question("SullyOS") / ask_question: SullyOS。這裡檢測出來
            //     系統代為執行, 把結果喂回去讓角色重新組織語言, 用戶就看不到亂碼了。
            //     連續調用指紋防止模型復讀同一調用導致副作用工具重複執行；中間若有別的
            //     動作，則允許用同參重新查詢已經變化的狀態。
            if (mcpToolResolve) {
                const MAX_TEXT_LOOPS = MCP_CHAT_MAX_TOOL_LOOPS;
                let lastExecutedSig: string | null = null;
                let textLoopMessages: any[] | null = null;
                for (let it = 0; it < MAX_TEXT_LOOPS; it++) {
                    const contentNow: string = data.choices?.[0]?.message?.content || '';
                    // 兼容協議約定每輪只發一行。一次只執行一個，既讓 12 輪真正按步驟自適應，
                    // 也避免一段失控正文批量觸發多個副作用。
                    const allFaked = extractTextFakedMcpCalls(contentNow, mcpToolResolve).slice(0, 1);
                    const faked = allFaked
                        .filter(c => toolCallFingerprint(c.exposedName, c.args) !== lastExecutedSig);
                    // 兼容模式沒有原生 tool_call id，模型重複寫同名同參時絕不能再次執行
                    // 副作用工具；給一次強制收尾請求，把已經拿到的結果組織成人話。
                    if (allFaked.length > 0 && faked.length === 0) {
                        if (!textLoopMessages) textLoopMessages = [...baseReqBody.messages];
                        textLoopMessages.push({ role: 'assistant', content: contentNow });
                        textLoopMessages.push({
                            role: 'user',
                            content: '[系統消息：你重複請求了已經執行過的同一工具。不要再次調用工具，請直接根據已有結果回覆；如目標未完成就如實說明。不要輸出工具調用格式或提及本消息。]',
                        });
                        const wrapBody = buildMcpTextFallbackBody(baseReqBody, textLoopMessages);
                        data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                            method: 'POST', headers,
                            body: JSON.stringify(wrapBody)
                        }, undefined, undefined, { appName: '消息', charId: char.id, charName: char.name, purpose: 'MCP 工具續寫' });
                        updateTokenUsage(data, historyMsgCount, `mcp-text-wrap-${it + 1}`);
                        break;
                    }
                    if (!faked.length) break;
                    console.warn(`🔌 [MCP] 檢測到 ${faked.length} 個正文假工具調用, 代為執行:`, faked.map(c => c.exposedName).join(', '));
                    await persistMcpLeadIn(contentNow, faked);
                    setSearchStatus(`正在調用 MCP 工具：${faked.map(c => c.exposedName).join('、')}...`);
                    const results: string[] = [];
                    for (const call of faked) {
                        lastExecutedSig = toolCallFingerprint(call.exposedName, call.args);
                        let r: any;
                        try { r = await callMcpTool(call.server, call.toolName, call.args); }
                        catch (e: any) { r = { success: false, error: e?.message || String(e) }; }
                        results.push(r.success
                            ? `工具 ${call.exposedName} 執行成功, 結果: ${formatMcpToolResult(r.data)}`
                            : `工具 ${call.exposedName} 執行失敗: ${r.error}`);
                    }
                    if (!textLoopMessages) textLoopMessages = [...baseReqBody.messages];
                    textLoopMessages.push({ role: 'assistant', content: contentNow });
                    textLoopMessages.push({
                        role: 'user',
                        content: `[系統消息：你把工具調用寫成了聊天文字，系統已代為執行：\n${results.join('\n')}\n如果目標已經完成，請直接用角色語氣回覆；如果仍需下一步工具，只輸出一行真正能推進目標的工具調用，不要重複讀取同一說明或狀態。不要提及這條系統消息。]`,
                    });
                    const reachedHardLimit = it + 1 >= MAX_TEXT_LOOPS;
                    if (reachedHardLimit) {
                        textLoopMessages.push({
                            role: 'user',
                            content: '[系統消息：工具階段已到本輪安全上限。停止調用工具，基於已有結果直接回復；如目標未完成就如實說明。不要輸出工具調用格式或提及本消息。]',
                        });
                    }
                    setSearchStatus('正在整理 MCP 工具結果...');
                    const followBody = buildMcpTextFallbackBody(baseReqBody, textLoopMessages);
                    data = await safeFetchJson(`${baseUrl}/chat/completions`, {
                        method: 'POST', headers,
                        body: JSON.stringify(followBody)
                    }, undefined, undefined, { appName: '消息', charId: char.id, charName: char.name, purpose: 'MCP 工具續寫' });
                    updateTokenUsage(data, historyMsgCount, `mcp-text-${it + 1}`);
                    if (reachedHardLimit) break;
                }
                setSearchStatus('');
            }

            // DEBUG: Log full API response details for troubleshooting truncation issues
            console.log('🔍 [API Response Debug]', JSON.stringify({
                finish_reason: data.choices?.[0]?.finish_reason,
                usage: data.usage,
                content_length: data.choices?.[0]?.message?.content?.length,
                raw_content: data.choices?.[0]?.message?.content,
                reasoning_content: data.choices?.[0]?.message?.reasoning_content,
                reasoning_content_length: data.choices?.[0]?.message?.reasoning_content?.length,
                model: data.model,
                id: data.id,
            }, null, 2));

            // ─── 後處理管線 (13 步) ───
            // 詳見 utils/applyAssistantPostProcessing.ts。本地路徑跑完整管線；
            // 雲端回覆（activeMsgRuntime 沖刷收件箱）也調它，帶 skipSecondPassLLM=true 和
            // worker 識別好的 directives 重放。
            // 後處理會逐條寫庫/刷新，第一條落庫並不代表其餘氣泡已準備好。
            // 整輪結束前保持預覽，登記對應正式消息供 UI 暫時隱藏；全部落庫後再一起交接。
            const previewHandoverIds = new Set<number>();
            const previewBaselineMaxId = contextMsgs.reduce(
                (maxId, message) => Math.max(maxId, message.id),
                Number.NEGATIVE_INFINITY,
            );
            const setMessagesWithPreviewHandover = (msgs: Message[]) => {
                const newlyHandedOverIds = findNewStreamPreviewHandoverIds(
                    msgs,
                    latestStreamPreviewBubbles,
                    previewBaselineMaxId,
                    previewHandoverIds,
                );
                const handoverIds = new Set(newlyHandedOverIds);
                if (streamThinkingShown) {
                    const thinkingHost = msgs.find(message =>
                        message.id > previewBaselineMaxId && message.role === 'assistant'
                    );
                    if (thinkingHost && !previewHandoverIds.has(thinkingHost.id)) handoverIds.add(thinkingHost.id);
                }
                if (handoverIds.size > 0) {
                    handoverIds.forEach(id => previewHandoverIds.add(id));
                    // ref 在 setMessages 觸發渲染前同步更新，首幀就能關掉正式氣泡的 fade-in。
                    onStreamPreviewHandover?.(char.id, [...handoverIds]);
                    setStreamingHandoverIds([...previewHandoverIds]);
                }
                setMessages(msgs);
            };
            // 預填打開了思考標籤：中轉照抄回來的開頭拿掉（模型沒思考直接回時才不會整段被當成思考）
            const rawAiContent = dropEchoedPrefill(data.choices?.[0]?.message?.content || '', payload.prefill?.content);
            if (payload.flags.presetThinking && rawAiContent.trim()) {
                const split = splitThinkTags(rawAiContent);
                // 預設要的東西寫完、關上標籤之後什麼都沒寫：這輪不會落下氣泡，說一聲讓人知道可以重擲
                if (split.blocks.length && !split.visible.trim()) {
                    addToast(`${char.chatNickname?.trim() || char.name} 這一輪只寫了思考、沒寫回覆，再按一次讓 TA 回`, 'info');
                }
            }
            const sarReply = parseSARModuleReply(rawAiContent, sarModulePlan);
            const latestUserMessage = currentMsgs.slice().reverse().find(message => (
                message.role === 'user' && message.type === 'text'
            ));
            const sarModuleEvents = createSARModuleEventMeta(sarModulePlan);
            const userSurfaces = parseSARUserSurfaces(sarReply.userSurface,
                selectSARUserSurfaceTargets(contextMsgs, char.id, sarModulePlan.user));
            for (const [messageId, surface] of userSurfaces) {
                const meta = createSARModuleSurfaceMeta(sarModulePlan.user!, surface);
                if (meta) await DB.updateMessageMetadata(messageId, previous => ({
                    ...(previous || {}), sarModuleSurface: meta,
                }));
            }
            if (latestUserMessage?.id && sarModuleEvents.length > 0) {
                await DB.updateMessageMetadata(latestUserMessage.id, previous => ({
                    ...(previous || {}),
                    ...(sarModuleEvents.length > 0 ? { sarModuleEvents } : {}),
                }));
            }
            const assistantSurfaceMeta = sarModulePlan.character?.phase === 'active' && sarReply.assistantSurface
                ? createSARModuleSurfaceMeta(sarModulePlan.character, sarReply.assistantSurface)
                : undefined;
            const xhsCaches: XhsCaches = {
                xsecTokenCache: xsecTokenCacheRef.current,
                noteTitleCache: noteTitleCacheRef.current,
                commentUserIdCache: commentUserIdCacheRef.current,
                commentAuthorNameCache: commentAuthorNameCacheRef.current,
                commentParentIdCache: commentParentIdCacheRef.current,
            };
            // 聊天語言「先寫再翻」：這個時間之後存的 TA 的氣泡，存好再交給翻譯 API
            const replyStoredFrom = Date.now();
            await applyAssistantPostProcessing(sarReply.canonical, {
                char,
                userProfile,
                emojis,
                categories,
                realtimeConfig,
                imageGenConfig: apiConfig.imageGenConfig,
                // 轉帳／代付／送禮動兩邊的 Real Balance：跟雲端回覆、背景延遲回覆共用同一組（utils/realBalanceLedger.ts）
                ...makeTransferLedgerCallbacks({ char, userName: userProfile.name, writers: { updateCharacter, updateUserProfile } }),
                groups,
                contextMsgs,
                fullMessages,
                initialData: data,
                historyMsgCount,
                mcdInheritMeta,
                xhsCaches,
                api: {
                    baseUrl,
                    headers,
                    effectiveApi,
                },
                hooks: {
                    setMessages: setMessagesWithPreviewHandover,
                    addToast,
                    setRecallStatus,
                    setSearchStatus,
                    setDiaryStatus,
                    setXhsStatus,
                    updateTokenUsage,
                    // 整組 musicHooks 由 MusicProvider 註冊到模塊級 slot, 本地 fetch 路徑和
                    // 雲端回覆的沖刷 (activeMsgRuntime) 共享同一份, 見 MusicContext.loadMusicHooks.
                    musicHooks: loadMusicHooks() ?? undefined,
                },
                // 流式預覽已把氣泡展示過 → 落庫免打字延遲，秒回填（未預覽時行為不變）
                instantRender: streamPreviewShown,
                // Phase 0: 本地 fetch 路徑保持原邏輯, 不跳 2nd-pass LLM, 也沒有結構化 directives。
                skipSecondPassLLM: false,
                directives: [],
                sarModuleSurface: assistantSurfaceMeta,
            });
            if (resolveChatLanguage(char.chatLanguage).translating) {
                // 不擋這一輪收尾：氣泡先出來，譯文翻好再補上（翻不成的氣泡下面會有「點一下再翻」）。
                // 先寫再翻全部翻；順便翻只補沒帶到譯文的語音條（postTranslateRecentReplies 裡分）
                void postTranslateRecentReplies(lineArgOf(char), replyStoredFrom, char.chatLanguage, apiConfig)
                    .then(async () => setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200)))
                    .catch(() => {});
            }
            // 最後一批正式消息已交給 setMessages；同一輪更新撤掉預覽，不再逐條補彈。
            setStreamingBubbles([]);
            setStreamingThinking('');

            // 到這裡說明正文已成功落庫。失敗 / 中斷不會經過；重擲是替換舊回合，不重複扣壽命。
            if (!skipEmotionInjection) {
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
            }

            // 本地路徑回覆已全部落庫。OSContext 監聽這個事件 bump lastMsgTimestamp——
            // 當前掛載的 Chat（可能是切走又切回後新 mount 的實例，本閉包的 setMessages
            // 對它已失效）會重新 reloadMessages；用戶不在該會話時補未讀 + toast。
            // 即時對話路徑不發：它的落庫回落走 'active-msg-received'（activeMsgRuntime）。
            announceChatGen(CHAT_GEN_EVENTS.replyArrived, { charId: char.id, charName: char.name, ...(lineOf(char).personaKey ? { personaKey: lineOf(char).personaKey } : {}) });

            // 防穿幫閘：僅當這輪請求真的成功、回執確實進了模型上下文併產出已落庫的
            // 回覆，才標記已告知；失敗/中斷路徑不標，下輪重新注入（回執不丟）。
            // 放在 try 成功尾部（回覆已 applyAssistantPostProcessing 落庫），與 catch/finally 互斥；
            // 即時對話路徑在上方已 return，這裡只覆蓋本地 fetch 路徑。
            if (amsg2ExpiredIds.length) {
                void ActiveMsgStore.markExpiredNoticesNotified(cloudCharId(char), amsg2ExpiredIds);
            }

        } catch (e: any) {
            // 注意: 這個 catch 兜的是「拿到 API 響應之後」的整條後處理管線 (applyAssistantPostProcessing,
            // 13 步)。這裡拋錯多半不是網絡問題, 而是解析/正則/落庫異常。別再叫"連接中斷"誤導排查。
            const errMsg = e?.message || String(e);
            // 瑞一杯模式下報錯: 大概率是聊天模型/中轉不支持 function calling(tools) → 帶 tools 一發就 400。
            // 在 APK 裡看不到控制台, 這裡把完整原因 + 解法存成可讀消息, 方便排查。
            if (luckinChatRef?.current?.active && /\b400\b|tool|function[_\s-]?call/i.test(errMsg)) {
                await DB.saveMessage({
                    ...lineMsgFields(char), role: 'system', type: 'text',
                    content: `[瑞一杯失敗] ${errMsg}\n\n大概率是你當前聊天用的「模型/中轉」不支持函數調用(function calling / tools)——瑞一杯靠角色自己調工具點單, 模型不支持就會直接報 400。\n解決: 換一個支持 tools 的模型/中轉 (如官方 OpenAI / Claude / 多數主流中轉)。\n另外確認: APK 是全新存儲, 你的聊天 API 配置(密鑰/地址/模型)在 APK 裡填好了嗎?`,
                });
            } else {
                await DB.saveMessage({ ...lineMsgFields(char), role: 'system', type: 'text', content: `[回覆處理失敗: ${errMsg}]` });
            }
            setMessages(await DB.getRecentMessagesByCharId(lineArgOf(char), 200));
        } finally {
            releaseReply();
            setLocalTyping(false);
            KeepAlive.stop();
            // 本輪生成結束（成功/失敗/中斷都經過）→ 停止本地續租；遠端靠 45s TTL 自然失效。
            // 未開過租約（即時對話 / 非 amsg2 角色）時是冪等 no-op。
            stopAmsgChatPresence(cloudCharId(char));
            // 全局橫幅熄滅（成功/失敗/即時對話均經過這裡；OSContext 同時借它兜底刷新，
            // 覆蓋 catch 裡落庫的錯誤系統消息）。
            announceChatGen(CHAT_GEN_EVENTS.replyEnd, { charId: char.id, charName: char.name });
            setStreamingBubbles([]);  // 錯誤/中斷路徑兜底清預覽
            setStreamingThinking('');
            setStreamingHandoverIds([]);
            setRecallStatus('');
            setSearchStatus('');
            setDiaryStatus('');
            setXhsStatus('');

            // 滿血主動消息：一輪聊完把該角色標髒，fire_pack 隨即批量同步到 worker 的
            // client_state（未配 amsg2 任務的角色在 markDirty 內直接忽略，零成本）。
            // 本輪角色自己排過任務時 char 快照上的清單已經過期，得用工具會話裡的最新那份
            // 打髒——否則本輪新建的首個任務過不了 markDirty 的 hasActiveAiTask 門，
            // fire_pack 會停在排程那一刻、少掉角色排完之後說的這段。
            // 即時對話受理成功那一輪跳過：那次 POST 已經把這一輪的 fire_pack（還多帶了
            // chat 段）傳上去了，這裡再打髒就是同樣的內容再走一趟網絡。
            if (!instantChatAccepted) {
                markAmsgStateDirty({
                    char: { ...char, activeMsg2Config: amsg2Session.getConfig() },
                    userProfile, groups, realtimeConfig,
                });
            }

            // Memory Palace — 後台緩衝區處理（不阻塞 UI，內部有併發鎖）
            // 使用全局配置（memoryPalaceConfig）。lightLLM 未配置時回退主 apiConfig；
            // embedding 因端點類型特殊（/embeddings），不做回退，必須顯式配置。
            const mpEmb = memoryPalaceConfig?.embedding;
            const mpLLMConfigured = memoryPalaceConfig?.lightLLM;
            const mpLLM = (mpLLMConfigured?.baseUrl)
                ? mpLLMConfigured
                : { baseUrl: apiConfig.baseUrl, apiKey: apiConfig.apiKey, model: apiConfig.model };
            // 讀 ref 拿到最新的 char 狀態；同 id 才信任，否則保守跳過（用戶已經切角色了）
            const liveChar = charRef.current?.id === char.id ? charRef.current : null;
            if (liveChar?.memoryPalaceEnabled && mpEmb?.baseUrl && mpEmb?.apiKey && mpLLM.baseUrl) {
                const charName = char.name;
                // 不再預置"正在回味"狀態：pipeline 會在水位線未到時立刻 skip，
                // 預置狀態會讓"沉思"指示器一閃讓用戶誤以為在幹活。
                // onProgress 在 pipeline 真正進入處理路徑後（過完 hot_zone/threshold 檢查）
                // 才首次觸發 setMemoryPalaceStatus，這樣 skip 路徑下指示器不會亮。

                // 緩衝區處理（LLM提取 + Embedding向量化）
                const recentMsgs = await DB.getRecentMessagesByCharId(lineArgOf(char), 50);
                processNewMessagesWithAutoArchive(recentMsgs, char.id, charName, mpEmb, mpLLM, userProfile?.name || '', false, (stage) => {
                        setMemoryPalaceStatus(stage);
                    })
                    .then(async (pipelineResult) => {
                        // pipeline 跑的過程中用戶可能又關掉了宮殿，跑完後所有"額外動作"
                        // （autoArchive 寫 char.memories / 50 輪認知消化的 LLM 調用）都要再 check 一次。
                        const liveAfter = charRef.current?.id === char.id ? charRef.current : null;
                        if (!liveAfter?.memoryPalaceEnabled) return;

                        // 顯示結果讓用戶看到
                        if (pipelineResult && pipelineResult.stored > 0) {
                            setMemoryPalaceResult(pipelineResult);
                        }

                        // 全自動記憶雙寫已由統一封裝完成，React 外的入口也不會再漏接返回值。
                        // 輪數計數 + 自動認知消化（每50輪觸發一次）
                        const shouldAutoDigest = incrementDigestRound(char.id);
                        if (shouldAutoDigest) {
                            console.log(`🧠 [AutoDigest] 已達 50 輪，自動觸發認知消化...`);
                            setMemoryPalaceStatus(`${charName}閉上眼睛，開始整理內心…`);
                            const persona = [char.systemPrompt || '', char.worldview || ''].filter(Boolean).join('\n');
                            const result = await runCognitiveDigestion(
                                char.id, charName, persona, mpLLM, false, userProfile?.name, mpEmb,
                                // 消化鏈路可能含多次 LLM 調用（審視→歷史回填續傳→門牌整理），
                                // 實時刷狀態條讓用戶知道後台在幹活、別急著關頁面
                                (stage) => setMemoryPalaceStatus(`${charName}${stage}`),
                            );
                            if (result) {
                                // 自我領悟不再追加到 char.selfInsights（只進不出的舊常駐層）——
                                // 歸宿已改為 self_room 門牌（digestion 內部提交），這裡只負責彈窗昭告
                                const total = result.resolved.length + result.deepened.length + result.faded.length +
                                    result.fulfilled.length + result.disappointed.length + result.internalized.length +
                                    result.synthesizedUser.length + result.selfInsights.length + result.selfConfused.length +
                                    (result.worries?.length || 0) + (result.aspirations?.length || 0) + (result.distilled?.length || 0);
                                if (total > 0) {
                                    setLastDigestResult(result);
                                }
                            }
                        }
                    })
                    .catch(e => { console.error('❌ [MemoryPalace] 後台處理異常:', e.message); addToast('記憶整理失敗', 'error'); })
                    .finally(() => {
                        // 如果狀態文本包含"完成"，先讓用戶看到再清除
                        const current = memoryPalaceStatusRef.current;
                        if (current && current.includes('完成')) {
                            addToast(current, 'success');
                        }
                        setMemoryPalaceStatus('');
                    });
            }

            // 意識流進化現在由副 API 的情緒評估同輪產出（innerState 字段），
            // 不再需要獨立的後台 API 調用，也不再分散主 API 注意力。
        }
    };



    // ─── Proactive Messaging Controls ───
    // NOTE: The actual proactive trigger handler is registered globally in OSContext
    // so it works even when Chat is not open. These are just start/stop helpers.

    const startProactiveChat = (intervalMinutes: number, maxIntervalMinutes?: number) => {
        if (!char) return;
        // 關係線：每條線各自一個排程（非主線用 lineScheduleId），到點由 OSContext 拆回是哪條線
        ProactiveChat.start(lineScheduleId(lineOf(char)), intervalMinutes, maxIntervalMinutes);
    };

    const stopProactiveChat = () => {
        if (!char) return;
        ProactiveChat.stop(lineScheduleId(lineOf(char)));
    };

    const isProactiveActive = char ? ProactiveChat.isActiveFor(lineScheduleId(lineOf(char))) : false;

    return {
        isTyping,
        streamingBubbles,
        streamingThinking,
        streamingHandoverIds,
        recallStatus,
        searchStatus,
        diaryStatus,
        xhsStatus,
        emotionStatus,
        memoryPalaceStatus,
        memoryPalaceResult,
        setMemoryPalaceResult,
        lastDigestResult,
        setLastDigestResult,
        lastTokenUsage,
        tokenBreakdown,
        setLastTokenUsage, // Allow manual reset if needed
        triggerAI,
        startProactiveChat,
        stopProactiveChat,
        isProactiveActive,
        lastSystemPrompt,
        evolvedNarrative,
    };
};
