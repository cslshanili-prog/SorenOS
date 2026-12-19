// @ts-expect-error jsdom 沒裝型別檔；這裡只用到 JSDOM 建構子和 window
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it } from 'vitest';
import {
    cardKeyPrefix,
    cardOrdinalOf,
    cardStateFor,
    cardStateKey,
    cardStateScript,
    forgetCardStates,
    rememberCardState,
    sanitizeCardState,
    scriptSafeJson,
    type CardState,
} from './decorationCardState';
import { buildDecorationSrcDoc } from './decorationSrcDoc';

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** 把一張卡片的整頁丟進 jsdom 跑（腳本照跑），收它回報給外面的狀態 */
function mountCard(html: string, state?: CardState | null) {
    const posted: any[] = [];
    const dom = new JSDOM(buildDecorationSrcDoc(html, true, state), {
        runScripts: 'dangerously',
        pretendToBeVisual: true,
        beforeParse(win: any) {
            (win as any).postMessage = (data: unknown) => { posted.push(data); };
        },
    });
    const win = dom.window as unknown as Window & typeof globalThis;
    const doc = win.document;
    const lastState = (): CardState | null => {
        const found = posted.filter(d => d && (d as any).sorenDecorationState).map(d => (d as any).sorenDecorationState);
        return found.length ? sanitizeCardState(found[found.length - 1]) : null;
    };
    const tap = (el: Element) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    const fromParent = (state: CardState) => win.dispatchEvent(new win.MessageEvent('message', { data: { sorenDecorationApply: state }, source: win as any }));
    return { dom, win, doc, lastState, tap, fromParent, close: () => dom.window.close() };
}

const THINK = (body: string) => `<div class="wrap"><details class="ecot"><summary>— ✧ 心流運轉 ✧ —</summary><div class="cot">${body}</div></details><p>她抬起頭。</p></div>`;

afterEach(() => forgetCardStates());

describe('卡片裡點開的區塊：生成中換下一張也維持', () => {
    it('點開 <details> 會回報；下一張（字更多）照它先打開', async () => {
        const first = mountCard(THINK('先想一下'));
        const details = first.doc.querySelector('details')!;
        expect(details.open).toBe(false);
        first.tap(details.querySelector('summary')!);
        details.open = true;
        await wait(220);
        const state = first.lastState();
        expect(state?.e).toEqual([{ p: '0.0', t: 'DETAILS', o: 1, s: '— ✧ 心流運轉 ✧ —', k: 0 }]);
        first.close();

        const next = mountCard(THINK('先想一下，再想她為什麼這樣說'), state);
        expect(next.doc.querySelector('details')!.open).toBe(true);
        next.close();
    });

    it('收回去也記得（下一張照收著）', async () => {
        const open: CardState = { v: 1, e: [{ p: '0.0', t: 'DETAILS', o: 1, s: '— ✧ 心流運轉 ✧ —', k: 0 }] };
        const card = mountCard(THINK('一'), open);
        const details = card.doc.querySelector('details')!;
        expect(details.open).toBe(true);
        card.tap(details.querySelector('summary')!);
        details.open = false;
        await wait(220);
        const state = card.lastState();
        expect(state?.e[0].o).toBe(0);
        card.close();
        const next = mountCard(THINK('一二'), state);
        expect(next.doc.querySelector('details')!.open).toBe(false);
        next.close();
    });

    it('前面多長出一段、位置對不上：照摘要那行字找回來', () => {
        const state: CardState = { v: 1, e: [{ p: '0.0', t: 'DETAILS', o: 1, s: '— ✧ 心流運轉 ✧ —', k: 0 }] };
        const card = mountCard(`<p>前面多一段</p>${THINK('想')}`, state);
        expect(card.doc.querySelector('details')!.open).toBe(true);
        card.close();
    });

    it('同樣摘要好幾個：照第幾個找', () => {
        const two = `<details><summary>狀態</summary>甲</details><details><summary>狀態</summary>乙</details>`;
        const state: CardState = { v: 1, e: [{ p: '9', t: 'DETAILS', o: 1, s: '狀態', k: 1 }] };
        const card = mountCard(two, state);
        const all = card.doc.querySelectorAll('details');
        expect(all[0].open).toBe(false);
        expect(all[1].open).toBe(true);
        card.close();
    });

    it('勾選框那招（:checked 打開）：勾了下一張也勾著', async () => {
        const html = `<input type="checkbox" id="t" class="toggle"><label for="t">心流運轉</label><div class="body">內容</div>`;
        const card = mountCard(html);
        const box = card.doc.querySelector('input')! as HTMLInputElement;
        box.checked = true;
        box.dispatchEvent(new card.win.Event('change', { bubbles: true }));
        await wait(220);
        const state = card.lastState();
        expect(state?.e).toEqual([{ p: '0', t: 'INPUT', c: 1 }]);
        card.close();
        const next = mountCard(`${html}<p>多寫的</p>`, state);
        expect((next.doc.querySelector('input') as HTMLInputElement).checked).toBe(true);
        next.close();
    });

    it('單選鈕（分頁）：整組一起記，換頁也接得上', async () => {
        const html = `<input type="radio" name="tab" id="a" checked><input type="radio" name="tab" id="b"><div>內容</div>`;
        const card = mountCard(html);
        const [a, b] = Array.from(card.doc.querySelectorAll('input')) as HTMLInputElement[];
        b.checked = true;
        b.dispatchEvent(new card.win.Event('change', { bubbles: true }));
        await wait(220);
        const state = card.lastState();
        card.close();
        const next = mountCard(html, state);
        const [a2, b2] = Array.from(next.doc.querySelectorAll('input')) as HTMLInputElement[];
        expect(a.checked).toBe(false);
        expect(a2.checked).toBe(false);
        expect(b2.checked).toBe(true);
        next.close();
    });

    it('卡片自己的腳本換 class 收起展開：你點了之後的 class 記下來', async () => {
        const html = `<div class="head">心流運轉</div><div class="body fold">內容</div><script>document.querySelector('.head').addEventListener('click',function(){document.querySelector('.body').classList.toggle('fold')})</script>`;
        const card = mountCard(html);
        card.tap(card.doc.querySelector('.head')!);
        expect(card.doc.querySelector('.body')!.className).toBe('body');
        await wait(220);
        const state = card.lastState();
        expect(state?.e).toEqual([{ p: '1', t: 'DIV', a: { class: 'body' } }]);
        card.close();
        const next = mountCard(html.replace('內容', '內容多一點'), state);
        expect(next.doc.querySelector('.body')!.className).toBe('body');
        next.close();
    });

    it('沒動它：卡片自己的動畫、載入時改的 class 不記', async () => {
        const html = `<div class="glow">字</div><script>setTimeout(function(){document.querySelector('.glow').className='glow on'},20)</script>`;
        const card = mountCard(html);
        await wait(260);
        expect(card.doc.querySelector('.glow')!.className).toBe('glow on');
        expect(card.lastState()).toBeNull();
        card.close();
    });

    it('換上之後外面補送最新的那份：照它重擺，之後回報的也從那份接著記', async () => {
        const card = mountCard(THINK('想'));
        const details = card.doc.querySelector('details')!;
        card.fromParent({ v: 1, e: [{ p: '0.0', t: 'DETAILS', o: 1, s: '— ✧ 心流運轉 ✧ —', k: 0 }] });
        expect(details.open).toBe(true);
        const box = card.doc.createElement('input');
        box.type = 'checkbox';
        card.doc.body.insertBefore(box, card.doc.body.firstChild);
        box.checked = true;
        box.dispatchEvent(new card.win.Event('change', { bubbles: true }));
        await wait(220);
        const state = card.lastState();
        expect(state?.e.map(e => e.t).sort()).toEqual(['DETAILS', 'INPUT']);
        card.close();
    });

    it('完整文件的卡片（<!doctype html>）一樣記得', () => {
        const html = `<!DOCTYPE html><html><head><title>x</title></head><body>${THINK('想')}</body></html>`;
        const card = mountCard(html, { v: 1, e: [{ p: '0.0', t: 'DETAILS', o: 1, s: '— ✧ 心流運轉 ✧ —', k: 0 }] });
        expect(card.doc.querySelector('details')!.open).toBe(true);
        card.close();
    });

    it('摘要裡寫了 </script> 也關不掉那段腳本、不會多跑別的', () => {
        const nasty = '</script><script>window.__pwned=1</script>$&';
        const state: CardState = { v: 1, e: [{ p: '0', t: 'DETAILS', o: 1, s: nasty, k: 0 }] };
        const html = `<!doctype html><html><body><details><summary>狀態</summary>甲</details></body></html>`;
        const card = mountCard(html, state);
        expect((card.win as any).__pwned).toBeUndefined();
        // 位置對得上、摘要對不上也找不到別的：照位置那個打開
        expect(card.doc.querySelector('details')!.open).toBe(true);
        expect(card.doc.querySelectorAll('script').length).toBe(buildDecorationSrcDoc('', true).match(/<script>/g)!.length);
        card.close();
    });
});

describe('收下卡片回報的狀態前過一遍', () => {
    it('格式不對的丟掉、只留會記的屬性、限長度', () => {
        const raw = {
            v: 1,
            e: [
                { p: '0.1', t: 'DETAILS', o: 1, s: 'x'.repeat(500), k: 2 },
                { p: '../x', t: 'DIV', a: { class: 'a' } },
                { p: '2', t: 'div', a: { class: 'a' } },
                { p: '3', t: 'DIV', a: { class: 'open', onclick: 'alert(1)', style: 'x'.repeat(5000), hidden: null } },
                { p: '4', t: 'INPUT', c: 1, y: -5, x: 12.4 },
                { p: '5', t: 'DIV', o: 1 },
                { p: '0.1', t: 'DETAILS', o: 0 },
                'nope',
            ],
        };
        const state = sanitizeCardState(raw)!;
        expect(state.e).toEqual([
            { p: '0.1', t: 'DETAILS', o: 1, s: 'x'.repeat(200), k: 2 },
            { p: '3', t: 'DIV', a: { class: 'open', hidden: null } },
            { p: '4', t: 'INPUT', c: 1, x: 12 },
        ]);
        expect(sanitizeCardState(null)).toBeNull();
        expect(sanitizeCardState({ e: 'x' })).toBeNull();
        expect(sanitizeCardState({ v: 1, e: Array.from({ length: 500 }, (_, i) => ({ p: String(i), t: 'INPUT', c: 1 }))})!.e).toHaveLength(200);
    });

    it('嵌進腳本的 JSON 不留 < > &', () => {
        expect(scriptSafeJson({ s: '</script><!-- & -->' })).not.toMatch(/[<>&]/);
        expect(cardStateScript({ v: 1, e: [{ p: '0', t: 'DETAILS', o: 1, s: '</script>' }] })).not.toContain('</script><');
        expect(cardStateScript(null)).toContain('var S=null;');
    });
});

describe('照這則的種子＋第幾張卡記住', () => {
    it('種子優先、沒有種子照 id；只數卡片', () => {
        expect(cardKeyPrefix({ seed: 42, id: 'm1' })).toBe('seed:42');
        expect(cardKeyPrefix({ id: 7 })).toBe('msg:7');
        expect(cardKeyPrefix({})).toBeUndefined();
        expect(cardStateKey('seed:42', 1)).toBe('seed:42#1');
        expect(cardStateKey(undefined, 1)).toBeUndefined();
        const parts = [{ type: 'text' }, { type: 'html' }, { type: 'text' }, { type: 'html' }];
        expect(cardOrdinalOf(parts, 1)).toBe(0);
        expect(cardOrdinalOf(parts, 3)).toBe(1);
    });

    it('記住、讀回、太多時丟最舊的', () => {
        const s: CardState = { v: 1, e: [{ p: '0', t: 'INPUT', c: 1 }] };
        rememberCardState('seed:1#0', s);
        expect(cardStateFor('seed:1#0')).toBe(s);
        expect(cardStateFor(undefined)).toBeNull();
        for (let i = 2; i < 400; i++) rememberCardState(`seed:${i}#0`, s);
        expect(cardStateFor('seed:1#0')).toBeNull();
        expect(cardStateFor('seed:399#0')).toBe(s);
    });
});
