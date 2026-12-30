// 角色私聊的聊天語言（plans/chat-language.md 第 10 節）：說話照各自的語言、譯文存 metadata、原文不動
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const rows = new Map<number, any>();
vi.mock('./db', () => ({
    DB: {
        updateMessageMetadata: async (id: number, fn: (prev: any) => any) => {
            const m = rows.get(id);
            if (m) m.metadata = fn(m.metadata);
        },
        getRecentMessagesByCharId: async (id: string) => [...rows.values()].filter(m => m.charId === id),
    },
}));
const translateTexts = vi.fn();
vi.mock('./translateApi', () => ({ translateTexts: (...a: unknown[]) => translateTexts(...a) }));

import {
    canTranslatePairLine, pairContentSig, pairCopyText, pairDisplaySegments, pairNeedsTranslation, pairSpeechParts,
    pairTranslateTarget, pairTranslationOf, translateFreshPairLines, translatePairMessages,
} from './pairTranslate';
import { pairActionsNote, PAIR_ONLINE_ACTIONS_NOTE } from './pairSettings';
import { speakingLanguageBlock } from './chatLanguage';

const P = 'pair~a~b';
const msg = (id: number, speaker: string, content: string, meta: Record<string, unknown> = {}) =>
    ({ id, charId: P, role: 'assistant', type: 'text', content, timestamp: 1000 + id, metadata: { pairSpeakerId: speaker, ...meta } });
const english = { speak: '英文', translateTo: '繁體中文' };
const japanese = { speak: '日文', translateTo: '英文' };
const a = { id: 'a', name: 'Alex', chatLanguage: english };
const b = { id: 'b', name: '小白' };
const apiConfig = { baseUrl: 'https://llm.test', apiKey: 'k', model: 'm' } as any;

beforeEach(() => {
    rows.clear();
    translateTexts.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('說話語言那段', () => {
    it('沒設聊天語言：空字串（提示詞一字不差）；設了說話語言才有', () => {
        expect(speakingLanguageBlock(undefined)).toBe('');
        expect(speakingLanguageBlock({ translateTo: '繁體中文' })).toBe('');
        const block = speakingLanguageBlock(english);
        expect(block.startsWith('\n\n[語言設定]')).toBe(true);
        expect(block).toContain('你說話用英文');
    });

    it('動作描寫：設了聊天語言就照你讀得懂的語言寫，沒設的跟以前一字不差', () => {
        expect(pairActionsNote({})).toBe(PAIR_ONLINE_ACTIONS_NOTE);
        expect(pairActionsNote({ chatLanguage: english })).toContain('括號裡的動作一律用繁體中文寫');
        expect(pairActionsNote({ chatLanguage: japanese })).toContain('括號裡的動作一律用英文寫');
    });
});

describe('譯文照台詞段存、原文改了就不算', () => {
    it('動作段不算台詞，簽名跟著原文變', () => {
        expect(pairSpeechParts('（揉了揉眼睛）Morning')).toEqual(['Morning']);
        expect(pairContentSig('Hi')).not.toBe(pairContentSig('Hi!'));
    });

    it('對得上才讀得到；原文改過就當沒有', () => {
        const m = msg(1, 'a', '（笑了笑）See you', { pairTranslation: { to: '繁體中文', sig: pairContentSig('（笑了笑）See you'), speech: ['明天見'] } });
        expect(pairTranslationOf(m)?.speech).toEqual(['明天見']);
        expect(pairDisplaySegments(m)).toEqual([{ kind: 'action', text: '（笑了笑）' }, { kind: 'speech', text: 'See you', translated: '明天見' }]);
        expect(pairTranslationOf({ ...m, content: 'See you later' })).toBeNull();
    });

    it('複製照畫面上看到的', () => {
        const content = '（笑了笑）See you';
        const m = msg(1, 'a', content, { pairTranslation: { to: '繁體中文', sig: pairContentSig(content), speech: ['明天見'] } });
        expect(pairCopyText(m, 'original')).toBe(content);
        expect(pairCopyText(m, 'translated')).toBe('（笑了笑）\n明天見');
        expect(pairCopyText(m, 'both')).toBe('（笑了笑）\nSee you\n明天見');
    });

    it('誰要翻：只有設了翻譯成、而且說的不是那個語言', () => {
        expect(pairTranslateTarget(b as { chatLanguage?: undefined })).toBeNull();
        expect(pairTranslateTarget({ chatLanguage: { speak: '繁體中文', translateTo: '繁體中文' } })).toBeNull();
        expect(pairTranslateTarget(a)).toBe('繁體中文');
        expect(pairNeedsTranslation(msg(1, 'a', '（嘆氣）') as any)).toBe(false);
        expect(canTranslatePairLine(msg(1, 'b', '好') as any, [a, b])).toBe(false);
        expect(canTranslatePairLine(msg(2, 'a', 'Hi') as any, [a, b])).toBe(true);
    });
});

describe('翻一批', () => {
    it('同一個語言併成一次請求，動作不送、你代說的不翻、譯文寫進 metadata', async () => {
        const c = { id: 'c', name: 'Kenji', chatLanguage: { speak: '日文', translateTo: '繁體中文' } };
        const list = [
            msg(1, 'a', '（笑了笑）Morning'),
            msg(2, 'c', 'おはよう'),
            msg(3, 'a', 'I made coffee', { impersonated: true }),
            msg(4, 'a', '（伸懶腰）'),
            msg(5, 'b', '早'),
        ];
        list.forEach(m => rows.set(m.id, m));
        translateTexts.mockResolvedValueOnce(['早安', '早']);
        const r = await translatePairMessages({ pairId: P, messages: list as any, speakers: [a, b, c], apiConfig });
        expect(r).toEqual({ done: 2, failed: 0 });
        expect(translateTexts).toHaveBeenCalledTimes(1);
        expect(translateTexts.mock.calls[0][0]).toEqual(['Morning', 'おはよう']);
        expect(translateTexts.mock.calls[0][1]).toBe('繁體中文');
        expect(rows.get(1).content).toBe('（笑了笑）Morning');
        expect(pairTranslationOf(rows.get(1))?.speech).toEqual(['早安']);
        expect(pairTranslationOf(rows.get(2))?.speech).toEqual(['早']);
        expect(rows.get(3).metadata.pairTranslation).toBeUndefined();
        expect(rows.get(5).metadata.pairTranslation).toBeUndefined();
    });

    it('翻不成標 translationFailed；再翻成了就拿掉', async () => {
        const m = msg(1, 'a', 'Hello');
        rows.set(1, m);
        translateTexts.mockRejectedValueOnce(new Error('DeepL 翻譯失敗：HTTP 403'));
        expect(await translatePairMessages({ pairId: P, messages: [m] as any, speakers: [a, b], apiConfig })).toEqual({ done: 0, failed: 1 });
        expect(rows.get(1).metadata.translationFailed).toContain('403');
        translateTexts.mockResolvedValueOnce(['你好']);
        await translatePairMessages({ pairId: P, messages: [rows.get(1)] as any, speakers: [a, b], apiConfig });
        expect(rows.get(1).metadata.translationFailed).toBeUndefined();
        expect(pairTranslationOf(rows.get(1))?.speech).toEqual(['你好']);
    });

    it('點了「翻譯」：你代說的也翻', async () => {
        const m = msg(3, 'a', 'I made coffee', { impersonated: true });
        rows.set(3, m);
        translateTexts.mockResolvedValueOnce(['我泡了咖啡']);
        await translatePairMessages({ pairId: P, messages: [m] as any, speakers: [a, b], apiConfig, withImpersonated: true });
        expect(pairTranslationOf(rows.get(3))?.speech).toEqual(['我泡了咖啡']);
    });

    it('剛存的那幾則：誰都沒設翻譯就不碰資料庫、不叫 API', async () => {
        await translateFreshPairLines({ pairId: P, ids: [1], speakers: [b, { id: 'x' }], apiConfig });
        await translateFreshPairLines({ pairId: P, ids: [1], speakers: [a, b], apiConfig: undefined });
        expect(translateTexts).not.toHaveBeenCalled();
        rows.set(7, msg(7, 'a', 'Bye'));
        rows.set(8, msg(8, 'a', 'Old line'));
        translateTexts.mockResolvedValueOnce(['掰']);
        await translateFreshPairLines({ pairId: P, ids: [7], speakers: [a, b], apiConfig });
        expect(translateTexts.mock.calls[0][0]).toEqual(['Bye']);
        expect(rows.get(8).metadata.pairTranslation).toBeUndefined();
    });
});
