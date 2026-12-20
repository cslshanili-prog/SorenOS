import { afterEach, describe, expect, it, vi } from 'vitest';
import { DATE_SUMMARY_PURPOSE, callDateSummaryLLM, dateSummaryMeta, isDateSummaryRunning, runDateSummary, waitDateSummaryIdle } from './dateSummary';
import { writeDateFinalSummary } from './dateStoryFinish';
import { SYSTEM_LOG_EVENT, readSystemLogInput } from './systemLogStore';
import { DB } from './db';
import type { CharacterProfile, DateStory, Message } from '../types';

// 見面總結在 API 調用記錄裡看得出來、沒成功留在錯誤記錄、完結時撞上自動總結不再默默跳過（2026-12-21）

const api = { baseUrl: 'https://x.test/v1/', apiKey: 'k', model: 'summary-model' };
const char = (over: Partial<CharacterProfile> = {}) => ({ id: 'cl', name: '凱恩', ...over } as CharacterProfile);
let nextId = 9000;
const msg = (storyId: string, role: 'user' | 'assistant', content: string): Message =>
    ({ id: nextId++, charId: 'cl', role, type: 'text', content, timestamp: nextId * 1000, metadata: { source: 'date', dateStoryId: storyId } } as Message);
const reply = (content: string) => new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('API 調用記錄的標籤', () => {
    it('分段總結帶見面、角色、用途和共用的請求 id', async () => {
        const seen: any[] = [];
        const fetchImpl = vi.fn(async (url: any, init: any) => { seen.push({ url, init }); return reply('段落'); }) as unknown as typeof fetch;
        const s: DateStory = { id: 'log1', charId: 'cl', status: 'ongoing', createdAt: 1, updatedAt: 1 };
        await DB.saveDateStory(s);
        await runDateSummary({ char: char(), story: s, userName: '小雨', api, messages: [msg('log1', 'assistant', '開場')], kind: 'auto', fetchImpl });
        expect(seen[0].url).toBe('https://x.test/v1/chat/completions');
        expect(seen[0].init.__sullyMeta).toEqual({ appId: 'date', appName: '見面', charId: 'cl', charName: '凱恩', purpose: '見面總結（自動）' });
        expect(seen[0].init.__sullyApiCallId).toMatch(/^date-sum-/);
        expect(JSON.parse(seen[0].init.body).model).toBe('summary-model');
    });

    it('每種總結有自己的用途；沒有角色 id 的只帶名字', () => {
        expect(DATE_SUMMARY_PURPOSE).toEqual({ auto: '見面總結（自動）', all: '見面總結', range: '見面總結（選範圍）', final: '整場總結' });
        expect(dateSummaryMeta({ name: '凱恩' }, '見面拍照（改畫面）')).toEqual({ appId: 'date', appName: '見面', charName: '凱恩', purpose: '見面拍照（改畫面）' });
    });
});

describe('沒成功留在錯誤記錄', () => {
    const stubWindow = () => {
        const target = new EventTarget();
        const got: unknown[] = [];
        target.addEventListener(SYSTEM_LOG_EVENT, event => got.push(readSystemLogInput((event as CustomEvent).detail)));
        vi.stubGlobal('window', target);
        return got;
    };

    it('API 回錯：寫一筆，講是誰的哪一件事、用哪個模型', async () => {
        const got = stubWindow();
        const bad = vi.fn(async () => new Response('{"error":"invalid key"}', { status: 401 })) as unknown as typeof fetch;
        await expect(callDateSummaryLLM(api, [], bad, dateSummaryMeta(char(), DATE_SUMMARY_PURPOSE.final))).rejects.toThrow('總結失敗（API 401）');
        expect(got).toHaveLength(1);
        expect(got[0]).toMatchObject({ type: 'error', source: '見面總結', message: '「凱恩」的整場總結沒成功：API 回了 HTTP 401' });
        const detail = (got[0] as any).detail as string;
        expect(detail).toContain('用的模型：summary-model');
        expect(detail).toContain('API：x.test');
        expect(detail).toContain('對方回：{"error":"invalid key"}');
        expect(detail).not.toContain('Bearer');
    });

    it('模型回了空的：也寫一筆', async () => {
        const got = stubWindow();
        const empty = vi.fn(async () => reply('  ')) as unknown as typeof fetch;
        await expect(callDateSummaryLLM(api, [], empty, dateSummaryMeta(char(), DATE_SUMMARY_PURPOSE.auto))).rejects.toThrow('模型沒有回總結');
        expect((got[0] as any).message).toMatch(/^「凱恩」的見面總結（自動）沒成功：模型回了空的/);
    });

    it('連線斷掉：也寫一筆，原本的錯誤照樣丟出去', async () => {
        const got = stubWindow();
        const down = vi.fn(async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch;
        await expect(callDateSummaryLLM(api, [], down)).rejects.toThrow('Failed to fetch');
        expect(got[0]).toMatchObject({ message: '見面總結沒成功：連不上（Failed to fetch）' });
    });

    it('事件帶的東西不對就不收', () => {
        expect(readSystemLogInput(null)).toBeNull();
        expect(readSystemLogInput({ type: 'oops', source: 'a', message: 'b' })).toBeNull();
        expect(readSystemLogInput({ type: 'error', source: ' ', message: 'b' })).toBeNull();
        expect(readSystemLogInput({ type: 'error', source: 'a', message: 'b', detail: 3 })).toEqual({ type: 'error', source: 'a', message: 'b' });
    });
});

describe('完結時撞上正在跑的自動總結', () => {
    it('等它跑完、照最新的進度收整場總結（以前直接跳過，整場總結沒寫）', async () => {
        const s: DateStory = { id: 'race1', charId: 'cl', status: 'ongoing', createdAt: 1, updatedAt: 1 };
        await DB.saveDateStory(s);
        const list = [msg('race1', 'assistant', '開場'), msg('race1', 'user', '「嗨」'), msg('race1', 'assistant', '他笑了')];
        let release!: () => void;
        const gate = new Promise<void>(resolve => { release = resolve; });
        const calls: string[] = [];
        const slow = vi.fn(async () => { calls.push('auto'); await gate; return reply('自動那段'); }) as unknown as typeof fetch;
        const auto = runDateSummary({ char: char(), story: s, userName: '小雨', api, messages: list, kind: 'auto', fetchImpl: slow });
        expect(isDateSummaryRunning('race1')).toBe(true);

        const finalFetch = vi.fn(async () => { calls.push('final'); return reply('不該再叫'); }) as unknown as typeof fetch;
        const final = writeDateFinalSummary({ char: char(), story: s, userName: '小雨', api, messages: list, fetchImpl: finalFetch });
        await Promise.resolve();
        release();
        await auto;
        const written = await final;

        expect(isDateSummaryRunning('race1')).toBe(false);
        expect(written?.finalSummary?.text).toBe('自動那段');
        expect(written?.summaries).toHaveLength(1);
        expect(calls).toEqual(['auto']);
    });

    it('沒在跑就直接過', async () => {
        await expect(waitDateSummaryIdle('nobody')).resolves.toBeUndefined();
    });
});
