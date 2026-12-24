/**
 * 見面合併 5c「這場是演的」的提示詞（plans/meeting-merge.md 7.3）：最前面一段這場是演的；
 * 不帶記憶只給人設；帶記憶照真的見面那樣帶、包一層戲外記憶；原創人物、你演的角色。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, Message, StoryTheaterMask, UserProfile } from '../types';
import type { MeetingPresetDoc } from './meetingPreset/types';
import { buildMultiMeetingPresetPayload, buildMultiPeekPayload, buildMultiSessionPayload, gatherMeeting, type MeetingMultiBase } from './meetingMultiPayload';
import { meetingOffstageEnvelope, meetingPlayFrame, playCarriesMemory } from './meetingPlay';

const NOW = Date.UTC(2026, 11, 19, 3, 0, 0);

const profileBase = {
    name: 'Liora', avatar: '', bio: '真實的我',
    personas: [{ id: 'sis', name: '妹妹', avatar: '', bio: '大學生' }],
} as unknown as UserProfile;

const che = (): CharacterProfile => ({
    id: 'c1', name: '阿澈', avatar: '', description: '會長', systemPrompt: '你是阿澈。', groupId: 'g1',
    primaryPersonaKey: 'sis', knownPersonaKeys: ['sis'], memories: [], memoryPalaceEnabled: true,
    impression: { personality_core: { summary: '對妹妹的印象：很照顧人', interaction_style: '', observed_traits: [] }, value_map: { likes: [] }, behavior_profile: {}, emotion_schema: { triggers: { positive: [], negative: [] }, stress_signals: [], comfort_zone: '' } },
} as unknown as CharacterProfile);
const yu = (): CharacterProfile => ({
    id: 'c2', name: '小林', avatar: '', description: '書記', systemPrompt: '你是小林。', memories: [], groupId: 'g1',
    primaryPersonaKey: 'sis', knownPersonaKeys: ['sis'],
} as unknown as CharacterProfile);
const kai = (): CharacterProfile => ({
    id: 'c3', name: '阿凱', avatar: '', description: '學長', systemPrompt: '你是阿凱。', memories: [], groupId: 'g1',
} as unknown as CharacterProfile);
const mask: StoryTheaterMask = { id: 'mk1', name: '女偵探', description: '冷靜的私家偵探' } as unknown as StoryTheaterMask;

const story = (over: Partial<DateStory> = {}): DateStory => ({
    id: 's1', charId: 'c1', personaKey: 'sis', startedAt: NOW - 3_600_000, cast: ['c1', 'c2'], fiction: true, ...over,
} as unknown as DateStory);
const row = (id: number, role: 'user' | 'assistant', content: string): Message => ({
    id, charId: 'meet-play:s1', role, type: 'text', content, timestamp: NOW - (60 - id * 3) * 60_000,
    metadata: { source: 'date', dateStoryId: 's1', dateOnStage: ['c1', 'c2'] },
} as Message);

beforeAll(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    vi.spyOn(Math, 'random').mockReturnValue(0);
});
afterAll(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

const calls = { recent: 0, recall: 0 };
const base = (over: Partial<MeetingMultiBase> = {}): MeetingMultiBase => ({
    story: story(),
    host: che(),
    guests: [yu()],
    characters: [che(), yu(), kai()],
    userProfile: { ...profileBase, name: '妹妹', bio: '大學生' } as UserProfile,
    profileBase,
    allMsgs: [row(3, 'assistant', '燈亮，阿澈站在舞台中央。'), row(4, 'user', '「開演吧」')],
    emojis: [],
    clock: null,
    deps: {
        loadRecent: async () => { calls.recent++; return [{ id: 90, charId: 'c1', role: 'user', type: 'text', content: '昨天的私聊', timestamp: NOW - 86_400_000 } as Message]; },
        recall: async view => { calls.recall++; view.memoryPalaceInjection = '上週一起去看了海'; },
        loadOtherChats: async () => ({ pair: '', group: '' }),
    },
    ...over,
});

describe('這場是演的：純文字', () => {
    it('帶不帶記憶照 carryMemory，沒設＝不帶；不是演的一律不算', () => {
        expect(playCarriesMemory({ fiction: true })).toBe(false);
        expect(playCarriesMemory({ fiction: true, carryMemory: true })).toBe(true);
        expect(playCarriesMemory({ carryMemory: true })).toBe(false);
    });

    it('開頭那段：演員、用戶這一方是誰、旁觀只當作者、帶不帶記憶各一句', () => {
        const bare = meetingPlayFrame({ actors: ['阿澈', '小林'], you: ['女偵探'], carry: false });
        expect(bare).toContain('### 這場是演的');
        expect(bare).toContain('在場的「阿澈」「小林」都是演員');
        expect(bare).toContain('用戶這一方在戲裡是「女偵探」');
        expect(bare).toContain('不帶現實裡的記憶與關係');
        expect(meetingPlayFrame({ actors: ['阿澈'], you: [], carry: true })).toContain('用戶只當作者');
        expect(meetingPlayFrame({ actors: ['阿澈'], carry: true })).toContain('「戲外記憶」');
        expect(meetingPlayFrame({ actors: ['阿澈'], carry: true })).not.toContain('用戶這一方');
    });

    it('戲外記憶：誰的、「你」指誰；沒內容不出', () => {
        expect(meetingOffstageEnvelope({ owner: '阿澈', content: '  ', originalUserName: '妹妹' })).toBe('');
        const self = meetingOffstageEnvelope({ owner: '阿澈', content: '看了海', originalUserName: '妹妹', presentNames: ['妹妹'] });
        expect(self).toContain('【阿澈戲外記憶開始】\n看了海\n【阿澈戲外記憶結束】');
        expect(self).toContain('「妹妹」也上台演戲');
        const other = meetingOffstageEnvelope({ owner: '阿澈', content: '看了海', originalUserName: '妹妹', presentNames: ['女偵探'] });
        expect(other).toContain('戲裡用戶這一方是「女偵探」，不是「妹妹」');
        expect(meetingOffstageEnvelope({ owner: '阿澈', content: '看了海', originalUserName: '妹妹', absent: true })).toContain('「妹妹」沒有上台');
    });
});

describe('這場是演的：組提示詞', () => {
    it('不帶記憶：只有人設，不讀最近私聊、不召回，印象記憶都不給', async () => {
        calls.recent = 0; calls.recall = 0;
        const built = await buildMultiSessionPayload({ ...base(), userText: '「開演吧」', variant: 'send' });
        const system = String(built.messages[0].content);
        expect(calls).toEqual({ recent: 0, recall: 0 });
        expect(system).toContain('### 這場是演的');
        expect(system.indexOf('### 這場是演的')).toBeLessThan(system.indexOf('### 【阿澈】'));
        expect(system).toContain('以下是演員「阿澈」的人設');
        expect(system).toContain('你是阿澈。');
        expect(system).not.toContain('對妹妹的印象');
        expect(system).not.toContain('上週一起去看了海');
        expect(system).not.toContain('昨天的私聊');
        expect(system).not.toContain('戲外記憶開始');
        expect(built.gathered.knownPeopleNote).toBe('');
        expect(built.gathered.onStage.every(a => !a.sections.memoryBank && !a.parts.recent)).toBe(true);
        // 這場的經過照常進對話
        expect(built.messages.some(m => String(m.content).includes('燈亮，阿澈站在舞台中央。'))).toBe(true);
    });

    it('帶記憶：照真的見面那樣讀，外面包戲外記憶', async () => {
        calls.recent = 0; calls.recall = 0;
        const built = await buildMultiSessionPayload({ ...base({ story: story({ carryMemory: true }) }), userText: '「開演吧」', variant: 'send' });
        const system = String(built.messages[0].content);
        expect(calls.recent).toBe(2);
        expect(calls.recall).toBe(2);
        expect(system).toContain('### 【阿澈】戲外記憶（現實裡的事，不是這齣戲）');
        const env = system.slice(system.indexOf('【阿澈戲外記憶開始】'), system.indexOf('【阿澈戲外記憶結束】'));
        expect(env).toContain('對妹妹的印象');
        expect(env).toContain('上週一起去看了海');
        expect(env).toContain('昨天的私聊');
        expect(system).toContain('檔案裡「戲外記憶」那段');
    });

    it('不是演的：沒有那段，跟原本一樣', async () => {
        const g = await gatherMeeting(base({ story: story({ fiction: undefined }) }), '「開演吧」');
        expect(g.playFrame).toBe('');
        expect(g.onStage.every(a => a.parts.offstage === '')).toBe(true);
        const built = await buildMultiSessionPayload({ ...base({ story: story({ fiction: undefined }) }), userText: '「開演吧」', variant: 'send' });
        expect(String(built.messages[0].content)).not.toContain('這場是演的');
    });

    it('原創人物上台、你演的角色不當演員也不在加人名單', async () => {
        const s = story({ cast: ['c1', 'c2', 'c3'], presence: [{ type: 'custom', id: 'mk1' }, { type: 'character', id: 'c3' }] });
        const g = await gatherMeeting(base({ story: s, guests: [yu(), kai()], masks: [mask] }), '「開演吧」');
        expect(g.onStageNames).toEqual(['阿澈', '小林']);
        expect(g.you?.names).toEqual(['女偵探', '阿凱']);
        expect(g.userBlock).toContain('#### 「女偵探」');
        expect(g.userBlock).toContain('冷靜的私家偵探');
        expect(g.joinPool.map(c => c.id)).not.toContain('c3');
        expect(g.playFrame).toContain('用戶這一方在戲裡是「女偵探」「阿凱」');
    });

    it('感知開場也帶那段', async () => {
        const built = await buildMultiPeekPayload({ ...base({ allMsgs: [] }) });
        expect(String(built.messages[0].content)).toContain('### 這場是演的');
    });

    it('自訂預設：那段放在場景，戲外記憶放在記憶，soren 不帶印象；不帶記憶不給好感巨集', async () => {
        const doc = {
            schema: 'soren.meeting-preset', version: 1, name: 't', generation: {}, regexScripts: [], groups: [], globalVars: {},
            prompts: [
                { id: 'main', name: 'main', enabled: true, role: 'system', content: '主提示：{{char}} 與 {{user}}' },
                { id: 'scenario', name: 'sc', enabled: true, role: 'system', content: '', slot: 'scenario' },
                { id: 'memory', name: 'm', enabled: true, role: 'system', content: '', slot: 'memory' },
                { id: 'soren', name: 's', enabled: true, role: 'system', content: '', slot: 'soren' },
                { id: 'chatHistory', name: 'h', enabled: true, role: 'system', content: '', slot: 'chatHistory' },
            ],
        } as unknown as MeetingPresetDoc;
        const carried = await buildMultiMeetingPresetPayload({ ...base({ story: story({ carryMemory: true }) }), preset: doc, userText: '「開演吧」', inspect: true });
        expect(carried.inspection?.slots.scenario).toContain('### 這場是演的');
        expect(carried.inspection?.slots.memory).toContain('【阿澈戲外記憶開始】');
        expect(carried.inspection?.slots.soren || '').not.toContain('對妹妹的印象');
        const bare = await buildMultiMeetingPresetPayload({ ...base(), preset: doc, userText: '「開演吧」', inspect: true });
        expect(bare.inspection?.slots.memory || '').toBe('');
        expect(bare.inspection?.slots.emotion || '').toBe('');
    });
});
