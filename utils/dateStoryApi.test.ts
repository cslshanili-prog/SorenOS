import { afterEach, describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStory } from '../types';
import {
    __resetMeetingApis, dateApiChoiceOf, dateChatApiFor, meetingApiOf, normalizeDateApiChoice, noteMeetingApi, resolveDateChatApi, sameDateApiChoice,
} from './dateStoryApi';
import { buildNewDateStory } from './dateStory';
import { __resetFailoverState, charApiFallbackFor, charLayerHint, type SlotApi } from './apiFailover';
import { resolveDateSummaryApi } from './dateSummary';
import { linePatchForChar } from './chatLine';

// 這一場見面用哪組模型（2026-12-29 Liora：入口就能選，只管這一場）

const MAIN = { baseUrl: 'https://relay.example/v1', apiKey: 'k-relay', model: 'big-model' };
const CHAT = { baseUrl: 'https://chat.example/v1', apiKey: 'k-chat', model: 'chat-model' };
const PRESET_CFG = { baseUrl: 'https://other.example/v1', apiKey: 'k-other', model: 'o-model' };
const presets = [{ id: 'p1', name: '長文模型', config: PRESET_CFG as any }];

const char = (over: Partial<CharacterProfile> = {}): CharacterProfile => ({ id: 'c1', name: '林小雨', ...over } as CharacterProfile);

afterEach(() => { __resetMeetingApis(); __resetFailoverState(); });

describe('選擇本身', () => {
    it('跟對話模型一樣又沒換模型名＝沒選；預設沒指哪一組也當沒選', () => {
        expect(normalizeDateApiChoice({ source: 'chat' })).toBeUndefined();
        expect(normalizeDateApiChoice({ source: 'chat', model: '  ' })).toBeUndefined();
        expect(normalizeDateApiChoice({ source: 'preset' })).toBeUndefined();
        expect(normalizeDateApiChoice({ source: 'main', model: ' m2 ' })).toEqual({ source: 'main', model: 'm2' });
        expect(normalizeDateApiChoice({ source: 'preset', presetId: 'p1' })).toEqual({ source: 'preset', presetId: 'p1' });
    });

    it('同一個選擇照內容比，空白的模型名不算', () => {
        expect(sameDateApiChoice({ source: 'main' }, { source: 'main', model: '' })).toBe(true);
        expect(sameDateApiChoice(undefined, { source: 'chat' })).toBe(true);
        expect(sameDateApiChoice({ source: 'main' }, { source: 'preset', presetId: 'p1' })).toBe(false);
    });

    it('有進行中的故事看那場的，沒有看下一場的', () => {
        const c = char({ dateNextApi: { source: 'main' } });
        expect(dateApiChoiceOf(c, null)).toEqual({ source: 'main' });
        expect(dateApiChoiceOf(c, { api: undefined } as DateStory)).toBeUndefined();
        expect(dateApiChoiceOf(c, { api: { source: 'preset', presetId: 'p1' } } as DateStory)).toEqual({ source: 'preset', presetId: 'p1' });
    });
});

describe('換成真的要送的那組', () => {
    it('沒選：跟私聊的對話模型，沒設對話模型就是主 API（跟以前一模一樣）', () => {
        expect(resolveDateChatApi(char({ chatApi: CHAT }), undefined, MAIN, presets)).toMatchObject({ api: CHAT, own: false, label: '跟私聊的對話模型' });
        expect(resolveDateChatApi(char(), undefined, MAIN, presets)).toMatchObject({ api: MAIN, own: false, label: '跟私聊一樣（主 API）' });
    });

    it('主 API、某一組預設、換模型名', () => {
        expect(resolveDateChatApi(char({ chatApi: CHAT }), { source: 'main' }, MAIN, presets)).toMatchObject({ api: MAIN, own: true, label: '主 API' });
        expect(resolveDateChatApi(char(), { source: 'preset', presetId: 'p1' }, MAIN, presets)).toMatchObject({ api: PRESET_CFG, own: true, label: '長文模型' });
        expect(resolveDateChatApi(char({ chatApi: CHAT }), { source: 'chat', model: 'chat-pro' }, MAIN, presets).api).toEqual({ ...CHAT, model: 'chat-pro' });
        expect(resolveDateChatApi(char(), { source: 'preset', presetId: 'p1', model: 'o-max' }, MAIN, presets).api).toEqual({ ...PRESET_CFG, model: 'o-max' });
    });

    it('選的就是對話模型那組：不算自己的（備援照對話模型那層）', () => {
        expect(resolveDateChatApi(char(), { source: 'main' }, MAIN, presets).own).toBe(false);
    });

    it('選的預設被刪了：退回對話模型、標出來', () => {
        expect(resolveDateChatApi(char({ chatApi: CHAT }), { source: 'preset', presetId: 'gone' }, MAIN, presets)).toMatchObject({ api: CHAT, missing: true, own: false });
    });

    it('不帶多的欄位、不會把主 API 的其他設定帶出去', () => {
        const view = resolveDateChatApi(char(), { source: 'main' }, { ...MAIN, stream: true, temperature: 1 } as any, presets);
        expect(Object.keys(view.api).sort()).toEqual(['apiKey', 'baseUrl', 'model']);
    });

    it('dateChatApiFor 一步到位', () => {
        const c = char({ dateNextApi: { source: 'preset', presetId: 'p1' } });
        expect(dateChatApiFor(c, null, MAIN, presets).api).toEqual(PRESET_CFG);
        expect(dateChatApiFor(c, { api: undefined } as DateStory, MAIN, presets).api).toEqual(MAIN);
    });
});

describe('只管這一場', () => {
    it('開新故事時把下一場的選擇搬進去', () => {
        const story = buildNewDateStory(char({ dateNextApi: { source: 'preset', presetId: 'p1', model: 'x' } }), 1000);
        expect(story.api).toEqual({ source: 'preset', presetId: 'p1', model: 'x' });
    });

    it('沒選就不寫這個欄位', () => {
        expect('api' in buildNewDateStory(char(), 1000)).toBe(false);
        expect('api' in buildNewDateStory(char({ dateNextApi: { source: 'chat' } }), 1000)).toBe(false);
    });
});

describe('備援：這場的那組掛了先退對話模型、再退主 API', () => {
    it('登記表：自己選的才記，跟對話模型一樣就拿掉', () => {
        noteMeetingApi('c1', { api: PRESET_CFG, own: true });
        expect(meetingApiOf('c1')).toEqual(PRESET_CFG);
        noteMeetingApi('c1', { api: CHAT, own: false });
        expect(meetingApiOf('c1')).toBeNull();
    });

    it('見面回覆、見面開場認成 date 那一層', () => {
        expect(charLayerHint({ appName: '見面', purpose: '見面回覆' })).toBe('date');
        expect(charLayerHint({ appName: '見面', purpose: '見面開場' })).toBe('date');
        expect(charLayerHint({ appName: '見面', purpose: '情緒評估' })).toBe('meter');
    });

    it('這場選的預設掛了：先試私聊的對話模型，再試主 API', () => {
        const fb = charApiFallbackFor(PRESET_CFG as SlotApi, [{ id: 'c1', name: '林小雨', chat: CHAT, date: PRESET_CFG }], { chat: MAIN }, [], { charId: 'c1', appName: '見面', purpose: '見面回覆' });
        expect(fb).not.toBeNull();
        expect(fb!.layer).toBe('date');
        expect(fb!.label).toBe('林小雨這場見面用的模型');
        expect(fb!.steps.map(s => s.label)).toEqual(['林小雨自己的對話模型', '主 API']);
    });

    it('沒設對話模型：直接退主 API', () => {
        const fb = charApiFallbackFor(PRESET_CFG as SlotApi, [{ id: 'c1', name: '林小雨', date: PRESET_CFG }], { chat: MAIN }, [], { charId: 'c1', purpose: '見面回覆' });
        expect(fb!.steps.map(s => s.label)).toEqual(['主 API']);
    });

    it('主 API 換了模型名：也認得是這場的、退回主 API 原本的模型', () => {
        const swapped = { ...MAIN, model: 'big-model-2' };
        const fb = charApiFallbackFor(swapped as SlotApi, [{ id: 'c1', name: '林小雨', date: swapped }], { chat: MAIN }, [], { charId: 'c1', purpose: '見面回覆' });
        expect(fb!.steps.map(s => s.entry.model)).toEqual(['big-model']);
    });

    it('沒在見面：照舊（對話模型那層）', () => {
        const fb = charApiFallbackFor(CHAT as SlotApi, [{ id: 'c1', name: '林小雨', chat: CHAT }], { chat: MAIN }, [], { charId: 'c1', appName: '見面', purpose: '見面回覆' });
        expect(fb!.layer).toBe('chat');
    });
});

describe('總結、演後筆記的退路', () => {
    const light = { baseUrl: 'https://mem.example/v1', apiKey: 'k-mem', model: 'mem-model' };

    it('記憶副 API 填好了照舊用它，這場選了什麼都一樣', () => {
        const meeting = dateChatApiFor(char({ chatApi: CHAT }), { api: { source: 'preset', presetId: 'p1' } }, MAIN, presets).api;
        expect(resolveDateSummaryApi(light, char({ chatApi: CHAT }), MAIN, meeting)).toEqual(light);
    });

    it('沒設記憶副 API：用這一場的模型，不用私聊的對話模型', () => {
        const c = char({ chatApi: CHAT });
        const meeting = dateChatApiFor(c, { api: { source: 'preset', presetId: 'p1' } }, MAIN, presets).api;
        expect(resolveDateSummaryApi(undefined, c, MAIN, meeting).model).toBe('o-model');
    });

    it('沒給這場的（舊的呼叫）：一樣是對話模型', () => {
        expect(resolveDateSummaryApi(undefined, char({ chatApi: CHAT }), MAIN).model).toBe('chat-model');
        expect(resolveDateSummaryApi(undefined, char({ chatApi: CHAT }), MAIN, null).model).toBe('chat-model');
    });
});

describe('下一場的選擇跟著身份卡那條線', () => {
    it('非主線：寫進那條線，主線的不動', () => {
        const raw = char({ lines: {} } as Partial<CharacterProfile>);
        const patch = linePatchForChar(raw, { charId: 'c1', personaKey: 'pB' }, { dateNextApi: { source: 'main' } });
        expect(patch.dateNextApi).toBeUndefined();
        expect((patch.lines as any)?.pB?.dateNextApi).toEqual({ source: 'main' });
    });
});
