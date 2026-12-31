import { describe, expect, it } from 'vitest';
import { drawableAsIs } from './renderPoster';

describe('海報上的手辦能不能直接畫進畫布', () => {
    const origin = 'https://soren.example';
    it('blob:、data:、同源的可以', () => {
        expect(drawableAsIs('blob:https://soren.example/1234', origin)).toBe(true);
        expect(drawableAsIs('data:image/png;base64,AAAA', origin)).toBe(true);
        expect(drawableAsIs('/assets/figure.png', origin)).toBe(true);
        expect(drawableAsIs('https://soren.example/a.png', origin)).toBe(true);
    });
    it('別的網域要另外帶 CORS 讀，空的不畫', () => {
        expect(drawableAsIs('https://cdn.jsdelivr.net/gh/x/a.png', origin)).toBe(false);
        expect(drawableAsIs('', origin)).toBe(false);
    });
});
