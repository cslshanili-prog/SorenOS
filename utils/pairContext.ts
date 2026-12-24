/**
 * 角色記得自己跟別人私聊過什麼（關係線第 6 批 6d，上層 7.1「記憶只有一份」）：
 * 跟你私聊時，提示詞多一段「你私下跟別人聊的（用戶不在場）」，照每條角色私聊線分開、標是跟誰。
 * 說不說、怎麼說由角色決定——八卦、傳話、說溜嘴都從這裡長出來。跟「近期群聊」同一個做法。
 * 羈絆第 6 批：跟某人之間有故事的，多一行「你跟某某之間最近發生的事」（最近一章的摘要，只寫事實、不帶日記）。
 *
 * 2026-12-23（Liora：角色私聊的記憶有漏洞）：
 * - 還沒整理成話題盒的（archivedThru 之後）全帶，跟群聊「還沒成盒的全看得到」一樣，不再只看最近 12 則；
 *   整理過的那段帶自己話題盒最近幾條重點，原文至少留最近 PAIR_CONTEXT_PER_LINE 行。
 * - 時間照這一對角色私聊的時鐘（pairClockFor：設了過去的時間就是那時候，停著就不標），也照角色的時間感知三檔。
 *
 * 2026-12-24（Liora：角色在角色私聊裡記得見面的事，見面時卻不記得角色私聊）：整段由 loadPairContextText 組，
 * 私聊、見面（一對一、自訂預設、多人每位各帶自己的）、電話、群聊（每位成員）都讀同一份，換個地方不會像失憶。
 */
import type { BondEntry, CharacterProfile, Message, PhoneContact } from '../types';
import { allRegisteredBondEntries } from './bond/entryRegistry';
import { DB } from './db';
import { getCharNameById, getRegisteredCharacter } from './charNameRegistry';
import { isPairLineId, pairOtherId, pairSpeakerOf, parsePairLineId } from './pairLine';
import { pairMarksFor } from './pairArchiveMarks';
import { pairClockFor } from './pairSettings';
import { resolveCharTimeZone } from './timezone';
import { calendarStamp, resolveCharCalendar } from './worldCalendar';
import { dateStamp, resolveTimeAwareness } from './timeAwareness';
import { formatRelativeAge } from './groupChat/relativeTime';

/** 整理過的線，原文至少留最近幾行（以前只帶這麼多） */
export const PAIR_CONTEXT_PER_LINE = 12;
/** 一條線最多帶幾行（整理一直沒成、越積越多時的上限） */
export const PAIR_CONTEXT_MAX_PER_LINE = 200;
/** 整理掉的那段，帶自己話題盒最近幾條 */
export const PAIR_CONTEXT_EARLIER = 2;
const LINE_MAX = 400;

/** 一行（一則訊息裡有幾行就拆成幾行，跟整理的水位線同一把尺） */
export interface PairContextRow {
    timestamp: number;
    speakerId: string;
    text: string;
}

/** 這一對的時鐘：flow＝照 map 換成他們故事裡的時刻；frozen＝時間停著，不標時間。沒有＝照現實 */
export type PairContextClock = { map: (ts: number) => number; now: number } | { frozen: true };

export interface PairContextSource {
    otherName: string;
    rows: PairContextRow[];
    /** 更早整理掉的那段：自己話題盒最近幾條重點（舊的在前） */
    earlier?: string[];
    /** 你們之間最近一章故事（羈絆第 6 批）：章名＋摘要 */
    latestStory?: { title: string; summary: string };
    clock?: PairContextClock;
}

const PREFIX_RE = /^(我|[对對]方|Me|Them)\s*[:：]\s*(.*)$/;

/**
 * 線上的訊息拆成一行一行：跟 relationshipChat.ts 的 parseTranscript(pairTranscript(...)) 數出來的行數一樣
 * （整理的水位線 archivedThru 照它數），utils/pairContext.test.ts 鎖著。
 */
export function pairRowsOf(msgs: Array<Pick<Message, 'timestamp' | 'content' | 'metadata' | 'charId'>>): PairContextRow[] {
    const out: PairContextRow[] = [];
    for (const m of msgs) {
        if (typeof m.content !== 'string' || !m.content.trim()) continue;
        const speakerId = pairSpeakerOf(m as Message) || '';
        for (const raw of `我: ${m.content.trim()}`.split('\n')) {
            const line = raw.trim();
            if (!line) continue;
            const hit = line.match(PREFIX_RE);
            const text = hit ? hit[2].trim() : line;
            if (text) out.push({ timestamp: m.timestamp || 0, speakerId, text });
        }
    }
    return out;
}

/** 這條線帶哪幾行：還沒整理的全帶；整理過的至少留最近 PAIR_CONTEXT_PER_LINE 行；最多 PAIR_CONTEXT_MAX_PER_LINE 行 */
export function pairRowsToShow(rows: PairContextRow[], archivedThru: number): { rows: PairContextRow[]; cutEarlier: boolean } {
    const start = Math.max(0, Math.min(archivedThru, rows.length - PAIR_CONTEXT_PER_LINE), rows.length - PAIR_CONTEXT_MAX_PER_LINE);
    return { rows: rows.slice(start), cutEarlier: start > 0 };
}

/** 純拼字串：一行、一章故事都沒有就回空字串。 */
export function formatPairContext(args: {
    selfId: string;
    selfName: string;
    sources: PairContextSource[];
    /** 時間戳到分 */
    formatDate: (ts: number) => string;
    /** 只到日期（時間感知「粗略」那檔）；沒給用 formatDate 的前 10 個字 */
    formatDay?: (ts: number) => string;
    /** 「約 X 小時前」；沒給就不標（雲端到點才渲染，那時早不是「剛才」） */
    relativeAge?: (ts: number, now: number) => string;
    /** 角色的時間感知（utils/timeAwareness.ts）；不知道＝不標時間 */
    awareness?: 'precise' | 'coarse' | 'none';
    /** 照現實的那幾條線用的「現在」 */
    now?: number;
}): string {
    const awareness = args.awareness ?? 'precise';
    const realNow = args.now ?? Date.now();
    const lastAt = (src: PairContextSource) => src.rows.reduce((m, r) => Math.max(m, r.timestamp), 0);
    // 有原文的線照最後一句排，最近聊的放最後；只有故事、只有重點的放前面
    const sources = args.sources
        .filter(src => src.rows.length || src.earlier?.length || src.latestStory?.summary.trim())
        .sort((a, b) => lastAt(a) - lastAt(b));
    if (!sources.length) return '';
    const stampOf = (src: PairContextSource, ts: number): string => {
        if (awareness === 'none' || !ts) return '';
        const clock = src.clock;
        if (clock && 'frozen' in clock) return '';
        const at = clock ? clock.map(ts) : ts;
        const now = clock ? clock.now : realNow;
        if (awareness === 'coarse') return `[${args.formatDay ? args.formatDay(at) : args.formatDate(at).slice(0, 10)}] `;
        return `[${args.formatDate(at)}${args.relativeAge ? ` · ${args.relativeAge(at, now)}` : ''}] `;
    };
    const blocks = sources.map(src => {
        const lines: string[] = [`【跟${src.otherName}私聊】`];
        if (src.earlier?.length) {
            lines.push(`（更早聊過的，你自己記下的重點：${src.earlier.map(t => t.trim().replace(/\n+/g, ' ')).filter(Boolean).join('；')}）`);
        }
        for (const r of src.rows) {
            const who = r.speakerId === args.selfId ? `你（${args.selfName}）` : src.otherName;
            const text = r.text.replace(/\n+/g, ' ');
            lines.push(`${stampOf(src, r.timestamp)}${who}: ${text.length > LINE_MAX ? `${text.slice(0, LINE_MAX)}…` : text}`);
        }
        if (src.latestStory?.summary.trim()) {
            lines.push(`你跟${src.otherName}之間最近發生的事：〈${src.latestStory.title.trim() || '無題'}〉${src.latestStory.summary.trim().replace(/\n+/g, ' ')}`);
        }
        return lines.join('\n');
    });
    return `\n### 【你私下跟別人聊的 · 用戶不在場】
（以下是你跟其他人私下的聊天，照每個人分開，用戶不在場、也看不到——對你來說這些是只有你們兩個知道的事。你自己都記得；要不要跟用戶提、提多少、怎麼提，照你的性格和你們的關係決定：可以保密、可以八卦、也可能不小心說溜嘴。不要每次都主動彙報。）
${blocks.join('\n\n')}\n`;
}

/** 這個角色跟別人之間最近一章故事（照角色私聊線 id 分） */
export function latestStoriesFor(charId: string, entries: BondEntry[]): Map<string, BondEntry> {
    const out = new Map<string, BondEntry>();
    for (const e of entries) {
        if (e.kind !== 'story' || e.status !== 'published' || !e.story || !isPairLineId(e.bondId) || !parsePairLineId(e.bondId)?.includes(charId)) continue;
        const cur = out.get(e.bondId);
        if (!cur || e.story.chapter > cur.story!.chapter) out.set(e.bondId, e);
    }
    return out;
}

const normName = (s: string | undefined) => (s || '').replace(/[（(].*?[）)]/g, '').replace(/\s+/g, '').trim().toLowerCase();
const contactWith = (owner: Pick<CharacterProfile, 'phoneState'> | undefined, partnerId: string, partnerName: string): PhoneContact | undefined =>
    owner?.phoneState?.contacts?.find(c => c.linkedCharId === partnerId || normName(c.name) === normName(partnerName));

/** 這一對的時鐘換成這裡用的樣子（沒設＝照現實） */
export function pairContextClock(a: CharacterProfile, b: CharacterProfile, realNow = Date.now()): PairContextClock | undefined {
    const clock = pairClockFor(a, b, realNow);
    if (!clock || clock.off) return undefined;
    if (clock.frozen) return { frozen: true };
    return { map: clock.map, now: clock.now };
}

/**
 * 讀這個角色所有角色私聊線（另一頭的角色已經不在的跳過）：還沒整理的全帶、整理過的帶自己話題盒的重點，
 * 時間照這一對的時鐘；有故事的線帶最近一章。
 */
export async function loadPairContextSources(char: CharacterProfile, realNow = Date.now()): Promise<PairContextSource[]> {
    const charId = char.id;
    const stories = latestStoriesFor(charId, allRegisteredBondEntries());
    const ids = [...new Set([...(await DB.getPairLineIds()).filter(id => parsePairLineId(id)?.includes(charId)), ...stories.keys()])];
    const out: PairContextSource[] = [];
    for (const pairId of ids) {
        const otherId = pairOtherId(pairId, charId);
        const otherName = otherId ? getCharNameById(otherId) : null;
        if (!otherId || !otherName) continue;
        const other = getRegisteredCharacter<CharacterProfile>(otherId);
        const msgs = (await DB.getMessagesByCharId(pairId, true)).sort((x, y) => x.timestamp - y.timestamp || x.id - y.id);
        const mine = contactWith(char, otherId, otherName);
        const marks = pairMarksFor([mine, contactWith(other, charId, char.name)], pairId, realNow);
        const { rows, cutEarlier } = pairRowsToShow(pairRowsOf(msgs), marks.archivedThru);
        const earlier = cutEarlier
            ? (mine?.topicBox || []).slice(-PAIR_CONTEXT_EARLIER).map(t => t.text).filter(t => t?.trim())
            : [];
        const story = stories.get(pairId);
        const latestStory = story ? { title: story.title || '', summary: story.story!.summary } : undefined;
        const clock = other ? pairContextClock(char, other, realNow) : undefined;
        if (rows.length || earlier.length || latestStory) {
            out.push({ otherName, rows, ...(earlier.length ? { earlier } : {}), ...(latestStory ? { latestStory } : {}), ...(clock ? { clock } : {}) });
        }
    }
    return out;
}

/**
 * 「你私下跟別人聊的 · 用戶不在場」整段：私聊、見面、電話、群聊共用（私聊送出去的字跟以前一字不差）。
 * 時間照每一對的時鐘、架空曆法與時間感知三檔；沒有任何角色私聊就是空字串，出錯也回空字串。
 */
export async function loadPairContextText(char: CharacterProfile, opts: {
    /** 角色那邊的時區；沒給＝resolveCharTimeZone(char) */
    charTz?: string;
    /** 主動消息的模板（到點才渲染）：不標「約 X 小時前」 */
    forFirePack?: boolean;
    realNow?: number;
} = {}): Promise<string> {
    try {
        const charTz = opts.charTz ?? resolveCharTimeZone(char);
        const sources = await loadPairContextSources(char, opts.realNow ?? Date.now());
        const pairTimeline = resolveCharCalendar(char);
        return formatPairContext({
            selfId: char.id, selfName: char.name, sources,
            formatDate: ts => calendarStamp(ts, charTz, pairTimeline),
            formatDay: ts => dateStamp(ts, charTz, pairTimeline),
            relativeAge: opts.forFirePack ? undefined : formatRelativeAge,
            awareness: resolveTimeAwareness(char),
            ...(opts.realNow !== undefined ? { now: opts.realNow } : {}),
        });
    } catch (e) {
        console.error('Failed to load pair chat context', e);
        return '';
    }
}
