import { describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStory, DateStoryTime, Message } from '../types';
import { momentNowText, buildMomentContextBlock } from './momentsGenerate';
import { momentStampFor, buildMomentsContextForChar } from './momentsContext';
import { buildFriendGraph } from './momentsPool';
import { makeChatClock } from './dateStoryTime';
import { makeMeetingOnlyLineTime } from './lineStoryTime';
import { ContextBuilder } from './context';
import { nowInTimeZone } from './timezone';
import { readFileSync } from 'node:fs';
import { clockWallMap } from './dateStoryTime';
import { pairMemoryAtLookup } from './lineStoryTimeLoad';
import { storyAtFor, type StoryTimeMap } from './storyTimeMap';
import { setCharNameRegistry } from './charNameRegistry';
import { pairLineId } from './pairLine';
import { pairRecallTime } from './relationshipChat';

/**
 * 時間收尾（2026-12-31，Liora：「好，照你的建議先做時間收尾」）：
 * 朋友圈的「現在是」、正在做什麼、私聊裡的朋友圈段、角色設定裡的記憶日期照故事時間；
 * 私聊照現實時，見面自己設了時間的那幾則照那場的時間。沒設時間一字不差。
 */

const H = 3_600_000;
const D = 24 * H;
const R = Date.UTC(2026, 11, 31, 5, 0); // 現實：台北 12/31 13:00
const frozenAt = (wall: string): DateStoryTime => ({ source: 'custom', flow: 'frozen', customStart: wall });
const flowingFrom = (wall: string): DateStoryTime => ({ source: 'custom', flow: 'flowing', customStart: wall, anchorAt: R });
const char = (over: Partial<CharacterProfile> = {}) => ({
    id: 'c1', name: '凱恩', avatar: '', description: '', systemPrompt: '你是凱恩。', memories: [],
    customTimezoneEnabled: true, customTimezone: 'Asia/Taipei', ...over,
}) as unknown as CharacterProfile;
const wallText = (ms: number) => {
    const d = nowInTimeZone('Asia/Taipei', new Date(ms));
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} 星期${'日一二三四五六'[d.getDay()]} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

describe('朋友圈發文的「現在是」', () => {
    it('精確、私聊沒設時間、不在架空世界：跟以前一字不差', () => {
        const text = momentNowText({ realNow: R, clock: null, tz: 'Asia/Taipei', level: 'precise' });
        expect(text).toBe(wallText(R));
        expect(buildMomentContextBlock({ nowText: text })).toBe(buildMomentContextBlock({ now: nowInTimeZone('Asia/Taipei', new Date(R)) }));
    });
    it('私聊設了時間：照故事裡的現在', () => {
        const clock = makeChatClock(char({ chatTime: frozenAt('2026-12-04T20:30') }), R)!;
        const text = momentNowText({ realNow: R, clock, tz: 'Asia/Taipei', level: 'precise' })!;
        expect(text).toContain('2026年12月4日');
        expect(text).toContain('20:30');
        expect(text).toContain('晚上');
    });
    it('粗略只寫日期＋早中晚，不知道不報時', () => {
        const clock = makeChatClock(char({ chatTime: frozenAt('2026-12-04T09:10') }), R)!;
        const coarse = momentNowText({ realNow: R, clock, tz: 'Asia/Taipei', level: 'coarse' })!;
        expect(coarse).toContain('2026年12月4日');
        expect(coarse).toContain('上午');
        expect(coarse).not.toContain('09:10');
        expect(momentNowText({ realNow: R, clock, tz: 'Asia/Taipei', level: 'none' })).toBeUndefined();
        expect(buildMomentContextBlock({ nowText: undefined })).toBe('');
    });
});

describe('私聊裡的朋友圈段：每篇前面的時間照看的人那條線', () => {
    const chars = [{ id: 'c1', name: '凱恩' }, { id: 'b', name: '阿澤' }];
    const graph = buildFriendGraph(chars);
    const post = { id: 'p1', author: { kind: 'user' as const, id: 'user', name: 'user' }, content: '下雨了', images: [], visibility: { mode: 'friends' as const }, likes: [], comments: [], createdAt: R - 2 * H, source: 'manual' as const };
    const build = (stampOf?: ReturnType<typeof momentStampFor>) => buildMomentsContextForChar({ charId: 'c1', posts: [post], characters: chars, graph, userName: '小安', now: R, ...(stampOf !== undefined ? { stampOf } : {}) });

    it('沒設時間、跟設備同一個時區：跟以前一樣（月/日 時:分）', () => {
        const device = momentStampFor(char({ customTimezoneEnabled: false, customTimezone: undefined }), R)!;
        const d = new Date(post.createdAt);
        expect(device(post.createdAt)).toBe(`${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`);
        expect(build(device)).toBe(build());
    });
    it('私聊流動的自定義時間：照私聊的時鐘換算', () => {
        const stamp = momentStampFor(char({ chatTime: flowingFrom('2026-12-04T20:00') }), R)!;
        expect(stamp(post.createdAt)).toBe('12/4 18:00');
        expect(build(stamp)).toContain('[12/4 18:00] 小安發的');
    });
    it('時間停著不標；粗略只標月日；不知道不標', () => {
        expect(momentStampFor(char({ chatTime: frozenAt('2026-12-04T20:00') }), R)).toBeNull();
        expect(build(null)).toContain('- 小安發的');
        expect(build(null)).not.toContain('[');
        expect(momentStampFor(char({ chatTime: flowingFrom('2026-12-04T20:00'), timeAwareness: 'coarse' } as Partial<CharacterProfile>), R)!(post.createdAt)).toBe('12/4');
        expect(momentStampFor(char({ timeAwareness: 'none' } as Partial<CharacterProfile>), R)).toBeNull();
    });
});

describe('角色設定裡的記憶日期照私聊時鐘', () => {
    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const today = `${ym}-${String(now.getDate()).padStart(2, '0')}`;
    const withMemories = (over: Partial<CharacterProfile> = {}) => char({
        customTimezoneEnabled: false, customTimezone: undefined,
        refinedMemories: { '2026-11': '十一月的事' },
        memories: [{ id: 'm1', date: today, summary: '今天的事', mood: 'calm' }] as CharacterProfile['memories'],
        ...over,
    });
    it('沒設時間、跟設備同一個時區：一字不差', () => {
        const text = ContextBuilder.buildRoleSettingsContext(withMemories());
        expect(text).toContain('- [2026-11]: 十一月的事');
        expect(text).toContain(`**本月詳細記錄 [${ym}]**`);
        expect(text).toContain(`- ${today} (calm)`);
        expect(ContextBuilder.buildRoleSettingsContext(withMemories(), { memoryTime: null })).toBe(text);
    });
    it('私聊時間停在 1931 年：日期照故事裡寫', () => {
        const text = ContextBuilder.buildRoleSettingsContext(withMemories({ chatTime: frozenAt('1931-05-20T10:00') }));
        expect(text).not.toContain(`- ${today} (calm)`);
        expect(text).toMatch(/- 1931[^\n]*\(calm\)/);
        expect(text).toMatch(/本月詳細記錄 \[1931/);
    });
});

describe('私聊照現實、見面自己設了時間（Liora 12-21：見面設在 12/5，私聊記錄卻標現實的日子）', () => {
    const meetStart = R - 3 * D;
    const meeting: DateStory = {
        id: 'd1', charId: 'c1', status: 'completed', createdAt: meetStart, updatedAt: meetStart,
        time: { source: 'custom', flow: 'flowing', customStart: '2026-12-05T21:00', anchorAt: meetStart },
    };
    const msg = (id: number, timestamp: number, metadata?: Record<string, unknown>) =>
        ({ id, charId: 'c1', role: 'user', type: 'text', content: `第${id}則`, timestamp, metadata }) as unknown as Message;
    it('見面那幾則照那場的時間，其餘照現實', () => {
        const line = makeMeetingOnlyLineTime(char(), [meeting], R)!;
        const inMeeting = msg(1, meetStart + 30 * 60_000, { source: 'date', dateStoryId: 'd1' });
        const plain = msg(2, R - H);
        const wall = nowInTimeZone('Asia/Taipei', new Date(line.at(inMeeting)));
        expect([wall.getMonth() + 1, wall.getDate(), wall.getHours(), wall.getMinutes()]).toEqual([12, 5, 21, 30]);
        expect(line.at(plain)).toBe(plain.timestamp);
    });
    it('私聊設了時間的走原本那套；沒有自己設時間的見面、時間關著的見面：沒有這把尺', () => {
        expect(makeMeetingOnlyLineTime(char({ chatTime: frozenAt('2026-12-04T20:00') }), [meeting], R)).toBeNull();
        expect(makeMeetingOnlyLineTime(char(), [{ ...meeting, time: undefined }], R)).toBeNull();
        expect(makeMeetingOnlyLineTime(char(), [{ ...meeting, time: { source: 'off', flow: 'flowing' } }], R)).toBeNull();
        expect(makeMeetingOnlyLineTime(char(), [], R)).toBeNull();
    });
});

describe('角色私聊的記憶在私聊被想起時照那一對的時鐘', () => {
    it('角色私聊來的照那一對，見面來的照那場，其餘照私聊；都不晚於現在', () => {
        const pair = pairLineId('a', 'b');
        const time: StoryTimeMap = {
            now: 10_000,
            at: ms => ms + 1,
            atStory: id => (id === 'd1' ? ms => ms + 10 : undefined),
            atPair: id => (id === pair ? ms => ms + 100 : undefined),
        };
        expect(storyAtFor(time, { kind: 'pair', refId: pair })(0)).toBe(100);
        expect(storyAtFor(time, { kind: 'pair', refId: pairLineId('a', 'z') })(0)).toBe(1);
        expect(storyAtFor(time, { kind: 'date', refId: 'd1' })(0)).toBe(10);
        expect(storyAtFor(time, { kind: 'chat' })(0)).toBe(1);
        expect(storyAtFor(time, { kind: 'pair', refId: pair })(9_990)).toBe(10_000);
        // 沒給 atPair（以前組的時鐘）照私聊，一字不差
        expect(storyAtFor({ now: time.now, at: time.at }, { kind: 'pair', refId: pair })(0)).toBe(1);
    });

    it('那一對照比較早設了時間的那位走；兩人都照現實就退回這條線原本那把', () => {
        const a = char({ id: 'a', name: '甲', chatTime: frozenAt('1931-03-05T20:00') });
        const b = char({ id: 'b', name: '乙' });
        setCharNameRegistry([a, b]);
        const at = pairMemoryAtLookup(b, R)(pairLineId('a', 'b'));
        const expected = clockWallMap(makeChatClock(a, R))!;
        expect(at).toBeDefined();
        expect(at!(R - 3 * H)).toBe(expected(R - 3 * H));
        expect(new Date(at!(R - 3 * H)).getFullYear()).toBe(1931);

        const c = char({ id: 'c', name: '丙' });
        setCharNameRegistry([b, c]);
        expect(pairMemoryAtLookup(b, R)(pairLineId('b', 'c'))).toBeUndefined();
        expect(pairMemoryAtLookup(b, R)('not-a-pair')).toBeUndefined();
        setCharNameRegistry([]);
    });
});

describe('交換日記、外部匯入、他們的故事寫進宮殿也照故事的時鐘（接線）', () => {
    const pipeline = readFileSync(new URL('./memoryPalace/pipeline.ts', import.meta.url), 'utf8');
    const pairRun = readFileSync(new URL('./pairChatRun.ts', import.meta.url), 'utf8');
    const section = (src: string, start: string, end: string) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));

    it('交換日記：行首與「今天」照私聊時鐘、日記那天照故事與曆法', () => {
        const diary = section(pipeline, 'export async function ingestDiaryToPalace', '// ─── 輸入管線');
        expect(diary).toContain('lineMemoryWriteClock(char as CharacterProfile)');
        expect(diary).toContain('timeOf: writeClock.timeOf');
        expect(diary).toContain('clock: writeClock');
        expect(diary).toContain('【交換日記 ${dayLabel}】');
        expect(diary).toContain("sceneOverride: { kind: 'diary', label: dayLabel }");
        expect(diary).not.toContain('【交換日記 ${dateStr}】');
    });

    it('外部匯入：補的〔日期〕照主線私聊時鐘', () => {
        const ext = section(pipeline, 'export async function importExternalMemoryText', 'export async function previewRangeOverlap');
        expect(ext).toContain('lineMemoryWriteClock(importChar)');
        expect(ext).toContain('clock: importClock');
    });

    it('他們的故事回寫：送進宮殿與排進待存記憶都帶那一對的時鐘', () => {
        const send = section(pairRun, 'export async function sendPairMemoriesToPalace', 'function readPalaceConfig');
        expect(send).toContain('pairClockFor(owner, partner)');
        expect(send).toContain('clock: writeClock');
        expect(send).toContain('{ ...input, clock: writeClock }');
    });
});

describe('小 App、節日活動、查手機想起記憶時照私聊的時鐘；角色之間照那一對', () => {
    const pipeline = readFileSync(new URL('./memoryPalace/pipeline.ts', import.meta.url), 'utf8');
    const rel = readFileSync(new URL('./relationshipChat.ts', import.meta.url), 'utf8');
    const card = readFileSync(new URL('../components/chat/sideCloudCard.ts', import.meta.url), 'utf8');

    it('沒指定時鐘的入口自己讀這張卡跟你私聊的時鐘；明寫 undefined 照現實', () => {
        const recall = pipeline.slice(pipeline.indexOf('export async function injectMemoryPalace'), pipeline.indexOf('const altOf = (char as { altOf?: string }).altOf;'));
        expect(recall).toContain("!(traceContext && 'storyTime' in traceContext)");
        expect(recall).toContain('chatMemoryTimeFor(char as unknown as CharacterProfile)');
    });

    it('角色之間（本機與雲端名片）明寫這一對的時鐘，不退回跟你私聊的那把', () => {
        expect(rel).toContain('storyTime: pairRecallTime(speaker, clock)');
        expect(card).toContain('speakerPalaceFor(a, base.recentMsgs, b.name, userA.name, pairClockFor(a, b, now))');
    });

    it('這一對照現實、說話那位沒設時區：照現實（undefined）', () => {
        const plain = char({ customTimezoneEnabled: false, customTimezone: undefined });
        expect(pairRecallTime(plain, null)).toBeUndefined();
        const clock = makeChatClock(char({ chatTime: frozenAt('1931-03-05T20:00') }), R);
        const time = pairRecallTime(plain, clock)!;
        expect(new Date(time.now).getFullYear()).toBe(1931);
    });
});
