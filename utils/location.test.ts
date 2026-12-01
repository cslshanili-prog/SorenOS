import { afterEach, describe, expect, it } from 'vitest';
import { setTripRegistry, setWorldRegistry } from './charNameRegistry';
import { firePackWeatherPlaces, placeOf, resolveCharPlaceWithSource, resolveUserPlace, resolveWeatherPlaces, samePlace } from './location';
import { parseFirePack, FIRE_PACK_VERSION } from './amsgFirePack';
import { weatherPlacesFrom } from './realtimeWorldCore';
import { newTrip } from './trips';
import { profileForPersonaKey, REAL_IDENTITY_PERSONA_ID } from './userPersona';
import type { UserProfile } from '../types';

afterEach(() => { setWorldRegistry([]); setTripRegistry([]); });

const wide = { from: '2000-01-01', to: '2099-12-31' };

describe('所在地：一個地方有城市和地名', () => {
    it('沒填城市不算一個地方；地名沒填就用城市；另外取了地名才算 named', () => {
        expect(placeOf('', '霧都')).toBeNull();
        expect(placeOf('  ')).toBeNull();
        expect(placeOf(' 東京 ')).toEqual({ city: '東京', name: '東京', named: false });
        expect(placeOf('London', '霧都')).toEqual({ city: 'London', name: '霧都', named: true });
        expect(placeOf('東京', '東京')!.named).toBe(false);
    });

    it('同一個地方照給角色看的地名比（不分大小寫）', () => {
        expect(samePlace(placeOf('Tokyo'), placeOf('tokyo'))).toBe(true);
        expect(samePlace(placeOf('London', '霧都'), placeOf('London'))).toBe(false);
        expect(samePlace(placeOf('Tokyo'), null)).toBe(false);
    });
});

describe('你這邊：身份卡的城市 ＞ 設置裡的城市', () => {
    it('卡上有就用卡的，沒有才用設置的；都沒有回 null', () => {
        expect(resolveUserPlace({ locationCity: '台北' }, 'Beijing')!.city).toBe('台北');
        expect(resolveUserPlace({}, 'Beijing')!.city).toBe('Beijing');
        expect(resolveUserPlace(null, '')).toBeNull();
    });

    it('身份卡的城市跟著卡走，不借真實身份的；旅行中換成目的地', () => {
        const base = { name: '我', avatar: '', bio: '', locationCity: '台北', personas: [
            { id: 'p1', name: '卡一', avatar: '', bio: '', locationCity: '高雄', locationName: '港都', createdAt: 0, updatedAt: 0 },
            { id: 'p2', name: '卡二', avatar: '', bio: '', createdAt: 0, updatedAt: 0 },
        ] } as unknown as UserProfile;
        expect(resolveUserPlace(profileForPersonaKey(base, REAL_IDENTITY_PERSONA_ID), 'Beijing')!.city).toBe('台北');
        expect(resolveUserPlace(profileForPersonaKey(base, 'p1'), 'Beijing')).toEqual({ city: '高雄', name: '港都', named: true });
        // 卡二沒填：不借真實身份的台北，退回設置的城市
        expect(resolveUserPlace(profileForPersonaKey(base, 'p2'), 'Beijing')!.city).toBe('Beijing');
        // 卡一出差去倫敦（旅行沒選時區也換城市，地名不留）
        setTripRegistry([newTrip({ owner: { kind: 'persona', id: 'p1' }, destination: '倫敦', kind: 'business', ...wide })]);
        expect(resolveUserPlace(profileForPersonaKey(base, 'p1'), 'Beijing')).toEqual({ city: '倫敦', name: '倫敦', named: false });
    });
});

describe('角色那邊：旅行 ＞ 自己的 ＞ 世界的 ＞ 跟你同一個地方', () => {
    const char = { id: 'c1', groupId: 'w1' };
    it('一層一層退', () => {
        expect(resolveCharPlaceWithSource(char)).toEqual({ place: null, source: 'same' });
        setWorldRegistry([{ id: 'w1', locationCity: 'London', locationName: '霧都' }]);
        expect(resolveCharPlaceWithSource(char)).toEqual({ place: { city: 'London', name: '霧都', named: true }, source: 'world' });
        // 同一個世界的人可能四散各地：這個角色自己在東京
        expect(resolveCharPlaceWithSource({ ...char, locationCity: '東京' })).toEqual({ place: { city: '東京', name: '東京', named: false }, source: 'own' });
        setTripRegistry([newTrip({ owner: { kind: 'char', id: 'c1' }, destination: '杭州', kind: 'travel', ...wide })]);
        expect(resolveCharPlaceWithSource({ ...char, locationCity: '東京' })).toEqual({ place: { city: '杭州', name: '杭州', named: false }, source: 'trip' });
    });
});

describe('這一輪天氣查哪裡', () => {
    it('角色沒另外設：跟你同一個地方，不分兩段', () => {
        expect(resolveWeatherPlaces({ id: 'c1' }, {}, 'Taipei')).toEqual({ user: { city: 'Taipei', name: 'Taipei', named: false }, char: null, split: false });
    });

    it('角色在別的地方：分兩段', () => {
        const places = resolveWeatherPlaces({ id: 'c1', locationCity: 'Tokyo' }, {}, 'Taipei');
        expect(places.split).toBe(true);
        expect(places.char!.city).toBe('Tokyo');
        expect(places.user!.city).toBe('Taipei');
    });

    it('兩邊填的是同一個地方：當作同城，只查一次', () => {
        expect(resolveWeatherPlaces({ id: 'c1', locationCity: 'taipei' }, { locationCity: 'Taipei' }, 'Beijing')).toMatchObject({ char: null, split: false });
    });

    it('你這邊沒有城市、角色有：只有角色那一邊', () => {
        expect(resolveWeatherPlaces({ id: 'c1', locationCity: 'Tokyo' }, {}, '')).toMatchObject({ user: null, split: true });
    });
});

describe('上雲（fire_pack 的 weatherPlaces）', () => {
    it('兩邊都沒填：不帶，資料包跟以前一樣', () => {
        expect(firePackWeatherPlaces({ id: 'c1' }, {})).toBeUndefined();
    });

    it('帶的是各自原樣的那一份，不含設置裡的城市；worker 照同一個順序算出來的跟瀏覽器一樣', () => {
        setWorldRegistry([{ id: 'w1', locationCity: 'London', locationName: '霧都' }]);
        const char = { id: 'c1', groupId: 'w1' };
        const pack = firePackWeatherPlaces(char, {})!;
        expect(pack).toEqual({ char: { city: 'London', name: '霧都', named: true }, user: null });
        expect(weatherPlacesFrom(pack.char, pack.user, 'Taipei')).toEqual(resolveWeatherPlaces(char, {}, 'Taipei'));
        // 設置的城市之後改了，不用重打包：worker 拿新的城市去算
        expect(weatherPlacesFrom(pack.char, pack.user, 'Osaka').user!.city).toBe('Osaka');
        const withCard = firePackWeatherPlaces({ id: 'c2' }, { locationCity: 'Tokyo' })!;
        expect(withCard).toEqual({ char: null, user: { city: 'Tokyo', name: 'Tokyo', named: false } });
    });

    it('資料包驗形狀：可以不帶；帶了壞的整包打回', () => {
        const base = { v: FIRE_PACK_VERSION, template: 't', lastUserMessageAt: null, tzId: 'Asia/Tokyo', userTzId: 'Asia/Taipei', targetName: '我', builtAt: 1, pendingTasks: [], scene: null, selfScheduleEnabled: true };
        expect(parseFirePack(JSON.stringify(base))).not.toBeNull();
        const ok = { ...base, weatherPlaces: { char: { city: 'London', name: '霧都', named: true }, user: null } };
        expect(parseFirePack(JSON.stringify(ok))!.weatherPlaces).toEqual(ok.weatherPlaces);
        expect(parseFirePack(JSON.stringify({ ...base, weatherPlaces: { char: { city: '', name: '霧都', named: true }, user: null } }))).toBeNull();
        expect(parseFirePack(JSON.stringify({ ...base, weatherPlaces: { char: 'London', user: null } }))).toBeNull();
        expect(parseFirePack(JSON.stringify({ ...base, weatherPlaces: { char: null } }))).toBeNull();
    });
});

