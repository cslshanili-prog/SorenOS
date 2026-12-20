import type { CharacterProfile, DateStory, DateStoryChapter, Message } from '../types';
import { dateStoryLabel, isDateMessage } from './dateStory';
import { exportedContent, formatDateHistoryTime, getLocalDateKey, splitDateEncounters, type DateHistoryGroup } from './dateHistory';
import { meetingCast } from './meetingCast';

/**
 * 見面記錄的故事清單（plans/date-story-list.md）：一場故事一項，故事功能之前的舊見面照每次見面各一項。
 * 只有純邏輯：分項、合併計畫、篇章、舊見面轉成故事；寫庫在 components/date/dateStoryListRun.ts。
 */

export type DateStoryListStatus = 'active' | 'ongoing' | 'completed' | 'legacy';

export interface DateStoryListItem {
    /** story:<id> 或 legacy:<第一則 id> */
    key: string;
    story?: DateStory;
    /** 照時間排（舊 → 新） */
    messages: Message[];
    title: string;
    startAt: number;
    endAt: number;
    status: DateStoryListStatus;
}

const byTime = (a: Message, b: Message) => a.timestamp - b.timestamp || a.id - b.id;

/**
 * 被找去的多人見面（plans/meeting-merge.md）：那場掛在主角線上，這個角色的見面記錄裡也列出來，
 * 回傳主角的 id；自己的（含自己當主角的多人見面）回 undefined。被找去的只能讀、導出，改名、合併、刪除都在主角那邊。
 * 給了 viewerLine：主角自己在別條線上的那場（這條線的卡也在場，7.2）也算「別人那場」，回主角自己的 id。
 */
export const joinedHostOf = (item: Pick<DateStoryListItem, 'story'>, viewerId: string, viewerLine?: { personaKey?: string }): string | undefined => {
    if (!item.story) return undefined;
    if (item.story.charId !== viewerId) return item.story.charId;
    return viewerLine && (item.story.personaKey || undefined) !== (viewerLine.personaKey || undefined) ? viewerId : undefined;
};

export const legacyTitle = (startAt: number): string => {
    const d = new Date(startAt);
    return `${d.getMonth() + 1}月${d.getDate()}日的見面`;
};

/** 清單上那行小字的日期：2026/11/1 */
export const listDateLabel = (at: number): string => {
    const d = new Date(at);
    return `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
};

export const storyStatusOf = (story: DateStory, activeStoryId: string | undefined): DateStoryListStatus =>
    story.status === 'completed' ? 'completed' : story.id === activeStoryId ? 'active' : 'ongoing';

/**
 * 分項：每場故事一項（沒有訊息的也列，才刪得掉）；沒歸到故事的舊見面照「每次開場到下一次開場」各一項。
 * order 'newest'：新的在上面。
 */
export function buildDateStoryList(
    messages: Message[],
    stories: DateStory[],
    activeStoryId: string | undefined,
    order: 'newest' | 'oldest' = 'newest',
    /** 那場的主角（沒取名的照故事裡開始的那天叫；沒給照現實） */
    hostOf?: (story: DateStory) => CharacterProfile | undefined,
): DateStoryListItem[] {
    const own = new Map<string, Message[]>();
    const rest: Message[] = [];
    const known = new Set(stories.map(s => s.id));
    for (const m of [...messages].filter(isDateMessage).sort(byTime)) {
        const id = m.metadata?.dateStoryId;
        if (typeof id === 'string' && known.has(id)) {
            const bucket = own.get(id) || [];
            bucket.push(m);
            own.set(id, bucket);
        } else rest.push(m);
    }
    const items: DateStoryListItem[] = stories.map(story => {
        const list = own.get(story.id) || [];
        return {
            key: `story:${story.id}`,
            story,
            messages: list,
            title: dateStoryLabel(story, hostOf?.(story)),
            startAt: list[0]?.timestamp ?? story.createdAt,
            endAt: list[list.length - 1]?.timestamp ?? story.completedAt ?? story.createdAt,
            status: storyStatusOf(story, activeStoryId),
        };
    });
    for (const group of splitDateEncounters(rest)) {
        items.push({
            key: `legacy:${group.messages[0].id}`,
            messages: group.messages,
            title: legacyTitle(group.startAt),
            startAt: group.startAt,
            endAt: group.endAt,
            status: 'legacy',
        });
    }
    items.sort((a, b) => a.startAt - b.startAt);
    return order === 'newest' ? items.reverse() : items;
}

/** 匯出（utils/dateHistory.ts 的 formatDateHistoryExport）吃的那種組 */
export const itemAsHistoryGroup = (item: DateStoryListItem): DateHistoryGroup => ({
    id: item.key,
    dateKey: getLocalDateKey(item.startAt),
    startAt: item.startAt,
    endAt: item.endAt,
    messages: item.messages,
    encounterCount: 1,
    hasOpeningAnchor: item.messages.some(m => m.metadata?.isOpening === true),
    ...(item.story ? { story: item.story } : {}),
});

/** 這項全部整理進記憶宮殿了沒（舊見面當年走私聊那條路整理過，算整理過） */
const extractedThrough = (item: DateStoryListItem): number | undefined => {
    const last = item.messages[item.messages.length - 1]?.id;
    if (!item.story) return last;
    return item.story.palaceExtractedThroughId;
};

/** 舊見面轉成一場已完結的故事（改名的時候）：記成整理過，不會被當成新的一場再整理一次 */
export function storyFromLegacy(item: DateStoryListItem, fresh: DateStory, title: string): DateStory {
    const first = item.messages[0];
    const last = item.messages[item.messages.length - 1];
    return {
        ...fresh,
        status: 'completed',
        title: title.trim() || undefined,
        createdAt: item.startAt,
        updatedAt: Date.now(),
        completedAt: item.endAt,
        ...(first ? { legacyFromMessageId: first.id } : {}),
        ...(last ? { palaceExtractedThroughId: last.id, palaceExtractedAt: Date.now() } : {}),
    };
}

export interface StoryMergePlan {
    /** 合併後的那場（id 沿用最早那場故事的；全是舊見面就是新的一場） */
    story: DateStory;
    /** 要改標到那場的訊息 */
    retagIds: number[];
    /** 合進去之後要刪掉的故事 */
    removeStoryIds: string[];
    /** 進行中的那場被合進別場了：角色的 activeDateStoryId 要指過去 */
    movesActive: boolean;
}

/**
 * 合併：照時間從舊到新接成一場，每一段原本的那場變成一章（合過的照它原本的章）。
 * 標題先沿用最早那項的（合完讓用戶自己改）；勾到進行中的那場，合完還是進行中，大綱、時間、情緒照那場的；
 * 段落總結照順序接起來，整場總結作廢（要的話再寫）。
 * fresh：全是舊見面時用的新故事（buildNewDateStory 做的，帶好 charId／personaKey）。
 */
export function planStoryMerge(items: DateStoryListItem[], activeStoryId: string | undefined, fresh: DateStory, now = Date.now()): StoryMergePlan | null {
    if (items.length < 2) return null;
    const sorted = [...items].sort((a, b) => a.startAt - b.startAt);
    const storyItems = sorted.filter(i => i.story);
    const base = storyItems[0]?.story ?? { ...fresh, status: 'completed' as const };
    const active = storyItems.find(i => i.story!.id === activeStoryId && i.story!.status === 'ongoing')?.story;
    const settings = active ?? base;

    const chapters: DateStoryChapter[] = sorted.flatMap(item => {
        const own = item.story?.chapters;
        if (own && own.length) return own;
        const first = item.messages[0];
        return first ? [{ title: item.title, fromMessageId: first.id }] : [];
    });
    const summaries = storyItems.flatMap(i => i.story!.summaries || []).sort((a, b) => a.fromMessageId - b.fromMessageId);
    const summarizedThrough = Math.max(0, ...storyItems.map(i => i.story!.summarizedThroughId ?? 0));

    // 整理進宮殿到哪：從最早那項往後，整項整理過就接著算；碰到沒整理完的那項就停在它整理到的地方
    let palaceThrough: number | undefined;
    for (const item of sorted) {
        const last = item.messages[item.messages.length - 1]?.id;
        if (last === undefined) continue;
        const through = extractedThrough(item);
        if (through !== undefined && through >= last) { palaceThrough = Math.max(palaceThrough ?? 0, last); continue; }
        if (through !== undefined) palaceThrough = Math.max(palaceThrough ?? 0, through);
        break;
    }

    // 多人見面合進來：名單是每場名單的聯集（主角第一位）；誰不在場照設定那場的
    const cast = [...new Set([base.charId, ...storyItems.flatMap(i => meetingCast(i.story!))])];

    const first = sorted[0];
    const title = first.story ? first.story.title : first.title;
    const createdAt = Math.min(...sorted.map(i => i.startAt));
    const completedAt = Math.max(...sorted.map(i => i.story?.completedAt ?? i.endAt));
    const story: DateStory = {
        ...base,
        title: title?.trim() || undefined,
        status: active ? 'ongoing' : 'completed',
        createdAt,
        updatedAt: now,
        completedAt: active ? undefined : completedAt,
        scenario: settings.scenario,
        time: settings.time,
        emotion: settings.emotion,
        summaries: summaries.length ? summaries : undefined,
        summarizedThroughId: summarizedThrough || undefined,
        finalSummary: undefined,
        palaceExtractedThroughId: palaceThrough,
        palaceExtractedAt: palaceThrough !== undefined ? now : undefined,
        palaceTriedAt: undefined,
        chapters: chapters.length > 1 ? chapters : undefined,
        cast: cast.length > 1 ? cast : undefined,
        offstageIds: cast.length > 1 ? settings.offstageIds?.filter(id => cast.includes(id)) : undefined,
    };
    if (story.offstageIds && story.offstageIds.length === 0) delete story.offstageIds;
    for (const key of Object.keys(story) as (keyof DateStory)[]) if (story[key] === undefined) delete story[key];

    const retagIds = sorted.filter(i => i.story?.id !== story.id).flatMap(i => i.messages.map(m => m.id));
    const removeStoryIds = storyItems.map(i => i.story!.id).filter(id => id !== story.id);
    return { story, retagIds, removeStoryIds, movesActive: !!active && active.id !== story.id };
}

/** 閱讀時哪一則前面要畫篇章：合併過（兩章以上）才有；那則刪了就畫在那章剩下的第一則前面 */
export function chapterBreaks(story: DateStory | undefined, messages: Message[]): Map<number, string> {
    const out = new Map<number, string>();
    const chapters = story?.chapters;
    if (!chapters || chapters.length < 2) return out;
    const ordered = [...chapters].sort((a, b) => a.fromMessageId - b.fromMessageId);
    const ids = messages.map(m => m.id).sort((a, b) => a - b);
    ordered.forEach((chapter, index) => {
        const next = ordered[index + 1]?.fromMessageId ?? Infinity;
        const at = ids.find(id => id >= chapter.fromMessageId && id < next);
        if (at !== undefined) out.set(at, chapter.title);
    });
    return out;
}

/** 含這則訊息的那一項（從羈絆、記憶宮殿跳回來時找） */
export const itemOfMessage = (items: DateStoryListItem[], messageId: number): DateStoryListItem | undefined =>
    items.find(i => i.messages.some(m => m.id === messageId));

const STATUS_TEXT: Record<DateStoryListStatus, string> = { active: '進行中', ongoing: '未完結', completed: '已完結', legacy: '舊見面' };
export const storyStatusText = (status: DateStoryListStatus): string => STATUS_TEXT[status];

/** 匯出成文字：一場一段，合併過的照篇章分段 */
export function formatStoryListExport(
    characterName: string,
    items: DateStoryListItem[],
    now = Date.now(),
    /** 這一場角色那段標誰（被找去的多人見面標主角，旁白是主角那場寫的）；不給＝都標 characterName */
    speakerOf?: (item: DateStoryListItem) => string,
): string {
    const lines: string[] = [
        `見面記錄 · ${characterName}`,
        `導出時間：${formatDateHistoryTime(now, true)}`,
        '',
    ];
    items.forEach((item, index) => {
        lines.push(`===== ${item.title}（${STATUS_TEXT[item.status]}） · ${formatDateHistoryTime(item.startAt, true)} =====`);
        const breaks = chapterBreaks(item.story, item.messages);
        const charLabel = speakerOf?.(item) || characterName;
        for (const message of item.messages) {
            const chapter = breaks.get(message.id);
            if (chapter) lines.push('', `—— ${chapter} ——`, '');
            const speaker = message.role === 'user' ? '我' : message.role === 'assistant' ? charLabel : '系統';
            lines.push(`[${formatDateHistoryTime(message.timestamp, true)}] ${speaker}：${exportedContent(message)}`);
        }
        if (index < items.length - 1) lines.push('');
    });
    return `﻿${lines.join('\n')}`;
}
