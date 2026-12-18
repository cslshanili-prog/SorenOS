import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8').replace(/\r\n?/g, '\n');

/** 見面記錄改成故事清單＋見面畫面唯讀閱讀（plans/date-story-list.md） */
describe('見面記錄接線', () => {
    const app = read('../apps/DateApp.tsx');
    const session = read('../components/date/DateSession.tsx');

    it('見面記錄是故事清單，點一場用見面畫面讀；進行中那場直接接著見面', () => {
        const start = app.indexOf("    if (mode === 'history') {\n        if (readerItem)");
        expect(start).toBeGreaterThan(-1);
        const history = app.slice(start, app.indexOf("    if (mode === 'peek') {", start));
        expect(history).toContain('<DateStoryListPage');
        expect(history).toContain('<DateSession');
        expect(history).toContain('reader={{');
        // 純文字展開那套拿掉了
        expect(history).not.toContain('按故事');
        const open = app.slice(app.indexOf('const openStoryItem'), app.indexOf('const continueStoryItem'));
        expect(open).toContain("item.status === 'active'");
        expect(open).toContain('resumeSessionFor(char)');
    });

    it('從羈絆、記憶宮殿跳回來：找到那則所在的那場，開閱讀頁捲過去', () => {
        const jump = app.slice(app.indexOf('const jump = dateJumpLaunch.peek()'), app.indexOf('const openStoryItem'));
        expect(jump).toContain('itemOfMessage(');
        expect(jump).toContain('setReaderFocusId(jump.messageId)');
    });

    it('閱讀頁：整場都讀、不存檔、沒有輸入框和見面中的按鈕', () => {
        // 切「這一場」的規則搬到 utils/dateEntry.ts 的 currentSessionMessages（閱讀頁整場都讀，dateEntry.test.ts 鎖著）
        expect(session).toContain('currentSessionMessages(messages, { storyId: sessionStoryId, reader: isReader })');
        expect(session).toContain("// 閱讀頁不是一場進行中的見面：不存檔、不碰「繼續上次」的哨兵\n        if (reader) return;");
        const inputLayer = session.slice(session.indexOf('{/* Input Layer */}'), session.indexOf('{/* 換模型'));
        expect(inputLayer).toContain('{!isReader && (<>');
        expect(session).toContain('{!isReader && !isTyping && canReroll && (');
        expect(session).toContain('{!isReader && onFinishStory && (');
        expect(session).toContain('{!isReader && onCaptureMoment && (');
        expect(session).toContain('{!isReader && onQuickLeave && (');
    });
});
