import { describe, expect, it } from 'vitest';
import type { ActiveMsg2TaskRecord, CharacterProfile } from '../types';
import { countPendingTasks, pendingTaskGroups } from './amsgPendingOverview';

const task = (uuid: string, at: string, extra: Partial<ActiveMsg2TaskRecord> = {}): ActiveMsg2TaskRecord => ({
    taskUuid: uuid, clientTaskId: uuid, mode: 'auto', firstSendTime: at, recurrenceType: 'none',
    expirePolicy: 'expire', source: 'character', status: 'scheduled', createdAt: 0, ...extra,
});
const char = (id: string, tasks: ActiveMsg2TaskRecord[]): CharacterProfile =>
    ({ id, name: id, activeMsg2Config: { enabled: true, tasks } } as unknown as CharacterProfile);
const now = Date.parse('2026-11-29T00:00:00Z');

describe('現在排著的任務', () => {
    it('只列排著的、照最近要響的排，過期的一次性和取消的不算', () => {
        const groups = pendingTaskGroups([
            char('a', [task('a2', '2026-12-02T00:00:00Z'), task('a1', '2026-11-30T00:00:00Z'), task('old', '2026-11-01T00:00:00Z')]),
            char('b', [task('b1', '2026-11-29T06:00:00Z'), task('gone', '2026-12-01T00:00:00Z', { status: 'cancelled' as any })]),
            char('c', []),
        ], now, () => false);
        expect(groups.map(g => g.view.id)).toEqual(['b', 'a']);
        expect(groups[1].rows.map(r => r.task.taskUuid)).toEqual(['a1', 'a2']);
        expect(countPendingTasks(groups)).toBe(3);
    });
    it('沒有任務但在等雲端代回覆的也列', () => {
        const groups = pendingTaskGroups([char('c', [])], now, v => v.id === 'c');
        expect(groups).toHaveLength(1);
        expect(groups[0].delayedReply).toBe(true);
        expect(countPendingTasks(groups)).toBe(0);
    });
    it('重複的任務照 nextSendAt', () => {
        const groups = pendingTaskGroups([char('a', [task('r', '2026-11-01T00:00:00Z', { recurrenceType: 'daily', nextSendAt: '2026-11-29T08:00:00Z' })])], now, () => false);
        expect(groups[0].rows[0].nextAt).toBe(Date.parse('2026-11-29T08:00:00Z'));
    });
});
