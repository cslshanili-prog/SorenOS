import { describe, expect, it } from 'vitest';
import { resolveCharacterAmsgApi } from './characterApi';

const main = { baseUrl: 'https://main', apiKey: 'km', model: 'big' };
const amsg = { baseUrl: 'https://amsg', apiKey: 'ka', model: 'light' };
const own = { baseUrl: 'https://own', apiKey: 'ko', model: 'own' };
const chatApi = { baseUrl: 'https://chat', apiKey: 'kc', model: 'chat' };

describe('resolveCharacterAmsgApi · 私下找人、角色私聊用哪組', () => {
    const withOwn = { activeMsg2Config: { useSecondaryApi: true, secondaryApi: own }, chatApi } as any;
    it('系統設置的主動消息單獨 API 最優先，蓋過角色的對話模型', () => {
        expect(resolveCharacterAmsgApi({ chatApi } as any, { ...main, amsgApi: amsg })).toEqual(amsg);
    });
    it('角色在主動消息 2.0 開的「使用單獨 API」不算：系統那格有沒有設都一樣', () => {
        expect(resolveCharacterAmsgApi(withOwn, { ...main, amsgApi: amsg })).toEqual(amsg);
        expect(resolveCharacterAmsgApi(withOwn, main)).toEqual(chatApi);
    });
    it('系統那格沒填齊當沒設', () => {
        expect(resolveCharacterAmsgApi({} as any, { ...main, amsgApi: { ...amsg, model: '' } })).toMatchObject(main);
    });
    it('都沒設：角色的對話模型，再來主 API', () => {
        expect(resolveCharacterAmsgApi({ chatApi } as any, main)).toEqual(chatApi);
        expect(resolveCharacterAmsgApi({} as any, main)).toEqual(main);
    });
});
