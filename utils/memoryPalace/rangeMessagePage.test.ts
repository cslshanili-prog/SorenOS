import { describe, expect, it } from 'vitest';
import { DB, openDB } from '../db';
import { loadRangeMessageContents, loadRangeMessagePage } from './rangeMessagePage';

describe('手動總結按頁讀取', () => {
    it('帶 line 只列那一條線，不帶照舊列全部私聊（關係線）', async () => {
        const main = await DB.saveMessage({ charId: 'range-line', role: 'user', type: 'text', content: '主線', timestamp: 1 });
        const other = await DB.saveMessage({ charId: 'range-line', personaKey: 'pB', role: 'user', type: 'text', content: 'B 線', timestamp: 2 });
        expect((await loadRangeMessagePage('range-line')).messages.map(m => m.id)).toEqual([main, other]);
        expect((await loadRangeMessagePage('range-line', { line: {} })).messages.map(m => m.id)).toEqual([main]);
        expect((await loadRangeMessagePage('range-line', { line: { personaKey: 'pB' } })).messages.map(m => m.id)).toEqual([other]);
    });

    it('十萬條記錄只返回一頁短預覽，前後翻頁沒有重複或遺漏', async () => {
        const db = await openDB();
        await new Promise<void>((resolve, reject) => {
            const tx = db.transaction('messages', 'readwrite');
            const store = tx.objectStore('messages');
            for (let i = 0; i < 100050; i++) store.add({ charId: 'range-large', role: 'user', type: 'text', content: `記錄${i}`, timestamp: 1700000000000 + i });
            tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error);
        });
        const latest = await loadRangeMessagePage('range-large');
        expect(latest.messages).toHaveLength(50);
        expect(latest.messages[0].content).toBe('記錄100000');
        expect(latest.hasMore).toBe(true);
        const older = await loadRangeMessagePage('range-large', { beforeId: latest.messages[0].id });
        expect(older.messages.at(-1)?.content).toBe('記錄99999');
        const newer = await loadRangeMessagePage('range-large', { afterId: older.messages.at(-1)!.id });
        expect(newer.messages).toEqual(latest.messages);
        expect(newer.hasMore).toBe(false);
    }, 60000);
    it('全文/日期搜索按需匹配，預覽不保留長正文和媒體，選區可跨過其他角色消息', async () => {
        const first = await DB.saveMessage({ charId: 'range-search', role: 'user', type: 'text', content: '長'.repeat(200) + '生日', timestamp: new Date(2026, 5, 22).getTime() });
        await DB.saveMessage({ charId: 'range-other', role: 'user', type: 'text', content: '別人的正文' });
        const last = await DB.saveMessage({ charId: 'range-search', role: 'assistant', type: 'image', content: 'data:image/png;base64,' + 'A'.repeat(100000) });
        const found = await loadRangeMessagePage('range-search', { query: '生日' });
        expect(found.messages.map(message => message.id)).toEqual([first]);
        expect(found.messages[0].content.length).toBeLessThanOrEqual(160);
        expect((await loadRangeMessagePage('range-search', { query: '6/22' })).messages[0].id).toBe(first);
        const page = await loadRangeMessagePage('range-search');
        expect(page.messages.at(-1)?.content).toBe('[圖片]');
        const contents = await loadRangeMessageContents('range-search', first, last);
        expect(contents.map(message => message.id)).toEqual([first, last]);
        expect(contents[0].content).toContain('生日');
    });
    it('關閉面板或更換查詢可以取消讀取', async () => {
        const controller = new AbortController(); controller.abort();
        await expect(loadRangeMessagePage('range-large', { signal: controller.signal })).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('清理入口可選中空消息，手動總結仍跳過空消息', async () => {
        const empty = await DB.saveMessage({ charId: 'range-empty', role: 'user', type: 'text', content: '' });
        const text = await DB.saveMessage({ charId: 'range-empty', role: 'assistant', type: 'text', content: '正文' });
        expect((await loadRangeMessagePage('range-empty')).messages.map(message => message.id)).toEqual([text]);
        const cleanup = await loadRangeMessagePage('range-empty', { includeEmpty: true });
        expect(cleanup.messages.map(message => message.id)).toEqual([empty, text]);
        expect(cleanup.messages[0].content).toBe('[空消息]');
    });
});
