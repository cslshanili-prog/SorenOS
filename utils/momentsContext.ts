import type { CharacterProfile, GroupProfile, MomentPost, PhoneContact, UserProfile } from '../types';
import { DB } from './db';
import { actorDisplayName, buildFriendGraph, momentFeedFor, visibleComments, visibleLikes, type FriendGraph } from './momentsPool';
import { buildPersonaKnowledge } from './momentsPersona';
import { distinctPersonaNote } from './personaSpeaker';
import { makeChatClock } from './dateStoryTime';
import { resolveCharTimeZone } from './timezone';
import { calendarParts, resolveCharCalendar } from './worldCalendar';
import { resolveTimeAwareness } from './timeAwareness';
import { getRegisteredCharacter } from './charNameRegistry';

/**
 * 私聊 prompt 的「最近的朋友圈」（路線圖第 6 項第二批）：角色看得到的最近幾篇，加上它自己在上面的互動，
 * 讓角色聊天時接得上「你昨天發的那張照片」。放在易變段；主動消息雲端打包（fire_pack）不帶。
 *
 * chatPrompts 位於 utils 層、拿不到 OSContext 的角色清單（朋友關係要用），
 * 由 OSContext 在清單變化時登記到這裡——跟 utils/charNameRegistry.ts 同一個做法。
 */

type GraphChar = Pick<CharacterProfile, 'id' | 'name' | 'chatBlock' | 'groupId' | 'relationships' | 'altOf' | 'altUserFriend' | 'knowsNobody'> & { phoneState?: { contacts?: PhoneContact[] } };

let registered: { characters: GraphChar[]; graph: FriendGraph } | null = null;
let lastInputs: Parameters<typeof setMomentsGraphInputs> | null = null;

/** 劇情的同場名單變了（utils/storySceneRegistry.ts）：照上次登記的資料把好友關係重算一次 */
export function refreshMomentsGraph(): void {
    if (lastInputs) setMomentsGraphInputs(...lastInputs);
}

export function setMomentsGraphInputs(
    characters: GraphChar[],
    personas?: { profileBase: UserProfile; groups: Array<Pick<GroupProfile, 'id' | 'members'>> },
): void {
    lastInputs = [characters, personas];
    const slimChars = characters.map(c => ({
        id: c.id, name: c.name, groupId: c.groupId, chatBlock: c.chatBlock, phoneState: { contacts: c.phoneState?.contacts },
        relationships: c.relationships, altOf: c.altOf, altUserFriend: c.altUserFriend, knowsNobody: c.knowsNobody,
    }));
    const knowledge = personas ? buildPersonaKnowledge(personas.profileBase, slimChars, personas.groups) : undefined;
    registered = { characters: slimChars, graph: buildFriendGraph(slimChars, knowledge) };
}

export const MOMENTS_CONTEXT_WINDOW_MS = 3 * 24 * 3600_000;
export const MOMENTS_CONTEXT_MAX_POSTS = 5;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
const pad2 = (n: number) => String(n).padStart(2, '0');
const stamp = (ts: number) => {
    const d = new Date(ts);
    return `${d.getMonth() + 1}/${d.getDate()} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
};

/** 每篇前面標的時間；回 null＝不標 */
export type MomentStamp = ((ts: number) => string) | null;

/**
 * 每篇前面的時間照看的人那條線（2026-12-31，時間收尾）：跟私聊記錄的時間戳同一套——
 * 私聊設了時間就照私聊的時鐘換算（時間停著時每篇都會變成同一刻，不標）、照角色那邊的時區、世界曆法寫月日；
 * 時間感知粗略只標月日、不知道不標。貼文池是現實時間的，「最近三天」照舊照現實挑。
 * 私聊沒設時間、角色跟設備同一個時區、不在架空曆法的世界、精確那檔時，跟以前一字不差。
 */
export function momentStampFor(char: Parameters<typeof makeChatClock>[0] & Parameters<typeof resolveTimeAwareness>[0], realNow = Date.now()): MomentStamp {
    const level = resolveTimeAwareness(char);
    if (level === 'none') return null;
    const clock = makeChatClock(char, realNow);
    if (clock?.frozen) return null;
    const tz = resolveCharTimeZone(char as CharacterProfile, new Date(realNow));
    const timeline = resolveCharCalendar(char as CharacterProfile);
    return (ts: number) => {
        const p = calendarParts(clock ? clock.map(ts) : ts, tz, timeline);
        return level === 'coarse' ? `${p.month}/${p.day}` : `${p.month}/${p.day} ${pad2(p.hour)}:${pad2(p.minute)}`;
    };
}

/** 純函數：把角色看得到的最近幾篇整理成一段提示詞；沒有就回空字串。 */
export function buildMomentsContextForChar(params: {
    charId: string;
    posts: MomentPost[];
    characters: GraphChar[];
    graph: FriendGraph;
    userName: string;
    now: number;
    /** 每篇前面的時間（momentStampFor）；不給照設備的時間標月日時分，給 null 不標 */
    stampOf?: MomentStamp;
}): string {
    const { charId, posts, characters, graph, userName, now } = params;
    const stampOf = params.stampOf === undefined ? stamp : params.stampOf;
    const recent = momentFeedFor(charId, posts, graph)
        .filter(p => now - p.createdAt <= MOMENTS_CONTEXT_WINDOW_MS)
        .slice(0, MOMENTS_CONTEXT_MAX_POSTS);
    if (recent.length === 0) return '';
    // 你用別的身份出現的（公開貼文、或留在它貼文底下的言）：用那張卡的名字，最後提醒那是另一個人
    const otherPersonaNames: string[] = [];
    const nameOf = (actor: MomentPost['author']) => {
        if (actor.id === charId) return '你';
        const name = actorDisplayName(actor, characters, userName, graph);
        if (actor.kind === 'user' && graph.personaRelation && graph.personaRelation(charId, actor.personaKey) !== 'main') otherPersonaNames.push(name);
        return name;
    };
    const lines = recent.map(p => {
        const who = p.author.id === charId ? '你發的' : `${nameOf(p.author)}發的`;
        const photos = p.images.length ? `（${p.images.length} 張照片）` : '';
        const likes = visibleLikes(charId, p, graph).map(l => nameOf(l.actor));
        const comments = visibleComments(charId, p, graph).slice(-3).map(c => `${nameOf(c.actor)}：${clip(c.content, 40)}`);
        const extra = [
            likes.length ? `讚：${likes.join('、')}` : '',
            comments.length ? `留言：${comments.join('／')}` : '',
        ].filter(Boolean).join('；');
        return `- ${stampOf ? `[${stampOf(p.createdAt)}] ` : ''}${who}${photos}：「${clip(p.content || '（只有照片）', 80)}」${extra ? `（${extra}）` : ''}`;
    });
    const personaNote = distinctPersonaNote(otherPersonaNames, userName, '朋友圈裡');
    return `\n### 【最近的朋友圈】\n（你滑朋友圈看到的最近幾篇，還有大家在上面的互動，「你」就是你自己。聊天時自然想得起來就好，不用主動逐條提起。）${personaNote ? `\n${personaNote}` : ''}\n${lines.join('\n')}\n`;
}

/**
 * chatPrompts 用：讀池子、套登記的朋友關係。還沒登記（例如測試環境）就回空字串。
 * `viewer` 給這次聊天那條線上的樣子（時間照那條線的私聊時鐘標）；不給照登記表裡的角色（主線）。
 */
export async function getMomentsContextForChar(charId: string, userName: string, viewer?: CharacterProfile): Promise<string> {
    if (!registered) return '';
    const posts = await DB.getAllMomentPosts();
    if (posts.length === 0) return '';
    const now = Date.now();
    const char = viewer ?? getRegisteredCharacter<CharacterProfile>(charId);
    return buildMomentsContextForChar({ charId, posts, ...registered, userName, now, ...(char ? { stampOf: momentStampFor(char, now) } : {}) });
}
