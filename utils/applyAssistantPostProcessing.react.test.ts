import { describe, it, expect, vi } from 'vitest';
import { applyAssistantPostProcessing, PostProcessCtx, XhsCaches } from './applyAssistantPostProcessing';
import { DB } from './db';

const makeCtx = (charId: string, overrides: Partial<PostProcessCtx> = {}): PostProcessCtx => {
    const xhsCaches: XhsCaches = {
        xsecTokenCache: new Map(),
        noteTitleCache: new Map(),
        commentUserIdCache: new Map(),
        commentAuthorNameCache: new Map(),
        commentParentIdCache: new Map(),
    };
    return {
        char: { id: charId, name: '沈硯', phoneState: { records: [] } } as any,
        userProfile: { name: 'Liora' } as any,
        emojis: [],
        contextMsgs: [],
        fullMessages: [],
        initialData: {},
        historyMsgCount: 0,
        xhsCaches,
        api: {
            baseUrl: 'http://localhost:0',
            headers: {},
            effectiveApi: { baseUrl: 'http://localhost:0', apiKey: '', model: 'test' },
        },
        hooks: { setMessages: vi.fn(), addToast: vi.fn() },
        ...overrides,
    };
};

describe('端到端：角色按你的訊息（plans/chat-reactions.md 第 2 批）', () => {
    it('[[REACT|…]] 按在你最近那則、指定的按在更早那則；標籤不會變成字', async () => {
        const charId = `c-react-${Date.now()}`;
        const first = await DB.saveMessage({ charId, role: 'user', type: 'text', content: '今天加班到好晚' });
        await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: '辛苦了' });
        const last = await DB.saveMessage({ charId, role: 'user', type: 'text', content: '我剛剛跌倒了哈哈' });

        await applyAssistantPostProcessing('[[REACT|😂]]\n笨蛋\n[[REACT|🥺|今天加班]]', makeCtx(charId));

        const msgs = await DB.getRecentMessagesByCharId(charId, 50);
        expect(msgs.find(m => m.id === last)?.metadata?.reactions?.char?.emoji).toBe('😂');
        expect(msgs.find(m => m.id === first)?.metadata?.reactions?.char?.emoji).toBe('🥺');
        const replies = msgs.filter(m => m.role === 'assistant' && m.id > last);
        expect(replies.map(m => m.content).join('\n')).toBe('笨蛋');
    });

    it('拉黑中不按', async () => {
        const charId = `c-react-block-${Date.now()}`;
        const id = await DB.saveMessage({ charId, role: 'user', type: 'text', content: '在嗎' });
        await applyAssistantPostProcessing('[[REACT|❤️]]\n在', makeCtx(charId, {
            char: { id: charId, name: '沈硯', phoneState: { records: [] }, chatBlock: { by: 'user', since: Date.now() } } as any,
        }));
        const msgs = await DB.getRecentMessagesByCharId(charId, 50);
        expect(msgs.find(m => m.id === id)?.metadata?.reactions).toBeUndefined();
    });
});
