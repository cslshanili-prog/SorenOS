import { describe, expect, it } from 'vitest';
import { resolveCharacterAmsgApi } from './characterApi';

const main = { baseUrl: 'https://main', apiKey: 'km', model: 'big' };
const amsg = { baseUrl: 'https://amsg', apiKey: 'ka', model: 'light' };
const own = { baseUrl: 'https://own', apiKey: 'ko', model: 'own' };
const chatApi = { baseUrl: 'https://chat', apiKey: 'kc', model: 'chat' };

describe('resolveCharacterAmsgApi · 角色之間說話用哪組（跟主動消息同一個順序）', () => {
    it('角色自己開的主動消息單獨 API 最優先', () => {
        expect(resolveCharacterAmsgApi({ activeMsg2Config: { useSecondaryApi: true, secondaryApi: own } as any, chatApi } as any, { ...main, amsgApi: amsg })).toEqual(own);
    });
    it('沒開（或沒填齊）就看系統設置的主動消息單獨 API', () => {
        expect(resolveCharacterAmsgApi({ activeMsg2Config: { useSecondaryApi: false, secondaryApi: own } as any, chatApi } as any, { ...main, amsgApi: amsg })).toEqual(amsg);
        expect(resolveCharacterAmsgApi({ activeMsg2Config: { useSecondaryApi: true, secondaryApi: { ...own, model: '' } } as any } as any, { ...main, amsgApi: amsg })).toEqual(amsg);
    });
    it('都沒設：角色的對話模型，再來主 API', () => {
        expect(resolveCharacterAmsgApi({ chatApi } as any, main)).toEqual(chatApi);
        expect(resolveCharacterAmsgApi({} as any, main)).toEqual(main);
    });
});
