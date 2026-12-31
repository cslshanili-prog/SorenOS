/**
 * 記事牆 App 那半（plans/memory-memos.md 第 2 批）：手寫一條記在哪條線哪天、私聊長按「記到記事牆」叫模型幫寫一句。
 * 純邏輯在 utils/memoryPalace/memoWall.ts、memoDraft.ts，存走 memoStore.ts 的 addManualMemo。
 */
import type { APIConfig, CharacterProfile, Message, UserProfile } from '../../types';
import { lineFor, lineView } from '../../utils/chatLine';
import { charAliases } from '../../utils/charIdentity';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { memoryLightOr } from '../../utils/dateSummary';
import { getLocalDateKey } from '../../utils/localDate';
import { memoryCalendarFor } from '../../utils/memoryCalendar';
import { chatMemoryTimeFor, lineMemoryWriteClock } from '../../utils/lineStoryTimeLoad';
import { safeFetchJson } from '../../utils/safeApi';
import { stripThinkTags } from '../../utils/thinkTags';
import { personaAliasesForKey, profileForPersonaKey, resolveUserProfileForChar } from '../../utils/userPersona';
import { buildMemoDraftPrompt, MEMO_DRAFT_CONTEXT, parseMemoDraft, parseMemoDraftUpdates } from '../../utils/memoryPalace/memoDraft';
import { KNOWN_MEMO_CAP_MULTI, type KnownMemoRef, type MemoStateUpdate, type ParsedMemo } from '../../utils/memoryPalace/memos';
import type { RecallPerson } from '../../utils/memoryPalace/personRecall';
import { knownMemoRefs, MemoDB, memoStoryDate } from '../../utils/memoryPalace/memoStore';

/** 認人的名單：所有角色的名字和別名（小號照它自己的） */
export const memoPeopleOf = (characters: ReadonlyArray<CharacterProfile>): RecallPerson[] =>
    characters.map(c => ({ id: c.id, name: c.name, aliases: charAliases(c) }));

/** 那條線看到的角色卡（時鐘、名字照這條線） */
export const memoLineChar = (char: CharacterProfile, personaKey?: string): CharacterProfile =>
    lineView(char, lineFor(char, personaKey));

/** 那條線上的「你」（名字、別名） */
export function memoLineUser(profileBase: UserProfile, char: CharacterProfile, personaKey?: string): { name: string; aliases: string[] } {
    const profile = personaKey ? profileForPersonaKey(profileBase, personaKey) : resolveUserProfileForChar(profileBase, char);
    const key = personaKey || char.primaryPersonaKey;
    return { name: profile?.name || '用戶', aliases: key ? personaAliasesForKey(profileBase, key) : [] };
}

/** 那條線的今天（有故事的時鐘照故事裡的今天） */
export async function memoLineToday(char: CharacterProfile, personaKey?: string, now = Date.now()): Promise<{ dayKey: string; hasClock: boolean }> {
    const map = await chatMemoryTimeFor(memoLineChar(char, personaKey), now).catch(() => undefined);
    return map ? { dayKey: getLocalDateKey(new Date(map.now)), hasClock: true } : { dayKey: getLocalDateKey(new Date(now)), hasClock: false };
}

export interface MemoDraftRequest {
    char: CharacterProfile;
    /** 長按的那則 */
    message: Message;
    /** 聊天畫面上這條線的訊息（拿前面幾則幫模型看懂；沒有就只送那一則） */
    around?: ReadonlyArray<Message>;
    characters: ReadonlyArray<CharacterProfile>;
    userProfileBase: UserProfile;
    lightLLM?: { baseUrl?: string; apiKey?: string; model?: string } | null;
    apiConfig: APIConfig;
    signal?: AbortSignal;
}

export interface MemoDraftResult {
    drafts: ParsedMemo[];
    known: KnownMemoRef[];
    /** 這則說的是已經記得的約定做到了、沒做成（plans/memory-memos.md 第 4 批） */
    updates?: MemoStateUpdate[];
    /** 那則在故事裡是哪天（沒有時鐘＝undefined） */
    storyDateKey?: string;
}

/** 那則前面帶幾則：同一條線、聊天裡看得到的 */
export function draftContextOf(message: Message, around: ReadonlyArray<Message> = []): { messages: Message[]; targetIndex: number } {
    const sorted = [...around].filter(m => m.id !== message.id && (m.role === 'user' || m.role === 'assistant'))
        .filter(m => (m.personaKey || '') === (message.personaKey || ''))
        .filter(m => m.timestamp < message.timestamp || (m.timestamp === message.timestamp && m.id < message.id))
        .sort((a, b) => a.timestamp - b.timestamp || a.id - b.id);
    const before = sorted.slice(-MEMO_DRAFT_CONTEXT);
    return { messages: [...before, message], targetIndex: before.length };
}

/** 叫模型幫寫：記憶副 API（沒設用角色的對話模型），一次請求回 1～3 條 */
export async function draftMemoFromMessage(req: MemoDraftRequest): Promise<MemoDraftResult> {
    const { char, message } = req;
    const personaKey = message.personaKey;
    const lineChar = memoLineChar(char, personaKey);
    const user = memoLineUser(req.userProfileBase, char, personaKey);
    const { messages, targetIndex } = draftContextOf(message, req.around);
    const clock = await lineMemoryWriteClock(lineChar).catch(() => undefined);
    const timeOf = clock ? (m: Message) => clock.timeOf(m) : undefined;
    const existing = await MemoDB.getByCharId(char.id).catch(() => []);
    const windowText = messages.map(m => String(m.content || '')).join('\n');
    const known = knownMemoRefs(existing, windowText, {
        personaKey, cap: KNOWN_MEMO_CAP_MULTI, names: [char.name, user.name], dateOf: memoStoryDate,
    });
    const prompt = buildMemoDraftPrompt({
        charName: char.name, userLabel: user.name, messages, targetIndex, known, ...(timeOf ? { timeOf } : {}),
        calendar: memoryCalendarFor(char.id),
    });
    const api = memoryLightOr(req.lightLLM, resolveCharacterChatApi(char, req.apiConfig));
    if (!api.baseUrl || !api.model) throw new Error('還沒設好 API：記憶副 API 或這個角色的對話模型');
    const data = await safeFetchJson(
        `${api.baseUrl.replace(/\/+$/, '')}/chat/completions`,
        {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey}` },
            body: JSON.stringify({
                model: api.model,
                messages: [{ role: 'system', content: prompt.system }, { role: 'user', content: prompt.user }],
                temperature: 0.4,
                max_tokens: 1200,
                stream: false,
            }),
            ...(req.signal ? { signal: req.signal } : {}),
        },
        1, 90_000, { appName: '記憶宮殿', charId: char.id, charName: char.name, purpose: '記到記事牆' },
    );
    const raw = stripThinkTags(String(data?.choices?.[0]?.message?.content || ''));
    const drafts = parseMemoDraft(raw, {
        charId: char.id, charName: char.name, charAliases: charAliases(char),
        userLabel: user.name, userAliases: user.aliases,
        messages, targetIndex, people: memoPeopleOf(req.characters), known,
        ...(timeOf ? { timeOf } : {}),
    });
    const updates = parseMemoDraftUpdates(raw, { messages, targetIndex, known, ...(timeOf ? { timeOf } : {}) });
    const storyDateKey = timeOf ? getLocalDateKey(new Date(timeOf(message))) : undefined;
    return { drafts, known, ...(updates.length ? { updates } : {}), ...(storyDateKey ? { storyDateKey } : {}) };
}

/** 那則在故事裡是哪天（不叫模型、自己寫的時候用） */
export async function messageStoryDateKey(char: CharacterProfile, message: Message): Promise<string | undefined> {
    const clock = await lineMemoryWriteClock(memoLineChar(char, message.personaKey)).catch(() => undefined);
    return clock ? getLocalDateKey(new Date(clock.timeOf(message))) : undefined;
}
