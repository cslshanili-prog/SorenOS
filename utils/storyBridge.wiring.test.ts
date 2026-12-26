import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 劇情帶去陪伴（plans/story-to-companion.md）：劇情在見面合併第 6 批退場，留下的是讀舊開場（dateBridge）那半
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const date = read('../apps/DateApp.tsx');
const prompts = read('./datePrompts.ts');
const chat = read('./chatPrompts.ts');
const fmt = read('./messageFormat.ts');
const meta = read('./storyBridgeMeta.ts');

describe('帶去陪伴接線（讀舊開場）', () => {
    it('重寫以前帶過來的開場時照舊帶 bridge；新的不再帶過來', () => {
        expect(date.match(/bridge: bridgeOf\(lastMsg\)/g)?.length).toBe(2);
        expect(date).not.toContain('peekBridge');
        expect(date).not.toContain('handleBringToCompanion');
        expect(prompts).toContain('input.bridge ? buildBridgeOpeningTask(input.bridge, char.name, uname)');
        expect(prompts).toContain('if (input.bridge) return [');
    });
    it('重寫以前那則開場時保留 dateBridge', () => {
        expect(date).toContain('...(lastMsg.metadata?.dateBridge ? { dateBridge: lastMsg.metadata.dateBridge } : {})');
    });
    it('歷史與記憶整理都接前情；讀法在零依賴的檔', () => {
        expect(chat).toContain('formatBridgeContent(content, bridgeOf(m))');
        expect(fmt).toContain('formatBridgeContent(msg.content || \'\', bridge)');
        expect(meta.match(/^import (?!type)/m)).toBeNull();
    });
});
