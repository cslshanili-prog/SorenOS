/**
 * 見面這一輪送出去的東西走哪一套（plans/meeting-merge.md 第 4 節、7.1）。
 * 名單只有主角一位、在場的你就是這條線那張卡：照舊走一對一（DatePrompts.buildSessionPayload／buildPeekPayload、buildMeetingPresetPayload），一字不差；
 * 好幾個角色、好幾個你、旁觀、換了別張卡、演的那場：走多人版（utils/meetingMultiPayload.ts，判斷在 meetingPresence.ts 的 meetingGroupPrompt）。
 * DateApp 的送出、重擲、感知開場、預設開場都過這裡。
 */

import type { CharacterProfile, DateStory, Emoji, Message, StoryTheaterMask, UserProfile } from '../../types';
import { DatePrompts, buildDateOpeningInstruction, type ApiMessage, type DateMeetup, type DateOpeningMode } from '../../utils/datePrompts';
import type { DateBridgeMeta } from '../../utils/storyBridgeMeta';
import { buildMeetingPresetPayload } from '../../utils/meetingPresetSession';
import type { MeetingPresetGeneration, MeetingPresetRecord } from '../../utils/meetingPreset/types';
import type { DateClock } from '../../utils/dateStoryTime';
import { hasMeetingPresence, meetingGuests, meetingOnStage } from '../../utils/meetingCast';
import { meetingGroupPrompt, meetingIdentityName, meetingLinePersonaKey, resolveMeetingPresence } from '../../utils/meetingPresence';
import type { StoryPresent } from '../../utils/storyPresence';
import {
    buildMultiMeetingPresetPayload, buildMultiPeekPayload, buildMultiSessionPayload, meetingBondLock,
    type MeetingGathered, type MeetingMultiBase,
} from '../../utils/meetingMultiPayload';
import { buildMeetingOpeningInstruction, meetingNamesLabel } from '../../utils/meetingPrompt';
import { isApartMeeting } from '../../utils/meetingPlace';
import { personaKeyForChar } from '../../utils/userPersona';
import { loadOtherChats, otherChatsText } from '../../utils/otherChatsContext';

export interface MeetingTurnEnv {
    /** 全部角色（原樣，沒套線） */
    characters: CharacterProfile[];
    /** 沒套身份卡的用戶資料 */
    profileBase: UserProfile;
    vision: boolean;
    /** 原創人物（演的那場用；沒給當沒有） */
    masks?: StoryTheaterMask[];
}

/**
 * 一對一：主角在別處聊過的（近期群聊＋角色私聊，utils/otherChatsContext.ts）。
 * 跟私聊同一份；以前見面不帶，角色在角色私聊裡剛被交代的事，見面時會說「沒人告訴我」。多人版每位自己讀（meetingMultiPayload 的 deps）。
 */
const hostOtherChats = async (host: CharacterProfile, userProfile: UserProfile): Promise<string> =>
    otherChatsText(await loadOtherChats(host, userProfile, { scene: 'date' }).catch(() => null));

/** 這場在場的你（設過才有）；沒設過回 undefined */
export const meetingPresentFor = (env: MeetingTurnEnv, story: DateStory, host: CharacterProfile): StoryPresent[] | undefined =>
    hasMeetingPresence(story)
        ? resolveMeetingPresence(story, meetingLinePersonaKey(story, host, env.profileBase), env.profileBase, env.characters, env.masks || [])
        : undefined;

/** 這一輪走多人那套嗎（好幾個角色、好幾個你、旁觀、換了別張卡、演的那場） */
export const meetingTurnIsGroup = (env: MeetingTurnEnv, story: DateStory | null | undefined, host: CharacterProfile): story is DateStory =>
    !!story && meetingGroupPrompt(story, meetingPresentFor(env, story, host), meetingLinePersonaKey(story, host, env.profileBase));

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
    /**
     * 自訂預設的預填（messages 最後一則，同一個物件）：之後補的關係底線、第一句的說明、重新生成的要求
     * 一律插在它前面（utils/presetPrefill.ts）。內建規則沒有。
     */
    prefill?: ApiMessage;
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
    present: meetingPresentFor(env, input.story, input.host),
    masks: env.masks,
});

const multiTurn = (env: MeetingTurnEnv, story: DateStory, host: CharacterProfile, userProfile: UserProfile, gathered: MeetingGathered): MeetingMultiTurn => {
    const key = story.personaKey || host.primaryPersonaKey || personaKeyForChar(env.profileBase, host);
    // 關係底線：在場的你（設過照在場的身份卡；旁觀沒有）
    const users = gathered.present
        ? gathered.present.flatMap(p => (p.personaKey ? [{ key: p.personaKey, name: p.name }] : []))
        : key ? [{ key, name: userProfile.name || '' }] : [];
    return {
        gathered,
        charLabel: meetingNamesLabel(gathered.onStageNames),
        bondLock: meetingBondLock({
            chars: gathered.onStage.map(actor => ({ id: actor.view.id, name: actor.view.name })),
            users,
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
    if (meetingTurnIsGroup(env, story, host)) {
        const base = { ...multiBase(env, { story, host, userProfile, allMsgs, emojis, recap, clock }), ...(input.arrival ? { arrival: input.arrival } : {}) };
        if (preset) {
            const built = await buildMultiMeetingPresetPayload({ ...base, preset: preset.doc, userText, model: input.model });
            return { messages: built.messages, generation: built.generation, ...(built.prefill ? { prefill: built.prefill } : {}), multi: multiTurn(env, story, host, userProfile, built.gathered) };
        }
        const built = await buildMultiSessionPayload({ ...base, userText, variant: input.variant });
        return { messages: built.messages, multi: multiTurn(env, story, host, userProfile, built.gathered) };
    }
    const otherChats = await hostOtherChats(host, userProfile);
    if (preset) {
        const built = await buildMeetingPresetPayload({
            preset: preset.doc, char: host, userProfile, allMsgs, emojis, userText, useVisionDescriptions: env.vision,
            model: input.model, recap, clock, joinRule: input.joinRule, otherChats,
        });
        return { messages: built.messages, generation: built.generation, ...(built.prefill ? { prefill: built.prefill } : {}) };
    }
    const built = await DatePrompts.buildSessionPayload({
        char: host, userProfile, allMsgs, emojis, userText, variant: input.variant, useVisionDescriptions: env.vision, recap, clock, joinRule: input.joinRule, otherChats,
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
    if (meetingTurnIsGroup(env, story, host)) {
        const base = multiBase(env, { story, host, userProfile, allMsgs, emojis, clock });
        const built = await buildMultiPeekPayload({ ...base, openingMode: input.openingMode, meetup: input.meetup });
        return { messages: built.messages, multi: multiTurn(env, story, host, userProfile, built.gathered) };
    }
    const built = DatePrompts.buildPeekPayload({
        char: host, userProfile, allMsgs, emojis, useVisionDescriptions: env.vision,
        openingMode: input.openingMode, meetup: input.meetup, clock, bridge: input.bridge,
        otherChats: await hostOtherChats(host, userProfile),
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
    if (meetingTurnIsGroup(env, story, host)) {
        const base = multiBase(env, { story, host, userProfile, allMsgs, emojis, clock });
        const names = meetingOnStage(story)
            .map(id => (id === host.id ? host.name : base.guests.find(g => g.id === id)?.name))
            .filter((name): name is string => !!name);
        const present = base.present;
        const instruction = buildMeetingOpeningInstruction({
            names, hostName: host.name, userName: present ? meetingIdentityName(present) : (userProfile.name || ''),
            openingMode: input.openingMode, meetup: input.meetup, ...(present ? { you: { names: present.map(p => p.name) } } : {}),
            ...(isApartMeeting(story) ? { apart: true } : {}),
        });
        const built = await buildMultiMeetingPresetPayload({ ...base, preset: preset.doc, userText: instruction, model: input.model, opening: true });
        return { messages: built.messages, generation: built.generation, ...(built.prefill ? { prefill: built.prefill } : {}), multi: multiTurn(env, story, host, userProfile, built.gathered) };
    }
    const instruction = buildDateOpeningInstruction({ charName: host.name, userName: userProfile.name, openingMode: input.openingMode, meetup: input.meetup, bridge: input.bridge });
    // 歷史照原樣，尾巴補一則佔位：buildDateHistory 會把它當成本輪拿掉
    const pending = { id: -1, charId: host.id, role: 'user', type: 'text', content: instruction, timestamp: Date.now(), metadata: { source: 'date' } } as Message;
    const built = await buildMeetingPresetPayload({
        preset: preset.doc, char: host, userProfile, allMsgs: [...allMsgs, pending], emojis,
        userText: instruction, useVisionDescriptions: env.vision, model: input.model, clock,
        otherChats: await hostOtherChats(host, userProfile),
    });
    return { messages: built.messages, generation: built.generation, ...(built.prefill ? { prefill: built.prefill } : {}) };
}
