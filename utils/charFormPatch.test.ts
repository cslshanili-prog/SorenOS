import { describe, expect, it } from 'vitest';
import { changedCharFields, charFormSavable } from './charFormPatch';

const base = () => ({
    id: 'c1', name: '角色名', avatar: 'a.png', description: '', systemPrompt: '舊的人設',
    memories: [{ id: 'm1' }], activeBuffs: [{ id: 'b1' }], lines: { p2: {} }, benchedAt: 5,
}) as any;

describe('角色表單寫回', () => {
    it('整張寫回時拿掉別處在寫的欄位', () => {
        const saved = charFormSavable(base());
        expect(Object.keys(saved)).not.toContain('lines');
        expect(Object.keys(saved)).not.toContain('benchedAt');
        expect(saved.name).toBe('角色名');
        expect(saved.systemPrompt).toBe('舊的人設');
    });

    it('只寫改過的：改了人設，情緒和記憶不在裡面（聊天那頭剛寫的不會被舊的蓋掉）', () => {
        const before = base();
        const after = { ...before, systemPrompt: '新的人設' };
        expect(changedCharFields(before, after)).toEqual({ systemPrompt: '新的人設' });
    });

    it('沒動就是空的；剛載入（沒有上一份）也是空的', () => {
        const before = base();
        expect(changedCharFields(before, { ...before })).toEqual({});
        expect(changedCharFields(null, before)).toEqual({});
    });

    it('欄位被拿掉會以 undefined 帶出來', () => {
        const before = { ...base(), roleTitle: '攝影師' };
        const { roleTitle: _gone, ...after } = before;
        const patch = changedCharFields(before, after as any);
        expect('roleTitle' in patch).toBe(true);
        expect(patch.roleTitle).toBeUndefined();
    });

    it('別處在寫的欄位就算表單手上那份不一樣也不寫', () => {
        const before = base();
        const after = { ...before, lines: {}, benchedAt: undefined, name: '新名字' };
        expect(changedCharFields(before, after)).toEqual({ name: '新名字' });
    });

    it('換了一張卡不拿兩張卡互比', () => {
        expect(changedCharFields(base(), { ...base(), id: 'c2', name: '另一位' })).toEqual({});
    });
});
