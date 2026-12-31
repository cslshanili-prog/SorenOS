/**
 * 每日總結寫好之後，本人想一次要不要開小號、要不要用小號（再）來加你（plans/new-friends.md 第 2 批）。
 * 純邏輯在 utils/altDecide.ts；想完照舊發 ALT_ACTION_EVENT，由 OSContext 開小號、排申請（跟標籤同一條路）。
 * 第 4 批：組好的提示詞交得給雲端就交（components/chat/newFriendsCloud.ts），結果回來照 applyAltDecision 落地。
 */
import type { AltThought, APIConfig, CharacterProfile, MemoryFragment, UserProfile } from '../../types';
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
import { altDecideScope, altThoughtOf, buildAltDecidePrompt, hasAltDecision, parseAltDecision, pickSummaryForAltDecide, type AltDecideScope } from '../../utils/altDecide';
import { trackEvent } from '../../utils/analytics';

const running = new Set<string>();

type AltDecideMessages = Array<{ role: 'system' | 'user'; content: string }>;

/** 想一次要用的東西都組好了（本機叫 AI、或交給雲端都用這一份） */
export interface AltDecidePrep {
    char: CharacterProfile;
    personaKey: string;
    memory: MemoryFragment;
    scope: AltDecideScope<CharacterProfile>;
    addsOn: boolean;
    api: { baseUrl: string; apiKey: string; model: string };
    messages: AltDecideMessages;
}

export const ALT_DECIDE_TEMPERATURE = 0.85;
export const ALT_DECIDE_MAX_TOKENS = 1200;

/**
 * 這次新寫好的總結（added）裡挑一筆，把提示詞組好。沒東西可想、不在戲裡、關係線沒開、已經照這筆想過的、
 * 這筆正交給雲端在想的、沒有 API 的都回 null。
 */
export async function prepareAltDecide(args: {
    char: CharacterProfile;
    added: MemoryFragment[];
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    now: number;
}): Promise<AltDecidePrep | null> {
    const { char, characters, profileBase, now } = args;
    if (char.altOf || !isOnStage(char) || !isPersonaLinesEnabled()) return null;
    const memory = pickSummaryForAltDecide(args.added, getLocalDateKey(new Date(now)), char.altThought);
    if (!memory) return null;
    const { altDecideCloudPending } = await import('./newFriendsCloud');
    if (altDecideCloudPending(char.id, memory.id, now)) return null;
    const addsOn = strangerAddsOn(profileBase);
    const scope = altDecideScope(char, characters, addsOn);
    if (!hasAltDecision(scope)) return null;
    const personaKey = memory.personaKey || char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID;
    const user = profileForPersonaKey(profileBase, personaKey);
    const view = lineView(char, lineFor(char, memory.personaKey));
    const api = resolveCharacterChatApi(view, args.apiConfig);
    if (!api.baseUrl || !api.apiKey) return null;
    const moments = await getMomentsContextForChar(char.id, user.name, view).catch(() => '');
    const prompt = buildAltDecidePrompt({ owner: char, userName: user.name, scope, addsOn, summary: memory, moments, last: char.altThought });
    return {
        char, personaKey, memory, scope, addsOn,
        api: { baseUrl: api.baseUrl, apiKey: api.apiKey, model: api.model },
        messages: [
            { role: 'system', content: ContextBuilder.buildCoreContext(view, user, true) },
            { role: 'user', content: prompt },
        ],
    };
}

/**
 * 想完了（本機叫 AI 回來、或雲端的結果回來）：照當下的小號和名額解析，寫回本人的 altThought，
 * 照舊發 ALT_ACTION_EVENT（開小號、排申請在 OSContext）。`arriveNow`：雲端已經彈過通知，申請當場到。
 * 看不懂回 null。
 */
export function applyAltDecision(args: {
    owner: CharacterProfile;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    raw: string;
    memory: Pick<MemoryFragment, 'id' | 'date'>;
    personaKey: string;
    now: number;
    updateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
    arriveNow?: boolean;
    where: 'local' | 'cloud';
}): AltThought | null {
    const { owner } = args;
    const addsOn = strangerAddsOn(args.profileBase);
    const scope = altDecideScope(owner, args.characters, addsOn);
    const decision = parseAltDecision(args.raw, { owner, scope, addsOn });
    if (!decision) return null;
    const thought = altThoughtOf(decision, { memory: args.memory, personaKey: args.personaKey, now: args.now });
    args.updateCharacter(owner.id, { altThought: thought });
    const send = (detail: Omit<AltActionDetail, 'ownerId' | 'personaKey' | 'via'>) =>
        window.dispatchEvent(new CustomEvent<AltActionDetail>(ALT_ACTION_EVENT, {
            detail: { ownerId: owner.id, personaKey: args.personaKey, via: 'summary', ...(args.arriveNow ? { arriveNow: true } : {}), ...detail },
        }));
    if (decision.open) send({ openAlt: decision.open, altAdd: null });
    for (const add of decision.add) send({ openAlt: null, altAdd: add });
    trackEvent('角色想过开小号', { 结果: decision.open ? '开了' : decision.add.length ? '加了' : '都没有', 跑在: args.where === 'cloud' ? '云端' : '本机' });
    return thought;
}

/**
 * 每日總結寫好之後想一次。交得給雲端就交（過一陣子在雲端想，App 關著也會來，plans/new-friends.md 第 4 批），
 * 交不出去就在本機當場想。回傳寫回本人的 altThought（沒想、或交給雲端了就 null）。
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
    const { char } = args;
    if (running.has(char.id)) return null;
    const now = args.now ?? Date.now();
    running.add(char.id);
    try {
        const prep = await prepareAltDecide({ ...args, now });
        if (!prep) return null;
        const { submitAltDecideCloud } = await import('./newFriendsCloud');
        if (await submitAltDecideCloud(prep, args.profileBase).catch(() => false)) return null;
        const data = await safeFetchJson(`${prep.api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${prep.api.apiKey}` },
            body: JSON.stringify({ model: prep.api.model, messages: prep.messages, temperature: ALT_DECIDE_TEMPERATURE, max_tokens: ALT_DECIDE_MAX_TOKENS }),
        }, 1, 120_000, { appName: '新的朋友', charId: char.id, charName: char.name, purpose: '想要不要開小號' });
        return applyAltDecision({
            owner: char, characters: args.characters, profileBase: args.profileBase, raw: extractContent(data),
            memory: prep.memory, personaKey: prep.personaKey, now, updateCharacter: args.updateCharacter, where: 'local',
        });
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
