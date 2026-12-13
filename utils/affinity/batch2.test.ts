import { beforeEach, describe, expect, it } from 'vitest';
import type { CharacterProfile, Message } from '../../types';
import { DB } from '../db';
import { expandMacros } from '../meetingPreset/macros';
import { assembleCallPreset, buildCallPresetSlots } from '../callPresetSession';
import { affinityForChar, setAffinityRegistry } from './registry';
import { landAffinityFromEval } from './evalRun';
import { applyAffinityBuild, rollbackAffinityForMessages } from './store';
import { affinityMacroValues, affinityStatusLine, presetMentionsAffinity, withAffinityStatusLine } from './presetMacros';
import { callTranscriptOf } from './callSettle';

let n = 0;
const mkChar = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: `aff2_c${++n}_${Date.now()}`, name: 'Julian', avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: 'p1',
    ...patch,
} as unknown as CharacterProfile);
const caseADims = { admire: 26, ease: 24, values: 20, understood: 14, trust: 8.5, care: null };
const raw = JSON.stringify({ affinity: { events: [{ fact: '她替他擋下公開追問', known: '他親自確認', tag: 'boundary', dims: [
    { key: 'understood', level: 'shift', dir: 1, amount: 20 }, { key: 'trust', level: 'clear', dir: 1, amount: 5 },
] }] } });

const doc = (content: string, enabled = true): any => ({
    schema: 'soren.meeting-preset', version: 1, name: '狀態欄', generation: {}, regexScripts: [], groups: [], globalVars: {},
    prompts: [
        { id: 'main', name: '主提示', enabled: true, role: 'system', content: '你是{{char}}。' },
        { id: 'bar', name: '狀態欄', enabled, role: 'system', content },
        { id: 'chatHistory', name: '聊天記錄', enabled: true, role: 'system', content: '', slot: 'chatHistory' },
    ],
});

beforeEach(() => setAffinityRegistry([]));

describe('好感度第 2 批：見面結算帶訊息 id', () => {
    it('見面那輪給的 id 記在事件上；重擲照它撤回', async () => {
        const char = mkChar({ affinity: { difficulty: 'hard' } });
        await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate', stageFact: '解圍' });
        expect(await landAffinityFromEval(raw, char, { scene: 'date', messageIds: [9001, 9002] })).toBe(true);
        const rec = affinityForChar(char)!;
        expect(rec.state!.actual).toBe(18.3);
        expect(rec.lastChange).toBe(1.5);
        const events = await DB.getAffinityEvents(rec.id);
        const ev = events.find(e => e.kind === 'fact')!;
        expect(ev.scene).toBe('date');
        expect(ev.messageIds).toEqual([9001, 9002]);

        await rollbackAffinityForMessages(char.id, [9002], 'regenerate');
        const after = affinityForChar(char)!;
        expect(after.state!.actual).toBe(16.8);
        expect(after.lastChange).toBeUndefined();
    });
});

describe('好感度第 2 批：預設巨集與狀態欄', () => {
    it('沒建檔、沒開：巨集是空字串，不補那句', async () => {
        const char = mkChar();
        expect(affinityMacroValues(char)).toBeUndefined();
        expect(expandMacros('好感{{affinity}}|{{affinity_stage}}|{{affinity_change}}', { charName: 'J', userName: '小星', vars: {}, globalVars: {} })).toBe('好感||');
        expect(affinityStatusLine(doc('狀態欄：好感 {{affinity}}'), affinityMacroValues(char))).toBe('');

        const off = mkChar({ affinity: { enabled: false } });
        await applyAffinityBuild(off, { stage: 2, dims: caseADims }, { how: 'estimate' });
        expect(affinityMacroValues(off)).toBeUndefined();
    });

    it('建了檔：三個巨集照系統的數字，最近一件事帶正負號', async () => {
        const char = mkChar({ affinity: { difficulty: 'hard' } });
        await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate' });
        const fresh = affinityMacroValues(char)!;
        expect(fresh).toEqual({ actual: '16.8', stage: '② 首次相處', change: '0' });
        await landAffinityFromEval(raw, char, { scene: 'date', messageIds: [1] });
        const v = affinityMacroValues(char)!;
        expect(expandMacros('【好感 {{affinity}}｜{{affinity_stage}}｜{{AFFINITY_CHANGE}}】', { charName: 'J', userName: '小星', vars: {}, globalVars: {}, affinity: v }))
            .toBe('【好感 18.3｜② 首次相處｜+1.5】');
    });

    it('預設寫了好感（開著的條目）才補那句；關掉的條目、資料佔位不算', () => {
        const v = { actual: '18.3', stage: '② 首次相處', change: '+1.5' };
        expect(presetMentionsAffinity(doc('每則最後寫狀態欄：好感度 0～100'))).toBe(true);
        expect(presetMentionsAffinity(doc('Affinity: {{getvar::aff}}'))).toBe(true);
        expect(presetMentionsAffinity(doc('每則最後寫狀態欄：好感度', false))).toBe(false);
        expect(presetMentionsAffinity(doc('只寫心情'))).toBe(false);
        const line = affinityStatusLine(doc('狀態欄：好感'), v);
        expect(line).toContain('好感 18.3');
        expect(line).toContain('② 首次相處');
        expect(line).toContain('+1.5');
        expect(line).toContain('不要自己加減');
    });

    it('那句補在最後；有 assistant 預填時插在預填前面', () => {
        const plain = withAffinityStatusLine([{ role: 'system', content: 'a' }, { role: 'user', content: 'b' }], 'L');
        expect(plain.map(m => m.content)).toEqual(['a', 'b', 'L']);
        const prefilled = withAffinityStatusLine([{ role: 'user', content: 'b' }, { role: 'assistant', content: '<狀態>' }], 'L');
        expect(prefilled.map(m => m.content)).toEqual(['b', 'L', '<狀態>']);
        expect(withAffinityStatusLine([{ role: 'user', content: 'b' }], '')).toHaveLength(1);
    });

    it('電話預設：建了檔又寫了好感狀態欄，巨集展開、最後補那句；沒寫就跟以前一樣', async () => {
        const char = mkChar({ affinity: { difficulty: 'hard' } });
        await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate' });
        const core: any = new Proxy({}, { get: () => '' });
        const slots = buildCallPresetSlots({ core, segments: { scene: '', talk: '', voiceActing: '', format: '', voiceLang: '', time: '' }, video: '', modes: '', fixedLine: '' });
        const history = [{ role: 'user', content: '喂' }];
        const withBar = assembleCallPreset({ doc: doc('掛電話前報好感：{{affinity}}'), slots, history, char, userName: '小星' });
        expect(String(withBar[0].content)).toContain('掛電話前報好感：16.8');
        expect(withBar[withBar.length - 1].role).toBe('system');
        expect(String(withBar[withBar.length - 1].content)).toContain('【好感狀態欄】');
        const without = assembleCallPreset({ doc: doc('講話很短'), slots, history, char, userName: '小星' });
        expect(without.some(m => String(m.content).includes('【好感狀態欄】'))).toBe(false);
    });
});

describe('好感度第 2 批：電話逐字稿', () => {
    const msg = (id: number, role: Message['role'], content: string, sessionId: string, source = 'call'): Message =>
        ({ id, charId: 'c', role, type: 'text', content, timestamp: id, metadata: { source, callSessionId: sessionId } } as Message);

    it('只取這通電話、照 id 排、去掉標籤；你一句都沒說就不算', () => {
        const all = [
            msg(5, 'assistant', '<語音 emotion="happy">好啊</語音>', 's1'),
            msg(3, 'user', '明天見？', 's1'),
            msg(4, 'user', '別的電話', 's2'),
            msg(6, 'system', '通話結束', 's1', 'call-end-popup'),
            msg(7, 'user', '私聊的', 's1', 'chat'),
        ];
        const out = callTranscriptOf(all, 's1');
        expect(out.ids).toEqual([3, 5]);
        expect(out.history).toEqual([{ role: 'user', content: '明天見？' }, { role: 'assistant', content: '好啊' }]);
        expect(callTranscriptOf([msg(1, 'assistant', '喂？', 's3')], 's3')).toEqual({ history: [], ids: [] });
    });
});
