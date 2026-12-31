/**
 * 角色記得自己跟別張身份卡最近聊的（2026-12-30，Liora：網友的角色跟 A 卡聊到 B 卡的事，回頭跟 B 卡聊時完全不記得，
 * 只接著這個視窗上一個話題聊）。
 *
 * 記憶只有一份（plans/persona-line-batch1-2.md 第 6 節）：每條線的事整理進記憶宮殿後，跟誰聊都召回得到、標清楚是跟誰的。
 * 但整理有「熱區」——最近一兩百則不整理，因為照理它們就在聊天視窗裡。熱區是全部線一起算的，
 * B 那條線的視窗卻只有 B 的訊息，所以 A 那條剛聊的那段兩邊都看不到：沒進宮殿、也不在 B 的視窗裡。
 *
 * 這裡把每條別的線還沒整理的那段原文帶進來（跟「你私下跟別人聊的」同一個做法，utils/pairContext.ts）：
 * - 開了記憶宮殿：那條線水位線之後的，最多到那條線自己的上下文範圍（在 A 視窗裡看得到的那些）；
 * - 沒開記憶宮殿：那條線自己的上下文範圍；
 * - 時間照那條線的時鐘（見面裡的話照那場見面的），照角色的時間感知三檔；
 * - 小號：角色知道是同一個人的卡（sameIdentityKeys）標「TA 用『A』的身份跟你聊的」，不知道的照兩個不同的人，
 *   不透露兩張卡有連結。
 * 私聊（chatPrompts 易變段）、見面、電話（utils/otherChatsContext.ts 的 lines 段）、雲端即時對話與主動消息（同一串）都讀這一份。
 * 只認識一張卡、別的線都沒說過話就是空字串，送出去的字一字不差。
 */
import type { CharacterProfile, Message, UserProfile } from '../types';
import { DB } from './db';
import { knownPersonaKeysOf, lineFor, lineView, withLineFields } from './chatLine';
import { loadCharacterContextRange } from './chatContextRange';
import { lineViewPersonaKey, personaNameForKey } from './userPersona';
import { sameIdentityKeys } from './personaLinks';
import { normalizeMessageContent, storyMirrorLabel, meetingRowLabel } from './messageFormat';
import { prepareMeetingHistory } from './meetingHistoryView';
import { makeChatClock } from './dateStoryTime';
import { chatHistoryTimeOptionsFor } from './lineStoryTimeLoad';
import { resolveCharTimeZone } from './timezone';
import { calendarStamp, resolveCharCalendar } from './worldCalendar';
import { dateStamp, resolveTimeAwareness } from './timeAwareness';
import { formatRelativeAge } from './groupChat/relativeTime';
import { getRegisteredCharacter } from './charNameRegistry';

/** 一條線最多帶幾則（沒開記憶宮殿、上下文範圍拉到幾千則時，請求還要送得出去） */
export const CROSS_LINE_MAX_PER_LINE = 300;
/** 一則最多幾個字（見面一段常見一兩千字，照帶；再長的截掉） */
export const CROSS_LINE_TEXT_MAX = 2000;

export interface CrossLineRow {
    /** 那則在那條線故事裡的時刻（已照時鐘換過）；0＝不標 */
    at: number;
    who: string;
    text: string;
}

export interface CrossLineSource {
    key: string;
    /** 那張卡的名字 */
    name: string;
    /** 角色知道那張卡跟現在這張是同一個人（小號已認出） */
    same: boolean;
    rows: CrossLineRow[];
    /** 那條線的時鐘停著：不標時間 */
    frozen?: boolean;
    /** 那條線故事裡的現在（「約 X 前」照它算） */
    now: number;
    /** 最後一則的現實時間（排順序用：最近聊的放最後） */
    lastAt: number;
}

/** 這條線哪幾則要帶：開了宮殿只帶水位線之後的；你的隱藏提示（主動消息）不帶；最多 CROSS_LINE_MAX_PER_LINE 則 */
export function crossLineMessages(messages: Message[], opts: { hwm: number; palaceOn: boolean }): Message[] {
    return messages
        .filter(m => !m.groupId && !m.metadata?.proactiveHint && (!opts.palaceOn || m.id > opts.hwm))
        .sort((a, b) => a.id - b.id)
        .slice(-CROSS_LINE_MAX_PER_LINE);
}

/** 一則訊息寫成「誰: 內容」：你那邊的寫那張卡的名字，角色自己的寫「你（名字）」；見面多人、劇情鏡像照原本的標法 */
export function crossLineRowOf(m: Message, args: { charName: string; personaName: string }): Omit<CrossLineRow, 'at'> | null {
    const mirror = storyMirrorLabel(m, args.charName, args.personaName) ?? meetingRowLabel(m, args.charName, args.personaName);
    let body = normalizeMessageContent(m, args.charName, args.personaName);
    if (m.type === 'image' && typeof m.metadata?.visionDescription === 'string' && m.metadata.visionDescription.trim()) {
        body = `[圖片：${m.metadata.visionDescription.trim()}]`;
    }
    body = (body || '').trim();
    if (!body) return null;
    const text = `${mirror?.note || ''}${body.length > CROSS_LINE_TEXT_MAX ? `${body.slice(0, CROSS_LINE_TEXT_MAX)}…` : body}`;
    const who = mirror ? mirror.sender
        : m.role === 'user' ? args.personaName
        : m.role === 'system' ? '[系統]'
        : `你（${args.charName}）`;
    return { who, text };
}

/** 純拼字串：一條線都沒有就回空字串。 */
export function formatCrossLineContext(args: {
    /** 現在跟角色說話的那張卡的名字 */
    currentName: string;
    sources: CrossLineSource[];
    formatDate: (ts: number) => string;
    formatDay?: (ts: number) => string;
    /** 「約 X 小時前」；沒給就不標（主動消息到點才渲染，那時早不是「剛才」） */
    relativeAge?: (ts: number, now: number) => string;
    awareness?: 'precise' | 'coarse' | 'none';
}): string {
    const sources = args.sources.filter(s => s.rows.length > 0).sort((a, b) => a.lastAt - b.lastAt);
    if (!sources.length) return '';
    const awareness = args.awareness ?? 'precise';
    const cur = `「${args.currentName}」`;
    const stampOf = (src: CrossLineSource, at: number): string => {
        if (awareness === 'none' || src.frozen || !at) return '';
        if (awareness === 'coarse') return `[${args.formatDay ? args.formatDay(at) : args.formatDate(at).slice(0, 10)}] `;
        return `[${args.formatDate(at)}${args.relativeAge ? ` · ${args.relativeAge(at, src.now)}` : ''}] `;
    };
    const blocks = sources.map(src => {
        const other = `「${src.name}」`;
        const head = src.same
            ? `【TA 用${other}的身份跟你私聊的（你知道${other}就是${cur}）】`
            : `【跟${other}私聊（${cur}不在場）】`;
        return [head, ...src.rows.map(r => `${stampOf(src, r.at)}${r.who}: ${r.text.replace(/\n{2,}/g, '\n')}`)].join('\n');
    });
    // 全是角色知道就是同一個人的那幾張卡（小號認出來了）：不用說誰不在場
    const intro = sources.every(s => s.same)
        ? `（以下是${cur}用別的身份跟你私聊的，還沒整理成記憶。這些都是你自己經歷的，你都記得；那邊聊的事要不要接著說、怎麼說，照你們的關係決定。）`
        : `（以下是你最近在別的對話裡跟人私聊的，還沒整理成記憶，照每段對話分開。這些都是你自己經歷的，你都記得。現在跟你說話的是${cur}：別人那邊的事，${cur}當時不在場、也看不到，要不要提、提多少、怎麼提，照你的性格和你們的關係決定，不要每次都主動彙報；別人跟你說起${cur}的事，你記得是誰說的；那邊聊到一半的話題，也不是你跟${cur}聊到一半的事。）`;
    return `\n### 【你最近在別的對話裡聊的 · 還沒整理進記憶】
${intro}
${blocks.join('\n\n')}\n`;
}

/**
 * 讀別的線（char 給現在這條線的視圖）：角色認識、不是現在這張、也不在 excludeKeys 裡的每張卡各一段。
 * 讀不到用戶檔案或只認識一張卡回空陣列。
 */
export async function loadCrossLineSources(char: CharacterProfile, opts: {
    profileBase?: UserProfile | null;
    /** 不要帶的卡（多人見面裡也在場的你） */
    excludeKeys?: string[];
    realNow?: number;
} = {}): Promise<CrossLineSource[]> {
    const profileBase = opts.profileBase ?? await DB.getUserProfile().catch(() => null);
    if (!profileBase || char.knowsNobody) return [];
    const stored = await DB.getCharacter(char.id).catch(() => undefined)
        || getRegisteredCharacter<CharacterProfile>(char.id)
        || (lineViewPersonaKey(char) ? undefined : char);
    if (!stored) return [];
    const base = withLineFields(profileBase, stored);
    const known = knownPersonaKeysOf(base);
    if (known.length <= 1) return [];
    const currentKey = lineViewPersonaKey(char) || base.primaryPersonaKey;
    const skip = new Set([currentKey, ...(opts.excludeKeys || [])].filter((k): k is string => !!k));
    const others = known.filter(k => !skip.has(k));
    if (!others.length) return [];
    const realNow = opts.realNow ?? Date.now();
    const same = new Set(currentKey ? sameIdentityKeys(base, profileBase, currentKey) : []);
    const palaceOn = !!base.memoryPalaceEnabled;
    const out: CrossLineSource[] = [];
    for (const key of others) {
        try {
            const view = lineView(base, lineFor(base, key));
            const range = await loadCharacterContextRange(view);
            let msgs = crossLineMessages(range.messages, { hwm: range.hwm, palaceOn });
            if (!msgs.length) continue;
            const name = personaNameForKey(profileBase, key);
            msgs = await prepareMeetingHistory(msgs, view, name);
            // 私聊照現實、見面自己設了時間的那幾則照那場的時間（utils/lineStoryTimeLoad.ts）
            const clock = makeChatClock(view, realNow);
            const timeOpts = await chatHistoryTimeOptionsFor(view, realNow);
            const at = (m: Message): number => {
                if (typeof m.timestamp !== 'number') return 0;
                if (timeOpts.mapMessageTime) return timeOpts.mapMessageTime(m);
                if (timeOpts.mapTimestamp) return timeOpts.mapTimestamp(m.timestamp);
                return m.timestamp;
            };
            const rows: CrossLineRow[] = [];
            for (const m of msgs) {
                const row = crossLineRowOf(m, { charName: base.name, personaName: name });
                if (row) rows.push({ ...row, at: at(m) });
            }
            if (!rows.length) continue;
            out.push({
                key, name, same: same.has(key), rows,
                ...(timeOpts.showTimestamps === false ? { frozen: true } : {}),
                now: clock && !clock.off ? clock.now : realNow,
                lastAt: msgs.reduce((mx, m) => Math.max(mx, m.timestamp || 0), 0),
            });
        } catch (e) {
            console.warn('[CrossLine] 讀別條線失敗（這條先不帶）', e);
        }
    }
    return out;
}

/**
 * 「你最近在別的對話裡聊的」整段：私聊、見面、電話共用。時間照每條線的時鐘、架空曆法與時間感知三檔；
 * 沒有別的線就是空字串，出錯也回空字串。
 */
export async function loadCrossLineContextText(char: CharacterProfile, opts: {
    /** 角色那邊的時區；沒給＝resolveCharTimeZone(char) */
    charTz?: string;
    /** 主動消息的模板（到點才渲染）：不標「約 X 小時前」 */
    forFirePack?: boolean;
    profileBase?: UserProfile | null;
    excludeKeys?: string[];
    realNow?: number;
} = {}): Promise<string> {
    try {
        const profileBase = opts.profileBase ?? await DB.getUserProfile().catch(() => null);
        if (!profileBase) return '';
        const sources = await loadCrossLineSources(char, { profileBase, excludeKeys: opts.excludeKeys, realNow: opts.realNow });
        if (!sources.length) return '';
        const currentKey = lineViewPersonaKey(char) || withLineFields(profileBase, char).primaryPersonaKey;
        const charTz = opts.charTz ?? resolveCharTimeZone(char);
        const timeline = resolveCharCalendar(char);
        return formatCrossLineContext({
            currentName: currentKey ? personaNameForKey(profileBase, currentKey) : (profileBase.name || '對方'),
            sources,
            formatDate: ts => calendarStamp(ts, charTz, timeline),
            formatDay: ts => dateStamp(ts, charTz, timeline),
            relativeAge: opts.forFirePack ? undefined : formatRelativeAge,
            awareness: resolveTimeAwareness(char),
        });
    } catch (e) {
        console.error('Failed to load cross-line context', e);
        return '';
    }
}
