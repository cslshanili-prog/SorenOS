import { beforeEach, describe, expect, it } from 'vitest';
import {
    apiErrorStatus, dateStreamApiKey, forgetDateStreamUnsupported, isDateStreamEnabled, isStreamRejection,
    markDateStreamUnsupported, setDateStreamEnabled, shouldStreamDate,
} from './dateStream';

const store = new Map<string, string>();
(globalThis as any).localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
};

const api = { baseUrl: 'https://relay.example/v1/', model: 'gemini-4-hydrogen' };

describe('dateStream', () => {
    beforeEach(() => store.clear());

    it('沒設就串流；見面設定關掉就不串流', () => {
        expect(isDateStreamEnabled()).toBe(true);
        expect(shouldStreamDate(api)).toBe(true);
        setDateStreamEnabled(false);
        expect(shouldStreamDate(api)).toBe(false);
        setDateStreamEnabled(true);
        expect(shouldStreamDate(api)).toBe(true);
    });

    it('記住不收串流的那組 API＋模型（網址結尾的 / 不算）', () => {
        markDateStreamUnsupported(api);
        expect(shouldStreamDate({ baseUrl: 'https://relay.example/v1', model: 'gemini-4-hydrogen' })).toBe(false);
        expect(shouldStreamDate({ ...api, model: 'other' })).toBe(true);
        forgetDateStreamUnsupported(api);
        expect(shouldStreamDate(api)).toBe(true);
        expect(dateStreamApiKey(api)).toBe('https://relay.example/v1|gemini-4-hydrogen');
    });

    it('只有還沒出字的 4xx（不含 401/403/408/429）才改成不串流重送', () => {
        expect(apiErrorStatus(new Error('API Error 400: stream not supported'))).toBe(400);
        expect(isStreamRejection(new Error('API Error 400: x'), false)).toBe(true);
        expect(isStreamRejection(new Error('API Error 422: x'), false)).toBe(true);
        expect(isStreamRejection(new Error('API Error 400: x'), true)).toBe(false);
        expect(isStreamRejection(new Error('API Error 401: x'), false)).toBe(false);
        expect(isStreamRejection(new Error('API Error 429: x'), false)).toBe(false);
        expect(isStreamRejection(new Error('API Error 502: x'), false)).toBe(false);
        expect(isStreamRejection(new Error('Failed to fetch'), false)).toBe(false);
        expect(isStreamRejection(new Error('API Error 400: x'), false, true)).toBe(false);
    });
});
