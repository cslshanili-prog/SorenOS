/**
 * 預填要在整串最後（2027-01-02，Liora 回報預設的東西還是漏進氣泡）
 *
 * 預填＝最後一則 assistant：預設的 ST assistant_prefill、心象的「先替模型寫好 <thinking> 開頭」。
 * 模型只會接著「最後一則」寫，所以預填後面不能再有東西。可是組完預設之後，好幾處還會往最後補：
 * 私聊的雙語提醒、預設的思考格式、羈絆的關係底線、這一輪要回的，見面的羈絆底線，
 * 電話的格式行，雲端即時對話的時效段與假日……以前都補在預填後面，預填就成了中間一句沒人接的話。
 *
 * 這裡只做一件事：往最後補東西時插在預填前面。認預填一律認「組的時候交出來的那個物件」，
 * 不靠 role 猜（聊天記錄本來就可能以角色的話結尾）。雲端拿到的是序列化過的，物件認不出來，
 * 改看打包時帶的旗標（fire_pack chat 段的 prefillTail）。零依賴，worker 也用。
 */

export interface PrefillRoleMessage {
    role: string;
    content?: unknown;
}

/** 最後一則是不是這個預填（同一個物件） */
export function endsWithPrefill<T>(messages: readonly T[], prefill: T | null | undefined): boolean {
    return !!prefill && messages.length > 0 && messages[messages.length - 1] === prefill;
}

/** 往最後補幾則；最後一則是預填就插在它前面 */
export function appendBeforePrefill<T>(messages: T[], extra: T[], prefill: T | null | undefined): T[] {
    if (!extra.length) return messages;
    if (!endsWithPrefill(messages, prefill)) return [...messages, ...extra];
    return [...messages.slice(0, -1), ...extra, messages[messages.length - 1]];
}

/** 先把預填拿下來，前面那串交給 fn 改，再接回最後（fn 看到的最後一則才是真的聊天） */
export function aroundPrefill<T>(messages: T[], prefill: T | null | undefined, fn: (body: T[]) => T[]): T[] {
    if (!endsWithPrefill(messages, prefill)) return fn(messages);
    return [...fn(messages.slice(0, -1)), messages[messages.length - 1]];
}

/**
 * 雲端：打包時說了最後一則是預填（prefillTail），補的東西插在它前面；
 * 旗標說有、最後一則卻不是 assistant（舊包、被改過）就照舊補在最後。
 */
export function appendBeforeFlaggedPrefill<T extends PrefillRoleMessage>(messages: T[], extra: T[], prefillTail: boolean | undefined): T[] {
    if (!extra.length) return messages;
    const last = messages[messages.length - 1];
    if (!prefillTail || !last || last.role !== 'assistant') return [...messages, ...extra];
    return [...messages.slice(0, -1), ...extra, last];
}

const THINK_OPEN_RE = /<\s*(think|thinking)\b[^>]*>/i;
const THINK_CLOSE_RE = /<\s*\/\s*(think|thinking)\s*>/i;

/**
 * 預填打開了思考標籤、沒有關上（像「<thinking>」或「<thinking>\n我先想想」）：
 * 模型是從思考的中間接著寫，回覆裡只會有結尾標籤。
 */
export function prefillOpensThink(prefill: string | null | undefined): boolean {
    const text = prefill || '';
    const open = text.search(THINK_OPEN_RE);
    if (open < 0) return false;
    const close = text.slice(open).search(THINK_CLOSE_RE);
    return close < 0;
}

/**
 * 預填打開了思考標籤時，收到的回覆先過這裡再拆思考：
 * 有的中轉會把預填照抄在回覆最前面——照抄的那段拿掉，不然模型沒思考直接回時，
 * 整段會被當成「只有開頭的思考」吞掉。絕不反過來把預填接到回覆前面（理由同上）：
 * 模型沒寫結尾標籤＝整段照樣當回覆；寫了結尾標籤＝前面那段是思考（utils/thinkTags.ts 的只有結尾）。
 */
export function dropEchoedPrefill(reply: string, prefill: string | null | undefined): string {
    if (!reply || !prefillOpensThink(prefill)) return reply;
    const head = (prefill || '').trim();
    const lead = reply.length - reply.trimStart().length;
    if (head && reply.slice(lead).startsWith(head)) return reply.slice(lead + head.length).replace(/^\s*\n/, '');
    return reply;
}

/**
 * 串流預覽用：預填打開了思考標籤時，還沒收到結尾標籤以前，收到的字都當思考看（不閃成氣泡）。
 * 只給預覽；落庫一律用 dropEchoedPrefill 的結果。
 */
export function previewWithPrefill(text: string, prefill: string | null | undefined): string {
    if (!prefillOpensThink(prefill)) return text;
    const head = (prefill || '').trim();
    const lead = text.length - text.trimStart().length;
    if (head && text.slice(lead).startsWith(head)) return text;
    return `${prefill}${text}`;
}

/** 雲端：打包時說了最後一則是預填、而且它打開了思考標籤——交出那則的內容（給 dropEchoedPrefill） */
export function flaggedThinkPrefill(
    chat: { messages?: ReadonlyArray<PrefillRoleMessage>; prefillTail?: boolean } | null | undefined,
): string | undefined {
    if (!chat?.prefillTail || !chat.messages?.length) return undefined;
    const last = chat.messages[chat.messages.length - 1];
    if (!last || last.role !== 'assistant' || typeof last.content !== 'string') return undefined;
    return prefillOpensThink(last.content) ? last.content : undefined;
}
