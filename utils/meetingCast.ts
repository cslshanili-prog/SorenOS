/**
 * 一場見面裡有誰（plans/meeting-merge.md 第 1 節）。純邏輯。
 *
 * - 主角＝`DateStory.charId`：這場掛在 TA 的線上，訊息的正本放在那裡。
 * - 名單＝`DateStory.cast`（第一位一定是主角）；沒有＝只有主角，就是一對一，所有路徑跟以前一字不差。
 * - 多人＝名單超過一位。加入過就算，後來只剩一位在場也照多人的寫法（每段照舊記在場名單）。
 * - 現在不在場的記在 `offstageIds`；至少留一位在場，全被標成不在時當主角在場。
 * 讀訊息上的在場名單、副本在零依賴的 utils/meetingCastMeta.ts。
 */

import type { ChatLine, DateStory, MeetingArrival } from '../types';

type CastFields = Pick<DateStory, 'charId'> & Partial<Pick<DateStory, 'cast' | 'offstageIds' | 'castAuto' | 'returnKnowledge' | 'presence' | 'fiction'>>;

const uniq = (ids: Array<string | undefined | null>): string[] => {
    const out: string[] = [];
    for (const id of ids) if (typeof id === 'string' && id && !out.includes(id)) out.push(id);
    return out;
};

/** 這場的名單（主角第一位） */
export const meetingCast = (story: CastFields): string[] => uniq([story.charId, ...(story.cast || [])]);

/** 主角以外被找來的人 */
export const meetingGuests = (story: CastFields): string[] => meetingCast(story).slice(1);

/** 好幾個人的見面（好幾個角色）：演員列、離席入場、加人用它 */
export const isMultiMeeting = (story: CastFields | null | undefined): boolean => !!story && meetingCast(story).length > 1;

/** 設過在場的你（plans/meeting-merge.md 7.1）：好幾個你、旁觀，或演的那場選的人物。設過就算 */
export const hasMeetingPresence = (story: Pick<DateStory, 'presence'> | null | undefined): boolean => !!story && Array.isArray(story.presence);

/** 這場是演的（plans/meeting-merge.md 7.3） */
export const isFictionMeeting = (story: Pick<DateStory, 'fiction'> | null | undefined): boolean => story?.fiction === true;

/**
 * 照「好幾個人」的寫法（提示詞、副本、評估、記憶、總結…）：名單超過一位、設過在場的你、或演的那場。
 * 三樣都沒有＝一對一，所有路徑一字不差。
 */
export const isGroupMeeting = (story: CastFields | null | undefined): boolean =>
    !!story && (isMultiMeeting(story) || hasMeetingPresence(story) || isFictionMeeting(story));

/** 這個角色在不在這場的名單上（主角也算） */
export const meetingIncludes = (story: CastFields, charId: string): boolean => meetingCast(story).includes(charId);

/** 現在在場的（照名單順序）；全被標成不在時當成主角在場 */
export const meetingOnStage = (story: CastFields): string[] => {
    const cast = meetingCast(story);
    const off = new Set(story.offstageIds || []);
    const on = cast.filter(id => !off.has(id));
    return on.length > 0 ? on : [story.charId];
};

/** 新的一段要記的在場名單：一對一不記（沒有＝只有主角）；照好幾個人寫法的那場只有主角也記 */
export const segmentStage = (story: CastFields | null | undefined): string[] | undefined =>
    story && isGroupMeeting(story) ? meetingOnStage(story) : undefined;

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

/**
 * 你從加人頁（或加入小卡、點頭像請回來）找人進來：加進名單、從下一段起在場，記成「剛到」（下一輪那段交代 TA 怎麼出現）。
 * 已經有人剛到還沒寫到的就併在一起；怎麼來的照新的那句（沒寫就留舊的）。剛被你請走、還沒寫到的又請回來＝兩筆抵掉。
 * 只有名單上原本就在場的人＝沒變，回 null。
 */
export function arriveMeeting(
    story: CastFields & Pick<DateStory, 'arrival'>,
    ids: string[],
    how: string | undefined,
    now: number,
    /** 上一段已經寫到 TA 出現（加入小卡）：下一輪不用再交代怎麼來的 */
    shown = false,
): Pick<DateStory, 'cast' | 'offstageIds' | 'arrival'> | null {
    const joined = joinMeeting(story, ids);
    if (!joined) return null;
    const before = meetingCast(story);
    const fresh = uniq(ids).filter(id => !before.includes(id) || (story.offstageIds || []).includes(id));
    const text = (how || '').replace(/\s+/g, ' ').trim().slice(0, 80);
    const pending = story.arrival;
    const pendingLeft = pending?.left || [];
    // 剛請走又請回來（中間沒寫到）：當作沒走過
    const cancelled = fresh.filter(id => pendingLeft.includes(id));
    const arriving = fresh.filter(id => !cancelled.includes(id));
    const nextIds = uniq([...(pending?.ids || []).filter(id => joined.cast!.includes(id)), ...arriving]);
    const back = uniq([...(pending?.back || []), ...arriving.filter(id => before.includes(id))]).filter(id => nextIds.includes(id));
    const left = pendingLeft.filter(id => !cancelled.includes(id));
    const arrival = cleanArrival({
        ids: nextIds,
        ...(back.length ? { back } : {}),
        ...(left.length ? { left } : {}),
        ...(text ? { how: text } : pending?.how ? { how: pending.how } : {}),
        // 併進來的有一位還沒被寫到，就照「剛到」交代
        ...(shown && (!pending?.ids?.length || pending.shown) ? { shown: true } : {}),
        at: now,
    });
    return { ...joined, arrival };
}

/**
 * 你點頭像請人先離開（從下一段起不在）：記成「剛走」（下一輪那段自然帶過 TA 離開）。剛到還沒寫到的又被請走＝當作沒來過。
 * 最後一位在場的不能走、不在名單上的不理，回 null。
 */
export function leaveMeeting(
    story: CastFields & Pick<DateStory, 'arrival'>,
    id: string,
    now: number,
): Pick<DateStory, 'offstageIds' | 'arrival'> | null {
    const patch = setMeetingOffstage(story, id, true);
    if (!patch) return null;
    const pending = story.arrival;
    // 剛加進來、還沒寫到 TA 出現就又請走：當作沒來過（加入小卡那種已經寫到 TA 出現的，照樣交代 TA 離開）
    const neverShown = (pending?.ids || []).includes(id) && !pending?.shown;
    const arrival = cleanArrival({
        ids: (pending?.ids || []).filter(item => item !== id),
        ...(pending?.back?.length ? { back: pending.back.filter(item => item !== id) } : {}),
        left: neverShown ? (pending?.left || []) : uniq([...(pending?.left || []), id]),
        ...(pending?.how ? { how: pending.how } : {}),
        ...(pending?.shown ? { shown: true } : {}),
        at: now,
    });
    return { ...patch, arrival };
}

/** 整理成要存的樣子：空的欄位拿掉；什麼都沒有回 undefined（故事上清掉） */
function cleanArrival(raw: MeetingArrival): MeetingArrival | undefined {
    const ids = uniq(raw.ids);
    const back = uniq(raw.back || []).filter(id => ids.includes(id));
    const left = uniq(raw.left || []).filter(id => !ids.includes(id));
    if (!ids.length && !left.length) return undefined;
    return {
        ids,
        ...(back.length ? { back } : {}),
        ...(left.length ? { left } : {}),
        ...(raw.how ? { how: raw.how } : {}),
        ...(raw.shown && ids.length ? { shown: true } : {}),
        at: raw.at,
    };
}

/** 你剛改、還沒寫到的名單：剛到的只算現在還在場的、剛走的只算現在還不在的；都沒有回 null */
export function pendingArrival(story: CastFields & Pick<DateStory, 'arrival'>): MeetingArrival | null {
    const arrival = story.arrival;
    if (!arrival) return null;
    const on = meetingOnStage(story);
    const cast = meetingCast(story);
    const ids = (arrival.ids || []).filter(id => on.includes(id) && id !== story.charId);
    const left = (arrival.left || []).filter(id => cast.includes(id) && !on.includes(id));
    return cleanArrival({ ...arrival, ids, left }) ?? null;
}

/**
 * 撤回 AI 寫的名單變化（只改名單，正文不動）：那次離開的、現在還不在的請回來；那次回來的、現在還在的請走。
 * 會把最後一位在場的請走時那一位留著。回傳要寫回故事的欄位；沒變回 null。
 */
export function undoCastChange(story: CastFields, change: { exits: string[]; enters: string[] }): Pick<DateStory, 'offstageIds'> | null {
    let current: CastFields = story;
    let changed = false;
    for (const id of change.exits) {
        const patch = setMeetingOffstage(current, id, false);
        if (patch) { current = { ...current, ...patch }; changed = true; }
    }
    for (const id of change.enters) {
        const patch = setMeetingOffstage(current, id, true);
        if (patch) { current = { ...current, ...patch }; changed = true; }
    }
    return changed ? { offstageIds: current.offstageIds } : null;
}

const namesText = (ids: string[], nameOf: (id: string) => string | undefined): string =>
    ids.map(id => nameOf(id)?.trim()).filter((name): name is string => !!name).join('、');

/** 見面畫面那條名單變化分隔線（AI 寫的 `[[離席|…]]`／`[[入場|…]]`）：「小雨離開了，阿澈回來了」；名字都找不到回空字串 */
export function castChangeText(change: { exits: string[]; enters: string[] }, nameOf: (id: string) => string | undefined): string {
    const exits = namesText(change.exits, nameOf);
    const enters = namesText(change.enters, nameOf);
    return [exits ? `${exits}離開了` : '', enters ? `${enters}回來了` : ''].filter(Boolean).join('，');
}

/** 你改的名單寫到了的那段上面那條線：「小雨加進來了（從車站趕來），阿澈先離開了」；名字都找不到回空字串 */
export function arrivalText(arrival: { ids: string[]; back?: string[]; left?: string[]; how?: string }, nameOf: (id: string) => string | undefined): string {
    const back = arrival.back || [];
    const fresh = namesText(arrival.ids.filter(id => !back.includes(id)), nameOf);
    const returners = namesText(arrival.ids.filter(id => back.includes(id)), nameOf);
    const leavers = namesText(arrival.left || [], nameOf);
    const how = arrival.how?.trim() ? `（${arrival.how.trim()}）` : '';
    return [
        fresh ? `${fresh}加進來了${how}` : '',
        returners ? `${returners}回來了${fresh ? '' : how}` : '',
        leavers ? `${leavers}先離開了` : '',
    ].filter(Boolean).join('，');
}

/** 演的那場的演戲線程（plans/meeting-merge.md 7.3）：正本放這裡，不放任何人的線 */
export const PLAY_THREAD_PREFIX = 'meet-play:';
export const playThreadId = (storyId: string): string => `${PLAY_THREAD_PREFIX}${storyId}`;
export const isPlayThreadId = (charId: string | undefined): boolean => typeof charId === 'string' && charId.startsWith(PLAY_THREAD_PREFIX);

/** 這場的正本放在哪條線：主角那條；演的那場放演戲線程 */
export const meetingThreadOf = (story: Pick<DateStory, 'charId' | 'personaKey'> & Partial<Pick<DateStory, 'id' | 'fiction'>>): ChatLine =>
    story.fiction === true && story.id ? { charId: playThreadId(story.id) }
        : story.personaKey ? { charId: story.charId, personaKey: story.personaKey } : { charId: story.charId };

/** 清單上那行小字：「和阿澈、小林」（不含 viewer 自己）；沒有別人回空字串 */
export function meetingWithLabel(story: CastFields, viewerId: string, nameOf: (id: string) => string | undefined): string {
    const names = meetingCast(story).filter(id => id !== viewerId).map(id => nameOf(id)?.trim()).filter((name): name is string => !!name);
    return names.length ? `和${names.join('、')}` : '';
}
