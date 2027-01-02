import { afterEach, describe, expect, it, vi } from 'vitest';

import type { MemoryNode, RemoteVectorConfig } from './types';
import {
    INIT_SQL, bulkSetArchived, bulkSetRoom, deleteVector, fetchRemoteByRoom, getVectorCount,
    remoteVectorNotice, searchVectors, testConnection, upsertVector, upsertVectorBatch,
} from './supabaseVector';
import { wipeAllMemoryPalace } from './wipe';
import { isRetiringSupabaseKey, supabaseKeyKind } from '../supabaseKey';

// 雲端記憶（Supabase）的新舊兩代 key：新式只放 apikey，舊式兩個標頭都帶

const URL_ = 'https://abcdefghijklmnopqrst.supabase.co';
const NEW_KEY = 'sb_publishable_abc_123';
const OLD_KEY = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiJ9.c2ln-_x';

const config = (key: string, url = URL_): RemoteVectorConfig => ({ enabled: true, initialized: true, supabaseUrl: url, supabaseAnonKey: key });

const stubFetch = (status = 200, body: unknown = []) => {
    const seen: Record<string, string>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
        seen.push(Object.fromEntries(new Headers(init?.headers).entries()));
        return new Response(init?.method === 'HEAD' ? null : JSON.stringify(body), { status });
    }));
    return seen;
};

afterEach(() => { vi.unstubAllGlobals(); });

const node = {
    id: 'm1', charId: 'c1', content: 'x', room: 'bedroom', tags: [], importance: 5, mood: '', embedded: true,
    createdAt: 1, lastAccessedAt: 1, accessCount: 0,
} as unknown as MemoryNode;

const callEverything = async (c: RemoteVectorConfig) => {
    await testConnection(c);
    await upsertVector(c, 'm1', 'c1', [1], node, 1);
    await upsertVectorBatch(c, [{ memoryId: 'm1', charId: 'c1', vector: [1], node, dimensions: 1 }]);
    await searchVectors(c, [1], 'c1');
    await fetchRemoteByRoom(c, 'c1', 'bedroom');
    await bulkSetArchived(c, ['m1'], true);
    await bulkSetRoom(c, ['m1'], 'attic');
    await deleteVector(c, 'm1');
    await getVectorCount(c);
    await wipeAllMemoryPalace({ remoteConfig: c });
};

describe('帶 key 的方式', () => {
    it('新式 key：每一個請求都只放 apikey，頭尾空白拿掉', async () => {
        const seen = stubFetch();
        await callEverything(config(` ${NEW_KEY}\n`));
        expect(seen.length).toBe(11); // 九種請求各一次，清空那條先數再刪
        for (const h of seen) {
            expect(h.apikey).toBe(NEW_KEY);
            expect(h.authorization).toBeUndefined();
        }
    });

    it('舊式 key：照舊兩個都帶', async () => {
        const seen = stubFetch();
        await callEverything(config(OLD_KEY));
        expect(seen.length).toBe(11);
        for (const h of seen) {
            expect(h.apikey).toBe(OLD_KEY);
            expect(h.authorization).toBe(`Bearer ${OLD_KEY}`);
        }
    });

    it('認得出是哪一種；自己架的不算該換', () => {
        expect([NEW_KEY, 'sb_secret_x', OLD_KEY, 'abc'].map(supabaseKeyKind)).toEqual(['publishable', 'secret', 'legacy', 'unknown']);
        expect(isRetiringSupabaseKey(URL_, OLD_KEY)).toBe(true);
        expect(isRetiringSupabaseKey(`${URL_}/`, OLD_KEY)).toBe(true);
        expect(isRetiringSupabaseKey(URL_, NEW_KEY)).toBe(false);
        expect(isRetiringSupabaseKey('https://db.example.com', OLD_KEY)).toBe(false);
    });
});

describe('測試連接說得出是哪裡不對', () => {
    it('secret key 不送出去，直接說要換', async () => {
        const seen = stubFetch();
        const r = await testConnection(config('sb_secret_x'));
        expect(seen).toHaveLength(0);
        expect(r.ok).toBe(false);
        expect(r.message).toContain('publishable');
    });

    it('表沒開放給 key（42501）不說成 key 錯', async () => {
        stubFetch(401, { code: '42501', message: 'permission denied for table memory_vectors' });
        const r = await testConnection(config(NEW_KEY));
        expect(r).toMatchObject({ ok: true, tableExists: false });
        expect(r.message).toContain('初始化 SQL');
    });

    it('401：舊式 key 說要換，新式 key 說檢查', async () => {
        stubFetch(401, { message: 'Invalid API key' });
        expect((await testConnection(config(OLD_KEY))).message).toContain('舊式');
        expect((await testConnection(config(NEW_KEY))).message).not.toContain('舊式');
    });

    it('初始化 SQL 有把表和搜尋函數開放給 anon', () => {
        expect(INIT_SQL).toMatch(/grant select, insert, update, delete on table memory_vectors to anon/);
        expect(INIT_SQL).toMatch(/grant execute on function match_vectors\(vector, text, float, int\) to anon/);
    });
});

describe('開 App 時的提醒', () => {
    const DAY = 86_400_000;
    const base = { url: URL_, key: OLD_KEY, localCount: 100, remoteCount: 100, remindedAt: 0, now: 100 * DAY };
    it('舊式 key 還能用：一週提醒一次', () => {
        expect(remoteVectorNotice(base)?.aboutKey).toBe(true);
        expect(remoteVectorNotice({ ...base, remindedAt: 94 * DAY })).toBeNull();
        expect(remoteVectorNotice({ ...base, remindedAt: 93 * DAY })?.aboutKey).toBe(true);
    });
    it('舊式 key 已經讀不到：每次都說換 key，不叫人去同步', () => {
        const n = remoteVectorNotice({ ...base, remoteCount: 0, remindedAt: 100 * DAY });
        expect(n?.text).toContain('publishable');
        expect(n?.text).not.toContain('同步');
    });
    it('新式 key：照原本的，遠程少很多才提醒同步', () => {
        expect(remoteVectorNotice({ ...base, key: NEW_KEY })).toBeNull();
        expect(remoteVectorNotice({ ...base, key: NEW_KEY, remoteCount: 10 })?.text).toContain('同步');
    });
});
