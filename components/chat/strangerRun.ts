/**
 * 陌生人與配角來加你的跑法（plans/new-friends.md 第 3 批）。純邏輯在 utils/strangerFriend.ts。
 *
 * - runSeek：世界裡的某個人想一想要不要來加這張卡（用它自己的對話 API，system 只給它的角色設定：它還不認識你）。
 * - runFresh：照某位角色的世界生一個路人（用主 API，跟「AI 生成配角」同一套），生出來就是誰都不認識的配角，帶著申請。
 * - runStrangerAuto：照頻率自己來的那一輪（OSContext 的 tick 叫），目標是現在用的那張卡。
 * 畫面上「叫一個陌生人來加你」也走這兩個。寫回一律經呼叫端給的 updateCharacter／addCharacters。
 * 第 4 批：每一種都拆成 prepare（組提示詞）＋ apply（解析落地），照頻率那一輪交得給雲端就由雲端到點叫
 * （components/chat/newFriendsCloud.ts，挑人用 planStrangerAuto、結果回來用 applyStrangerAuto）。
 */
import type { APIConfig, CharacterProfile, GroupProfile, IncomingFriendRequest, UserProfile } from '../../types';
import { ContextBuilder } from '../../utils/context';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { extractContent, safeFetchJson } from '../../utils/safeApi';
import { DB } from '../../utils/db';
import { isOnStage, isSupporting } from '../../utils/castRole';
import { knowsPersona } from '../../utils/chatLine';
import { presentPersonaKeys } from '../../utils/groupChat/presence';
import { faceForPersona } from '../../utils/friendRequest';
import { globalPersonaKey, personaAliasesForKey, REAL_IDENTITY_PERSONA_ID } from '../../utils/userPersona';
import { buildCastCharacters, castAvatarPrompt } from '../../utils/castGenerate';
import { altDefaultAvatar } from '../../utils/charAltGenerate';
import { migrateDataUrlToRef } from '../../utils/blobRef';
import { trackEvent } from '../../utils/analytics';
import {
    buildFreshStrangerPrompt, buildSeekPrompt, canSeekPersona, clueScore, hasPendingIncoming, parseFreshStranger, parseSeekDecision,
    personaTraces, pickAutoSource, pickSeenCandidate, planIncomingRequest, strangerAddsSettings, strangerClues,
    type ClueGroup, type SeenCandidate, type StrangerFace,
} from '../../utils/strangerFriend';

type CharUpdate = Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>);

export interface StrangerDeps {
    characters: CharacterProfile[];
    groups: GroupProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    updateCharacter: (id: string, patch: CharUpdate) => void;
    addCharacters: (chars: CharacterProfile[]) => Promise<void>;
}

export type StrangerTrigger = 'auto' | 'manual';

const trackArrive = (source: 'seen' | 'new', trigger: StrangerTrigger, retry: boolean, where: 'local' | 'cloud' = 'local') =>
    trackEvent('陌生人来加你', { 来源: source === 'seen' ? '世界里的人' : '新的路人', 方式: trigger === 'manual' ? '你叫的' : '自己来的', 第几次: retry ? '再来' : '第一次', 跑在: where === 'cloud' ? '云端' : '本机' });

/** 這張卡對外看得到的樣子 */
export function strangerFace(profileBase: UserProfile, personaKey: string): StrangerFace {
    const face = faceForPersona(profileBase, personaKey, REAL_IDENTITY_PERSONA_ID);
    return { ...face, aliases: personaAliasesForKey(profileBase, personaKey) };
}

function clueGroups(deps: Pick<StrangerDeps, 'groups' | 'profileBase' | 'characters'>): ClueGroup[] {
    return deps.groups.map(g => ({ id: g.id, name: g.name, members: g.members || [], present: presentPersonaKeys(deps.profileBase, g, deps.characters) }));
}

async function loadPosts() {
    try { return await DB.getAllMomentPosts(); } catch { return []; }
}

/** 世界裡還能（再）來加這張卡的人，各自的由頭（分量高的在前） */
export async function seenCandidates(deps: Pick<StrangerDeps, 'characters' | 'groups' | 'profileBase'>, personaKey: string, now = Date.now()): Promise<SeenCandidate<CharacterProfile>[]> {
    const posts = await loadPosts();
    const groups = clueGroups(deps);
    return deps.characters
        .filter(c => canSeekPersona(c, personaKey))
        .map(c => ({
            char: c,
            clues: strangerClues({ char: c, personaKey, chars: deps.characters, groups, posts, now }),
            retry: c.incomingFriendRequests?.[personaKey]?.status === 'rejected',
        }))
        .sort((a, b) => clueScore(b.clues) - clueScore(a.clues));
}

/** 生路人時照誰的世界：認識這張卡的人優先（路人才碰得到你），沒有就隨便一位在戲裡的主角 */
export function pickFreshLead(characters: CharacterProfile[], personaKey: string, rand: number = Math.random()): CharacterProfile | null {
    const pool = characters.filter(c => !c.altOf && !c.knowsNobody && isOnStage(c));
    const knowers = pool.filter(c => knowsPersona(c, personaKey));
    const leads = pool.filter(c => !isSupporting(c));
    const from = knowers.length ? knowers : leads.length ? leads : pool;
    return from.length ? from[Math.min(from.length - 1, Math.floor(rand * from.length))] : null;
}

export type SeekResult = { ok: true; char: CharacterProfile; req: IncomingFriendRequest } | { ok: false; reason: string };

type LlmMessages = Array<{ role: 'system' | 'user'; content: string }>;
/** 一次要叫 AI 的東西（本機叫、或交給雲端都用這一份） */
export interface StrangerCall {
    api: { baseUrl: string; apiKey: string; model: string };
    messages: LlmMessages;
    temperature: number;
    maxTokens: number;
    timeoutMs: number;
}

export const SEEK_TEMPERATURE = 0.9;
export const SEEK_MAX_TOKENS = 800;
export const FRESH_TEMPERATURE = 0.95;
export const FRESH_MAX_TOKENS = 4000;

const callLlm = async (call: StrangerCall, meta: { charId: string; charName: string; purpose: string }): Promise<string> => {
    const data = await safeFetchJson(`${call.api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${call.api.apiKey}` },
        body: JSON.stringify({ model: call.api.model, messages: call.messages, temperature: call.temperature, max_tokens: call.maxTokens }),
    }, 1, call.timeoutMs, { appName: '新的朋友', ...meta });
    return extractContent(data);
};

/** 世界裡的人：組好「要不要來加這張卡」的提示詞（用它自己的對話 API；system 只給它的角色設定，它還不認識你） */
export async function prepareSeek(args: {
    deps: Pick<StrangerDeps, 'characters' | 'groups' | 'profileBase' | 'apiConfig'>;
    char: CharacterProfile;
    personaKey: string;
    trigger: StrangerTrigger;
    direction?: string;
    clues?: SeenCandidate<CharacterProfile>['clues'];
    now: number;
}): Promise<{ ok: true; call: StrangerCall; retry: boolean } | { ok: false; reason: string }> {
    const { deps, char, personaKey, trigger } = args;
    if (!canSeekPersona(char, personaKey)) return { ok: false, reason: `${char.name} 已經認識這張卡，或有申請還沒回` };
    const api = resolveCharacterChatApi(char, deps.apiConfig);
    if (!api.baseUrl || !api.apiKey) return { ok: false, reason: '沒有可用的 API' };
    const clues = args.clues ?? strangerClues({ char, personaKey, chars: deps.characters, groups: clueGroups(deps), posts: await loadPosts(), now: args.now });
    const prev = char.incomingFriendRequests?.[personaKey];
    const prompt = buildSeekPrompt({
        charName: char.name, face: strangerFace(deps.profileBase, personaKey), clues, prev, manual: trigger === 'manual', direction: args.direction,
    });
    return {
        ok: true, retry: !!prev,
        call: {
            api: { baseUrl: api.baseUrl, apiKey: api.apiKey, model: api.model },
            messages: [
                { role: 'system', content: ContextBuilder.buildRoleSettingsContext(char) },
                { role: 'user', content: prompt },
            ],
            temperature: SEEK_TEMPERATURE, maxTokens: SEEK_MAX_TOKENS, timeoutMs: 120_000,
        },
    };
}

/**
 * 世界裡的人想完了：說要來就寫好申請。`arriveAt`：雲端想的、已經彈過通知，申請在那一刻就到了。
 */
export function applySeek(args: {
    deps: Pick<StrangerDeps, 'updateCharacter'>;
    char: CharacterProfile;
    personaKey: string;
    trigger: StrangerTrigger;
    raw: string;
    now: number;
    arriveAt?: number;
    where?: 'local' | 'cloud';
}): SeekResult {
    const { deps, char, personaKey, trigger } = args;
    if (!canSeekPersona(char, personaKey)) return { ok: false, reason: `${char.name} 已經認識這張卡，或有申請還沒回` };
    const decision = parseSeekDecision(args.raw, trigger === 'manual');
    if (!decision) return { ok: false, reason: `${char.name} 的回覆沒看懂，再試一次` };
    if (!decision.come) return { ok: false, reason: `${char.name} 想了想，沒有來加你` };
    const prev = char.incomingFriendRequests?.[personaKey];
    const planned = planIncomingRequest(prev, { personaKey, greeting: decision.greeting, reason: decision.reason, source: 'seen', trigger, now: args.now });
    if (!planned) return { ok: false, reason: `${char.name} 不會再來了` };
    const req = args.arriveAt ? { ...planned, at: Math.min(planned.at, args.arriveAt) } : planned;
    deps.updateCharacter(char.id, p => ({ incomingFriendRequests: { ...(p.incomingFriendRequests || {}), [personaKey]: req } }));
    trackArrive('seen', trigger, !!prev, args.where);
    return { ok: true, char, req };
}

/** 世界裡的人想一想要不要來加這張卡；來了就寫好申請（本機當場跑：你叫的、或雲端交不出去的時候） */
export async function runSeek(args: {
    deps: StrangerDeps;
    char: CharacterProfile;
    personaKey: string;
    trigger: StrangerTrigger;
    direction?: string;
    clues?: SeenCandidate<CharacterProfile>['clues'];
    now?: number;
}): Promise<SeekResult> {
    const now = args.now ?? Date.now();
    const prep = await prepareSeek({ ...args, now });
    if (!prep.ok) return prep;
    const raw = await callLlm(prep.call, { charId: args.char.id, charName: args.char.name, purpose: '想要不要加陌生人' });
    return applySeek({ deps: args.deps, char: args.char, personaKey: args.personaKey, trigger: args.trigger, raw, now });
}

/** 生路人：照 lead 的世界組好提示詞（用主 API，跟「AI 生成配角」同一套） */
export async function prepareFresh(args: {
    deps: Pick<StrangerDeps, 'characters' | 'groups' | 'profileBase' | 'apiConfig'>;
    personaKey: string;
    lead: CharacterProfile;
    direction?: string;
    now: number;
}): Promise<{ ok: true; call: StrangerCall } | { ok: false; reason: string }> {
    const { deps, personaKey, lead } = args;
    const api = deps.apiConfig;
    if (!api.baseUrl || !api.apiKey) return { ok: false, reason: '請先配置 API' };
    const worldChars = deps.characters.filter(c => c.id !== lead.id && !c.altOf && (lead.groupId ? c.groupId === lead.groupId : !c.groupId));
    const face = strangerFace(deps.profileBase, personaKey);
    const traces = personaTraces({ personaKey, chars: deps.characters, groups: clueGroups(deps), posts: await loadPosts(), now: args.now });
    const prompt = buildFreshStrangerPrompt({ lead, worldChars, face, traces, direction: args.direction, avoidNames: deps.characters.map(c => c.name) });
    return {
        ok: true,
        call: {
            api: { baseUrl: api.baseUrl, apiKey: api.apiKey, model: api.model },
            messages: [{ role: 'user', content: prompt }],
            temperature: FRESH_TEMPERATURE, maxTokens: FRESH_MAX_TOKENS, timeoutMs: 180_000,
        },
    };
}

/** 路人生出來了：建成誰都不認識的配角卡，帶著申請；頭像在背景畫 */
export async function applyFresh(args: {
    deps: StrangerDeps;
    personaKey: string;
    trigger: StrangerTrigger;
    lead: CharacterProfile;
    raw: string;
    now: number;
    arriveAt?: number;
    where?: 'local' | 'cloud';
}): Promise<SeekResult> {
    const { deps, personaKey, trigger, lead, now } = args;
    const fresh = parseFreshStranger(args.raw);
    if (!fresh) return { ok: false, reason: '生成的人沒看懂，再試一次' };
    const planned = planIncomingRequest(undefined, { personaKey, greeting: fresh.greeting, reason: fresh.reason, source: 'new', trigger, now });
    if (!planned) return { ok: false, reason: '沒排成申請' };
    const req = args.arriveAt ? { ...planned, at: Math.min(planned.at, args.arriveAt) } : planned;
    const face = strangerFace(deps.profileBase, personaKey);
    const { chars, contactsForExisting } = buildCastCharacters({
        drafts: [fresh.draft], lead, existing: deps.characters, userName: face.name, includeUser: false, defaultAvatar: altDefaultAvatar, now,
    });
    // 路人還不認識你任何一張卡：不跟主角的線，通過申請之後那張卡才是它的主線
    const { primaryPersonaKey: _p, knownPersonaKeys: _k, ...rest } = chars[0];
    const char: CharacterProfile = { ...rest, knowsNobody: true, incomingFriendRequests: { [personaKey]: req } };
    await deps.addCharacters([char]);
    for (const [charId, contacts] of Object.entries(contactsForExisting)) {
        deps.updateCharacter(charId, prev => ({
            phoneState: { ...prev.phoneState, records: prev.phoneState?.records || [], contacts: [...(prev.phoneState?.contacts || []), ...contacts] },
        }));
    }
    trackArrive('new', trigger, false, args.where);
    void paintAvatar(deps, char, lead, fresh.draft);
    return { ok: true, char, req };
}

/** 照某位角色的世界生一個路人，帶著申請；頭像在背景畫 */
export async function runFresh(args: {
    deps: StrangerDeps;
    personaKey: string;
    trigger: StrangerTrigger;
    lead?: CharacterProfile | null;
    direction?: string;
    now?: number;
}): Promise<SeekResult> {
    const { deps, personaKey, trigger } = args;
    const now = args.now ?? Date.now();
    const lead = args.lead || pickFreshLead(deps.characters, personaKey);
    if (!lead) return { ok: false, reason: '還沒有角色，生不出這個世界的人' };
    const prep = await prepareFresh({ deps, personaKey, lead, direction: args.direction, now });
    if (!prep.ok) return prep;
    const raw = await callLlm(prep.call, { charId: lead.id, charName: lead.name, purpose: '生一個來加你的路人' });
    return applyFresh({ deps, personaKey, trigger, lead, raw, now });
}

async function paintAvatar(deps: StrangerDeps, char: CharacterProfile, lead: CharacterProfile, draft: Parameters<typeof castAvatarPrompt>[0]) {
    const imageConfig = deps.apiConfig.imageGenConfig;
    try {
        const [{ canGenerateFor }, { generateImage }] = await Promise.all([import('../../utils/imageStyle'), import('../../utils/imageGeneration')]);
        if (!imageConfig || !canGenerateFor(imageConfig, 'avatar')) return;
        // 畫風照它住的那個世界（主角那邊）
        const { dataUrl } = await generateImage(imageConfig, castAvatarPrompt(draft), undefined, { feature: 'avatar', char: lead, hasPerson: true });
        deps.updateCharacter(char.id, { avatar: await migrateDataUrlToRef(dataUrl) });
    } catch (e) { console.warn('[陌生人] 頭像沒畫成，留預設的', e); }
}

let autoRunning = false;

/** 照頻率自己來的這一輪挑好了誰、提示詞組好了（本機當場叫、或交給雲端到點叫都用這一份） */
export type StrangerAutoPlan =
    | { kind: 'plan'; personaKey: string; source: 'seen' | 'new'; char: CharacterProfile; call: StrangerCall; retry: boolean }
    | { kind: 'pending' | 'none' };

/**
 * 這一輪誰來：目標是現在用的那張卡；那張卡還有陌生人的申請沒回就先不叫新的（pending）。
 * 世界裡有由頭夠的人多半是 TA（它自己決定來不來），不然生一個路人。
 */
export async function planStrangerAuto(deps: Pick<StrangerDeps, 'characters' | 'groups' | 'profileBase' | 'apiConfig'>, now: number): Promise<StrangerAutoPlan> {
    const personaKey = globalPersonaKey(deps.profileBase);
    if (hasPendingIncoming(deps.characters, personaKey)) return { kind: 'pending' };
    const settings = strangerAddsSettings(deps.profileBase);
    const cands = settings.seen ? await seenCandidates(deps, personaKey, now) : [];
    const source = pickAutoSource({ seen: settings.seen, fresh: settings.fresh, bestSeenScore: cands.length ? clueScore(cands[0].clues) : 0 });
    if (source === 'seen') {
        const pick = pickSeenCandidate(cands);
        if (!pick) return { kind: 'none' };
        const prep = await prepareSeek({ deps, char: pick.char, personaKey, trigger: 'auto', clues: pick.clues, now });
        return prep.ok ? { kind: 'plan', personaKey, source, char: pick.char, call: prep.call, retry: prep.retry } : { kind: 'none' };
    }
    if (source === 'new') {
        const lead = pickFreshLead(deps.characters, personaKey);
        if (!lead) return { kind: 'none' };
        const prep = await prepareFresh({ deps, personaKey, lead, now });
        return prep.ok ? { kind: 'plan', personaKey, source, char: lead, call: prep.call, retry: false } : { kind: 'none' };
    }
    return { kind: 'none' };
}

/** 照頻率挑好的那一位想完了（本機叫 AI 回來、或雲端結果回來）：照原本那套落地 */
export async function applyStrangerAuto(args: {
    deps: StrangerDeps;
    personaKey: string;
    source: 'seen' | 'new';
    char: CharacterProfile;
    raw: string;
    now: number;
    arriveAt?: number;
    where: 'local' | 'cloud';
}): Promise<SeekResult> {
    const { deps, personaKey, char, raw, now, arriveAt, where } = args;
    if (args.source === 'seen') return applySeek({ deps, char, personaKey, trigger: 'auto', raw, now, arriveAt, where });
    return applyFresh({ deps, personaKey, trigger: 'auto', lead: char, raw, now, arriveAt, where });
}

/**
 * 照頻率自己來的那一輪（本機）。回傳這一輪的結果（給測試、記錄用）。
 */
export async function runStrangerAuto(deps: StrangerDeps, now = Date.now()): Promise<'busy' | 'pending' | 'none' | 'declined' | 'seen' | 'new'> {
    if (autoRunning) return 'busy';
    autoRunning = true;
    try {
        const plan = await planStrangerAuto(deps, now);
        if (plan.kind !== 'plan') return plan.kind;
        const raw = await callLlm(plan.call, plan.source === 'seen'
            ? { charId: plan.char.id, charName: plan.char.name, purpose: '想要不要加陌生人' }
            : { charId: plan.char.id, charName: plan.char.name, purpose: '生一個來加你的路人' });
        const r = await applyStrangerAuto({ deps, personaKey: plan.personaKey, source: plan.source, char: plan.char, raw, now, where: 'local' });
        return r.ok ? plan.source : plan.source === 'seen' ? 'declined' : 'none';
    } finally {
        autoRunning = false;
    }
}
