/**
 * 陪伴轉成劇情的 metadata 讀法與歷史後綴（plans/companion-to-story.md）。
 * 零依賴：聊天歷史、記憶整理都會 import，別在這裡加別的模組。
 */

import type { Message } from '../types';

/** 見面那頭轉成劇情的那一刻記在最後一則上：`metadata.dateToStory` */
export interface DateToStoryMeta {
    theaterId: string;
    title: string;
    joinerNames: string[];
}

const names = (raw: unknown): string[] => Array.isArray(raw) ? raw.filter((n): n is string => typeof n === 'string' && !!n.trim()).map(n => n.trim()) : [];

/** 讀那則上的 dateToStory；壞資料當沒有 */
export function dateToStoryOf(message: Pick<Message, 'metadata'> | null | undefined): DateToStoryMeta | null {
    const raw = message?.metadata?.dateToStory;
    if (!raw || typeof raw !== 'object' || typeof raw.theaterId !== 'string' || !raw.theaterId) return null;
    return {
        theaterId: raw.theaterId,
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '劇情',
        joinerNames: names(raw.joinerNames),
    };
}

/** 分隔線和歷史那行的說法：「小林加進來了」 */
export const joinersText = (joinerNames: string[]): string => joinerNames.length ? joinerNames.join('、') : '有人';

/** 歷史裡那則後面的一行：`[之後小林加進來，轉到劇情《…》]`；沒有原樣回去 */
export function formatToStoryContent(content: string, meta: DateToStoryMeta | null): string {
    if (!meta) return content;
    return `${content}\n\n[之後${joinersText(meta.joinerNames)}加進來，轉到劇情《${meta.title}》]`;
}

/** 陪伴裡 AI 提議有人加進來：記在那則回覆的 `metadata.dateJoinProposal` */
export interface JoinProposalMeta {
    ids: string[];
    names: string[];
    /** 怎麼加進來的（AI 寫的，可能沒有） */
    how?: string;
    /** 你按了「先不用」 */
    dismissed?: boolean;
    /** 按了轉成劇情、建好的那齣（舊的；轉成劇情退場後不再寫） */
    theaterId?: string;
    /** 按了「讓 TA 加入」，加進這場見面了（plans/meeting-merge.md 第 6 節） */
    joined?: boolean;
}

export function joinProposalOf(message: Pick<Message, 'metadata'> | null | undefined): JoinProposalMeta | null {
    const raw = message?.metadata?.dateJoinProposal;
    if (!raw || typeof raw !== 'object') return null;
    const ids = names(raw.ids);
    if (ids.length === 0) return null;
    const how = typeof raw.how === 'string' && raw.how.trim() ? raw.how.trim() : undefined;
    return {
        ids,
        names: names(raw.names),
        ...(how ? { how } : {}),
        ...(raw.dismissed === true ? { dismissed: true } : {}),
        ...(typeof raw.theaterId === 'string' && raw.theaterId ? { theaterId: raw.theaterId } : {}),
        ...(raw.joined === true ? { joined: true } : {}),
    };
}
