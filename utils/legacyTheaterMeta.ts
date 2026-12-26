/**
 * 從劇情搬進見面的舊段落（plans/meeting-merge.md 第 8 節、第 6 批）怎麼讀。只看 metadata＋純文字解析，
 * 見面畫面、見面提示詞、私聊歷史、記憶整理、總結這些地方都能用。寫的那頭在 utils/theaterMigration.ts。
 *
 * - 搬過來的每一則記 `metadata.dateLegacyTheater`（是哪齣劇情、劇情中央線程那則的 id、搬家前的樣子）。
 * - 見面畫面照劇情原本的面板畫（components/date/LegacyTheaterOutput.tsx）。
 * - 送給模型時舊的標籤面板不送（幕後、世界線、幕間頻道、回覆選項、關係面板），只取正文和場景頭。
 */

import { parseStoryDisplayBlocks } from './storyDisplayParse';

type WithMeta = { metadata?: any };

/** 搬家前那則長什麼樣（之後要還原可以照它） */
export interface LegacyTheaterBefore {
    charId: string;
    personaKey?: string;
    /** 劇情的鏡像記的是故事裡的時間；見面的正本、副本一律記現實時間（跟中央那則一樣），原本的存在這裡 */
    timestamp: number;
    metadata: Record<string, unknown>;
}

export interface LegacyTheaterStamp {
    /** 原本是哪齣劇情（StoryTheaterEntry.id） */
    theaterId: string;
    /** 劇情中央線程那則的 id（真實時間陪伴的正本是主角那份鏡像，不是它） */
    centralId: number;
    /** 劇情那頭的好感面板（畫面照舊畫用；送給模型時不帶） */
    panel?: { affinityInputs?: unknown; landed?: unknown };
    /** 虛構劇場：已經收進事件盒／向量分區的舊正文（前情提要裡有，送給模型時不再帶原文） */
    archived?: true;
    before: LegacyTheaterBefore;
    at: number;
}

/** 這則是不是從劇情搬過來的舊段落；不是回 undefined */
export const legacyTheaterOf = (message: WithMeta | undefined): LegacyTheaterStamp | undefined => {
    const raw = message?.metadata?.dateLegacyTheater;
    if (!raw || typeof raw !== 'object' || typeof raw.theaterId !== 'string' || !raw.theaterId) return undefined;
    return raw as LegacyTheaterStamp;
};

export const isLegacyTheaterRow = (message: WithMeta | undefined): boolean => !!legacyTheaterOf(message);

/** 虛構劇場已經封存的舊正文（見面提示詞的歷史不帶它，前情提要裡有） */
export const isLegacyArchivedRow = (message: WithMeta | undefined): boolean => legacyTheaterOf(message)?.archived === true;

/**
 * 舊劇情的回覆只留正文和場景頭：`【這一幕】時間：…／地點：…` 一行、空一行、正文。
 * 沒有任何標籤的（你寫的那段、早期的純文字回覆）原樣回。
 */
export function legacyTheaterBody(content: string): string {
    const source = String(content || '');
    if (!/<[a-z_]+\b[^>]*>/i.test(source)) return source.trim();
    const blocks = parseStoryDisplayBlocks(source);
    const scene = blocks
        .filter(block => block.kind === 'scene')
        .map(block => block.text.split(/\n+/).map(line => line.trim()).filter(Boolean).join('／'))
        .filter(Boolean);
    const story = blocks.filter(block => block.kind === 'story').map(block => block.text.trim()).filter(Boolean);
    const parts = [scene.length ? `【這一幕】${scene.join('／')}` : '', story.join('\n\n')].filter(Boolean);
    return parts.join('\n\n').trim();
}

/** 這則要送給模型、寫進記憶的內容：舊劇情那段角色寫的只取正文和場景頭，其他照原樣 */
export const legacyAwareContent = (message: WithMeta & { role?: string; content?: string }): string => {
    const content = String(message?.content || '');
    return message?.role === 'assistant' && isLegacyTheaterRow(message) ? legacyTheaterBody(content) : content;
};
