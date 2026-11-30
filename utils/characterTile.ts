/**
 * 神經鏈接的角色卡面（2026-11-30）：圖片鋪滿的直式卡，名字壓在圖上。純邏輯。
 * 畫面在 components/character/CharacterTile.tsx。
 */
import type { CharacterProfile } from '../types';
import { DEFAULT_PHOTO_FRAME, normalizePhotoFrame, type PhotoFrame } from './bond/photoFrame';

/** 看起來是一張圖（網址、data URL、blob 令牌、本機路徑）；emoji 或空字串不是 */
export const looksLikeImage = (v: string | undefined | null): v is string =>
    !!v && (/^(data:image|blob:|https?:|\/|blobref:)/i.test(v.trim()) || /^[\w./-]+\.(png|jpe?g|gif|webp|avif|svg)(\?.*)?$/i.test(v.trim()));

/** 卡面用哪張圖、怎麼取景：卡面圖 > 頭像；都不是圖就是 null（畫漸層＋名字） */
export function tileImage(char: Pick<CharacterProfile, 'cardImage' | 'cardImageFrame' | 'avatar' | 'avatarCardFrame'>): { url: string; frame: PhotoFrame; source: 'card' | 'avatar' } | null {
    if (looksLikeImage(char.cardImage)) return { url: char.cardImage!, frame: normalizePhotoFrame(char.cardImageFrame ?? DEFAULT_PHOTO_FRAME), source: 'card' };
    if (looksLikeImage(char.avatar)) return { url: char.avatar!, frame: normalizePhotoFrame(char.avatarCardFrame ?? DEFAULT_PHOTO_FRAME), source: 'avatar' };
    return null;
}

const isWide = (ch: string) => /[⺀-鿿가-힯豈-﫿＀-￯぀-ヿ]/.test(ch);
/** 一個字大約佔幾個「字寬」：中日韓全形 1，其他（拉丁字母、數字）約 0.6 */
const unitsOf = (text: string) => [...text].reduce((n, ch) => n + (isWide(ch) ? 1 : ch === ' ' ? 0.3 : 0.6), 0);

/**
 * 名字的字級（卡片寬度的百分比，配 CSS container 的 cqw）：短名字大、長的縮，最多兩行。
 * 英文照單字換行、不從字中間切開，所以最長那個單字要放得下一行；
 * 中文沒空格，超過 6 個字就分兩行。
 */
export function nameFontCqw(name: string, opts: { max?: number; min?: number; width?: number } = {}): number {
    const max = opts.max ?? 19;
    const min = opts.min ?? 9;
    const width = opts.width ?? 86;
    const trimmed = name.trim() || '？';
    const words = trimmed.split(/\s+/).filter(Boolean);
    let unitsPerLine: number;
    if (words.length > 1) {
        // 照單字排兩行：最長那個字，或兩行裡比較長的那一行
        const longestWord = Math.max(...words.map(unitsOf));
        const total = unitsOf(trimmed);
        unitsPerLine = Math.max(longestWord, total / 2);
    } else {
        const u = unitsOf(trimmed);
        const allWide = [...trimmed].every(isWide);
        unitsPerLine = allWide && [...trimmed].length > 6 ? Math.ceil([...trimmed].length / 2) : u;
    }
    const size = width / Math.max(1, unitsPerLine);
    return Math.round(Math.max(min, Math.min(max, size)) * 10) / 10;
}

/** 沒有圖時的漸層底色：照名字挑一組，同一個人每次一樣 */
const FALLBACKS: Array<[string, string]> = [
    ['#6d5dfc', '#b9a8ff'], ['#3b4a6b', '#8fa3c7'], ['#7a3b5d', '#d89bb8'], ['#2f5d50', '#8cc7b0'],
    ['#5a4632', '#c9a97c'], ['#3d3d5c', '#a3a3d1'], ['#6b2f3a', '#e0a3ad'], ['#284b63', '#8ec1de'],
];
export function fallbackGradient(name: string): string {
    let h = 0;
    for (const ch of name) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
    const [a, b] = FALLBACKS[h % FALLBACKS.length];
    return `linear-gradient(160deg, ${b} 0%, ${a} 100%)`;
}
