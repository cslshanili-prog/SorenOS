/**
 * 好感度跟評估接上（plans/affinity.md 第 4 節）。
 *
 * - 開了情緒評估：評估提示詞多一段 `affinityEvalSectionFor`（本機、雲端同一份模板），
 *   結果在 applyEmotionEvalRaw 落地時順手 `landAffinityFromEval`。
 * - 沒開情緒評估：主請求發出時另外跑一次 `runAffinityOnlyEval`（同一段要求、只輸出 affinity）。
 * - 還沒建檔的線：這兩處都只發建檔請求（components/affinity/buildRun.ts 去估），這一輪不算。
 *
 * 每筆事件記下這一輪的訊息 id（最後一串 TA 的回覆＋前面你說的那幾則），刪訊息、重新生成時照它撤回。
 */
import type { AffinityRecord, CharacterProfile, Message } from '../../types';
import { DB } from '../db';
import { parseBondId } from '../bond/model';
import { lineArgOf, lineFor, lineView } from '../chatLine';
import { LINE_VIEW_PERSONA } from '../userPersona';
import { safeFetchJson } from '../safeApi';
import { extractAssistantText } from '../emotionApply';
import { buildAffinityEvalSection, buildAffinityOnlyPrompt, type EvalSectionInput } from './prompt';
import { affinityById, affinityForChar, affinityOn, type AffinityTarget } from './registry';
import { resolveAttachment } from './attachment';
import { landAffinity, personaTarget, requestAffinityBuild, type LandOptions } from './store';

/** 一輪評估往回看多久的訊息（評估跑得慢，回覆可能剛落庫） */
const EXCHANGE_WINDOW_MS = 15 * 60_000;

/** 雲端回來的評估帶的是 bondId：換成那條線的角色卡視圖（好感度只看 id、主線卡鍵和角色層設定） */
export function affinityCharFor(char: CharacterProfile, bondId?: string): CharacterProfile {
    const parsed = bondId ? parseBondId(bondId) : null;
    if (!parsed || parsed.kind !== 'persona') return char;
    const line = lineFor(char, parsed.personaKey);
    if (line.personaKey) return lineView(char, line);
    // 主線：手上是別條線的視圖就把線標拿掉
    if (!(LINE_VIEW_PERSONA in char)) return char;
    const copy = { ...char } as CharacterProfile & { [LINE_VIEW_PERSONA]?: string };
    delete copy[LINE_VIEW_PERSONA];
    return copy;
}

function sectionInput(record: AffinityRecord, char: Pick<CharacterProfile, 'name' | 'affinity'>, otherName: string): EvalSectionInput | null {
    if (!record.state) return null;
    const stageFact = [...(record.stageLog || [])].reverse().find(m => m.stage === record.state!.stage)?.fact;
    // 會想多（依戀類型第 2 批）：開了才教 misread，沒開評估段一字不差
    const misread = resolveAttachment(char.affinity).misread;
    return { state: record.state, charName: char.name, otherName, ...(stageFact ? { stageFact } : {}), recent: record.recent || [], ...(misread ? { misread } : {}) };
}

/** 是不是要算這條線（開著、建檔好了）；沒建檔就發建檔請求。target 沒給＝char 這個線視圖對你 */
export function builtRecord(char: CharacterProfile, target?: AffinityTarget): AffinityRecord | null {
    if (!affinityOn(char)) return null;
    const record = target ? affinityById(target.id) : affinityForChar(char);
    if (record?.start && record.state) return record;
    if (!record?.building) requestAffinityBuild(char, target || personaTarget(char));
    return null;
}

/** 評估段要的那份輸入（沒開、沒建檔回 null；沒建檔會發建檔請求）。target 沒給＝char 這個線視圖對你 */
export function affinitySectionInput(char: CharacterProfile, otherName: string, target?: AffinityTarget): EvalSectionInput | null {
    const record = builtRecord(char, target);
    return record ? sectionInput(record, char, otherName) : null;
}

/** 情緒評估要加的那段（沒開、沒建檔回空字串，提示詞一字不差） */
export function affinityEvalSectionFor(char: CharacterProfile, otherName: string): string {
    const record = builtRecord(char);
    const input = record && sectionInput(record, char, otherName);
    return input ? buildAffinityEvalSection(input) : '';
}

/** 這一輪是哪幾則訊息：最後一串 TA 的回覆＋前面你那幾則（都在 15 分鐘內） */
export function exchangeIdsOf(messages: Message[], now = Date.now()): number[] {
    const sorted = [...messages].filter(m => now - (m.timestamp || 0) <= EXCHANGE_WINDOW_MS).sort((a, b) => a.id - b.id);
    const ids: number[] = [];
    let i = sorted.length - 1;
    while (i >= 0 && sorted[i].role === 'assistant') ids.push(sorted[i--].id);
    while (i >= 0 && sorted[i].role === 'user') ids.push(sorted[i--].id);
    return ids.sort((a, b) => a - b);
}

async function exchangeIds(char: CharacterProfile): Promise<number[]> {
    try {
        const { messages } = await DB.getRecentMessagesWithCount(lineArgOf(char), 12);
        return exchangeIdsOf(messages);
    } catch {
        return [];
    }
}

/** 評估原文落下來（情緒評估的共用落點 applyEmotionEvalRaw、單獨評估都走這裡）。失敗只記日誌 */
export async function landAffinityFromEval(
    rawText: string,
    char: CharacterProfile,
    /** messageIds：呼叫端知道這一輪是哪幾則（見面、電話）就直接給；沒給照私聊那套往回找 */
    opts: {
        bondId?: string; scene?: LandOptions['scene']; messageIds?: number[];
        /** 落在哪一筆（群聊、劇情照線視圖就好；角色之間給 pairTarget，messageIds 一定要給） */
        target?: AffinityTarget;
        onLanded?: LandOptions['onLanded'];
    } = {},
): Promise<boolean> {
    try {
        const view = opts.target ? char : affinityCharFor(char, opts.bondId);
        if (!affinityOn(view)) return false;
        const record = opts.target ? affinityById(opts.target.id) : affinityForChar(view);
        const messageIds = !record?.state ? [] : opts.messageIds ? [...opts.messageIds] : await exchangeIds(view);
        return await landAffinity(view, rawText, {
            scene: opts.scene || 'chat', messageIds,
            ...(opts.target ? { target: opts.target } : {}),
            ...(opts.onLanded ? { onLanded: opts.onLanded } : {}),
        });
    } catch (e: any) {
        console.warn('💞 [Affinity] land failed (non-fatal):', e?.message);
        return false;
    }
}

const historyText = (apiMessages: Array<{ role: string; content: any }>, charName: string, otherName: string, limit = 24) => apiMessages
    .slice(-limit)
    .map(m => {
        const text = typeof m.content === 'string' ? m.content
            : Array.isArray(m.content) ? m.content.map((p: any) => (p?.type === 'text' ? p.text : '[圖片]')).join(' ') : '';
        return `${m.role === 'assistant' ? charName : otherName}：${text.slice(0, 800)}`;
    })
    .join('\n');

/**
 * 沒開情緒評估的角色：主請求發出時單獨跑一次。用哪組 API 跟情緒評估同一套（呼叫端傳進來）。
 */
export async function runAffinityOnlyEval(
    char: CharacterProfile,
    otherName: string,
    systemPrompt: string,
    apiMessages: Array<{ role: string; content: any }>,
    api: { baseUrl: string; apiKey: string; model: string },
    opts: {
        scene?: LandOptions['scene']; appName?: string; messageIds?: number[];
        /** 往回帶幾則（預設 24；電話整通逐字稿會給大一點） */
        historyLimit?: number;
        /** 對話那段的標題（預設「最近的對話」） */
        historyTitle?: string;
        /** 已經排好的對話（群聊、劇情、角色之間：說話的人不只兩個，呼叫端自己標名字）；給了就不看 apiMessages */
        historyText?: string;
        /** 這個場合要特別說的（例如群聊：別人之間的事不算在你頭上） */
        sceneNote?: string;
        target?: AffinityTarget;
        onLanded?: LandOptions['onLanded'];
    } = {},
): Promise<boolean> {
    const raw = await askAffinityOnly(char, otherName, systemPrompt, apiMessages, api, opts);
    if (!raw) return false;
    return landAffinityFromEval(raw, char, {
        scene: opts.scene, messageIds: opts.messageIds,
        ...(opts.target ? { target: opts.target } : {}),
        ...(opts.onLanded ? { onLanded: opts.onLanded } : {}),
    });
}

/**
 * 只問、不落地（他們的故事是先整理、收下才寫，所以拆開）。沒開、沒建檔、沒 API 回 null。
 */
export async function askAffinityOnly(
    char: CharacterProfile,
    otherName: string,
    systemPrompt: string,
    apiMessages: Array<{ role: string; content: any }>,
    api: { baseUrl: string; apiKey: string; model: string },
    opts: Parameters<typeof runAffinityOnlyEval>[5] = {},
): Promise<string | null> {
    const record = builtRecord(char, opts?.target);
    const input = record && sectionInput(record, char, otherName);
    if (!input || !api.baseUrl) return null;
    try {
        const prompt = buildAffinityOnlyPrompt({
            ...input, context: systemPrompt,
            history: opts?.historyText ?? historyText(apiMessages, char.name, otherName, opts?.historyLimit),
            ...(opts?.historyTitle ? { historyTitle: opts.historyTitle } : {}),
            ...(opts?.sceneNote ? { sceneNote: opts.sceneNote } : {}),
        });
        const data = await safeFetchJson(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey || 'sk-none'}` },
            body: JSON.stringify({ model: api.model, messages: [{ role: 'user', content: prompt }], temperature: 0.6, max_tokens: 3000, stream: false }),
        }, 2, 0, { appName: opts?.appName || '消息', charId: char.id, charName: char.name, purpose: '好感度評估' });
        return extractAssistantText(data?.choices?.[0]?.message) || null;
    } catch (e: any) {
        console.warn('💞 [Affinity] standalone eval failed:', e?.message);
        return null;
    }
}
