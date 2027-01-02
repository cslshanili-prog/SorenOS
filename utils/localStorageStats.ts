/**
 * 小設定區（localStorage）用了多少、哪幾項最大。
 *
 * 它跟圖片、聊天記錄住的資料庫是分開的兩塊空間：資料庫跟著手機容量走，這一區固定很小
 * （iPhone 約 5 MB，而且一個字算 2 位元組，實際大約 250 萬字）。滿了新的設定存不住，
 * 瀏覽器給的總用量看不出來，所以單獨量。設計見 docs/local-settings-area.md。
 */

export interface LocalStorageEntry { key: string; chars: number }

export interface LocalStorageItem {
    /** 給人看的名字；認不得的直接用鍵名 */
    label: string;
    bytes: number;
    /** 幾格併成這一項（每個角色一格的會併在一起） */
    count: number;
}

export interface LocalStorageUsage {
    bytes: number;
    limitBytes: number;
    /** 由大到小 */
    items: LocalStorageItem[];
}

const BYTES_PER_CHAR = 2;
const MB = 1024 * 1024;

/** 鍵名（或開頭）→ 給人看的名字。同名的併成一項；只列可能長大的和常見的，其餘照鍵名顯示。 */
const LABELS: Array<[prefix: string, label: string]> = [
    ['os_theme', '外觀與桌面（含自訂小組件、CSS）'],
    ['soren-system-logs', '錯誤記錄'],
    ['instant_push_trace_log', '推播診斷記錄'],
    ['sullyos.devDebug', '開發調試記錄'],
    ['os_mp_recall_receipts_', '記憶召回記錄'],
    ['os_conversation_engagement', '記憶召回記錄'],
    ['os_memory_palace_config', '記憶宮殿設定'],
    ['mp_', '記憶宮殿設定'],
    ['os_api_presets', 'API 預設'],
    ['os_api_config', 'API 與生圖設定'],
    ['aetheros.mcp', 'MCP 工具設定'],
    ['proactive_', '主動消息排程'],
    ['amsg', '主動消息 2.0'],
    ['vr_schedules', '彼方'],
    ['vr_', '彼方'],
    ['sar', '彼方'],
    ['world_', '家園'],
    ['soren-library-gen-drafts', '資料庫生圖的暫存清單'],
    ['sully_music', '音樂播放器'],
    ['sully_char_lyric', '歌詞快取'],
    ['sullyos_qixi_memory_bundle', '七夕活動紀錄'],
    ['os_dream_collection', '夢境收藏冊'],
    ['chat_archive_prompts', '總結提示詞'],
    ['character_refine_prompts', '總結提示詞'],
    ['study_', '自習室設定'],
    ['soren_side_', '私下找人'],
    ['user_holidays', '節假日資料'],
    ['tama_', '桌面看板'],
];

export function labelOfLocalStorageKey(key: string): string {
    return LABELS.find(([prefix]) => key.startsWith(prefix))?.[1] ?? key;
}

/** 每一格多大，由大到小。讀不了（無痕模式等）回空陣列。 */
export function measureLocalStorageEntries(): LocalStorageEntry[] {
    const out: LocalStorageEntry[] = [];
    try {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key !== null) out.push({ key, chars: key.length + (localStorage.getItem(key)?.length ?? 0) });
        }
    } catch { /* 讀到哪算到哪 */ }
    return out.sort((a, b) => b.chars - a.chars);
}

/** 上限瀏覽器不給查，照已知的寫：Chrome 系 10 MB，其他（iPhone、Safari、Firefox）約 5 MB。 */
export function localStorageLimitBytes(ua = typeof navigator === 'undefined' ? '' : navigator.userAgent || ''): number {
    const chromium = /Chrome\/|Chromium\//.test(ua) && !/iPhone|iPad|iPod/.test(ua);
    return (chromium ? 10 : 5) * MB;
}

export function readLocalStorageUsage(): LocalStorageUsage {
    const byLabel = new Map<string, LocalStorageItem>();
    let bytes = 0;
    for (const entry of measureLocalStorageEntries()) {
        const size = entry.chars * BYTES_PER_CHAR;
        bytes += size;
        const label = labelOfLocalStorageKey(entry.key);
        const item = byLabel.get(label) ?? { label, bytes: 0, count: 0 };
        item.bytes += size;
        item.count += 1;
        byLabel.set(label, item);
    }
    return { bytes, limitBytes: localStorageLimitBytes(), items: [...byLabel.values()].sort((a, b) => b.bytes - a.bytes) };
}
