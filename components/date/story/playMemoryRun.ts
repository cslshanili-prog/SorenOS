/**
 * 虛構劇場的演後筆記：叫 AI、落庫（plans/story-play-memory.md）。純邏輯在 utils/storyPlayMemory.ts。
 *
 * 模組層級的背景工作：離開劇情頁、帶去陪伴時也會跑完，不跟著元件卸載。
 * 同一齣戲同時只跑一份；進度用 subscribePlayMemory 聽。
 * 用記憶副 API，沒設才用主 API（2026-12-23 Liora；呼叫端照 utils/dateSummary.ts 的 memoryLightOr 選好帶進來）。
 */
import type { APIConfig, CharacterProfile, Message, StoryTheaterEntry, UserProfile } from '../../../types';
import type { ApiCallMeta } from '../../../utils/apiCallLog';
import { DB } from '../../../utils/db';
import { withLineFields } from '../../../utils/chatLine';
import { storyMirrorMetadata, storyMirrorTargets } from '../../../utils/storyMirror';
import { personaNameForKey, resolveUserProfileForChar } from '../../../utils/userPersona';
import { messageWriters, type StoryPresent } from '../../../utils/storyPresence';
import { extractContent, safeResponseJson } from '../../../utils/safeApi';
import { storyTheaterThreadId } from '../../../utils/storyTheater';
import {
    archiveSummariesFor, buildPlayRecapPrompt, centralSegments, cleanRecapText, fitSegments,
    pendingSegmentsFor, recapsOf, recapThrough,
} from '../../../utils/storyPlayMemory';

export interface PlayMemoryStatus {
    running: boolean;
    /** 正在寫誰 */
    actorName?: string;
    /** 這一輪寫好的 / 失敗的 */
    done: string[];
    failed: string[];
}

const statuses = new Map<string, PlayMemoryStatus>();
const listeners = new Map<string, Set<(s: PlayMemoryStatus) => void>>();

const emit = (theaterId: string, status: PlayMemoryStatus) => {
    statuses.set(theaterId, status);
    listeners.get(theaterId)?.forEach(fn => fn(status));
};

export const playMemoryStatus = (theaterId: string): PlayMemoryStatus =>
    statuses.get(theaterId) || { running: false, done: [], failed: [] };

export function subscribePlayMemory(theaterId: string, fn: (s: PlayMemoryStatus) => void): () => void {
    const set = listeners.get(theaterId) || new Set();
    set.add(fn);
    listeners.set(theaterId, set);
    return () => { set.delete(fn); };
}

export interface PlayMemoryActorState {
    actor: CharacterProfile;
    /** 在場、還沒寫進筆記的段數 */
    pending: number;
    /** 寫過幾則 */
    recapCount: number;
    /** 最近一則 */
    latest?: Message;
}

/** 每位演員寫到哪了（頁面列表、自動判斷都用它） */
export async function loadPlayMemoryState(entry: StoryTheaterEntry, actors: CharacterProfile[]): Promise<PlayMemoryActorState[]> {
    const central = centralSegments(await DB.getMessagesByCharId(storyTheaterThreadId(entry.id), true));
    const out: PlayMemoryActorState[] = [];
    for (const actor of actors) {
        const mine = await DB.getPrivateMessagesAllLines(actor.id);
        const recaps = recapsOf(mine, entry.id);
        out.push({
            actor,
            pending: pendingSegmentsFor(central, actor.id, recapThrough(mine, entry.id)).length,
            recapCount: recaps.length,
            latest: recaps[recaps.length - 1],
        });
    }
    return out;
}

export interface WritePlayMemoryInput {
    entry: StoryTheaterEntry;
    actors: CharacterProfile[];
    profileBase: UserProfile;
    present: StoryPresent[];
    /** 記憶副 API 或主 API（memoryLightOr 選好的） */
    apiConfig: Pick<APIConfig, 'baseUrl' | 'apiKey' | 'model'>;
    /** 只寫這幾位（沒給＝全部） */
    actorIds?: string[];
    /** 至少累積這麼多段才寫（自動用；手動是 1） */
    minPending?: number;
}

/** 寫一輪演後筆記；回傳寫好的演員名字。同一齣戲已經在跑就直接回空陣列。 */
export async function writePlayMemory(input: WritePlayMemoryInput): Promise<string[]> {
    const { entry, profileBase, present, apiConfig } = input;
    if (playMemoryStatus(entry.id).running) return [];
    if (!apiConfig?.baseUrl || !apiConfig?.model) return [];
    const targets = input.actors.filter(a => !input.actorIds || input.actorIds.includes(a.id));
    if (targets.length === 0) return [];
    const minPending = Math.max(1, input.minPending ?? 1);
    const status: PlayMemoryStatus = { running: true, done: [], failed: [] };
    emit(entry.id, status);
    try {
        const thread = await DB.getMessagesByCharId(storyTheaterThreadId(entry.id), true);
        const central = centralSegments(thread);
        const presentPersonaKeys = present.flatMap(item => item.personaKey ? [item.personaKey] : []);
        for (const raw of targets) {
            const mine = await DB.getPrivateMessagesAllLines(raw.id);
            const through = recapThrough(mine, entry.id);
            const pending = pendingSegmentsFor(central, raw.id, through);
            if (pending.length < minPending) continue;
            emit(entry.id, { ...status, actorName: raw.name });
            try {
                const actor = withLineFields(profileBase, raw);
                const lines = storyMirrorTargets({ actor, profileBase, presentPersonaKeys, storyMsgs: pending, role: 'assistant', writerKeys: [] });
                const focal = lines.find(t => !t.secondary) || lines[0];
                const userName = focal?.personaKey ? personaNameForKey(profileBase, focal.personaKey) : resolveUserProfileForChar(profileBase, actor).name;
                const { kept, dropped } = fitSegments(pending);
                const previous = recapsOf(mine, entry.id).pop();
                const prompt = buildPlayRecapPrompt({
                    actorName: actor.name,
                    title: entry.title,
                    premise: entry.premise || '',
                    userName,
                    youPlayed: present.map(item => item.name),
                    coStars: input.actors.filter(a => a.id !== raw.id).map(a => a.name),
                    previousRecap: previous?.content,
                    earlierSummaries: archiveSummariesFor(entry.archives || [], dropped),
                    segments: kept.map(m => ({ role: m.role, content: m.content, writer: messageWriters(m)?.map(w => w.name).join('、') || undefined })),
                });
                const text = cleanRecapText(await complete(apiConfig, [
                    { role: 'system', content: prompt.system },
                    { role: 'user', content: prompt.user },
                ], { charId: actor.id, charName: actor.name }));
                if (!text) throw new Error('空回應');
                const last = pending[pending.length - 1].id;
                const now = Date.now();
                for (const target of lines) {
                    await DB.saveMessage({
                        charId: actor.id,
                        ...(target.personaKey ? { personaKey: target.personaKey } : {}),
                        role: 'assistant',
                        type: 'text',
                        content: text,
                        timestamp: now,
                        metadata: {
                            source: 'story_theater_memory',
                            theaterId: entry.id,
                            theaterTitle: entry.title,
                            theaterPlayRecap: true,
                            theaterRecapThrough: last,
                            // 鏡像那句同場說明是給逐段正文的，筆記不帶，只留線與主看
                            ...storyMirrorMetadata({ ...target, sceneNote: '', writerLabel: undefined }),
                        },
                    });
                }
                status.done.push(actor.name);
            } catch (error: any) {
                console.warn('[StoryPlayMemory] failed', raw.id, error?.message || error);
                status.failed.push(raw.name);
            }
        }
        return [...status.done];
    } finally {
        emit(entry.id, { running: false, done: [...status.done], failed: [...status.failed] });
    }
}

async function complete(apiConfig: Pick<APIConfig, 'baseUrl' | 'apiKey' | 'model'>, messages: Array<{ role: string; content: string }>, who: { charId: string; charName: string }): Promise<string> {
    const response = await fetch(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
        body: JSON.stringify({ model: apiConfig.model, messages, temperature: 0.7, max_tokens: 1200, stream: false }),
        __sullyMeta: { appId: 'date', appName: '見面', charId: who.charId, charName: who.charName, purpose: '劇情演後筆記' },
    } as RequestInit & { __sullyMeta: ApiCallMeta });
    const data = await safeResponseJson(response);
    if (!response.ok) throw new Error(`API ${response.status}`);
    return extractContent(data).trim();
}
