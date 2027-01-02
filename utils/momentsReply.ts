import { ALT_RECOGNITION_RULE, altAuthorRule, altReplyNote, altSecretNames, maskNames, outsAlt } from './charAlt';
import type { APIConfig, CharacterProfile, MomentComment, MomentPost } from '../types';
import { ContextBuilder } from './context';
import { resolveCharacterChatApi } from './characterApi';
import { resolveMomentsApi } from './apiCenter';
import { safeResponseJson, extractContent } from './safeApi';
import { actorDisplayName, USER_ID, type FriendGraph } from './momentsPool';
import { distinctPersonaNote } from './personaSpeaker';
import { addMomentComment } from './momentsStore';
import { MOMENTS_VOICE_RULE } from './momentsVoice';

import { withApiCallMeta } from './apiCallLog';
import { bondNoteFor, type BondCounterpart } from './bond/scene';

/** 羈絆的關係底線（友情、親情）：貼文、留言裡出現的你或角色，跟這個角色是友情／親情線的（plans/bond-batch1.md 2.2） */
function bondTail(char: CharacterProfile, actors: MomentPost['author'][], nameOf: (c: { actor: MomentPost['author'] }) => string): string {
    const others: BondCounterpart[] = actors.flatMap((a): BondCounterpart[] => {
        if (a.kind === 'user') return [{ kind: 'user', key: a.personaKey, name: nameOf({ actor: a }) }];
        if (a.kind === 'character' && a.id) return [{ kind: 'char', id: a.id, name: nameOf({ actor: a }) }];
        return [];
    });
    const note = bondNoteFor(char, others);
    return note ? `\n\n${note}` : '';
}
/** 作者決定不回這則留言時輸出的標記。 */
export const MOMENT_SKIP_TOKEN = '[[SKIP]]';
export const isMomentSkip = (text: string): boolean => /\[\[\s*SKIP\s*\]\]/i.test(text);

/**
 * 有人在角色的貼文底下留言 → 作者回一句：用戶留言時馬上排（朋友圈頁）；配角留言時由第二批的自動化排
 * （utils/momentsAutoRuntime.ts，延遲照「作者回覆配角留言延遲」）。
 * 設計見 plans/moments-pool-design.md「生成與互動」。
 */

/** 作者回覆的提示詞（接在角色設定後面）。 */
export function buildAuthorReplyPrompt(params: {
    authorName: string;
    userName: string;
    post: Pick<MomentPost, 'content' | 'images'>;
    /** 作者自己看得到的留言，已經換成「名字: 內容」逐行 */
    thread: string;
    userComment: string;
    /** 用戶這則是回覆誰的（回覆作者自己時不用說） */
    replyingToName?: string;
    /** 留言的是你用別的身份（作者只在群裡見過或不認識的人）：換掉「延續你們的關係」那句，並附上是不同人的提醒 */
    personaNote?: string;
    commenterRelation?: 'seen' | 'stranger';
    /** 作者是小號，或留言的是小號：別點破（utils/charAlt.ts） */
    altNote?: string;
}): string {
    const { authorName, userName, post, thread, userComment, replyingToName, personaNote, commenterRelation, altNote } = params;
    const relationLine = commenterRelation === 'seen'
        ? `${userName}是你在群裡見過的人，不熟；照群友的分寸回，不要客套。`
        : commenterRelation === 'stranger'
            ? `你不認識${userName}；照你面對陌生人留言的樣子回。`
            : '延續你們的關係和最近聊過的事，不要客套。';
    const photos = post.images.length ? `（配了 ${post.images.length} 張照片）` : '';
    return `你（${authorName}）在朋友圈發了一篇動態${photos}：
「${post.content || '（只有照片）'}」

底下目前的留言：
${thread || '（還沒有別人留言）'}

${userName}剛剛${replyingToName ? `回覆了${replyingToName}` : '在底下留言'}：「${userComment}」

用你平常的口吻回${userName}這則留言，像真的在朋友圈回留言。${relationLine}${personaNote ? `\n${personaNote}` : ''}${altNote ? `\n${altNote}` : ''}
${MOMENTS_VOICE_RULE}不是每則留言都得回：以你的性格這則會已讀不回的，只輸出 ${MOMENT_SKIP_TOKEN}。
只輸出回覆內容本身，不要帶名字、不要加引號。`;
}

/** 模型輸出收尾：去掉名字前綴、引號、多餘空行，太長截斷。 */
export function cleanMomentReply(raw: string, authorName: string): string {
    let text = raw.trim().replace(/^```[a-z]*\n?|```$/gi, '').trim();
    const prefix = new RegExp(`^(?:${authorName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|我)\\s*[:：]\\s*`);
    text = text.replace(prefix, '').replace(/^[「『"“]|[」』"”]$/g, '').trim();
    text = text.split(/\n+/).map(s => s.trim()).filter(Boolean).join(' ');
    return text.slice(0, 200);
}

/**
 * 生成作者回覆並寫進貼文。失敗只記日誌（留言本身已經落地，回覆沒來不影響）。
 * delayMs：假裝作者過一會兒才看到，比較像真的。
 */
export async function replyAsAuthor(params: {
    char: CharacterProfile;
    post: MomentPost;
    userComment: MomentComment;
    userName: string;
    apiConfig: APIConfig;
    characters: CharacterProfile[];
    delayMs?: number;
    /** 帶身份資料的好友圖：你用別的身份留的言用那張卡的名字（多身份隔離 2a）。userName 此時是作者認識的那個你 */
    graph?: FriendGraph;
}): Promise<void> {
    const { char, post, userComment, userName, apiConfig, characters, delayMs = 0, graph } = params;
    // 朋友圈槽設了就用它，沒設照角色自己的對話模型 → 主 API
    const api = resolveMomentsApi(apiConfig, resolveCharacterChatApi(char, apiConfig));
    if (!api.baseUrl || !api.apiKey) return;
    const { nameOf, personaNote, relationOf } = personaNaming(char.id, userName, characters, graph);
    const thread = post.comments
        .filter(c => c.id !== userComment.id)
        .map(c => `${c.actor.id === char.id ? '你' : nameOf(c)}: ${c.content}`)
        .join('\n');
    const replyTarget = userComment.replyTo ? post.comments.find(c => c.id === userComment.replyTo) : undefined;
    const replyingToName = replyTarget && replyTarget.actor.id !== char.id ? nameOf(replyTarget) : undefined;
    // 留言的人不一定是用戶：第二批裡作者也會回配角的留言
    const commenterName = userComment.actor.id === USER_ID && !graph ? userName : nameOf(userComment);
    const prompt = buildAuthorReplyPrompt({
        authorName: char.name, userName: commenterName, post, thread, userComment: userComment.content, replyingToName,
        personaNote: personaNote(), commenterRelation: relationOf(userComment.actor),
        altNote: [
            char.altOf ? altReplyNote(char.name) : '',
            characters.find(c => c.id === userComment.actor.id)?.altOf ? ALT_RECOGNITION_RULE : '',
        ].filter(Boolean).join('\n') || undefined,
    }) + bondTail(char, [userComment.actor, ...(replyTarget ? [replyTarget.actor] : [])], nameOf);
    try {
        if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));
        const response = await fetch(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, withApiCallMeta({
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${api.apiKey}` },
            body: JSON.stringify({
                model: api.model,
                messages: [{ role: 'system', content: ContextBuilder.buildRoleSettingsContext(char) }, { role: 'user', content: prompt }],
                temperature: 0.9,
            }),
        }, { appName: '朋友圈', charId: char.id, charName: char.name, purpose: '朋友圈回覆留言' }));
        if (!response.ok) throw new Error(`API 返回 ${response.status}`);
        const reply = cleanMomentReply(extractContent(await safeResponseJson(response)) || '', char.name);
        // 角色選擇已讀不回（高冷的人不會每則都回）
        if (!reply || isMomentSkip(reply)) return;
        // 把小號（作者自己，或留言的那位）的本人叫出來了：這句不貼
        if (outsAlt(reply, [post.author, userComment.actor], characters)) return;
        await addMomentComment(post.id, { kind: 'character', id: char.id, name: char.name }, reply, userComment.id);
    } catch (e) {
        console.warn(`[Moments] ${char.name} 回覆留言失敗`, e);
    }
}

/**
 * 貼文底下出現的你用哪個名字，以及「那是別人」的提醒（先把名字都叫過一輪再取 personaNote）。
 * 沒帶身份資料的好友圖就跟以前一樣：你一律叫 userName。
 */
function personaNaming(
    charId: string,
    userName: string,
    characters: Array<Pick<CharacterProfile, 'id' | 'name'>>,
    graph?: FriendGraph,
) {
    const others: string[] = [];
    const relationOf = (actor: MomentComment['actor']): 'seen' | 'stranger' | undefined => {
        if (actor.kind !== 'user' || !graph?.personaRelation) return undefined;
        const rel = graph.personaRelation(charId, actor.personaKey);
        return rel === 'main' ? undefined : rel;
    };
    const nameOf = (c: Pick<MomentComment, 'actor'>) => {
        const name = actorDisplayName(c.actor, characters, userName, graph);
        if (relationOf(c.actor)) others.push(name);
        return name;
    };
    return { nameOf, relationOf, personaNote: () => distinctPersonaNote(others, userName, '朋友圈裡') };
}

/** 用戶這則留言該不該觸發作者回覆：貼文是角色發的、留言是用戶的。 */
export function shouldAuthorReply(post: Pick<MomentPost, 'author'>, comment: Pick<MomentComment, 'actor'>): boolean {
    return post.author.kind === 'character' && comment.actor.id === USER_ID;
}

/** 角色在別人的貼文底下留言的提示詞（查手機的軌跡 Moments「讓 TA 留言」）。 */
export function buildCharCommentPrompt(params: {
    charName: string;
    authorName: string;
    post: Pick<MomentPost, 'content' | 'images'>;
    thread: string;
    /** 貼文或留言裡有你用別的身份出現：提醒那是不同的人 */
    personaNote?: string;
    /** 貼文或留言裡有小號：「認出要有證據」 */
    strangerRule?: string;
    /** 發文的角色跟它不是朋友（公開貼文，路過滑到的） */
    authorIsStranger?: boolean;
}): string {
    const { charName, authorName, post, thread, personaNote, strangerRule, authorIsStranger } = params;
    const photos = post.images.length ? `（配了 ${post.images.length} 張照片）` : '';
    return `你（${charName}）在朋友圈滑到${authorName}發的動態${photos}：
「${post.content || '（只有照片）'}」

底下目前的留言：
${thread || '（還沒有人留言）'}

用你平常的口吻在底下留一句言，像真的在朋友圈留言。${authorIsStranger ? `你不認識${authorName}，是路過滑到的；照你看到陌生人貼文的樣子留。` : `從你和${authorName}的關係出發，不要客套。`}${personaNote ? `\n${personaNote}` : ''}${strangerRule ? `\n${strangerRule}` : ''}
${MOMENTS_VOICE_RULE}
只輸出留言內容本身，不要帶名字、不要加引號。`;
}

/** 貼文或底下的留言有小號時，給留言的人的規則；沒有就不帶 */
export function altRuleFor(post: Pick<MomentPost, 'author' | 'comments'>, characters: Array<Pick<CharacterProfile, 'id' | 'name' | 'altOf'>>): string | undefined {
    const isAlt = (id: string | undefined) => !!characters.find(c => c.id === id)?.altOf;
    const author = characters.find(c => c.id === post.author.id);
    if (author?.altOf) return `${altAuthorRule(author.name)}${ALT_RECOGNITION_RULE}`;
    return post.comments.some(c => isAlt(c.actor.id)) ? ALT_RECOGNITION_RULE : undefined;
}

/** 發文的角色是不是它不認識的人：不是朋友、也不是自己的小號（或小號的本人） */
function isStrangerAuthor(char: CharacterProfile, author: MomentPost['author'], characters: CharacterProfile[], graph?: FriendGraph): boolean {
    if (!graph || author.kind === 'user' || !author.id) return false;
    const owner = characters.find(c => c.id === author.id)?.altOf || author.id;
    return owner !== (char.altOf || char.id) && !graph.areFriends(char.id, author.id);
}

/** 讓角色在某篇貼文底下留一句言；成功回傳 true。 */
export async function commentAsCharacter(params: {
    char: CharacterProfile;
    post: MomentPost;
    userName: string;
    apiConfig: APIConfig;
    characters: CharacterProfile[];
    /** 同 replyAsAuthor：userName 是這個角色認識的那個你 */
    graph?: FriendGraph;
}): Promise<boolean> {
    const { char, post, userName, apiConfig, characters, graph } = params;
    // 朋友圈槽設了就用它，沒設照角色自己的對話模型 → 主 API
    const api = resolveMomentsApi(apiConfig, resolveCharacterChatApi(char, apiConfig));
    if (!api.baseUrl || !api.apiKey) throw new Error('沒有可用的 API');
    const { nameOf, personaNote } = personaNaming(char.id, userName, characters, graph);
    // 發文的是小號：貼文、前面的留言裡寫到本人的地方換成「某人」
    const hide = (text: string) => maskNames(text, altSecretNames(post.author.id, characters));
    const thread = hide(post.comments.map(c => `${c.actor.id === char.id ? '你' : nameOf(c)}: ${c.content}`).join('\n'));
    const authorName = post.author.id === char.id ? '你自己' : nameOf({ actor: post.author });
    const response = await fetch(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, withApiCallMeta({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${api.apiKey}` },
        body: JSON.stringify({
            model: api.model,
            messages: [
                { role: 'system', content: ContextBuilder.buildRoleSettingsContext(char) },
                { role: 'user', content: buildCharCommentPrompt({
                    charName: char.name, authorName, post: { ...post, content: hide(post.content) }, thread, personaNote: personaNote(),
                    authorIsStranger: isStrangerAuthor(char, post.author, characters, graph),
                    strangerRule: altRuleFor(post, characters),
                }) + bondTail(char, [post.author], nameOf) },
            ],
            temperature: 0.9,
        }),
    }, { appName: '朋友圈', charId: char.id, charName: char.name, purpose: '朋友圈留言' }));
    if (!response.ok) throw new Error(`API 返回 ${response.status}`);
    const text = cleanMomentReply(extractContent(await safeResponseJson(response)) || '', char.name);
    if (!text || outsAlt(text, [post.author], characters)) return false;
    return !!(await addMomentComment(post.id, { kind: 'character', id: char.id, name: char.name }, text));
}
