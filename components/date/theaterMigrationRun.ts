/**
 * 舊劇情搬進見面（plans/meeting-merge.md 第 8 節、第 6 批）：開機時跑一次，每齣劇情一個交易。
 * 怎麼搬在 utils/theaterMigration.ts（純邏輯）；這裡只讀資料、寫庫。
 *
 * - 搬過了（那場見面已經在）就不碰；還原了搬家前的備份，劇情和訊息回到舊的樣子、那場見面也沒了，會再搬一次。
 * - 劇情的四張表照留著（備份照帶），不再寫。
 * - 永遠不丟例外：一齣搬不成就跳過，下次開機再試。
 */

import type { CharacterProfile, Message, StoryTheaterEntry, UserProfile } from '../../types';
import { DB } from '../../utils/db';
import { getReliableMemoryPalaceHighWaterMark } from '../../utils/memoryPalace/highWaterMark';
import { normalizeStoryTheater, storyTheaterMemoryRecipientIds } from '../../utils/storyTheater';
import { planTheaterMigration, theaterStoryId } from '../../utils/theaterMigration';
import { trackEvent } from '../../utils/analytics';

export interface TheaterMigrationResult {
    /** 搬好的劇情 id */
    migrated: string[];
    /** 演員都不在了、沒搬的 */
    skipped: string[];
    failed: string[];
}

const countBucket = (n: number): string => (n <= 1 ? '1' : n <= 3 ? '2-3' : n <= 10 ? '4-10' : '10+');

let running: Promise<TheaterMigrationResult> | null = null;

/** 一齣劇情的鏡像（各演員線上 source story_theater_memory、theaterId 是它的） */
async function mirrorsOf(entry: StoryTheaterEntry): Promise<Message[]> {
    const out: Message[] = [];
    for (const charId of storyTheaterMemoryRecipientIds(entry)) {
        const rows = await DB.getMessagesBySourceAllLines(charId, 'story_theater_memory').catch(() => [] as Message[]);
        for (const row of rows) if (row.metadata?.theaterId === entry.id) out.push(row);
    }
    return out;
}

async function migrateOne(raw: StoryTheaterEntry, characters: CharacterProfile[], profileBase: UserProfile): Promise<'migrated' | 'skipped' | 'exists'> {
    const entry = normalizeStoryTheater(raw);
    if (await DB.getDateStory(theaterStoryId(entry.id))) return 'exists';
    const centrals = await DB.getMessagesByCharId(`story-theater:${entry.id}`, true);
    const mirrors = await mirrorsOf(entry);
    const highWaterMarks: Record<string, number> = {};
    for (const charId of entry.characterIds) {
        highWaterMarks[charId] = await getReliableMemoryPalaceHighWaterMark(charId).catch(() => 0);
    }
    const plan = planTheaterMigration({ entry, centrals, mirrors, characters, profileBase, highWaterMarks, now: Date.now() });
    if ('skip' in plan) return 'skipped';
    const wrote = await DB.applyTheaterMigration(plan.rows, plan.story);
    if (wrote) {
        trackEvent('旧剧情搬家', {
            种类: plan.story.fiction ? '虚构剧场' : '真实陪伴',
            人数: plan.story.cast && plan.story.cast.length > 1 ? '多人' : '一位',
            段数: countBucket(plan.counts.segments),
        });
    }
    return wrote ? 'migrated' : 'exists';
}

/** 還沒搬的舊劇情都搬成見面（同時只跑一份） */
export function migrateOldTheaters(input: { characters: CharacterProfile[]; profileBase: UserProfile }): Promise<TheaterMigrationResult> {
    if (running) return running;
    running = (async () => {
        const result: TheaterMigrationResult = { migrated: [], skipped: [], failed: [] };
        const entries = await DB.getStoryTheaters().catch(() => [] as StoryTheaterEntry[]);
        if (!entries.length) return result;
        const known = new Set((await DB.getDateStories().catch(() => [])).map(s => s.fromTheaterId).filter(Boolean));
        for (const entry of entries) {
            if (known.has(entry.id)) continue;
            try {
                const outcome = await migrateOne(entry, input.characters, input.profileBase);
                if (outcome === 'migrated') result.migrated.push(entry.id);
                else if (outcome === 'skipped') result.skipped.push(entry.id);
            } catch (e) {
                console.warn('[劇情搬家] 這齣沒搬成，下次開機再試', entry.id, e);
                result.failed.push(entry.id);
            }
        }
        return result;
    })().finally(() => { running = null; });
    return running;
}
