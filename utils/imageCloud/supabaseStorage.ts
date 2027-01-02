// Supabase Storage 的最小客戶端：上傳、下載、列清單、刪自己換掉的舊檔。
// 請求的樣子照官方 @supabase/storage-js（2.121）：Blob 用 FormData 送，帶 x-upsert。
// 不裝整包 SDK，只用得到這四個端點。

import { QUIET_FAILURE_FLAG } from '../networkFailureDiagnosis';
import type { ImageCloudConfig } from './config';

export type CloudErrorKind =
    | 'auth' | 'policy' | 'bucket' | 'notFound' | 'tooLarge' | 'quota' | 'paused' | 'busy' | 'server' | 'network' | 'unknown';

const MESSAGE: Record<CloudErrorKind, string> = {
    auth: 'key 不對，或這把 key 已經停用了。',
    policy: '雲端不讓我寫：那段 SQL 還沒跑，或儲存桶的名字跟 SQL 裡的不一樣。',
    bucket: '找不到這個儲存桶：那段 SQL 還沒跑，或名字打錯了。',
    notFound: '雲端沒有這張圖。',
    tooLarge: '這張圖超過雲端的單檔上限。',
    quota: '你的 Supabase 這個月的額度用完了（空間或流量），要等下個月或升級方案才能再傳、再讀。',
    paused: '這個 Supabase 專案被暫停了。到後台打開專案按「Resume project」，裡面的圖都還在。',
    busy: '雲端現在太忙，等一下再試。',
    server: '雲端那邊出錯了，等一下再試。',
    network: '連不上雲端，看看網路，或專案網址對不對。',
    unknown: '雲端回了看不懂的錯誤。',
};

export class CloudError extends Error {
    constructor(readonly kind: CloudErrorKind, readonly detail = '') {
        super(kind === 'unknown' && detail ? `${MESSAGE.unknown}（${detail.slice(0, 120)}）` : MESSAGE[kind]);
        this.name = 'CloudError';
    }
    /** 再試一次可能會好的 */
    get retryable(): boolean { return this.kind === 'busy' || this.kind === 'server' || this.kind === 'network'; }
    /** 整批都不用再試的：換下一張也一樣 */
    get fatal(): boolean { return ['auth', 'policy', 'bucket', 'quota', 'paused'].includes(this.kind); }
}

/** HTTP 狀態＋回應內容 → 哪一種錯。Storage 有時 HTTP 給 400、真正的狀態寫在 body 的 statusCode。 */
export function classifyStorageError(status: number, body: string): CloudError {
    let code = '';
    let message = body;
    let inner = status;
    try {
        const json = JSON.parse(body) as { code?: unknown; error?: unknown; message?: unknown; statusCode?: unknown };
        code = String(json.code ?? json.error ?? '');
        message = String(json.message ?? json.error ?? '');
        const n = Number(json.statusCode);
        if (status === 400 && Number.isInteger(n) && n >= 400) inner = n;
    } catch { /* 不是 JSON，照原文看 */ }
    const text = `${code} ${message}`;
    const detail = `${inner} ${message}`.trim();
    if (inner === 540 || /project.{0,20}paused/i.test(text)) return new CloudError('paused', detail);
    if (inner === 402 || /exceed\w*.{0,30}quota|quota.{0,30}exceed/i.test(text)) return new CloudError('quota', detail);
    if (inner === 413 || /EntityTooLarge|maximum allowed size/i.test(text)) return new CloudError('tooLarge', detail);
    if (/NoSuchBucket|bucket not found/i.test(text)) return new CloudError('bucket', detail);
    if (/row-level security|AccessDenied/i.test(text)) return new CloudError('policy', detail);
    if (inner === 401 || /InvalidJWT|invalid.{0,20}(jwt|api key|signature)|jws|No API key/i.test(text)) return new CloudError('auth', detail);
    if (inner === 403) return new CloudError('policy', detail);
    if (inner === 404 || /NoSuchKey|not.?found/i.test(text)) return new CloudError('notFound', detail);
    if (inner === 429) return new CloudError('busy', detail);
    if (inner >= 500) return new CloudError('server', detail);
    return new CloudError('unknown', detail);
}

export interface CloudFile { path: string; size: number; type: string }

const TIMEOUT_MS = 60_000;
const LIST_PAGE = 1000;
/** 圖片都放在這個資料夾下，用戶自己在桶裡放別的東西也不會混到 */
export const CLOUD_FOLDER = 'images';

/** 新式的 key（sb_publishable_…）不是 JWT，只能放 apikey；舊式的兩個都要帶。 */
export function authHeaders(key: string): Record<string, string> {
    return key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
}

export function createSupabaseStorage(config: Pick<ImageCloudConfig, 'url' | 'key' | 'bucket'>, opts: { timeoutMs?: number } = {}) {
    const base = `${config.url}/storage/v1/object`;
    const headers = authHeaders(config.key);

    const send = async (url: string, init: RequestInit): Promise<Blob> => {
        const abort = new AbortController();
        const timer = setTimeout(() => abort.abort(), opts.timeoutMs ?? TIMEOUT_MS);
        try {
            const res = await fetch(url, { ...init, signal: abort.signal, headers: { ...headers, ...(init.headers as Record<string, string>) }, [QUIET_FAILURE_FLAG]: true } as RequestInit);
            if (!res.ok) throw classifyStorageError(res.status, await res.text().catch(() => ''));
            // 內容在計時器裡讀完：標頭到了、內容卡住一樣算逾時
            return await res.blob();
        } catch (e) {
            if (e instanceof CloudError) throw e;
            throw new CloudError('network', e instanceof Error ? e.message : String(e));
        } finally {
            clearTimeout(timer);
        }
    };

    return {
        async upload(path: string, blob: Blob): Promise<void> {
            const form = new FormData();
            form.append('cacheControl', '31536000');
            form.append('', blob);
            await send(`${base}/${config.bucket}/${path}`, { method: 'POST', body: form, headers: { 'x-upsert': 'true' } });
        },

        async download(path: string): Promise<Blob> {
            return send(`${base}/authenticated/${config.bucket}/${path}`, { method: 'GET' });
        },

        /** 雲端現在有哪些圖。一頁一頁讀到底。 */
        async list(): Promise<CloudFile[]> {
            const files: CloudFile[] = [];
            for (let offset = 0; ; offset += LIST_PAGE) {
                const body = await send(`${base}/list/${config.bucket}`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ prefix: CLOUD_FOLDER, limit: LIST_PAGE, offset, sortBy: { column: 'name', order: 'asc' } }),
                });
                const rows = JSON.parse(await body.text()) as Array<{ name?: string; metadata?: { size?: number; mimetype?: string } | null }>;
                if (!Array.isArray(rows)) throw new CloudError('unknown', '清單格式不對');
                for (const row of rows) {
                    // 資料夾沒有 metadata
                    if (!row?.name || !row.metadata) continue;
                    files.push({ path: `${CLOUD_FOLDER}/${row.name}`, size: Number(row.metadata.size) || 0, type: row.metadata.mimetype || '' });
                }
                if (rows.length < LIST_PAGE) return files;
            }
        },

        async remove(paths: string[]): Promise<void> {
            if (!paths.length) return;
            await send(`${base}/${config.bucket}`, {
                method: 'DELETE',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ prefixes: paths }),
            });
        },
    };
}

export type CloudStorage = ReturnType<typeof createSupabaseStorage>;

/**
 * 用戶貼進 SQL Editor 跑一次的那段：開一個私人的儲存桶，只准這把 key 碰這一個桶。
 * 重跑不會出錯。桶名已經過 isValidBucket，不會拼出別的 SQL。
 */
export const setupSql = (bucket: string): string => `-- 給 Soren 放圖片的儲存桶，設成不公開；可以重複執行
insert into storage.buckets (id, name, public)
values ('${bucket}', '${bucket}', false)
on conflict (id) do update set public = false;

drop policy if exists "${bucket} read" on storage.objects;
drop policy if exists "${bucket} add" on storage.objects;
drop policy if exists "${bucket} replace" on storage.objects;
drop policy if exists "${bucket} remove" on storage.objects;

create policy "${bucket} read" on storage.objects
  for select to anon using (bucket_id = '${bucket}');
create policy "${bucket} add" on storage.objects
  for insert to anon with check (bucket_id = '${bucket}');
create policy "${bucket} replace" on storage.objects
  for update to anon using (bucket_id = '${bucket}') with check (bucket_id = '${bucket}');
create policy "${bucket} remove" on storage.objects
  for delete to anon using (bucket_id = '${bucket}');
`;

/** 測試連線：真的傳一個小檔、讀回來對一次、再刪掉。過了才代表搬得上去也搬得回來。 */
export async function testStorage(storage: CloudStorage): Promise<void> {
    const path = `${CLOUD_FOLDER}/_soren_test_${Date.now().toString(36)}.txt`;
    const text = `soren ${Date.now()}`;
    await storage.upload(path, new Blob([text], { type: 'text/plain' }));
    const back = await (await storage.download(path)).text();
    if (back !== text) throw new CloudError('unknown', '讀回來的內容跟傳上去的不一樣');
    await storage.remove([path]);
}
