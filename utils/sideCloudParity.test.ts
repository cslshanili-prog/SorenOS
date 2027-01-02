// 私下找人第 3 批：雲端照名片組出來的「被私訊的人回一句」，跟本機 runPairRound 送出去的提示詞逐字一樣
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pairMsgs: any[] = [];
vi.mock('./db', () => ({
    DB: {
        getRecentMessagesByCharId: async (id: unknown, n: number) => (typeof id === 'string' && id.startsWith('pair~') ? pairMsgs.slice(-n) : []),
        getMessagesByCharId: async () => [...pairMsgs],
        saveMessage: async () => 1,
    },
}));
vi.mock('./memoryPalace/pipeline', () => ({
    injectMemoryPalace: async (char: any, _recent: unknown, otherName: string) => {
        char.memoryPalaceInjection = `【記憶召回】關於${otherName}的事`;
        char.roomPlatesInjection = '【門牌】家、公司';
    },
}));
vi.mock('./chatContextRange', () => ({
    loadCharacterContextMessages: async () => [{ id: 7, role: 'user', type: 'text', content: '今天好累', timestamp: 1 }],
}));
vi.mock('./devDebug', async (orig) => ({ ...(await orig() as object), isPersonaLinesEnabled: () => true }));

import { runPairRound } from './pairChatRun';
import { buildSideCard, clearSidePalaceCache, sideCardHash } from '../components/chat/sideCloudCard';
import { runSideCloudChain } from './sideCloudChain';
import { SIDE_TIME_TOKEN, type SideThinkJob } from './sideCloudJob';

const NOW = Date.UTC(2026, 11, 12, 13, 30);
const profileBase = { name: '小月' } as any;
const a = {
    id: 'a', name: '阿青', systemPrompt: '你是阿青，咖啡店老闆。', memoryPalaceEnabled: true, customTimezoneEnabled: true, customTimezone: 'Asia/Tokyo',
    relationships: [{ targetId: 'b', relation: '大學室友' }],
    phoneState: { contacts: [{ id: 'k1', name: '白玉', linkedCharId: 'b', kind: 'real', affinity: 12, note: '室友', learned: '怕狗', status: 'friend' }], records: [] },
} as any;
const b = {
    id: 'b', name: '白玉', systemPrompt: '你是白玉，插畫家。',
    phoneState: { contacts: [{ id: 'k2', name: '阿青', linkedCharId: 'a', kind: 'real', affinity: -3, status: 'friend' }], records: [] },
} as any;
const characters = [a, b];

let prompts: string[] = [];
beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    prompts = [];
    clearSidePalaceCache();
    pairMsgs.length = 0;
    pairMsgs.push(
        { id: 1, charId: 'pair~a~b', role: 'assistant', type: 'text', content: '週末要回老家嗎', timestamp: NOW - 86_400_000, metadata: { pairSpeakerId: 'a' } },
        { id: 2, charId: 'pair~a~b', role: 'assistant', type: 'text', content: '還沒決定', timestamp: NOW - 86_000_000, metadata: { pairSpeakerId: 'b' } },
    );
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
        prompts.push(JSON.parse(init.body).messages[0].content);
        return new Response(JSON.stringify({ choices: [{ message: { content: '嗯\n[[Δ:0]]' } }] }), { status: 200 });
    }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('私訊回一句：雲端名片 ↔ 本機', () => {
    it.each([['被私訊的人回（白玉）', b, a], ['找人的那位接著回（阿青，帶記憶宮殿、時區）', a, b]])('%s', async (_label, speaker, other) => {
        const content = '你昨天怎麼沒回我\n在忙嗎';
        await runPairRound({
            a: speaker, b: other, api: { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'm' },
            // 私下找人的私訊一律 brief（sideMessageRun 的 deliverSideDm，第 11 節）
            userA: profileBase, userB: profileBase, samePersona: true, asB: content, asBImpersonated: false, endNote: true, brief: true, now: NOW,
        });
        const local = prompts[0];
        expect(local).toBeTruthy();
        if (speaker === a) expect(local).toContain('【記憶召回】關於白玉的事');
        expect(local).toContain('1-3 則短訊息');
        expect(local).toContain('不寫 *動作*');

        const cards = {
            a: await buildSideCard({ char: a, characters, profileBase, now: NOW }),
            b: await buildSideCard({ char: b, characters, profileBase, now: NOW }),
        };
        expect(cards.a.speakerCore).toContain(SIDE_TIME_TOKEN);
        const job: SideThinkJob = {
            v: 1, jobId: 'j', charId: other.id, personaKey: '', lineKey: 'x', replyAt: NOW, credId: 'c', mainCredId: 'side', notify: true,
            system: '', time: null, prompt: { speakerName: other.name, userName: '小月', history: [], targets: cards[other.id as 'a' | 'b'].targets, allowPrivate: true, allowDm: true },
            dmLast: {}, names: {}, createdAt: NOW,
        };
        const cloud: string[] = [];
        await runSideCloudChain({
            job, cards, now: () => NOW, startedAt: NOW, newId: () => 'n',
            llm: async (call) => { cloud.push(call.messages[0].content); return '[[Δ:0]][[完]]'; },
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: speaker.name, messages: content.split('\n') }] }),
        });
        expect(cloud[0]).toBe(local);
        expect(local).not.toContain('[語言設定]');
    });

    // 說話語言（plans/chat-language.md 第 10 節）：本機接在核心後面、羈絆段前面，名片的 speakerCore 同一個位置
    it('說英文的那位回：本機和雲端都帶說話語言那段、逐字一樣', async () => {
        const en = { ...a, chatLanguage: { speak: '英文', translateTo: '繁體中文' } };
        const chars = [en, b];
        await runPairRound({
            a: en, b, api: { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'm' },
            userA: profileBase, userB: profileBase, samePersona: true, asB: '在嗎', asBImpersonated: false, endNote: true, brief: true, now: NOW,
        });
        const local = prompts[0];
        expect(local).toContain('[語言設定]');
        expect(local).toContain('你說話用英文');
        const cards = {
            a: await buildSideCard({ char: en, characters: chars, profileBase, now: NOW }),
            b: await buildSideCard({ char: b, characters: chars, profileBase, now: NOW }),
        };
        const job: SideThinkJob = {
            v: 1, jobId: 'j', charId: 'b', personaKey: '', lineKey: 'x', replyAt: NOW, credId: 'c', mainCredId: 'side', notify: true,
            system: '', time: null, prompt: { speakerName: b.name, userName: '小月', history: [], targets: cards.b.targets, allowPrivate: true, allowDm: true },
            dmLast: {}, names: {}, createdAt: NOW,
        };
        const cloud: string[] = [];
        await runSideCloudChain({
            job, cards, now: () => NOW, startedAt: NOW, newId: () => 'n',
            llm: async (call) => { cloud.push(call.messages[0].content); return '[[Δ:0]][[完]]'; },
            firstRaw: JSON.stringify({ thought: '', actions: [{ type: 'dm', to: en.name, messages: ['在嗎'] }] }),
        });
        expect(cloud[0]).toBe(local);
    });
});

it('名片的比對連 API 一起算：換了 API 就重傳，沒換不重傳（2027-01-02）', () => {
    const card = { v: 1, charId: 'a', name: 'a', refreshedAt: 1, credId: 'char:a/side' } as unknown as Parameters<typeof sideCardHash>[0];
    const cred = { apiUrl: 'u', apiKey: 'k', primaryModel: 'm' };
    expect(sideCardHash({ ...card, refreshedAt: 2 }, { ...cred })).toBe(sideCardHash(card, cred));
    expect(sideCardHash(card, { ...cred, primaryModel: 'm2' })).not.toBe(sideCardHash(card, cred));
});
