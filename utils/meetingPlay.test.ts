import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, Message } from '../types';

/**
 * 見面合併 5c「這場是演的」（plans/meeting-merge.md 7.3）：正本放演戲線程、不寫副本、跳轉只動這場。
 */

const db = vi.hoisted(() => ({
    saveMessage: vi.fn(async (_msg: Partial<Message>) => 101),
    saveMessageWithMirrors: vi.fn(async () => ({ id: 202 })),
    getUserProfile: vi.fn(async () => ({ name: '我' })),
    getCharacter: vi.fn(async (id: string) => ({ id, name: id === 'host' ? '阿澈' : '小林' })),
    getRecentMessagesByCharIdAndSource: vi.fn(async () => [] as Message[]),
    getAllCharacters: vi.fn(async () => [] as CharacterProfile[]),
    getStoryTheaterMasks: vi.fn(async () => []),
}));
vi.mock('./db', () => ({ DB: db }));

import { playThreadRow, saveDateRow } from './meetingMirrorRun';
import { meetingJumpHost } from './timeJumpRun';
import { meetingThreadOf, playThreadId } from './meetingCast';

const story = (extra: Partial<DateStory> = {}): DateStory => ({
    id: 's1', charId: 'host', status: 'ongoing', createdAt: 1, updatedAt: 1, cast: ['host', 'g'], fiction: true, ...extra,
} as DateStory);
const row = { charId: 'host', personaKey: 'pA', role: 'user' as const, type: 'text' as const, content: '開演', metadata: { source: 'date', dateStoryId: 's1' } };

beforeEach(() => { Object.values(db).forEach(fn => fn.mockClear()); });

describe('演的那場存在演戲線程', () => {
    it('一列搬過去：charId 換成 meet-play:<故事 id>、拿掉 personaKey，其他不動', () => {
        expect(playThreadRow(row, 's1')).toEqual({ charId: 'meet-play:s1', role: 'user', type: 'text', content: '開演', metadata: row.metadata });
        expect(meetingThreadOf({ id: 's1', charId: 'host', personaKey: 'pA', fiction: true })).toEqual({ charId: playThreadId('s1') });
    });

    it('好幾個演員：只存一份正本在線程裡，不寫任何人的副本', async () => {
        const id = await saveDateRow(row, story());
        expect(id).toBe(101);
        expect(db.saveMessageWithMirrors).not.toHaveBeenCalled();
        const saved = db.saveMessage.mock.calls[0][0] as unknown as Message;
        expect(saved.charId).toBe('meet-play:s1');
        expect('personaKey' in saved).toBe(false);
        expect(saved.metadata?.dateOnStage).toEqual(['host', 'g']);
        expect(saved.metadata?.dateStoryId).toBe('s1');
    });

    it('只有一位演員也是演的：照樣存在線程裡', async () => {
        await saveDateRow(row, story({ cast: ['host'] }));
        expect((db.saveMessage.mock.calls[0][0] as unknown as Message).charId).toBe('meet-play:s1');
    });

    it('設過在場的你：找上一段執筆的人照線程讀，記在場', async () => {
        await saveDateRow(row, story({ presence: [] }));
        expect(db.getRecentMessagesByCharIdAndSource).toHaveBeenCalledWith({ charId: 'meet-play:s1' }, 'date', 60);
        const saved = db.saveMessage.mock.calls[0][0] as unknown as Message;
        expect(saved.charId).toBe('meet-play:s1');
        expect(saved.metadata?.datePresent).toEqual([]);
        expect(saved.metadata?.dateWriters).toEqual([]);
    });
});

describe('演的那場的時間跳轉只動這場', () => {
    it('私聊是自定義的時鐘也不跟著跳；時間關著照樣不能跳', () => {
        const custom = { chatTime: { source: 'custom' as const, flow: 'frozen' as const, customStart: '2026-12-04T18:23' } };
        expect(meetingJumpHost(custom, { time: undefined })).toBe('chat');
        expect(meetingJumpHost(custom, { time: undefined, fiction: true })).toBe('story');
        expect(meetingJumpHost({ dateTimeAwarenessEnabled: false }, { time: undefined, fiction: true })).toBe('none');
    });
});
