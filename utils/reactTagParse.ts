/**
 * 角色按表情的標籤（plans/chat-reactions.md 第 2 批）——零依賴，瀏覽器和主動消息 worker 共用一份。
 *
 * - `[[REACT|❤️]]`：按在對方最近的那則
 * - `[[REACT|❤️|那則開頭幾個字]]`：按在更早、開頭對得上的那則
 *
 * 寫法容錯：全角豎線、冒號當分隔、`ACTION:` 前綴、中文別名（反應／按表情）。
 * worker 端把整段標籤原樣直通（classifier 的 REACT_TAG_RE），客戶端拼回正文後
 * 由 utils/chatReactions.ts 的 extractReactTags 解析、utils/chatReactionRun.ts 寫上去。
 */

/** 整段標籤（給 worker 直通、給客戶端剝掉用） */
export const REACT_TAG_RE = /\[\[\s*(?:ACTION\s*[:：]\s*)?(?:REACT(?:ION)?|反應|反应|按表情)\s*(?:[|｜:：]([^\[\]\n]*))?\]\]/giu;

export interface RawReactTag {
    /** 還沒正規化的表情那格 */
    emoji: string;
    /** 指定那則的開頭（沒寫＝最近那則） */
    quote?: string;
}

/** 剝掉所有 REACT 標籤，回傳原始欄位（表情還沒檢查） */
export function splitReactTags(text: string): { cleanedText: string; tags: RawReactTag[] } {
    const tags: RawReactTag[] = [];
    if (!text) return { cleanedText: text, tags };
    const re = new RegExp(REACT_TAG_RE.source, REACT_TAG_RE.flags);
    const cleanedText = text.replace(re, (_m, body?: string) => {
        const raw = (body || '').trim();
        const cut = raw.search(/[|｜]/);
        const emoji = (cut >= 0 ? raw.slice(0, cut) : raw).trim();
        const quote = cut >= 0 ? raw.slice(cut + 1).trim().replace(/^["“「『]|["”」』]$/g, '').trim() : '';
        tags.push(quote ? { emoji, quote } : { emoji });
        return '';
    });
    if (!tags.length) return { cleanedText: text, tags };
    // 標籤獨佔的那一行整行拿掉，句中的只留一個空白
    return {
        cleanedText: cleanedText.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\s*\n/, '').trim(),
        tags,
    };
}
