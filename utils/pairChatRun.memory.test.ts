/**
 * 角色私聊的記憶（2026-12-23，Liora：三個漏洞一起補）：
 * - 停了三小時、還沒滿 100 行的那段先寫進兩邊的宮殿（只推 palaceThru，不動話題盒那條）
 * - 之後滿 100 行整理時，寫過的那段記憶不再重寫
 * - 私訊來回落下來之後也看一次要不要整理
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CharacterProfile, Message } from '../types';
import type { MemoryNode } from './memoryPalace/types';

const extractCalls: Array<{ ids: number[]; topics: boolean }> = [];
vi.mock('./memoryPalace/perspectiveExtraction', () => ({
    extractPerspectives: vi.fn(async (input: { messages: Message[]; owners: Array<{ id: string }>; topics?: boolean }) => {
        const ids = input.messages.map(m => m.id);
        extractCalls.push({ ids, topics: !!input.topics });
        // 每 10 行一條記憶（範圍照行的 id）
        const byOwner: Record<string, MemoryNode[]> = {};
        for (const o of input.owners) {
            byOwner[o.id] = [];
            for (let i = 0; i < ids.length; i += 10) {
                const part = ids.slice(i, i + 10);
                byOwner[o.id].push({ id: `${o.id}-${part[0]}`, content: `第${part[0]}到${part[part.length - 1]}行`, source: { kind: 'pair', firstMsgId: part[0], lastMsgId: part[part.length - 1] } } as unknown as MemoryNode);
            }
        }
        const topics = input.topics ? Object.fromEntries(input.owners.map(o => [o.id, `${o.id} 的重點`])) : {};
        return { byOwner, topics, coveredIds: ids };
    }),
}));
vi.mock('./dateSummaryPalace', async importOriginal => ({
    ...(await importOriginal<typeof import('./dateSummaryPalace')>()),
    resolveDatePalaceConfig: vi.fn((c: CharacterProfile) => (c.memoryPalaceEnabled ? { embedding: { baseUrl: 'e', model: 'e' }, llm: { baseUrl: 'l', apiKey: '', model: 'l' } } : null)),
}));
const stored: Array<{ charId: string; memories: MemoryNode[] }> = [];
vi.mock('./memoryPalace/pipeline', async importOriginal => ({
    ...(await importOriginal<typeof import('./memoryPalace/pipeline')>()),
    storeMemoriesForOwners: vi.fn(async (batches: Array<{ charId: string; memories: MemoryNode[] }>) => {
        for (const b of batches) stored.push({ charId: b.charId, memories: b.memories });
        return Object.fromEntries(batches.map(b => [b.charId, {}]));
    }),
}));
vi.mock('./memoryPalace/pendingWrites', async importOriginal => ({
    ...(await importOriginal<typeof import('./memoryPalace/pendingWrites')>()),
    queuePendingNodes: vi.fn(async () => 'pending-1'),
    releasePending: vi.fn(async () => {}),
    failPending: vi.fn(async () => {}),
}));
vi.mock('../components/bond/pairRun', () => ({ autoPairDiaries: vi.fn(async () => {}) }));

import { DB } from './db';
import { pairLineId, pairMessage, pairTranscript } from './pairLine';
import { setCharNameRegistry } from './charNameRegistry';
import { alreadyInPalace, archivePairIfNeeded, flushPairTail, PAIR_IDLE_FLUSH_MS, settleIdlePairLines } from './pairChatRun';
import { claimPairArchive, forgetPairMarks, notePairMarks, pairMarksFor, releasePairArchive } from './pairArchiveMarks';

const api = { baseUrl: 'https://x', apiKey: 'k', model: 'm' };
const HOUR = 60 * 60 * 1000;

const makeWorld = () => {
    const chars: Record<string, CharacterProfile> = {
        c1: { id: 'c1', name: '阿澈', memoryPalaceEnabled: true, phoneState: { records: [], contacts: [{ id: 'k1', name: '小雨', kind: 'real', linkedCharId: 'c2' }] } } as unknown as CharacterProfile,
        c2: { id: 'c2', name: '小雨', memoryPalaceEnabled: true, phoneState: { records: [], contacts: [{ id: 'k2', name: '阿澈', kind: 'real', linkedCharId: 'c1' }] } } as unknown as CharacterProfile,
    };
    const sync = () => setCharNameRegistry(Object.values(chars) as any);
    sync();
    const updateCharacter = (id: string, patch: (prev: CharacterProfile) => Partial<CharacterProfile>) => {
        chars[id] = { ...chars[id], ...patch(chars[id]) };
        sync();
    };
    const contact = (id: string) => chars[id].phoneState!.contacts![0];
    return { chars, updateCharacter, contact };
};

const pairId = pairLineId('c1', 'c2');
const addLines = async (from: number, count: number, at: number) => {
    for (let i = 0; i < count; i++) {
        await DB.saveMessage(pairMessage(pairId, (from + i) % 2 ? 'c2' : 'c1', `第${from + i}句`, at + i) as any);
    }
};

beforeEach(async () => {
    await DB.clearMessages(pairId).catch(() => {});
    extractCalls.length = 0;
    stored.length = 0;
    forgetPairMarks(pairId);
    // 記憶開頭寫「誰不在場」照角色認識的你的名字（沒線欄位的舊角色＝真實身份）
    await DB.saveUserProfile({ name: 'Liora' } as never);
});

describe('水位線', () => {
    it('兩邊取大的；記憶那條不會小於話題盒那條', () => {
        expect(pairMarksFor([{ archivedThru: 100 }, { archivedThru: 0, palaceThru: 30 }])).toEqual({ archivedThru: 100, palaceThru: 100 });
        expect(pairMarksFor([{ archivedThru: 0, palaceThru: 30 }, undefined])).toEqual({ archivedThru: 0, palaceThru: 30 });
    });
    it('剛推進的記一分鐘，刪改時忘掉', () => {
        notePairMarks('pair~x~y', { palaceThru: 40 }, 1000);
        expect(pairMarksFor([{}], 'pair~x~y', 2000).palaceThru).toBe(40);
        expect(pairMarksFor([{}], 'pair~x~y', 1000 + 61_000).palaceThru).toBe(0);
        notePairMarks('pair~x~y', { palaceThru: 40 }, 1000);
        forgetPairMarks('pair~x~y');
        expect(pairMarksFor([{}], 'pair~x~y', 2000).palaceThru).toBe(0);
    });
    it('同一對同時只整理一份', () => {
        expect(claimPairArchive('pair~x~y')).toBe(true);
        expect(claimPairArchive('pair~x~y')).toBe(false);
        releasePairArchive('pair~x~y');
        expect(claimPairArchive('pair~x~y')).toBe(true);
        releasePairArchive('pair~x~y');
    });
    it('整段落在寫過那段裡的記憶才算寫過；範圍不明的照留', () => {
        expect(alreadyInPalace({ lastMsgId: 30 }, 30)).toBe(true);
        expect(alreadyInPalace({ lastMsgId: 31 }, 30)).toBe(false);
        expect(alreadyInPalace({}, 30)).toBe(false);
        expect(alreadyInPalace({ lastMsgId: 5 }, 0)).toBe(false);
    });
});

describe('停下來先寫進宮殿', () => {
    it('停了三小時：還沒滿 100 行的那段寫兩邊的記憶，只推 palaceThru，話題盒不動', async () => {
        const w = makeWorld();
        const now = Date.now();
        await addLines(1, 30, now - 4 * HOUR);
        const mark = await flushPairTail({ a: w.chars.c1, b: w.chars.c2, api, updateCharacter: w.updateCharacter, now });
        expect(mark).toBe(30);
        expect(extractCalls).toEqual([{ ids: Array.from({ length: 30 }, (_, i) => i + 1), topics: false }]);
        await vi.waitFor(() => expect(stored.length).toBe(2));
        expect(stored.map(s => s.charId).sort()).toEqual(['c1', 'c2']);
        expect(stored[0].memories[0].content).toContain('私下聊的，「Liora」不在場');
        expect(w.contact('c1').palaceThru).toBe(30);
        expect(w.contact('c2').palaceThru).toBe(30);
        expect(w.contact('c1').archivedThru).toBeUndefined();
        expect(w.contact('c1').topicBox).toBeUndefined();
        // 再來一次：都寫過了，不送請求
        expect(await flushPairTail({ a: w.chars.c1, b: w.chars.c2, api, updateCharacter: w.updateCharacter, now })).toBe(0);
        expect(extractCalls).toHaveLength(1);
    });
    it('還在聊（沒停滿三小時）、或兩邊都沒開宮殿：不送請求', async () => {
        const w = makeWorld();
        const now = Date.now();
        await addLines(1, 10, now - PAIR_IDLE_FLUSH_MS + 60_000);
        expect(await flushPairTail({ a: w.chars.c1, b: w.chars.c2, api, updateCharacter: w.updateCharacter, now })).toBe(0);
        const off = { ...w.chars.c1, memoryPalaceEnabled: false } as CharacterProfile;
        const off2 = { ...w.chars.c2, memoryPalaceEnabled: false } as CharacterProfile;
        expect(await flushPairTail({ a: off, b: off2, api, updateCharacter: w.updateCharacter, now: now + 4 * HOUR })).toBe(0);
        expect(extractCalls).toHaveLength(0);
    });
    it('之後滿 100 行整理：寫話題盒、推 archivedThru，停下來時寫過的那段記憶不再重寫', async () => {
        const w = makeWorld();
        const now = Date.now();
        await addLines(1, 30, now - 10 * HOUR);
        await flushPairTail({ a: w.chars.c1, b: w.chars.c2, api, updateCharacter: w.updateCharacter, now });
        await vi.waitFor(() => expect(stored.length).toBe(2));
        stored.length = 0;
        await addLines(31, 75, now - HOUR);
        const msgs = await DB.getMessagesByCharId(pairId, true);
        const mark = await archivePairIfNeeded({ a: w.chars.c1, b: w.chars.c2, aFull: pairTranscript(msgs, 'c1'), api, updateCharacter: w.updateCharacter, fragments: false });
        expect(mark).toBe(100);
        expect(extractCalls[1]).toEqual({ ids: Array.from({ length: 100 }, (_, i) => i + 1), topics: true });
        await vi.waitFor(() => expect(stored.length).toBe(2));
        // 每 10 行一條：1～30 那三條寫過了，剩 31～100 的七條
        for (const s of stored) expect(s.memories.map(m => m.content)).toEqual(Array.from({ length: 7 }, (_, i) => `〔這是你跟「${s.charId === 'c1' ? '小雨' : '阿澈'}」私下聊的，「Liora」不在場〕第${31 + i * 10}到${40 + i * 10}行`));
        expect(w.contact('c1').archivedThru).toBe(100);
        expect(w.contact('c1').topicBox?.[0].text).toBe('c1 的重點');
        expect(w.contact('c2').topicBox?.[0].text).toBe('c2 的重點');
        // 剩下那 5 行等停下來再寫
        expect(pairMarksFor([w.contact('c1'), w.contact('c2')]).palaceThru).toBe(100);
    });
});

describe('背景掃線', () => {
    it('只看停下來的、兩位都在戲上的；看過沒事的不再整條讀', async () => {
        const w = makeWorld();
        const now = Date.now();
        await addLines(1, 12, now - 5 * HOUR);
        const run = () => settleIdlePairLines({
            characters: Object.values(w.chars), apiConfig: api, resolveApi: () => api, updateCharacter: w.updateCharacter, now,
        });
        expect(await run()).toBe(1);
        expect(w.contact('c1').palaceThru).toBe(12);
        expect(await run()).toBe(0);
        expect(extractCalls).toHaveLength(1);
        // 下戲的不跑
        const benched = { ...w.chars.c2, benchedAt: now } as CharacterProfile;
        await addLines(13, 3, now - 4 * HOUR);
        expect(await settleIdlePairLines({ characters: [w.chars.c1, benched], apiConfig: api, resolveApi: () => api, updateCharacter: w.updateCharacter, now })).toBe(0);
    });
    it('兩位都沒開宮殿的線不佔名額、不送請求', async () => {
        const w = makeWorld();
        const now = Date.now();
        await addLines(1, 12, now - 5 * HOUR);
        const off = Object.values(w.chars).map(c => ({ ...c, memoryPalaceEnabled: false }) as CharacterProfile);
        expect(await settleIdlePairLines({ characters: off, apiConfig: api, resolveApi: () => api, updateCharacter: w.updateCharacter, now: now + 1 })).toBe(0);
        expect(extractCalls).toHaveLength(0);
    });
});

describe('私訊來回落下來也看一次要不要整理', () => {
    it('本機的私訊來回、雲端落地都接了 settlePairLine', () => {
        const src = readFileSync(resolve(__dirname, 'sideMessageRun.ts'), 'utf8');
        expect(src.match(/settlePairLine\(/g)?.length).toBe(2);
    });
    it('OSContext 每幾分鐘掃一次', () => {
        const src = readFileSync(resolve(__dirname, '../context/OSContext.tsx'), 'utf8');
        expect(src).toContain('settleIdlePairLines');
    });
});
