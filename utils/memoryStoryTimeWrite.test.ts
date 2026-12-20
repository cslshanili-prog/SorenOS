/**
 * 記憶寫進宮殿時照故事的時鐘（2026-12-21，Liora：故意用過去的時間測一輪——見面設在 12/5，
 * 總結進宮殿卻寫成「12月18日開始的故事」「2026年12月19日下午」）。
 * 存的時間戳照舊是現實，寫給模型看的、存前把「今天、昨天」定成日期的、故事名，都照故事裡的。沒有時鐘一字不差。
 */
import { describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStory, Message } from '../types';
import type { MemoryNode } from './memoryPalace/types';
import { settleRelativeTime, memoryContentForRecall } from './memoryPalace/relativeTime';
import { extractionLineText, parseMemoryNodesFromBuffer, planExtractionScenes } from './memoryPalace/extraction';
import { sceneHeader } from './memoryPalace/scenes';
import { buildBatchCompressionPrompt } from './memoryPalace/eventBoxCompression';
import { settleRewrite, timeReference, buildTidyTextPrompt } from './memoryPalace/memoryTidy';
import { makeLineMemoryTime } from './lineStoryTime';
import { nodeStoryAt, writeClockOf, writeClockOfNodes, type MemoryNodeTime } from './storyTimeMap';
import { dateStoryLabel, storySpanText, storyStartedAt } from './dateStory';
import { buildDateSummaryMessages } from './dateSummary';
import { buildDateFinalSummaryMessages } from './dateStoryFinish';
import { makeDateClock } from './dateStoryTime';
import { getLocalDateKey } from './localDate';
import { archiveDayView } from './archiveStoryTime';
import { storyDateLabel } from './storyTimeMap';

const H = 3_600_000;
const D = 24 * H;
// 現實：12/18 晚上十點開始玩這場見面；故事設在 12/5 21:48
const R = new Date(2026, 11, 18, 22, 0).getTime();
const char = (over: Partial<CharacterProfile> = {}) => ({
    id: 'c1', name: '凱恩', avatar: '', description: '', systemPrompt: '你是凱恩。', memories: [], ...over,
}) as unknown as CharacterProfile;
const meeting = (over: Partial<DateStory> = {}): DateStory => ({
    id: 'd1', charId: 'c1', status: 'ongoing', createdAt: R, updatedAt: R,
    time: { source: 'custom', flow: 'flowing', customStart: '2026-12-05T21:48', anchorAt: R }, ...over,
});
const msg = (id: number, role: string, timestamp: number, metadata: Record<string, unknown> = { source: 'date', dateStoryId: 'd1' }, content = `第${id}則`) =>
    ({ id, charId: 'c1', role, type: 'text', content, timestamp, metadata }) as unknown as Message;
const clock = makeDateClock(char(), meeting(), R + 2 * D)!;
const timeOf = (m: Message) => clock.map(m.timestamp);
const node = (content: string, over: Partial<MemoryNode> = {}): MemoryNode => ({
    id: 'n1', charId: 'c1', content, room: 'living_room', tags: [], importance: 5, mood: 'neutral',
    embedded: false, createdAt: R + H, lastAccessedAt: 0, accessCount: 0, ...over,
});

describe('故事的時鐘換算', () => {
    it('見面設在 12/5：現實 12/18 晚上那幾句是故事裡的 12/5、隔天早上是 12/6', () => {
        expect(getLocalDateKey(new Date(clock.map(R + H)))).toBe('2026-12-05');
        expect(getLocalDateKey(new Date(clock.map(R + 12 * H)))).toBe('2026-12-06');
    });
});

describe('存前把「今天、昨天」定成日期', () => {
    it('沒有時鐘：照現實、一字不差', () => {
        const before = settleRelativeTime(node('今晚他穿了我的襯衫'), 'replace');
        expect(before.content).toContain('2026年12月18日');
        expect(before.content).not.toContain('12月5日');
    });
    it('有時鐘、沒有原訊息來源：照故事裡記憶那天（約）', () => {
        const at = writeClockOf(clock.map)!.atFor(null);
        const settled = settleRelativeTime(node('今晚他穿了我的襯衫'), 'replace', undefined, at);
        expect(settled.content).toContain('2026年12月5日');
        expect(settled.content).toContain('約');
        expect(settled.content).not.toContain('12月18日');
    });
    it('有原訊息來源、寫的時候記了故事裡的那天：照它換，不標約', () => {
        const anchored = node('昨天他發燒了', { relativeTimeAnchor: { dateKey: '2026-12-19', source: 'message', messageId: 3, storyDateKey: '2026-12-06' } });
        const settled = settleRelativeTime(anchored, 'replace', undefined, clock.map);
        expect(settled.content).toBe('2026年12月5日他發燒了');
    });
    it('舊錨點只有現實的那天：有時鐘就換算成故事裡的那天', () => {
        const anchored = node('昨天他發燒了', { relativeTimeAnchor: { dateKey: '2026-12-19', source: 'message', messageId: 3 } });
        expect(settleRelativeTime(anchored, 'replace', undefined, clock.map).content).toBe('2026年12月5日他發燒了');
        expect(settleRelativeTime(anchored, 'replace').content).toBe('2026年12月18日他發燒了');
    });
    it('召回補註：寫的時候記的故事日期優先', () => {
        const anchored = node('昨天他發燒了', { relativeTimeAnchor: { dateKey: '2026-12-19', source: 'message', messageId: 3, storyDateKey: '2026-12-06' } });
        expect(memoryContentForRecall(anchored, undefined, clock.map)).toBe('昨天〔2026年12月5日〕他發燒了');
        expect(memoryContentForRecall(anchored)).toBe('昨天〔2026年12月18日〕他發燒了');
    });
});

describe('送去整理的原文寫故事裡的時刻', () => {
    const lines = [msg(1, 'user', R + 10 * 60_000), msg(2, 'assistant', R + 12 * H, undefined, '昨天沒睡好')];
    it('行首時間', () => {
        expect(extractionLineText(lines[0], '凱恩', '小雨', timeOf)).toMatch(/^\[2026-12-05 21:58\] /);
        expect(extractionLineText(lines[0], '凱恩', '小雨')).toMatch(/^\[2026-12-18 22:10\] /);
    });
    it('場景標頭的起訖', () => {
        const [scene] = planExtractionScenes(lines.slice(0, 1), '凱恩', '小雨', { timeOf });
        expect(sceneHeader(scene, false, timeOf)).toContain('2026-12-05 21:58');
        expect(sceneHeader(scene)).toContain('2026-12-18 22:10');
    });
    it('模型照故事寫的日期對回現實、錨點另記故事裡的那天', () => {
        const scenes = planExtractionScenes(lines, '凱恩', '小雨', { timeOf });
        const nodes = parseMemoryNodesFromBuffer([
            { content: '12月6日早上他說昨天沒睡好', room: 'living_room', date: '2026-12-06', relativeTimeSource: 'M1' },
            { content: '他前一天發了燒', room: 'living_room', date: '2026-12-04' },
            { content: '寫錯年份', room: 'living_room', date: '2025-03-01' },
        ], { charId: 'c1', charName: '凱恩', userLabel: '小雨', messages: lines, scenes, includeEntities: false, timeOf });
        // 12/6 是第二則那天（現實 12/19 上午）
        expect(getLocalDateKey(new Date(nodes[0].createdAt))).toBe('2026-12-19');
        expect(nodes[0].relativeTimeAnchor).toEqual({ dateKey: '2026-12-19', source: 'message', messageId: 2, storyDateKey: '2026-12-06' });
        // 離這批的故事時間超過一天（跟以前照現實時同一個寬度）、寫錯年份：都回到這批的中點
        const mid = Math.round((lines[0].timestamp + lines[1].timestamp) / 2);
        expect(nodes[1].createdAt).toBe(mid);
        expect(nodes[2].createdAt).toBe(mid);
    });
    it('那天沒人說話（中間空了一天）：從故事時間最近的那則推過去', () => {
        const gap = [msg(1, 'user', R + 10 * 60_000), msg(2, 'assistant', R + 36 * H)];
        const scenes = planExtractionScenes(gap, '凱恩', '小雨', { timeOf });
        const [n] = parseMemoryNodesFromBuffer([{ content: '那天他在家發燒', room: 'living_room', date: '2026-12-06' }],
            { charId: 'c1', charName: '凱恩', userLabel: '小雨', messages: gap, scenes, includeEntities: false, timeOf });
        expect(n.createdAt).toBe(gap[0].timestamp + D);
        expect(getLocalDateKey(new Date(clock.map(n.createdAt)))).toBe('2026-12-06');
    });
    it('沒有時鐘：模型寫的現實日期照舊收', () => {
        const scenes = planExtractionScenes(lines, '凱恩', '小雨');
        const [n] = parseMemoryNodesFromBuffer([{ content: '一件事', room: 'living_room', date: '2026-12-19' }],
            { charId: 'c1', charName: '凱恩', userLabel: '小雨', messages: lines, scenes, includeEntities: false });
        expect(n.createdAt).toBe(new Date(2026, 11, 19, 12).getTime());
    });
});

describe('這條線的記憶時間：私聊照現實、只有見面設了時間也算', () => {
    it('都沒設：沒有（一字不差）', () => {
        expect(makeLineMemoryTime(char(), [meeting({ time: undefined })], R)).toBeNull();
        expect(makeLineMemoryTime(char(), [], R)).toBeNull();
    });
    it('私聊照現實、那場見面設在 12/5：見面的照那場、其餘照現實', () => {
        const line = makeLineMemoryTime(char(), [meeting()], R + 13 * H)!;
        expect(line.now).toBe(R + 13 * H);
        expect(line.chatAt(R)).toBe(R);
        expect(getLocalDateKey(new Date(line.storyAt('d1')!(R + H)))).toBe('2026-12-05');
        expect(getLocalDateKey(new Date(line.at(msg(1, 'user', R + H))))).toBe('2026-12-05');
        expect(line.at(msg(9, 'user', R + H, {}))).toBe(R + H);
    });
    it('見面時間關著：當成私聊的', () => {
        expect(makeLineMemoryTime(char(), [meeting({ time: { source: 'off', flow: 'flowing' } })], R)).toBeNull();
    });
});

describe('一次看好幾條舊記憶的地方（事件盒整合、消化、整理）', () => {
    const time: MemoryNodeTime = {
        at: n => (n.source?.kind === 'date' ? clock.map : (ms: number) => ms),
        now: () => clock.now,
    };
    const fromMeeting = node('今晚他穿了我的襯衫', { source: { kind: 'date', refId: 'd1' } });
    it('nodeStoryAt 不晚於現在、沒有時鐘照原樣', () => {
        expect(getLocalDateKey(new Date(nodeStoryAt(time, fromMeeting, fromMeeting.createdAt)))).toBe('2026-12-05');
        expect(nodeStoryAt(undefined, fromMeeting, 123)).toBe(123);
        expect(writeClockOfNodes(undefined)).toBeUndefined();
        expect(writeClockOfNodes(time)!.atFor(fromMeeting)(R)).toBe(clock.map(R));
    });
    it('事件盒整合的碎片日期照故事裡的', () => {
        const input = { box: { id: 'b1', name: '襯衫', charId: 'c1' } as never, oldSummaryContent: null, liveNodes: [fromMeeting] };
        expect(buildBatchCompressionPrompt([{ ...input, time }, { ...input, time }], '凱恩').user).toContain('[2026-12-05');
        expect(buildBatchCompressionPrompt([input, input], '凱恩').user).toContain('[2026-12-18');
    });
    it('整理記憶：換算用的那天與補日期照故事裡的', () => {
        expect(timeReference(fromMeeting, time)).toEqual({ key: '2026-12-05', approximate: true });
        expect(timeReference(fromMeeting)).toEqual({ key: '2026-12-18', approximate: true });
        expect(settleRewrite(fromMeeting, '今晚他穿了我的襯衫', time)).toContain('2026年12月5日');
        const people = { charName: '凱恩', userNameFor: () => '小雨', userNames: ['小雨'] };
        const prompt = buildTidyTextPrompt([fromMeeting], people, { time: true, person: false }, R + 13 * H, time);
        expect(prompt).toContain('2026年12月5日');
        expect(prompt).not.toContain('2026年12月18日');
    });
});

describe('見面故事名與總結', () => {
    it('沒取名的故事照故事裡開始的那天叫；沒給主角或沒有時鐘照現實', () => {
        expect(dateStoryLabel(meeting(), char())).toBe('12月5日開始的故事');
        expect(dateStoryLabel(meeting())).toBe('12月18日開始的故事');
        expect(dateStoryLabel(meeting({ time: undefined }), char())).toBe('12月18日開始的故事');
        expect(dateStoryLabel(meeting({ title: '半月灣' }), char())).toBe('半月灣');
        expect(getLocalDateKey(new Date(storyStartedAt(char(), meeting())))).toBe('2026-12-05');
    });
    it('總結的提示詞帶故事裡的時間；沒有時鐘一字不差', () => {
        const span = storySpanText(char(), meeting(), R + 10 * 60_000, R + 12 * H)!;
        expect(span).toContain('2026-12-05');
        expect(span).toContain('2026-12-06');
        expect(storySpanText(char(), meeting({ time: undefined }), R, R + H)).toBeUndefined();
        const base = { charName: '凱恩', userName: '小雨', messages: [msg(1, 'user', R)] };
        const [plain] = buildDateSummaryMessages(base);
        const [timed] = buildDateSummaryMessages({ ...base, storyTime: span });
        expect(timed.content).toContain(`這段劇情在故事裡的時間：${span}`);
        expect(String(timed.content).replace(`\n\n這段劇情在故事裡的時間：${span}。總結裡寫到日期、時間就照故事裡的，不寫「今天、昨天、今晚」這類說法。`, '')).toBe(plain.content);
        const [finalPlain] = buildDateFinalSummaryMessages({ charName: '凱恩', userName: '小雨', summaries: ['一', '二'] });
        const [finalTimed] = buildDateFinalSummaryMessages({ charName: '凱恩', userName: '小雨', summaries: ['一', '二'], storyTime: span });
        expect(finalTimed.content).toContain(span);
        expect(String(finalTimed.content).replace(`\n\n這場故事在故事裡的時間：${span}。回顧裡寫到日期、時間就照故事裡的，不寫「今天、昨天、今晚」這類說法。`, '')).toBe(finalPlain.content);
    });
});

describe('聊天設定的全量歸檔、神經鏈接的歸檔某日／批量總結：內文照故事日期', () => {
    const line = (m: Message) => `[${new Date(m.timestamp).getHours()}:${String(new Date(m.timestamp).getMinutes()).padStart(2, '0')}] ${m.content}`;
    const day = [msg(1, 'user', R + 10 * 60_000, {}), msg(2, 'assistant', R + 20 * 60_000, {})];
    it('沒有時鐘：日期與每行一字不差', () => {
        const view = archiveDayView(day, '2026-12-18', undefined, line);
        expect(view.dateText).toBe('2026-12-18');
        expect(view.rawLog).toBe(day.map(line).join('\n'));
    });
    it('有時鐘：日期是故事裡那天、每行的時刻照故事', () => {
        const view = archiveDayView(day, '2026-12-18', writeClockOf(clock.map), line);
        expect(view.dateText).toBe('2026-12-05');
        expect(view.rawLog).toContain('[21:58] 第1則');
        expect(view.rawLog).not.toContain('22:10');
    });
    it('一個現實日跨到故事裡的兩天：寫成「A～B」', () => {
        const late = [msg(1, 'user', R + 10 * 60_000, {}), msg(2, 'assistant', R + 5 * H, {})];
        expect(archiveDayView(late, '2026-12-18', writeClockOf(clock.map), line).dateText).toBe('2026-12-05～2026-12-06');
    });
    it('月度精煉：碎片行首的日期換成故事裡的，月份也是', () => {
        const time = { now: R + 2 * D, at: clock.map };
        expect(storyDateLabel('2026-12-18: 他穿了我的襯衫 (auto)', time)).toBe('2026-12-05: 他穿了我的襯衫 (auto)');
        expect(storyDateLabel('2026-12', time)).toBe('2026-12');
        expect(storyDateLabel('2026-12-18: 一', undefined)).toBe('2026-12-18: 一');
    });
});
