/**
 * 角色編輯頁把表單寫回角色卡時用的兩件事（apps/Character.tsx）。
 *
 * 1. 不從表單寫回的欄位：這些是別處在寫的（關係線、下戲、主動消息、小號的好友狀態），
 *    表單手上那份是打開時的舊快照，寫回去會蓋掉別處剛改的。
 * 2. 只寫改過的欄位（`changedCharFields`）：角色名片的「設定」分頁開在聊天上面，
 *    聊天那頭隨時在寫同一張卡（情緒、心聲、記憶）。整張寫回會拿舊的蓋掉新的，
 *    所以內嵌模式只把這次真的動過的欄位交出去。
 */
import type { CharacterProfile } from '../types';

export const CHAR_FORM_SKIP_FIELDS = ['lines', 'benchedAt', 'dateOfflinePause', 'activeMsg2Config', 'altFriendRequest', 'altUserFriend'] as const;

const SKIP = new Set<string>(CHAR_FORM_SKIP_FIELDS);

/** 表單裡能寫回去的那部分（拿掉別處在寫的欄位） */
export const charFormSavable = (form: CharacterProfile): Partial<CharacterProfile> => {
    const rest: Record<string, unknown> = { ...form };
    for (const key of CHAR_FORM_SKIP_FIELDS) delete rest[key];
    return rest as Partial<CharacterProfile>;
};

/**
 * 跟上一份比，哪些欄位變了。只比參照（表單每次改都是換新物件，沒動的欄位參照不變）。
 * 拿掉的欄位會以 undefined 出現在結果裡，合併回去等於清掉。換了一張卡（id 不同）回空物件。
 */
export const changedCharFields = (base: CharacterProfile | null | undefined, next: CharacterProfile): Partial<CharacterProfile> => {
    if (!base || base.id !== next.id) return {};
    const patch: Record<string, unknown> = {};
    const before = base as unknown as Record<string, unknown>;
    const after = next as unknown as Record<string, unknown>;
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
        if (SKIP.has(key) || key === 'id') continue;
        if (before[key] !== after[key]) patch[key] = after[key];
    }
    return patch as Partial<CharacterProfile>;
};
