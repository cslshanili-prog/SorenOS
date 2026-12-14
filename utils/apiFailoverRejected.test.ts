import { describe, expect, it } from 'vitest';
import { mayBeRejectedStatus, rejectedKind } from './apiFailover';

// 2026-12-14 Liora：情緒／日程 API 回 400「Context window is full」，備援鏈排好了卻沒換
describe('對話的 400 類：裝不下、沒這個模型才換家', () => {
    const blanka = '{"error":{"message":"Context window is full. Reduce conversation history, system prompt, or tools.","type":"invalid_request_error"}}';

    it('上下文裝不下算 context（只換這一次）', () => {
        expect(rejectedKind('chat', 400, blanka)).toBe('context');
        expect(rejectedKind('chat', 400, '{"error":{"code":"context_length_exceeded","message":"This model\'s maximum context length is 128000 tokens"}}')).toBe('context');
        expect(rejectedKind('chat', 400, 'prompt is too long: 210000 tokens > 200000 maximum')).toBe('context');
        expect(rejectedKind('chat', 400, '{"error":{"message":"輸入超出模型上下文長度限制"}}')).toBe('context');
        expect(rejectedKind('chat', 413, '')).toBe('context');
    });

    it('沒有這個模型、沒有可用渠道算 model（換家並記冷卻）', () => {
        expect(rejectedKind('chat', 404, '{"error":{"message":"No endpoints found for anthropic/claude-x."}}')).toBe('model');
        expect(rejectedKind('chat', 400, '{"error":{"message":"The model `gpt-9` does not exist"}}')).toBe('model');
        expect(rejectedKind('chat', 503 as any, '无可用渠道')).toBeNull(); // 5xx 本來就換，不歸這裡
        expect(rejectedKind('chat', 400, '{"error":{"message":"当前分组 default 下对于模型 x 无可用渠道"}}')).toBe('model');
    });

    it('其他 400 照舊不換：格式錯、參數錯換誰都一樣', () => {
        expect(rejectedKind('chat', 400, '{"error":{"message":"Invalid value for temperature"}}')).toBeNull();
        expect(rejectedKind('chat', 400, '')).toBeNull();
        expect(rejectedKind('chat', 422, '{"detail":"messages: field required"}')).toBeNull();
    });

    it('只看對話：向量化、重排的 400 由 embedding.ts 自己逐條降級', () => {
        expect(mayBeRejectedStatus('embedding', 400)).toBe(false);
        expect(rejectedKind('embedding', 400, blanka)).toBeNull();
        expect(rejectedKind('rerank', 413, '')).toBeNull();
        expect(mayBeRejectedStatus('chat', 401)).toBe(false);
        expect(mayBeRejectedStatus(null, 400)).toBe(false);
    });
});
