import { describe, expect, it } from 'vitest';
import { formatPairContext, latestStoriesFor, pairRowsOf, pairRowsToShow, PAIR_CONTEXT_MAX_PER_LINE, PAIR_CONTEXT_PER_LINE } from './pairContext';
import { memberVisibleGroupMessages } from './groupChat/presence';
import { buildSideMessagePrompt } from './sideMessage';
import { pairTranscript } from './pairLine';
import { parseTranscript } from './relationshipChat';

const m = (ts: number, speaker: string, content: string) => ({ timestamp: ts, content, charId: 'pair~c1~c3', metadata: { pairSpeakerId: speaker } });
const row = (ts: number, speakerId: string, text: string) => ({ timestamp: ts, speakerId, text });

describe('你私下跟別人聊的', () => {
    it('照每個人分開、最近聊的放最後、自己的寫「你」', () => {
        const text = formatPairContext({
            selfId: 'c1', selfName: '阿澈', formatDate: ts => `T${ts}`,
            sources: [
                { otherName: '林小姐', rows: [row(1, 'c3', '明天家宴別遲到'), row(3, 'c1', '知道了')] },
                { otherName: '小雨', rows: [row(2, 'c2', '哥你在哪')] },
            ],
        });
        expect(text).toContain('用戶不在場');
        const body = text.trim().split('\n').filter(l => l.startsWith('[T') || l.startsWith('【跟'));
        expect(body).toEqual([
            '【跟小雨私聊】',
            '[T2] 小雨: 哥你在哪',
            '【跟林小姐私聊】',
            '[T1] 林小姐: 明天家宴別遲到',
            '[T3] 你（阿澈）: 知道了',
        ]);
    });
    it('沒有就是空字串', () => {
        expect(formatPairContext({ selfId: 'c1', selfName: '阿澈', formatDate: String, sources: [] })).toBe('');
    });
    it('有故事的多一行最近一章；沒聊天只有故事也帶', () => {
        const text = formatPairContext({
            selfId: 'c1', selfName: '阿澈', formatDate: ts => `T${ts}`,
            sources: [{ otherName: '林小姐', rows: [], latestStory: { title: '雨', summary: '兩人共撐一把傘。' } }],
        });
        expect(text).toContain('你跟林小姐之間最近發生的事：〈雨〉兩人共撐一把傘。');
        expect(text.trim().split('\n').filter(l => l.startsWith('[T'))).toEqual([]);
    });
    it('整理掉的那段帶自己記下的重點', () => {
        const text = formatPairContext({
            selfId: 'c1', selfName: '阿澈', formatDate: ts => `T${ts}`,
            sources: [{ otherName: '林小姐', rows: [row(5, 'c3', '那就這樣')], earlier: ['她答應幫我瞞著家裡', '下週一起去看展'] }],
        });
        expect(text).toContain('（更早聊過的，你自己記下的重點：她答應幫我瞞著家裡；下週一起去看展）');
    });
    it('時間照這一對的時鐘：換成他們故事裡的時刻、相對時間對著那邊的現在；停著就不標', () => {
        const flow = formatPairContext({
            selfId: 'c1', selfName: '阿澈', formatDate: ts => `T${ts}`, relativeAge: (ts, now) => `差${now - ts}`, now: 999,
            sources: [{ otherName: '林小姐', rows: [row(10, 'c3', '在嗎')], clock: { map: ts => ts + 100, now: 120 } }],
        });
        expect(flow).toContain('[T110 · 差10] 林小姐: 在嗎');
        const frozen = formatPairContext({
            selfId: 'c1', selfName: '阿澈', formatDate: ts => `T${ts}`,
            sources: [{ otherName: '林小姐', rows: [row(10, 'c3', '在嗎')], clock: { frozen: true } }],
        });
        expect(frozen).toContain('\n林小姐: 在嗎');
        expect(frozen).not.toContain('[T');
    });
    it('時間感知：不知道就不標、粗略只到日期', () => {
        const base = { selfId: 'c1', selfName: '阿澈', formatDate: (ts: number) => `2026-12-05 0${ts}:00`, sources: [{ otherName: '林小姐', rows: [row(8, 'c3', '在嗎')] }] };
        expect(formatPairContext({ ...base, awareness: 'none' })).toContain('\n林小姐: 在嗎');
        expect(formatPairContext({ ...base, awareness: 'coarse' })).toContain('[2026-12-05] 林小姐: 在嗎');
        expect(formatPairContext({ ...base, awareness: 'coarse', formatDay: () => '12月5日' })).toContain('[12月5日] 林小姐: 在嗎');
    });
});

describe('帶哪幾行', () => {
    it('拆行跟整理的水位線同一把尺（一則好幾行就算好幾行）', () => {
        const msgs = [m(1, 'c3', '在嗎\n今晚有空嗎'), m(2, 'c1', '有'), m(3, 'c3', '我: 那就約七點'), m(4, 'c1', '  ')] as any[];
        expect(pairRowsOf(msgs).length).toBe(parseTranscript(pairTranscript(msgs, 'c1')).length);
        expect(pairRowsOf(msgs).map(r => r.text)).toEqual(parseTranscript(pairTranscript(msgs, 'c1')).map(t => t.text));
        expect(pairRowsOf(msgs).map(r => r.text).slice(0, 3)).toEqual(['在嗎', '今晚有空嗎', '有']);
    });
    it('還沒整理的全帶；整理過的至少留最近幾行；最多到上限', () => {
        const rows = Array.from({ length: 150 }, (_, i) => row(i, 'c3', `${i}`));
        expect(pairRowsToShow(rows, 0)).toEqual({ rows, cutEarlier: false });
        const after = pairRowsToShow(rows, 100);
        expect(after.rows[0].text).toBe('100');
        expect(after.cutEarlier).toBe(true);
        const tight = pairRowsToShow(rows, 148);
        expect(tight.rows.length).toBe(PAIR_CONTEXT_PER_LINE);
        const many = Array.from({ length: PAIR_CONTEXT_MAX_PER_LINE + 50 }, (_, i) => row(i, 'c3', `${i}`));
        expect(pairRowsToShow(many, 0).rows.length).toBe(PAIR_CONTEXT_MAX_PER_LINE);
    });
    it('最近一章照章號挑、只挑跟自己有關的線', () => {
        const st = (bondId: string, chapter: number) => ({ id: `${bondId}-${chapter}`, bondId, kind: 'story', status: 'published', story: { chapter, pov: 'narrator', summary: `${chapter}` } }) as any;
        const map = latestStoriesFor('c1', [st('pair~c1~c3', 1), st('pair~c1~c3', 2), st('pair~c2~c3', 5)]);
        expect([...map.keys()]).toEqual(['pair~c1~c3']);
        expect(map.get('pair~c1~c3')?.story?.chapter).toBe(2);
    });
});

describe('群裡只給你看的那行', () => {
    it('角色看不到「某某私訊了某某」', () => {
        const msgs = [{ role: 'system', metadata: { userOnly: true } }, { role: 'assistant', metadata: {} }] as any[];
        expect(memberVisibleGroupMessages(msgs, false)).toHaveLength(1);
    });
    it('私訊的規則只在開著時教', () => {
        const targets = { personas: [], chars: [{ id: 'b', name: '小雨' }] };
        expect(buildSideMessagePrompt({ targets, allowPrivate: true, allowDm: false })).toBe('');
        expect(buildSideMessagePrompt({ targets, allowPrivate: true, allowDm: true })).toContain('[[DM|名字: 內容]]');
    });
});
