/**
 * 私下找人的開關與「多常」（plans/side-messages-lively.md 第 10 節，2026-12-15 Liora）。零依賴，worker 也用。
 *
 * 開關：**沒設＝關**（以前沒設＝開，用戶回報沒開卻一直被私訊）。欄位沿用原本的 xxxOff：
 *   私聊 `CharacterProfile.sideMessagesOff`、群 `GroupProfile.sidePrivateOff`／`sideDmOff`、角色私聊 `PairLineSettings` 同名兩個。
 *   開＝存 false、關＝存 true；讀一律 `sideSwitchOn`，寫一律 `sideSwitchValue`。
 *
 * 多常：百分比 10～100，一格 10，意思是大約幾成的輪次會私下去找人（沒擲中的那一輪，說話當下不教、聊完也不想）。
 *   群聊預設 30（一輪好幾位成員，太多會被嫌），私聊、角色私聊預設 100（跟以前一樣）。
 *   群聊、角色私聊每一輪擲一次（私下找你、私訊別的角色各擲各的）；你的私聊每一段擲一次（utils/sideThink.ts 的 sideSegmentHit）。
 */

export const SIDE_RATE_STEP = 10;
export const SIDE_RATE_MIN = 10;
export const SIDE_RATE_MAX = 100;
/** 群聊的預設：大約三輪一次 */
export const SIDE_RATE_GROUP_DEFAULT = 30;
/** 你的私聊、角色私聊的預設：每一輪都會想（跟以前一樣） */
export const SIDE_RATE_LINE_DEFAULT = 100;

/** 滑桿的每一格 */
export const SIDE_RATE_OPTIONS: number[] = Array.from({ length: (SIDE_RATE_MAX - SIDE_RATE_MIN) / SIDE_RATE_STEP + 1 }, (_, i) => SIDE_RATE_MIN + i * SIDE_RATE_STEP);

/** 開關開著沒：只有明確存了 false（打開過）才算開 */
export const sideSwitchOn = (off: boolean | null | undefined): boolean => off === false;

/** 要存進 xxxOff 的值 */
export const sideSwitchValue = (on: boolean): boolean => !on;

/** 讀頻率：沒設或亂填照預設，夾在 10～100、對齊到一格 */
export function sideRate(value: unknown, fallback: number): number {
    const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    const snapped = Math.round(n / SIDE_RATE_STEP) * SIDE_RATE_STEP;
    return Math.min(SIDE_RATE_MAX, Math.max(SIDE_RATE_MIN, snapped));
}

/** 擲一次：100 一定中 */
export const sideRoll = (rate: number, rand: () => number = Math.random): boolean => rate >= SIDE_RATE_MAX || rand() * 100 < rate;

/** 一輪擲出來的：這一輪私下找你／私訊別的角色有沒有輪到 */
export interface SideRoll {
    private: boolean;
    dm: boolean;
}

/** 有私下找人兩個開關＋兩個頻率的設定（群、角色私聊這一對） */
export interface SideRoundSettings {
    sidePrivateOff?: boolean;
    sideDmOff?: boolean;
    sidePrivateRate?: number;
    sideDmRate?: number;
}

/** 這一輪擲骰：開關關著的那種一定不中 */
export function rollSideRound(s: SideRoundSettings | null | undefined, defaultRate: number, rand: () => number = Math.random): SideRoll {
    return {
        private: sideSwitchOn(s?.sidePrivateOff) && sideRoll(sideRate(s?.sidePrivateRate, defaultRate), rand),
        dm: sideSwitchOn(s?.sideDmOff) && sideRoll(sideRate(s?.sideDmRate, defaultRate), rand),
    };
}

/** 給人看的一句：「大約十輪裡三輪」「每一輪都會想」 */
export function sideRateHint(rate: number, unit = '輪'): string {
    const r = sideRate(rate, SIDE_RATE_MAX);
    if (r >= SIDE_RATE_MAX) return `每一${unit}都會想要不要找人`;
    return `大約十${unit}裡有 ${r / SIDE_RATE_STEP} ${unit}會想要不要找人`;
}
