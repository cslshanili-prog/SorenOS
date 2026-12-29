/**
 * 好幾個人的見面送出去的東西（plans/meeting-merge.md 第 4 節）：每位的檔案、這場的經過、名單那段、加人、巨集、開場。
 * 讀資料庫的三樣（最近的私下往來、記憶召回、別處聊過的）用 deps 換掉。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, Message, UserProfile } from '../types';
import type { MeetingPresetDoc } from './meetingPreset/types';
import {
    buildMultiMeetingPresetPayload, buildMultiPeekPayload, buildMultiSessionPayload, gatherMeeting, type MeetingMultiBase,
} from './meetingMultiPayload';

const NOW = Date.UTC(2026, 11, 18, 13, 0, 0);

const sharedBook = { id: 'wShared', title: '學園', content: '學園的規矩', position: 1, constant: true };

const host = (): CharacterProfile => ({
    id: 'c1', name: '凱恩', avatar: '', description: '會長', systemPrompt: '你是凱恩。', memories: [],
    worldview: '學園都市', groupId: 'g1',
    customTimezoneEnabled: true, customTimezone: 'Asia/Taipei',
    fixedLines: [{ id: 'f1', trigger: '晚安', reply: '晚安，明天見。' }],
    dateStyleConfig: { style: 'plain', pov: 'third-you' },
    dateScenario: '放學後的學生會室',
    mountedWorldbooks: [sharedBook, { id: 'wHost', title: '凱恩', content: '凱恩自己的設定', position: 0, constant: true }],
} as unknown as CharacterProfile);

const guest = (): CharacterProfile => ({
    id: 'c2', name: '阿澈', avatar: '', description: '副會長', systemPrompt: '你是阿澈。', memories: [],
    worldview: '學園都市', groupId: 'g1',
    fixedLines: [{ id: 'g1', trigger: '晚安', reply: '睡吧。' }],
    mountedWorldbooks: [sharedBook],
} as unknown as CharacterProfile);

const other = (): CharacterProfile => ({
    id: 'c3', name: '小林', avatar: '', description: '書記', systemPrompt: '你是小林。', memories: [],
    groupId: 'g1',
} as unknown as CharacterProfile);

const user = { name: '小雨', bio: '學生' } as UserProfile;

const row = (id: number, role: 'user' | 'assistant', content: string, onStage?: string[], extra: Record<string, unknown> = {}): Message => ({
    id, charId: 'c1', role, type: 'text', content, timestamp: NOW - (60 - id * 3) * 60_000,
    metadata: { source: 'date', dateStoryId: 's1', ...(onStage ? { dateOnStage: onStage } : {}), ...extra },
} as Message);

const history = (): Message[] => [
    { id: 1, charId: 'c1', role: 'user', type: 'text', content: '私聊的話', timestamp: NOW - 3_600_000, metadata: {} } as Message,
    row(3, 'assistant', '他抬頭看了你一眼。\n「來了。」'),
    row(4, 'user', '「外面在下雨」我把傘收起來'),
    row(5, 'assistant', '門被推開，阿澈探頭進來。\n「我也來。」', ['c1', 'c2'], { dateSceneNote: '同場還有「阿澈」' }),
    row(6, 'user', '「晚安」', ['c1', 'c2']),
];

const story = (over: Partial<DateStory> = {}): DateStory => ({
    id: 's1', charId: 'c1', cast: ['c1', 'c2'], castAuto: true, startedAt: NOW - 3_600_000,
    ...over,
} as unknown as DateStory);

const guestRecent: Message[] = [
    { id: 101, charId: 'c2', role: 'user', type: 'text', content: '明天要開會嗎', timestamp: NOW - 7_200_000, metadata: {} } as Message,
    { id: 102, charId: 'c2', role: 'assistant', type: 'text', content: '要，別遲到', timestamp: NOW - 7_100_000, metadata: {} } as Message,
];

const base = (over: Partial<MeetingMultiBase> = {}): MeetingMultiBase & { recalls: string[] } => {
    const recalls: string[] = [];
    return {
        story: story(),
        host: host(),
        guests: [guest()],
        characters: [host(), guest(), other()],
        userProfile: user,
        profileBase: user,
        allMsgs: history(),
        emojis: [],
        recap: '### 前情提要\n他們吵過架。\n',
        clock: null,
        joinSuggest: true,
        recalls,
        deps: {
            loadRecent: async view => (view.id === 'c2' ? guestRecent : []),
            recall: async view => { recalls.push(view.id); },
            loadOtherChats: async () => ({ pair: '', group: '' }),
        },
        ...over,
    };
};

beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const text = (content: unknown): string => (typeof content === 'string' ? content : JSON.stringify(content));

describe('收集', () => {
    it('每位在場的角色一塊檔案，各自召回，名單照這場', async () => {
        const input = base();
        const g = await gatherMeeting(input, '「晚安」');
        expect(g.onStage.map(a => a.view.id)).toEqual(['c1', 'c2']);
        expect(g.onStageNames).toEqual(['凱恩', '阿澈']);
        expect(input.recalls.sort()).toEqual(['c1', 'c2']);
        expect(g.onStage[0].block).toContain('### 【凱恩】');
        expect(g.onStage[1].block).toContain('### 【阿澈】');
        expect(g.onStage[1].knowsUser).toBe(true);
        expect(g.onStage[1].parts.recent).toContain('### 【阿澈】最近的私下往來（這場見面以外，2 則）');
        expect(g.onStage[1].parts.recent).toMatch(/小雨：.*明天要開會嗎/);
        expect(g.onStage[1].parts.recent).toMatch(/阿澈：.*要，別遲到/);
        expect(g.onStage[0].parts.recent).toBe('');
    });

    it('這場的經過：只拿這場的正本、插名單那句、不帶主角那句同場還有誰；本輪那則不進歷史', async () => {
        const g = await gatherMeeting(base(), '「晚安」');
        const all = g.history.map(m => text(m.content)).join('\n');
        expect(all).not.toContain('私聊的話');
        expect(all).toContain('〔這時在場：「凱恩」〕');
        expect(all).toContain('〔這一段起在場：「凱恩」「阿澈」；來了：「阿澈」〕');
        expect(all).not.toContain('同場還有「阿澈」');
        expect(all).not.toContain('「晚安」');
        expect(g.castNote).toContain('「阿澈」是後來才加進來的');
    });

    it('條數：actorRecentLimit 截最近幾則，0 就不帶', async () => {
        const one = await gatherMeeting(base({ story: story({ actorRecentLimit: 1 }) }), '');
        expect(one.onStage[1].parts.recent).toContain('（這場見面以外，1 則）');
        expect(one.onStage[1].parts.recent).not.toContain('明天要開會嗎');
        const none = await gatherMeeting(base({ story: story({ actorRecentLimit: 0 }) }), '');
        expect(none.onStage[1].parts.recent).toBe('');
    });

    it('不在場的不寫檔案；拿不到角色卡的不算', async () => {
        const g = await gatherMeeting(base({ story: story({ cast: ['c1', 'c2', 'cX'], offstageIds: ['c2'] }) }), '');
        expect(g.onStage.map(a => a.view.id)).toEqual(['c1']);
        expect(g.castRefs.map(r => r.id)).toEqual(['c1', 'c2']);
        expect(g.castNote).toContain('現在不在場：「阿澈」');
    });

    it('每位帶自己在別處聊過的（角色私聊、近期群聊）；演的那場不帶記憶就不讀（2026-12-24）', async () => {
        const pair = '\n### 【你私下跟別人聊的 · 用戶不在場】\n小林：明天記得去機場送小雨\n阿澈：知道了\n';
        const group = '\n### 【群聊背景 · 你親歷的近期群聊】\n[群：學生會] 小林: 誰去送機？\n';
        const asked: string[] = [];
        const deps = {
            loadRecent: async () => [] as Message[],
            recall: async () => {},
            loadOtherChats: async (view: CharacterProfile) => { asked.push(view.id); return view.id === 'c2' ? { pair, group } : { pair: '', group: '' }; },
        };
        const g = await gatherMeeting(base({ deps }), '「晚安」');
        expect(asked.sort()).toEqual(['c1', 'c2']);
        expect(g.onStage[1].parts.others).toBe(`${group}${pair}`.trim());
        expect(g.onStage[1].block).toContain('明天記得去機場送小雨');
        expect(g.onStage[1].block).toContain('[群：學生會] 小林: 誰去送機？');
        expect(g.onStage[0].parts.others).toBe('');
        expect(g.onStage[0].block).not.toContain('送機');
        // 演的那場、不帶記憶：不讀
        asked.length = 0;
        const play = await gatherMeeting(base({ deps, story: story({ fiction: true, carryMemory: false }) }), '「晚安」');
        expect(asked).toEqual([]);
        expect(play.onStage.every(a => !a.block.includes('送機'))).toBe(true);
    });

    it('不認識在場的你：寫成剛認識', async () => {
        const stranger = { ...guest(), knowsNobody: true } as CharacterProfile;
        const g = await gatherMeeting(base({ guests: [stranger] }), '');
        expect(g.onStage[1].knowsUser).toBe(false);
        expect(g.onStage[1].parts.presence).toContain('「阿澈」私下不認識「小雨」');
    });
});

describe('內建規則', () => {
    it('送出：每位的檔案、共用的世界書只掃一次、名單那段、加人、每位的固定台詞', async () => {
        const { messages } = await buildMultiSessionPayload({ ...base(), userText: '「晚安」', variant: 'send' });
        const system = text(messages[0].content);
        expect(system).toContain('### 【凱恩】');
        expect(system).toContain('### 【阿澈】');
        expect(system.split('學園的規矩').length - 1).toBe(1);
        expect(system).toContain('凱恩自己的設定');
        expect(system).toContain('### 好幾個人同場的寫法');
        expect(system).toContain('### 這場見面有誰');
        expect(system).toContain('[[離席|名字]]');
        expect(system).toContain('[[加入|名字]]');
        expect(system).toContain('小林');
        expect(system).toContain('他們吵過架');
        expect(system).toContain('放學後的學生會室');
        // 同一個世界觀只寫一次
        expect(system.split('學園都市').length - 1).toBe(1);
        const turn = text(messages[messages.length - 1].content);
        expect(turn).toContain('在場的是「凱恩」「阿澈」');
        expect(turn).toContain('晚安，明天見。');
        expect(turn).toContain('睡吧。');
    });

    it('主角關掉加人就不教', async () => {
        const { messages } = await buildMultiSessionPayload({ ...base({ joinSuggest: false }), userText: '「晚安」', variant: 'send' });
        expect(text(messages[0].content)).not.toContain('[[加入|名字]]');
    });

    it('AI 不能讓人來去時不教離席入場', async () => {
        const { messages } = await buildMultiSessionPayload({ ...base({ story: story({ castAuto: false }) }), userText: '「晚安」', variant: 'reroll' });
        expect(text(messages[0].content)).not.toContain('[[離席|名字]]');
        expect(text(messages[messages.length - 1].content)).toContain('Reroll');
    });

    it('開了語音：教台詞先標說話的人；開了觀測：每位在場的角色各一塊（plans/meeting-merge.md 第 5 節）', async () => {
        const h = { ...host(), dateVoiceEnabled: true, dateObserve: { enabled: true } } as CharacterProfile;
        const { messages } = await buildMultiSessionPayload({ ...base({ host: h }), userText: '「晚安」', variant: 'send' });
        const all = messages.map(m => text(m.content)).join('\n');
        expect(all).toContain('[@名字]');
        expect(all).toContain('開頭先標說話的人 [@名字] 再帶英文語氣標籤');
        expect(all).toContain('這一段在場的角色有「凱恩」、「阿澈」');
        expect(all).toContain('對象｜（名字）');
        const peek = await buildMultiPeekPayload({ ...base({ host: h }), openingMode: 'invite', meetup: { place: '咖啡店' } });
        const peekText = text(peek.messages[peek.messages.length - 1].content);
        expect(peekText).toContain('替每位在場的角色各輸出一塊觀測');
        expect(peekText).toContain('對象｜（名字）');
        // 沒開就都不教
        const plain = await buildMultiSessionPayload({ ...base(), userText: '「晚安」', variant: 'send' });
        const plainAll = plain.messages.map(m => text(m.content)).join('\n');
        expect(plainAll).not.toContain('[@名字]');
        expect(plainAll).not.toContain('對象｜');
    });

    it('開場（感知）：這場的經過全部當前情，任務是 TA 們一起', async () => {
        const { messages } = await buildMultiPeekPayload({ ...base(), openingMode: 'invite', meetup: { place: '咖啡店' } });
        const peek = text(messages[messages.length - 1].content);
        expect(peek).toContain('[這場到目前為止 (Previous Context)]');
        expect(peek).toContain('「晚安」');
        expect(peek).toContain('由「凱恩」「阿澈」一起以合理的方式去見小雨');
        expect(peek).toContain('這次「阿澈」也一起');
        expect(text(messages[0].content)).toContain('### 【阿澈】');
    });
});

describe('自訂預設', () => {
    const doc: MeetingPresetDoc = {
        schema: 'soren.meeting-preset', version: 1, name: 't', generation: { temperature: 1.1 }, regexScripts: [], groups: [], globalVars: {},
        prompts: [
            { id: 'main', name: 'main', enabled: true, role: 'system', content: '主提示：{{char}} 與 {{user}}' },
            { id: 'charDescription', name: 'cd', enabled: true, role: 'system', content: '', slot: 'charDescription' },
            { id: 'worldInfoAfter', name: 'wa', enabled: true, role: 'system', content: '', slot: 'worldInfoAfter' },
            { id: 'memory', name: 'm', enabled: true, role: 'system', content: '', slot: 'memory' },
            { id: 'soren', name: 's', enabled: true, role: 'system', content: '', slot: 'soren' },
            { id: 'chatHistory', name: 'h', enabled: true, role: 'system', content: '', slot: 'chatHistory' },
        ],
    } as unknown as MeetingPresetDoc;

    it('{{char}} 是在場的名字，佔位照每位接，名單與規則放 soren', async () => {
        const { messages, generation } = await buildMultiMeetingPresetPayload({ ...base(), preset: doc, userText: '「晚安」' });
        const all = messages.map(m => text(m.content)).join('\n----\n');
        expect(all).toContain('主提示：凱恩、阿澈 與 小雨');
        expect(all).toContain('【凱恩】');
        expect(all).toContain('【阿澈】');
        expect(all).toContain('### 【阿澈】最近的私下往來');
        expect(all).toContain('### 這場見面有誰');
        expect(all).toContain('### 好幾個人同場的寫法');
        expect(all).toContain('〔這一段起在場：「凱恩」「阿澈」；來了：「阿澈」〕');
        expect(all.split('學園的規矩').length - 1).toBe(1);
        expect(generation.temperature).toBe(1.1);
    });

    it('別處聊過的放在記憶那格（2026-12-24）', async () => {
        const deps = {
            loadRecent: async () => [] as Message[],
            recall: async () => {},
            loadOtherChats: async (view: CharacterProfile) => (view.id === 'c2'
                ? { pair: '\n### 【你私下跟別人聊的 · 用戶不在場】\n小林：明天記得去機場送小雨\n', group: '' }
                : { pair: '', group: '' }),
        };
        const { messages } = await buildMultiMeetingPresetPayload({ ...base({ deps }), preset: doc, userText: '「晚安」' });
        const memory = messages.map(m => text(m.content)).find(t => t.includes('明天記得去機場送小雨'));
        expect(memory).toBeDefined();
        expect(memory).toContain('【阿澈】');
    });

    it('開場：沒有本輪的用戶訊息，經過全部進歷史', async () => {
        const { messages } = await buildMultiMeetingPresetPayload({ ...base(), preset: doc, userText: '（這一則是這場見面的開場）', opening: true });
        const all = messages.map(m => text(m.content)).join('\n----\n');
        expect(all).toContain('「晚安」');
        expect(all).toContain('（這一則是這場見面的開場）');
    });
});

// 大家在哪（2026-12-29 Liora：八個角色在不同國家開線上會議，時間照誰；utils/meetingPlace.ts）
describe('大家在哪', () => {
    // 主角在台北，阿澈在洛杉磯；NOW＝台北 12/18 21:00＝洛杉磯 12/18 05:00
    const laGuest = (): CharacterProfile => ({ ...guest(), customTimezoneEnabled: true, customTimezone: 'America/Los_Angeles' } as CharacterProfile);
    const apartBase = (over: Partial<MeetingMultiBase> = {}) => base({ story: story({ place: { mode: 'apart' } }), guests: [laGuest()], userProfile: { ...user, timezone: 'Asia/Tokyo' } as UserProfile, ...over });
    const clock = { now: NOW, frozen: false, custom: true, map: (ms: number) => ms, storyId: 's1', tz: 'Asia/Taipei' };

    it('沒設：跟以前一字不差（同一個地方、照主角那邊）', async () => {
        const plain = await buildMultiSessionPayload({ ...base(), userText: '「晚安」', variant: 'send' });
        const together = await buildMultiSessionPayload({ ...base({ story: story({ place: { mode: 'together' } }) }), userText: '「晚安」', variant: 'send' });
        expect(together.messages.map(m => text(m.content))).toEqual(plain.messages.map(m => text(m.content)));
        expect(text(plain.messages[0].content)).toContain('**面對面**');
    });

    it('各在各的地方：列每位那邊幾點、線上見、每輪最後那句也是各自那邊', async () => {
        const built = await buildMultiSessionPayload({ ...apartBase({ clock }), userText: '「晚安」', variant: 'send' });
        const system = text(built.messages[0].content);
        expect(system).toContain('### 大家在哪（各在各的地方）');
        // 台北不在時區選單裡：地名照 IANA 的末段
        expect(system).toContain('- 【凱恩】在台北，當地 2026-12-18 21:00');
        expect(system).toContain('- 【阿澈】在洛杉磯，當地 2026-12-18 05:00');
        expect(system).toContain('- 小雨（用戶這一方）在東京，當地 2026-12-18 22:00');
        expect(system).toContain('都照【凱恩】那邊的時間');
        expect(system).toContain('[[離席|名字]]');
        expect(system).toContain('**線上**的見面');
        expect(system).not.toContain('**面對面**');
        expect(system).toContain('大家**各在各的地方**');
        expect(system).toContain('1. **Time**: 大家各在各的地方');
        expect(system).not.toContain('當前時間 ');
        const turn = text(built.messages[built.messages.length - 1].content);
        expect(turn).toMatch(/故事裡現在各自那邊是：凱恩 2026-12-18 21:00.*、阿澈 2026-12-18 05:00.*、小雨 2026-12-18 22:00/);
    });

    it('各在各的地方的開場：連上線，不是走過去', async () => {
        const built = await buildMultiPeekPayload({ ...apartBase({ clock }), openingMode: 'approach' });
        const all = built.messages.map(m => text(m.content)).join('\n');
        expect(all).toContain('正要連上線');
        expect(all).toContain('大家各在各的地方，每個人那邊現在幾點見「大家在哪」那段。');
        expect(all).toContain('### 大家在哪（各在各的地方）');
    });

    it('同一個地方＋巴黎：大家都照巴黎報時（不寫時差）', async () => {
        const paris = base({ story: story({ place: { mode: 'together', tz: 'Europe/Paris' } }), userProfile: { ...user, timezone: 'Asia/Tokyo' } as UserProfile });
        const real = await buildMultiSessionPayload({ ...paris, userText: '「晚安」', variant: 'send' });
        const system = text(real.messages[0].content);
        // 真實時鐘：主角那份「當前時間」照巴黎（12/18 14:00）
        expect(system).toContain('現在是 2026年12月18日 週五 下午 14:00');
        expect(system).not.toContain('21:00');
        expect(system).not.toContain('東京');
        const custom = await buildMultiSessionPayload({ ...paris, clock, userText: '「晚安」', variant: 'send' });
        expect(text(custom.messages[0].content)).toContain('1. **Time**: 當前時間 2026-12-18 14:00');
        expect(text(custom.messages[custom.messages.length - 1].content)).toContain('故事裡現在是 2026-12-18 14:00');
    });

    it('記憶召回的日期：各在各的照每位那邊', async () => {
        const seen: Record<string, number | undefined> = {};
        const input = apartBase({ clock });
        input.deps = { ...input.deps!, recall: async (view, _q, _u, _c, _i, storyTime) => { seen[view.id] = storyTime?.value?.now; } };
        await gatherMeeting(input, '');
        // 牆上時間（用設備的時區讀出來就是那邊的鐘）：台北那位 12/18 21 點、洛杉磯那位 12/18 5 點
        const wall = (ms?: number) => { const d = new Date(ms!); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}`; };
        expect(wall(seen.c1)).toBe('12/18 21');
        expect(wall(seen.c2)).toBe('12/18 5');
    });

    it('自訂預設：時間那格放「大家在哪」、最後一則照各自那邊', async () => {
        const preset = {
            schema: 'soren.meeting-preset', version: 1, name: 't', generation: {}, regexScripts: [], groups: [], globalVars: {},
            prompts: [
                { id: 'main', name: 'main', enabled: true, role: 'system', content: '主提示：{{char}}' },
                { id: 'time', name: 't', enabled: true, role: 'system', content: '', slot: 'time' },
                { id: 'scenario', name: 'sc', enabled: true, role: 'system', content: '', slot: 'scenario' },
                { id: 'chatHistory', name: 'h', enabled: true, role: 'system', content: '', slot: 'chatHistory' },
            ],
        } as unknown as MeetingPresetDoc;
        const built = await buildMultiMeetingPresetPayload({ ...apartBase({ clock }), preset, userText: '「晚安」' });
        const all = built.messages.map(m => text(m.content)).join('\n');
        expect(all).toContain('### 大家在哪（各在各的地方）');
        expect(all).toContain('大家各在各的地方，在線上見（視訊、通話、線上會議）。');
        expect(all).toContain('(故事裡現在各自那邊是：凱恩 2026-12-18 21:00');
    });
});
