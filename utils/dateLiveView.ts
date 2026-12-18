/**
 * 見面回覆生成中的畫面（plans/date-performance.md 第 6 節）：寫到一半的原文，照寫完的樣子顯示。
 *
 * 寫完的那則是這樣變成畫面的：拿掉思考標籤 → 「存檔」正則 → 剝掉時間跳轉／加入的標記 → 存成 content；
 * 顯示時再跑「只改顯示」正則、切成文字段和裝飾卡片。生成中的這一份照同一條路走，只多一步：
 * **把還沒寫完的標籤補上結尾**。預設的正則多半是 `<gossip>…</gossip>` 這種成對的寫法，
 * 結尾沒寫到時根本對不上，畫面會把原始標籤和一大段原文露出來；補上之後寫到哪、卡片就長到哪。
 *
 * 同一則回覆的 `{{random}}`、`{{roll}}` 用同一個種子（metadata.dateDisplaySeed），
 * 生成中重畫幾次、寫完換成正式那則，結果都一樣，裝飾卡片不會換內容。
 */

import type { MacroEnv } from './meetingPreset/macros';
import { applyRegexScripts, REGEX_PLACEMENT } from './meetingPreset/regex';
import type { MeetingRegexScript } from './meetingPreset/types';
import { stripThinkTags } from './thinkTags';
import { stripTimeJumpTags } from './timeJump';
import { stripJoinTags } from './companionToStory';
import { extractCastTags } from './storyCast';

/** 沒有結尾的標籤（`<br>`、`<img>`…），寫了也不用補 */
const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', '!doctype']);
/** 裡面的字不當標籤看的 */
const RAW_TEXT_TAGS = new Set(['script', 'style', 'textarea', 'title']);

const TAG_NAME = '[A-Za-z_\\u4e00-\\u9fff][\\w\\-:.\\u4e00-\\u9fff]*';
/** 一個記號：```、<!--、標籤 */
const TOKEN_RE = new RegExp(`\`\`\`|<!--|<(/?)(${TAG_NAME}|!doctype)(?=[\\s/>])[^<>]*>`, 'gi');
/** 結尾一個還沒寫完的標籤：`<abc`、`</ab`、`<`、`<!-`、`<!doctype htm`、`<div class="x` */
const PARTIAL_TAG_TAIL_RE = new RegExp(`<(?:!-?|![A-Za-z]+(?:\\s[^<>]*)?|/?(?:${TAG_NAME}(?:\\s[^<>]*)?)?)$`);
/** 結尾一個還沒寫完的標記：`[[時間|+3`、`[sig`（只看最後一行） */
const PARTIAL_BRACKET_TAIL_RE = /\[\[?[^\]\n]*$/;
/** 行首還沒寫完的 ```（`` ` ``、` `` `） */
const PARTIAL_FENCE_TAIL_RE = /(^|\n)`{1,2}$/;

type Open = { kind: 'tag'; name: string; raw: string } | { kind: 'fence' };

/**
 * 寫到一半的文字補成「寫完了」的樣子：
 * - 最後一個沒寫完的標籤、標記、``` 先拿掉
 * - 沒關的 `<!--` 補 `-->`；`<style>`、`<script>` 裡的字不當標籤看
 * - 沒關的標籤照開的順序倒著補結尾；結尾對不上的（`</a>` 時最上面是 `<b>`）一路關到對上的那個
 * - 沒關的 ``` 補一個
 */
export function closeOpenTags(input: string): string {
    let text = String(input ?? '');
    if (!text) return text;
    // 結尾殘缺的記號先拿掉（可能連著好幾層，例如 `…<di` 拿掉之後還有 `` ` ``）
    for (let i = 0; i < 4; i++) {
        const before = text;
        text = text.replace(PARTIAL_TAG_TAIL_RE, '').replace(PARTIAL_BRACKET_TAIL_RE, '').replace(PARTIAL_FENCE_TAIL_RE, '$1');
        if (text === before) break;
    }
    const stack: Open[] = [];
    let commentOpen = false;
    TOKEN_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = TOKEN_RE.exec(text)) !== null) {
        const token = m[0];
        if (token === '<!--') {
            const close = text.indexOf('-->', m.index + 4);
            if (close === -1) { commentOpen = true; break; }
            TOKEN_RE.lastIndex = close + 3;
            continue;
        }
        if (token === '```') {
            const at = stack.map(o => o.kind).lastIndexOf('fence');
            if (at >= 0) stack.length = at;
            else stack.push({ kind: 'fence' });
            continue;
        }
        const isClose = m[1] === '/';
        const rawName = m[2] || '';
        const name = rawName.toLowerCase();
        if (!name || VOID_TAGS.has(name)) continue;
        if (isClose) {
            const at = stack.map(o => (o.kind === 'tag' ? o.name : '')).lastIndexOf(name);
            if (at >= 0) stack.length = at;
            continue;
        }
        if (/\/\s*>$/.test(token)) continue;
        stack.push({ kind: 'tag', name, raw: rawName });
        if (RAW_TEXT_TAGS.has(name)) {
            // <style>、<script> 裡的字照原樣，到它的結尾為止
            const closeRe = new RegExp(`</${name}\\s*>`, 'gi');
            closeRe.lastIndex = TOKEN_RE.lastIndex;
            const close = closeRe.exec(text);
            if (!close) break;
            stack.pop();
            TOKEN_RE.lastIndex = close.index + close[0].length;
        }
    }
    let tail = commentOpen ? '-->' : '';
    for (let i = stack.length - 1; i >= 0; i--) {
        const open = stack[i];
        tail += open.kind === 'fence' ? '\n```' : `</${open.raw}>`;
    }
    return text + tail;
}

export interface LiveReplyOptions {
    /** 這場用的預設的正則（內建規則沒有） */
    regexScripts?: MeetingRegexScript[] | null;
    /** 跟寫完那則同一份環境（帶 randomSeed） */
    env?: MacroEnv;
    /** 這一輪要模型包一層 SAR 外殼：寫到一半看不出哪段給誰看，正文先不給看 */
    hide?: boolean;
}

/**
 * 寫到一半的原文 → 生成中要顯示的「content」：跟寫完存檔那條路同一套（拿掉思考 → 補結尾 → 存檔正則 → 剝標記），
 * 之後交給畫面照一般那則跑「只改顯示」正則。
 */
export function liveReplySource(raw: string, options: LiveReplyOptions = {}): string {
    if (options.hide) return '';
    const visible = stripThinkTags(String(raw ?? ''));
    if (!visible.trim()) return '';
    const closed = closeOpenTags(visible.trimStart());
    const stored = options.regexScripts?.length
        ? applyRegexScripts(closed, options.regexScripts, { placement: REGEX_PLACEMENT.aiOutput, stage: 'store', env: options.env })
        : closed;
    // 好幾個人的見面的 [[離席|…]]／[[入場|…]] 也不顯示（寫完存檔時會剝掉）
    return extractCastTags(stripJoinTags(stripTimeJumpTags(stored))).cleanedText.trim();
}
