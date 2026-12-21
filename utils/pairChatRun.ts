/**
 * 角色私聊「讓他們聊一輪」／「以某某身份說一句」（關係線第 6 批 6c）：讀寫角色私聊線的那一半。
 * 引擎照用查手機的雙 LLM（runRealConversation）：A 用 A 自己的檔案說，B 用 B 自己的回。
 * 訊息逐則寫進線（utils/pairLine.ts），查手機的紀錄、好感、瞭解、話題盒照舊記在兩邊的聯繫人上。
 */
import type { CharacterProfile, ConvTopic, Message, PhoneContact, UserProfile } from '../types';
import type { MemoryNode, MemorySource } from './memoryPalace/types';
import { DB } from './db';
import {
    applyRealConversationToPhoneState, flipTranscript, normName, parseTranscript, runRealConversation,
    serializeTurns, topicText, type MiniApiConfig, type RealConversationResult,
} from './relationshipChat';
import { newPairMessages, pairLineId, pairMessage, pairSpeakerOf, pairTranscript } from './pairLine';
import { syncPairPhones } from './pairLineEdit';
import { pairClockFor, pairSettingsFor } from './pairSettings';
import { writeClockOf, type MemoryWriteClock } from './storyTimeMap';
import { isOnStage } from './castRole';
import { getLocalDateKey } from './localDate';
import { pairAffinityBuilt, pairAffinityLines } from './affinity/promptBlock';
import { nowInTimeZone, resolveCharTimeZone } from './timezone';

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

export const PAIR_ARCHIVE_EVERY = 100;

/**
 * 聊滿 100 條：A、B 各自第一人稱濃縮成一條話題盒記憶，推進兩邊聯繫人的水位線（原文照留在線上）。
 * 回傳歸檔到第幾條；沒滿 100 回 0。
 */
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

export async function archivePairIfNeeded(args: {
    a: CharacterProfile; b: CharacterProfile; aFull: string; api: MiniApiConfig; updateCharacter: Updater;
    /**
     * 開口那位的主動消息 API（resolveCharacterAmsgApi）。整理是一次請求寫兩邊（plans/memory-palace-detail.md 3.2），
     * 用 A 的（沒給＝api）；B 的只在 A 沒給時當備用。拾光、自動日記照舊用 api
     */
    apiA?: MiniApiConfig; apiB?: MiniApiConfig;
}): Promise<number> {
    const { a, b, aFull, api, updateCharacter } = args;
    // 拾光改版（plans/bond-moments-v2.md）：聊完一輪順手把他們前幾天還沒寫的拾光片段補上（空間開著才寫，今天的等過了再寫）
    void import('../components/bond/fragmentRun').then(m => m.autoFragmentsForPair({ a, b, apiConfig: api as any }))
        .catch(e => console.warn('[角色之間] 拾光片段沒寫成', e));
    const lines = parseTranscript(aFull);
    const startMark = contactOf(a, b)?.archivedThru ?? 0;
    if (lines.length - startMark < PAIR_ARCHIVE_EVERY) return 0;

    const pairId = pairLineId(a.id, b.id);
    const asMessages = pairLinesAsMessages(lines, await loadPairMessages(a.id, b.id).catch(() => []), a, b);
    const llm = args.apiA || args.apiB || api;
    const nameOf = (id: string | undefined) => (id === a.id ? a.name : id === b.id ? b.name : '');
    const { extractPerspectives } = await import('./memoryPalace/perspectiveExtraction');
    const { charAliases, charOneLiner } = await import('./charIdentity');
    const owner = (c: CharacterProfile) => ({
        id: c.id, name: c.name, aliases: charAliases(c),
        brief: charOneLiner(c).replace(/\s+/g, ' ').trim().slice(0, 80) || undefined,
    });

    // 這一對自己的時鐘（角色私聊設了時間）：行首、日期、「今天」照他們故事裡的時刻寫（utils/storyTimeMap.ts）
    const writeClock = writeClockOf(pairClockFor(a, b)?.map);
    let mark = startMark;
    const aTopics: ConvTopic[] = [];
    const bTopics: ConvTopic[] = [];
    const memories: Record<string, MemoryNode[]> = { [a.id]: [], [b.id]: [] };
    while (lines.length - mark >= PAIR_ARCHIVE_EVERY) {
        const chunk = asMessages.slice(mark, mark + PAIR_ARCHIVE_EVERY);
        // 一次請求寫兩邊：各自的記憶（照場景）＋各自的話題盒
        const result = await extractPerspectives({
            messages: chunk,
            owners: [owner(a), owner(b)],
            lineOf: m => `${nameOf(pairSpeakerOf(m)) || a.name}: ${m.content}`,
            setting: { kind: 'pair', label: `${a.name}與${b.name}`, refId: pairId },
            intro: `下面是「${a.name}」和「${b.name}」兩個人私下的聊天，用戶不在場。`,
            topics: true,
            people: [a, b].map(c => ({ id: c.id, name: c.name, aliases: charAliases(c) })),
            llm,
            meta: { appName: '角色私聊', purpose: `私下聊天整理 · ${a.name}／${b.name}`, charId: a.id, charName: a.name },
            ...(writeClock ? { timeOf: writeClock.timeOf } : {}),
        });
        if (result.failed) break;
        const covered = result.uncoveredFromId === undefined
            ? chunk.length
            : Math.max(0, result.uncoveredFromId - 1 - mark);
        if (covered === 0) break;
        const ts = Date.now();
        const mk = () => `tp-${ts}-${Math.random().toString(36).slice(2, 7)}`;
        const topicFor = (c: CharacterProfile) => result.topics[c.id]
            || (result.byOwner[c.id] || []).slice(0, 3).map(n => n.content).join('\n');
        const aText = topicFor(a);
        const bText = topicFor(b);
        if (aText) aTopics.push({ id: mk(), text: aText, createdAt: ts, span: covered });
        if (bText) bTopics.push({ id: mk(), text: bText, createdAt: ts, span: covered });
        for (const [self, partner] of [[a, b], [b, a]] as const) {
            for (const node of result.byOwner[self.id] || []) {
                node.content = `〔這是你跟「${partner.name}」私下聊的，用戶不在場〕${node.content}`;
                node.source = pairNodeSource(node.source, partner.name, pairId, asMessages);
                if (!node.aboutIds?.includes(partner.id)) node.aboutIds = [...(node.aboutIds || []), partner.id];
                memories[self.id].push(node);
            }
        }
        mark += covered;
        if (result.uncoveredFromId !== undefined) break;
    }
    if (mark === startMark) return 0;
    // 先把兩邊寫好的記憶放進待存記憶，再推進「整理到哪」：存到一半頁面關掉、或沒存成，背景會補，不會丟（plans/memory-palace-detail.md 5.6）
    const held = await holdPairMemories(a, b, memories, llm, writeClock);
    const push = (owner: CharacterProfile, partner: CharacterProfile, topics: ConvTopic[]) => updateCharacter(owner.id, cur => ({
        phoneState: {
            ...cur.phoneState, records: cur.phoneState?.records || [],
            contacts: (cur.phoneState?.contacts || []).map(c => (c.linkedCharId === partner.id || normName(c.name) === normName(partner.name))
                ? { ...c, topicBox: [...(c.topicBox || []), ...topics], archivedThru: mark } : c),
        },
    }));
    push(a, b, aTopics);
    push(b, a, bTopics);
    // 羈絆第 6 批：這段關係沒關掉自動日記、兩人都在戲上時，各留一篇日記（來源記這段的話題盒）
    if (isOnStage(a) && isOnStage(b) && (aTopics.length || bTopics.length)) {
        // 日記上的「今天」照角色私聊的時鐘（設了過去的時間就寫那天），沒設照現實
        const pairClock = pairClockFor(a, b);
        const date = getLocalDateKey(nowInTimeZone(resolveCharTimeZone(a), new Date(pairClock ? pairClock.now : Date.now())));
        void import('../components/bond/pairRun').then(m => m.autoPairDiaries({
            a, b, aTopicIds: aTopics.map(t => t.id), bTopicIds: bTopics.map(t => t.id), date, apiConfig: api as any,
        })).catch(e => console.warn('[角色私聊] 自動日記沒寫成', e));
    }
    // 兩邊各自的記憶送進各自的記憶宮殿（開了記憶宮殿、設了 Embedding 的才送），存前檢查兩人併一次
    void storePairMemories(held, memories, writeClock);
    return mark;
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
): Promise<string[]> {
    if (!items.length || !owner.memoryPalaceEnabled) return [];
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
                    ...(queue.then ? { then: queue.then } : {}),
                })
                : null;
            let r: Awaited<ReturnType<typeof importDateStorySummary>>;
            try {
                r = await importDateStorySummary(input, config.embedding, config.llm);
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
