/**
 * 所在地（plans/location-weather.md）：你在哪、角色在哪，天氣照各自那邊查。
 *
 * 一個地方有兩個名字：
 * - `city`：查天氣用的真實城市（Open-Meteo／OpenWeatherMap 認得的）
 * - `name`：給角色看的地名。沒填就用城市；架空世界填「霧都」、城市填倫敦，角色只看得到「霧都」
 *
 * 順序：
 * - 你這邊：身份卡旅行中的目的地 ＞ 這張身份卡的城市 ＞ 設置 → 實時感知的城市。
 *   前兩項 `utils/userPersona.ts` 套用身份卡時已經換好，這裡只管最後一層退路。
 * - 角色那邊：角色旅行中的目的地 ＞ 角色自己的 ＞ 所在世界的 ＞ 沒填＝跟你在同一個地方（回 null）。
 *
 * 設置裡那個城市本來的意思就是「你所在的城市」，所以它是你這邊的退路，不是角色那邊的。
 */
import type { CharacterProfile } from '../types';
import { getActiveTrip, getWorld } from './charNameRegistry';
import { getLocalDateKey } from './localDate';
import { nowInTimeZone, resolveCharBaseTimeZone } from './timezone';

export interface Place {
    /** 查天氣用的真實城市 */
    city: string;
    /** 給角色看的地名（沒另外取就等於 city） */
    name: string;
    /** 這個地名是另外取的（要蓋掉天氣來源回的城市名，不透露對到哪個真實城市） */
    named: boolean;
}

type LocationFields = { locationCity?: string; locationName?: string };

/** 城市＋地名 → 一個地方；沒有城市就不算（查不了天氣）。 */
export const placeOf = (city?: string | null, name?: string | null): Place | null => {
    const c = (city || '').trim();
    if (!c) return null;
    const n = (name || '').trim();
    return { city: c, name: n || c, named: !!n && n !== c };
};

/** 你這邊：已套用身份卡（含旅行）的檔案上的城市 ＞ 設置裡的城市。都沒有回 null。 */
export const resolveUserPlace = (user: LocationFields | null | undefined, globalCity?: string): Place | null =>
    placeOf(user?.locationCity, user?.locationName) || placeOf(globalCity);

/** 角色那邊是哪一層定的（角色頁那行說明用） */
export type CharPlaceSource = 'trip' | 'own' | 'world' | 'same';

export const resolveCharPlaceWithSource = (
    char: (LocationFields & Pick<CharacterProfile, 'customTimezoneEnabled' | 'customTimezone'> & { id?: string; groupId?: string }) | null | undefined,
    at: Date = new Date(),
): { place: Place | null; source: CharPlaceSource } => {
    if (char?.id) {
        const trip = getActiveTrip({ kind: 'char', id: char.id }, getLocalDateKey(nowInTimeZone(resolveCharBaseTimeZone(char), at)));
        const there = placeOf(trip?.destination);
        if (there) return { place: there, source: 'trip' };
    }
    const own = placeOf(char?.locationCity, char?.locationName);
    if (own) return { place: own, source: 'own' };
    const world = getWorld(char?.groupId);
    const shared = placeOf(world?.locationCity, world?.locationName);
    if (shared) return { place: shared, source: 'world' };
    return { place: null, source: 'same' };
};

/** 角色那邊；null＝沒另外設，跟你在同一個地方。 */
export const resolveCharPlace = (char: Parameters<typeof resolveCharPlaceWithSource>[0], at?: Date): Place | null =>
    resolveCharPlaceWithSource(char, at).place;

/** 是不是同一個地方：給角色看的地名一樣就算（不分大小寫）。 */
export const samePlace = (a: Place | null, b: Place | null): boolean =>
    !!a && !!b && a.name.toLowerCase() === b.name.toLowerCase();

export interface WeatherPlaces {
    /** 你這邊（提示詞裡是「對方那邊」）；null＝你這邊沒有城市可查 */
    user: Place | null;
    /** 角色那邊（提示詞裡是「你那邊」）；null＝跟你在同一個地方 */
    char: Place | null;
    /** 兩邊不在同一個地方，天氣要分兩段寫 */
    split: boolean;
}

/** 這一輪天氣要查哪裡、要不要分兩段。 */
export const resolveWeatherPlaces = (
    char: Parameters<typeof resolveCharPlaceWithSource>[0],
    user: LocationFields | null | undefined,
    globalCity?: string,
    at?: Date,
): WeatherPlaces => {
    const userPlace = resolveUserPlace(user, globalCity);
    const charPlace = resolveCharPlace(char, at);
    const split = !!charPlace && !samePlace(charPlace, userPlace);
    return { user: userPlace, char: split ? charPlace : null, split };
};
