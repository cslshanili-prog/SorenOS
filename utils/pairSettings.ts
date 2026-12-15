/**
 * 角色私聊這一對自己的設定（2026-12-02，Liora：主動私下找人、動作描寫要能自己決定）。
 *
 * 跟群聊一樣「場景各管各的」：你的私聊、群聊、角色私聊各有自己的開關；角色聊天設定裡的
 * 「允許 TA 私下找別人」只管 TA 跟你的私聊，不管這裡。
 *
 * 存在兩人裡 id 排在前面那位的角色卡上（`pairLineSettings[另一位的 id]`），跟著角色一起備份
 * （純文字備份也帶得到）；刪掉角色就跟著沒了。沒設過＝全部照預設（私下找人關、動作描寫關；
 * 私下找人 2026-12-15 起預設關，以前是開）。
 *
 * 時間（2026-12-12，Liora）：這一對現在幾點，跟私聊的「時間」同一套（真實／自定義 × 流動／靜止，
 * utils/dateStoryTime.ts 的 clockFromTime）。沒設＝真實＋流動：兩人各照自己的時區報現實時間（跟以前一字不差）。
 * 自定義的時間照存設定的那位（id 排前面）那邊的牆上時間填，換成一個絕對時刻後兩人共用；
 * 兩人不在同一個時區的話，各自看到的是自己那邊的鐘點。
 */
import type { CharacterProfile, DateStoryTime } from '../types';
import { buildActionNote } from './chatAction';
import { clockFromTime, isDefaultStoryTime, type DateClock } from './dateStoryTime';
import { resolveCharTimeZone } from './timezone';
import { resolveCharCalendar } from './worldCalendar';

export interface PairLineSettings {
    /**
     * 他們聊到你的某張身份卡時，可不可以私下找你（PRIVATE）。**沒設＝不可以**（2026-12-15 起，以前沒設＝可以）：
     * 可以＝false、不可以＝true，讀寫一律 utils/sideRate.ts 的 sideSwitchOn／sideSwitchValue
     */
    sidePrivateOff?: boolean;
    /** 他們聊到別的角色時，可不可以去私訊那個角色（DM）；同上，沒設＝不可以 */
    sideDmOff?: boolean;
    /** 私下找你多常：百分比 10～100（沒設＝100），每一輪擲一次（utils/sideRate.ts） */
    sidePrivateRate?: number;
    /** 私訊別的角色多常：同上 */
    sideDmRate?: number;
    /** 兩邊都可以用括號帶一點神態、小動作（寫法跟你私聊的「線上模式動作描寫」一樣）；預設關 */
    onlineActions?: boolean;
    /** 這一對現在幾點；沒有＝真實＋流動（anchorAt 在改的那一刻定） */
    time?: DateStoryTime;
}

type PairChar = Pick<CharacterProfile, 'id' | 'pairLineSettings'>;

/** 這一對的設定存在誰身上：id 排前面的那位 */
export const ownerOf = <T extends PairChar>(a: T, b: T): [T, T] => (a.id <= b.id ? [a, b] : [b, a]);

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

/**
 * 設定頁改了時間：真實＋流動存成沒有（跟沒設過一樣）；其他的從這一刻起算。
 */
export const pairTimePatch = (next: DateStoryTime | undefined, now = Date.now()): PairLineSettings =>
    ({ time: !next || next.source === 'off' || isDefaultStoryTime(next) ? undefined : { ...next, anchorAt: now } });

/**
 * 這一對的時鐘：沒設回 null（照現實，提示詞一字不差）。自定義的牆上時間照存設定那位的時區和曆法換算。
 */
export function pairClockFor(a: CharacterProfile, b: CharacterProfile, realNow = Date.now()): DateClock | null {
    const time = pairSettingsFor(a, b).time;
    if (!time || time.source === 'off' || isDefaultStoryTime(time)) return null;
    const [owner] = ownerOf(a, b);
    return clockFromTime(time, resolveCharTimeZone(owner), realNow, undefined, resolveCharCalendar(owner));
}

/** 角色私聊的動作描寫那段（開了才有；跟私聊同一份寫法，utils/chatAction.ts，動作單獨一行） */
export const PAIR_ONLINE_ACTIONS_NOTE = buildActionNote();
