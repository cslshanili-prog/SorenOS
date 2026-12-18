/**
 * 一場見面裡有誰（plans/meeting-merge.md 第 1 節）。純邏輯。
 *
 * - 主角＝`DateStory.charId`：這場掛在 TA 的線上，訊息的正本放在那裡。
 * - 名單＝`DateStory.cast`（第一位一定是主角）；沒有＝只有主角，就是一對一，所有路徑跟以前一字不差。
 * - 多人＝名單超過一位。加入過就算，後來只剩一位在場也照多人的寫法（每段照舊記在場名單）。
 * - 現在不在場的記在 `offstageIds`；至少留一位在場，全被標成不在時當主角在場。
 * 讀訊息上的在場名單、副本在零依賴的 utils/meetingCastMeta.ts。
 */

import type { ChatLine, DateStory } from '../types';

type CastFields = Pick<DateStory, 'charId'> & Partial<Pick<DateStory, 'cast' | 'offstageIds' | 'castAuto' | 'returnKnowledge'>>;

const uniq = (ids: Array<string | undefined | null>): string[] => {
    const out: string[] = [];
    for (const id of ids) if (typeof id === 'string' && id && !out.includes(id)) out.push(id);
    return out;
};

/** 這場的名單（主角第一位） */
export const meetingCast = (story: CastFields): string[] => uniq([story.charId, ...(story.cast || [])]);

/** 主角以外被找來的人 */
export const meetingGuests = (story: CastFields): string[] => meetingCast(story).slice(1);

/** 好幾個人的見面 */
export const isMultiMeeting = (story: CastFields | null | undefined): boolean => !!story && meetingCast(story).length > 1;

/** 這個角色在不在這場的名單上（主角也算） */
export const meetingIncludes = (story: CastFields, charId: string): boolean => meetingCast(story).includes(charId);

/** 現在在場的（照名單順序）；全被標成不在時當成主角在場 */
export const meetingOnStage = (story: CastFields): string[] => {
    const cast = meetingCast(story);
    const off = new Set(story.offstageIds || []);
    const on = cast.filter(id => !off.has(id));
    return on.length > 0 ? on : [story.charId];
};

/** 新的一段要記的在場名單：一對一不記（沒有＝只有主角） */
export const segmentStage = (story: CastFields | null | undefined): string[] | undefined =>
    story && isMultiMeeting(story) ? meetingOnStage(story) : undefined;

/** AI 能不能自己讓人來去（預設可以） */
export const meetingCastAuto = (story: Pick<DateStory, 'castAuto'>): boolean => story.castAuto !== false;

/** 回來的人知道多少（預設只知道別人告訴他的） */
export const meetingReturnKnowledge = (story: Pick<DateStory, 'returnKnowledge'>): 'told' | 'gist' =>
    story.returnKnowledge === 'gist' ? 'gist' : 'told';

/** 加人：加進名單、從下一段起在場（本來在名單上、走開了的就是回來）。回傳要寫回故事的欄位；沒變回 null */
export function joinMeeting(story: CastFields, ids: string[]): Pick<DateStory, 'cast' | 'offstageIds'> | null {
    const cast = meetingCast(story);
    const add = uniq(ids).filter(id => !cast.includes(id));
    const back = uniq(ids).filter(id => (story.offstageIds || []).includes(id));
    if (add.length === 0 && back.length === 0) return null;
    const offstage = (story.offstageIds || []).filter(id => !back.includes(id));
    return { cast: [...cast, ...add], offstageIds: offstage.length ? offstage : undefined };
}

/**
 * 離開／回來（從下一段起）。不在名單上的不理；最後一位在場的不能走（回 null）。
 * 回傳要寫回故事的欄位；沒變回 null。
 */
export function setMeetingOffstage(story: CastFields, id: string, off: boolean): Pick<DateStory, 'offstageIds'> | null {
    const cast = meetingCast(story);
    if (!cast.includes(id)) return null;
    const current = new Set((story.offstageIds || []).filter(item => cast.includes(item)));
    if (off === current.has(id)) return null;
    if (off) {
        const remaining = cast.filter(item => item !== id && !current.has(item));
        if (remaining.length === 0) return null;
        current.add(id);
    } else {
        current.delete(id);
    }
    const next = cast.filter(item => current.has(item));
    return { offstageIds: next.length ? next : undefined };
}

/** 這場的正本放在哪條線（主角那條） */
export const meetingThreadOf = (story: Pick<DateStory, 'charId' | 'personaKey'>): ChatLine =>
    story.personaKey ? { charId: story.charId, personaKey: story.personaKey } : { charId: story.charId };

/** 清單上那行小字：「和阿澈、小林」（不含 viewer 自己）；沒有別人回空字串 */
export function meetingWithLabel(story: CastFields, viewerId: string, nameOf: (id: string) => string | undefined): string {
    const names = meetingCast(story).filter(id => id !== viewerId).map(id => nameOf(id)?.trim()).filter((name): name is string => !!name);
    return names.length ? `和${names.join('、')}` : '';
}
