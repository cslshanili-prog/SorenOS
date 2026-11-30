import { describe, it, expect } from 'vitest';
import { switchPrimaryPersona } from './chatLine';
import { castRelationLines } from './castRelations';

describe('換主線那張卡', () => {
    it('換成新的卡：主線改認它，舊的那張不再認識，其他線照舊', () => {
        expect(switchPrimaryPersona({ primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__', 'pB'] }, 'pA'))
            .toEqual({ primaryPersonaKey: 'pA', knownPersonaKeys: ['pA', 'pB'] });
    });

    it('還沒補欄位的舊角色也能換', () => {
        expect(switchPrimaryPersona({ primaryPersonaKey: '__real__' }, 'pA'))
            .toEqual({ primaryPersonaKey: 'pA', knownPersonaKeys: ['pA'] });
    });

    it('同一張、或已經是另一條線的卡：不換', () => {
        expect(switchPrimaryPersona({ primaryPersonaKey: 'pA', knownPersonaKeys: ['pA', 'pB'] }, 'pA')).toBeNull();
        expect(switchPrimaryPersona({ primaryPersonaKey: 'pA', knownPersonaKeys: ['pA', 'pB'] }, 'pB')).toBeNull();
        expect(switchPrimaryPersona({ primaryPersonaKey: 'pA' }, '')).toBeNull();
    });
});

describe('你身邊的人：身份卡也能當對象，每條線都知道全家', () => {
    const nameOf = (id: string) => (id === 'c2' ? '小遙' : null);
    const cards: Record<string, string> = { pA: '小雨', pB: '阿晴' };
    const persona = (currentKey: string, knownKeys = ['pA', 'pB']) => ({ primaryKey: 'pA', currentKey, knownKeys, nameOf: (k: string) => cards[k] || '？' });

    it('只記了主線那張（舊資料的 user）：主線上跟以前一樣，別條線上寫出名字', () => {
        const char = { id: 'c1', relationships: [{ targetId: 'user', description: '妹妹' }, { targetId: 'c2', description: '同事' }] } as any;
        expect(castRelationLines({ char, others: [], nameOf, userName: '小雨', persona: persona('pA') })).toEqual(['「小雨」是你的：妹妹', '「小遙」是你的：同事']);
        expect(castRelationLines({ char, others: [], nameOf, userName: '阿晴', persona: persona('pB') })).toEqual(['「小雨」是你的：妹妹', '「小遙」是你的：同事']);
    });

    it('兩張都記了：兩條線都列兩個妹妹，正在說話的那張標出來', () => {
        const char = { id: 'c1', relationships: [{ targetId: 'persona:pA', description: '妹妹' }, { targetId: 'persona:pB', description: '小妹妹' }] } as any;
        expect(castRelationLines({ char, others: [], nameOf, userName: '小雨', persona: persona('pA') }))
            .toEqual(['「小雨」是你的：妹妹（就是現在跟你說話的這位）', '「阿晴」是你的：小妹妹']);
        expect(castRelationLines({ char, others: [], nameOf, userName: '阿晴', persona: persona('pB') }))
            .toEqual(['「小雨」是你的：妹妹', '「阿晴」是你的：小妹妹（就是現在跟你說話的這位）']);
    });

    it('它不認識的卡不列', () => {
        const char = { id: 'c1', relationships: [{ targetId: 'persona:pA', description: '妹妹' }, { targetId: 'persona:pB', description: '小妹妹' }] } as any;
        expect(castRelationLines({ char, others: [], nameOf, userName: '小雨', persona: persona('pA', ['pA']) })).toEqual(['「小雨」是你的：妹妹']);
    });
});
