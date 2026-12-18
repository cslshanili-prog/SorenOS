/**
 * 讀這條線的見面故事、組好故事時間線（純邏輯在 utils/lineStoryTime.ts）。
 * 私聊沒設時間就不讀資料庫、回 null。
 */
import type { CharacterProfile, Message } from '../types';
import { chatHistoryTimeOptions, chatMemoryTime, makeChatClock } from './dateStoryTime';
import type { StoryTimeMap } from './storyTimeMap';
import { DB } from './db';
import { lineArgOf } from './chatLine';
import { makeLineStoryTime, needsLineStories, type LineStoryTime } from './lineStoryTime';

export async function loadLineStoryTime(char: CharacterProfile, realNow = Date.now()): Promise<LineStoryTime | null> {
    if (!needsLineStories(char)) return null;
    let stories: Awaited<ReturnType<typeof DB.getDateStories>> = [];
    try { stories = await DB.getDateStories(lineArgOf(char)); } catch { /* 讀不到就當沒有見面：照私聊的時鐘 */ }
    // 被找去的多人見面：這條線上的副本照主角那場的時間（plans/meeting-merge.md）
    const joined: Array<{ story: (typeof stories)[number]; host: CharacterProfile }> = [];
    try {
        const hosts = new Map<string, CharacterProfile | undefined>();
        for (const story of await DB.getDateStoriesJoinedBy(char.id)) {
            if (!hosts.has(story.charId)) hosts.set(story.charId, await DB.getCharacter(story.charId).catch(() => undefined) || undefined);
            const host = hosts.get(story.charId);
            if (host) joined.push({ story, host });
        }
    } catch { /* 讀不到就照私聊的時鐘 */ }
    return makeLineStoryTime(char, stories, realNow, joined);
}

/** 私聊歷史的時間選項（buildMessageHistory 用）：見面裡的話照那場見面的時間、其餘照私聊的時鐘 */
export async function chatHistoryTimeOptionsFor(char: CharacterProfile, realNow = Date.now()) {
    const clock = makeChatClock(char, realNow);
    if (!clock) return {};
    return chatHistoryTimeOptions(clock, await loadLineStoryTime(char, realNow));
}

/**
 * 私聊組提示詞時記憶的日期照哪把尺（utils/storyTimeMap.ts）：私聊的時鐘，見面來的記憶照那場見面的時間，
 * 跟私聊歷史的時間戳同一套。私聊沒設時間回 undefined＝照現實。
 */
export async function chatMemoryTimeFor(char: CharacterProfile, realNow = Date.now()): Promise<StoryTimeMap | undefined> {
    const base = chatMemoryTime(char, realNow);
    if (!base) return undefined;
    const line = await loadLineStoryTime(char, realNow);
    if (!line) return base;
    return {
        ...base,
        atStory: (storyId) => (realMs) => line.at({ timestamp: realMs, metadata: { dateStoryId: storyId } as Message['metadata'] }),
    };
}
