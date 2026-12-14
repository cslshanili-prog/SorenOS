import { describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStory, DateStoryTime, Message } from '../types';
import { lastUserStoryAt, makeLineStoryTime, needsLineStories } from './lineStoryTime';
import { chatHistoryTimeOptions, makeChatClock } from './dateStoryTime';
import { ChatPrompts } from './chatPrompts';
import { fireTimeSinceUser, fireStoryNow, parseFirePack, FIRE_PACK_VERSION } from './amsgFirePack';
import { buildManualNudgeHint, resolveManualTriggerMode } from './proactiveTiming';

const H = 3_600_000;
const D = 24 * H;
const R = Date.UTC(2026, 11, 14, 17, 0); // 現實：台北 12/15 01:00
const chatTime: DateStoryTime = { source: 'custom', flow: 'flowing', customStart: '2026-12-04T20:00', anchorAt: R };
const char = (over: Partial<CharacterProfile> = {}) => ({
    id: 'c1', name: '凱恩', avatar: '', description: '', systemPrompt: '你是凱恩。', memories: [],
    timezoneEnabled: true, timezone: 'Asia/Taipei', chatTime, ...over,
}) as unknown as CharacterProfile;
// 見面：故事裡 12/4 上午九點開始，現實是兩天半前玩的
const meetStart = R - 2.5 * D;
const meeting: DateStory = {
    id: 'd1', charId: 'c1', status: 'completed', createdAt: meetStart, updatedAt: meetStart,
    time: { source: 'custom', flow: 'flowing', customStart: '2026-12-04T09:00', anchorAt: meetStart },
};
const msg = (id: number, role: string, timestamp: number, metadata?: Record<string, unknown>) =>
    ({ id, charId: 'c1', role, type: 'text', content: `第${id}則`, timestamp, metadata }) as unknown as Message;
// 私聊最後一則是現實 12/3；見面裡最後一句是現實兩天半前（故事 12/4 09:30）
const history = [
    msg(1, 'user', R - 12 * D),
    msg(2, 'assistant', R - 12 * D + 60_000),
    msg(3, 'user', meetStart + 30 * 60_000, { source: 'date', dateStoryId: 'd1' }),
    msg(4, 'assistant', meetStart + 31 * 60_000, { source: 'date', dateStoryId: 'd1' }),
];
const at = (wall: string) => makeChatClock(char({ chatTime: { source: 'custom', flow: 'frozen', customStart: wall } }), R)!.now;

describe('這條線的故事時間線（Liora 2026-12-14：設 12/4 晚上、見面 12/4 上午，卻說兩天半沒聯絡）', () => {
    const line = makeLineStoryTime(char(), [meeting], R)!;
    it('見面裡的話照那場見面的時間，其餘照私聊的時鐘', () => {
        expect(line.chat.now).toBe(at('2026-12-04T20:00'));
        expect(line.at(history[2])).toBe(at('2026-12-04T09:30'));
        expect(line.at(history[0])).toBe(at('2026-11-22T20:00'));
    });
    it('最後一次開口取故事裡最晚的那句：見面那句，離現在十個半小時', () => {
        expect(lastUserStoryAt(history, line)).toBe(at('2026-12-04T09:30'));
        expect(line.chat.now - lastUserStoryAt(history, line)!).toBe(10.5 * H);
    });
    it('見面自己沒設時間：跟著私聊的時鐘', () => {
        const follow = makeLineStoryTime(char(), [{ ...meeting, time: undefined }], R)!;
        expect(follow.at(history[2])).toBe(follow.chat.map(history[2].timestamp));
    });
    it('見面明確設了真實：就是現實的時刻；時間關閉的當成私聊的', () => {
        expect(makeLineStoryTime(char(), [{ ...meeting, time: { source: 'real', flow: 'flowing' } }], R)!.at(history[2])).toBe(history[2].timestamp);
        const off = makeLineStoryTime(char(), [{ ...meeting, time: { source: 'off', flow: 'flowing' } }], R)!;
        expect(off.at(history[2])).toBe(off.chat.map(history[2].timestamp));
    });
    it('私聊沒設時間：沒有時間線，也不讀見面', () => {
        expect(makeLineStoryTime(char({ chatTime: undefined }), [meeting], R)).toBeNull();
        expect(needsLineStories(char({ chatTime: undefined }))).toBe(false);
        expect(needsLineStories(char({ chatTime: { source: 'real', flow: 'flowing' } }))).toBe(false);
        expect(needsLineStories(char())).toBe(true);
    });
    it('主動消息的隱藏提示不算你開口；都比現在晚就取最早那句', () => {
        expect(lastUserStoryAt([msg(9, 'user', R, { proactiveHint: true })], line)).toBeNull();
        const later = makeLineStoryTime(char(), [{ ...meeting, time: { source: 'custom', flow: 'frozen', customStart: '2026-12-06T09:00' } }], R)!;
        expect(lastUserStoryAt([history[2]], later)).toBe(at('2026-12-06T09:00'));
    });
});

describe('本機私聊的歷史', () => {
    it('帶了時間線就一則一則換：見面那句標 12/4 09:30，距離上次照故事算', () => {
        const line = makeLineStoryTime(char(), [meeting], R)!;
        const now = msg(5, 'user', R);
        const opts = chatHistoryTimeOptions(line.chat, line);
        expect(opts.mapMessageTime).toBe(line.at);
        const { apiMessages } = ChatPrompts.buildMessageHistory([...history, now], 50, char(), { name: '小雨' } as any, [], undefined, opts);
        const texts = apiMessages.map(m => String(m.content));
        expect(texts.some(t => t.includes('[2026-12-04 09:30'))).toBe(true);
        expect(texts[texts.length - 1]).toContain('距離上一條消息: 10 小時');
    });
    it('沒帶時間線照舊整條線一把尺；靜止照舊不標、不算', () => {
        const clock = makeChatClock(char(), R)!;
        expect(chatHistoryTimeOptions(clock)).toEqual({ mapTimestamp: clock.map });
        const frozen = makeChatClock(char({ chatTime: { ...chatTime, flow: 'frozen' } }), R)!;
        expect(chatHistoryTimeOptions(frozen, makeLineStoryTime(char({ chatTime: { ...chatTime, flow: 'frozen' } }), [meeting], R))).toEqual({ showTimestamps: false, skipTimeGapHint: true });
    });
});

describe('雲端主動消息的「距離上次多久」', () => {
    const line = makeLineStoryTime(char(), [meeting], R)!;
    const clock = { base: line.chat.now, anchor: R, frozen: false, custom: true, note: '' };
    const pack = { clock, lastUserStoryAt: lastUserStoryAt(history, line), lastUserMessageAt: meetStart + 30 * 60_000, targetName: '小雨' };
    it('照故事算：十個半小時，不是兩天半', () => {
        const fire = R + 60_000;
        const r = fireTimeSinceUser(pack, fire, fireStoryNow(clock, fire));
        expect(r.timeSinceUser).toBe('距離用戶上次主動發消息大約 10 小時 31 分鐘。');
        expect(r.awayHint).toBe('小雨已經大約 10 小時 31 分鐘 沒主動來找你了。');
    });
    it('時鐘靜止：兩句都不寫', () => {
        const frozen = { ...pack, clock: { ...clock, frozen: true } };
        expect(fireTimeSinceUser(frozen, R, clock.base)).toEqual({ timeSinceUser: '', awayHint: '' });
    });
    it('沒帶故事時刻（真實時間、舊客戶端）：照現實', () => {
        const real = { lastUserMessageAt: R - 2.5 * D, targetName: '小雨' };
        expect(fireTimeSinceUser(real, R, R).timeSinceUser).toBe('距離用戶上次主動發消息大約 2 天 12 小時。');
        expect(fireTimeSinceUser({ ...real, clock }, R, clock.base).timeSinceUser).toBe('距離用戶上次主動發消息大約 2 天 12 小時。');
    });
    it('包裡的欄位：數字或 null 收、別的打回', () => {
        const base = { v: FIRE_PACK_VERSION, template: 't', lastUserMessageAt: null, tzId: 'Asia/Taipei', userTzId: 'Asia/Taipei', targetName: '小雨', builtAt: 1, pendingTasks: [], scene: null, selfScheduleEnabled: false, clock };
        expect(parseFirePack(JSON.stringify({ ...base, lastUserStoryAt: 5 }))).not.toBeNull();
        expect(parseFirePack(JSON.stringify({ ...base, lastUserStoryAt: null }))).not.toBeNull();
        expect(parseFirePack(JSON.stringify(base))).not.toBeNull();
        expect(parseFirePack(JSON.stringify({ ...base, lastUserStoryAt: '5' }))).toBeNull();
    });
});

describe('閃電（讓角色主動說一句）', () => {
    it('換成故事時間線上的時刻；靜止的不提多久沒找你', () => {
        const line = makeLineStoryTime(char(), [meeting], R)!;
        const r = resolveManualTriggerMode(history, line.at);
        expect(r.lastUserMessageAt).toBe(at('2026-12-04T09:30'));
        const hint = buildManualNudgeHint({ userName: '小雨', timeStr: 'X', now: line.chat.now, lastCharMessageAt: r.lastCharMessageAt, lastUserMessageAt: r.lastUserMessageAt });
        expect(hint).toContain('小雨已經 10小時30分鐘沒有找你說話了');
        const frozenHint = buildManualNudgeHint({ userName: '小雨', timeStr: 'X', now: R, lastCharMessageAt: R - 2 * D, lastUserMessageAt: R - 3 * D, omitSinceUser: true });
        expect(frozenHint).not.toContain('沒有找你說話');
    });
});
