/**
 * 角色的小號加你好友、角色自己開小號（關係線第 7 批 7c，plans/persona-line-batch7.md）。純邏輯，不碰資料庫。
 *
 * - 小號加你：`altFriendRequest` 存在小號身上，到了 `at` 才出現在「新的朋友」；
 *   你通過／拒絕／封鎖。拒絕不冷卻，要不要再來由本人決定（ALT_ADD）；封鎖了就不會再來。
 * - 角色自己開：OPEN_ALT，在 `altSelfRoom` 之內才開；招呼有寫就順便排一次加你。
 * - 什麼時候決定（plans/new-friends.md 第 2 批）：每日總結之後想一次（utils/altDecide.ts），角色私聊裡也教；
 *   跟你聊天的當下不教這兩個（只教 ALT_REVEAL）。標籤照舊認得，雲端或模型自己寫的照樣由後處理消化。
 */
import type { AltFriendRequest, CharacterProfile } from '../types';
import { altSelfRoom, altsOf } from './charAlt';

export const ALT_FIELD_MAX = 80;

/** 後處理讀到本人寫的小號標籤 → OSContext 去開／排申請 */
export const ALT_ACTION_EVENT = 'soren-alt-action';
export interface AltActionDetail {
    ownerId: string;
    /** 本人這條線的你（小號要加的就是這張卡） */
    personaKey: string;
    openAlt: OpenAltTag | null;
    altAdd: AltAddTag | null;
    /** 說出來了（7d）：本人寫的帶小號名，小號自己寫的不帶名字＝就是這個小號（altId 由後處理填） */
    reveal?: { altId: string } | null;
    /** 從哪裡來的（埋點用）：跟你聊天、每日總結之後想的、角色私聊；沒有＝跟你聊天 */
    via?: AltActionVia;
    /** 雲端想的、已經彈過通知了：申請當場到，不再等 10～40 分鐘（plans/new-friends.md 第 4 批） */
    arriveNow?: boolean;
}
export type AltActionVia = 'chat' | 'summary' | 'pair';
/** 埋點的「时机」（docs/analytics.md） */
export const altViaLabel = (via: AltActionVia | undefined): '每日总结' | '角色私聊' | '聊天' => (via === 'summary' ? '每日总结' : via === 'pair' ? '角色私聊' : '聊天');
export const ALT_GREETING_MAX = 120;

/** 第一次來加你：10～40 分鐘後；被拒之後再來：5～20 分鐘後 */
const FIRST_DELAY: [number, number] = [10, 40];
const RETRY_DELAY: [number, number] = [5, 20];

const minutes = ([lo, hi]: [number, number], rand: number) => Math.round((lo + (hi - lo) * rand) * 60_000);

const clean = (v: string | undefined, max: number): string =>
    (v || '').trim().replace(/^[「『"“]|[」』"”]$/g, '').trim().slice(0, max);

/**
 * 排一次申請。已經是好友、被封鎖了就不排（回 null）；還在等你回的換成新的招呼、時間不動。
 */
export function planAltRequest(prev: AltFriendRequest | undefined, args: {
    personaKey: string; greeting: string; now: number; rand?: number;
}): AltFriendRequest | null {
    if (prev?.status === 'accepted' || prev?.status === 'blocked') return null;
    const greeting = clean(args.greeting, ALT_GREETING_MAX);
    if (prev?.status === 'pending') return { ...prev, greeting: greeting || prev.greeting };
    const delay = minutes(prev?.status === 'rejected' ? RETRY_DELAY : FIRST_DELAY, args.rand ?? Math.random());
    return {
        personaKey: args.personaKey, greeting, at: args.now + delay, status: 'pending',
        ...(prev?.rejectCount ? { rejectCount: prev.rejectCount } : {}),
        ...(prev?.lastRejectedGreeting ? { lastRejectedGreeting: prev.lastRejectedGreeting } : {}),
    };
}

export type AltRequestAction = 'accept' | 'reject' | 'block';

export function decideAltRequest(req: AltFriendRequest, action: AltRequestAction, now: number): AltFriendRequest {
    if (action === 'accept') return { ...req, status: 'accepted', decidedAt: now };
    if (action === 'block') return { ...req, status: 'blocked', decidedAt: now };
    return { ...req, status: 'rejected', decidedAt: now, rejectCount: (req.rejectCount || 0) + 1, lastRejectedGreeting: req.greeting };
}

/** 封鎖過的也能解除（上帝視角）：變回「拒絕過」，本人之後想再來就能再來 */
export function unblockAltRequest(req: AltFriendRequest): AltFriendRequest {
    return { ...req, status: 'rejected' };
}

/** 到了、還在等你回的申請（新的在前） */
export function dueAltRequests<T extends Pick<CharacterProfile, 'altOf' | 'altFriendRequest'>>(chars: T[], now: number): T[] {
    return chars
        .filter(c => c.altOf && c.altFriendRequest?.status === 'pending' && c.altFriendRequest.at <= now)
        .sort((a, b) => b.altFriendRequest!.at - a.altFriendRequest!.at);
}

/** 上帝視角的狀態（本人編輯頁「小號」那一區） */
export function altRequestStatusText(alt: Pick<CharacterProfile, 'altFriendRequest' | 'altUserFriend'>, now: number): string {
    const r = alt.altFriendRequest;
    if (alt.altUserFriend || r?.status === 'accepted') return '已經是你的好友';
    if (!r) return '還沒來加你';
    if (r.status === 'blocked') return '被你封鎖了';
    const tried = r.rejectCount ? `（你拒絕過 ${r.rejectCount} 次）` : '';
    if (r.status === 'rejected') return `你拒絕了${tried}`;
    if (r.at > now) return `約 ${Math.max(1, Math.ceil((r.at - now) / 60_000))} 分鐘後來加你${tried}`;
    return `等你回覆${tried}`;
}

// ─── 標籤 ───

/** [[ACTION:OPEN_ALT|網名|簡介|理由|招呼]]；簡介、理由、招呼可省 */
const OPEN_ALT_TAG_RE = /\[\[\s*ACTION\s*[:：]\s*(?:OPEN_ALT|NEW_ALT|開小號|开小号)\s*((?:[|｜][^\]\n]*)?)\]\]/gi;
/** [[ACTION:ALT_REVEAL|小號名]]（小號自己寫可以不帶名字） */
const ALT_REVEAL_TAG_RE = /\[\[\s*ACTION\s*[:：]\s*(?:ALT_REVEAL|REVEAL_ALT|承認小號|承认小号|說出小號|说出小号)\s*((?:[|｜][^\]\n]*)?)\]\]/gi;
/** [[ACTION:ALT_ADD|小號名|招呼]] */
const ALT_ADD_TAG_RE = /\[\[\s*ACTION\s*[:：]\s*(?:ALT_ADD|ALT_FRIEND|小號加好友|小号加好友)\s*((?:[|｜][^\]\n]*)?)\]\]/gi;

const splitFields = (raw: string | undefined): string[] => (raw || '').split(/[|｜]/).slice(1);

export interface OpenAltTag { name: string; brief: string; purpose: string; greeting: string; /** 頭像畫什麼（每日總結之後想的才有；沒有就照簡介畫） */ appearance?: string }
export interface AltAddTag { name: string; greeting: string }

/** 兩種標籤一律剝掉；各以第一個為準（一則回覆最多開一個、加一次）。沒寫名字的當作沒寫。 */
export function extractAltTags(text: string): { cleanedText: string; openAlt: OpenAltTag | null; altAdd: AltAddTag | null; reveal: { name: string } | null } {
    let openAlt: OpenAltTag | null = null;
    let altAdd: AltAddTag | null = null;
    let reveal: { name: string } | null = null;
    let matched = false;
    let out = text.replace(OPEN_ALT_TAG_RE, (_m, raw?: string) => {
        matched = true;
        const [name, brief, purpose, greeting] = splitFields(raw);
        const n = clean(name, 20);
        if (!openAlt && n) openAlt = { name: n, brief: clean(brief, ALT_FIELD_MAX), purpose: clean(purpose, 200), greeting: clean(greeting, ALT_GREETING_MAX) };
        return '';
    });
    out = out.replace(ALT_ADD_TAG_RE, (_m, raw?: string) => {
        matched = true;
        const [name, greeting] = splitFields(raw);
        const n = clean(name, 20);
        if (!altAdd && n) altAdd = { name: n, greeting: clean(greeting, ALT_GREETING_MAX) };
        return '';
    });
    out = out.replace(ALT_REVEAL_TAG_RE, (_m, raw?: string) => {
        matched = true;
        if (!reveal) reveal = { name: clean(splitFields(raw)[0], 20) };
        return '';
    });
    if (!matched) return { cleanedText: text, openAlt: null, altAdd: null, reveal: null };
    return { cleanedText: out.replace(/[ \t]+\n/g, '\n').trim(), openAlt, altAdd, reveal };
}

/** 本人寫的 OPEN_ALT 能不能開：還有名額、名字沒跟本人和現有小號撞 */
export function canOpenAlt(owner: Pick<CharacterProfile, 'id' | 'name' | 'altSelfLimit'>, chars: Array<Pick<CharacterProfile, 'altOf' | 'altCreatedBy' | 'name'>>, name: string): boolean {
    if (!name.trim() || altSelfRoom(owner, chars) <= 0) return false;
    return name !== owner.name && !altsOf(owner.id, chars).some(a => a.name === name);
}

/** 本人寫的 ALT_ADD 對到哪個小號（名字對得上、沒被封鎖、還不是好友） */
export function resolveAltAdd<T extends Pick<CharacterProfile, 'id' | 'altOf' | 'name' | 'altFriendRequest' | 'altUserFriend'>>(ownerId: string, chars: T[], name: string): T | null {
    const alt = altsOf(ownerId, chars).find(a => a.name === name);
    if (!alt || alt.altUserFriend || alt.altFriendRequest?.status === 'blocked' || alt.altFriendRequest?.status === 'accepted') return null;
    return alt;
}

type OwnerAltChar = Pick<CharacterProfile, 'id' | 'altOf' | 'altCreatedBy' | 'name' | 'description' | 'altPurpose' | 'altFriendRequest' | 'altUserFriend' | 'altRevealed' | 'altDenied'>;

/** 本人眼中某個小號跟你的狀態（提示詞用；私聊、角色私聊、每日總結之後想的那次都用它） */
export function altStatusForOwner(a: Omit<OwnerAltChar, 'id' | 'altOf' | 'altCreatedBy' | 'name' | 'description' | 'altPurpose'>, userName: string): string {
    const r = a.altFriendRequest;
    if (a.altRevealed) return `${userName}已經知道它是你了`;
    const denied = a.altDenied?.times ? `；${userName}懷疑過 ${a.altDenied.times} 次它就是你，你都沒認` : '';
    if (a.altUserFriend || r?.status === 'accepted') return `已經是${userName}的好友${denied}`;
    if (!r) return `還沒加${userName}好友`;
    if (r.status === 'blocked') return `被${userName}封鎖了，加不了`;
    const tried = r.rejectCount ? `，${userName}拒絕過 ${r.rejectCount} 次${r.lastRejectedGreeting ? `（上次你說「${r.lastRejectedGreeting}」）` : ''}` : '';
    if (r.status === 'rejected') return `加${userName}好友被拒絕了${tried}`;
    return `已經送出好友申請，等${userName}回覆${tried}`;
}

/** 小號清單那幾行（「- 「網名」（簡介：…）；你開它是因為：…；狀態」） */
export function ownerAltLines(alts: OwnerAltChar[], userName: string): string[] {
    return alts.map(a => `- 「${a.name}」${a.description ? `（簡介：${a.description}）` : ''}${a.altPurpose ? `；你開它是因為：${a.altPurpose}` : ''}；${altStatusForOwner(a, userName)}`);
}

/**
 * 本人的「你的小號」那段。沒東西可說回空字串。
 * - `chat`（跟你的私聊，預設）：列出小號和狀態、教 ALT_REVEAL；不教開小號和用小號加你（第 2 批：那是每日總結之後想的事）。
 * - `pair`（角色私聊）：列出小號、教 OPEN_ALT 和 ALT_ADD（聊到某件事起了念頭）；不教 ALT_REVEAL（你不在這裡）。
 */
export function buildOwnerAltPrompt(owner: Pick<CharacterProfile, 'id' | 'name' | 'altSelfLimit'>, chars: OwnerAltChar[], userName: string, opts: {
    /** 「陌生人與小號」總開關（plans/new-friends.md）：關著不教來加你、開小號不帶招呼；沒給＝開 */
    addsOn?: boolean;
    scene?: 'chat' | 'pair';
    /** 角色私聊：正在聊的那位（「不要讓 TA 知道」） */
    partnerName?: string;
} = {}): string {
    const addsOn = opts.addsOn !== false;
    const scene = opts.scene || 'chat';
    const alts = altsOf(owner.id, chars);
    const room = scene === 'pair' ? altSelfRoom(owner, chars) : 0;
    if (!alts.length && room <= 0) return '';
    const lines = [`\n### 你的小號（只有你自己知道）`];
    if (alts.length) {
        lines.push(`除非下面寫了${userName}已經知道，${userName}不知道這些帳號是你。`);
        lines.push(...ownerAltLines(alts, userName));
        if (scene === 'chat' && alts.some(a => !a.altRevealed)) lines.push(`你決定親口告訴${userName}某個小號就是你時：說完之後另起一行寫 [[ACTION:ALT_REVEAL|小號名]]。`);
        if (scene === 'pair' && addsOn && alts.some(a => !a.altUserFriend && a.altFriendRequest?.status !== 'accepted' && a.altFriendRequest?.status !== 'blocked' && a.altFriendRequest?.status !== 'pending')) {
            lines.push(`聊著聊著真的起了念頭、想用某個小號（再）加${userName}好友：在回覆最後另起一行寫 [[ACTION:ALT_ADD|小號名|加好友時的招呼]]，過一陣子${userName}會收到申請。被拒絕過的要不要再來，照你的性格。`);
        }
    }
    if (room > 0) {
        lines.push(addsOn
            ? `你也可以自己開一個新的小號（還能開 ${room} 個）：在回覆最後另起一行寫 [[ACTION:OPEN_ALT|網名|帳號簡介|為什麼開|加${userName}好友的招呼]]。這很少用：只有這段對話真的讓你起了念頭（聽到關於${userName}的事、想換個身份看看${userName}、想說用本名說不出口的話……）才開；開了${userName}不會知道是你。招呼留空就先不加${userName}。`
            : `你也可以自己開一個新的小號（還能開 ${room} 個）：在回覆最後另起一行寫 [[ACTION:OPEN_ALT|網名|帳號簡介|為什麼開]]。這很少用：只有這段對話真的讓你起了念頭才開；開了${userName}不會知道是你。${userName}現在不收陌生人的好友申請，小號加不了${userName}。`);
    }
    if (scene === 'pair') lines.push(`小號的事不要在對話裡說出來，${opts.partnerName ? `「${opts.partnerName}」` : '對方'}也不知道。`);
    return `${lines.join('\n')}\n`;
}

/** 小號自己的私聊：教它說出來的標記（還沒被認出來才帶） */
export function buildAltSelfRevealPrompt(alt: Pick<CharacterProfile, 'name' | 'altOf' | 'altRevealed'>, ownerName: string, userName: string): string {
    if (!alt.altOf || alt.altRevealed) return '';
    return `\n### 說出你是誰\n你決定親口告訴${userName}「${alt.name}」其實就是你（${ownerName}）時：說完之後另起一行寫 [[ACTION:ALT_REVEAL]]。不想說就不要寫。\n`;
}
