import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ContextBuilder } from './context';

// 查手機組提示詞要把最近的聊天交給世界書掃關鍵詞（docs/worldbook-management.md「注入到提示詞」）
describe('查手機的世界書關鍵詞掃描', () => {
    it('兩個生成入口都把最近聊天傳進 worldbookMessages', () => {
        const src = readFileSync(resolve(__dirname, '../apps/CheckPhone.tsx'), 'utf8');
        const calls = src.match(/ContextBuilder\.buildCoreContext\([\s\S]*?\);/g) || [];
        expect(calls.length).toBeGreaterThanOrEqual(2);
        for (const c of calls) expect(c).toMatch(/worldbookMessages:\s*msgs/);
    });

    it('傳了聊天，關鍵詞條目才會進；常駐條目一直都在', () => {
        const char: any = {
            id: 'c_wb', name: '沈硯', systemPrompt: '安靜。', memories: [],
        };
        // 用兩條條目：一條常駐、一條要「橘貓」才觸發
        char.mountedWorldbooks = [
            { id: 'wb-const', title: '常駐', content: '店裡永遠有咖啡香。', constant: true, key: [] },
            { id: 'wb-key', title: '貓', content: '店貓叫橘子，很胖。', constant: false, key: ['橘貓'] },
        ];
        const user: any = { name: 'Liora' };
        const without = ContextBuilder.buildCoreContext(char, user, true);
        expect(without).toContain('店裡永遠有咖啡香');
        expect(without).not.toContain('店貓叫橘子');
        const withMsgs = ContextBuilder.buildCoreContext(char, user, true, undefined, undefined, {
            worldbookMessages: [{ role: 'user', content: '今天店裡那隻橘貓又來了' }],
        });
        expect(withMsgs).toContain('店貓叫橘子');
    });
});
