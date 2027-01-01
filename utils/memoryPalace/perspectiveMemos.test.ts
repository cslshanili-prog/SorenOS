/**
 * 記事牆（plans/memory-memos.md）× 一次寫好幾個人（群聊、角色私聊、多人見面）：
 * 開著才每則帶 [M#]、附每個人已經記得的小事、教寫記事；照 who 分給每個人；replaces 只認自己的。
 * 沒開時送出去的字一字不差。
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Message } from '../../types';
import { safeFetchJson } from '../safeApi';
import {
    buildPerspectiveConversation, extractPerspectives, parsePerspectiveReply, perspectiveKnownMemos, planPerspectiveWindows,
    type PerspectiveInput,
} from './perspectiveExtraction';
import { groupLineOf } from './groupPipeline';
import { pairMemoSource } from '../pairChatRun';
import type { MemoryMemo } from './memos';

vi.mock('../safeApi', async importOriginal => ({ ...(await importOriginal<typeof import('../safeApi')>()), safeFetchJson: vi.fn() }));
const fetchJson = vi.mocked(safeFetchJson);
beforeEach(() => { fetchJson.mockReset(); });

const at = (d: number, h: number, m = 0) => new Date(2026, 11, d, h, m).getTime();
const msg = (id: number, charId: string, content: string, timestamp: number, extra: Partial<Message> = {}): Message => ({
    id, charId, role: 'assistant', type: 'text', content, timestamp, ...extra,
} as Message);
const reply = (items: unknown[]) => ({ choices: [{ message: { content: JSON.stringify(items) }, finish_reason: 'stop' }] });

const owners = [{ id: 'c-lin', name: '林夏' }, { id: 'c-zhou', name: '周遠', aliases: ['阿遠'] }];
const speaker: Record<string, string> = { 'c-lin': '林夏', 'c-zhou': '周遠' };
const groupMsgs = [
    msg(1, 'c-lin', '我把絕版相框帶來了', at(24, 20, 0), { role: 'user' } as any),
    msg(2, 'c-lin', '送你，聖誕快樂', at(24, 20, 5)),
    msg(3, 'c-zhou', '我不吃海鮮喔', at(24, 20, 6)),
];
const memo = (over: Partial<MemoryMemo>): MemoryMemo => ({
    id: over.id || 'm', charId: 'c-lin', text: '一條', kind: 'item', subject: 'user', at: at(20, 12), status: 'active',
    origin: 'extraction', createdAt: at(20, 12), updatedAt: at(20, 12), ...over,
});
const baseInput = (over: Partial<PerspectiveInput> = {}): PerspectiveInput => ({
    messages: groupMsgs,
    owners,
    lineOf: groupLineOf(m => (m.role === 'user' ? '小雨' : speaker[m.charId] || '群友')),
    setting: { kind: 'group', label: '夜貓群', refId: 'g1' },
    intro: '下面是群聊【夜貓群】的聊天記錄。',
    userLabel: '小雨',
    people: owners,
    llm: { baseUrl: 'https://llm.invalid', apiKey: 'k', model: 'm' },
    meta: { appName: '記憶宮殿', purpose: '群記憶整理' },
    ...over,
});
const sentOf = (call: number) => JSON.parse(String((fetchJson.mock.calls[call][1] as any).body)).messages as { role: string; content: string }[];

describe('送出去的字', () => {
    it('沒開記事牆：沒有 [M#]、沒有記事規則', async () => {
        fetchJson.mockResolvedValueOnce(reply([]));
        await extractPerspectives(baseInput());
        const [system, user] = sentOf(0);
        expect(user.content).not.toMatch(/\[M\d+\]/);
        expect(system.content).not.toContain('記事');
        expect(system.content).toContain('下面每一位，用他們各自的第一人稱');
    });

    it('開著：每則帶 [M#]（接在時間後面）、附每個人已經記得的、教寫記事帶 who', async () => {
        fetchJson.mockResolvedValueOnce(reply([]));
        // 已有記事的日期跨年才帶年份（memoShortDate），釘在 12 月底，跨年那天不會自己壞掉
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(at(25, 12));
        try {
            await extractPerspectives(baseInput({
                memos: { knownByOwner: { 'c-lin': [memo({ id: 'k-lin', text: '小雨喜歡相框' })], 'c-zhou': [] } },
            }));
        } finally {
            vi.useRealTimers();
        }
        const [system, user] = sentOf(0);
        expect(user.content).toMatch(/\[2026-12-24 20:00\] \[M0\] /);
        expect(user.content).toMatch(/\[M2\] /);
        expect(system.content).toContain('## 每個人已經記得的小事（記事）');
        expect(system.content).toMatch(/（林夏）K0\. \[12\/20\] 小雨喜歡相框/);
        expect(system.content).toContain('## 記事（一句話的小事）');
        expect(system.content).toContain('"who"');
    });

    it('[M#] 照整窗排、跨場景接著數', () => {
        const scenes = planPerspectiveWindows(baseInput({ messages: [...groupMsgs, msg(4, 'c-zhou', '早安', at(25, 9))] }))[0];
        expect(scenes.length).toBe(2);
        const text = buildPerspectiveConversation(scenes, baseInput().lineOf, undefined, true);
        expect(text).toContain('[M3] ');
        expect(buildPerspectiveConversation(scenes, baseInput().lineOf)).not.toContain('[M');
    });
});

describe('讀回覆', () => {
    it('記事照 who 分給每個人，時間照 from 那則，replaces 只認自己的', () => {
        const input = baseInput({
            memos: { knownByOwner: { 'c-lin': [memo({ id: 'k-lin', text: '小雨喜歡相框' })], 'c-zhou': [memo({ id: 'k-zhou', charId: 'c-zhou', text: '我愛吃蝦' })] } },
        });
        const scenes = planPerspectiveWindows(input)[0];
        const known = perspectiveKnownMemos(scenes, owners, input.memos!, '小雨', at(25, 0));
        expect(known.map(k => k.ownerId)).toEqual(['c-lin', 'c-zhou']);
        const out = parsePerspectiveReply([
            { who: '林夏', memo: '小雨把絕版相框交給我', kind: 'item', about: '小雨', people: ['小雨'], scene: 'S1', from: 'M1' },
            // 周遠想換掉林夏的那條：不認
            { who: '阿遠', memo: '我不吃海鮮', kind: 'taste', about: '我', scene: 'S1', from: 'M2', replaces: 'K0' },
            { who: '周遠', memo: '我其實不愛吃蝦了', kind: 'taste', about: '我', scene: 'S1', from: 'M2', replaces: 'K1' },
            { who: '路人', memo: '不是成員', scene: 'S1' },
        ], scenes, input, known);
        expect(Object.keys(out.memosByOwner)).toEqual(['c-lin', 'c-zhou']);
        const lin = out.memosByOwner['c-lin'][0];
        expect(lin.memo).toMatchObject({ charId: 'c-lin', text: '小雨把絕版相框交給我', at: at(24, 20, 5) });
        expect(lin.memo.source).toMatchObject({ kind: 'group', refId: 'g1', messageId: 2 });
        const [z1, z2] = out.memosByOwner['c-zhou'];
        expect(z1.replacesId).toBeUndefined();
        expect(z2.replacesId).toBe('k-zhou');
        expect(z1.memo.subject).toBe('self');
        // 記憶那邊不受影響
        expect(out.byOwner).toEqual({});
    });

    it('沒開記事牆：memo 項目不收', () => {
        const scenes = planPerspectiveWindows(baseInput())[0];
        const out = parsePerspectiveReply([{ who: '林夏', memo: '小雨把相框交給我', scene: 'S1' }], scenes, baseInput());
        expect(out.memosByOwner).toEqual({});
    });
});

describe('角色私聊的記事來源', () => {
    it('第幾行換成角色私聊裡真正的訊息 id，對不上就不留', () => {
        const asMessages = [msg(1, 'a', 'x', at(24, 1), { metadata: { pairMessageId: 501 } } as any), msg(2, 'b', 'y', at(24, 2))];
        expect(pairMemoSource({ kind: 'pair', messageId: 1 }, '周遠', 'pair~a~b', asMessages)).toEqual({ kind: 'pair', label: '周遠', refId: 'pair~a~b', messageId: 501 });
        expect(pairMemoSource({ kind: 'pair', messageId: 2 }, '周遠', 'pair~a~b', asMessages)).toEqual({ kind: 'pair', label: '周遠', refId: 'pair~a~b' });
        expect(pairMemoSource(undefined, '周遠', 'pair~a~b', asMessages)).toEqual({ kind: 'pair', label: '周遠', refId: 'pair~a~b' });
    });
});
