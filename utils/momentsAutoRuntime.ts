import type { APIConfig, CharacterProfile, GroupProfile, MomentPost, UserProfile } from '../types';
import { DB } from './db';
import { safeResponseJson, extractContent, extractJson } from './safeApi';
import { normalizeMomentsSettings, canAutoPost, isReactorOn, postIntervalFor } from './momentsSettings';
import { isOnStage, isSupporting } from './castRole';
import { altSecretNames, maskNames, outsAlt } from './charAlt';
import { resolveMomentsApi } from './apiCenter';

/** 同一個人的本人和小號（互相不去對方的貼文底下互動） */
const sameOwner = (c: CharacterProfile, otherId: string | undefined, all: CharacterProfile[]): boolean => {
    if (!otherId || c.id === otherId) return false;
    const other = all.find(x => x.id === otherId);
    const root = (x: CharacterProfile | undefined) => x?.altOf || x?.id;
    return !!other && root(c) === root(other);
};
import { actorDisplayName, actorFor, buildFriendGraph, canViewMoment, type FriendGraph } from './momentsPool';
import { buildPersonaKnowledge } from './momentsPersona';
import { resolveUserProfileForChar } from './userPersona';
import { addMomentComment, toggleMomentLike } from './momentsStore';
import {
    buildBatchCommentPrompt, enqueueJobs, nextPostDueAt, parseBatchComments, planAuthorReply, planReactions,
    planAfterPostFailure, POST_MAX_ATTEMPTS, readPostFailures, readPostSchedule, reconcilePostSchedule, spreadBatchComments, takeDueJobs,
    writePostFailures, writePostSchedule, type MomentJob,
} from './momentsAuto';
import { generateCharacterMoment } from './momentsGenerate';
import { altRuleFor, replyAsAuthor } from './momentsReply';
import { characterVoice, relationToAuthor } from './momentsVoice';

import { withApiCallMeta } from './apiCallLog';
import { sceneBondNote } from './bond/scene';
/**
 * 朋友圈第二批的執行層：OSContext 在 App 開著時每分鐘調一次 runMomentsAutomation，
 * 新貼文發出來時調 scheduleReactionsForPost。純邏輯在 utils/momentsAuto.ts。
 * 生成失敗只記日誌；自動發文失敗的人往後推 30 分鐘，連續失敗 3 次就跳過這一篇、照平常的間隔排下一篇
 * （planAfterPostFailure），免得 API 掛了一直重試燒額度。
 */

export interface MomentsRuntimeContext {
    characters: CharacterProfile[];
    userProfile: UserProfile;
    apiConfig: APIConfig;
    /** 身份資料：同一世界裡不同身份卡是不同的人（見 plans/multi-persona-isolation-design.md）。不給就跟以前一樣。 */
    userProfileBase?: UserProfile;
    groups?: GroupProfile[];
}

function graphFor(ctx: MomentsRuntimeContext): FriendGraph {
    const knowledge = ctx.userProfileBase
        ? buildPersonaKnowledge(ctx.userProfileBase, ctx.characters, ctx.groups || [])
        : undefined;
    return buildFriendGraph(ctx.characters, knowledge);
}


/** 新貼文 → 看得到的角色各擲一次按讚、留言的骰子，排進待辦（主角、配角各一組機率）。 */
export function scheduleReactionsForPost(post: MomentPost, ctx: MomentsRuntimeContext): number {
    const settings = normalizeMomentsSettings(ctx.userProfile.momentsSettings);
    if ([settings.likeProbability, settings.commentProbability, settings.supportingLikeProbability, settings.supportingCommentProbability].every(p => p <= 0)) return 0;
    const graph = graphFor(ctx);
    const jobs = planReactions({
        post, graph, settings, now: Date.now(),
        candidates: [
            // 下戲的配角不自己按讚留言（utils/castRole.ts）
            // 本人不去自己小號的貼文底下互動，小號也不去本人的（除非你冒充；關係線第 7 批）
            ...ctx.characters.filter(c => isOnStage(c) && isReactorOn(settings, c) && !sameOwner(c, post.author.id, ctx.characters))
                .map(c => ({ id: c.id, kind: isSupporting(c) ? 'supporting' as const : 'character' as const })),
        ],
    });
    enqueueJobs(jobs);
    return jobs.length;
}

let running = false;

/** 跑一輪：先做到期的待辦，再看有沒有人該自動發文（一輪最多發一篇）。 */
export async function runMomentsAutomation(ctx: MomentsRuntimeContext): Promise<void> {
    if (running) return;
    running = true;
    try {
        for (const job of takeDueJobs(Date.now())) {
            try {
                await executeJob(job, ctx);
            } catch (e) {
                console.warn('[Moments] 自動互動失敗', job.type, e);
            }
        }
        await maybeAutoPost(ctx);
    } finally {
        running = false;
    }
}

async function maybeAutoPost(ctx: MomentsRuntimeContext): Promise<void> {
    const settings = normalizeMomentsSettings(ctx.userProfile.momentsSettings);
    if (!settings.autoPostEnabled) return;
    // 私聊拉黑中的角色不自動發：用戶看不到，白花 API
    const posterIds = ctx.characters.filter(c => !c.chatBlock && isOnStage(c) && canAutoPost(settings, c)).map(c => c.id);
    const now = Date.now();
    // 配角用配角那組間隔（長一點，Liora 2026-11-26）
    const intervalOf = (id: string) => postIntervalFor(settings, isSupporting(ctx.characters.find(c => c.id === id) || {}));
    const { schedule, due } = reconcilePostSchedule(readPostSchedule(), posterIds, now, intervalOf);
    if (due.length === 0) { writePostSchedule(schedule); return; }
    const posterId = due[0];
    // 先把下一次排好再生成：生成要十幾秒，這段時間裡再被觸發也不會重複發
    schedule[posterId] = nextPostDueAt(now, intervalOf(posterId));
    writePostSchedule(schedule);
    try {
        const recent = (await DB.getAllMomentPosts()).filter(p => p.author.id === posterId).slice(0, 5);
        const char = ctx.characters.find(c => c.id === posterId);
        if (char) await generateCharacterMoment({ char, apiConfig: ctx.apiConfig, recent, source: 'auto', userProfileBase: ctx.userProfileBase });
        const failures = readPostFailures();
        if (failures[posterId]) { delete failures[posterId]; writePostFailures(failures); }
    } catch (e) {
        const failures = readPostFailures();
        const plan = planAfterPostFailure(failures[posterId] || 0, Date.now(), intervalOf(posterId));
        if (plan.skipped) console.warn(`[Moments] 自動發文連續 ${POST_MAX_ATTEMPTS} 次失敗，這篇跳過，照平常的間隔排下一篇`, posterId, e);
        else console.warn(`[Moments] 自動發文失敗（第 ${plan.failures} 次），30 分鐘後再試`, posterId, e);
        if (plan.failures) failures[posterId] = plan.failures; else delete failures[posterId];
        writePostFailures(failures);
        const again = readPostSchedule();
        again[posterId] = plan.dueAt;
        writePostSchedule(again);
    }
}

async function executeJob(job: MomentJob, ctx: MomentsRuntimeContext): Promise<void> {
    const post = await DB.getMomentPost(job.postId);
    if (!post) return;
    const graph = graphFor(ctx);
    const userName = ctx.userProfile.name || '用戶';
    const settings = normalizeMomentsSettings(ctx.userProfile.momentsSettings);
    // 排進待辦之後才下戲、才關掉「按讚留言」的也不做了
    const canAct = (id: string) => {
        const char = ctx.characters.find(c => c.id === id);
        return !!char && canViewMoment(id, post, graph) && isOnStage(char) && isReactorOn(settings, char);
    };

    if (job.type === 'like') {
        if (!canAct(job.actorId) || post.likes.some(l => l.actor.id === job.actorId)) return;
        await toggleMomentLike(post.id, actorFor(job.actorId, ctx.characters, userName)!);
        return;
    }

    if (job.type === 'commentBatch') {
        const actorIds = job.actorIds.filter(id => canAct(id) && !post.comments.some(c => c.actor.id === id));
        // 一批人一起留言只打一次：朋友圈槽設了用它，沒設用主 API
        const api = resolveMomentsApi(ctx.apiConfig, ctx.apiConfig);
        if (actorIds.length === 0 || !api.baseUrl || !api.apiKey) return;
        const nameOf = (id: string) => actorFor(id, ctx.characters, userName)?.name || '';
        // 發文的是小號：死黨的人設、前面的留言裡寫到本人的地方一律換成「某人」，寫留言的模型看不到本人是誰
        const secret = altSecretNames(post.author.id, ctx.characters);
        const commenters = actorIds.map(id => {
            const char = ctx.characters.find(c => c.id === id);
            // 挑講個性、說話方式的句子，不再只截開頭（見 utils/momentsVoice.ts）
            // 小號（關係線第 7 批）：口吻照本人，但會刻意換個樣子；這句只給寫留言的模型看，其他人不知道
            const owner = char?.altOf ? ctx.characters.find(c => c.id === char.altOf) : undefined;
            const brief = owner ? `${maskNames(characterVoice(owner), altSecretNames(id, ctx.characters))}（這是某人開的小號，別人不知道是誰；用小號時口吻會刻意跟平常不同，不會露餡）`
                : char ? characterVoice(char) : '';
            // 你用別的身份發的：對它來說是群裡見過的人或陌生人，不套它跟主身份的關係
            const personaRel = post.author.kind === 'user' && graph.personaRelation ? graph.personaRelation(id, post.author.personaKey) : 'main';
            const relation = personaRel === 'seen' ? '在群裡見過，不熟'
                : personaRel === 'stranger' ? '不認識的人'
                : relationToAuthor({ commenterId: id, authorId: post.author.id, characters: ctx.characters, authorPersonaKey: post.author.kind === 'user' ? post.author.personaKey : undefined })
                    // 角色公開發的，路過滑到的人跟它沒交情：不寫的話模型會當成大家都認識它
                    || (post.author.kind !== 'user' && post.author.id && !graph.areFriends(id, post.author.id) ? '不認識的人' : '');
            return { id, name: nameOf(id), brief: maskNames(brief, secret), relation: maskNames(relation, secret) };
        });
        const authorName = actorDisplayName(post.author, ctx.characters, userName, graph);
        const thread = post.comments.map(c => `${actorDisplayName(c.actor, ctx.characters, userName, graph)}: ${c.content}`).join('\n');
        // 你發的貼文：提示詞裡的「用戶」就是發文的那個身份
        const promptUserName = post.author.kind === 'user' ? authorName : userName;
        // 羈絆的關係底線：留言的角色跟發文的你／發文的角色是友情、親情線的（plans/bond-batch1.md 2.2）
        const bondNote = sceneBondNote({
            chars: [
                ...commenters.filter(c => c.name).map(c => ({ id: c.id, name: c.name })),
                ...(post.author.kind === 'character' && post.author.id && !commenters.some(c => c.id === post.author.id) ? [{ id: post.author.id, name: authorName }] : []),
            ],
            users: post.author.kind === 'user' ? [{ key: post.author.personaKey || '', name: authorName }] : [],
        });
        const prompt = buildBatchCommentPrompt({
            authorName, post: { ...post, content: maskNames(post.content, secret) }, thread: maskNames(thread, secret), commenters,
            userName: promptUserName, strangerRule: altRuleFor(post, ctx.characters),
        })
            + (bondNote ? `\n\n${bondNote}` : '');
        const response = await fetch(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, withApiCallMeta({
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${api.apiKey}` },
            body: JSON.stringify({ model: api.model, messages: [{ role: 'user', content: prompt }], temperature: 0.9 }),
        }, { appName: '朋友圈', charId: commenters.length === 1 ? commenters[0].id : undefined, charName: commenters.map(c => c.name).filter(Boolean).join('、') || undefined, purpose: '朋友圈批量留言' }));
        if (!response.ok) throw new Error(`API 返回 ${response.status}`);
        const comments = parseBatchComments(extractJson(extractContent(await safeResponseJson(response))), actorIds);
        const spread = spreadBatchComments(post.id, comments, Date.now(), settings.commentIntervalSec);
        // 第一則馬上貼，其餘排進待辦
        const [first, ...rest] = spread;
        enqueueJobs(rest);
        if (first) await executeJob(first, ctx);
        return;
    }

    if (job.type === 'postComment') {
        if (!canAct(job.actorId)) return;
        const actor = actorFor(job.actorId, ctx.characters, userName)!;
        // 小號的貼文底下叫出本人的名字、別名：這則不貼（更新前就排好的也擋）
        if (outsAlt(job.content, [post.author], ctx.characters)) return;
        const comment = await addMomentComment(post.id, actor, job.content, job.replyTo);
        // 配角在主角的貼文底下留言 → 作者過一下回覆（「作者回覆配角留言延遲」；以前是 NPC 留言才回）
        const commenter = ctx.characters.find(c => c.id === job.actorId);
        const author = ctx.characters.find(c => c.id === post.author.id);
        if (comment && commenter && isSupporting(commenter) && author && !isSupporting(author) && post.author.kind === 'character') {
            enqueueJobs([planAuthorReply(post.id, author.id, comment.id, Date.now(), settings.replyToSupportingDelaySec)]);
        }
        return;
    }

    if (job.type === 'reply') {
        const char = ctx.characters.find(c => c.id === job.actorId);
        const target = post.comments.find(c => c.id === job.replyTo);
        if (!char || !target || post.author.id !== char.id) return;
        if (post.comments.some(c => c.replyTo === target.id && c.actor.id === char.id)) return;
        // 你的留言用你留言時那個身份的名字（graph 會換），userName 是作者認識的那個你
        const knownName = ctx.userProfileBase ? resolveUserProfileForChar(ctx.userProfileBase, char).name || userName : userName;
        await replyAsAuthor({ char, post, userComment: target, userName: knownName, apiConfig: ctx.apiConfig, characters: ctx.characters, graph });
    }
}
