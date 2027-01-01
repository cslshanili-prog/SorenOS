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
 *
 * 怎樣算「自帶思考格式」（2027-01-01 放寬，Liora 轉網友：套了預設、自己加了一句「思考鏈及兩封信務必寫在
 * <thinking>…</thinking> 之間輸出」，信還是漏成氣泡——那份預設沒被認出來，格式行沒送）：
 * - 一條裡有一段 `<thinking>…</thinking>`：中間至少 20 個字就算；短的格式範本（「<thinking>（在此思考）</thinking>」）
 *   要前面那一小句沒有否定才算，中間空的（拿來關掉思考的 `<think>\n\n</think>`）不算；標籤可帶屬性；
 * - 開頭、結尾分在不同條目（酒館常見：一條只放 `<thinking>`、中間幾條是內容、最後一條 `</thinking>`）；
 * - 條目名字就是標籤（像「<thinking>」），內文是那一區要寫的東西；
 * - 一句話叫模型把東西寫在標籤裡（「寫在 <thinking>…</thinking> 之間」「先在 <think> 裡想完」），
 *   那一句的標籤前面沒有否定（「不要輸出 <think></think>」「禁用思考：<think></think>」不算）。
 */

import type { ThinkTagName } from './thinkTags';

export interface PresetThinkingEntry {
    id: string;
    name: string;
    /** 預設自己用的標籤名，格式行照它講 */
    tag: ThinkTagName;
}

/** 條目裡有一段像樣的 `<thinking>…</thinking>`（裡面至少 20 個字，「不要輸出 <think></think>」這種不算；標籤可帶屬性） */
const ENTRY_THINK_RE = /<(think|thinking|thought)(?:\s[^<>]*)?>([\s\S]*?)<\/\1\s*>/gi;
/** 單獨一個標籤（開頭或結尾，可帶屬性） */
const TAG_TOKEN_RE = /<\s*(\/?)\s*(think|thinking|thought)\b[^<>]*>/gi;
const MIN_INNER_CHARS = 20;
/** 叫模型寫／放／包進標籤的動詞（同一行裡要有） */
const PLACE_RE = /寫|写|放|包|輸出|输出|呈現|呈现|置於|置于|填入|記在|记在|\b(?:wrap|enclose|inside|within|between|output|write|put|place)\b/i;
/** 標籤前面那一小句有這些＝叫模型別寫，不算 */
const NEGATION_RE = /不|無需|无需|無須|无须|禁|嚴禁|严禁|別|别|勿|免|避免|\b(?:don'?t|do not|never|no|without|avoid|omit|skip)\b/i;

type PromptLike = { id: string; name?: string; enabled?: boolean; role?: string; content?: string; slot?: unknown };

const charsOf = (text: string): number => text.replace(/<[^<>]*>/g, '').replace(/\s+/g, '').length;
const tagOf = (name: string): ThinkTagName => name.toLowerCase() as ThinkTagName;
const nameOf = (prompt: PromptLike): string => (prompt.name || '').trim() || prompt.id;
const entryOf = (prompt: PromptLike, tag: ThinkTagName): PresetThinkingEntry => ({ id: prompt.id, name: nameOf(prompt), tag });

/** 標籤前面那一小句（同一行；標籤在行首就看上一行）有沒有叫模型別寫 */
const negatedBefore = (content: string, at: number): boolean => {
    const lines = content.slice(0, at).split(/\n/).map(l => l.trim());
    while (lines.length > 1 && !lines[lines.length - 1]) lines.pop();
    const clause = (lines[lines.length - 1] || '').split(/[，。；,;!！?？]/).pop() || '';
    return NEGATION_RE.test(clause);
};

/**
 * 一條裡有成對的一段：中間夠長（20 個字以上）就算；短的（「<thinking>（在此思考）</thinking>」這種格式範本、
 * 「<thinking>…</thinking>」）要前面那一小句沒有否定才算；中間空的（「<think>\n\n</think>」拿來關掉思考的）不算
 */
const pairedBlockTag = (content: string, loose: boolean): ThinkTagName | null => {
    ENTRY_THINK_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = ENTRY_THINK_RE.exec(content)) !== null) {
        const inner = charsOf(match[2]);
        if (inner >= MIN_INNER_CHARS) return tagOf(match[1]);
        if (loose && inner > 0 && !negatedBefore(content, match.index)) return tagOf(match[1]);
    }
    return null;
};

/** 條目名字就是標籤（「<thinking>」），內文夠長 */
const namedTag = (prompt: PromptLike): ThinkTagName | null => {
    TAG_TOKEN_RE.lastIndex = 0;
    const match = TAG_TOKEN_RE.exec(prompt.name || '');
    return match && match[1] !== '/' && charsOf(prompt.content || '') >= MIN_INNER_CHARS ? tagOf(match[2]) : null;
};

/** 一句話叫模型把東西寫進標籤裡（同一行要有寫／放／包之類），標籤前面那一小句沒有否定 */
const instructedTag = (content: string): ThinkTagName | null => {
    for (const line of content.split(/\n/)) {
        if (!PLACE_RE.test(line)) continue;
        TAG_TOKEN_RE.lastIndex = 0;
        const match = TAG_TOKEN_RE.exec(line);
        if (!match) continue;
        const clause = line.slice(0, match.index).split(/[，。；,;!！?？]/).pop() || '';
        if (!NEGATION_RE.test(clause)) return tagOf(match[2]);
    }
    return null;
};

/** 開頭、結尾分在不同條目：記成中間有內容的那幾條（名字接在一起，格式行照它們講；沒有就記開頭那條） */
const splitBlock = (prompts: readonly PromptLike[]): PresetThinkingEntry | null => {
    let open: { at: number; tag: ThinkTagName } | null = null;
    for (let i = 0; i < prompts.length; i++) {
        const content = prompts[i].content || '';
        TAG_TOKEN_RE.lastIndex = 0;
        let match: RegExpExecArray | null;
        while ((match = TAG_TOKEN_RE.exec(content)) !== null) {
            if (/\/\s*>$/.test(match[0])) continue;
            if (match[1] !== '/') {
                if (!open) open = { at: i, tag: tagOf(match[2]) };
                continue;
            }
            if (!open) continue;
            if (i > open.at) {
                const middle = prompts.slice(open.at, i + 1);
                const inner = [
                    (prompts[open.at].content || '').replace(/^[\s\S]*?<\s*(?:think|thinking|thought)\b[^<>]*>/i, ''),
                    ...middle.slice(1, -1).map(p => p.content || ''),
                    content.slice(0, match.index),
                ].join('\n');
                if (charsOf(inner) >= MIN_INNER_CHARS) {
                    const hosts = middle.filter(p => charsOf(p.content || '') >= MIN_INNER_CHARS);
                    if (!hosts.length) return entryOf(prompts[open.at], open.tag);
                    // 格式行寫成「預設的「A」「B」要你寫的東西」
                    return { id: hosts[0].id, name: hosts.map(nameOf).join('」「'), tag: open.tag };
                }
            }
            open = null;
        }
    }
    return null;
};

/** 預設裡第一條開著、自帶思考格式的條目；沒有＝思考照 Soren 的心象走 */
export function presetThinkingEntry(prompts: readonly PromptLike[] | null | undefined): PresetThinkingEntry | null {
    const live = (prompts || []).filter(p => p?.enabled && !p.slot && typeof p.content === 'string');
    for (const prompt of live) {
        // 放寬的幾條不看 assistant 的條目：預填的「<think>我會直接回覆。</think>」是拿來跳過思考的
        const loose = prompt.role !== 'assistant';
        const tag = pairedBlockTag(prompt.content!, loose)
            || (loose ? namedTag(prompt) || instructedTag(prompt.content!) : null);
        if (tag) return entryOf(prompt, tag);
    }
    return splitBlock(live);
}

/** 格式行的開頭；worker 照它認出「這一輪思考歸預設管」 */
export const PRESET_THINKING_MARK = '[預設的思考格式]';

/**
 * 鎖在整串最後的那一行（自訂預設蓋不掉，跟羈絆的關係底線一樣）。
 * prefilled：最後一則已經替模型寫好了開頭標籤（utils/presetPrefill.ts），改成「接著寫、記得關上」。
 */
export function presetThinkingLock(entry: PresetThinkingEntry, userName: string, opts?: { prefilled?: boolean }): string {
    const open = `<${entry.tag}>`;
    const close = `</${entry.tag}>`;
    const who = (userName || '').trim() || '對方';
    const how = opts?.prefilled
        ? `這一輪一律寫在回覆正文的最前面：開頭的 ${open} 已經替你寫好了，直接接著寫那一條要的東西，寫完用 ${close} 關上，再寫要發給${who}的訊息。`
        : `這一輪一律寫在回覆正文的最前面，用 ${open} 開頭、${close} 結尾包起來；兩個標籤都要寫出來，寫完關上標籤，再寫要發給${who}的訊息。`;
    return `${PRESET_THINKING_MARK} 預設的「${entry.name}」要你寫的東西（不管它叫思考、信、分析還是核對），`
        + how
        + `標籤外面只放要發出去的訊息——那一條要求的內容、檢查說明、標題、署名、日期，一個字都不能留在標籤外。`;
}

/** 「先替模型寫好思考開頭」那則預填的內容：預設用哪個標籤就寫哪個 */
export function thinkingPrefillText(entry: PresetThinkingEntry): string {
    return `<${entry.tag}>\n`;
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
