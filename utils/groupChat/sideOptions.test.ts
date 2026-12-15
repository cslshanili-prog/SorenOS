import { describe, expect, it } from 'vitest';
import type { CharacterProfile, GroupProfile, UserProfile } from '../../types';
import { groupSideOptions } from './requestBuild';

const group = (patch: Partial<GroupProfile> = {}) => ({ id: 'g1', name: '群', members: ['a'], createdAt: 1, ...patch }) as GroupProfile;
const env = (g: GroupProfile, extra: Record<string, unknown> = {}) => ({
    group: g, characters: [] as CharacterProfile[], profileBase: { name: '小月' } as UserProfile, personaLinesEnabled: true, ...extra,
});

describe('群聊私下找人：開關沒設＝關、開著也要這一輪擲中（side-messages-lively 第 10 節）', () => {
    it('沒設：兩種都關', () => {
        const o = groupSideOptions(env(group()));
        expect([o.allowPrivate, o.allowDm]).toEqual([false, false]);
    });
    it('打開過（存 false）、這一輪沒傳擲骰：照開關', () => {
        const o = groupSideOptions(env(group({ sidePrivateOff: false, sideDmOff: false })));
        expect([o.allowPrivate, o.allowDm]).toEqual([true, true]);
    });
    it('這一輪擲出來的：沒中的那種不教', () => {
        const o = groupSideOptions(env(group({ sidePrivateOff: false, sideDmOff: false }), { sideRoll: { private: false, dm: true } }));
        expect([o.allowPrivate, o.allowDm]).toEqual([false, true]);
    });
    it('身份卡關係線沒開：成員之間私訊不教', () => {
        const o = groupSideOptions(env(group({ sidePrivateOff: false, sideDmOff: false }), { personaLinesEnabled: false, sideRoll: { private: true, dm: true } }));
        expect([o.allowPrivate, o.allowDm]).toEqual([true, false]);
    });
});
