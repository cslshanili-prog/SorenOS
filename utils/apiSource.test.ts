import { afterEach, describe, expect, it, vi } from 'vitest';
import { recordCloudApiCall } from './apiCallLog';
import { DB } from './db';
import { apiSourceOf, bindApiSource, describeApiSource, type ApiSourceChar, type ApiSourceContext } from './apiSource';
import type { SlotApi } from './apiFailover';

// API 調用記錄的「設定」那一行（2027-01-02）：這次打的那組是哪一格設定來的

const api = (name: string): SlotApi => ({ baseUrl: `https://${name}.example/v1`, apiKey: `k-${name}`, model: `m-${name}` });
const MAIN = api('main');
const OWN = api('own');
const AMSG = api('amsg');
const char = (over: Partial<ApiSourceChar> = {}): ApiSourceChar => ({ id: 'j', name: 'Julian', ...over });
const own2 = (enabled: boolean, x: SlotApi = OWN) => ({ enabled, tasks: [], useSecondaryApi: true, secondaryApi: x }) as unknown as ApiSourceChar['activeMsg2Config'];
const ctx = (characters: ApiSourceChar[], over: Partial<ApiSourceContext['apiConfig']> = {}, more: Partial<ApiSourceContext> = {}): ApiSourceContext =>
    ({ characters, apiConfig: { ...MAIN, ...over }, ...more });
const THINK = { charId: 'j', appName: '私下找人', purpose: '聊完想一想' };

afterEach(() => bindApiSource(null));

describe('describeApiSource', () => {
    it('角色自己在 2.0 存過的那組，2.0 關著也認得出來', () => {
        expect(describeApiSource(OWN, ctx([char({ activeMsg2Config: own2(false) })], { amsgApi: AMSG }), { charId: 'j' }))
            .toBe('Julian：主動消息 2.0 的「使用單獨 API」');
    });

    it('單獨 API 的開關關著，那組就不算', () => {
        const c = char({ activeMsg2Config: { ...own2(true)!, useSecondaryApi: false }, chatApi: OWN });
        expect(describeApiSource(OWN, ctx([c]), THINK)).toBe('Julian：聊天設定的「AI 模型」');
    });

    it('好幾格都是同一組：照這個功能挑 API 的順序寫第一個對上的', () => {
        const c = char({ activeMsg2Config: own2(true, MAIN), chatApi: MAIN });
        const both = ctx([c], { amsgApi: MAIN, momentsApi: MAIN }, { memoryApi: MAIN });
        expect(describeApiSource(MAIN, both, THINK)).toBe('系統設置：主動消息單獨 API');
        expect(describeApiSource(MAIN, ctx([c]), THINK)).toBe('Julian：聊天設定的「AI 模型」');
        expect(describeApiSource(MAIN, both, { charId: 'j', appName: '消息', purpose: '聊天回覆' })).toBe('Julian：聊天設定的「AI 模型」');
        expect(describeApiSource(MAIN, both, { charId: 'j', appName: '朋友圈' })).toBe('系統設置：朋友圈 API');
        expect(describeApiSource(MAIN, both, { charId: 'j', appName: '記憶宮殿' })).toBe('系統設置：記憶副 API');
    });

    it('同一家同一把 Key、只差模型或 Key 的不是同一組', () => {
        const c = char({ chatApi: { ...MAIN, model: 'other' } });
        expect(describeApiSource(MAIN, ctx([c]), { charId: 'j' })).toBe('系統設置：主 API');
        expect(describeApiSource({ ...MAIN, apiKey: 'k2' }, ctx([c]), { charId: 'j' })).toContain('不在主 API');
    });

    it('這場見面選的模型、別的角色身上設的、哪裡都對不上', () => {
        const other = char({ id: 'x', name: '林小雨', chatApi: AMSG });
        expect(describeApiSource(OWN, ctx([char()], {}, { dateApiOf: id => (id === 'j' ? OWN : null) }), { charId: 'j', appName: '見面', purpose: '見面回覆' }))
            .toBe('Julian：這場見面選的模型');
        expect(describeApiSource(AMSG, ctx([char(), other]), { charId: 'j' })).toBe('林小雨：聊天設定的「AI 模型」');
        expect(describeApiSource(AMSG, ctx([char()]), { appName: '彼方' })).toContain('這個功能自己另外設的');
    });
});

it('apiSourceOf：沒掛上、缺網址、讀設定出錯都不寫，不影響請求', () => {
    expect(apiSourceOf(MAIN)).toBeUndefined();
    bindApiSource(() => ctx([char()]));
    expect(apiSourceOf(MAIN)).toBe('系統設置：主 API');
    expect(apiSourceOf(null)).toBeUndefined();
    bindApiSource(() => { throw new Error('x'); });
    expect(apiSourceOf(MAIN)).toBeUndefined();
});

it('雲端那筆記錄帶著來源，Key 不寫進去', async () => {
    const save = vi.spyOn(DB, 'appendApiCallLog').mockResolvedValue(undefined as never);
    bindApiSource(() => ctx([char({ chatApi: OWN })]));
    recordCloudApiCall({ id: 'r1', route: 'cloud-instant-chat', ...OWN, messages: [], meta: { charId: 'j', appName: '消息' } });
    await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    const entry = save.mock.calls[0][0];
    expect(entry.apiSource).toBe('Julian：聊天設定的「AI 模型」');
    expect(JSON.stringify(entry)).not.toContain(OWN.apiKey);
    save.mockRestore();
});
