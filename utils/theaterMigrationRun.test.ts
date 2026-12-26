import { describe, expect, it } from 'vitest';
import type { CharacterProfile, StoryTheaterEntry, UserProfile } from '../types';
import { DB } from './db';
import { migrateOldTheaters } from '../components/date/theaterMigrationRun';
import { theaterStoryId } from './theaterMigration';
import { legacyTheaterOf } from './legacyTheaterMeta';

// 舊劇情搬進見面的跑法（plans/meeting-merge.md 第 6 批）：真的資料庫

const profileBase = { name: 'Liora', avatar: '', bio: '', activePersonaId: 'sis', personas: [{ id: 'sis', name: '妹妹', avatar: '', bio: '' }] } as unknown as UserProfile;
const che = { id: 'run-c1', name: '阿澈', primaryPersonaKey: 'sis', knownPersonaKeys: ['sis'] } as CharacterProfile;

const entry = (id: string, over: Partial<StoryTheaterEntry> = {}): StoryTheaterEntry => ({
    id, title: '雨夜', premise: '便利店重逢', openingMode: 'user_first', mask: { type: 'persona', key: 'sis' },
    characterIds: ['run-c1'], npcIds: [], writesToCharacterMemory: true, characterMemoryDates: {}, carryCharacterMemory: false,
    characterContextLimits: {}, archiveAfter: 40, archiveKeepRecent: 12, archiveStrategy: 'summary', archives: [],
    selectedWorldbookIds: [], forceUserLastMessage: false, omitSamplingParams: false, createdAt: 1000, updatedAt: 2000,
    ...over,
} as unknown as StoryTheaterEntry);

async function seed(id: string) {
    await DB.saveStoryTheater(entry(id));
    const centralId = await DB.saveMessage({ charId: `story-theater:${id}`, role: 'assistant', type: 'text', content: '<story_text>雨下得很大。</story_text>', timestamp: 5000, metadata: { source: 'story_theater', theaterId: id } });
    const mirrorId = await DB.saveMessage({ charId: 'run-c1', role: 'assistant', type: 'text', content: '<story_text>雨下得很大。</story_text>', timestamp: 777, metadata: { source: 'story_theater_memory', theaterId: id, theaterTitle: '雨夜', theaterCentralId: centralId } });
    await DB.patchMessages([{ id: centralId, fields: { metadata: { source: 'story_theater', theaterId: id, theaterMirrorIds: { 'run-c1': mirrorId } } } }]);
    return { centralId, mirrorId };
}

describe('開機搬舊劇情', () => {
    it('搬成一場見面、鏡像原地變成正本；再跑一次不動', async () => {
        const { mirrorId } = await seed('run-t1');
        const r = await migrateOldTheaters({ characters: [che], profileBase });
        expect(r.migrated).toEqual(['run-t1']);
        const story = await DB.getDateStory(theaterStoryId('run-t1'));
        expect(story).toMatchObject({ charId: 'run-c1', status: 'ongoing', title: '雨夜', scenario: '便利店重逢', fromTheaterId: 'run-t1' });
        const row = await DB.getMessageById(mirrorId);
        expect(row?.metadata?.source).toBe('date');
        expect(row?.metadata?.dateStoryId).toBe('theater-run-t1');
        expect(row?.timestamp).toBe(5000);
        expect(legacyTheaterOf(row!)?.before.timestamp).toBe(777);
        // 見面讀這條線的見面訊息找得到它
        const dates = await DB.getRecentMessagesByCharIdAndSource('run-c1', 'date', 50);
        expect(dates.map(m => m.id)).toContain(mirrorId);

        const again = await migrateOldTheaters({ characters: [che], profileBase });
        expect(again.migrated).toEqual([]);
        // 劇情的資料留著
        expect((await DB.getStoryTheaters()).some(e => e.id === 'run-t1')).toBe(true);
    });
    it('演員都不在了的不搬，也不寫那場見面', async () => {
        await DB.saveStoryTheater(entry('run-t2', { characterIds: ['nobody'] }));
        const r = await migrateOldTheaters({ characters: [che], profileBase });
        expect(r.skipped).toContain('run-t2');
        expect(await DB.getDateStory(theaterStoryId('run-t2'))).toBeUndefined();
    });
    it('那場見面已經在（另一個分頁先搬了）：交易裡認出來，不重寫', async () => {
        const { mirrorId } = await seed('run-t3');
        await DB.saveDateStory({ id: theaterStoryId('run-t3'), charId: 'run-c1', status: 'ongoing', createdAt: 1, updatedAt: 1 } as never);
        const before = await DB.getMessageById(mirrorId);
        const r = await migrateOldTheaters({ characters: [che], profileBase });
        expect(r.migrated).not.toContain('run-t3');
        expect(await DB.getMessageById(mirrorId)).toEqual(before);
    });
});
