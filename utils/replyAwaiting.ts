/**
 * TA 上次開口之後你又說了話、TA 還沒回完：本機正在寫、雲端還沒送回來、或排著晚點回。
 * 「聊完想一想」靠它判斷聊完了沒：等回覆的時候不算聊完（plans/side-messages-lively.md 第 14 節）。
 */
import { getInstantChatPending, isInstantChatSendInFlight } from './amsgInstantChat';
import { lineScheduleId } from './chatLine';
import { isChatReplyActive } from './chatReplyLock';
import { getPendingDelayedReply } from './delayedReply';
import type { ChatLine } from '../types';

/** replyAt：TA 在這條線上次開口。比它早的待收是舊帳，不算在等 */
export function isReplyAwaited(line: ChatLine, replyAt: number): boolean {
    const id = lineScheduleId(line);
    return isChatReplyActive(line.charId)
        || isInstantChatSendInFlight(id)
        || (getInstantChatPending(id)?.acceptedAt ?? 0) > replyAt
        || (getPendingDelayedReply(id)?.scheduledAt ?? 0) > replyAt;
}
