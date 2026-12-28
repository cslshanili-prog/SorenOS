/**
 * 這一場見面用哪組模型（2026-12-29 Liora）。
 *
 * 以前見面只能照私聊的「對話模型」（char.chatApi，沒設就是主 API），想換只能等開場寫完、進了見面再從選單換，
 * 而且換的是私聊、見面共用的那組。現在入口的「場景與微調」、見面設定、見面裡的「換模型」都能選這一場用哪組：
 *
 * - 只管這一場：存在 DateStory.api；還沒開始的那場先記在角色（那條線）身上的 dateNextApi，開故事那一刻搬進去、清掉。
 *   下一場又從私聊的對話模型開始。
 * - 沒選＝跟私聊的對話模型，送出去的跟以前一模一樣。
 * - 存的是「哪一組」（主 API、API 預設的 id）加上換的模型名，不存 Key：預設改了 Key，這場跟著用新的。
 *   選的那組預設被刪了，就退回對話模型（畫面上會說）。
 * - 這場的那組掛了：先退回私聊的對話模型，再退主 API（utils/apiFailover.ts 的 date 那一層，登記表在下面）。
 */

import type { ApiPreset, CharacterProfile, DateApiChoice, DateStory } from '../types';
import { resolveCharacterChatApi, type ResolvedChatApi } from './characterApi';

/** 沒意義的選擇當沒選：跟對話模型一樣、又沒換模型名；預設沒指哪一組 */
export const normalizeDateApiChoice = (choice?: DateApiChoice | null): DateApiChoice | undefined => {
    if (!choice) return undefined;
    const model = choice.model?.trim() || undefined;
    if (choice.source === 'chat') return model ? { source: 'chat', model } : undefined;
    if (choice.source === 'main') return { source: 'main', ...(model ? { model } : {}) };
    if (choice.source === 'preset' && choice.presetId) return { source: 'preset', presetId: choice.presetId, ...(model ? { model } : {}) };
    return undefined;
};

/** 兩個選擇是不是同一個（畫面判斷哪一格亮、存之前看有沒有變） */
export const sameDateApiChoice = (a?: DateApiChoice | null, b?: DateApiChoice | null): boolean => {
    const x = normalizeDateApiChoice(a);
    const y = normalizeDateApiChoice(b);
    if (!x || !y) return !x && !y;
    return x.source === y.source && (x.presetId || '') === (y.presetId || '') && (x.model || '') === (y.model || '');
};

/**
 * 現在在說的是哪一場的：有進行中的故事就是那場的（DateStory.api），沒有就是下一場的（角色身上的 dateNextApi）。
 * char 要是那條線的視圖（見面裡的角色都是）。
 */
export const dateApiChoiceOf = (
    char: Pick<CharacterProfile, 'dateNextApi'>,
    story: Pick<DateStory, 'api'> | null | undefined,
): DateApiChoice | undefined => normalizeDateApiChoice(story ? story.api : char.dateNextApi);

export interface DateApiView {
    /** 這一場真的送去的那組 */
    api: ResolvedChatApi;
    /** 給人看的那一組：「跟私聊的對話模型」「主 API」「預設名字」 */
    label: string;
    /** 選的那組預設不見了（被刪了），退回對話模型 */
    missing?: boolean;
    /** 跟私聊的對話模型不一樣（備援要把它當見面自己的那一層） */
    own: boolean;
}

const pick = (api: { baseUrl?: string; apiKey?: string; model?: string }): ResolvedChatApi => ({
    baseUrl: api.baseUrl || '', apiKey: api.apiKey || '', model: api.model || '',
});
const withModel = (api: ResolvedChatApi, model?: string): ResolvedChatApi => (model ? { ...api, model } : api);
const sameApi = (a: ResolvedChatApi, b: ResolvedChatApi) => a.baseUrl === b.baseUrl && a.apiKey === b.apiKey && a.model === b.model;

/** 「跟私聊的對話模型」那一組叫什麼（角色沒設對話模型就是主 API） */
export const chatApiLabel = (char: Pick<CharacterProfile, 'chatApi'>): string =>
    char.chatApi?.baseUrl ? '跟私聊的對話模型' : '跟私聊一樣（主 API）';

/** 選擇換成真的要送的那組 */
export const resolveDateChatApi = (
    char: CharacterProfile,
    choice: DateApiChoice | null | undefined,
    apiConfig: ResolvedChatApi,
    presets: ReadonlyArray<Pick<ApiPreset, 'id' | 'name' | 'config'>> = [],
): DateApiView => {
    const chat = pick(resolveCharacterChatApi(char, apiConfig));
    const c = normalizeDateApiChoice(choice);
    const viewOf = (api: ResolvedChatApi, label: string, extra: Partial<DateApiView> = {}): DateApiView =>
        ({ api, label, own: !sameApi(api, chat), ...extra });
    if (!c) return viewOf(chat, chatApiLabel(char));
    if (c.source === 'chat') return viewOf(withModel(chat, c.model), chatApiLabel(char));
    if (c.source === 'main') return viewOf(withModel(pick(apiConfig), c.model), '主 API');
    const preset = presets.find(p => p.id === c.presetId);
    if (!preset?.config?.baseUrl) return viewOf(chat, chatApiLabel(char), { missing: true });
    return viewOf(withModel(pick(preset.config), c.model), preset.name || '預設');
};

/** 這一場（或下一場）真的送去的那組，一步到位 */
export const dateChatApiFor = (
    char: CharacterProfile,
    story: Pick<DateStory, 'api'> | null | undefined,
    apiConfig: ResolvedChatApi,
    presets: ReadonlyArray<Pick<ApiPreset, 'id' | 'name' | 'config'>> = [],
): DateApiView => resolveDateChatApi(char, dateApiChoiceOf(char, story), apiConfig, presets);

// ── 備援用的登記表（見面送出前記下，OSContext 的攔截器認得「這是某位角色這場見面自己選的那組」）──

const meetingApis = new Map<string, ResolvedChatApi>();

/** 見面要送出了：這場用的是自己選的那組就記下來，跟對話模型一樣就拿掉 */
export const noteMeetingApi = (charId: string, view: Pick<DateApiView, 'api' | 'own'> | null): void => {
    if (view?.own && view.api.baseUrl) meetingApis.set(charId, view.api);
    else meetingApis.delete(charId);
};

/** 這位角色見面自己選的那組（攔截器退一層用）；沒有＝見面就是對話模型 */
export const meetingApiOf = (charId: string): ResolvedChatApi | null => meetingApis.get(charId) || null;

/** 測試用 */
export const __resetMeetingApis = (): void => { meetingApis.clear(); };
