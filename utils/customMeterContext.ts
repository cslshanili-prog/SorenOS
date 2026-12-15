import type { CharacterCustomMeter } from '../types';
import { formatRelativeAge } from './groupChat/relativeTime';

/**
 * 「日程/情緒」裡的心聲／好感度跟聊天之間的兩條線（2026-10-05，用戶反映「裡外不連續」）：
 * 1. 重新生成時帶上一次的結果，讓新的接著舊的寫，好感度不再每次從零打分。
 * 2. 條目勾了「帶進聊天」（shareWithChar）就放進私聊易變段，角色自己知道心裡在想什麼。
 *    好感度只帶那句狀態心聲，不帶數字——給數字角色很容易出戲說「我對你好感 85」。
 */

type MeterSnapshot = Pick<CharacterCustomMeter, 'content' | 'value' | 'statusNote' | 'updatedAt'> & Partial<Pick<CharacterCustomMeter, 'range'>>;

/**
 * 好感度的範圍（2026-10-11）：舊的 0～100，或雙向 -100～100（0 是中立、負數是反感）。
 */
export const meterRange = (entry: Pick<CharacterCustomMeter, 'range'>): { min: number; max: number } =>
    entry.range === 'bipolar' ? { min: -100, max: 100 } : { min: 0, max: 100 };

export const clampMeterValue = (value: number, entry: Pick<CharacterCustomMeter, 'range'>): number => {
    const { min, max } = meterRange(entry);
    return Math.max(min, Math.min(max, Math.round(value)));
};

/**
 * 切換範圍時把分數換算過去，意思不變（Liora 選的 A 方案）：
 * 0～100 的 50 是「普通」→ 雙向的 0；85 → 70；20 → -60。反過來也一樣。
 */
export function convertMeterValue(value: number | undefined, from: CharacterCustomMeter['range'], to: CharacterCustomMeter['range']): number | undefined {
    if (typeof value !== 'number' || from === to) return value;
    return to === 'bipolar' ? Math.round(value * 2 - 100) : Math.round((value + 100) / 2);
}

/** 分數給人看的寫法：雙向的正數帶「+」。 */
export const formatMeterValue = (value: number, entry: Pick<CharacterCustomMeter, 'range'>): string =>
    entry.range === 'bipolar' && value > 0 ? `+${value}` : String(value);

const ageLabel = (ts: number | undefined, now: number) => (ts ? `（${formatRelativeAge(ts, now)}）` : '');

/**
 * 上一次寫的「十天沒聯絡」「三天前那晚」會被接著寫的那次照抄下去（2026-12-16 Liora 回報：時間改照聊天的時鐘之後，
 * 心聲還是一直說十天）。時間一律照這次的「現在」和聊天記錄重新算。
 */
const STALE_TIME_NOTE = '上一次裡講到的時間（過了幾天、多久沒聯絡、那晚是什麼時候）是那時候的說法，可能已經不準：這次一律照參考資料裡的「現在」和聊天記錄上的時間重新算，不要照抄。';

/** 生成提示詞裡「上一次」那段；還沒生成過就是空字串。 */
export function buildPreviousMeterNote(kind: 'text' | 'number', entry: MeterSnapshot, now: number = Date.now()): string {
    if (kind === 'text') {
        const prev = entry.content?.trim();
        if (!prev) return '';
        return [
            `上一次的心聲${ageLabel(entry.updatedAt, now)}：`,
            prev,
            '',
            '這次是接著寫，不是重新開始：心情可以變、可以推翻上一次，但要接得上這之後發生的事；不要重複上一次的句子。',
            STALE_TIME_NOTE,
        ].join('\n');
    }
    if (typeof entry.value !== 'number') return '';
    const note = entry.statusNote?.trim();
    return [
        `上一次的評估${ageLabel(entry.updatedAt, now)}：${entry.value} 分（範圍 ${meterRange(entry).min}～${meterRange(entry).max}）${note ? `，那時的心聲是「${note}」` : ''}。`,
        '這次是延續，不是重新打分：以上一次為基礎，按這之後的對話調整。',
        '分數可以往上也可以往下，不是只能加：方向照這個條目的意思和最近發生的事來判斷（拿好感來說，聊得開心、被在乎就加；吵架、被冷落、失望就減）。',
        '沒發生什麼特別的事就維持或只小幅變動（幾分以內），有明確的大事才大幅升降。',
        ...(note ? [STALE_TIME_NOTE] : []),
    ].join('\n');
}

/**
 * 私聊易變段「你此刻的心裡話」：只收勾了 shareWithChar、而且已經生成過內容的條目。
 * withAge=false 給主動消息模板（fire_pack）用：到點才渲染，「約 2 小時前」會過期，乾脆不寫。
 * 私聊設了自定義／靜止的時間：now 給故事裡的現在、at 把存的現實時間戳換成故事時間（聊天時鐘的 map），
 * 「約幾小時前」照故事時間說；沒給就是現實時間。
 */
export function buildInnerStateBlock(
    innerVoices: CharacterCustomMeter[] | undefined,
    affinities: CharacterCustomMeter[] | undefined,
    options: { now?: number; withAge?: boolean; at?: (realMs: number) => number } = {},
): string {
    const now = options.now ?? Date.now();
    const withAge = options.withAge ?? true;
    const at = options.at;
    const ageOf = (ts: number | undefined, nowMs: number) => ageLabel(ts && at ? at(ts) : ts, nowMs);
    const lines: string[] = [];
    for (const e of innerVoices || []) {
        const text = e.shareWithChar ? e.content?.trim() : '';
        if (text) lines.push(`- ${e.title}${withAge ? ageOf(e.updatedAt, now) : ''}：${text.replace(/\s*\n+\s*/g, ' ')}`);
    }
    for (const e of affinities || []) {
        const note = e.shareWithChar ? e.statusNote?.trim() : '';
        if (note) lines.push(`- ${e.title}${withAge ? ageOf(e.updatedAt, now) : ''}：${note}`);
    }
    if (lines.length === 0) return '';
    return [
        '',
        '### 你此刻的心裡話（只有你自己知道）',
        ...lines,
        '這些是你自己心裡的狀態，會影響你說話的語氣和態度；不要原封不動說出來，也不要提到任何分數或數值。',
        '',
    ].join('\n');
}
