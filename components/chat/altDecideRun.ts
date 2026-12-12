/**
 * 每日總結寫好之後，本人想一次要不要開小號、要不要用小號（再）來加你（plans/new-friends.md 第 2 批）。
 * 純邏輯在 utils/altDecide.ts；想完照舊發 ALT_ACTION_EVENT，由 OSContext 開小號、排申請（跟標籤同一條路）。
 */
import type { APIConfig, CharacterProfile, MemoryFragment, UserProfile } from '../../types';
import { ContextBuilder } from '../../utils/context';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { extractContent, safeFetchJson } from '../../utils/safeApi';
import { lineFor, lineView } from '../../utils/chatLine';
import { isOnStage } from '../../utils/castRole';
import { isPersonaLinesEnabled } from '../../utils/devDebug';
import { getLocalDateKey } from '../../utils/localDate';
import { getMomentsContextForChar } from '../../utils/momentsContext';
import { strangerAddsOn } from '../../utils/newFriends';
import { personaKeyForChar, profileForPersonaKey, REAL_IDENTITY_PERSONA_ID, resolveUserProfileForChar } from '../../utils/userPersona';
import { ALT_ACTION_EVENT, buildOwnerAltPrompt, type AltActionDetail } from '../../utils/altFriend';
import type { AltTagsOut } from '../../utils/relationshipChat';
import { altDecideScope, altThoughtOf, buildAltDecidePrompt, hasAltDecision, parseAltDecision, pickSummaryForAltDecide } from '../../utils/altDecide';
import { trackEvent } from '../../utils/analytics';

const running = new Set<string>();

/**
 * 這次新寫好的總結（added）裡挑一筆想一次。沒東西可想、不在戲裡、關係線沒開、已經照這筆想過的都直接回。
 * 回傳寫回本人的 altThought（沒想就 null）。
 */
export async function decideAltsAfterSummary(args: {
    char: CharacterProfile;
    added: MemoryFragment[];
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    updateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
    now?: number;
}): Promise<CharacterProfile['altThought'] | null> {
    const { char, characters, profileBase } = args;
    if (char.altOf || !isOnStage(char) || !isPersonaLinesEnabled() || running.has(char.id)) return null;
    const now = args.now ?? Date.now();
    const memory = pickSummaryForAltDecide(args.added, getLocalDateKey(new Date(now)), char.altThought);
    if (!memory) return null;
    const addsOn = strangerAddsOn(profileBase);
    const scope = altDecideScope(char, characters, addsOn);
    if (!hasAltDecision(scope)) return null;
    running.add(char.id);
    try {
        const personaKey = memory.personaKey || char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID;
        const user = profileForPersonaKey(profileBase, personaKey);
        const view = lineView(char, lineFor(char, memory.personaKey));
        const api = resolveCharacterChatApi(view, args.apiConfig);
        if (!api.baseUrl || !api.apiKey) return null;
        const moments = await getMomentsContextForChar(char.id, user.name).catch(() => '');
        const prompt = buildAltDecidePrompt({ owner: char, userName: user.name, scope, addsOn, summary: memory, moments, last: char.altThought });
        const data = await safeFetchJson(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey}` },
            body: JSON.stringify({
                model: api.model,
                messages: [
                    { role: 'system', content: ContextBuilder.buildCoreContext(view, user, true) },
                    { role: 'user', content: prompt },
                ],
                temperature: 0.85,
                max_tokens: 1200,
            }),
        }, 1, 120_000, { appName: '新的朋友', charId: char.id, charName: char.name, purpose: '想要不要開小號' });
        const decision = parseAltDecision(extractContent(data), { owner: char, scope, addsOn });
        if (!decision) return null;
        const thought = altThoughtOf(decision, { memory, personaKey, now });
        args.updateCharacter(char.id, { altThought: thought });
        const send = (detail: Omit<AltActionDetail, 'ownerId' | 'personaKey' | 'via'>) =>
            window.dispatchEvent(new CustomEvent<AltActionDetail>(ALT_ACTION_EVENT, { detail: { ownerId: char.id, personaKey, via: 'summary', ...detail } }));
        if (decision.open) send({ openAlt: decision.open, altAdd: null });
        for (const add of decision.add) send({ openAlt: null, altAdd: add });
        trackEvent('角色想过开小号', { 结果: decision.open ? '开了' : decision.add.length ? '加了' : '都没有' });
        return thought;
    } finally {
        running.delete(char.id);
    }
}

// ─── 角色私聊也教（第 2 批） ───

/** 角色私聊「讓他們聊一輪」時給 self 的那段（沒小號又沒名額、或是小號自己，回空字串） */
export function pairAltNote(self: CharacterProfile, other: Pick<CharacterProfile, 'name'>, characters: CharacterProfile[], profileBase: UserProfile): string {
    if (self.altOf || !isPersonaLinesEnabled()) return '';
    const user = resolveUserProfileForChar(profileBase, self);
    return buildOwnerAltPrompt(self, characters, user.name, { scene: 'pair', partnerName: other.name, addsOn: strangerAddsOn(profileBase) });
}

/** 那一輪寫了小號標籤：照舊發 ALT_ACTION_EVENT（加的是 self 認識的那張卡） */
export function dispatchPairAltTags(self: CharacterProfile, out: AltTagsOut | undefined, profileBase: UserProfile): void {
    if (!out || (!out.openAlt && !out.altAdd) || self.altOf) return;
    window.dispatchEvent(new CustomEvent<AltActionDetail>(ALT_ACTION_EVENT, {
        detail: { ownerId: self.id, personaKey: personaKeyForChar(profileBase, self), openAlt: out.openAlt, altAdd: out.altAdd, via: 'pair' },
    }));
}
