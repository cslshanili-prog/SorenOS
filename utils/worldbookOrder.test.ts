import { describe, expect, it } from 'vitest';
import { DB } from './db';
import type { CharacterProfile, Worldbook } from '../types';
import { parseStandardWorldbook, resolveWorldbookEntries, toMountedWorldbook } from './worldbook';
import { arrangeMounted, planWorldbookCopy, planWorldbookMove, sortWorldbooks, type WorldbookArrangement } from './worldbookOrder';

const book = (id: string, category: string, patch: Partial<Worldbook> = {}): Worldbook => ({ id, title: id, content: `${id} 的內容`, category, createdAt: 1, updatedAt: 1, constant: true, ...patch });
const apply = (books: Worldbook[], plan: WorldbookArrangement | null): Worldbook[] => {
    const patches = new Map(plan?.patches.map(p => [p.id, p.patch]));
    return sortWorldbooks([...books.map(b => ({ ...b, ...(patches.get(b.id) || {}) })), ...(plan?.add || [])]);
};
const ids = (books: Worldbook[]) => books.map(b => b.id);
const library = () => [book('a1', '甲'), book('a2', '甲'), book('a3', '甲'), book('b1', '乙'), book('b2', '乙'), book('c1', '丙')];

describe('世界書條目的先後', () => {
    it('沒搬過的照原本的先後；有號碼的照號碼、新加的排在那組最後，同組放一起', () => {
        expect(ids(sortWorldbooks(library()))).toEqual(['a1', 'a2', 'a3', 'b1', 'b2', 'c1']);
        const moved = apply(library(), planWorldbookMove(library(), 'a3', '甲', 'a1'));
        expect(ids(moved)).toEqual(['a3', 'a1', 'a2', 'b1', 'b2', 'c1']);
        expect(ids(sortWorldbooks([...moved, book('a9', '甲'), book('d1', '丁')]))).toEqual(['a3', 'a1', 'a2', 'a9', 'b1', 'b2', 'c1', 'd1']);
    });

    it('一次匯入十條以上，從資料庫讀回來（照 id 字母順序）還是檔案裡的先後', () => {
        const entries = Object.fromEntries(Array.from({ length: 14 }, (_, i) => [i, { uid: i, comment: `第${i}條`, content: 'x', constant: true }]));
        const imported = parseStandardWorldbook(JSON.stringify({ entries }), '匯入', 1700000000000);
        const fromDb = [...imported].sort((a, b) => (a.id < b.id ? -1 : 1));
        expect(fromDb[2].title).not.toBe('第2條');
        expect(sortWorldbooks(fromDb).map(b => b.title)).toEqual(imported.map(b => b.title));
    });

    it('搬動：放回原位、目標不存在都不動；搬到最後', () => {
        const books = library();
        expect(planWorldbookMove(books, 'a2', '甲', 'a3')).toBeNull();
        expect(planWorldbookMove(books, 'a3', '甲', null)).toBeNull();
        expect(planWorldbookMove(books, 'a2', '甲', 'a2')).toBeNull();
        expect(planWorldbookMove(books, 'a2', '沒有這組', null)).toBeNull();
        expect(planWorldbookMove(books, 'a2', '甲', 'b1')).toBeNull();
        expect(ids(apply(books, planWorldbookMove(books, 'a1', '甲', null)))).toEqual(['a2', 'a3', 'a1', 'b1', 'b2', 'c1']);
        // 編過號之後只寫真的變了的
        const numbered = apply(books, planWorldbookMove(books, 'a1', '甲', null));
        expect(planWorldbookMove(numbered, 'b2', '乙', 'b1')!.patches.map(p => p.id).sort()).toEqual(['b1', 'b2']);
    });

    it('搬到別組：接在指定位置、組的先後不變，跟著那組是不是全局', () => {
        const books = library().map(b => (b.category === '乙' ? { ...b, global: true } : b));
        const into = apply(books, planWorldbookMove(books, 'a1', '乙', null));
        expect(ids(into)).toEqual(['a2', 'a3', 'b1', 'b2', 'a1', 'c1']);
        expect(into.find(b => b.id === 'a1')).toMatchObject({ category: '乙', global: true });
        const back = apply(into, planWorldbookMove(into, 'a1', '丙', 'c1'));
        expect(back.find(b => b.id === 'a1')).toMatchObject({ category: '丙', global: undefined });
        expect(ids(back)).toEqual(['a2', 'a3', 'b1', 'b2', 'a1', 'c1']);
    });

    it('複製：新 id、排在正下方、設定照抄；再複製一次名字往下數', () => {
        const books = library().map(b => (b.id === 'a1' ? { ...b, key: ['月亮'], order: 7, global: true, stExtra: { sticky: 2 } } : b));
        const first = planWorldbookCopy(books, 'a1')!;
        const once = apply(books, first.plan);
        expect(once.map(b => b.title)).toEqual(['a1', 'a1（副本）', 'a2', 'a3', 'b1', 'b2', 'c1']);
        expect(first.copy).toMatchObject({ category: '甲', key: ['月亮'], order: 7, global: true, stExtra: { sticky: 2 } });
        expect(first.copy.id).not.toBe('a1');
        expect(first.copy.stExtra).not.toBe(books[0].stExtra);
        expect(planWorldbookCopy(once, first.copy.id)!.copy.title).toBe('a1（副本 2）');
    });

    it('掛載緩存：這組的幾條照清單重填在原本的位置，別的不動；沒變回原陣列', () => {
        const mounted = [book('a1', '甲'), book('x', '自帶'), book('a2', '甲'), book('a3', '甲')].map(toMountedWorldbook);
        expect(arrangeMounted(mounted, new Map(), ['a3', 'a1', 'a2']).map(b => b.id)).toEqual(['a3', 'x', 'a1', 'a2']);
        expect(arrangeMounted(mounted, new Map(), ['a1', 'a2', 'a3', 'a4'])).toBe(mounted);
    });
});

describe('DB.arrangeWorldbooks', () => {
    it('庫、掛載緩存一起寫：重讀照新的先後，送出去也是；不動內容時間、不幫沒掛的角色掛上', async () => {
        for (const old of await DB.getAllWorldbooks()) await DB.deleteWorldbook(old.id);
        const books = library();
        for (const b of books) await DB.saveWorldbook(b);
        const char = (id: string, mounted: Worldbook[]) => ({ id, name: id, avatar: '', systemPrompt: '', mountedWorldbooks: mounted.map(toMountedWorldbook) } as CharacterProfile);
        await DB.saveCharacter(char('order-all', books.slice(0, 3)));
        await DB.saveCharacter(char('order-part', [books[0], books[3]]));
        await DB.saveCharacter(char('order-none', []));

        const result = await DB.arrangeWorldbooks(planWorldbookMove(await DB.getAllWorldbooks(), 'a3', '甲', 'a1')!);
        expect(result.characters.map(c => c.id)).toEqual(['order-all']);
        const after = await DB.getAllWorldbooks();
        expect(ids(after)).toEqual(['a3', 'a1', 'a2', 'b1', 'b2', 'c1']);
        expect(after.every(b => b.updatedAt === 1)).toBe(true);
        const sent = resolveWorldbookEntries((await DB.getCharacter('order-all'))!.mountedWorldbooks);
        expect(sent.map(e => e.book.id)).toEqual(['a3', 'a1', 'a2']);

        await DB.arrangeWorldbooks(planWorldbookMove(after, 'a1', '乙', 'b1')!);
        expect((await DB.getCharacter('order-part'))!.mountedWorldbooks!.map(b => [b.id, b.category])).toEqual([['a1', '乙'], ['b1', '乙']]);

        const copied = planWorldbookCopy(await DB.getAllWorldbooks(), 'b1')!;
        await DB.arrangeWorldbooks(copied.plan);
        expect((await DB.getAllWorldbooks()).map(b => b.title)).toEqual(['a3', 'a2', 'a1', 'b1', 'b1（副本）', 'b2', 'c1']);
        expect((await DB.getCharacter('order-part'))!.mountedWorldbooks).toHaveLength(2);
        expect((await DB.getCharacter('order-none'))!.mountedWorldbooks).toEqual([]);
    });
});
