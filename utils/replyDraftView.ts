import { stripThinkTags } from './thinkTags';
import { OBSERVE_CLOSE, OBSERVE_OPEN, stripObservation } from './dateObserve';

/**
 * 「幫我回覆」（見面 utils/dateReplyDrafts.ts、私聊 utils/replyDrafts.ts）讀角色回覆的方式：
 * 拆成正文與附欄、找出【剛才】從哪一則開始。
 *
 * 2026-12-31：網友回報草稿常在回好幾輪以前的事。原因之一是預設的狀態欄、劇情回顧只拆掉標籤、字留著，
 * 黏在最後一句台詞後面，模型最後讀到的就是回顧裡列的舊事。所以正文與附欄分開：
 * 有 <content>／<正文> 只取裡面；其他自成一行的整塊標籤（狀態欄、回顧、摺起來的 details）各成一欄、標上標籤名；
 * 同一行裡夾著的、HTML 排版用的標籤當排版，拿掉標籤留字；<style>／<script> 整塊不要。
 */

const squashBlankLines = (text: string) => text.replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();

/** 預設的回覆常把正文包在這兩種標籤裡，其餘（思考、狀態欄、回顧）放外面 */
const BODY_WRAPPER_RE = /<(content|正文)(?:\s[^<>]*)?>([\s\S]*?)(?:<\/\1>|$)/gi;
/** HTML 排版用的標籤：拿掉標籤、字留著；其他自己取名的標籤自成一欄 */
const FORMAT_TAGS = new Set([
    'a', 'abbr', 'article', 'b', 'big', 'blockquote', 'br', 'center', 'code', 'del', 'div', 'em', 'figcaption', 'figure', 'font',
    'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hr', 'i', 'img', 'ins', 'kbd', 'label', 'li', 'mark', 'nav', 'ol', 'p',
    'pre', 'q', 'rp', 'rt', 'ruby', 's', 'section', 'small', 'span', 'strike', 'strong', 'sub', 'sup', 'table', 'tbody', 'td', 'th',
    'thead', 'tr', 'u', 'ul',
]);
/**
 * 自成一行的整塊標籤（狀態欄、回顧…）；同一行裡夾著的標籤當排版。
 * 排版標籤不算（不然 <div> 包著 <status> 時整塊被 div 吃掉、裡面的欄位認不出來）。
 */
const BLOCK_RE = new RegExp(
    `(^|\\n)[ \\t]*<(?!(?:${[...FORMAT_TAGS, 'details', 'summary'].join('|')})(?=[\\s>/]))([A-Za-z_\\u4e00-\\u9fff][\\w\\u4e00-\\u9fff:-]*)(?:\\s[^<>]*)?>([\\s\\S]*?)<\\/\\2>[ \\t]*(?=\\n|$)`,
    'gi',
);
const stripMarkup = (text: string) => squashBlankLines(text
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<\/?[A-Za-z_\u4e00-\u9fff][^<>]*>/g, ''));

/** 角色回覆裡的正文與附欄（狀態欄、回顧、備註…，各自標上標籤名） */
export interface DateReplyView {
    body: string;
    extras: { label: string; text: string }[];
}

const pullBlocks = (text: string): { rest: string; blocks: { label: string; text: string }[] } => {
    const blocks: { label: string; text: string }[] = [];
    // 摺起來的 details 自成一欄：標題當欄名（同一行裡夾著的也算，摺起來的本來就是旁支）
    const unfolded = text.replace(/<details(?:\s[^<>]*)?>([\s\S]*?)<\/details>/gi, (_w, inner: string) => {
        const summary = inner.match(/<summary(?:\s[^<>]*)?>([\s\S]*?)<\/summary>/i);
        const label = summary ? stripMarkup(summary[1]).replace(/\s+/g, ' ').slice(0, 20) : '';
        blocks.push({ label: label || 'details', text: stripMarkup(summary ? inner.replace(summary[0], '') : inner) });
        return '\n';
    });
    const rest = unfolded.replace(BLOCK_RE, (_whole, lead: string, tag: string, inner: string) => {
        blocks.push({ label: tag, text: stripMarkup(inner) });
        return `${lead}\n`;
    });
    return { rest, blocks: blocks.filter(b => b.text) };
};

/** 角色回覆拆成正文與附欄（給草稿看的，不是給畫面的） */
export const dateReplyView = (raw: string): DateReplyView => {
    let text = stripThinkTags(String(raw ?? ''));
    // 觀測卡：成對的整塊拿掉（欄位認不認得都一樣），再交給 stripObservation 收沒包好的
    text = text.split(OBSERVE_OPEN).map((part, i) => (i === 0 ? part : part.includes(OBSERVE_CLOSE) ? part.slice(part.indexOf(OBSERVE_CLOSE) + OBSERVE_CLOSE.length) : part)).join('');
    text = stripObservation(text, { lenient: true });
    text = text
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<(style|script)\b[^<>]*>[\s\S]*?<\/\1>/gi, '')
        .replace(/<譯文>[\s\S]*?<\/譯文>/g, '')
        .replace(/\[\[[^\]]*\]\]/g, '')
        // 台詞前的語氣標籤（[softly]、[whispers]…，DATE_VOICE_GUIDE）
        .replace(/\[[A-Za-z][A-Za-z '\-]{0,30}\]\s*/g, '')
        // 好幾個人的見面：台詞前的說話的人（[@阿澈]）
        .replace(/\[@[^\[\]\n@]{1,24}\]\s*/g, '');

    // 有 <content>／<正文>：正文就是包在裡面的，外面的照標籤分欄
    const wrapped: string[] = [];
    const outside = text.replace(BODY_WRAPPER_RE, (_w, _tag: string, inner: string) => { wrapped.push(inner); return '\n'; });
    if (wrapped.length) {
        const { rest, blocks } = pullBlocks(outside);
        const left = stripMarkup(rest);
        return {
            body: stripMarkup(wrapped.join('\n')),
            extras: left ? [...blocks, { label: '正文外', text: left }] : blocks,
        };
    }
    const { rest, blocks } = pullBlocks(text);
    const body = stripMarkup(rest);
    // 正文幾乎都包在自己取名的標籤裡（<narrative>…）：最長那欄當正文
    if (body.length < 40 && blocks.length) {
        const longest = blocks.reduce((a, b) => (b.text.length > a.text.length ? b : a));
        // 那欄要夠長、比外面的字長得多才算（短短一句心聲、一行狀態不算正文）
        if (longest.text.length >= 20 && longest.text.length > body.length * 2) {
            return { body: [body, longest.text].filter(Boolean).join('\n'), extras: blocks.filter(b => b !== longest) };
        }
    }
    return { body, extras: blocks };
};

/** 角色回覆裡看得到的字（正文接著各欄） */
export const visibleDateText = (raw: string): string => {
    const view = dateReplyView(raw);
    return squashBlankLines([view.body, ...view.extras.map(e => e.text)].filter(Boolean).join('\n'));
};

/**
 * 【剛才】從哪一則開始：角色最後寫的那則（連著好幾則都算）往前那一串你寫的；後面你又寫的也算。
 * 沒有角色寫的就沒有【剛才】，全部當經過。照片、圖片算哪一邊由呼叫的地方決定（見面的拍照算你這邊）。
 */
export function latestStartIndex(roles: ('user' | 'char')[]): number {
    let a = roles.lastIndexOf('char');
    if (a === -1) return roles.length;
    while (a > 0 && roles[a - 1] === 'char') a--;
    while (a > 0 && roles[a - 1] === 'user') a--;
    return a;
}
