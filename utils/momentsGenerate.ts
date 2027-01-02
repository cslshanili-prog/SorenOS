import { coarseNowText, resolveTimeAwareness, timeOfDayWord, type TimeAwarenessLevel } from './timeAwareness';
import { prepareMeetingHistory } from './meetingHistoryView';
import type { APIConfig, CharacterProfile, ImageGenApiConfig, MomentPost, UserProfile, WorldTimeline } from '../types';
import { resolveCharCalendar, formatCalendarText } from './worldCalendar';
import { scheduleClockFor, scheduleWallAt } from './scheduleStoryDay';
import { chatHistoryTimeOptionsFor } from './lineStoryTimeLoad';
import type { DateClock } from './dateStoryTime';
import { canGenerateFor } from './imageStyle';
import { looksLikeSelfieDescription } from './imageGeneration';
import { nowInTimeZone, resolveCharTimeZone } from './timezone';
import { isScheduleFeatureOn } from './scheduleFeature';
import { getDailyScheduleForChar } from './dailySchedule';
import { resolveScheduleSlots } from './scheduleInjection';
import { loadCharacterContextRange } from './chatContextRange';
import { formatChatHistoryForSchedule } from './scheduleGenerator';
import { resolveUserProfileForChar } from './userPersona';
import { ContextBuilder } from './context';
import { resolveCharacterChatApi } from './characterApi';
import { resolveMomentsApi } from './apiCenter';
import { safeResponseJson, extractContent, extractJson } from './safeApi';
import { buildTrajectoryMomentsPrompt, parseTrajectoryMomentDraft } from './trajectory';
import { altPostNote, outsAlt } from './charAlt';
import { getRegisteredCharacter } from './charNameRegistry';
import { generateImage, buildCharacterImagePrompt, resolveCharacterReferenceImage } from './imageGeneration';
import { migrateDataUrlToRef } from './blobRef';
import { createMomentPost } from './momentsStore';

import { withApiCallMeta } from './apiCallLog';
/**
 * 讓一個角色發一篇朋友圈（寫進單一貼文池）：軌跡 Moments 的「✦ 生成一條」和朋友圈頁的「↻ 重整」共用。
 * 文案先用 API 中心的朋友圈槽，沒設才用角色自己的模型（resolveCharacterChatApi）；生圖設定開著才配圖，沒開就發純文字。
 */

/** 朋友圈配圖：總開關、API 配好、各處畫風那格沒關 */
export const canGenerateMomentImage = (config: ImageGenApiConfig | undefined): config is ImageGenApiConfig =>
    canGenerateFor(config, 'moments');

/** 給朋友圈看的最近聊天，取最後幾則就好：要的是「最近發生了什麼」，不是整段對話 */
export const MOMENT_CHAT_TAIL = 16;
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const pad2 = (n: number) => String(n).padStart(2, '0');

/**
 * 發朋友圈前的「此刻」段（2026-10-06）：現在幾點（角色那邊的時間）、正在做什麼（今天日程的當前時段）、
 * 最近跟用戶聊了什麼。純拼字串，各段沒有就不寫；全空回傳空字串。
 */
export function buildMomentContextBlock(parts: { now?: Date; nowText?: string; activity?: string; chatBlock?: string }): string {
    const lines: string[] = [];
    const nowText = parts.nowText ?? (parts.now ? wallNowText(parts.now) : undefined);
    if (nowText) lines.push(`現在是 ${nowText}（你所在地的時間）。`);
    if (parts.activity) lines.push(`照你今天的日程，你這個時段正在：${parts.activity}。`);
    const chat = parts.chatBlock?.trim();
    if (!lines.length && !chat) return '';
    return ['', '## 此刻', ...lines, ...(chat ? ['', chat] : []), ''].join('\n');
}

/** 以前的寫法 YYYY-MM-DD 星期X HH:mm；傳進來的是角色那邊牆上的鐘 */
const wallNowText = (d: Date): string =>
    `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} 星期${WEEKDAYS[d.getDay()]} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;

/**
 * 發朋友圈時「現在是」後面那段（2026-12-31，時間收尾）：照角色的時間感知三檔、主線私聊的時鐘、世界曆法寫，
 * 跟私聊「### 當前時間」、延遲自動回覆的提示同一套（utils/proactiveHintTime.ts）。
 * - 不知道：不報時（回 undefined）
 * - 粗略：只有日期＋早中晚
 * - 精確：私聊沒設時間、不在架空曆法的世界時照以前的寫法（角色那邊的鐘，一字不差）；不然照曆法寫到分
 * 時鐘是主線私聊的（utils/scheduleStoryDay.ts 的 scheduleClockFor）：朋友圈是角色本人發的，跟日程同一個「今天」。
 */
export function momentNowText(input: {
    realNow: number;
    clock: DateClock | null;
    tz?: string;
    timeline?: WorldTimeline;
    level: TimeAwarenessLevel;
}): string | undefined {
    const { realNow, clock, tz, timeline, level } = input;
    if (level === 'none') return undefined;
    const nowMs = clock ? clock.now : realNow;
    const hour = nowInTimeZone(tz, new Date(nowMs)).getHours();
    if (level === 'coarse') return coarseNowText(nowMs, tz, timeline, hour);
    if (!clock && !timeline) return wallNowText(nowInTimeZone(tz, new Date(realNow)));
    return formatCalendarText(nowMs, tz, timeline, { timeOfDay: timeOfDayWord(hour) });
}

/** 發朋友圈的「公開」提醒：最近的聊天是私下的，貼文是大家都看得到的。有給聊天記錄時才加。 */
export const MOMENT_PRIVACY_NOTE = '朋友圈是公開的，你的朋友、認識的人都看得到。可以呼應最近發生的事和你現在的狀態、心情，但只發你願意讓大家看到的那一面：不要引用你們私聊的原話，不要寫出對方的隱私或你們之間私密的事。';

async function loadMomentContext(char: CharacterProfile, userProfileBase?: UserProfile): Promise<{ block: string; hasChat: boolean }> {
    const realNow = Date.now();
    // 主線私聊設了時間（自定義、靜止、跳過、跟著世界）：「現在」、正在做什麼、記錄上的時間都照故事裡的
    const clock = scheduleClockFor(char, realNow);
    const nowText = momentNowText({
        realNow, clock, tz: resolveCharTimeZone(char), timeline: resolveCharCalendar(char), level: resolveTimeAwareness(char),
    });
    let activity: string | undefined;
    if (isScheduleFeatureOn(char)) {
        try {
            const schedule = await getDailyScheduleForChar(char);
            // 關掉時間感知的角色不給「現在」，但日程照樣有自己的總開關——照角色那邊（日程的時鐘）判斷當前時段
            activity = resolveScheduleSlots(schedule, scheduleWallAt(char, new Date(realNow))).current?.activity;
        } catch (e) {
            console.warn('[Moments] 讀日程失敗，這次不帶', e);
        }
    }
    let chatBlock = '';
    if (userProfileBase) {
        try {
            const messages = (await loadCharacterContextRange(char)).messages.slice(-MOMENT_CHAT_TAIL);
            const lineUser = resolveUserProfileForChar(userProfileBase, char);
            const timeOpts = await chatHistoryTimeOptionsFor(char, realNow).catch(() => ({}));
            chatBlock = formatChatHistoryForSchedule(await prepareMeetingHistory(messages, char, lineUser?.name), char, lineUser, [], timeOpts);
        } catch (e) {
            console.warn('[Moments] 讀最近聊天失敗，這次不帶', e);
        }
    }
    return { block: buildMomentContextBlock({ nowText, activity, chatBlock }), hasChat: !!chatBlock.trim() };
}

export async function generateCharacterMoment(params: {
    char: CharacterProfile;
    apiConfig: APIConfig;
    /** 指定用哪組 API（查手機用它自己的共用設定）；不給就用角色自己的模型，沒配再退回全局。朋友圈槽設了一律用朋友圈槽 */
    api?: { baseUrl: string; apiKey: string; model: string } | null;
    /** 不給就用 apiConfig.imageGenConfig */
    imageGenConfig?: ImageGenApiConfig;
    /** 這個角色最近發過的（避免重複同一個場景） */
    recent: Array<Pick<MomentPost, 'content'>>;
    /** 一定要配圖（軌跡 Moments 的生成）；不要求時生圖沒設定就發純文字 */
    requireImage?: boolean;
    source?: MomentPost['source'];
    /** 給了就帶上最近跟（這個角色眼中的）用戶聊的幾則；不給就只帶時間和日程 */
    userProfileBase?: UserProfile;
}): Promise<MomentPost> {
    const { char, apiConfig, recent, requireImage, source = 'manual' } = params;
    const api = resolveMomentsApi(apiConfig, params.api?.baseUrl ? params.api : resolveCharacterChatApi(char, apiConfig));
    if (!api.baseUrl || !api.apiKey) throw new Error('沒有可用的 API');
    const imageGenConfig = params.imageGenConfig ?? apiConfig.imageGenConfig;
    const withImage = canGenerateMomentImage(imageGenConfig);
    if (requireImage && !withImage) throw new Error('先在設置裡開啟並配置好生圖 API');

    // 2026-10-06：以前 skipMemories、也不給時間和聊天，發的朋友圈跟你們之間發生的事接不上。
    // 現在帶記憶摘要（月度＋當月日度）、角色那邊的現在時間、當前日程時段、最近幾則聊天。
    const roleSettingsBlock = ContextBuilder.buildRoleSettingsContext(char);
    const moment = await loadMomentContext(char, params.userProfileBase);
    const systemBlock = `${roleSettingsBlock}${moment.block}`;
    const response = await fetch(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, withApiCallMeta({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${api.apiKey}` },
        body: JSON.stringify({
            model: api.model,
            messages: [
                { role: 'system', content: systemBlock },
                { role: 'user', content: buildTrajectoryMomentsPrompt(systemBlock, recent, { privacyNote: char.altOf ? altPostNote(char.name) : moment.hasChat ? MOMENT_PRIVACY_NOTE : undefined }) },
            ],
            temperature: 0.95,
        }),
    }, { appName: '朋友圈', charId: char.id, charName: char.name, purpose: '朋友圈發文' }));
    if (!response.ok) throw new Error(`API 返回 ${response.status}`);
    const draft = parseTrajectoryMomentDraft(extractJson(extractContent(await safeResponseJson(response))));
    if (!draft) throw new Error('這次沒解析出動態內容');
    // 小號是秘密帳號：寫出本名、別名的那篇不發，照發文失敗處理（自動的晚點再試）
    const owner = char.altOf ? getRegisteredCharacter<CharacterProfile>(char.altOf) : undefined;
    if (owner && outsAlt(draft.content, [{ id: char.id }], [char, owner])) throw new Error('小號這篇寫出了本人的名字，不發');

    let images: string[] = [];
    if (withImage) {
        try {
            const imagePrompt = buildCharacterImagePrompt(char, draft.imagePrompt);
            const referenceBlob = await resolveCharacterReferenceImage(char, { description: draft.content });
            const { dataUrl } = await generateImage(imageGenConfig, imagePrompt, referenceBlob || undefined, { feature: 'moments', char, hasPerson: looksLikeSelfieDescription(draft.imagePrompt) });
            images = [await migrateDataUrlToRef(dataUrl)];
        } catch (e) {
            // 軌跡那邊一定要圖；重整時生圖失敗就發純文字，別整篇丟掉
            if (requireImage) throw e;
            console.warn(`[Moments] ${char.name} 的配圖生成失敗，改發純文字`, e);
        }
    }

    return createMomentPost({
        author: { kind: 'character', id: char.id, name: char.name },
        content: draft.content,
        images,
        imagePrompt: draft.imagePrompt,
        source,
        // 小號（關係線第 7 批）跟誰都還不是朋友，發的貼文公開，路過的人才看得到
        ...(char.altOf ? { visibility: { mode: 'public' as const } } : {}),
    });
}

/** 重整時挑誰發：可以發的角色裡隨機挑 1～3 位（人少就全發）。 */
export function pickRefreshPosters<T extends { id: string }>(candidates: T[], random: () => number = Math.random): T[] {
    if (candidates.length <= 1) return [...candidates];
    const count = Math.min(candidates.length, 1 + Math.floor(random() * 3));
    const pool = [...candidates];
    const picked: T[] = [];
    while (picked.length < count && pool.length) {
        picked.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
    }
    return picked;
}

