/**
 * 記事牆（plans/memory-memos.md）：一句話的小事。
 *
 * 記憶寫一整件事的經過，記事只抓一個具體的點：東西的往來、喜好與禁忌、習慣、說過的話與答應的事、
 * 身邊的人、往事、我想到的。跟記憶同一次整理請求寫出來（同一個 JSON 陣列裡多幾個 {"memo": …}），
 * 想起來時自己一條路，不佔記憶的名額。
 *
 * 這個檔是純邏輯：型別、提示詞那幾段、解析、本機查重、已有記事清單、召回挑選、召回那段的寫法。
 * 讀寫資料庫在 memoStore.ts，召回跑法在 memoRecall.ts。
 */
import type { Message } from '../../types';
import type { MemorySource } from './types';
import type { MemoryScene } from './scenes';
import { matchPerson, personKey } from '../personMatch';
import { getLocalDateKey } from '../localDate';
import { formatMemoryDateWithDistance } from './memoryDate';

// ─── 型別 ──────────────────────────────────────────────

export type MemoKind = 'item' | 'taste' | 'habit' | 'promise' | 'people' | 'past' | 'thought';
export const MEMO_KINDS: MemoKind[] = ['item', 'taste', 'habit', 'promise', 'people', 'past', 'thought'];
export const MEMO_KIND_LABEL: Record<MemoKind, string> = {
    item: '東西的往來',
    taste: '喜好與禁忌',
    habit: '習慣',
    promise: '說過的話與答應的事',
    people: '身邊的人',
    past: '往事',
    thought: '我想到的',
};

/** 這條主要是關於誰：你（那張卡）／我（角色自己）／身邊的人 */
export type MemoSubject = 'user' | 'self' | 'other';

export interface MemoSource {
    kind: MemorySource['kind'];
    label?: string;
    refId?: string;
    /** 那件事出現在哪一則（跳回原文） */
    messageId?: number;
    /** 從宮殿裡哪條記憶補寫的（補齊過往，plans/memory-memos.md 第 3 批）：牆上能打開那條記憶 */
    memoryId?: string;
}

export interface MemoryMemo {
    id: string;
    charId: string;
    /** 關係線：跟哪張身份卡的那條線；沒有＝主線（跟 MemoryNode.personaKey 同一套） */
    personaKey?: string;
    withPersonaKeys?: string[];
    /** 一句話，不含日期 */
    text: string;
    kind: MemoKind;
    subject: MemoSubject;
    /** 提到的角色 id（主角那位在前） */
    aboutIds?: string[];
    /** 提到了、認不出是誰的名字 */
    aboutNames?: string[];
    /** 那件事的現實時刻（照它來的那則訊息；找不到照那一場） */
    at: number;
    /** 寫的時候故事裡是哪天（有故事的時鐘才記） */
    storyDateKey?: string;
    source?: MemoSource;
    /** 群聊來的 */
    groupId?: string;
    status: 'active' | 'changed';
    /** 被哪一條換掉 */
    changedTo?: string;
    changedAt?: number;
    /** 釘起來的每次都帶 */
    pinned?: boolean;
    origin: 'extraction' | 'manual' | 'backfill';
    /** 補齊過往那一次的紀錄（memory_memo_runs）；撤回那一次照它找 */
    runId?: string;
    createdAt: number;
    updatedAt: number;
}

/** 記事的向量（另一張表，不進備份，還原後重算） */
export interface MemoVector {
    memoId: string;
    charId: string;
    model: string;
    dimensions: number;
    vector: number[] | Float32Array | Uint8Array;
}

// ─── 開關 ──────────────────────────────────────────────

/** 記事牆開著嗎（`os_memory_palace_config.memoWall`：沒設＝開，只有 false 算關） */
export function memoWallOn(config: { memoWall?: boolean } | null | undefined): boolean {
    return config?.memoWall !== false;
}

// ─── 小工具 ────────────────────────────────────────────

/** 一條記事最多幾字（2026-12-25 Liora：40 拉到 50）；提示詞、手寫、長按記下的字數都讀它 */
export const MEMO_MAX_CHARS = 50;
/** 模型寫太長時存多少（超過上限不丟，只是截） */
const MEMO_KEEP_CHARS = 80;
/** 一則回覆帶進整理請求的心聲最多幾字 */
export const INNER_VOICE_CHARS = 300;

export const newMemoId = () => `memo_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;

/** 比對用：去掉空白、標點、符號，大小寫一樣 */
export function memoKey(text: string): string {
    return (text || '').normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');
}

/** 跟現在這條線是不是同一條（沒有＝主線） */
export const sameMemoLine = (memo: Pick<MemoryMemo, 'personaKey'>, personaKey?: string) =>
    (memo.personaKey || '') === (personaKey || '');

/** 一句記事整理乾淨：去引號、去開頭的日期（模型偶爾自己寫）、截長 */
export function cleanMemoText(raw: unknown): string {
    if (typeof raw !== 'string') return '';
    let text = raw.replace(/\s+/g, ' ').trim();
    text = text.replace(/^[「『"'“]+|[」』"'”]+$/g, '').trim();
    // 「12/24，」「2026-12-24 」「12月24日，」開頭的日期拿掉（日期另外存）
    text = text.replace(/^(?:\d{4}[-/年.])?\d{1,2}[-/月.]\d{1,2}日?\s*[，,、:：]?\s*/, '').trim();
    text = text.replace(/[。．.]+$/, '').trim();
    return Array.from(text).slice(0, MEMO_KEEP_CHARS).join('');
}

/** 一則訊息後面接的心聲（只有角色的回覆、有 metadata.innerState 才有） */
export function innerVoiceOf(m: Pick<Message, 'role' | 'metadata'>): string {
    if (m.role !== 'assistant') return '';
    const raw = (m.metadata as { innerState?: unknown } | undefined)?.innerState;
    if (typeof raw !== 'string') return '';
    const text = raw.replace(/\s+/g, ' ').trim();
    if (!text) return '';
    const chars = Array.from(text);
    return chars.length > INNER_VOICE_CHARS ? `${chars.slice(0, INNER_VOICE_CHARS).join('')}…` : text;
}

const KIND_SYNONYMS: Record<string, MemoKind> = {
    item: 'item', '東西': 'item', '東西的往來': 'item', '物品': 'item', '禮物': 'item',
    taste: 'taste', '喜好': 'taste', '禁忌': 'taste', '喜好與禁忌': 'taste', preference: 'taste', like: 'taste', dislike: 'taste',
    habit: 'habit', '習慣': 'habit',
    promise: 'promise', '約定': 'promise', '承諾': 'promise', '說過的話': 'promise', '答應的事': 'promise', '說過的話與答應的事': 'promise', quote: 'promise',
    people: 'people', '身邊的人': 'people', person: 'people', '人': 'people',
    past: 'past', '往事': 'past', history: 'past',
    thought: 'thought', '我想到的': 'thought', '想法': 'thought', '念頭': 'thought', idea: 'thought',
};

export function memoKindOf(raw: unknown, fallback: MemoKind = 'item'): MemoKind {
    if (typeof raw !== 'string') return fallback;
    const key = raw.trim().toLowerCase();
    return KIND_SYNONYMS[key] || KIND_SYNONYMS[raw.trim()] || fallback;
}

/** 字的兩兩一組（關鍵字比對用；拉丁字母照單字） */
function bigrams(text: string): Set<string> {
    const out = new Set<string>();
    const key = memoKey(text);
    const chars = Array.from(key);
    for (let i = 0; i + 1 < chars.length; i++) out.add(chars[i] + chars[i + 1]);
    if (chars.length === 1) out.add(chars[0]);
    return out;
}

/** 把名字拿掉再比（你、角色的名字幾乎每條都有，比了只是雜訊） */
function stripNames(text: string, names: ReadonlyArray<string>): string {
    let out = text || '';
    for (const name of names) {
        const n = (name || '').trim();
        if (Array.from(n).length >= 2) out = out.split(n).join(' ');
    }
    return out;
}

/** 記事的字在那段文字裡出現了幾組、佔幾成 */
export function memoKeywordOverlap(memoText: string, hay: Set<string>, names: ReadonlyArray<string> = []): { hits: number; ratio: number } {
    const grams = bigrams(stripNames(memoText, names));
    if (grams.size === 0) return { hits: 0, ratio: 0 };
    let hits = 0;
    for (const g of grams) if (hay.has(g)) hits++;
    return { hits, ratio: hits / grams.size };
}

export function bigramHay(texts: ReadonlyArray<string>, names: ReadonlyArray<string> = []): Set<string> {
    const hay = new Set<string>();
    for (const text of texts) for (const g of bigrams(stripNames(text, names))) hay.add(g);
    return hay;
}

// ─── 已經記得的小事（整理請求裡給模型比對） ─────────────

export interface KnownMemoRef {
    id: string;
    text: string;
    /** 給模型看的日期（照故事的時鐘換好） */
    date?: string;
    /** 好幾個人一起寫時：是誰的 */
    ownerId?: string;
}

export const KNOWN_MEMO_CAP = 80;
export const KNOWN_MEMO_CAP_MULTI = 40;

/**
 * 挑出這次整理要附上的已有記事：只看這條線、還是這樣的；釘起來的先放，再放跟這段原文有字詞重疊的，再放最近的。
 */
export function pickKnownMemos(
    memos: ReadonlyArray<MemoryMemo>,
    windowText: string,
    opts: { personaKey?: string; cap?: number; names?: ReadonlyArray<string> } = {},
): MemoryMemo[] {
    const cap = opts.cap ?? KNOWN_MEMO_CAP;
    const pool = memos.filter(m => m.status === 'active' && sameMemoLine(m, opts.personaKey));
    if (pool.length <= cap) return [...pool].sort((a, b) => a.at - b.at);
    const hay = bigramHay([windowText], opts.names);
    const scored = pool.map(m => ({ m, overlap: memoKeywordOverlap(m.text, hay, opts.names) }));
    scored.sort((a, b) => {
        if (!!a.m.pinned !== !!b.m.pinned) return a.m.pinned ? -1 : 1;
        const ah = a.overlap.hits >= 2 ? a.overlap.ratio : 0;
        const bh = b.overlap.hits >= 2 ? b.overlap.ratio : 0;
        if (ah !== bh) return bh - ah;
        return b.m.at - a.m.at;
    });
    return scored.slice(0, cap).map(s => s.m).sort((a, b) => a.at - b.at);
}

/** 「你已經記得的小事」那一段（K 編號照清單順序） */
export function buildKnownMemosBlock(known: ReadonlyArray<KnownMemoRef>, owners?: ReadonlyArray<{ id: string; name: string }>): string {
    if (known.length === 0) return '';
    const line = (k: KnownMemoRef, i: number) => `K${i}. ${k.date ? `[${k.date}] ` : ''}${k.text}`;
    if (!owners || owners.length <= 1) {
        return `\n## 你已經記得的小事（記事）\n${known.map(line).join('\n')}\n`;
    }
    const nameOf = (id?: string) => owners.find(o => o.id === id)?.name || '';
    return `\n## 每個人已經記得的小事（記事）\n${known.map((k, i) => `${nameOf(k.ownerId) ? `（${nameOf(k.ownerId)}）` : ''}${line(k, i)}`).join('\n')}\n`;
}

// ─── 寫記事的規則 ──────────────────────────────────────

export interface MemoRuleOptions {
    userLabel: string;
    /** 回覆後面帶了〔心聲〕 */
    innerVoice?: boolean;
    /** 有附「已經記得的小事」 */
    hasKnown?: boolean;
    /** 好幾個人一起寫：每條帶 who */
    owners?: ReadonlyArray<string>;
}

/** 七種記事的說明（整理時的規則、長按「記到記事牆」幫寫一句共用同一份） */
export function memoKindRuleLines(user: string, me = '我自己'): string[] {
    return [
        `- item 東西的往來：誰給了誰、借了、還了、弄丟了什麼（例：我把絕版相框交給${user}）`,
        `- taste 喜好與禁忌：喜歡、討厭、不吃、過敏、怕什麼（例：${user}不喜歡吃海鮮）`,
        `- habit 習慣：固定會做的事、小動作、口頭禪`,
        `- promise 說過的話與答應的事：約定、承諾、值得記住的一句原話`,
        `- people 身邊的人：家人、朋友、同事、寵物的名字、身分、近況`,
        `- past 往事：故事開始以前的經歷`,
        `- thought 我想到的：${me}心裡的打算、懷疑、決定、想問又沒問的事`,
    ];
}

export function buildMemoRules(opts: MemoRuleOptions): string {
    const user = opts.userLabel || '用戶';
    const multi = !!opts.owners && opts.owners.length > 0;
    const me = multi ? 'who 那一位自己' : '我自己';
    const lines = [
        `## 記事（一句話的小事）`,
        ``,
        `除了記憶，也把這段對話裡值得記下的**小事**寫成記事，放在同一個 JSON 陣列裡。記憶寫一整件事的經過；記事只抓一個具體的點，之後聊到相關的事時用得上。種類（kind）：`,
        ...memoKindRuleLines(user, me),
        ``,
        `寫法：`,
        `- 一句話，${MEMO_MAX_CHARS} 字以內。不寫日期（系統會照那則訊息補上），也不寫「今天、昨天、最近」。`,
        multi
            ? `- who 寫這條是誰的記事；用 who 那一位的「我」寫，別人寫名字，${user}寫「${user}」。每個人只寫他自己看到、聽到、知道的；thought 只能寫 who 自己的念頭。`
            : `- 我自己寫「我」，別人寫名字，${user}寫「${user}」。`,
        `- 一條只寫一個點。同一件事已經寫成記憶了，裡面的小事照樣抽出來寫成記事。`,
        `- 有就寫，沒有就不寫。不要為了湊數寫籠統的心情（「我很開心」不是記事）。一場常見 0–5 條，事情多就多寫。`,
        `- about 寫這條主要是關於誰（"我"、"${user}"或別人的名字）；people 寫句子裡另外提到的人。`,
        `- from 寫這件事出現在哪一則（訊息前面的編號，例如 "M12"）。`,
    ];
    if (opts.innerVoice) {
        lines.push(`- 有些回覆後面接著〔心聲〕：那是我當時沒說出口的念頭，只拿來寫 thought（我想到的）記事。記憶照舊只寫實際發生、說出口的事，不能因為心聲裡寫了就當成說過、做過。`);
    }
    if (opts.hasKnown) {
        lines.push(`- 上面「已經記得的小事」裡已經有、而且沒有變的，不要再寫。變了（不再是這樣、做到了、改主意了）就寫新的一條，加 "replaces": "K3" 指出換掉哪一條。`);
    }
    lines.push(
        ``,
        `記事的格式（跟記憶寫在同一個陣列裡）：`,
        multi
            ? `{"who": "${opts.owners![0]}", "memo": "我把絕版相框交給${user}", "kind": "item", "about": "我", "people": ["${user}"], "scene": "S2", "from": "M14"}`
            : `{"memo": "我把絕版相框交給${user}", "kind": "item", "about": "我", "people": ["${user}"], "scene": "S2", "from": "M14"}`,
    );
    return lines.join('\n');
}

// ─── 解析 ──────────────────────────────────────────────

/** 回覆裡的記事項 */
export const isMemoItem = (item: any): boolean => !!(item && typeof item.memo === 'string' && item.memo.trim());

export interface MemoPerson {
    id: string;
    name: string;
    aliases?: string[] | null;
}

export interface MemoParseContext {
    charId: string;
    charName: string;
    charAliases?: ReadonlyArray<string> | null;
    userLabel: string;
    userAliases?: ReadonlyArray<string> | null;
    /** 這次請求的訊息（[M#] 照這個排） */
    messages: ReadonlyArray<Message>;
    scenes: ReadonlyArray<MemoryScene>;
    people?: ReadonlyArray<MemoPerson>;
    /** 故事的時鐘（記 storyDateKey） */
    timeOf?: (m: Message) => number;
    /** 這次附上的已有記事（K 編號照這個排） */
    known?: ReadonlyArray<KnownMemoRef>;
    now?: number;
}

export interface ParsedMemo {
    memo: MemoryMemo;
    /** replaces 對到的那條（已有記事的 id） */
    replacesId?: string;
}

function sceneOfItem(item: any, ctx: MemoParseContext, viaMessage?: Message): MemoryScene | undefined {
    const raw = item?.scene;
    const idx = raw === undefined || raw === null ? 0 : parseInt((/(\d+)/.exec(String(raw)) || [])[1] || '0', 10);
    const byIndex = idx > 0 ? ctx.scenes.find(sc => sc.index === idx) : undefined;
    if (byIndex) return byIndex;
    if (viaMessage) {
        const hit = ctx.scenes.find(sc => sc.messages.includes(viaMessage));
        if (hit) return hit;
    }
    return ctx.scenes.length === 1 ? ctx.scenes[0] : undefined;
}

/** 從模型回覆裡讀出記事（不是記事的項目略過）；時間、來源、提到的人在這裡照本機原文回填 */
export function parseMemoItems(items: ReadonlyArray<any>, ctx: MemoParseContext): ParsedMemo[] {
    const now = ctx.now ?? Date.now();
    const selfKeys = new Set([ctx.charName, ...(ctx.charAliases || []), '我', '自己', '我自己'].map(personKey).filter(Boolean));
    const userKeys = new Set([ctx.userLabel, ...(ctx.userAliases || []), '你', '用戶', '用户'].map(personKey).filter(Boolean));
    const out: ParsedMemo[] = [];
    const seen = new Set<string>();

    const resolveName = (raw: unknown): { subject: MemoSubject; id?: string; name?: string } | null => {
        const name = typeof raw === 'string' ? raw.trim().slice(0, 40) : '';
        if (!name) return null;
        const key = personKey(name);
        if (selfKeys.has(key)) return { subject: 'self' };
        if (userKeys.has(key)) return { subject: 'user' };
        const hit = ctx.people?.length ? matchPerson(name, ctx.people) : null;
        if (hit) return hit.id === ctx.charId ? { subject: 'self' } : { subject: 'other', id: hit.id };
        return { subject: 'other', name };
    };

    for (const item of items) {
        if (!isMemoItem(item)) continue;
        const text = cleanMemoText(item.memo);
        if (Array.from(memoKey(text)).length < 2) continue;
        const key = memoKey(text);
        if (seen.has(key)) continue;

        const fromRaw = typeof item.from === 'string' ? item.from.trim() : typeof item.from === 'number' ? `M${item.from}` : '';
        const fromIdx = /^M?(\d+)$/i.test(fromRaw) ? parseInt(fromRaw.replace(/^M/i, ''), 10) : -1;
        const fromMsg = fromIdx >= 0 && fromIdx < ctx.messages.length ? ctx.messages[fromIdx] : undefined;
        const scene = sceneOfItem(item, ctx, fromMsg);

        const aboutIds: string[] = [];
        const aboutNames: string[] = [];
        const addPerson = (p: { id?: string; name?: string } | null) => {
            if (!p) return;
            if (p.id && !aboutIds.includes(p.id)) aboutIds.push(p.id);
            else if (p.name && !aboutNames.some(n => personKey(n) === personKey(p.name))) aboutNames.push(p.name);
        };
        const main = resolveName(item.about);
        let kind = memoKindOf(item.kind);
        let subject: MemoSubject;
        if (main) {
            subject = main.subject;
            if (main.subject === 'other') addPerson(main);
        } else if (kind === 'thought' || /^我/.test(text)) {
            subject = 'self';
        } else if ([ctx.userLabel, ...(ctx.userAliases || [])].some(n => n && text.includes(n))) {
            subject = 'user';
        } else {
            subject = 'other';
        }
        if (kind === 'thought') subject = 'self';
        if (Array.isArray(item.people)) {
            for (const raw of item.people) {
                const p = resolveName(raw);
                if (p && p.subject === 'other') addPerson(p);
                if (aboutIds.length + aboutNames.length >= 8) break;
            }
        }
        if (kind === 'people' && subject === 'self') kind = 'past';

        const timed = (m?: Message) => !!m && Number.isFinite(m.timestamp) && m.timestamp > 0;
        const sceneMsgs = (scene?.messages || []).filter(timed);
        const anchor = timed(fromMsg) ? fromMsg! : sceneMsgs[sceneMsgs.length - 1] || [...ctx.messages].reverse().find(timed);
        const at = anchor ? anchor.timestamp : (scene?.end || scene?.start || now);

        const memo: MemoryMemo = {
            id: newMemoId(),
            charId: ctx.charId,
            text,
            kind,
            subject,
            at,
            status: 'active',
            origin: 'extraction',
            createdAt: now,
            updatedAt: now,
        };
        if (aboutIds.length) memo.aboutIds = aboutIds;
        if (aboutNames.length) memo.aboutNames = aboutNames;
        if (anchor && ctx.timeOf) memo.storyDateKey = getLocalDateKey(new Date(ctx.timeOf(anchor)));
        if (scene) {
            const source: MemoSource = { kind: scene.kind };
            if (scene.label) source.label = scene.label;
            if (scene.refId) source.refId = scene.refId;
            const msgId = timed(fromMsg) ? fromMsg!.id : undefined;
            if (msgId !== undefined && Number.isFinite(msgId) && msgId > 0) source.messageId = msgId;
            memo.source = source;
        } else if (fromMsg && Number.isFinite(fromMsg.id) && fromMsg.id > 0) {
            memo.source = { kind: 'chat', messageId: fromMsg.id };
        }

        let replacesId: string | undefined;
        if (typeof item.replaces === 'string' && ctx.known?.length) {
            const idx = parseInt(item.replaces.replace(/^K/i, ''), 10);
            if (idx >= 0 && idx < ctx.known.length) replacesId = ctx.known[idx].id;
        }
        seen.add(key);
        out.push(replacesId ? { memo, replacesId } : { memo });
    }
    return out;
}

// ─── 存之前的本機查重 ──────────────────────────────────

/** 跟已有的（同一個角色、同一條線、還是這樣的）一模一樣就不存 */
export function dropKnownDuplicates(parsed: ReadonlyArray<ParsedMemo>, existing: ReadonlyArray<MemoryMemo>): ParsedMemo[] {
    const keysByLine = new Map<string, Set<string>>();
    // 補齊過往（origin 'backfill'）讀的是以前的事：跟已經被換掉的那幾條一樣也不再寫（不然舊的樣子又回到牆上）
    const lineKeys = (charId: string, personaKey: string | undefined, withChanged: boolean) => {
        const k = `${charId}::${personaKey || ''}::${withChanged ? 'all' : 'active'}`;
        let set = keysByLine.get(k);
        if (!set) {
            set = new Set(existing
                .filter(m => m.charId === charId && (withChanged || m.status === 'active') && sameMemoLine(m, personaKey))
                .map(m => memoKey(m.text)));
            keysByLine.set(k, set);
        }
        return set;
    };
    const out: ParsedMemo[] = [];
    for (const p of parsed) {
        const backfill = p.memo.origin === 'backfill';
        const key = memoKey(p.memo.text);
        if (lineKeys(p.memo.charId, p.memo.personaKey, backfill).has(key)) continue;
        // 這一批裡自己重複的：兩種清單都記上
        lineKeys(p.memo.charId, p.memo.personaKey, false).add(key);
        lineKeys(p.memo.charId, p.memo.personaKey, true).add(key);
        out.push(p);
    }
    return out;
}

/**
 * 換掉一條舊的時，誰才是現在的樣子（補齊過往讀的是以前的事，plans/memory-memos.md 第 3 批）：
 * 新寫的那件事比舊的那條早（`at` 比較小），舊的那條才是後來的樣子——新的這條掛在它底下當「以前」，舊的不動。
 * 手寫的一律算現在的。
 */
export function replacedIsNewer(next: Pick<MemoryMemo, 'at' | 'origin'>, old: Pick<MemoryMemo, 'at'>): boolean {
    return next.origin !== 'manual' && Number.isFinite(next.at) && Number.isFinite(old.at) && next.at < old.at;
}

/** 向量相似度到這裡、又是同一個人的同一種事，當成同一條 */
export const MEMO_VECTOR_DUP = 0.95;

// ─── 召回挑選 ──────────────────────────────────────────

export const MEMO_RECALL_MATCH_MAX = 8;
export const MEMO_RECALL_PERSON_EACH = 3;
export const MEMO_RECALL_PERSON_MAX = 6;
export const MEMO_RECALL_PINNED_MAX = 8;
export const MEMO_RECALL_RECENT_MAX = 3;
export const MEMO_RECALL_RECENT_DAYS = 3;
export const MEMO_RECALL_MAX = 16;
/** 向量相似度到這裡才算跟這一輪有關 */
export const MEMO_MATCH_MIN_COS = 0.5;

export type MemoRecallWhy = 'pinned' | 'person' | 'match' | 'recent';

export interface MemoRecallInput {
    memos: ReadonlyArray<MemoryMemo>;
    /** memoId → 向量（只放跟這次查詢同一個模型、同維度的） */
    vectors?: ReadonlyMap<string, ArrayLike<number>>;
    queryVectors?: ReadonlyArray<ArrayLike<number>>;
    queryTexts: ReadonlyArray<string>;
    /** 這一輪提到的人 */
    mentionedIds?: ReadonlyArray<string>;
    /** 現在這條線（沒有＝主線） */
    personaKey?: string;
    /** 關鍵字比對時拿掉的名字（你、角色自己） */
    names?: ReadonlyArray<string>;
    now: number;
}

export interface MemoRecallPick {
    memo: MemoryMemo;
    why: MemoRecallWhy;
}

function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number {
    if (a.length !== b.length || a.length === 0) return 0;
    let dot = 0, na = 0, nb = 0;
    for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
    return na > 0 && nb > 0 ? dot / Math.sqrt(na * nb) : 0;
}

/** 這一輪要帶哪幾條記事（四條來源合起來去重，照日期由舊到新） */
export function selectMemosForRecall(input: MemoRecallInput): MemoRecallPick[] {
    const active = input.memos.filter(m => m.status === 'active');
    if (active.length === 0) return [];
    const picked = new Map<string, MemoRecallPick>();
    const keys = new Set<string>();
    const add = (memo: MemoryMemo, why: MemoRecallWhy) => {
        if (picked.has(memo.id) || picked.size >= MEMO_RECALL_MAX) return;
        const key = memoKey(memo.text);
        if (keys.has(key)) return;
        keys.add(key);
        picked.set(memo.id, { memo, why });
    };
    const newestFirst = (list: MemoryMemo[]) => [...list].sort((a, b) => b.at - a.at);

    // 1. 釘起來的
    newestFirst(active.filter(m => m.pinned)).slice(0, MEMO_RECALL_PINNED_MAX).forEach(m => add(m, 'pinned'));

    // 2. 照人找
    const mentioned = [...new Set(input.mentionedIds || [])];
    let personCount = 0;
    for (const id of mentioned) {
        if (personCount >= MEMO_RECALL_PERSON_MAX) break;
        const hits = newestFirst(active.filter(m => m.aboutIds?.includes(id))).slice(0, MEMO_RECALL_PERSON_EACH);
        for (const m of hits) {
            if (personCount >= MEMO_RECALL_PERSON_MAX) break;
            const before = picked.size;
            add(m, 'person');
            if (picked.size > before) personCount++;
        }
    }

    // 3. 跟這一輪有關的
    const hay = bigramHay(input.queryTexts, input.names);
    const queryVectors = input.queryVectors || [];
    const scored: { m: MemoryMemo; score: number }[] = [];
    for (const m of active) {
        const vec = input.vectors?.get(m.id);
        let cos = 0;
        if (vec) for (const q of queryVectors) cos = Math.max(cos, cosine(vec, q));
        const kw = memoKeywordOverlap(m.text, hay, input.names);
        const kwHit = kw.hits >= 2 && kw.ratio >= 0.25;
        if (cos < MEMO_MATCH_MIN_COS && !kwHit) continue;
        scored.push({ m, score: cos + (kwHit ? 0.3 * kw.ratio + 0.1 : 0) });
    }
    scored.sort((a, b) => b.score - a.score || b.m.at - a.m.at);
    let matchCount = 0;
    for (const s of scored) {
        if (matchCount >= MEMO_RECALL_MATCH_MAX) break;
        const before = picked.size;
        add(s.m, 'match');
        if (picked.size > before) matchCount++;
    }

    // 4. 最近記下的（現在這條線）
    const since = input.now - MEMO_RECALL_RECENT_DAYS * 24 * 60 * 60 * 1000;
    newestFirst(active.filter(m => sameMemoLine(m, input.personaKey) && m.at >= since))
        .slice(0, MEMO_RECALL_RECENT_MAX)
        .forEach(m => add(m, 'recent'));

    return [...picked.values()].sort((a, b) => a.memo.at - b.memo.at);
}

// ─── 召回那一段 ────────────────────────────────────────

export interface MemoBlockOptions {
    /** 找「以前是這樣」用的全部記事（含 changed） */
    all?: ReadonlyArray<MemoryMemo>;
    /** 一條記事的時刻換成故事裡的時刻（沒給照現實） */
    storyAt?: (memo: MemoryMemo) => number;
    /** 故事裡的現在 */
    now: number;
    /** 別條線的記事標什麼（同一條線回空字串） */
    lineLabel?: (memo: MemoryMemo) => string;
}

export const MEMO_BLOCK_HEADING = '### 你記得的小事（記事牆）';

/** 召回裡的記事那一段；沒有就是空字串（記憶宮殿那段一字不差） */
export function formatMemoBlock(picks: ReadonlyArray<MemoRecallPick>, opts: MemoBlockOptions): string {
    if (picks.length === 0) return '';
    const previousOf = (memo: MemoryMemo) => (opts.all || [])
        .filter(m => m.changedTo === memo.id)
        .sort((a, b) => (b.changedAt || 0) - (a.changedAt || 0))[0];
    const lines = picks.map(({ memo }) => {
        const at = opts.storyAt ? opts.storyAt(memo) : memo.at;
        const label = opts.lineLabel?.(memo) || '';
        const prev = previousOf(memo);
        return `- [${formatMemoryDateWithDistance(at, opts.now)}]${label ? ` ${label}` : ''} ${memo.text}${prev ? `（以前：${prev.text}）` : ''}${memo.kind === 'thought' ? '〔我想到的〕' : ''}`;
    });
    return `${MEMO_BLOCK_HEADING}\n（你自己記下的小事，當背景就好：不用特地提起，也不要一條條複述；聊到相關的事時自然記得就好。前面的日期是那件事的時間，不是你們上次說話的時間。）\n${lines.join('\n')}`;
}

/** 記憶宮殿那段後面接上記事那段（任一邊空的就只回另一邊） */
export function joinMemoBlock(palace: string, memoBlock: string): string {
    if (!memoBlock) return palace;
    if (!palace) return memoBlock;
    return `${palace}\n\n${memoBlock}`;
}

/** 牆上、已有清單用的短日期：今年 M/D，不是今年 YYYY/M/D */
export function memoShortDate(ms: number, nowMs: number): string {
    const d = new Date(ms);
    const now = new Date(nowMs);
    if (Number.isNaN(d.getTime())) return '';
    return d.getFullYear() === now.getFullYear()
        ? `${d.getMonth() + 1}/${d.getDate()}`
        : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}
