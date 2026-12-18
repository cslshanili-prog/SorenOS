/**
 * 見面這一輪送出去的東西走哪一套（plans/meeting-merge.md 第 4 節）。
 * 名單只有主角一位：照舊走一對一（DatePrompts.buildSessionPayload／buildPeekPayload、buildMeetingPresetPayload），一字不差；
 * 超過一位：走多人版（utils/meetingMultiPayload.ts）。DateApp 的送出、重擲、感知開場、預設開場都過這裡。
 */

import type { CharacterProfile, DateStory, Emoji, Message, UserProfile } from '../../types';
import { DatePrompts, buildDateOpeningInstruction, type ApiMessage, type DateMeetup, type DateOpeningMode } from '../../utils/datePrompts';
import type { DateBridgeMeta } from '../../utils/storyBridgeMeta';
import { buildMeetingPresetPayload } from '../../utils/meetingPresetSession';
import type { MeetingPresetGeneration, MeetingPresetRecord } from '../../utils/meetingPreset/types';
import type { DateClock } from '../../utils/dateStoryTime';
import { isMultiMeeting, meetingGuests, meetingOnStage } from '../../utils/meetingCast';
import {
    buildMultiMeetingPresetPayload, buildMultiPeekPayload, buildMultiSessionPayload, meetingBondLock,
    type MeetingGathered, type MeetingMultiBase,
} from '../../utils/meetingMultiPayload';
import { buildMeetingOpeningInstruction, meetingNamesLabel } from '../../utils/meetingPrompt';
import { personaKeyForChar } from '../../utils/userPersona';

export interface MeetingTurnEnv {
    /** 全部角色（原樣，沒套線） */
    characters: CharacterProfile[];
    /** 沒套身份卡的用戶資料 */
    profileBase: UserProfile;
    vision: boolean;
}

/** 多人那輪多帶的：收集到的東西（落地讀名單、加人名單）、{{char}} 那串名字、最後那句關係底線 */
export interface MeetingMultiTurn {
    gathered: MeetingGathered;
    charLabel: string;
    bondLock: string;
}

export interface MeetingTurnPayload {
    messages: ApiMessage[];
    generation?: MeetingPresetGeneration;
    multi?: MeetingMultiTurn;
}

const multiBase = (env: MeetingTurnEnv, input: {
    story: DateStory; host: CharacterProfile; userProfile: UserProfile; allMsgs: Message[]; emojis: Emoji[];
    recap?: string; clock: DateClock | null;
}): MeetingMultiBase => ({
    story: input.story,
    host: input.host,
    guests: meetingGuests(input.story).map(id => env.characters.find(c => c.id === id)).filter((c): c is CharacterProfile => !!c),
    characters: env.characters,
    userProfile: input.userProfile,
    profileBase: env.profileBase,
    allMsgs: input.allMsgs,
    emojis: input.emojis,
    useVisionDescriptions: env.vision,
    recap: input.recap,
    clock: input.clock,
    joinSuggest: input.host.dateJoinSuggest !== false,
});

const multiTurn = (env: MeetingTurnEnv, story: DateStory, host: CharacterProfile, userProfile: UserProfile, gathered: MeetingGathered): MeetingMultiTurn => {
    const key = story.personaKey || host.primaryPersonaKey || personaKeyForChar(env.profileBase, host);
    return {
        gathered,
        charLabel: meetingNamesLabel(gathered.onStageNames),
        bondLock: meetingBondLock({
            chars: gathered.onStage.map(actor => ({ id: actor.view.id, name: actor.view.name })),
            users: key ? [{ key, name: userProfile.name || '' }] : [],
        }),
    };
};

/** 送出／重擲這一輪（userText 是給模型看的那句：「繼續」時是那段指示） */
export async function buildMeetingTurnPayload(env: MeetingTurnEnv, input: {
    story: DateStory | null;
    preset: MeetingPresetRecord | null;
    /** 主角（已套這場的大綱與情緒） */
    host: CharacterProfile;
    userProfile: UserProfile;
    allMsgs: Message[];
    emojis: Emoji[];
    userText: string;
    variant: 'send' | 'reroll';
    recap: string;
    clock: DateClock | null;
    model?: string;
    /** 一對一的加人教法（多人自己算） */
    joinRule: string;
    /** 多人：剛加進來、這一段要交代到場的人（meetingArrivalNote 那句） */
    arrival?: string;
}): Promise<MeetingTurnPayload> {
    const { story, preset, host, userProfile, allMsgs, emojis, userText, recap, clock } = input;
    if (story && isMultiMeeting(story)) {
        const base = { ...multiBase(env, { story, host, userProfile, allMsgs, emojis, recap, clock }), ...(input.arrival ? { arrival: input.arrival } : {}) };
        if (preset) {
            const built = await buildMultiMeetingPresetPayload({ ...base, preset: preset.doc, userText, model: input.model });
            return { messages: built.messages, generation: built.generation, multi: multiTurn(env, story, host, userProfile, built.gathered) };
        }
        const built = await buildMultiSessionPayload({ ...base, userText, variant: input.variant });
        return { messages: built.messages, multi: multiTurn(env, story, host, userProfile, built.gathered) };
    }
    if (preset) {
        const built = await buildMeetingPresetPayload({
            preset: preset.doc, char: host, userProfile, allMsgs, emojis, userText, useVisionDescriptions: env.vision,
            model: input.model, recap, clock, joinRule: input.joinRule,
        });
        return { messages: built.messages, generation: built.generation };
    }
    const built = await DatePrompts.buildSessionPayload({
        char: host, userProfile, allMsgs, emojis, userText, variant: input.variant, useVisionDescriptions: env.vision, recap, clock, joinRule: input.joinRule,
    });
    return { messages: built.messages };
}

/** 感知頁的開場（內建規則）；名單超過一位寫 TA 們一起 */
export async function buildMeetingPeekPayload(env: MeetingTurnEnv, input: {
    story: DateStory | null;
    host: CharacterProfile;
    userProfile: UserProfile;
    allMsgs: Message[];
    emojis: Emoji[];
    openingMode: DateOpeningMode;
    meetup?: DateMeetup;
    clock: DateClock | null;
    bridge?: DateBridgeMeta | null;
}): Promise<MeetingTurnPayload> {
    const { story, host, userProfile, allMsgs, emojis, clock } = input;
    if (story && isMultiMeeting(story)) {
        const base = multiBase(env, { story, host, userProfile, allMsgs, emojis, clock });
        const built = await buildMultiPeekPayload({ ...base, openingMode: input.openingMode, meetup: input.meetup });
        return { messages: built.messages, multi: multiTurn(env, story, host, userProfile, built.gathered) };
    }
    const built = DatePrompts.buildPeekPayload({
        char: host, userProfile, allMsgs, emojis, useVisionDescriptions: env.vision,
        openingMode: input.openingMode, meetup: input.meetup, clock, bridge: input.bridge,
    });
    return { messages: built.messages };
}

/** 自訂預設的開場：開場指示當成這一輪的用戶輸入 */
export async function buildMeetingPresetOpeningPayload(env: MeetingTurnEnv, input: {
    story: DateStory | null;
    preset: MeetingPresetRecord;
    host: CharacterProfile;
    userProfile: UserProfile;
    allMsgs: Message[];
    emojis: Emoji[];
    openingMode: DateOpeningMode;
    meetup?: DateMeetup;
    clock: DateClock | null;
    bridge?: DateBridgeMeta | null;
    model?: string;
}): Promise<MeetingTurnPayload> {
    const { story, preset, host, userProfile, allMsgs, emojis, clock } = input;
    if (story && isMultiMeeting(story)) {
        const base = multiBase(env, { story, host, userProfile, allMsgs, emojis, clock });
        const names = meetingOnStage(story)
            .map(id => (id === host.id ? host.name : base.guests.find(g => g.id === id)?.name))
            .filter((name): name is string => !!name);
        const instruction = buildMeetingOpeningInstruction({ names, hostName: host.name, userName: userProfile.name || '', openingMode: input.openingMode, meetup: input.meetup });
        const built = await buildMultiMeetingPresetPayload({ ...base, preset: preset.doc, userText: instruction, model: input.model, opening: true });
        return { messages: built.messages, generation: built.generation, multi: multiTurn(env, story, host, userProfile, built.gathered) };
    }
    const instruction = buildDateOpeningInstruction({ charName: host.name, userName: userProfile.name, openingMode: input.openingMode, meetup: input.meetup, bridge: input.bridge });
    // 歷史照原樣，尾巴補一則佔位：buildDateHistory 會把它當成本輪拿掉
    const pending = { id: -1, charId: host.id, role: 'user', type: 'text', content: instruction, timestamp: Date.now(), metadata: { source: 'date' } } as Message;
    const built = await buildMeetingPresetPayload({
        preset: preset.doc, char: host, userProfile, allMsgs: [...allMsgs, pending], emojis,
        userText: instruction, useVisionDescriptions: env.vision, model: input.model, clock,
    });
    return { messages: built.messages, generation: built.generation };
}
