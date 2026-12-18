/**
 * 拾光片段的 App 那半（plans/bond-moments-v2.md）：讀這條線的對話、分天、請角色寫、落庫；
 * 一鍵補全是模組層級的工作（離開頁面也繼續、能訂閱進度、能停）；每日總結寫好時自動寫那一天。
 * 純邏輯在 utils/bond/fragment.ts。
 */
import type { APIConfig, BondEntry, BondSource, CharacterProfile, GroupProfile, MemoryFragment, Message, MomentPost, UserProfile } from '../../types';
import type { ResolvedSpace } from './space';
import { resolveSpace } from './space';
import { DB } from '../../utils/db';
import { ContextBuilder } from '../../utils/context';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { extractContent, safeFetchJson } from '../../utils/safeApi';
import { bondFinalLock } from '../../utils/bond/prompt';
import { requestEssay } from '../../utils/bond/essay';
import { messagePlainText } from '../../utils/bond/collect';
import {
    buildFragmentBatchPrompt, buildFragmentPrompt, dayWorthWriting, FRAGMENT_PART_LIMIT, planFragmentBatches, type FragmentPick, fragmentsOfDay, fragmentTagsFor, fragmentTranscript, groupByDay, isFragment, isPlaceholderQuote, nearDuplicate, newFragmentEntry,
    parseFragmentPick, pendingDays, splitParts,
} from '../../utils/bond/fragment';
import { formatEventDate } from '../../utils/bond/eventDate';
import { bondEntriesOf } from '../../utils/bond/entryRegistry';
import { deleteBondEntries, saveBondEntries } from '../../utils/bond/entries';
import { bondOrBlank, updateBond } from '../../utils/bond/store';
import { isBondOpen } from '../../utils/bond/openState';
import { bondIdForChar, pairBondId } from '../../utils/bond/model';
import { lineFor, lineKey, lineView, withLineFields } from '../../utils/chatLine';
import { pairLineId, pairSpeakerOf } from '../../utils/pairLine';
import {
    dedupePosts, dialogueMaterials, innerMaterials, lifeMaterials, materialsBlock, mentionNames, mentionsAny, momentMaterials, numberMaterials,
    type FragmentMaterial,
} from '../../utils/bond/fragmentSources';
import { memberVisibleGroupMessages, userMessageKey } from '../../utils/groupChat/presence';
import { makeChatClock, makeDateClock } from '../../utils/dateStoryTime';
import { getLocalDateKey } from '../../utils/localDate';
import { nowInTimeZone, resolveCharTimeZone } from '../../utils/timezone';
import { isOnStage } from '../../utils/castRole';
import { trackEvent } from '../../utils/analytics';
import { dateCentralIdOf, isDateMirror, witnessedBy } from '../../utils/meetingCastMeta';

// ─── 讀對話、分天 ─────────────────────────────────────────

export interface FragmentPart {
    from: 'chat' | 'date';
    /** 私聊／角色私聊是那條線的 key；見面是那場的 id */
    lineId: string;
    storyId?: string;
    /** 見面那場的主角（多人見面裡這個角色是被找來的時候，跳回原文要開主角那場） */
    hostId?: string;
    messages: Message[];
    timeOf: (ts: number) => string;
}

export interface FragmentDayUnit {
    dayKey: string;
    /** 私聊、見面（角色之間：他們的私聊）；只有其他角度的日子是空的 */
    parts: FragmentPart[];
    /** 其他角度的素材（群聊、私下提起、朋友圈、心聲；TA 的一天寫的時候才讀） */
    materials: Omit<FragmentMaterial, 'ref'>[];
    /** 這天總共幾則（給清單顯示） */
    count: number;
}

const pad = (n: number) => String(n).padStart(2, '0');

/** 時間戳 → 故事時鐘的日期 key 與 'HH:MM'（私聊照私聊時鐘、見面照那場的時鐘、角色私聊照真實） */
function clockOf(space: ResolvedSpace, kind: 'chat' | 'date' | 'pair', story?: Parameters<typeof makeDateClock>[1]): { dayOf: (ts: number) => string; timeOf: (ts: number) => string } {
    const at = (ts: number): Date => {
        if (kind === 'pair' || !space.view) return new Date(ts);
        const view = space.view;
        const clock = kind === 'date' ? makeDateClock(view, story) : makeChatClock(view);
        return nowInTimeZone(resolveCharTimeZone(view), new Date(clock && !clock.off ? clock.map(ts) : ts));
    };
    return {
        dayOf: ts => getLocalDateKey(at(ts)),
        timeOf: ts => { const d = at(ts); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; },
    };
}

const said = (m: Message) => m.type !== 'system' && !!messagePlainText(m).trim();

/** 一個來源的比對鍵：同一則訊息（私聊、見面、群聊、角色私聊都是訊息 id）、同一篇朋友圈 */
function sourceKey(src: BondSource): string {
    if (src.type === 'message' || src.type === 'date' || src.type === 'group') return src.messageIds[0] ? `m:${src.messageIds[0]}` : '';
    if (src.type === 'moment') return `p:${src.postId}`;
    return '';
}

type Mat = Omit<FragmentMaterial, 'ref'>;

const charNames = (c: Pick<CharacterProfile, 'name' | 'aliases'>) => mentionNames([c.name, ...(c.aliases || [])]);

/** 群聊、TA 私下跟別人提起、朋友圈：這段關係每一天的素材（plans/bond-moments-v2.md「多角度」） */
async function collectMaterials(space: ResolvedSpace, clock: { dayOf: (ts: number) => string; timeOf: (ts: number) => string }): Promise<Map<string, Mat[]>> {
    const byDay = new Map<string, Mat[]>();
    const push = (day: string, list: Mat[]) => { if (!list.length) return; const cur = byDay.get(day); if (cur) cur.push(...list); else byDay.set(day, [...list]); };
    const isPair = space.kind === 'pair';
    const a = space.char;
    const b = space.other;
    const [characters, groups, posts] = await Promise.all([
        DB.getAllCharacters().catch(() => [] as CharacterProfile[]),
        DB.getGroups().catch(() => [] as GroupProfile[]),
        DB.getAllMomentPosts().catch(() => [] as MomentPost[]),
    ]);
    const nameOfId = (id: string | undefined) => characters.find(c => c.id === id)?.name;
    const key = space.personaKey;
    // 沒有身份卡鍵（舊資料）就當主線；舊訊息、舊貼文沒記卡的算主線那張
    const isPrimary = !key || key === a.primaryPersonaKey;
    const youNames = isPair ? [] : mentionNames([space.leftName, ...((space.user as UserProfile | undefined)?.aliases || [])]);
    const aNames = charNames(a);
    const bNames = b ? charNames(b) : [];
    const byDayOf = (msgs: Message[]) => {
        const map = new Map<string, Message[]>();
        for (const m of [...msgs].sort((x, y) => x.id - y.id)) { const k = clock.dayOf(m.timestamp); const l = map.get(k); if (l) l.push(m); else map.set(k, [m]); }
        return map;
    };

    // 群聊：身份卡 × 角色＝角色在群裡、你（這張卡）那天說過話或有人提到你；角色之間＝兩人都在的群
    for (const g of groups) {
        const members = g.members || [];
        if (!members.includes(a.id) || (isPair && (!b || !members.includes(b.id)))) continue;
        const msgs = memberVisibleGroupMessages((await DB.getGroupMessages(g.id).catch(() => [] as Message[])).filter(said), false);
        if (!msgs.length) continue;
        const isYou = (m: Message) => !isPair && m.role === 'user' && (!key || userMessageKey(m, isPrimary ? key : '\u0000') === key);
        const nameOf = (m: Message) => m.role === 'user' ? (isYou(m) ? space.leftName : '群友') : (nameOfId(m.charId) || String(m.metadata?.senderName || '某人'));
        const speakerIdOf = (m: Message) => isYou(m) ? 'user' : (m.charId === a.id || (b && m.charId === b.id)) ? m.charId! : nameOf(m);
        for (const [day, list] of byDayOf(msgs)) {
            let isHit: (m: Message) => boolean;
            if (isPair) {
                const aSpoke = list.some(m => m.charId === a.id);
                const bSpoke = list.some(m => m.charId === b!.id);
                isHit = m => (m.charId === a.id && mentionsAny(messagePlainText(m), bNames)) || (m.charId === b!.id && mentionsAny(messagePlainText(m), aNames))
                    || (aSpoke && bSpoke && (m.charId === a.id || m.charId === b!.id));
            } else {
                isHit = m => isYou(m) || (m.role !== 'user' && mentionsAny(messagePlainText(m), youNames));
            }
            push(day, dialogueMaterials({
                angle: 'group', context: `群「${g.name}」`, msgs: list, isHit, nameOf, speakerIdOf, timeOf: clock.timeOf, radius: isPair ? 0 : 1,
                sourceOf: (m, snippet) => ({ type: 'group', groupId: g.id, messageIds: [m.id], snippet, at: m.timestamp }),
            }));
        }
    }

    // TA 私下跟別人提起你（角色之間：各自跟第三人提起對方）
    const asideOf = async (self: CharacterProfile, about: string[], exclude: string[]) => {
        if (!about.length) return;
        for (const x of characters) {
            if (x.id === self.id || exclude.includes(x.id)) continue;
            const lineId = pairLineId(self.id, x.id);
            const msgs = (await DB.getMessagesByCharId(lineId, true).catch(() => [] as Message[])).filter(said);
            if (!msgs.length) continue;
            const nameOf = (m: Message) => (pairSpeakerOf(m) === self.id ? self.name : x.name);
            for (const [day, list] of byDayOf(msgs)) {
                push(day, dialogueMaterials({
                    angle: 'aside', context: `跟${x.name}私聊`, msgs: list, nameOf, timeOf: clock.timeOf,
                    isHit: m => mentionsAny(messagePlainText(m), about),
                    speakerIdOf: m => (pairSpeakerOf(m) === self.id ? self.id : x.name),
                    sourceOf: (m, snippet) => ({ type: 'message', lineId, messageIds: [m.id], snippet, at: m.timestamp }),
                }).map(mat => ({ ...mat, ownerId: self.id })));
            }
        }
    };
    if (isPair) {
        await asideOf(a, bNames, [b!.id]);
        await asideOf(b!, aNames, [a.id]);
    } else {
        await asideOf(a, youNames, []);
    }

    // 朋友圈
    const isA = (x: MomentPost['author']) => x.kind === 'character' && x.id === a.id;
    const isB = isPair
        ? (x: MomentPost['author']) => x.kind === 'character' && x.id === b!.id
        : (x: MomentPost['author']) => x.kind === 'user' && (x.personaKey && key ? x.personaKey === key : isPrimary);
    // 同一個人發了內容一樣的貼文（自動發文、舊資料搬家會重複）只留最早那篇
    const relevant = dedupePosts(posts.filter(p => isA(p.author) || isB(p.author)));
    const days = new Set<string>();
    for (const p of relevant) { days.add(clock.dayOf(p.createdAt)); for (const c of p.comments || []) days.add(clock.dayOf(c.at)); }
    for (const day of days) {
        push(day, momentMaterials({
            posts: relevant, dayKey: day, dayOf: clock.dayOf, timeOf: clock.timeOf, isSelf: isA, isOther: isB,
            selfName: a.name, otherName: isPair ? b!.name : space.leftName, needOther: isPair,
        }));
    }
    return byDay;
}

/** 這段關係所有值得寫的日子（舊到新）：有私聊／見面，或有其他角度的素材 */
export async function listFragmentDays(space: ResolvedSpace): Promise<FragmentDayUnit[]> {
    const byDay = new Map<string, { parts: FragmentPart[]; materials: Mat[] }>();
    const slot = (dayKey: string) => { let v = byDay.get(dayKey); if (!v) { v = { parts: [], materials: [] }; byDay.set(dayKey, v); } return v; };
    let mainClock: { dayOf: (ts: number) => string; timeOf: (ts: number) => string };
    if (space.kind === 'pair') {
        const msgs = (await DB.getMessagesByCharId(space.id, true)).filter(said);
        mainClock = clockOf(space, 'pair');
        for (const d of groupByDay(msgs, mainClock.dayOf)) {
            if (dayWorthWriting(d.messages, true)) slot(d.dayKey).parts.push({ from: 'chat', lineId: space.id, messages: d.messages, timeOf: mainClock.timeOf });
        }
    } else {
        const line = lineFor(space.char, space.personaKey);
        const lineId = lineKey(line);
        // 多人見面裡這個角色沒在場的段落（主角線上的正本）當沒發生（plans/meeting-merge.md）
        const all = (await DB.getMessagesByCharId(line, true)).filter(said).filter(m => witnessedBy(m));
        const chat = all.filter(m => !m.metadata?.dateStoryId);
        mainClock = clockOf(space, 'chat');
        for (const d of groupByDay(chat, mainClock.dayOf)) {
            if (dayWorthWriting(d.messages)) slot(d.dayKey).parts.push({ from: 'chat', lineId, messages: d.messages, timeOf: mainClock.timeOf });
            // 心聲跟著私聊那天（回覆上記的 metadata.innerState）
            const inner = innerMaterials(d.messages, mainClock.timeOf);
            if (inner.length) slot(d.dayKey).materials.push(...inner);
        }
        const storyIds = [...new Set(all.map(m => m.metadata?.dateStoryId).filter((x): x is string => typeof x === 'string' && !!x))];
        for (const storyId of storyIds) {
            const story = await DB.getDateStory(storyId).catch(() => undefined);
            const c = clockOf(space, 'date', story);
            for (const d of groupByDay(all.filter(m => m.metadata?.dateStoryId === storyId), c.dayOf)) {
                if (dayWorthWriting(d.messages)) slot(d.dayKey).parts.push({ from: 'date', lineId, storyId, ...(story && story.charId !== space.char.id ? { hostId: story.charId } : {}), messages: d.messages, timeOf: c.timeOf });
            }
        }
    }
    try {
        for (const [day, mats] of await collectMaterials(space, mainClock)) slot(day).materials.push(...mats);
    } catch (e) {
        console.warn('[拾光] 其他角度的素材沒讀到，只看對話', e);
    }
    return [...byDay.entries()]
        .filter(([, v]) => v.parts.length || v.materials.some(m => m.angle !== 'inner'))
        .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
        .map(([dayKey, v]) => ({ dayKey, parts: v.parts, materials: v.materials, count: v.parts.reduce((s, p) => s + p.messages.length, 0) + v.materials.length }));
}

/** TA 的一天（日程＋獨白）：寫那天的時候才讀；角色之間只留跟對方有關的 */
async function lifeOf(space: ResolvedSpace, dayKey: string): Promise<Mat[]> {
    const atOf = (hhmm: string) => { const t = new Date(`${dayKey}T${/^\d{1,2}:\d{2}$/.test(hhmm) ? hhmm.padStart(5, '0') : '12:00'}:00`).getTime(); return Number.isFinite(t) ? t : Date.parse(dayKey); };
    const one = async (self: CharacterProfile, other?: CharacterProfile): Promise<Mat[]> => {
        const schedule = await DB.getDailySchedule(self.id, dayKey).catch(() => null);
        const names = other ? charNames(other) : [];
        return lifeMaterials({
            schedule, context: other ? `${self.name}的一天` : 'TA 的一天', atOf,
            ...(other ? { onlyIf: (text: string, slot?: { participants?: Array<{ id?: string }> }) => mentionsAny(text, names) || !!slot?.participants?.some(p => p.id === other.id) } : {}),
        }).map(m => ({ ...m, ownerId: self.id }));
    };
    if (space.kind === 'pair') return [...await one(space.char, space.other), ...await one(space.other!, space.char)];
    return one(space.char);
}

// ─── 寫一天 ─────────────────────────────────────────

/** 一段最多挑幾則：聊得越多可以多挑一點 */
const maxFor = (n: number) => Math.max(1, Math.min(4, Math.ceil(n / 25)));

async function askPair(space: ResolvedSpace, prompt: string, apiConfig: APIConfig, signal?: AbortSignal, maxTokens = 1500): Promise<string> {
    const a = space.char; const b = space.other!;
    const api = resolveCharacterChatApi(a, apiConfig);
    if (!api.baseUrl || !api.apiKey) throw new Error('還沒設定 API');
    const system = `${ContextBuilder.buildRoleSettingsContext(a, { skipMemories: true })}\n\n${ContextBuilder.buildRoleSettingsContext(b, { skipMemories: true })}`;
    const lock = bondFinalLock(space.bond, b.name);
    const data = await safeFetchJson(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey}` },
        body: JSON.stringify({
            model: api.model,
            messages: [{ role: 'system', content: system }, { role: 'user', content: lock ? `${prompt}\n\n${lock}` : prompt }],
            temperature: 0.8,
            max_tokens: maxTokens,
        }),
        ...(signal ? { signal } : {}),
    }, 1, maxTokens > 3000 ? 240_000 : 120_000, { appName: '羈絆', charId: a.id, charName: a.name, purpose: '拾光片段' });
    return extractContent(data);
}

export interface WriteDayOptions {
    apiConfig: APIConfig;
    /** 重寫：先刪掉這天 AI 寫的 */
    replace?: boolean;
    signal?: AbortSignal;
    how: '某一天' | '补全' | '自动';
}

/** 寫的人、名字、防重複的狀態：一天、好幾天一起寫都用這套 */
function writeContext(space: ResolvedSpace, dayKeys: string[]) {
    const isPair = space.kind === 'pair';
    const tags = fragmentTagsFor(space.bond.route);
    const selfName = isPair ? space.char.name : space.rightName;
    const otherName = isPair ? space.other!.name : space.leftName;
    const nameOf = (m: Pick<Message, 'role' | 'charId' | 'metadata'>): string => {
        if (isPair) { const id = pairSpeakerOf(m); return id === space.other?.id ? space.other!.name : id === space.char.id ? space.char.name : '某人'; }
        return m.role === 'user' ? space.leftName : m.role === 'assistant' ? space.rightName : '旁白';
    };
    const voiceFor = (who: string | undefined, fallback: string): string => {
        if (!isPair) return space.char.id;
        if (who === space.other!.name) return space.other!.id;
        if (who === space.char.name) return space.char.id;
        return fallback;
    };
    // 別的日子已經寫過的：心裡話不要一樣、同一則訊息／同一篇貼文不要再引一次（2026-11-28 Liora：「內容重複率挺高」）
    const keys = new Set(dayKeys);
    const others = bondEntriesOf(space.id).filter(e => isFragment(e) && !(e.eventDate.precision === 'day' && keys.has(e.eventDate.date)));
    const usedSources = new Set(others.flatMap(e => e.sources.map(sourceKey)).filter(Boolean));
    const recentNotes = [...others].sort((a, b) => (b.fragment?.at ?? 0) - (a.fragment?.at ?? 0)).slice(0, 12).map(e => e.text);
    const seenNotes = others.map(e => e.text);
    const written: BondEntry[] = [];

    /** AI 挑的一則 → 卡；重複、引過的回 null */
    const toCard = (p: FragmentPick<Message>, dayKey: string, part: FragmentPart | undefined, pending: BondEntry[], now: number): BondEntry | null => {
        if ([...seenNotes, ...written.map(e => e.text), ...pending.map(e => e.text)].some(n => nearDuplicate(n, p.note))) return null;
        const srcKey = p.material?.source ? sourceKey(p.material.source) : p.msg ? `m:${p.msg.id}` : '';
        if (srcKey && usedSources.has(srcKey)) return null;
        if (srcKey) usedSources.add(srcKey);
        // 引到的只是 [圖片]、[語音] 這種佔位就不當原話
        const quote = isPlaceholderQuote(p.quote) ? '' : p.quote;
        if (p.material) {
            const mat = p.material;
            const fallback = mat.ownerId || (mat.speakerId && [space.char.id, space.other?.id].includes(mat.speakerId) ? mat.speakerId : space.char.id);
            return newFragmentEntry({
                bondId: space.id, dayKey, tag: p.tag, note: p.note,
                ...(mat.quotable && quote ? { quote: { who: mat.speakerId || mat.speaker || '', text: quote, ...(mat.source && 'messageIds' in mat.source ? { messageId: mat.source.messageIds[0] } : {}) } } : {}),
                voice: voiceFor(p.who, fallback), time: mat.time, at: mat.at, from: mat.angle,
                ...(mat.context ? { context: mat.context } : {}),
                ...(mat.source ? { source: mat.source } : {}), now,
            });
        }
        if (!p.msg || !part) return null;
        const msg = p.msg;
        const speaker = isPair ? (pairSpeakerOf(msg) || space.char.id) : msg.role === 'user' ? 'user' : space.char.id;
        const snippet = messagePlainText(msg).slice(0, 300);
        // 多人見面在這條線上的副本：原文是主角線上那則正本
        const sourceId = isDateMirror(msg) ? (dateCentralIdOf(msg) ?? msg.id) : msg.id;
        const source: BondSource = part.from === 'date' && part.storyId
            ? { type: 'date', storyId: part.storyId, charId: part.hostId || space.char.id, messageIds: [sourceId], snippet, at: msg.timestamp }
            : { type: 'message', lineId: part.lineId, messageIds: [msg.id], snippet, at: msg.timestamp };
        return newFragmentEntry({
            bondId: space.id, dayKey, tag: p.tag, note: p.note,
            ...(quote ? { quote: { who: speaker, text: quote, messageId: msg.id } } : {}),
            voice: voiceFor(p.who, speaker === 'user' ? space.char.id : speaker), time: part.timeOf(msg.timestamp), at: msg.timestamp, from: part.from, source, now,
        });
    };
    return { isPair, tags, selfName, otherName, nameOf, recentNotes, written, toCard };
}

/** 叫 AI：身份卡 × 角色是角色本人（完整核心上下文）；角色之間是兩人的設定 */
async function askFragments(space: ResolvedSpace, prompt: string, opts: { apiConfig: APIConfig; signal?: AbortSignal; maxTokens: number }): Promise<string> {
    return space.kind === 'pair'
        ? askPair(space, prompt, opts.apiConfig, opts.signal, opts.maxTokens)
        : requestEssay({
            writer: space.view!, user: space.user, bond: space.bond, apiConfig: opts.apiConfig, prompt, signal: opts.signal,
            maxTokens: opts.maxTokens, purpose: '拾光片段', timeoutMs: opts.maxTokens > 3000 ? 240_000 : 120_000,
        });
}

const markDaysDone = (spaceId: string, dayKeys: string[]) => updateBond(spaceId, b => {
    const done = { ...(b.fragmentDays || {}) };
    for (const k of dayKeys) done[k] = Date.now();
    return { ...b, fragmentDays: done };
});

/** 其他角度的素材（列日子時讀好的＋ TA 的一天）編號；extraMax 是這天從素材最多再挑幾則 */
async function dayMaterials(space: ResolvedSpace, day: FragmentDayUnit, prefix = ''): Promise<{ materials: FragmentMaterial[]; extraMax: number }> {
    const life = await lifeOf(space, day.dayKey).catch(() => [] as Mat[]);
    const materials = numberMaterials([...(day.materials || []), ...life]).map(m => (prefix ? { ...m, ref: `${prefix}${m.ref}` } : m));
    return { materials, extraMax: materials.length ? Math.max(1, Math.min(3, Math.ceil(materials.length / 4))) : 0 };
}

/** 寫一天的片段，回傳新寫的卡。對話照段寫；其他角度的素材跟第一段一起給（沒有對話就單獨寫一次） */
export async function writeFragmentDay(space: ResolvedSpace, day: FragmentDayUnit, opts: WriteDayOptions): Promise<BondEntry[]> {
    if (opts.replace) {
        const old = fragmentsOfDay(bondEntriesOf(space.id), day.dayKey);
        if (old.length) await deleteBondEntries(old.map(e => e.id));
    }
    const ctx = writeContext(space, [day.dayKey]);
    const dayLabel = formatEventDate({ precision: 'day', date: day.dayKey });
    const { materials, extraMax } = await dayMaterials(space, day);
    const block = materialsBlock(materials, ctx.selfName, ctx.otherName, ctx.isPair);

    type Round = { part?: FragmentPart; chunk: Message[]; withMaterials: boolean };
    const rounds: Round[] = [];
    for (const part of day.parts) for (const chunk of splitParts(part.messages)) rounds.push({ part, chunk, withMaterials: false });
    if (materials.length) {
        if (rounds.length) rounds[0].withMaterials = true;
        else rounds.push({ chunk: [], withMaterials: true });
    }
    for (const round of rounds) {
        if (opts.signal?.aborted) throw new DOMException('stopped', 'AbortError');
        const mats = round.withMaterials ? materials : [];
        const max = (round.chunk.length ? maxFor(round.chunk.length) : 0) + (round.withMaterials ? extraMax : 0);
        const prompt = buildFragmentPrompt({
            selfName: ctx.selfName, otherName: ctx.otherName, pair: ctx.isPair, dayLabel, from: round.part?.from || 'chat', tags: ctx.tags, route: space.bond.route, max,
            transcript: round.part ? fragmentTranscript(round.chunk, ctx.nameOf, round.part.timeOf) : '',
            already: [...ctx.recentNotes, ...ctx.written.map(e => e.text)],
            ...(round.withMaterials ? { materials: block } : {}),
        });
        const raw = await askFragments(space, prompt, { ...opts, maxTokens: 2000 });
        const picks = parseFragmentPick(raw, round.chunk, ctx.tags, max, mats);
        const now = Date.now();
        const cards: BondEntry[] = [];
        for (const p of picks) { const c = ctx.toCard(p, day.dayKey, round.part, cards, now); if (c) cards.push(c); }
        if (cards.length) ctx.written.push(...(await saveBondEntries(cards)));
    }
    await markDaysDone(space.id, [day.dayKey]);
    trackEvent('拾光片段', { 方式: opts.how, 类型: ctx.isPair ? '角色之间' : '我和角色', 结果: ctx.written.length ? '有' : '无' });
    return ctx.written;
}

/** 一天大概多少字（打包用）；一天就超過一段的上限就自己寫 */
const dayChars = (d: FragmentDayUnit) => d.parts.reduce((s, p) => s + p.messages.reduce((t, m) => t + Math.min(240, messagePlainText(m).length) + 16, 0), 0)
    + (d.materials || []).reduce((s, m) => s + m.text.length + 24, 0) + 600;
const daySolo = (d: FragmentDayUnit) => d.parts.reduce((s, p) => s + p.messages.length, 0) > FRAGMENT_PART_LIMIT;

/** 補全這些天大概要叫幾次 API（給工具頁顯示；很長的一天可能多一兩次） */
export function estimateFragmentCalls(days: FragmentDayUnit[]): number {
    return planFragmentBatches(days.map(d => ({ chars: dayChars(d), solo: daySolo(d) }))).length;
}

/**
 * 好幾天一次寫（一鍵補全、每日總結後自動、角色之間自動）：角色的上下文只送一次，
 * 一包最多 10 天、對話加素材大約 2.4 萬字以內；一天就很長的照舊自己寫。
 * onBatch：每寫完一包報一次（那包的天數、寫出幾則）。
 */
export async function writeFragmentDays(space: ResolvedSpace, days: FragmentDayUnit[], opts: WriteDayOptions & { onBatch?: (doneDays: string[], written: number) => void }): Promise<BondEntry[]> {
    const all: BondEntry[] = [];
    const batches = planFragmentBatches(days.map(d => ({ day: d, chars: dayChars(d), solo: daySolo(d) })));
    for (const batch of batches) {
        if (opts.signal?.aborted) throw new DOMException('stopped', 'AbortError');
        const cur = { ...space, bond: bondOrBlank(space.id) };
        const cards = batch.length === 1
            ? await writeFragmentDay(cur, batch[0].day, opts)
            : await writeFragmentBatch(cur, batch.map(b => b.day), opts);
        all.push(...cards);
        opts.onBatch?.(batch.map(b => b.day.dayKey), cards.length);
    }
    return all;
}

async function writeFragmentBatch(space: ResolvedSpace, days: FragmentDayUnit[], opts: WriteDayOptions): Promise<BondEntry[]> {
    const ctx = writeContext(space, days.map(d => d.dayKey));
    // 對話整包接續編號；每則記住是哪天、哪一段
    const msgs: Message[] = [];
    const where = new Map<number, { dayKey: string; part: FragmentPart }>();
    const matDay = new Map<string, string>();
    const allMats: FragmentMaterial[] = [];
    const maxOf = new Map<string, number>();
    const sections: Array<{ label: string; transcript: string; materials?: string; max: number }> = [];
    for (let i = 0; i < days.length; i++) {
        const day = days[i];
        const lines: string[] = [];
        let dayMsgs = 0;
        for (const part of day.parts) {
            if (day.parts.length > 1) lines.push(part.from === 'date' ? '（見面）' : '（私聊）');
            lines.push(fragmentTranscript(part.messages, ctx.nameOf, part.timeOf, 240, msgs.length + 1));
            for (const m of part.messages) { msgs.push(m); where.set(msgs.length - 1, { dayKey: day.dayKey, part }); }
            dayMsgs += part.messages.length;
        }
        const { materials, extraMax } = await dayMaterials(space, day, `D${i + 1}-`);
        for (const m of materials) { matDay.set(m.ref, day.dayKey); allMats.push(m); }
        const max = (dayMsgs ? maxFor(dayMsgs) : 0) + extraMax;
        maxOf.set(day.dayKey, max);
        sections.push({
            label: formatEventDate({ precision: 'day', date: day.dayKey }),
            transcript: lines.join('\n'),
            materials: materialsBlock(materials, ctx.selfName, ctx.otherName, ctx.isPair),
            max,
        });
    }
    const total = [...maxOf.values()].reduce((a, b) => a + b, 0);
    const prompt = buildFragmentBatchPrompt({
        selfName: ctx.selfName, otherName: ctx.otherName, pair: ctx.isPair, tags: ctx.tags, route: space.bond.route,
        days: sections, already: ctx.recentNotes,
    });
    // 每則大約 120～200 token，再留餘裕
    const raw = await askFragments(space, prompt, { ...opts, maxTokens: Math.min(16_000, 1200 + total * 260) });
    const picks = parseFragmentPick(raw, msgs, ctx.tags, total, allMats);
    const now = Date.now();
    const cards: BondEntry[] = [];
    const count = new Map<string, number>();
    for (const p of picks) {
        const loc = p.msg ? where.get(msgs.indexOf(p.msg)) : undefined;
        const dayKey = p.material ? matDay.get(p.material.ref) : loc?.dayKey;
        if (!dayKey) continue;
        if ((count.get(dayKey) || 0) >= (maxOf.get(dayKey) || 0)) continue;
        const c = ctx.toCard(p, dayKey, loc?.part, cards, now);
        if (!c) continue;
        cards.push(c);
        count.set(dayKey, (count.get(dayKey) || 0) + 1);
    }
    if (cards.length) ctx.written.push(...(await saveBondEntries(cards)));
    await markDaysDone(space.id, days.map(d => d.dayKey));
    for (const d of days) trackEvent('拾光片段', { 方式: opts.how, 类型: ctx.isPair ? '角色之间' : '我和角色', 结果: count.get(d.dayKey) ? '有' : '无' });
    return ctx.written;
}

// ─── 一鍵補全（模組層級的工作） ─────────────────────────────────────────

export interface BackfillState {
    spaceId: string;
    running: boolean;
    total: number;
    done: number;
    written: number;
    /** 現在在寫哪一天 */
    current?: string;
    error?: string;
    stopped?: boolean;
    finishedAt?: number;
}

const jobs = new Map<string, BackfillState>();
const controllers = new Map<string, AbortController>();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach(fn => fn());

export const backfillState = (spaceId: string): BackfillState | undefined => jobs.get(spaceId);
export function onBackfillChange(fn: () => void): () => void {
    listeners.add(fn);
    return () => { listeners.delete(fn); };
}

/** 從最早還沒寫的那天開始一天一天寫；寫過的天跳過。中途出錯就停在那裡（寫好的留著） */
export async function startBackfill(space: ResolvedSpace, apiConfig: APIConfig): Promise<void> {
    if (jobs.get(space.id)?.running) return;
    const ctrl = new AbortController();
    controllers.set(space.id, ctrl);
    const state: BackfillState = { spaceId: space.id, running: true, total: 0, done: 0, written: 0 };
    jobs.set(space.id, state);
    emit();
    try {
        const days = await listFragmentDays(space);
        const todo = pendingDays(days.map(d => d.dayKey), bondOrBlank(space.id).fragmentDays);
        state.total = todo.length;
        emit();
        const byKey = new Map(days.map(d => [d.dayKey, d]));
        state.current = todo[0];
        emit();
        // 好幾天打成一包、角色的上下文一包只送一次（writeFragmentDays）；每寫完一包更新進度
        await writeFragmentDays(space, todo.map(k => byKey.get(k)!), {
            apiConfig, signal: ctrl.signal, how: '补全',
            onBatch: (doneDays, n) => {
                state.done += doneDays.length;
                state.written += n;
                state.current = todo[state.done];
                emit();
            },
        });
    } catch (e: any) {
        if (e?.name === 'AbortError' && ctrl.signal.aborted) state.stopped = true;
        else state.error = e?.message || '寫到一半出錯了';
    } finally {
        state.running = false;
        state.current = undefined;
        state.finishedAt = Date.now();
        controllers.delete(space.id);
        emit();
    }
}

export function stopBackfill(spaceId: string): void {
    controllers.get(spaceId)?.abort();
}

// ─── 清空、刪除 ─────────────────────────────────────────

/** 清空 AI 寫的片段，寫過的天一起清掉（之後可以重新補全）；你寫的片刻、里程碑不動 */
export async function clearAiFragments(spaceId: string, ids: string[]): Promise<void> {
    if (ids.length) await deleteBondEntries(ids);
    await updateBond(spaceId, b => ({ ...b, fragmentDays: {} }));
    trackEvent('拾光片段', { 方式: '清空', 类型: spaceId.startsWith('pair~') ? '角色之间' : '我和角色', 结果: ids.length ? '有' : '无' });
}

// ─── 每日總結寫好時自動寫那一天 ─────────────────────────────────────────

const autoRunning = new Set<string>();
const pairCheckedAt = new Map<string, number>();

/** OSContext 的每日總結 hook 叫：那條線的空間開著、角色在戲上、那天還沒寫過，就寫 */
export async function autoFragmentsAfterSummary(input: {
    char: CharacterProfile;
    memory: MemoryFragment;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
}): Promise<number> {
    const { char, memory, characters, profileBase, apiConfig } = input;
    if (char.altOf || !isOnStage(char)) return 0;
    const personaKey = memory.personaKey || char.primaryPersonaKey;
    const view = lineView(withLineFields(profileBase, char), lineFor(char, personaKey));
    const id = bondIdForChar(view);
    if (!isBondOpen(bondOrBlank(id)) || autoRunning.has(id)) return 0;
    const chars = characters.filter(c => !c.altOf).map(c => withLineFields(profileBase, c));
    const space = resolveSpace(id, chars, profileBase, () => true);
    if (!space) return 0;
    autoRunning.add(id);
    try {
        const days = await listFragmentDays(space);
        const done = bondOrBlank(id).fragmentDays || {};
        // 總結那天，加上那天之前幾天還沒寫的（總結有時晚一兩天才跑）
        const memDay = String(memory.date || '').slice(0, 10);
        const recent = days.filter(d => !done[d.dayKey] && d.dayKey <= (memDay || '9999')).slice(-3);
        return (await writeFragmentDays(space, recent, { apiConfig, how: '自动' })).length;
    } finally {
        autoRunning.delete(id);
    }
}

/**
 * 角色之間：他們私下聊完一輪就叫（utils/pairChatRun.ts 的 archivePairIfNeeded 開頭）。
 * 只寫「今天以前」還沒寫的日子（今天還在聊，等過了再寫），最多補最近 3 天；空間沒開、有人下戲就不寫。
 */
export async function autoFragmentsForPair(input: { a: CharacterProfile; b: CharacterProfile; apiConfig: APIConfig }): Promise<number> {
    const { a, b, apiConfig } = input;
    if (a.altOf || b.altOf || !isOnStage(a) || !isOnStage(b)) return 0;
    const id = pairBondId(a.id, b.id);
    if (!isBondOpen(bondOrBlank(id)) || autoRunning.has(id)) return 0;
    // 每聊完一輪都會叫：半小時內看過就不再讀一次（列日子要讀群聊、朋友圈）
    const last = pairCheckedAt.get(id) || 0;
    if (Date.now() - last < 30 * 60_000) return 0;
    pairCheckedAt.set(id, Date.now());
    const space = resolveSpace(id, [a, b], {} as UserProfile, () => true);
    if (!space) return 0;
    const done = bondOrBlank(id).fragmentDays || {};
    autoRunning.add(id);
    try {
        const days = await listFragmentDays(space);
        const recent = days.filter(d => !done[d.dayKey] && d.dayKey < space.todayKey).slice(-3);
        return (await writeFragmentDays(space, recent, { apiConfig, how: '自动' })).length;
    } finally {
        autoRunning.delete(id);
    }
}
