import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, MomentPost, UserProfile } from '../types';
import { DB } from './db';
import { setCharNameRegistry } from './charNameRegistry';
import { altSecretNames, maskNames, outsAlt } from './charAlt';
import { JOB_STALE_MS, __resetMomentsAutoMemory } from './momentsAuto';
import { runMomentsAutomation, scheduleReactionsForPost, type MomentsRuntimeContext } from './momentsAutoRuntime';
import { generateCharacterMoment } from './momentsGenerate';
import { commentAsCharacter, replyAsAuthor } from './momentsReply';
import { DEFAULT_MOMENTS_SETTINGS } from './momentsSettings';

/**
 * 小號是秘密帳號（Liora 2027-01-02）：發文不寫出本人，留言的人不知道、也不叫本名。
 * 送給模型的字、落下來的留言都走真的那條路看。
 */
const ch = (id: string, name: string, extra: Partial<CharacterProfile> = {}) =>
    ({ id, name, avatar: '', description: '', systemPrompt: '話少', groupId: 'w1', ...extra }) as unknown as CharacterProfile;
const owner = ch('owner', '顧言深', { systemPrompt: '顧言深，話少，建築師。', aliases: ['阿深'], chatNickname: '深深' });
const alt = ch('alt', '夜行貓', { altOf: 'owner' });
const pal = ch('pal', '林夏', { systemPrompt: '林夏性格開朗，顧言深的死黨，都叫他阿深，偶爾叫言深。' });
const other = ch('other', '周遠', { systemPrompt: '周遠話少。' });
const otherAlt = ch('otherAlt', '白晝', { altOf: 'other' });
const chars = [owner, alt, pal, other, otherAlt];
const apiConfig = { baseUrl: 'https://x.test/v1', apiKey: 'k', model: 'm' } as MomentsRuntimeContext['apiConfig'];
const ctx: MomentsRuntimeContext = { characters: chars, userProfile: { name: '我', momentsSettings: DEFAULT_MOMENTS_SETTINGS } as unknown as UserProfile, apiConfig };
const post = (extra: Partial<MomentPost> = {}): MomentPost => ({
    id: 'p', author: { kind: 'character', id: 'alt', name: '夜行貓' }, content: '睡不著', images: [],
    visibility: { mode: 'public' }, likes: [], comments: [], createdAt: 1, source: 'auto', ...extra,
});

describe('小號的本人叫得出來的名字', () => {
    it('名字、別名、聊天設定的暱稱；不是小號就沒有；小號自己公開的名字不算', () => {
        expect(altSecretNames('alt', chars)).toEqual(['顧言深', '阿深', '深深']);
        expect(altSecretNames('owner', chars)).toEqual([]);
        expect(altSecretNames('a', [ch('o', '夜貓', { aliases: ['貓貓'] }), ch('a', '夜貓子', { altOf: 'o' })])).toEqual(['貓貓']);
    });
    it('換成「某人」：三個字的名字連後兩個字一起換', () => {
        expect(maskNames('顧言深的死黨，都叫他阿深，偶爾叫言深', altSecretNames('alt', chars))).toBe('某人的死黨，都叫他某人，偶爾叫某人');
        expect(outsAlt('阿深你又熬夜', [{ id: 'alt' }], chars)).toBe(true);
        expect(outsAlt('阿深你又熬夜', [{ id: 'owner' }], chars)).toBe(false);
    });
});

describe('小號在朋友圈：沒有人知道是誰', () => {
    let now = 1_800_000_000_000;
    let answer = '[]';
    const prompts: string[] = [];
    beforeEach(async () => {
        __resetMomentsAutoMemory();
        localStorage.clear();
        setCharNameRegistry(chars);
        prompts.length = 0;
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        vi.spyOn(Math, 'random').mockReturnValue(0);
        vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
            prompts.push(JSON.parse(String(init.body)).messages.map((m: { content: string }) => m.content).join('\n'));
            return new Response(JSON.stringify({ choices: [{ message: { content: answer } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
        }));
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); setCharNameRegistry([]); });

    it('批次留言：送出去的字沒有本人的名字；叫出本名、別名的那則不貼', async () => {
        const before = post({ comments: [{ id: 'c0', actor: { kind: 'character', id: 'x', name: '路人' }, content: '阿深你又熬夜', at: 1 }] });
        await DB.saveMomentPosts([before]);
        answer = JSON.stringify([{ id: 'pal', content: '阿深快去睡' }, { id: 'other', content: '早點睡' }]);
        scheduleReactionsForPost(before, ctx);
        for (let i = 0; i < 4; i++) { now += JOB_STALE_MS / 4; await runMomentsAutomation(ctx); }
        expect(prompts).toHaveLength(1);
        for (const n of ['顧言深', '言深', '阿深', '深深']) expect(prompts[0]).not.toContain(n);
        expect(prompts[0]).toContain('沒有人知道背後是誰');
        expect(prompts[0]).toContain('某人的死黨');
        // 名單裡別人的小號也不寫出是誰
        expect(prompts[0]).toContain('- 白晝（id: otherAlt）：某人話少。（這是某人開的小號');
        const saved = (await DB.getMomentPost('p'))!;
        expect(saved.comments.map(c => c.content)).toEqual(['阿深你又熬夜', '早點睡']);
    });

    it('單獨叫一位去留言：叫出本名就不貼', async () => {
        await DB.saveMomentPosts([post()]);
        answer = '阿深？';
        expect(await commentAsCharacter({ char: pal, post: post(), userName: '我', apiConfig, characters: chars })).toBe(false);
        answer = '早點睡';
        expect(await commentAsCharacter({ char: pal, post: post(), userName: '我', apiConfig, characters: chars })).toBe(true);
        expect(prompts[0]).toContain('要叫 TA 就叫「夜行貓」');
    });

    it('發文：講明是秘密帳號；寫出本名的那篇不發，本人自己發文不受影響', async () => {
        answer = JSON.stringify({ content: '我阿深今天失眠', likes: 10, comments: [], imagePrompt: 'night' });
        await expect(generateCharacterMoment({ char: alt, apiConfig, recent: [] })).rejects.toThrow('本人的名字');
        expect(prompts[0]).toContain('不要寫出你的本名、小名、綽號');
        const own = await generateCharacterMoment({ char: owner, apiConfig, recent: [] });
        expect(own.content).toBe('我阿深今天失眠');
        expect(prompts[1]).not.toContain('小號');
        answer = JSON.stringify({ content: '睡不著', likes: 10, comments: [], imagePrompt: 'night' });
        expect((await generateCharacterMoment({ char: alt, apiConfig, recent: [] })).visibility).toEqual({ mode: 'public' });
    });

    it('小號回留言不承認；別人回小號的留言也不點破', async () => {
        const c = { id: 'c1', actor: { kind: 'user' as const, id: 'user', name: '我' }, content: '你是誰', at: 1 };
        await DB.saveMomentPosts([post({ comments: [c] })]);
        answer = '我是顧言深';
        await replyAsAuthor({ char: alt, post: post({ comments: [c] }), userComment: c, userName: '我', apiConfig, characters: chars });
        expect(prompts[0]).toContain('不要承認自己是誰');
        expect((await DB.getMomentPost('p'))!.comments).toHaveLength(1);
        const fromAlt = { id: 'c2', actor: { kind: 'character' as const, id: 'alt', name: '夜行貓' }, content: '路過', at: 1 };
        const byPal = post({ author: { kind: 'character', id: 'pal', name: '林夏' }, comments: [fromAlt] });
        await DB.saveMomentPosts([byPal]);
        answer = '阿深？';
        await replyAsAuthor({ char: pal, post: byPal, userComment: fromAlt, userName: '我', apiConfig, characters: chars });
        expect(prompts[1]).toContain('不要點破');
        expect((await DB.getMomentPost('p'))!.comments).toHaveLength(1);
    });
});
