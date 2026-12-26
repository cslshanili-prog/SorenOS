import { describe, expect, it } from 'vitest';
import type { Message, StoryTheaterEntry, UserProfile } from '../types';
import { planTheaterMigration, theaterStoryId, type TheaterActor, type TheaterMigrationPlan } from './theaterMigration';
import { legacyTheaterBody, legacyTheaterOf, legacyAwareContent, isLegacyArchivedRow } from './legacyTheaterMeta';
import { dateOnStageOf, isMeetingRow, meetingStoryIdOf, witnessedBy } from './meetingCastMeta';
import { parseStoryDisplayBlocks } from './storyDisplayParse';
import { parseStoryDisplayBlocks as fromTheaterModule } from './storyTheater';

// 舊劇情搬成一場見面（plans/meeting-merge.md 第 8 節、第 6 批）

const base = {
    name: 'Liora', avatar: '', bio: '', activePersonaId: 'sis',
    personas: [{ id: 'sis', name: '妹妹', avatar: '', bio: '' }, { id: 'elder', name: '姊姊', avatar: '', bio: '' }],
} as unknown as UserProfile;
const che: TheaterActor = { id: 'c1', name: '阿澈', primaryPersonaKey: 'sis', knownPersonaKeys: ['sis'] };
const yu: TheaterActor = { id: 'c2', name: '小雨', primaryPersonaKey: 'sis', knownPersonaKeys: ['sis'] };

const entry = (over: Partial<StoryTheaterEntry> = {}): StoryTheaterEntry => ({
    id: 't1', title: '雨夜', premise: '兩人在雨夜的便利店重逢', openingMode: 'user_first',
    mask: { type: 'persona', key: 'sis' }, characterIds: ['c1'], npcIds: [], writesToCharacterMemory: true,
    characterMemoryDates: {}, carryCharacterMemory: false, characterContextLimits: {},
    archiveAfter: 40, archiveKeepRecent: 12, archiveStrategy: 'summary', archives: [], selectedWorldbookIds: [],
    forceUserLastMessage: false, omitSamplingParams: false, createdAt: 1000, updatedAt: 2000,
    ...over,
} as unknown as StoryTheaterEntry);

const central = (id: number, role: 'user' | 'assistant', metadata: Record<string, unknown> = {}): Message => ({
    id, charId: 'story-theater:t1', role, type: 'text', content: `第 ${id} 段`, timestamp: 5000 + id,
    metadata: { source: 'story_theater', theaterId: 't1', ...metadata },
} as Message);
const mirror = (id: number, charId: string, centralId: number, metadata: Record<string, unknown> = {}, personaKey?: string): Message => ({
    id, charId, role: 'assistant', type: 'text', content: `第 ${centralId} 段`, timestamp: 999_000 + id,
    ...(personaKey ? { personaKey } : {}),
    metadata: { source: 'story_theater_memory', theaterId: 't1', theaterTitle: '雨夜', theaterCentralId: centralId, ...metadata },
} as Message);

const plan = (input: Partial<Parameters<typeof planTheaterMigration>[0]>): TheaterMigrationPlan => {
    const out = planTheaterMigration({ entry: entry(), centrals: [], mirrors: [], characters: [che, yu], profileBase: base, now: 9_000_000, ...input });
    if ('skip' in out) throw new Error(`skipped: ${out.skip}`);
    return out;
};
const rowById = (p: TheaterMigrationPlan, id: number) => p.rows.find(r => r.id === id)!;

describe('真實時間陪伴：一位演員、一張你', () => {
    const p = plan({
        centrals: [central(1, 'user', { theaterMirrorIds: { c1: 11 } }), central(2, 'assistant', { theaterMirrorIds: { c1: 12 }, timeJump: { id: 'j' } })],
        mirrors: [mirror(11, 'c1', 1), mirror(12, 'c1', 2)],
    });
    it('變成一般的一對一見面：沒有名單、沒有在場的你', () => {
        expect(p.story.id).toBe(theaterStoryId('t1'));
        expect(p.story).toMatchObject({ charId: 'c1', status: 'ongoing', title: '雨夜', scenario: '兩人在雨夜的便利店重逢', fromTheaterId: 't1' });
        expect(p.story.cast).toBeUndefined();
        expect(p.story.presence).toBeUndefined();
        expect(p.story.fiction).toBeUndefined();
        expect(p.story.personaKey).toBeUndefined();
    });
    it('主角那條線的鏡像原地變成正本（id 不變），時間換成現實的那一刻，原本的留著', () => {
        const row = rowById(p, 12);
        expect(row.charId).toBe('c1');
        expect(row.timestamp).toBe(5002);
        expect(isMeetingRow(row)).toBe(true);
        expect(meetingStoryIdOf(row)).toBe('theater-t1');
        expect(row.metadata?.source).toBe('date');
        expect(row.metadata?.dateOnStage).toBeUndefined();
        expect(row.metadata?.timeJump).toEqual({ id: 'j' });
        expect(Object.keys(row.metadata || {}).filter(k => k.startsWith('theater'))).toEqual([]);
        const stamp = legacyTheaterOf(row)!;
        expect(stamp).toMatchObject({ theaterId: 't1', centralId: 2 });
        expect(stamp.before).toMatchObject({ charId: 'c1', timestamp: 999_012, metadata: { source: 'story_theater_memory', theaterCentralId: 2 } });
        expect(p.rows).toHaveLength(2);
    });
    it('劇情沒設時間＝見面明講關閉', () => {
        expect(p.story.time).toEqual({ source: 'off', flow: 'flowing' });
    });
});

describe('真實時間陪伴：好幾位演員', () => {
    const p = plan({
        entry: entry({ characterIds: ['c1', 'c2'] }),
        centrals: [
            central(1, 'user', { theaterMirrorIds: { c1: 11, c2: 21 }, theaterPresent: [{ key: 'persona:sis', name: '妹妹' }], theaterWriters: [{ key: 'persona:sis', name: '妹妹' }] }),
            central(2, 'assistant', { theaterOnStage: ['c2'], theaterMirrorIds: { c2: 22 }, theaterAffinityLanded: [{ characterId: 'c2' }] }),
        ],
        mirrors: [mirror(11, 'c1', 1), mirror(21, 'c2', 1), mirror(22, 'c2', 2)],
    });
    it('名單、在場的你都帶過去', () => {
        expect(p.story.cast).toEqual(['c1', 'c2']);
        expect(p.story.presence).toEqual([{ type: 'persona', key: 'sis' }]);
    });
    it('主角那份變正本、其他人那份變副本，互相指得到', () => {
        const host = rowById(p, 11);
        expect(dateOnStageOf(host)).toEqual(['c1', 'c2']);
        expect(host.metadata?.dateMirrorIds).toEqual({ c2: 21 });
        expect(String(host.metadata?.dateSceneNote)).toContain('小雨');
        expect(host.metadata?.datePresent).toEqual([{ key: 'persona:sis', name: '妹妹' }]);
        expect(host.metadata?.dateWriters).toEqual([{ key: 'persona:sis', name: '妹妹' }]);
        const copy = rowById(p, 21);
        expect(copy.metadata).toMatchObject({ source: 'date_mirror', dateStoryId: 'theater-t1', dateCentralId: 11, dateTitle: '雨夜' });
        expect(copy.timestamp).toBe(5001);
        expect(String(copy.metadata?.dateSceneNote)).toContain('阿澈');
    });
    it('主角沒在場、沒有鏡像的那段：劇情那則原地搬到主角那條線，主角當沒看到', () => {
        const moved = rowById(p, 2);
        expect(moved.charId).toBe('c1');
        expect(dateOnStageOf(moved)).toEqual(['c2']);
        expect(witnessedBy(moved, 'c1')).toBe(false);
        expect(moved.metadata?.dateMirrorIds).toEqual({ c2: 22 });
        expect(legacyTheaterOf(moved)?.panel?.landed).toEqual([{ characterId: 'c2' }]);
        expect(rowById(p, 22).metadata?.dateCentralId).toBe(2);
        expect(p.counts).toEqual({ segments: 2, mirrors: 2, moved: 1 });
    });
});

describe('時間、宮殿、搬不了的', () => {
    it('時間跳轉指到正本、記這場的 id、拿掉劇情 id', () => {
        const p = plan({
            entry: entry({ time: { source: 'custom', flow: 'flowing', customStart: '2026-12-05T20:45', anchorAt: 1000, jumps: [{ id: 'j1', at: 3000, to: 4000, from: 3500, frozen: false, by: 'ai', messageId: 2, theaterId: 't1' }] } }),
            centrals: [central(2, 'assistant', { theaterMirrorIds: { c1: 12 } })],
            mirrors: [mirror(12, 'c1', 2)],
        });
        expect(p.story.time?.customStart).toBe('2026-12-05T20:45');
        expect(p.story.time?.jumps).toEqual([{ id: 'j1', at: 3000, to: 4000, from: 3500, frozen: false, by: 'ai', messageId: 12, storyId: 'theater-t1' }]);
    });
    it('每個看到的人都整理過的那幾段算見面整理過了，後面的留給見面那條', () => {
        const centrals = [central(1, 'user', { theaterMirrorIds: { c1: 11 } }), central(2, 'assistant', { theaterMirrorIds: { c1: 12 } })];
        const mirrors = [mirror(11, 'c1', 1), mirror(12, 'c1', 2)];
        expect(plan({ centrals, mirrors, highWaterMarks: { c1: 11 } }).story.palaceExtractedThroughId).toBe(11);
        expect(plan({ centrals, mirrors, highWaterMarks: { c1: 50 } }).story.palaceExtractedThroughId).toBe(12);
        expect(plan({ centrals, mirrors }).story.palaceExtractedThroughId).toBeUndefined();
    });
    it('演員都不在了：不搬', () => {
        expect(planTheaterMigration({ entry: entry({ characterIds: ['gone'] }), centrals: [], mirrors: [], characters: [che], profileBase: base, now: 1 })).toEqual({ skip: 'no-actor' });
    });
    it('主角一份鏡像都沒有：照在場的你裡它認識的那張卡掛線', () => {
        const lin: TheaterActor = { id: 'c3', name: '林', primaryPersonaKey: 'sis', knownPersonaKeys: ['sis', 'elder'] };
        const p = plan({ entry: entry({ characterIds: ['c3'], presence: [{ type: 'persona', key: 'elder' }] }), characters: [lin], centrals: [central(1, 'user')] });
        expect(p.story.personaKey).toBe('elder');
        expect(rowById(p, 1)).toMatchObject({ charId: 'c3', personaKey: 'elder' });
    });
});

describe('虛構劇場', () => {
    const p = plan({
        entry: entry({
            writesToCharacterMemory: false, carryCharacterMemory: true, characterIds: ['c1', 'c2'],
            presence: [{ type: 'custom', id: 'm1' }],
            archives: [{ id: 'a1', strategy: 'summary', fromMessageId: 1, toMessageId: 2, messageCount: 2, summary: '他們在雨裡吵了一架。', createdAt: 3000 }],
        }),
        centrals: [central(1, 'user', { theaterArchived: true }), central(2, 'assistant', { theaterArchived: true }), central(3, 'user')],
        mirrors: [mirror(40, 'c1', 0, { theaterPlayRecap: true, theaterRecapThrough: 3 })],
    });
    it('變成演的那場：演戲線程、面具照帶、演員帶記憶', () => {
        expect(p.story).toMatchObject({ fiction: true, carryMemory: true, cast: ['c1', 'c2'], presence: [{ type: 'custom', id: 'm1' }] });
        for (const id of [1, 2, 3]) expect(rowById(p, id).charId).toBe('meet-play:theater-t1');
        expect(rowById(p, 3).metadata).toMatchObject({ source: 'date', dateStoryId: 'theater-t1', dateOnStage: ['c1', 'c2'] });
    });
    it('事件盒變成總結，封存過的舊正文標出來（送給模型時不帶）', () => {
        expect(p.story.summaries).toEqual([{ id: 'theater-a1', text: '他們在雨裡吵了一架。', fromMessageId: 1, toMessageId: 2, messageCount: 2, createdAt: 3000, kind: 'auto' }]);
        expect(p.story.summarizedThroughId).toBe(2);
        expect(isLegacyArchivedRow(rowById(p, 2))).toBe(true);
        expect(isLegacyArchivedRow(rowById(p, 3))).toBe(false);
    });
    it('演後筆記改指演戲線程，寫到哪照舊對得上', () => {
        expect(rowById(p, 40).metadata).toMatchObject({ theaterId: 'meet-play:theater-t1', theaterPlayRecap: true, theaterRecapThrough: 3, legacyTheaterId: 't1' });
    });
});

describe('送給模型時只取正文和場景頭', () => {
    const raw = [
        '<scene_header><time>夜裡十點</time><place>便利店</place></scene_header>',
        '<story_text>雨下得很大。他推門進來。</story_text>',
        '<backstage><subject>阿澈</subject><monologue>她怎麼在這</monologue></backstage>',
        '<reply_choices><choice>跟他打招呼</choice></reply_choices>',
    ].join('\n');
    it('面板拿掉、場景頭收成一行', () => {
        const body = legacyTheaterBody(raw);
        expect(body).toContain('雨下得很大。他推門進來。');
        expect(body).toContain('【這一幕】');
        expect(body).toContain('便利店');
        expect(body).not.toContain('她怎麼在這');
        expect(body).not.toContain('跟他打招呼');
    });
    it('沒有標籤的原樣回；你寫的那段不動', () => {
        expect(legacyTheaterBody('我推開門。')).toBe('我推開門。');
        const meta = { dateLegacyTheater: { theaterId: 't1', centralId: 1, before: { charId: 'c1', timestamp: 0, metadata: {} }, at: 0 } };
        expect(legacyAwareContent({ role: 'user', content: '<story_text>x</story_text>', metadata: meta })).toBe('<story_text>x</story_text>');
        expect(legacyAwareContent({ role: 'assistant', content: raw, metadata: meta })).not.toContain('她怎麼在這');
        expect(legacyAwareContent({ role: 'assistant', content: raw, metadata: {} })).toBe(raw);
    });
    it('解析搬出來之後，劇情那頭讀的還是同一份', () => {
        expect(fromTheaterModule).toBe(parseStoryDisplayBlocks);
    });
});
