/**
 * 年度報告的合影（plans/year-review.md「跟上游不一樣的」第 2 條）。
 * Soren 沒有桌寵，合影用 QQ捏人工坊捏好的 Q 版手辦：角色那邊是小小窩、彼方、520 那三處的形象，
 * 你這邊是彼方裡捏的、和各個角色過 520 時捏的。都是靜態圖，只站在頁面頂端，不趴在數字上。
 * 選了誰、穿哪一套只在這次報告裡用，不改原本的形象，也不存進歷史。
 */
import type { CharacterProfile, UserProfile } from '../../types';

export type PhotoSlot = 'user' | 'char';

export interface PhotoLook {
    /** 選項底下寫的字：小小窩／彼方／520… */
    label: string;
    /** 圖：blobref 令牌或 dataURL */
    src: string;
}

export interface PhotoFigure {
    /** 'user' 或 'char-<角色 id>'；換了陪你看的人就認得出這張是別人的 */
    id: string;
    name: string;
    look: PhotoLook;
}

export type YearPhoto = Partial<Record<PhotoSlot, PhotoFigure>>;

/** 特別時光 520 那份記錄的鍵（components/Like520Event.tsx 的 LIKE520_RECORD_KEY）；utils 不引畫面檔，這裡寫一份 */
export const LIKE520_RECORD_KEY = 'like520_2026';

/** 你這邊最多列幾套，免得角色多的人選項排滿一整頁 */
const USER_LOOK_LIMIT = 8;

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export function photoMembers(photo: YearPhoto): { slot: PhotoSlot; figure: PhotoFigure }[] {
    return (['user', 'char'] as const).flatMap(slot => {
        const figure = photo[slot];
        return figure ? [{ slot, figure }] : [];
    });
}

export const charFigureId = (charId: string) => `char-${charId}`;

function like520Chibi(char: Pick<CharacterProfile, 'specialMomentRecords'>, side: 'charChibi' | 'userChibi'): string {
    const data = char.specialMomentRecords?.[LIKE520_RECORD_KEY]?.customData as Record<string, { dataUrl?: unknown } | undefined> | undefined;
    return text(data?.[side]?.dataUrl);
}

function dedupe(looks: PhotoLook[]): PhotoLook[] {
    const seen = new Set<string>();
    return looks.filter(look => {
        if (!look.src || seen.has(look.src)) return false;
        seen.add(look.src);
        return true;
    });
}

/**
 * 角色在三處的 Q 版形象，同一張圖只列一次。每處先看那個 App 自己存的，沒有再看工坊留的兜底圖
 * （docs/chibi-studio.md：小小窩是 sprites.chibi、彼方是 vrState.chibi.img、520 是那份記錄裡的手辦）。
 */
export function charLooks(char: Pick<CharacterProfile, 'sprites' | 'vrState' | 'chibiStudio' | 'specialMomentRecords'>): PhotoLook[] {
    const studio = char.chibiStudio;
    return dedupe([
        { label: '小小窩', src: text(char.sprites?.chibi) || text(studio?.room?.img) },
        { label: '彼方', src: text(char.vrState?.chibi?.img) || text(studio?.vr?.img) },
        { label: '520', src: like520Chibi(char, 'charChibi') || text(studio?.like520?.img) },
    ]);
}

export function charFigures(char: CharacterProfile): PhotoFigure[] {
    return charLooks(char).map(look => ({ id: charFigureId(char.id), name: char.name, look }));
}

/**
 * 你這邊的形象：這位角色 520 時捏的你排最前面，再來是彼方裡的你，再來是和別的角色過 520 時捏的你。
 * 小號不另列（它的 520 記錄算本人那份已經有了）。
 */
export function userLooks(
    user: Pick<UserProfile, 'vrState'>,
    characters: Pick<CharacterProfile, 'id' | 'name' | 'altOf' | 'specialMomentRecords'>[],
    charId?: string | null,
): PhotoLook[] {
    const partner = charId ? characters.find(c => c.id === charId) : undefined;
    const looks: PhotoLook[] = [];
    if (partner) looks.push({ label: `520・${partner.name}`, src: like520Chibi(partner, 'userChibi') });
    looks.push({ label: '彼方', src: text(user.vrState?.chibi?.img) });
    for (const c of characters) {
        if (c.id === charId || c.altOf) continue;
        looks.push({ label: `520・${c.name}`, src: like520Chibi(c, 'userChibi') });
    }
    return dedupe(looks).slice(0, USER_LOOK_LIMIT);
}

export function userFigures(
    user: Pick<UserProfile, 'name' | 'vrState'>,
    characters: Pick<CharacterProfile, 'id' | 'name' | 'altOf' | 'specialMomentRecords'>[],
    charId?: string | null,
): PhotoFigure[] {
    return userLooks(user, characters, charId).map(look => ({ id: 'user', name: user.name || '你', look }));
}

/** 第一次進選形象頁時先替兩邊各穿上第一套；之後選過「不出鏡」就照選的。 */
export function defaultYearPhoto(char: PhotoFigure[], user: PhotoFigure[]): YearPhoto {
    const photo: YearPhoto = {};
    if (user[0]) photo.user = user[0];
    if (char[0]) photo.char = char[0];
    return photo;
}

/** 換了陪你看的人，上一位的形象不能帶過來；你這邊的照留 */
export function photoFor(photo: YearPhoto, charId: string): YearPhoto {
    if (!photo.char || photo.char.id === charFigureId(charId)) return photo;
    const { char: _other, ...rest } = photo;
    return rest;
}
