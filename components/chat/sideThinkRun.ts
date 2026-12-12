/**
 * 私下找人 2.0 · 聊完想一想（plans/side-messages-lively.md 2.3）：跑法。純邏輯在 utils/sideThink.ts。
 *
 * OSContext 每 30 秒看一次登記表：哪條私聊線停下來了（3 分鐘沒新訊息、或你離開那個聊天頁 30 秒）、
 * 這一段角色回過你又還沒想過，就叫它用自己的對話 API 想一次；想找誰就照舊走 utils/sideMessageRun.ts 送出去
 * （私下找你＝落那張卡的私聊、私訊別的角色＝一段來回，那段角色私聊的列表那一列加未讀）。一次只跑一個。
 */
import type { APIConfig, CharacterProfile, Message, UserProfile } from '../../types';
import { ContextBuilder } from '../../utils/context';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { extractContent, safeFetchJson } from '../../utils/safeApi';
import { lineFor, lineView } from '../../utils/chatLine';
import { isOnStage } from '../../utils/castRole';
import { isChatBlocked } from '../../utils/chatBlock';
import { isPersonaLinesEnabled } from '../../utils/devDebug';
import { DB } from '../../utils/db';
import { normalizeMessageContent } from '../../utils/messageFormat';
import { profileForPersonaKey, REAL_IDENTITY_PERSONA_ID } from '../../utils/userPersona';
import { resolveCharTimeZone } from '../../utils/timezone';
import { sideTargets, type SideTargets } from '../../utils/sideMessage';
import { deliverSideDm, deliverSidePrivate } from '../../utils/sideMessageRun';
import { strangerMotiveNote } from '../../utils/strangerFriend';
import {
    buildSideThinkPrompt, markSideThought, parseSideThink, readSideThinkLines, sideLogFor, sideThinkCandidates, sideThinkDue,
    SIDE_THINK_HISTORY, type SideThinkLine, type SideThinkResult,
} from '../../utils/sideThink';
import { trackEvent } from '../../utils/analytics';

export const SIDE_THINK_TEMPERATURE = 0.95;
export const SIDE_THINK_MAX_TOKENS = 1200;

let running = false;

type UpdateCharacter = Parameters<typeof deliverSideDm>[0]['updateCharacter'];

const visible = (m: Message) =>
    (m.role === 'user' || m.role === 'assistant') && !m.metadata?.hidden && !m.metadata?.proactiveHint;

/** 這條線的你是哪張卡（主線沒補卡鍵的舊角色＝真實身份） */
const cardOf = (char: CharacterProfile, personaKey: string) => personaKey || char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID;

/** 這位能不能想：關係線開著、允許私下找人、在戲裡、不是小號 */
export function canSideThink(char: CharacterProfile | undefined): char is CharacterProfile {
    return !!char && isPersonaLinesEnabled() && !char.sideMessagesOff && !char.altOf && isOnStage(char);
}

/** 名單（扣掉正在跟它聊的那張卡） */
function targetsFor(char: CharacterProfile, characters: CharacterProfile[], profileBase: UserProfile, card: string): SideTargets {
    const all = sideTargets(char, { characters, profileBase, multiPersona: true });
    return { personas: all.personas.filter(p => p.key !== card), chars: all.chars };
}

export interface SideThinkPrep {
    char: CharacterProfile;
    line: SideThinkLine;
    targets: SideTargets;
    api: { baseUrl: string; apiKey: string; model: string };
    messages: Array<{ role: 'system' | 'user'; content: string }>;
}

/** 組好提示詞；還沒到時候、沒人可找、沒 API 都回 null（到時候了卻沒人可找＝當作想過） */
export async function prepareSideThink(args: {
    char: CharacterProfile;
    line: SideThinkLine;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    now: number;
    viewing: boolean;
}): Promise<SideThinkPrep | 'skip' | null> {
    const { char, line, now } = args;
    const card = cardOf(char, line.personaKey);
    const chatLine = lineFor(char, line.personaKey || undefined);
    const recent = (await DB.getRecentMessagesByCharId(chatLine.personaKey ? chatLine : chatLine.charId, SIDE_THINK_HISTORY * 2)).filter(visible);
    const lastAt = recent.length ? Math.max(...recent.map(m => m.timestamp || 0)) : 0;
    if (!sideThinkDue(line, { now, lastAt, viewing: args.viewing })) return null;
    const targets = targetsFor(char, args.characters, args.profileBase, card);
    if (!targets.personas.length && !targets.chars.length) return 'skip';
    const view = lineView(char, chatLine);
    // 你們這條線拉黑中：不想
    if (isChatBlocked(view)) return 'skip';
    const api = resolveCharacterChatApi(view, args.apiConfig);
    if (!api.baseUrl || !api.apiKey) return null;
    const user = profileForPersonaKey(args.profileBase, card);
    const history = recent.slice(-SIDE_THINK_HISTORY).map(m => {
        const who = m.role === 'user' ? user.name : char.name;
        return `${who}：${normalizeMessageContent(m, char.name, user.name).replace(/\s+/g, ' ').trim()}`;
    });
    let nowText: string | undefined;
    try {
        nowText = new Date(now).toLocaleString('zh-TW', { timeZone: resolveCharTimeZone(char) || undefined, month: 'numeric', day: 'numeric', weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch { nowText = undefined; }
    const prompt = buildSideThinkPrompt({
        speakerName: char.name, userName: user.name, history, targets, allowPrivate: true, allowDm: true,
        sent: line.sent, recent: sideLogFor(char.id, now), motive: strangerMotiveNote(char, card, user.name, now), nowText,
    });
    return {
        char, line, targets,
        api: { baseUrl: api.baseUrl, apiKey: api.apiKey, model: api.model },
        messages: [
            { role: 'system', content: ContextBuilder.buildCoreContext(view, user, true) },
            { role: 'user', content: prompt },
        ],
    };
}

/** 照想的結果送出去：私下找你一則一則落、私訊別的角色連發的幾則併成一段送 */
export async function applySideThink(args: {
    char: CharacterProfile;
    line: SideThinkLine;
    result: SideThinkResult;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    updateCharacter: UpdateCharacter;
}): Promise<void> {
    const { char, result } = args;
    const from = { chatOf: char.id, think: true };
    for (const a of result.actions) {
        if (a.type === 'private') {
            for (const content of a.messages) {
                await deliverSidePrivate({ speaker: char, personaKey: a.target, toName: a.toName, content, from: { ...from, why: a.why } });
            }
        } else {
            const to = args.characters.find(c => c.id === a.target);
            if (!to) continue;
            // 背景跑（對方回要時間）；一個一個來，免得兩段來回同時搶 API
            await deliverSideDm({
                from: char, to, content: a.messages.join('\n'), apiConfig: args.apiConfig, profileBase: args.profileBase,
                updateCharacter: args.updateCharacter, meta: { sideFrom: { ...from, why: a.why } },
            }).catch(e => console.warn('[聊完想一想] 私訊沒送成', e));
        }
    }
}

/**
 * 看一輪登記表，挑一條到時候的線想一次（一次只跑一個）。isViewing：你現在是不是開著那條線的聊天頁。
 * 回傳想了哪條（沒想回 null）。
 */
export async function runDueSideThink(args: {
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    updateCharacter: UpdateCharacter;
    isViewing: (charId: string, personaKey: string) => boolean;
    now?: number;
}): Promise<SideThinkLine | null> {
    if (running || !isPersonaLinesEnabled()) return null;
    running = true;
    try {
        const now = args.now ?? Date.now();
        for (const line of sideThinkCandidates(readSideThinkLines(), now)) {
            const char = args.characters.find(c => c.id === line.charId);
            if (!canSideThink(char)) { markSideThought(line.charId, line.personaKey, now); continue; }
            const prep = await prepareSideThink({ ...args, char, line, now, viewing: args.isViewing(char.id, line.personaKey) });
            if (prep === 'skip') { markSideThought(line.charId, line.personaKey, now); continue; }
            if (!prep) continue;
            // 先記想過了（請求失敗也不重來，免得一直打）
            markSideThought(line.charId, line.personaKey, now);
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
                trackEvent('角色聊完想找人', { 结果: '失败' });
                return line;
            }
            // 想的這段時間名單可能變了（拉黑、下戲）：照現在的名單解析
            const fresh = args.characters.find(c => c.id === char.id) || char;
            const result = parseSideThink(raw, { speaker: fresh, targets: prep.targets, allowPrivate: true, allowDm: true });
            if (!result) {
                trackEvent('角色聊完想找人', { 结果: '看不懂' });
                return line;
            }
            markSideThought(line.charId, line.personaKey, now, result.thought || undefined);
            trackEvent('角色聊完想找人', { 结果: result.actions.length ? '找了' : '没找' });
            if (result.thought) console.log(`[聊完想一想] ${char.name}：${result.thought}`);
            await applySideThink({ char: fresh, line, result, characters: args.characters, profileBase: args.profileBase, apiConfig: args.apiConfig, updateCharacter: args.updateCharacter });
            return line;
        }
        return null;
    } finally {
        running = false;
    }
}
