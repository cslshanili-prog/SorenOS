/**
 * 世界書條目的先後、搬動、複製（純函式；docs/worldbook-management.md「排序與複製」）。
 *
 * - 先後存在條目的 `displayIndex`（欄位名照 ST），是整個庫的流水號：組的先後看它第一條，組內照號碼。
 *   沒有號碼的（新建的、匯入的、以前的）排在有號碼的後面。第一次搬動或複製時整個庫一起編號。
 * - 送給 AI 的先後照舊看「插入順序」（order）；order 一樣的才照這份清單。所以搬動之後，掛載這組的角色，
 *   緩存裡這組的條目也照清單重排（reorderMounted），不然清單和送出去的對不起來。
 */
import type { MountedWorldbook, Worldbook } from '../types';
import { copyNameFor } from './copyName';
import { globalCategories } from './globalWorldbooks';

export const DEFAULT_WORLDBOOK_GROUP = '未分類設定 (General)';
export const worldbookGroupOf = (book: Pick<Worldbook, 'category'>): string => book.category || DEFAULT_WORLDBOOK_GROUP;

/** 把 list 裡 key 在 order 名單上的幾個，照名單的先後重填在它們原本佔的位置；其他的不動 */
const refillSlots = <T extends { id: string }>(list: T[], order: string[]): T[] => {
    const rank = new Map(order.map((id, i) => [id, i]));
    const sorted = list.filter(item => rank.has(item.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    let next = 0;
    return list.map(item => (rank.has(item.id) ? sorted[next++] : item));
};

/**
 * 同一次匯入的條目 id 是 `wb-時間-序號-亂數`，資料庫照 id 的字母順序交出來，第 10 條會跑到第 2 條前面。
 * 照序號排回檔案裡的先後。
 */
const restoreImportOrder = (books: Worldbook[]): Worldbook[] => {
    const batches = new Map<string, Array<{ id: string; index: number }>>();
    for (const book of books) {
        const match = book.id.match(/^wb-(\d+)-(\d+)-/);
        if (!match) continue;
        const batch = batches.get(match[1]);
        if (batch) batch.push({ id: book.id, index: Number(match[2]) });
        else batches.set(match[1], [{ id: book.id, index: Number(match[2]) }]);
    }
    let out = books;
    for (const batch of batches.values()) {
        if (batch.length > 1) out = refillSlots(out, batch.sort((a, b) => a.index - b.index).map(item => item.id));
    }
    return out;
};

const hasIndex = (book: Worldbook) => typeof book.displayIndex === 'number' && Number.isFinite(book.displayIndex);

/** 世界書庫照清單的先後排好，同一組的放在一起 */
export const sortWorldbooks = (books: Worldbook[]): Worldbook[] => {
    const flat = [
        ...books.filter(hasIndex).sort((a, b) => a.displayIndex! - b.displayIndex!),
        ...restoreImportOrder(books.filter(book => !hasIndex(book))),
    ];
    const groups = new Map<string, Worldbook[]>();
    for (const book of flat) {
        const group = groups.get(worldbookGroupOf(book));
        if (group) group.push(book);
        else groups.set(worldbookGroupOf(book), [book]);
    }
    return [...groups.values()].flat();
};

/** 一次搬動或複製要寫的東西；寫庫走 DB.arrangeWorldbooks（同一個事務） */
export interface WorldbookArrangement {
    patches: Array<{ id: string; patch: Pick<Partial<Worldbook>, 'displayIndex' | 'category' | 'global'> }>;
    add: Worldbook[];
    /** 先後或內容真的變了的條目：角色緩存照這個名單重排，也看這幾條決定誰的雲端提示詞要重組 */
    reordered: string[];
}

/** 照這份先後重新編號，只留真的變了的 */
const renumber = (flat: Worldbook[], before: Map<string, Worldbook>): WorldbookArrangement['patches'] =>
    flat.flatMap((book, index) => (before.has(book.id) && before.get(book.id)!.displayIndex !== index
        ? [{ id: book.id, patch: { displayIndex: index } }]
        : []));

/** 搬到某一組、某條前面（beforeId 為 null＝那組最後）；搬到別組就跟著那組是不是全局。沒有變動回 null */
export const planWorldbookMove = (books: Worldbook[], id: string, group: string, beforeId: string | null): WorldbookArrangement | null => {
    const sorted = sortWorldbooks(books);
    const moving = sorted.find(book => book.id === id);
    if (!moving || beforeId === id) return null;
    const rest = sorted.filter(book => book.id !== id);
    const members = rest.filter(book => worldbookGroupOf(book) === group);
    if (beforeId && !members.some(book => book.id === beforeId)) return null;
    const sameGroup = worldbookGroupOf(moving) === group;
    if (!sameGroup && !members.length) return null;
    const last = members[members.length - 1];
    const at = beforeId ? rest.findIndex(book => book.id === beforeId)
        : last ? rest.indexOf(last) + 1
        : sorted.indexOf(moving);
    const flat = [...rest.slice(0, at), moving, ...rest.slice(at)];
    if (sameGroup && flat.every((book, i) => book.id === sorted[i].id)) return null;

    const patches = renumber(flat, new Map(books.map(book => [book.id, book])));
    if (!sameGroup) {
        const global = globalCategories(books.map(book => ({ category: worldbookGroupOf(book), global: book.global }))).has(group);
        const patch = { category: group, global: global || undefined };
        const own = patches.find(item => item.id === id);
        if (own) Object.assign(own.patch, patch);
        else patches.push({ id, patch });
    }
    return {
        patches,
        add: [],
        reordered: flat.filter(book => book.id === id || worldbookGroupOf(book) === group).map(book => book.id),
    };
};

/** 複製一條，排在原本那條正下方。設定全部一樣（全局組裡的照樣全局）；不會自動掛到角色身上 */
export const planWorldbookCopy = (books: Worldbook[], id: string, now = Date.now()): { plan: WorldbookArrangement; copy: Worldbook } | null => {
    const sorted = sortWorldbooks(books);
    const at = sorted.findIndex(book => book.id === id);
    const source = sorted[at];
    if (!source) return null;
    const group = worldbookGroupOf(source);
    const copy: Worldbook = {
        ...(JSON.parse(JSON.stringify(source)) as Worldbook),
        id: `wb-copy-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        title: copyNameFor(source.title, sorted.filter(book => worldbookGroupOf(book) === group).map(book => book.title)),
        displayIndex: at + 1,
        createdAt: now,
        updatedAt: now,
    };
    const flat = [...sorted.slice(0, at + 1), copy, ...sorted.slice(at + 1)];
    return { plan: { patches: renumber(flat, new Map(books.map(book => [book.id, book]))), add: [copy], reordered: [] }, copy };
};

/** 角色的掛載緩存：換了組的換成新的那份，這次重排的幾條照清單先後重填在原本佔的位置。沒變回原陣列 */
export const arrangeMounted = (mounted: MountedWorldbook[], changed: Map<string, MountedWorldbook>, reordered: string[]): MountedWorldbook[] => {
    const next = refillSlots(mounted.map(book => changed.get(book.id) || book), reordered);
    return next.every((book, i) => book === mounted[i]) ? mounted : next;
};
