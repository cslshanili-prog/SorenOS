import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 時間跳轉（plans/time-jump.md）：接線
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const date = read('../apps/DateApp.tsx');
const session = read('../components/date/DateSession.tsx');
const settings = read('../components/date/DateSettings.tsx');
const chatTime = read('../components/chat/ChatTimeSettings.tsx');
const chatSettings = read('../components/chat/ChatSettingsPage.tsx');
const theater = read('../components/date/story/StoryTheaterSession.tsx');

describe('時間跳轉接線', () => {
    it('見面：選單有「時間」、見面設定裡的時間換成一列連過去', () => {
        expect(session).toContain('data-date-menu-time');
        expect(session).toContain('data-date-time-jump');
        expect(settings).toContain('data-date-time-row');
        expect(settings).not.toContain('<DateStoryTimeSettings');
    });
    it('見面：回覆剝標記再落地，重新生成與刪除撤回', () => {
        expect(date.match(/extractTimeJumpTags\(parsed\.canonical\)/g)?.length).toBe(2);
        expect(date.match(/await landReplyJump\(replyId, jumpTags\.raws, clock\)/g)?.length).toBe(2);
        expect(date).toContain('meetingWithoutMessageJumps(char, activeStoryRef.current, [lastMsg.id])');
        expect(date.match(/undoMeetingJumpsForMessages\(/g)?.length).toBeGreaterThanOrEqual(4);
    });
    it('私聊：時間設定有跳轉，存設定時一樣的時鐘不重新起算', () => {
        expect(chatTime).toContain('data-chat-time-jump');
        expect(chatSettings).toContain('JSON.stringify(chatTime ?? null) === JSON.stringify(char.chatTime ?? null)');
    });
    it('劇情：頂端有時鐘鈕', () => {
        expect(theater).toContain("data-testid='story-time-open'");
    });
    // 2026-12-23 Liora：見面自己有時間時私聊也跟著走，結束時接上
    it('見面結束（完結、存檔離開、快速離開）私聊接上；卸載存檔不蓋掉剛寫的私聊時間', () => {
        expect(date).toContain("chatCatchUpPatch(c, story, '完结')");
        expect(date).toContain("chatCatchUpPatch(char, activeStoryRef.current, '离开')");
        expect(date).toContain("chatCatchUpPatch(char, activeStoryRef.current, '快速离开')");
        expect(date).toContain('...timeAfter');
        expect(date).toContain('storyTimeDraftBack(live, story)');
        expect(session).toContain('saveStateToDB(true);');
        expect(session).toContain("DB.saveCharacter({ ...raw, savedDateState: state })");
    });
});
