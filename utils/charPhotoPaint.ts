/**
 * 角色現拍一張照片（2026-12-31）：私聊 SEND_PHOTO 的佔位卡補生成、重試、氣泡上的「重新生成」都走這裡，
 * 參考圖照同一份 metadata.photoRefs（utils/sendPhoto.ts）。
 *
 * 參考圖的順序：資料庫裡照著的照片（整張、不裁）→ 角色的臉（照原本「非自拍不帶」那條規矩）→
 * 你的臉（`|有你` 才帶，照這條線那張身份卡的參考圖；沒設參考圖就不鎖）。
 * 沒有照著也沒有你的時候，提示詞、參考圖、鎖臉說明跟以前一字不差。
 */
import type { CharacterProfile, GalleryImage, ImageGenApiConfig, UserProfile } from '../types';
import { DB } from './db';
import { dataUrlToBlob, getBlobForRef, isBlobRef } from './blobRef';
import {
    buildCharacterImagePrompt,
    fitReferenceImage,
    generateImage,
    imageGenRecord,
    looksLikeSelfieDescription,
    resolveCharacterReferenceImage,
    type GeneratedImage,
    type ImageGenRecord,
} from './imageGeneration';
import { faceLockOf, strongestFaceLock } from './faceLock';
import { personaKeyForChar, profileForPersonaKey } from './userPersona';
import { buildSendPhotoPrompt, photoReferenceNote, SEND_PHOTO_MAX_REFS, type PhotoRefRole, type PhotoRefs } from './sendPhoto';

/** 照著的照片送出去前的最長邊 */
export const SEND_PHOTO_REF_MAX_SIDE = 1024;

const loadGalleryBlob = async (url: string): Promise<Blob | null> => {
    if (!url) return null;
    if (isBlobRef(url)) return getBlobForRef(url);
    if (url.startsWith('data:')) return dataUrlToBlob(url);
    const response = await fetch(url);
    return response.ok ? response.blob() : null;
};

/** 這條線上的你（身份卡）：訊息上的 personaKey ＞ 角色的主線那張 ＞ 照角色現在認識的那張 */
export const linePersonaProfile = (profileBase: UserProfile, char: CharacterProfile, personaKey?: string): UserProfile =>
    profileForPersonaKey(profileBase, personaKey || char.primaryPersonaKey || personaKeyForChar(profileBase, char));

export interface PaintCharPhotoInput {
    config: ImageGenApiConfig;
    /** 找不到角色（舊資料、測試）時只照描述畫，不帶任何參考圖 */
    char: CharacterProfile | null | undefined;
    description: string;
    refs?: PhotoRefs;
    /** 這張照片在哪條線（佔位卡／圖片訊息上的 personaKey；主線不帶） */
    personaKey?: string;
    /** 重新生成時勾「這次一定帶參考圖」：角色的臉不看非自拍那條 */
    forceReference?: boolean;
    styleId?: string | null;
    apiId?: string;
}

export interface PaintCharPhotoResult {
    result: GeneratedImage;
    /** 送去生圖的提示詞（重新生成那頁要顯示） */
    prompt: string;
    record: ImageGenRecord;
}

export async function paintCharPhoto(input: PaintCharPhotoInput): Promise<PaintCharPhotoResult> {
    const { char, description } = input;
    const refs = input.refs || {};

    if (!char) {
        const result = await generateImage(input.config, description, undefined, {
            feature: 'chatPhoto', char: null, hasPerson: looksLikeSelfieDescription(description),
            ...(input.styleId !== undefined ? { styleId: input.styleId } : {}),
            ...(input.apiId ? { apiId: input.apiId } : {}),
        });
        return { result, prompt: description, record: imageGenRecord(undefined, false, result) };
    }

    // 照著的照片：解析時已換成 id；刪掉了或讀不出來的就少一張（不擋生成）
    const photos: Array<{ blob: Blob; image: GalleryImage }> = [];
    for (const id of (refs.libraryImageIds || []).slice(0, SEND_PHOTO_MAX_REFS)) {
        try {
            const image = await DB.getGalleryImageById(id);
            const source = image ? await loadGalleryBlob(image.url) : null;
            if (image && source) photos.push({ image, blob: await fitReferenceImage(source, SEND_PHOTO_REF_MAX_SIDE) });
        } catch (error) {
            console.warn('[CharPhoto] 照著的照片讀不出來，少帶這張:', id, error);
        }
    }

    const profileBase = refs.withUser ? await DB.getUserProfile() : null;
    const user = profileBase
        ? linePersonaProfile(profileBase, char, input.personaKey)
        : null;

    const charRef = await resolveCharacterReferenceImage(char, { description, ...(input.forceReference ? { forceReference: true } : {}) });
    const userRef = user
        ? await resolveCharacterReferenceImage({ imageGenCharConfig: user.imageGenConfig }, { forceReference: true })
        : null;

    const plain = !photos.length && !user;
    const prompt = plain
        ? buildCharacterImagePrompt(char, description)
        : buildSendPhotoPrompt({
            description,
            charName: char.name,
            charAppearance: char.imageGenCharConfig?.characterPrompt,
            ...(user ? { user: { name: user.name || '你', appearance: user.imageGenConfig?.characterPrompt, gender: user.gender } } : {}),
            photos: photos.map(p => p.image.description || ''),
        });

    const blobs: Blob[] = [];
    const roles: PhotoRefRole[] = [];
    for (const p of photos) { blobs.push(p.blob); roles.push({ kind: 'photo' }); }
    if (charRef) { blobs.push(charRef); roles.push({ kind: 'face', who: char.name }); }
    if (userRef && user) { blobs.push(userRef); roles.push({ kind: 'face', who: user.name || '你' }); }

    const faceLock = userRef && user
        ? strongestFaceLock([charRef ? faceLockOf(char.imageGenCharConfig) : undefined, faceLockOf(user.imageGenConfig)])
        : undefined;
    const needsNote = photos.length > 0 || !!userRef;

    const result = await generateImage(input.config, prompt, blobs.length > 1 ? blobs : blobs[0], {
        feature: 'chatPhoto',
        char,
        hasPerson: !!user || looksLikeSelfieDescription(description),
        ...(faceLock ? { faceLock } : {}),
        ...(needsNote ? { referenceNote: photoReferenceNote(roles, faceLock || faceLockOf(char.imageGenCharConfig)) } : {}),
        ...(input.styleId !== undefined ? { styleId: input.styleId } : {}),
        ...(input.apiId ? { apiId: input.apiId } : {}),
    });

    // 鎖臉那行只講臉：照片佔前面幾張，退成只送一張時臉沒送出去就不算鎖上
    const sent = result.referenceUsed ? (result.referenceCount ?? blobs.length) : 0;
    const hadFace = !!charRef || !!userRef;
    const faceSent = sent > photos.length;
    const record = imageGenRecord(char.imageGenCharConfig, hadFace, hadFace && !faceSent && result.referenceUsed
        ? { referenceUsed: false, referenceError: result.referenceError || '參考圖只收了第一張（照著的照片），臉沒送出去' }
        : result);
    const photosSent = Math.min(photos.length, sent);
    return { result, prompt, record: photosSent ? { ...record, photos: photosSent } : record };
}
