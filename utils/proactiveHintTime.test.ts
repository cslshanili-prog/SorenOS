import { describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStory, DateStoryTime, Message } from '../types';
import { makeLineStoryTime } from './lineStoryTime';
import { makeChatClock } from './dateStoryTime';
import { formatCalendarText } from './worldCalendar';
import { DATE_AFTERGLOW_MS, formatGapMinutes, proactiveHintTime } from './proactiveHintTime';

const M = 60_000;
const H = 60 * M;
const D = 24 * H;
const R = Date.UTC(2026, 11, 16, 5, 0); // 現實：台北 12/16 13:00
const TZ = 'Asia/Taipei';
const char = (chatTime?: DateStoryTime) => ({
    id: 'c1', name: '凱恩', avatar: '', description: '', systemPrompt: '你是凱恩。', memories: [],
    customTimezoneEnabled: true, customTimezone: TZ, chatTime,
}) as unknown as CharacterProfile;
const msg = (id: number, role: string, timestamp: number, metadata?: Record<string, unknown>) =>
    ({ id, charId: 'c1', role, type: 'text', content: `第${id}則`, timestamp, metadata }) as unknown as Message;

// 舊的寫法原封不動抄下來，沒設時間時要跟它一字不差
const oldHint = (recent: Message[], lastRaw: Message | undefined, nowMs: number) => {
    const lastRealUserMsg = [...recent].reverse().find(m => m.role === 'user' && !m.metadata?.proactiveHint);
    const now = new Date(nowMs);
    const timeStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    let timeSinceUser = '';
    if (lastRealUserMsg) {
        const gapMin = Math.floor((now.getTime() - lastRealUserMsg.timestamp) / 60000);
        if (gapMin < 60) timeSinceUser = `${gapMin}分鐘`;
        else if (gapMin < 1440) timeSinceUser = `${Math.floor(gapMin / 60)}小時${gapMin % 60 > 0 ? gapMin % 60 + '分鐘' : ''}`;
        else timeSinceUser = `${Math.floor(gapMin / 1440)}天${Math.floor((gapMin % 1440) / 60)}小時`;
    }
    const justMetOffline = lastRaw?.metadata?.source === 'date' && (now.getTime() - lastRaw.timestamp) < 3 * H;
    return { timeStr, timeSinceUser, justMetOffline: !!justMetOffline };
};

describe('延遲自動回覆／本機主動消息的提示時間（Liora 2026-12-16：時間停在 12/4，提示卻寫 12/16、幾天沒找你）', () => {
    it('間隔的寫法跟以前一樣', () => {
        expect(formatGapMinutes(0)).toBe('0分鐘');
        expect(formatGapMinutes(59)).toBe('59分鐘');
        expect(formatGapMinutes(60)).toBe('1小時');
        expect(formatGapMinutes(125)).toBe('2小時5分鐘');
        expect(formatGapMinutes(12 * 1440 + 3 * 60 + 7)).toBe('12天3小時');
        expect(DATE_AFTERGLOW_MS).toBe(3 * H);
    });

    describe('私聊沒設時間：照現實，跟以前一字不差', () => {
        const cases: Array<[string, Message[], Message | undefined]> = [
            ['沒有你的訊息', [msg(1, 'assistant', R - 5 * M)], undefined],
            ['幾分鐘前', [msg(1, 'user', R - 7 * M), msg(2, 'assistant', R - 6 * M)], undefined],
            ['幾小時前，隱藏提示不算', [msg(1, 'user', R - 3 * H - 20 * M), msg(2, 'user', R - M, { proactiveHint: true })], undefined],
            ['十二天前', [msg(1, 'user', R - 12 * D - 3 * H)], undefined],
            ['剛見完面', [msg(1, 'user', R - 2 * H, { source: 'date' })], msg(1, 'user', R - 2 * H, { source: 'date' })],
            ['見完面超過三小時', [msg(1, 'user', R - 4 * H, { source: 'date' })], msg(1, 'user', R - 4 * H, { source: 'date' })],
        ];
        for (const [name, recent, lastRaw] of cases) {
            it(name, () => {
                // 舊寫法照設備的鐘；角色沒設時區（tz 沒給）時兩邊同一個鐘
                const { timeStr, timeSinceUser, justMetOffline } =
                    proactiveHintTime({ realNow: R, line: null, recentMessages: recent, lastRealMessage: lastRaw });
                expect({ timeStr, timeSinceUser, justMetOffline }).toEqual(oldHint(recent, lastRaw, R));
            });
        }
    });

    it('沒設時間但角色有時區：「現在是」寫角色那邊的鐘（以前拿設備時間，docs/character-timezone.md 列的缺口）', () => {
        const out = proactiveHintTime({ realNow: R, line: null, recentMessages: [], tz: TZ });
        expect(out.timeStr).toBe('2026-12-16 13:00');
        expect(proactiveHintTime({ realNow: R, line: null, recentMessages: [], tz: 'America/New_York' }).timeStr).toBe('2026-12-16 00:00');
    });

    it('「挺久沒找你」照真的間隔：滿三小時才算（以前 parseInt 把 30 分鐘當久、2 天當不久）', () => {
        const at = (gap: number) => proactiveHintTime({ realNow: R, line: null, recentMessages: [msg(1, 'user', R - gap)] }).longAway;
        expect(at(30 * M)).toBe(false);
        expect(at(2 * H + 59 * M)).toBe(false);
        expect(at(3 * H)).toBe(true);
        expect(at(2 * D)).toBe(true);
        expect(proactiveHintTime({ realNow: R, line: null, recentMessages: [] }).longAway).toBe(false);
    });

    describe('照時間感知三檔（Liora 2026-12-17：設成「不知道」的角色提示還在寫幾月幾號幾點）', () => {
        const recent = [msg(1, 'user', R - 2 * D - 3 * H)];
        it('不知道：不寫現在幾點、不寫多久沒找你；剛見完面照舊', () => {
            const out = proactiveHintTime({ realNow: R, line: null, recentMessages: recent, tz: TZ, level: 'none' });
            expect(out).toEqual({ timeStr: '', timeSinceUser: '', justMetOffline: false, longAway: false });
            const last = msg(2, 'user', R - H, { source: 'date' });
            expect(proactiveHintTime({ realNow: R, line: null, recentMessages: [last], lastRealMessage: last, level: 'none' }).justMetOffline).toBe(true);
        });
        it('粗略：日期＋早中晚、沒有幾點幾分；隔多久只說滿幾天', () => {
            const out = proactiveHintTime({ realNow: R, line: null, recentMessages: recent, tz: TZ, level: 'coarse' });
            expect(out.timeStr).toBe(formatCalendarText(R, TZ, undefined, { time: false, timeOfDay: '中午' }));
            expect(out.timeStr).not.toMatch(/\d{1,2}:\d{2}/);
            expect(out.timeSinceUser).toBe('2天');
            expect(out.longAway).toBe(true);
            // 不滿一天就當沒隔
            const near = proactiveHintTime({ realNow: R, line: null, recentMessages: [msg(1, 'user', R - 5 * H)], tz: TZ, level: 'coarse' });
            expect(near.timeSinceUser).toBe('');
            expect(near.longAway).toBe(false);
        });
        it('粗略＋時間停在 12/4 晚上：照私聊時鐘、不寫鐘點', () => {
            const c = char({ source: 'custom', flow: 'frozen', customStart: '2026-12-04T20:00' });
            const line = makeLineStoryTime(c, [], R)!;
            const out = proactiveHintTime({ realNow: R, line, recentMessages: recent, tz: TZ, level: 'coarse' });
            expect(out.timeStr).toBe('2026年12月4日 週五 晚上');
            expect(out.timeSinceUser).toBe('');
        });
        it('精確（沒給 level 也是）：照舊', () => {
            const a = proactiveHintTime({ realNow: R, line: null, recentMessages: recent, tz: TZ });
            const b = proactiveHintTime({ realNow: R, line: null, recentMessages: recent, tz: TZ, level: 'precise' });
            expect(a).toEqual(b);
            expect(a.timeSinceUser).toBe('2天3小時');
        });
    });

    it('時間停在 12/4 晚上：現在照私聊時鐘寫，不寫「多久沒找你」', () => {
        const c = char({ source: 'custom', flow: 'frozen', customStart: '2026-12-04T20:00' });
        const line = makeLineStoryTime(c, [], R)!;
        const out = proactiveHintTime({ realNow: R, line, recentMessages: [msg(1, 'user', R - 12 * D)], tz: TZ });
        const storyNow = makeChatClock(c, R)!.now;
        expect(out.timeStr).toBe(formatCalendarText(storyNow, TZ, undefined, { timeOfDay: '晚上' }));
        expect(out.timeStr).toBe('2026年12月4日 週五 晚上 20:00');
        expect(out.timeSinceUser).toBe('');
        expect(out.justMetOffline).toBe(false);
    });

    it('時間在走：現在和多久沒找你都照故事時間算', () => {
        // 私聊從現實兩小時前起算、故事 12/4 20:00 開始走；你在現實三十分鐘前說了話
        const c = char({ source: 'custom', flow: 'flowing', customStart: '2026-12-04T20:00', anchorAt: R - 2 * H });
        const line = makeLineStoryTime(c, [], R)!;
        const out = proactiveHintTime({ realNow: R, line, recentMessages: [msg(1, 'user', R - 30 * M)], tz: TZ });
        // 故事從 20:00 走了兩小時
        expect(out.timeStr).toBe('2026年12月4日 週五 深夜 22:00');
        expect(out.timeSinceUser).toBe('30分鐘');
    });

    it('見面照那場見面的時間：故事裡剛分開就是剛見完面，現實隔了幾天也一樣', () => {
        const meetStart = R - 2.5 * D;
        const meeting: DateStory = {
            id: 'd1', charId: 'c1', status: 'completed', createdAt: meetStart, updatedAt: meetStart,
            time: { source: 'custom', flow: 'flowing', customStart: '2026-12-04T18:00', anchorAt: meetStart },
        };
        const c = char({ source: 'custom', flow: 'frozen', customStart: '2026-12-04T20:00' });
        const line = makeLineStoryTime(c, [meeting], R)!;
        // 見面裡最後一句：故事 18:30，離私聊的現在（20:00）一個半小時
        const last = msg(3, 'user', meetStart + 30 * M, { source: 'date', dateStoryId: 'd1' });
        const out = proactiveHintTime({ realNow: R, line, recentMessages: [last], lastRealMessage: last, tz: TZ });
        expect(out.justMetOffline).toBe(true);
        // 沒設時間的話，現實兩天半前不算剛見完面
        expect(proactiveHintTime({ realNow: R, line: null, recentMessages: [last], lastRealMessage: last, tz: TZ }).justMetOffline).toBe(false);
    });

    it('見面在故事裡已經是好幾小時前：不算剛見完面', () => {
        const meetStart = R - 1 * H;
        const meeting: DateStory = {
            id: 'd1', charId: 'c1', status: 'completed', createdAt: meetStart, updatedAt: meetStart,
            time: { source: 'custom', flow: 'flowing', customStart: '2026-12-04T09:00', anchorAt: meetStart },
        };
        const c = char({ source: 'custom', flow: 'frozen', customStart: '2026-12-04T20:00' });
        const line = makeLineStoryTime(c, [meeting], R)!;
        const last = msg(3, 'user', meetStart + 10 * M, { source: 'date', dateStoryId: 'd1' });
        expect(proactiveHintTime({ realNow: R, line, recentMessages: [last], lastRealMessage: last, tz: TZ }).justMetOffline).toBe(false);
        // 現實才一小時前，舊的算法會說剛見完面
        expect(proactiveHintTime({ realNow: R, line: null, recentMessages: [last], lastRealMessage: last, tz: TZ }).justMetOffline).toBe(true);
    });
});
