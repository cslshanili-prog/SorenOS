import { CharacterProfile } from '../types';
import { globalAmsgApi, globalMeterApi, isUsableSecondaryApi, type ApiLike } from './apiCenter';

export interface ResolvedChatApi {
  baseUrl: string;
  apiKey: string;
  model: string;
}

/** 角色專屬 chatApi（聊天設置裡的「對話模型」）> 全局 apiConfig。 */
export function resolveCharacterChatApi(char: CharacterProfile, apiConfig: ResolvedChatApi): ResolvedChatApi {
  return char.chatApi?.baseUrl ? char.chatApi : apiConfig;
}

/**
 * 角色之間說話用的 API（角色私聊「讓他們聊一輪」、私下找人的想一想與私訊來回、聊滿一段整理成記憶；本機和雲端同一份）：
 * 跟主動消息同一個順序——角色自己開的主動消息 2.0 單獨 API ＞ 系統設置的主動消息單獨 API ＞ 角色的對話模型 ＞ 主 API。
 * 照說話的那一位算，兩個人各用各的（Liora 2026-12-13 定：主 API 多半是貴的聰明模型，這類背景對話走主動消息那組）。
 * 查手機裡跟真角色的對話照舊用查手機自己的 API，不走這裡。
 */
export function resolveCharacterAmsgApi(char: Pick<CharacterProfile, 'activeMsg2Config' | 'chatApi'>, apiConfig: ApiLike): ResolvedChatApi {
  const own = char.activeMsg2Config;
  if (own?.useSecondaryApi && isUsableSecondaryApi(own.secondaryApi)) return own.secondaryApi;
  return globalAmsgApi(apiConfig) || resolveCharacterChatApi(char as CharacterProfile, apiConfig);
}

/**
 * 「日程/情緒」面板裡的生成用的 API（當日日程、心聲/好感度、已讀不回判斷）：情緒/意識流 API（emotionConfig.api）> 全局
 * apiConfig。故意不跟 resolveCharacterChatApi 一樣落到角色專屬 chatApi——那通常配的是主
 * 對話用的貴模型，情緒/意識流 API 才是用戶專門配來跑這類輔助生成的便宜模型，兩筆帳不能混。
 */
export function resolveCharacterMeterApi(char: CharacterProfile, apiConfig: ApiLike): ResolvedChatApi {
  if (char.emotionConfig?.api?.baseUrl) return char.emotionConfig.api;
  // API 中心（plans/api-center-failover.md）：角色沒設就看系統設置的情緒／日程槽，再回落主 API
  return globalMeterApi(apiConfig) || apiConfig;
}
