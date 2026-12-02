import { afterEach, describe, expect, it, vi } from 'vitest';
import { DB } from './db';
import { translateCloudReply, translateMessagesInPlace, postTranslateRecentReplies } from './chatTranslateRun';
import type { APIConfig } from '../types';

const api = { baseUrl: 'https://llm.example/v1', apiKey: 'sk-test-0123456789abcdef', model: 'm' } as APIConfig;
const reply = (arr: string[]) => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(arr) } }] }), { status: 200, headers: { 'Content-Type': 'application/json' } });

afterEach(() => { vi.unstubAllGlobals(); });

const seed = async (charId: string) => {
    await DB.saveMessage({ charId, role: 'user', type: 'text', content: 'hi' } as any);
    const a = await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: 'Hey, you okay?', metadata: { activeMsg2: { messageId: 'push-1' } } } as any);
    const b = await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: 'Already\n%%BILINGUAL%%\n已經', metadata: { activeMsg2: { messageId: 'push-1' } } } as any);
    const c = await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: 'Other push', metadata: { activeMsg2: { messageId: 'push-2' } } } as any);
    return { a, b, c };
};
const contentOf = async (charId: string, id: number) => (await DB.getRecentMessagesByCharId(charId, 20)).find(m => m.id === id);

describe('chatTranslateRun', () => {
    it('雲端回覆：只翻這一條 push 的 TA 的氣泡，已是雙語的不重翻', async () => {
        const { a, b, c } = await seed('cl1');
        const fetchMock = vi.fn(async () => reply(['嘿，你還好嗎？']));
        vi.stubGlobal('fetch', fetchMock);
        const n = await translateCloudReply('cl1', 'push-1', { speak: 'English', translateTo: '繁體中文' }, api);
        expect(n).toBe(1);
        expect((await contentOf('cl1', a))?.content).toBe('Hey, you okay?\n%%BILINGUAL%%\n嘿，你還好嗎？');
        expect((await contentOf('cl1', b))?.content).toBe('Already\n%%BILINGUAL%%\n已經');
        expect((await contentOf('cl1', c))?.content).toBe('Other push');
    });

    it('雲端回覆：選「順便翻」的角色也要補（雲端一律不帶標籤）；沒設翻譯就不動', async () => {
        await seed('cl2');
        const fetchMock = vi.fn(async () => reply(['嘿']));
        vi.stubGlobal('fetch', fetchMock);
        expect(await translateCloudReply('cl2', 'push-1', { speak: 'English', translateTo: '繁體中文', translator: 'chat' }, api)).toBe(1);
        expect(await translateCloudReply('cl2', 'push-2', { speak: 'English' }, api)).toBe(0);
    });

    it('本地回覆：只有先寫再翻才翻', async () => {
        await seed('cl3');
        vi.stubGlobal('fetch', vi.fn(async () => reply(['a', 'b'])));
        expect(await postTranslateRecentReplies('cl3', 0, { speak: 'English', translateTo: '繁體中文' }, api)).toBe(0);
        expect(await postTranslateRecentReplies('cl3', 0, { speak: 'English', translateTo: '繁體中文', translator: 'api' }, api)).toBe(2);
    });

    it('翻不成：標 translationFailed，再翻成功後拿掉', async () => {
        const { a } = await seed('cl4');
        vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":{"message":"boom"}}', { status: 400 })));
        const target = (await contentOf('cl4', a))!;
        expect(await translateMessagesInPlace([target], '繁體中文', api)).toBe(0);
        expect((await contentOf('cl4', a))?.metadata?.translationFailed).toBeTruthy();
        vi.stubGlobal('fetch', vi.fn(async () => reply(['嘿'])));
        expect(await translateMessagesInPlace([(await contentOf('cl4', a))!], '繁體中文', api)).toBe(1);
        const after = await contentOf('cl4', a);
        expect(after?.content).toContain('%%BILINGUAL%%');
        expect(after?.metadata?.translationFailed).toBeUndefined();
    });
});

describe('語音條', () => {
    const sentTexts = (fetchMock: any): string[] => JSON.parse(JSON.parse(fetchMock.mock.calls[0][1].body).messages.at(-1).content);
    const seedVoice = async (charId: string) => {
        await DB.saveMessage({ charId, role: 'user', type: 'text', content: 'hi' } as any);
        const text = await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: 'One sec.' } as any);
        const voice = await DB.saveMessage({ charId, role: 'assistant', type: 'text', content: '<語音 emotion="happy">Hey! (laughs) What are you up to?</語音>' } as any);
        return { text, voice };
    };

    it('先寫再翻：送去翻的是台詞（不帶標籤、不帶演出標記），存回去標籤還在、譯文是純文字', async () => {
        const { text, voice } = await seedVoice('vt1');
        const fetchMock = vi.fn(async () => reply(['等一下。', '嘿！你在幹嘛？']));
        vi.stubGlobal('fetch', fetchMock);
        expect(await postTranslateRecentReplies('vt1', 0, { speak: 'English', translateTo: '繁體中文', translator: 'api' }, api)).toBe(2);
        expect(sentTexts(fetchMock)).toEqual(['One sec.', 'Hey! What are you up to?']);
        expect((await contentOf('vt1', text))?.content).toBe('One sec.\n%%BILINGUAL%%\n等一下。');
        expect((await contentOf('vt1', voice))?.content)
            .toBe('<語音 emotion="happy">Hey! (laughs) What are you up to?</語音>\n%%BILINGUAL%%\n嘿！你在幹嘛？');
    });

    it('聊天模型順便翻：只補沒帶到譯文的語音條，一般氣泡不碰', async () => {
        const { text, voice } = await seedVoice('vt2');
        const fetchMock = vi.fn(async () => reply(['嘿！你在幹嘛？']));
        vi.stubGlobal('fetch', fetchMock);
        expect(await postTranslateRecentReplies('vt2', 0, { speak: 'English', translateTo: '繁體中文' }, api)).toBe(1);
        expect(sentTexts(fetchMock)).toEqual(['Hey! What are you up to?']);
        expect((await contentOf('vt2', text))?.content).toBe('One sec.');
        expect((await contentOf('vt2', voice))?.content).toContain('%%BILINGUAL%%\n嘿！你在幹嘛？');
    });

    it('自己帶字幕的語音條不再翻；整條只有演出標記的也不翻', async () => {
        await DB.saveMessage({ charId: 'vt3', role: 'assistant', type: 'text', content: '<語音>Hi there</語音>\n<字幕>嗨</字幕>' } as any);
        await DB.saveMessage({ charId: 'vt3', role: 'assistant', type: 'text', content: '<語音>(sighs)</語音>' } as any);
        const fetchMock = vi.fn(async () => reply(['x']));
        vi.stubGlobal('fetch', fetchMock);
        expect(await postTranslateRecentReplies('vt3', 0, { speak: 'English', translateTo: '繁體中文', translator: 'api' }, api)).toBe(0);
        expect(fetchMock).not.toHaveBeenCalled();
    });
});

describe('雲端收件接線', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    it('收件後處理落庫之後才補譯文，用這條 push 的 messageId 認氣泡', () => {
        const src = fs.readFileSync(path.resolve(__dirname, 'activeMsgRuntime.ts'), 'utf8');
        const post = src.indexOf('await applyAssistantPostProcessing(message.body');
        const tr = src.indexOf('translateCloudReply(lineArgOf(char), message.messageId');
        expect(post).toBeGreaterThan(0);
        expect(tr).toBeGreaterThan(post);
    });
    it('即時對話送出去的提示詞不帶雙語標籤', () => {
        const src = fs.readFileSync(path.resolve(__dirname, '../hooks/useChatAI.ts'), 'utf8');
        expect(src).toContain('chatLanguage: instantChatRoute ? chatLanguageForCloud(chatLanguage) : chatLanguage');
    });
});
