/**
 * 線上聊天的動作描寫（2026-12-02，Liora：動作擠在氣泡裡、開翻譯還跟著翻，很突兀）。
 *
 * 定案：
 * - 動作單獨一行、整行用全形括號包起來（「（揉了揉眼睛）」），跟說出口的話分開；
 * - 動作一律用你的慣用語言寫：聊天語言設了「翻譯成」就是那個語言，沒設就是繁體中文；不翻譯、不包雙語標籤；
 * - 畫面上整則只有動作的訊息不畫氣泡，置中、斜體、淡色（像旁白），台詞照舊是氣泡；
 *   舊訊息或模型沒照做、動作黏在台詞前面的，畫的時候也把開頭那段拆出來。
 * 私聊（聊天設定「線上模式動作描寫」）、角色私聊（這段私聊的設定「動作描寫」）都用這一份。
 */
import type { ChatLanguageConfig } from '../types';
import { normalizeLanguage, splitBilingual } from './chatLanguage';

/** 一段全形或半形括號包起來的動作（中間不能再有括號） */
const ACTION_ONLY = /^\s*[（(]([^（）()\n]{1,200})[）)]\s*$/;
/** 開頭黏著一段動作、後面還有話（只認全形括號：半形的「(1) …」多半是條列） */
const LEADING_ACTION = /^\s*（([^（）()\n]{2,200})）\s*([\s\S]*\S[\s\S]*)$/;
/** 條列記號（（1）、（一）、（a））不是動作 */
const LIST_MARK = /^\s*[\d０-９一二三四五六七八九十a-zA-Z]{1,3}\s*$/;

/** 整則就是一段動作（不含雙語格式） */
export const isActionOnly = (text: string | undefined | null): boolean =>
    typeof text === 'string' && ACTION_ONLY.test(text) && !text.includes('%%BILINGUAL%%');

/**
 * 這則訊息要畫成動作的話，回傳要顯示的動作文字（括號照留）；不是就回 null。
 * 雙語訊息（模型還是包了翻譯標籤）原文是動作時，顯示你讀得懂的那一半（譯文）。
 */
export const actionDisplayText = (content: string | undefined | null): string | null => {
    if (typeof content !== 'string') return null;
    const bi = splitBilingual(content);
    if (bi) {
        if (!isActionOnly(bi.original)) return null;
        return (isActionOnly(bi.translated) ? bi.translated : bi.original).trim();
    }
    return isActionOnly(content) ? content.trim() : null;
};

/** 台詞前面黏著一段動作：拆成動作＋台詞（雙語訊息不拆，免得原文譯文對不上） */
export const splitLeadingAction = (content: string | undefined | null): { action: string; rest: string } | null => {
    if (typeof content !== 'string' || content.includes('%%BILINGUAL%%')) return null;
    const m = content.match(LEADING_ACTION);
    if (!m || LIST_MARK.test(m[1])) return null;
    return { action: `（${m[1].trim()}）`, rest: m[2].trim() };
};

/**
 * 存訊息前把「動作黏在台詞前面」的那一行拆成兩則（動作一則、台詞一則），
 * 本機私聊後處理和 worker 的分段（utils/sanitize.ts）各自照這個規則拆，氣泡數才對得上。
 */
export const splitActionChunks = (chunks: string[]): string[] => {
    const out: string[] = [];
    for (const chunk of chunks) {
        const split = splitLeadingAction(chunk);
        if (split) out.push(split.action, split.rest);
        else out.push(chunk);
    }
    return out;
};

/** 動作用哪個語言寫：你在聊天語言裡設的「翻譯成」，沒設就是繁體中文 */
export const actionLanguage = (cfg: ChatLanguageConfig | undefined): string =>
    normalizeLanguage(cfg?.translateTo) || '繁體中文';

/**
 * 給模型的動作描寫寫法（私聊、角色私聊共用）。
 * @param lang 動作用的語言（actionLanguage）；角色私聊沒有聊天語言設定，傳 undefined 就不指定
 */
export const buildActionNote = (lang?: string): string =>
    '可以偶爾帶一點你此刻的神態或小動作：**單獨寫一行，整行用全形括號包起來**，像「（揉了揉眼睛）」，說出口的話另起一行寫，不要跟動作擠在同一行。'
    + '一次回覆最多一兩處、一句話以內，寫的是你這邊螢幕前的樣子；不要寫成小說旁白、不要描寫對方、不要寫你們面對面的互動。'
    + (lang ? `括號裡的動作一律用${lang}寫（就算你說話用別的語言也一樣），不要翻譯、不要包任何雙語或翻譯標籤。` : '');

/**
 * 一則多行的訊息（角色私聊一輪常是好幾行一則）拆成動作／台詞段：
 * 整行動作是一段動作，動作黏在台詞前面的拆兩段，連著的台詞行併成一段。
 */
export const actionSegments = (content: string | undefined | null): Array<{ kind: 'action' | 'speech'; text: string }> => {
    if (typeof content !== 'string' || content.includes('%%BILINGUAL%%')) {
        return typeof content === 'string' && content.trim() ? [{ kind: 'speech', text: content }] : [];
    }
    const out: Array<{ kind: 'action' | 'speech'; text: string }> = [];
    const pushSpeech = (text: string) => {
        const last = out[out.length - 1];
        if (last && last.kind === 'speech') last.text += `\n${text}`;
        else out.push({ kind: 'speech', text });
    };
    for (const raw of content.split('\n')) {
        const line = raw.trim();
        if (!line) continue;
        if (isActionOnly(line)) { out.push({ kind: 'action', text: line }); continue; }
        const split = splitLeadingAction(line);
        if (split) { out.push({ kind: 'action', text: split.action }); pushSpeech(split.rest); continue; }
        pushSpeech(line);
    }
    return out;
};
