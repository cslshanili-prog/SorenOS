import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CharacterProfile, Message, UserProfile } from '../types';
import { buildDirectFirstTurnNote, buildDirectStartInstruction, entryChoiceFor, entryChoiceLabel, entryChoiceNote, entryChoicesFor } from './dateEntry';
import { buildInPersonContinueInstruction, buildSpectateContinueInstruction } from './meetingContinue';
import { presenceToStore } from './meetingPresence';
import { buildDateReplyDraftPrompt, dateDraftHistory, type DraftMeeting } from './dateReplyDrafts';

// 見面合併第 5 批 5b（plans/meeting-merge.md 7.2）：在場的你、旁觀的畫面與「幫我回覆」
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const profileBase = {
    name: '小雨',
    personas: [{ id: 'pB', name: '阿夜', bio: '夜班記者' }],
} as unknown as UserProfile;

describe('票券頁：旁觀只有兩張票', () => {
    it('旁觀沒有「讓 TA 靠近」，選著它的換成看看 TA 在做什麼', () => {
        expect(entryChoicesFor(false, true).map(c => c.id)).toEqual(['approach', 'direct']);
        expect(entryChoicesFor(true, true)[0].label).toBe('看看 TA 們在做什麼');
        expect(entryChoiceFor('invite', true)).toBe('approach');
        expect(entryChoiceFor('invite', false)).toBe('invite');
        expect(entryChoiceLabel('approach', false, true)).toBe('看看 TA 在做什麼');
        expect(entryChoiceNote('direct', false, true)).toContain('第一段旁白');
    });
    it('沒旁觀時跟以前一樣（三張）', () => {
        expect(entryChoicesFor(false).map(c => c.id)).toEqual(['approach', 'invite', 'direct']);
        expect(entryChoicesFor(false, false)).toBe(entryChoicesFor(false));
    });
});

describe('旁觀的指示裡沒有你', () => {
    it('繼續、直接開始、第一段旁白都不寫出用戶', () => {
        for (const text of [
            buildSpectateContinueInstruction('阿澈'),
            buildDirectStartInstruction('作者', '阿澈', true),
            buildDirectFirstTurnNote('作者', '阿澈', true),
        ]) {
            expect(text).toContain('旁觀');
            expect(text).toContain('阿澈');
            expect(text).not.toContain('作者和');
            expect(text).toMatch(/不要寫出(一個)?用戶/);
        }
    });
    it('不是旁觀的照舊一字不差', () => {
        expect(buildDirectStartInstruction('小雨', '阿澈')).toBe(buildDirectStartInstruction('小雨', '阿澈', false));
        expect(buildDirectStartInstruction('小雨', '阿澈')).toContain('小雨和阿澈此刻已經在同一個地方');
        expect(buildInPersonContinueInstruction('小雨', '阿澈')).toContain('本輪小雨沒有主動說話');
    });
});

describe('存在場的你', () => {
    it('沒設過的那場只選這條線那張卡＝不存；已經設過的就照存（改回一張也留著）', () => {
        expect(presenceToStore([{ type: 'persona', key: 'pB' }], 'pB', profileBase)).toBeUndefined();
        expect(presenceToStore([{ type: 'persona', key: 'pB' }], 'pB', profileBase, true)).toEqual([{ type: 'persona', key: 'pB' }]);
        expect(presenceToStore([], 'pB', profileBase)).toEqual([]);
    });
});

let nextId = 1;
const msg = (role: 'user' | 'assistant', content: string, metadata: Record<string, any> = {}): Message => ({
    id: nextId++, charId: 'c1', role, type: 'text', content, timestamp: nextId * 1000, metadata: { source: 'date', ...metadata },
} as Message);
const char = { id: 'c1', name: '阿澈', briefPersona: '嘴硬心軟的咖啡師' } as CharacterProfile;
const base = (you: DraftMeeting['you'], writers?: DraftMeeting['writers']): DraftMeeting => ({
    hostId: 'c1', names: { c1: '阿澈' }, onStage: [char], you, writers,
});

describe('幫我回覆：好幾個你、旁觀', () => {
    it('歷史照每段記的執筆者標名字，旁觀的段落是「作者」', () => {
        const lines = dateDraftHistory([
            msg('user', '「晚安。」', { dateWriters: [{ key: 'persona:pB', name: '阿夜' }] }),
            msg('assistant', '「來了？」'),
            msg('user', '窗外下起雨。', { dateWriters: [] }),
            msg('user', '（繼續）', { meetingContinue: true, dateWriters: [] }),
        ], '阿澈', '小雨', base([]));
        // 最後一則角色寫的往前那句起都是【剛才】
        expect(lines.earlier).toEqual([]);
        expect(lines.latest).toEqual([
            '〔這時在場：阿澈（用戶不在場）〕',
            '阿夜：「晚安。」',
            '見面正文：「來了？」',
            '作者：窗外下起雨。',
            '作者：（沒寫新的，讓大家繼續）',
        ]);
    });
    it('旁觀：寫作者的旁白與指示，不寫出你', () => {
        const prompt = buildDateReplyDraftPrompt({ char, user: { name: '小雨', bio: '' }, history: [], meeting: base([]) });
        expect(prompt).toContain('用戶不在場、只當作者');
        expect(prompt).toContain('不要寫出一個用戶或「你」');
        expect(prompt).not.toContain('小雨');
    });
    it('兩位在場：只寫選中的那位，不替另一位寫', () => {
        const prompt = buildDateReplyDraftPrompt({
            char, user: { name: '小雨', bio: '' }, history: [],
            meeting: base([{ name: '小雨', line: true }, { name: '阿夜', bio: '夜班記者' }], [{ name: '阿夜', bio: '夜班記者' }]),
        });
        expect(prompt).toContain('「阿夜」下一輪');
        expect(prompt).toContain('用戶這一方在場的有 小雨、阿夜');
        expect(prompt).toContain('不要替小雨寫');
        expect(prompt).toContain('夜班記者');
    });
    it('換成別張卡（只有一位、不是這條線那張）也照那張寫', () => {
        const prompt = buildDateReplyDraftPrompt({ char, user: { name: '小雨', bio: '' }, history: [], meeting: base([{ name: '阿夜' }]) });
        expect(prompt).toContain('用戶這一方在場的是 阿夜');
    });
    it('只有這條線那張卡：照原本的多人寫法（不多帶在場的你）', () => {
        const withLine = buildDateReplyDraftPrompt({ char, user: { name: '小雨', bio: '' }, history: [], meeting: base([{ name: '小雨', line: true }]) });
        const without = buildDateReplyDraftPrompt({ char, user: { name: '小雨', bio: '' }, history: [], meeting: base(undefined) });
        expect(withLine).toBe(without);
    });
});

describe('畫面接線', () => {
    const date = read('../apps/DateApp.tsx');
    const session = read('../components/date/DateSession.tsx');
    const entry = read('../components/date/DateEntryPage.tsx');
    const settings = read('../components/date/DateMeetingSettings.tsx');
    it('票券頁有「你」、選人頁，旁觀時換票', () => {
        expect(entry).toContain('data-testid="date-entry-you"');
        expect(entry).toContain('<MeetingPresencePickerPage');
        expect(date).toContain("trackPresence(");
        expect(date).toContain('entryChoiceFor(');
    });
    it('見面畫面：「你」頭像、這段是誰、旁觀提示、選單「在場的你」', () => {
        expect(session).toContain("data-testid={activeWriterKeys ? 'date-writer-picker' : 'date-spectate-note'}");
        expect(session).toContain('data-testid="date-writer"');
        expect(session).toContain('data-date-menu-presence');
        expect(date).toContain("saveMeetingPresence(");
        expect(date).toContain('presentStamps(meetingWriters(');
    });
    it('見面設定「在場的你」', () => {
        expect(settings).toContain('data-testid="date-meeting-presence"');
        expect(settings).toContain("来源: '设定'");
    });
    it('幫我回覆照這段是誰寫（多人或設過在場的你都帶 meeting）', () => {
        expect(date).toContain('meeting: meetingTurnIsGroup(turnEnv(), story, char)');
        expect(date).toContain('meetingWriters(present, writerKeys).map(youOf)');
        expect(session).toContain('onRequestReplyDrafts(input.trim(), activeWriterKeys)');
    });
});
