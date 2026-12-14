import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// 引擎的上下文來源都換成假的：只驗「誰說了什麼、跑了幾次 LLM、記憶有沒有接上」
const injectMemoryPalace = vi.fn(async () => {});
vi.mock('./memoryPalace/pipeline', () => ({ injectMemoryPalace: (...a: unknown[]) => injectMemoryPalace(...(a as [])) }));
const coreCalls: unknown[][] = [];
vi.mock('./context', () => ({ ContextBuilder: { buildCoreContext: (...args: unknown[]) => { coreCalls.push(args); return '[CORE]'; } } }));
vi.mock('./chatContextRange', () => ({
    loadCharacterContextMessages: async () => [{ role: 'user', type: 'text', content: '晚點一起吃飯嗎' }],
}));
vi.mock('./db', () => ({ DB: { getRecentMessagesByCharId: async () => [] } }));

import { runNpcConversation, runRealConversation } from './relationshipChat';

const api = { baseUrl: 'https://llm.test/v1', apiKey: 'k', model: 'm' };
const char = (id: string, name: string, extra: Record<string, unknown> = {}) => ({ id, name, ...extra }) as any;
const user = { name: '小星' } as any;

let prompts: string[] = [];
const replyWith = (texts: string[]) => {
    let i = 0;
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: any) => {
        prompts.push(JSON.parse(init.body).messages[0].content);
        const content = texts[Math.min(i++, texts.length - 1)];
        return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }));
};

beforeEach(() => { prompts = []; coreCalls.length = 0; injectMemoryPalace.mockClear(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('runRealConversation · 以對方身份回 TA（aReplyTo）', () => {
    it('先記成 B 說的，只跑 A 回這一句（1 次 LLM），B 不出聲', async () => {
        replyWith(['好啊，那七點樓下見\n[[Δ:+3]]']);
        const r = await runRealConversation({
            a: char('a', '阿澤'), b: char('b', 'Sully'), user, api,
            affinityA: 10, affinityB: 5,
            existingDetail: '我: 在嗎\n對方: 在',
            aReplyTo: '晚上要不要一起去看電影？',
        });
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('Sully: 晚上要不要一起去看電影？');
        expect(prompts[0]).toContain('回覆「Sully」剛說的話');
        expect(r.aDetail.split('\n')).toEqual([
            '我: 在嗎', '對方: 在', '對方: 晚上要不要一起去看電影？', '我: 好啊，那七點樓下見',
        ]);
        expect(r.bDetail.split('\n').slice(-2)).toEqual(['我: 晚上要不要一起去看電影？', '對方: 好啊，那七點樓下見']);
        expect(r.aDelta).toBe(3);
        expect(r.bDelta).toBe(0);
    });

    it('沒有 aReplyTo 時照舊：A 主動發、B 回，一輪兩次', async () => {
        replyWith(['最近在忙什麼？\n[[Δ:0]]', '在趕報告\n[[Δ:0]]']);
        const r = await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0 });
        expect(prompts).toHaveLength(2);
        expect(prompts[0]).toContain('這條消息是**你主動發的**');
        expect(r.aDetail).toBe('我: 最近在忙什麼？\n對方: 在趕報告');
    });
});

describe('runRealConversation · 角色私聊代說連發後讓對方回（aReplyOnly）、劇情方向', () => {
    it('代說的幾條已經在對話裡：只跑 A 回一次，B 不出聲', async () => {
        replyWith(['怎麼突然問這個？\n[[Δ:0]]']);
        const r = await runRealConversation({
            a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0,
            existingDetail: '我: 在嗎\n對方: 你還記得那天嗎\n對方: 我一直想問你',
            aReplyOnly: true,
        });
        expect(prompts).toHaveLength(1);
        expect(prompts[0]).toContain('回覆「Sully」剛說的話');
        expect(prompts[0]).toContain('Sully: 我一直想問你');
        expect(r.aDetail.split('\n').slice(-1)).toEqual(['我: 怎麼突然問這個？']);
        expect(r.bDelta).toBe(0);
    });

    it('還沒有任何對話時 aReplyOnly 當成 A 起頭', async () => {
        replyWith(['嗨\n[[Δ:0]]']);
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0, aReplyOnly: true });
        expect(prompts[0]).toContain('這條消息是**你主動發的**');
    });

    it('劇情方向兩邊都帶、說明是幕後的；拿掉那段就跟沒給時一字不差', async () => {
        replyWith(['a\n[[Δ:0]]', 'b\n[[Δ:0]]']);
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0, plotDirection: '不小心說漏嘴' });
        expect(prompts).toHaveLength(2);
        for (const p of prompts) {
            expect(p).toContain('【劇情方向（幕後給的，這一輪往這個方向推）】\n不小心說漏嘴');
            expect(p).toContain('不知道有人在指揮');
        }
        const withDir = [...prompts];
        prompts = [];
        replyWith(['a\n[[Δ:0]]', 'b\n[[Δ:0]]']);
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0 });
        expect(prompts[0]).not.toContain('劇情方向');
        const strip = (p: string) => p.replace(/\n\n【劇情方向[\s\S]*?「導演」。/, '');
        expect(strip(withDir[0])).toBe(prompts[0]);
        expect(strip(withDir[1])).toBe(prompts[1]);
    });
});

describe('runRealConversation · 動作描寫（角色私聊這一對的設定）', () => {
    it('開了兩邊都教括號神態；沒開時提示詞跟以前一字不差', async () => {
        replyWith(['a\n[[Δ:0]]', 'b\n[[Δ:0]]']);
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0, onlineActions: true });
        const on = [...prompts];
        for (const p of on) expect(p).toContain('可以偶爾帶一點你此刻的神態或小動作：**單獨寫一行，整行用全形括號包起來**');
        prompts = [];
        replyWith(['a\n[[Δ:0]]', 'b\n[[Δ:0]]']);
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0 });
        expect(prompts[0]).not.toContain('全形括號');
        const strip = (p: string) => p.replace(/\n可以偶爾帶一點你此刻的神態[^\n]*/, '');
        expect(strip(on[0])).toBe(prompts[0]);
        expect(strip(on[1])).toBe(prompts[1]);
    });
});

describe('runNpcConversation', () => {
    it('預設一次一輪，並且跟真角色一樣讀記憶宮殿（query＝NPC 名字）和最近私聊', async () => {
        replyWith(['我: 你那邊下雨了嗎\n對方: 剛停']);
        const r = await runNpcConversation({ host: char('h', '阿澤', { memoryPalaceEnabled: true }), user, api, npcName: '房東阿姨' });
        expect(prompts[0]).toContain('接下來 1 個來回');
        expect(prompts[0]).toContain('小星: 晚點一起吃飯嗎');
        expect(injectMemoryPalace).toHaveBeenCalledWith(expect.objectContaining({ id: 'h' }), expect.anything(), '房東阿姨', '小星', { hintIsPerson: true });
        expect(r.detail).toBe('我: 你那邊下雨了嗎\n對方: 剛停');
    });

    it('以對方身份回 TA（hostReplyTo）：只收機主的回覆，模型替 NPC 多編的丟掉', async () => {
        replyWith(['我: 下個月的房租我會準時轉\n我: 別擔心\n對方: 好那就這樣']);
        const r = await runNpcConversation({
            host: char('h', '阿澤'), user, api, npcName: '房東阿姨',
            existingDetail: '我: 阿姨好',
            hostReplyTo: '這個月房租還沒收到喔',
        });
        expect(prompts[0]).toContain('對方: 這個月房租還沒收到喔');
        expect(prompts[0]).toContain('只寫**你（阿澤）對這段的回覆**');
        expect(r.detail.split('\n')).toEqual([
            '我: 阿姨好', '對方: 這個月房租還沒收到喔', '我: 下個月的房租我會準時轉', '我: 別擔心',
        ]);
    });
});

describe('runRealConversation · 這一對的時間（角色私聊設定）', () => {
    it('沒設時間：照現實，跟以前一樣帶「多久沒跟用戶聯繫」', async () => {
        replyWith(['嗨\n[[Δ:0]]', '嗨\n[[Δ:0]]']);
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0 });
        expect(coreCalls).toHaveLength(2);
        for (const c of coreCalls) {
            const t = c[5] as Record<string, unknown>;
            expect(Object.keys(t)).toEqual(['lastInteractionTs']);
        }
    });
    it('設了時間：兩邊都照同一個時刻報時、帶時鐘那句，不算多久沒聯繫', async () => {
        replyWith(['嗨\n[[Δ:0]]', '嗨\n[[Δ:0]]']);
        const clock = { now: Date.UTC(2031, 0, 1, 19, 0), frozen: true, custom: true, map: () => 0 };
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0, clock });
        expect(coreCalls).toHaveLength(2);
        for (const c of coreCalls) {
            const t = c[5] as Record<string, unknown>;
            expect(t.now).toBe(clock.now);
            expect(t.clockNote).toMatch(/時間停在這一刻/);
            expect('lastInteractionTs' in t).toBe(false);
        }
    });
});

describe('runRealConversation · 小號標籤（plans/new-friends.md 第 2 批）', () => {
    it('教了才收、一律剝掉；沒教的那位寫了也不出現在對話裡', async () => {
        replyWith(['你聽說小星最近的事了嗎\n[[ACTION:OPEN_ALT|晚風|只發夜景|想換個身份看看她|你好呀]]\n[[Δ:0]]', '沒有欸\n[[ACTION:ALT_ADD|夜航|嗨]]\n[[Δ:0]]']);
        const r = await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0, altNoteA: '\n### 你的小號（只有你自己知道）\n…' });
        expect(prompts[0]).toContain('### 你的小號（只有你自己知道）');
        expect(prompts[1]).not.toContain('### 你的小號');
        expect(r.aDetail).toBe('我: 你聽說小星最近的事了嗎\n對方: 沒有欸');
        expect(r.altA).toEqual({ openAlt: { name: '晚風', brief: '只發夜景', purpose: '想換個身份看看她', greeting: '你好呀' }, altAdd: null });
        expect(r.altB).toBeUndefined();
    });
});

describe('runRealConversation · 私下找人來回（endNote，plans/side-messages-lively.md 2.4）', () => {
    it('教 A 說完了寫 [[完]]；寫了就剝掉、回 aEnded', async () => {
        replyWith(['懶得跟你說了\n[[完]]\n[[Δ:-2]]']);
        const r = await runRealConversation({
            a: char('a', '阿澤'), b: char('b', 'Camille'), user, api, affinityA: 0, affinityB: 0,
            aReplyTo: '你女朋友找我', endNote: true,
        });
        expect(prompts[0]).toContain('[[完]]');
        expect(r.aEnded).toBe(true);
        expect(r.aDetail).not.toContain('[[完]]');
        expect(r.aDetail.split('\n').slice(-1)).toEqual(['我: 懶得跟你說了']);
    });
    it('沒寫 [[完]]：aEnded 是 false', async () => {
        replyWith(['妳到底想幹嘛\n[[Δ:0]]']);
        const r = await runRealConversation({
            a: char('a', '阿澤'), b: char('b', 'Camille'), user, api, affinityA: 0, affinityB: 0,
            aReplyTo: '你女朋友找我', endNote: true,
        });
        expect(r.aEnded).toBe(false);
    });
    it('沒開 endNote：提示詞不提 [[完]]、結果沒有 aEnded', async () => {
        replyWith(['嗯\n[[Δ:0]]']);
        const r = await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Camille'), user, api, affinityA: 0, affinityB: 0, aReplyTo: '在嗎' });
        expect(prompts[0]).not.toContain('[[完]]');
        expect('aEnded' in r).toBe(false);
    });
});

describe('runRealConversation · 兩個人各用各的 API（Liora 2026-12-13）', () => {
    it('A 用 api、B 用 apiB；沒給 apiB 就跟 A 同一組', async () => {
        const urls: string[] = [];
        vi.stubGlobal('fetch', vi.fn(async (url: string) => {
            urls.push(url);
            return new Response(JSON.stringify({ choices: [{ message: { content: '嗯\n[[Δ:0]]' } }] }), { status: 200 });
        }));
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, apiB: { ...api, baseUrl: 'https://b.test/v1' }, affinityA: 0, affinityB: 0, rounds: 1 });
        expect(urls.map(u => new URL(u).host)).toEqual(['llm.test', 'b.test']);
        urls.length = 0;
        await runRealConversation({ a: char('a', '阿澤'), b: char('b', 'Sully'), user, api, affinityA: 0, affinityB: 0, rounds: 1 });
        expect(urls.map(u => new URL(u).host)).toEqual(['llm.test', 'llm.test']);
    });
});
