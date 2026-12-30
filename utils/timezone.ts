// 角色自定義時區（異國戀 / 角色身處異國等場景）。
// 與「時間感知強化」完全獨立：時間感知管「距離上次聊天多久」的提示詞，
// 這裡管「角色活在哪個時區」——開啟後，注入給該角色的「當前時間 / 消息時間戳 /
// 夜間判斷」都按這個時區折算，讓 ta 真的活在自己的本地時間裡。兩者可任意組合。

import { CharacterProfile } from '../types';
import { getActiveTrip, getWorld, hasTripsFor, type TripRegistryEntry } from './charNameRegistry';
import { charTripDayKey } from './scheduleStoryDay';

/** 常用時區清單（友好中文標籤）。用 IANA id，自動處理夏令時。 */
export const COMMON_TIMEZONES: { id: string; label: string }[] = [
    { id: 'Asia/Shanghai', label: '北京 / 上海 (UTC+8)' },
    { id: 'Asia/Tokyo', label: '東京 / 首爾 (UTC+9)' },
    { id: 'Asia/Bangkok', label: '曼谷 / 河內 (UTC+7)' },
    { id: 'Asia/Kolkata', label: '印度 (UTC+5:30)' },
    { id: 'Asia/Dubai', label: '迪拜 (UTC+4)' },
    { id: 'Europe/Moscow', label: '莫斯科 (UTC+3)' },
    { id: 'Europe/Paris', label: '巴黎 / 柏林 / 羅馬 (UTC+1/+2)' },
    { id: 'Europe/London', label: '倫敦 (UTC+0/+1)' },
    { id: 'America/Sao_Paulo', label: '聖保羅 (UTC-3)' },
    { id: 'America/New_York', label: '紐約 / 多倫多 (UTC-5/-4)' },
    { id: 'America/Chicago', label: '芝加哥 (UTC-6/-5)' },
    { id: 'America/Denver', label: '丹佛 (UTC-7/-6)' },
    { id: 'America/Los_Angeles', label: '洛杉磯 / 舊金山 (UTC-8/-7)' },
    { id: 'Australia/Sydney', label: '悉尼 (UTC+10/+11)' },
    { id: 'Pacific/Auckland', label: '奧克蘭 (UTC+12/+13)' },
];

/** 取角色當前生效的時區 id；未開啟自定義時區時返回 undefined（= 跟隨本機）。 */
/**
 * 角色生效的時區（plans/time-system.md 第 2c 節；順序 2026-12-01 倒過來，見 plans/location-weather.md）：
 * 0. 旅行中 → 目的地的
 * 1. 所在世界是架空曆法 → 沒有時區（時分照設備）
 * 2. 角色自己開的自定義時區 → 角色的
 * 3. 所在世界設的時區 → 世界的（世界那格是預設值：成員沒自己設才跟它；同一個世界的人可能四散各地）
 * 4. 都沒有 → undefined（＝跟隨設備）
 */
export const resolveCharTimeZone = (
    char?: Pick<CharacterProfile, 'customTimezoneEnabled' | 'customTimezone'> & { id?: string; groupId?: string } | null,
    at: Date = new Date(),
): string | undefined => {
    const base = resolveCharBaseTimeZone(char);
    // 0. 旅行中（plans/calendar.md 第 4 批）：期間換成目的地的時區；「今天」照原本那邊的日曆日算
    const trip = activeCharTrip(char, at, base);
    if (trip?.timezone) return trip.timezone;
    return base;
};

/**
 * 角色這一刻在不在旅行。「這天」照原本那邊（不看旅行）的日曆：主線私聊設了時間（跟著世界也算）照故事裡的那天，
 * 跟日程、行事曆排旅行的日子同一個（utils/scheduleStoryDay.ts 的 charTripDayKey）；沒設照現實。
 * 天氣的城市（utils/location.ts）也走這裡。
 */
export const activeCharTrip = (
    char: Pick<CharacterProfile, 'customTimezoneEnabled' | 'customTimezone'> & { id?: string; groupId?: string; chatTime?: CharacterProfile['chatTime'] } | null | undefined,
    at: Date = new Date(),
    base: string | undefined = resolveCharBaseTimeZone(char),
): TripRegistryEntry | undefined => {
    if (!char?.id) return undefined;
    const owner = { kind: 'char', id: char.id };
    if (!hasTripsFor(owner)) return undefined;
    return getActiveTrip(owner, charTripDayKey(char, base, at));
};

/** 不看旅行的那層（架空曆法 > 角色自己的 > 世界的） */
export const resolveCharBaseTimeZone = (
    char?: Pick<CharacterProfile, 'customTimezoneEnabled' | 'customTimezone'> & { groupId?: string } | null,
): string | undefined => {
    const world = getWorld(char?.groupId);
    if (world?.timeline?.anchorReal && world.timeline.anchorWorld) return undefined;
    if (char?.customTimezoneEnabled && char.customTimezone) return char.customTimezone;
    return world?.timezone || undefined;
};

/**
 * 角色的時區是哪一層定的（角色頁那行說明用）：
 * 'fictional' 所在世界是架空曆法、時區不看；'own' 角色自己設的；'world' 跟著世界；'device' 跟設備。
 * 不看旅行（旅行是暫時的，行事曆那邊自己說）。
 */
export const charTimeZoneSource = (
    char?: Pick<CharacterProfile, 'customTimezoneEnabled' | 'customTimezone'> & { groupId?: string } | null,
): 'fictional' | 'own' | 'world' | 'device' => {
    const world = getWorld(char?.groupId);
    if (world?.timeline?.anchorReal && world.timeline.anchorWorld) return 'fictional';
    if (char?.customTimezoneEnabled && char.customTimezone) return 'own';
    return world?.timezone ? 'world' : 'device';
};

/**
 * 順序倒過來之後，生效的時區會變的角色：世界設了時區、自己也開著而且兩個不一樣（以前被世界蓋掉，現在照自己的）。
 * 雲端烤著的是舊的那個，啟動時拿這份名單重傳一次（context/OSContext.tsx）。
 */
export const charsWithOwnTzUnderWorldTz = <C extends Pick<CharacterProfile, 'customTimezoneEnabled' | 'customTimezone'> & { groupId?: string }>(
    characters: readonly C[],
    worlds: ReadonlyArray<{ id: string; timezone?: string; timeline?: { anchorReal?: string; anchorWorld?: string } }>,
): C[] => {
    const byId = new Map(worlds.map(w => [w.id, w]));
    return characters.filter(c => {
        const world = c.groupId ? byId.get(c.groupId) : undefined;
        if (!world?.timezone) return false;
        if (world.timeline?.anchorReal && world.timeline.anchorWorld) return false;
        return !!c.customTimezoneEnabled && !!c.customTimezone && c.customTimezone !== world.timezone;
    });
};

/** 設備的時區（讀不出來回 undefined） */
export const deviceTimeZone = (): string | undefined => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || undefined; } catch { return undefined; }
};

/**
 * 角色這一刻照哪個時區、畫面上怎麼寫（2026-12-30，Liora：跟著世界時標出角色那邊的時區）。
 * `place`：地名一個詞（舊金山／旅行中是目的地），`label`：放在「X 那邊（…）」括號裡的說法。
 * 架空曆法的世界不看時區，回 null。
 */
export const charTimeZoneLabel = (
    char: Parameters<typeof activeCharTrip>[0],
    at: Date = new Date(),
): { tz?: string; place: string; label: string; source: 'trip' | 'own' | 'world' | 'device'; destination?: string } | null => {
    const src = charTimeZoneSource(char);
    if (src === 'fictional') return null;
    const base = resolveCharBaseTimeZone(char);
    const trip = activeCharTrip(char, at, base);
    if (trip?.timezone) {
        const place = trip.destination?.trim() || tzShortLabel(trip.timezone);
        return { tz: trip.timezone, place, label: `旅行中・${place}`, source: 'trip', destination: trip.destination };
    }
    if (base) return { tz: base, place: tzShortLabel(base), label: tzPlaceLabel(base), source: src === 'own' ? 'own' : 'world' };
    const dev = deviceTimeZone();
    const place = dev ? tzShortLabel(dev) : '';
    return { place, label: place ? `跟你手機一樣，${place}` : '跟你手機一樣', source: 'device' };
};

/** 這個時區此刻比 UTC 快幾分鐘（讀不出來回 NaN） */
const tzOffsetMinutes = (tz: string, at: Date): number => {
    try {
        return Math.round((nowInTimeZone(tz, at).getTime() - nowInTimeZone('UTC', at).getTime()) / 60000);
    } catch { return NaN; }
};

/**
 * 查城市得到的時區（任何 IANA id）對到選單裡的哪一個：選單裡有就是它；沒有就找此刻時間一樣的第一個
 * （例如 Asia/Taipei → 北京 / 上海）。對不上回 undefined。
 */
export const listedTimezoneFor = (ianaId: string | undefined, at: Date = new Date()): string | undefined => {
    if (!ianaId) return undefined;
    if (COMMON_TIMEZONES.some(t => t.id === ianaId)) return ianaId;
    const offset = tzOffsetMinutes(ianaId, at);
    if (!Number.isFinite(offset)) return undefined;
    return COMMON_TIMEZONES.find(t => tzOffsetMinutes(t.id, at) === offset)?.id;
};

/** 時區 id → 友好標籤；不在清單裡就原樣返回 id。 */
export const tzLabel = (tz: string): string =>
    COMMON_TIMEZONES.find(t => t.id === tz)?.label || tz;

/**
 * 時區 id → 一個詞的地名，給界面上空間緊張的地方用（如日程卡的時鐘角標）。
 * 「紐約 / 多倫多 (UTC-5/-4)」→「紐約」；不在清單裡就取 IANA id 的末段。
 */
/** 不在 COMMON_TIMEZONES 清單裡、但常被選到的時區（身份卡所在地、見面的地方），畫面上寫中文地名 */
const EXTRA_TZ_NAMES: Record<string, string> = {
    'Asia/Taipei': '台北',
    'Asia/Hong_Kong': '香港',
    'Asia/Macau': '澳門',
    'Asia/Singapore': '新加坡',
    'Asia/Seoul': '首爾',
};

/** 時區 id → 地名（不帶 UTC 那段）：「洛杉磯 / 舊金山」；不在清單裡同 tzShortLabel */
export const tzPlaceLabel = (tz: string): string => {
    const label = COMMON_TIMEZONES.find(t => t.id === tz)?.label;
    return label ? label.replace(/\s*\(.*$/, '').trim() : tzShortLabel(tz);
};

export const tzShortLabel = (tz: string): string => {
    const label = COMMON_TIMEZONES.find(t => t.id === tz)?.label;
    if (label) return label.split('/')[0].replace(/\s*\(.*$/, '').trim();
    if (EXTRA_TZ_NAMES[tz]) return EXTRA_TZ_NAMES[tz];
    return tz.split('/').pop()?.replace(/_/g, ' ') || tz;
};

/**
 * 返回一個「本地 getter（getHours/getMinutes/getDay/getFullYear…）讀出來正好是 `tz`
 * 當地牆上時間」的 Date。tz 為空或非法時，原樣返回 base（本機時間）。
 * 這樣所有現有用 new Date().getHours() 之類讀取的代碼都不用改讀取方式，只換一下這個源。
 */
// 每個時區的格式器留一份：記憶的日期照角色時區換算時一次要換好幾百則，每次都新建很慢
const wallFormatters = new Map<string, Intl.DateTimeFormat>();
const wallFormatter = (tz: string): Intl.DateTimeFormat => {
    let fmt = wallFormatters.get(tz);
    if (!fmt) {
        fmt = new Intl.DateTimeFormat('en-US', {
            timeZone: tz,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
        });
        wallFormatters.set(tz, fmt);
    }
    return fmt;
};

export const nowInTimeZone = (tz?: string, base: Date = new Date()): Date => {
    if (!tz) return base;
    try {
        const parts = wallFormatter(tz).formatToParts(base);
        const map: Record<string, string> = {};
        for (const p of parts) map[p.type] = p.value;
        let hour = parseInt(map.hour, 10);
        if (hour === 24) hour = 0; // 某些環境 24:00 表示午夜
        return new Date(
            parseInt(map.year, 10), parseInt(map.month, 10) - 1, parseInt(map.day, 10),
            hour, parseInt(map.minute, 10), parseInt(map.second, 10),
        );
    } catch {
        return base;
    }
};

/**
 * `tz` 跟設備是不是同一個時區（照 IANA 名字比）。沒給 tz＝跟著設備，算同一個。
 * 記憶那邊用它判斷要不要換成角色那邊的牆上時間（utils/dateStoryTime.ts 的 tzWallMap）：同一個就不換、一字不差。
 */
export const isDeviceTimeZone = (tz?: string): boolean => {
    if (!tz) return true;
    try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone === tz;
    } catch {
        return true;
    }
};

/** 把某個時間戳折算成 `tz` 當地牆上時間對應的時間戳（用於歷史消息時間戳顯示）。 */
export const tsInTimeZone = (ts: number, tz?: string): number =>
    tz ? nowInTimeZone(tz, new Date(ts)).getTime() : ts;

/**
 * `nowInTimeZone` 的逆運算：把一段「角色當地的牆上時間」文本換算回真實時刻。
 *
 * 角色寫 `[schedule_message | 2026-07-26 21:00:00 | ...]` 時，它唯一看得到的鐘是
 * 自己時區的（prompt 裡注入的就是角色當地時間）。直接 `new Date(文本)` 會按**設備**
 * 時區解釋，異國戀角色的定時消息會整體偏一個時差——角色想約今晚，實際可能已經過期。
 *
 * tz 為空時行為與 `new Date(文本)` 完全一致。文本非法時返回 NaN，交給調用方判。
 */
export const wallClockToTimestamp = (wallClockText: string, tz?: string): number => {
    // 'YYYY-MM-DD HH:MM:SS' 裡的空格換成 T，避免個別引擎把它當非法格式
    const asDeviceLocal = new Date(wallClockText.trim().replace(' ', 'T')).getTime();
    if (!tz || Number.isNaN(asDeviceLocal)) return asDeviceLocal;

    // 找真實時刻 t，使 nowInTimeZone(tz, t) 讀出來正好是這串牆上時間。
    // 先按當前猜測算一次時差再修正；跑兩輪是為了讓夏令時切換附近也收斂。
    let t = asDeviceLocal;
    for (let i = 0; i < 2; i++) {
        const drift = nowInTimeZone(tz, new Date(t)).getTime() - asDeviceLocal;
        if (drift === 0) break;
        t -= drift;
    }
    return t;
};

/** 注入聊天 prompt 的時差提示（異國戀核心）。tz 為空時返回空串。 */
/**
 * 時差那段：角色有時區才給。知道用戶所在地（身份卡的 timezone，plans/time-system.md 第 2c 節）就直說
 * 對方在哪、現在幾點；同一個時區就不提時差。
 */
export const tzAwarenessNote = (tz?: string, userTz?: string, nowMs: number = Date.now()): string => {
    if (!tz) return '';
    if (userTz && userTz === tz) return '';
    if (userTz) {
        const u = nowInTimeZone(userTz, new Date(nowMs));
        const hh = `${String(u.getHours()).padStart(2, '0')}:${String(u.getMinutes()).padStart(2, '0')}`;
        return `\n⏳ 注意：你身處「${tzLabel(tz)}」時區，上面的「當前時間」是你那邊的本地時間。`
            + `對方（用戶）在「${tzLabel(userTz)}」，那邊現在是 ${hh}，你們之間有時差——聊天時把這點考慮進去。\n`;
    }
    return `\n⏳ 注意：你身處「${tzLabel(tz)}」時區，上面的「當前時間」是你那邊的本地時間。`
        + `對方（用戶）可能在不同的時區，你們之間存在時差——聊天時把這點考慮進去`
        + `（比如你這邊已是深夜要睡了，對方那邊也許才下午）。\n`;
};

/**
 * 「距離上次互動多久」統一口徑（供 buildCoreContext 注入，查手機/人際關係等無內聯消息流的
 * 路徑共用同一份措辭，替代各 App 各寫一份的 getTimeGapHint）。
 * 純時長，與時區無關（間隔是絕對差值）。lastTs 為空返回空串。
 * 聊天內聯那份（ChatPrompts.getTimeGapHint）刻意保留：它貼在最後一條消息後、帶深夜判斷，位置語義更好。
 */
export const interactionGapNote = (lastTs?: number, nowTs: number = Date.now(), coarse = false): string => {
    if (!lastTs) return '';
    const diffMs = nowTs - lastTs;
    if (diffMs < 0) return '';
    // 粗略那檔（utils/timeAwareness.ts）：不滿一天就不提，滿了只說幾天
    if (coarse) {
        const days = Math.floor(diffMs / 86400000);
        return days < 1 ? '' : `⌛ 距離你和對方上次聯繫，大概過了 ${days} 天——請把這種體感自然帶入當下的狀態與心情。\n`;
    }
    const mins = Math.floor(diffMs / 60000);
    const hours = Math.floor(diffMs / 3600000);
    const days = Math.floor(hours / 24);
    if (mins < 5) return `⌛ 你和對方剛剛還在聯繫。\n`;
    const span = mins < 60 ? `${mins} 分鐘` : hours < 24 ? `${hours} 小時` : `${days} 天`;
    const feel = days >= 1 ? '已經有一陣子沒聯繫了' : '不久前剛聯繫過';
    return `⌛ 距離你和對方上次聯繫，已經過去 ${span}（${feel}）——請把這種體感自然帶入當下的狀態與心情。\n`;
};
