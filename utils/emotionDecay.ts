/**
 * 情緒褪色（plans/offline-date-redesign.md「情緒」，私聊和見面共用）。
 *
 * 每個 buff 的強度 1／2／3＝淺／中／深，從 since 起照半衰期衰減：
 * 淺 6 小時、中 1 天、深 3.5 天。剩下不到 FADE_FLOOR 就當已經淡掉，不顯示、不帶進提示詞，
 * 下次情緒評估落庫時清掉。舊資料沒有 since 的不褪（評估跑過一次就會補上）。
 *
 * 提示詞裡帶的還是評估模型寫的「當下情緒總結」（buffInjection），後面補一行此刻還剩什麼、多強：
 * 總結是幾小時前寫的，模型才知道哪些已經淡了。全部淡掉就不帶。
 *
 * 照哪把尺褪（2026-12-16，Liora：設了自定義時間，情緒還照現實時間褪）：since／buffInjectionAt 存的一律是現實時刻，
 * 讀的時候照這條線的故事時鐘換算（跟訊息時間戳同一套：存現實、讀時 clock.map）。私聊照私聊的時鐘（makeChatClock），
 * 見面照那場見面的時鐘（makeDateClock，見面沒設就跟著私聊）；時間靜止就不褪，往後跳了就照跳過去的時間褪。
 * 沒設時間（真實＋流動）照現實，跟以前一字不差。下面每個函式的 now 可以給數字（現實時刻）或 EmotionTime。
 */

import type { CharacterBuff, CharacterProfile, DateStory } from '../types';
import { makeChatClock, makeDateClock, type DateClock } from './dateStoryTime';

const HOUR = 3_600_000;
export const BUFF_HALF_LIFE_MS: Record<1 | 2 | 3, number> = { 1: 6 * HOUR, 2: 24 * HOUR, 3: 84 * HOUR };
/** 剩下的強度（以「淺」＝1 為單位）低於這個就當淡掉了 */
export const BUFF_FADE_FLOOR = 0.3;
/** 最多存幾條；帶進提示詞的最多幾條 */
export const BUFF_STORE_MAX = 12;
export const BUFF_INJECT_MAX = 6;

/** 現實時刻 → 故事時刻 */
export type StoryMap = (realMs: number) => number;
/** 情緒照哪把尺算：real＝現實的現在（新情緒的 since 蓋這個）；now＝故事裡的現在；at＝把存著的現實時刻換成故事時刻 */
export interface EmotionTime {
    real: number; now: number; at: StoryMap;
    /** 照的是故事時鐘（不是現實）：畫面要說一聲 */
    story?: boolean;
    /** 故事時間停著：情緒不會褪 */
    frozen?: boolean;
}
/** 數字＝現實時刻（照現實褪，舊的呼叫法） */
export type EmotionNow = number | EmotionTime;

const sameTime: StoryMap = ms => ms;
const asTime = (now: EmotionNow | undefined): EmotionTime => {
    if (typeof now === 'object' && now) return now;
    const real = now ?? Date.now();
    return { real, now: real, at: sameTime };
};

/** 照一個時鐘算；沒有時鐘（或時間關著）就照現實 */
export const emotionTimeOf = (clock: Pick<DateClock, 'map' | 'off' | 'frozen'> | null | undefined, realNow = Date.now()): EmotionTime =>
    clock && !clock.off
        ? { real: realNow, now: clock.map(realNow), at: clock.map, story: true, frozen: !!clock.frozen }
        : { real: realNow, now: realNow, at: sameTime };
/** 私聊這條線的情緒時間（char 是線的視圖，chatTime 跟著線走） */
export const chatEmotionTime = (char: Pick<CharacterProfile, 'chatTime' | 'customTimezoneEnabled' | 'customTimezone' | 'groupId'>, realNow = Date.now()): EmotionTime =>
    emotionTimeOf(makeChatClock(char, realNow), realNow);
/** 見面這一場的情緒時間（見面沒設時間就跟著私聊；明確設了真實就是現實） */
export const dateEmotionTime = (char: CharacterProfile, story: DateStory | null | undefined, realNow = Date.now()): EmotionTime =>
    emotionTimeOf(makeDateClock(char, story, realNow), realNow);

/** 從 since 到現在，故事裡過了多久（往回跳的算 0） */
const elapsedSince = (t: EmotionTime, since: number): number => Math.max(0, t.now - t.at(since));

const level = (buff: CharacterBuff): 1 | 2 | 3 => {
    const n = Math.round(Number(buff.intensity));
    return n <= 1 ? 1 : n >= 3 ? 3 : 2;
};

/** 此刻還剩多強（0–3）；沒有 since 的不褪 */
export const buffStrength = (buff: CharacterBuff, now: EmotionNow = Date.now()): number => {
    const base = level(buff);
    if (!buff.since || !Number.isFinite(buff.since)) return base;
    const elapsed = elapsedSince(asTime(now), buff.since);
    return base * Math.pow(0.5, elapsed / BUFF_HALF_LIFE_MS[base]);
};

/** 這個情緒在故事裡持續多久了（沒有 since 回 null）：畫面的「幾小時前」用 */
export const buffAge = (buff: CharacterBuff, now: EmotionNow = Date.now()): number | null =>
    buff.since && Number.isFinite(buff.since) ? elapsedSince(asTime(now), buff.since) : null;

/** 還沒淡掉的，照此刻的強度排（強的在前） */
export const liveBuffs = (buffs: CharacterBuff[] | undefined, now: EmotionNow = Date.now()): CharacterBuff[] =>
    (buffs || [])
        .map((buff, index) => ({ buff, index, strength: buffStrength(buff, now) }))
        .filter(item => item.strength >= BUFF_FADE_FLOOR)
        .sort((a, b) => b.strength - a.strength || a.index - b.index)
        .map(item => item.buff);

/** 此刻強度換成 5 格（●●●○○）跟剩幾成，給畫面和提示詞用 */
export const buffStrengthDots = (buff: CharacterBuff, now: EmotionNow = Date.now()): string => {
    const filled = Math.max(1, Math.min(5, Math.round((buffStrength(buff, now) / 3) * 5)));
    return '●'.repeat(filled) + '○'.repeat(5 - filled);
};
/** 跟它剛定下來時比，還剩幾成（0–1），給強度條用 */
export const buffRemaining = (buff: CharacterBuff, now: EmotionNow = Date.now()): number => Math.max(0, Math.min(1, buffStrength(buff, now) / level(buff)));

/**
 * 評估模型給的新 buff 補上 since：同一個情緒（id 或 name 對得上）強度沒變就沿用原本的時間、繼續褪；
 * 強度變了或是新的，就從現在算（蓋現實時刻）。然後去掉已經淡掉的（照故事時間判斷），留最強的 BUFF_STORE_MAX 條。
 */
export const settleBuffs = (previous: CharacterBuff[] | undefined, next: CharacterBuff[], now: EmotionNow = Date.now()): CharacterBuff[] => {
    const t = asTime(now);
    const prev = previous || [];
    const stamped = next.map(buff => {
        const match = prev.find(old => old.id === buff.id) || prev.find(old => old.name === buff.name);
        const since = match && match.since && level(match) === level(buff) ? match.since : t.real;
        return { ...buff, since };
    });
    return liveBuffs(stamped, t).slice(0, BUFF_STORE_MAX);
};

/**
 * 情緒評估提示詞裡接在「當前Buff狀態」後面的一句（2026-12-16 Liora：私聊時間停在 12/4，舊的情緒寫著「十天空白」，
 * 時間停著不褪，評估又照著現有的 buff「維護」，十天就一直被抄下去）。只在有情緒或情緒總結時帶。
 */
export const EMOTION_STALE_TIME_NOTE = '（上面這些情緒的說明、上下文裡的情緒總結都是之前寫的。裡面講到的時間——隔了幾天、多久沒聯絡、那件事是哪天——一律照上下文的「現在是」和對話歷史上的時間重新核對：對不上就照實改寫，不要照抄，這種情況算有變化（changed: true）；對得上就照舊。）';

export type BuffEdit = Partial<Pick<CharacterBuff, 'label' | 'description' | 'emoji' | 'intensity'>>;

/**
 * 用戶在情緒面板手動改一條情緒（2026-12-16 Liora：時間停著時情緒不褪，評估寫錯的「十天」只能刪不能改）。
 * 名稱、說明、表情照改（名稱清空不算、說明和表情清空就拿掉）；強度改到另一檔就從現在重新算（蓋現實時刻，跟評估定下新強度一樣），
 * 沒換檔沿用原本的時間繼續褪。找不到這條就原樣回。
 */
export const editBuff = (buffs: CharacterBuff[] | undefined, id: string, patch: BuffEdit, realNow = Date.now()): CharacterBuff[] =>
    (buffs || []).map(buff => {
        if (buff.id !== id) return buff;
        const next: CharacterBuff = { ...buff };
        const label = patch.label?.trim();
        if (label) next.label = label;
        if (patch.description !== undefined) {
            const description = patch.description.trim();
            if (description) next.description = description;
            else delete next.description;
        }
        if (patch.emoji !== undefined) {
            const emoji = patch.emoji.trim();
            if (emoji) next.emoji = emoji;
            else delete next.emoji;
        }
        if (patch.intensity !== undefined) {
            const wanted = level({ ...buff, intensity: patch.intensity });
            if (wanted !== level(buff)) {
                next.intensity = wanted;
                next.since = realNow;
            }
        }
        return next;
    });

const describeAge = (ms: number): string => {
    // 刻度粗一點：提示詞裡這行每分鐘都變的話，每輪送出的系統提示詞都不一樣，提示詞快取就沒用了
    if (ms < HOUR) return '不到 1 小時';
    if (ms < 48 * HOUR) return `${Math.round(ms / HOUR)} 小時`;
    return `${Math.round(ms / (24 * HOUR))} 天`;
};

/** 故事時間跳過多少，情緒評估就一定要重寫總結 */
export const EMOTION_SKIP_MIN_MS = 30 * 60_000;

/**
 * 上次寫情緒總結之後，故事裡的時間比現實多走了多少（往前跳過的部分）。不是故事時鐘、不知道總結哪時寫的回 0。
 * 時間停著時現實經過的不算，只算跳過的。
 */
export const emotionTimeSkipped = (t: EmotionTime, writtenAt: number | undefined): number => {
    if (!t.story || !writtenAt || !Number.isFinite(writtenAt)) return 0;
    const storyElapsed = t.now - t.at(writtenAt);
    const realElapsed = t.frozen ? 0 : Math.max(0, t.real - writtenAt);
    return Math.max(0, storyElapsed - realElapsed);
};

/**
 * 情緒評估提示詞裡「時間跳過了，這次一定要重寫」那句（2026-12-23 Liora：見面跳到隔天早上，情緒總結還寫著前一晚 23:38——
 * 評估每輪都回「沒有變化」，總結就一直沒改）。跳過不到 EMOTION_SKIP_MIN_MS 回空字串，提示詞一字不差。
 * fmt 照角色的時區與曆法把故事時刻寫成字。
 */
export const emotionSkipNote = (t: EmotionTime, writtenAt: number | undefined, fmt: (ms: number) => string): string => {
    const skipped = emotionTimeSkipped(t, writtenAt);
    if (skipped < EMOTION_SKIP_MIN_MS) return '';
    return `（⏩ 時間跳過了：上一次寫情緒總結時，故事裡是 ${fmt(t.at(writtenAt!))}；現在是 ${fmt(t.now)}，中間跳過了約 ${describeAge(skipped)}。這次一定要 changed: true：照現在的時間、地點與處境重寫 injection——總結裡寫的時刻、「今天／昨天」、隔了多久都照現在改；buffs 照這段時間的沉澱或淡去調整強度與說明，不要照抄。）`;
};

/** 帶進提示詞的情緒段；沒開情緒、沒有東西、或全部淡掉都回空字串 */
export const buildEmotionInjection = (char: Pick<CharacterProfile, 'activeBuffs' | 'buffInjection' | 'buffInjectionAt'>, now: EmotionNow = Date.now()): string => {
    const t = asTime(now);
    const summary = (char.buffInjection || '').trim();
    const stored = char.activeBuffs || [];
    // 舊資料：沒有任何時間戳就照原樣帶（評估跑過一次才開始褪）
    const timed = stored.some(buff => buff.since);
    if (!timed) return summary;
    const live = liveBuffs(stored, t).slice(0, BUFF_INJECT_MAX);
    if (!live.length) return '';
    const list = live.map(buff => `${buff.emoji ? `${buff.emoji} ` : ''}${buff.label} ${buffStrengthDots(buff, t)}`).join('、');
    const age = char.buffInjectionAt ? `這段情緒總結寫於 ${describeAge(elapsedSince(t, char.buffInjectionAt))}前。` : '';
    const line = `（${age}此刻還在的情緒：${list}；沒列出來的都已經淡掉了，別再照著演。）`;
    return summary ? `${summary}\n${line}` : `### 當下情緒\n${line}`;
};

/** 給情緒評估模型看的「當前 buff」：強度換成此刻的、附上持續多久，已淡掉的不給 */
export const buffsForEvaluation = (buffs: CharacterBuff[] | undefined, now: EmotionNow = Date.now()) => {
    const t = asTime(now);
    return liveBuffs(buffs, t).map(buff => {
        const { since, ...rest } = buff;
        const strength = buffStrength(buff, t);
        return {
            ...rest,
            intensity: (strength >= 2.5 ? 3 : strength >= 1.5 ? 2 : 1) as 1 | 2 | 3,
            ...(since ? { 已持續: describeAge(elapsedSince(t, since)) } : {}),
        };
    });
};
