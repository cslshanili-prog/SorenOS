/**
 * 所在城市＋給角色看的地名（plans/location-weather.md）。角色頁、世界頁、身份卡共用。
 *
 * 城市是查天氣用的真實城市；地名選填，填了角色只看得到地名（架空世界：城市填倫敦、地名填霧都）。
 * 「試查」會真的查一次天氣，順便看那個城市在哪個時區：跟現在的時區不一樣就提示一句，可以一鍵套用。
 * 不套用也行，只填城市就是「天氣照那邊、時間跟你同步」。
 *
 * 輸入先放在這裡，離開輸入框才交出去（世界頁每交一次都會寫庫、刷雲端，不能每個字都交）。
 */
import React, { useEffect, useState } from 'react';
import { useOS } from '../../context/OSContext';
import { fetchWeatherWithFallback, geocodeCity } from '../../utils/realtimeWorldCore';
import { listedTimezoneFor, tzLabel } from '../../utils/timezone';

export interface LocationFieldsProps {
    city?: string;
    name?: string;
    onChange: (patch: { locationCity?: string; locationName?: string }) => void;
    /** 城市那格空著的時候寫什麼（這一層沒填代表什麼） */
    cityPlaceholder?: string;
    /** 現在生效的時區（空＝跟設備）；給了 onApplyTimezone 才會提示時區 */
    timezone?: string;
    /** 把時區也設成查到的那個 */
    onApplyTimezone?: (tzId: string) => void;
    /** 世界頁那種比較擠的地方 */
    compact?: boolean;
    /** aria-label 前面加的字（「海港城的」） */
    labelPrefix?: string;
}

type Probe =
    | { state: 'idle' }
    | { state: 'loading' }
    | { state: 'ok'; city: string; text: string; tz?: string }
    | { state: 'fail' };

const LocationFields: React.FC<LocationFieldsProps> = ({ city, name, onChange, cityPlaceholder, timezone, onApplyTimezone, compact, labelPrefix = '' }) => {
    const { realtimeConfig } = useOS();
    const [draftCity, setDraftCity] = useState(city || '');
    const [draftName, setDraftName] = useState(name || '');
    const [probe, setProbe] = useState<Probe>({ state: 'idle' });
    useEffect(() => { setDraftCity(city || ''); }, [city]);
    useEffect(() => { setDraftName(name || ''); }, [name]);

    const commitCity = () => { const v = draftCity.trim(); if (v !== (city || '')) onChange({ locationCity: v || undefined, ...(v ? {} : { locationName: undefined }) }); };
    const commitName = () => { const v = draftName.trim(); if (v !== (name || '')) onChange({ locationName: v || undefined }); };

    const test = async () => {
        const target = draftCity.trim();
        if (!target) return;
        commitCity();
        setProbe({ state: 'loading' });
        const [weather, geo] = await Promise.all([
            fetchWeatherWithFallback(target, realtimeConfig?.weatherApiKey).catch(() => null),
            geocodeCity(target).catch(() => null),
        ]);
        if (!weather) { setProbe({ state: 'fail' }); return; }
        setProbe({ state: 'ok', city: weather.city, text: `${weather.description} ${weather.temp}°C（體感 ${weather.feelsLike}°C）`, tz: listedTimezoneFor(geo?.timezone) });
    };

    const input = compact
        ? 'w-full min-w-0 bg-slate-50 border border-slate-200/60 rounded-xl px-2.5 py-1.5 text-[12px] text-slate-700 outline-none'
        : 'w-full min-w-0 bg-slate-50 border border-slate-200 rounded-2xl px-3 py-2.5 text-xs text-slate-700 outline-none focus:ring-1 focus:ring-primary/30';
    const label = compact ? 'text-[10px] font-bold text-slate-400 block mb-1' : 'text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 block';
    const suggestTz = probe.state === 'ok' && onApplyTimezone && probe.tz && probe.tz !== (timezone || '') ? probe.tz : undefined;

    return (
        <div className="space-y-2" data-location-fields>
            <div className="grid grid-cols-2 gap-2">
                <div className="min-w-0">
                    <label className={label}>所在城市</label>
                    <input value={draftCity} onChange={e => { setDraftCity(e.target.value); setProbe({ state: 'idle' }); }} onBlur={commitCity}
                        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                        aria-label={`${labelPrefix}所在城市`} placeholder={cityPlaceholder || '例如 Tokyo、東京'} className={input} />
                </div>
                <div className="min-w-0">
                    <label className={label}>給角色看的地名（選填）</label>
                    <input value={draftName} onChange={e => setDraftName(e.target.value)} onBlur={commitName} disabled={!draftCity.trim()}
                        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                        aria-label={`${labelPrefix}給角色看的地名`} placeholder={draftCity.trim() ? `沒填就寫「${draftCity.trim()}」` : '先填城市'} className={`${input} disabled:opacity-50`} />
                </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <button type="button" onClick={test} disabled={!draftCity.trim() || probe.state === 'loading'} data-location-test
                    className="shrink-0 rounded-full bg-emerald-50 px-3 py-1 text-[11px] font-bold text-emerald-600 active:scale-95 transition-transform disabled:opacity-40">
                    {probe.state === 'loading' ? '查詢中…' : '試查天氣'}
                </button>
                {probe.state === 'ok' && <span className="min-w-0 text-[11px] text-emerald-600" data-location-result>✓ {probe.city}：{probe.text}</span>}
                {probe.state === 'fail' && <span className="min-w-0 text-[11px] text-rose-500" data-location-result>查不到這個城市。換個寫法試試，英文名通常最穩（Tokyo、London）。</span>}
            </div>
            {suggestTz && (
                <div className="rounded-xl bg-indigo-50/70 px-3 py-2 text-[10.5px] leading-relaxed text-indigo-600" data-location-tz-hint>
                    這個城市在「{tzLabel(suggestTz)}」，現在的時區是{timezone ? `「${tzLabel(timezone)}」` : '跟設備'}。
                    <button type="button" onClick={() => onApplyTimezone!(suggestTz)} data-location-apply-tz
                        className="ml-1 rounded-full bg-indigo-500 px-2 py-0.5 text-[10.5px] font-bold text-white active:scale-95">時區也設成這個</button>
                    <span className="block text-indigo-400">不改也行：只填城市，就是天氣照那邊、時間照原本的。</span>
                </div>
            )}
        </div>
    );
};

export default LocationFields;
