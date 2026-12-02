import { describe, expect, it } from 'vitest';
import { hasVoiceSubtitle, hasVoiceTag, plainTranslation, translatableText, voiceTranslationOf } from './voiceTranslation';

describe('translatableText：交給翻譯 API 的文字', () => {
    it('一般氣泡原樣', () => {
        expect(translatableText('Hey, you okay?')).toBe('Hey, you okay?');
    });

    it('語音條只送台詞：標籤拆掉、演出標記洗掉', () => {
        expect(translatableText('<語音 emotion="happy">Hey! (laughs) What are you <#0.3#>up to?</語音>'))
            .toBe('Hey! What are you up to?');
        expect(translatableText('<语音>こんにちは</语音>')).toBe('こんにちは');
    });

    it('標籤外還有字的一起送；字幕整塊不送', () => {
        expect(translatableText('Wait.\n<語音>Are you serious?</語音>')).toBe('Wait.\nAre you serious?');
        expect(translatableText('<語音>Hi</語音><字幕>嗨</字幕>')).toBe('Hi');
    });

    it('沒閉合的開標籤（歷史壞資料）也拆得掉；整條只有演出標記的拆完是空的', () => {
        expect(translatableText('<語音>Still here')).toBe('Still here');
        expect(translatableText('<語音>(sighs)</語音>')).toBe('');
    });

    it('已經是雙語的只看原文那半', () => {
        expect(translatableText('<語音>Hey</語音>\n%%BILINGUAL%%\n嘿')).toBe('Hey');
    });
});

describe('voiceTranslationOf：語音條存著的譯文', () => {
    it('譯文那半是純文字', () => {
        expect(voiceTranslationOf('<語音>Hey</語音>\n%%BILINGUAL%%\n嘿，在幹嘛？')).toBe('嘿，在幹嘛？');
    });

    it('舊資料：翻譯 API 連標籤一起翻了，拆掉只留字', () => {
        expect(voiceTranslationOf('<語音>Hey</語音>\n%%BILINGUAL%%\n<語音>嘿</語音>')).toBe('嘿');
        expect(voiceTranslationOf('<語音>Hey</語音>\n%%BILINGUAL%%\n<语音 emotion="happy">嘿</语音>')).toBe('嘿');
        expect(voiceTranslationOf('<語音>こんにちは</語音>\n%%bilingual%%\n<Voice>Hello</Voice>')).toBe('Hello');
    });

    it('不是雙語、或譯文是空的：空字串', () => {
        expect(voiceTranslationOf('<語音>Hey</語音>')).toBe('');
        expect(voiceTranslationOf('<語音>Hey</語音>\n%%BILINGUAL%%\n')).toBe('');
        expect(voiceTranslationOf(undefined)).toBe('');
    });

    it('plainTranslation 不動一般的角括號', () => {
        expect(plainTranslation('3 < 5，而且 a > b')).toBe('3 < 5，而且 a > b');
    });
});

describe('認語音條', () => {
    it('hasVoiceTag／hasVoiceSubtitle', () => {
        expect(hasVoiceTag('<語音 emotion="sad">x</語音>')).toBe(true);
        expect(hasVoiceTag('普通的話')).toBe(false);
        expect(hasVoiceSubtitle('<語音>Hi</語音><字幕>嗨</字幕>')).toBe(true);
        expect(hasVoiceSubtitle('<語音>Hi</語音><字幕> </字幕>')).toBe(false);
    });
});
