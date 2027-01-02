import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DB } from './db';
import type { Message } from '../types';

const SERVER_LOST = Object.assign(new Error('Connection to Indexed Database server lost. Refresh the page to try again'), { name: 'UnknownError' });

describe('資料庫斷線', () => {
    const target = new EventTarget();
    beforeEach(() => { vi.resetModules(); vi.stubGlobal('window', target); });
    afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

    it('只認「同一頁再也連不上」那一種，別的開庫失敗不提醒', async () => {
        const { isServerLostError } = await import('./dbLost');
        expect(isServerLostError(SERVER_LOST)).toBe(true);
        expect(isServerLostError(new Error('IndexedDB open blocked —— 關閉其它標籤頁後重試'))).toBe(false);
        expect(isServerLostError(Object.assign(new Error('full'), { name: 'QuotaExceededError' }))).toBe(false);
        expect(isServerLostError(null)).toBe(false);
    });

    const failOpen = (error: Error) => vi.spyOn(indexedDB, 'open').mockImplementationOnce(() => {
        const request = { error } as unknown as IDBOpenDBRequest;
        queueMicrotask(() => request.onerror?.(new Event('error')));
        return request;
    });

    it('隔一秒再試還是連不上，才通知畫面，一次開著只通知一次', async () => {
        const { openDB } = await import('./db');
        const { DB_LOST_EVENT, isDbLost } = await import('./dbLost');
        const heard = vi.fn();
        target.addEventListener(DB_LOST_EVENT, heard);
        vi.spyOn(console, 'error').mockImplementation(() => {});
        for (let i = 0; i < 4; i++) failOpen(SERVER_LOST);
        await expect(openDB()).rejects.toBe(SERVER_LOST);
        expect(isDbLost()).toBe(false);
        await vi.waitFor(() => expect(isDbLost()).toBe(true), { timeout: 3_000 });
        await expect(openDB()).rejects.toBe(SERVER_LOST);
        expect(heard).toHaveBeenCalledTimes(1);
        target.removeEventListener(DB_LOST_EVENT, heard);
    });

    it('第一次連不上、再試就好了：不跳提醒', async () => {
        const { openDB } = await import('./db');
        const { isDbLost } = await import('./dbLost');
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const open = failOpen(SERVER_LOST);
        await expect(openDB()).rejects.toBe(SERVER_LOST);
        await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(2), { timeout: 3_000 });
        await openDB();
        expect(isDbLost()).toBe(false);
    });

    it('連線被關掉時自己馬上試開一次，不等下一次存東西', async () => {
        const { openDB } = await import('./db');
        const db = await openDB();
        const open = vi.spyOn(indexedDB, 'open');
        db.onclose?.(new Event('close'));
        await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1), { timeout: 2_000 });
    });
});

describe('eachPrivateMessageAllLines', () => {
    it('分批讀出來的跟一次讀完一樣：同一批訊息、同樣的順序，群聊不算', async () => {
        for (let i = 0; i < 23; i++) {
            await DB.saveMessage({
                charId: i % 5 === 4 ? 'other' : 'c1', role: i % 2 ? 'user' : 'assistant', type: 'text', content: `第 ${i} 則`,
                ...(i % 7 === 3 ? { groupId: 'g1' } : {}), ...(i % 3 === 0 ? { metadata: { personaKey: 'pB' } } : {}),
            } as Omit<Message, 'id' | 'timestamp'>);
        }
        const all = await DB.getPrivateMessagesAllLines('c1');
        const seen: Message[] = [];
        await DB.eachPrivateMessageAllLines('c1', m => { seen.push(m); }, 4);
        expect(all.length).toBeGreaterThan(8);
        expect(seen).toEqual(all);
    });

    it('看到一半喊停，後面的就不讀了', async () => {
        const visit = vi.fn(() => { throw new Error('停'); });
        await expect(DB.eachPrivateMessageAllLines('c1', visit, 4)).rejects.toThrow('停');
        expect(visit).toHaveBeenCalledTimes(1);
    });
});
