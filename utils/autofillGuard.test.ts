// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { installAutofillGuard, shouldGuardAutofill } from './autofillGuard';

const flush = () => new Promise(r => setTimeout(r, 0));

describe('擋掉 iOS 自動填寫聯絡人', () => {
    it('文字框沒寫 autocomplete 的補 off；密碼、數字、自己寫了的不動', () => {
        document.body.innerHTML = `
            <textarea id="a"></textarea>
            <input id="b" />
            <input id="c" type="search" />
            <input id="d" type="password" />
            <input id="e" type="number" />
            <input id="f" autocomplete="name" />`;
        const dispose = installAutofillGuard(document);
        const ac = (id: string) => document.getElementById(id)!.getAttribute('autocomplete');
        expect([ac('a'), ac('b'), ac('c')]).toEqual(['off', 'off', 'off']);
        expect([ac('d'), ac('e'), ac('f')]).toEqual([null, null, 'name']);
        dispose();
    });

    it('後來才掛上畫面的也補上', async () => {
        document.body.innerHTML = '<div id="root"></div>';
        const dispose = installAutofillGuard(document);
        const wrap = document.createElement('div');
        wrap.innerHTML = '<label>輸入對話<textarea id="late"></textarea></label>';
        document.getElementById('root')!.appendChild(wrap);
        await flush();
        expect(document.getElementById('late')!.getAttribute('autocomplete')).toBe('off');
        dispose();
    });

    it('判斷', () => {
        const el = document.createElement('input');
        expect(shouldGuardAutofill(el)).toBe(true);
        el.type = 'email';
        expect(shouldGuardAutofill(el)).toBe(false);
    });
});
