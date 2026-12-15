/**
 * 陪伴轉成劇情的寫庫那半（plans/companion-to-story.md）。純邏輯在 utils/companionToStory.ts。
 *
 * 建一齣真實時間陪伴的劇情、在見面最後一則記 `dateToStory`（分隔線）、提議小卡記上建好的劇情；
 * 原本那場陪伴不動（不完結、不清存檔）。
 */

import type { CharacterProfile, DateStory, Message, StoryFromCompanion, StoryTheaterEntry, UserProfile } from '../../types';
import { DB } from '../../utils/db';
import {
    buildCompanionStoryEntry, toStoryPremise, toStoryTime,
} from '../../utils/companionToStory';
import { createStoryTheaterDraft, dedupeTheaterWorldbooks, normalizeStoryTheater, withBuiltInStoryPresets } from '../../utils/storyTheater';
import { defaultStoryPresetId } from '../../utils/presetBinding';
import { makeDateClock } from '../../utils/dateStoryTime';
import { resolveCharTimeZone } from '../../utils/timezone';
import { calendarWallNow, resolveCharCalendar } from '../../utils/worldCalendar';
import { lineViewPersonaKey, personaKeyForChar, resolveUserProfileForChar } from '../../utils/userPersona';
import { upsertStoryScene } from '../../utils/storySceneRegistry';
import { refreshMomentsGraph } from '../../utils/momentsContext';
import type { CompanionToStoryRequest } from './CompanionToStoryPage';

/** 陪伴裡的你是哪張卡（身份鍵）：非主線照線，主線照角色認識的那張 */
export const companionPersonaKey = (profileBase: UserProfile, char: CharacterProfile): string =>
    lineViewPersonaKey(char) || personaKeyForChar(profileBase, char);

export async function createStoryFromCompanion(input: {
    /** 見面裡的角色（線視圖） */
    char: CharacterProfile;
    /** 全部角色（原始的，演員照這份） */
    characters: CharacterProfile[];
    profileBase: UserProfile;
    story: DateStory | null;
    dateTitle: string;
    /** 這場見面的段落（照順序），分隔線掛在最後一則 */
    segments: Message[];
    request: CompanionToStoryRequest;
}): Promise<StoryTheaterEntry> {
    const { char, characters, profileBase, story, request } = input;
    const personaKey = companionPersonaKey(profileBase, char);
    const userName = resolveUserProfileForChar(profileBase, char).name;
    const joiners = request.joinerIds.flatMap(id => { const c = characters.find(x => x.id === id); return c ? [c] : []; });
    const actor = characters.find(c => c.id === char.id) || char;
    const tz = resolveCharTimeZone(char);
    const timeline = resolveCharCalendar(char);
    const time = toStoryTime(makeDateClock(char, story), ms => calendarWallNow(tz, timeline, ms));
    const presets = withBuiltInStoryPresets((await DB.getStoryTheaterPresets()).filter(p => !p.builtIn));
    const marker = input.segments[input.segments.length - 1];
    const now = Date.now();
    const fromCompanion: StoryFromCompanion = {
        charId: char.id,
        personaKey,
        ...(story?.id ? { dateStoryId: story.id } : {}),
        dateTitle: input.dateTitle,
        scene: request.scene,
        privateNote: request.privateNote,
        how: request.how,
        ...(request.tail ? { tail: request.tail } : {}),
        joinerIds: joiners.map(c => c.id),
        ...(marker ? { markerMessageId: marker.id } : {}),
        at: now,
    };
    const entry = normalizeStoryTheater(buildCompanionStoryEntry(createStoryTheaterDraft(now), {
        title: request.title,
        premise: toStoryPremise(char.name, userName, joiners.map(c => c.name), request.how, input.dateTitle),
        charId: char.id,
        joinerIds: joiners.map(c => c.id),
        personaKey,
        time,
        worldbookIds: dedupeTheaterWorldbooks([actor, ...joiners]).map(book => book.id),
        presetId: defaultStoryPresetId(profileBase, presets.map(p => p.id)),
        fromCompanion,
    }));
    await DB.saveStoryTheater(entry);
    upsertStoryScene(entry);
    refreshMomentsGraph();
    const dateToStory = { theaterId: entry.id, title: entry.title, joinerNames: joiners.map(c => c.name) };
    if (marker) await DB.updateMessageMetadata(marker.id, prev => ({ ...(prev || {}), dateToStory }));
    if (request.proposalMessageId) {
        await DB.updateMessageMetadata(request.proposalMessageId, prev => prev?.dateJoinProposal
            ? { ...prev, dateJoinProposal: { ...prev.dateJoinProposal, theaterId: entry.id } }
            : prev);
    }
    return entry;
}
