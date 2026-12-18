/// <reference lib="webworker" />
/**
 * 見面生成中那則的預設正則在這裡跑（utils/dateLiveRegex.ts）。這個檔只接線。
 * 只碰得到 utils/meetingPreset/regex.ts（巨集、種子），沒有 DOM、沒有資料庫。
 */
import { createLiveRegexCore, type LiveRegexReply, type LiveRegexRequest } from './dateLiveRegex';

const handle = createLiveRegexCore((reply: LiveRegexReply) => (self as any).postMessage(reply));
self.onmessage = (event: MessageEvent<LiveRegexRequest>) => handle(event.data);
