import { afterEach, describe, expect, it } from 'vitest';
import {
    __resetFailoverState, applyFailoverOverride, charApiFallbackFor, charLayerHint, charRedirectFor, describeCharFallback,
    markApiUp, setCharApiRedirect, setFailoverOverride, shouldToastSwitch, type CharApiOwner, type SlotApi,
} from './apiFailover';

// 角色自己設的 API 掛了：先退一層（plans/api-center-failover.md「角色自己的 API 掛了」，2026-12-25）

const MAIN: SlotApi = { baseUrl: 'https://relay.example/v1', apiKey: 'k-relay', model: 'big-model' };
const METER: SlotApi = { baseUrl: 'https://cheap.example/v1', apiKey: 'k-cheap', model: 'small-model' };
const AMSG: SlotApi = { baseUrl: 'https://mid.example/v1', apiKey: 'k-mid', model: 'mid-model' };
/** 角色自己的對話模型：跟主 API 同一家同一把 Key，只差模型（最常見的那種） */
const SAME_RELAY: SlotApi = { baseUrl: 'https://relay.example/v1', apiKey: 'k-relay', model: 'other-model' };
/** 角色自己的對話模型：完全另一家 */
const OTHER: SlotApi = { baseUrl: 'https://other.example/v1', apiKey: 'k-other', model: 'o-model' };

const presets = [
    { name: '中轉大模型', config: MAIN },
    { name: '便宜小模型', config: METER },
];

const owner = (over: Partial<CharApiOwner> = {}): CharApiOwner => ({ id: 'c1', name: '林小雨', ...over });

afterEach(() => __resetFailoverState());

describe('認出是誰的哪一組、退去哪', () => {
    it('對話模型跟主 API 同家同 Key（只差模型）：先退回主 API，不是直接跳備援一', () => {
        const fb = charApiFallbackFor(SAME_RELAY, [owner({ chat: SAME_RELAY })], { chat: MAIN }, presets);
        expect(fb).not.toBeNull();
        expect(fb!.layer).toBe('chat');
        expect(fb!.slot).toBe('chat');
        expect(fb!.label).toBe('林小雨自己的對話模型');
        expect(fb!.steps.map(s => [s.label, s.entry.name, s.primary])).toEqual([['主 API', '中轉大模型', true]]);
        expect(fb!.steps[0].entry).toMatchObject(MAIN);
    });

    it('完全另一家另一把 Key：以前哪一格都對不上就不換，現在一樣退回主 API', () => {
        const fb = charApiFallbackFor(OTHER, [owner({ chat: OTHER })], { chat: MAIN }, presets);
        expect(fb!.steps.map(s => s.entry.model)).toEqual(['big-model']);
    });

    it('就是系統某一格的主用（網址、Key、模型都一樣）：那一格的請求，照舊認槽', () => {
        expect(charApiFallbackFor(MAIN, [owner({ chat: MAIN })], { chat: MAIN }, presets)).toBeNull();
        expect(charApiFallbackFor(METER, [owner({ meter: METER })], { chat: MAIN, meter: METER }, presets)).toBeNull();
    });

    it('不是任何角色設的那組：照舊（別處硬寫的不管）', () => {
        expect(charApiFallbackFor(OTHER, [owner({ chat: SAME_RELAY })], { chat: MAIN }, presets)).toBeNull();
    });

    it('讀不出模型就分不出是哪一組：照舊', () => {
        expect(charApiFallbackFor({ baseUrl: OTHER.baseUrl, apiKey: OTHER.apiKey }, [owner({ chat: OTHER })], { chat: MAIN }, presets)).toBeNull();
    });

    it('情緒／日程 API：系統那格有設先退它，沒設才主 API', () => {
        const withGlobal = charApiFallbackFor(OTHER, [owner({ meter: OTHER })], { chat: MAIN, meter: METER }, presets);
        expect(withGlobal!.layer).toBe('meter');
        expect(withGlobal!.slot).toBe('meter');
        expect(withGlobal!.label).toBe('林小雨自己的情緒／日程 API');
        expect(withGlobal!.steps.map(s => [s.label, s.entry.name])).toEqual([['系統的情緒／日程 API', '便宜小模型']]);
        const noGlobal = charApiFallbackFor(OTHER, [owner({ meter: OTHER })], { chat: MAIN, meter: null }, presets);
        expect(noGlobal!.slot).toBe('chat');
        expect(noGlobal!.steps.map(s => s.label)).toEqual(['主 API']);
    });

    it('系統的情緒槽沒填齊（少 Key）當沒設', () => {
        const fb = charApiFallbackFor(OTHER, [owner({ meter: OTHER })], { chat: MAIN, meter: { ...METER, apiKey: '' } }, presets);
        expect(fb!.slot).toBe('chat');
    });

    it('主動消息單獨 API：系統那格 → 沒設就角色自己的對話模型 → 主 API', () => {
        const withGlobal = charApiFallbackFor(OTHER, [owner({ amsg: [OTHER], chat: SAME_RELAY })], { chat: MAIN, amsg: AMSG }, presets);
        expect(withGlobal!.slot).toBe('amsg');
        expect(withGlobal!.steps.map(s => s.label)).toEqual(['系統的主動消息單獨 API']);
        const noGlobal = charApiFallbackFor(OTHER, [owner({ amsg: [OTHER], chat: SAME_RELAY })], { chat: MAIN }, presets);
        expect(noGlobal!.slot).toBe('chat');
        expect(noGlobal!.steps.map(s => [s.label, s.primary])).toEqual([['林小雨自己的對話模型', false], ['主 API', true]]);
    });

    it('角色的對話模型就是主 API 那組：只試一次', () => {
        const fb = charApiFallbackFor(OTHER, [owner({ amsg: [OTHER], chat: MAIN })], { chat: MAIN }, presets);
        expect(fb!.steps.map(s => s.label)).toEqual(['主 API']);
    });

    it('主動消息單獨 API 跟對話模型同一組：跳過剛掛的那組，直接主 API', () => {
        const fb = charApiFallbackFor(OTHER, [owner({ amsg: [OTHER], chat: OTHER })], { chat: MAIN }, presets);
        expect(fb!.layer).toBe('chat');
        expect(fb!.steps.map(s => s.label)).toEqual(['主 API']);
    });

    it('同一組設在好幾格：照請求的用途挑；沒說就當對話模型', () => {
        const both = owner({ chat: OTHER, meter: OTHER });
        const slots = { chat: MAIN, meter: METER };
        expect(charApiFallbackFor(OTHER, [both], slots, presets)!.layer).toBe('chat');
        expect(charApiFallbackFor(OTHER, [both], slots, presets, { appName: '消息', purpose: '情緒評估' })!.layer).toBe('meter');
        expect(charApiFallbackFor(OTHER, [both], slots, presets, { appName: '日程/情緒' })!.slot).toBe('meter');
    });

    it('好幾個角色用同一組：調用記錄是誰就照誰的（名字、退的順序）', () => {
        const a = owner({ id: 'a', name: '阿明', chat: OTHER });
        const b = owner({ id: 'b', name: '小雨', amsg: [OTHER], chat: SAME_RELAY });
        expect(charApiFallbackFor(OTHER, [a, b], { chat: MAIN }, presets)!.charName).toBe('阿明');
        const forB = charApiFallbackFor(OTHER, [a, b], { chat: MAIN }, presets, { charId: 'b', appName: '主動消息' });
        expect(forB!.charName).toBe('小雨');
        expect(forB!.layer).toBe('amsg');
        expect(forB!.toastKey).toBe('char:b:amsg');
    });

    it('預設名字對不上就寫是哪一格（不拿同一家的別的預設冒名）', () => {
        const fb = charApiFallbackFor(OTHER, [owner({ chat: OTHER })], { chat: MAIN }, []);
        expect(fb!.steps[0].entry.name).toBe('主 API');
    });
});

describe('用途提示', () => {
    it('情緒、心聲、日程、好感 → 情緒／日程；主動消息、私下找人、角色私聊 → 主動消息；其他不猜', () => {
        expect(charLayerHint({ purpose: '情緒評估' })).toBe('meter');
        expect(charLayerHint({ appName: '日程系統', purpose: '進化意識流' })).toBe('meter');
        expect(charLayerHint({ appName: '聊天', purpose: '已讀不回 · 自動回覆' })).toBe('meter');
        expect(charLayerHint({ appName: '主動消息' })).toBe('amsg');
        // 私下找人、角色私聊不看角色自己的主動消息那格（2027-01-02）
        expect(charLayerHint({ appName: '私下找人', purpose: '聊完想一想' })).toBeNull();
        expect(charLayerHint({ appName: '消息', purpose: '聊天回覆' })).toBeNull();
        expect(charLayerHint(null)).toBeNull();
    });
});

describe('日誌那一句', () => {
    it('寫是誰自己的哪一組、掛的是哪個、退到哪', () => {
        const fb = charApiFallbackFor(OTHER, [owner({ chat: OTHER })], { chat: MAIN }, presets)!;
        expect(describeCharFallback(fb, { baseUrl: OTHER.baseUrl, model: OTHER.model }, ['主 API']))
            .toBe('林小雨自己的對話模型：https://other.example/v1（o-model） → 主 API');
        expect(describeCharFallback(fb, { baseUrl: OTHER.baseUrl, name: '另一家' }, ['主 API', '備援一']))
            .toBe('林小雨自己的對話模型：另一家 → 主 API → 備援一');
    });
});

describe('雲端憑據行跟著退', () => {
    it('角色那組退到別家接住：那幾行指到接住的那家，冷卻到了就回去', () => {
        const t0 = 1_000_000;
        setCharApiRedirect(OTHER, MAIN, t0, 5 * 60_000, 'key');
        expect(applyFailoverOverride('chat', OTHER, t0 + 1000)).toEqual(MAIN);
        expect(applyFailoverOverride('chat', MAIN, t0 + 1000)).toEqual(MAIN);
        expect(charRedirectFor(OTHER, t0 + 5 * 60_000 + 1)).toBeNull();
        expect(applyFailoverOverride('chat', OTHER, t0 + 5 * 60_000 + 1)).toEqual(OTHER);
    });

    it('只是那個模型出事：同一家的別的模型照用', () => {
        setCharApiRedirect(SAME_RELAY, MAIN, Date.now(), 5 * 60_000, 'model');
        expect(charRedirectFor(SAME_RELAY)).toEqual(MAIN);
        expect(charRedirectFor({ ...SAME_RELAY, model: 'third-model' })).toBeNull();
    });

    it('角色那組打通了就不再退', () => {
        setCharApiRedirect(OTHER, MAIN, Date.now(), 5 * 60_000, 'key');
        markApiUp(OTHER);
        expect(charRedirectFor(OTHER)).toBeNull();
    });

    it('不蓋掉系統那一格自己的換家記號', () => {
        const backup = { baseUrl: 'https://b.example/v1', apiKey: 'k-b', model: 'm-b' };
        setFailoverOverride('chat', MAIN, backup, Date.now(), 5 * 60_000, 'key');
        setCharApiRedirect(OTHER, MAIN, Date.now(), 5 * 60_000, 'key');
        expect(applyFailoverOverride('chat', MAIN)).toEqual(backup);
        expect(applyFailoverOverride('chat', OTHER)).toEqual(MAIN);
    });
});

describe('提示一天一次', () => {
    it('角色自己的那格另算，不佔主 API 那格的', () => {
        expect(shouldToastSwitch('char:c1:chat', '2026-12-25')).toBe(true);
        expect(shouldToastSwitch('char:c1:chat', '2026-12-25')).toBe(false);
        expect(shouldToastSwitch('chat', '2026-12-25')).toBe(true);
    });
});

describe('角色自己的那組不輪班', () => {
    it('以前被當成主 API 那格、從角色那組記下的輪班清掉；主 API 自己的輪班留著', async () => {
        const { setFailoverStay, getFailoverStays, clearCharApiStays } = await import('./apiFailover');
        const duty = { presetId: 'b', name: '備援一', baseUrl: 'https://b.example/v1', apiKey: 'k-b', model: 'm-b' };
        // 主 API 只是那個模型出事、在輪班：角色那組（同家同 Key 別的模型）不被它管
        setFailoverStay('chat', MAIN, duty, 'model');
        // 角色那組以前被認成主 API 那格、記了一筆
        setFailoverStay('chat', SAME_RELAY, duty, 'model');
        expect(getFailoverStays('chat')).toHaveLength(2);
        expect(clearCharApiStays(SAME_RELAY, { chat: MAIN })).toEqual(['chat']);
        expect(getFailoverStays('chat').map(r => r.fromModel)).toEqual(['big-model']);
    });

    it('整把 Key 一起掛的那筆同時管著主 API：留著（角色那組退到主 API 也會被送去值班的）', async () => {
        const { setFailoverStay, getFailoverStays, clearCharApiStays } = await import('./apiFailover');
        const duty = { presetId: 'b', name: '備援一', baseUrl: 'https://b.example/v1', apiKey: 'k-b', model: 'm-b' };
        setFailoverStay('chat', MAIN, duty, 'key');
        expect(clearCharApiStays(SAME_RELAY, { chat: MAIN })).toEqual([]);
        expect(getFailoverStays('chat')).toHaveLength(1);
    });
});
