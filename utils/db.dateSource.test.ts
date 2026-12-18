import { describe, expect, it } from 'vitest';
import { DB } from './db';

// 見面記錄直取（plans/date-performance.md）：v89 起照 [charId, metadata.source] 索引讀，
// 結果要跟以前「掃整條線、在 JS 裡篩」一模一樣：只回這條線、這種來源，最近的 N 則，由舊到新。
describe('照來源讀最近的訊息（charId_source 索引）', () => {
    const charId = 'src-c1';
    const B = { charId, personaKey: 'pB' };
    const date = { source: 'date' };

    it('只回這條線、這種來源；limit 從最新往回取；順序由舊到新', async () => {
        const ids: Record<string, number> = {};
        const save = async (key: string, msg: Record<string, unknown>) => {
            ids[key] = await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: key, ...msg } as any);
        };
        await save('d1', { metadata: date });
        await save('p1', {});
        await save('bD1', { personaKey: 'pB', metadata: date });
        await save('d2', { metadata: date });
        await save('call', { metadata: { source: 'call' } });
        await save('group', { groupId: 'g1', metadata: date });
        for (let i = 0; i < 30; i++) await save(`p-${i}`, {});
        await save('d3', { metadata: date });
        await save('other', { charId: 'src-c2', metadata: date });
        await save('bD2', { personaKey: 'pB', metadata: date });

        const contents = (ms: { content: string }[]) => ms.map(m => m.content);
        expect(contents(await DB.getRecentMessagesByCharIdAndSource(charId, 'date', 10))).toEqual(['d1', 'd2', 'd3']);
        expect(contents(await DB.getRecentMessagesByCharIdAndSource(charId, 'date', 2))).toEqual(['d2', 'd3']);
        expect(contents(await DB.getRecentMessagesByCharIdAndSource(B, 'date', 10))).toEqual(['bD1', 'bD2']);
        expect(contents(await DB.getRecentMessagesByCharIdAndSource(`${charId}~line~pB`, 'date', 1))).toEqual(['bD2']);
        expect(contents(await DB.getRecentMessagesByCharIdAndSource(charId, 'call', 10))).toEqual(['call']);
        expect(contents(await DB.getRecentMessagesByCharIdAndSource(charId, 'nothing', 10))).toEqual([]);
        expect(contents(await DB.getRecentMessagesByCharIdAndSource(charId, 'date', 0))).toEqual([]);
    });

    it('改了來源（例如見面訊息被改標）就照新的來源讀', async () => {
        const id = await DB.saveMessage({ charId: 'src-c3', role: 'user', type: 'text', content: '見面裡說的', metadata: { source: 'date' } } as any);
        expect((await DB.getRecentMessagesByCharIdAndSource('src-c3', 'date', 5)).map(m => m.id)).toEqual([id]);
        await DB.updateMessageMetadata(id, prev => ({ ...prev, source: 'story_theater' }));
        expect(await DB.getRecentMessagesByCharIdAndSource('src-c3', 'date', 5)).toEqual([]);
        expect((await DB.getRecentMessagesByCharIdAndSource('src-c3', 'story_theater', 5)).map(m => m.id)).toEqual([id]);
    });
});
