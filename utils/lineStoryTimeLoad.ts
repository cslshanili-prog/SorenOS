/**
 * 讀這條線的見面故事、組好故事時間線（純邏輯在 utils/lineStoryTime.ts）。
 * 私聊沒設時間就不讀資料庫、回 null。
 */
import type { CharacterProfile } from '../types';
import { chatHistoryTimeOptions, makeChatClock } from './dateStoryTime';
import { DB } from './db';
import { lineArgOf } from './chatLine';
import { makeLineStoryTime, needsLineStories, type LineStoryTime } from './lineStoryTime';

export async function loadLineStoryTime(char: CharacterProfile, realNow = Date.now()): Promise<LineStoryTime | null> {
    if (!needsLineStories(char)) return null;
    let stories: Awaited<ReturnType<typeof DB.getDateStories>> = [];
    try { stories = await DB.getDateStories(lineArgOf(char)); } catch { /* 讀不到就當沒有見面：照私聊的時鐘 */ }
    return makeLineStoryTime(char, stories, realNow);
}

/** 私聊歷史的時間選項（buildMessageHistory 用）：見面裡的話照那場見面的時間、其餘照私聊的時鐘 */
export async function chatHistoryTimeOptionsFor(char: CharacterProfile, realNow = Date.now()) {
    const clock = makeChatClock(char, realNow);
    if (!clock) return {};
    return chatHistoryTimeOptions(clock, await loadLineStoryTime(char, realNow));
}
