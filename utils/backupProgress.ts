/**
 * 備份進度視窗的字（components/settings/BackupProgressDialog.tsx）。
 * 照上游的進度視窗做：現在在打包哪一塊、第幾筆／共幾筆、總進度幾 %、已用多久、可以取消。
 * 資料表的英文名不給人看，換成這裡的中文；沒列到的叫「其他資料」。
 */

const STORE_LABELS: Record<string, string> = {
    characters: '角色資料', character_groups: '世界與分組', npcs: '配角', moment_posts: '朋友圈',
    messages: '聊天記錄', themes: '外觀', emojis: '表情包', emoji_categories: '表情包分類',
    assets: '應用資料', gallery: '資料庫', user_profile: '個人資料', diaries: '日記', tasks: '待辦',
    anniversaries: '紀念日', room_todos: '小屋待辦', room_notes: '小屋便條', groups: '群聊',
    journal_stickers: '手帳貼紙', social_posts: '社群貼文', courses: '課程', games: '遊戲',
    worldbooks: '世界書', story_theaters: '劇情', story_theater_presets: '劇情預設', story_theater_masks: '劇情身份',
    novels: '小說', songs: '歌曲', bank_transactions: '銀行流水', bank_data: '銀行',
    xhs_activities: '小紅書', xhs_stock: '小紅書', quizzes: '問答', guidebook: '攻略',
    scheduled_messages: '排程訊息', life_sim: '模擬人生', handbook: '手帳', trackers: '追蹤', tracker_entries: '追蹤紀錄',
    hotnews_snapshots: '新聞', memory_nodes: '記憶', memory_vectors: '記憶向量', memory_links: '記憶連結',
    topic_boxes: '話題盒', anticipations: '期盼', event_boxes: '事件盒', room_plates: '記憶門牌',
    digest_reports: '記憶整理報告', memory_tidy_runs: '記憶整理紀錄', memory_pending_writes: '待存記憶', memory_memos: '記事牆', memory_memo_runs: '記事牆補齊紀錄', year_reviews: '年度報告', daily_schedule: '日程', memory_batches: '記憶批次',
    pixel_home_assets: '像素小屋', pixel_home_layouts: '像素小屋',
    vr_novels: '彼方書庫', vr_annotations: '彼方批註', cc_custom_parts: '捏人素材', vr_music: '彼方音樂',
    vr_guestbook: '彼方留言', vr_letters: '彼方信件', vr_settings: '彼方設定', vr_scripts: '彼方劇本',
    vr_plays: '彼方話劇', vr_presets: '彼方預設', worlds: '家園', world_episodes: '家園演繹',
    life_records: '生活記錄', med_plans: '藥盒', life_record_settings: '生活記錄設定',
    bonds: '羈絆', bond_entries: '羈絆', bond_ledger: '羈絆', bond_feeling_log: '羈絆', affinity_records: '好感度', affinity_events: '好感度',
    mall_categories: '購物中心', mall_products: '購物中心', mall_orders: '購物中心',
    calendar_events: '行事曆', trips: '旅行', meeting_presets: '預設', assistant_sessions: 'Sore 對話',
};

export function backupStoreLabel(storeName: string): string {
    return STORE_LABELS[storeName] || '其他資料';
}

/** 「22,785 / 55,848 條」；讀到的比先數的多（打包途中又寫進來）就只報讀了幾條 */
export function formatProgressCount(done: number, total: number, unit: string): string {
    const d = Math.max(0, Math.floor(done));
    if (total > 0 && d <= total) return `${d.toLocaleString('en-US')} / ${Math.floor(total).toLocaleString('en-US')} ${unit}`;
    return `已讀 ${d.toLocaleString('en-US')} ${unit}`;
}

/** 「已用 03:07」，超過一小時「已用 1:03:07」 */
export function formatElapsed(totalSeconds: number): string {
    const s = Math.max(0, Math.floor(totalSeconds));
    const pad = (n: number) => String(n).padStart(2, '0');
    const hours = Math.floor(s / 3600);
    return `${hours > 0 ? `${hours}:` : ''}${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
}

/** 按了取消：打包停在下一批之前，丟這個出去 */
export function backupCancelledError(): Error {
    const error = new Error('已取消導出');
    error.name = 'AbortError';
    return error;
}

export const isBackupCancelled = (error: unknown): boolean =>
    !!error && typeof error === 'object' && (error as { name?: string }).name === 'AbortError';
