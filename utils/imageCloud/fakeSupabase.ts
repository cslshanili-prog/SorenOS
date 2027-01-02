/** 測試用的假 Supabase Storage：照真的端點回，存在記憶體裡。只給測試引用。 */
export interface FakeSupabase {
    files: Map<string, { blob: Blob; type: string }>;
    requests: Array<{ method: string; path: string; headers: Record<string, string> }>;
    /** 回一個 Response 就拿它當結果（模擬斷線就 throw），回 undefined 照正常走 */
    intercept?: (method: string, path: string) => Response | undefined;
    fetch: typeof fetch;
}
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

export function createFakeSupabase(opts: { bucket: string; key: string }): FakeSupabase {
    const fake: FakeSupabase = {
        files: new Map(), requests: [],
        fetch: (async (input: RequestInfo | URL, init: RequestInit = {}) => {
            const url = new URL(String(input));
            const method = init.method ?? 'GET';
            const path = url.pathname.replace('/storage/v1/object/', '');
            const headers = Object.fromEntries(new Headers(init.headers).entries());
            fake.requests.push({ method, path, headers });
            await new Promise(r => setTimeout(r, 0));
            const forced = fake.intercept?.(method, path);
            if (forced) return forced;
            if (headers.apikey !== opts.key) return json(401, { code: 'InvalidJWT', message: 'Invalid API key' });
            // 新式的 key 放進 Bearer 會被擋（官方文件）
            if (opts.key.startsWith('sb_') && headers.authorization) return json(400, { statusCode: '403', error: 'Unauthorized', message: 'Invalid Compact JWS' });
            if (method === 'POST' && path.startsWith('list/')) {
                if (path !== `list/${opts.bucket}`) return json(200, []);
                const { prefix, limit, offset } = JSON.parse(String(init.body)) as { prefix: string; limit: number; offset: number };
                const names = [...fake.files.keys()].filter(k => k.startsWith(`${prefix}/`)).sort().slice(offset, offset + limit);
                return json(200, names.map(k => ({ name: k.slice(prefix.length + 1), metadata: { size: fake.files.get(k)!.blob.size, mimetype: fake.files.get(k)!.type } })));
            }
            const own = path.replace(/^authenticated\//, '');
            if (!own.startsWith(opts.bucket)) return json(404, { code: 'NoSuchBucket', message: 'Bucket not found' });
            const file = own.slice(opts.bucket.length + 1);
            if (method === 'POST') {
                const blob = (init.body as FormData).get('') as Blob;
                fake.files.set(file, { blob: new Blob([await blob.arrayBuffer()], { type: blob.type }), type: blob.type });
                return json(200, { Key: own });
            }
            if (method === 'DELETE') {
                for (const p of (JSON.parse(String(init.body)) as { prefixes: string[] }).prefixes) fake.files.delete(p);
                return json(200, []);
            }
            const hit = fake.files.get(file);
            if (!hit) return json(400, { statusCode: '404', error: 'not_found', message: 'Object not found' });
            return new Response(await hit.blob.arrayBuffer(), { status: 200, headers: { 'content-type': hit.type } });
        }) as typeof fetch,
    };
    return fake;
}
