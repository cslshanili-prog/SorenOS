import type { Message } from '../types';

/** 私聊界面的範圍；見面/通話記錄仍保留在庫裡，供各自界面和上下文使用。 */
export const isVisibleChatMessage = (message: Message, hideSystemLogs = false): boolean => (
    !message.groupId
    && message.metadata?.source !== 'date'
    && message.metadata?.source !== 'call'
    && message.metadata?.source !== 'story_theater_memory'
    // 多人見面在別人線上的副本（utils/meetingMirror.ts）：只給記憶和提示詞，聊天畫面看不到
    && message.metadata?.source !== 'date_mirror'
    && !message.metadata?.proactiveHint
    && !(hideSystemLogs && message.role === 'system' && message.type !== 'score_card')
);

/** 點擊後進入私聊的桌面消息卡，與聊天頁共用來源過濾，不展示系統日誌。 */
export const isChatPreviewMessage = (message: Message): boolean => (
    message.role !== 'system' && isVisibleChatMessage(message)
);
