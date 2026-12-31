import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import type { MeetingPresetRecord, MeetingRegexScript } from './meetingPreset/types';
import { MEETING_KEEP_TAIL, meetingScriptsResolver, viewMeetingHistory, type MeetingViewStory } from './meetingHistoryView';
import { REGEX_PLACEMENT } from './meetingPreset/regex';

let nextId = 1;
const msg = (role: 'user' | 'assistant', content: string, meta: Record<string, any> = {}): Message => ({
    id: nextId++, charId: 'c1', role, type: 'text', content, timestamp: 1_000 + nextId, metadata: meta,
} as Message);
const date = (role: 'user' | 'assistant', content: string, storyId = 's1', extra: Record<string, any> = {}) =>
    msg(role, content, { source: 'date', dateStoryId: storyId, ...extra });

const story = (over: Partial<MeetingViewStory> = {}): MeetingViewStory => ({
    id: 's1', status: 'completed', title: '海邊', createdAt: 0,
    finalSummary: { text: '兩人在海邊散步，聊到小時候。', createdAt: 0 },
    palaceExtractedThroughId: 10_000,
    ...over,
});

const stripStatus: MeetingRegexScript = {
    id: 'r1', scriptName: '拿掉狀態欄', findRegex: '/<status>[\\s\\S]*?<\\/status>/g', replaceString: '',
    trimStrings: [], placement: [REGEX_PLACEMENT.aiOutput], disabled: false, markdownOnly: false, promptOnly: true,
    runOnEdit: false, substituteRegex: 0, minDepth: null, maxDepth: null,
} as unknown as MeetingRegexScript;

describe('viewMeetingHistory', () => {
    it('沒有見面訊息就原樣回去（同一個陣列）', () => {
        const list = [msg('user', '嗨'), msg('assistant', '你好')];
        expect(viewMeetingHistory(list, { stories: new Map() })).toBe(list);
    });

    it('完結又整理過的那場：前面收成總覽，留最後幾輪，從你說的那句開始', () => {
        const before = msg('user', '私聊一句');
        const meeting = Array.from({ length: 12 }, (_, i) => date(i % 2 === 0 ? 'user' : 'assistant', `第${i}則`));
        const after = msg('user', '回到私聊');
        const out = viewMeetingHistory([before, ...meeting, after], { stories: new Map([['s1', story()]]) });
        const kept = out.filter(m => m.metadata?.source === 'date');
        expect(kept.length).toBe(MEETING_KEEP_TAIL);
        expect(kept[0].role).toBe('user');
        expect(kept[0].content).toContain('見面「海邊」前面的經過');
        expect(kept[0].content).toContain('兩人在海邊散步');
        expect(kept[0].content.endsWith('第6則')).toBe(true);
        expect(out[0]).toBe(before);
        expect(out[out.length - 1]).toBe(after);
    });

    it('還沒整理進宮殿、還沒完結、沒有總覽、正在進行的那場都不收', () => {
        const make = () => Array.from({ length: 10 }, (_, i) => date(i % 2 ? 'assistant' : 'user', `x${i}`));
        const cases: [MeetingViewStory, string | undefined][] = [
            [story({ palaceExtractedThroughId: 0 }), undefined],
            [story({ status: 'ongoing' }), undefined],
            [story({ finalSummary: undefined, summaries: [] }), undefined],
            [story(), 's1'],
        ];
        for (const [s, skip] of cases) {
            const list = make();
            expect(viewMeetingHistory(list, { stories: new Map([['s1', s]]), skipStoryId: skip })).toBe(list);
        }
    });

    it('整理只做到一半（後面還有沒整理的）不收', () => {
        const list = Array.from({ length: 10 }, (_, i) => date(i % 2 ? 'assistant' : 'user', `y${i}`));
        const through = list[5].id;
        expect(viewMeetingHistory(list, { stories: new Map([['s1', story({ palaceExtractedThroughId: through })]]) })).toBe(list);
    });

    it('沒有完結總結就用對話總結接起來', () => {
        const list = Array.from({ length: 10 }, (_, i) => date(i % 2 ? 'assistant' : 'user', `z${i}`));
        const s = story({ finalSummary: undefined, summaries: [
            { id: 'a', text: '前半段', fromMessageId: 0, toMessageId: 0, messageCount: 1, createdAt: 0, kind: 'auto' },
            { id: 'b', text: '後半段', fromMessageId: 0, toMessageId: 0, messageCount: 1, createdAt: 0, kind: 'auto' },
        ] });
        const out = viewMeetingHistory(list, { stories: new Map([['s1', s]]) });
        expect(out.find(m => m.content.includes('前半段\n後半段'))).toBeTruthy();
    });

    it('套「只改送出」的正則：狀態欄拿掉，只剩狀態欄的那則不送', () => {
        const a = date('assistant', '她笑了。<status>位置：海邊\n心情：好</status>', 's2');
        const b = date('assistant', '<status>只有狀態</status>', 's2');
        const c = msg('assistant', '<status>私聊不動</status>');
        const out = viewMeetingHistory([a, b, c], { stories: new Map(), scriptsFor: () => [stripStatus] });
        expect(out.map(m => m.content)).toEqual(['她笑了。', '<status>私聊不動</status>']);
        expect(a.content).toContain('<status>');
    });

    it('深度照整串算：maxDepth 0 的只動最新那則', () => {
        const onlyLatest = { ...stripStatus, minDepth: null, maxDepth: 0 } as MeetingRegexScript;
        const a = date('assistant', '舊<status>s</status>', 's2');
        const b = date('assistant', '新<status>s</status>', 's2');
        const out = viewMeetingHistory([a, b], { stories: new Map(), scriptsFor: () => [onlyLatest] });
        expect(out.map(m => m.content)).toEqual(['舊<status>s</status>', '新']);
    });

    it('depthOffset：「幫我回覆」沒有你新打的那句，往後推一則才跟主模型看到的一樣', () => {
        // 「只有最新一則留狀態欄」：主模型送出時角色剛寫的那則是深度 1，會被清掉
        const keepLatest = { ...stripStatus, minDepth: 1, maxDepth: null } as MeetingRegexScript;
        const a = date('assistant', '舊<status>s</status>', 's2');
        const b = date('assistant', '新<status>s</status>', 's2');
        const plain = viewMeetingHistory([a, b], { stories: new Map(), scriptsFor: () => [keepLatest] });
        expect(plain.map(m => m.content)).toEqual(['舊', '新<status>s</status>']);
        const drafts = viewMeetingHistory([a, b], { stories: new Map(), scriptsFor: () => [keepLatest], depthOffset: 1 });
        expect(drafts.map(m => m.content)).toEqual(['舊', '新']);
    });
});

describe('meetingScriptsResolver', () => {
    const preset = (id: string, name: string, scripts: MeetingRegexScript[]) =>
        ({ id, name, doc: { name, regexScripts: scripts } } as unknown as MeetingPresetRecord);
    const A = preset('pa', '甲', [stripStatus]);
    const B = preset('pb', '乙', []);

    it('照訊息上的預設名；同一場你說的話跟著那場；都沒有用角色現在的', () => {
        const reply = date('assistant', 'r', 's1', { datePresetName: '甲' });
        const mine = date('user', 'u', 's1');
        const other = date('user', 'o', 's9');
        const resolve = meetingScriptsResolver([mine, reply, other], [A, B], 'pb');
        expect(resolve(reply)).toBe(A.doc.regexScripts);
        expect(resolve(mine)).toBe(A.doc.regexScripts);
        expect(resolve(other)).toBe(B.doc.regexScripts);
    });

    it('沒有預設可用回 undefined', () => {
        const resolve = meetingScriptsResolver([], [A], undefined);
        expect(resolve(date('user', 'x', 's3'))).toBeUndefined();
    });
});
