/**
 * 給 Sore 的文字檔附件（plans/decoration-app.md 第 7 節）：文字檔（.md、.html、.css、.json、.txt…）讀成字串跟著訊息存，
 * 送給模型時接在那則訊息後面；跟圖片一樣只有最近幾則帶檔案的訊息送全文，更早的換成一句「附了什麼」。
 * Key 一律換成 [Key]：檔案裡就算貼了 Key 也不能進 Sore 的上下文。
 */
import { scrubKeys } from './client';

export interface SoreFileAttachment {
    name: string;
    text: string;
    /** 超過上限被截掉了 */
    truncated?: boolean;
}

/** 單檔上限（字）：一般的美化 CSS、預設 JSON 都夠，整份備份那種就截 */
export const SORE_FILE_MAX_CHARS = 60_000;
/** 一則訊息最多附幾個檔 */
export const SORE_MAX_FILES = 3;
/** 檔案也貴：只有最近這麼多則帶檔案的訊息送全文 */
export const SORE_FILE_MESSAGES_SENT = 2;

/**
 * 一看副檔名就收的文字檔。附件鈕不設 accept：iPhone 照 accept 過濾，認不得的類型（像 .md）會變灰點不下去；
 * 選什麼都收進來，再由 classifySoreFile 分：圖片、文字、讀不了的，沒見過的讀開頭看是不是文字。
 */
export const SORE_TEXT_FILE_EXTENSIONS = [
    '.txt', '.md', '.markdown', '.html', '.htm', '.css', '.scss', '.less', '.json', '.jsonl',
    '.js', '.mjs', '.cjs', '.jsx', '.ts', '.tsx', '.yaml', '.yml', '.toml', '.ini', '.csv', '.tsv', '.xml', '.log',
] as const;

/** 讀不了的常見檔：給一句看得懂的說法 */
const BINARY_KINDS: { exts: string[]; mime: RegExp; label: string; tip: string }[] = [
    { exts: ['.pdf'], mime: /^application\/pdf$/i, label: ' PDF 檔', tip: '把要問的那段文字複製貼上就好' },
    { exts: ['.doc', '.docx', '.pages', '.rtf', '.odt'], mime: /msword|wordprocessingml|vnd\.apple\.pages|rtf|opendocument\.text/i, label: '文件檔（Word／Pages）', tip: '把文字複製貼上，或另存成 .txt／.md 再傳' },
    { exts: ['.xls', '.xlsx', '.numbers', '.ods'], mime: /ms-excel|spreadsheetml|vnd\.apple\.numbers|opendocument\.spreadsheet/i, label: '試算表', tip: '另存成 .csv 再傳' },
    { exts: ['.ppt', '.pptx', '.key', '.odp'], mime: /ms-powerpoint|presentationml|vnd\.apple\.keynote|opendocument\.presentation/i, label: '簡報檔', tip: '把文字複製貼上' },
    { exts: ['.zip', '.rar', '.7z', '.tar', '.gz'], mime: /zip|rar|7z|x-tar|gzip/i, label: '壓縮檔', tip: '解壓縮後把裡面的檔案傳過來' },
];

const extOf = (name: string) => { const i = name.lastIndexOf('.'); return i > 0 ? name.slice(i).toLowerCase() : ''; };

export const isSoreImageFile = (file: { type?: string }): boolean => /^image\//i.test(file.type || '');

export const isSoreTextFile = (file: { name: string; type?: string }): boolean => {
    const ext = extOf(file.name);
    if ((SORE_TEXT_FILE_EXTENSIONS as readonly string[]).includes(ext)) return true;
    return /^(text\/[\w.+-]+|application\/(json|x-ndjson|javascript|x-javascript|xml|x-yaml|yaml|toml))$/i.test(file.type || '');
};

export type SoreFileKind =
    | { kind: 'image' }
    | { kind: 'text' }
    /** 讀不了（PDF、Word、影音…）：reason 直接給用戶看 */
    | { kind: 'unreadable'; reason: string }
    /** 沒見過的：讀開頭看是不是文字再決定 */
    | { kind: 'sniff' };

export const classifySoreFile = (file: { name: string; type?: string }): SoreFileKind => {
    if (isSoreImageFile(file)) return { kind: 'image' };
    if (isSoreTextFile(file)) return { kind: 'text' };
    const ext = extOf(file.name);
    const type = file.type || '';
    const hit = BINARY_KINDS.find(k => k.exts.includes(ext) || (type && k.mime.test(type)));
    if (hit) return { kind: 'unreadable', reason: `「${file.name}」是${hit.label}，Sore 讀不了：${hit.tip}。` };
    if (/^(audio|video)\//i.test(type)) return { kind: 'unreadable', reason: `「${file.name}」是影音檔，Sore 讀不了。` };
    return { kind: 'sniff' };
};

/** 不認得的檔讀不成文字時的說法 */
export const notTextReason = (name: string) =>
    `「${name}」不是文字檔，Sore 讀不了。能收的是圖片和文字檔（.md、.html、.css、.json、.txt 這類）。`;

/** 解出來的字串像不像文字：沒有 NUL、亂碼（U+FFFD）不到 1% */
export const looksLikeText = (raw: string): boolean => {
    const head = raw.slice(0, 4096);
    if (/\u0000/.test(head)) return false;
    const bad = (head.match(/\uFFFD/g) || []).length;
    return bad <= Math.max(2, head.length * 0.01);
};

/** 已經讀成字串的內容 → 附件（換掉 Key、截長度） */
export const toSoreAttachment = (name: string, raw: string, apiKeys: Array<string | undefined> = []): SoreFileAttachment => {
    const text = scrubKeys(raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n'), apiKeys);
    const safeName = (name || '檔案').replace(/[\r\n]/g, ' ').slice(0, 80);
    if (text.length <= SORE_FILE_MAX_CHARS) return { name: safeName, text };
    return { name: safeName, text: text.slice(0, SORE_FILE_MAX_CHARS), truncated: true };
};

/** 讀一個檔；看起來不是文字（NUL、一堆亂碼）就丟錯 */
export const readSoreTextFile = async (file: File, apiKeys: Array<string | undefined> = []): Promise<SoreFileAttachment> => {
    const raw = await file.text();
    if (!looksLikeText(raw)) throw new Error(notTextReason(file.name));
    if (!raw.trim()) throw new Error(`「${file.name}」是空的`);
    return toSoreAttachment(file.name, raw, apiKeys);
};

export const lineCountOf = (text: string) => (text ? text.split('\n').length : 0);

/** 送全文：接在訊息後面 */
export const formatFilesForModel = (files: SoreFileAttachment[]): string => files.map(f => [
    `【附件：${f.name}（${lineCountOf(f.text)} 行${f.truncated ? `，太長只附了前 ${SORE_FILE_MAX_CHARS} 字` : ''}）】`,
    f.text,
    `【附件結束：${f.name}】`,
].join('\n')).join('\n\n');

/** 太舊不送全文時的一句 */
export const describeOldFiles = (files: SoreFileAttachment[]): string =>
    `（附了 ${files.map(f => `${f.name}（${lineCountOf(f.text)} 行）`).join('、')}，太舊了沒再送；要的話請用戶重新附上）`;
