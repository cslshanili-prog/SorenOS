// 圖片雲端備份的設定（plans/image-cloud-storage.md 第 2 步）。
//
// 圖放在用戶自己的空間，第一家是 Supabase Storage；Soren 不經手、沒有自己的伺服器在中間。
// 設定存在小設定區（localStorage），跟其他 key 一樣進備份檔、進 lsMirror 的鏡像。
// 這個檔零依賴：讀圖那條路（utils/blobStore.ts）每次都要問「有沒有接雲端」，不能拖一串東西進來。

export const IMAGE_CLOUD_CONFIG_KEY = 'soren_photo_cloud_v1';
export const IMAGE_CLOUD_CHANGED_EVENT = 'soren-image-cloud-changed';
export const DEFAULT_BUCKET = 'soren-images';

export interface ImageCloudConfig {
    /** 目前只有 Supabase；Cloudflare R2 排第二 */
    provider: 'supabase';
    url: string;
    key: string;
    bucket: string;
    /** 新圖片自動備份（關掉＝只在你按的時候傳） */
    autoUpload: boolean;
    /** 上傳後釋放本機空間：聊天、相簿、朋友圈、見面的照片在本機只留縮圖 */
    freeLocal: boolean;
}

/** 讀設定；沒接（沒填網址或 key）回 null。 */
export function loadImageCloudConfig(): ImageCloudConfig | null {
    if (typeof localStorage === 'undefined') return null;
    try {
        const raw = localStorage.getItem(IMAGE_CLOUD_CONFIG_KEY);
        if (!raw) return null;
        const v = JSON.parse(raw) as Partial<ImageCloudConfig> | null;
        if (!v || typeof v.url !== 'string' || typeof v.key !== 'string' || !v.url || !v.key) return null;
        return {
            provider: 'supabase',
            url: v.url,
            key: v.key,
            bucket: typeof v.bucket === 'string' && v.bucket ? v.bucket : DEFAULT_BUCKET,
            autoUpload: v.autoUpload !== false,
            freeLocal: v.freeLocal === true,
        };
    } catch {
        return null;
    }
}

const announce = () => {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(IMAGE_CLOUD_CHANGED_EVENT));
};

export function saveImageCloudConfig(config: ImageCloudConfig): void {
    localStorage.setItem(IMAGE_CLOUD_CONFIG_KEY, JSON.stringify(config));
    announce();
}

export function clearImageCloudConfig(): void {
    localStorage.removeItem(IMAGE_CLOUD_CONFIG_KEY);
    announce();
}

/** 同一個地方：網址和儲存桶都一樣才算。索引靠它認「這些紀錄是不是這個桶的」。 */
export const destOf = (c: Pick<ImageCloudConfig, 'url' | 'bucket'>): string => `${c.url}|${c.bucket}`;

/** 用戶貼的網址整理成 https://xxx.supabase.co；看不懂回 null。 */
export function normalizeProjectUrl(input: string): string | null {
    const text = input.trim();
    if (!text) return null;
    // 後台網址（supabase.com/dashboard/project/<ref>/…）也認：很多人會直接複製網址列
    const dash = /supabase\.com\/dashboard\/project\/([a-z0-9]{15,30})/i.exec(text);
    if (dash) return `https://${dash[1].toLowerCase()}.supabase.co`;
    try {
        const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
        if (!url.hostname.includes('.') && url.hostname !== 'localhost') return null;
        // 自己架的可能是 http 的內網位址，照填的；路徑（/rest/v1 之類）拿掉
        return url.origin;
    } catch {
        return null;
    }
}

const jwtRole = (key: string): string | null => {
    const part = key.split('.')[1];
    if (!part) return null;
    try {
        const json = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/'))) as { role?: unknown };
        return typeof json.role === 'string' ? json.role : null;
    } catch {
        return null;
    }
};

/** 這把 key 能不能用；不能用回一句給用戶看的話，可以用回 null。 */
export function keyProblem(key: string): string | null {
    const k = key.trim();
    if (!k) return '還沒填 key。';
    if (/\s/.test(k)) return 'key 裡面有空白或換行，再複製一次看看。';
    if (k.startsWith('sb_secret_') || jwtRole(k) === 'service_role') {
        return '這把是管理員用的 key（secret／service_role），誰拿到都能改你整個專案。請換成 publishable（或舊的 anon）那把。';
    }
    return null;
}

/** 儲存桶名字：小寫英文、數字、減號、底線。 */
export const isValidBucket = (name: string): boolean => /^[a-z0-9][a-z0-9_-]{1,62}$/.test(name);
