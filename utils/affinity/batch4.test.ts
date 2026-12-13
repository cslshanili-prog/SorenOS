import { beforeEach, describe, expect, it } from 'vitest';
import type { CharacterProfile, Message } from '../../types';
import { DB } from '../db';
import { affinityById, affinityForPair, affinityIdForPair, pairTarget, setAffinityRegistry } from './registry';
import { applyAffinityBuild, deleteAffinityOfChar, landAffinity, rollbackAffinityForMessages, undoAffinityEventIds } from './store';
import { GROUP_SETTLE_NOTE, groupRoundMessages, planGroupSettle } from './groupSettle';
import { buildAffinityOnlyPrompt } from './prompt';
import { pairAffinityLines } from './promptBlock';
import { GENERAL_WEIGHTS, buildSnapshot } from './engine';

let n = 0;
const mkChar = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: `aff4_c${++n}_${Date.now()}`, name: `角色${n}`, avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: 'p1',
    ...patch,
} as unknown as CharacterProfile);

const msg = (id: number, role: 'user' | 'assistant', patch: Partial<Message> = {}): Message => ({
    id, role, type: 'text', content: `第${id}則`, charId: role === 'user' ? 'user' : 'm1', timestamp: id * 1000, ...patch,
} as Message);

beforeEach(() => setAffinityRegistry([]));

describe('好感度第 4 批：誰對誰', () => {
    it('角色之間的 id 帶方向；兩個方向各一筆', () => {
        expect(affinityIdForPair('a', 'b')).toBe('aff:pair~a~b:b');
        expect(affinityIdForPair('b', 'a')).toBe('aff:pair~a~b:a');
        const t = pairTarget('b', 'a');
        expect(t).toEqual({ id: 'aff:pair~a~b:a', lineKey: 'pair~a~b', charId: 'b', toKind: 'char', toId: 'a' });
    });

    it('角色之間：建檔、落地、提示詞讀得到；另一個方向不受影響', async () => {
        const a = mkChar({ name: '阿澈' });
        const b = mkChar({ name: '小雨' });
        const t = pairTarget(a.id, b.id);
        await applyAffinityBuild(a, { stage: 2, dims: { admire: 10, ease: 20, values: null, understood: null, trust: 0, care: 5 }, conduct: '願意多聊幾句' }, { how: 'estimate', stageFact: '一起修過車' }, t);
        const rec = affinityById(t.id)!;
        expect(rec.toKind).toBe('char');
        expect(rec.toId).toBe(b.id);
        expect(rec.charId).toBe(a.id);
        expect(rec.state?.stage).toBe(2);

        const landed: string[] = [];
        const ok = await landAffinity(a, { affinity: { events: [{ fact: '小雨幫他扛下錯', dims: [{ key: 'trust', level: 'clear', dir: 1, amount: 5 }] }] } }, {
            scene: 'pair', messageIds: [901, 902], target: t, onLanded: ids => landed.push(...ids),
        });
        expect(ok).toBe(true);
        expect(landed.length).toBe(1);
        expect(affinityForPair(a.id, b.id)!.state!.dims.trust.value).toBeGreaterThan(0);
        expect(affinityForPair(b.id, a.id)).toBeUndefined();

        const lines = pairAffinityLines(a, b.id, '小雨');
        expect(lines[0]).toContain('你跟小雨走到哪了');
        expect(lines.join('\n')).not.toMatch(/\d+\s*分/);
        expect(pairAffinityLines(b, a.id, '阿澈')).toEqual([]);

        // 不限角色撤回（群聊、角色私聊：一則訊息可能被好幾個人算過）
        await rollbackAffinityForMessages(null, [901, 902], 'regenerate');
        const events = await DB.getAffinityEvents(t.id);
        expect(events.find(e => e.id === landed[0])?.deletedAt).toBeTruthy();
    });

    it('照事件 id 撤回（他們的故事、家園）', async () => {
        const a = mkChar(); const b = mkChar();
        const t = pairTarget(a.id, b.id);
        await applyAffinityBuild(a, { stage: 3, dims: { admire: 20, ease: 20, values: 10, understood: 10, trust: 10, care: 10 } }, { how: 'estimate' }, t);
        const before = affinityById(t.id)!.state!.actual;
        const ids: string[] = [];
        await landAffinity(a, { affinity: { events: [{ fact: '一起熬過那場雨', dims: [{ key: 'care', level: 'clear', dir: 1, amount: 6 }] }] } }, { scene: 'story', target: t, onLanded: x => ids.push(...x) });
        expect(affinityById(t.id)!.state!.actual).not.toBe(before);
        await undoAffinityEventIds(ids);
        expect(affinityById(t.id)!.state!.actual).toBe(before);
    });

    it('沒建檔：發建檔請求（帶看的是哪個角色），這次不算', async () => {
        const a = mkChar(); const b = mkChar();
        const got: any[] = [];
        const on = (e: Event) => got.push((e as CustomEvent).detail);
        const g = globalThis as any;
        const hadWindow = 'window' in g;
        if (!hadWindow) g.window = new EventTarget();
        window.addEventListener('soren-affinity-build-request', on);
        const ok = await landAffinity(a, { affinity: { events: [{ fact: 'x', dims: [{ key: 'trust', level: 'tiny', dir: 1 }] }] } }, { scene: 'pair', target: pairTarget(a.id, b.id) });
        window.removeEventListener('soren-affinity-build-request', on);
        if (!hadWindow) delete g.window;
        expect(ok).toBe(false);
        expect(got).toEqual([{ charId: a.id, toCharId: b.id }]);
    });

    it('刪角色：別人對它的看法也刪', async () => {
        const a = mkChar(); const b = mkChar();
        await applyAffinityBuild(a, { stage: 1, dims: {} }, { how: 'fresh' }, pairTarget(a.id, b.id));
        await applyAffinityBuild(b, { stage: 1, dims: {} }, { how: 'fresh' }, pairTarget(b.id, a.id));
        await deleteAffinityOfChar(b.id);
        const left = (await DB.getAffinityRecords()).filter(r => r.lineKey.includes(a.id));
        expect(left).toEqual([]);
    });

    it('單獨評估的提示詞：場合說明放在任務底下；沒給時一字不差', () => {
        const state = buildSnapshot({ stage: 2, difficulty: 'normal', weights: GENERAL_WEIGHTS, dims: {} });
        const base = { state, charName: 'A', otherName: 'B', recent: [], context: 'ctx', history: 'h' };
        const plain = buildAffinityOnlyPrompt(base);
        expect(plain).toContain('## 任務：A對B的看法有沒有變化\nA跟B目前');
        const noted = buildAffinityOnlyPrompt({ ...base, sceneNote: GROUP_SETTLE_NOTE('A', 'B') });
        expect(noted).toContain('## 任務：A對B的看法有沒有變化\n這是群聊');
        expect(noted.replace(`${GROUP_SETTLE_NOTE('A', 'B')}\n`, '')).toBe(plain);
    });
});

describe('好感度第 4 批：群聊', () => {
    const members = [
        { id: 'm1', name: '阿澈', primaryPersonaKey: 'p1', knownPersonaKeys: ['p1', 'p2'] },
        { id: 'm2', name: '小雨', primaryPersonaKey: 'p1' },
        { id: 'm3', name: '路人', primaryPersonaKey: 'p9' },
    ] as any[];
    const personaName = (k: string) => ({ p1: '星', p2: '月' } as Record<string, string>)[k] || k;

    it('這一輪＝roundFrom 之後的回覆＋前面那串你說的話', () => {
        const msgs = [msg(1, 'assistant'), msg(2, 'user'), msg(3, 'user'), msg(4, 'assistant', { timestamp: 9000 }), msg(5, 'assistant', { charId: 'm2', timestamp: 9100 })];
        const r = groupRoundMessages(msgs, 9000);
        expect(r.user.map(m => m.id)).toEqual([2, 3]);
        expect(r.replies.map(m => m.id)).toEqual([4, 5]);
        expect(groupRoundMessages(msgs, 99_999)).toEqual({ user: [], replies: [] });
    });

    it('只算看得到、也認識那張卡的成員；被禁言的不算', () => {
        const msgs = [msg(1, 'user', { metadata: { personaKey: 'p1' } }), msg(2, 'assistant', { timestamp: 5000 })];
        const items = planGroupSettle({ members, mutedIds: ['m2'], msgs, roundFrom: 5000, fallbackKey: 'p1', personaName });
        expect(items.map(i => `${i.memberId}:${i.personaKey}`)).toEqual(['m1:p1']);
        expect(items[0].messageIds).toEqual([1, 2]);
        expect(items[0].historyText).toContain('▶ 星：第1則');
        expect(items[0].historyText).toContain('▶ 阿澈：第2則');
    });

    it('兩張卡都說了話：認識幾張算幾張', () => {
        const msgs = [msg(1, 'user', { metadata: { personaKey: 'p1' } }), msg(2, 'user', { metadata: { personaKey: 'p2' } }), msg(3, 'assistant', { timestamp: 5000 })];
        const items = planGroupSettle({ members, msgs, roundFrom: 5000, fallbackKey: 'p1', personaName });
        expect(items.map(i => `${i.memberId}:${i.personaKey}`).sort()).toEqual(['m1:p1', 'm1:p2', 'm2:p1']);
    });

    it('旁觀打的字、只給你看的行不算；這一輪你沒說話就不算', () => {
        const lurk = [msg(1, 'user', { metadata: { personaKey: 'p1', offstage: true } }), msg(2, 'assistant', { timestamp: 5000 })];
        expect(planGroupSettle({ members, msgs: lurk, roundFrom: 5000, fallbackKey: 'p1', personaName })).toEqual([]);
        const chatter = [msg(1, 'assistant'), msg(2, 'assistant', { timestamp: 5000 })];
        expect(planGroupSettle({ members, msgs: chatter, roundFrom: 5000, fallbackKey: 'p1', personaName })).toEqual([]);
        const sys = [msg(1, 'user', { metadata: { personaKey: 'p1' } }), msg(2, 'assistant', { metadata: { userOnly: true }, timestamp: 4000 }), msg(3, 'assistant', { timestamp: 5000 })];
        const items = planGroupSettle({ members, msgs: sys, roundFrom: 5000, fallbackKey: 'p1', personaName });
        expect(items[0].messageIds).toEqual([1, 3]);
    });
});
