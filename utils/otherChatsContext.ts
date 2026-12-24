/**
 * 角色在別處聊過的（2026-12-24，Liora：角色在角色私聊裡記得見面的事，見面時卻不記得角色私聊，「不能等同於失憶」）。
 *
 * 私聊（chatPrompts）一直帶兩段：「你私下跟別人聊的 · 用戶不在場」（角色私聊，utils/pairContext.ts）和
 * 「你親歷的近期群聊」（utils/recentGroupContext.ts）。見面、電話以前都沒帶，只能靠記憶宮殿碰運氣——
 * 角色私聊要聊滿一大段或停 3 小時才寫進宮殿，剛交代完的事見面時完全看不到。這裡把同一份給見面、電話、群聊：
 * - 見面（一對一內建、感知開場、自訂預設、多人每位各帶自己的）、電話：兩段都帶；
 * - 群聊：每位成員帶自己的角色私聊（群裡的話它本來就看得到）。
 * 演的那場沒帶記憶就不帶（plans/meeting-merge.md 7.3）。字跟私聊同一份，只有近期群聊「在哪裡被問起」那兩個詞照場合換。
 */
import type { CharacterProfile, GroupProfile, UserProfile } from '../types';
import { DB } from './db';
import { loadPairContextText } from './pairContext';
import { loadRecentGroupContext, type GroupContextScene } from './recentGroupContext';

export interface OtherChatsBlocks {
    /** 你私下跟別人聊的（角色私聊） */
    pair: string;
    /** 你親歷的近期群聊 */
    group: string;
}

export const EMPTY_OTHER_CHATS: OtherChatsBlocks = { pair: '', group: '' };

/** 接起來放進提示詞：群聊在前、角色私聊在後（跟私聊易變段同一個順序） */
export const otherChatsText = (blocks: OtherChatsBlocks | null | undefined): string =>
    blocks ? `${blocks.group}${blocks.pair}` : '';

/**
 * 讀這個角色別處聊過的。char 給線視圖（見面、電話用的那份）：近期群聊照它認識的卡分你是誰。
 * groups 沒給就讀資料庫；pairOnly＝只要角色私聊（群聊用）。出錯回空的，不擋這一輪。
 */
export async function loadOtherChats(
    char: CharacterProfile,
    userProfile: UserProfile,
    opts: { scene: Exclude<GroupContextScene, 'chat'>; groups?: GroupProfile[]; pairOnly?: boolean; realNow?: number },
): Promise<OtherChatsBlocks> {
    const pairPromise = loadPairContextText(char, opts.realNow !== undefined ? { realNow: opts.realNow } : {});
    if (opts.pairOnly) return { pair: await pairPromise, group: '' };
    const groupPromise = (async () => {
        const groups = opts.groups ?? await DB.getGroups().catch(() => [] as GroupProfile[]);
        if (!groups.some(g => g.members.includes(char.id))) return '';
        return loadRecentGroupContext({ char, userProfile, groups, scene: opts.scene });
    })().catch(() => '');
    const [pair, group] = await Promise.all([pairPromise, groupPromise]);
    return { pair, group };
}
