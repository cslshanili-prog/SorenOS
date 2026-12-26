import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string => readFileSync(
    fileURLToPath(new URL(relative, import.meta.url)),
    'utf8',
).replace(/\r\n?/g, '\n');

describe('用戶反饋迴歸保護', () => {
    it('見面輸入欄允許 Firefox 在窄屏收縮 textarea，並固定保留發送按鈕', () => {
        const source = read('../components/date/DateSession.tsx');
        const inputLayer = source.slice(source.indexOf('{/* Input Layer */}'), source.indexOf('{/* Settings Overlay */}'));

        // 2026-12-10 輸入框改成常駐底部，寬度換成左右各留 0.75rem；min-w-0 照舊
        expect(inputLayer).toContain('w-[calc(100%-1.5rem)] min-w-0 max-w-lg');
        expect(inputLayer).toContain('className={`date-input min-w-0 flex-1');
        expect(inputLayer).toContain('className="shrink-0 px-4 sm:px-6');
    });

    it('劇情預設導出複用原生分享鏈路，不依賴 Android WebView 的 a.download', () => {
        const storyTheater = read('./storyTheater.ts');

        expect(storyTheater).toContain("import { shareOrDownloadFile } from './shareExport'");
        expect(storyTheater).toContain('shareOrDownloadFile({');
        expect(storyTheater).not.toContain("anchor.download = `${preset.name");
    });

    it('統一請求出口會在發送前修正 Claude 超範圍溫度', () => {
        const osContext = read('../context/OSContext.tsx');

        expect(osContext).toContain('clampClaudeTemperature(parsed)');
        expect(osContext.indexOf('clampClaudeTemperature(parsed)')).toBeLessThan(osContext.indexOf('await originalFetch(...sendArgs)'));
    });

    it('靜態 PNG 觸摸反饋不再按情緒 key 重掛載圖片或重播閃白動畫', () => {
        const portrait = read('../components/os/StaticCompanionPortrait.tsx');
        const home = read('../components/os/CompanionHome.tsx');

        expect(portrait).not.toContain('key={`${value}-${expressionKey}`}');
        expect(portrait).not.toContain('companion-static-expression-in');
        expect(home).not.toContain('staticExpressionKey');
    });

    it('聊天翻譯支持按角色保存直接展開模式，並在氣泡內同時渲染原文和譯文', () => {
        const chat = read('../apps/Chat.tsx');
        const settings = read('../components/chat/ChatLanguageSettings.tsx');
        const item = read('../components/chat/MessageItem.tsx');

        // 展開與否改存在角色卡的聊天語言裡（plans/chat-language.md）
        expect(chat).toContain('const translationExpanded = chatLanguage.expanded');
        expect(settings).toContain('原文與譯文同時展開');
        expect(item).toContain('showExpandedTranslation');
        expect(item).toContain('{renderContent(langBContent)}');
    });
});
