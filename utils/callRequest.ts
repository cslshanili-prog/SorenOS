/**
 * 電話組請求（CallApp 送出去的那一串，和角色頁「上下文」統計共用，plans/context-insight.md）。
 *
 * 跟聊天、見面同一條歷史管線（ChatPrompts.buildMessageHistory）：[聊天] [通話] [約會] 三種來源按時間
 * 順序注入；現場這句帶 [通話] 標。系統段照 buildCallPromptParts，選了自訂預設照預設組；羈絆的關係底線貼最後。
 * 視訊那幾段（動作白名單、攝像頭情緒、快照）是畫面上現抓的，由 CallApp 先備好傳進來。
 */
import { prepareMeetingHistory } from './meetingHistoryView';
import type { CharacterProfile, UserProfile } from '../types';
import { DB } from './db';
import { ChatPrompts } from './chatPrompts';
import { ContextBuilder, type CoreContextSections } from './context';
import { loadCharacterContextMessages } from './chatContextRange';
import { injectMemoryPalace } from './memoryPalace/pipeline';
import { prepareInspectRecall } from './memoryPalace/inspectRecall';
import { buildCallPromptParts, type CallMode, type CallPromptSegments } from './callPrompt';
import { assembleCallPresetParts, buildCallPresetSlots, loadCallPresetDoc } from './callPresetSession';
import { appendBeforePrefill } from './presetPrefill';
import { presetThinkingEntry, presetThinkingLock } from './presetThinking';
import { EMPTY_OTHER_CHATS, loadOtherChats, otherChatsText, type OtherChatsBlocks } from './otherChatsContext';
import { resolveCharTimeZone } from './timezone';
import { buildThinkingChainPrompt } from './thinkingChainPrompt';
import { buildTriggeredLinesPrompt } from './fixedLines';
import { injectWorldbookDepthEntries, resolveWorldbookDepthEntries } from './worldbook';
import { withGlobalWorldbooks } from './globalWorldbooks';
import { bondForChar } from './bond/registry';
import { bondFinalLock } from './bond/prompt';
import { attachSnapshotToLatestUserMessage, USER_CAMERA_SNAPSHOT_SYSTEM_NOTE } from './userCameraSnapshot';
import type { callLanguagePlan } from './chatLanguage';
import { chatMemoryTime, describeClockNote } from './dateStoryTime';
import { chatHistoryTimeOptionsFor, chatMemoryTimeFor } from './lineStoryTimeLoad';
import { callInputStamp, callNow, callPromptTimeOptions, callTimeOf, type CallTime } from './callTime';

type CallMessage = { role: string; content: any };

export interface CallRequestInput {
    char: CharacterProfile | null;
    userProfile: UserProfile;
    /** 你這一輪說的話 */
    input: string;
    /** 重說時跳過的那則（已經在庫裡） */
    skipDbId?: number;
    /** 摸頭像這類動作的現場描述（buildPendingAvatarTouchContext），沒有就空字串 */
    touchContext?: string;
    voiceLang?: string;
    callMode: CallMode;
    languagePlan?: ReturnType<typeof callLanguagePlan>;
    /** 視訊才有：模型動作提示、攝像頭情緒、這一輪的快照（data URL） */
    avatarPerformancePrompt?: string;
    userCameraEmotionContext?: string;
    userCameraSnapshot?: string;
    /** 只看不送：不做記憶宮殿召回（門牌照讀），另外交出各段原文。char 會被改寫，給副本 */
    inspect?: boolean;
}

export interface CallRequestInspection {
    core: CoreContextSections;
    segments: CallPromptSegments;
    thinkingPrompt: string;
    /** 預設自帶思考條目時鎖在最後的那行；沒有＝空字串 */
    thinkingLock: string;
    fixedLineNote: string;
    video: string;
    bondLock: string;
    /** 歷史＋本輪（還沒插深度條目） */
    history: CallMessage[];
    presetActive: boolean;
    /** 在別處聊過的（近期群聊、角色私聊；utils/otherChatsContext.ts） */
    others: OtherChatsBlocks;
}

export interface CallRequest {
    /** 第一次送出去的那串（有快照就帶快照） */
    requestMessages: CallMessage[];
    /** 模型不收圖時退回的純文字那串 */
    textOnlyMessages: CallMessage[];
    systemPrompt: string;
    baseSystemPrompt: string;
    /** 照預設或內建，把系統段和對話接起來（羈絆底線貼最後） */
    compose: (nextMessages: CallMessage[], nextSystemPrompt: string) => CallMessage[];
    /**
     * 選的預設自帶思考條目（utils/presetThinking.ts）：思考歸預設管——不送心象規則、最後鎖格式行，
     * 心象卡片只放標籤裡的內容（parseCallAssistantMessage 的 presetOwned）
     */
    presetThinking: boolean;
    inspection?: CallRequestInspection;
}

/**
 * 歷史：跟聊天、見面同一條管線；現場這句帶 [通話] 標與時間空檔提示。
 * 時間照這條線的私聊時鐘（utils/callTime.ts）：記錄的時間戳照私聊換（見面裡說的照那場見面），
 * 現場這句的時間戳、「隔了多久」也照同一把尺；時間感知「不知道」的角色不標、不說隔多久。
 */
export async function buildCallHistoryMessages(
    char: CharacterProfile | null,
    userProfile: UserProfile,
    input: string,
    skipDbId?: number,
    touchContext = '',
    time?: CallTime,
): Promise<CallMessage[]> {
    if (!char?.id) return [{ role: 'user', content: input }];
    const t = time ?? callTimeOf(char);
    const [allMsgs, emojis, historyTimeOpts] = await Promise.all([
        loadCharacterContextMessages(char),
        DB.getEmojis().catch(() => []),
        chatHistoryTimeOptionsFor(char, t.realNow).catch(() => ({})),
    ]);
    const filtered = await prepareMeetingHistory(allMsgs.filter(m => !(skipDbId && m.id === skipDbId)), char, userProfile?.name);
    const { apiMessages } = ChatPrompts.buildMessageHistory(
        filtered, Math.max(1, filtered.length), char, userProfile || ({} as any), emojis, undefined, historyTimeOpts,
    );
    const lastMsg = filtered[filtered.length - 1];
    const timeGapHint = callTimeGapHint(t, lastMsg, historyTimeOpts);
    // 現場這句也帶上與歷史一致的 [通話] 標——裸著的輸入容易被模型接到
    // 最近的 [聊天] 線程上，通話裡剛說的反而被忘掉。
    const inputWithTouch = touchContext
        ? `${touchContext}\n\n[用戶本輪說的話]\n${input}`
        : input;
    const taggedInput = `${callInputStamp(t)}[通話] ${inputWithTouch}`;
    const finalInput = timeGapHint ? `${taggedInput}\n\n${timeGapHint}` : taggedInput;
    return [...apiMessages, { role: 'user', content: finalInput }];
}

type HistoryTimeOpts = Awaited<ReturnType<typeof chatHistoryTimeOptionsFor>>;

/** 「距離上一條消息多久」：上一則照這條線的時間線換過、現在照私聊的時鐘；時間停著或角色不知道時間就不說 */
function callTimeGapHint(t: CallTime, lastMsg: Parameters<typeof ChatPrompts.getTimeGapHint>[0], opts: HistoryTimeOpts): string {
    if (!lastMsg || t.level === 'none' || opts.skipTimeGapHint) return '';
    const at = typeof lastMsg.timestamp !== 'number' ? lastMsg.timestamp
        : opts.mapMessageTime ? opts.mapMessageTime(lastMsg)
        : opts.mapTimestamp ? opts.mapTimestamp(lastMsg.timestamp)
        : lastMsg.timestamp;
    return ChatPrompts.getTimeGapHint({ ...lastMsg, timestamp: at }, callNow(t), t.tz, t.level === 'coarse');
}

export async function buildCallRequest(req: CallRequestInput): Promise<CallRequest> {
    const { char, userProfile, input, callMode } = req;
    const userName = userProfile?.name?.trim() || '用戶';
    // 這條線的私聊時鐘：這一輪所有的「現在」都照它（同一刻算一次，歷史、系統段、記憶才對得上）
    const time = char ? callTimeOf(char) : null;
    const clock = time?.clock ?? null;
    if (char) {
        if (req.inspect) await prepareInspectRecall(char, userProfile?.name);
        else {
            // 召回的日期、「約幾天前的事」照私聊的時鐘說、見面來的照那場見面（跟私聊同一份，utils/storyTimeMap.ts）
            const storyTime = await chatMemoryTimeFor(char, time!.realNow).catch(() => undefined);
            await injectMemoryPalace(char, await loadCharacterContextMessages(char), undefined, undefined, storyTime ? { storyTime } : undefined);
        }
    }
    // 歷史先建好：世界書關鍵詞要掃它，「聊天記錄指定深度」的條目也要插進它
    // 在別處聊過的（近期群聊、角色私聊）一起讀：跟私聊同一份，電話裡才不會忘了角色私聊剛交代的事
    const [messages, others] = await Promise.all([
        buildCallHistoryMessages(char, userProfile, input, req.skipDbId, req.touchContext || '', time ?? undefined),
        char ? loadOtherChats(char, userProfile, { scene: 'call' }).catch(() => EMPTY_OTHER_CHATS) : Promise.resolve(EMPTY_OTHER_CHATS),
    ]);
    const otherChats = otherChatsText(others);
    // conversational：通話是實時對話，時間塊補那句語境框定（見 buildTimeAwarenessBlock）。
    // 角色塊連各段一起拿：選了自訂預設（plans/preset-library.md 第 3a 批）時要分別放進 ST 佔位
    // 時間跟私聊同一套：現在照私聊的時鐘、對方所在地的時區那句、記憶的日期照時鐘換、自定義的時間不報節假日
    const core = char
        ? ContextBuilder.buildCoreContextWithSections(char, userProfile, true, undefined, undefined, {
            conversational: true,
            worldbookMessages: messages,
            // 固定台詞下面自己放（fixedLineNote），角色塊不再放一份
            ownFixedLines: true,
            ...(clock ? { now: clock.now, clockNote: describeClockNote(clock) } : {}),
            ...(userProfile?.timezone ? { userTz: userProfile.timezone } : {}),
            ...(clock?.custom ? { skipUserHoliday: true } : {}),
            memoryTime: chatMemoryTime(char, time!.realNow),
        })
        : null;
    const callParts = char
        ? buildCallPromptParts(userName, char.name, core!.text + otherChats, req.voiceLang || undefined, callMode, resolveCharTimeZone(char), req.languagePlan, callPromptTimeOptions(time!))
        : buildCallPromptParts(userName, undefined, undefined, req.voiceLang || undefined, callMode);
    const callPreset = char ? await loadCallPresetDoc(char, userProfile) : null;
    // 預設自帶思考條目＝思考歸預設管（跟私聊同一套，utils/presetThinking.ts）：心象的腦內嘟囔規則和追加要求不送，
    // 最後鎖一行格式（心象開不開都送）；沒選預設或預設沒有這種條目時一字不差
    const presetThinking = callPreset ? presetThinkingEntry(callPreset.prompts) : null;
    const thinkingLock = presetThinking ? presetThinkingLock(presetThinking, userName) : '';
    const thinkingPrompt = char?.showThinkingChain && !presetThinking
        ? [
            buildThinkingChainPrompt(char.name, userName),
            char.thinkingChainCustomPrompt?.trim()
                ? `【用戶追加的 THINKING 要求】\n${char.thinkingChainCustomPrompt.trim()}`
                : '',
        ].filter(Boolean).join('\n\n')
        : '';
    // 固定台詞：對方這句踩中了就這一輪原樣說出（見 utils/fixedLines.ts）
    const fixedLineNote = char ? buildTriggeredLinesPrompt(char, input, userName) : '';
    const avatarPerformancePrompt = req.avatarPerformancePrompt || '';
    const userCameraEmotionContext = req.userCameraEmotionContext || '';
    const userCameraSnapshot = req.userCameraSnapshot || '';
    const baseSystemPrompt = [
        callParts.text,
        avatarPerformancePrompt,
        userCameraEmotionContext,
        thinkingPrompt,
        fixedLineNote,
    ].filter(Boolean).join('\n\n');
    const systemPrompt = [baseSystemPrompt, userCameraSnapshot ? USER_CAMERA_SNAPSHOT_SYSTEM_NOTE : '']
        .filter(Boolean)
        .join('\n\n');
    // 深度條目在貼完快照之後再插：快照要貼在用戶本輪的話上，
    // 不能讓插進來的 user 角色條目頂掉「最後一條 user 消息」的位置
    const depthEntries = char
        ? resolveWorldbookDepthEntries(withGlobalWorldbooks(char.mountedWorldbooks), messages, char.name, userName)
        : [];
    const textOnlyMessages = injectWorldbookDepthEntries(messages, depthEntries);
    const requestMessages = userCameraSnapshot
        ? injectWorldbookDepthEntries(attachSnapshotToLatestUserMessage(messages, userCameraSnapshot), depthEntries)
        : textOnlyMessages;
    // 選了自訂預設：照預設組（快照那一輪多帶快照說明）；沒選照舊「一則 system＋通話記錄」
    // 羈絆的關係底線（友情、親情）：貼在最後，預設蓋不掉（plans/bond-batch1.md 2.2）
    const bondLock = char ? bondFinalLock(bondForChar(char), userName) : '';
    const composeInner = (nextMessages: CallMessage[], nextSystemPrompt: string): { list: CallMessage[]; prefill?: CallMessage } => {
        if (!callPreset || !core || !char) return { list: [{ role: 'system', content: nextSystemPrompt }, ...nextMessages] };
        const withSnapshot = nextSystemPrompt !== baseSystemPrompt;
        const slots = buildCallPresetSlots({
            core: core.sections,
            segments: callParts.segments,
            video: [avatarPerformancePrompt, userCameraEmotionContext, withSnapshot ? USER_CAMERA_SNAPSHOT_SYSTEM_NOTE : ''].filter(Boolean).join('\n\n'),
            modes: thinkingPrompt,
            fixedLine: fixedLineNote,
            others: otherChats,
        });
        const built = assembleCallPresetParts({ doc: callPreset, slots, history: nextMessages, char, userName });
        return { list: built.messages as CallMessage[], ...(built.prefill ? { prefill: built.prefill as CallMessage } : {}) };
    };
    const compose = (nextMessages: CallMessage[], nextSystemPrompt: string): CallMessage[] => {
        const { list, prefill } = composeInner(nextMessages, nextSystemPrompt);
        // 格式行在羈絆底線之前（跟私聊一樣），兩行都是預設蓋不掉的
        const tail: CallMessage[] = [
            ...(thinkingLock ? [{ role: 'system', content: thinkingLock }] : []),
            ...(bondLock ? [{ role: 'system', content: bondLock }] : []),
        ];
        // 預設有預填時兩行插在它前面，預填留在最後（utils/presetPrefill.ts）
        return appendBeforePrefill(list, tail, prefill);
    };
    return {
        requestMessages,
        textOnlyMessages,
        systemPrompt,
        baseSystemPrompt,
        compose,
        presetThinking: !!presetThinking,
        ...(req.inspect && core ? {
            inspection: {
                core: core.sections,
                segments: callParts.segments,
                thinkingPrompt,
                thinkingLock,
                fixedLineNote,
                video: [avatarPerformancePrompt, userCameraEmotionContext].filter(Boolean).join('\n\n'),
                bondLock,
                history: messages,
                presetActive: !!callPreset,
                others,
            },
        } : {}),
    };
}
