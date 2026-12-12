/**
 * 陌生人與配角來加你（plans/new-friends.md 第 3 批）。純邏輯，不碰資料庫與網路。
 *
 * 兩種來源：
 * - seen：世界裡本來就有、還不認識這張身份卡的角色（主角或配角、在戲裡、不是小號）。
 *   由頭從它看得到的地方找（strangerClues）：同一個群、朋友圈（你公開的貼文、你在它或它朋友的貼文底下的留言與讚）、
 *   認識你的共同朋友、它關係清單裡寫著跟你有關的那條。它自己決定要不要來（被拒過的可以再來，照它的性格）。
 * - new：AI 照某位角色的世界新生一個路人（配角卡，走 castGenerate 那一套），帶著來加你的由頭。
 *   生出來就是 `knowsNobody`（誰都不認識），通過之後那張卡當它的主線。
 *
 * 申請存在角色身上 `incomingFriendRequests[personaKey]`，形狀跟小號的 AltFriendRequest 同一套，多 reason（上帝視角）和 source。
 * 頻率設定存 `UserProfile.strangerAdds`，讀一律走 strangerAddsSettings。總開關照舊是 utils/newFriends.ts 的 strangerAddsOn。
 */
import type {
    CharacterProfile, IncomingFriendRequest, MomentPost, PhoneContact, StrangerAddsSettings, UserProfile,
} from '../types';
import { charNameLine, charOneLiner } from './charIdentity';
import { knowsPersona } from './chatLine';
import { isOnStage } from './castRole';
import { CAST_PERSONA_SECTIONS_GUIDE, normalizeDraft, type CastDraft } from './castGenerate';
import { extractJson } from './safeApi';

export const STRANGER_GREETING_MAX = 120;
export const STRANGER_REASON_MAX = 160;
export const STRANGER_DIRECTION_MAX = 200;

const DAY = 24 * 3600_000;
const MIN = 60_000;

// ─── 頻率 ───

export type StrangerFrequency = NonNullable<StrangerAddsSettings['frequency']>;

/** 每一檔隔幾天自己來一次（區間裡隨機） */
export const STRANGER_FREQUENCY_DAYS: Record<Exclude<StrangerFrequency, 'off'>, [number, number]> = {
    rare: [10, 18],
    sometimes: [4, 8],
    often: [1.5, 3],
};

export const STRANGER_FREQUENCY_LABELS: Record<StrangerFrequency, string> = {
    off: '不自己來',
    rare: '偶爾（大約兩週一次）',
    sometimes: '有時（大約一週一次）',
    often: '常常（兩三天一次）',
};

export interface ResolvedStrangerAdds {
    frequency: StrangerFrequency;
    seen: boolean;
    fresh: boolean;
    nextAt?: number;
    lastAt?: number;
}

/** 頻率設定：沒設＝偶爾、兩種來源都開 */
export function strangerAddsSettings(profile: Pick<UserProfile, 'strangerAdds'> | null | undefined): ResolvedStrangerAdds {
    const s = profile?.strangerAdds || {};
    const frequency: StrangerFrequency = s.frequency && (s.frequency === 'off' || s.frequency in STRANGER_FREQUENCY_DAYS) ? s.frequency : 'rare';
    return {
        frequency,
        seen: s.seen !== false,
        fresh: s.fresh !== false,
        ...(typeof s.nextAt === 'number' ? { nextAt: s.nextAt } : {}),
        ...(typeof s.lastAt === 'number' ? { lastAt: s.lastAt } : {}),
    };
}

export function nextStrangerAt(frequency: StrangerFrequency, now: number, rand: number = Math.random()): number | undefined {
    if (frequency === 'off') return undefined;
    const [lo, hi] = STRANGER_FREQUENCY_DAYS[frequency];
    return now + Math.round((lo + (hi - lo) * rand) * DAY);
}

/**
 * 自動那一步該做什麼：idle＝不跑（總開關關、頻率關、兩種來源都關）；schedule＝還沒排過，先排下一次（不會一打開就來）；
 * due＝到時間了。
 */
export function strangerAutoStep(
    profile: Pick<UserProfile, 'strangerAdds' | 'strangerAddsEnabled'> | null | undefined,
    now: number,
): 'idle' | 'schedule' | 'due' | 'wait' {
    if (profile?.strangerAddsEnabled === false) return 'idle';
    const s = strangerAddsSettings(profile);
    if (s.frequency === 'off' || (!s.seen && !s.fresh)) return 'idle';
    if (s.nextAt === undefined) return 'schedule';
    return now >= s.nextAt ? 'due' : 'wait';
}

// ─── 誰可以來 ───

type SeekChar = Pick<CharacterProfile, 'id' | 'altOf' | 'castRole' | 'benchedAt' | 'knownPersonaKeys' | 'primaryPersonaKey'>
    & Partial<Pick<CharacterProfile, 'knowsNobody' | 'incomingFriendRequests'>>;

/** 這個角色能不能（再）來加這張卡：不是小號、在戲裡、還不認識；沒有等你回的、沒被封鎖、沒加過 */
export function canSeekPersona(char: SeekChar, personaKey: string): boolean {
    if (!personaKey || char.altOf || !isOnStage(char) || knowsPersona(char, personaKey)) return false;
    const req = char.incomingFriendRequests?.[personaKey];
    return !req || req.status === 'rejected';
}

/** 這張卡現在有沒有陌生人的申請還沒回（自動那一步看到有就先不叫新的，免得堆一排） */
export function hasPendingIncoming(chars: Array<Pick<CharacterProfile, 'incomingFriendRequests'>>, personaKey: string): boolean {
    return chars.some(c => c.incomingFriendRequests?.[personaKey]?.status === 'pending');
}

// ─── 由頭 ───

export interface StrangerClue {
    kind: 'group' | 'post' | 'comment' | 'onMyPost' | 'mutual' | 'relation';
    /** 寫給角色看的一行（第二人稱：你在哪裡看到 TA） */
    text: string;
    /** 給自動挑人用的分量 */
    weight: number;
}

type ClueChar = Pick<CharacterProfile, 'id' | 'name' | 'knownPersonaKeys' | 'primaryPersonaKey'>
    & Partial<Pick<CharacterProfile, 'knowsNobody' | 'relationships' | 'altOf'>>
    & { phoneState?: { contacts?: PhoneContact[] } };

export interface ClueGroup {
    id: string;
    name: string;
    members: string[];
    /** 這個群裡在場的身份卡（utils/groupChat/presence.ts 的 presentPersonaKeys） */
    present: string[];
}

const RECENT_POST_DAYS = 60;
const clip = (s: unknown, max: number): string => {
    const t = (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** a 跟 b 之間有沒有連著（任一方通訊錄標成朋友、或關係清單寫了對方） */
function linked(a: ClueChar | undefined, b: ClueChar | undefined): boolean {
    if (!a || !b) return false;
    const lists = (x: ClueChar, y: ClueChar) =>
        !!x.phoneState?.contacts?.some(c => (c.linkedCharId === y.id) && c.status !== 'blocked' && c.status !== 'deleted')
        || !!x.relationships?.some(r => r.targetId === y.id);
    return lists(a, b) || lists(b, a);
}

const userActorIs = (actor: MomentPost['author'], personaKey: string) => actor.kind === 'user' && actor.personaKey === personaKey;

/**
 * 角色在哪裡注意到這張卡（只算它看得到的）。分量：在它自己的貼文底下互動過、它在 TA 的貼文底下互動過最重，
 * 同一個群次之，公開貼文、朋友的貼文底下看到的留言再次之，共同朋友、關係清單最輕。
 */
export function strangerClues(args: {
    char: ClueChar;
    personaKey: string;
    chars: ClueChar[];
    groups: ClueGroup[];
    posts: MomentPost[];
    now: number;
}): StrangerClue[] {
    const { char, personaKey, chars, groups, posts, now } = args;
    const byId = new Map(chars.map(c => [c.id, c]));
    const out: StrangerClue[] = [];

    for (const g of groups) {
        if (g.members.includes(char.id) && g.present.includes(personaKey)) {
            out.push({ kind: 'group', weight: 3, text: `你們都在群「${g.name}」裡，你在群裡看過 TA 說話。` });
        }
    }

    const recent = posts
        .filter(p => now - p.createdAt <= RECENT_POST_DAYS * DAY)
        .sort((a, b) => b.createdAt - a.createdAt);
    let postClues = 0;
    let commentClues = 0;
    for (const p of recent) {
        if (userActorIs(p.author, personaKey)) {
            const myComment = p.comments.find(c => c.actor.kind === 'character' && c.actor.id === char.id);
            const myLike = p.likes.some(l => l.actor.kind === 'character' && l.actor.id === char.id);
            if (myComment) out.push({ kind: 'post', weight: 4, text: `你在 TA 的貼文「${clip(p.content, 40)}」底下留過言：「${clip(myComment.content, 40)}」。` });
            else if (myLike) out.push({ kind: 'post', weight: 4, text: `你在朋友圈給 TA 的貼文「${clip(p.content, 40)}」按過讚。` });
            else if (p.visibility.mode === 'public' && postClues < 2) {
                postClues++;
                out.push({ kind: 'post', weight: 2, text: `你在朋友圈刷到 TA 公開的貼文：「${clip(p.content, 50)}」。` });
            }
            continue;
        }
        if (p.author.kind !== 'character' || !p.author.id) continue;
        const theirs = p.comments.filter(c => userActorIs(c.actor, personaKey));
        const liked = p.likes.some(l => userActorIs(l.actor, personaKey));
        if (p.author.id === char.id) {
            if (theirs.length) out.push({ kind: 'onMyPost', weight: 4, text: `TA 在你的貼文「${clip(p.content, 40)}」底下留過言：「${clip(theirs[0].content, 40)}」。` });
            else if (liked) out.push({ kind: 'onMyPost', weight: 3, text: `TA 給你的貼文「${clip(p.content, 40)}」按過讚。` });
            continue;
        }
        if (theirs.length && commentClues < 2 && linked(char, byId.get(p.author.id))) {
            commentClues++;
            out.push({ kind: 'comment', weight: 2, text: `你在「${p.author.name}」的貼文底下看到 TA 留言：「${clip(theirs[0].content, 40)}」。` });
        }
    }

    const mutuals = chars.filter(c => c.id !== char.id && !c.altOf && knowsPersona(c, personaKey) && linked(char, c)).slice(0, 3);
    for (const m of mutuals) out.push({ kind: 'mutual', weight: 1, text: `你認識的「${m.name}」也認識 TA。` });

    const rel = char.relationships?.find(r => r.targetId === 'user');
    if (rel?.description) out.push({ kind: 'relation', weight: 1, text: `你的關係清單裡寫著一個跟你有關的人：「${clip(rel.description, 60)}」——不一定就是 TA，你自己判斷。` });

    return out;
}

export const clueScore = (clues: StrangerClue[]): number => clues.reduce((n, c) => n + c.weight, 0);

export interface SeenCandidate<T> {
    char: T;
    clues: StrangerClue[];
    /** 被拒絕過、這次是再來 */
    retry: boolean;
}

/** 自動挑一位：照由頭的分量加權（被拒過的減半），沒由頭的不挑 */
export function pickSeenCandidate<T>(cands: SeenCandidate<T>[], rand: number = Math.random()): SeenCandidate<T> | null {
    const weighted = cands.map(c => ({ c, w: clueScore(c.clues) * (c.retry ? 0.5 : 1) })).filter(x => x.w > 0);
    const total = weighted.reduce((n, x) => n + x.w, 0);
    if (!total) return null;
    let r = rand * total;
    for (const x of weighted) {
        r -= x.w;
        if (r < 0) return x.c;
    }
    return weighted[weighted.length - 1].c;
}

/** 自動這一輪走哪個來源：世界裡有由頭夠的人就多半是 TA，不然生一個路人 */
export function pickAutoSource(args: {
    seen: boolean; fresh: boolean; bestSeenScore: number; rand?: number;
}): 'seen' | 'new' | null {
    const rand = args.rand ?? Math.random();
    const strong = args.seen && args.bestSeenScore >= 2;
    if (strong && (!args.fresh || rand < 0.6)) return 'seen';
    if (args.fresh) return 'new';
    if (args.seen && args.bestSeenScore > 0) return 'seen';
    return null;
}

// ─── 提示詞 ───

/** 對外看得到的這張卡（不給設定細節：還不認識這個人） */
export interface StrangerFace {
    name: string;
    aliases?: string[];
    gender?: string;
    bio?: string;
}

const faceLines = (face: StrangerFace): string[] => [
    `- 名字：${face.name}${face.aliases?.length ? `（也叫：${face.aliases.join('、')}）` : ''}`,
    face.gender ? `- 性別：${face.gender}` : '',
    face.bio?.trim() ? `- 個人資料上的簡介：${clip(face.bio, 200)}` : '- 沒有寫簡介。',
].filter(Boolean);

/** 世界裡的人想一想要不要來加這張卡（system 是它自己的角色設定） */
export function buildSeekPrompt(args: {
    charName: string;
    face: StrangerFace;
    clues: StrangerClue[];
    prev?: Pick<IncomingFriendRequest, 'rejectCount' | 'lastRejectedGreeting'>;
    manual: boolean;
    direction?: string;
}): string {
    const { charName, face, clues, prev, manual } = args;
    const direction = clip(args.direction, STRANGER_DIRECTION_MAX);
    return [
        `你（${charName}）在生活裡注意到了一個人，現在在想要不要加 TA 好友。`,
        '',
        '## TA（你還不認識，只知道對外看得到的這些）',
        ...faceLines(face),
        '',
        '## 你在哪裡注意到 TA',
        ...(clues.length
            ? clues.map(c => `- ${c.text}`)
            : ['- 你們沒有明確的交集。要加的話，得自己想一個合理的由頭（在共同認識的人那裡聽過、在哪裡碰巧遇到、看到 TA 轉發的東西……），要符合你的處境和這個世界。']),
        ...(prev?.rejectCount ? ['', '## 之前', `你加過 TA ${prev.rejectCount} 次，都被拒絕了${prev.lastRejectedGreeting ? `，上一次的招呼是「${prev.lastRejectedGreeting}」` : ''}。這次要不要再試、怎麼說，照你的個性。`] : []),
        '',
        manual
            ? '這一次你決定要加 TA（come 一定是 true）：想好為什麼、怎麼開口。'
            : '照你自己的個性、處境決定。不是每次都要加：沒有真的被吸引、或沒有理由，就不加（come 給 false）。',
        direction ? `補充：${direction}` : '',
        '',
        '## 輸出',
        `只輸出 JSON，不要別的：{"come": true 或 false, "reason": "你為什麼想加 TA（心裡話，一兩句，對方看不到）", "greeting": "好友申請上附的招呼"}`,
        `招呼要像真的陌生人加好友：說得出在哪裡看到 TA、為什麼加（例如「在 XX 的貼文底下看到你說……」），口吻照你的個性，${STRANGER_GREETING_MAX} 字以內。不要假裝你們已經認識。`,
    ].filter(l => l !== '').join('\n');
}

export interface SeekDecision {
    come: boolean;
    reason: string;
    greeting: string;
}

const unquote = (v: unknown, max: number): string =>
    (typeof v === 'string' ? v : '').trim().replace(/^[「『"“]|[」』"”]$/g, '').trim().slice(0, max);

export function parseSeekDecision(raw: string, manual = false): SeekDecision | null {
    const text = String(raw ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '');
    const obj = extractJson(text, { silent: true });
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    const greeting = unquote(obj.greeting ?? obj.message, STRANGER_GREETING_MAX);
    const reason = unquote(obj.reason ?? obj.thought, STRANGER_REASON_MAX);
    const said = obj.come === true || obj.come === 'true' || obj.add === true;
    // 你叫來的：寫了招呼就算來（模型偶爾把 come 寫成 false 但招呼都想好了）
    const come = (said || manual) && !!greeting;
    return { come, reason, greeting };
}

type WorldLead = Pick<CharacterProfile, 'name' | 'description' | 'systemPrompt' | 'worldview' | 'mountedWorldbooks'>
    & Partial<Pick<CharacterProfile, 'aliases' | 'roleTitle'>>;
type WorldPerson = Pick<CharacterProfile, 'name' | 'description' | 'castRole'> & Partial<Pick<CharacterProfile, 'aliases' | 'roleTitle'>>;

/** TA 在這個世界留下的痕跡（新路人可能從這裡注意到 TA）：給「生一個路人」用 */
export function personaTraces(args: {
    personaKey: string;
    chars: ClueChar[];
    groups: ClueGroup[];
    posts: MomentPost[];
    now: number;
}): string[] {
    const { personaKey, chars, groups, posts, now } = args;
    const out: string[] = [];
    const recent = posts.filter(p => now - p.createdAt <= RECENT_POST_DAYS * DAY).sort((a, b) => b.createdAt - a.createdAt);
    for (const p of recent.filter(p => userActorIs(p.author, personaKey)).slice(0, 3)) {
        out.push(`TA 在朋友圈發過：「${clip(p.content, 60)}」${p.visibility.mode === 'public' ? '（公開）' : ''}`);
    }
    let n = 0;
    for (const p of recent) {
        if (p.author.kind !== 'character' || n >= 3) continue;
        const c = p.comments.find(x => userActorIs(x.actor, personaKey));
        if (c) { n++; out.push(`TA 在「${p.author.name}」的貼文底下留言：「${clip(c.content, 40)}」`); }
    }
    const inGroups = groups.filter(g => g.present.includes(personaKey)).slice(0, 3).map(g => `「${g.name}」`);
    if (inGroups.length) out.push(`TA 在群 ${inGroups.join('、')} 裡`);
    const knowers = chars.filter(c => !c.altOf && knowsPersona(c, personaKey)).slice(0, 6).map(c => `「${c.name}」`);
    if (knowers.length) out.push(`認識 TA 的人：${knowers.join('、')}`);
    return out;
}

/** 照某位角色的世界生一個還不認識你、但想來加你的路人 */
export function buildFreshStrangerPrompt(args: {
    lead: WorldLead;
    worldChars: WorldPerson[];
    face: StrangerFace;
    traces: string[];
    direction?: string;
    avoidNames?: string[];
}): string {
    const { lead, worldChars, face, traces } = args;
    const direction = clip(args.direction, STRANGER_DIRECTION_MAX);
    const books = (lead.mountedWorldbooks || []).filter(b => b.constant && b.content?.trim()).slice(0, 6)
        .map(b => `- ${b.title || '設定'}：${clip(b.content, 600)}`).join('\n');
    const others = worldChars.slice(0, 30).map(c => `- ${charNameLine(c)}${c.castRole === 'supporting' ? '（配角）' : ''}：${clip(charOneLiner(c), 80) || '（沒有簡介）'}`).join('\n');
    const avoid = [...new Set([lead.name, ...worldChars.map(c => c.name), face.name, ...(args.avoidNames || [])].filter(Boolean))];
    return `你是幫角色扮演故事補人物的編劇。這個世界裡有一個人（下面叫「TA」，是用戶）。請照世界設定，生一個**還不認識 TA、但有理由想加 TA 好友**的新人物：戲份比主角少的配角，有自己的生活、想要的東西。

## 世界（以「${lead.name}」那邊為準）
- 「${lead.name}」的簡介：${clip(charOneLiner(lead), 200) || '（沒有）'}
- 「${lead.name}」的人設：
${(lead.systemPrompt || '').trim().slice(0, 2000) || '（沒有）'}
${lead.worldview?.trim() ? `- 世界觀：\n${lead.worldview.trim().slice(0, 1500)}\n` : ''}${books ? `\n## 常駐設定\n${books}\n` : ''}
## 這個世界裡已經有的人（不要重複，可以拿來連關係）
${others || '（還沒有別人）'}

## TA（新人物還不認識，只看得到這些）
${faceLines(face).join('\n')}

## TA 在這個世界留下的痕跡（新人物可能從這裡注意到 TA）
${traces.length ? traces.map(t => `- ${t}`).join('\n') : '- 沒什麼痕跡；照世界想一個合理會碰到 TA 的人。'}

## 方向
${direction || '照這個世界，挑一個合理會注意到 TA 的人（同事、鄰居、同好、朋友的朋友、在誰的貼文底下看到 TA 的人……）。'}

## 規則
- 名字要符合這個世界的風格，不要用這些名字：${avoid.map(n => `「${n}」`).join('、')}。
- 至少一條關係連到世界裡現有的人（通常就是 TA 注意到 TA 的那條路上的人）；不要寫跟 TA 的關係，人設裡也不要寫成已經認識 TA。
- 由頭要具體可信：在誰的貼文底下、在哪個群、聽誰提過、在哪裡碰到。
- 性別、國籍、生日照這個世界合理地給；生日寫「MM-DD」，世界有明確年代、年紀算得出來才寫「YYYY-MM-DD」。

## 人設的寫法（persona 欄位）
照下面的段落寫，每段標題原樣保留、照這個順序，合計 600～1200 字。nickname、tag、identity、bio 那幾行不要寫進 persona（另外的欄位會拼在開頭）：
${CAST_PERSONA_SECTIONS_GUIDE}

## 輸出
只輸出一個 JSON 物件，不要其他文字：
{"name":"名字","gender":"性別","nationality":"國籍或出身地","birthday":"MM-DD","nickname":["其他名字；沒有就給空陣列"],"tag":"三到五個關鍵詞，用頓號分開","identity":"一行的身份或職位","bio":"一句話介紹（別人眼中的 TA）","persona":"照上面段落寫的人設，段落之間空一行","appearance":"外觀（給畫頭像用），一兩句","relations":[{"target":"世界裡現有的人的名字","relation":"對象是這個人的什麼人"}],"reason":"上帝視角：這個人為什麼想加 TA（一兩句，TA 看不到）","greeting":"好友申請上附的招呼：要說得出在哪裡看到 TA、為什麼加，口吻照這個人的個性，${STRANGER_GREETING_MAX} 字以內"}`;
}

export interface FreshStranger {
    draft: CastDraft;
    reason: string;
    greeting: string;
}

export function parseFreshStranger(raw: string): FreshStranger | null {
    const text = String(raw ?? '').replace(/<(think|thinking|reasoning)>[\s\S]*?<\/\1>/gi, '');
    let obj = extractJson(text, { silent: true });
    if (Array.isArray(obj)) obj = obj[0];
    else if (obj && Array.isArray(obj.characters)) obj = obj.characters[0];
    const draft = normalizeDraft(obj);
    if (!draft) return null;
    const greeting = unquote(obj.greeting ?? obj.message, STRANGER_GREETING_MAX);
    if (!greeting) return null;
    return { draft, reason: unquote(obj.reason, STRANGER_REASON_MAX), greeting };
}

// ─── 申請 ───

/** 自動來的第一次：10～40 分鐘後到；被拒之後再來：5～20 分鐘後；你叫來的馬上到 */
const FIRST_DELAY: [number, number] = [10, 40];
const RETRY_DELAY: [number, number] = [5, 20];

export function planIncomingRequest(prev: IncomingFriendRequest | undefined, args: {
    personaKey: string; greeting: string; reason: string; source: IncomingFriendRequest['source'];
    trigger: 'auto' | 'manual'; now: number; rand?: number;
}): IncomingFriendRequest | null {
    if (prev?.status === 'accepted' || prev?.status === 'blocked') return null;
    const greeting = unquote(args.greeting, STRANGER_GREETING_MAX);
    const reason = unquote(args.reason, STRANGER_REASON_MAX);
    if (prev?.status === 'pending') return { ...prev, greeting: greeting || prev.greeting, reason: reason || prev.reason };
    const [lo, hi] = prev?.status === 'rejected' ? RETRY_DELAY : FIRST_DELAY;
    const delay = args.trigger === 'manual' ? 0 : Math.round((lo + (hi - lo) * (args.rand ?? Math.random())) * MIN);
    return {
        personaKey: args.personaKey, greeting, reason, source: prev?.source || args.source, trigger: args.trigger,
        at: args.now + delay, status: 'pending',
        ...(prev?.rejectCount ? { rejectCount: prev.rejectCount } : {}),
        ...(prev?.lastRejectedGreeting ? { lastRejectedGreeting: prev.lastRejectedGreeting } : {}),
    };
}

export type IncomingAction = 'accept' | 'reject' | 'block';

export function decideIncomingRequest(req: IncomingFriendRequest, action: IncomingAction, now: number): IncomingFriendRequest {
    if (action === 'accept') return { ...req, status: 'accepted', decidedAt: now };
    if (action === 'block') return { ...req, status: 'blocked', decidedAt: now };
    return { ...req, status: 'rejected', decidedAt: now, rejectCount: (req.rejectCount || 0) + 1, lastRejectedGreeting: req.greeting };
}

/** 封鎖過的解除（上帝視角）：變回「拒絕過」，之後它想再來就能再來 */
export const unblockIncomingRequest = (req: IncomingFriendRequest): IncomingFriendRequest => ({ ...req, status: 'rejected' });

export interface IncomingEntry<T> {
    char: T;
    req: IncomingFriendRequest;
}

/** 所有陌生人的申請（新的在前）：上帝視角那一區 */
export function incomingEntries<T extends Pick<CharacterProfile, 'incomingFriendRequests'>>(chars: T[]): IncomingEntry<T>[] {
    const out: IncomingEntry<T>[] = [];
    for (const char of chars) for (const req of Object.values(char.incomingFriendRequests || {})) out.push({ char, req });
    return out.sort((a, b) => b.req.at - a.req.at);
}

/** 到了、等你回的 */
export const dueIncomingEntries = <T extends Pick<CharacterProfile, 'incomingFriendRequests'>>(chars: T[], now: number): IncomingEntry<T>[] =>
    incomingEntries(chars).filter(e => e.req.status === 'pending' && e.req.at <= now);

/** 上帝視角的狀態一行 */
export function incomingStatusText(req: IncomingFriendRequest, now: number): string {
    const tried = req.rejectCount ? `（你拒絕過 ${req.rejectCount} 次）` : '';
    if (req.status === 'accepted') return '已經是你的好友';
    if (req.status === 'blocked') return '被你封鎖了';
    if (req.status === 'rejected') return `你拒絕了${tried}`;
    if (req.at > now) return `約 ${Math.max(1, Math.ceil((req.at - now) / MIN))} 分鐘後來加你${tried}`;
    return `等你回覆${tried}`;
}

/** 通過的系統訊息 */
export const incomingAcceptedNote = (name: string): string => `[系統: 你通過了「${name}」的好友申請，可以開始聊天了]`;

// ─── 通過之後：記得自己為什麼來（plans/side-messages-lively.md 2.5） ───

/** 通過之後多久內還帶著「當初為什麼加 TA」 */
export const STRANGER_MOTIVE_DAYS = 14;

/**
 * 你通過了它的申請、還在 14 天內：它跟這張卡私聊時多一段「你當初為什麼主動加 TA」。
 * 這是它自己的動機（不是上帝視角洩漏）：它本人當然知道自己為什麼來。沒有就回空字串（提示詞一字不差）。
 */
export function strangerMotiveNote(
    char: Pick<CharacterProfile, 'incomingFriendRequests'>,
    personaKey: string | undefined,
    userName: string,
    now: number,
): string {
    if (!personaKey) return '';
    const req = char.incomingFriendRequests?.[personaKey];
    const reason = req?.reason?.trim();
    if (!req || req.status !== 'accepted' || !reason) return '';
    const since = req.decidedAt ?? req.at;
    if (now - since > STRANGER_MOTIVE_DAYS * DAY) return '';
    return `
### 你當初為什麼加「${userName}」
是你主動加 TA 好友的（TA 通過了）。你心裡的原因：${reason}
這是你自己的盤算，不用說破；但你接下來怎麼跟 TA 相處、會不會去找別人說這件事，都跟著這個走。
`;
}

