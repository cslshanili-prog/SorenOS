/**
 * 回覆正文裡的思考標籤（`<think>`／`<thinking>`／`<thought>`）怎麼拆。零依賴：worker 也用。
 *
 * 以前各處各寫兩條正則：成對的整塊剝掉、只有開頭沒有結尾的剝到最後。漏了一種——
 * **只有結尾、沒有開頭**：模型或中轉站把開頭那個標籤吃掉了（也有模型自己就不寫開頭），
 * 正文長這樣：`To Lily … 爱来自情书\n2026年12月4日 21:36</thinking>Just got back.`。
 * 舊的剝法認不得，整段思考就變成一則一則的聊天氣泡（2026-12-16 Liora 實測）。
 *
 * 規則（照標籤出現的順序掃一遍）：
 * - 開頭 … 結尾：中間是思考。結尾標籤認這三種名字的任何一個，`<thinking>…</think>` 這種寫錯的也算一塊
 * - 只有開頭沒有結尾：開頭之後到最後都是思考（回覆被截斷、或模型忘了關）
 * - 結尾前面沒有對應的開頭：**它前面的全部**都是思考（跟 utils/reasoningLeak.ts 的 LONE_CLOSE_RE 同一個口徑）
 */

export type ThinkTagName = 'think' | 'thinking' | 'thought';

const TAG_TOKEN_RE = /<\s*(\/?)\s*(think|thinking|thought)\s*>/gi;

export interface ThinkSplit {
    /** 剝掉思考之後的正文（不 trim，跟舊的 replace 一樣只拿掉標籤和裡面的字） */
    visible: string;
    /** 思考的內容，照出現順序；每塊 trim 過、空的不收 */
    blocks: string[];
}

export function splitThinkTags(text: string): ThinkSplit {
    const source = String(text ?? '');
    if (!source.includes('<')) return { visible: source, blocks: [] };
    const blocks: string[] = [];
    let visible = '';
    let segStart = 0;
    let blockStart = -1;
    const push = (s: string) => {
        const t = s.trim();
        if (t) blocks.push(t);
    };
    TAG_TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TAG_TOKEN_RE.exec(source)) !== null) {
        const isClose = match[1] === '/';
        const start = match.index;
        const end = start + match[0].length;
        if (blockStart >= 0) {
            // 在思考裡：遇到結尾就收；又遇到開頭（套娃）不管
            if (isClose) {
                push(source.slice(blockStart, end - match[0].length));
                blockStart = -1;
                segStart = end;
            }
            continue;
        }
        if (!isClose) {
            visible += source.slice(segStart, start);
            blockStart = end;
            continue;
        }
        // 落單的結尾：前面的全部（包括已經當成正文的）都是思考，放在最前面（它在原文裡最早）
        const before = (visible + source.slice(segStart, start)).trim();
        if (before) blocks.unshift(before);
        visible = '';
        segStart = end;
    }
    if (blockStart >= 0) push(source.slice(blockStart));
    else visible += source.slice(segStart);
    return { visible, blocks };
}

/** 只要剝掉思考之後的正文 */
export const stripThinkTags = (text: string): string => splitThinkTags(text).visible;

/** 只要正文裡的思考（給心象卡片） */
export const thinkBlocksOf = (text: string): string[] => splitThinkTags(text).blocks;

/**
 * 心象卡片顯示什麼。
 * - 平常：原生思考（reasoning_content）＋正文裡的思考塊，接在一起（跟以前一樣）
 * - 預設自帶思考格式時（utils/presetThinking.ts）：那段是預設要的東西（像兩封信），
 *   原生思考就只是模型沒被「心象」染過的推理腔——有正文的思考塊就只放它，沒有才退回原生思考
 */
export function pickThinkingChain(input: {
    native?: string | null;
    rawText: string;
    presetOwned?: boolean;
}): string {
    const native = typeof input.native === 'string' ? input.native.trim() : '';
    const blocks = thinkBlocksOf(input.rawText || '');
    if (input.presetOwned && blocks.length) return blocks.join('\n\n');
    return [native, ...blocks].filter(Boolean).join('\n\n').trim();
}
