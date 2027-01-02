/**
 * Supabase 的兩代 key。
 *
 * 舊式（anon／service_role）是 `eyJ` 開頭的 JWT，Supabase 在 2027 年初淘汰；
 * 新式（`sb_publishable_…`／`sb_secret_…`）不是 JWT，官方規定只放 `apikey` 標頭。
 * 新式的放進 Bearer 目前還過得了（跟 apikey 一模一樣時放行），但那是過渡期的相容，不要靠它。
 * https://supabase.com/docs/guides/getting-started/migrating-to-new-api-keys
 */

export type SupabaseKeyKind = 'publishable' | 'secret' | 'legacy' | 'unknown';

export function supabaseKeyKind(key: string): SupabaseKeyKind {
    const k = key.trim();
    if (k.startsWith('sb_publishable_')) return 'publishable';
    if (k.startsWith('sb_secret_')) return 'secret';
    if (/^eyJ[\w-]*\.[\w-]+\.[\w-]+$/.test(k)) return 'legacy';
    return 'unknown';
}

/** 新式只放 apikey；舊式（和自己架的）兩個都帶。貼 key 時頭尾帶到的空白會拿掉。 */
export function supabaseAuthHeaders(key: string): Record<string, string> {
    const k = key.trim();
    return k.startsWith('sb_') ? { apikey: k } : { apikey: k, Authorization: `Bearer ${k}` };
}

/** 該提醒換 key 了嗎：官方雲端的專案還在用舊式的。自己架的不受官方停用影響，不提醒。 */
export function isRetiringSupabaseKey(url: string, key: string): boolean {
    return /\.supabase\.(co|in)(?![\w.-])/i.test(url) && supabaseKeyKind(key) === 'legacy';
}
