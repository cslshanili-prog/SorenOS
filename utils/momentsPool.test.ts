import { describe, expect, it } from 'vitest';
import type { MomentActor, MomentPost, PhoneContact, TrajectoryMomentPost } from '../types';
import {
    actorDisplayName, actorFor, addCommentTo, buildFriendGraph, canViewMoment, displayLikeCount, migratedMomentId,
    migrateTrajectoryMoment, momentFeedFor, pendingMigrations, toggleLikeOn, visibleComments, visibleLikes,
} from './momentsPool';

const contact = (patch: Partial<PhoneContact>): PhoneContact => ({ id: `ct-${Math.random()}`, name: 'x', kind: 'real', status: 'friend', ...patch } as PhoneContact);
const char = (id: string, contacts: PhoneContact[] = []) => ({ id, name: id, phoneState: { contacts } });
/** 配角（多半從舊 NPC 搬來）：關係清單寫了誰就算認識誰 */
const supporting = (id: string, targets: string[]) => ({ id, name: id, relationships: targets.map(t => ({ targetId: t })) });
const actor = (id: string, kind: MomentActor['kind'] = 'character'): MomentActor => ({ kind, id, name: id });
const post = (authorId: string, patch: Partial<MomentPost> = {}): MomentPost => ({
    id: `p-${authorId}`, author: actor(authorId, authorId === 'user' ? 'user' : 'character'),
    content: 'hi', images: [], visibility: { mode: 'friends' }, likes: [], comments: [], createdAt: 1, source: 'manual', ...patch,
});

describe('朋友關係', () => {
    const graph = buildFriendGraph([
        char('a', [contact({ linkedCharId: 'b', status: 'friend' })]),
        char('b'),
        char('c', [contact({ linkedCharId: 'a', status: 'blocked' })]),
        // 舊資料：通訊錄綁的是 NPC 的 id，NPC 搬成配角時 id 照舊
        char('d', [contact({ kind: 'npc', linkedNpcId: 'n2', status: 'friend' })]),
        supporting('n1', ['user', 'a']),
        supporting('n2', []),
    ]);

    it('用戶跟所有角色都是朋友，配角也是', () => {
        expect(graph.areFriends('user', 'b')).toBe(true);
        expect(graph.areFriends('n1', 'user')).toBe(true);
        expect(graph.areFriends('user', 'n2')).toBe(true);
    });

    it('角色之間單向就算；拉黑優先', () => {
        expect(graph.areFriends('a', 'b')).toBe(true);
        expect(graph.areFriends('b', 'a')).toBe(true);
        expect(graph.areFriends('b', 'd')).toBe(false);
        expect(graph.areFriends('a', 'c')).toBe(false);
    });

    it('配角：關係清單寫了誰、或對方通訊錄綁了它（舊的 linkedNpcId）', () => {
        expect(graph.areFriends('a', 'n1')).toBe(true);
        expect(graph.areFriends('n1', 'a')).toBe(true);
        expect(graph.areFriends('n2', 'd')).toBe(true);
        expect(graph.areFriends('b', 'n1')).toBe(false);
        expect(graph.areFriends('n1', 'n2')).toBe(false);
        expect(graph.kindOf('n1')).toBe('character');
        expect(graph.kindOf('user')).toBe('user');
    });
});

describe('小號跟你', () => {
    it('小號預設不是你的朋友，你加了才是；小號跟同世界角色照通訊錄', () => {
        const g = buildFriendGraph([char('a'), { ...char('x'), altOf: 'a' }, { ...char('y'), altOf: 'a', altUserFriend: true }]);
        expect(g.areFriends('user', 'x')).toBe(false);
        expect(g.areFriends('user', 'y')).toBe(true);
        expect(g.areFriends('user', 'a')).toBe(true);
        expect(canViewMoment('user', post('x', { visibility: { mode: 'public' } }), g)).toBe(true);
    });
});

describe('角色公開發的貼文只傳到自己的世界', () => {
    const at = (id: string, groupId?: string, patch = {}) => ({ ...char(id), groupId, ...patch });
    const g = buildFriendGraph([
        at('a', 'w1'), at('b', 'w1'), at('c', 'w2'), at('d'), at('e'),
        at('f', 'w2', { relationships: [{ targetId: 'x' }] }),
        // 本人後來搬了世界，小號卡上還留著舊的
        at('x', 'w9', { altOf: 'a' }), at('y', undefined, { altOf: 'd' }),
    ]);
    const open = { visibility: { mode: 'public' as const } };

    it('同世界看得到（小號照本人的世界算）、別的世界看不到、是朋友就看得到、你都看得到', () => {
        const seen = ['a', 'b', 'c', 'd', 'e', 'f', 'user'].filter(id => canViewMoment(id, post('x', open), g));
        expect(seen).toEqual(['a', 'b', 'f', 'user']);
    });
    it('都沒分世界的算同一個', () => {
        expect(['a', 'd', 'e'].filter(id => canViewMoment(id, post('y', open), g))).toEqual(['d', 'e']);
    });
    it('你發的公開貼文照舊誰都看得到', () => {
        expect(['a', 'c', 'd', 'x'].filter(id => canViewMoment(id, post('user', open), g))).toEqual(['a', 'c', 'd', 'x']);
    });
});

describe('誰看得到貼文', () => {
    const graph = buildFriendGraph([char('a', [contact({ linkedCharId: 'b' })]), char('b'), char('c'), { ...char('x'), altOf: 'a' }]);

    it('朋友可見、公開、指定', () => {
        expect(canViewMoment('b', post('a'), graph)).toBe(true);
        expect(canViewMoment('c', post('a'), graph)).toBe(false);
        expect(canViewMoment('a', post('a'), graph)).toBe(true);
        expect(canViewMoment('c', post('a', { visibility: { mode: 'public' } }), graph)).toBe(true);
        const custom = post('a', { visibility: { mode: 'custom', allow: ['c'] } });
        expect(canViewMoment('c', custom, graph)).toBe(true);
        expect(canViewMoment('b', custom, graph)).toBe(false);
        expect(canViewMoment('user', post('x'), graph)).toBe(false);
    });

    it('時間線：只留看得到的，新的在前', () => {
        const feed = momentFeedFor('user', [post('a', { id: '1', createdAt: 1 }), post('x', { id: '2', createdAt: 3 }), post('b', { id: '3', createdAt: 2 })], graph);
        expect(feed.map(p => p.id)).toEqual(['3', '1']);
    });
});

describe('互動（微信式）', () => {
    // x 是 a 的小號，你沒加它：你跟它不是朋友；它的關係清單寫了 a
    const graph = buildFriendGraph([char('a'), char('b'), { ...char('x'), altOf: 'a', relationships: [{ targetId: 'a' }] }]);
    const p = post('a', {
        // 舊資料裡 NPC 的讚是 kind 'npc'，照 id 當角色看
        likes: [{ actor: actor('user', 'user'), at: 1 }, { actor: actor('x', 'npc'), at: 2 }, { actor: actor('b'), at: 3 }],
        comments: [
            { id: 'c1', actor: actor('x'), content: '房東來了', at: 1 },
            { id: 'c2', actor: actor('a'), content: '作者回', at: 2 },
            { id: 'c3', actor: { kind: 'stranger', name: '路人' }, content: '好看', at: 3 },
        ],
        legacyLikeCount: 10,
    });

    it('不是朋友的讚和留言看不到；作者和路人的看得到', () => {
        expect(visibleLikes('user', p, graph).map(l => l.actor.id)).toEqual(['user', 'b']);
        expect(visibleComments('user', p, graph).map(c => c.id)).toEqual(['c2', 'c3']);
        expect(displayLikeCount('user', p, graph)).toBe(12);
    });

    it('作者自己看得到朋友的互動', () => {
        expect(visibleComments('a', p, graph).map(c => c.id)).toEqual(['c1', 'c2', 'c3']);
    });
});

describe('改動', () => {
    it('按讚再按一次取消；留言同 id 不重複', () => {
        const liked = toggleLikeOn(post('a'), actor('user', 'user'), 5);
        expect(liked.likes).toHaveLength(1);
        expect(toggleLikeOn(liked, actor('user', 'user')).likes).toHaveLength(0);
        const comment = { id: 'x', actor: actor('b'), content: '嗨', at: 1 };
        const once = addCommentTo(post('a'), comment);
        expect(addCommentTo(once, comment).comments).toHaveLength(1);
    });

    it('參與者：名字快照與展示名', () => {
        expect(actorFor('user', [], '小安')).toEqual({ kind: 'user', id: 'user', name: '小安' });
        expect(actorFor('n1', [{ id: 'n1', name: '房東' }], '')).toEqual({ kind: 'character', id: 'n1', name: '房東' });
        expect(actorFor('ghost', [], '')).toBeNull();
        expect(actorDisplayName(actor('a'), [{ id: 'a', name: '改名了' }], '')).toBe('改名了');
        expect(actorDisplayName({ kind: 'character', id: 'gone', name: '舊名' }, [], '')).toBe('舊名');
        // 舊資料 kind 'npc'：搬成配角後照角色現在的名字
        expect(actorDisplayName({ kind: 'npc', id: 'n1', name: '房東' }, [{ id: 'n1', name: '王房東' }], '')).toBe('王房東');
    });
});

describe('搬遷', () => {
    const old: TrajectoryMomentPost = {
        id: 't1', timestamp: 100, content: '今天好熱', image: 'blobref:abc', imagePrompt: 'sunny',
        likes: 88, comments: [{ id: 'k1', authorName: '路人甲', content: '真的' }], syncedMessageId: 7,
    };

    it('舊貼文轉成池子裡的：作者、朋友可見、假讚數、路人留言、同步記錄都帶過去', () => {
        const p = migrateTrajectoryMoment({ id: 'a', name: '小雨' }, old);
        expect(p).toMatchObject({
            id: migratedMomentId('t1'), author: { kind: 'character', id: 'a', name: '小雨' },
            images: ['blobref:abc'], imagePrompt: 'sunny', visibility: { mode: 'friends' },
            legacyLikeCount: 88, createdAt: 100, source: 'migrated', syncedMessageId: 7,
        });
        expect(p.comments[0]).toMatchObject({ actor: { kind: 'stranger', name: '路人甲' }, content: '真的', at: 100 });
    });

    it('已經在池子裡的跳過', () => {
        const chars = [{ id: 'a', name: '小雨', phoneState: { records: [], trajectoryMoments: [old, { ...old, id: 't2' }] } }] as any;
        expect(pendingMigrations(chars, new Set(['mig-t1'])).map(p => p.id)).toEqual(['mig-t2']);
        expect(pendingMigrations(chars, new Set(['mig-t1', 'mig-t2']))).toEqual([]);
    });
});

describe('editCommentIn（查手機改角色自己的留言）', () => {
    it('只改那一條的文字，空字串不改', async () => {
        const { editCommentIn } = await import('./momentsPool');
        const post: any = { id: 'p', comments: [{ id: 'a', content: '舊的', at: 1, actor: { kind: 'character', id: 'c' } }, { id: 'b', content: '別人的', at: 2, actor: { kind: 'user', id: 'u' } }] };
        const next = editCommentIn(post, 'a', '  新的  ');
        expect(next.comments.map((c: any) => c.content)).toEqual(['新的', '別人的']);
        expect(next.comments[0].at).toBe(1);
        expect(editCommentIn(post, 'a', '   ')).toBe(post);
    });
});
