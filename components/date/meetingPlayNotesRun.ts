/**
 * 見面裡演的那場的演後筆記：叫 AI、落庫（plans/meeting-merge.md 7.4）。純邏輯在 utils/meetingPlayMemory.ts。
 *
 * 模組層級的背景工作：離開見面、完結時也會跑完，不跟著元件卸載。
 * 同一場同時只跑一份；所有演員的筆記一次請求寫完；進度用 subscribeMeetingPlayNotes 聽。
 * 用記憶副 API，沒設才用主角的對話 API（2026-12-23 Liora；呼叫端照 utils/dateSummary.ts 的 resolveDateSummaryApi 選好帶進來）。
 * 記憶副 API 可以沒有 Key（本機模型），所以只看網址和模型。
 */
import type { CharacterProfile, DateStory, Message, StoryTheaterMask, UserProfile } from '../../types';
import type { ApiCallMeta } from '../../utils/apiCallLog';
import { DB } from '../../utils/db';
import { withLineFields } from '../../utils/chatLine';
import { storyMirrorMetadata, storyMirrorTargets } from '../../utils/storyMirror';
import { personaNameForKey, resolveUserProfileForChar } from '../../utils/userPersona';
import { extractContent, safeResponseJson } from '../../utils/safeApi';
import { stripThinkTags } from '../../utils/thinkTags';
import { trackEvent } from '../../utils/analytics';
import { memberPresence } from '../../utils/groupChat/presence';
import { meetingThreadOf } from '../../utils/meetingCast';
import { dateStoryLabel } from '../../utils/dateStory';
import { asTheaterWriterRows, meetingLinePersonaKey, resolveMeetingPresence } from '../../utils/meetingPresence';
import {
    buildMeetingPlayNotesPrompt, fitMeetingSegments, meetingPendingFor, meetingPlayActorIds, meetingPlayNotesApply,
    meetingPlaySegments, meetingPlayTheaterId, meetingRecapProgress, meetingSummariesFor, parseMeetingPlayNotes,
    playSegmentStage, playYouLine, playYouSide, segmentWriter,
} from '../../utils/meetingPlayMemory';

export type MeetingPlayNotesTrigger = '离开' | '完结' | '累积' | '手动';

export interface MeetingPlayNotesStatus {
    running: boolean;
    /** 這一輪寫好的 / 沒寫成的（名字） */
    done: string[];
    failed: string[];
    /** 整個請求沒成的原因 */
    error?: string;
}

const statuses = new Map<string, MeetingPlayNotesStatus>();
/** 正在看／正在寫的場（同一場同時只跑一份；只看不寫的那次不報 running，設定頁才不會每輪閃一下） */
const inFlight = new Set<string>();
const listeners = new Map<string, Set<(s: MeetingPlayNotesStatus) => void>>();

const emit = (storyId: string, status: MeetingPlayNotesStatus) => {
    statuses.set(storyId, status);
    listeners.get(storyId)?.forEach(fn => fn(status));
};

export const meetingPlayNotesStatus = (storyId: string): MeetingPlayNotesStatus =>
    statuses.get(storyId) || { running: false, done: [], failed: [] };

export function subscribeMeetingPlayNotes(storyId: string, fn: (s: MeetingPlayNotesStatus) => void): () => void {
    const set = listeners.get(storyId) || new Set();
    set.add(fn);
    listeners.set(storyId, set);
    return () => { set.delete(fn); };
}

/** 寫完一輪（新筆記落庫了）：設定頁的進度跟著重讀 */
export const MEETING_PLAY_NOTES_EVENT = 'soren:meeting-play-notes-written';

export interface MeetingPlayActorState {
    actorId: string;
    name: string;
    avatar?: string;
    /** 在場、還沒寫進筆記的段數 */
    pending: number;
    /** 寫過幾則 */
    recapCount: number;
    /** 最近一則 */
    latest?: Message;
}

/** 這位演員所有線上的筆記（走 charId＋source 索引，不把整條私聊讀進來；演到一半每輪都會看一次） */
const recapRowsOf = (charId: string): Promise<Message[]> =>
    DB.getMessagesBySourceAllLines(charId, 'story_theater_memory').catch(() => [] as Message[]);

const threadOf = async (story: DateStory): Promise<Message[]> =>
    DB.getRecentMessagesByCharIdAndSource(meetingThreadOf(story), 'date', 5000).catch(() => [] as Message[]);

/** 每位演員寫到哪了（設定頁列表用） */
export async function loadMeetingPlayNotesState(story: DateStory, characters: CharacterProfile[]): Promise<MeetingPlayActorState[]> {
    if (!meetingPlayNotesApply(story)) return [];
    const segments = meetingPlaySegments(await threadOf(story));
    const out: MeetingPlayActorState[] = [];
    for (const id of meetingPlayActorIds(story, segments)) {
        const actor = characters.find(c => c.id === id);
        if (!actor) continue;
        const { through, recaps } = meetingRecapProgress(await recapRowsOf(id), story.id);
        out.push({
            actorId: id,
            name: actor.name,
            ...(actor.avatar ? { avatar: actor.avatar } : {}),
            pending: meetingPendingFor(segments, id, story.charId, through).length,
            recapCount: recaps.length,
            ...(recaps.length ? { latest: recaps[recaps.length - 1] } : {}),
        });
    }
    return out;
}

/**
 * 刪掉一場演的見面時，清掉還留著的：演戲線程裡沒列進見面記錄的那幾則、每位演員寫的演後筆記（跟劇情刪一齣戲時一樣）。
 * 已經整理進記憶宮殿的記憶不動。回傳刪了幾則。
 */
export async function deletePlayLeftovers(story: DateStory, listed: Array<Pick<Message, 'id'>>): Promise<number> {
    if (!meetingPlayNotesApply(story)) return 0;
    const seen = new Set(listed.map(m => m.id));
    const thread = await DB.getMessagesByCharId(meetingThreadOf(story), true).catch(() => [] as Message[]);
    const theaterId = meetingPlayTheaterId(story.id);
    const actors = meetingPlayActorIds(story, meetingPlaySegments(thread));
    const recaps = (await Promise.all(actors.map(recapRowsOf))).flat().filter(m => m.metadata?.theaterId === theaterId);
    const ids = [...new Set([...thread.map(m => m.id), ...recaps.map(m => m.id)])].filter(id => !seen.has(id));
    if (ids.length) await DB.deleteMessages(ids);
    return ids.length;
}

export interface WriteMeetingPlayNotesInput {
    story: DateStory;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    masks: StoryTheaterMask[];
    api: { baseUrl: string; apiKey: string; model: string };
    trigger: MeetingPlayNotesTrigger;
    /** 只寫這幾位（沒給＝全部） */
    actorIds?: string[];
    /** 至少累積這麼多段才寫（累積觸發用 12；其他是 1） */
    minPending?: number;
}

/** 這一輪的結果：attempted＝真的叫了 AI（有人有要寫的）；同一場已經在跑、沒有要寫的是 false */
export interface MeetingPlayNotesResult {
    attempted: boolean;
    done: string[];
    failed: string[];
    error?: string;
}

const result = (status: MeetingPlayNotesStatus, attempted: boolean): MeetingPlayNotesResult =>
    ({ attempted, done: [...status.done], failed: [...status.failed], ...(status.error ? { error: status.error } : {}) });

/** 寫一輪演後筆記。同一場已經在跑、沒有要寫的就什麼都不做（attempted: false）。 */
export async function writeMeetingPlayNotes(input: WriteMeetingPlayNotesInput): Promise<MeetingPlayNotesResult> {
    const { story, profileBase, api } = input;
    const idle: MeetingPlayNotesResult = { attempted: false, done: [], failed: [] };
    if (!meetingPlayNotesApply(story) || inFlight.has(story.id)) return idle;
    if (!api?.baseUrl || !api?.model) return idle;
    const minPending = Math.max(1, input.minPending ?? 1);
    const status: MeetingPlayNotesStatus = { running: true, done: [], failed: [] };
    let attempted = false;
    inFlight.add(story.id);
    try {
        const segments = meetingPlaySegments(await threadOf(story));
        if (!segments.length) return idle;
        const host = input.characters.find(c => c.id === story.charId);
        const fallbackPresent = host
            ? resolveMeetingPresence(story, meetingLinePersonaKey(story, host, profileBase), profileBase, input.characters, input.masks)
            : [];
        const nameOf = (id: string) => input.characters.find(c => c.id === id)?.name || '';

        // 每位要寫的：還沒寫進筆記、在場的段落
        type Plan = { raw: CharacterProfile; actor: CharacterProfile; pending: Message[]; previous?: string };
        const plans: Plan[] = [];
        for (const id of meetingPlayActorIds(story, segments)) {
            if (input.actorIds && !input.actorIds.includes(id)) continue;
            const raw = input.characters.find(c => c.id === id);
            if (!raw) continue;
            const { through, recaps } = meetingRecapProgress(await recapRowsOf(id), story.id);
            const pending = meetingPendingFor(segments, id, story.charId, through);
            if (pending.length < minPending) continue;
            plans.push({ raw, actor: withLineFields(profileBase, raw), pending, previous: recaps[recaps.length - 1]?.content });
        }
        if (!plans.length) return idle;
        attempted = true;
        emit(story.id, status);

        // 所有人要寫的段落合起來，太長留最新的
        const unionIds = new Set(plans.flatMap(p => p.pending.map(m => m.id)));
        const union = segments.filter(m => unionIds.has(m.id));
        const { kept, dropped } = fitMeetingSegments(union);
        const keptIds = new Set(kept.map(m => m.id));
        const droppedIds = new Set(dropped.map(m => m.id));

        // 每位的落點與「用戶那邊」那句
        const lanes = plans.map(plan => {
            const side = playYouSide(plan.pending, fallbackPresent);
            const lines = storyMirrorTargets({
                actor: plan.actor, profileBase, presentPersonaKeys: side.personaKeys,
                storyMsgs: asTheaterWriterRows(plan.pending), role: 'assistant', writerKeys: [],
            });
            const focal = lines.find(t => !t.secondary) || lines[0];
            const userName = focal?.personaKey ? personaNameForKey(profileBase, focal.personaKey) : resolveUserProfileForChar(profileBase, plan.actor).name;
            const { known, strangers } = memberPresence(plan.actor, side.personaKeys);
            const youLine = playYouLine({
                userName,
                knownNames: known.map(key => personaNameForKey(profileBase, key)),
                strangerNames: strangers.map(key => personaNameForKey(profileBase, key)),
                roles: side.roles,
            });
            return { plan, lines, youLine };
        });

        const prompt = buildMeetingPlayNotesPrompt({
            title: dateStoryLabel(story, host),
            premise: story.scenario || '',
            actors: lanes.map(({ plan, youLine }) => ({
                name: plan.actor.name,
                youLine,
                segmentIds: plan.pending.filter(m => keptIds.has(m.id)).map(m => m.id),
                hasDropped: plan.pending.some(m => droppedIds.has(m.id)),
                ...(plan.previous ? { previousRecap: plan.previous } : {}),
            })),
            segments: kept.map(m => ({
                id: m.id, role: m.role, content: m.content,
                onStage: playSegmentStage(m, story.charId).map(nameOf).filter(Boolean),
                ...(m.role === 'user' && segmentWriter(m) ? { writer: segmentWriter(m) } : {}),
            })),
            earlierSummaries: meetingSummariesFor(story.summaries, dropped),
        });

        let reply = '';
        try {
            reply = await complete(api, [
                { role: 'system', content: prompt.system },
                { role: 'user', content: prompt.user },
            ], plans.length, { charId: story.charId, charName: nameOf(story.charId) });
        } catch (error: any) {
            status.error = error?.message || String(error);
            status.failed.push(...plans.map(p => p.raw.name));
            return result(status, true);
        }
        const notes = parseMeetingPlayNotes(reply, plans.map(p => p.actor.name));
        const now = Date.now();
        const theaterId = meetingPlayTheaterId(story.id);
        for (const { plan, lines } of lanes) {
            const text = notes.get(plan.actor.name);
            if (!text) { status.failed.push(plan.raw.name); continue; }
            try {
                const last = plan.pending[plan.pending.length - 1].id;
                for (const target of lines) {
                    await DB.saveMessage({
                        charId: plan.actor.id,
                        ...(target.personaKey ? { personaKey: target.personaKey } : {}),
                        role: 'assistant',
                        type: 'text',
                        content: text,
                        timestamp: now,
                        metadata: {
                            source: 'story_theater_memory',
                            theaterId,
                            // 沒取名的那場照見面記錄的叫法（開始的日期），私聊裡才不會是「未命名」
                            theaterTitle: dateStoryLabel(story, host),
                            theaterPlayRecap: true,
                            theaterRecapThrough: last,
                            // 不帶 dateStoryId：那是「見面訊息」的記號（見面記錄、時間線會把它算進那場），筆記照 theaterId 認
                            // 鏡像那句同場說明是給逐段正文的，筆記不帶，只留線與主看
                            ...storyMirrorMetadata({ ...target, sceneNote: '', writerLabel: undefined }),
                        },
                    });
                }
                status.done.push(plan.raw.name);
            } catch (error: any) {
                console.warn('[MeetingPlayNotes] save failed', plan.raw.id, error?.message || error);
                status.failed.push(plan.raw.name);
            }
        }
        return result(status, true);
    } finally {
        inFlight.delete(story.id);
        if (attempted) {
            trackEvent('见面演后笔记', {
                结果: status.failed.length === 0 ? '写好了' : status.done.length === 0 ? '没写成' : '部分没写成',
                触发: input.trigger,
            });
            if (status.done.length && typeof window !== 'undefined') {
                window.dispatchEvent(new CustomEvent(MEETING_PLAY_NOTES_EVENT, { detail: { storyId: story.id } }));
            }
            emit(story.id, { running: false, done: [...status.done], failed: [...status.failed], ...(status.error ? { error: status.error } : {}) });
        }
    }
}

async function complete(
    api: { baseUrl: string; apiKey: string; model: string },
    messages: Array<{ role: string; content: string }>,
    actorCount: number,
    who: { charId: string; charName: string },
): Promise<string> {
    const response = await fetch(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${api.apiKey}` },
        body: JSON.stringify({
            model: api.model, messages, temperature: 0.7, stream: false,
            // 每位 150～400 字＋思考的餘裕
            max_tokens: Math.min(16000, 2000 + 1500 * Math.max(1, actorCount)),
        }),
        __sullyMeta: { appId: 'date', appName: '見面', charId: who.charId, charName: who.charName, purpose: '見面演後筆記' },
    } as RequestInit & { __sullyMeta: ApiCallMeta });
    const data = await safeResponseJson(response);
    if (!response.ok) throw new Error(`API ${response.status}`);
    const text = stripThinkTags(extractContent(data)).trim();
    if (!text) throw new Error('空回應');
    return text;
}
