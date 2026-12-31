import type { APIConfig, CharacterProfile, Message, UserProfile } from '../types';
import { lineArgOf } from './chatLine';
import { DB } from './db';
import { resolveCharacterChatApi } from './characterApi';
import { safeResponseJson, extractContent, extractJson } from './safeApi';
import { normalizeMessageContent } from './messageFormat';
import { stripLeakedReasoning } from './reasoningLeak';
import { characterVoice } from './momentsVoice';
import { personaExtraSetting } from './personaSetting';

import { withApiCallMeta } from './apiCallLog';
import { isMeetingRow } from './meetingCastMeta';
import { prepareMeetingHistory } from './meetingHistoryView';
import { dateReplyView, latestStartIndex } from './replyDraftView';
/**
 * 「AI 幫我回覆」（聊天設定 · Scenario）：「+」面板按一下，替用戶想三個回覆草稿，掛在輸入欄上方；
 * 點一個就落進輸入框，用戶自己改完再發。草稿不存、不進聊天記錄，角色看不到。
 *
 * - 輸入框裡已經打了半句：當成「我想說的方向」，三個草稿都圍著它寫。
 * - 「草稿帶動作旁白」開著：句首可以帶一個全形括號的動作，格式跟角色那邊的「線上模式動作描寫」一樣。
 * - API 優先用副 API（記憶宮殿那組 lightLLM），沒設才用這個角色平常聊天的那組。
 * - 角色這邊只帶精簡人設（沒填就從完整人設挑講個性的句子），省 token，也夠抓對氣氛。
 * - 接住剛才（2026-12-31，網友回報草稿常在回好幾輪以前的事）：最後一來一回單獨放【剛才】、要求的第一條就是接住它；
 *   歷史照這條線最近的訊息讀（宮殿整理過的也讀，不然剛整理完草稿只看得到後面一小段）；
 *   夾在中間的見面訊息先過 prepareMeetingHistory（那場預設「只改送出」的正則、完結的收成總結），角色那則只取正文。
 */

export const REPLY_DRAFT_COUNT = 3;
export const REPLY_DRAFT_MAX = 150;
const HISTORY_LIMIT = 24;
const LINE_MAX = 160;
/** 【剛才】那幾則給長一點 */
const LATEST_LINE_MAX = 400;

type Api = { baseUrl: string; apiKey: string; model: string };

/** 副 API 有設就用它，不然用這個角色平常聊天的那組。 */
export function resolveReplyDraftApi(lightLLM: Partial<Api> | undefined, char: CharacterProfile, apiConfig: APIConfig): Api {
    if (lightLLM?.baseUrl?.trim() && lightLLM.model?.trim()) {
        return { baseUrl: lightLLM.baseUrl, apiKey: lightLLM.apiKey || '', model: lightLLM.model };
    }
    return resolveCharacterChatApi(char, apiConfig);
}

type DraftUser = Pick<UserProfile, 'name' | 'bio' | 'customSetting' | 'otherDetails'>;
type DraftChar = Pick<CharacterProfile, 'name' | 'description' | 'systemPrompt' | 'briefPersona'
    | 'chatNickname' | 'userNickname' | 'userViewRelationship' | 'charViewRelationship'>;

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

const visible = (m: Message) => !m.metadata?.hidden && !m.metadata?.proactiveHint;

/** 一則寫成一行要的字：見面裡角色寫的只取正文（狀態欄、回顧不要），標一聲是見面 */
const rowText = (m: Message, charName: string, userName: string): { who: string; text: string } => {
    const base = m.role === 'user' ? userName : m.role === 'assistant' ? charName : '系統';
    const meeting = isMeetingRow(m);
    const who = meeting ? `${base}（見面）` : base;
    const raw = normalizeMessageContent(m, charName, userName);
    const text = meeting && m.role === 'assistant' && m.type === 'text' ? dateReplyView(raw).body : raw;
    return { who, text: squash(text) };
};

/** 最近的對話分兩段：更早的（只當背景）＋【剛才】（你最後那幾句和角色接著回的） */
export interface DraftHistory {
    earlier: string[];
    latest: string[];
}

export function draftHistoryLines(messages: Message[], charName: string, userName: string): DraftHistory {
    const rows = messages.filter(visible).slice(-HISTORY_LIMIT)
        .map(m => ({ m, ...rowText(m, charName, userName) }))
        .filter(r => r.text);
    const start = latestStartIndex(rows.map(r => (r.m.role === 'user' ? 'user' : 'char')));
    const out: DraftHistory = { earlier: [], latest: [] };
    rows.forEach((r, i) => {
        const latest = i >= start;
        (latest ? out.latest : out.earlier).push(`${r.who}: ${clip(r.text, latest ? LATEST_LINE_MAX : LINE_MAX)}`);
    });
    return out;
}

export function buildReplyDraftPrompt(params: {
    char: DraftChar;
    user: DraftUser;
    /** 更早的對話（有【剛才】時）；沒給 latest 就是整段 */
    history: string[];
    /** 【剛才】：你最後那幾句和角色接著回的（draftHistoryLines 的 latest） */
    latest?: string[];
    partial?: string;
    withActions: boolean;
}): string {
    const { char, user, history, withActions } = params;
    const latest = params.latest?.length ? params.latest : undefined;
    const partial = params.partial?.trim();
    const me = user.name || '我';
    const userPersona = squash([user.bio, personaExtraSetting(user)].filter(Boolean).join(' '));
    const relation = [
        char.userViewRelationship?.trim() && `${me} 認為兩人的關係：${char.userViewRelationship.trim()}`,
        char.charViewRelationship?.trim() && `${char.name} 認為兩人的關係：${char.charViewRelationship.trim()}`,
        char.chatNickname?.trim() && `${me} 叫 TA「${char.chatNickname.trim()}」`,
        char.userNickname?.trim() && `TA 叫 ${me}「${char.userNickname.trim()}」`,
    ].filter(Boolean).join('；');
    const voice = characterVoice(char);

    return [
        `你在幫「${me}」想下一句要傳給「${char.name}」的訊息。這是一段手機聊天，你寫的是 ${me} 要傳出去的話。`,
        voice && `【${char.name} 是怎樣的人】\n${voice}`,
        userPersona && `【${me}】\n${clip(userPersona, 400)}`,
        relation && `【關係】\n${relation}`,
        ...(latest
            ? [
                history.length ? `【更早的對話（舊到新，只當背景）】\n${history.join('\n')}` : '',
                `【剛才（${me} 要回的就是這一段）】\n${latest.join('\n')}`,
            ]
            : [`【最近的對話（舊到新）】\n${history.length ? history.join('\n') : '（還沒聊過，這是第一句）'}`]),
        partial && `【${me} 已經打了一半】\n「${clip(partial, 200)}」\n三個草稿都順著這個意思寫完或潤色，不要改掉原意。`,
        `要求：
${latest ? `- 三個草稿都要直接回【剛才】：接住 ${char.name} 最後說的話、問的問題或傳來的東西；更早的對話只當背景，不要回頭去接已經聊過去的話題，除非【剛才】又提起。\n` : ''}- 站在 ${me} 的立場、用 ${me} 的口吻寫。不要替 ${char.name} 說話，不要解說、不要分析。
- ${REPLY_DRAFT_COUNT} 個草稿方向要明顯不同（例如順著接、逗 TA 或反問、表達情緒或換個話題），不要換湯不換藥。
- 語言和用字跟 ${me} 在這段對話裡平常的一樣；長度像手機訊息，一到三句。
${withActions
    ? '- 每個草稿可以在句首用全形括號帶一個動作或神態，跟台詞寫在同一行，例如「（咬了口糖葫蘆）不去……除非你求我」。一則最多一處，只放句首；不需要就不加。'
    : '- 只寫說出口的話，不要括號動作、不要旁白。'}
- 只輸出 JSON：{"drafts":["…","…","…"]}`,
    ].filter(Boolean).join('\n\n');
}

const LEADING_ACTION_RE = /^\s*[（(][^（）()]{1,40}[）)]\s*/;
const LIST_MARK_RE = /^\s*(?:\d+[.)、．:：]|[-*•・]|草稿\s*\d*\s*[：:])\s*/;
const QUOTES_RE = /^[「『"“]([\s\S]*)[」』"”]$/;

/** 見面的「幫我回覆」（utils/dateReplyDrafts.ts）也用這套解析：草稿長一點、整句是一句台詞時引號要留著 */
export interface ParseDraftOptions {
    max?: number;
    keepQuotes?: boolean;
}

function cleanDraft(raw: unknown, withActions: boolean, opts: ParseDraftOptions = {}): string {
    let text = squash(String(raw ?? '')).replace(LIST_MARK_RE, '').replace(/,$/, '').trim();
    const quoted = opts.keepQuotes ? null : text.match(QUOTES_RE);
    if (quoted) text = quoted[1].trim();
    if (!withActions) text = text.replace(LEADING_ACTION_RE, '').trim();
    return clip(text, opts.max ?? REPLY_DRAFT_MAX);
}

/** 模型輸出 → 最多三個草稿。JSON 解析不了就按行拆（編號、引號剝掉）。 */
export function parseReplyDrafts(raw: string, withActions: boolean, opts: ParseDraftOptions = {}): string[] {
    const content = stripLeakedReasoning(String(raw ?? '')).content;
    const json = extractJson(content, { silent: true });
    const list: unknown[] = Array.isArray(json?.drafts) ? json.drafts
        : Array.isArray(json) ? json
        : content.replace(/```[a-z]*\n?|```/gi, '').split('\n').filter(line => !/^\s*[{}[\]]|"drafts"/.test(line));
    const seen = new Set<string>();
    const drafts: string[] = [];
    for (const item of list) {
        const text = cleanDraft(item, withActions, opts);
        if (!text || seen.has(text)) continue;
        seen.add(text);
        drafts.push(text);
        if (drafts.length >= REPLY_DRAFT_COUNT) break;
    }
    return drafts;
}

/** 打一次 API，回傳草稿（沒生成出東西就丟錯）。 */
export async function generateReplyDrafts(params: {
    char: CharacterProfile;
    user: DraftUser;
    apiConfig: APIConfig;
    lightLLM?: Partial<Api>;
    partial?: string;
}): Promise<string[]> {
    const { char, user, apiConfig, lightLLM, partial } = params;
    const api = resolveReplyDraftApi(lightLLM, char, apiConfig);
    if (!api.baseUrl) throw new Error('請先在設定裡配置 API');
    const withActions = !!char.replyDrafts?.withActions;
    // 宮殿整理過的也讀：草稿要的是剛才聊到哪，不靠記憶
    const recent = await DB.getRecentMessagesByCharId(lineArgOf(char), 60, true);
    // 見面訊息照那場預設「只改送出」的正則；草稿沒有你新打的那句，深度往後推一則，跟主模型看到的一樣
    const prepared = await prepareMeetingHistory(recent, char, user.name, { depthOffset: 1 }).catch(() => recent);
    const history = draftHistoryLines(prepared, char.name, user.name || '我');
    const prompt = buildReplyDraftPrompt({
        char, user, withActions, partial,
        history: history.earlier,
        latest: history.latest,
    });
    const response = await fetch(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, withApiCallMeta({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${api.apiKey || 'sk-none'}` },
        body: JSON.stringify({
            model: api.model,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.9,
        }),
    }, { appName: '消息', charId: char.id, charName: char.name, purpose: '幫我回草稿' }));
    if (!response.ok) throw new Error(`API 返回 ${response.status}`);
    const drafts = parseReplyDrafts(extractContent(await safeResponseJson(response)) || '', withActions);
    if (!drafts.length) throw new Error('這次沒想出來，再試一次');
    return drafts;
}
