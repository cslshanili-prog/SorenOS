/**
 * 動作描寫和氣泡分組（2026-12-03，Liora：一輪開頭是動作描寫時，角色頭像就不見了）。
 *
 * 整則只有動作的訊息畫成置中的旁白、不帶頭像（MessageItem 的動作分支），
 * 可是分組（誰是這一組的第一則／最後一則）原本把它也算進去：
 * - 「每輪一次、頭像在氣泡上方」的版面，頭像掛在組首 → 組首是動作就沒了；
 * - 預設的頭像掛在組末 → 組末是動作也沒了。
 * 所以分組時跳過動作這幾則，找前後真正會畫成氣泡的那一則；動作自己照原本的前後算（只影響它的間距）。
 */
import type { Message } from '../types';
import { actionDisplayText } from './chatAction';
import { VALID_INTERJECTION_TAGS } from './minimaxTts';

/** 這則會畫成動作旁白（跟 MessageItem 的判斷同一套：角色的文字訊息、整則一段括號、不是語氣標籤） */
export function isActionBubble(m: Pick<Message, 'role' | 'type' | 'content' | 'metadata'> | null | undefined): boolean {
    if (!m || m.role === 'user' || m.type !== 'text' || (m.metadata as any)?.sarModuleSurface) return false;
    const text = actionDisplayText(m.content);
    if (!text) return false;
    return !VALID_INTERJECTION_TAGS.has(text.slice(1, -1).trim().toLowerCase());
}

/**
 * 分組時拿來比的前一則／後一則：一般訊息跳過中間的動作旁白；動作旁白自己照實際的鄰居。
 * step = -1 往前找、+1 往後找；找不到回 null。
 */
export function groupingNeighbor<T extends Pick<Message, 'role' | 'type' | 'content' | 'metadata'>>(list: T[], i: number, step: -1 | 1): T | null {
    const near = list[i + step] ?? null;
    if (isActionBubble(list[i])) return near;
    for (let j = i + step; j >= 0 && j < list.length; j += step) {
        if (!isActionBubble(list[j])) return list[j];
    }
    return null;
}
