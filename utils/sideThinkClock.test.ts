// 私聊的「想一想」照私聊的時鐘（2026-12-24，Liora：「好，照私聊的時間改吧」）
// 本機 prepareSideThink 和交給雲端（thinkCoreTemplate＋sideThinkMessages）送出去的字要一樣，到點晚 3 分鐘也一樣
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const chatMsgs: any[] = [];
const pairMsgs: any[] = [];
vi.mock('./db', () => ({
    DB: {
        getRecentMessagesByCharId: async (id: unknown) => (typeof id === 'string' && id.startsWith('pair~') ? [...pairMsgs] : [...chatMsgs]),
        getMessagesByCharId: async () => [...chatMsgs],
        saveMessage: async () => 1,
    },
}));
vi.mock('./memoryPalace/pipeline', () => ({ injectMemoryPalace: async () => {} }));
vi.mock('./chatContextRange', () => ({ loadCharacterContextMessages: async () => [] }));
vi.mock('./devDebug', async (orig) => ({ ...(await orig() as object), isPersonaLinesEnabled: () => true }));
vi.mock('./analytics', () => ({ trackEvent: vi.fn() }));

import type { CharacterProfile, UserProfile } from '../types';
import { prepareSideThink, sideCoreTimeOptions, sideThinkInputs } from '../components/chat/sideThinkRun';
import { thinkCoreTemplate } from '../components/chat/sideCloudCard';
import { edgeThinkTime, runSideCloudChain, sideCloudNowText, sideThinkMessages } from './sideCloudChain';
import { sideNowText, sideNowTextFor } from './sideThinkCore';
import { SIDE_TIME_TOKEN, type SideCard, type SideEdge, type SideThinkJob } from './sideCloudJob';
import { wallClockToTimestamp } from './timezone';

const TZ = 'Asia/Taipei';
const NOW = Date.UTC(2026, 11, 24, 2, 30); // 台北 12/24 10:30
const LATER = NOW + 3 * 60_000;
const profileBase = { name: '小月', avatar: '', bio: '', personas: [] } as unknown as UserProfile;
const apiConfig = { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'm' } as any;

const ch = (id: string, patch: Partial<CharacterProfile> = {}) => ({
    id, name: id, description: '', systemPrompt: `你是${id}。`, avatar: '', memories: [], groupId: 'w1',
    primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__'],
    customTimezoneEnabled: true, customTimezone: TZ, ...patch,
}) as CharacterProfile;

const flowing = { source: 'custom' as const, flow: 'flowing' as const, customStart: '2026-12-06T19:00', anchorAt: NOW };
const frozen = { ...flowing, flow: 'frozen' as const };

const makeCast = (patch: Partial<CharacterProfile> = {}) => {
    const a = ch('阿青', {
        sideMessagesOff: false, relationships: [{ id: 'r', targetId: '白玉', description: '室友' }] as any, ...patch,
    });
    const b = ch('白玉', { sideMessagesOff: false, relationships: [{ id: 'r', targetId: '阿青', description: '室友' }] as any });
    return [a, b];
};

const chatLine = { charId: '阿青', personaKey: '__real__', replyAt: NOW - 10 * 60_000 } as any;

/** 本機那一份 */
async function local(chars: CharacterProfile[], line: any, now: number) {
    vi.setSystemTime(now);
    const prep = await prepareSideThink({ char: chars[0], line, characters: chars, profileBase, apiConfig, groups: async () => [], isViewingChat: () => false, now });
    if (!prep || prep === 'skip') throw new Error('應該要想');
    return prep.messages;
}

/** 雲端那一份：交任務時組（submitNow），到點（fireAt）照任務現寫 */
async function cloud(chars: CharacterProfile[], line: any, submitNow: number, fireAt: number) {
    vi.setSystemTime(submitNow);
    const inputs = await sideThinkInputs({ char: chars[0], line, characters: chars, profileBase, apiConfig, groups: async () => [], isViewingChat: () => false, now: submitNow });
    if (!inputs || inputs === 'skip') throw new Error('應該要想');
    const { sv } = inputs;
    const think = thinkCoreTemplate(sv.view, sv.user, { timeOptions: sideCoreTimeOptions(sv), clock: sv.clock, now: submitNow });
    const job = { system: think.template, time: think.time, tz: TZ, prompt: inputs.prompt } as unknown as SideThinkJob;
    vi.setSystemTime(fireAt);
    return sideThinkMessages(job, fireAt);
}

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    chatMsgs.length = 0;
    pairMsgs.length = 0;
    chatMsgs.push(
        { id: 1, charId: '阿青', role: 'user', type: 'text', content: '晚安', timestamp: NOW - 12 * 60_000 },
        { id: 2, charId: '阿青', role: 'assistant', type: 'text', content: '晚安，早點睡', timestamp: NOW - 11 * 60_000 },
    );
});
afterEach(() => { vi.useRealTimers(); });

describe('sideNowTextFor：照時間感知三檔', () => {
    const at = wallClockToTimestamp('2026-12-06T19:00', TZ);
    it('精確、沒有架空曆法：跟原本那句一字不差', () => {
        expect(sideNowTextFor({ level: 'precise', tz: TZ }, at)).toBe(sideNowText(at, TZ));
        expect(sideNowText(at, TZ)).toContain('12/6');
        expect(sideNowText(at, TZ)).toContain('19:00');
    });
    it('不知道：不寫；粗略：只有日期和早中晚', () => {
        expect(sideNowTextFor({ level: 'none', tz: TZ }, at)).toBeUndefined();
        expect(sideNowTextFor(null, at)).toBeUndefined();
        const coarse = sideNowTextFor({ level: 'coarse', tz: TZ }, at)!;
        expect(coarse).toContain('12');
        expect(coarse).toContain('6');
        expect(coarse).not.toMatch(/\d{1,2}:\d{2}/);
        expect(coarse).toContain('晚上');
    });
});

describe('跟你私聊之後想一想：照那條線的私聊時鐘', () => {
    it('沒設時間：照現實、本機跟以前同一句', async () => {
        const [sys, user] = await local(makeCast(), chatLine, NOW);
        expect(user.content).toContain(`現在是 ${sideNowText(NOW, TZ)}。`);
        expect(user.content).toContain('12/24');
        expect(sys.content).not.toContain('2026-12-06');
    });
    it('設了 12/6 19:00 流動：「現在是」和核心上下文的當前時間都是 12/6，不會看到 12/24', async () => {
        const [sys, user] = await local(makeCast({ chatTime: flowing }), chatLine, NOW);
        expect(user.content).toContain(`現在是 ${sideNowText(wallClockToTimestamp('2026-12-06T19:00', TZ), TZ)}。`);
        expect(user.content).not.toContain('12/24');
        expect(sys.content).toContain('### 當前時間');
        expect(sys.content).not.toContain('12月24日');
        expect(sys.content).toMatch(/12月6日/);
    });
    it('時間感知「不知道」：提示詞不寫現在幾點', async () => {
        const [, user] = await local(makeCast({ chatTime: flowing, timeAwareness: 'none' } as any), chatLine, NOW);
        expect(user.content).not.toContain('現在是');
    });
    it('時間感知「粗略」：只有日期和早中晚', async () => {
        const [, user] = await local(makeCast({ chatTime: flowing, timeAwareness: 'coarse' } as any), chatLine, NOW);
        expect(user.content).toContain('現在是 ');
        expect(user.content).not.toMatch(/現在是 [^。]*\d{1,2}:\d{2}/);
    });

    const cases: Array<[string, Partial<CharacterProfile>]> = [
        ['沒設時間', {}],
        ['自定義流動', { chatTime: flowing }],
        ['自定義停住', { chatTime: frozen }],
        ['粗略', { chatTime: flowing, timeAwareness: 'coarse' } as any],
        ['不知道', { chatTime: flowing, timeAwareness: 'none' } as any],
        // 說話語言（plans/chat-language.md 第 10 節）：想一想寫出去的私訊照它寫，雲端同一份
        ['說英文、翻成繁中', { chatLanguage: { speak: '英文', translateTo: '繁體中文' } }],
        ['說英文＋自定義流動', { chatTime: flowing, chatLanguage: { speak: '英文', translateTo: '繁體中文' } }],
    ];
    for (const [name, patch] of cases) {
        it(`雲端跟本機逐字一樣（${name}，交出去 3 分鐘後到點）`, async () => {
            const chars = makeCast(patch);
            const want = await local(chars, chatLine, LATER);
            const got = await cloud(chars, chatLine, NOW, LATER);
            expect(got[0].content).toBe(want[0].content);
            expect(got[1].content).toBe(want[1].content);
            expect(want[0].content.includes('[語言設定]')).toBe(!!patch.chatLanguage);
        });
    }
});

describe('被私訊、角色私聊之後想一想：照那一對的時鐘', () => {
    const dmLine = {
        charId: '阿青', personaKey: '', replyAt: NOW - 60_000,
        scene: { kind: 'dm', pairId: 'pair~白玉~阿青', otherId: '白玉', chain: { id: 'c', hop: 1, visited: ['白玉', '阿青'] } },
    } as any;
    it('只有一位設了時間：跟著那位的私聊時鐘（pairClockFor）', async () => {
        pairMsgs.push({ id: 1, charId: 'pair~白玉~阿青', role: 'assistant', type: 'text', content: '在嗎', timestamp: NOW - 60_000, metadata: { pairSpeakerId: '白玉' } });
        const [sys, user] = await local(makeCast({ chatTime: flowing }), dmLine, NOW);
        expect(user.content).toContain(`現在是 ${sideNowText(wallClockToTimestamp('2026-12-06T19:00', TZ), TZ)}。`);
        expect(sys.content).toMatch(/12月6日/);
    });
    it('都沒設：照現實', async () => {
        pairMsgs.push({ id: 1, charId: 'pair~白玉~阿青', role: 'assistant', type: 'text', content: '在嗎', timestamp: NOW - 60_000, metadata: { pairSpeakerId: '白玉' } });
        const [, user] = await local(makeCast(), dmLine, NOW);
        expect(user.content).toContain(`現在是 ${sideNowText(NOW, TZ)}。`);
    });
});

describe('雲端：時間那段與「現在是」同一份', () => {
    const base = { level: 'precise' as const, tz: TZ };
    it('sideCloudNowText：差多少、停在哪、null 不寫', () => {
        expect(sideCloudNowText(null, NOW)).toBeUndefined();
        expect(sideCloudNowText(base, NOW)).toBe(sideNowText(NOW, TZ));
        expect(sideCloudNowText({ ...base, offsetMs: -3_600_000 }, NOW)).toBe(sideNowText(NOW - 3_600_000, TZ));
        expect(sideCloudNowText({ ...base, frozenAt: 1_000_000 }, NOW)).toBe(sideNowText(1_000_000, TZ));
    });
    it('edgeThinkTime：那一對有時鐘就用它的差值與那句話，等級照自己的', () => {
        expect(edgeThinkTime(null, { ...base, offsetMs: 5 })).toBeNull();
        expect(edgeThinkTime(base, null)).toBe(base);
        expect(edgeThinkTime(base, base)).toBe(base);
        expect(edgeThinkTime({ level: 'coarse', tz: TZ }, { ...base, offsetMs: 5, clockNote: '（故事時間）' }))
            .toEqual({ level: 'coarse', tz: TZ, offsetMs: 5, clockNote: '（故事時間）' });
        expect(edgeThinkTime(base, { ...base, frozenAt: 9, clockNote: '（停著）' })).toEqual({ ...base, frozenAt: 9, clockNote: '（停著）' });
    });
    it('被私訊的人接著想：照那一對的時鐘說現在', async () => {
        const offset = wallClockToTimestamp('2026-12-06T19:00', TZ) - NOW;
        const edge = (pairId: string, otherName: string, extra: Partial<SideEdge> = {}): SideEdge => ({
            pairId, otherName, time: null, palace: '', plates: '', bond: '', crossNote: '', affinity: 10, tail: [], history: [], ...extra,
        });
        const card = (id: string, name: string, edges: Record<string, SideEdge>): SideCard => ({
            v: 1, charId: id, name, refreshedAt: 0, credId: `${id}--side`, canThink: true, thinkCore: `核心 ${name}\n${SIDE_TIME_TOKEN}`, thinkTime: base,
            userName: '小月', speakerCore: `說話核心 ${name}\n`, recent: '（暫無最近聊天）',
            targets: { personas: [{ key: 'p1', name: '小月' }], chars: [] as any }, log: [], edges,
        });
        const cards = {
            a: card('a', '阿青', { b: edge('pair~a~b', '白玉') }),
            b: card('b', '白玉', { a: edge('pair~a~b', '阿青', { time: { ...base, offsetMs: offset, clockNote: '（故事）' } }) }),
        };
        const job = {
            v: 1, jobId: 'j', charId: 'a', personaKey: 'p1', lineKey: 'a::p1', replyAt: NOW, credId: 'a--side', mainCredId: 'a--side', notify: false,
            system: SIDE_TIME_TOKEN, time: base, tz: TZ,
            prompt: { speakerName: '阿青', userName: '小月', history: [], targets: { personas: [], chars: [{ id: 'b', name: '白玉' }] }, allowPrivate: true, allowDm: true },
            dmLast: {}, names: { a: '阿青', b: '白玉' }, createdAt: NOW,
        } as unknown as SideThinkJob;
        const calls: any[] = [];
        const replies = ['嗯？\n[[Δ:0]]', '沒事[[完]]', '{"thought":"","actions":[]}'];
        await runSideCloudChain({
            job, cards, now: () => NOW, startedAt: NOW, newId: () => 'x', rand: () => 0,
            llm: async (c) => { calls.push(c); return replies.shift() || ''; },
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: '白玉', messages: ['在嗎'] }] }),
        });
        const think = calls.find(c => c.purpose === 'think');
        expect(think).toBeTruthy();
        expect(think.messages[1].content).toContain(`現在是 ${sideNowText(NOW + offset, TZ)}。`);
        expect(think.messages[0].content).toContain('（故事）');
    });
});
