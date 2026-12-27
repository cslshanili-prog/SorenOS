import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * line-clamp 跟 display 的 class 放在一起會收不起來：Tailwind 3.4 產生的樣式裡 display（block、flex…）
 * 排在 lineClamp 後面，蓋掉它要的 display: -webkit-box，整段字照全文撐開
 * （2026-12-27 見面「在場的你」選卡頁，身份卡簡介整段攤出來就是這樣）。
 * 要它變成一塊就只寫 line-clamp-N，它自己會是區塊。
 */
const DISPLAY = new Set(['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'inline-grid', 'table', 'flow-root', 'contents']);

const walk = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (p.endsWith('.tsx')) out.push(p);
    }
    return out;
};

/** 一份檔案裡同一個 class 字串同時有 line-clamp-N 和 display 的（回傳行號＋那串） */
const clampConflicts = (src: string): string[] => {
    const hits: string[] = [];
    const re = /className=(?:"([^"]*)"|\{`([^`]*)`\})/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
        const cls = (m[1] ?? m[2] ?? '').replace(/\$\{[^}]*\}/g, ' ');
        const tokens = cls.split(/\s+/).filter(Boolean);
        if (!tokens.some(t => /^line-clamp-\d+$/.test(t))) continue;
        if (!tokens.some(t => DISPLAY.has(t))) continue;
        const line = src.slice(0, m.index).split('\n').length;
        hits.push(`${line}: ${cls.trim()}`);
    }
    return hits;
};

describe('line-clamp 不跟 display 的 class 寫在一起', () => {
    it('認得出衝突', () => {
        expect(clampConflicts('<span className="block mt-0.5 line-clamp-1">x</span>')).toHaveLength(1);
        expect(clampConflicts('<p className={`flex ${a} line-clamp-2`}>x</p>')).toHaveLength(1);
        expect(clampConflicts('<span className="mt-0.5 line-clamp-1">x</span>')).toEqual([]);
        expect(clampConflicts('<div className="flex-1 min-w-0 line-clamp-3">x</div>')).toEqual([]);
        expect(clampConflicts('<span className="inline-block">x</span>')).toEqual([]);
    });

    it('components、apps 裡沒有這種寫法', () => {
        const root = process.cwd();
        const found: string[] = [];
        for (const dir of ['components', 'apps']) {
            for (const file of walk(join(root, dir))) {
                for (const hit of clampConflicts(readFileSync(file, 'utf8'))) found.push(`${file.slice(root.length + 1)}:${hit}`);
            }
        }
        expect(found).toEqual([]);
    });
});
