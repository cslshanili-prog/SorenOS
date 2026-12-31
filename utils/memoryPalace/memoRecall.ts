/**
 * 記事牆的召回（plans/memory-memos.md 第 3 節）：每一輪跟記憶宮殿的召回一起跑，
 * 挑出這次該記得的記事，接在記憶宮殿那段後面（`joinMemoBlock`）。
 *
 * 五條路（`selectMemosForRecall`）：釘起來的、這條線還沒做到的約定（第 4 批，快到、過了說好時間的先）、
 * 這一輪提到的人（2026-12-30 起也帶別張身份卡那邊提到現在這張卡的）、跟這一輪有關的（向量＋關鍵字）、最近三天記下的（只看現在這條線）。向量用記憶宮殿召回那次已經算好的查詢向量（`onQueryVectors`），
 * 不另外叫向量化；沒有就只比關鍵字。只看不送（上下文統計）只走釘起來的、還沒做到的約定、最近記下的和別張卡那邊提到現在這張卡的，純本機。
 */
import type { Message } from '../../types';
import type { StoryTimeMap } from '../storyTimeMap';
import { storyAtFor } from '../storyTimeMap';
import { getLocalDateKey, parseLocalDateKey } from '../localDate';
import { memoryCalendarFor } from '../memoryCalendar';
import { getRegisteredCharacter } from '../charNameRegistry';
import { MemoDB, MemoVectorDB, memoWallEnabled, vectorsForModel } from './memoStore';
import { formatMemoBlock, selectMemosForRecall, type MemoRecallPick, type MemoryMemo } from './memos';
import { currentPersonaNames, memoryLineLabel, type MemoryLineLabels } from './lineLabels';
import { mentionedPeople } from './personRecall';
import { sanitizeQuerySourceMessages } from './querySanitizer';

/** 拿來比關鍵字的：最後幾則你說的、角色最後一段回覆、呼叫方給的提示 */
const QUERY_USER_MESSAGES = 4;
const QUERY_TEXT_CHARS = 600;

export interface MemoRecallRequest {
    char: { id: string; name?: string; aliases?: string[]; primaryPersonaKey?: string; knownPersonaKeys?: string[] };
    /** 現在這條線（關係線視圖的身份鍵；主線不給） */
    lineKey?: string;
    messages?: Message[];
    queryHint?: string;
    userName?: string;
    /** 記憶宮殿召回那次算好的查詢向量，跟產生它的向量設定 */
    queryVectors?: ReadonlyArray<ArrayLike<number>>;
    embedding?: { model: string; dimensions?: number };
    storyTime?: StoryTimeMap;
    lineLabels?: MemoryLineLabels;
    /** 只看不送：只帶釘起來的、還沒做到的約定、最近記下的和別張卡那邊提到現在這張卡的 */
    inspect?: boolean;
    now?: number;
}

export interface MemoRecallResult {
    block: string;
    picks: MemoRecallPick[];
}

const EMPTY: MemoRecallResult = { block: '', picks: [] };

/** 主線的記事不帶 personaKey；有人把主線的卡鍵寫進來也當主線 */
const lineKeyOf = (key: string | undefined, primaryKey?: string) =>
    key && key !== primaryKey ? key : undefined;

/** 一條記事給角色看的時刻：有故事的時鐘照故事裡的那天（寫的時候記下的優先），沒有照現實 */
export function memoRecallAt(memo: MemoryMemo, storyTime?: StoryTimeMap): number {
    if (!storyTime) return memo.at;
    if (memo.storyDateKey) {
        const day = parseLocalDateKey(memo.storyDateKey)?.getTime();
        if (day !== undefined && Number.isFinite(day)) return Math.min(day + 12 * 60 * 60 * 1000, storyTime.now);
    }
    return storyAtFor(storyTime, memo.source)(memo.at);
}

function queryTextsOf(req: MemoRecallRequest): string[] {
    const cleaned = sanitizeQuerySourceMessages((req.messages || []).slice(-24), req.char.name, req.userName);
    const users = cleaned.filter(m => m.role === 'user').slice(-QUERY_USER_MESSAGES);
    const lastReply = [...cleaned].reverse().find(m => m.role === 'assistant');
    const texts = [...users, ...(lastReply ? [lastReply] : [])].map(m => String(m.content || '').slice(0, QUERY_TEXT_CHARS));
    if (req.queryHint?.trim()) texts.push(req.queryHint.trim().slice(0, QUERY_TEXT_CHARS));
    return texts.filter(t => t.trim());
}

export async function recallMemos(req: MemoRecallRequest): Promise<MemoRecallResult> {
    if (!memoWallEnabled()) return EMPTY;
    const all = await MemoDB.getByCharId(req.char.id).catch(() => [] as MemoryMemo[]);
    if (!all.some(m => m.status === 'active')) return EMPTY;
    const primaryKey = req.char.primaryPersonaKey;
    // 挑「最近記下的」照現實比（記事的 at 是現實時刻）；給角色看的「約幾天前」照故事裡的現在
    const realNow = req.now ?? Date.now();
    const now = req.storyTime?.now ?? realNow;
    // 照「現在這條線」比的只有最近記下那條路；主線的卡鍵一律當沒有
    const memos = all.map(m => (m.personaKey && m.personaKey === primaryKey ? { ...m, personaKey: undefined } : m));
    const personaKey = lineKeyOf(req.lineKey, primaryKey);
    // 約定說好的日子是故事裡的日子：照故事裡的今天比快到、過了沒有
    const todayKey = getLocalDateKey(new Date(now));

    let queryTexts: string[] = [];
    let mentionedIds: string[] = [];
    // 別張卡那邊提到現在這張卡的（只有認識好幾張卡、給了標籤的才有）；只看不送也算，純本機
    const personaNames = currentPersonaNames(req.lineLabels);
    let vectors: Map<string, Float32Array> | undefined;
    if (!req.inspect) {
        queryTexts = queryTextsOf(req);
        const aboutIds = new Set(memos.flatMap(m => m.aboutIds || []));
        if (aboutIds.size > 0 && queryTexts.length > 0) {
            const people = [...aboutIds].flatMap(id => {
                const c = getRegisteredCharacter<{ id: string; name: string; aliases?: string[] }>(id);
                return c?.name ? [{ id, name: c.name, aliases: c.aliases }] : [];
            });
            mentionedIds = mentionedPeople(queryTexts.join('\n'), people, req.char.id);
        }
        if (req.queryVectors?.length && req.embedding?.model) {
            const rows = await MemoVectorDB.getByCharId(req.char.id).catch(() => []);
            vectors = vectorsForModel(rows, req.embedding.model, req.embedding.dimensions);
        }
    }

    const picks = selectMemosForRecall({
        memos,
        ...(vectors && vectors.size > 0 ? { vectors, queryVectors: req.queryVectors } : {}),
        queryTexts,
        mentionedIds,
        personaKey,
        names: [req.char.name, req.userName, ...(req.char.aliases || [])].filter((n): n is string => !!n),
        now: realNow,
        todayKey,
        ...(personaNames.length ? { personaNames } : {}),
    });
    if (picks.length === 0) return EMPTY;
    const block = formatMemoBlock(picks, {
        all: memos,
        now,
        todayKey,
        calendar: memoryCalendarFor(req.char.id),
        ...(req.storyTime ? { storyAt: (memo: MemoryMemo) => memoRecallAt(memo, req.storyTime) } : {}),
        ...(req.lineLabels ? { lineLabel: (memo: MemoryMemo) => memoryLineLabel(memo, req.lineLabels) } : {}),
    });
    return { block, picks };
}
