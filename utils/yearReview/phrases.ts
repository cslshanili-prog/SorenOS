/**
 * 口頭禪（照上游 SullyOS 改寫，繁簡都認）：整則重複發的話最準，先取它；再補上常掛在句首句尾的短句。
 * 角色的氣泡長，整則重複的少，主要靠後一種。不用斷詞結果直接排名：「我真的會謝」「繃不住了」這類話一拆就散，斷詞只用來找詞的邊界。
 */
import type { ChatLine } from './chat';

export interface YearReviewPhrase { text: string; /** 這一年有幾則說過 */ count: number }
export interface YearReviewPhrases {
    mine: YearReviewPhrase[];
    theirs: YearReviewPhrase[];
    /** 一個人先常說、另一個人後來也開始說的詞；at 是後來那個人第一次說的時間 */
    borrowed: { text: string; first: 'user' | 'char'; at: number } | null;
}

const PHRASE_LIMIT = 3;
const WHOLE_MIN = 5;
const PART_MIN = 8;
/** 找「誰先說的」時每人看前幾個 */
const BORROW_POOL = 8;
/** 整句都由這些詞拼成的短句誰都在說，不算口頭禪（繁簡兩份都放） */
const COMMON = new Set(('我 你 妳 他 她 它 我們 你們 他們 她們 咱們 自己 大家 人 的 了 著 着 過 过 地 得 嗎 吗 呢 吧 啊 呀 哦 喔 嘛 唄 呗 麼 么 和 跟 與 与 或 在 從 从 到 把 被 給 给 對 对 為 为 向 讓 让 叫 '
    + '是 是不是 不是 就是 還是 还是 只是 但是 可是 不過 不过 因為 因为 所以 如果 然後 然后 而且 或者 雖然 虽然 要是 不 沒 没 沒有 没有 有 有沒有 有没有 還 还 也 都 就 才 又 再 很 太 更 最 好 會 会 不會 不会 能 不能 可以 可 要 不要 想 '
    + '說 说 說的 说的 看 看看 去 來 来 做 吃 用 知道 不知道 覺得 觉得 感覺 感觉 這 这 那 這個 这个 那個 那个 這樣 这样 那樣 那样 這麼 这么 那麼 那么 這種 这种 那種 那种 這裡 这里 那裡 那里 這些 这些 那些 什麼 什么 怎麼 怎么 怎麼樣 怎么样 為什麼 为什么 哪 哪裡 哪里 誰 谁 多少 幾 几 一 一個 一个 一下 一點 一点 有點 有点 兩 两 個 个 次 '
    + '現在 现在 今天 明天 昨天 剛剛 刚刚 剛才 刚才 時候 时候 之後 之后 以後 以后 之前 已經 已经 一直 還有 还有 其他 時間 时间 東西 东西 事情 事 上 下 裡 里 中 後 后 前 天').split(' '));
/** 點單的開關口令，是按鈕或口令替你發出來的 */
const COMMANDS = /^(?:結束|结束)?(?:麥請求|麦请求|瑞一杯)$/;
/** 應聲的話可以是口頭禪，但說不上是跟誰學的 */
const REPLIES = /^(?:好|好的|好呀|好吧|嗯+|哦+|喔+|啊+|對|对|對的|对的|是的|可以|不是|沒有|没有|知道了|哈+|嗚+|呜+)$/;

const segmenter = typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new Intl.Segmenter('zh', { granularity: 'word' }) : null;

/** 去掉表情佔位、動作標籤、連結和 @，疊字最多留三個，「哈哈哈哈哈」和「哈哈哈」算同一句。 */
const tidy = (text: string) => text
    .replace(/https?:\/\/\S+|@\S+/g, ' ').replace(/\[[^\]]*\]|【[^】]*】|（[^）]*）|\([^)]*\)/g, ' ')
    .replace(/(.)\1{2,}/gu, '$1$1$1').toLowerCase();
const trimMarks = (text: string) => text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
const length = (text: string) => Array.from(text).length;
const bump = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);

/** 一整則就是一個短句的才算；帶逗號的長句子各有各的後半截，會把同一句拆成好幾條 */
const wholeOf = (text: string) => {
    const line = trimMarks(text);
    const chars = length(line);
    return chars >= 2 && chars <= 12 && /^[\p{L}\p{N} ]*\p{L}[\p{L}\p{N} ]*$/u.test(line) && !COMMANDS.test(line) ? line : '';
};

/** 句首的頭幾個詞、句尾的末幾個詞，拼成 2 到 10 個字的短句。只取帶漢字的：外語照空白一斷全是 you、the 這種詞，只靠整則重複的那種。 */
function partsOf(text: string): Set<string> {
    const parts = new Set<string>();
    if (!segmenter) return parts;
    for (const clause of text.split(/[^\p{L}\p{N}]+/u)) {
        const size = length(clause);
        if (size < 2 || size > 60) continue;
        const words = [...segmenter.segment(clause)].map(part => part.segment);
        for (let n = 1; n <= words.length; n++) {
            for (const part of [words.slice(0, n), words.slice(-n)]) {
                const phrase = part.join('');
                const chars = length(phrase);
                if (chars >= 2 && chars <= 10 && /\p{Script=Han}/u.test(phrase) && !COMMANDS.test(phrase) && !part.every(word => COMMON.has(word))) parts.add(phrase);
            }
        }
    }
    return parts;
}

/** 這個人這一年常說的，照把握由高到低；整則重複的在前。 */
function candidates(texts: string[], names: Set<string>): string[] {
    const whole = new Map<string, number>();
    const parts = new Map<string, number>();
    for (const text of texts) {
        const line = wholeOf(text);
        if (line && !names.has(line)) bump(whole, line);
        for (const part of partsOf(text)) if (!names.has(part)) bump(parts, part);
    }
    const wholes = [...whole].filter(([, n]) => n >= WHOLE_MIN).sort((a, b) => b[1] - a[1]).map(([text]) => text);
    const min = Math.max(PART_MIN, texts.length * .002);
    const frequent = [...parts].filter(([, n]) => n >= min);
    const ranked = frequent
        // 「真的會」多半只是「真的會謝」的前半截，留長的
        .filter(([text, n]) => !frequent.some(([longer, m]) => longer.length > text.length && longer.includes(text) && m >= n * .6))
        .sort((a, b) => b[1] * Math.sqrt(length(b[0]) - 1) - a[1] * Math.sqrt(length(a[0]) - 1))
        .map(([text]) => text);
    const picked: string[] = [];
    // 整則的先取兩句，給短句留一個位置；短句不夠再用整則的補
    for (const text of [...wholes.slice(0, PHRASE_LIMIT - 1), ...ranked, ...wholes.slice(PHRASE_LIMIT - 1)]) {
        if (picked.length >= BORROW_POOL) break;
        if (!picked.some(other => other.includes(text) || text.includes(other))) picked.push(text);
    }
    return picked;
}

/** lines 照時間排好；數這一年的，「誰先說的」看全部。一句夠格的都沒有時回 null。 */
export function pickPhrases(lines: ChatLine[], year: number, names: string[]): YearReviewPhrases | null {
    const spoken = lines.flatMap(line => (line.text ? [{ mine: line.mine, at: line.at, now: new Date(line.at).getFullYear() === year, text: tidy(line.text) }] : []));
    const skipped = new Set(names.map(name => name.trim().toLowerCase()).filter(Boolean));
    const pool = (mine: boolean) => candidates(spoken.filter(line => line.now && line.mine === mine).map(line => line.text), skipped);
    const [mine, theirs] = [pool(true), pool(false)];
    if (!mine.length && !theirs.length) return null;

    const tallies = new Map([...mine, ...theirs].map(text => [text, { user: { year: 0, all: 0 }, char: { year: 0, all: 0 }, learnedAt: null as number | null, first: null as 'user' | 'char' | null }]));
    const lineCount = { user: 0, char: 0 };
    const firstAt = new Map<string, number>();
    for (const line of spoken) {
        const who = line.mine ? 'user' : 'char';
        const other = line.mine ? 'char' : 'user';
        let said: Set<string> | null = null;
        for (const [text, tally] of tallies) {
            if (!line.text.includes(text)) continue;
            // 跟挑選時同一個標準：「最好的」裡的「好的」不算
            said ??= partsOf(line.text).add(wholeOf(line.text));
            if (!said.has(text)) continue;
            if (!tally[who].all) {
                if (!tally.first) { tally.first = who; firstAt.set(text, line.at); }
                // 對方已經說過幾次、自己也聊了一陣才第一次說，才算後來學會的
                else if (tally[other].all >= 3 && lineCount[who] >= 30 && line.at - firstAt.get(text)! >= 86_400_000) tally.learnedAt = line.at;
            }
            tally[who].all++;
            if (line.now) tally[who].year++;
        }
        lineCount[who]++;
    }
    const top = (texts: string[], who: 'user' | 'char') => texts.slice(0, PHRASE_LIMIT)
        .map(text => ({ text, count: tallies.get(text)![who].year })).sort((a, b) => b.count - a.count);
    const [learned] = [...tallies].flatMap(([text, tally]) => {
        const learner = tally.first === 'user' ? 'char' : 'user';
        return tally.learnedAt !== null && tally.first && tally[learner].all >= WHOLE_MIN && !REPLIES.test(text)
            ? [{ text, first: tally.first, at: tally.learnedAt, times: tally[learner].all }] : [];
    }).sort((a, b) => b.times - a.times);
    return { mine: top(mine, 'user'), theirs: top(theirs, 'char'), borrowed: learned ? { text: learned.text, first: learned.first, at: learned.at } : null };
}
