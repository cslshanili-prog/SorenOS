import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile, DateStoryTime } from '../types';
import { setTripRegistry, setWorldRegistry } from './charNameRegistry';
import { makeChatClock } from './dateStoryTime';
import { resolveCharPlaceWithSource } from './location';
import { charTripDayKey } from './scheduleStoryDay';
import { activeCharTrip, resolveCharTimeZone } from './timezone';
import { newTrip } from './trips';

/**
 * 旅行照故事的日子判斷（2026-12-30，Liora：世界設成 12/17，Julian 照現實 12/30 被算成已經在杭州旅行，
 * 時區變北京，日程和聊天都照北京時間）。
 */
const H = 3_600_000;
const realNow = new Date(Date.UTC(2026, 11, 30, 5, 0)); // 現實 12/30
const julian = (over: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: 'julian', name: 'Julian', groupId: 'sunset', customTimezoneEnabled: true, customTimezone: 'America/Los_Angeles', ...over,
}) as CharacterProfile;
const worldTime: DateStoryTime = { source: 'custom', flow: 'flowing', customStart: '2026-12-17T17:45', anchorAt: realNow.getTime() - H };
const hangzhou = newTrip({ owner: { kind: 'char', id: 'julian' }, destination: '杭州', kind: 'business', timezone: 'Asia/Shanghai', from: '2026-12-22', to: '2027-01-05' });

afterEach(() => { setWorldRegistry([]); setTripRegistry([]); vi.useRealTimers(); });

describe('旅行照故事的日子', () => {
    it('照現實的角色：照現實那天（原本的樣子）', () => {
        setTripRegistry([hangzhou]);
        expect(charTripDayKey(julian(), 'America/Los_Angeles', realNow)).toBe('2026-12-29');
        expect(resolveCharTimeZone(julian(), realNow)).toBe('Asia/Shanghai');
    });

    it('跟著世界的自定義時間：故事裡是 12/17，還沒出發，時區照自己的', () => {
        setWorldRegistry([{ id: 'sunset', name: 'Sunset', time: worldTime }]);
        setTripRegistry([hangzhou]);
        expect(charTripDayKey(julian(), 'America/Los_Angeles', realNow)).toBe('2026-12-17');
        expect(activeCharTrip(julian(), realNow)).toBeUndefined();
        expect(resolveCharTimeZone(julian(), realNow)).toBe('America/Los_Angeles');
        expect(resolveCharPlaceWithSource({ ...julian(), locationCity: '舊金山' }, realNow).source).toBe('own');
    });

    it('故事走到旅行那幾天就換成目的地', () => {
        setWorldRegistry([{ id: 'sunset', name: 'Sunset', time: { ...worldTime, customStart: '2026-12-23T10:00' } }]);
        setTripRegistry([hangzhou]);
        expect(activeCharTrip(julian(), realNow)?.destination).toBe('杭州');
        expect(resolveCharTimeZone(julian(), realNow)).toBe('Asia/Shanghai');
        expect(resolveCharPlaceWithSource(julian(), realNow).source).toBe('trip');
    });

    it('自己設的私聊時間也照它（別條線的視圖換回主線）', () => {
        setTripRegistry([hangzhou]);
        const own: DateStoryTime = { source: 'custom', flow: 'frozen', customStart: '2026-12-10T09:00', anchorAt: realNow.getTime() };
        expect(resolveCharTimeZone(julian({ chatTime: own }), realNow)).toBe('America/Los_Angeles');
    });

    it('跟著世界的時鐘在有旅行時也算得出來（不會繞回自己）', () => {
        setWorldRegistry([{ id: 'sunset', name: 'Sunset', time: worldTime }]);
        setTripRegistry([hangzhou]);
        const clock = makeChatClock(julian(), realNow.getTime());
        expect(clock?.tz).toBe('America/Los_Angeles');
        // 世界那格沒設時區＝照手機（測試環境），換成 Julian 那邊是同一刻
        expect(clock && Number.isFinite(clock.now)).toBe(true);
    });

    it('沒排旅行的角色不用算', () => {
        setWorldRegistry([{ id: 'sunset', name: 'Sunset', time: worldTime }]);
        expect(activeCharTrip(julian(), realNow)).toBeUndefined();
        expect(resolveCharTimeZone(julian(), realNow)).toBe('America/Los_Angeles');
    });
});
