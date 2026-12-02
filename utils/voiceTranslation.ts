/**
 * 語音條 × 聊天語言的翻譯（plans/chat-language.md「語音條的譯文」）。
 *
 * 語音條存的是 `<語音>台詞</語音>`，氣泡清洗（stripJunk）會把整塊語音標籤拿掉，
 * 所以譯文不能照一般氣泡那樣讀。規矩只在這裡定一次：
 *  - 送去翻的是台詞（標籤拆掉、演出標記洗掉），不是帶標籤的原始內容
 *  - 存的格式照舊 `<語音>台詞</語音>\n%%BILINGUAL%%\n譯文`，譯文那半是純文字、不帶語音標籤
 *  - 讀譯文一律用 `voiceTranslationOf`（舊資料的譯文那半可能被翻譯 API 連標籤一起翻了，這裡拆掉）
 */
import { cleanVoiceMarkupForDisplay } from './minimaxTts';
import { stripFishCuesForDisplay } from './fishAudioTts';
import { splitBilingual } from './chatLanguage';

const VOICE_OPEN = /<[语語語]音[^>]*>/;
const VOICE_BLOCK = /<[语語語]音[^>]*>([\s\S]*?)<\/\s*[语語語]音\s*>/g;
const SUBTITLE_BLOCK = /<字幕>[\s\S]*?<\/字幕>/g;
/** 翻譯 API 可能把標籤名一起翻掉（`<Voice>`、`<音声>`…），讀譯文時一併拆 */
const TRANSLATED_TAG = /<\s*\/?\s*(?:[语語語]音|音声|음성|字幕|(?:voice|voix|subtitles?)(?![a-z]))[^>]*>/gi;

const tidy = (s: string): string =>
    stripFishCuesForDisplay(cleanVoiceMarkupForDisplay(s)).replace(/\n{2,}/g, '\n').trim();

/** 這則內容是不是角色的語音條（帶 `<語音>` 標籤） */
export const hasVoiceTag = (content: string | undefined | null): boolean => VOICE_OPEN.test(content || '');

/** 語音條自己帶了 `<字幕>`（另外指定語音語種時模型成對寫的對照）：已經有對照，不用再翻 */
export const hasVoiceSubtitle = (content: string | undefined | null): boolean =>
    /<字幕>[\s\S]*?\S[\s\S]*?<\/字幕>/.test(content || '');

/**
 * 交給翻譯 API 的文字。一般氣泡原樣；語音條拆掉標籤只留台詞（連同標籤外的字），
 * 演出標記（`(laughs)`、`<#0.3#>`、`[excited]`）洗掉——那些是寫給語音合成的，翻了只會壞。
 */
export const translatableText = (content: string): string => {
    const original = splitBilingual(content)?.original ?? content;
    if (!hasVoiceTag(original)) return original.trim();
    return tidy(original
        .replace(SUBTITLE_BLOCK, '')
        .replace(VOICE_BLOCK, (_m, inner: string) => `\n${inner}\n`)
        .replace(/<[语語語]音[^>]*>/g, '\n')   // 沒閉合的開標籤（歷史壞資料）
        .replace(/<\/\s*[语語語]音\s*>/g, '\n'));
};

/** 譯文那半整理成純文字：語音／字幕標籤（含被翻掉名字的）拆掉，演出標記洗掉。 */
export const plainTranslation = (translated: string): string => tidy(translated.replace(TRANSLATED_TAG, '\n'));

/** 這則語音條存著的譯文（人讀的純文字）；不是雙語、或譯文是空的回空字串。 */
export const voiceTranslationOf = (content: string | undefined | null): string => {
    const parts = splitBilingual(content || '');
    return parts ? plainTranslation(parts.translated) : '';
};
