/**
 * 網易雲 API 響應緩存層
 *
 * 目標：進入 Music App / 桌面切換 / 反覆點擊頁面時，不再重複打網易雲接口。
 *
 * 設計：
 *   1. 內存 Map + 快取庫（IndexedDB，utils/cacheDb.ts）雙層。進程內快，刷新後仍有效。
 *      以前第二層是 localStorage，大歌單會把那塊很小的空間佔滿，2027-01-02 搬走。
 *   2. 每條記錄帶 TTL；不同 path 走不同的有效期（見 TTL_RULES）。
 *   3. Cookie 會作為 key 的鹽（僅取末尾 8 位做標識）——換帳號不會讀到上一個帳號的緩存。
 *   4. 同一個 key 的併發請求會合併成一個 in-flight promise，避免 bursty 重複請求。
 *   5. 寫操作（like / 簽到 / 登錄 / 登出）通過 invalidate 主動清掉相關路徑。
 *
 * 為什麼不走數據導入導出：
 *   快取庫跟主庫分開，備份不會讀它。緩存隨時可以重建，沒必要增加備份體積。
 */

import { cacheDelete, cacheGet, cachePut } from './cacheDb';

type Entry = { data: any; expires: number };

const MAX_ENTRIES = 200;

/**
 * 每個 path 的默認 TTL（毫秒）。
 * 精確匹配優先於前綴匹配；沒匹配上 → 不緩存（直接走網絡）。
 */
const TTL_RULES: Array<{ path: string; ttl: number; exact?: boolean }> = [
  // 用戶側（合理地保守一點，防止登錄後看到舊數據）
  { path: '/login/status',       ttl: 60 * 1000 },
  { path: '/user/detail',        ttl: 5 * 60 * 1000 },
  { path: '/user/playlist',      ttl: 5 * 60 * 1000 },
  { path: '/user/record',        ttl: 5 * 60 * 1000 },
  { path: '/user/cloud',         ttl: 10 * 60 * 1000 },
  { path: '/user/subcount',      ttl: 5 * 60 * 1000 },
  { path: '/likelist',           ttl: 5 * 60 * 1000 },

  // 歌單內容
  { path: '/playlist/detail',    ttl: 10 * 60 * 1000 },
  { path: '/playlist/track/all', ttl: 10 * 60 * 1000 },

  // 歌詞基本不會改
  { path: '/lyric',              ttl: 24 * 60 * 60 * 1000 },

  // 榜單半小時夠了
  { path: '/toplist',            ttl: 30 * 60 * 1000 },

  // CDN 鏈接一般 ~20min 內有效，給短點避免點進去放不出來
  { path: '/song/url',           ttl: 90 * 1000 },
];

/**
 * 不應該被緩存的 path（即使沒匹配 TTL 也顯式列出，防止將來手滑加 TTL）：
 *   /search             —— keyword 空間太大，用戶會頻繁變
 *   /recommend/songs    —— 每日推薦，且帶隨機
 *   /personal_fm        —— 隨機電台
 *   /daily_signin       —— 寫
 *   /like               —— 寫
 *   /logout             —— 寫
 *   /login/cellphone    —— 寫
 *   /login/qr/*         —— 驗證碼態，必須實時
 *   /captcha/sent       —— 寫
 */

const MEM = new Map<string, Entry>();
const INFLIGHT = new Map<string, Promise<any>>();
/** 每清一次加一：清之前就在讀的那筆回來時不能再用 */
let generation = 0;

const stableStringify = (v: any): string => {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return '[' + v.map(stableStringify).join(',') + ']';
  const keys = Object.keys(v).sort();
  return '{' + keys.map(k => JSON.stringify(k) + ':' + stableStringify(v[k])).join(',') + '}';
};

const cookieSalt = (cookie?: string): string => {
  const c = (cookie || '').trim();
  if (!c) return 'anon';
  // 取末尾 8 位作為帳號區分，避免把 cookie 明文落地到 key
  return c.length <= 8 ? c : c.slice(-8);
};

const getTtl = (path: string): number | null => {
  for (const r of TTL_RULES) {
    if (r.path === path) return r.ttl;
  }
  for (const r of TTL_RULES) {
    if (path.startsWith(r.path)) return r.ttl;
  }
  return null;
};

const remember = (key: string, entry: Entry) => {
  const now = Date.now();
  for (const [k, v] of MEM) if (v.expires <= now) MEM.delete(k);
  MEM.delete(key);
  MEM.set(key, entry);
  // 容量裁剪（丟掉最早放進來的）
  for (const k of MEM.keys()) {
    if (MEM.size <= MAX_ENTRIES) break;
    MEM.delete(k);
  }
};

const makeKey = (path: string, body: any, cookie?: string) =>
  `${cookieSalt(cookie)}|${path}|${stableStringify(body ?? {})}`;

/**
 * 包裝實際請求。不在緩存規則裡的 path → 直接打網絡。
 */
export async function cachedCall<T = any>(
  path: string,
  body: any,
  cookie: string | undefined,
  doCall: () => Promise<T>,
): Promise<T> {
  const ttl = getTtl(path);
  if (!ttl) return doCall();

  const key = makeKey(path, body, cookie);

  const hit = MEM.get(key);
  if (hit && hit.expires > Date.now()) return hit.data as T;

  const pending = INFLIGHT.get(key);
  if (pending) return pending as Promise<T>;

  const p: Promise<T> = (async () => {
    const readAt = generation;
    const saved = await cacheGet<T>('music_api', key);
    if (saved?.expires && readAt === generation) {
      remember(key, { data: saved.data, expires: saved.expires });
      return saved.data;
    }
    const res = await doCall();
    const entry = { data: res, expires: Date.now() + ttl };
    remember(key, entry);
    void cachePut('music_api', [{ key, ...entry }], MAX_ENTRIES);
    return res;
  })().finally(() => {
    if (INFLIGHT.get(key) === p) INFLIGHT.delete(key);
  });
  INFLIGHT.set(key, p);
  return p;
}

/**
 * 按路徑前綴清除。cookie 傳入就只清當前帳號，不傳就全帳號清。
 * 用例：
 *   toggleLike 後       → invalidate('/likelist', cfg.cookie)
 *   簽到後              → invalidate('/user/subcount', cfg.cookie)
 *   登錄 / 登出 / 換帳號 → clearAll()
 */
export function invalidate(pathPrefix: string, cookie?: string) {
  generation++;
  const salt = cookie !== undefined ? cookieSalt(cookie) : null;
  const matches = (k: string): boolean => {
    const sepA = k.indexOf('|');
    const sepB = sepA < 0 ? -1 : k.indexOf('|', sepA + 1);
    if (sepB < 0) return false;
    return (!salt || k.slice(0, sepA) === salt) && k.slice(sepA + 1, sepB).startsWith(pathPrefix);
  };
  for (const k of [...MEM.keys()]) if (matches(k)) MEM.delete(k);
  void cacheDelete('music_api', matches);
}

export function clearAll() {
  generation++;
  MEM.clear();
  INFLIGHT.clear();
  void cacheDelete('music_api');
}
