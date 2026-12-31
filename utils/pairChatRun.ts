/**
 * 角色私聊「讓他們聊一輪」／「以某某身份說一句」（關係線第 6 批 6c）：讀寫角色私聊線的那一半。
 * 引擎照用查手機的雙 LLM（runRealConversation）：A 用 A 自己的檔案說，B 用 B 自己的回。
 * 訊息逐則寫進線（utils/pairLine.ts），查手機的紀錄、好感、瞭解、話題盒照舊記在兩邊的聯繫人上。
 */
import type { CharacterProfile, ConvTopic, Message, PhoneContact, UserProfile } from '../types';
import type { MemoryNode, MemorySource } from './memoryPalace/types';
import type { MemoStateUpdate, ParsedMemo } from './memoryPalace/memos';
import { DB } from './db';
import {
    applyRealConversationToPhoneState, flipTranscript, normName, parseTranscript, runRealConversation,
    serializeTurns, topicText, type MiniApiConfig, type RealConversationResult,
} from './relationshipChat';
import { newPairMessages, pairLineId, pairMessage, pairSpeakerOf, pairTranscript, parsePairLineId } from './pairLine';
import { syncPairPhones } from './pairLineEdit';
import { pairClockFor, pairSettingsFor } from './pairSettings';
import { writeClockOf, type MemoryWriteClock } from './storyTimeMap';
import { clockWall, memoryWallMap } from './dateStoryTime';
import { knownPersonaNames } from './chatLine';
import { isOnStage } from './castRole';
import { getLocalDateKey } from './localDate';
import { pairAffinityBuilt, pairAffinityLines } from './affinity/promptBlock';
import { nowInTimeZone, resolveCharTimeZone } from './timezone';
import { claimPairArchive, notePairMarks, pairMarksFor, releasePairArchive } from './pairArchiveMarks';
import { getRegisteredCharacter } from './charNameRegistry';
import { SCENE_GAP_MS } from './memoryPalace/scenes';
import { trackEvent } from './analytics';

type Updater = (id: string, updates: (prev: CharacterProfile) => Partial<CharacterProfile>) => void;

export const contactOf = (owner: Pick<CharacterProfile, 'phoneState'>, partner: Pick<CharacterProfile, 'id' | 'name'>): PhoneContact | undefined =>
    owner.phoneState?.contacts?.find(c => c.linkedCharId === partner.id || normName(c.name) === normName(partner.name));

export async function loadPairMessages(aId: string, bId: string) {
    return (await DB.getMessagesByCharId(pairLineId(aId, bId), true)).sort((x, y) => x.timestamp - y.timestamp || x.id - y.id);
}

/** 這一輪誰先開口：最後說話的是誰，就換另一個；還沒聊過就照傳進來的順序。 */
export function nextOpener(msgs: Array<{ metadata?: any; charId: string }>, aId: string, bId: string): [string, string] {
    const last = msgs.length ? pairSpeakerOf(msgs[msgs.length - 1] as any) : undefined;
    return last === aId ? [bId, aId] : [aId, bId];
}

export interface PairRoundResult {
    result: RealConversationResult;
    /** A 視角的完整腳本（含這一輪） */
    aFull: string;
    bFull: string;
    added: number;
    /** 冒充 B 那種：A 有沒有回 */
    aReplied: boolean;
    /** 這一輪新存進線的訊息 id（好感度結算記它，刪改時照它撤回） */
    savedIds: number[];
}

/**
 * 跑一輪：A 說、B 回（給了 asB 就是你冒充 B 說的，只讓 A 回）。新說的話逐則存進線。
 * 不動手機狀態，呼叫端照自己的場合處理（查手機會落卡片到私聊，角色私聊頁不會）。
 */
export async function runPairRound(args: {
    a: CharacterProfile;
    b: CharacterProfile;
    userA: UserProfile;
    userB: UserProfile;
    samePersona: boolean;
    /** A 說話用的 API；B 用 apiB（沒給就跟 A 同一組）。角色私聊、私下找人照 resolveCharacterAmsgApi 各算各的 */
    api: MiniApiConfig;
    apiB?: MiniApiConfig;
    asB?: string;
    /**
     * asB 是不是你冒充的（預設是）。群聊裡成員真的私訊了對方（[[DM]]）時傳 false，
     * 另外可以給那幾行加上 metadata（例如是從哪個群私訊的）。
     */
    asBImpersonated?: boolean;
    asBMeta?: Record<string, unknown>;
    /** 私下找人那段（只在你按「讓他們聊一輪」時給；被私訊後回的那句不給＝不連鎖） */
    sideNoteA?: string;
    sideNoteB?: string;
    /** 你的小號那段（plans/new-friends.md 第 2 批；只在「讓他們聊一輪」時給，跟私下找人一樣不連鎖） */
    altNoteA?: string;
    altNoteB?: string;
    /** 只讓 A 回線上已經有的對話（你代 B 連發了幾條之後按「讓 A 回」）；B 不說話 */
    aReplyOnly?: boolean;
    /** 幕後劇情方向（只管這一輪） */
    plotDirection?: string;
    /** 私訊的來回（plans/side-messages-lively.md 2.4）：教 A 說完了寫 [[完]]，回傳 aEnded */
    endNote?: boolean;
    /** 私下找人的私訊來回：每次 1～3 則、最多留 3 行（plans/side-messages-lively.md 第 11 節） */
    brief?: boolean;
    now?: number;
}): Promise<PairRoundResult> {
    const { a, b } = args;
    const pairId = pairLineId(a.id, b.id);
    const msgs = await loadPairMessages(a.id, b.id);
    const aToB = contactOf(a, b);
    const bToA = contactOf(b, a);
    const aAll = parseTranscript(pairTranscript(msgs, a.id));
    const archived = Math.min(aToB?.archivedThru ?? 0, aAll.length);
    const recent = aAll.slice(archived);
    const result = await runRealConversation({
        a, b, user: args.userA, userB: args.userB, samePersona: args.samePersona, api: args.api, apiB: args.apiB,
        affinityA: aToB?.affinity ?? 0, affinityB: bToA?.affinity ?? 0,
        // 好感度建了檔（plans/affinity.md 13.3）：數字換成分寸、不再要它寫 [[Δ]]
        affinityLinesA: pairAffinityLines(a, b.id, b.name), affinityLinesB: pairAffinityLines(b, a.id, a.name),
        existingDetail: serializeTurns(recent),
        aNote: bToA?.note, bNote: aToB?.note,
        bLearned: aToB?.learned, aLearned: bToA?.learned,
        aSummary: topicText(aToB?.topicBox), bSummary: topicText(bToA?.topicBox),
        aReplyTo: args.asB,
        aReplyOnly: args.aReplyOnly,
        plotDirection: args.plotDirection,
        // 動作描寫照這一對自己的設定（角色私聊頁、查手機、群聊裡私訊過去回的那句都一樣）
        onlineActions: !!pairSettingsFor(a, b).onlineActions,
        // 時間照這一對自己的設定（沒設＝照現實，跟以前一樣）
        clock: pairClockFor(a, b, args.now ?? Date.now()),
        sideNoteA: args.sideNoteA,
        sideNoteB: args.aReplyOnly ? undefined : args.sideNoteB,
        altNoteA: args.altNoteA,
        altNoteB: args.aReplyOnly ? undefined : args.altNoteB,
        endNote: args.endNote,
        brief: args.brief,
    });
    const now = args.now ?? Date.now();
    const fresh = newPairMessages({ pairId, aId: a.id, bId: b.id, aDetail: result.aDetail, existingLines: recent.length, now });
    let seenA = false;
    const savedIds: number[] = [];
    for (const m of fresh) {
        const speaker = m.metadata?.pairSpeakerId;
        if (speaker === a.id) seenA = true;
        // 你冒充 B 說的那幾行：標起來（頁面上看得出來；B 也會記得「自己說過」）
        if (args.asB && !seenA && speaker === b.id) {
            m.metadata = { ...m.metadata, ...(args.asBImpersonated === false ? {} : { impersonated: true }), ...(args.asBMeta || {}) };
        }
        savedIds.push(await DB.saveMessage(m as any));
    }
    const aFull = serializeTurns([...aAll.slice(0, archived), ...parseTranscript(result.aDetail)]);
    return {
        result, aFull, bFull: flipTranscript(aFull), added: fresh.length,
        aReplied: parseTranscript(result.aDetail).slice(-1)[0]?.isMe === true,
        savedIds,
    };
}

/**
 * 你代某個角色說一句（2026-12-02，Liora：想一次發好幾條再讓對方回）：只存進線、不叫 AI，
 * 標成你代說的；兩邊查手機的抄本照線重寫。之後按「讓 TA 回」才跑 runPairRound 的 aReplyOnly。
 */
export async function addImpersonatedPairMessage(args: {
    a: CharacterProfile; b: CharacterProfile; speakerId: string; text: string; updateCharacter: Updater; now?: number;
}): Promise<void> {
    const { a, b } = args;
    const text = args.text.trim();
    if (!text) return;
    const pairId = pairLineId(a.id, b.id);
    await DB.saveMessage(pairMessage(pairId, args.speakerId, text, args.now ?? Date.now(), { impersonated: true }) as any);
    await syncPairPhones({ a, b, msgs: await loadPairMessages(a.id, b.id), updateCharacter: args.updateCharacter });
}

/** 角色私聊頁用：好感、瞭解、紀錄寫回兩邊手機（不落卡片到你的私聊、不播報加刪友）。 */
export function commitPairToPhones(args: {
    a: CharacterProfile; b: CharacterProfile; round: PairRoundResult; updateCharacter: Updater; now?: number;
}): void {
    const { a, b, round, updateCharacter } = args;
    const now = args.now ?? Date.now();
    const side = (owner: CharacterProfile, partner: CharacterProfile, detail: string, delta: number, learnedNew: string) => {
        updateCharacter(owner.id, cur => ({
            phoneState: applyRealConversationToPhoneState(cur.phoneState, {
                partnerName: partner.name, partnerCharId: partner.id, detail, delta, learnedNew,
                partnerNote: contactOf(cur, partner)?.note,
                timestamp: now, recordId: `rec-${now}-${Math.random()}`,
            }).phoneState,
        }));
    };
    // 好感度建了檔的方向：聯絡人的好感跟著好感度走（結算完由 components/affinity/pairSettleRun.ts 寫回），這裡不再加 Δ
    const deltaOf = (owner: CharacterProfile, partner: CharacterProfile, delta: number) => (pairAffinityBuilt(owner, partner.id) ? 0 : delta);
    side(a, b, round.aFull, deltaOf(a, b, round.result.aDelta), round.result.aLearnedNew);
    side(b, a, round.bFull, deltaOf(b, a, round.result.bDelta), round.result.bLearnedNew);
}

/**
 * 角色私聊這條線的腳本（「我:／對方:」一行一行，A 視角）換回一則一則帶時間、說話的人的訊息，
 * 好照時間切場景（plans/memory-palace-detail.md 3.2）。id 是行號＋1（水位線 archivedThru 照行算）。
 * 線上存的訊息跟腳本對不起來（行數不同）時，照腳本排、沒有時間。
 */
export function pairLinesAsMessages(
    lines: Array<{ isMe: boolean; text: string }>,
    stored: Array<Pick<Message, 'content' | 'timestamp' | 'metadata' | 'charId'> & { id?: number }>,
    a: Pick<CharacterProfile, 'id'>, b: Pick<CharacterProfile, 'id'>,
): Message[] {
    const expanded: Array<{ ts: number; speaker: string; text: string; msgId?: number }> = [];
    for (const m of stored) {
        const content = typeof m.content === 'string' ? m.content.trim() : '';
        if (!content) continue;
        const speaker = pairSpeakerOf(m as any) || a.id;
        for (const part of parseTranscript(serializeTurns([{ isMe: speaker === a.id, text: content }]))) {
            expanded.push({ ts: m.timestamp || 0, speaker, text: part.text, ...(typeof m.id === 'number' ? { msgId: m.id } : {}) });
        }
    }
    // 行數、每一行的人和字都對得上才用線上存的時間
    const aligned = expanded.length === lines.length
        && lines.every((line, i) => expanded[i].text === line.text && (expanded[i].speaker === a.id) === line.isMe);
    const pairId = pairLineId(a.id, b.id);
    return lines.map((line, i) => ({
        id: i + 1,
        charId: pairId,
        role: 'assistant',
        type: 'text',
        content: line.text,
        timestamp: aligned ? expanded[i].ts : 0,
        metadata: {
            pairSpeakerId: aligned ? expanded[i].speaker : (line.isMe ? a.id : b.id),
            // 對得上才記那行在角色私聊裡真正的訊息 id（記憶的「看原文」照它捲過去，plans/memory-palace-detail.md 4.2）
            ...(aligned && expanded[i].msgId !== undefined ? { pairMessageId: expanded[i].msgId } : {}),
        },
    } as Message));
}

export const PAIR_ARCHIVE_EVERY = 100;
/**
 * 停了多久，把還沒寫進記憶宮殿的那段寫進去（跟記憶切場景的空檔一樣長：停這麼久，下一句就是新的一場，
 * 之後滿 100 行整理時，寫過的這段照場景分得乾淨、不會跟新的混在同一條記憶裡）
 */
export const PAIR_IDLE_FLUSH_MS = SCENE_GAP_MS;

/** 整理出來的兩邊（話題盒照 topics 才有） */
interface PairExtracted {
    mark: number;
    aTopics: ConvTopic[];
    bTopics: ConvTopic[];
    memories: Record<string, MemoryNode[]>;
    /** 兩邊各自寫的記事（記事牆開著才有，plans/memory-memos.md） */
    memos: Record<string, ParsedMemo[]>;
    /** 兩邊已經記得的約定做到了、沒做成、改時間（第 4 批） */
    memoUpdates: Record<string, MemoStateUpdate[]>;
}

/**
 * 從第 from 行整理到第 to 行（不含）：一次請求寫兩邊各自的記憶（照場景），topics 才順便寫話題盒。
 * fullChunksOnly：一次只拿滿 100 行的（滿 100 整理）；不然剩幾行就拿幾行（停下來寫進宮殿）。
 * palaceThru 之前那幾行的記憶已經寫過（停下來時先寫的），範圍整段落在那之前的記憶不再要。
 */
async function extractPairRange(args: {
    a: CharacterProfile; b: CharacterProfile; asMessages: Message[]; from: number; to: number;
    topics: boolean; fullChunksOnly: boolean; palaceThru: number;
    llm: MiniApiConfig; writeClock?: MemoryWriteClock;
}): Promise<PairExtracted> {
    const { a, b, asMessages, to, topics, llm, writeClock } = args;
    const pairId = pairLineId(a.id, b.id);
    const nameOf = (id: string | undefined) => (id === a.id ? a.name : id === b.id ? b.name : '');
    const { extractPerspectives } = await import('./memoryPalace/perspectiveExtraction');
    const { charAliases, charOneLiner } = await import('./charIdentity');
    const { loadKnownMemosForOwners, memoStoryDate } = await import('./memoryPalace/memoStore');
    // 角色之間的事不分身份卡（跟記憶一樣算主線）
    const knownByOwner = await loadKnownMemosForOwners([{ id: a.id }, { id: b.id }]);
    // 記憶開頭寫「誰不在場」：各自認識的你的身份卡名字（不寫「用戶」）
    const { pairChatPrefix } = await import('./memoryPalace/sourceLabel');
    const profileBase = await Promise.resolve().then(() => DB.getUserProfile()).catch(() => null);
    const owner = (c: CharacterProfile) => ({
        id: c.id, name: c.name, aliases: charAliases(c),
        brief: charOneLiner(c).replace(/\s+/g, ' ').trim().slice(0, 80) || undefined,
    });
    let mark = args.from;
    const aTopics: ConvTopic[] = [];
    const bTopics: ConvTopic[] = [];
    const memories: Record<string, MemoryNode[]> = { [a.id]: [], [b.id]: [] };
    const memos: Record<string, ParsedMemo[]> = { [a.id]: [], [b.id]: [] };
    const memoUpdates: Record<string, MemoStateUpdate[]> = { [a.id]: [], [b.id]: [] };
    while (args.fullChunksOnly ? to - mark >= PAIR_ARCHIVE_EVERY : mark < to) {
        const chunk = asMessages.slice(mark, Math.min(to, mark + PAIR_ARCHIVE_EVERY));
        // 一次請求寫兩邊：各自的記憶（照場景）＋（滿 100 整理才要的）各自的話題盒
        const result = await extractPerspectives({
            messages: chunk,
            owners: [owner(a), owner(b)],
            lineOf: m => `${nameOf(pairSpeakerOf(m)) || a.name}: ${m.content}`,
            setting: { kind: 'pair', label: `${a.name}與${b.name}`, refId: pairId },
            intro: `下面是「${a.name}」和「${b.name}」兩個人私下的聊天，只有他們兩個人。`,
            topics,
            people: [a, b].map(c => ({ id: c.id, name: c.name, aliases: charAliases(c) })),
            llm,
            meta: { appName: '角色私聊', purpose: `私下聊天整理 · ${a.name}／${b.name}`, charId: a.id, charName: a.name },
            ...(writeClock ? { timeOf: writeClock.timeOf } : {}),
            ...(knownByOwner ? { memos: { knownByOwner, dateOf: memoStoryDate } } : {}),
        });
        if (result.failed) break;
        const covered = result.uncoveredFromId === undefined
            ? chunk.length
            : Math.max(0, result.uncoveredFromId - 1 - mark);
        if (covered === 0) break;
        if (topics) {
            const ts = Date.now();
            const mk = () => `tp-${ts}-${Math.random().toString(36).slice(2, 7)}`;
            const topicFor = (c: CharacterProfile) => result.topics[c.id]
                || (result.byOwner[c.id] || []).slice(0, 3).map(n => n.content).join('\n');
            const aText = topicFor(a);
            const bText = topicFor(b);
            if (aText) aTopics.push({ id: mk(), text: aText, createdAt: ts, span: covered });
            if (bText) bTopics.push({ id: mk(), text: bText, createdAt: ts, span: covered });
        }
        for (const [self, partner] of [[a, b], [b, a]] as const) {
            for (const node of result.byOwner[self.id] || []) {
                // 行的 id 是行號＋1：整段都在 palaceThru 之前的，停下來時已經寫過了
                if (alreadyInPalace(node.source, args.palaceThru)) continue;
                node.content = `${pairChatPrefix(partner.name, knownPersonaNames(profileBase, self))}${node.content}`;
                node.source = pairNodeSource(node.source, partner.name, pairId, asMessages);
                if (!node.aboutIds?.includes(partner.id)) node.aboutIds = [...(node.aboutIds || []), partner.id];
                memories[self.id].push(node);
            }
            // 記事跟記憶一樣：沒開記憶宮殿的那位不存
            for (const parsed of self.memoryPalaceEnabled ? result.memosByOwner?.[self.id] || [] : []) {
                const line = parsed.memo.source?.messageId;
                // 停下來時已經寫過那幾行的記事，不再寫一次
                if (args.palaceThru > 0 && typeof line === 'number' && line <= args.palaceThru) continue;
                parsed.memo.source = pairMemoSource(parsed.memo.source, partner.name, pairId, asMessages);
                if (parsed.memo.promise?.settledSource) parsed.memo.promise.settledSource = { ...parsed.memo.source };
                memos[self.id].push(parsed);
            }
            for (const u of self.memoryPalaceEnabled ? result.memoUpdatesByOwner?.[self.id] || [] : []) {
                const line = u.source?.messageId;
                if (args.palaceThru > 0 && typeof line === 'number' && line <= args.palaceThru) continue;
                if (u.source) u.source = pairMemoSource(u.source, partner.name, pairId, asMessages);
                memoUpdates[self.id].push(u);
            }
        }
        mark += covered;
        if (result.uncoveredFromId !== undefined) break;
    }
    return { mark, aTopics, bTopics, memories, memos, memoUpdates };
}

/** 記事的來源：哪一行換成角色私聊裡真正的訊息 id（對不上就不留） */
export function pairMemoSource(
    source: { kind: string; label?: string; refId?: string; messageId?: number } | undefined,
    partnerName: string, pairId: string, asMessages: Message[],
): { kind: 'pair'; label: string; refId: string; messageId?: number } {
    const line = source?.messageId;
    const real = line ? asMessages[line - 1]?.metadata?.pairMessageId : undefined;
    return { kind: 'pair', label: partnerName, refId: pairId, ...(typeof real === 'number' ? { messageId: real } : {}) };
}

/**
 * 兩邊寫好的記事先存進記事牆（在推進整理到哪之前、不等向量）：頁面關掉也不會丟；
 * 向量之後那個角色下一次整理時順便補（memoStore.memosMissingVectors）。存不成只寫 console，記憶照存。
 */
async function savePairMemos(memos: Record<string, ParsedMemo[]>, memoUpdates: Record<string, MemoStateUpdate[]> = {}): Promise<void> {
    const ids = [...new Set([...Object.keys(memos), ...Object.keys(memoUpdates)])]
        .filter(id => (memos[id]?.length || 0) + (memoUpdates[id]?.length || 0) > 0);
    if (ids.length === 0) return;
    try {
        const { saveMemoBatch } = await import('./memoryPalace/memoStore');
        for (const charId of ids) {
            const parsed = memos[charId] || [];
            for (const p of parsed) p.memo.charId = charId;
            await saveMemoBatch({ charId, parsed, ...(memoUpdates[charId]?.length ? { updates: memoUpdates[charId] } : {}) });
        }
    } catch (e) {
        console.warn('[角色私聊] 記事沒存進記事牆', e);
    }
}

/** 一條記憶整段都落在 palaceThru 之前（停下來時已經寫進宮殿）。範圍不明的照留，存前檢查會認重複 */
export const alreadyInPalace = (source: Pick<MemorySource, 'lastMsgId'> | undefined, palaceThru: number): boolean =>
    palaceThru > 0 && typeof source?.lastMsgId === 'number' && source.lastMsgId <= palaceThru;

/** 兩邊聯絡人推一條水位線（找得到那位才寫） */
function pushPairMarks(a: CharacterProfile, b: CharacterProfile, updateCharacter: Updater, patch: { archivedThru?: number; palaceThru?: number; aTopics?: ConvTopic[]; bTopics?: ConvTopic[] }) {
    const push = (owner: CharacterProfile, partner: CharacterProfile, topics: ConvTopic[] | undefined) => updateCharacter(owner.id, cur => ({
        phoneState: {
            ...cur.phoneState, records: cur.phoneState?.records || [],
            contacts: (cur.phoneState?.contacts || []).map(c => (c.linkedCharId === partner.id || normName(c.name) === normName(partner.name))
                ? {
                    ...c,
                    ...(topics ? { topicBox: [...(c.topicBox || []), ...topics] } : {}),
                    ...(patch.archivedThru !== undefined ? { archivedThru: patch.archivedThru } : {}),
                    ...(patch.palaceThru !== undefined ? { palaceThru: Math.max(c.palaceThru ?? 0, patch.palaceThru) } : {}),
                } : c),
        },
    }));
    push(a, b, patch.aTopics);
    push(b, a, patch.bTopics);
}

/** 兩邊聯絡人上的水位線（照登記表裡最新的角色卡讀，剛整理完的照記下的那份） */
const marksOfPair = (a: CharacterProfile, b: CharacterProfile, now = Date.now()) => {
    const fa = getRegisteredCharacter<CharacterProfile>(a.id) || a;
    const fb = getRegisteredCharacter<CharacterProfile>(b.id) || b;
    return pairMarksFor([contactOf(fa, b), contactOf(fb, a)], pairLineId(a.id, b.id), now);
};

/**
 * 聊滿 100 條：A、B 各自第一人稱濃縮成一條話題盒記憶，推進兩邊聯繫人的水位線（原文照留在線上），兩邊的記憶寫進各自的宮殿。
 * 停下來時先寫進宮殿的那段（palaceThru 之前）記憶不再重寫。同一對同時只整理一份。
 * 回傳歸檔到第幾條；沒滿 100 回 0。
 */
export async function archivePairIfNeeded(args: {
    a: CharacterProfile; b: CharacterProfile; aFull: string; api: MiniApiConfig; updateCharacter: Updater;
    /**
     * 開口那位的主動消息 API（resolveCharacterAmsgApi）。整理是一次請求寫兩邊（plans/memory-palace-detail.md 3.2），
     * 用 A 的（沒給＝api）；B 的只在 A 沒給時當備用。拾光、自動日記照舊用 api
     */
    apiA?: MiniApiConfig; apiB?: MiniApiConfig;
    /** 順手補拾光片段（預設補；背景掃線時不補，拾光有自己的時機） */
    fragments?: boolean;
}): Promise<number> {
    const { a, b, aFull, api, updateCharacter } = args;
    // 拾光改版（plans/bond-moments-v2.md）：聊完一輪順手把他們前幾天還沒寫的拾光片段補上（空間開著才寫，今天的等過了再寫）
    if (args.fragments !== false) {
        void import('../components/bond/fragmentRun').then(m => m.autoFragmentsForPair({ a, b, apiConfig: api as any }))
            .catch(e => console.warn('[角色之間] 拾光片段沒寫成', e));
    }
    const lines = parseTranscript(aFull);
    const pairId = pairLineId(a.id, b.id);
    const marks = marksOfPair(a, b);
    const startMark = Math.min(marks.archivedThru, lines.length);
    if (lines.length - startMark < PAIR_ARCHIVE_EVERY) return 0;
    if (!claimPairArchive(pairId)) return 0;
    try {
        const asMessages = pairLinesAsMessages(lines, await loadPairMessages(a.id, b.id).catch(() => []), a, b);
        const llm = args.apiA || args.apiB || api;
        // 這一對自己的時鐘（角色私聊設了時間）：行首、日期、「今天」照他們故事裡的時刻寫（utils/storyTimeMap.ts）；
        // 沒設照 A 那邊的日子（跟日記的「今天」同一邊，A 跟設備同一個時區就是原樣）
        const writeClock = writeClockOf(memoryWallMap(pairClockFor(a, b), resolveCharTimeZone(a)));
        const { mark, aTopics, bTopics, memories, memos, memoUpdates } = await extractPairRange({
            a, b, asMessages, from: startMark, to: lines.length, topics: true, fullChunksOnly: true,
            palaceThru: marks.palaceThru, llm, writeClock,
        });
        if (mark === startMark) return 0;
        await savePairMemos(memos, memoUpdates);
        // 先把兩邊寫好的記憶放進待存記憶，再推進「整理到哪」：存到一半頁面關掉、或沒存成，背景會補，不會丟（plans/memory-palace-detail.md 5.6）
        const held = await holdPairMemories(a, b, memories, llm, writeClock);
        pushPairMarks(a, b, updateCharacter, { archivedThru: mark, aTopics, bTopics });
        notePairMarks(pairId, { archivedThru: mark });
        trackEvent('角色私聊整理记忆', { 时机: '满一百' });
        // 羈絆第 6 批：這段關係沒關掉自動日記、兩人都在戲上時，各留一篇日記（來源記這段的話題盒）
        if (isOnStage(a) && isOnStage(b) && (aTopics.length || bTopics.length)) {
            // 日記上的「今天」照角色私聊的時鐘（設了過去的時間就寫那天），沒設照現實
            const pairClock = pairClockFor(a, b);
            // 設了時間照那把鐘的時區讀（時鐘照存設定那位的時區算，見 dateStoryTime.ts 的 clockWall）；沒設照 A 那邊的今天
            const date = pairClock
                ? getLocalDateKey(new Date(clockWall(pairClock)(pairClock.now)))
                : getLocalDateKey(nowInTimeZone(resolveCharTimeZone(a), new Date()));
            void import('../components/bond/pairRun').then(m => m.autoPairDiaries({
                a, b, aTopicIds: aTopics.map(t => t.id), bTopicIds: bTopics.map(t => t.id), date, apiConfig: api as any,
            })).catch(e => console.warn('[角色私聊] 自動日記沒寫成', e));
        }
        // 兩邊各自的記憶送進各自的記憶宮殿（開了記憶宮殿、設了 Embedding 的才送），存前檢查兩人併一次
        void storePairMemories(held, memories, writeClock);
        return mark;
    } finally {
        releasePairArchive(pairId);
    }
}

/** 這一對裡有誰開了記憶宮殿、設了 Embedding（都沒有就不用叫模型寫） */
async function palaceReadyOf(a: CharacterProfile, b: CharacterProfile, api: MiniApiConfig): Promise<boolean> {
    const { resolveDatePalaceConfig } = await import('./dateSummaryPalace');
    const palace = readPalaceConfig();
    return [a, b].some(c => !!resolveDatePalaceConfig(c, palace, api));
}

/**
 * 停了 PAIR_IDLE_FLUSH_MS、還沒寫進記憶宮殿的那段（還沒滿 100 行，或私訊來回落下來的幾行）：
 * 一次請求寫兩邊的記憶進各自的宮殿，只推 palaceThru，不寫話題盒、不推 archivedThru——他們下次聊照樣看得到原文。
 * 兩邊都沒開宮殿就不送請求。回傳寫到第幾行；沒做回 0。
 */
export async function flushPairTail(args: {
    a: CharacterProfile; b: CharacterProfile; api: MiniApiConfig; updateCharacter: Updater;
    apiA?: MiniApiConfig; apiB?: MiniApiConfig; now?: number;
    /** 已經讀好的線上訊息（沒給自己讀） */
    msgs?: Message[];
}): Promise<number> {
    const { a, b, api, updateCharacter } = args;
    const now = args.now ?? Date.now();
    const pairId = pairLineId(a.id, b.id);
    const msgs = args.msgs ?? await loadPairMessages(a.id, b.id).catch(() => [] as Message[]);
    const lastAt = msgs.reduce((m, x) => Math.max(m, x.timestamp || 0), 0);
    if (!lastAt || now - lastAt < PAIR_IDLE_FLUSH_MS) return 0;
    const lines = parseTranscript(pairTranscript(msgs, a.id));
    const marks = marksOfPair(a, b, now);
    const from = Math.min(marks.palaceThru, lines.length);
    // 滿 100 的那段交給 archivePairIfNeeded（要寫話題盒）
    if (from >= lines.length || lines.length - marks.archivedThru >= PAIR_ARCHIVE_EVERY) return 0;
    const llm = args.apiA || args.apiB || api;
    if (!(await palaceReadyOf(a, b, llm))) return 0;
    if (!claimPairArchive(pairId)) return 0;
    try {
        const asMessages = pairLinesAsMessages(lines, msgs, a, b);
        const writeClock = writeClockOf(memoryWallMap(pairClockFor(a, b, now), resolveCharTimeZone(a, new Date(now))));
        const { mark, memories, memos, memoUpdates } = await extractPairRange({
            a, b, asMessages, from, to: lines.length, topics: false, fullChunksOnly: false,
            palaceThru: marks.palaceThru, llm, writeClock,
        });
        if (mark === from) return 0;
        await savePairMemos(memos, memoUpdates);
        const held = await holdPairMemories(a, b, memories, llm, writeClock);
        pushPairMarks(a, b, updateCharacter, { palaceThru: mark });
        notePairMarks(pairId, { palaceThru: mark }, now);
        trackEvent('角色私聊整理记忆', { 时机: '停下来' });
        void storePairMemories(held, memories, writeClock);
        return mark;
    } finally {
        releasePairArchive(pairId);
    }
}

/**
 * 照線上現在的樣子看這一對要不要整理（私訊來回落地之後、背景掃線用）：
 * 滿 100 行照舊寫話題盒＋記憶；idle 時再把停了一陣子、還沒寫進宮殿的寫進去。腳本照線上全文自己組。
 * 回傳線上一共幾行（背景掃線拿來判斷是不是都寫完了）。
 */
export async function settlePairLine(args: {
    a: CharacterProfile; b: CharacterProfile; api: MiniApiConfig; updateCharacter: Updater;
    apiA?: MiniApiConfig; apiB?: MiniApiConfig;
    /** 也看停下來的那段（背景掃線） */
    idle?: boolean;
    fragments?: boolean;
    now?: number;
}): Promise<number> {
    const { a, b } = args;
    const msgs = await loadPairMessages(a.id, b.id).catch(() => [] as Message[]);
    if (!msgs.length) return 0;
    const aFull = pairTranscript(msgs, a.id);
    await archivePairIfNeeded({ a, b, aFull, api: args.api, apiA: args.apiA, apiB: args.apiB, updateCharacter: args.updateCharacter, fragments: args.fragments });
    if (args.idle) {
        await flushPairTail({ a, b, api: args.api, apiA: args.apiA, apiB: args.apiB, updateCharacter: args.updateCharacter, msgs, now: args.now });
    }
    return parseTranscript(aFull).length;
}

/** 背景掃線看過的那幾條：最後一則沒變之前，都寫完的不再看、沒寫成的過一陣子再試 */
const idleChecked = new Map<string, { lastAt: number; retryAt: number }>();
/** 沒寫成（沒開宮殿、請求沒成、正在整理）的那條，隔多久再試 */
export const PAIR_IDLE_RETRY_MS = 30 * 60_000;

/**
 * 背景每幾分鐘掃一次所有角色私聊線（OSContext）：最後一則停了 PAIR_IDLE_FLUSH_MS 的，
 * 把還沒整理、還沒寫進宮殿的補上。兩位都在戲上才跑；一次最多看 maxLines 條。說話用開口那位（A）的主動消息 API。
 * 回傳這次看了幾條。
 */
export async function settleIdlePairLines(args: {
    characters: CharacterProfile[];
    apiConfig: MiniApiConfig;
    updateCharacter: Updater;
    resolveApi: (c: CharacterProfile) => MiniApiConfig;
    now?: number;
    maxLines?: number;
}): Promise<number> {
    const now = args.now ?? Date.now();
    const byId = new Map(args.characters.map(c => [c.id, c]));
    let tried = 0;
    for (const pairId of await DB.getPairLineIds()) {
        if (tried >= (args.maxLines ?? 3)) break;
        const ids = parsePairLineId(pairId);
        const a = ids ? byId.get(ids[0]) : undefined;
        const b = ids ? byId.get(ids[1]) : undefined;
        if (!a || !b || !isOnStage(a) || !isOnStage(b)) continue;
        const [last] = await DB.getRecentMessagesByCharId(pairId, 1, true);
        const lastAt = last?.timestamp || 0;
        if (!lastAt || now - lastAt < PAIR_IDLE_FLUSH_MS) continue;
        const seen = idleChecked.get(pairId);
        if (seen && seen.lastAt === lastAt && now < seen.retryAt) continue;
        // 兩位都沒開宮殿的線不佔名額（滿 100 行的話題盒照舊在聊完一輪、私訊落下來時整理）
        if (!(await palaceReadyOf(a, b, args.resolveApi(a)))) {
            idleChecked.set(pairId, { lastAt, retryAt: now + PAIR_IDLE_RETRY_MS });
            continue;
        }
        tried += 1;
        const before = marksOfPair(a, b, now);
        const total = await settlePairLine({
            a, b, api: args.apiConfig, apiA: args.resolveApi(a), apiB: args.resolveApi(b),
            updateCharacter: args.updateCharacter, idle: true, fragments: false, now,
        });
        const after = marksOfPair(a, b, now);
        if (after.palaceThru >= total) idleChecked.set(pairId, { lastAt, retryAt: Number.POSITIVE_INFINITY });
        else if (after.palaceThru === before.palaceThru) idleChecked.set(pairId, { lastAt, retryAt: now + PAIR_IDLE_RETRY_MS });
        else idleChecked.delete(pairId);
    }
    return tried;
}

/**
 * 角色私聊記憶的來源：原文範圍從「第幾行」換成角色私聊裡真正的訊息 id（行跟訊息對得上時），
 * 對不上就不留範圍（不然「看原文」會捲到不相干的地方）。
 */
export function pairNodeSource(source: MemorySource | undefined, partnerName: string, pairId: string, asMessages: Message[]): MemorySource {
    const out: MemorySource = { ...(source || { kind: 'pair' }), kind: 'pair', label: partnerName, refId: pairId };
    const realId = (line: number | undefined) => {
        const id = line ? asMessages[line - 1]?.metadata?.pairMessageId : undefined;
        return typeof id === 'number' ? id : undefined;
    };
    const first = realId(out.firstMsgId);
    const last = realId(out.lastMsgId);
    if (first !== undefined && last !== undefined) { out.firstMsgId = first; out.lastMsgId = last; }
    else { delete out.firstMsgId; delete out.lastMsgId; }
    return out;
}

/** 全局記憶宮殿設定（跟 OSContext 的 memoryPalaceConfig 同一份 localStorage） */
function readPalaceConfig(): { embedding?: any; lightLLM?: any } {
    try {
        const cfg = JSON.parse(localStorage.getItem('os_memory_palace_config') || '{}');
        return { embedding: cfg?.embedding, lightLLM: cfg?.lightLLM };
    } catch { return {}; }
}

/** 角色私聊要存的那幾份：誰、用哪組設定、排在待存記憶的哪一筆 */
interface PairHeld {
    llm: import('./memoryPalace/pipeline').LightLLMConfig;
    batches: Array<{ c: CharacterProfile; config: import('./dateSummaryPalace').DatePalaceConfig; pendingId: string | null }>;
}

/**
 * 角色私聊整理出來的兩邊記憶先放進待存記憶（先寫後存，plans/memory-palace-detail.md 5.6）：
 * 開了記憶宮殿、設了 Embedding 的才放；日期照這一對的時鐘先定好。
 */
async function holdPairMemories(a: CharacterProfile, b: CharacterProfile, memories: Record<string, MemoryNode[]>, api: MiniApiConfig, clock?: MemoryWriteClock): Promise<PairHeld | null> {
    try {
        const [{ resolveDatePalaceConfig }, { queuePendingNodes }] = await Promise.all([
            import('./dateSummaryPalace'), import('./memoryPalace/pendingWrites'),
        ]);
        const palace = readPalaceConfig();
        const ready = [a, b].flatMap(c => {
            const config = (memories[c.id]?.length && resolveDatePalaceConfig(c, palace, api)) || null;
            return config ? [{ c, config }] : [];
        });
        if (ready.length === 0) return null;
        const batches: PairHeld['batches'] = [];
        for (const { c, config } of ready) {
            const partner = c.id === a.id ? b : a;
            const pendingId = await queuePendingNodes({
                charId: c.id, charName: c.name, origin: 'pair', label: `和「${partner.name}」私下聊的`,
                nodes: memories[c.id], ...(clock ? { clock } : {}), bindEventBoxes: true,
            });
            batches.push({ c, config, pendingId });
        }
        return { llm: ready[0].config.llm, batches };
    } catch (e) {
        console.warn('[角色私聊] 記憶沒放進待存記憶（照樣接著存）', e);
        return null;
    }
}

/** 角色私聊整理出來的兩邊記憶存進各自的宮殿；存好拿掉待存那筆，沒存成留著讓背景補 */
async function storePairMemories(held: PairHeld | null, memories: Record<string, MemoryNode[]>, clock?: MemoryWriteClock): Promise<void> {
    if (!held || held.batches.length === 0) return;
    const pending = await import('./memoryPalace/pendingWrites');
    try {
        const { storeMemoriesForOwners } = await import('./memoryPalace/pipeline');
        const outcomes = await storeMemoriesForOwners(
            held.batches.map(({ c, config }) => ({ charId: c.id, charName: c.name, memories: memories[c.id], embeddingConfig: config.embedding })),
            held.llm,
            { bindEventBoxes: true, ...(clock ? { clock } : {}) },
        );
        for (const { c, pendingId } of held.batches) {
            const outcome = outcomes[c.id];
            if (outcome && !outcome.error) await pending.releasePending(pendingId);
            else {
                console.warn(`[角色私聊] ${c.name} 的記憶沒存進記憶宮殿，留在待存記憶等背景再存：${outcome?.error || '沒存成'}`);
                await pending.failPending(pendingId, outcome?.error || '沒存成');
            }
        }
    } catch (e) {
        console.warn('[角色私聊] 記憶沒送進記憶宮殿，留在待存記憶等背景再存', e);
        for (const { pendingId } of held.batches) await pending.failPending(pendingId, e);
    }
}

/**
 * 角色之間的記憶送進 owner 的記憶宮殿（開了記憶宮殿、設了 Embedding 的才送）。私下聊天整理、故事回寫（羈絆第 6 批）共用。
 * 回傳寫進去的節點 id（撤回時照它刪）；沒開回空陣列。
 * 給了 queue：每條先放進待存記憶再送（plans/memory-palace-detail.md 5.6），宮殿正忙、沒送成、送到一半頁面關掉都留著，
 * 背景之後自動再送、存好照 queue.then 把 id 記回去（這一輪回傳的 id 裡就不會有它）。
 */
export async function sendPairMemoriesToPalace(
    owner: CharacterProfile, partner: CharacterProfile, items: Array<{ content: string; happenedAt: number }>, api: MiniApiConfig, baseTag: string,
    /** 這幾條從哪來（他們的故事回寫：kind 'pair'、label 章名） */
    source?: MemorySource,
    queue?: { label: string; key: string; then?: import('./memoryPalace/pendingWrites').PendingThen },
    /**
     * 這幾條的故事時鐘（2026-12-31，時間收尾）：總結裡的「今天、今晚」定成故事裡的那天。
     * 不給照這一對的時鐘（pairClockFor，照 owner 那邊的牆上時間）；兩人都照現實、跟設備同一個時區就是現實，一字不差
     */
    clock?: MemoryWriteClock | null,
): Promise<string[]> {
    if (!items.length || !owner.memoryPalaceEnabled) return [];
    const writeClock = clock === undefined
        ? writeClockOf(memoryWallMap(pairClockFor(owner, partner), resolveCharTimeZone(owner)))
        : clock || undefined;
    const ids: string[] = [];
    try {
        const [{ resolveDatePalaceConfig }, { importDateStorySummary, newDateSummaryNodeId }, pending] = await Promise.all([
            import('./dateSummaryPalace'), import('./memoryPalace/pipeline'), import('./memoryPalace/pendingWrites'),
        ]);
        const config = resolveDatePalaceConfig(owner, readPalaceConfig(), api);
        if (!config) return [];
        for (const [index, it] of items.entries()) {
            const input = {
                charId: owner.id, content: it.content, happenedAt: it.happenedAt, baseTags: [baseTag], tags: [partner.name],
                ...(source ? { source } : {}), aboutIds: [partner.id], charName: owner.name, nodeId: newDateSummaryNodeId(),
            };
            const held = queue
                ? await pending.queuePendingSummary({
                    origin: 'story', label: queue.label, key: `${queue.key}:${owner.id}:${index}`, summary: input, hold: true,
                    ...(writeClock ? { clock: writeClock } : {}),
                    ...(queue.then ? { then: queue.then } : {}),
                })
                : null;
            let r: Awaited<ReturnType<typeof importDateStorySummary>>;
            try {
                r = await importDateStorySummary(writeClock ? { ...input, clock: writeClock } : input, config.embedding, config.llm);
            } catch (e) {
                console.warn(`[${baseTag}] ${owner.name} 的記憶沒送進記憶宮殿`, e);
                await pending.failPending(held?.id, e);
                continue;
            }
            if (r.nodeId) {
                ids.push(r.nodeId);
                await pending.releasePending(held?.id);
            } else if (r.error === 'lock') {
                console.warn(`[${baseTag}] 記憶宮殿正在整理別的，${owner.name} 的記憶${held ? '排進待存記憶，等一下自動再送' : '沒送進去'}`);
                await pending.busyPending(held?.id);
            } else if (r.error) {
                console.warn(`[${baseTag}] ${owner.name} 的記憶沒送進記憶宮殿${held ? '，留在待存記憶等背景再送' : ''}：${r.error}`);
                await pending.failPending(held?.id, r.error);
            } else {
                // 判成宮殿裡已經記過（或內文空的）：是判斷，不是沒存成
                await pending.releasePending(held?.id);
            }
        }
    } catch (e) {
        console.warn(`[${baseTag}] ${owner.name} 的記憶沒送進記憶宮殿`, e);
    }
    return ids;
}
