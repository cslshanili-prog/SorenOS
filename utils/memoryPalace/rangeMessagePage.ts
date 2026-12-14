import type { Message } from '../../types';
import { openDB } from '../db';
import { normalizeRangeSearchText } from './rangeSelection';

export interface RangeMessagePage {
    messages: Message[];
    hasMore: boolean;
}

const readableContent = (message: Message): string => {
    if (message.type === 'image') return '[圖片]';
    if (message.type === 'emoji') return '[表情]';
    const text = typeof message.content === 'string' ? message.content : '';
    if (text.startsWith('data:')) return '[媒體]';
    return text;
};

export const formatRangeTimestamp = (timestamp: number): string => timestamp
    ? new Date(timestamp).toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : '';

/** 游標只保留一頁短預覽；空搜索不建立全文索引，翻舊頁直接跳到邊界。 */
export async function loadRangeMessagePage(charId: string, options: {
    beforeId?: number;
    afterId?: number;
    query?: string;
    limit?: number;
    includeEmpty?: boolean;
    signal?: AbortSignal;
    /** 只列某一條私聊線（關係線）：personaKey 沒有＝主線。不給就照舊列這個角色所有私聊 */
    line?: { personaKey?: string };
} = {}): Promise<RangeMessagePage> {
    const db = await openDB();
    const limit = Math.max(1, Math.min(100, options.limit || 50));
    const query = normalizeRangeSearchText(options.query || '');
    const forward = options.afterId !== undefined;
    const boundary = forward ? options.afterId : options.beforeId;
    if (options.signal?.aborted) throw new DOMException('已取消', 'AbortError');
    return new Promise((resolve, reject) => {
        const transaction = db.transaction('messages', 'readonly');
        const request = transaction.objectStore('messages').index('charId').openCursor(IDBKeyRange.only(charId), forward ? 'next' : 'prev');
        const messages: Message[] = [];
        let hasMore = false;
        const abort = () => { try { transaction.abort(); } catch {} };
        options.signal?.addEventListener('abort', abort, { once: true });
        const cleanup = () => options.signal?.removeEventListener('abort', abort);
        transaction.oncomplete = () => { cleanup(); resolve({ messages: messages.sort((a, b) => a.id - b.id), hasMore }); };
        transaction.onerror = () => { cleanup(); reject(transaction.error); };
        transaction.onabort = () => { cleanup(); reject(new DOMException('已取消', 'AbortError')); };
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) return;
            const id = Number(cursor.primaryKey);
            if (boundary !== undefined && (forward ? id <= boundary : id >= boundary)) {
                if (forward ? id < boundary : id > boundary) cursor.continuePrimaryKey(charId, boundary);
                else cursor.continue();
                return;
            }
            const message = cursor.value as Message;
            const onLine = !options.line || (options.line.personaKey ? message.personaKey === options.line.personaKey : !message.personaKey);
            if (!message.groupId && onLine) {
                const rawContent = readableContent(message);
                const content = rawContent.trim() || !options.includeEmpty ? rawContent : '[空消息]';
                if (content.trim() && (!query || normalizeRangeSearchText(`${content} ${formatRangeTimestamp(message.timestamp)}`).includes(query))) {
                    if (messages.length === limit) { hasMore = true; return; }
                    // 不把附件、metadata、完整正文留在 React 狀態裡。
                    messages.push({ id: message.id, charId, role: message.role, type: message.type, timestamp: message.timestamp, content: content.slice(0, 160), metadata: { source: message.metadata?.source } });
                }
            }
            cursor.continue();
        };
    });
}

/** 選區只加載範圍內正文，手動總結不再先讀取該角色全部歷史。 */
export async function loadRangeMessageContents(charId: string, fromId: number, toId: number): Promise<Message[]> {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const request = db.transaction('messages', 'readonly').objectStore('messages').openCursor(IDBKeyRange.bound(Math.min(fromId, toId), Math.max(fromId, toId)));
        const messages: Message[] = [];
        request.onsuccess = () => {
            const cursor = request.result;
            if (!cursor) { resolve(messages); return; }
            const message = cursor.value as Message;
            if (message.charId === charId && !message.groupId) messages.push(message);
            cursor.continue();
        };
        request.onerror = () => reject(request.error);
    });
}

/**
 * 選區頭尾那天，選區外面同一個角色的私聊還有哪幾條線有訊息（照新寫法重整一段用來判斷「那天沒選完」）。
 * 往前從 fromId 前一則、往後從 toId 後一則一路看，時間跨出那天就停；最多看 `cap` 則（訊息 id 大致照時間）。
 */
export async function loadDayEdgeLines(
    charId: string,
    fromId: number,
    toId: number,
    days: { startDay: { start: number; end: number }; endDay: { start: number; end: number } },
    cap = 3000,
): Promise<{ before: Set<string>; after: Set<string> }> {
    const db = await openDB();
    const scan = (range: IDBKeyRange, direction: IDBCursorDirection, inDay: (ts: number) => boolean, outOfDay: (ts: number) => boolean) =>
        new Promise<Set<string>>((resolve, reject) => {
            const lines = new Set<string>();
            let seen = 0;
            const request = db.transaction('messages', 'readonly').objectStore('messages').openCursor(range, direction);
            request.onsuccess = () => {
                const cursor = request.result;
                if (!cursor || seen++ >= cap) { resolve(lines); return; }
                const message = cursor.value as Message;
                const ts = message.timestamp || 0;
                if (ts && outOfDay(ts)) { resolve(lines); return; }
                if (message.charId === charId && !message.groupId && ts && inDay(ts)) lines.add(message.personaKey || '');
                cursor.continue();
            };
            request.onerror = () => reject(request.error);
        });
    const lo = Math.min(fromId, toId);
    const hi = Math.max(fromId, toId);
    const { startDay, endDay } = days;
    const [before, after] = await Promise.all([
        scan(IDBKeyRange.upperBound(lo, true), 'prev', ts => ts >= startDay.start && ts < startDay.end, ts => ts < startDay.start),
        scan(IDBKeyRange.lowerBound(hi, true), 'next', ts => ts >= endDay.start && ts < endDay.end, ts => ts >= endDay.end),
    ]);
    return { before, after };
}
