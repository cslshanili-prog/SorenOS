import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Message } from '../types';
import {
    buildMeetingPlayNotesPrompt, fitMeetingSegments, meetingPendingFor, meetingPlayActorIds, meetingPlayNotesAutoOn,
    meetingPlaySegments, meetingPlayTheaterId, meetingRecapProgress, meetingSummariesFor, parseMeetingPlayNotes,
    playYouLine, playYouSide, segmentRangeText,
} from './meetingPlayMemory';

const row = (id: number, role: 'user' | 'assistant', content: string, metadata: Record<string, unknown> = {}): Message =>
    ({ id, charId: 'meet-play:s1', role, type: 'text', content, timestamp: id * 1000, metadata: { source: 'date', dateStoryId: 's1', ...metadata } } as unknown as Message);

const recap = (id: number, through: number, theaterId = 'meet-play:s1'): Message =>
    ({ id, charId: 'c_host', role: 'assistant', type: 'text', content: `筆記${id}`, timestamp: id, metadata: { source: 'story_theater_memory', theaterPlayRecap: true, theaterId, theaterRecapThrough: through } } as unknown as Message);

describe('見面演後筆記：段落與進度', () => {
    it('只有演的那場、自動沒設＝開', () => {
        expect(meetingPlayNotesAutoOn({ fiction: true })).toBe(true);
        expect(meetingPlayNotesAutoOn({ fiction: true, playMemoryAuto: false })).toBe(false);
        expect(meetingPlayNotesAutoOn({})).toBe(false);
        expect(meetingPlayTheaterId('s1')).toBe('meet-play:s1');
    });

    it('段落：你寫的、正文；照片、空的、別的來源不算', () => {
        const thread = [
            row(3, 'assistant', '正文三'),
            row(1, 'assistant', '開場', { isOpening: true }),
            row(2, 'user', '我說'),
            row(4, 'assistant', '[照片]', { dateMoment: true }),
            row(5, 'assistant', '   '),
            { ...row(6, 'assistant', '別的'), metadata: { source: 'chat' } } as unknown as Message,
        ];
        expect(meetingPlaySegments(thread).map(m => m.id)).toEqual([1, 2, 3]);
    });

    it('演員：名單上的＋段落上出現過的；每位只拿自己在場、還沒寫的段落', () => {
        const segs = [
            row(1, 'assistant', 'a'),
            row(2, 'assistant', 'b', { dateOnStage: ['c_host', 'c_lin'] }),
            row(3, 'assistant', 'c', { dateOnStage: ['c_lin', 'c_kai'] }),
        ];
        expect(meetingPlayActorIds({ charId: 'c_host', cast: ['c_host', 'c_lin'] }, segs)).toEqual(['c_host', 'c_lin', 'c_kai']);
        expect(meetingPendingFor(segs, 'c_host', 'c_host', 0).map(m => m.id)).toEqual([1, 2]);
        expect(meetingPendingFor(segs, 'c_lin', 'c_host', 2).map(m => m.id)).toEqual([3]);
        expect(meetingPendingFor(segs, 'c_kai', 'c_host', 0).map(m => m.id)).toEqual([3]);
    });

    it('寫到哪照這場的筆記算（別場、劇情的不算）', () => {
        const mine = [recap(10, 5), recap(11, 9), recap(12, 99, 'meet-play:other'), recap(13, 50, 'theater-1')];
        const out = meetingRecapProgress(mine, 's1');
        expect(out.through).toBe(9);
        expect(out.recaps.map(m => m.id)).toEqual([10, 11]);
    });

    it('原文太長留最新的；略過的那段用重疊的總結', () => {
        const segs = [row(1, 'assistant', 'x'.repeat(50)), row(2, 'assistant', 'y'.repeat(50)), row(3, 'assistant', 'z'.repeat(50))];
        const { kept, dropped } = fitMeetingSegments(segs, 120);
        expect(kept.map(m => m.id)).toEqual([2, 3]);
        expect(dropped.map(m => m.id)).toEqual([1]);
        const summaries = [
            { id: 'a', text: '前情一', fromMessageId: 1, toMessageId: 1, messageCount: 1, createdAt: 0, kind: 'auto' as const },
            { id: 'b', text: '後面的', fromMessageId: 2, toMessageId: 3, messageCount: 2, createdAt: 0, kind: 'auto' as const },
        ];
        expect(meetingSummariesFor(summaries, dropped)).toEqual(['前情一']);
    });
});

describe('見面演後筆記：用戶那邊', () => {
    it('段落記了在場的你就照記的；沒記照現在的名單', () => {
        const segs = [
            row(1, 'user', 'a', { datePresent: [{ key: 'persona:pB', name: '阿夜' }, { key: 'mask:m1', name: '女偵探' }] }),
            row(2, 'assistant', 'b', { datePresent: [{ key: 'char:c_kai', name: '阿凱' }] }),
        ];
        expect(playYouSide(segs, [])).toEqual({ personaKeys: ['pB'], roles: ['女偵探', '阿凱'], names: ['阿夜', '女偵探', '阿凱'] });
        expect(playYouSide([row(3, 'assistant', 'c')], [{ key: 'persona:pA', name: '小雨', personaKey: 'pA' }])).toEqual({ personaKeys: ['pA'], roles: [], names: ['小雨'] });
    });

    it('認識的卡上台、不認識的不扯在一起、只演原創人物、旁觀', () => {
        expect(playYouLine({ userName: '阿夜', knownNames: ['阿夜'], strangerNames: [], roles: ['女偵探'] }))
            .toBe('你私下認識的「阿夜」也上台演了；用戶那邊在戲裡還有「女偵探」。');
        const stranger = playYouLine({ userName: '阿夜', knownNames: [], strangerNames: ['小雨'], roles: [] });
        expect(stranger).toContain('「小雨」你私下不認識');
        expect(stranger).toContain('「阿夜」這次沒有上台');
        expect(playYouLine({ userName: '阿夜', knownNames: [], strangerNames: [], roles: ['女偵探', '阿凱'] }))
            .toBe('你私下認識的「阿夜」也一起演，這次在戲裡是：女偵探、阿凱。');
        expect(playYouLine({ userName: '阿夜', knownNames: [], strangerNames: [], roles: [] })).toContain('沒有上場，在旁邊當導演');
    });
});

describe('見面演後筆記：一次請求寫所有人', () => {
    it('段落編號壓成範圍', () => {
        expect(segmentRangeText([1, 2, 3, 5, 7, 8])).toBe('第 1～3、5、7～8 段');
        expect(segmentRangeText([])).toBe('');
    });

    it('提示詞：每位一段要寫的、標頭照抄名字、段落標在場與執筆', () => {
        const p = buildMeetingPlayNotesPrompt({
            title: '霧港', premise: '港口懸案',
            actors: [
                { name: '阿澈', youLine: '你私下認識的「阿夜」也上台演了。', segmentIds: [1, 2], hasDropped: false, previousRecap: '上次我們查到倉庫' },
                { name: '小林', youLine: '「阿夜」這次沒有上場，在旁邊當導演推劇情（給的是旁白和走向）。', segmentIds: [2], hasDropped: true },
            ],
            segments: [
                { id: 1, role: 'user', content: '我推開門', onStage: ['阿澈'], writer: '女偵探' },
                { id: 2, role: 'assistant', content: '霧散了', onStage: ['阿澈', '小林'] },
            ],
            earlierSummaries: ['先前：碼頭失火'],
        });
        expect(p.system).toContain('「阿澈」「小林」');
        expect(p.system).toContain('【筆記：阿澈】');
        expect(p.system).toContain('【筆記：小林】');
        expect(p.system).toContain('不能寫成現實裡真的發生過');
        expect(p.system).toContain('這齣戲的設定：港口懸案');
        expect(p.system).not.toMatch(/\n\n\n/);
        expect(p.user).toContain('◆ 阿澈\n- 這次寫：第 1～2 段（只寫阿澈在場的這幾段）');
        expect(p.user).toContain('- 阿澈上次寫的筆記：上次我們查到倉庫');
        expect(p.user).toContain('第 2 段（只寫小林在場的這幾段）；更早的部分照前情摘要');
        expect(p.user).toContain('〔第 1 段｜在場：阿澈｜女偵探寫〕我推開門');
        expect(p.user).toContain('〔第 2 段｜在場：阿澈、小林｜正文〕霧散了');
        expect(p.user).toContain('【更早演過的部分（前情摘要）】\n先前：碼頭失火');
    });

    it('一位時用「你是 TA」的口吻', () => {
        const p = buildMeetingPlayNotesPrompt({ title: '', premise: '', actors: [{ name: '阿澈', youLine: 'x', segmentIds: [1], hasDropped: false }], segments: [{ id: 1, role: 'assistant', content: 'a', onStage: ['阿澈'] }], earlierSummaries: [] });
        expect(p.system.startsWith('你是阿澈，要寫一則「演後筆記」。《未命名》')).toBe(true);
    });

    it('讀回覆：照標頭切、名字寬鬆對、只有一位沒標頭整段算', () => {
        const raw = '【筆記：阿澈】\n「這次我在戲裡是船長。」\n\n**【筆記：小林（演員）】**\n演後筆記：我演的是記者。\n【筆記：路人】\n不相干';
        const out = parseMeetingPlayNotes(raw, ['阿澈', '小林']);
        expect(out.get('阿澈')).toBe('這次我在戲裡是船長。');
        expect(out.get('小林')).toBe('我演的是記者。');
        expect(out.size).toBe(2);
        expect(parseMeetingPlayNotes('只有一則', ['阿澈']).get('阿澈')).toBe('只有一則');
        expect(parseMeetingPlayNotes('沒有標頭', ['阿澈', '小林']).size).toBe(0);
    });
});

describe('見面演後筆記：接線', () => {
    const app = readFileSync('apps/DateApp.tsx', 'utf8');
    const run = readFileSync('components/date/meetingPlayNotesRun.ts', 'utf8');
    const settings = readFileSync('components/date/DateMeetingSettings.tsx', 'utf8');

    it('離開、完結、累積 12 段都會寫', () => {
        expect(app.match(/autoPlayNotes\(activeStoryRef\.current, '离开'\)/g)?.length).toBe(2);
        expect(app).toContain("if (isFictionMeeting(story)) autoPlayNotes(story, '完结');");
        expect(app).toContain("autoPlayNotes(story, '累积', MEETING_PLAY_NOTE_EVERY)");
    });

    it('筆記落在認識的線、照劇情那套 metadata；不帶 dateStoryId；讀筆記走索引', () => {
        expect(run).toContain('storyMirrorTargets(');
        expect(run).toContain("source: 'story_theater_memory'");
        expect(run).toContain('theaterPlayRecap: true');
        expect(run).not.toMatch(/dateStoryId: story\.id/);
        expect(run).toContain("getMessagesBySourceAllLines(charId, 'story_theater_memory')");
        expect(run).not.toContain('getPrivateMessagesAllLines');
        expect(run).toContain("trackEvent('见面演后笔记'");
    });

    it('見面記錄：自己的、被找去的都讀演戲線程；刪除連線程與筆記；不能合併', () => {
        const mirror = readFileSync('utils/meetingMirrorRun.ts', 'utf8');
        const listRun = readFileSync('components/date/dateStoryListRun.ts', 'utf8');
        const page = readFileSync('components/date/DateStoryListPage.tsx', 'utf8');
        expect(mirror).toContain('export async function loadPlayThreadRows');
        expect(mirror).toContain('...await loadPlayThreadRows([...guestOf, ...others])');
        expect(mirror).not.toMatch(/s\.charId === charId && !s\.fiction/);
        expect(app).toContain('const playRows = await loadPlayThreadRows(ownStories);');
        expect(listRun).toContain('await deletePlayLeftovers(item.story, item.messages)');
        expect(listRun).toContain('if (items.some(item => isFictionMeeting(item.story))) return null;');
        expect(page).toContain('data-testid="date-story-play"');
        expect(page).toContain("chosen.some(i => isFictionMeeting(i.story))");
        expect(run).toContain("recaps = (await Promise.all(actors.map(recapRowsOf))).flat().filter(m => m.metadata?.theaterId === theaterId)");
    });

    it('設定頁有演後筆記那列', () => {
        expect(settings).toContain('<MeetingPlayNotesPanel');
        expect(settings).toContain("'演后笔记自动'");
    });
});
