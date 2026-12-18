import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { normalizeMessageContent } from './messageFormat';

// 陪伴轉成劇情（plans/companion-to-story.md）：見面、劇情兩頭的接線
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const date = read('../apps/DateApp.tsx');
const turnRun = read('../components/date/meetingTurnRun.ts');
const session = read('../components/date/DateSession.tsx');
const theater = read('../components/date/story/StoryTheaterSession.tsx');
const bridgePage = read('../components/date/story/StoryBridgePage.tsx');
const datePrompts = read('./datePrompts.ts');
const presetSession = read('./meetingPresetSession.ts');
const insight = read('./contextInsightRun.ts');
const chat = read('./chatPrompts.ts');
const deletion = read('./storyTheaterDeletion.ts');
const meta = read('./companionToStoryMeta.ts');

describe('陪伴轉成劇情接線（轉成劇情頁在見面合併第 3 批退場，留下的是 AI 提議與舊分隔線）', () => {
    it('見面選單換成加人（plans/meeting-merge.md 第 3 批）、AI 提議的小卡直接讓 TA 加入這場；舊的分隔線點了照舊開那齣劇情', () => {
        expect(session).not.toContain('data-date-menu-to-story');
        expect(session).toContain('data-date-menu-add');
        expect(session).toContain('data-date-join-proposal');
        expect(session).toContain('data-date-join-accept');
        expect(session).toContain('data-date-to-story');
        expect(date).not.toContain('<CompanionToStoryPage');
        expect(date).toContain('<MeetingAddPage');
        expect(date).toContain('arriveMeeting(story, ids, proposal.how, Date.now(), true)');
        expect(date).toContain('openEntryId={storyOpenId}');
    });
    it('教 [[加入|名字]]：送出、重新生成、上下文統計三處同一份規則，開關沒設＝開', () => {
        // 送出、重新生成各交一份給 meetingTurnRun，它再交給預設和內建兩條路
        expect(date.match(/joinRule: joinPlan\.rule/g)?.length).toBe(2);
        expect(turnRun.match(/joinRule: input\.joinRule/g)?.length).toBe(2);
        expect(date).toContain("c.dateJoinSuggest === false");
        expect(insight).toContain("c.dateJoinSuggest === false ? '' : buildJoinRule(joinProposalPool(c, deps.characters || []))");
        expect(insight.match(/joinRule,\n/g)?.length).toBe(2);
        expect(datePrompts).toContain('input.joinRule ?');
        expect(presetSession).toContain('input.joinRule');
    });
    it('回覆落庫前剝標籤、記 dateJoinProposal；顯示的那份也剝', () => {
        expect(date.match(/takeJoinTags\(jumpTags\.cleaned, joinPlan\.pool\)/g)?.length).toBe(2);
        expect(date).toContain('stripJoinTags(stripTimeJumpTags(surface))');
        expect(date.match(/surfaceWithoutTags\(parsed\.assistantSurface\)/g)?.length).toBe(2);
    });
    it('劇情第一幕自動接著寫、每輪帶從陪伴接過來那段', () => {
        expect(theater).toContain('buildCompanionOpeningTask(');
        expect(theater).toContain('companionScenarioNote(');
    });
    it('刪劇情時把見面那頭的分隔線拿掉', () => {
        expect(deletion).toContain('fromCompanionOf(');
        expect(deletion).toContain('dateToStory');
    });
    it('接回原本那場：帶 rejoinStoryId、不完結、存成 dateRejoin、重新生成照開場', () => {
        expect(bridgePage).toContain('rejoinStoryId: from.dateStoryId');
        expect(date).toContain('bridgeRequest.rejoinStoryId');
        expect(date).toContain('...(rejoin ? { dateRejoin: true } : { isOpening: true })');
        expect(date).toContain("lastMsg.metadata?.isOpening === true || lastMsg.metadata?.dateRejoin === true");
        expect(date).toContain("...(lastMsg.metadata?.dateRejoin === true ? { dateRejoin: true } : { isOpening: true })");
    });
    it('歷史與記憶整理都接「之後誰加進來」；讀法在零依賴的檔', () => {
        expect(chat).toContain('formatToStoryContent(content, dateToStoryOf(m))');
        expect(meta.match(/^import (?!type)/m)).toBeNull();
    });
});

describe('記憶整理看到的那則', () => {
    it('最後一則後面多一行轉到哪齣劇情', () => {
        const msg = {
            id: 1, charId: 'c1', role: 'assistant', type: 'text', content: '她笑了一下。', timestamp: 0,
            metadata: { source: 'date', dateToStory: { theaterId: 't1', title: '雨天的咖啡館', joinerNames: ['小林'] } },
        } as unknown as Message;
        expect(normalizeMessageContent(msg, '她', '我')).toBe('她笑了一下。\n\n[之後小林加進來，轉到劇情《雨天的咖啡館》]');
    });
    it('沒轉過的照舊', () => {
        const msg = { id: 2, charId: 'c1', role: 'assistant', type: 'text', content: '嗯。', timestamp: 0, metadata: { source: 'date' } } as unknown as Message;
        expect(normalizeMessageContent(msg, '她', '我')).toBe('嗯。');
    });
});
