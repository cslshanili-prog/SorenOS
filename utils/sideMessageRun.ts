/**
 * 私下找人的遞送層（plans/side-messages.md）：寫資料庫、叫對方回一句。純邏輯在 utils/sideMessage.ts。
 * 落你的私聊之後發 SIDE_MESSAGE_EVENT，OSContext 加未讀、提示一聲（哪條線都對）。
 */
import type { APIConfig, CharacterProfile, UserProfile } from '../types';
import { DB } from './db';
import { trackEvent } from './analytics';
import { resolveCharacterAmsgApi } from './characterApi';
import { chainCanContinue, chainOfMeta, nextChain, noteSideSent, noteSideThinkScene, sideActsLeft, sideStoppedSince, SIDE_ACTIVITY_EVENT } from './sideThink';
import { sideRate, sideRoll, sideSwitchOn, SIDE_RATE_LINE_DEFAULT } from './sideRate';

/** 埋點的「场合」：從 from 看是群聊、角色私聊還是你的私聊 */
const whereOf = (from: Record<string, unknown> | undefined): '群聊' | '角色私聊' | '私聊' => {
    const inner = (from?.sideFrom as Record<string, unknown> | undefined) || {};
    if (from?.groupId || from?.fromGroupId || inner.groupId || inner.fromGroupId) return '群聊';
    return from?.pairId || inner.pairId ? '角色私聊' : '私聊';
};
/** 回覆的當下順手找的，還是聊完想一想才找的（from.think，plans/side-messages-lively.md 2.3） */
const isAfterThink = (from: Record<string, unknown> | undefined): boolean => !!(from?.think || (from?.sideFrom as any)?.think);
import { lineFor } from './chatLine';
import { personaKeyForChar, resolveUserProfileForChar } from './userPersona';
import { commitPairToPhones, loadPairMessages, runPairRound, settlePairLine, type PairRoundResult } from './pairChatRun';
import { settlePairRound } from '../components/affinity/pairSettleRun';
import { pairLineId, pairMessage, pairTranscript } from './pairLine';
import { translateFreshPairLines } from './pairTranslate';
import { translateMessagesInPlace } from './chatTranslateRun';
import { needsPostTranslation, resolveChatLanguage } from './chatLanguage';
import { flipTranscript, parseTranscript, serializeTurns } from './relationshipChat';
import { resolveDmTarget, resolvePrivateTarget, sideTargets, SIDE_MESSAGE_EVENT, type SideBudget, type SideMessageDetail, type SideMessages } from './sideMessage';

/** 落進它跟那張卡的私聊線 */
export async function deliverSidePrivate(args: {
    speaker: CharacterProfile;
    personaKey: string;
    toName: string;
    content: string;
    /** 從哪裡來的（群 id、角色私聊 id…），記在 metadata.sideFrom */
    from?: Record<string, unknown>;
    /** 什麼時候說的（雲端跑的帶當時的時間；沒給＝現在） */
    at?: number;
    /** 雲端跑的（埋點的「跑在」） */
    cloud?: boolean;
    /** 有給才照說話那位的「翻譯成」補譯文（落在你的私聊，跟私聊其他訊息一樣寫成雙語格式） */
    apiConfig?: APIConfig;
}): Promise<void> {
    const line = lineFor(args.speaker, args.personaKey);
    const savedId = await DB.saveMessage({
        charId: line.charId,
        ...(line.personaKey ? { personaKey: line.personaKey } : {}),
        role: 'assistant', type: 'text', content: args.content,
        ...(args.at ? { timestamp: args.at } : {}),
        ...(args.from ? { metadata: { sideFrom: args.from } } : {}),
    } as Parameters<typeof DB.saveMessage>[0]);
    const after = isAfterThink(args.from);
    trackEvent('角色私下找人', { 方式: '私聊你', 场合: whereOf(args.from), 时机: after ? '聊完' : '当下', 跑在: args.cloud ? '云端' : '本机' });
    // 私下找你那則跟私聊其他回覆一樣：說話那位設了翻譯就補譯文（一律先寫再翻，跟雲端收件一樣不管選的是哪種翻法）
    const lang = resolveChatLanguage(args.speaker.chatLanguage);
    if (args.apiConfig && typeof savedId === 'number' && lang.translating && lang.translateTo && needsPostTranslation(args.content)) {
        const apiConfig = args.apiConfig;
        void DB.getMessageById(savedId)
            .then(row => (row ? translateMessagesInPlace([row], lang.translateTo as string, apiConfig) : 0))
            // 翻好（或翻不成）只刷畫面，不再提示一次（跟雲端收件補譯文同一個事件）
            .then(() => { if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('active-msg-progress', { detail: { charId: line.charId } })); })
            .catch(e => console.warn('[私下找人] 譯文沒補成', e));
    }
    noteSideSent({ from: args.speaker.id, kind: 'private', toName: args.toName, gist: args.content, at: args.at ?? Date.now(), timing: after ? 'after' : 'now' });
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent<SideMessageDetail>(SIDE_MESSAGE_EVENT, {
            detail: { charId: line.charId, ...(line.personaKey ? { personaKey: line.personaKey } : {}), charName: args.speaker.name, toName: args.toName, content: args.content },
        }));
    }
}

/** 私訊落下之後發的事件：那段角色私聊多了幾則（OSContext 加那一列的未讀；正開著那段就不加） */
export const PAIR_UNREAD_EVENT = 'soren-pair-unread';
export interface PairUnreadDetail { pairId: string; count: number }

/** 正開著的那段角色私聊（PairChatPage 掛上時設、卸下時清）：落在這段的不算未讀 */
let viewingPair: string | null = null;
export function setViewingPair(pairId: string | null): void { viewingPair = pairId; }
export const isViewingPair = (pairId: string): boolean => viewingPair === pairId;

/** 私訊來回最多幾回合（被找的人回幾次；plans/side-messages-lively.md 2.4） */
export const SIDE_DM_MAX_ROUNDS = 3;
/** 同一對角色之間的私訊至少隔多久（不然兩個人會在同一件事上一直對講） */
export const SIDE_DM_PAIR_GAP_MS = 10 * 60_000;
const DM_LAST_KEY = 'soren_side_dm_last_v1';

/** 正在跑的私訊來回有幾段（角色私聊分頁「進行中」那列用） */
let runningDms = 0;
export const runningSideDms = (): number => runningDms;
const bumpRunning = (d: number) => {
    runningDms = Math.max(0, runningDms + d);
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(SIDE_ACTIVITY_EVENT));
};

/** 每一對上次私訊是什麼時候（交給雲端時帶上去） */
export const readSideDmLast = (): Record<string, number> => {
    try { return JSON.parse(localStorage.getItem(DM_LAST_KEY) || '{}') || {}; } catch { return {}; }
};
/** 這一對上次私訊是什麼時候（沒有回 0） */
export const lastSideDmAt = (pairId: string): number => readSideDmLast()[pairId] || 0;
/** 記一筆這一對私訊過（雲端跑的落地時也記） */
export const markSideDm = (pairId: string, at: number): void => {
    try {
        const all = readSideDmLast();
        all[pairId] = at;
        // 只留最近 200 對
        const kept = Object.entries(all).sort((x, y) => y[1] - x[1]).slice(0, 200);
        localStorage.setItem(DM_LAST_KEY, JSON.stringify(Object.fromEntries(kept)));
    } catch { /* 存不了就不擋 */ }
};

/**
 * 私訊別的角色：那句記成它真的說的（不是你冒充的），對方用自己的檔案回；兩邊可以來回幾回合，
 * 誰說完了（[[完]]）或不回了就停（2.0：被找的人真的回）。來回當中不教私下找人；回完之後被找的人另外想一次
 * （第 2 批，聊完想一想的 dm 場合），meta 帶的 chain（或新開一串）決定還能不能傳下一手。
 * 同一對 10 分鐘內私訊過就不送（回 false）。回傳對方有沒有回。
 */
export async function deliverSideDm(args: {
    from: CharacterProfile;
    to: CharacterProfile;
    content: string;
    apiConfig: APIConfig;
    profileBase: UserProfile;
    updateCharacter: (id: string, updates: Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>)) => void;
    meta?: Record<string, unknown>;
    /** 來回最多幾回合（預設 SIDE_DM_MAX_ROUNDS；1＝對方回一次就停） */
    maxRounds?: number;
    now?: number;
}): Promise<boolean> {
    const { from, to } = args;
    const pairId = pairLineId(from.id, to.id);
    const now = args.now ?? Date.now();
    const last = lastSideDmAt(pairId);
    if (last && now - last < SIDE_DM_PAIR_GAP_MS) {
        console.log(`[私下找人] ${from.name} → ${to.name}：10 分鐘內私訊過，這次不送`);
        return false;
    }
    // 這一小時全部加起來找滿了（第 11 節，防失控）
    if (sideActsLeft(now) <= 0) {
        console.log(`[私下找人] ${from.name} → ${to.name}：這一小時已經找滿了，這次不送`);
        return false;
    }
    markSideDm(pairId, now);
    bumpRunning(1);
    try {
        return await runSideDm(args, pairId, now);
    } finally {
        bumpRunning(-1);
    }
}

async function runSideDm(args: Parameters<typeof deliverSideDm>[0], pairId: string, now: number): Promise<boolean> {
    const { from, to, profileBase } = args;
    const after = isAfterThink(args.meta);
    noteSideSent({ from: from.id, kind: 'dm', toName: to.name, gist: args.content, at: now, timing: after ? 'after' : 'now' });
    const userOf = (c: CharacterProfile) => resolveUserProfileForChar(profileBase, c);
    const samePersona = personaKeyForChar(profileBase, to) === personaKeyForChar(profileBase, from);
    const maxRounds = Math.max(1, args.maxRounds ?? SIDE_DM_MAX_ROUNDS);
    let added = 0;
    const roundIds: number[] = [];
    // 誰說話就用誰的主動消息 API（角色自己開的 ＞ 系統設置的 ＞ 角色的對話模型 ＞ 主 API）
    const apiOf = (c: CharacterProfile) => resolveCharacterAmsgApi(c, args.apiConfig);
    const commit = (a: CharacterProfile, b: CharacterProfile, round: PairRoundResult) => {
        added += round.added;
        roundIds.push(...round.savedIds);
        commitPairToPhones({ a, b, round, updateCharacter: args.updateCharacter });
    };
    // 第一回合：私訊那幾句記成 from 說的，to 回
    // 私訊是手機上的幾句話：每次回 1～3 則（brief），不寫旁白（第 11 節）
    const first = await runPairRound({
        a: to, b: from, api: apiOf(to), userA: userOf(to), userB: userOf(from), samePersona,
        asB: args.content, asBImpersonated: false, ...(args.meta ? { asBMeta: args.meta } : {}), endNote: maxRounds > 1, brief: true,
    });
    commit(to, from, first);
    const replied = first.aReplied;
    let ended = !first.aReplied || !!first.result.aEnded;
    for (let i = 1; i < maxRounds && !ended; i++) {
        // 按了「全部停下」：下一回合不跑
        if (sideStoppedSince(now)) break;
        // 找人的那位接著回
        const back = await runPairRound({ a: from, b: to, api: apiOf(from), userA: userOf(from), userB: userOf(to), samePersona, aReplyOnly: true, endNote: true, brief: true });
        commit(from, to, back);
        if (!back.aReplied || back.result.aEnded || sideStoppedSince(now)) break;
        const again = await runPairRound({ a: to, b: from, api: apiOf(to), userA: userOf(to), userB: userOf(from), samePersona, aReplyOnly: true, endNote: true, brief: true });
        commit(to, from, again);
        ended = !again.aReplied || !!again.result.aEnded;
    }
    if (added && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent<PairUnreadDetail>(PAIR_UNREAD_EVENT, { detail: { pairId, count: added } }));
    }
    // 整段來回照各自的「翻譯成」補譯文（同一個語言併成一次請求；plans/chat-language.md 第 10 節）
    void translateFreshPairLines({ pairId, ids: roundIds, speakers: [from, to], apiConfig: args.apiConfig })
        .catch(e => console.warn('[私下找人] 私訊的譯文沒補成', e));
    // 好感度（plans/affinity.md 13.3）：整段來回結束後兩個方向各結算一次
    void settlePairRound({ a: from, b: to, messageIds: roundIds, apiConfig: args.apiConfig, updateCharacter: args.updateCharacter });
    // 整段來回落下來之後照線上現在的樣子看要不要整理：滿 100 行寫話題盒＋兩邊的記憶（以前只在「讓他們聊一輪」之後看，私訊再多也不整理）
    // 拾光片段照舊跟著「讓他們聊一輪」和每日總結寫，私訊來回不另外補
    if (added) {
        void settlePairLine({ a: from, b: to, api: args.apiConfig, apiA: apiOf(from), apiB: apiOf(to), updateCharacter: args.updateCharacter, fragments: false })
            .catch(e => console.warn('[私下找人] 私訊來回落下來之後沒整理成', e));
    }
    // 第 2 批（plans/side-messages-lively.md 2.4）：被找的人回完也想一次要不要再找人（你、或別的角色）；一串最多傳 2 手（第 11 節）。
    // 照被找那位自己的「允許 TA 私下找別人」（沒設＝關）和多常（第 10 節，在這裡擲）；按過「全部停下」就不接著想
    const chain = chainOfMeta(args.meta) || nextChain(null, from.id, to.id, () => Math.random().toString(36).slice(2, 10));
    if (replied && chainCanContinue(chain) && !sideStoppedSince(now) && sideSwitchOn(to.sideMessagesOff) && sideRoll(sideRate(to.sideMessagesRate, SIDE_RATE_LINE_DEFAULT))) {
        noteSideThinkScene(to.id, { kind: 'dm', pairId, otherId: from.id, chain }, Date.now());
    }
    trackEvent('角色私下找人', { 方式: '私讯角色', 场合: whereOf(args.meta), 时机: after ? '聊完' : '当下', 跑在: '本机' });
    return replied;
}

/**
 * 雲端跑完的一段私訊落地（plans/side-messages-lively.md 第 3 批）：私訊那幾句（記成 from 說的、帶 sideFrom）和來回逐行存進線，
 * 每一回合的好感、瞭解照本機 commitPairToPhones 寫回兩邊手機（抄本照線上的全文），記一筆、加那一列的未讀。
 * 被私訊的人接著想的那一步雲端已經跑了，這裡不再登記。回傳存了幾則。
 */
export async function landCloudSideDm(args: {
    from: CharacterProfile;
    to: CharacterProfile;
    pairId: string;
    content: string;
    meta: Record<string, unknown>;
    rounds: Array<{ speakerId: string; lines: string[]; delta: number; learned: string; at: number }>;
    at: number;
    updateCharacter: Parameters<typeof deliverSideDm>[0]['updateCharacter'];
    /** 有給才結算好感度（兩個方向各一次，用各自的情緒 API） */
    apiConfig?: APIConfig;
}): Promise<number> {
    const { from, to, pairId, at } = args;
    const sent = args.content.split('\n').map(l => l.trim()).filter(Boolean);
    let saved = 0;
    const savedIds: number[] = [];
    for (const [i, text] of sent.entries()) {
        savedIds.push(await DB.saveMessage(pairMessage(pairId, from.id, text, at + i, args.meta) as any));
        saved += 1;
    }
    for (const r of args.rounds) {
        for (const [i, text] of r.lines.entries()) {
            savedIds.push(await DB.saveMessage(pairMessage(pairId, r.speakerId, text, r.at + i) as any));
            saved += 1;
        }
    }
    if (args.rounds.length) {
        const msgs = await loadPairMessages(from.id, to.id);
        for (const r of args.rounds) {
            const speaker = r.speakerId === from.id ? from : to;
            const other = speaker === from ? to : from;
            const aFull = serializeTurns(parseTranscript(pairTranscript(msgs, speaker.id)));
            commitPairToPhones({
                a: speaker, b: other, now: r.at, updateCharacter: args.updateCharacter,
                round: {
                    result: { aDetail: aFull, bDetail: flipTranscript(aFull), aDelta: r.delta, bDelta: 0, aLearnedNew: r.learned, bLearnedNew: '' },
                    aFull, bFull: flipTranscript(aFull), added: r.lines.length, aReplied: r.lines.length > 0, savedIds: [],
                },
            });
        }
    }
    if (args.apiConfig && savedIds.length) {
        void settlePairRound({ a: from, b: to, messageIds: savedIds, apiConfig: args.apiConfig, updateCharacter: args.updateCharacter });
        // 雲端那串只照說話語言寫，譯文在本機補（跟雲端回覆收件一樣）
        void translateFreshPairLines({ pairId, ids: savedIds, speakers: [from, to], apiConfig: args.apiConfig })
            .catch(e => console.warn('[私下找人] 雲端私訊的譯文沒補成', e));
        // 跟本機那段一樣：落下來之後看要不要整理（滿 100 行）
        const apiConfig = args.apiConfig;
        void settlePairLine({
            a: from, b: to, api: apiConfig, apiA: resolveCharacterAmsgApi(from, apiConfig), apiB: resolveCharacterAmsgApi(to, apiConfig),
            updateCharacter: args.updateCharacter, fragments: false,
        }).catch(e => console.warn('[私下找人] 雲端私訊落下來之後沒整理成', e));
    }
    markSideDm(pairId, at);
    noteSideSent({ from: from.id, kind: 'dm', toName: to.name, gist: args.content, at, timing: 'after' });
    if (saved && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent<PairUnreadDetail>(PAIR_UNREAD_EVENT, { detail: { pairId, count: saved } }));
    }
    trackEvent('角色私下找人', { 方式: '私讯角色', 场合: whereOf(args.meta), 时机: '聊完', 跑在: '云端' });
    return saved;
}

/**
 * 一位說話的人這次寫的 PRIVATE／DM 照額度送出去（角色私聊、你的私聊用；群聊在 dispatch 裡逐條處理）。
 * exclude*：私聊裡正在說話的那張卡、角色私聊裡對面那位，不算「私下找」。DM 在背景跑（對方回一句要時間）。
 */
export async function deliverSideBatch(args: {
    speaker: CharacterProfile;
    side: Pick<SideMessages, 'privates' | 'dms'> | undefined;
    budget: SideBudget;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    multiPersona: boolean;
    apiConfig: APIConfig;
    updateCharacter: Parameters<typeof deliverSideDm>[0]['updateCharacter'];
    from: Record<string, unknown>;
    excludePersonaKey?: string;
    excludeCharId?: string;
    onDmReplied?: (to: CharacterProfile) => void;
}): Promise<void> {
    const { speaker, side, budget } = args;
    if (!side || (!side.privates.length && !side.dms.length)) return;
    const all = sideTargets(speaker, { characters: args.characters, profileBase: args.profileBase, multiPersona: args.multiPersona });
    const targets = {
        personas: all.personas.filter(p => p.key !== args.excludePersonaKey),
        chars: all.chars.filter(c => c.id !== args.excludeCharId),
    };
    for (const p of side.privates) {
        if (budget.private <= 0 || sideActsLeft(Date.now()) <= 0) break;
        const key = resolvePrivateTarget(speaker, { name: p.name, targets });
        if (!key) continue;
        budget.private -= 1;
        await deliverSidePrivate({ speaker, personaKey: key, toName: targets.personas.find(x => x.key === key)?.name || args.profileBase.name, content: p.content, from: args.from, apiConfig: args.apiConfig });
    }
    for (const d of side.dms) {
        if (budget.dm <= 0 || sideActsLeft(Date.now()) <= 0) break;
        const toId = resolveDmTarget(targets, d.to);
        const to = toId ? args.characters.find(c => c.id === toId) : undefined;
        if (!to) continue;
        budget.dm -= 1;
        void deliverSideDm({ from: speaker, to, content: d.content, apiConfig: args.apiConfig, profileBase: args.profileBase, updateCharacter: args.updateCharacter, meta: { sideFrom: args.from } })
            .then(replied => { if (replied) args.onDmReplied?.(to); })
            .catch(e => console.warn('[私下找人] 私訊沒送成', e));
    }
}
