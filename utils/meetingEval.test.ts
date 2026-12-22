import { describe, expect, it } from 'vitest';
import { buildSnapshot, GENERAL_WEIGHTS } from './affinity/engine';
import type { EvalSectionInput } from './affinity/prompt';
import { buildMeetingEvalPrompt, meetingEvalNeeded, parseMeetingEval, type MeetingEvalMember } from './meetingEval';

const snap = buildSnapshot({ stage: 3, difficulty: 'normal', weights: GENERAL_WEIGHTS, dims: { admire: 30, ease: 30, values: 20, understood: 20, trust: 10, care: 10 } });
const section = (charName: string, otherName: string): EvalSectionInput => ({ state: snap, charName, otherName, recent: [] });

const ids = [{ id: 'a', name: '林知夏' }, { id: 'b', name: '沈晏' }, { id: 'c', name: '阿澈' }];

const base = {
    userName: '小雨',
    systemPrompt: '【系統】這場見面的設定',
    history: [
        { role: 'user', content: '大家好' },
        { role: 'assistant', content: [{ type: 'text', text: '林知夏笑了笑。' }, { type: 'image_url', image_url: { url: 'x' } }] },
    ],
};

describe('好幾個人一次評', () => {
    it('沒有要評的人就不送', () => {
        const members: MeetingEvalMember[] = [{ id: 'a', name: '林知夏', towardOthers: [] }];
        expect(meetingEvalNeeded(members)).toBe(false);
        expect(buildMeetingEvalPrompt({ ...base, members })).toBe('');
    });

    it('情緒和好感都寫進同一份，每位各自一段', () => {
        const members: MeetingEvalMember[] = [
            { id: 'a', name: '林知夏', emotion: { buffs: [{ id: 'x', name: '開心', intensity: 2 }], hasInjection: true, scheduleStyle: 'lifestyle' }, towardUser: section('林知夏', '小雨'), towardOthers: [{ id: 'b', name: '沈晏', input: section('林知夏', '沈晏') }] },
            { id: 'b', name: '沈晏', emotion: { buffs: [], hasInjection: false, scheduleStyle: 'mindful' }, towardOthers: [] },
            { id: 'c', name: '阿澈', towardOthers: [] },
        ];
        expect(meetingEvalNeeded(members)).toBe(true);
        const prompt = buildMeetingEvalPrompt({ ...base, members });
        expect(prompt).toContain('在場的人：「林知夏」、「沈晏」；還有小雨');
        expect(prompt).toContain('【系統】這場見面的設定');
        expect(prompt).toContain('[小雨]: 大家好');
        expect(prompt).toContain('[見面]: 林知夏笑了笑。 [圖片]');
        expect(prompt).toContain('## 要評情緒的人：「林知夏」、「沈晏」');
        expect(prompt).toContain('### 林知夏的當前Buff狀態');
        expect(prompt).toContain('### 沈晏的當前Buff狀態（結構化數據，便於你維護演化）\n（當前無buff，情緒平穩）\n沈晏的內心獨白規則');
        expect(prompt).toContain('### 林知夏對小雨的看法變化（寫在「林知夏」那份的 affinity）');
        expect(prompt).toContain('### 林知夏對沈晏的看法變化（角色之間；寫在「林知夏」那份的 pairs 裡，鍵是「沈晏」）');
        expect(prompt).not.toContain('沈晏對小雨的看法變化');
        // 阿澈什麼都不評，不算在場要寫的那幾位
        expect(prompt).not.toContain('阿澈');
        expect(prompt).toContain('"members"');
    });

    it('只評好感時不教情緒那幾格', () => {
        const members: MeetingEvalMember[] = [
            { id: 'a', name: '林知夏', towardUser: section('林知夏', '小雨'), towardOthers: [] },
        ];
        const prompt = buildMeetingEvalPrompt({ ...base, members });
        expect(prompt).not.toContain('## 要評情緒的人');
        expect(prompt).not.toContain('"changed"');
        expect(prompt).toContain('"affinity"');
    });
});

describe('讀好幾個人那份評估', () => {
    it('陣列照名字對回 id，情緒、好感、角色之間分開', () => {
        const raw = '```json\n' + JSON.stringify({
            members: [
                { name: '沈晏', changed: false, affinity: { events: [] } },
                { name: '「林知夏」', changed: true, buffs: [{ id: 'x' }], injection: '心情好', innerState: '嗯', affinity: { events: [{ fact: '一起笑了' }] }, pairs: { 沈晏: { affinity: { events: [{ fact: '他很安靜' }] } }, 不認識的人: { affinity: {} } } },
            ],
        }) + '\n```';
        const out = parseMeetingEval(raw, ids)!;
        expect(out).not.toBeNull();
        const a = out.get('a')!;
        expect(JSON.parse(a.emotion!)).toEqual({ changed: true, buffs: [{ id: 'x' }], injection: '心情好', innerState: '嗯' });
        expect(a.affinity).toEqual({ affinity: { events: [{ fact: '一起笑了' }] } });
        expect([...a.pairs.keys()]).toEqual(['b']);
        expect(a.pairs.get('b')).toEqual({ affinity: { events: [{ fact: '他很安靜' }] } });
        const b = out.get('b')!;
        expect(JSON.parse(b.emotion!)).toEqual({ changed: false });
        expect(b.pairs.size).toBe(0);
        expect(out.has('c')).toBe(false);
    });

    it('以名字為鍵的物件也收；pairs 直接寫 events 也收', () => {
        const raw = JSON.stringify({ members: { 阿澈: { pairs: { 林知夏: { events: [{ fact: '她遞了水' }] } } } } });
        const out = parseMeetingEval(raw, ids)!;
        const c = out.get('c')!;
        expect(c.emotion).toBeUndefined();
        expect(c.pairs.get('a')).toEqual({ affinity: { events: [{ fact: '她遞了水' }] } });
    });

    it('名字只寫一半、只有一位對得上就算；沒寫名字的照順序', () => {
        const raw = JSON.stringify({ members: [{ changed: false }, { name: '知夏', changed: true, buffs: [] }] });
        const out = parseMeetingEval(raw, ids)!;
        expect(out.get('a')).toBeDefined();
        expect(JSON.parse(out.get('a')!.emotion!)).toEqual({ changed: false });
        // 第二份名字指回林知夏，已經有了就不蓋掉
        expect(out.size).toBe(1);
    });

    it('對不上的名字丟掉；尾逗號也讀得懂；整份讀不懂回 null', () => {
        const out = parseMeetingEval('{"members":[{"name":"路人","changed":true},{"name":"沈晏","changed":false,},]}', ids)!;
        expect([...out.keys()]).toEqual(['b']);
        expect(parseMeetingEval('完全不是 JSON', ids)).toBeNull();
        expect(parseMeetingEval('{"foo": 1}', ids)).toBeNull();
    });
});

describe('好幾個你、旁觀（plans/meeting-merge.md 7.2）', () => {
    const many: MeetingEvalMember = {
        id: 'a', name: '林知夏', towardOthers: [],
        towardUsers: [
            { key: 'pA', name: '小雨', input: section('林知夏', '小雨') },
            { key: 'pB', name: '阿夜', input: section('林知夏', '阿夜') },
        ],
    };
    it('認識兩張在場的卡：各一段，寫在 users、鍵是名字', () => {
        expect(meetingEvalNeeded([many])).toBe(true);
        const prompt = buildMeetingEvalPrompt({ ...base, userName: '小雨、阿夜', members: [many] });
        expect(prompt).toContain('林知夏對小雨的看法變化（用戶這一方的人；寫在「林知夏」那份的 users 裡，鍵是「小雨」）');
        expect(prompt).toContain('林知夏對阿夜的看法變化（用戶這一方的人；寫在「林知夏」那份的 users 裡，鍵是「阿夜」）');
        expect(prompt).toContain('"users": { "用戶這一方的名字"');
        expect(prompt).toContain('affinity、users、pairs 只寫');
    });
    it('users 照名字對回身份鍵，沒教過的不收', () => {
        const raw = '{"members":[{"name":"林知夏","users":{"阿夜":{"affinity":{"events":[{"tag":"care"}]}},"路人":{"affinity":{}},"「小雨」":{"events":[]}}}]}';
        const out = parseMeetingEval(raw, [many])!;
        const got = out.get('a')!;
        expect([...got.users.keys()].sort()).toEqual(['pA', 'pB']);
        expect(got.users.get('pB')).toEqual({ affinity: { events: [{ tag: 'care' }] } });
        // 直接寫 { events } 也收
        expect(got.users.get('pA')).toEqual({ affinity: { events: [] } });
    });
    it('旁觀：你寫的段落標「作者」，情緒不寫用戶', () => {
        const members: MeetingEvalMember[] = [
            { id: 'a', name: '林知夏', emotion: { buffs: [], hasInjection: false }, towardOthers: [{ id: 'b', name: '沈晏', input: section('林知夏', '沈晏') }] },
        ];
        const prompt = buildMeetingEvalPrompt({ ...base, userName: '作者', spectate: true, members });
        expect(prompt).toContain('用戶不在場，只當作者');
        expect(prompt).toContain('[作者]: 大家好');
        expect(prompt).toContain('2. 用戶不在場：');
        expect(prompt).not.toContain('"users"');
    });
    it('沒有好幾個你時跟以前一字不差', () => {
        const members: MeetingEvalMember[] = [{ id: 'a', name: '林知夏', emotion: { buffs: [], hasInjection: false }, towardUser: section('林知夏', '小雨'), towardOthers: [] }];
        const prompt = buildMeetingEvalPrompt({ ...base, members });
        expect(prompt).toContain('"affinity": { … }, "pairs": { "另一位的名字": { "affinity": { … } } }');
        expect(prompt).toContain('- affinity、pairs 只寫上面列出的那幾段');
        expect(prompt).not.toContain('users');
        expect(prompt).toContain('2. 以 TA 的身份感受小雨此刻的真實情緒');
    });
});

describe('時間跳過之後一定重寫（好幾個人那份）', () => {
    it('跳過的那位帶「這次一定要 changed: true」，沒跳過的一字不差', () => {
        const note = '（⏩ 時間跳過了：測試）';
        const plain: MeetingEvalMember[] = [{ id: 'a', name: '林知夏', emotion: { buffs: [], hasInjection: true }, towardOthers: [] }];
        const skipped: MeetingEvalMember[] = [{ id: 'a', name: '林知夏', emotion: { buffs: [], hasInjection: true, skipNote: note }, towardOthers: [] }];
        const before = buildMeetingEvalPrompt({ ...base, members: plain });
        const after = buildMeetingEvalPrompt({ ...base, members: skipped });
        expect(before).not.toContain('⏩');
        expect(after).toContain(note);
        expect(after.replace(`\n${note}`, '')).toBe(before);
    });
});
