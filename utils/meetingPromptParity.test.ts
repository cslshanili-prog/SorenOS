/**
 * 見面合併第 2 批（plans/meeting-merge.md 第 4 節）：一對一送出去的東西一字不差。
 * 這份快照是在加多人版之前照當時的程式拍的；多人版只在名單超過一位時才走，一位時這幾條路的輸出不能變。
 * 動到這份快照前先想清楚：是不是真的要改一對一的提示詞。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildDateOpeningInstruction, DatePrompts } from './datePrompts';
import { buildMeetingPresetPayload } from './meetingPresetSession';
import type { CharacterProfile, Message, UserProfile } from '../types';
import type { MeetingPresetDoc } from './meetingPreset/types';
import type { DateClock } from './dateStoryTime';

const NOW = Date.UTC(2026, 11, 18, 13, 0, 0);

const baseChar = (): CharacterProfile => ({
    id: 'c1', name: '凱恩', avatar: '', description: '會長', systemPrompt: '你是凱恩。', memories: [],
    worldview: '學園都市', dateVoiceEnabled: true,
    customTimezoneEnabled: true, customTimezone: 'Asia/Taipei',
    selfInsights: ['我其實怕黑'],
    dialogueExamples: '{{user}}：早\n{{char}}：嗯，早。',
    fixedLines: [{ id: 'f1', trigger: '晚安', reply: '晚安，明天見。' }, { id: 'f2', reply: '別鬧。' }],
    dateStyleConfig: { style: 'plain', pov: 'third-you', extra: '多寫雨聲' },
    dateScenario: '放學後的學生會室',
    mountedWorldbooks: [
        { id: 'w1', title: '前', content: '世界書在前', position: 0, constant: true },
        { id: 'w2', title: '後', content: '世界書在後', position: 1, constant: true },
        { id: 'w3', title: '深', content: '深度條目', position: 4, depth: 0, constant: true },
        { id: 'w4', title: '關鍵', content: '雨天的規矩', position: 1, keys: ['雨'] },
    ],
} as unknown as CharacterProfile);

const user = { name: '小雨', bio: '學生' } as UserProfile;

const row = (id: number, role: 'user' | 'assistant', content: string, source: 'date' | 'chat' = 'date', minutes = id * 3): Message => ({
    id, charId: 'c1', role, type: 'text', content, timestamp: NOW - (60 - minutes) * 60_000,
    metadata: source === 'date' ? { source: 'date', dateStoryId: 's1' } : {},
} as Message);

const history = (): Message[] => [
    row(1, 'user', '今天下雨了', 'chat'),
    row(2, 'assistant', '記得帶傘', 'chat'),
    row(3, 'assistant', '他抬頭看了你一眼。\n「來了。」'),
    row(4, 'user', '「外面在下雨」我把傘收起來'),
    row(5, 'assistant', '他把窗關上。'),
    row(6, 'user', '「晚安」'),
];

const clock: DateClock = { now: Date.UTC(2026, 3, 1, 12, 0, 0), frozen: false, custom: true, storyId: 's1', map: ms => ms - (NOW - Date.UTC(2026, 3, 1, 12, 0, 0)) };

const doc: MeetingPresetDoc = {
    schema: 'soren.meeting-preset', version: 1, name: 't', generation: { temperature: 1.2 }, regexScripts: [], groups: [], globalVars: {},
    prompts: [
        { id: 'main', name: 'main', enabled: true, role: 'system', content: '主提示：{{char}} 與 {{user}}；好感{{affinity}}' },
        { id: 'worldInfoBefore', name: 'wb', enabled: true, role: 'system', content: '', slot: 'worldInfoBefore' },
        { id: 'charDescription', name: 'cd', enabled: true, role: 'system', content: '', slot: 'charDescription' },
        { id: 'charPersonality', name: 'cp', enabled: true, role: 'system', content: '', slot: 'charPersonality' },
        { id: 'scenario', name: 'sc', enabled: true, role: 'system', content: '', slot: 'scenario' },
        { id: 'worldInfoAfter', name: 'wa', enabled: true, role: 'system', content: '', slot: 'worldInfoAfter' },
        { id: 'dialogueExamples', name: 'de', enabled: true, role: 'system', content: '', slot: 'dialogueExamples' },
        { id: 'personaDescription', name: 'pd', enabled: true, role: 'system', content: '', slot: 'personaDescription' },
        { id: 'chatHistory', name: 'h', enabled: true, role: 'system', content: '', slot: 'chatHistory' },
        { id: 'tail', name: 'tail', enabled: true, role: 'system', content: '最後提醒：{{char}}' },
    ],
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

describe('一對一見面的提示詞（多人版加進來之前的樣子）', () => {
    for (const [label, c] of [['真實時間', null], ['故事時鐘', clock]] as const) {
        it(`內建 send／reroll（${label}）`, async () => {
            const send = await DatePrompts.buildSessionPayload({ char: baseChar(), userProfile: user, allMsgs: history(), emojis: [], userText: '「晚安」', variant: 'send', recap: '### 前情提要\n他們吵過架。\n', clock: c, joinRule: '有人加進來的教法' });
            const reroll = await DatePrompts.buildSessionPayload({ char: baseChar(), userProfile: user, allMsgs: history(), emojis: [], userText: '「晚安」', variant: 'reroll', clock: c });
            expect({ send: send.messages, reroll: reroll.messages }).toMatchSnapshot();
        });

        it(`感知開場 approach／invite（${label}）`, () => {
            const approach = DatePrompts.buildPeekPayload({ char: baseChar(), userProfile: user, allMsgs: history().slice(0, 5), emojis: [], clock: c });
            const invite = DatePrompts.buildPeekPayload({ char: baseChar(), userProfile: user, allMsgs: history().slice(0, 5), emojis: [], clock: c, openingMode: 'invite', meetup: { place: '車站', plan: '去看海' } });
            expect({ approach: approach.messages, invite: invite.messages }).toMatchSnapshot();
        });

        it(`自訂預設（${label}）`, async () => {
            const built = await buildMeetingPresetPayload({ preset: doc, char: baseChar(), userProfile: user, allMsgs: history(), emojis: [], userText: '「晚安」', recap: '前情：吵過架', clock: c, joinRule: '有人加進來的教法', model: 'm' });
            expect({ messages: built.messages, generation: built.generation }).toMatchSnapshot();
        });
    }

    it('自訂預設的開場指示', () => {
        expect([
            buildDateOpeningInstruction({ charName: '凱恩', userName: '小雨' }),
            buildDateOpeningInstruction({ charName: '凱恩', userName: '小雨', openingMode: 'invite', meetup: { place: '車站' } }),
        ]).toMatchSnapshot();
    });
});
