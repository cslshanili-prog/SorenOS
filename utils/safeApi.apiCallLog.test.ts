import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    recordApiCall: vi.fn(),
}));

vi.mock('./apiCallLog', () => ({
    recordApiCall: mocks.recordApiCall,
    getApiCallAmbientContext: () => ({}),
}));

import { safeFetchJson } from './safeApi';

describe('safeFetchJson API log fallback', () => {
    beforeEach(() => {
        mocks.recordApiCall.mockReset();
        vi.restoreAllMocks();
    });

    it('records the parsed chat response without depending on Response.clone()', async () => {
        const responseBody = {
            model: 'backend-model',
            choices: [{ message: { role: 'assistant', content: 'ok' } }],
            usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
        };
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
            JSON.stringify(responseBody),
            { status: 200, headers: { 'content-type': 'application/json' } },
        ));
        const meta = { appName: '消息', purpose: '聊天回覆' };

        await safeFetchJson(
            'https://api.test/v1/chat/completions',
            { method: 'POST', body: JSON.stringify({ model: 'requested-model', messages: [{ role: 'user', content: 'hi' }] }) },
            0,
            0,
            meta,
        );

        expect(fetchMock).toHaveBeenCalledOnce();
        const requestInit = fetchMock.mock.calls[0][1] as RequestInit & { __sullyApiCallId?: string };
        expect(requestInit.__sullyApiCallId).toMatch(/^api-/);
        expect(mocks.recordApiCall).toHaveBeenCalledWith(expect.objectContaining({
            requestId: requestInit.__sullyApiCallId,
            ok: true,
            response: responseBody,
            meta,
        }));
    });

    it('200 的串流整條只有心跳：記成失敗並寫原因（攔截器那筆蓋不掉，見 apiCallLogMerge）', async () => {
        const enc = new TextEncoder();
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
            new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc.encode(': keepalive\n\n: keepalive\n\n')); c.close(); } }),
            { status: 200, headers: { 'content-type': 'text/event-stream' } },
        ));
        await expect(safeFetchJson(
            'https://api.test/v1/chat/completions',
            { method: 'POST', body: JSON.stringify({ model: 'm', stream: true, messages: [] }) },
            0, 0, { appName: '見面' }, { onDelta: () => {} },
        )).rejects.toThrow('API流式響應未返回有效數據');
        const requestInit = fetchMock.mock.calls[0][1] as RequestInit & { __sullyApiCallId?: string };
        expect(mocks.recordApiCall).toHaveBeenCalledWith(expect.objectContaining({
            requestId: requestInit.__sullyApiCallId,
            ok: false,
            status: 200,
            streamed: true,
            failure: expect.stringContaining('只收到2 行心跳'),
        }));
    });

    it('HTTP 錯誤也記下原因', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
            JSON.stringify({ error: { message: 'bad key' } }),
            { status: 401, headers: { 'content-type': 'application/json' } },
        ));
        await expect(safeFetchJson('https://api.test/v1/chat/completions', { method: 'POST', body: '{}' }, 0, 0)).rejects.toThrow('API Error 401');
        expect(mocks.recordApiCall).toHaveBeenCalledWith(expect.objectContaining({ ok: false, status: 401, failure: 'API Error 401: bad key' }));
    });

    it('網路層斷掉（沒拿到響應）不在這裡記，交給全局攔截器', async () => {
        vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
        await expect(safeFetchJson('https://api.test/v1/chat/completions', { method: 'POST', body: '{}' }, 0, 0)).rejects.toThrow('Failed to fetch');
        expect(mocks.recordApiCall).not.toHaveBeenCalled();
    });

    it('never retries a billable chat completion after a network failure', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

        await expect(safeFetchJson(
            'https://api.test/v1/chat/completions',
            { method: 'POST', body: JSON.stringify({ model: 'paid-model', messages: [] }) },
            2,
        )).rejects.toThrow('Failed to fetch');

        expect(fetchMock).toHaveBeenCalledOnce();
    });

    it('never retries a billable chat completion after a retryable HTTP status', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(
            JSON.stringify({ error: { message: 'upstream unavailable' } }),
            { status: 503, headers: { 'content-type': 'application/json' } },
        ));

        await expect(safeFetchJson(
            'https://api.test/v1/chat/completions',
            { method: 'POST', body: JSON.stringify({ model: 'paid-model', messages: [] }) },
            2,
        )).rejects.toThrow('API Error 503');

        expect(fetchMock).toHaveBeenCalledOnce();
    });
});
