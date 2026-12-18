import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    beginDateLive, clearDateLive, dateLiveInterval, finishDateLive, getDateLive, pushDateLive,
    reportDateLiveCost, resetDateLiveForTest, settleDateLive, subscribeDateLive,
} from './dateLive';

describe('dateLive', () => {
    beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); resetDateLiveForTest(); });
    afterEach(() => { resetDateLiveForTest(); vi.useRealTimers(); });

    it('照節奏交出去：一段時間內來好幾段只交最後一份', () => {
        const seen: string[] = [];
        const off = subscribeDateLive(() => seen.push(getDateLive('c1')?.text ?? '∅'));
        beginDateLive({ charId: 'c1', kind: 'reply', seed: 1, streaming: true });
        pushDateLive('c1', { text: 'a' });
        pushDateLive('c1', { text: 'ab' });
        pushDateLive('c1', { text: 'abc' });
        expect(getDateLive('c1')?.text).toBe('a');
        vi.advanceTimersByTime(130);
        expect(getDateLive('c1')?.text).toBe('abc');
        expect(seen).toEqual(['', 'a', 'abc']);
        off();
    });

    it('記第一個字、第一段思考的時間', () => {
        beginDateLive({ charId: 'c1', kind: 'reply', seed: 1, streaming: true });
        vi.setSystemTime(1_002_000);
        pushDateLive('c1', { reasoning: '想' });
        vi.setSystemTime(1_005_000);
        pushDateLive('c1', { text: '寫' });
        vi.advanceTimersByTime(200);
        const s = getDateLive('c1')!;
        expect(s.firstReasoningAt! - s.startedAt).toBe(2000);
        expect(s.firstTextAt! - s.startedAt).toBeGreaterThanOrEqual(5000);
    });

    it('寫完不清，等正式那則換上再清；種子不同的不清', () => {
        beginDateLive({ charId: 'c1', kind: 'reply', seed: 7, streaming: true });
        pushDateLive('c1', { text: '一半' });
        finishDateLive('c1', { text: '全部' });
        expect(getDateLive('c1')).toMatchObject({ text: '全部', doneAt: expect.any(Number) });
        pushDateLive('c1', { text: '晚到的' });
        expect(getDateLive('c1')?.text).toBe('全部');
        clearDateLive('c1', 8);
        expect(getDateLive('c1')).not.toBeNull();
        settleDateLive('c1', 7);
        vi.advanceTimersByTime(100);
        expect(getDateLive('c1')).toBeNull();
    });

    it('寫完一直沒清，一分鐘後自己清掉', () => {
        beginDateLive({ charId: 'c1', kind: 'reply', seed: 1, streaming: false });
        finishDateLive('c1');
        vi.advanceTimersByTime(61_000);
        expect(getDateLive('c1')).toBeNull();
    });

    it('畫得慢就交得慢，夾在 120ms～1s', () => {
        reportDateLiveCost(100);
        expect(dateLiveInterval()).toBe(400);
        reportDateLiveCost(900);
        expect(dateLiveInterval()).toBe(1000);
        reportDateLiveCost(5);
        expect(dateLiveInterval()).toBeLessThan(1000);
        expect(dateLiveInterval()).toBeGreaterThanOrEqual(120);
    });
});
