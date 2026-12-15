/**
 * 預設自帶的思考格式（2026-12-16，Liora 實測「情书·线上」預設）。零依賴：worker 也用。
 *
 * 很多 ST 預設把思考引導寫成一條用 `<thinking>`／`<think>` 包起來的條目（例如「每輪在本區域
 * 呈現兩封信」）。在酒館裡思考模型會把它寫進自己的思考區、被收起來；在 Soren 這邊撞上兩件事：
 * - 「心象」開著時，我們會送「思考階段要寫成角色腦內嘟囔」的規則，把思考區搶走，預設要的東西
 *   只好寫進正式回覆；
 * - 預設通常只說「本區域」，沒叫模型把標籤寫出來，回覆裡沒有標籤就剝不掉，一行一則變成氣泡。
 *
 * 所以：預設裡有開著的這種條目＝思考歸預設管。
 * - 不送心象的「腦內嘟囔」規則和使用者追加的獨白要求（chatRequestPayload 第 6 段）；
 * - 整串最後鎖一行格式（`presetThinkingLock`）：那一條要的內容寫在標籤裡、放在回覆最前面，
 *   標籤外面只放要發出去的訊息——心象開不開都送，不然關著心象的人照樣漏；
 * - 心象卡片只顯示標籤裡的內容（`utils/thinkTags.ts` 的 `pickThinkingChain`），沒寫標籤才退回原生思考。
 * worker 不另外收旗標：那一行就在送去的 messages 裡，`messagesCarryPresetThinking` 認它。
 */

import type { ThinkTagName } from './thinkTags';

export interface PresetThinkingEntry {
    id: string;
    name: string;
    /** 預設自己用的標籤名，格式行照它講 */
    tag: ThinkTagName;
}

/** 條目裡有一段像樣的 `<thinking>…</thinking>`（裡面至少 20 個字，「不要輸出 <think></think>」這種不算） */
const ENTRY_THINK_RE = /<(think|thinking|thought)>([\s\S]*?)<\/\1>/gi;
const MIN_INNER_CHARS = 20;

type PromptLike = { id: string; name?: string; enabled?: boolean; content?: string; slot?: unknown };

/** 預設裡第一條開著、自帶思考格式的條目；沒有＝思考照 Soren 的心象走 */
export function presetThinkingEntry(prompts: readonly PromptLike[] | null | undefined): PresetThinkingEntry | null {
    for (const prompt of prompts || []) {
        if (!prompt?.enabled || prompt.slot || typeof prompt.content !== 'string') continue;
        ENTRY_THINK_RE.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = ENTRY_THINK_RE.exec(prompt.content)) !== null) {
            if (match[2].replace(/\s+/g, '').length >= MIN_INNER_CHARS) {
                return { id: prompt.id, name: (prompt.name || '').trim() || prompt.id, tag: match[1].toLowerCase() as ThinkTagName };
            }
        }
    }
    return null;
}

/** 格式行的開頭；worker 照它認出「這一輪思考歸預設管」 */
export const PRESET_THINKING_MARK = '[預設的思考格式]';

/** 鎖在整串最後的那一行（自訂預設蓋不掉，跟羈絆的關係底線一樣） */
export function presetThinkingLock(entry: PresetThinkingEntry, userName: string): string {
    const open = `<${entry.tag}>`;
    const close = `</${entry.tag}>`;
    const who = (userName || '').trim() || '對方';
    return `${PRESET_THINKING_MARK} 預設的「${entry.name}」要你寫的東西（不管它叫思考、信、分析還是核對），`
        + `這一輪一律寫在回覆正文的最前面，用 ${open} 開頭、${close} 結尾包起來；兩個標籤都要寫出來，寫完關上標籤，再寫要發給${who}的訊息。`
        + `標籤外面只放要發出去的訊息——那一條要求的內容、檢查說明、標題、署名、日期，一個字都不能留在標籤外。`;
}

/** 送去的 messages 裡有沒有那一行（worker 用；本機直接有旗標） */
export function messagesCarryPresetThinking(messages: ReadonlyArray<{ content?: unknown }> | null | undefined): boolean {
    for (const message of messages || []) {
        const content = message?.content;
        if (typeof content === 'string') {
            if (content.includes(PRESET_THINKING_MARK)) return true;
        } else if (Array.isArray(content)) {
            for (const part of content) {
                const text = (part as { text?: unknown })?.text;
                if (typeof text === 'string' && text.includes(PRESET_THINKING_MARK)) return true;
            }
        }
    }
    return false;
}
