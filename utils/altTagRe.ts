/**
 * 小號那幾種標籤的正則（plans/new-friends.md）：零依賴，worker 也用（雲端的角色私訊回一句只剝不收）。
 * 解析與收下在 utils/altFriend.ts 的 extractAltTags。
 */

/** [[ACTION:OPEN_ALT|網名|簡介|理由|招呼]]；簡介、理由、招呼可省 */
export const OPEN_ALT_TAG_RE = /\[\[\s*ACTION\s*[:：]\s*(?:OPEN_ALT|NEW_ALT|開小號|开小号)\s*((?:[|｜][^\]\n]*)?)\]\]/gi;
/** [[ACTION:ALT_REVEAL|小號名]]（小號自己寫可以不帶名字） */
export const ALT_REVEAL_TAG_RE = /\[\[\s*ACTION\s*[:：]\s*(?:ALT_REVEAL|REVEAL_ALT|承認小號|承认小号|說出小號|说出小号)\s*((?:[|｜][^\]\n]*)?)\]\]/gi;
/** [[ACTION:ALT_ADD|小號名|招呼]] */
export const ALT_ADD_TAG_RE = /\[\[\s*ACTION\s*[:：]\s*(?:ALT_ADD|ALT_FRIEND|小號加好友|小号加好友)\s*((?:[|｜][^\]\n]*)?)\]\]/gi;

/** 三種一律剝掉、什麼都不收（沒教的地方寫了也不出現在正文裡）；沒有標籤時原樣回傳 */
export function stripAltTags(text: string): string {
    let matched = false;
    const drop = () => { matched = true; return ''; };
    const out = text.replace(OPEN_ALT_TAG_RE, drop).replace(ALT_ADD_TAG_RE, drop).replace(ALT_REVEAL_TAG_RE, drop);
    return matched ? out.replace(/[ \t]+\n/g, '\n').trim() : text;
}
