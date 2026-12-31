/**
 * 「共 69 萬字，相當於 5 本《活著》」裡的那本書（照上游的書目，書名轉繁體）。
 * 每本的字數逐本核對過出處（寫在那一行旁邊），查不到可靠字數的書不放；照字數由少到多排。
 *
 * 成書一律用出版社版權頁上的字數。版權頁字數是版面字數（每行字數 × 行數 × 頁數），比正文實際字數多一些
 * （《活著》約多四成），算出來的本數偏少，但出處統一、可查。單篇沒有版權頁，用維基文庫全文數出的
 * 非空白字元數（含標點），跟聊天字數的數法一樣。
 */

export interface YearReviewBook { title: string; chars: number }

export const YEAR_REVIEW_BOOKS: YearReviewBook[] = [
    { title: '背影', chars: 1_329 },       // 維基文庫全文計數：https://zh.wikisource.org/wiki/背影
    { title: '孔乙己', chars: 2_611 },     // 維基文庫全文計數（1938 年版《魯迅全集》底本）：https://zh.wikisource.org/wiki/孔乙己
    { title: '故鄉', chars: 4_976 },       // 同上：https://zh.wikisource.org/wiki/故鄉
    { title: '祝福', chars: 9_182 },       // 同上：https://zh.wikisource.org/wiki/祝福
    { title: '阿Q正傳', chars: 21_398 },   // 同上：https://zh.wikisource.org/wiki/阿Q正傳
    { title: '吶喊', chars: 98_000 },      // 人民文學出版社 2025，ISBN 978-7-02-019406-3，版權頁 98 千字：https://idisk.qq.com/read/1056359527/2
    { title: '活著', chars: 132_000 },     // 北京十月文藝出版社 2017，ISBN 978-7-5302-1559-3，版權頁 132 千字
    { title: '圍城', chars: 256_000 },     // 人民文學出版社 2022 第 2 版，ISBN 978-7-02-017221-4，版權頁 256 千字：https://ispace.qq.com/read/1045134650/2
    { title: '白鹿原', chars: 489_000 },   // 人民文學出版社 2023 茅獎典藏版，ISBN 978-7-02-017697-7，版權頁 489 千字：https://isave.qq.com/read/1047470853/2
    { title: '紅樓夢', chars: 1_047_000 }, // 人民文學出版社 2018 全二冊，ISBN 978-7-02-013746-6，版權頁 1047 千字：https://ikan.book.qq.com/read/1040401054/5
];

export interface YearReviewBookComparison { title: string; times: number }

/**
 * 挑讓「字數 ÷ 書的字數」落在 1 到 10 之間的書，有幾本就隨機取一本，倍數四捨五入。
 * 連最短的一本都不到回 null；沒有一本落在 1 到 10 倍（比最長那本的十倍還多）時，用不超過字數的最長那本，倍數照實寫。
 */
export function pickBookComparison(chars: number, random: () => number = Math.random): YearReviewBookComparison | null {
    if (!YEAR_REVIEW_BOOKS.length || chars < YEAR_REVIEW_BOOKS[0].chars) return null;
    const fits = YEAR_REVIEW_BOOKS.filter(book => chars / book.chars >= 1 && chars / book.chars <= 10);
    const book = fits.length
        ? fits[Math.min(fits.length - 1, Math.floor(random() * fits.length))]
        : YEAR_REVIEW_BOOKS.filter(b => b.chars <= chars).at(-1)!;
    return { title: book.title, times: Math.round(chars / book.chars) };
}

/** 「相當於一本《X》」「相當於 5 本《X》」 */
export function bookComparisonText(comparison: YearReviewBookComparison): string {
    return comparison.times === 1 ? `相當於一本《${comparison.title}》` : `相當於 ${comparison.times} 本《${comparison.title}》`;
}
