/**
 * 「API 調用記錄」的「設定」那一行：這次打的那組 API 是哪一格設定來的。
 *
 * 2027-01-02 Liora 回報：「聊完想一想」打的那組，主 API、副 API 中心、備援鏈都不是它，翻不到是哪裡設的
 * （其實是角色自己在主動消息 2.0 開過的「使用單獨 API」；同一天起私下找人、角色私聊不再看那格）。同一組可能好幾格都設了，照這個功能實際挑 API 的
 * 順序（utils/apiCenter.ts 檔頭、utils/characterApi.ts）寫第一個對上的。
 *
 * 只比對、不參與挑選：寫錯頂多是那一行不準，不影響請求。Key 只拿來比對，不存進記錄。
 */
import type { APIConfig, CharacterProfile } from '../types';
import { charLayerHint, FAILOVER_SLOT_LABEL, sameApiModel, type ApiRef, type ChatFailoverSlot, type SlotApi } from './apiFailover';

type MaybeApi = Partial<SlotApi> | null | undefined;
export type ApiSourceChar = Pick<CharacterProfile, 'id' | 'name' | 'chatApi' | 'emotionConfig' | 'proactiveConfig' | 'activeMsg2Config'>;

export interface ApiSourceContext {
    characters: ApiSourceChar[];
    apiConfig: Pick<APIConfig, 'baseUrl' | 'apiKey' | 'model' | 'meterApi' | 'amsgApi' | 'momentsApi'>;
    /** 記憶副 API（memoryPalaceConfig.lightLLM） */
    memoryApi?: MaybeApi;
    /** 這場見面自己選的那組（utils/dateStoryApi.ts 的 meetingApiOf） */
    dateApiOf?: (charId: string) => MaybeApi;
}

export interface ApiSourceHint { charId?: string; appName?: string; purpose?: string }

type CharPlace = 'chat' | 'date' | 'amsg2' | 'amsg1' | 'meter';
type Place = `char:${CharPlace}` | `sys:${ChatFailoverSlot}`;

const ALL_PLACES: Place[] = [
    'char:chat', 'sys:chat', 'char:date', 'char:amsg2', 'char:amsg1', 'char:meter', 'sys:memory', 'sys:meter', 'sys:amsg', 'sys:moments',
];

/** 這個功能照什麼順序挑 API；後面補上其餘的（認不準功能時還是找得到） */
function placesFor(hint: ApiSourceHint): Place[] {
    const layer = charLayerHint(hint);
    const first: Place[] = hint.appName === '朋友圈' ? ['sys:moments', 'char:chat', 'sys:chat']
        : layer === 'meter' ? ['char:meter', 'sys:meter', 'sys:chat']
            : layer === 'amsg' ? ['char:amsg1', 'sys:amsg', 'char:chat', 'sys:chat']
                // 私下找人、角色私聊不看角色自己的主動消息那格（characterApi.ts 的 resolveCharacterAmsgApi）
                : hint.appName === '私下找人' || hint.appName === '角色私聊' ? ['sys:amsg', 'char:chat', 'sys:chat']
                    : layer === 'date' ? ['char:date', 'char:chat', 'sys:chat']
                        : hint.appName === '記憶宮殿' || hint.appName === '助手' ? ['sys:memory', 'char:chat', 'sys:chat']
                            : [];
    return [...first, ...ALL_PLACES.filter(p => !first.includes(p))];
}

const CHAR_PLACE_LABEL: Record<CharPlace, string> = {
    chat: '聊天設定的「AI 模型」',
    date: '這場見面選的模型',
    amsg2: '主動消息 2.0 的「使用單獨 API」',
    amsg1: '主動消息的「使用副 API」',
    meter: '日程／情緒的 API',
};

/** 這組 API 是哪一格設定來的；哪一格都對不上就照實說 */
export function describeApiSource(api: ApiRef, ctx: ApiSourceContext, hint: ApiSourceHint = {}): string {
    const { apiConfig: cfg } = ctx;
    const sys: Record<ChatFailoverSlot, MaybeApi> = {
        chat: cfg, memory: ctx.memoryApi, meter: cfg.meterApi, amsg: cfg.amsgApi, moments: cfg.momentsApi,
    };
    const ofChar = (c: ApiSourceChar, place: CharPlace): MaybeApi =>
        place === 'chat' ? c.chatApi
            : place === 'date' ? ctx.dateApiOf?.(c.id)
                : place === 'meter' ? c.emotionConfig?.api
                    : place === 'amsg2' ? (c.activeMsg2Config?.useSecondaryApi ? c.activeMsg2Config.secondaryApi : null)
                        : (c.proactiveConfig?.useSecondaryApi ? c.proactiveConfig.secondaryApi : null);
    const hit = (x: MaybeApi): boolean => !!x?.baseUrl && sameApiModel({ baseUrl: x.baseUrl, apiKey: x.apiKey || '', model: x.model }, api);
    const charLabel = (c: ApiSourceChar, place: CharPlace) => `${c.name}：${CHAR_PLACE_LABEL[place]}`;

    const places = placesFor(hint);
    const self = hint.charId ? ctx.characters.find(c => c.id === hint.charId) : undefined;
    for (const p of places) {
        const [side, place] = p.split(':') as ['char' | 'sys', string];
        if (side === 'sys' && hit(sys[place as ChatFailoverSlot])) return `系統設置：${FAILOVER_SLOT_LABEL[place as ChatFailoverSlot]}`;
        if (side === 'char' && self && hit(ofChar(self, place as CharPlace))) return charLabel(self, place as CharPlace);
    }
    // 不是替這位用的那幾格：看看是不是別的角色身上設的（一次寫好幾個人的請求只掛一個名字）
    for (const p of places) {
        if (!p.startsWith('char:')) continue;
        const place = p.slice('char:'.length) as CharPlace;
        const other = ctx.characters.find(c => c !== self && hit(ofChar(c, place)));
        if (other) return charLabel(other, place);
    }
    return '不在主 API、副 API 中心和角色設定裡，多半是這個功能自己另外設的';
}

let bound: (() => ApiSourceContext) | null = null;
/** OSContext 掛上「現在的設定」 */
export const bindApiSource = (get: (() => ApiSourceContext) | null): void => { bound = get; };

/** 記錄時用：沒掛上、缺網址或出錯都回 undefined（那一行不顯示） */
export function apiSourceOf(api: ApiRef | null | undefined, hint?: ApiSourceHint): string | undefined {
    try {
        return bound && api?.baseUrl ? describeApiSource(api, bound(), hint) : undefined;
    } catch {
        return undefined;
    }
}
