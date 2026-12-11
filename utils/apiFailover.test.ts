import { afterEach, describe, expect, it } from 'vitest';
import {
    __resetFailoverState, apiCooldownMinutes, applyFailoverOverride, describeSwitch, failoverInit, failureReason, presetNameForRequest, requestModelOf, identifySlot, isUserAbort, isApiDown, isFailoverWorthy, isQuotaExhausted, mayBeQuotaStatus, preferredSlotForApp, markApiDown, nextCandidates,
    requestApiIdentity, rewriteRequestForApi, sameApi, setFailoverOverride, shouldToastSwitch, type ChainEntry,
} from './apiFailover';
import { buildCharChatCredRow, buildCharEmotionCredRow, buildCharMemoryCredRow } from './amsgLlmCredentials';

// API 備援鏈（plans/api-center-failover.md 第 2 批）

const A: ChainEntry = { presetId: 'a', name: '甲家', baseUrl: 'https://a.example/v1', apiKey: 'k-a', model: 'm-a' };
const B: ChainEntry = { presetId: 'b', name: '乙家', baseUrl: 'https://b.example/v1/', apiKey: 'k-b', model: 'm-b' };
const C: ChainEntry = { presetId: 'c', name: '丙家', baseUrl: 'https://c.example/v1', apiKey: 'k-c', model: 'm-c' };
const MAIN = { baseUrl: 'https://main.example/v1', apiKey: 'k-main', model: 'm-main' };

afterEach(() => __resetFailoverState());

describe('什麼算掛', () => {
    it('網路錯、408、429、5xx 換；4xx 其他（含 401／403）不換', () => {
        expect(isFailoverWorthy(undefined, true)).toBe(true);
        expect(isFailoverWorthy(408)).toBe(true);
        expect(isFailoverWorthy(429)).toBe(true);
        expect(isFailoverWorthy(502)).toBe(true);
        expect(isFailoverWorthy(401)).toBe(false);
        expect(isFailoverWorthy(403)).toBe(false);
        expect(isFailoverWorthy(400)).toBe(false);
        expect(isFailoverWorthy(200)).toBe(false);
        expect(isFailoverWorthy(undefined)).toBe(false);
    });
});

describe('用戶自己按停不算掛', () => {
    it('AbortController.abort() 不帶理由：是用戶按停；逾時（帶理由的中止）不是', () => {
        const stopped = new AbortController(); stopped.abort();
        expect(isUserAbort(new DOMException('aborted', 'AbortError'))).toBe(true);
        expect(isUserAbort(new TypeError('Failed to fetch'), stopped.signal)).toBe(true);
        const timedOut = new AbortController(); timedOut.abort(new Error('timeout 60000ms'));
        expect(isUserAbort(new Error('timeout 60000ms'), timedOut.signal)).toBe(false);
        expect(isUserAbort(new TypeError('Failed to fetch'))).toBe(false);
        expect(isUserAbort(new TypeError('Failed to fetch'), new AbortController().signal)).toBe(false);
        expect(isUserAbort(null, stopped.signal)).toBe(true);
    });
    it('換家重發：逾時中止過的 signal 拿掉，還活著的留著，其他欄位不動', () => {
        const dead = new AbortController(); dead.abort(new Error('timeout 1ms'));
        const live = new AbortController();
        expect(failoverInit({ method: 'POST', body: '{}', signal: dead.signal })).toEqual({ method: 'POST', body: '{}' });
        const kept = { method: 'POST', signal: live.signal };
        expect(failoverInit(kept)).toBe(kept);
        expect(failoverInit(undefined)).toBeUndefined();
    });
});

describe('認請求、認槽', () => {
    it('從 URL 和 Authorization 認出打給哪組；尾斜線、大小寫不計較', () => {
        expect(requestApiIdentity('https://a.example/v1/chat/completions', { Authorization: 'Bearer k-a' })).toEqual({ baseUrl: 'https://a.example/v1', apiKey: 'k-a' });
        expect(requestApiIdentity('https://a.example/v1/chat/completions?x=1', new Headers({ authorization: 'Bearer k-a' }))).toEqual({ baseUrl: 'https://a.example/v1', apiKey: 'k-a' });
        expect(requestApiIdentity('https://a.example/v1/models', {})).toBeNull();
        expect(sameApi({ baseUrl: 'https://B.example/v1/', apiKey: 'k-b' }, B)).toBe(true);
        expect(sameApi(A, B)).toBe(false);
    });
    it('主用的先認、鏈裡的也認；都對不上回 null', () => {
        const slots = { chat: MAIN, meter: A, memory: null, amsg: null };
        const chains = { chat: [B, C], meter: [C] };
        expect(identifySlot(MAIN, slots, chains)).toBe('chat');
        expect(identifySlot(A, slots, chains)).toBe('meter');
        expect(identifySlot(B, slots, chains)).toBe('chat');
        expect(identifySlot({ baseUrl: 'https://x.example/v1', apiKey: 'k' }, slots, chains)).toBeNull();
    });
    it('朋友圈跟主 API 同一組：朋友圈的請求用朋友圈那條鏈；好幾個槽同一組時先挑排了鏈的（2026-12-11）', () => {
        // 主 API 沒排鏈、朋友圈排了
        const chains = { chat: [], moments: [B] };
        expect(identifySlot(MAIN, { chat: MAIN, moments: MAIN }, chains)).toBe('moments');
        expect(identifySlot(MAIN, { chat: MAIN, moments: MAIN }, chains, preferredSlotForApp('朋友圈'))).toBe('moments');
        // 兩邊都排了：朋友圈的請求用朋友圈的，別的照舊先認主 API
        const both = { chat: [C], moments: [B] };
        expect(identifySlot(MAIN, { chat: MAIN, moments: MAIN }, both, preferredSlotForApp('朋友圈'))).toBe('moments');
        expect(identifySlot(MAIN, { chat: MAIN, moments: MAIN }, both, preferredSlotForApp('聊天'))).toBe('chat');
        // 朋友圈槽沒另外設 API（用主 API 發）：朋友圈那條鏈照樣是它的備援
        expect(identifySlot(MAIN, { chat: MAIN, moments: null }, { chat: [], moments: [B] }, 'moments')).toBe('moments');
        // 朋友圈槽設了別的 API、這條請求不是它的：不硬套
        expect(identifySlot(MAIN, { chat: MAIN, moments: A }, { chat: [C], moments: [B] }, 'moments')).toBe('chat');
    });
});

describe('額度用完', () => {
    it('402 一律算；401／403 要回應寫著額度、餘額才算；單純 Key 錯不算', () => {
        const body = JSON.stringify({ error: { code: 'insufficient_user_quota', message: '余额或额度不足；模型：[WY]auto-gemini', type: 'upstream_error' } });
        expect(isQuotaExhausted(403, body)).toBe(true);
        expect(isQuotaExhausted(401, '{"error":{"message":"You exceeded your current quota"}}')).toBe(true);
        expect(isQuotaExhausted(403, '帳戶餘額不足，請充值')).toBe(true);
        expect(isQuotaExhausted(402, '')).toBe(true);
        expect(isQuotaExhausted(401, '{"error":{"message":"Invalid API key"}}')).toBe(false);
        expect(isQuotaExhausted(403, '{"error":{"message":"forbidden"}}')).toBe(false);
        expect(isQuotaExhausted(400, body)).toBe(false);
        expect(mayBeQuotaStatus(403)).toBe(true);
        expect(mayBeQuotaStatus(500)).toBe(false);
    });
});

describe('冷卻與候選', () => {
    it('掛掉的跳過、剛失敗的跳過、沒填齊的跳過；冷卻到了又回來', () => {
        markApiDown(B, 1000);
        expect(isApiDown(B, 1000 + 60_000)).toBe(true);
        expect(apiCooldownMinutes(B, 1000 + 60_000)).toBe(4);
        expect(nextCandidates([A, B, C, { ...C, presetId: 'd', name: '空', apiKey: '' }], A, 1000 + 60_000).map(e => e.presetId)).toEqual(['c']);
        expect(nextCandidates([A, B, C], A, 1000 + 6 * 60_000).map(e => e.presetId)).toEqual(['b', 'c']);
    });
    it('換家記號：冷卻期內問到同一組就給換到的那家，別組不動；同槽同天只 toast 一次', () => {
        setFailoverOverride('meter', A, B, 1000);
        expect(applyFailoverOverride('meter', A, 2000)).toEqual(B);
        expect(applyFailoverOverride('meter', C, 2000)).toEqual(C);
        expect(applyFailoverOverride('chat', A, 2000)).toEqual(A);
        expect(applyFailoverOverride('meter', A, 1000 + 6 * 60_000)).toEqual(A);
        expect(shouldToastSwitch('meter', '2026-11-18')).toBe(true);
        expect(shouldToastSwitch('meter', '2026-11-18')).toBe(false);
        expect(shouldToastSwitch('meter', '2026-11-19')).toBe(true);
    });
});

describe('改寫請求', () => {
    it('URL 前綴、Authorization、body.model 一起換；別的頭和欄位不動', () => {
        const [url, init] = rewriteRequestForApi('https://a.example/v1/chat/completions', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer k-a' }, body: JSON.stringify({ model: 'm-a', messages: [{ role: 'user', content: 'hi' }], stream: true }) }, A, B);
        expect(url).toBe('https://b.example/v1/chat/completions');
        expect((init.headers as Headers).get('Authorization')).toBe('Bearer k-b');
        expect((init.headers as Headers).get('Content-Type')).toBe('application/json');
        expect(JSON.parse(init.body as string)).toEqual({ model: 'm-b', messages: [{ role: 'user', content: 'hi' }], stream: true });
        expect(describeSwitch('chat', { baseUrl: A.baseUrl, name: '甲家' }, B)).toBe('主 API：甲家 → 乙家');
    });
});

describe('雲端憑據行跟著換', () => {
    it('主 API 換過家：chat 行指到換到的那家；記憶、情緒同理', () => {
        const now = Date.now();
        setFailoverOverride('chat', MAIN, B, now);
        expect(buildCharChatCredRow({ id: 'c1' }, { enabled: true } as any, MAIN)?.value.primaryModel).toBe('m-b');
        setFailoverOverride('memory', A, C, now);
        expect(buildCharMemoryCredRow('c1', A)?.value.primaryModel).toBe('m-c');
        setFailoverOverride('meter', A, B, now);
        expect(buildCharEmotionCredRow('c1', undefined, { ...MAIN, meterApi: A })?.value.primaryModel).toBe('m-b');
        // 角色自己設的情緒 API 不是全局槽，照角色的
        expect(buildCharEmotionCredRow('c1', C, { ...MAIN, meterApi: A })?.value.primaryModel).toBe('m-c');
    });
});

describe('換家紀錄認對是哪一個（2026-12-06 用戶回報：同一家同一把 Key 的別的預設被冒名）', () => {
    const relay = { baseUrl: 'https://api.relay.test/v1', apiKey: 'sk-same' };
    const presets = [
        { name: 'JzK-s5', config: { ...relay, model: 's5' } },
        { name: '我的主 API', config: { ...relay, model: 'model-a' } },
    ];

    it('預設名字要 URL、Key、model 都對上', () => {
        expect(presetNameForRequest(presets, relay, 'model-a')).toBe('我的主 API');
        expect(presetNameForRequest(presets, relay, 's5')).toBe('JzK-s5');
        // 同一家同一把 Key、沒有存成預設的模型：認不出就是認不出，不拿別的預設的名字
        expect(presetNameForRequest(presets, relay, 'model-x')).toBeUndefined();
        expect(presetNameForRequest(presets, { ...relay, apiKey: 'other' }, 'model-a')).toBeUndefined();
    });

    it('認不出名字時寫網址和模型', () => {
        const B = { presetId: 'b', name: '乙家', baseUrl: 'https://b.test/v1', apiKey: 'k', model: 'mb' };
        expect(describeSwitch('chat', { baseUrl: relay.baseUrl, model: 'model-x' }, B)).toBe('主 API：https://api.relay.test/v1（model-x） → 乙家');
        expect(describeSwitch('chat', { baseUrl: relay.baseUrl, name: '我的主 API', model: 'model-a' }, B)).toBe('主 API：我的主 API → 乙家');
    });

    it('請求體的 model', () => {
        expect(requestModelOf(JSON.stringify({ model: 'model-a', messages: [] }))).toBe('model-a');
        expect(requestModelOf('not json')).toBe('');
        expect(requestModelOf(undefined)).toBe('');
    });

    it('換家的原因：HTTP 狀態、逾時、網路錯', () => {
        expect(failureReason(503)).toBe('HTTP 503');
        expect(failureReason(undefined, Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }))).toBe('逾時（signal timed out）');
        expect(failureReason(undefined, new Error('timeout after 120000ms'))).toBe('逾時（timeout after 120000ms）');
        expect(failureReason(undefined, new TypeError('Failed to fetch'))).toBe('網路錯誤（Failed to fetch）');
    });
});
