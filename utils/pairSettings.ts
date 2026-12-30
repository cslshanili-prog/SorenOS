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
 * utils/dateStoryTime.ts 的 clockFromTime）。自定義的時間照存設定的那位（id 排前面）那邊的牆上時間填，
 * 換成一個絕對時刻後兩人共用；兩人不在同一個時區的話，各自看到的是自己那邊的鐘點。
 *
 * 跟著角色的時間（2026-12-23，Liora：角色私聊的時間沒跟上角色那邊）：沒設＝跟著兩人跟你私聊（主線）的時鐘，
 * 見面往前跳、私聊跟著跳的時候，他們之間也跟著（每次讀的時候現算，不另存）。
 * 只有一位設了時間就跟那位；兩位都設了、又不一樣，跟著比較早的那位（誰都不會記到自己還沒走到的日子）；
 * 兩位都照現實＝沒有時鐘（提示詞跟以前一字不差）。設定頁也能指定跟著哪一位，或自己設（`timeFrom: 'own'`）。
 * 舊資料只有 `time`、沒有 `timeFrom` 的，照舊算自己設的。
 */
import type { CharacterProfile, DateStoryTime } from '../types';
import { actionLanguage, buildActionNote } from './chatAction';
import { resolveChatLanguage } from './chatLanguage';
import { clockFromTime, isDefaultStoryTime, makeChatClock, type DateClock } from './dateStoryTime';
import { lineChatTime, type LineTimeChar } from './worldTime';
import { resolveCharTimeZone } from './timezone';
import { calendarWallNow, resolveCharCalendar } from './worldCalendar';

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
    /** 自己設的時間（`timeFrom` 是 'own' 才用；舊資料沒有 `timeFrom` 也算自己設）；沒有＝真實＋流動（anchorAt 在改的那一刻定） */
    time?: DateStoryTime;
    /**
     * 時間跟著誰：沒設＝自動跟著兩人的私聊時鐘（見檔頭）；兩人其中一位的 id＝跟著那位的私聊時鐘；
     * 'own'＝用上面的 `time`（沒有 `time`＝照現實）。
     */
    timeFrom?: 'own' | string;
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
 * 設定頁「自己設」改了時間：記成自己設（不再跟著角色）；真實＋流動不存時間（＝照現實），其他的從這一刻起算。
 */
/**
 * 時間設定那幾格改了（utils/timeModeEdit.ts）：照原樣存。改動是從改的那一刻起加的一段，
 * 起算點不再蓋成存的那一刻（2026-12-27：蓋了之前的訊息會被新設定重算）。
 */
export const pairTimePatch = (next: DateStoryTime | undefined): PairLineSettings =>
    ({ timeFrom: 'own', time: !next || next.source === 'off' || isDefaultStoryTime(next) ? undefined : next });

/**
 * 從「跟著誰」換成「自己設」：從這一對現在的時間接著走（流動照流動、停著照停著），照存設定那位的時區寫；
 * 照現實的就照現實。以前換過去一律變回現實，故事時間一下子跳回今天。
 */
export const pairOwnFromCurrent = (a: CharacterProfile, b: CharacterProfile, realNow = Date.now()): PairLineSettings => {
    const clock = pairClockFor(a, b, realNow);
    if (!clock || clock.off) return pairTimePatch(undefined);
    const [owner] = ownerOf(a, b);
    if (!clock.custom) return pairTimePatch(clock.frozen ? { source: 'real', flow: 'frozen', anchorAt: realNow } : undefined);
    return pairTimePatch({
        source: 'custom', flow: clock.frozen ? 'frozen' : 'flowing',
        customStart: calendarWallNow(resolveCharTimeZone(owner), resolveCharCalendar(owner), clock.now), anchorAt: realNow,
    });
};

/** 設定頁選了跟著誰：'auto'＝自動（清掉）、角色 id＝跟著那位；自己設走 pairTimePatch */
export const pairTimeFromPatch = (choice: 'auto' | string): PairLineSettings =>
    ({ timeFrom: choice === 'auto' ? undefined : choice, time: undefined });

/** 這位跟你私聊（主線）設了時間沒（沒設、關閉、真實＋流動都算沒設；帶著跳轉的不算預設） */
const chatClockSet = (c: LineTimeChar): boolean => {
    const t = lineChatTime(c);
    return !!t && t.source !== 'off' && !isDefaultStoryTime(t);
};

export type PairTimeSource =
    /** 自己設的（time 沒有＝照現實） */
    | { mode: 'own'; time?: DateStoryTime }
    /** 跟著某位的私聊時鐘；follow 沒有＝兩位都照現實。auto＝沒指定、自動挑的 */
    | { mode: 'follow'; auto: boolean; follow?: CharacterProfile };

/** 這一對的時間從哪裡來（設定頁顯示、pairClockFor 都照這個） */
export function pairTimeSource(a: CharacterProfile, b: CharacterProfile, realNow = Date.now()): PairTimeSource {
    const s = pairSettingsFor(a, b);
    if (s.timeFrom === 'own' || (!s.timeFrom && s.time)) return { mode: 'own', time: s.time };
    const picked = s.timeFrom === a.id ? a : s.timeFrom === b.id ? b : null;
    if (picked) return { mode: 'follow', auto: false, ...(chatClockSet(picked) ? { follow: picked } : {}) };
    const set = [a, b].filter(chatClockSet);
    if (set.length <= 1) return { mode: 'follow', auto: true, ...(set[0] ? { follow: set[0] } : {}) };
    // 兩位都設了：跟著比較早的那位；一樣早就跟存設定的那位
    const [owner, other] = ownerOf(a, b);
    const ownerAt = makeChatClock(owner, realNow)?.now ?? realNow;
    const otherAt = makeChatClock(other, realNow)?.now ?? realNow;
    return { mode: 'follow', auto: true, follow: otherAt < ownerAt ? other : owner };
}

/**
 * 這一對的時鐘：照 pairTimeSource。兩位都照現實（或自己設了真實＋流動）回 null（照現實，提示詞一字不差）。
 * 自己設的牆上時間照存設定那位的時區和曆法換算；跟著某位就是那位的私聊時鐘（連同跳轉）。
 */
export function pairClockFor(a: CharacterProfile, b: CharacterProfile, realNow = Date.now()): DateClock | null {
    const src = pairTimeSource(a, b, realNow);
    if (src.mode === 'follow') return src.follow ? makeChatClock(src.follow, realNow) : null;
    const time = src.time;
    if (!time || time.source === 'off' || isDefaultStoryTime(time)) return null;
    const [owner] = ownerOf(a, b);
    return clockFromTime(time, resolveCharTimeZone(owner), realNow, undefined, resolveCharCalendar(owner));
}

/** 角色私聊的動作描寫那段（開了才有；跟私聊同一份寫法，utils/chatAction.ts，動作單獨一行） */
export const PAIR_ONLINE_ACTIONS_NOTE = buildActionNote();

/**
 * 這位說話時的動作描寫那段：設了聊天語言（說話語言、夾雜或翻譯成）的，括號動作照私聊用你讀得懂的語言寫
 * （翻譯成那個，沒設就繁體中文，`actionLanguage`），不跟著外語、也不送去翻；什麼都沒設的跟以前一字不差。
 */
export const pairActionsNote = (speaker: Pick<CharacterProfile, 'chatLanguage'>): string => {
    const r = resolveChatLanguage(speaker.chatLanguage);
    return r.speak || r.mix || r.translateTo ? buildActionNote(actionLanguage(speaker.chatLanguage)) : PAIR_ONLINE_ACTIONS_NOTE;
};
