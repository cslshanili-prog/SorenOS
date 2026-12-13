/**
 * 私下找人 2.0 · 聊完想一想（plans/side-messages-lively.md 2.3、2.4）：跑法。純邏輯在 utils/sideThink.ts。
 *
 * OSContext 每 30 秒看一次登記表，挑一段到時候的想一次（一次只跑一個），用角色自己的對話 API：
 * - chat：你的私聊停下來（3 分鐘沒新訊息、或你離開那個聊天頁 30 秒），這一段角色回過你
 * - dm：剛被別的角色私訊、聊完（馬上想；一串最多傳 3 手，碰過的人不再找）
 * - pair：角色私聊聊完一輪（照那一對自己的設定）
 * - group：群聊一輪結束（照群設定）
 * 想找誰就照舊走 utils/sideMessageRun.ts 送出去（私下找你＝落那張卡的私聊、私訊別的角色＝一段來回，
 * 那段角色私聊的列表那一列加未讀）。
 */
import type { APIConfig, CharacterProfile, GroupProfile, Message, UserProfile } from '../../types';
import { ContextBuilder } from '../../utils/context';
import { resolveCharacterAmsgApi } from '../../utils/characterApi';
import { extractContent, safeFetchJson } from '../../utils/safeApi';
import { lineFor, lineView } from '../../utils/chatLine';
import { isOnStage } from '../../utils/castRole';
import { isChatBlocked } from '../../utils/chatBlock';
import { isPersonaLinesEnabled } from '../../utils/devDebug';
import { DB } from '../../utils/db';
import { normalizeMessageContent } from '../../utils/messageFormat';
import { pairSpeakerOf } from '../../utils/pairLine';
import { pairSettingsFor } from '../../utils/pairSettings';
import { personaNameForKey, profileForPersonaKey, REAL_IDENTITY_PERSONA_ID, resolveUserProfileForChar } from '../../utils/userPersona';
import { resolveCharTimeZone } from '../../utils/timezone';
import { sideTargets, type SideTargets } from '../../utils/sideMessage';
import { deliverSideDm, deliverSidePrivate, isViewingPair } from '../../utils/sideMessageRun';
import { strangerMotiveNote } from '../../utils/strangerFriend';
import { sideNowText, type SideThinkPromptArgs } from '../../utils/sideThinkCore';
import {
    buildSideThinkPrompt, isViewingGroup, markSideThought, nextChain, parseSideThink, readSideThinkLines, sideLogFor,
    sideThinkCandidates, sideThinkDue, sideThinkKeyOf, SIDE_THINK_HISTORY,
    type SideChain, type SideThinkLine, type SideThinkResult, type SideThinkWhere,
} from '../../utils/sideThink';
import { trackEvent } from '../../utils/analytics';
import { sideCloudCovers } from '../../utils/sideCloudPending';

export const SIDE_THINK_TEMPERATURE = 0.95;
export const SIDE_THINK_MAX_TOKENS = 1200;

let running = false;

type UpdateCharacter = Parameters<typeof deliverSideDm>[0]['updateCharacter'];

const visible = (m: Message) =>
    (m.role === 'user' || m.role === 'assistant') && !m.metadata?.hidden && !m.metadata?.proactiveHint;

const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/** 這條線的你是哪張卡（主線沒補卡鍵的舊角色＝真實身份） */
const cardOf = (char: CharacterProfile, personaKey: string) => personaKey || char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID;

/** 這位能不能想（不看場合的開關）：關係線開著、在戲裡、不是小號 */
function baseCanThink(char: CharacterProfile | undefined): char is CharacterProfile {
    return !!char && isPersonaLinesEnabled() && !char.altOf && isOnStage(char);
}

/** 跟你私聊、被私訊的場合照角色聊天設定的那顆「允許 TA 私下找別人」 */
export function canSideThink(char: CharacterProfile | undefined): char is CharacterProfile {
    return baseCanThink(char) && !char.sideMessagesOff;
}

export interface SideThinkPrep {
    char: CharacterProfile;
    line: SideThinkLine;
    targets: SideTargets;
    allowPrivate: boolean;
    allowDm: boolean;
    api: { baseUrl: string; apiKey: string; model: string };
    messages: Array<{ role: 'system' | 'user'; content: string }>;
}

/** 這一段在哪裡、讀什麼、能找誰（各場合不同的那一半） */
export interface SceneView {
    recent: Message[];
    history: string[];
    where: SideThinkWhere;
    allowPrivate: boolean;
    allowDm: boolean;
    /** 名單要扣掉的：卡鍵、角色 id */
    excludePersona?: string;
    excludeChars: string[];
    /** 組核心上下文、叫 API 用的那份角色卡與你 */
    view: CharacterProfile;
    user: UserProfile;
    /** 你當初為什麼加 TA（只有跟你私聊時帶） */
    motive: string;
    viewing: boolean;
}

async function sceneViewOf(args: {
    char: CharacterProfile;
    line: SideThinkLine;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    groups: () => Promise<GroupProfile[]>;
    isViewingChat: (charId: string, personaKey: string) => boolean;
    now: number;
}): Promise<SceneView | 'skip'> {
    const { char, line, characters, profileBase, now } = args;
    const scene = line.scene || { kind: 'chat' as const };
    const nameOf = (id: string | undefined) => characters.find(c => c.id === id)?.name || '某人';

    if (scene.kind === 'chat') {
        if (char.sideMessagesOff) return 'skip';
        const card = cardOf(char, line.personaKey);
        const chatLine = lineFor(char, line.personaKey || undefined);
        const view = lineView(char, chatLine);
        // 你們這條線拉黑中：不想
        if (isChatBlocked(view)) return 'skip';
        const user = profileForPersonaKey(profileBase, card);
        const recent = (await DB.getRecentMessagesByCharId(chatLine.personaKey ? chatLine : chatLine.charId, SIDE_THINK_HISTORY * 2)).filter(visible);
        return {
            recent, view, user, where: { kind: 'chat' }, allowPrivate: true, allowDm: true,
            excludePersona: card, excludeChars: [],
            history: recent.slice(-SIDE_THINK_HISTORY).map(m => `${m.role === 'user' ? user.name : char.name}：${oneLine(normalizeMessageContent(m, char.name, user.name))}`),
            motive: strangerMotiveNote(char, card, user.name, now),
            viewing: args.isViewingChat(char.id, line.personaKey),
        };
    }

    const user = resolveUserProfileForChar(profileBase, char);
    if (scene.kind === 'dm' || scene.kind === 'pair') {
        const other = characters.find(c => c.id === scene.otherId);
        let allowPrivate = true;
        let allowDm = true;
        if (scene.kind === 'dm') {
            if (char.sideMessagesOff) return 'skip';
        } else {
            if (!other) return 'skip';
            const set = pairSettingsFor(char, other);
            allowPrivate = !set.sidePrivateOff;
            allowDm = !set.sideDmOff;
            if (!allowPrivate && !allowDm) return 'skip';
        }
        const recent = (await DB.getRecentMessagesByCharId(scene.pairId, SIDE_THINK_HISTORY * 2))
            .filter(m => typeof m.content === 'string' && m.content.trim());
        const history = recent.slice(-SIDE_THINK_HISTORY).map(m => `${nameOf(pairSpeakerOf(m))}：${oneLine(String(m.content))}`);
        const where: SideThinkWhere = scene.kind === 'dm'
            ? { kind: 'dm', otherName: other?.name || '某人', path: scene.chain.visited.filter(id => id !== char.id).map(nameOf) }
            : { kind: 'pair', otherName: other?.name || '某人' };
        return {
            recent, history, where, allowPrivate, allowDm, view: char, user, motive: '',
            // 被私訊：這一串碰過的人不再找；角色私聊：對面那位不算「私下找」
            excludeChars: scene.kind === 'dm' ? scene.chain.visited : [scene.otherId],
            viewing: isViewingPair(scene.pairId),
        };
    }

    // group
    const group = (await args.groups()).find(g => g.id === scene.groupId);
    if (!group || !group.members.includes(char.id)) return 'skip';
    const allowPrivate = !group.sidePrivateOff;
    const allowDm = !group.sideDmOff;
    if (!allowPrivate && !allowDm) return 'skip';
    const { messages } = await DB.getRecentGroupMessagesWithCount(group.id, SIDE_THINK_HISTORY * 2);
    // 旁觀時你打的（offstage）角色看不到
    const recent = messages.filter(m => visible(m) && !m.metadata?.offstage);
    const history = recent.slice(-SIDE_THINK_HISTORY).map(m => {
        const who = m.role === 'user'
            ? personaNameForKey(profileBase, String(m.metadata?.personaKey || REAL_IDENTITY_PERSONA_ID))
            : nameOf(m.charId);
        return `${who}：${oneLine(normalizeMessageContent(m, who, user.name))}`;
    });
    return {
        recent, history, where: { kind: 'group', groupName: group.name }, allowPrivate, allowDm,
        view: char, user, motive: '', excludeChars: [], viewing: isViewingGroup(group.id),
    };
}

/** 這一段想一想要用的東西（不看到沒到時候）：場合的那一半、能找誰、API、提示詞參數（「現在是」以外） */
export interface SideThinkInputs {
    sv: SceneView;
    targets: SideTargets;
    api: { baseUrl: string; apiKey: string; model: string };
    prompt: Omit<SideThinkPromptArgs, 'nowText'>;
}

/** 組這一段的輸入；這個場合不能想、沒人可找回 'skip'；沒 API 回 null。本機和交給雲端（sideCloud.ts）共用 */
export async function sideThinkInputs(args: {
    char: CharacterProfile;
    line: SideThinkLine;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    groups: () => Promise<GroupProfile[]>;
    isViewingChat: (charId: string, personaKey: string) => boolean;
    now: number;
}): Promise<SideThinkInputs | 'skip' | null> {
    const { char, line, now } = args;
    const sv = await sceneViewOf(args);
    if (sv === 'skip') return 'skip';
    const all = sideTargets(char, { characters: args.characters, profileBase: args.profileBase, multiPersona: true });
    const targets: SideTargets = {
        personas: sv.allowPrivate ? all.personas.filter(p => p.key !== sv.excludePersona) : [],
        chars: sv.allowDm ? all.chars.filter(c => !sv.excludeChars.includes(c.id)) : [],
    };
    if (!targets.personas.length && !targets.chars.length) return 'skip';
    // 想一想跟開口私訊同一組：角色的主動消息 API（不照線，免得同一個人換腦袋）
    const api = resolveCharacterAmsgApi(char, args.apiConfig);
    if (!api.baseUrl || !api.apiKey) return null;
    return {
        sv, targets, api: { baseUrl: api.baseUrl, apiKey: api.apiKey, model: api.model },
        prompt: {
            speakerName: char.name, userName: sv.user.name, where: sv.where, history: sv.history, targets,
            allowPrivate: sv.allowPrivate, allowDm: sv.allowDm,
            sent: line.sent, recent: sideLogFor(char.id, now), motive: sv.motive,
        },
    };
}

/** 組好提示詞；還沒到時候、沒 API 回 null；這個場合不能想、沒人可找回 'skip'（當作想過） */
export async function prepareSideThink(args: Parameters<typeof sideThinkInputs>[0]): Promise<SideThinkPrep | 'skip' | null> {
    const { char, line, now } = args;
    const inputs = await sideThinkInputs(args);
    if (!inputs || inputs === 'skip') return inputs;
    const { sv } = inputs;
    const lastAt = sv.recent.length ? Math.max(...sv.recent.map(m => m.timestamp || 0)) : 0;
    if (!sideThinkDue(line, { now, lastAt, viewing: sv.viewing })) return null;
    const prompt = buildSideThinkPrompt({ ...inputs.prompt, nowText: sideNowText(now, resolveCharTimeZone(char)) });
    return {
        char, line, targets: inputs.targets, allowPrivate: sv.allowPrivate, allowDm: sv.allowDm, api: inputs.api,
        messages: [
            { role: 'system', content: ContextBuilder.buildCoreContext(sv.view, sv.user, true) },
            { role: 'user', content: prompt },
        ],
    };
}

/** 埋點的「场合」 */
const sceneLabel = (line: SideThinkLine): '私聊' | '被私讯' | '角色私聊' | '群聊' => {
    const k = line.scene?.kind || 'chat';
    return k === 'chat' ? '私聊' : k === 'dm' ? '被私讯' : k === 'pair' ? '角色私聊' : '群聊';
};

/** 送出去時記在 metadata.sideFrom 的「從哪裡來」 */
const fromOf = (char: CharacterProfile, line: SideThinkLine): Record<string, unknown> => {
    const s = line.scene;
    if (!s || s.kind === 'chat') return { chatOf: char.id, think: true };
    if (s.kind === 'group') return { groupId: s.groupId, think: true };
    return { pairId: s.pairId, think: true };
};

/**
 * 照想的結果送出去：私下找你一則一則落、私訊別的角色連發的幾則併成一段送。
 * 私訊帶上 thought／why（上帝視角在角色私聊頁看得到）和這一串傳到第幾手。
 */
export async function applySideThink(args: {
    char: CharacterProfile;
    line: SideThinkLine;
    result: SideThinkResult;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    updateCharacter: UpdateCharacter;
}): Promise<void> {
    const { char, result, line } = args;
    const from = fromOf(char, line);
    const prevChain: SideChain | null = line.scene?.kind === 'dm' ? line.scene.chain : null;
    for (const a of result.actions) {
        if (a.type === 'private') {
            for (const content of a.messages) {
                await deliverSidePrivate({ speaker: char, personaKey: a.target, toName: a.toName, content, from: { ...from, why: a.why } });
            }
        } else {
            const to = args.characters.find(c => c.id === a.target);
            if (!to) continue;
            const chain = nextChain(prevChain, char.id, to.id, () => Math.random().toString(36).slice(2, 10));
            // 一個一個來，免得兩段來回同時搶 API
            await deliverSideDm({
                from: char, to, content: a.messages.join('\n'), apiConfig: args.apiConfig, profileBase: args.profileBase,
                updateCharacter: args.updateCharacter,
                meta: { sideFrom: { ...from, why: a.why, ...(result.thought ? { thought: result.thought } : {}), chain } },
            }).catch(e => console.warn('[聊完想一想] 私訊沒送成', e));
        }
    }
}

/**
 * 看一輪登記表，挑一段到時候的想一次（一次只跑一個）。isViewingChat：你現在是不是開著那條私聊線的聊天頁
 * （角色私聊、群聊開著沒有，由那兩頁自己登記）。回傳想了哪段（沒想回 null）。
 */
export async function runDueSideThink(args: {
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    updateCharacter: UpdateCharacter;
    isViewingChat: (charId: string, personaKey: string) => boolean;
    now?: number;
}): Promise<SideThinkLine | null> {
    if (running || !isPersonaLinesEnabled()) return null;
    running = true;
    try {
        const now = args.now ?? Date.now();
        let groupsCache: Promise<GroupProfile[]> | null = null;
        const groups = () => (groupsCache ||= DB.getGroups().catch(() => []));
        for (const line of sideThinkCandidates(readSideThinkLines(), now)) {
            const key = sideThinkKeyOf(line);
            // 第 3 批：跟你私聊的這一段交給雲端了、還在等：讓路（到點半小時還沒回來才接手）
            if (!line.scene && sideCloudCovers(key, line.replyAt, now)) continue;
            const char = args.characters.find(c => c.id === line.charId);
            if (!baseCanThink(char)) { markSideThought(key, now); continue; }
            const prep = await prepareSideThink({ ...args, char, line, now, groups });
            if (prep === 'skip') { markSideThought(key, now); continue; }
            if (!prep) continue;
            // 先記想過了（請求失敗也不重來，免得一直打）
            markSideThought(key, now);
            let raw = '';
            try {
                const data = await safeFetchJson(`${prep.api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${prep.api.apiKey}` },
                    body: JSON.stringify({ model: prep.api.model, messages: prep.messages, temperature: SIDE_THINK_TEMPERATURE, max_tokens: SIDE_THINK_MAX_TOKENS }),
                }, 1, 120_000, { appName: '私下找人', charId: char.id, charName: char.name, purpose: '聊完想一想' });
                raw = extractContent(data);
            } catch (e) {
                console.warn('[聊完想一想] 沒想成', e);
                trackEvent('角色聊完想找人', { 结果: '失败', 场合: sceneLabel(line), 跑在: '本机' });
                return line;
            }
            // 想的這段時間名單可能變了（拉黑、下戲）：照現在的名單解析
            const fresh = args.characters.find(c => c.id === char.id) || char;
            const result = parseSideThink(raw, { speaker: fresh, targets: prep.targets, allowPrivate: prep.allowPrivate, allowDm: prep.allowDm });
            if (!result) {
                trackEvent('角色聊完想找人', { 结果: '看不懂', 场合: sceneLabel(line), 跑在: '本机' });
                return line;
            }
            markSideThought(key, now, result.thought || undefined);
            trackEvent('角色聊完想找人', { 结果: result.actions.length ? '找了' : '没找', 场合: sceneLabel(line), 跑在: '本机' });
            if (result.thought) console.log(`[聊完想一想] ${char.name}（${sceneLabel(line)}）：${result.thought}`);
            await applySideThink({ char: fresh, line, result, characters: args.characters, profileBase: args.profileBase, apiConfig: args.apiConfig, updateCharacter: args.updateCharacter });
            return line;
        }
        return null;
    } finally {
        running = false;
    }
}
