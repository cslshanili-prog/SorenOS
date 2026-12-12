import { describe, expect, it } from 'vitest';
import {
    embeddingModelKey, embeddingPresetBlock, failoverRequestKind, identifySlot, isKeyRejected, normalizeBase,
    requestApiIdentity, rewriteRequestForApi, skipsFailover, slotsForRequestKind,
} from './apiFailover';
import { normalizeRetrievalFailover, removeRetrievalPreset, retrievalChain, retrievalPatch } from './retrievalFailover';
import type { RetrievalApiPreset } from '../types';

const SF = 'https://api.siliconflow.cn/v1';
const p = (id: string, extra: Partial<RetrievalApiPreset> = {}): RetrievalApiPreset => ({ id, name: id, baseUrl: SF, apiKey: `sk-${id}`, model: 'BAAI/bge-m3', dimensions: 1024, ...extra });

describe('認端點：向量化、重排跟對話分開', () => {
    it('三種端點', () => {
        expect(failoverRequestKind(`${SF}/chat/completions`)).toBe('chat');
        expect(failoverRequestKind(`${SF}/embeddings`)).toBe('embedding');
        expect(failoverRequestKind(`${SF}/rerank`)).toBe('rerank');
        expect(failoverRequestKind(`${SF}/models`)).toBeNull();
        expect(slotsForRequestKind('embedding')).toEqual(['embedding']);
        expect(slotsForRequestKind('chat')).not.toContain('embedding');
    });
    it('向量化請求也認得出是哪組 API', () => {
        expect(requestApiIdentity(`${SF}/embeddings`, { Authorization: 'Bearer sk-a' })).toEqual({ baseUrl: SF, apiKey: 'sk-a' });
    });
    it('ai.siliconflow.cn 跟 api.siliconflow.cn 當成同一家', () => {
        expect(normalizeBase('https://ai.siliconflow.cn/v1/')).toBe(normalizeBase(SF));
    });
    it('同一把 Key 的對話請求不會被認成向量化：攔截器只傳那一種的槽', () => {
        const api = { baseUrl: SF, apiKey: 'sk-a', model: 'x' };
        const chain = [{ presetId: 'b', name: 'b', baseUrl: SF, apiKey: 'sk-b', model: 'BAAI/bge-m3' }];
        expect(identifySlot(api, { embedding: api }, { embedding: chain })).toBe('embedding');
        expect(identifySlot(api, { chat: { ...api, baseUrl: 'https://other/v1' } }, { chat: [] })).toBeNull();
    });
});

describe('Key 被拒：向量化、重排換，對話不換', () => {
    it('401／403', () => {
        expect(isKeyRejected('embedding', 401)).toBe(true);
        expect(isKeyRejected('rerank', 403)).toBe(true);
        expect(isKeyRejected('chat', 401)).toBe(false);
        expect(isKeyRejected('embedding', 400)).toBe(false);
        expect(isKeyRejected(null, 401)).toBe(false);
    });
    it('測試連線帶旗子就不換家', () => {
        expect(skipsFailover({ __sullyNoFailover: true })).toBe(true);
        expect(skipsFailover({ method: 'POST' })).toBe(false);
        expect(skipsFailover(undefined)).toBe(false);
    });
});

describe('改寫向量化請求', () => {
    it('換網址和 Key，ai.siliconflow.cn 換成 api.', () => {
        const [url, init] = rewriteRequestForApi(`${SF}/embeddings`, { method: 'POST', body: JSON.stringify({ model: 'BAAI/bge-m3', input: ['x'] }) }, { baseUrl: SF },
            { baseUrl: 'https://ai.siliconflow.cn/v1', apiKey: 'sk-b', model: 'Pro/BAAI/bge-m3' });
        expect(url).toBe('https://api.siliconflow.cn/v1/embeddings');
        expect(new Headers(init.headers).get('Authorization')).toBe('Bearer sk-b');
        expect(JSON.parse(String(init.body))).toEqual({ model: 'Pro/BAAI/bge-m3', input: ['x'] });
    });
    it('對話請求不動網域', () => {
        const [url] = rewriteRequestForApi(`${SF}/chat/completions`, {}, { baseUrl: SF }, { baseUrl: 'https://ai.siliconflow.cn/v1', apiKey: 'k', model: 'm' });
        expect(url).toBe('https://ai.siliconflow.cn/v1/chat/completions');
    });
});

describe('向量化只收同模型同維度', () => {
    const cur = { model: 'BAAI/bge-m3', dimensions: 1024 };
    it('模型名只比最後一段', () => {
        expect(embeddingModelKey('Pro/BAAI/bge-m3')).toBe('bge-m3');
        expect(embeddingPresetBlock({ model: 'bge-m3', dimensions: 1024 }, cur)).toBeNull();
        expect(embeddingPresetBlock({ model: 'Pro/BAAI/BGE-M3' }, cur)).toBeNull();
    });
    it('不同模型、不同維度擋掉並說為什麼', () => {
        expect(embeddingPresetBlock({ model: 'Qwen/Qwen3-Embedding-8B', dimensions: 1024 }, cur)).toMatch(/模型不同/);
        expect(embeddingPresetBlock({ model: 'BAAI/bge-m3', dimensions: 768 }, cur)).toMatch(/維度不同/);
        expect(embeddingPresetBlock({ model: '' }, cur)).toMatch(/沒填模型/);
    });
    it('鏈裡對不上的自動跳過、照順序', () => {
        const cfg = { embeddingPresets: [p('a'), p('b', { model: 'text-embedding-3-small' }), p('c')], embeddingChain: ['c', 'b', 'a'] };
        expect(retrievalChain(cfg, 'embedding', cur).map(e => e.presetId)).toEqual(['c', 'a']);
    });
    it('重排什麼模型都行，沒填齊的跳過', () => {
        const cfg = { rerankPresets: [p('r1', { model: 'jina-reranker' }), p('r2', { apiKey: '' })], rerankChain: ['r1', 'r2'] };
        expect(retrievalChain(cfg, 'rerank', { model: 'BAAI/bge-reranker-v2-m3' }).map(e => e.presetId)).toEqual(['r1']);
    });
});

describe('存與還原', () => {
    it('沒有這幾格時一字不差', () => {
        expect(normalizeRetrievalFailover({})).toEqual({});
        expect(normalizeRetrievalFailover(undefined)).toEqual({});
    });
    it('壞掉的預設、指不到的 id、重複的 id 丟掉', () => {
        const out = normalizeRetrievalFailover({
            embeddingPresets: [p('a'), { name: 'x' } as unknown as RetrievalApiPreset, p('b', { dimensions: -3 })],
            embeddingChain: ['a', 'zz', 'a', 'b'],
        });
        expect(out.embeddingPresets?.map(x => x.id)).toEqual(['a', 'b']);
        expect(out.embeddingPresets?.[1].dimensions).toBeUndefined();
        expect(out.embeddingChain).toEqual(['a', 'b']);
    });
    it('刪預設順便從鏈裡拿掉', () => {
        const cfg = { rerankPresets: [p('a'), p('b')], rerankChain: ['b', 'a'] };
        expect(removeRetrievalPreset(cfg, 'rerank', 'b')).toEqual({ rerankPresets: [p('a')], rerankChain: ['a'] });
        expect(retrievalPatch('embedding', { chain: ['x'] })).toEqual({ embeddingChain: ['x'] });
    });
});
