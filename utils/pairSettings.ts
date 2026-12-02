/**
 * 角色私聊這一對自己的設定（2026-12-02，Liora：主動私下找人、動作描寫要能自己決定）。
 *
 * 跟群聊一樣「場景各管各的」：你的私聊、群聊、角色私聊各有自己的開關；角色聊天設定裡的
 * 「允許 TA 私下找別人」只管 TA 跟你的私聊，不管這裡。
 *
 * 存在兩人裡 id 排在前面那位的角色卡上（`pairLineSettings[另一位的 id]`），跟著角色一起備份
 * （純文字備份也帶得到）；刪掉角色就跟著沒了。沒設過＝全部照預設（私下找人開、動作描寫關），
 * 跟這功能出現之前一樣。
 */
import type { CharacterProfile } from '../types';

export interface PairLineSettings {
    /** 他們聊到你的某張身份卡時，不可以私下找你（PRIVATE）；預設可以 */
    sidePrivateOff?: boolean;
    /** 他們聊到別的角色時，不可以去私訊那個角色（DM）；預設可以 */
    sideDmOff?: boolean;
    /** 兩邊都可以用括號帶一點神態、小動作（寫法跟你私聊的「線上模式動作描寫」一樣）；預設關 */
    onlineActions?: boolean;
}

type PairChar = Pick<CharacterProfile, 'id' | 'pairLineSettings'>;

/** 這一對的設定存在誰身上：id 排前面的那位 */
const ownerOf = <T extends PairChar>(a: T, b: T): [T, T] => (a.id <= b.id ? [a, b] : [b, a]);

export function pairSettingsFor(a: PairChar, b: PairChar): PairLineSettings {
    const [owner, other] = ownerOf(a, b);
    return owner.pairLineSettings?.[other.id] || {};
}

/** 改這一對的設定（只寫有給的欄位） */
export function updatePairSettings(
    a: PairChar, b: PairChar, patch: PairLineSettings,
    updateCharacter: (id: string, updates: (prev: CharacterProfile) => Partial<CharacterProfile>) => void,
): void {
    const [owner, other] = ownerOf(a, b);
    updateCharacter(owner.id, cur => ({
        pairLineSettings: { ...(cur.pairLineSettings || {}), [other.id]: { ...(cur.pairLineSettings?.[other.id] || {}), ...patch } },
    }));
}

/** 角色私聊的動作描寫那段（開了才有；寫法對齊私聊 chatPrompts 的 onlineActions） */
export const PAIR_ONLINE_ACTIONS_NOTE = '可以偶爾用全形括號帶一點你此刻的神態或小動作，像「（揉了揉眼睛）剛睡醒」：一則訊息最多一處、一句話以內，寫的是你這邊螢幕前的樣子；不要寫成小說旁白、不要描寫對方、不要寫你們面對面的互動。';
