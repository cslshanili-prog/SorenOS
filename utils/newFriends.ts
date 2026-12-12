/**
 * 新的朋友（plans/new-friends.md）：「陌生人與小號」總開關、訊息列表「新的朋友」那頁要列的東西。純邏輯。
 *
 * - 總開關 `UserProfile.strangerAddsEnabled`：沒設＝開。關著＝誰都不來：新的申請不排、
 *   已經排著的先擱著不出現（不跳提示、不列），打開就照原本的時間出現。角色照樣可以開小號。
 * - 申請本身照舊存在小號身上（`altFriendRequest`，utils/altFriend.ts）。
 */
import type { CharacterProfile, UserProfile } from '../types';
import { dueAltRequests } from './altFriend';
import { altsOf } from './charAlt';

/** 「陌生人與小號：角色可以主動來加你」：沒設就是開 */
export const strangerAddsOn = (profile: Pick<UserProfile, 'strangerAddsEnabled'> | null | undefined): boolean =>
    profile?.strangerAddsEnabled !== false;

/** 到了、等你回的申請；總開關關著就一則都不給 */
export function visibleFriendRequests<T extends Pick<CharacterProfile, 'altOf' | 'altFriendRequest'>>(
    chars: T[], now: number, profile: Pick<UserProfile, 'strangerAddsEnabled'> | null | undefined,
): T[] {
    return strangerAddsOn(profile) ? dueAltRequests(chars, now) : [];
}

/** 總開關關著時擱著的申請（已經到了的＋還在路上的） */
export function heldFriendRequestCount(chars: Array<Pick<CharacterProfile, 'altOf' | 'altFriendRequest'>>, profile: Pick<UserProfile, 'strangerAddsEnabled'> | null | undefined): number {
    if (strangerAddsOn(profile)) return 0;
    return chars.filter(c => c.altOf && c.altFriendRequest?.status === 'pending').length;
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
