/**
 * 見面裡在場的你（plans/meeting-merge.md 7.1）：好幾個你、旁觀、每段記在場與執筆、提示詞、副本。
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStory, Message, UserProfile } from '../types';
import {
    lastMeetingPresent, meetingDefaultWriterKeys, meetingGroupPrompt, meetingIdentityName, meetingPresentPersonaKeys, meetingWriterMarker,
    meetingWriterName, meetingWriters, meetingYouLabel, presenceMeta, presenceToStore, resolveMeetingPresence,
} from './meetingPresence';
import { hasMeetingPresence, isGroupMeeting, segmentStage } from './meetingCast';
import { datePresentOf, dateWritersOf, stampPersonaKeys } from './meetingCastMeta';
import { meetingHostLine, meetingMirrorTargets, type MeetingActor } from './meetingMirror';
import { buildMultiSessionPayload, gatherMeeting, type MeetingMultiBase } from './meetingMultiPayload';
import { buildMeetingOpeningInstruction, meetingMultiRules, meetingPovBlock, meetingProseIntro } from './meetingPrompt';
import { REAL_IDENTITY_PERSONA_ID } from './userPersona';

const NOW = Date.UTC(2026, 11, 19, 3, 0, 0);

const profileBase = {
    name: 'Liora', avatar: '', bio: '真實的我',
    personas: [
        { id: 'sis', name: '妹妹', avatar: '', bio: '大學生' },
        { id: 'elder', name: '姊姊', avatar: '', bio: '上班族' },
        { id: 'guest', name: '表妹', avatar: '', bio: '來玩的' },
    ],
} as unknown as UserProfile;

const che = (): CharacterProfile => ({
    id: 'c1', name: '阿澈', avatar: '', description: '會長', systemPrompt: '你是阿澈。', memories: [], groupId: 'g1',
    primaryPersonaKey: 'sis', knownPersonaKeys: ['sis', 'elder'], impression: '對妹妹的印象',
    lines: { elder: { impression: { personality_core: { summary: '對姊姊的印象', interaction_style: '', observed_traits: [] }, value_map: { likes: [] }, behavior_profile: {}, emotion_schema: { triggers: { positive: [], negative: [] }, stress_signals: [], comfort_zone: '' } } } },
} as unknown as CharacterProfile);
const yu = (): CharacterProfile => ({
    id: 'c2', name: '小林', avatar: '', description: '書記', systemPrompt: '你是小林。', memories: [], groupId: 'g1',
    primaryPersonaKey: 'elder', knownPersonaKeys: ['elder'],
} as unknown as CharacterProfile);

const story = (over: Partial<DateStory> = {}): DateStory => ({
    id: 's1', charId: 'c1', personaKey: 'sis', startedAt: NOW - 3_600_000, ...over,
} as unknown as DateStory);

const stamp = (...keys: string[]) => keys.map(key => ({ key: `persona:${key}`, name: { sis: '妹妹', elder: '姊姊', guest: '表妹' }[key] || key }));
const row = (id: number, role: 'user' | 'assistant', content: string, extra: Record<string, unknown> = {}): Message => ({
    id, charId: 'c1', role, type: 'text', content, timestamp: NOW - (60 - id * 3) * 60_000,
    metadata: { source: 'date', dateStoryId: 's1', ...extra },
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

describe('在場的你：解析', () => {
    it('沒設過＝這條線那張卡一位；[] 是旁觀；設過就算好幾個你', () => {
        expect(resolveMeetingPresence(story(), 'sis', profileBase).map(p => p.key)).toEqual(['persona:sis']);
        expect(resolveMeetingPresence(story({ presence: [] }), 'sis', profileBase)).toEqual([]);
        const two = resolveMeetingPresence(story({ presence: [{ type: 'persona', key: 'sis' }, { type: 'persona', key: 'elder' }] }), 'sis', profileBase);
        expect(two.map(p => p.name)).toEqual(['妹妹', '姊姊']);
        expect(meetingPresentPersonaKeys(two)).toEqual(['sis', 'elder']);
        expect(hasMeetingPresence(story())).toBe(false);
        expect(hasMeetingPresence(story({ presence: [] }))).toBe(true);
    });

    it('不是演的那場只收身份卡；重複的只算一次；選的卡都刪了回到這條線那張', () => {
        const mixed = story({ presence: [{ type: 'persona', key: 'elder' }, { type: 'custom', id: 'm1' }, { type: 'persona', key: 'elder' }] });
        expect(resolveMeetingPresence(mixed, 'sis', profileBase, [], [{ id: 'm1', name: '騎士' } as any]).map(p => p.key)).toEqual(['persona:elder']);
        const gone = story({ presence: [{ type: 'persona', key: 'deleted' }] });
        expect(resolveMeetingPresence(gone, 'sis', profileBase).map(p => p.key)).toEqual(['persona:sis']);
        // 演的那場：面具也算
        const play = story({ fiction: true, presence: [{ type: 'custom', id: 'm1' }] });
        expect(resolveMeetingPresence(play, 'sis', profileBase, [], [{ id: 'm1', name: '騎士', description: '流浪騎士' } as any]).map(p => p.name)).toEqual(['騎士']);
    });

    it('票券頁存不存：只有這條線那張卡（還沒開始）不存，其他都存陣列；舊的「本人」換成點名的卡', () => {
        expect(presenceToStore([{ type: 'persona', key: 'sis' }], 'sis', profileBase)).toBeUndefined();
        expect(presenceToStore([], 'sis', profileBase)).toEqual([]);
        expect(presenceToStore([{ type: 'persona', key: 'elder' }], 'sis', profileBase)).toEqual([{ type: 'persona', key: 'elder' }]);
        expect(presenceToStore([{ type: 'user' }, { type: 'persona', key: 'elder' }], 'sis', profileBase)).toEqual([
            { type: 'persona', key: REAL_IDENTITY_PERSONA_ID }, { type: 'persona', key: 'elder' },
        ]);
    });

    it('叫法：好幾位用頓號接、旁觀是作者；畫面那格照劇情的寫法', () => {
        const two = resolveMeetingPresence(story({ presence: [{ type: 'persona', key: 'sis' }, { type: 'persona', key: 'elder' }] }), 'sis', profileBase);
        expect(meetingIdentityName(two)).toBe('妹妹、姊姊');
        expect(meetingIdentityName([])).toBe('作者');
        expect(meetingYouLabel([])).toBe('旁觀');
        expect(meetingYouLabel(two)).toBe('你（妹妹、姊姊）');
    });
});

describe('什麼時候算多人', () => {
    it('isGroupMeeting：好幾個角色、設過在場的你、演的那場；設過就照段記名單', () => {
        expect(isGroupMeeting(story())).toBe(false);
        expect(isGroupMeeting(story({ presence: [] }))).toBe(true);
        expect(isGroupMeeting(story({ fiction: true }))).toBe(true);
        expect(isGroupMeeting(story({ cast: ['c1', 'c2'] }))).toBe(true);
        expect(segmentStage(story())).toBeUndefined();
        expect(segmentStage(story({ presence: [] }))).toEqual(['c1']);
    });

    it('提示詞走多人那套：設過又只剩這條線那張卡照一對一（一字不差）', () => {
        const lineOnly = story({ presence: [{ type: 'persona', key: 'sis' }] });
        expect(meetingGroupPrompt(lineOnly, resolveMeetingPresence(lineOnly, 'sis', profileBase), 'sis')).toBe(false);
        const other = story({ presence: [{ type: 'persona', key: 'elder' }] });
        expect(meetingGroupPrompt(other, resolveMeetingPresence(other, 'sis', profileBase), 'sis')).toBe(true);
        expect(meetingGroupPrompt(story({ presence: [] }), [], 'sis')).toBe(true);
        expect(meetingGroupPrompt(story(), undefined, 'sis')).toBe(false);
        expect(meetingGroupPrompt(story({ cast: ['c1', 'c2'] }), undefined, 'sis')).toBe(true);
    });
});

describe('每段記的', () => {
    const two = () => resolveMeetingPresence(story({ presence: [{ type: 'persona', key: 'sis' }, { type: 'persona', key: 'elder' }] }), 'sis', profileBase);

    it('沒設過什麼都不寫；設過記在場與執筆（旁觀照樣記空的）', () => {
        expect(presenceMeta(story(), two(), two())).toEqual({});
        expect(presenceMeta(story({ presence: [] }), [], [])).toEqual({ datePresent: [], dateWriters: [] });
        const meta = presenceMeta(story({ presence: [] }), two(), [two()[1]]);
        expect(meta.datePresent?.map(s => s.key)).toEqual(['persona:sis', 'persona:elder']);
        expect(meta.dateWriters?.map(s => s.name)).toEqual(['姊姊']);
        const saved = row(9, 'user', '「嗨」', meta);
        expect(stampPersonaKeys(datePresentOf(saved))).toEqual(['sis', 'elder']);
        expect(stampPersonaKeys(dateWritersOf(saved))).toEqual(['elder']);
    });

    it('這段是誰：預設上一段寫的那幾位裡還在場的，沒有就全部；選的照在場順序', () => {
        const rows = [row(1, 'user', 'a', { dateWriters: stamp('elder') }), row(2, 'assistant', 'b')];
        expect(meetingDefaultWriterKeys(two(), rows)).toEqual(['persona:elder']);
        expect(meetingDefaultWriterKeys(two(), [row(1, 'user', 'a', { dateWriters: stamp('guest') })])).toEqual(['persona:sis', 'persona:elder']);
        expect(meetingWriters(two(), ['persona:elder', 'persona:sis']).map(p => p.name)).toEqual(['妹妹', '姊姊']);
        expect(meetingWriters(two(), []).length).toBe(2);
    });

    it('歷史裡你寫的段落標誰寫的：兩位以上才標、旁觀標作者、舊訊息不標', () => {
        expect(meetingWriterMarker(row(1, 'user', 'a', { datePresent: stamp('sis', 'elder'), dateWriters: stamp('elder') }))).toBe('〔這段是「姊姊」寫的〕');
        expect(meetingWriterMarker(row(1, 'user', 'a', { datePresent: stamp('sis'), dateWriters: stamp('sis') }))).toBe('');
        expect(meetingWriterMarker(row(1, 'user', 'a', { datePresent: [], dateWriters: [] }))).toBe('〔作者的旁白與指示〕');
        expect(meetingWriterMarker(row(1, 'user', 'a'))).toBe('');
        expect(meetingWriterMarker(row(1, 'assistant', 'a', { dateWriters: [] }))).toBe('');
        expect(meetingWriterName(row(1, 'user', 'a', { dateWriters: [] }))).toBe('作者');
        expect(meetingWriterName(row(1, 'user', 'a', { dateWriters: stamp('sis', 'elder') }))).toBe('妹妹、姊姊');
    });

    it('上一段記的在場（找最後一則記了的）', () => {
        expect(lastMeetingPresent([row(1, 'user', 'a', { datePresent: stamp('sis') }), row(2, 'assistant', 'b')])?.map(s => s.key)).toEqual(['persona:sis']);
        expect(lastMeetingPresent([row(1, 'user', 'a')])).toBeUndefined();
    });
});

describe('寫法（多人那套的好幾個你、旁觀）', () => {
    it('沒給在場的你＝照舊，一字不差', () => {
        expect(meetingProseIntro(['阿澈', '小林'], '小雨')).toBe(meetingProseIntro(['阿澈', '小林'], '小雨', undefined));
        expect(meetingMultiRules('小雨')).toContain('也不要大家一起附和小雨');
    });

    it('好幾個你：講明是不同的人；旁觀：沒有你，用戶只當作者', () => {
        const many = { names: ['妹妹', '姊姊'] };
        expect(meetingProseIntro(['阿澈'], '妹妹、姊姊', many)).toContain('用戶這一方在場的有「妹妹」「姊姊」（是不同的人）');
        expect(meetingMultiRules('妹妹、姊姊', many)).toContain('6. **用戶這一方是不同的人**');
        expect(meetingProseIntro(['阿澈'], '作者', { names: [] })).toContain('用戶只當作者');
        expect(meetingMultiRules('作者', { names: [] })).toContain('也不要寫出一個「用戶」或「你」在現場');
        // 好幾個你時「你」分不清是誰：人稱一律照名字
        expect(meetingPovBlock({ pov: 'third-you' } as any, ['阿澈'], '妹妹、姊姊', many)).toContain('用戶這一方的人也照名字稱呼（「妹妹」「姊姊」）');
        expect(meetingPovBlock({ pov: 'third-you' } as any, ['阿澈'], '作者', { names: [] })).toContain('也不要寫出一個「用戶」');
        expect(buildMeetingOpeningInstruction({ names: ['阿澈'], hostName: '阿澈', userName: '作者', you: { names: [] }, meetup: { place: '咖啡廳' } }))
            .not.toContain('咖啡廳');
    });
});

describe('副本：主角那邊', () => {
    const host = che() as MeetingActor;
    it('這條線那張卡在場：照那條線寫那句；主角也認識的其他在場卡各一份副本（次要）', () => {
        const line = meetingHostLine({ host, profileBase, presentPersonaKeys: ['sis', 'elder'], role: 'user', writerKeys: ['elder'], storyMsgs: [], hostLinePersonaKey: 'sis' });
        expect(line.note).toContain('同場還有你也認識的「姊姊」');
        expect(line.note).toContain('這段由「姊姊」執筆');
        expect(line.writerLabel).toBe('姊姊');
        expect(line.mirrors.map(m => [m.key, m.secondary])).toEqual([['c1::elder', true]]);
    });

    it('那張卡不在、主角認識在場的別張：記「不在場」，別張一份副本；一張都不認識或旁觀只記那句', () => {
        const absent = meetingHostLine({ host, profileBase, presentPersonaKeys: ['elder', 'guest'], role: 'assistant', storyMsgs: [], hostLinePersonaKey: 'sis' });
        expect(absent.note).toMatch(/你私下認識的「妹妹」這段不在場；同場有你也認識的「姊姊」；同場還有「表妹」（你私下不認識）/);
        expect(absent.mirrors.map(m => m.key)).toEqual(['c1::elder']);
        const strangers = meetingHostLine({ host, profileBase, presentPersonaKeys: ['guest'], role: 'user', writerKeys: ['guest'], storyMsgs: [], hostLinePersonaKey: 'sis' });
        expect(strangers.note).toBe('在場的是「表妹」，都不是你私下認識的「妹妹」');
        expect(strangers.writerLabel).toBe('表妹');
        expect(strangers.mirrors).toEqual([]);
        const spectate = meetingHostLine({ host, profileBase, presentPersonaKeys: [], role: 'user', writerKeys: [], storyMsgs: [], hostLinePersonaKey: 'sis' });
        expect(spectate.note).toBe('用戶不在場，是角色們自己的戲');
        expect(spectate.writerLabel).toBe('作者');
    });

    it('meetingMirrorTargets 給了主角那條線才算主角的副本；客人照這段的執筆者主看', () => {
        const actors = new Map<string, MeetingActor>([['c1', host], ['c2', yu() as MeetingActor]]);
        const targets = meetingMirrorTargets({
            stage: ['c1', 'c2'], hostId: 'c1', actors, profileBase, presentPersonaKeys: ['sis', 'elder'], role: 'user',
            writerKeys: ['sis'], storyMsgs: [], hostLinePersonaKey: 'sis',
        });
        expect(targets.map(t => t.key).sort()).toEqual(['c1::elder', 'c2']);
        const guestCopy = targets.find(t => t.key === 'c2')!;
        // 小林只認識姊姊；這段是妹妹寫的
        expect(guestCopy.writerLabel).toBe('妹妹');
        expect(guestCopy.sceneNote).toContain('同場還有「阿澈」');
        const legacy = meetingMirrorTargets({ stage: ['c1', 'c2'], hostId: 'c1', actors, profileBase, presentPersonaKeys: ['sis'], role: 'user' });
        expect(legacy.map(t => t.key)).toEqual(['c2']);
    });
});

describe('收集：好幾個你、旁觀', () => {
    const base = (over: Partial<MeetingMultiBase> = {}): MeetingMultiBase => ({
        story: story({ presence: [{ type: 'persona', key: 'sis' }, { type: 'persona', key: 'elder' }], cast: ['c1', 'c2'] }),
        host: che(),
        guests: [yu()],
        characters: [che(), yu()],
        userProfile: { ...profileBase, name: '妹妹', bio: '大學生' } as UserProfile,
        profileBase,
        allMsgs: [
            row(3, 'assistant', '阿澈抬頭。', { dateOnStage: ['c1', 'c2'], datePresent: stamp('sis', 'elder') }),
            row(4, 'user', '「我們來了」', { dateOnStage: ['c1', 'c2'], datePresent: stamp('sis', 'elder'), dateWriters: stamp('elder') }),
        ],
        emojis: [],
        clock: null,
        deps: { loadRecent: async () => [], recall: async () => {}, loadOtherChats: async () => ({ pair: '', group: '' }) },
        ...over,
    });

    it('每位照自己認識的卡看你：阿澈主看這條線、也認識姊姊；小林只認識姊姊', async () => {
        const g = await gatherMeeting(base(), '「我們來了」');
        expect(g.identityName).toBe('妹妹、姊姊');
        expect(g.you).toEqual({ names: ['妹妹', '姊姊'] });
        const [host, guest] = g.onStage;
        expect(host.knowsUser).toBe(true);
        expect(host.knownKeys).toEqual(['sis', 'elder']);
        expect(host.parts.presence).toContain('你也認識在場的「姊姊」');
        expect(host.parts.presence).toContain('對姊姊的印象');
        expect(guest.knowsUser).toBe(true);
        expect(guest.profile.name).toBe('姊姊');
        expect(guest.parts.presence).toContain('在場的「妹妹」你私下不認識');
        expect(g.userBlock).toContain('### 在場的你（用戶這一方，共 2 位，是不同的人）');
        expect(g.userBlock).toContain('#### 「妹妹」');
        expect(g.userBlock).toContain('#### 「姊姊」');
    });

    it('送出那一輪：標這段是誰寫的、多人寫法；名單換了說一次', async () => {
        const built = await buildMultiSessionPayload({ ...base(), userText: '「我們來了」', variant: 'send' });
        const system = String(built.messages[0].content);
        expect(system).toContain('6. **用戶這一方是不同的人**');
        const turn = String(built.messages[built.messages.length - 1].content);
        expect(turn.startsWith('〔這段是「姊姊」寫的〕')).toBe(true);
        expect(turn).not.toContain('用戶側在場的人有變動');

        const changed = base({
            allMsgs: [
                row(3, 'assistant', '阿澈抬頭。', { dateOnStage: ['c1', 'c2'], datePresent: stamp('sis') }),
                row(4, 'user', '「姊姊也來了」', { dateOnStage: ['c1', 'c2'], datePresent: stamp('sis', 'elder'), dateWriters: stamp('sis') }),
            ],
        });
        const again = await buildMultiSessionPayload({ ...changed, userText: '「姊姊也來了」', variant: 'send' });
        expect(String(again.messages[again.messages.length - 1].content)).toContain('「姊姊」這一輪起在場');
    });

    it('旁觀：互動對象換成作者、阿澈檔案寫它認識的那位不在、你寫的是作者的指示', async () => {
        const input = base({
            story: story({ presence: [] }),
            guests: [],
            allMsgs: [row(4, 'user', '讓阿澈一個人收拾', { dateOnStage: ['c1'], datePresent: [], dateWriters: [] })],
        });
        const g = await gatherMeeting(input, '讓阿澈一個人收拾');
        expect(g.identityName).toBe('作者');
        expect(g.userBlock).toContain('### 用戶（作者）');
        expect(g.onStage[0].knowsUser).toBe(false);
        expect(g.onStage[0].parts.presence).toContain('你私下認識的「妹妹」這場見面不在');
        const built = await buildMultiSessionPayload({ ...input, userText: '讓阿澈一個人收拾', variant: 'send' });
        const system = String(built.messages[0].content);
        expect(system).toContain('### [見面 · 旁觀 · 散文敘事]');
        expect(system).toContain('### 作者的指示');
        expect(system).not.toContain('大家現在**面對面**');
        expect(String(built.messages[built.messages.length - 1].content)).toContain('〔作者的旁白與指示〕');
    });
});
