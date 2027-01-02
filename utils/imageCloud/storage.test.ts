import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_BUCKET, isValidBucket, keyProblem, normalizeProjectUrl } from './config';
import { classifyStorageError, CloudError, createSupabaseStorage, setupSql, testStorage } from './supabaseStorage';
import { createFakeSupabase } from './fakeSupabase';
import { shouldAutoRun } from './auto';

const KEY = 'sb_publishable_abc';
const conf = (key = KEY) => ({ url: 'https://abc.supabase.co', key, bucket: DEFAULT_BUCKET });
const jwt = (role: string) => `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify({ role }))}.sig`;
afterEach(() => { vi.unstubAllGlobals(); });

describe('連線設定', () => {
    it('網址：照填的、少了 https、帶路徑、後台網址列都認；亂填的不認', () => {
        expect(normalizeProjectUrl(' https://abc.supabase.co/rest/v1/ ')).toBe('https://abc.supabase.co');
        expect(normalizeProjectUrl('abc.supabase.co')).toBe('https://abc.supabase.co');
        expect(normalizeProjectUrl('https://supabase.com/dashboard/project/abcdefghijklmnopqrst/settings/api')).toBe('https://abcdefghijklmnopqrst.supabase.co');
        for (const bad of ['', 'hello', 'http://']) expect(normalizeProjectUrl(bad)).toBeNull();
    });
    it('管理員用的 key 不收，publishable 和舊的 anon 可以', () => {
        expect(keyProblem(KEY)).toBeNull();
        expect(keyProblem(jwt('anon'))).toBeNull();
        expect(keyProblem('sb_secret_x')).toContain('管理員');
        expect(keyProblem(jwt('service_role'))).toContain('管理員');
        expect(keyProblem('sb_publishable_a b')).toContain('空白');
    });
    it('桶名擋掉會拼出別的 SQL 的字', () => {
        expect(isValidBucket('soren-images')).toBe(true);
        for (const bad of ["a'; drop table x", 'A', 'a b', '']) expect(isValidBucket(bad)).toBe(false);
        expect(setupSql('pics')).toContain("bucket_id = 'pics'");
        expect(setupSql('pics')).toContain("values ('pics', 'pics', false)");
    });
});

describe('Supabase Storage', () => {
    it('新式的 key 只放 apikey，舊式的兩個都帶', async () => {
        for (const key of [KEY, jwt('anon')]) {
            const fake = createFakeSupabase({ bucket: DEFAULT_BUCKET, key });
            vi.stubGlobal('fetch', fake.fetch);
            await testStorage(createSupabaseStorage(conf(key)));
            expect(fake.requests.map(r => r.method)).toEqual(['POST', 'GET', 'DELETE']);
            expect(fake.requests[0].headers['x-upsert']).toBe('true');
            expect(fake.requests.every(r => (r.headers.authorization === undefined) === key.startsWith('sb_'))).toBe(true);
            expect(fake.files.size).toBe(0);
        }
    });
    it('清單超過一頁會讀到底', async () => {
        const fake = createFakeSupabase({ bucket: DEFAULT_BUCKET, key: KEY });
        for (let i = 0; i < 1003; i++) fake.files.set(`images/b_${i}.jpg`, { blob: new Blob(['x']), type: 'image/jpeg' });
        vi.stubGlobal('fetch', fake.fetch);
        expect(await createSupabaseStorage(conf()).list()).toHaveLength(1003);
    });
    it('錯誤分得出是哪一種', () => {
        const kind = (status: number, body: unknown) => classifyStorageError(status, typeof body === 'string' ? body : JSON.stringify(body)).kind;
        expect(kind(401, { message: 'Invalid API key' })).toBe('auth');
        expect(kind(400, { statusCode: '403', error: 'Unauthorized', message: 'new row violates row-level security policy' })).toBe('policy');
        expect(kind(404, { code: 'NoSuchBucket', message: 'Bucket not found' })).toBe('bucket');
        expect(kind(400, { statusCode: '404', error: 'not_found', message: 'Object not found' })).toBe('notFound');
        expect(kind(400, { statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' })).toBe('tooLarge');
        expect(kind(402, 'exceed_egress_quota')).toBe('quota');
        expect(kind(540, 'Project paused')).toBe('paused');
        expect(kind(429, '')).toBe('busy');
        expect(kind(503, '<html>')).toBe('server');
    });
    it('連不上、等太久都算連不上', async () => {
        vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
        await expect(createSupabaseStorage(conf()).download('images/x.jpg')).rejects.toMatchObject({ kind: 'network' });
        vi.stubGlobal('fetch', (_: string, init: RequestInit) => new Promise((_r, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError')))));
        await expect(createSupabaseStorage(conf(), { timeoutMs: 5 }).download('images/x.jpg')).rejects.toBeInstanceOf(CloudError);
    });
});

describe('自動備份要不要跑', () => {
    const now = 1_000_000_000_000;
    it('有新圖就跑；沒有新圖一天對一次；剛失敗過先等', () => {
        expect(shouldAutoRun(now, { pending: 1, checkedAt: now, lastErrorAt: 0 })).toBe(true);
        expect(shouldAutoRun(now, { pending: 0, checkedAt: now - 3600_000, lastErrorAt: 0 })).toBe(false);
        expect(shouldAutoRun(now, { pending: 0, checkedAt: now - 21 * 3600_000, lastErrorAt: 0 })).toBe(true);
        expect(shouldAutoRun(now, { pending: 9, checkedAt: 0, lastErrorAt: now - 60_000 })).toBe(false);
    });
});
