import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, MomentPost, MomentsInteractionSettings, UserProfile } from '../types';
import { DB } from './db';
import { JOB_STALE_MS, readJobs, __resetMomentsAutoMemory } from './momentsAuto';
import { runMomentsAutomation, scheduleReactionsForPost, type MomentsRuntimeContext } from './momentsAutoRuntime';
import { DEFAULT_MOMENTS_SETTINGS } from './momentsSettings';

/**
 * 小號的公開貼文只在自己的世界裡傳（Liora 2027-01-02 回報：小號發文，三個世界的人都跑來按讚、回文）。
 * 走真的那條路：排待辦 → 到點做 → 看按讚的人、送給模型的名單。
 */
const ch = (id: string, groupId?: string, extra: Partial<CharacterProfile> = {}) =>
    ({ id, name: id, avatar: '', description: '', systemPrompt: '話少', groupId, ...extra }) as unknown as CharacterProfile;

const chars = [
    ch('本人', 'w1'), ch('同世界', 'w1'), ch('同世界沒開發文', 'w1'),
    ch('別世界', 'w2'), ch('別世界沒開發文', 'w3'), ch('沒分世界'),
    ch('別世界的朋友', 'w2', { relationships: [{ targetId: '小號', description: '網友' }] } as Partial<CharacterProfile>),
    // 本人後來搬了世界，小號卡上還留著舊的：照本人的算
    ch('小號', 'w-old', { altOf: '本人' }),
];
const ctx = (settings: Partial<MomentsInteractionSettings> = {}): MomentsRuntimeContext => ({
    characters: chars,
    userProfile: { name: '我', momentsSettings: { ...DEFAULT_MOMENTS_SETTINGS, disabledPosterIds: ['同世界沒開發文', '別世界沒開發文'], ...settings } } as unknown as UserProfile,
    apiConfig: { baseUrl: 'https://x.test/v1', apiKey: 'k', model: 'm' } as MomentsRuntimeContext['apiConfig'],
});
const altPost = (): MomentPost => ({
    id: 'p-alt', author: { kind: 'character', id: '小號', name: '小號' }, content: '睡不著', images: [],
    visibility: { mode: 'public' }, likes: [], comments: [], createdAt: 1, source: 'auto',
});

describe('小號公開發文：誰會來', () => {
    let now = 1_000_000;
    const prompts: string[] = [];
    beforeEach(async () => {
        __resetMomentsAutoMemory();
        localStorage.clear();
        prompts.length = 0;
        now = 1_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        vi.spyOn(Math, 'random').mockReturnValue(0);
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
            prompts.push(JSON.parse(String(init.body)).messages[0].content);
            return new Response(JSON.stringify({ choices: [{ message: { content: '[]' } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }));
        await DB.saveMomentPosts([altPost()]);
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    /** later：排好待辦之後才改的設定 */
    const runAll = async (settings: Partial<MomentsInteractionSettings> = {}, later = settings) => {
        scheduleReactionsForPost(altPost(), ctx(settings));
        expect(readJobs().length).toBeGreaterThan(0);
        now += JOB_STALE_MS / 2;
        await runMomentsAutomation(ctx(later));
        return (await DB.getMomentPost('p-alt'))!;
    };

    it('同世界的人和它的朋友會來，別的世界不會；沒開發文的照樣會來', async () => {
        const post = await runAll();
        expect(post.likes.map(l => l.actor.id)).toEqual(['同世界', '同世界沒開發文', '別世界的朋友']);
        expect(prompts).toHaveLength(1);
        for (const id of ['同世界', '同世界沒開發文', '別世界的朋友']) expect(prompts[0]).toContain(`（id: ${id}）`);
        for (const id of ['別世界', '別世界沒開發文', '沒分世界']) expect(prompts[0]).not.toContain(`（id: ${id}）`);
    });

    it('關掉「按讚留言」的不來；排好之後才關的也不來', async () => {
        for (const first of [{ disabledReactorIds: ['同世界'] }, {}]) {
            await DB.saveMomentPosts([altPost()]);
            prompts.length = 0;
            const post = await runAll(first, { disabledReactorIds: ['同世界'] });
            expect(post.likes.map(l => l.actor.id)).toEqual(['同世界沒開發文', '別世界的朋友']);
            expect(prompts[0]).not.toContain('（id: 同世界）');
        }
    });

    it('留言的人跟小號沒交情：提示詞寫明不認識；有關係的照關係寫', async () => {
        await runAll();
        expect(prompts[0]).toMatch(/（id: 同世界）：.*\n {2}小號對TA來說：不認識的人/);
        expect(prompts[0]).toMatch(/（id: 別世界的朋友）：.*\n {2}小號對TA來說：網友/);
    });
});
