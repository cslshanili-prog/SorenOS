import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatParser } from './chatParser';
import { DB } from './db';
import * as imageGeneration from './imageGeneration';
import { libraryPhotoCode } from './libraryPrompt';
import type { CharacterProfile, GalleryImage, UserProfile } from '../types';

// 角色現拍照著資料庫的照片、畫面裡有你（2026-12-31，utils/sendPhoto.ts＋utils/charPhotoPaint.ts）

const noop = () => {};
const CFG = { charImageGenEnabled: true, charImageSendEnabled: true, baseUrl: 'https://fake-image-api.test/v1', model: 'fake-image-model' };

afterEach(() => { vi.restoreAllMocks(); });

const seed = async (tag: string) => {
    const charId = `c-paint-${tag}-${Date.now()}`;
    await DB.saveCharacter({
        id: charId, name: 'Julian', avatar: '', description: '', systemPrompt: '',
        imageGenCharConfig: { characterPrompt: '黑髮、灰眼' },
    } as unknown as CharacterProfile);
    const photo: GalleryImage = {
        id: `g-${tag}-${Date.now()}`, charId, url: 'data:image/png;base64,AAAA', timestamp: Date.now(),
        description: '我們在遊樂園的合照',
    } as GalleryImage;
    await DB.saveGalleryImage(photo);
    return { charId, photo };
};

const sendPhoto = (content: string, charId: string) => ChatParser.parseAndExecuteActions(
    content, charId, 'Julian', noop, undefined, undefined, undefined, undefined, undefined, CFG,
);

describe('現拍照著資料庫的照片', () => {
    it('照著編號：那張照片當第一張參考圖送出去，提示詞說框裡是它，卡片記下 id', async () => {
        const { charId, photo } = await seed('ref');
        const gen = vi.spyOn(imageGeneration, 'generateImage').mockResolvedValue({ dataUrl: 'data:image/png;base64,BBBB', referenceUsed: true, referenceCount: 1 });

        const out = await sendPhoto(`裱好掛上去了，你看\n[[ACTION:SEND_PHOTO|客廳牆上掛著裱好框的合照，午後陽光|照著:${libraryPhotoCode(photo.id)}]]`, charId);

        expect(out).toBe('裱好掛上去了，你看');
        expect(gen).toHaveBeenCalledTimes(1);
        const [, prompt, refs, opts] = gen.mock.calls[0];
        expect(prompt).toContain('客廳牆上掛著裱好框的合照');
        expect(prompt).toContain('（拍的是：我們在遊樂園的合照）');
        expect(refs).toBeInstanceOf(Blob);
        expect(opts?.referenceNote?.(1)).toContain('第 1 張是一張現成的照片');

        const msgs = await DB.getRecentMessagesByCharId(charId, 50);
        const img = msgs.find(m => m.type === 'image' && m.metadata?.aiGenerated);
        expect(img?.metadata?.photoRefs).toEqual({ libraryImageIds: [photo.id] });
        expect(img?.metadata?.imageGen?.photos).toBe(1);
        // 原圖不會被當成現成的再傳一次
        expect(msgs.filter(m => m.type === 'image')).toHaveLength(1);
    });

    it('編號對不上：照樣現拍，只是不帶那張', async () => {
        const { charId } = await seed('miss');
        const gen = vi.spyOn(imageGeneration, 'generateImage').mockResolvedValue({ dataUrl: 'data:image/png;base64,BBBB' });

        await sendPhoto('[[ACTION:SEND_PHOTO|牆上的合照|照著:zzzz]]', charId);

        expect(gen).toHaveBeenCalledTimes(1);
        const [, prompt, refs, opts] = gen.mock.calls[0];
        // 沒有照著、沒有你：跟以前一字不差
        expect(prompt).toBe('牆上的合照\n人物特徵：黑髮、灰眼');
        expect(refs).toBeUndefined();
        expect(opts?.referenceNote).toBeUndefined();
        const msgs = await DB.getRecentMessagesByCharId(charId, 50);
        expect(msgs.find(m => m.type === 'image')?.metadata?.photoRefs).toBeUndefined();
    });

    it('有你：提示詞寫清楚你是誰，你有參考圖時臉排在後面', async () => {
        const { charId } = await seed('you');
        const base = await DB.getUserProfile();
        await DB.saveUserProfile({ ...base, name: '小星', gender: '女', imageGenConfig: { characterPrompt: '短髮', referenceEnabled: true, referenceImage: 'blobref:fake' } } as UserProfile);
        const realResolve = imageGeneration.resolveCharacterReferenceImage;
        vi.spyOn(imageGeneration, 'resolveCharacterReferenceImage').mockImplementation(async (who, options) => (
            who.imageGenCharConfig?.referenceImage === 'blobref:fake' ? new Blob(['face']) : realResolve(who, options)
        ));
        const gen = vi.spyOn(imageGeneration, 'generateImage').mockResolvedValue({ dataUrl: 'data:image/png;base64,BBBB', referenceUsed: true, referenceCount: 1 });

        await sendPhoto('[[ACTION:SEND_PHOTO|我們在海邊的合照|有你]]', charId);

        const [, prompt, refs, opts] = gen.mock.calls[0];
        expect(prompt).toContain('「你」是小星');
        expect(prompt).toContain('小星的特徵：女性；短髮');
        expect(refs).toBeInstanceOf(Blob);
        expect(opts?.hasPerson).toBe(true);
        expect(opts?.referenceNote?.(1)).toContain('第 1 張是小星的長相');
        if (base) await DB.saveUserProfile(base);
    });

    it('重試照同一份參考', async () => {
        const { charId, photo } = await seed('retry');
        const gen = vi.spyOn(imageGeneration, 'generateImage').mockRejectedValueOnce(new Error('page frozen'));

        await sendPhoto(`[[ACTION:SEND_PHOTO|冰箱上貼著那張照片|照著:${libraryPhotoCode(photo.id)}]]`, charId);
        const pending = (await DB.getRecentMessagesByCharId(charId, 50)).find(m => m.type === 'photo_pending');
        expect(pending?.metadata?.photoRefs).toEqual({ libraryImageIds: [photo.id] });

        gen.mockResolvedValueOnce({ dataUrl: 'data:image/png;base64,CCCC', referenceUsed: true, referenceCount: 1 });
        const { fulfillPendingPhoto } = await import('./pendingPhoto');
        expect(await fulfillPendingPhoto(pending!.id, CFG)).toBe(true);
        expect(gen.mock.calls[1][1]).toContain('（拍的是：我們在遊樂園的合照）');
        expect(gen.mock.calls[1][2]).toBeInstanceOf(Blob);
    });
});
