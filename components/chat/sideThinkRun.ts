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
import { speakingLanguageBlock } from '../../utils/chatLanguage';
import { resolveCharacterAmsgApi } from '../../utils/characterApi';
import { extractContent, safeFetchJson } from '../../utils/safeApi';
import { lineFor, lineView } from '../../utils/chatLine';
import { isOnStage } from '../../utils/castRole';
import { isChatBlocked } from '../../utils/chatBlock';
import { isPersonaLinesEnabled } from '../../utils/devDebug';
import { DB } from '../../utils/db';
import { normalizeMessageContent } from '../../utils/messageFormat';
import { pairSpeakerOf } from '../../utils/pairLine';
import { personaNameForKey, profileForPersonaKey, REAL_IDENTITY_PERSONA_ID, resolveUserProfileForChar } from '../../utils/userPersona';
import { resolveCharTimeZone } from '../../utils/timezone';
import { sideTargets, type SideTargets } from '../../utils/sideMessage';
import { deliverSideDm, deliverSidePrivate, isViewingPair } from '../../utils/sideMessageRun';
import { strangerMotiveNote } from '../../utils/strangerFriend';
import { sideNowText, sideNowTextFor, type SideNowSpec, type SideThinkPromptArgs } from '../../utils/sideThinkCore';
import { groupClockForGroup } from '../../utils/groupChat/groupClock';
import { chatMemoryTime, describeClockNote, makeChatClock, type DateClock } from '../../utils/dateStoryTime';
import { formatCalendarText, resolveCharCalendar } from '../../utils/worldCalendar';
import { pairClockFor, pairSettingsFor } from '../../utils/pairSettings';
import { resolveTimeAwareness } from '../../utils/timeAwareness';
import type { StoryTimeMap } from '../../utils/storyTimeMap';
import {
    alreadyThoughtUpTo, buildGroupSideThinkPrompt, buildSideThinkPrompt, chatSideOn, isGroupRoundLine, isViewingGroup, lastMsgIdOf, markSideThought,
    markThoughtUpTo, nextChain, noteThinking,
    parseGroupSideThink, parseSideThink, readSideThinkLines, sideActsLeft, sideLogFor, sideStoppedSince, sideThinkCandidates, sideThinkDue, sideThinkKeyOf, sideThinkReady,
    SIDE_THINK_HISTORY, type SideChain, type SideThinkLine, type SideThinkResult, type SideThinkWhere,
} from '../../utils/sideThink';
import { sideSwitchOn } from '../../utils/sideRate';
import { globalAmsgApi } from '../../utils/apiCenter';
import { trackEvent } from '../../utils/analytics';
import { isReplyAwaited } from '../../utils/replyAwaiting';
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

/** 跟你私聊、被私訊的場合照角色聊天設定的那顆「允許 TA 私下找別人」（沒設＝關） */
export function canSideThink(char: CharacterProfile | undefined): char is CharacterProfile {
    return baseCanThink(char) && sideSwitchOn(char.sideMessagesOff);
}

export interface SideThinkPrep {
    char: CharacterProfile;
    line: SideThinkLine;
    targets: SideTargets;
    allowPrivate: boolean;
    allowDm: boolean;
    api: { baseUrl: string; apiKey: string; model: string };
    messages: Array<{ role: 'system' | 'user'; content: string }>;
    /** 想到哪一則為止（之後沒人再說話就不再想，sideThink.ts 的 alreadyThoughtUpTo） */
    upTo: number;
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
    /**
     * 這一段照哪個時鐘說「現在」（2026-12-24）：跟你私聊＝那條線的私聊時鐘（makeChatClock），
     * 被私訊、角色私聊＝那一對的時鐘（pairClockFor）。null＝照現實、提示詞一字不差
     */
    clock: DateClock | null;
    /** 核心上下文裡記憶的日期照哪把尺（只有跟你私聊時帶，跟私聊那條路同一個 chatMemoryTime） */
    memoryTime?: StoryTimeMap;
}

/**
 * 想一想的核心上下文那幾個時間選項：有時鐘照它說現在、附那句話。
 * 跟你私聊那段跟私聊那條路一樣（自定義的不給你那邊的節假日、記憶日期照私聊的尺）；
 * 角色之間照角色私聊那條路（relationshipChat 的 buildSpeakerContext：只換現在）。
 */
export function sideCoreTimeOptions(sv: Pick<SceneView, 'clock' | 'memoryTime' | 'where'>): {
    now?: number; clockNote?: string; skipUserHoliday?: boolean; memoryTime?: StoryTimeMap;
} {
    return {
        ...(sv.clock ? { now: sv.clock.now, clockNote: describeClockNote(sv.clock) } : {}),
        ...(sv.where.kind === 'chat' && sv.clock?.custom ? { skipUserHoliday: true } : {}),
        ...(sv.memoryTime ? { memoryTime: sv.memoryTime } : {}),
    };
}

/** 「現在是…」那句照誰的時間感知、時區、曆法（說話的那位；跟你私聊照那條線） */
export const sideNowSpecOf = (view: CharacterProfile): SideNowSpec => ({
    level: resolveTimeAwareness(view), tz: resolveCharTimeZone(view), timeline: resolveCharCalendar(view),
});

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
        // 開關開著、這一段擲中（頻率，第 10 節；沒中就當想過，下一段重擲）
        if (!chatSideOn(char, line.personaKey, now)) return 'skip';
        const card = cardOf(char, line.personaKey);
        const chatLine = lineFor(char, line.personaKey || undefined);
        const view = lineView(char, chatLine);
        // 你們這條線拉黑中：不想
        if (isChatBlocked(view)) return 'skip';
        const user = profileForPersonaKey(profileBase, card);
        const recent = (await DB.getRecentMessagesByCharId(chatLine.personaKey ? chatLine : chatLine.charId, SIDE_THINK_HISTORY * 2)).filter(visible);
        const memoryTime = chatMemoryTime(view, now);
        return {
            recent, view, user, where: { kind: 'chat' }, allowPrivate: true, allowDm: true,
            clock: makeChatClock(view, now), ...(memoryTime ? { memoryTime } : {}),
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
            // 頻率在登記時擲過了（sideMessageRun.ts 的 deliverSideDm）
            if (!sideSwitchOn(char.sideMessagesOff)) return 'skip';
        } else {
            if (!other) return 'skip';
            const set = pairSettingsFor(char, other);
            // 這一輪擲中的才算（舊登記沒有 allow＝都算）
            allowPrivate = sideSwitchOn(set.sidePrivateOff) && (scene.allow?.private ?? true);
            allowDm = sideSwitchOn(set.sideDmOff) && (scene.allow?.dm ?? true);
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
            clock: other ? pairClockFor(char, other, now) : null,
            // 被私訊：這一串碰過的人不再找；角色私聊：對面那位不算「私下找」
            excludeChars: scene.kind === 'dm' ? scene.chain.visited : [scene.otherId],
            viewing: isViewingPair(scene.pairId),
        };
    }

    // 群聊：舊版每位成員各一筆的登記，到了就當想過（2026-12-15 起一個群一筆，見 runGroupSideThink）
    return 'skip';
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
    // 想一想跟開口私訊同一組（resolveCharacterAmsgApi；不照線，免得同一個人換腦袋）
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
    const upTo = lastMsgIdOf(sv.recent);
    if (alreadyThoughtUpTo(sideThinkKeyOf(line), upTo)) return 'skip';
    // 「現在是」照這一段的時鐘（跟你私聊照那條線、角色之間照那一對），也照時間感知三檔
    const prompt = buildSideThinkPrompt({ ...inputs.prompt, nowText: sideNowTextFor(sideNowSpecOf(sv.view), sv.clock ? sv.clock.now : now) });
    return {
        char, line, targets: inputs.targets, allowPrivate: sv.allowPrivate, allowDm: sv.allowDm, api: inputs.api, upTo,
        messages: [
            // 說話語言接在核心後面：想一想寫出去的私訊照它寫（雲端 thinkCoreTemplate 同一個位置）
            { role: 'system', content: `${ContextBuilder.buildCoreContext(sv.view, sv.user, true, undefined, undefined, sideCoreTimeOptions(sv))}${speakingLanguageBlock(sv.view.chatLanguage)}` },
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
    /** 這次想是什麼時候開始的：中途按了「全部停下」就不送（第 11 節） */
    startedAt?: number;
}): Promise<void> {
    const { char, result, line } = args;
    const from = fromOf(char, line);
    const prevChain: SideChain | null = line.scene?.kind === 'dm' ? line.scene.chain : null;
    for (const a of result.actions) {
        if (args.startedAt !== undefined && sideStoppedSince(args.startedAt)) break;
        // 這一小時全部加起來找滿了（第 11 節，防失控）
        if (sideActsLeft(Date.now()) <= 0) break;
        if (a.type === 'private') {
            for (const content of a.messages) {
                await deliverSidePrivate({ speaker: char, personaKey: a.target, toName: a.toName, content, from: { ...from, why: a.why }, apiConfig: args.apiConfig });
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

// ─── 群聊一輪結束：併成一次挑一位（plans/side-messages-lively.md 第 10 節） ───

/** 群裡最後幾則，寫成「名字：內容」（旁觀時你打的角色看不到；你那句照當時在場的身份卡寫名字） */
async function groupHistoryOf(group: GroupProfile, characters: CharacterProfile[], profileBase: UserProfile): Promise<{ recent: Message[]; history: string[] }> {
    const { messages } = await DB.getRecentGroupMessagesWithCount(group.id, SIDE_THINK_HISTORY * 2);
    const recent = messages.filter(m => visible(m) && !m.metadata?.offstage);
    const userNameOf = (m: Message) => personaNameForKey(profileBase, String(m.metadata?.personaKey || REAL_IDENTITY_PERSONA_ID));
    const lastUser = [...recent].reverse().find(m => m.role === 'user');
    const userName = lastUser ? userNameOf(lastUser) : profileBase.name;
    const history = recent.slice(-SIDE_THINK_HISTORY).map(m => {
        const who = m.role === 'user' ? userNameOf(m) : (characters.find(c => c.id === m.charId)?.name || '某人');
        return `${who}：${oneLine(normalizeMessageContent(m, who, m.role === 'user' ? who : userName))}`;
    });
    return { recent, history };
}

export interface GroupSideThinkPrep {
    group: GroupProfile;
    members: Array<{ speaker: CharacterProfile; targets: SideTargets }>;
    allowPrivate: boolean;
    allowDm: boolean;
    api: { baseUrl: string; apiKey: string; model: string };
    messages: Array<{ role: 'system' | 'user'; content: string }>;
    upTo: number;
}

/**
 * 組群聊一輪結束的想一想：這幾輪開口、還能找人的成員各自的檔案放 system，任務放 user，一次請求挑一位。
 * 這個群不能想、沒人可找回 'skip'（當作想過）；還沒到時候、沒 API 回 null。
 * API 用系統設置「主動消息單獨 API」，沒設就主 API（背景的話不打主 API，跟角色之間說話同一個想法；這一次不屬於哪一位）。
 */
export async function prepareGroupSideThink(args: {
    line: SideThinkLine;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    groups: () => Promise<GroupProfile[]>;
    now: number;
}): Promise<GroupSideThinkPrep | 'skip' | null> {
    const { line, characters, profileBase, now } = args;
    const scene = line.scene;
    if (!scene || scene.kind !== 'group' || !scene.members) return 'skip';
    const group = (await args.groups()).find(g => g.id === scene.groupId);
    if (!group) return 'skip';
    const allowPrivate = sideSwitchOn(group.sidePrivateOff) && !!scene.allow?.private;
    const allowDm = sideSwitchOn(group.sideDmOff) && !!scene.allow?.dm;
    if (!allowPrivate && !allowDm) return 'skip';
    const members = scene.members
        .map(id => characters.find(c => c.id === id))
        .filter((c): c is CharacterProfile => baseCanThink(c) && group.members.includes(c.id))
        .map(speaker => {
            const all = sideTargets(speaker, { characters, profileBase, multiPersona: true });
            return { speaker, targets: { personas: allowPrivate ? all.personas : [], chars: allowDm ? all.chars : [] } as SideTargets };
        })
        .filter(m => m.targets.personas.length || m.targets.chars.length);
    if (!members.length) return 'skip';
    const { recent, history } = await groupHistoryOf(group, characters, profileBase);
    const lastAt = recent.length ? Math.max(...recent.map(m => m.timestamp || 0)) : 0;
    if (!sideThinkDue(line, { now, lastAt, viewing: isViewingGroup(group.id) })) return null;
    const upTo = lastMsgIdOf(recent);
    if (alreadyThoughtUpTo(sideThinkKeyOf(line), upTo)) return 'skip';
    const api = globalAmsgApi(args.apiConfig) || args.apiConfig;
    if (!api.baseUrl || !api.apiKey) return null;
    const users = members.map(m => resolveUserProfileForChar(profileBase, m.speaker));
    // 群的故事時鐘（utils/groupChat/groupClock.ts）：「現在」照群裡的時間；沒有＝照現實、一字不差
    const gc = groupClockForGroup(group, characters, profileBase, now);
    const nowText = gc ? formatCalendarText(gc.clock.now, gc.tz, gc.timeline) : sideNowText(now, undefined);
    const timeOptions = gc ? { now: gc.clock.now, clockNote: describeClockNote(gc.clock) } : undefined;
    const prompt = buildGroupSideThinkPrompt({
        groupName: group.name, history, allowPrivate, allowDm, nowText,
        members: members.map((m, i) => ({
            name: m.speaker.name, aliases: m.speaker.aliases, userName: users[i].name, targets: m.targets, recent: sideLogFor(m.speaker.id, now),
        })),
    });
    const profiles = members.map((m, i) => `<<< 角色檔案 START: ${m.speaker.name} >>>
${ContextBuilder.buildCoreContext(m.speaker, users[i], true, undefined, { headerOverride: `[Group Member Profile: ${m.speaker.name}]` }, timeOptions)}${speakingLanguageBlock(m.speaker.chatLanguage)}
<<< 角色檔案 END >>>`).join('\n\n');
    return {
        group, members, allowPrivate, allowDm, upTo, api: { baseUrl: api.baseUrl, apiKey: api.apiKey, model: api.model },
        messages: [
            { role: 'system', content: `以下是群「${group.name}」裡剛說過話的成員，各自的檔案。\n\n${profiles}` },
            { role: 'user', content: prompt },
        ],
    };
}

/** 跑一次群聊一輪結束的想一想（已經確定到時候、先記了想過）；挑中的那位照 applySideThink 送出去 */
async function runGroupSideThink(args: {
    line: SideThinkLine;
    prep: GroupSideThinkPrep;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    updateCharacter: UpdateCharacter;
    now: number;
}): Promise<void> {
    const { prep, line, now } = args;
    const key = sideThinkKeyOf(line);
    let raw = '';
    const doneThinking = noteThinking(`群「${prep.group.name}」`, now);
    try {
        const data = await safeFetchJson(`${prep.api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${prep.api.apiKey}` },
            body: JSON.stringify({ model: prep.api.model, messages: prep.messages, temperature: SIDE_THINK_TEMPERATURE, max_tokens: SIDE_THINK_MAX_TOKENS }),
        }, 1, 120_000, { appName: '私下找人', purpose: `群聊完想一想 · ${prep.group.name}` });
        raw = extractContent(data);
    } catch (e) {
        console.warn('[聊完想一想:群聊] 沒想成', e);
        trackEvent('角色聊完想找人', { 结果: '失败', 场合: '群聊', 跑在: '本机' });
        return;
    } finally {
        doneThinking();
    }
    // 想的這段時間名單可能變了（拉黑、下戲）：照現在的角色卡解析
    const members = prep.members.map(m => ({ ...m, speaker: args.characters.find(c => c.id === m.speaker.id) || m.speaker }));
    const parsed = parseGroupSideThink(raw, { members, allowPrivate: prep.allowPrivate, allowDm: prep.allowDm });
    if (!parsed) {
        trackEvent('角色聊完想找人', { 结果: '看不懂', 场合: '群聊', 跑在: '本机' });
        return;
    }
    const picked = parsed.index >= 0 ? members[parsed.index] : null;
    const thought = picked && parsed.result.thought ? `${picked.speaker.name}：${parsed.result.thought}` : undefined;
    markSideThought(key, now, thought);
    trackEvent('角色聊完想找人', { 结果: picked && parsed.result.actions.length ? '找了' : '没找', 场合: '群聊', 跑在: '本机' });
    if (!picked || !parsed.result.actions.length) return;
    if (thought) console.log(`[聊完想一想] 群「${prep.group.name}」：${thought}`);
    await applySideThink({
        char: picked.speaker,
        line: { charId: picked.speaker.id, personaKey: '', replyAt: line.replyAt, scene: { kind: 'group', groupId: prep.group.id } },
        result: parsed.result, characters: args.characters, profileBase: args.profileBase, apiConfig: args.apiConfig, updateCharacter: args.updateCharacter,
        startedAt: now,
    });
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
        await sideThinkReady();
        const now = args.now ?? Date.now();
        let groupsCache: Promise<GroupProfile[]> | null = null;
        const groups = () => (groupsCache ||= DB.getGroups().catch(() => []));
        for (const line of sideThinkCandidates(readSideThinkLines(), now)) {
            const key = sideThinkKeyOf(line);
            // 你又說了話、TA 還沒回完：還沒聊完，等 TA 回了再想（第 14 節）。交給雲端的那份也先撤，回覆到了會交新的
            const talking = line.scene ? undefined : args.characters.find(c => c.id === line.charId);
            if (talking && isReplyAwaited(lineFor(talking, line.personaKey || undefined), line.replyAt)) {
                if (sideCloudCovers(key, line.replyAt, now)) await import('./sideCloud').then(m => m.withdrawSideThinkCloud(key));
                continue;
            }
            // 第 3 批：跟你私聊的這一段交給雲端了、還在等：讓路（到點半小時還沒回來才接手）
            if (!line.scene && sideCloudCovers(key, line.replyAt, now)) continue;
            // 這一小時全部加起來找滿了（第 11 節，防失控）：這一段不想了，不打 API
            if (sideActsLeft(now) <= 0) { markSideThought(key, now); continue; }
            // 群聊一輪結束（第 10 節）：一個群一筆，併成一次挑一位
            if (isGroupRoundLine(line)) {
                const gp = await prepareGroupSideThink({ ...args, line, now, groups });
                if (gp === 'skip') { markSideThought(key, now); continue; }
                if (!gp) continue;
                markSideThought(key, now);
                markThoughtUpTo(key, gp.upTo);
                await runGroupSideThink({ ...args, line, prep: gp, now });
                return line;
            }
            const char = args.characters.find(c => c.id === line.charId);
            if (!baseCanThink(char)) { markSideThought(key, now); continue; }
            const prep = await prepareSideThink({ ...args, char, line, now, groups });
            if (prep === 'skip') { markSideThought(key, now); continue; }
            if (!prep) continue;
            // 先記想過了（請求失敗也不重來，免得一直打）
            markSideThought(key, now);
            markThoughtUpTo(key, prep.upTo);
            let raw = '';
            const doneThinking = noteThinking(char.name, now);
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
            } finally {
                doneThinking();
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
            await applySideThink({ char: fresh, line, result, characters: args.characters, profileBase: args.profileBase, apiConfig: args.apiConfig, updateCharacter: args.updateCharacter, startedAt: now });
            return line;
        }
        return null;
    } finally {
        running = false;
    }
}
