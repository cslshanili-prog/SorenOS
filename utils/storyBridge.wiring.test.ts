import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 劇情帶去陪伴（plans/story-to-companion.md）：見面那頭的接線
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const date = read('../apps/DateApp.tsx');
const prompts = read('./datePrompts.ts');
const chat = read('./chatPrompts.ts');
const fmt = read('./messageFormat.ts');
const meta = read('./storyBridgeMeta.ts');

describe('帶去陪伴接線', () => {
    it('感知與自訂預設的開場、重寫開場都帶 bridge', () => {
        expect(date.match(/bridge,\n/g)?.length).toBeGreaterThanOrEqual(2);
        expect(date.match(/bridge: bridgeOf\(lastMsg\)/g)?.length).toBe(2);
        expect(prompts).toContain('input.bridge ? buildBridgeOpeningTask(input.bridge, char.name, uname)');
        expect(prompts).toContain('if (input.bridge) return [');
    });
    it('開場那則記 dateBridge、重寫時保留；有陪伴沒結束時不給繼續', () => {
        expect(date).toContain('...(peekBridge ? { dateBridge: peekBridge } : {})');
        expect(date).toContain('...(lastMsg.metadata?.dateBridge ? { dateBridge: lastMsg.metadata.dateBridge } : {})');
        expect(date).toContain('setConfirmEndStory(!!bridge)');
    });
    it('歷史與記憶整理都接前情；讀法在零依賴的檔', () => {
        expect(chat).toContain('formatBridgeContent(content, bridgeOf(m))');
        expect(fmt).toContain('formatBridgeContent(msg.content || \'\', bridge)');
        expect(meta.match(/^import (?!type)/m)).toBeNull();
    });
});
