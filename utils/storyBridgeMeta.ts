/**
 * 劇情帶去陪伴的 metadata 讀法與歷史前綴（plans/story-to-companion.md）。
 * 零依賴：聊天歷史、記憶整理都會 import，別在這裡加別的模組。
 */

import type { Message } from '../types';

export interface DateBridgeMeta {
    theaterId: string;
    title: string;
    /** 前情（可能是空的：你沒寫也沒讓 AI 寫） */
    recap: string;
    /** 虛構劇場附上的最後幾段原文（真實時間陪伴不附，私聊裡本來就有） */
    tail?: string;
}


/** 讀開場那則上的 dateBridge；壞資料當沒有 */
export function bridgeOf(message: Pick<Message, 'metadata'> | null | undefined): DateBridgeMeta | null {
    const raw = message?.metadata?.dateBridge;
    if (!raw || typeof raw !== 'object' || typeof raw.theaterId !== 'string' || !raw.theaterId) return null;
    const recap = typeof raw.recap === 'string' ? raw.recap.trim() : '';
    const tail = typeof raw.tail === 'string' ? raw.tail.trim() : '';
    return {
        theaterId: raw.theaterId,
        title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : '劇情',
        recap,
        ...(tail ? { tail } : {}),
    };
}

/** 歷史裡那則前面的一段：`[從劇情《標題》接過來]` 加前情、原文；沒有 bridge 原樣回去 */
export function formatBridgeContent(content: string, bridge: DateBridgeMeta | null): string {
    if (!bridge) return content;
    const head = [
        `[從劇情《${bridge.title}》接過來]`,
        bridge.recap ? `前情：${bridge.recap}` : '',
        bridge.tail ? `剛才的最後幾段：\n${bridge.tail}` : '',
    ].filter(Boolean).join('\n');
    return `${head}\n\n${content}`;
}
