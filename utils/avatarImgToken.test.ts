import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 頭像存的常常是 `blobref:<id>` 令牌（圖在 blob_assets 表，見 utils/blobRef.ts），
 * 直接塞進 <img src> 瀏覽器讀不到，只剩底色的空圈
 * （2026-12-28 見面記錄多人那排頭像全是灰圈就是這樣）。
 * 頭像一律用 components/os/TokenImg（`<TokenImg value={…avatar} />`），
 * 或先過 useBlobRefUrl 再放進 src。
 */
const walk = (dir: string, out: string[] = []): string[] => {
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.')) continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (p.endsWith('.tsx')) out.push(p);
    }
    return out;
};

/** 一份檔案裡 <img src={…}> 直接放頭像欄位的（回傳行號＋那段式子） */
const rawAvatarImgs = (src: string): string[] => {
    const hits: string[] = [];
    const re = /<img\b([^>]*?)\/?>/gs;
    let m: RegExpExecArray | null;
    while ((m = re.exec(src))) {
        const attr = /\bsrc=\{([^}]*)\}/.exec(m[1]);
        if (!attr) continue;
        const expr = attr[1].trim();
        // `x.avatar`、`avatar`、`x?.avatar`（含 `|| ''` 之類），解析過的網址（avatarUrl 等）不算
        if (!/(^|[.?\s(])avatar\b(?![A-Za-z])/.test(expr)) continue;
        const line = src.slice(0, m.index).split('\n').length;
        hits.push(`${line}: ${expr}`);
    }
    return hits;
};

describe('頭像不直接放進 <img src>', () => {
    it('認得出直接放的', () => {
        expect(rawAvatarImgs('<img src={person.avatar} alt="" />')).toHaveLength(1);
        expect(rawAvatarImgs('<img key={id}\n src={char?.avatar || ""} className="w-8" />')).toHaveLength(1);
        expect(rawAvatarImgs('<img src={avatar} alt="" />')).toHaveLength(1);
        expect(rawAvatarImgs('<img src={avatarUrl} alt="" />')).toEqual([]);
        expect(rawAvatarImgs('<img src={profile.avatarUrl} alt="" />')).toEqual([]);
        expect(rawAvatarImgs('<TokenImg value={person.avatar} alt="" />')).toEqual([]);
    });

    it('components、apps 裡沒有這種寫法', () => {
        const root = process.cwd();
        const found: string[] = [];
        for (const dir of ['components', 'apps']) {
            for (const file of walk(join(root, dir))) {
                for (const hit of rawAvatarImgs(readFileSync(file, 'utf8'))) found.push(`${file.slice(root.length + 1)}:${hit}`);
            }
        }
        expect(found).toEqual([]);
    });
});
