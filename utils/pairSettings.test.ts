import { describe, expect, it } from 'vitest';
import { pairSettingsFor, updatePairSettings } from './pairSettings';

describe('角色私聊這一對的設定', () => {
    it('沒設過是空的（照預設）；存在 id 排前面那位身上，兩個方向讀到同一份', () => {
        let store: Record<string, any> = { a1: { id: 'a1' }, b2: { id: 'b2' } };
        expect(pairSettingsFor(store.b2, store.a1)).toEqual({});
        const update = (id: string, fn: (prev: any) => any) => { store = { ...store, [id]: { ...store[id], ...fn(store[id]) } }; };
        updatePairSettings(store.b2, store.a1, { onlineActions: true }, update as any);
        expect(store.a1.pairLineSettings).toEqual({ b2: { onlineActions: true } });
        expect(store.b2.pairLineSettings).toBeUndefined();
        updatePairSettings(store.a1, store.b2, { sideDmOff: true }, update as any);
        expect(pairSettingsFor(store.a1, store.b2)).toEqual({ onlineActions: true, sideDmOff: true });
        expect(pairSettingsFor(store.b2, store.a1)).toEqual({ onlineActions: true, sideDmOff: true });
    });
});
