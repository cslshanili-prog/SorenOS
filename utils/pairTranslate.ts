/**
 * 角色私聊的譯文（plans/chat-language.md 第 10 節，2026-12-30）。
 *
 * 角色之間說話照各自的說話語言寫（utils/relationshipChat.ts 的 buildSpeakerContext 接說話語言那段），
 * 寫完照說話那位的「翻譯成」補譯文——角色私聊一律先寫再翻（不管私聊選的是聊天模型順便翻還是翻譯 API）。
 *
 * 跟私聊、群聊不一樣：**原文不動、譯文存在 `metadata.pairTranslation`**。角色私聊的 content 兩邊的記憶整理、
 * 查手機抄本、羈絆片段、雲端名片、跟你聊天時「你私下跟別人聊的」那段都直接讀，塞雙語格式就得每一處都改；
 * 譯文只給你看，不進任何提示詞。
 *
 * 一則可能是「（動作）台詞」，譯文照台詞段（chatAction.ts 的 actionSegments）一段一段存，動作不翻；
 * 存的時候記原文的簽名，原文改過（對話頁改字、查手機改）簽名對不上就當沒有譯文。
 */
import type { APIConfig, ChatLanguageConfig, Message } from '../types';
import { DB } from './db';
import { actionSegments } from './chatAction';
import { needsPostTranslation, resolveChatLanguage } from './chatLanguage';
import { pairSpeakerOf } from './pairLine';
import { translateTexts } from './translateApi';

/** 某段角色私聊補好（或沒補成）譯文之後發的事件：開著那段的對話頁重讀 */
export const PAIR_TRANSLATED_EVENT = 'soren-pair-translated';
export interface PairTranslatedDetail { pairId: string }

export interface PairTranslation {
    /** 翻成哪個語言（給模型看的語言名） */
    to: string;
    /** 原文的簽名（原文改過就對不上） */
    sig: string;
    /** 每一段台詞的譯文（照 actionSegments 的台詞段順序；不用翻的那段是空字串） */
    speech: string[];
}

type Speaker = { id: string; name?: string; chatLanguage?: ChatLanguageConfig };
type PairRow = Pick<Message, 'role' | 'type' | 'content' | 'metadata' | 'charId'> & { id?: number };

/** 原文的簽名（不用密碼學，只是認得出改過沒） */
export const pairContentSig = (content: string): string => {
    let h = 5381;
    for (let i = 0; i < content.length; i++) h = ((h * 33) ^ content.charCodeAt(i)) >>> 0;
    return `${content.length}:${h.toString(36)}`;
};

/** 這則的台詞段（動作段不算） */
export const pairSpeechParts = (content: string): string[] =>
    actionSegments(content).filter(s => s.kind === 'speech').map(s => s.text);

/** 這則存著、而且還對得上原文的譯文（沒有回 null） */
export function pairTranslationOf(m: Pick<Message, 'content' | 'metadata'>): PairTranslation | null {
    const t = m.metadata?.pairTranslation as PairTranslation | undefined;
    if (!t || typeof t !== 'object' || !Array.isArray(t.speech) || typeof m.content !== 'string') return null;
    if (t.sig !== pairContentSig(m.content)) return null;
    if (!t.speech.some(s => typeof s === 'string' && s.trim())) return null;
    return t;
}

/** 這位說話時要不要翻、翻成什麼（角色私聊一律先寫再翻；沒設或說的就是那個語言回 null） */
export function pairTranslateTarget(speaker: Pick<Speaker, 'chatLanguage'> | undefined): string | null {
    const lang = resolveChatLanguage(speaker?.chatLanguage);
    return lang.translating && lang.translateTo ? lang.translateTo : null;
}

/** 這則有沒有東西可翻（角色說的文字、至少一段台詞要翻、還沒有對得上的譯文） */
export function pairNeedsTranslation(m: PairRow): boolean {
    if (m.role !== 'assistant' || m.type !== 'text' || typeof m.content !== 'string') return false;
    if (pairTranslationOf(m)) return false;
    return pairSpeechParts(m.content).some(needsPostTranslation);
}

/** 對話頁那顆「翻譯」要不要出現：說話那位設了翻譯、這則沒譯文、也有東西可翻 */
export const canTranslatePairLine = (m: PairRow, speakers: Speaker[]): boolean => {
    const speaker = speakers.find(s => s.id === pairSpeakerOf(m));
    return !!pairTranslateTarget(speaker) && pairNeedsTranslation(m);
};

/**
 * 翻一批角色私聊的訊息並寫回 metadata：照說話那位的「翻譯成」分組，同一個語言的併成一次請求。
 * 你代說的那幾行預設不翻（`withImpersonated` 才翻：對話頁點了「翻譯」）。
 * 翻不成的標 `translationFailed`（對話頁出「沒翻成，點一下再翻」）。回傳翻成幾則、沒翻成幾則。
 */
export async function translatePairMessages(args: {
    pairId: string;
    messages: PairRow[];
    speakers: Speaker[];
    apiConfig: APIConfig;
    withImpersonated?: boolean;
}): Promise<{ done: number; failed: number }> {
    const groups = new Map<string, Array<{ m: PairRow & { id: number }; parts: string[]; send: number[] }>>();
    for (const m of args.messages) {
        if (typeof m.id !== 'number' || !pairNeedsTranslation(m)) continue;
        if (m.metadata?.impersonated && !args.withImpersonated) continue;
        const speaker = args.speakers.find(s => s.id === pairSpeakerOf(m));
        const to = pairTranslateTarget(speaker);
        if (!to) continue;
        const parts = pairSpeechParts(m.content);
        const send = parts.map((p, i) => (needsPostTranslation(p) ? i : -1)).filter(i => i >= 0);
        if (!send.length) continue;
        groups.set(to, [...(groups.get(to) || []), { m: m as PairRow & { id: number }, parts, send }]);
    }
    let done = 0;
    let failed = 0;
    for (const [to, items] of groups) {
        const texts = items.flatMap(it => it.send.map(i => it.parts[i]));
        // API 調用記錄記在第一位說話的人頭上
        const first = args.speakers.find(s => s.id === pairSpeakerOf(items[0].m));
        try {
            const out = await translateTexts(texts, to, args.apiConfig, first?.name ? { charId: first.id, charName: first.name } : undefined);
            let k = 0;
            for (const it of items) {
                const speech = it.parts.map(() => '');
                for (const i of it.send) speech[i] = (out[k++] || '').trim();
                if (!speech.some(Boolean)) { failed += 1; continue; }
                const value: PairTranslation = { to, sig: pairContentSig(it.m.content), speech };
                await DB.updateMessageMetadata(it.m.id, prev => {
                    const { translationFailed: _drop, ...rest } = prev || {};
                    return { ...rest, pairTranslation: value };
                });
                done += 1;
            }
        } catch (e: any) {
            const reason = String(e?.message || '翻譯失敗').slice(0, 120);
            for (const it of items) {
                await DB.updateMessageMetadata(it.m.id, prev => ({ ...(prev || {}), translationFailed: reason })).catch(() => {});
            }
            failed += items.length;
        }
    }
    if ((done || failed) && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent<PairTranslatedDetail>(PAIR_TRANSLATED_EVENT, { detail: { pairId: args.pairId } }));
    }
    return { done, failed };
}

/**
 * 這一輪剛存的幾則（runPairRound 的 savedIds、雲端私訊落地存的那幾則）：說話的人有設翻譯才去翻，
 * 誰都沒設就什麼都不做（不讀資料庫）。在背景跑，錯了只寫 console。
 */
export async function translateFreshPairLines(args: {
    pairId: string;
    ids: number[];
    speakers: Speaker[];
    apiConfig: APIConfig | undefined;
}): Promise<void> {
    if (!args.apiConfig || !args.ids.length || !args.speakers.some(s => pairTranslateTarget(s))) return;
    const want = new Set(args.ids);
    const rows = (await DB.getRecentMessagesByCharId(args.pairId, Math.max(40, args.ids.length + 20)))
        .filter(m => typeof m.id === 'number' && want.has(m.id));
    if (!rows.length) return;
    await translatePairMessages({ pairId: args.pairId, messages: rows, speakers: args.speakers, apiConfig: args.apiConfig });
}

/** 畫面上一則的樣子：每一段是動作或台詞，台詞帶對得上的譯文（沒有就沒有） */
export function pairDisplaySegments(m: Pick<Message, 'content' | 'metadata'>): Array<{ kind: 'action' | 'speech'; text: string; translated?: string }> {
    const tr = pairTranslationOf(m);
    let k = -1;
    return actionSegments(String(m.content || '')).map(seg => {
        if (seg.kind === 'action') return seg;
        k += 1;
        const t = tr?.speech[k]?.trim();
        return t ? { ...seg, translated: t } : seg;
    });
}

/**
 * 複製時照畫面上看到的：original 原文、translated 只有譯文（沒譯文那段照原文）、both 原文底下接譯文（展開顯示時）。
 */
export function pairCopyText(m: Pick<Message, 'content' | 'metadata'>, view: 'original' | 'translated' | 'both'): string {
    if (view === 'original' || !pairTranslationOf(m)) return String(m.content || '');
    return pairDisplaySegments(m).map(seg => {
        if (seg.kind === 'action' || !seg.translated) return seg.text;
        return view === 'translated' ? seg.translated : `${seg.text}\n${seg.translated}`;
    }).join('\n');
}
