import { describe, expect, it } from 'vitest';
import type { Message } from '../types';
import { buildStoryMirrorBoundaryInstruction, formatMessageForPrompt, formatMessageWithTime, storyMirrorLabel } from './messageFormat';

const msg = (role: Message['role'], content: string, metadata: Record<string, unknown> = {}): Message =>
    ({ id: 1, charId: 'c1', role, type: 'text', content, timestamp: 1, metadata }) as Message;
const mirror = (role: Message['role'], content: string, extra: Record<string, unknown> = {}) =>
    msg(role, content, { source: 'story_theater_memory', theaterTitle: '雨夜', ...extra });

describe('劇情鏡像在記憶提取、歸檔裡的標法', () => {
    it('劇情正文標成旁白，不是角色自己說的', () => {
        expect(formatMessageForPrompt(mirror('assistant', '阿澤遞出傘，小林沒接。'), '小林', 'Liora'))
            .toBe('[劇情旁白]: 〔線下劇情《雨夜》：旁白寫的場景，小林只是裡面的其中一位；誰說了什麼、做了什麼照文中寫的人算，別人做的事不是小林做的〕阿澤遞出傘，小林沒接。');
    });
    it('你寫的段落：裡面的「我」是你', () => {
        expect(formatMessageForPrompt(mirror('user', '我推開門。'), '小林', 'Liora'))
            .toBe('[Liora]: 〔線下劇情《雨夜》：Liora寫的段落，裡面的「我」是Liora，不是小林〕我推開門。');
    });
    it('你不在的時候：只知道個大概', () => {
        expect(storyMirrorLabel(mirror('assistant', 'x', { theaterHearsay: true }), '小林', 'Liora')?.note)
            .toBe('〔線下劇情《雨夜》：小林不在場時發生的事，小林只知道個大概〕');
    });
    it('神經鏈接歸檔（帶時間的那種）也是同一套標法', () => {
        expect(formatMessageWithTime(mirror('user', '我推開門。'), '小林', 'Liora', () => '21:05'))
            .toBe('[21:05] Liora: 〔線下劇情《雨夜》：Liora寫的段落，裡面的「我」是Liora，不是小林〕我推開門。');
    });
    it('一般訊息照舊、一字不差', () => {
        expect(storyMirrorLabel(msg('assistant', '嗨'), '小林', 'Liora')).toBeNull();
        expect(formatMessageForPrompt(msg('assistant', '嗨'), '小林', 'Liora')).toBe('[小林]: 嗨');
        expect(formatMessageForPrompt(msg('user', '我回來了'), '小林', 'Liora')).toBe('[Liora]: 我回來了');
        expect(formatMessageWithTime(msg('user', '我回來了'), '小林', 'Liora', () => '09:00')).toBe('[09:00] Liora: 我回來了');
    });
});

describe('劇情人稱邊界', () => {
    it('有劇情鏡像才加', () => {
        const log = formatMessageForPrompt(mirror('user', '我推開門。'), '小林', 'Liora');
        expect(buildStoryMirrorBoundaryInstruction(log, '小林')).toContain('段落裡的「我」就是那個人');
        expect(buildStoryMirrorBoundaryInstruction(formatMessageForPrompt(mirror('assistant', 'x'), '小林', 'Liora'), '小林')).toContain('劇情段落的人稱邊界');
    });
    it('一般聊天記錄回空字串', () => {
        expect(buildStoryMirrorBoundaryInstruction('[Liora]: 我今天去看了〔線下劇情〕這部片', '小林')).toBe('');
        expect(buildStoryMirrorBoundaryInstruction('', '小林')).toBe('');
    });
});
