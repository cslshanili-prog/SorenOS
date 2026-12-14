import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AMSG_BUNDLE_VERSION } from './amsgBundleVersion';

// 用戶按「更新 Worker」時，Worker 去 dev 拉的是提交進來的 worker/amsg/worker.bundle.js。
// 改了版本號卻沒 `pnpm build:workers`，設置頁會一直說「更新到新版」、更新完卻還是舊的（2026-12-14 踩過）。
describe('worker bundle 跟版本號一致', () => {
    it('提交的 worker.bundle.js 帶的是現在的 AMSG_BUNDLE_VERSION', () => {
        const bundle = readFileSync(resolve(__dirname, '../worker/amsg/worker.bundle.js'), 'utf8');
        const m = bundle.match(/AMSG_BUNDLE_VERSION = "([^"]*)"/);
        expect(m?.[1], '改了 utils/amsgBundleVersion.ts 要跑 pnpm build:workers 並提交 worker/amsg/worker.bundle.js').toBe(AMSG_BUNDLE_VERSION);
    });
});
