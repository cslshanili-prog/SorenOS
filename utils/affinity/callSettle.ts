/**
 * 電話的好感度結算（plans/affinity.md 第 2 批）：一通電話掛斷時照整通的逐字稿算一次，不逐輪算。
 * - 電話本來就不跑情緒評估，所以一律走 runAffinityOnlyEval（用角色的情緒 API，跟私聊同一個口徑）。
 * - 事件記下這通電話的全部訊息 id；刪掉這筆通話記錄（訊息全沒了）就照 rollbackAffinityForMessages 撤回。
 * - 沒開、沒建檔的線不算（沒建檔會發建檔請求，跟私聊一樣）。
 */
import type { CharacterProfile, Message } from '../../types';
import { DB } from '../db';
import { lineArgOf } from '../chatLine';
import { runAffinityOnlyEval } from './evalRun';
import { affinityOn } from './registry';

/** 一通電話最多帶幾則進評估（太長的通話留最後這些） */
export const CALL_TRANSCRIPT_LIMIT = 160;

const TAG_RE = /<\/?[^<>\n]{1,40}>/g;

/** 這通電話的逐字稿（照 id 排）和訊息 id；你一句都沒說就當沒通話 */
export function callTranscriptOf(messages: Message[], sessionId: string): { history: Array<{ role: 'user' | 'assistant'; content: string }>; ids: number[] } {
    const mine = messages
        .filter(m => m.metadata?.source === 'call' && m.metadata?.callSessionId === sessionId && (m.role === 'user' || m.role === 'assistant'))
        .sort((a, b) => a.id - b.id);
    if (!mine.some(m => m.role === 'user')) return { history: [], ids: [] };
    return {
        history: mine
            .map(m => ({ role: m.role as 'user' | 'assistant', content: String(m.content ?? '').replace(TAG_RE, '').trim() }))
            .filter(m => m.content),
        ids: mine.map(m => m.id),
    };
}

/**
 * 掛斷時叫：char 是那條線的視圖（CallApp 的 selectedChar），systemPrompt 是這通電話最後一輪的系統提示詞
 * （沒有就由呼叫端給核心上下文）。失敗只記日誌。
 */
export async function settleCallAffinity(input: {
    char: CharacterProfile;
    otherName: string;
    sessionId: string;
    systemPrompt: string;
    api: { baseUrl: string; apiKey: string; model: string };
}): Promise<boolean> {
    if (!affinityOn(input.char) || !input.api.baseUrl) return false;
    try {
        const all = await DB.getMessagesByCharId(lineArgOf(input.char), true);
        const { history, ids } = callTranscriptOf(all, input.sessionId);
        if (!ids.length) return false;
        return await runAffinityOnlyEval(input.char, input.otherName, input.systemPrompt, history, input.api, {
            scene: 'call',
            appName: '通話',
            messageIds: ids,
            historyLimit: CALL_TRANSCRIPT_LIMIT,
            historyTitle: '這通電話的逐字稿（剛掛斷，整通算一次）',
        });
    } catch (e: any) {
        console.warn('💞 [Affinity] call settle failed (non-fatal):', e?.message);
        return false;
    }
}
