import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 劇情的時間（plans/story-time.md）：接線
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const session = read('../components/date/story/StoryTheaterSession.tsx');
const editor = read('../components/date/story/StoryTheaterEditor.tsx');
const date = read('../apps/DateApp.tsx');

describe('劇情時間接線', () => {
    it('提示詞帶「故事裡的時間」，鏡像與「你不在的時候」照時鐘標時間', () => {
        // 重新生成時，被換掉那段帶來的時間跳轉不算（plans/time-jump.md）
        expect(session).toContain('const turnClock = storyTheaterClock(staleJumpIds.length ? theaterWithoutJumps(promptEntry, staleJumpIds) : promptEntry, timeZoneInfo);');
        expect(session).toContain('const timeNote = storyTimeNote(turnClock, timeZoneInfo);');
        expect(session).toContain("...(timeNote ? [{ role: 'system' as const, content: timeNote }] : []),");
        expect(session.match(/memoryTimestampForCharacter\([^)]*storyTheaterClock\(/g)?.length).toBe(2);
    });
    it('設定頁：同一套欄位、關閉存成沒有；新演員不再自動填記憶時間', () => {
        expect(editor).toContain("onChange={next => update('time', next.source === 'off' ? undefined : { ...next, anchorAt: Date.now() })}");
        expect(editor).not.toContain('[char.id]: localDateTime()');
    });
    it('AI 的 [[時間|…]]：剝掉、照這輪的時鐘跳、刪掉那段撤回', () => {
        expect(session).toContain('const jumpTags = extractTimeJumpTags(castTags.cleanedText);');
        expect(session).toContain('aiJumpTarget(jumpTags.raws, turnClock.now, timeZoneInfo.tz, timeZoneInfo.timeline)');
        expect(session).toContain('theaterJumpsForMessages(entryRef.current, [deletingMessage.id])');
    });
    it('帶去陪伴：感知與新開的那場照劇情那一刻接著走', () => {
        expect(session).toContain('bridgeStoryTime(storyTheaterClock(entryRef.current, timeZoneInfo), timeZoneInfo)');
        expect(date).toContain('clock: peekClockFor(c)');
        expect(date).toContain('...(peekBridge && peekBridgeTimeRef.current ? { time: { ...peekBridgeTimeRef.current, anchorAt: Date.now() } } : {})');
    });
});
