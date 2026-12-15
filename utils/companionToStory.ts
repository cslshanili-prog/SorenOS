/**
 * 陪伴轉成劇情（plans/companion-to-story.md）。純邏輯。
 *
 * - 兩個人在陪伴裡，第三個人加進來：建一齣真實時間陪伴的劇情，接著那一刻演下去；原本那場陪伴不結束。
 * - 劇情記 `fromCompanion`：第一幕接著見面那一刻（`buildCompanionOpeningTask`），每一輪前提多一段「從陪伴接過來」
 *   （`companionScenarioNote`：眼前的場景誰都知道，只有兩人知道的剛到的人不知道）。
 * - 陪伴裡 AI 寫到有人來了，留 `[[加入|名字]]`／`[[加入|名字|怎麼來的]]`：落庫前剝掉，變成那則底下的小卡（你按了才轉）。
 */

import type { CharacterProfile, DateStoryTime, Message, StoryFromCompanion, StoryTheaterEntry } from '../types';
import { isAltChar } from './charAlt';
import { charNameLine } from './charIdentity';
import { isOnStage } from './castRole';
import { matchPerson } from './personMatch';
import { charsAreFriends } from './sideMessage';

export * from './companionToStoryMeta';

export const TO_STORY_TAIL_DEFAULT = 3;
export const TO_STORY_TAIL_MAX = 6;
const TAIL_CHAR_LIMIT = 2400;
const NOTE_CHAR_LIMIT = 1000;
const HOW_CHAR_LIMIT = 80;
/** 教標籤時名單最多幾位 */
export const JOIN_NAMES_MAX = 12;

// ── 誰能加進來 ──

export interface JoinCandidate {
    char: CharacterProfile;
    /** 跟陪伴的那位是朋友（charsAreFriends） */
    friend: boolean;
    /** 同一個世界 */
    sameWorld: boolean;
}

/**
 * 能加進來的人：角色和配角，不含 TA 自己、TA 的小號（或本人）、別人的小號、下戲中的。
 * 朋友排前面，同世界其次，其餘照原本順序。
 */
export function joinCandidates(char: CharacterProfile, characters: CharacterProfile[]): JoinCandidate[] {
    const ownerId = char.altOf || char.id;
    const list = characters
        .filter(c => c.id !== char.id && c.id !== ownerId && c.altOf !== ownerId && !isAltChar(c) && isOnStage(c))
        .map(c => ({ char: c, friend: charsAreFriends(char, c), sameWorld: !!char.groupId && c.groupId === char.groupId }));
    const rank = (c: JoinCandidate) => (c.friend ? 0 : c.sameWorld ? 1 : 2);
    return list.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || a.i - b.i).map(x => x.c);
}

/** AI 提議時給它看的名單：朋友和同世界的，最多十來位；一個都沒有就不教 */
export const joinProposalPool = (char: CharacterProfile, characters: CharacterProfile[], max = JOIN_NAMES_MAX): CharacterProfile[] =>
    joinCandidates(char, characters).filter(c => c.friend || c.sameWorld).slice(0, max).map(c => c.char);

// ── AI 的標籤 [[加入|名字|怎麼來的]] ──

const JOIN_TAG_RE = /\[\[\s*(?:加入|JOIN|join)\s*[|｜:：]\s*([^\]|｜\n]{1,40}?)\s*(?:[|｜]\s*([^\]\n]{0,120}?)\s*)?\]\]/g;

export interface JoinTag { name: string; how?: string }

/** 剝掉標籤，交出裡面寫的（照出現順序） */
export const extractJoinTags = (text: string): { cleaned: string; tags: JoinTag[] } => {
    const tags: JoinTag[] = [];
    const cleaned = text.replace(JOIN_TAG_RE, (_m, name: string, how?: string) => {
        const h = (how || '').trim();
        tags.push({ name: name.trim(), ...(h ? { how: h.slice(0, HOW_CHAR_LIMIT) } : {}) });
        return '';
    }).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { cleaned: tags.length ? cleaned : text, tags };
};

/** 只剝不收（顯示、歷史裡漏網的） */
export const stripJoinTags = (text: string): string => (text.includes('[[') ? extractJoinTags(text).cleaned : text);

/** 標籤 → 名單上的人；認不出來的丟掉，一個都沒認出來回 null */
export function resolveJoinProposal(tags: JoinTag[], pool: CharacterProfile[]): { ids: string[]; names: string[]; how?: string } | null {
    const hits: CharacterProfile[] = [];
    let how: string | undefined;
    for (const tag of tags) {
        const hit = matchPerson(tag.name, pool);
        if (!hit || hits.some(h => h.id === hit.id)) continue;
        hits.push(hit);
        if (!how && tag.how) how = tag.how;
    }
    if (hits.length === 0) return null;
    return { ids: hits.map(h => h.id), names: hits.map(h => h.name), ...(how ? { how } : {}) };
}

/** 教標籤那段：名單空的回空字串（提示詞一字不差） */
export function buildJoinRule(pool: Array<Pick<CharacterProfile, 'name' | 'aliases'>>): string {
    if (pool.length === 0) return '';
    return [
        '有人加進來：只有故事裡真的有人來到你們身邊、要一起待下去時（剛好路過停下來、你打電話叫來的、約好的朋友到了），才在這段最後單獨一行寫 [[加入|名字]]，想交代怎麼來的就寫 [[加入|名字|怎麼來的]]，例如 [[加入|小林|剛好下班路過]]。',
        `名字只能從這些人裡挑：${pool.map(c => charNameLine(c as CharacterProfile)).join('、')}。`,
        '只是提到、打電話、傳訊息、擦身而過都不算；不要為了熱鬧硬找人來，大部分時候就是你們兩個。寫了標籤之後先別替那個人說話、行動，對方決定要不要讓他加進來。',
    ].join('\n');
}

// ── 前情 ──

const plain = (text: string): string => String(text || '')
    .replace(/<[^>]+>/g, '')
    .replace(/\[\[[^\]]*\]\]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const isMeetingLine = (m: Pick<Message, 'role' | 'type' | 'metadata'>, storyId?: string): boolean =>
    m.role !== 'system' && m.type !== 'image' && m.metadata?.source === 'date' && (!storyId || m.metadata?.dateStoryId === storyId);

/** 這場見面的段落（照順序；拍下的照片不算） */
export function meetingSegments<M extends Pick<Message, 'role' | 'type' | 'metadata' | 'id'>>(messages: M[], storyId?: string): M[] {
    return messages.filter(m => isMeetingLine(m, storyId)).sort((a, b) => a.id - b.id);
}

const segmentLine = (m: Pick<Message, 'role' | 'content'>, charName: string, userName: string): string =>
    `〔${m.role === 'user' ? (userName || '你') : charName}〕${plain(m.content)}`;

/** 附上的最後幾段見面原文；太長從前面截 */
export function toStoryTail(segments: Array<Pick<Message, 'role' | 'content'>>, count: number, charName: string, userName: string): string {
    const n = Math.max(0, Math.min(TO_STORY_TAIL_MAX, Math.round(count)));
    if (n === 0) return '';
    let text = segments.slice(-n).map(m => segmentLine(m, charName, userName)).join('\n\n');
    if (text.length > TAIL_CHAR_LIMIT) text = `…${text.slice(text.length - TAIL_CHAR_LIMIT)}`;
    return text;
}

/** 寫前情的提示詞：兩段，眼前的場景（剛到的人看得到）＋只有兩人知道的 */
export function buildToStoryRecapPrompt(input: {
    charName: string;
    userName: string;
    joinerNames: string[];
    how?: string;
    dateTitle?: string;
    /** 之前的總結（舊的壓成的） */
    summaries?: string[];
    segments: Array<Pick<Message, 'role' | 'content'>>;
}): { system: string; user: string } {
    const joiners = input.joinerNames.length ? `「${input.joinerNames.join('」「')}」` : '第三個人';
    return {
        system: [
            `「${input.charName}」和「${input.userName}」正單獨待在一起，現在${joiners}要加進來，接下來變成好幾個人的劇情。請照下面的見面原文寫兩段，各 2～5 句、第三人稱：`,
            '【眼前的場景】他們此刻在哪裡、在做什麼、周圍的樣子、看得出來的氣氛——剛到的人走過來看得到的。不寫兩人私下說過的話。',
            '【只有他們知道的】這次見面裡兩人之間說過、發生過、還懸著的事——剛到的人不知道。',
            '照這個格式輸出兩段，前面各一行標題。不評論、不分析、不寫接下來會發生什麼、不替任何人編沒發生過的話。',
        ].join('\n'),
        user: [
            input.dateTitle ? `這場見面：「${input.dateTitle}」` : '',
            input.how ? `${joiners}怎麼加進來：${input.how}` : '',
            input.summaries?.length ? `之前的總結：\n${input.summaries.join('\n')}` : '',
            '最近的見面原文：',
            input.segments.map(m => segmentLine(m, input.charName, input.userName)).join('\n\n') || '（還沒有段落）',
        ].filter(Boolean).join('\n\n'),
    };
}

const clampNote = (text: string): string => {
    const t = String(text || '').trim();
    return t.length > NOTE_CHAR_LIMIT ? t.slice(0, NOTE_CHAR_LIMIT) : t;
};

/** 解析兩段；沒照格式寫就整段當「眼前的場景」 */
export function parseToStoryRecap(text: string): { scene: string; privateNote: string } {
    const raw = String(text || '').trim();
    const scene = raw.match(/【\s*眼前的場景\s*】\s*([\s\S]*?)(?=【\s*只有他們知道的\s*】|$)/);
    const priv = raw.match(/【\s*只有他們知道的\s*】\s*([\s\S]*)$/);
    if (!scene && !priv) return { scene: clampNote(raw), privateNote: '' };
    return { scene: clampNote(scene?.[1] || ''), privateNote: clampNote(priv?.[1] || '') };
}

export const clampHow = (text: string): string => String(text || '').replace(/\s+/g, ' ').trim().slice(0, HOW_CHAR_LIMIT);

// ── 劇情 ──

export const defaultToStoryTitle = (charName: string, dateTitle?: string): string =>
    dateTitle?.trim() ? `和${charName}的${dateTitle.trim()}` : `和${charName}的見面`;

/** 劇情簡介那一句（列表、編輯頁看得到；每輪前提也帶） */
export const toStoryPremise = (charName: string, userName: string, joinerNames: string[], how: string, dateTitle?: string): string =>
    `接著${charName}和${userName || '你'}的見面${dateTitle?.trim() ? `「${dateTitle.trim()}」` : ''}：${joinerNames.join('、') || '有人'}${how ? `（${how}）` : ''}加進來了。`;

/**
 * 見面此刻的時鐘換成劇情的時間（跟帶去陪伴的 bridgeStoryTime 反方向同一套）。
 * 見面時間關著 → 劇情也關（沒有）；真實＋流動 → 真實；其他換成自定義、從此刻的故事時間起。
 */
export function toStoryTime(
    clock: { custom: boolean; frozen: boolean; off?: boolean; now: number } | null,
    wallNow: (ms: number) => string,
    realNow = Date.now(),
): DateStoryTime | undefined {
    if (clock?.off) return undefined;
    if (!clock || (!clock.custom && !clock.frozen)) return { source: 'real', flow: 'flowing', anchorAt: realNow };
    return { source: 'custom', flow: clock.frozen ? 'frozen' : 'flowing', customStart: wallNow(clock.now), anchorAt: realNow };
}

/** 從陪伴轉過來的劇情草稿：真實時間陪伴、在場的你是那張卡、TA＋加進來的人當演員、第一幕交給 AI */
export function buildCompanionStoryEntry(base: StoryTheaterEntry, input: {
    title: string;
    premise: string;
    charId: string;
    joinerIds: string[];
    personaKey: string;
    time?: DateStoryTime;
    worldbookIds: string[];
    presetId?: string;
    fromCompanion: StoryFromCompanion;
}): StoryTheaterEntry {
    const characterIds = [input.charId, ...input.joinerIds.filter(id => id !== input.charId)];
    return {
        ...base,
        title: input.title.trim() || base.title || '未命名劇情',
        premise: input.premise,
        openingMode: 'assistant',
        presence: [{ type: 'persona', key: input.personaKey }],
        mask: { type: 'persona', key: input.personaKey },
        characterIds,
        writesToCharacterMemory: true,
        carryCharacterMemory: true,
        characterContextLimits: Object.fromEntries(characterIds.map(id => [id, 100])),
        selectedWorldbookIds: input.worldbookIds,
        ...(input.presetId ? { presetId: input.presetId } : {}),
        ...(input.time ? { time: input.time } : {}),
        fromCompanion: input.fromCompanion,
    };
}

/** 讀劇情上的 fromCompanion；壞資料當沒有 */
export function fromCompanionOf(entry: Pick<StoryTheaterEntry, 'fromCompanion'> | null | undefined): StoryFromCompanion | null {
    const raw = entry?.fromCompanion as StoryFromCompanion | undefined;
    if (!raw || typeof raw !== 'object' || typeof raw.charId !== 'string' || !raw.charId) return null;
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    return {
        charId: raw.charId,
        personaKey: str(raw.personaKey),
        ...(str(raw.dateStoryId) ? { dateStoryId: str(raw.dateStoryId) } : {}),
        dateTitle: str(raw.dateTitle),
        scene: str(raw.scene),
        privateNote: str(raw.privateNote),
        how: str(raw.how),
        ...(str(raw.tail) ? { tail: str(raw.tail) } : {}),
        joinerIds: Array.isArray(raw.joinerIds) ? raw.joinerIds.filter((id): id is string => typeof id === 'string' && !!id) : [],
        ...(typeof raw.markerMessageId === 'number' ? { markerMessageId: raw.markerMessageId } : {}),
        at: Number(raw.at) || 0,
    };
}

/** 每一輪劇情前提多的那段 */
export function companionScenarioNote(from: StoryFromCompanion, names: { char: string; user: string; joiners: string[] }): string {
    const joiners = names.joiners.join('、') || '後來加進來的人';
    return [
        `### 從陪伴接過來`,
        `這齣劇情接著${names.char}和${names.user}兩個人的見面${from.dateTitle ? `「${from.dateTitle}」` : ''}；${joiners}是後來加進來的${from.how ? `（${from.how}）` : ''}。`,
        from.scene ? `加進來那時眼前的場景（在場的人都看得到）：${from.scene}` : '',
        from.privateNote ? `只有${names.char}和${names.user}知道的（${joiners}不知道，除非之後有人說出來或看出來）：${from.privateNote}` : '',
    ].filter(Boolean).join('\n');
}

/** 第一幕：接著見面那一刻，有人加進來；不重講前情、不跳時間 */
export function buildCompanionOpeningTask(from: StoryFromCompanion, names: { char: string; user: string; joiners: string[]; title: string }): string {
    const joiners = names.joiners.join('、') || '那個人';
    return [
        `請直接寫出「${names.title}」的第一幕：接著${names.char}和${names.user}兩個人的見面那一刻，${joiners}${from.how ? `（${from.how}）` : ''}加進來了。`,
        from.scene ? `眼前的場景：${from.scene}` : '',
        from.tail ? `見面最後幾段原文（照這個語氣和節奏接）：\n${from.tail}` : '',
        `寫${joiners}怎麼出現、看到兩人時的反應，${names.char}的反應，三個人（或更多人）之間此刻的氣氛。${joiners}只看得到眼前，不知道兩人剛才私下說了什麼。`,
        `不要重新安排見面、不要跳時間、不要重講前情；停在留給${names.user}回應的地方，${names.user}怎麼反應、說什麼都不要替${names.user}寫。`,
    ].filter(Boolean).join('\n');
}
