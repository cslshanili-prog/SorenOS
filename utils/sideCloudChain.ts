/**
 * 私下找人在雲端的那一串（plans/side-messages-lively.md 第 3 批）：想一想 → 私下找你／私訊別的角色（一段來回）
 * → 被私訊的那位回完接著想 → …（一串最多 2 手，一小時總量照任務帶的 left）。零依賴、不碰網路：叫模型由呼叫端注入（worker 用到點現讀的憑據 fetch）。
 *
 * 每一步照本機那幾條路的寫法來（提示詞、解析、回合數、10 分鐘間隔、碰過的人不再找），
 * 只是本機是「送出去 → 存庫 → 下一次 tick 再想」，這裡是一口氣跑完、把發生的事照順序記成 events 送回本機落地。
 * 第一次想（跟你私聊那段）由上游照任務的憑據叫，這裡從它回的原文接著跑。
 */
import { looseJsonObject } from './newFriendsCloudJob';
import { sideRoll } from './sideRate';
import { buildPairSpeakerPrompt, cleanTurnLeaks, labeledTurns, parsePairReply, PAIR_BRIEF_MAX_LINES } from './pairSpeakerCore';
import { stripLeakedReasoning } from './reasoningLeak';
import {
    buildSideThinkPrompt, chainCanContinue, interpretSideThink, nextChain, resolvePrivateInList, sideLogGist, sideNowTextFor,
    SIDE_HOURLY_MAX, SIDE_LOG_DAYS, SIDE_THINK_HISTORY,
    type SideChain, type SideLogEntry, type SideTargets, type SideThinkResult, type SideWhy,
} from './sideThinkCore';
import {
    fillSideCore, sideTimeNow, SIDE_CLOUD_BUDGET_MS, SIDE_CLOUD_DM_GAP_MS, SIDE_CLOUD_DM_MAX_ROUNDS, SIDE_CLOUD_MAX_CALLS,
    SIDE_SPEAK_TEMPERATURE, SIDE_THINK_MAX_TOKENS, SIDE_THINK_TEMPERATURE,
    type SideCard, type SideCloudEvent, type SideCloudRound, type SideCloudScene, type SideThinkJob, type SideTimeSpec, type SideTurn,
} from './sideCloudJob';

export interface SideLlmCall {
    credId: string;
    messages: Array<{ role: 'system' | 'user'; content: string }>;
    temperature: number;
    maxTokens?: number;
    /** 給日誌看的：想一想還是私訊回一句 */
    purpose: 'think' | 'speak';
    charId: string;
}
export type SideLlm = (call: SideLlmCall) => Promise<string>;

export interface SideChainOutcome {
    events: SideCloudEvent[];
    /** 第一次想就沒看懂 */
    unreadable: boolean;
    /** 預算或次數用完，後面還有沒跑的 */
    truncated: boolean;
    calls: number;
}

const DAY = 86_400_000;
const unblocked = (key: string | null, blocked: string[] | undefined): string | null => (key && !(blocked || []).includes(key) ? key : null);
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * 「現在是…」那句（2026-12-24）：照時間那段同一份設定說——有時鐘就是故事裡的時刻（跟現實差多少、或停在哪一刻），
 * 也照時間感知三檔（不知道＝time 是 null，不寫）。跟本機 prepareSideThink 的 sideNowTextFor 同一份寫法。
 */
export const sideCloudNowText = (time: SideTimeSpec | null, realNow: number): string | undefined =>
    time ? sideNowTextFor(time, sideTimeNow(time, realNow)) : undefined;

/** 被私訊完想一想：時間那段照那一對的時鐘（名片上那一對的 time 帶著差多少／停在哪），等級與時區照這位自己的 */
export function edgeThinkTime(base: SideTimeSpec | null, edge: SideTimeSpec | null | undefined): SideTimeSpec | null {
    if (!base) return null;
    if (!edge || (edge.frozenAt === undefined && edge.offsetMs === undefined)) return base;
    return {
        ...base,
        ...(edge.clockNote ? { clockNote: edge.clockNote } : {}),
        ...(edge.frozenAt !== undefined ? { frozenAt: edge.frozenAt } : { offsetMs: edge.offsetMs }),
    };
}

/** 第一次想（跟你私聊那段）要送的兩段 */
export function sideThinkMessages(job: SideThinkJob, nowMs: number): Array<{ role: 'system' | 'user'; content: string }> {
    return [
        { role: 'system', content: fillSideCore(job.system, { time: job.time }, nowMs) },
        { role: 'user', content: buildSideThinkPrompt({ ...job.prompt, nowText: sideCloudNowText(job.time, nowMs) }) },
    ];
}

export async function runSideCloudChain(args: {
    job: SideThinkJob;
    cards: Record<string, SideCard>;
    llm: SideLlm;
    /** 第一次想回的原文 */
    firstRaw: string;
    now: () => number;
    /** 這一次到點從什麼時候開始（預算從這裡算） */
    startedAt: number;
    newId: () => string;
    budgetMs?: number;
    maxCalls?: number;
    /** 被私訊完要不要接著想的擲骰（名片的 thinkRate；測試用，預設 Math.random） */
    rand?: () => number;
}): Promise<SideChainOutcome> {
    const { job, cards, llm, now } = args;
    const budgetMs = args.budgetMs ?? SIDE_CLOUD_BUDGET_MS;
    const maxCalls = args.maxCalls ?? SIDE_CLOUD_MAX_CALLS;
    const events: SideCloudEvent[] = [];
    const dmLast: Record<string, number> = { ...job.dmLast };
    /** 這一串新說的話（每一對各自一份） */
    const pairNew: Record<string, Array<{ speakerId: string; text: string }>> = {};
    const logExtra: SideLogEntry[] = [];
    let calls = 1;
    let truncated = false;
    /** 這一小時還能找幾次（本機交任務時算好的；私下找你、私訊各算一次） */
    const left = job.left ?? SIDE_HOURLY_MAX;
    let acts = 0;

    const nameOf = (id: string) => cards[id]?.name || job.names[id] || '某人';
    const canCall = (): boolean => {
        if (calls < maxCalls && now() - args.startedAt < budgetMs) return true;
        truncated = true;
        return false;
    };
    const call = (c: SideLlmCall) => { calls += 1; return llm(c); };
    const note = (entry: Omit<SideLogEntry, 'gist'> & { gist: string }) => logExtra.push({ ...entry, gist: sideLogGist(entry.gist) });

    /** 名片主人看這一對的對話：卡上帶的＋這一串新說的 */
    const turnsOf = (speakerId: string, base: SideTurn[], pairId: string): SideTurn[] =>
        [...base, ...(pairNew[pairId] || []).map(l => ({ isMe: l.speakerId === speakerId, text: l.text }))];

    /** 一方說一段（本機 runPairRound 的 A）：回傳有沒有回、有沒有說完 */
    const speak = async (speakerId: string, otherId: string, round: SideCloudRound[], replyTo?: string): Promise<{ replied: boolean; ended: boolean; lines: number }> => {
        const card = cards[speakerId];
        const edge = card?.edges[otherId];
        if (!card || !edge || !canCall()) return { replied: false, ended: true, lines: 0 };
        const turns: Array<{ speaker: 'A' | 'B'; text: string }> = cleanTurnLeaks(turnsOf(speakerId, edge.tail, edge.pairId))
            .map(t => ({ speaker: t.isMe ? 'A' : 'B', text: t.text }));
        const reply = replyTo?.trim() || '';
        if (reply) turns.push({ speaker: 'B', text: reply });
        const at = now();
        const ctx = `${fillSideCore(card.speakerCore, { time: edge.time, palace: edge.palace, plates: edge.plates }, at)}${edge.bond}`;
        const prompt = buildPairSpeakerPrompt({
            ctx, recent: card.recent, selfName: card.name, otherName: edge.otherName, userName: card.userName, crossNote: edge.crossNote,
            otherNote: edge.note, otherLearned: edge.learned, selfSummary: edge.summary, affinity: edge.affinity, affinityLines: edge.affinityLines,
            labeled: labeledTurns(turns, card.name, edge.otherName), replyMode: !!reply || turns.length > 0,
            actionsNote: edge.actionsNote, endNote: true, brief: true,
        });
        let raw = '';
        try {
            raw = stripLeakedReasoning(await call({ credId: card.credId || job.mainCredId, messages: [{ role: 'user', content: prompt }], temperature: SIDE_SPEAK_TEMPERATURE, purpose: 'speak', charId: speakerId })).content;
        } catch {
            return { replied: false, ended: true, lines: 0 };
        }
        const parsed = parsePairReply(raw, card.name, undefined, { plain: !edge.actionsNote, maxLines: PAIR_BRIEF_MAX_LINES });
        const lines = parsed.text.split('\n').map(l => l.trim()).filter(Boolean);
        if (lines.length || parsed.delta || parsed.learned) {
            round.push({ speakerId, lines, delta: parsed.delta, learned: parsed.learned, at: now() });
        }
        for (const text of lines) (pairNew[edge.pairId] ||= []).push({ speakerId, text });
        return { replied: lines.length > 0, ended: parsed.ended, lines: lines.length };
    };

    /** 被私訊那位回完要接著想的（等這一輪想的事都做完再想，跟本機先送完、下一次 tick 再想同一個順序） */
    const followUps: Array<{ charId: string; otherId: string; pairId: string; chain: SideChain }> = [];

    /** 私訊一段來回（本機 deliverSideDm） */
    const runDm = async (fromId: string, toId: string, content: string, meta: { scene: SideCloudScene; why?: SideWhy; thought?: string; chain: SideChain }) => {
        const pairId = cards[fromId]?.edges[toId]?.pairId || cards[toId]?.edges[fromId]?.pairId;
        if (!pairId) return;
        const at = now();
        const last = dmLast[pairId];
        if (last && at - last < SIDE_CLOUD_DM_GAP_MS) return;
        dmLast[pairId] = at;
        acts += 1;
        note({ from: fromId, kind: 'dm', toName: nameOf(toId), gist: content, at, timing: 'after' });
        const rounds: SideCloudRound[] = [];
        events.push({
            type: 'dm', scene: meta.scene, fromId, toId, pairId, content,
            ...(meta.why ? { why: meta.why } : {}), ...(meta.thought ? { thought: meta.thought } : {}),
            chain: meta.chain, rounds, at,
        });
        // 第一回合：私訊那幾句記成 from 說的，to 回
        const first = await speak(toId, fromId, rounds, content);
        // 私訊那幾句不管對方回沒回都在這段私聊裡（本機也是一起存的）；排在 to 回的那幾行前面
        const sent = content.split('\n').map(l => l.trim()).filter(Boolean).map(text => ({ speakerId: fromId, text }));
        const list = (pairNew[pairId] ||= []);
        list.splice(list.length - first.lines, 0, ...sent);
        const replied = first.replied;
        let ended = !first.replied || first.ended;
        for (let i = 1; i < SIDE_CLOUD_DM_MAX_ROUNDS && !ended; i++) {
            const back = await speak(fromId, toId, rounds);
            if (!back.replied || back.ended) break;
            const again = await speak(toId, fromId, rounds);
            ended = !again.replied || again.ended;
        }
        if (replied && chainCanContinue(meta.chain)) followUps.push({ charId: toId, otherId: fromId, pairId, chain: meta.chain });
    };

    /** 照想的結果做（本機 applySideThink） */
    const act = async (charId: string, scene: SideCloudScene, result: SideThinkResult, prevChain: SideChain | null) => {
        events.push({ type: 'thought', scene, thought: result.thought, acted: result.actions.length, at: now() });
        for (const a of result.actions) {
            if (acts >= left) break;
            if (a.type === 'private') {
                acts += 1;
                const at = now();
                events.push({ type: 'private', scene, speakerId: charId, personaKey: a.target, toName: a.toName, messages: a.messages, why: a.why, at });
                for (const m of a.messages) note({ from: charId, kind: 'private', toName: a.toName, gist: m, at, timing: 'after' });
            } else {
                const chain = nextChain(prevChain, charId, a.target, args.newId);
                await runDm(charId, a.target, a.messages.join('\n'), { scene, why: a.why, thought: result.thought || undefined, chain });
            }
        }
    };

    /** 被私訊完想一想（本機 prepareSideThink 的 dm 場合） */
    const thinkAfterDm = async (f: typeof followUps[number]) => {
        const card = cards[f.charId];
        if (!card?.canThink || acts >= left) return;
        // 多常（plans/side-messages-lively.md 第 10 節）：沒擲中就不接著想
        if (card.thinkRate !== undefined && !sideRoll(card.thinkRate, args.rand)) return;
        const targets: SideTargets = { personas: card.targets.personas, chars: card.targets.chars.filter(c => !f.chain.visited.includes(c.id)) };
        if (!targets.personas.length && !targets.chars.length) return;
        if (!canCall()) return;
        const edge = card.edges[f.otherId];
        const lines = turnsOf(f.charId, edge?.history || [], f.pairId).filter(t => t.text.trim()).slice(-SIDE_THINK_HISTORY);
        const history = lines.map(t => `${t.isMe ? card.name : nameOf(f.otherId)}：${oneLine(t.text)}`);
        const at = now();
        const recent = [...card.log, ...logExtra.filter(e => e.from === f.charId)].filter(e => at - e.at < SIDE_LOG_DAYS * DAY).slice(-8);
        const scene: SideCloudScene = { kind: 'dm', charId: f.charId, pairId: f.pairId, otherId: f.otherId, chain: f.chain };
        // 時間照這一對角色私聊的時鐘（本機 prepareSideThink 的 dm 場合用 pairClockFor）
        const thinkTime = edgeThinkTime(card.thinkTime, edge?.time);
        const prompt = buildSideThinkPrompt({
            speakerName: card.name, userName: card.userName,
            where: { kind: 'dm', otherName: nameOf(f.otherId), path: f.chain.visited.filter(id => id !== f.charId).map(nameOf) },
            history, targets, allowPrivate: true, allowDm: true, recent, motive: '', nowText: sideCloudNowText(thinkTime, at),
        });
        let raw = '';
        try {
            raw = await call({
                credId: card.credId, purpose: 'think', charId: f.charId, temperature: SIDE_THINK_TEMPERATURE, maxTokens: SIDE_THINK_MAX_TOKENS,
                messages: [{ role: 'system', content: fillSideCore(card.thinkCore, { time: thinkTime }, at) }, { role: 'user', content: prompt }],
            });
        } catch {
            events.push({ type: 'thought', scene, thought: '', acted: 0, at: now(), outcome: 'failed' });
            return;
        }
        const result = interpretSideThink(looseJsonObject(raw), {
            targets, allowPrivate: true, allowDm: true, resolvePrivate: name => unblocked(resolvePrivateInList(targets, name), card.blocked),
        });
        if (!result) {
            events.push({ type: 'thought', scene, thought: '', acted: 0, at: now(), outcome: 'unreadable' });
            return;
        }
        await act(f.charId, scene, result, f.chain);
    };

    const first = interpretSideThink(looseJsonObject(args.firstRaw), {
        targets: job.prompt.targets, allowPrivate: job.prompt.allowPrivate, allowDm: job.prompt.allowDm,
        resolvePrivate: name => unblocked(resolvePrivateInList(job.prompt.targets, name), job.blocked),
    });
    if (!first) return { events, unreadable: true, truncated: false, calls };
    await act(job.charId, { kind: 'chat', charId: job.charId, personaKey: job.personaKey }, first, null);
    while (followUps.length) await thinkAfterDm(followUps.shift()!);
    return { events, unreadable: false, truncated, calls };
}
