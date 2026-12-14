import { describe, expect, it } from 'vitest';

import type { Message } from '../../types';
import {
    SCENE_GAP_MS, clipMessageText, packSceneWindows, sceneCountHint, sceneHeader, sceneSourceOf, splitIntoScenes,
} from './scenes';

const T0 = new Date(2026, 11, 3, 20, 10).getTime();
const MIN = 60 * 1000;

let nextId = 1;
const msg = (minutes: number, content: string, metadata?: Record<string, unknown>): Message => ({
    id: nextId++, charId: 'c1', role: 'user', type: 'text', content, timestamp: T0 + minutes * MIN,
    ...(metadata ? { metadata } : {}),
} as Message);

const textOf = (m: Message) => m.content;

describe('場景來源', () => {
    it('見面照故事、電話照每一通、劇情照那一齣、模擬、其他是私聊', () => {
        expect(sceneSourceOf(msg(0, 'a', { source: 'date', dateStoryId: 's1' }))).toEqual({ kind: 'date', refId: 's1' });
        expect(sceneSourceOf(msg(0, 'a', { source: 'call', callSessionId: 'k1' }))).toEqual({ kind: 'call', refId: 'k1' });
        expect(sceneSourceOf(msg(0, 'a', { source: 'story_theater_memory', theaterId: 't1', theaterTitle: '雨夜' })))
            .toEqual({ kind: 'story', refId: 't1', label: '雨夜' });
        expect(sceneSourceOf(msg(0, 'a', { source: 'sar_simulation' }))).toEqual({ kind: 'sim' });
        expect(sceneSourceOf(msg(0, 'a'))).toEqual({ kind: 'chat' });
    });
});

describe('切場景', () => {
    it('來源換了就切，同一來源隔太久也切', () => {
        const messages = [
            msg(0, '早'), msg(5, '早安'),
            msg(10, '見面了', { source: 'date', dateStoryId: 's1' }), msg(30, '走吧', { source: 'date', dateStoryId: 's1' }),
            msg(40, '另一場', { source: 'date', dateStoryId: 's2' }),
            msg(50, '回來私聊'),
            msg(50 + SCENE_GAP_MS / MIN + 1, '隔天再聊'),
        ];
        const scenes = splitIntoScenes(messages, { textOf, labelFor: s => (s.refId === 's1' ? '雨夜的書店' : undefined) });
        expect(scenes.map(s => [s.kind, s.refId, s.label, s.messages.length])).toEqual([
            ['chat', undefined, undefined, 2],
            ['date', 's1', '雨夜的書店', 2],
            ['date', 's2', undefined, 1],
            ['chat', undefined, undefined, 1],
            ['chat', undefined, undefined, 1],
        ]);
        expect(scenes[1].start).toBe(T0 + 10 * MIN);
        expect(scenes[1].end).toBe(T0 + 30 * MIN);
    });

    it('override 把整批當成同一種（交換日記）', () => {
        const scenes = splitIntoScenes([msg(0, '我寫道'), msg(1, '我回覆')], { textOf, override: { kind: 'diary', label: '2026-12-03' } });
        expect(scenes).toHaveLength(1);
        expect(scenes[0]).toMatchObject({ kind: 'diary', label: '2026-12-03' });
    });

    it('一場太長時切在時間間隔最大的地方，每段不超過上限', () => {
        const long = 'x'.repeat(99);
        const messages = [msg(0, long), msg(1, long), msg(2, long), msg(60, long), msg(61, long), msg(62, long)];
        const scenes = splitIntoScenes(messages, { textOf, maxChars: 450 });
        expect(scenes.map(s => s.messages.length)).toEqual([3, 3]);
        expect(scenes.every(s => s.chars <= 450)).toBe(true);
    });

    it('單則本身就超過上限也能往前走，不會卡住', () => {
        const scenes = splitIntoScenes([msg(0, 'y'.repeat(900)), msg(1, 'z')], { textOf, maxChars: 300 });
        expect(scenes.map(s => s.messages.length)).toEqual([1, 1]);
    });
});

describe('裝窗', () => {
    it('好幾場裝一窗、場景不拆，每窗從 S1 重新編', () => {
        const scenes = splitIntoScenes([
            msg(0, 'a'.repeat(200)),
            msg(10, 'b'.repeat(200), { source: 'call', callSessionId: 'k' }),
            msg(20, 'c'.repeat(200)),
        ], { textOf });
        const windows = packSceneWindows(scenes, 450);
        expect(windows.map(w => w.map(s => s.index))).toEqual([[1, 2], [1]]);
        expect(windows[1][0].kind).toBe('chat');
    });
});

describe('標頭與條數', () => {
    it('標頭帶來源、時間、字數、條數參考', () => {
        const [scene] = splitIntoScenes([
            msg(0, 'a'.repeat(17_000), { source: 'date', dateStoryId: 's1' }),
            msg(150, 'b'.repeat(1_000), { source: 'date', dateStoryId: 's1' }),
        ], { textOf, labelFor: () => '雨夜的書店' });
        expect(sceneHeader(scene)).toBe('### 場景 S1｜見面〈雨夜的書店〉｜2026-12-03 20:10～22:40｜約 18,002 字｜通常寫 5–10 條');
    });

    it('條數參考照字數', () => {
        expect(sceneCountHint(100)).toBe('0–1 條');
        expect(sceneCountHint(3_000)).toBe('2–4 條');
        expect(sceneCountHint(40_000)).toBe('8–14 條');
    });

    it('單則太長才截，並標出來', () => {
        expect(clipMessageText('短')).toBe('短');
        expect(clipMessageText('長'.repeat(10), 4)).toBe('長長長長（後略）');
    });
});
