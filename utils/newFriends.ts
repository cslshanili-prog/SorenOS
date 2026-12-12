/**
 * 新的朋友（plans/new-friends.md）：「陌生人與小號」總開關、訊息列表「新的朋友」那頁要列的東西。純邏輯。
 *
 * - 總開關 `UserProfile.strangerAddsEnabled`：沒設＝開。關著＝誰都不來：新的申請不排、
 *   已經排著的先擱著不出現（不跳提示、不列），打開就照原本的時間出現。角色照樣可以開小號。
 * - 申請本身照舊存在小號身上（`altFriendRequest`，utils/altFriend.ts）；第 3 批起陌生人與配角的申請存在它自己身上
 *   （`incomingFriendRequests`，utils/strangerFriend.ts）。兩種一起列用 friendInbox。
 */
import type { CharacterProfile, IncomingFriendRequest, UserProfile } from '../types';
import { dueAltRequests } from './altFriend';
import { altsOf } from './charAlt';
import { dueIncomingEntries } from './strangerFriend';

/** 「陌生人與小號：角色可以主動來加你」：沒設就是開 */
export const strangerAddsOn = (profile: Pick<UserProfile, 'strangerAddsEnabled'> | null | undefined): boolean =>
    profile?.strangerAddsEnabled !== false;

/** 到了、等你回的申請；總開關關著就一則都不給 */
export function visibleFriendRequests<T extends Pick<CharacterProfile, 'altOf' | 'altFriendRequest'>>(
    chars: T[], now: number, profile: Pick<UserProfile, 'strangerAddsEnabled'> | null | undefined,
): T[] {
    return strangerAddsOn(profile) ? dueAltRequests(chars, now) : [];
}

/** 總開關關著時擱著的申請（已經到了的＋還在路上的；小號和陌生人都算） */
export function heldFriendRequestCount(
    chars: Array<Pick<CharacterProfile, 'altOf' | 'altFriendRequest'> & Partial<Pick<CharacterProfile, 'incomingFriendRequests'>>>,
    profile: Pick<UserProfile, 'strangerAddsEnabled'> | null | undefined,
): number {
    if (strangerAddsOn(profile)) return 0;
    const alts = chars.filter(c => c.altOf && c.altFriendRequest?.status === 'pending').length;
    const strangers = chars.reduce((n, c) => n + Object.values(c.incomingFriendRequests || {}).filter(r => r.status === 'pending').length, 0);
    return alts + strangers;
}

/** 「新的朋友」的一則申請：小號的（存在小號身上），或陌生人／配角的（存在它身上、照卡分） */
export type FriendInboxItem<T> =
    | { kind: 'alt'; char: T; personaKey: string; greeting: string; at: number; key: string }
    | { kind: 'incoming'; char: T; personaKey: string; greeting: string; at: number; key: string; req: IncomingFriendRequest };

/** 到了、等你回的申請（小號和陌生人一起，新的在前）；總開關關著就一則都不給 */
export function friendInbox<T extends Pick<CharacterProfile, 'id' | 'altOf' | 'altFriendRequest'> & Partial<Pick<CharacterProfile, 'incomingFriendRequests'>>>(
    chars: T[], now: number, profile: Pick<UserProfile, 'strangerAddsEnabled'> | null | undefined,
): FriendInboxItem<T>[] {
    if (!strangerAddsOn(profile)) return [];
    const alts: FriendInboxItem<T>[] = dueAltRequests(chars, now).map(c => ({
        kind: 'alt', char: c, personaKey: c.altFriendRequest!.personaKey, greeting: c.altFriendRequest!.greeting,
        at: c.altFriendRequest!.at, key: `alt:${c.id}:${c.altFriendRequest!.at}`,
    }));
    const strangers: FriendInboxItem<T>[] = dueIncomingEntries(chars, now).map(({ char, req }) => ({
        kind: 'incoming', char, personaKey: req.personaKey, greeting: req.greeting, at: req.at, req,
        key: `in:${char.id}:${req.personaKey}:${req.at}`,
    }));
    return [...alts, ...strangers].sort((a, b) => b.at - a.at);
}

export interface AltOverviewGroup<T> {
    owner: T;
    alts: T[];
}

/**
 * 小號總覽（上帝視角）：照本人分組，本人和小號都照角色清單的順序（新開的在後）。
 * 本人已經不在的小號不列（刪本人會一起刪，這裡只是保險）。
 */
export function altOverview<T extends Pick<CharacterProfile, 'id' | 'altOf'>>(chars: T[]): AltOverviewGroup<T>[] {
    const out: AltOverviewGroup<T>[] = [];
    for (const owner of chars) {
        if (owner.altOf) continue;
        const alts = altsOf(owner.id, chars);
        if (alts.length) out.push({ owner, alts });
    }
    return out;
}

/** 可以幫它開小號的角色（不是小號本身）；同一層照原順序 */
export const altOwnerCandidates = <T extends Pick<CharacterProfile, 'altOf'>>(chars: T[]): T[] => chars.filter(c => !c.altOf);
