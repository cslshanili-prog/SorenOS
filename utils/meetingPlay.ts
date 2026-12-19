/**
 * 這場是演的（plans/meeting-merge.md 7.3）：提示詞那幾段的純文字。
 *
 * - 存哪：正本在演戲線程 `meet-play:<故事 id>`（`utils/meetingCast.ts` 的 `playThreadId`／`meetingThreadOf`），
 *   寫一律走 `saveDateRow`，讀照故事讀。
 * - 送什麼：最前面一段「這場是演的」（`meetingPlayFrame`）。
 *   - 不帶記憶（`carryMemory` 沒設＝不帶）：每位只帶名字、人設（身份、內在認知）、世界觀、對話範例與招牌台詞；
 *     檔案開頭那句換成 `meetingPlayActorIntro`。召回、最近私聊、印象、羈絆、好感、關係、情緒都不帶。
 *   - 帶記憶：照真的見面那樣帶，外面包一層「戲外記憶」（`meetingOffstageEnvelope`）：記憶裡的「你」是現實裡跟 TA
 *     互動的那位，不是戲裡的人物。
 * - 不算數：不評估情緒好感、不進記憶宮殿、不寫羈絆片段、不算私聊的「距離上次」；時間跳轉只動這場。
 * 組裝在 `utils/meetingMultiPayload.ts`（演的那場一律走多人那套）。
 */

import type { DateStory } from '../types';

/** 演員帶不帶自己的記憶（沒設＝不帶） */
export const playCarriesMemory = (story: Pick<DateStory, 'fiction' | 'carryMemory'>): boolean =>
    story.fiction === true && story.carryMemory === true;

const quote = (names: string[]): string => names.map(name => `「${name}」`).join('');

/**
 * 最前面那段「這場是演的」。
 * - actors：在場的演員（這一段）
 * - you：用戶這一方在戲裡是誰（空陣列＝沒人上台，用戶只當作者）；沒給＝照這條線那張卡，不另外說
 */
export function meetingPlayFrame(input: { actors: string[]; you?: string[]; carry: boolean }): string {
    const { actors, you, carry } = input;
    const youLine = !you
        ? ''
        : you.length === 0
            ? '- 用戶這一方沒有人上台：用戶只當作者（導演），給出的是旁白與走向，不是戲裡某個人說的話。'
            : `- 用戶這一方在戲裡是${quote(you)}，由用戶自己寫；照戲裡的設定稱呼，不要叫成現實裡的名字。`;
    return [
        '### 這場是演的',
        `- 這場見面是一齣戲：在場的${quote(actors)}都是演員，大家一起在演。戲裡的身份、情節、關係都是演出來的，不是現實裡發生的事。`,
        '- 每位演員照自己的人設演：說話的方式、性格、判斷照檔案；戲裡是什麼身份、彼此什麼關係，照這場的設定（劇情大綱、開場、用戶給的走向）。在場的人物照戲裡的設定稱呼。',
        youLine,
        carry
            ? '- 演員記得自己現實裡的事（檔案裡「戲外記憶」那段）：可以讓它影響怎麼演（默契、習慣、在意的事），但戲裡的人物不是記憶裡的那些人，戲裡的情節也不是那些事的延續。'
            : '- 演員這次只帶人設上台，不帶現實裡的記憶與關係：不要提起戲外發生過的事，也不要把誰當成現實裡認識的人。',
        '- 戲裡說的、做的都不算數：不會改變現實裡誰跟誰的關係，演完大家還是原本的自己。除非用戶要大家下戲，不要跳出戲外說「我們在演戲」。',
    ].filter(Boolean).join('\n');
}

/** 不帶記憶時每位檔案開頭那句（取代「TA 記得的事、TA 跟誰之間的事」那句） */
export const meetingPlayActorIntro = (name: string): string =>
    `（以下是演員「${name}」的人設：TA 是誰、怎麼說話。這場是演的：照這份人設演戲裡的角色，戲裡的身份照這場的設定。寫「${name}」的時候照這一塊。）`;

/**
 * 帶記憶時，一位演員的「戲外記憶」：現實裡的記憶、關係、最近的私下往來、情緒，外面包一層說清楚是誰的、「你」指誰。
 * - originalUserName：記憶裡的「你」（這位演員那條線上的你）
 * - presentNames：用戶這一方在戲裡是誰（沒給＝照這條線那張卡，就是記憶裡那位上台演）
 * - absent：記憶裡的那位這場沒上台（在場的都不是 TA，或旁觀）
 * 內容是空的回空字串。
 */
export function meetingOffstageEnvelope(input: {
    owner: string;
    content: string;
    originalUserName: string;
    presentNames?: string[];
    absent?: boolean;
}): string {
    const content = input.content.trim();
    if (!content) return '';
    const owner = input.owner.trim() || '這位演員';
    const original = input.originalUserName.trim() || '現實裡的你';
    const others = (input.presentNames || []).filter(name => name && name !== original);
    const onStageAsSelf = !input.absent && (!input.presentNames || input.presentNames.includes(original));
    const reminder = input.absent
        ? `- 「${original}」沒有上台：在場的人都不是 TA，不得把這些記憶改綁到戲裡的任何人物身上。`
        : onStageAsSelf
            ? `- 「${original}」也上台演戲：記憶裡的「你」是現實裡的 TA，戲裡 TA 演的人物照這場的設定，不要把戲裡的身份當成現實${others.length ? `，同場的${quote(others)}也不是記憶裡那位` : ''}。`
            : `- 戲裡用戶這一方是${quote(others)}，不是「${original}」：不得把這些記憶改綁到戲裡的人物身上。`;
    return [
        `### 【${owner}】戲外記憶（現實裡的事，不是這齣戲）`,
        `- 以下只屬於「${owner}」：現實裡 TA 記得的事、TA 跟誰的關係、最近的私下往來與情緒。第一人稱「我」是「${owner}」。`,
        `- 記憶裡的「你」，沒另外點名的話，指現實裡跟 TA 互動的「${original}」。`,
        reminder,
        `- 這些可以影響 TA 怎麼演，但不是戲裡的情節，戲裡的人物不知道這些。`,
        `【${owner}戲外記憶開始】`,
        content,
        `【${owner}戲外記憶結束】`,
    ].join('\n');
}
