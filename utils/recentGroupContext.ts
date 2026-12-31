/**
 * 「你親歷的近期群聊」那一段（以前寫在 chatPrompts 私聊裡，2026-12-24 抽出來給見面、電話也用）：
 * 角色在私聊裡記得群裡的事，見面、講電話時也該記得——不然換個地方就像失憶。
 * 私聊（scene 沒給）送出去的字跟以前一字不差；見面、電話只換「在哪裡被問起」那兩個詞。
 *
 * 每個群單獨取還沒成盒的原文（privateGroupContextWindow），在場的身份、旁觀、群的故事時鐘、
 * 誰是你也認識的人都照私聊那套；成了盒的靠私聊歷史裡的話題盒卡片。
 */
import type { CharacterProfile, GroupProfile, Message, UserProfile } from '../types';
import { DB } from './db';
import { isBlobRef } from './blobRef';
import { privateGroupContextWindow } from './groupChat/topicBoxes';
import { buildGroupOthersKnownNote, membersKnownPeople } from './groupChat/knownPeople';
import { memberVisibleGroupMessages, presentPersonaKeys } from './groupChat/presence';
import { groupClockForGroup, type GroupClock } from './groupChat/groupClock';
import { formatRelativeAge } from './groupChat/relativeTime';
import { personaKeyForChar, personaKeyForGroup } from './userPersona';
import { knowsPersona } from './chatLine';
import { sameIdentityKeys } from './personaLinks';
import { distinctPersonaNote, userSpeakerName } from './personaSpeaker';
import { getCharNameById, getCharRefs, getRegisteredCharacters } from './charNameRegistry';
import { resolveTimeAwareness } from './timeAwareness';
import { calendarStamp, resolveCharCalendar } from './worldCalendar';
import { resolveCharTimeZone } from './timezone';

/**
 * 這個值是「一張圖 / 一段媒體」而不是正文嗎？認三種形態：內嵌 data URL、http(s) 外鏈、
 * blobref 令牌（二進制在 IndexedDB，字段裡只留 `blobref:<id>` 短令牌，見 utils/blobRef.ts）。
 *
 * 令牌尤其要認：它只有 ~28 字，任何按長度截斷的兜底都攔不住它整條溜進 prompt；而發請求時
 * 網絡出口那層（utils/apiBlobRefs.ts）會把請求體裡的令牌統一還原成完整 data URL——
 * 於是一個短短的令牌到了對面就是幾 MB 的 base64，而且每輪對話重發一次。
 */
export const isMediaValue = (value: unknown): boolean => {
    if (typeof value !== 'string') return false;
    const trimmed = value.trim();
    return /^(data:|https?:\/\/)/i.test(trimmed) || isBlobRef(trimmed);
};

// 群活動注入專用：把一條群消息壓成"適合塞進別人私聊背景"的短文本。
// 關鍵：image 消息的 content 是 blobref 令牌或 base64（群裡發圖走 processImage 壓成 JPEG，
// 單張幾十 KB），卡片是大段 JSON，emoji 是令牌或圖床 URL——這些原樣內聯進每位成員的私聊 system prompt
// 都是純噪聲，base64 圖片更會把上下文直接撐爆（幾張群圖就能頂到 8w+ 字符，
// 解散群后該角色私聊上下文從 ~10w 掉回 ~3w 即由此而來）。
// 注意：私聊自己的歷史不會有這個問題，buildMessageHistory 把圖片走 image_url 結構化字段、
// 文本里只留 [User sent an image] 標記；這裡只是把同樣的"不要把媒體當文本塞"對齊到群注入。
// 處理方式：只內聯純文本（超長截斷），其餘一律佔位符。
const GROUP_MSG_TEXT_CAP = 500;
export function summarizeGroupMsgContent(m: Message): string {
    const meta = (m.metadata as any) || {};
    switch (m.type) {
        case 'image': return '[圖片]';
        case 'emoji': return '[表情]';
        case 'interaction': return '[戳了戳]';
        // 轉帳保持輕佔位符, 不遷 [[記錄:TRANSFER]] —— 這裡是別人對話的背景敘述, 整片都是
        // [圖片]/[表情] 式短佔位, 混重型 tag 破壞局部一致; 對它的模仿 transferFormat 的
        // BARE_TRANSFER_RE 兜得住。
        case 'transfer': return `[轉帳${meta.amount ?? ''}]`;
        case 'social_card': return `[分享帖子${meta.post?.title ? '：' + meta.post.title : ''}]`;
        case 'chat_forward': return '[轉發的聊天記錄]';
        case 'xhs_card': return '[小紅書筆記]';
        case 'score_card': return meta.scoreCard?.type === 'year_review_card' ? '[年度報告]' : '[評分卡]';
        case 'music_card': return '[分享音樂]';
        case 'mcd_card': return '[麥當勞點餐]';
        case 'html_card': return '[HTML卡片]';
        case 'news_card': return '[新聞卡片]';
        case 'trpg_card': return `[TRPG遊戲片段${meta.trpg?.gameTitle ? '：《' + meta.trpg.gameTitle + '》' : ''}]`;
        case 'novel_card': return `[筆友會小說章節${meta.novel?.bookTitle ? '：《' + meta.novel.bookTitle + '》' : ''}]`;
        case 'world_card': return `[家園生活記錄${meta.worldName ? '：' + meta.worldName : ''}]`;
        case 'sim_card': return `[一段回憶${meta.simCard?.theme ? '：' + meta.simCard.theme : ''}]`;
        case 'phone_card': return `[手機內容${meta.phoneCard?.title ? '：' + meta.phoneCard.title : ''}]`;
        case 'group_topic_card': return `[群聊公共話題盒${meta.groupTopicBox?.title ? '：' + meta.groupTopicBox.title : ''}] ${meta.groupTopicBox?.summary || m.content || ''}`;
        default: {
            const c = typeof m.content === 'string' ? m.content : '';
            // 兜底：任何 data:/http(s) 鏈接、blobref 令牌都不內聯，防止異常/未來新增類型漏網
            // （令牌內聯出去還會在網絡出口被還原成完整 data URL，比原樣漏一個 URL 貴得多）
            if (isMediaValue(c)) return '[媒體]';
            return c.length > GROUP_MSG_TEXT_CAP ? c.slice(0, GROUP_MSG_TEXT_CAP) + '…' : c;
        }
    }
}

/** 在哪裡跟用戶說話：私聊（預設，字跟以前一樣）、見面、電話 */
export type GroupContextScene = 'chat' | 'date' | 'call';

const SCENE_WORDS: Record<GroupContextScene, { askedIn: string; withYou: string }> = {
    chat: { askedIn: '私聊裡', withYou: '正在跟你私聊' },
    date: { askedIn: '見面時', withYou: '正在跟你見面' },
    call: { askedIn: '電話裡', withYou: '正在跟你講電話' },
};

export interface RecentGroupContextArgs {
    char: CharacterProfile;
    userProfile: UserProfile;
    groups: GroupProfile[];
    /** 角色那邊的時區；沒給＝resolveCharTimeZone(char) */
    charTz?: string;
    /** 主動消息的模板（到點才渲染）：不標「約 X 分鐘前」 */
    forFirePack?: boolean;
    scene?: GroupContextScene;
}

/** 這個角色所在的群最近的原文；不在任何群、或群裡沒有它看得到的話就回空字串。出錯回空字串。 */
export async function loadRecentGroupContext(args: RecentGroupContextArgs): Promise<string> {
    const { char, userProfile, groups } = args;
    const charTz = args.charTz ?? resolveCharTimeZone(char);
    const forFirePack = args.forFirePack === true;
    const words = SCENE_WORDS[args.scene ?? 'chat'];
    try {
        const memberGroups = groups.filter(g => g.members.includes(char.id));
        if (memberGroups.length === 0) return '';
        // 你在群裡的身份可能跟這個角色私下認識的不同：那是另一個人（見 plans/multi-persona-isolation-design.md）
        const personaBase = await DB.getUserProfile().catch(() => null);
        const charPersonaKey = personaBase ? personaKeyForChar(personaBase, char) : undefined;
        // 同群其他成員私下認識的人（名字不同就是不同的人），他們說「他／她」時多半指的是自己那位
        const registered = getRegisteredCharacters<CharacterProfile>();
        const groupOthersKnown = personaBase
            ? membersKnownPeople(
                registered.filter(c => c.id !== char.id && memberGroups.some(g => g.members.includes(c.id))),
                personaBase,
            ).filter(p => p.key !== charPersonaKey)
            : [];
        const perGroup = await Promise.all(
            memberGroups.map(g => DB.getGroupMessages(g.id).then(msgs => {
                // 在場的身份（關係線第 5 批）：旁觀中你說的話它都看不到；在場時也藏旁觀那陣子打的
                const present = personaBase ? presentPersonaKeys(personaBase, g, getCharRefs()) : undefined;
                return {
                    groupName: g.name,
                    // 群的故事時鐘（utils/groupChat/groupClock.ts）：這個群的話照群裡的時間標；沒有＝照現實、一字不差
                    groupClock: personaBase ? groupClockForGroup(g, registered, personaBase) : null,
                    groupPersonaKey: personaBase ? (present?.[0] ?? personaKeyForGroup(personaBase, g, getCharRefs())) : undefined,
                    // 還沒成盒的全看得到（熱區＋待整理），成了盒靠私聊裡的話題盒卡片——中間不留空檔
                    cap: privateGroupContextWindow(g),
                    // 已經進入公共話題盒的舊原文不再重複塞進私聊背景；成盒時送達的
                    // group_topic_card 會沿私聊自身的歷史/歸檔鏈繼續被角色感知。
                    msgs: memberVisibleGroupMessages(
                        msgs.filter(m => m.id > (g.archivedThroughMessageId || 0)),
                        !!present && present.length === 0,
                    ),
                };
            }))
        );
        const allGroupMsgs: (Message & { groupName: string; groupPersonaKey?: string; groupClock?: GroupClock | null })[] = [];
        for (const { groupName, groupPersonaKey, groupClock, cap, msgs } of perGroup) {
            for (const m of msgs.slice(-cap)) allGroupMsgs.push({ ...m, groupName, groupPersonaKey, groupClock });
        }
        allGroupMsgs.sort((a, b) => a.timestamp - b.timestamp);
        const recentGroupMsgs = allGroupMsgs;
        if (recentGroupMsgs.length === 0) return '';
        // 發言人標真實名字：匿名成 Member 會讓角色分不清哪句是誰說的、
        // 甚至認不出自己的發言，私聊被問起群裡的事就接不住。
        // 你說的話標那則訊息當時的群身份（沒記就用群現在的身份）；跟這個角色認識的不同就記下來，後面加提醒
        const otherPersonaNames: string[] = [];
        // 它也認識的其他卡（另一條線上的人）不算「不知道關係的別人」；知道是同一個人的小號什麼都不用提
        const knownOtherNames: string[] = [];
        const sameIdentity = personaBase && charPersonaKey ? new Set(sameIdentityKeys(char, personaBase, charPersonaKey)) : new Set<string>();
        const speakerOf = (m: Message & { groupPersonaKey?: string }): string => {
            if (m.role === 'user') {
                const key = (m.metadata?.personaKey as string | undefined) || m.groupPersonaKey;
                const name = userSpeakerName(personaBase, key, userProfile.name);
                if (key && charPersonaKey && key !== charPersonaKey && !sameIdentity.has(key)) {
                    (knowsPersona(char, key) ? knownOtherNames : otherPersonaNames).push(name);
                }
                return name;
            }
            if (m.charId === char.id) return `你（${char.name}）`;
            return getCharNameById(m.charId) || '群友';
        };
        const groupLogStr = recentGroupMsgs.map(m => {
            // 時間戳按角色所在時區讀：同一份 prompt 裡私聊歷史用的就是角色的鐘
            // （下面 buildMessageHistory 走 formatDate(ts, charTz)），群聊這行要是
            // 跟著設備走，紐約角色會看到兩套時間。
            // 群有自己的故事時鐘：時刻照群裡的（時區、曆法跟著群），「多久以前」對著群裡的現在；時間停著就不標
            const gc = m.groupClock;
            const at = gc ? gc.clock.map(m.timestamp) : m.timestamp;
            const dateStr = gc ? calendarStamp(at, gc.tz, gc.timeline) : calendarStamp(m.timestamp, charTz, resolveCharCalendar(char));
            // 「約 X 分鐘前」是相對打包時刻算的，fire_pack 到點渲染時早就不是那個「剛才」了
            // ——角色會把昨天的群聊說成「剛才群裡說晚上一起吃飯」。絕對時間戳留著，角色
            // 自己對著當前時間就能判斷遠近。
            const relativeAge = forFirePack ? '' : ` · ${gc ? formatRelativeAge(at, gc.clock.now) : formatRelativeAge(m.timestamp)}`;
            // 關了時間感知的角色，群裡那幾句也不標時間（私聊歷史同樣不標）
            const groupLevel = gc?.clock.frozen ? 'none' : resolveTimeAwareness(char);
            const stamp = groupLevel === 'none' ? '' : groupLevel === 'coarse' ? `[${dateStr.slice(0, 10)}] ` : `[${dateStr}${relativeAge}] `;
            return `${stamp}[群：${m.groupName}] ${speakerOf(m)}: ${summarizeGroupMsgContent(m)}`;
        }).join('\n');
        const knownOthers = [...new Set(knownOtherNames)].map(n => `「${n}」`).join('、');
        // 只提這段記錄裡真的有說話的成員
        const spokeIds = new Set(recentGroupMsgs.map(m => m.charId));
        const sameIdentityNow = personaBase && charPersonaKey ? new Set(sameIdentityKeys(char, personaBase, charPersonaKey)) : new Set<string>();
        const personaNote = [
            distinctPersonaNote(otherPersonaNames, userProfile.name, '群裡'),
            buildGroupOthersKnownNote(userProfile.name, groupOthersKnown.filter(p => spokeIds.has(p.memberId) && !sameIdentityNow.has(p.key))),
            knownOthers ? `（群裡的${knownOthers}是你也認識的人，你們私下另有一段關係；TA 跟${words.withYou}的「${userProfile.name}」是不同的人，別把兩邊的話和默契混在一起。）` : '',
        ].filter(Boolean).join('\n');
        return `\n### 【群聊背景 · 你親歷的近期群聊】
（以下是你所在群裡最近的真實聊天記錄，按時間排序，發言人已標註；標「你」的就是你自己說的話。這些事你都親身經歷、記得清楚——${words.askedIn}對方問起或話題相關時，自然地接上就好，不要裝作不知道；也不必刻意逐條彙報群裡的動靜。）${personaNote ? `\n${personaNote}` : ''}
${groupLogStr}\n`;
    } catch (e) {
        console.error("Failed to load group context", e);
        return '';
    }
}
