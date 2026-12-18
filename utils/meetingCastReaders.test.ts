import { describe, expect, it } from 'vitest';
import type { DateStory, Message } from '../types';
import { viewMeetingHistory, type MeetingViewStory } from './meetingHistoryView';
import { ChatPrompts } from './chatPrompts';
import { buildStoryMirrorBoundaryInstruction, formatMessageForPrompt, meetingRowLabel } from './messageFormat';
import { buildDateStoryList, planStoryMerge } from './dateStoryList';
import { isVisibleChatMessage } from './chatMessageVisibility';
import { makeLineStoryTime } from './lineStoryTime';

// 見面合併第 1 批（plans/meeting-merge.md）：讀的地方。
// 一對一的見面一律一字不差；多人那場在主角線上的段落，主角沒在場的當沒發生；別人線上的副本照「同場」標。

const T0 = new Date(2026, 11, 18, 20, 0).getTime();
const row = (id: number, role: Message['role'], meta: Record<string, unknown>, charId = 'host'): Message => ({
    id, charId, role, type: 'text', content: `m${id}`, timestamp: T0 + id * 1000, metadata: { source: 'date', dateStoryId: 's1', ...meta },
} as Message);

const stories = new Map<string, MeetingViewStory>([['s1', { id: 's1', status: 'ongoing', createdAt: T0 }]]);

describe('viewMeetingHistory：主角沒在場的段落', () => {
    it('一對一：原樣回傳（同一個陣列）', () => {
        const list = [row(1, 'user', {}), row(2, 'assistant', {})];
        expect(viewMeetingHistory(list, { stories })).toBe(list);
    });

    it('多人：主角沒在場的那段拿掉，在場的、沒標的照留', () => {
        const list = [
            row(1, 'user', { dateOnStage: ['host', 'g1'] }),
            row(2, 'assistant', { dateOnStage: ['g1'] }),
            row(3, 'assistant', {}),
        ];
        expect(viewMeetingHistory(list, { stories }).map(m => m.id)).toEqual([1, 3]);
    });

    it('正在進行的那場（skipStoryId）不擋：見面自己照名單組', () => {
        const list = [row(1, 'user', { dateOnStage: ['g1'] }), row(2, 'assistant', {})];
        expect(viewMeetingHistory(list, { stories, skipStoryId: 's1' }).map(m => m.id)).toEqual([1, 2]);
    });

    it('別人線上的副本：看得到、正則也套', () => {
        const mirror = { ...row(5, 'assistant', { source: 'date_mirror', dateCentralId: 2 }, 'g1'), content: '正文<狀態>x</狀態>' };
        const out = viewMeetingHistory([mirror], {
            stories,
            scriptsFor: () => [{ id: 'r', scriptName: 'r', findRegex: '/<狀態>[\\s\\S]*?<\\/狀態>/g', replaceString: '', placement: [2], promptOnly: true, disabled: false } as any],
        });
        expect(out[0].content).toBe('正文');
    });
});

describe('私聊歷史的標籤', () => {
    const char = { id: 'g1', name: '小雨' } as any;
    const user = { name: '我' } as any;
    const build = (m: Message) => ChatPrompts.buildMessageHistory([m], 10, char, user, [], undefined, { showTimestamps: false }).apiMessages[0].content as string;

    it('一對一見面：照舊 [約會]', () => {
        expect(build(row(1, 'user', {}, 'g1'))).toContain('[約會]');
    });

    it('多人見面的正本：帶上同場還有誰', () => {
        expect(build(row(1, 'user', { dateOnStage: ['host', 'g1'], dateSceneNote: '同場還有「阿澈」' }, 'host'))).toContain('[約會｜同場還有「阿澈」]');
    });

    it('別人那場的副本：見面〈標題〉＋同場', () => {
        const m = row(1, 'assistant', { source: 'date_mirror', dateTitle: '夜市', dateSceneNote: '同場還有「阿澈」' }, 'g1');
        expect(build(m)).toContain('[見面：〈夜市〉｜同場還有「阿澈」]');
        const gist = row(2, 'assistant', { source: 'date_mirror', dateHearsay: true }, 'g1');
        expect(build(gist)).toContain('[見面（你不在場時的事，你只知道個大概）]');
    });

    it('副本不出現在私聊畫面上', () => {
        expect(isVisibleChatMessage(row(1, 'assistant', { source: 'date_mirror' }, 'g1'))).toBe(false);
    });
});

describe('記憶整理的標法', () => {
    it('一對一見面：不加標（一字不差）', () => {
        expect(meetingRowLabel(row(1, 'assistant', {}), '小雨', '我')).toBeNull();
        expect(formatMessageForPrompt(row(1, 'assistant', {}), '小雨', '我')).toBe('[小雨]: m1');
    });

    it('多人：旁白不是角色自己說的、你寫的「我」是你', () => {
        const narr = formatMessageForPrompt(row(1, 'assistant', { source: 'date_mirror', dateTitle: '夜市' }, 'g1'), '小雨', '我');
        expect(narr).toContain('[見面旁白]: 〔見面《夜市》：好幾個人同場的場景，小雨只是其中一位');
        const said = formatMessageForPrompt(row(2, 'user', { source: 'date_mirror', dateWriterLabel: '小林' }, 'g1'), '小雨', '我');
        expect(said).toContain('[小林]: 〔見面：小林說的、做的，裡面的「我」是小林，不是小雨');
    });

    it('邊界說明：有多人見面段落才加，劇情的照舊', () => {
        expect(buildStoryMirrorBoundaryInstruction('[小雨]: m1', '小雨')).toBe('');
        const text = formatMessageForPrompt(row(1, 'assistant', { dateOnStage: ['host', 'g1'] }), '阿澈', '我');
        expect(buildStoryMirrorBoundaryInstruction(text, '阿澈')).toContain('### 多人見面段落的人稱邊界');
        expect(buildStoryMirrorBoundaryInstruction(text, '阿澈')).not.toContain('### 劇情段落的人稱邊界');
    });
});

describe('見面記錄合併：名單取聯集', () => {
    const story = (id: string, patch: Partial<DateStory> = {}): DateStory => ({ id, charId: 'host', status: 'completed', createdAt: 0, updatedAt: 0, ...patch });
    const msgs = [
        { ...row(1, 'assistant', { dateStoryId: 'a' }), timestamp: T0 },
        { ...row(2, 'assistant', { dateStoryId: 'b' }), timestamp: T0 + 86_400_000 },
    ];

    it('兩場一對一：合完沒有 cast', () => {
        const list = buildDateStoryList(msgs, [story('a'), story('b')], undefined);
        const plan = planStoryMerge(list, undefined, story('fresh'))!;
        expect('cast' in plan.story).toBe(false);
        expect('offstageIds' in plan.story).toBe(false);
    });

    it('有一場是多人：名單是聯集、主角第一位', () => {
        const list = buildDateStoryList(msgs, [story('a', { cast: ['host', 'g1'] }), story('b', { cast: ['host', 'g2'], offstageIds: ['g2'] })], undefined);
        const plan = planStoryMerge(list, undefined, story('fresh'))!;
        expect(plan.story.cast).toEqual(['host', 'g1', 'g2']);
        // 誰不在場照設定那場（沒有進行中的就是最早那場）
        expect(plan.story.offstageIds).toBeUndefined();
    });
});

describe('故事時間線：被找去的那場照主角那場的時鐘', () => {
    it('副本的 dateStoryId 有登記就用那場的時鐘', () => {
        const guest = { id: 'g1', name: '小雨', chatTime: { source: 'custom', flow: 'frozen', startAt: T0 - 10 * 86_400_000, realStartAt: T0 } } as any;
        const host = { id: 'host', name: '阿澈' } as any;
        const s: DateStory = { id: 's1', charId: 'host', status: 'ongoing', createdAt: T0, updatedAt: T0, cast: ['host', 'g1'], time: { source: 'real', flow: 'flowing' } as any };
        const line = makeLineStoryTime(guest, [], T0 + 5000, [{ story: s, host }])!;
        expect(line).toBeTruthy();
        const mirror = { timestamp: T0 + 3000, metadata: { source: 'date_mirror', dateStoryId: 's1' } } as any;
        const chat = { timestamp: T0 + 3000, metadata: {} } as any;
        expect(line.at(mirror)).not.toBe(line.at(chat));
    });
});

describe('見面記錄：被找去的那場', () => {
    const story = (id: string, patch: Partial<DateStory> = {}): DateStory => ({ id, charId: 'host', status: 'completed', createdAt: 0, updatedAt: 0, ...patch });

    it('掛在別人線上的那場才算被找去的，回主角 id', async () => {
        const { joinedHostOf } = await import('./dateStoryList');
        expect(joinedHostOf({ story: story('a', { cast: ['host', 'g1'] }) }, 'g1')).toBe('host');
        expect(joinedHostOf({ story: story('a', { cast: ['host', 'g1'] }) }, 'host')).toBeUndefined();
        expect(joinedHostOf({}, 'g1')).toBeUndefined();
    });

    it('導出：被找去的那場角色那段標主角', async () => {
        const { formatStoryListExport, joinedHostOf } = await import('./dateStoryList');
        const list = buildDateStoryList([row(1, 'assistant', { dateStoryId: 'a' })], [story('a', { cast: ['host', 'g1'] })], undefined);
        const text = formatStoryListExport('小雨', list, T0, item => (joinedHostOf(item, 'g1') ? '阿澈' : '小雨'));
        expect(text).toContain('阿澈：m1');
        expect(formatStoryListExport('小雨', list, T0)).toContain('小雨：m1');
    });
});
