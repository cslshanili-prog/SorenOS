// 新的朋友上雲的契約（plans/new-friends.md 第 4 批）
import { describe, expect, it } from 'vitest';
import {
    altDecideLooksValid, altDecideNotice, decideStrangerAddsFire, looseJsonObject, nextDailyFire, parseAltDecideJob, parseAltDecideResult,
    parseStrangerAddsJob, parseStrangerAddsResult, buildAltDecideResult, buildStrangerAddsResult, strangerAddsLooksValid, strangerAddsNotice,
    strangerFireTime, wallTimeAt, type StrangerAddsJob, type StrangerAddsPlan,
} from './newFriendsCloudJob';

describe('looseJsonObject', () => {
    it('去掉思考和程式碼框，字串裡的括號不算', () => {
        expect(looseJsonObject('<think>{x}</think>好的\n```json\n{"a":"有 } 括號","b":{"c":1}}\n```')).toEqual({ a: '有 } 括號', b: { c: 1 } });
        expect(looseJsonObject('沒有 JSON')).toBeNull();
        expect(looseJsonObject('{壞的} 然後 {"ok":true}')).toEqual({ ok: true });
    });
});

describe('時間', () => {
    it('每天到點落在 10:00～22:00，同一張卡每次一樣', () => {
        for (const seed of ['__real__', 'pA', 'pB', 'x']) {
            const t = strangerFireTime(seed);
            const [h] = t.split(':').map(Number);
            expect(h).toBeGreaterThanOrEqual(10);
            expect(h).toBeLessThan(22);
            expect(strangerFireTime(seed)).toBe(t);
        }
    });
    it('今天的過了就明天；牆鐘照時區', () => {
        const now = Date.parse('2026-12-12T06:00:00Z'); // 台北 14:00
        expect(nextDailyFire('Asia/Taipei', '15:30', now)).toBe('2026-12-12T15:30:00');
        expect(nextDailyFire('Asia/Taipei', '13:00', now)).toBe('2026-12-13T13:00:00');
        expect(wallTimeAt('Asia/Taipei', now)).toBe('2026-12-12T14:00:00');
    });
});

describe('小號的判斷', () => {
    const job = { addable: ['夜行貓'], canOpen: true, addsOn: true, notify: true };
    it('輸入：缺欄位、壞訊息都不收', () => {
        const ok = { v: 1, jobId: 'j', ownerId: 'c1', personaKey: 'pA', memoryId: 'm1', memoryDate: '2026-12-12', messages: [{ role: 'user', content: '想一想' }], addable: ['夜行貓'], canOpen: true, addsOn: true, createdAt: 1 };
        expect(parseAltDecideJob(JSON.stringify(ok))).toMatchObject({ ownerId: 'c1', notify: true, addable: ['夜行貓'] });
        expect(parseAltDecideJob({ ...ok, messages: [] })).toBeNull();
        expect(parseAltDecideJob({ ...ok, messages: [{ role: 'assistant', content: 'x' }] })).toBeNull();
        expect(parseAltDecideJob({ ...ok, memoryId: '' })).toBeNull();
    });
    it('像不像樣', () => {
        expect(altDecideLooksValid('{"thought":"算了","open":null,"add":[]}')).toBe(true);
        expect(altDecideLooksValid('我今天不想開')).toBe(false);
    });
    it('通知：用現有的小號加你、或開了新的而且寫了招呼；只開不加不彈', () => {
        expect(altDecideNotice('{"thought":"","open":null,"add":[{"alt":"夜行貓","greeting":"又是我"}]}', job)).toEqual({ title: '夜行貓', body: '想加你好友：又是我' });
        expect(altDecideNotice('{"add":[{"alt":"不認得的","greeting":"嗨"}]}', job)).toBeNull();
        expect(altDecideNotice('{"open":{"name":"雨天","greeting":"在讀書會看過你"},"add":[]}', job)).toEqual({ title: '雨天', body: '想加你好友：在讀書會看過你' });
        expect(altDecideNotice('{"open":{"name":"雨天","greeting":""},"add":[]}', job)).toBeNull();
        expect(altDecideNotice('{"open":{"name":"雨天","greeting":"嗨"}}', { ...job, canOpen: false })).toBeNull();
        expect(altDecideNotice('{"add":[{"alt":"夜行貓","greeting":"又是我"}]}', { ...job, addsOn: false })).toBeNull();
        expect(altDecideNotice('{"add":[{"alt":"夜行貓","greeting":"又是我"}]}', { ...job, notify: false })).toBeNull();
    });
    it('結果來回', () => {
        const r = buildAltDecideResult({ jobId: 'j', ownerId: 'c1', personaKey: 'pA', memoryId: 'm1', memoryDate: '2026-12-12', raw: '{}', notified: true, generatedAt: 5 });
        expect(parseAltDecideResult(JSON.parse(JSON.stringify(r)))).toEqual(r);
        expect(parseAltDecideResult({ ...r, ownerId: '' })).toBeNull();
    });
});

describe('陌生人自己來', () => {
    const plan: StrangerAddsPlan = { source: 'seen', charId: 'c2', charName: '阿岳', messages: [{ role: 'system', content: '設定' }, { role: 'user', content: '要不要來' }], temperature: 0.9, maxTokens: 800, retry: false };
    const job: StrangerAddsJob = { v: 1, personaKey: 'pB', tzId: 'Asia/Taipei', refreshedAt: 100, nextAt: 1000, taskUuid: 'T1', plan, notify: true };
    it('輸入來回、壞 plan 不收', () => {
        expect(parseStrangerAddsJob(JSON.stringify(job))).toEqual(job);
        expect(parseStrangerAddsJob({ ...job, plan: null })).toMatchObject({ plan: null });
        expect(parseStrangerAddsJob({ ...job, plan: { ...plan, source: 'x' } })).toBeNull();
        expect(parseStrangerAddsJob({ ...job, nextAt: undefined })).toBeNull();
    });
    it('到點：沒人可來、舊任務、還沒到、這一份跑過都跳過', () => {
        expect(decideStrangerAddsFire(job, 'T1', 2000, null)).toEqual({ ok: true });
        expect(decideStrangerAddsFire({ ...job, plan: null }, 'T1', 2000, null)).toMatchObject({ ok: false, reason: 'no-plan' });
        expect(decideStrangerAddsFire(job, 'T0', 2000, null)).toMatchObject({ reason: 'stale-task' });
        expect(decideStrangerAddsFire(job, 'T1', 500, null)).toMatchObject({ reason: 'not-due' });
        expect(decideStrangerAddsFire(job, 'T1', 2000, { refreshedAt: 100, at: 1500 })).toMatchObject({ reason: 'already-ran' });
        expect(decideStrangerAddsFire(job, 'T1', 2000, { refreshedAt: 50, at: 60 })).toEqual({ ok: true });
    });
    it('像不像樣、通知', () => {
        expect(strangerAddsLooksValid('seen', '{"come":false,"reason":"算了"}')).toBe(true);
        expect(strangerAddsNotice(plan, '{"come":false,"greeting":"嗨"}', true)).toBeNull();
        expect(strangerAddsNotice(plan, '{"come":true,"greeting":"在讀書會看過你"}', true)).toEqual({ title: '阿岳', body: '想加你好友：在讀書會看過你' });
        expect(strangerAddsNotice(plan, '{"come":true,"greeting":"嗨"}', false)).toBeNull();
        const fresh = { ...plan, source: 'new' as const };
        expect(strangerAddsLooksValid('new', '{"name":"沈栩","greeting":"你好"}')).toBe(true);
        expect(strangerAddsLooksValid('new', '{"name":"沈栩"}')).toBe(false);
        expect(strangerAddsNotice(fresh, '{"characters":[{"name":"沈栩","greeting":"你好"}]}', true)).toEqual({ title: '沈栩', body: '想加你好友：你好' });
        const long = 'あ'.repeat(80);
        expect(strangerAddsNotice(plan, `{"come":true,"greeting":"${long}"}`, true)!.body).toBe(`想加你好友：${'あ'.repeat(60)}…`);
    });
    it('結果來回', () => {
        const r = buildStrangerAddsResult({ personaKey: 'pB', source: 'new', charId: 'c1', raw: '{}', retry: false, notified: true, jobRefreshedAt: 100, generatedAt: 2000 });
        expect(parseStrangerAddsResult(JSON.parse(JSON.stringify(r)))).toEqual(r);
        expect(parseStrangerAddsResult({ ...r, source: 'x' })).toBeNull();
    });
});
