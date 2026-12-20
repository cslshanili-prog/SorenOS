import { afterEach, describe, expect, it } from 'vitest';
import {
    __resetFailoverState, apiCooldownMinutes, applyFailoverOverride, describeSwitch, failoverInit, failureReason, failureScope, getFailoverOverride, presetNameForRequest, requestModelOf, identifySlot, isUserAbort, isApiDown, isFailoverWorthy, isQuotaExhausted, mayBeQuotaStatus, preferredSlotForApp, markApiDown, markApiUp, nextCandidates,
    requestApiIdentity, rewriteRequestForApi, sameApi, sameApiModel, setFailoverOverride, shouldToastSwitch, type ChainEntry,
    FAILOVER_COOLDOWN_STEPS_MS, FAILOVER_STREAK_GAP_MS, noteOriginDown,
    apiFingerprint, chainFromPresetIds, clearFailoverStay, downScopeOf, failoverModeOf, failoverStayFor, getFailoverStays, hasFailoverStayFor, reconcileFailoverStays, setFailoverStay, stayCandidates,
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

describe('冷卻分範圍：整把 Key／只是那個模型（2026-12-19 網友回報：沒排進鏈的預設整排亮「剛掛過」「正在代班」）', () => {
    const relay = { baseUrl: 'https://api.relay.test/v1', apiKey: 'sk-same' };
    const X: ChainEntry = { presetId: 'x', name: '中轉-大模型', ...relay, model: 'big' };
    const Y: ChainEntry = { presetId: 'y', name: '中轉-小模型', ...relay, model: 'small' };
    const now = 1_000_000;

    it('什麼失敗冷卻哪個範圍：連不上、額度、401／402／403 整把 Key；429、5xx、408、逾時、沒這個模型只躲那個模型', () => {
        expect(failureScope({ err: new TypeError('Failed to fetch') })).toBe('key');
        expect(failureScope({ err: new Error('timeout after 120000ms') })).toBe('model');
        expect(failureScope({ err: Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }) })).toBe('model');
        expect(failureScope({ status: 503 })).toBe('model');
        expect(failureScope({ status: 429 })).toBe('model');
        expect(failureScope({ status: 408 })).toBe('model');
        expect(failureScope({ status: 404 })).toBe('model');
        expect(failureScope({ status: 403, quota: true })).toBe('key');
        expect(failureScope({ status: 402 })).toBe('key');
        expect(failureScope({ status: 401, keyRejected: true })).toBe('key');
    });

    it('網址、Key、模型都對上才算同一個；開思考加的 -thinking 不算另一個模型', () => {
        expect(sameApiModel(X, { ...relay, model: 'big' })).toBe(true);
        expect(sameApiModel(X, Y)).toBe(false);
        expect(sameApi(X, Y)).toBe(true);
        expect(sameApiModel(X, { ...relay, model: 'big-thinking' })).toBe(true);
        expect(sameApiModel(X, { ...relay, apiKey: 'other', model: 'big' })).toBe(false);
    });

    it('只是那個模型 503：同一家的別的模型不算冷卻、照樣排得進候選', () => {
        markApiDown(X, now, 5 * 60_000, 'model');
        expect(isApiDown(X, now + 1)).toBe(true);
        expect(isApiDown({ ...relay, model: 'big-thinking' }, now + 1)).toBe(true);
        expect(isApiDown(Y, now + 1)).toBe(false);
        expect(isApiDown(relay, now + 1)).toBe(false);
        expect(apiCooldownMinutes(X, now + 1)).toBe(5);
        expect(apiCooldownMinutes(Y, now + 1)).toBe(0);
        // 鏈裡排了同一家的別的模型：以前被當成「剛失敗的那家」跳過，現在輪得到
        expect(nextCandidates([X, Y, C], X, now + 1).map(e => e.presetId)).toEqual(['y', 'c']);
    });

    it('整把 Key 不能用（連不上、額度用完）：同一把 Key 的模型一起躲', () => {
        markApiDown(X, now, 5 * 60_000, 'key');
        expect(isApiDown(Y, now + 1)).toBe(true);
        expect(apiCooldownMinutes(Y, now + 1)).toBe(5);
        expect(nextCandidates([X, Y, C], X, now + 1).map(e => e.presetId)).toEqual(['c']);
        // 冷卻到了就回來
        expect(nextCandidates([X, Y, C], X, now + 6 * 60_000).map(e => e.presetId)).toEqual(['y', 'c']);
    });

    it('讀不出原請求的模型：只能整把 Key 記、整把 Key 跳過', () => {
        markApiDown(relay, now, 5 * 60_000, 'model');
        expect(isApiDown(Y, now + 1)).toBe(true);
        __resetFailoverState();
        expect(nextCandidates([X, Y, C], relay, now).map(e => e.presetId)).toEqual(['c']);
    });

    it('打通了：清掉那把 Key 和那個模型的冷卻', () => {
        markApiDown(Y, now, 5 * 60_000, 'model');
        markApiDown(X, now, 5 * 60_000, 'model');
        markApiUp(Y);
        expect(isApiDown(Y, now + 1)).toBe(false);
        expect(isApiDown(X, now + 1)).toBe(true);
    });

    it('換家記號：只是那個模型出事，雲端憑據行只有同一個模型的才換；整把 Key 出事，同一把 Key 的都換', () => {
        setFailoverOverride('chat', X, C, now, 5 * 60_000, 'model');
        expect(applyFailoverOverride('chat', { ...relay, model: 'big' }, now + 1)).toEqual(C);
        expect(applyFailoverOverride('chat', { ...relay, model: 'small' }, now + 1)).toEqual({ ...relay, model: 'small' });
        expect(getFailoverOverride('chat', now + 1)?.scope).toBe('model');
        setFailoverOverride('chat', X, C, now, 5 * 60_000, 'key');
        expect(applyFailoverOverride('chat', { ...relay, model: 'small' }, now + 1)).toEqual(C);
    });

    it('好幾個槽同一家同一把 Key、只差模型：先認模型也對上的那個槽', () => {
        const slots = { chat: { ...relay, model: 'big' }, memory: { ...relay, model: 'small' }, meter: null, amsg: null };
        const chains = { chat: [B], memory: [C] };
        expect(identifySlot({ ...relay, model: 'small' }, slots, chains)).toBe('memory');
        expect(identifySlot({ ...relay, model: 'big-thinking' }, slots, chains)).toBe('chat');
        // 模型對上的槽沒排鏈：照舊用同一組有排鏈的那個
        expect(identifySlot({ ...relay, model: 'small' }, slots, { chat: [B], memory: [] })).toBe('chat');
        // 都不是槽主用的、只在鏈裡：模型對上的那條鏈先
        const inChains = { chat: [{ ...X }], memory: [{ ...Y }] };
        expect(identifySlot({ ...relay, model: 'small' }, { chat: MAIN, memory: null }, inChains)).toBe('memory');
        // 沒帶模型：照舊
        expect(identifySlot(relay, slots, chains)).toBe('chat');
    });

    it('預設名字：開思考加的 -thinking 認得出是同一個預設', () => {
        expect(presetNameForRequest([{ name: '大模型', config: X }, { name: '小模型', config: Y }], relay, 'big-thinking')).toBe('大模型');
    });
});

describe('連著掛就拉長冷卻（2026-12-20 網友回報：朋友圈 API 一直 503，錯誤記錄每隔幾分鐘跳一筆「備援換家」）', () => {
    const MIN = 60_000;
    const dead = { baseUrl: 'https://relay.example/v1', apiKey: 'k-r', model: 'auto-gemini' };

    it('冷卻到了回去試還是不行：5 → 10 → 20 → 40 → 60 分鐘，之後停在 60', () => {
        let t = 0;
        const got: number[] = [];
        for (let i = 0; i < 7; i++) {
            const { streak, cooldownMs } = noteOriginDown(dead, 'model', t);
            expect(streak).toBe(i + 1);
            got.push(cooldownMs / MIN);
            t += cooldownMs + 2 * MIN; // 冷卻過了兩分鐘才又打到它、又掛
        }
        expect(got).toEqual([5, 10, 20, 40, 60, 60, 60]);
        expect(FAILOVER_COOLDOWN_STEPS_MS[0]).toBe(5 * MIN);
    });

    it('冷卻還沒到又掛（鏈也都不行、只好照打原來那家）：不往上加', () => {
        expect(noteOriginDown(dead, 'model', 0).streak).toBe(1);
        const again = noteOriginDown(dead, 'model', 2 * MIN);
        expect(again.streak).toBe(1);
        expect(again.cooldownMs).toBe(5 * MIN);
    });

    it('上次冷卻結束後隔太久才又掛：當成新的一輪', () => {
        noteOriginDown(dead, 'model', 0);
        expect(noteOriginDown(dead, 'model', 5 * MIN + FAILOVER_STREAK_GAP_MS + 1).streak).toBe(1);
    });

    it('打通過一次就從頭算（Key 範圍和模型範圍都清）', () => {
        noteOriginDown(dead, 'model', 0);
        noteOriginDown(dead, 'model', 6 * MIN);
        noteOriginDown(dead, 'key', 0);
        markApiUp(dead);
        expect(noteOriginDown(dead, 'model', 30 * MIN).streak).toBe(1);
        expect(noteOriginDown(dead, 'key', 30 * MIN).streak).toBe(1);
    });

    it('照冷卻範圍分開算：同一家同一把 Key 的別的模型不跟著加', () => {
        noteOriginDown(dead, 'model', 0);
        noteOriginDown(dead, 'model', 6 * MIN);
        expect(noteOriginDown({ ...dead, model: 'other' }, 'model', 6 * MIN).streak).toBe(1);
        // 讀不出模型就照整把 Key 算
        expect(noteOriginDown({ ...dead, model: '' }, 'model', 0).streak).toBe(1);
        expect(noteOriginDown({ ...dead, model: '' }, 'key', 6 * MIN).streak).toBe(2);
    });
});

describe('輪班：換到誰就一直用誰，用到它也掛了才往下輪（2026-12-20 Liora）', () => {
    const ORIGIN = { baseUrl: 'https://origin.example/v1', apiKey: 'k-origin', model: 'auto-gemini' };
    const one = (slot: Parameters<typeof getFailoverStays>[0]) => getFailoverStays(slot)[0] || null;
    const memStore = () => {
        const data = new Map<string, string>();
        return {
            getItem: (k: string) => data.has(k) ? data.get(k)! : null,
            setItem: (k: string, v: string) => { data.set(k, String(v)); },
            removeItem: (k: string) => { data.delete(k); },
            clear: () => data.clear(), key: () => null, get length() { return data.size; },
            raw: data,
        };
    };
    const withStorage = (fn: (store: ReturnType<typeof memStore>) => void) => {
        const store = memStore();
        (globalThis as any).localStorage = store;
        try { fn(store); } finally { delete (globalThis as any).localStorage; }
    };

    it('沒設＝回去；只有 stay 算輪班', () => {
        expect(failoverModeOf(undefined)).toBe('return');
        expect(failoverModeOf('return')).toBe('return');
        expect(failoverModeOf('stay')).toBe('stay');
        expect(failoverModeOf('whatever')).toBe('return');
    });

    it('指紋只認網址＋Key（網址大小寫、結尾斜線一樣），不含 Key 原文', () => {
        expect(apiFingerprint({ baseUrl: 'https://Origin.example/v1/', apiKey: 'k-origin' })).toBe(apiFingerprint(ORIGIN));
        expect(apiFingerprint({ ...ORIGIN, apiKey: 'k-other' })).not.toBe(apiFingerprint(ORIGIN));
        expect(apiFingerprint(ORIGIN)).not.toContain('k-origin');
    });

    it('換過去就記值班的；雲端憑據行一直指著它（不照冷卻到期）', () => {
        expect(setFailoverStay('moments', ORIGIN, A, 'model', 1000)).toBe(true);
        expect(one('moments')).toMatchObject({ toPresetId: 'a', toName: '甲家', scope: 'model', since: 1000 });
        expect(applyFailoverOverride('moments', ORIGIN, 1000 + 365 * 24 * 3600_000)).toMatchObject({ baseUrl: A.baseUrl, apiKey: A.apiKey, model: A.model });
        // 別的槽、別的模型不受影響
        expect(applyFailoverOverride('chat', ORIGIN)).toEqual(ORIGIN);
        expect(applyFailoverOverride('moments', { ...ORIGIN, model: 'other' })).toEqual({ ...ORIGIN, model: 'other' });
        // 同一個接著值班：不改開始時間、雲端不用重新同步
        expect(setFailoverStay('moments', ORIGIN, A, 'model', 5000)).toBe(false);
        expect(one('moments')?.since).toBe(1000);
        // 換人
        expect(setFailoverStay('moments', ORIGIN, B, 'model', 6000)).toBe(true);
        expect(getFailoverStays('moments')).toHaveLength(1);
        expect(one('moments')).toMatchObject({ toPresetId: 'b', since: 6000 });
    });

    it('管哪些請求：整把 Key 出事＝同一把 Key 的都管；只是那個模型出事＝模型也要對上', () => {
        setFailoverStay('chat', ORIGIN, A, 'model');
        expect(hasFailoverStayFor(ORIGIN)).toBe(true);
        expect(hasFailoverStayFor({ ...ORIGIN, model: 'auto-gemini-thinking' })).toBe(true);
        expect(hasFailoverStayFor({ ...ORIGIN, model: 'other-model' })).toBe(false);
        expect(failoverStayFor('chat', ORIGIN)).not.toBeNull();
        expect(failoverStayFor('memory', ORIGIN)).toBeNull();
        clearFailoverStay('chat');
        setFailoverStay('chat', ORIGIN, A, 'key');
        expect(hasFailoverStayFor({ ...ORIGIN, model: 'other-model' })).toBe(true);
        expect(hasFailoverStayFor({ ...ORIGIN, apiKey: 'k-x' })).toBe(false);
    });

    it('同一把 Key 底下兩個模型各自出事：各輪各的，不互相蓋掉；模型對上的那筆優先', () => {
        setFailoverStay('chat', ORIGIN, A, 'model', 1);
        setFailoverStay('chat', { ...ORIGIN, model: 'claude-x' }, B, 'model', 2);
        expect(getFailoverStays('chat').map(r => r.toPresetId)).toEqual(['a', 'b']);
        expect(failoverStayFor('chat', ORIGIN)?.toPresetId).toBe('a');
        expect(failoverStayFor('chat', { ...ORIGIN, model: 'claude-x' })?.toPresetId).toBe('b');
        setFailoverStay('chat', ORIGIN, C, 'key', 3);
        expect(failoverStayFor('chat', { ...ORIGIN, model: 'claude-x' })?.toPresetId).toBe('b');
        expect(failoverStayFor('chat', { ...ORIGIN, model: 'gpt-y' })?.toPresetId).toBe('c');
        // 只清管這條請求的那筆
        expect(clearFailoverStay('chat', { api: { ...ORIGIN, model: 'claude-x' } })).toBe(true);
        expect(getFailoverStays('chat').map(r => r.toPresetId)).toEqual(['a', 'c']);
        expect(clearFailoverStay('chat')).toBe(true);
        expect(getFailoverStays('chat')).toEqual([]);
        expect(clearFailoverStay('chat')).toBe(false);
    });

    it('照什麼順序試：值班的那家起往後、跳過冷卻中的和跟原來那家同一組的；不在鏈裡回 null', () => {
        const chain = [A, B, C];
        expect(stayCandidates(chain, 'b', ORIGIN, 0)).toEqual([B, C]);
        markApiDown(B, 0, 60_000, 'model');
        expect(stayCandidates(chain, 'b', ORIGIN, 1)).toEqual([C]);
        markApiDown(C, 0, 60_000, 'model');
        // 後半段都不行：空陣列＝該回原來那家了（甲家排在前面，原來那家也不行時才從鏈頭找）
        expect(stayCandidates(chain, 'b', ORIGIN, 1)).toEqual([]);
        expect(stayCandidates(chain, 'x', ORIGIN, 1)).toBeNull();
        const originAsPreset: ChainEntry = { ...ORIGIN, presetId: 'o', name: '原來那家' };
        expect(stayCandidates([A, originAsPreset], 'a', ORIGIN, 1)).toEqual([A]);
    });

    it('換回原來那家：輪班作廢、雲端憑據行回原來那家；按的才順便清掉原來那家的冷卻', () => {
        markApiDown(ORIGIN, 0, 60 * 60_000, 'model');
        setFailoverStay('moments', ORIGIN, A, 'model', 0);
        clearFailoverStay('moments');
        expect(getFailoverStays('moments')).toEqual([]);
        expect(applyFailoverOverride('moments', ORIGIN, 1)).toEqual(ORIGIN);
        expect(isApiDown(ORIGIN, 1)).toBe(true);
        setFailoverStay('moments', ORIGIN, A, 'model', 0);
        clearFailoverStay('moments', { resetOrigin: true });
        expect(isApiDown(ORIGIN, 1)).toBe(false);
    });

    it('輪班和「回去」那種冷卻到期的換家記號互不干擾', () => {
        setFailoverOverride('chat', MAIN, A, 0, 5 * 60_000, 'key');
        setFailoverStay('chat', ORIGIN, B, 'key');
        expect(applyFailoverOverride('chat', MAIN, 1)).toMatchObject({ apiKey: 'k-a' });
        expect(applyFailoverOverride('chat', ORIGIN, 1)).toMatchObject({ apiKey: 'k-b' });
        clearFailoverStay('chat');
        expect(getFailoverOverride('chat', 1)).not.toBeNull();
    });

    it('冷卻的範圍：整把 Key、只是這個模型、沒在冷卻', () => {
        expect(downScopeOf(ORIGIN, 0)).toBeNull();
        markApiDown(ORIGIN, 0, 60_000, 'model');
        expect(downScopeOf(ORIGIN, 1)).toBe('model');
        expect(downScopeOf({ ...ORIGIN, model: 'other' }, 1)).toBeNull();
        markApiDown(ORIGIN, 0, 60_000, 'key');
        expect(downScopeOf({ ...ORIGIN, model: 'other' }, 1)).toBe('key');
    });

    it('對帳：切回「回去」或值班的預設拿掉了就作廢；改了預設名字跟著改', () => {
        setFailoverStay('moments', ORIGIN, A, 'model');
        setFailoverStay('memory', ORIGIN, B, 'model');
        expect(reconcileFailoverStays({ moments: [A, B], memory: [B] }, { moments: 'stay', memory: 'stay' })).toBe(false);
        expect(reconcileFailoverStays({ moments: [{ ...A, name: '甲家新名' }], memory: [B] }, { moments: 'stay', memory: 'return' })).toBe(true);
        expect(one('moments')?.toName).toBe('甲家新名');
        expect(getFailoverStays('memory')).toEqual([]);
        expect(reconcileFailoverStays({ moments: [B] }, { moments: 'stay' })).toBe(true);
        expect(getFailoverStays('moments')).toEqual([]);
    });

    it('對帳：值班的預設換了 Key，雲端憑據行跟著換', () => {
        setFailoverStay('amsg', ORIGIN, A, 'key');
        expect(reconcileFailoverStays({ amsg: [{ ...A, apiKey: 'k-a2' }] }, { amsg: 'stay' })).toBe(true);
        expect(applyFailoverOverride('amsg', ORIGIN)).toMatchObject({ apiKey: 'k-a2' });
    });

    it('重開 App 照樣接著輪班；存的只有指紋和預設 id，不存 Key', () => withStorage(store => {
        __resetFailoverState();
        setFailoverStay('moments', ORIGIN, A, 'model', 1234);
        const saved = store.raw.get('soren_failover_stay_v1') || '';
        expect(saved).toContain('"toPresetId":"a"');
        expect(saved).not.toContain('k-origin');
        expect(saved).not.toContain('k-a');
        __resetFailoverState({ keepStorage: true });
        expect(one('moments')).toMatchObject({ toPresetId: 'a', since: 1234, scope: 'model' });
        expect(hasFailoverStayFor(ORIGIN)).toBe(true);
        // 重開後還沒有 Key：雲端憑據行先照原來那家，第一條請求來了（setFailoverStay）才補上
        expect(applyFailoverOverride('moments', ORIGIN)).toEqual(ORIGIN);
        expect(setFailoverStay('moments', ORIGIN, A, 'model', 9999)).toBe(true);
        expect(one('moments')?.since).toBe(1234);
        expect(applyFailoverOverride('moments', ORIGIN)).toMatchObject({ apiKey: 'k-a' });
        clearFailoverStay('moments');
        expect(store.raw.has('soren_failover_stay_v1')).toBe(false);
    }));

    it('存壞的紀錄當沒有', () => withStorage(store => {
        __resetFailoverState();
        store.setItem('soren_failover_stay_v1', '[{"slot":"moments","fromFp":"","toPresetId":"a"},{"slot":"nope","fromFp":"x","toPresetId":"a"},"x"]');
        __resetFailoverState({ keepStorage: true });
        expect(getFailoverStays('moments')).toEqual([]);
        store.setItem('soren_failover_stay_v1', 'not json');
        __resetFailoverState({ keepStorage: true });
        expect(getFailoverStays('chat')).toEqual([]);
    }));

    it('對話那幾格的鏈照預設 id 換成 ChainEntry', () => {
        const presets = [{ id: 'p1', name: '一', config: { baseUrl: 'u1', apiKey: 'k1', model: 'm1' } }, { id: 'p2', name: '二', config: { baseUrl: 'u2', apiKey: 'k2', model: 'm2' } }];
        expect(chainFromPresetIds(['p2', 'gone', 'p1'], presets)).toEqual([
            { presetId: 'p2', name: '二', baseUrl: 'u2', apiKey: 'k2', model: 'm2' },
            { presetId: 'p1', name: '一', baseUrl: 'u1', apiKey: 'k1', model: 'm1' },
        ]);
        expect(chainFromPresetIds(undefined, presets)).toEqual([]);
    });
});
