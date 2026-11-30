/**
 * 角色頁「上下文」統計：拿真的組提示詞那條路只看不送跑一次（plans/context-insight.md）。
 * 私聊走 buildChatRequestPayload（inspect），日程走 buildSchedulePrompt（inspect）；都不叫模型、
 * 不做記憶宮殿召回、不連網抓天氣新聞。分類與計算在 utils/contextInsight.ts。
 */
import type { APIConfig as ApiConfig, CharacterProfile, GroupProfile, UserProfile } from '../types';
import { DB } from './db';
import { buildChatRequestPayload } from './chatRequestPayload';
import { loadCharacterContextRange, type ContextRangeSnapshot } from './chatContextRange';
import { buildSchedulePrompt, personTodayKey } from './scheduleGenerator';
import { charSchedulePerson } from './schedulePerson';
import { globalWorldbookEntries, withGlobalWorldbooks } from './globalWorldbooks';
import { inspectWorldbookRows, summarizeChatInsight, summarizeScheduleInsight, type ContextInsight, type HistoryInsight, type LoggedCall } from './contextInsight';

/** 副本：組提示詞會把召回結果寫在角色身上，不能動到畫面上那份 */
const copyOf = (char: CharacterProfile): CharacterProfile => ({ ...char });

const historyMeta = (range: ContextRangeSnapshot): Omit<HistoryInsight, 'chars' | 'sources'> => ({
    count: range.messages.length,
    firstId: range.messages[0]?.id,
    lastId: range.messages[range.messages.length - 1]?.id,
    mode: range.mode,
    hwm: range.hwm,
    userStartMessageId: range.userStartMessageId,
});

const globalIds = () => new Set(globalWorldbookEntries().map(b => b.id));

/** 私聊：跟 useChatAI 送出去那份同一條路（這條線、這個角色現在的設定） */
export async function inspectChatContext(char: CharacterProfile, userProfile: UserProfile, deps: { groups: GroupProfile[]; apiConfig: ApiConfig }): Promise<ContextInsight> {
    const c = copyOf(char);
    const range = await loadCharacterContextRange(c);
    const [emojis, categories] = await Promise.all([DB.getEmojis().catch(() => []), DB.getEmojiCategories().catch(() => [])]);
    const payload = await buildChatRequestPayload({
        char: c, userProfile, groups: deps.groups, emojis, categories,
        historyMsgs: range.messages,
        contextLimit: Math.max(1, range.messages.length),
        contextHighWaterMark: range.hwm,
        chatLanguage: c.chatLanguage,
        htmlMode: { enabled: !!(c as any).htmlModeEnabled, customPrompt: (c as any).htmlModeCustomPrompt },
        thinkingChain: { enabled: !!(c as any).showThinkingChain, customPrompt: (c as any).thinkingChainCustomPrompt },
        visionApiConfig: deps.apiConfig.visionApi,
        imageGenConfig: deps.apiConfig.imageGenConfig,
        libraryPhotos: true,
        recallEntryPoint: 'chat_app',
        inspect: true,
    });
    const ins = payload.inspection;
    const books = withGlobalWorldbooks(c.mountedWorldbooks);
    // 角色設定裡的世界書照最近的聊天掃關鍵詞（跟 buildSystemPromptParts 一樣），深度條目照送出去的那串掃
    const worldbook = inspectWorldbookRows(books, range.messages, c.name, userProfile.name, globalIds());
    if (!ins) {
        // 開發開關把組提示詞整個跳過了：只剩聊天記錄
        return summarizeChatInsight({
            fullMessages: payload.fullMessages, core: {} as any, segments: {} as any, modesBlock: '', liveExtras: '', bondLock: '',
            historyMessages: payload.cleanedApiMessages, worldbook, history: historyMeta(range), rawHistory: range.messages,
        });
    }
    return summarizeChatInsight({
        fullMessages: payload.fullMessages,
        core: ins.parts.coreSections,
        segments: ins.parts.segments,
        modesBlock: ins.modesBlock,
        liveExtras: ins.liveExtras,
        bondLock: ins.bondLock,
        historyMessages: payload.cleanedApiMessages,
        worldbook,
        history: historyMeta(range),
        rawHistory: range.messages,
        presetActive: payload.flags.chatPresetActive,
    });
}

/** 生成當日日程：跟 generateScheduleFor 同一條路（角色那邊的今天） */
export async function inspectScheduleContext(char: CharacterProfile, userProfile: UserProfile): Promise<ContextInsight> {
    const c = copyOf(char);
    const person = charSchedulePerson(c);
    const range = await loadCharacterContextRange(c);
    const build = await buildSchedulePrompt(person, userProfile, { dateKey: personTodayKey(person) }, { inspect: true });
    const ctx = build.charContext!;
    const worldbook = inspectWorldbookRows(withGlobalWorldbooks(c.mountedWorldbooks), ctx.historyMessages, c.name, userProfile.name, globalIds());
    return summarizeScheduleInsight({
        prompt: build.prompt,
        core: ctx.sections,
        chatHistoryBlock: ctx.chatHistoryBlock,
        extra: build.extra,
        worldbook,
        history: historyMeta(range),
        rawHistory: ctx.historyMessages,
    });
}

/** API 調用記錄（反推 token 比例、找上一次真的送出去的那筆） */
export async function loadLoggedCalls(): Promise<LoggedCall[]> {
    try { return (await DB.getApiCallLog()) as LoggedCall[]; } catch { return []; }
}
