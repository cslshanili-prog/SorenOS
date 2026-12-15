import { describe, expect, it } from 'vitest';
import type { CharacterProfile, PhoneContact } from '../types';
import { applySeedResult, cardRelationText, contactSeedPrompt, knownCharsForContacts, seedContacts, seedLabel } from './phoneContactSeed';

const ch = (id: string, name: string, extra: Partial<CharacterProfile> = {}) => ({ id, name, ...extra }) as CharacterProfile;

// 沈硯：關係清單寫了周敘；父親沈立言的卡寫了沈硯；人設點名到林知夏（用別名「知夏」）
const owner = ch('a', '沈硯', {
    systemPrompt: '沈硯，創業中。跟知夏是高中同學，偶爾約出來喝酒。性格內斂。',
    relationships: [{ targetId: 'b', description: '大學好友，難得信任的人，無條件投資他開公司' }] as any,
});
const zhou = ch('b', '周敘', { avatar: 'zhou.png' });
const father = ch('f', '沈立言', { relationships: [{ targetId: 'a', description: '兒子' }] as any });
const lin = ch('c', '林知夏', { aliases: ['知夏'] });
const stranger = ch('s', '陳路人', {});
const myAlt = ch('alt', '小雨', { altOf: 'a' });
const nobody = ch('n', '知夏', { knowsNobody: true });
const all = [owner, zhou, father, lin, stranger, myAlt, nobody];

const contact = (extra: Partial<PhoneContact> & { name: string }): PhoneContact => ({
    id: `ct-${extra.name}`, kind: 'npc', affinity: 10, status: 'friend', createdAt: 1, ...extra,
});

describe('機主確定認識哪些角色', () => {
    it('關係清單兩邊、人設點名（別名也算）；不含自己、自己的小號、路人、新生路人', () => {
        const seeds = knownCharsForContacts(owner, all);
        expect(seeds.map(s => s.char.id)).toEqual(['b', 'f', 'c']);
        expect(seeds[0]).toMatchObject({ listedMine: true, mine: '大學好友，難得信任的人，無條件投資他開公司' });
        expect(seeds[1]).toMatchObject({ listedMine: false, listedTheirs: true, theirs: '兒子' });
        expect(seeds[2]).toMatchObject({ mentioned: true });
    });

    it('機主是小號時，不把本人當成認識的人', () => {
        expect(knownCharsForContacts(myAlt, all).map(s => s.char.id)).not.toContain('a');
    });

    it('關係清單沒寫描述也算認識', () => {
        const o = ch('a', '沈硯', { relationships: [{ targetId: 'b', description: '' }] as any });
        const [s] = knownCharsForContacts(o, [zhou]);
        expect(s).toMatchObject({ listedMine: true });
        expect(s.mine).toBeUndefined();
        expect(cardRelationText(s)).toBe('機主角色卡的關係清單上有 TA');
    });

    it('名單上的關係照角色卡寫', () => {
        const [b, f, c] = knownCharsForContacts(owner, all);
        expect(cardRelationText(b)).toBe('機主角色卡上寫的關係：大學好友，難得信任的人，無條件投資他開公司');
        expect(cardRelationText(f)).toBe('在 TA 的角色卡裡，機主是 TA 的：兒子');
        expect(cardRelationText(c)).toBe('機主的人設裡提到 TA');
        expect(seedLabel(b)).toBe('大學好友');
        expect(seedLabel(f)).toBeUndefined();
    });
});

describe('放進通訊錄', () => {
    const seeds = knownCharsForContacts(owner, all);
    const ids = (i: number) => `seed-${i}`;

    it('沒有的新增成真實角色好友，帶備註名和頭像，全部要 AI 補', () => {
        const r = seedContacts([], seeds, { now: 100, makeId: ids });
        expect(r.added.map(c => c.linkedCharId)).toEqual(['b', 'f', 'c']);
        expect(r.added[0]).toMatchObject({ id: 'seed-0', name: '周敘', kind: 'real', identity: '大學好友', avatar: 'zhou.png', status: 'friend', affinity: 0, createdAt: 100 });
        expect(r.needsFill).toEqual(['b', 'f', 'c']);
        expect(r.contacts).toHaveLength(3);
    });

    it('已經連到的不動：刪了、拉黑的不加回來，也不請 AI 補；有稱呼的不用補', () => {
        const existing = [
            contact({ name: '周敘', kind: 'real', linkedCharId: 'b', status: 'deleted' }),
            contact({ name: '沈立言', kind: 'real', linkedCharId: 'f', identity: '老爸' }),
            contact({ name: '林知夏', kind: 'real', linkedCharId: 'c' }),
        ];
        const r = seedContacts(existing, seeds, { makeId: ids });
        expect(r.added).toEqual([]);
        expect(r.contacts).toEqual(existing);
        expect(r.needsFill).toEqual(['c']);
    });

    it('同名（或別名）但沒連上的虛構聯繫人連起來，原本的稱呼、好感、備註留著', () => {
        const existing = [contact({ name: '知夏', note: '常約喝酒', affinity: 40 }), contact({ name: '周敘（學長）', identity: '學長' })];
        const r = seedContacts(existing, seeds, { makeId: ids });
        expect(r.linked.map(c => c.linkedCharId)).toEqual(['b', 'c']);
        const zhouC = r.contacts.find(c => c.linkedCharId === 'b')!;
        expect(zhouC).toMatchObject({ id: 'ct-周敘（學長）', kind: 'real', identity: '學長', avatar: 'zhou.png' });
        expect(r.contacts.find(c => c.linkedCharId === 'c')).toMatchObject({ id: 'ct-知夏', note: '常約喝酒', affinity: 40 });
        expect(r.added.map(c => c.linkedCharId)).toEqual(['f']);
        expect(r.contacts).toHaveLength(3);
    });

    it('照最新的通訊錄再放一次：別處已經加了的不重複', () => {
        const r = seedContacts([contact({ name: '知夏' })], seeds, { makeId: ids });
        const latest = [contact({ name: '知夏' }), contact({ name: '周敘', kind: 'real', linkedCharId: 'b' }), contact({ name: '新朋友' })];
        const merged = applySeedResult(latest, r);
        expect(merged.filter(c => c.linkedCharId === 'b')).toHaveLength(1);
        expect(merged.find(c => c.id === 'ct-知夏')).toMatchObject({ kind: 'real', linkedCharId: 'c' });
        expect(merged.find(c => c.linkedCharId === 'f')?.id).toBe('seed-1');
        expect(merged.find(c => c.name === '新朋友')).toBeTruthy();
    });

    it('提示詞只列要補的，沒有要補的一字不加', () => {
        const r = seedContacts([], seeds, { makeId: ids });
        const text = contactSeedPrompt(seeds, r.needsFill);
        expect(text).toContain('周敘、沈立言、林知夏');
        expect(text).toContain('一定要列在結果裡');
        expect(contactSeedPrompt(seeds, [])).toBe('');
    });
});
