import { beforeEach, describe, expect, it, vi } from 'vitest';

const storeMock = vi.hoisted(() => vi.fn());
vi.mock('../memoryPalace/pipeline', async importOriginal => ({
    ...await importOriginal<typeof import('../memoryPalace/pipeline')>(),
    storeMemoriesForOwners: storeMock,
}));

import type { CharacterProfile } from '../../types';
import { MemoryNodeDB } from '../memoryPalace/db';
import { PendingWriteDB } from '../memoryPalace/pendingWrites';
import type { YearReviewAi } from './ai';
import { isYearReviewMemory, saveYearReviewMemory, yearReviewMemoryId, yearReviewMemoryNode, yearReviewMemoryText } from './memory';
import type { YearReviewNumbers } from './numbers';

const at = (m: number, d: number, h = 12, y = 2026) => new Date(y, m - 1, d, h).getTime();
const numbers = {
    year: 2026, total: { messages: 9584, chatDays: 314 },
    hours: { latestNight: { at: at(8, 27, 4), name: '小周', kind: 'character', id: 'c1' }, busiestDay: { date: '2026-11-02', messages: 92 } },
    meet: { encounters: 0, calls: 12 },
    withChar: { id: 'c1', name: '小周', messages: 9000, chatDays: 300, first: { at: at(9, 3, 12, 2025), daysAgo: 1 }, streak: null },
    chat: { apart: { days: 11, from: at(5, 2), to: at(5, 13), visits: 4, back: '我回來了' }, phrases: { mine: [{ text: '繃不住了', count: 9 }] } },
    affinity: { stageFrom: 2, stageTo: 4, stageFromName: '首次相處', stageToName: '穩定偏好', stageUps: 2, events: 3, biggest: { at: at(5, 1), fact: '吵了一架', change: -4 }, topDim: { key: 'trust', label: '信任', value: 40 }, builtThisYear: false },
    meetings: { meetings: 5, group: 1, plays: 0, completed: 4, companion: null, longest: null },
} as unknown as YearReviewNumbers;
const ai: YearReviewAi = {
    opening: '又到年底了。', comments: { total: '每一句我都回了。', affinity: '我慢慢信你了。' }, memories: [],
    keywords: [{ word: '晚安', reason: '' }], title: '嘴硬的夜貓子', letter: '小明：\n明年也叫我。',
};
const apiConfig = { baseUrl: 'https://llm.example', apiKey: 'k', model: 'm' };
const char = (over: Partial<CharacterProfile> = {}) => ({ id: 'c1', name: '小周', ...over }) as CharacterProfile;
const save = (c: CharacterProfile, extra: Partial<Parameters<typeof saveYearReviewMemory>[0]> = {}) => {
    const updateCharacter = vi.fn();
    return saveYearReviewMemory({ char: c, numbers, ai, userName: '小明', apiConfig, updateCharacter, now: at(12, 28), ...extra })
        .then(result => ({ result, updateCharacter }));
};

beforeEach(async () => {
    localStorage.removeItem('os_memory_palace_config');
    storeMock.mockReset();
    for (const node of await MemoryNodeDB.getByCharId('c1')) await MemoryNodeDB.delete(node.id);
    for (const entry of await PendingWriteDB.all()) await PendingWriteDB.delete(entry.id);
});

describe('記憶的內文', () => {
    it('寫數字、點評、稱號、關鍵詞與寄語；原話、口頭禪、分數、具體日子不寫；沒有的不寫 0', () => {
        const text = yearReviewMemoryText({ numbers, ai, userName: '小明' });
        for (const part of ['9,000 則', '隔了 11 天', '聊到凌晨，是跟我', '通了 12 次電話', '見了 5 次面', '說了多少：「每一句我都回了。」',
            '我對你的感覺：「我慢慢信你了。」', '從「首次相處」走到了「穩定偏好」', '嘴硬的夜貓子', '「晚安」', '明年也叫我', 'Soren 的 2026 年度報告']) {
            expect(text).toContain(part);
        }
        for (const part of ['我回來了', '繃不住了', '吵了一架', '40', '8 月 27 日', '11 月 2 日', 'undefined', '用戶', '糯米']) expect(text).not.toContain(part);
        const long = yearReviewMemoryText({ numbers, ai: { ...ai, letter: '長'.repeat(1500), opening: '開'.repeat(120) }, userName: '小明' });
        expect(Array.from(long).length).toBeLessThanOrEqual(901);
    });

    it('節點：固定 id、臥室、帶來源與年份標籤，報告自己數記憶時認得出來', () => {
        const node = yearReviewMemoryNode({ charId: 'c1', year: 2026, text: 't', now: at(12, 28) });
        expect(node).toMatchObject({ id: 'year_review_memory_2026_c1', room: 'bedroom', origin: 'system', embedded: false, source: { kind: 'other', label: '2026 年度報告' } });
        expect(node.tags).toEqual(['年度報告', '2026']);
        expect(isYearReviewMemory(node)).toBe(true);
    });
});

describe('存法', () => {
    it('沒開宮殿寫進每日記憶，換掉舊的那條、不動別的；日子照故事時鐘', async () => {
        const clock = { timeOf: (m: { timestamp: number }) => m.timestamp, atFor: () => (ms: number) => ms - 20 * 86400000 };
        const { result, updateCharacter } = await save(char(), { clock });
        expect(result).toEqual({ status: 'saved', where: 'daily' });
        const { memories } = updateCharacter.mock.calls[0][1]({ memories: [{ id: 'other' }, { id: yearReviewMemoryId('c1', 2026) }] });
        expect(memories.map((m: { id: string }) => m.id)).toEqual(['other', 'year_review_memory_2026_c1']);
        expect(memories[1]).toMatchObject({ date: '2026-12-08', summary: expect.stringContaining('嘴硬的夜貓子'), mood: 'nostalgic' });
        expect(await MemoryNodeDB.getByCharId('c1')).toHaveLength(0);
    });

    it('開了宮殿但沒設 Embedding：排進待存記憶等設好再存', async () => {
        const { result, updateCharacter } = await save(char({ memoryPalaceEnabled: true }));
        expect(result.status).toBe('queued');
        expect(updateCharacter).not.toHaveBeenCalled();
        const pending = await PendingWriteDB.all();
        expect(pending).toHaveLength(1);
        expect(pending[0]).toMatchObject({ origin: 'year-review', key: 'year-review:2026:c1', charId: 'c1', label: '2026 年度報告' });
        expect(pending[0].nodes?.[0].id).toBe('year_review_memory_2026_c1');
        expect(storeMock).not.toHaveBeenCalled();
    });

    it('開了宮殿：存好就拿掉待存那筆；上一份的那條先刪掉', async () => {
        localStorage.setItem('os_memory_palace_config', JSON.stringify({ embedding: { baseUrl: 'https://emb', apiKey: 'e', model: 'em', dimensions: 8 } }));
        await MemoryNodeDB.save(yearReviewMemoryNode({ charId: 'c1', year: 2026, text: '上一份', now: at(12, 20) }));
        storeMock.mockResolvedValue({ c1: { stored: 1, skipped: 0, memories: [] } });
        const { result } = await save(char({ memoryPalaceEnabled: true }));
        expect(result).toEqual({ status: 'saved', where: 'palace' });
        expect(await MemoryNodeDB.getById('year_review_memory_2026_c1')).toBeUndefined();
        const [batches, llm] = storeMock.mock.calls[0];
        expect(batches[0]).toMatchObject({ charId: 'c1', memories: [expect.objectContaining({ id: 'year_review_memory_2026_c1' })] });
        expect(llm).toEqual(apiConfig);
        expect(await PendingWriteDB.all()).toHaveLength(0);
    });

    it('存不成：留在待存記憶等背景補', async () => {
        localStorage.setItem('os_memory_palace_config', JSON.stringify({ embedding: { baseUrl: 'https://emb', apiKey: 'e', model: 'em', dimensions: 8 } }));
        storeMock.mockResolvedValue({ c1: { stored: 0, skipped: 0, memories: [], error: '向量化沒成功' } });
        const { result } = await save(char({ memoryPalaceEnabled: true }));
        expect(result).toEqual({ status: 'queued', reason: '向量化沒成功' });
        const pending = await PendingWriteDB.all();
        expect(pending).toHaveLength(1);
        expect(pending[0].lastError).toContain('向量化沒成功');
    });
});
