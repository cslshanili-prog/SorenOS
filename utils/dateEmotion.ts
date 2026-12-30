/**
 * 見面「線下情緒獨立」（plans/offline-date-redesign.md「情緒」）。
 *
 * 關著（預設）：見面跟私聊共用一份情緒（角色身上的 activeBuffs／buffInjection）。每則見面回覆也評估一次，
 *   寫回同一份（2026-12-05 用戶回報：以前關著時見面不評估，情緒一直停在私聊那時候）；
 *   不出小屋動態、不結算親近與信任、心聲不記到私聊訊息上，只更新角色名片的「此刻心聲」
 * 開著：情緒跟著這場故事走，存在 DateStory.emotion：
 * - 故事還沒有自己那份（剛開、剛打開開關）就從私聊此刻那份接過來；見面第一則回覆評估完，就各走各的
 * - 每則見面回覆落庫後跑一次情緒評估（同一套提示詞、同一個情緒 API、同一套褪色），結果只寫進故事，
 *   不動私聊那份、不出小屋動態、不寫內心獨白緩存
 * - 見面畫面的情緒小字、面板、送出去的提示詞都讀故事那份；面板裡刪條、改總結、重置也只動故事那份
 * - 開新故事就重新從私聊接一次；關掉開關，故事那份留著不用
 */

import type { CharacterProfile, DateStory, UserProfile } from '../types';
import type { ApiMessage } from './datePrompts';
import {
    announceEmotionFailed, INNER_STATE_CACHED_EVENT, landEmotionOnCharacter, lastInnerStateKey, parseEmotionEvalOutput, settleEmotionEval,
    type EmotionState,
} from './emotionApply';
import { isScheduleFeatureOn } from './scheduleFeature';
import { isEmotionEvalSkipped } from './devDebug';
import { patchDateStory } from './dateStory';
import { resolveCharacterMeterApi } from './characterApi';
import type { ApiLike } from './apiCenter';
import { landAffinityFromEval, runAffinityOnlyEval } from './affinity/evalRun';
import { dateEmotionTime } from './emotionDecay';
import { emotionLineKey } from './emotionLine';

/** 這一份總結寫的時候在跟哪幾張卡說話（utils/emotionLine.ts）：給了照給的，沒給照角色那條線 */
const writtenKeysFor = (char: CharacterProfile, keys?: string[]): string[] => {
    if (keys) return keys;
    const key = emotionLineKey(char);
    return key ? [key] : [];
};

export const isDateEmotionIndependent = (char: Pick<CharacterProfile, 'dateEmotionIndependent'>): boolean =>
    char.dateEmotionIndependent === true;

export const chatEmotionState = (char: Pick<CharacterProfile, 'activeBuffs' | 'buffInjection' | 'buffInjectionAt' | 'buffInjectionFrom'>): EmotionState => ({
    activeBuffs: char.activeBuffs || [],
    buffInjection: char.buffInjection || '',
    buffInjectionAt: char.buffInjectionAt,
    ...(char.buffInjectionFrom ? { buffInjectionFrom: char.buffInjectionFrom } : {}),
});

/** 見面這一刻用的情緒；沒開獨立（或沒有故事）回 null＝照私聊那份 */
export const dateEmotionState = (char: CharacterProfile, story: DateStory | null | undefined): EmotionState | null =>
    isDateEmotionIndependent(char) && story ? (story.emotion ?? chatEmotionState(char)) : null;

/** 角色換上見面那份情緒（送提示詞、評估、畫面都用這個） */
export const withStoryEmotion = (char: CharacterProfile, story: DateStory | null | undefined): CharacterProfile => {
    const state = dateEmotionState(char, story);
    return state ? { ...char, ...state } : char;
};

/**
 * 好幾個人的見面裡某位角色這一刻的情緒（plans/meeting-merge.md 第 5 節）：主角照 dateEmotionState；
 * 其他人開了「線下情緒獨立」讀 story.emotions[自己]，還沒有就從私聊那份起；沒開獨立回 null＝照私聊那份。
 */
export const meetingEmotionState = (char: CharacterProfile, story: DateStory | null | undefined): EmotionState | null => {
    if (!story || char.id === story.charId) return dateEmotionState(char, story);
    return isDateEmotionIndependent(char) ? (story.emotions?.[char.id] ?? chatEmotionState(char)) : null;
};

/** 好幾個人的見面：角色換上自己在這場的情緒 */
export const withMeetingEmotion = (char: CharacterProfile, story: DateStory | null | undefined): CharacterProfile => {
    const state = meetingEmotionState(char, story);
    return state ? { ...char, ...state } : char;
};

/** 見面跑不跑情緒評估：情緒系統本身開著就跑（跟私聊同一道閘）；開不開獨立只決定寫到哪一份 */
export const shouldEvaluateDateEmotion = (char: CharacterProfile): boolean =>
    !!char.emotionConfig?.enabled && isScheduleFeatureOn(char);

const textOf = (content: unknown): string => {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.filter((part: any) => part?.type === 'text').map((part: any) => part.text || '').join('\n');
    return '';
};

/**
 * 這輪送出去的 messages 拆成評估要的兩段：開頭連續的 system（系統提示）＋其餘（對話，後面接上這則回覆）。
 * 預設的 assistant 預填不算對話，拿掉。
 */
export const splitForEmotionEval = (messages: ApiMessage[], reply: string): { systemPrompt: string; history: ApiMessage[] } => {
    let head = 0;
    while (head < messages.length && messages[head].role === 'system') head++;
    const rest = messages.slice(head);
    if (rest.length && rest[rest.length - 1].role === 'assistant') rest.pop();
    return {
        systemPrompt: messages.slice(0, head).map(m => textOf(m.content)).filter(t => t.trim()).join('\n\n'),
        history: [...rest, ...(reply.trim() ? [{ role: 'assistant', content: reply }] : [])],
    };
};

/** 評估結果落進故事；故事還沒有自己那份就以 seed（私聊當時那份）為底 */
export const applyDateEmotionRaw = async (raw: string, char: CharacterProfile, storyId: string, keys?: string[]): Promise<null> => {
    const result = parseEmotionEvalOutput(raw);
    if (!result) {
        announceEmotionFailed(char, '見面的情緒評估輸出不是可解析的 JSON（模型掉格式，可換個評估模型試試）');
        return null;
    }
    const seed = chatEmotionState(char);
    await patchDateStory(storyId, prev => {
        // 哪些已淡掉照這場見面的時鐘判斷（utils/emotionDecay.ts）
        const next = settleEmotionEval(result, prev.emotion ?? seed, dateEmotionTime(char, prev), writtenKeysFor(char, keys));
        return next ? { emotion: next } : {};
    });
    return null;
};

/**
 * 沒開獨立：評估結果寫回角色身上那一份（跟私聊共用）。
 * 跟私聊的 applyEmotionEvalRaw 差在：不出小屋動態（那會落進私聊）、不結算親近與信任、心聲不記到私聊訊息上。
 */
export const applySharedDateEmotionRaw = async (
    raw: string, char: CharacterProfile, story?: DateStory | null, timeChar: CharacterProfile = char,
    /** 寫的時候在跟哪幾張卡說話（好幾個你同場的見面給在場、它認識的那幾張）；沒給照 char 那條線 */
    keys?: string[],
): Promise<null> => {
    const result = parseEmotionEvalOutput(raw);
    if (!result) {
        announceEmotionFailed(char, '見面的情緒評估輸出不是可解析的 JSON（模型掉格式，可換個評估模型試試）');
        return null;
    }
    const innerState = typeof result.innerState === 'string' ? result.innerState.trim() : '';
    if (innerState) {
        try { localStorage.setItem(lastInnerStateKey(char.id), innerState); } catch { /* ignore */ }
        try { window.dispatchEvent(new CustomEvent(INNER_STATE_CACHED_EVENT, { detail: { charId: char.id, innerState } })); } catch { /* 沒有 window（測試）就算了 */ }
    }
    if (!settleEmotionEval(result, chatEmotionState(char))) return null;
    try {
        // 見面裡寫回共用那份，淡掉沒有照這場見面的時鐘判斷
        // 好幾個人的見面：時鐘照主角（這場掛在 TA 的線上），timeChar 給主角
        await landEmotionOnCharacter(result, char, dateEmotionTime(timeChar, story), keys);
    } catch (e: any) {
        announceEmotionFailed(char, `見面的情緒評估結果落庫失敗：${e?.message || '未知錯誤'}`);
    }
    return null;
};

/**
 * 好幾個人的見面：主角以外的人開了「線下情緒獨立」，評估結果寫進 story.emotions[自己]（還沒有就從私聊那份起）。
 * 時鐘照主角（host）。
 */
export const applyMeetingGuestEmotionRaw = async (raw: string, guest: CharacterProfile, host: CharacterProfile, storyId: string, keys?: string[]): Promise<null> => {
    const result = parseEmotionEvalOutput(raw);
    if (!result) {
        announceEmotionFailed(guest, '見面的情緒評估輸出不是可解析的 JSON（模型掉格式，可換個評估模型試試）');
        return null;
    }
    const seed = chatEmotionState(guest);
    await patchDateStory(storyId, prev => {
        const next = settleEmotionEval(result, prev.emotions?.[guest.id] ?? seed, dateEmotionTime(host, prev), writtenKeysFor(guest, keys));
        return next ? { emotions: { ...(prev.emotions || {}), [guest.id]: next } } : {};
    });
    return null;
};

/** 改好幾個人那場裡某位客人的情緒（面板刪條、改總結、重置） */
export const patchMeetingGuestEmotion = (guest: CharacterProfile, storyId: string, patch: Partial<EmotionState>) =>
    patchDateStory(storyId, prev => ({ emotions: { ...(prev.emotions || {}), [guest.id]: { ...(prev.emotions?.[guest.id] ?? chatEmotionState(guest)), ...patch } } }));

/** 改故事那份情緒（面板刪條、改總結、重置） */
export const patchDateEmotion = (char: CharacterProfile, storyId: string, patch: Partial<EmotionState>) =>
    patchDateStory(storyId, prev => ({ emotion: { ...(prev.emotion ?? chatEmotionState(char)), ...patch } }));

/**
 * 見面回覆落庫後呼叫；不 await 也行，失敗走情緒評估共用的提示。
 * 好感度（plans/affinity.md 第 2 批）也在這裡結算：情緒評估跑的話搭同一次（評估段由 evaluateEmotionBackground 帶、
 * 這裡落），沒跑就單獨評一次。好感度跟著線走，不分故事、也不看情緒獨不獨立。
 */
export const runDateEmotionEval = async (input: {
    char: CharacterProfile;
    story: DateStory | null | undefined;
    userProfile: UserProfile;
    messages: ApiMessage[];
    reply: string;
    /** 全局那份 apiConfig（帶系統設置的情緒／日程槽 meterApi） */
    apiConfig: ApiLike & { baseUrl: string; apiKey: string; model: string; stream?: boolean };
    /** 這一輪的訊息 id（你那則＋這則回覆），好感度記在事件上，重擲、刪除時照它撤回 */
    messageIds?: number[];
}): Promise<void> => {
    const { char, story, apiConfig } = input;
    const messageIds = (input.messageIds || []).filter((id): id is number => typeof id === 'number' && id > 0);
    // 情緒 API 跟私聊同一個口徑（resolveCharacterMeterApi）：角色自己配的 ＞ 系統設置的情緒／日程 API ＞ 主 API；串流跟著開關
    const meter = resolveCharacterMeterApi(char, apiConfig);
    const own = char.emotionConfig?.api?.baseUrl ? char.emotionConfig.api : null;
    const api = { baseUrl: meter.baseUrl, apiKey: meter.apiKey, model: meter.model, stream: (own as any)?.stream ?? !!apiConfig.stream };
    const { systemPrompt, history } = splitForEmotionEval(input.messages, input.reply);
    // 獨立的那份存在故事上，沒有故事就沒地方寫
    const independent = isDateEmotionIndependent(char);
    const emotionRuns = shouldEvaluateDateEmotion(char) && !isEmotionEvalSkipped() && !(independent && !story);
    if (!emotionRuns) {
        await runAffinityOnlyEval(char, input.userProfile.name, systemPrompt, history, api, { scene: 'date', appName: '見面', messageIds });
        return;
    }
    const { evaluateEmotionBackground } = await import('../hooks/useChatAI');
    await evaluateEmotionBackground(withStoryEmotion(char, story), input.userProfile, systemPrompt, history, api, {
        appName: '見面',
        ambient: false,
        // 給評估模型看的「已持續多久」照這場見面的時鐘
        emotionTime: dateEmotionTime(char, story),
        applyRaw: async raw => {
            const out = independent && story ? await applyDateEmotionRaw(raw, char, story.id) : await applySharedDateEmotionRaw(raw, char, story);
            await landAffinityFromEval(raw, char, { scene: 'date', messageIds });
            return out;
        },
    });
};
