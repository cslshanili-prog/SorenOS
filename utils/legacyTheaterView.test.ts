// 從劇情搬進見面的舊段落（plans/meeting-merge.md 第 6 批 6c）：送給模型只取正文和場景頭、封存的不送、
// 不套見面的正則；舊劇情的向量召回只在搬過來、有封存的那場才接
import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { viewMeetingHistory } from './meetingHistoryView';
import { normalizeMessageContent } from './messageFormat';
import { needsTheaterArchive, theaterArchiveEnvelope, withTheaterArchive } from '../components/date/theaterArchiveRecall';

const stamp = (extra: Record<string, unknown> = {}) => ({
    dateLegacyTheater: { theaterId: 't1', centralId: 9, before: { charId: 'story-theater:t1', timestamp: 1, metadata: {} }, at: 2, ...extra },
});
const TAGGED = '<scene_header><time>晚上</time><place>天台</place></scene_header><story_text>他把外套披到你肩上。</story_text><backstage><voice>其實很緊張</voice></backstage><reply_choices>推進：靠近一點</reply_choices>';
const row = (id: number, role: 'user' | 'assistant', content: string, meta: Record<string, unknown> = {}): Message => ({
    id, charId: 'c1', role, type: 'text', content, timestamp: id,
    metadata: { source: 'date', dateStoryId: 'theater-t1', ...meta },
} as Message);

describe('舊劇情段落送給模型', () => {
    it('角色寫的只取正文和場景頭；你寫的原樣；封存的不送', () => {
        const msgs = [
            row(1, 'assistant', TAGGED, stamp({ archived: true })),
            row(2, 'user', '我們上去吧', stamp()),
            row(3, 'assistant', TAGGED, stamp()),
            row(4, 'user', '好冷', {}),
        ];
        const out = viewMeetingHistory(msgs, { stories: new Map() });
        expect(out.map(m => m.id)).toEqual([2, 3, 4]);
        expect(out[0].content).toBe('我們上去吧');
        expect(out[1].content).toContain('【這一幕】');
        expect(out[1].content).toContain('他把外套披到你肩上。');
        expect(out[1].content).not.toContain('其實很緊張');
        expect(out[1].content).not.toContain('靠近一點');
    });

    it('舊段落不套見面預設的正則，見面自己的段落照套', () => {
        const scripts = [{ id: 'r', scriptName: 'x', findRegex: '/外套|好冷/g', replaceString: '＊', placement: [1, 2], promptOnly: true, markdownOnly: false, disabled: false }] as any;
        const msgs = [row(3, 'assistant', TAGGED, stamp()), row(4, 'user', '好冷', {})];
        const out = viewMeetingHistory(msgs, { stories: new Map(), scriptsFor: () => scripts });
        expect(out[0].content).toContain('外套');
        expect(out[1].content).toBe('＊');
    });

    it('沒有舊段落的見面原樣回去（同一個陣列）', () => {
        const msgs = [row(4, 'user', '好冷', {}), row(5, 'assistant', '嗯', {})];
        expect(viewMeetingHistory(msgs, { stories: new Map() })).toBe(msgs);
    });

    it('記憶、歸檔看到的也是正文', () => {
        const text = normalizeMessageContent(row(3, 'assistant', TAGGED, stamp()), '他', '你');
        expect(text).toContain('他把外套披到你肩上。');
        expect(text).not.toContain('<backstage>');
        expect(normalizeMessageContent(row(5, 'assistant', TAGGED), '他', '你')).toBe(TAGGED);
    });
});

describe('舊劇情的向量召回', () => {
    it('只有搬過來、有封存的那場才查', () => {
        expect(needsTheaterArchive(undefined)).toBe(false);
        expect(needsTheaterArchive({ fromTheaterId: 't1' })).toBe(false);
        expect(needsTheaterArchive({ fromTheaterId: 't1', theaterVector: true })).toBe(true);
    });

    it('召回是空的時前情提要一字不差', () => {
        expect(withTheaterArchive('### 前情提要\n經過\n', '')).toBe('### 前情提要\n經過\n');
        expect(withTheaterArchive('', '   ')).toBe('');
    });

    it('有召回就接在前情提要後面，照劇情原本的包法', () => {
        const out = withTheaterArchive('### 前情提要\n經過\n', '他們在天台說好了');
        expect(out.startsWith('### 前情提要\n經過\n')).toBe(true);
        expect(out).toContain(theaterArchiveEnvelope('他們在天台說好了'));
        expect(out).toContain('【本劇情共享檔案開始】');
    });
});
