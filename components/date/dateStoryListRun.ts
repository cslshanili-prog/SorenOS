import type { CharacterProfile, DateStory, StoryTimeJump } from '../../types';
import { DB } from '../../utils/db';
import { buildNewDateStory, DATE_STORY_UPDATED_EVENT, patchDateStory } from '../../utils/dateStory';
import { planStoryMerge, storyFromLegacy, type DateStoryListItem } from '../../utils/dateStoryList';
import { rollbackAffinityForMessages } from '../../utils/affinity/store';
import { undoMeetingJumpsForMessages, type MeetingFollowers } from '../../utils/timeJumpRun';
import { jumpsOf } from '../../utils/timeJump';
import { dateSuspend } from '../../utils/dateSuspend';
import { deleteDateRows, loadStoryMirrors, retitleMeetingMirrors } from '../../utils/meetingMirrorRun';
import { isFictionMeeting, isGroupMeeting } from '../../utils/meetingCast';
import { deletePlayLeftovers } from './meetingPlayNotesRun';
import { affinityScopeOf } from '../../utils/meetingCastMeta';

/**
 * 見面記錄清單的寫庫那一半（plans/date-story-list.md）：改名、合併、刪除。
 * 怎麼分項、怎麼合是 utils/dateStoryList.ts 的純邏輯；這裡只照計畫寫進去。
 */

type UpdateCharacter = (id: string, patch: Partial<CharacterProfile>) => void;
/** 好幾個人的見面：其他人跟著這場時間走的那幾條私聊線（utils/timeJumpRun.ts 的 meetingFollowerLines） */
type FollowersOf = (story: DateStory | null | undefined) => MeetingFollowers | undefined;

const notifyStories = () => {
    try { window.dispatchEvent(new Event(DATE_STORY_UPDATED_EVENT)); } catch { /* 測試環境沒有 window */ }
};

/**
 * 收舊見面用的空白故事：只帶 id、角色、哪條線。
 * buildNewDateStory 會帶上角色「下一場」的標題、大綱和時間，那是還沒開始的那場的，不能掛到舊的見面上。
 */
const blankStory = (char: CharacterProfile): DateStory => {
    const { title: _title, scenario: _scenario, time: _time, ...rest } = buildNewDateStory(char);
    return rest;
};

/** 把這些訊息標到某一場故事上（一個交易寫完） */
const retagMessages = async (item: DateStoryListItem | DateStoryListItem[], storyId: string, onlyIds?: Set<number>) => {
    const list = (Array.isArray(item) ? item : [item]).flatMap(i => i.messages);
    const patches = list
        .filter(m => !onlyIds || onlyIds.has(m.id))
        .map(m => ({ id: m.id, fields: { metadata: { ...(m.metadata || {}), dateStoryId: storyId } } }));
    await DB.patchMessages(patches);
};

/** 改一場故事的名字（留空就用開始日期）；多人見面在其他人線上的副本記的名字跟著改 */
export async function retitleStory(storyId: string, title: string): Promise<void> {
    const next = await patchDateStory(storyId, { title: title.trim() || undefined });
    if (next) await retitleMeetingMirrors(next).catch(e => console.warn('[見面記錄] 副本的名字沒跟著改', e));
}

/**
 * 改名。故事改 title（留空就用開始日期）；舊見面第一次改名時變成一場已完結的故事（記成整理過，不會再進一次宮殿）。
 * 回傳改完那項的新 key（舊見面會從 legacy: 變成 story:）。
 */
export async function renameListItem(char: CharacterProfile, item: DateStoryListItem, title: string): Promise<string> {
    if (item.story) {
        await retitleStory(item.story.id, title);
        return item.key;
    }
    const story = storyFromLegacy(item, blankStory(char), title);
    await DB.saveDateStory(story);
    await retagMessages(item, story.id);
    notifyStories();
    return `story:${story.id}`;
}

/**
 * 合併：照時間從舊到新接成一場（每一項變成一章），回傳合完的那場。
 * 勾到進行中的那場，合完還是進行中，角色的 activeDateStoryId 指到合完那場；
 * 私聊時鐘上記著「在哪場跳的」跳轉，跟著改指合完那場（好幾個人的見面，其他人那幾條線也改）。
 */
export async function mergeListItems(char: CharacterProfile, items: DateStoryListItem[], updateCharacter: UpdateCharacter, followersOf?: FollowersOf): Promise<DateStory | null> {
    // 演的那場的訊息在演戲線程裡，接不進別場（清單頁也不給按）
    if (items.some(item => isFictionMeeting(item.story))) return null;
    const plan = planStoryMerge(items, char.activeDateStoryId, { ...blankStory(char), status: 'completed' });
    if (!plan) return null;
    await DB.saveDateStory(plan.story);
    await retagMessages(items, plan.story.id, new Set(plan.retagIds));
    // 多人見面合進來：各角色線上的副本也改標到合完那場
    for (const item of items) {
        const story = item.story;
        if (!story || story.id === plan.story.id || !isGroupMeeting(story)) continue;
        const mirrors = await loadStoryMirrors(story).catch(() => []);
        if (mirrors.length) await DB.patchMessages(mirrors.map(m => ({ id: m.id, fields: { metadata: { ...(m.metadata || {}), dateStoryId: plan.story.id } } })));
    }
    for (const id of plan.removeStoryIds) await DB.deleteDateStory(id);

    const removed = new Set(plan.removeStoryIds);
    const patch: Partial<CharacterProfile> = {};
    if (plan.movesActive) patch.activeDateStoryId = plan.story.id;
    const chatJumps = jumpsOf(char.chatTime);
    if (char.chatTime && chatJumps.some(j => j.storyId && removed.has(j.storyId))) {
        patch.chatTime = { ...char.chatTime, jumps: chatJumps.map(j => (j.storyId && removed.has(j.storyId) ? { ...j, storyId: plan.story.id } : j)) };
    }
    if (Object.keys(patch).length) updateCharacter(char.id, patch);
    // 其他人那幾條線上記著被合掉那幾場的跳轉
    const retarget = (j: StoryTimeJump): StoryTimeJump => (j.storyId && removed.has(j.storyId) ? { ...j, storyId: plan.story.id } : j);
    for (const item of items) {
        if (!item.story || !removed.has(item.story.id)) continue;
        const followers = followersOf?.(item.story);
        for (const view of followers?.lines || []) {
            if (!jumpsOf(view.chatTime).some(j => j.storyId && removed.has(j.storyId))) continue;
            followers!.updateLine(view, prev => (prev.chatTime ? { chatTime: { ...prev.chatTime, jumps: jumpsOf(prev.chatTime).map(retarget) } } : {}));
        }
    }
    notifyStories();
    return plan.story;
}

/**
 * 刪除：訊息、故事一起刪，好感度照訊息撤回、這幾場裡跳過的時間撤回。
 * 刪到進行中的那場：角色回到沒有進行中的故事（存檔清掉、掛著的見面放掉），下次見面就是新的一場。
 * 已經整理進記憶宮殿的記憶不動（要刪去宮殿刪）。演的那場連演戲線程、演後筆記一起刪。
 * 好幾個人的見面：其他人那幾條線為這幾段跟著跳的一起撤回（見面結束時接上的那筆照留，跟主角一樣）。
 */
export async function deleteListItems(char: CharacterProfile, items: DateStoryListItem[], updateCharacter: UpdateCharacter, followersOf?: FollowersOf): Promise<{ messages: number; stories: number }> {
    let messages = 0;
    let stories = 0;
    let working = char;
    const localUpdate: UpdateCharacter = (id, patch) => { working = { ...working, ...patch }; updateCharacter(id, patch); };
    for (const item of items) {
        const ids = item.messages.map(m => m.id);
        if (ids.length) {
            await undoMeetingJumpsForMessages({ char: working, storyId: item.story?.id, messageIds: ids, updateCharacter: localUpdate, followers: followersOf?.(item.story) }).catch(() => 0);
            // 多人見面的段落連各角色線上的副本一起刪
            await deleteDateRows(item.messages);
            // 好幾個人的見面：那幾段可能被在場每一位算過，所有人的紀錄都看
            void rollbackAffinityForMessages(affinityScopeOf(char.id, item.messages), ids, 'message').catch(() => {});
            messages += ids.length;
        }
        if (item.story) {
            // 多人見面：還留在別人線上、沒掛在正本上的副本也收掉
            if (isGroupMeeting(item.story) && !isFictionMeeting(item.story)) {
                const left = await loadStoryMirrors(item.story).catch(() => []);
                if (left.length) await DB.deleteMessages(left.map(m => m.id));
            }
            // 演的那場（plans/meeting-merge.md 7.4）：演戲線程裡剩下的、演員寫的演後筆記一起刪
            if (isFictionMeeting(item.story)) await deletePlayLeftovers(item.story, item.messages).catch(e => console.warn('[見面記錄] 演戲線程沒清乾淨', e));
            await DB.deleteDateStory(item.story.id);
            stories++;
            if (item.story.id === working.activeDateStoryId) {
                localUpdate(char.id, { activeDateStoryId: undefined, savedDateState: undefined });
                dateSuspend.clear(char.id);
            }
        }
    }
    notifyStories();
    return { messages, stories };
}
