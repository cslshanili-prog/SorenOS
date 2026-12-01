import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    RealtimeContextManager,
    fetchOpenMeteoWeather,
    defaultRealtimeConfig,
    type RealtimeConfig,
} from './realtimeContext';

// 天氣雙源策略：有 OWM key 走 OWM，失敗 / 沒 key 回落免費的 Open-Meteo。
// Open-Meteo 路徑 = geocoding（中文城市名 → 座標）+ forecast（WMO code → 中文描述）。

function jsonResponse(body: any, ok = true, status = 200) {
    return {
        ok,
        status,
        // safeResponseJson 會讀 content-type 判斷響應體是不是 JSON，缺了會直接拋
        headers: new Headers({ 'content-type': 'application/json' }),
        text: async () => JSON.stringify(body),
    } as any;
}

const GEO_BEIJING = {
    results: [{ latitude: 39.9042, longitude: 116.4074, name: '北京市' }],
};

const METEO_CURRENT = {
    current: {
        temperature_2m: 21.3,
        apparent_temperature: 19.8,
        relative_humidity_2m: 55,
        weather_code: 61,
    },
};

const OWM_RESPONSE = {
    main: { temp: 20.6, feels_like: 19.2, humidity: 60 },
    weather: [{ description: '多雲', icon: '03d' }],
    name: 'Beijing',
};

function makeConfig(overrides: Partial<RealtimeConfig>): RealtimeConfig {
    return { ...defaultRealtimeConfig, weatherEnabled: true, ...overrides };
}

beforeEach(() => {
    RealtimeContextManager.clearCache();
    vi.restoreAllMocks();
});

describe('fetchOpenMeteoWeather', () => {
    it('中文城市名 → geocoding → forecast，WMO code 映射成中文描述', async () => {
        global.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse(GEO_BEIJING))
            .mockResolvedValueOnce(jsonResponse(METEO_CURRENT));

        const weather = await fetchOpenMeteoWeather('北京');

        expect(weather).toEqual({
            temp: 21, feelsLike: 20, humidity: 55,
            description: '小雨', icon: '10d', city: '北京市',
        });
        const geoUrl = vi.mocked(fetch).mock.calls[0][0] as string;
        expect(geoUrl).toContain('geocoding-api.open-meteo.com');
        expect(geoUrl).toContain(encodeURIComponent('北京'));
        const forecastUrl = vi.mocked(fetch).mock.calls[1][0] as string;
        expect(forecastUrl).toContain('latitude=39.9042');
    });

    it('同城市第二次調用命中 geocoding 緩存，只打 forecast', async () => {
        global.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse(GEO_BEIJING))
            .mockResolvedValue(jsonResponse(METEO_CURRENT));

        await fetchOpenMeteoWeather('緩存城');
        await fetchOpenMeteoWeather('緩存城');

        const geoCalls = vi.mocked(fetch).mock.calls
            .filter(c => (c[0] as string).includes('geocoding-api'));
        expect(geoCalls.length).toBe(1);
    });

    it('城市找不到時拋錯', async () => {
        global.fetch = vi.fn().mockResolvedValue(jsonResponse({ results: [] }));
        await expect(fetchOpenMeteoWeather('不存在的地方')).rejects.toThrow('找不到城市');
    });

    it('未知 WMO code 描述兜底為「未知」', async () => {
        global.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse(GEO_BEIJING))
            .mockResolvedValueOnce(jsonResponse({
                current: { ...METEO_CURRENT.current, weather_code: 42 },
            }));
        const weather = await fetchOpenMeteoWeather('未知碼城');
        expect(weather.description).toBe('未知');
    });
});

describe('RealtimeContextManager.fetchWeather 雙源策略', () => {
    it('沒填 key 時直接走 Open-Meteo', async () => {
        global.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse(GEO_BEIJING))
            .mockResolvedValueOnce(jsonResponse(METEO_CURRENT));

        const weather = await RealtimeContextManager.fetchWeather(
            makeConfig({ weatherApiKey: '', weatherCity: '北京' }));

        expect(weather?.description).toBe('小雨');
        const urls = vi.mocked(fetch).mock.calls.map(c => c[0] as string);
        expect(urls.some(u => u.includes('openweathermap'))).toBe(false);
    });

    it('填了 key 優先走 OWM', async () => {
        global.fetch = vi.fn().mockResolvedValueOnce(jsonResponse(OWM_RESPONSE));

        const weather = await RealtimeContextManager.fetchWeather(
            makeConfig({ weatherApiKey: 'k123', weatherCity: 'Beijing' }));

        expect(weather).toEqual({
            temp: 21, feelsLike: 19, humidity: 60,
            description: '多雲', icon: '03d', city: 'Beijing',
        });
        expect(vi.mocked(fetch).mock.calls[0][0]).toContain('openweathermap');
    });

    it('OWM 掛了自動回落 Open-Meteo（不再直接返回 null）', async () => {
        global.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse({}, false, 503)) // OWM 不穩定
            .mockResolvedValueOnce(jsonResponse(GEO_BEIJING))
            .mockResolvedValueOnce(jsonResponse(METEO_CURRENT));

        const weather = await RealtimeContextManager.fetchWeather(
            makeConfig({ weatherApiKey: 'k123', weatherCity: '北京' }));

        expect(weather?.description).toBe('小雨');
        expect(weather?.city).toBe('北京市');
    });

    it('weatherEnabled=false 或城市為空時返回 null 且不發請求', async () => {
        global.fetch = vi.fn();
        expect(await RealtimeContextManager.fetchWeather(
            makeConfig({ weatherEnabled: false }))).toBeNull();
        expect(await RealtimeContextManager.fetchWeather(
            makeConfig({ weatherCity: '' }))).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
    });

    it('兩個源都掛時返回 null 不拋錯', async () => {
        global.fetch = vi.fn().mockResolvedValue(jsonResponse({}, false, 500));
        const weather = await RealtimeContextManager.fetchWeather(
            makeConfig({ weatherApiKey: '', weatherCity: '北京' }));
        expect(weather).toBeNull();
    });
});

// 所在地（plans/location-weather.md）：你那邊、角色那邊各自的城市
describe('buildFullContext：天氣照兩邊的城市', () => {
    const tokyo = { temp: 2, feelsLike: 0, humidity: 41, description: '晴', icon: '01d', city: '東京都' };
    const taipei = { temp: 24, feelsLike: 25, humidity: 78, description: '陰', icon: '04d', city: '臺北市' };
    const config = makeConfig({ weatherCity: 'Taipei', newsEnabled: false });
    const place = (city: string, name?: string) => ({ city, name: name || city, named: !!name });

    it('沒給 places、或兩邊在同一個地方又是設置裡那個城市：跟以前一字不差', async () => {
        const spy = vi.spyOn(RealtimeContextManager, 'fetchWeather').mockResolvedValue(taipei as any);
        const before = await RealtimeContextManager.buildFullContext(config, undefined, { includeTime: false });
        const same = await RealtimeContextManager.buildFullContext(config, undefined, { includeTime: false, places: { user: place('Taipei'), char: null, split: false } });
        expect(same).toBe(before);
        expect(before).toContain('🌤️ 【臺北市實時天氣】');
        expect(spy).toHaveBeenCalledTimes(2);
    });

    it('身份卡另外填了城市：查那個城市；取了地名就寫地名', async () => {
        const spy = vi.spyOn(RealtimeContextManager, 'fetchWeatherForCity').mockResolvedValue(tokyo as any);
        const out = await RealtimeContextManager.buildFullContext(config, undefined, { includeTime: false, places: { user: place('Tokyo', '東之都'), char: null, split: false } });
        expect(spy).toHaveBeenCalledWith('Tokyo', config);
        expect(out).toContain('🌤️ 【東之都實時天氣】');
        expect(out).not.toContain('東京都');
    });

    it('不在同一個地方：兩邊各查一次，分兩段；沒取地名的用來源回的城市名', async () => {
        const spy = vi.spyOn(RealtimeContextManager, 'fetchWeatherForCity')
            .mockImplementation(async (city) => (city === 'Tokyo' ? tokyo : taipei) as any);
        const out = await RealtimeContextManager.buildFullContext(config, undefined, { includeTime: false, places: { user: place('Taipei'), char: place('Tokyo'), split: true } });
        expect(spy.mock.calls.map(c => c[0]).sort()).toEqual(['Taipei', 'Tokyo']);
        expect(out).toContain('🌤️ 【你那邊 · 東京都實時天氣】');
        expect(out).toContain('🌤️ 【對方那邊 · 臺北市實時天氣】');
    });

    it('角色那邊取了地名：只寫地名，不透露對到哪個城市；查不到的那一邊不寫', async () => {
        vi.spyOn(RealtimeContextManager, 'fetchWeatherForCity')
            .mockImplementation(async (city) => (city === 'London' ? tokyo : null) as any);
        const out = await RealtimeContextManager.buildFullContext(config, undefined, { includeTime: false, places: { user: place('Taipei'), char: place('London', '霧都'), split: true } });
        expect(out).toContain('🌤️ 【你那邊 · 霧都實時天氣】');
        expect(out).not.toContain('London');
        expect(out).not.toContain('東京都');
        expect(out).not.toContain('對方那邊 ·');
    });

    it('快取照城市分：兩個城市互相不洗掉，同一個城市第二次不重查', async () => {
        global.fetch = vi.fn(async (url: any) => {
            const u = String(url);
            if (u.includes('geocoding')) return jsonResponse({ results: [{ latitude: 1, longitude: 2, name: u.includes('Tokyo') ? '東京都' : '臺北市' }] });
            return jsonResponse(METEO_CURRENT);
        }) as any;
        const a1 = await RealtimeContextManager.fetchWeatherForCity('Tokyo', config);
        const b1 = await RealtimeContextManager.fetchWeatherForCity('Taipei', config);
        const calls = (global.fetch as any).mock.calls.length;
        const a2 = await RealtimeContextManager.fetchWeatherForCity(' tokyo ', config);
        const b2 = await RealtimeContextManager.fetchWeatherForCity('Taipei', config);
        expect((global.fetch as any).mock.calls.length).toBe(calls);
        expect(a1!.city).toBe('東京都');
        expect(b1!.city).toBe('臺北市');
        expect(a2).toBe(a1);
        expect(b2).toBe(b1);
        expect(await RealtimeContextManager.fetchWeatherForCity('', config)).toBeNull();
        expect(await RealtimeContextManager.fetchWeatherForCity('Tokyo', { ...config, weatherEnabled: false })).toBeNull();
    });
});

