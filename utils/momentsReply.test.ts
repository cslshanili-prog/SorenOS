import { describe, expect, it } from 'vitest';
import { buildAuthorReplyPrompt, cleanMomentReply, shouldAuthorReply } from './momentsReply';

describe('作者回覆留言', () => {
    it('提示詞帶上貼文、照片數、其他留言和用戶這則', () => {
        const prompt = buildAuthorReplyPrompt({
            authorName: '小雨', userName: '小安',
            post: { content: '今天去海邊', images: ['a', 'b'] },
            thread: '房東: 曬黑了吧', userComment: '好好玩的樣子',
        });
        expect(prompt).toContain('（配了 2 張照片）');
        expect(prompt).toContain('「今天去海邊」');
        expect(prompt).toContain('房東: 曬黑了吧');
        expect(prompt).toContain('小安剛剛在底下留言：「好好玩的樣子」');
    });

    it('用戶是回覆別人的：寫出回覆誰；沒有別的留言時說明', () => {
        const prompt = buildAuthorReplyPrompt({
            authorName: '小雨', userName: '小安', post: { content: '', images: ['a'] },
            thread: '', userComment: '哈哈', replyingToName: '房東',
        });
        expect(prompt).toContain('小安剛剛回覆了房東：「哈哈」');
        expect(prompt).toContain('（還沒有別人留言）');
        expect(prompt).toContain('（只有照片）');
    });

    it('輸出收尾：去名字前綴、引號、換行', () => {
        expect(cleanMomentReply('小雨：「對呀超好玩」', '小雨')).toBe('對呀超好玩');
        expect(cleanMomentReply('我: 下次帶你去\n\n好不好', '小雨')).toBe('下次帶你去 好不好');
    });

    it('只有用戶在角色貼文底下留言才觸發', () => {
        expect(shouldAuthorReply({ author: { kind: 'character', id: 'a', name: 'a' } }, { actor: { kind: 'user', id: 'user', name: '我' } })).toBe(true);
        expect(shouldAuthorReply({ author: { kind: 'user', id: 'user', name: '我' } }, { actor: { kind: 'user', id: 'user', name: '我' } })).toBe(false);
        expect(shouldAuthorReply({ author: { kind: 'character', id: 'a', name: 'a' } }, { actor: { kind: 'character', id: 'b', name: 'b' } })).toBe(false);
    });
});

describe('用別的身份留言（多身份隔離）', () => {
    const base = { authorName: '小雨', userName: '阿澈', post: { content: '海邊', images: [] }, thread: '', userComment: '好美' };
    it('認識的你：延續關係', () => {
        const prompt = buildAuthorReplyPrompt(base);
        expect(prompt).toContain('延續你們的關係');
    });
    it('群裡見過：照群友的分寸，帶上是不同人的提醒', () => {
        const prompt = buildAuthorReplyPrompt({ ...base, commenterRelation: 'seen', personaNote: '（注意：朋友圈裡的「阿澈」跟你私下聊天的「小星」是不同的人…）' });
        expect(prompt).toContain('群裡見過的人，不熟');
        expect(prompt).not.toContain('延續你們的關係');
        expect(prompt).toContain('跟你私下聊天的「小星」是不同的人');
    });
    it('不認識：當陌生人', () => {
        expect(buildAuthorReplyPrompt({ ...base, commenterRelation: 'stranger' })).toContain('你不認識阿澈');
    });
});

describe('角色在別人的貼文底下留言', () => {
    it('提示詞帶上作者、貼文、其他留言', async () => {
        const { buildCharCommentPrompt } = await import('./momentsReply');
        const prompt = buildCharCommentPrompt({ charName: '小雨', authorName: '小安', post: { content: '新髮型', images: ['x'] }, thread: '房東: 好看' });
        expect(prompt).toContain('你（小雨）在朋友圈滑到小安發的動態（配了 1 張照片）');
        expect(prompt).toContain('房東: 好看');
        expect(buildCharCommentPrompt({ charName: '小雨', authorName: '小安', post: { content: '', images: [] }, thread: '' })).toContain('（還沒有人留言）');
    });

    it('不認識發文的人：不寫「你們的關係」', async () => {
        const { buildCharCommentPrompt } = await import('./momentsReply');
        const base = { charName: '小雨', authorName: '夜航', post: { content: '睡不著', images: [] }, thread: '' };
        expect(buildCharCommentPrompt(base)).toContain('從你和夜航的關係出發，不要客套。');
        const prompt = buildCharCommentPrompt({ ...base, authorIsStranger: true });
        expect(prompt).toContain('你不認識夜航，是路過滑到的');
        expect(prompt).not.toContain('從你和夜航的關係出發');
    });
});
