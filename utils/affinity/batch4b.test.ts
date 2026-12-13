import { beforeEach, describe, expect, it } from 'vitest';
import type { BondEntry, CharacterProfile, WorldCharBeat, WorldProfile } from '../../types';
import { pairTarget, setAffinityRegistry } from './registry';
import { applyAffinityBuild } from './store';
import { buildStorySystemScoreNote, overrideStoryCToUScores, storyPanelScoreOf } from '../storyTheater';
import { buildPairSpeakerPrompt, pairAffinityText, pairDeltaAsk, type PairSpeakerPromptArgs } from '../pairSpeakerCore';
import { STORY_WRITE_ORDER, planStoryWriteback, storyAffinityText, type StoryWriteItem } from '../bond/storyExtract';
import { storyDerivatives } from '../bond/derivation';
import { trailingImpersonatedIds } from '../../components/affinity/pairSettleRun';
import { syncWorldRelationValues, worldBeatTargets } from '../../components/affinity/worldSettleRun';

let n = 0;
const mkChar = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: `aff4b_c${++n}_${Date.now()}`, name: `角色${n}`, avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: 'p1',
    ...patch,
} as unknown as CharacterProfile);

beforeEach(() => setAffinityRegistry([]));

describe('劇情：面板裡角色對你的分數照系統', () => {
    const panel = `<affinity_panel>
<affinity_person>
<character_id>c1</character_id>
<character_name>阿澈</character_name>
<c_to_u_score>80</c_to_u_score>
<c_to_u_delta>+6</c_to_u_delta>
<u_to_c_score>60</u_to_c_score>
</affinity_person>
<affinity_person>
<character_id>c2</character_id>
<character_name>小雨</character_name>
<c_to_u_score>40</c_to_u_score>
<c_to_u_delta>-2</c_to_u_delta>
</affinity_person>
</affinity_panel>`;

    it('實際好感換成面板刻度：50＋實際/2', () => {
        expect(storyPanelScoreOf(0)).toBe(50);
        expect(storyPanelScoreOf(40)).toBe(70);
        expect(storyPanelScoreOf(-100)).toBe(0);
    });

    it('只改系統記的那幾格，U→C 和沒記的角色不動', () => {
        const out = overrideStoryCToUScores(panel, [{ characterId: 'c1', characterName: '阿澈', score: 63, delta: 2 }]);
        expect(out).toContain('<c_to_u_score>63</c_to_u_score>');
        expect(out).toContain('<c_to_u_delta>+2</c_to_u_delta>');
        expect(out).toContain('<u_to_c_score>60</u_to_c_score>');
        expect(out).toContain('<c_to_u_score>40</c_to_u_score>');
        expect(overrideStoryCToUScores(panel, [])).toBe(panel);
    });

    it('給模型的那句：沒有就空字串', () => {
        expect(buildStorySystemScoreNote([], '你')).toBe('');
        const note = buildStorySystemScoreNote([{ characterName: '阿澈', score: 63 }], 'Liora');
        expect(note).toContain('阿澈 → Liora：63');
        expect(note).toContain('+0');
    });
});

describe('角色之間：說話提示詞', () => {
    const base: PairSpeakerPromptArgs = {
        ctx: '你是阿澈。', recent: '（無）', selfName: '阿澈', otherName: '小雨', userName: '你', crossNote: '',
        affinity: 12, labeled: '', replyMode: false,
    } as PairSpeakerPromptArgs;

    it('沒建檔：照舊給數字、要 [[Δ]]', () => {
        const p = buildPairSpeakerPrompt(base);
        expect(p).toContain(pairAffinityText(12));
        expect(p).toContain('[[Δ:+N]]');
        expect(pairDeltaAsk(undefined, 'x')).toMatch(/\n$/);
    });

    it('建了檔：換成分寸、不要 [[Δ]]、不出現數字', () => {
        const p = buildPairSpeakerPrompt({ ...base, affinityLines: ['- 你跟小雨走到哪了：再度往來'] });
        expect(p).toContain('你跟小雨走到哪了');
        expect(p).not.toContain('[[Δ');
        expect(p).not.toContain('當前好感度：12');
    });

    it('你代說的那幾句跟回覆算同一輪', () => {
        const msgs = [{ id: 1 }, { id: 2, metadata: { impersonated: true } }, { id: 3, metadata: { impersonated: true } }];
        expect(trailingImpersonatedIds(msgs)).toEqual([2, 3]);
        expect(trailingImpersonatedIds([{ id: 1 }])).toEqual([]);
    });
});

describe('他們的故事：好感度那一項', () => {
    it('排在最後，不寫成卡', () => {
        expect(STORY_WRITE_ORDER[STORY_WRITE_ORDER.length - 1]).toBe('affinity');
        const parsed = { events: [{ fact: '他替她擋了雨', dims: [] }, { fact: '', sameAs: 'e1', dims: [] }] };
        expect(storyAffinityText(parsed as any)).toBe('・他替她擋了雨\n・e1');
        const item: StoryWriteItem = { key: 'affinity:a', kind: 'affinity', side: 'a', parsed: parsed as any, text: '' };
        const plan = planStoryWriteback([item], { bondId: 'pair~a~b', storyId: 's1', aId: 'a', bId: 'b', eventDate: { precision: 'day', date: '2026-12-01' } as any, now: 1 });
        expect(plan.entries).toEqual([]);
        expect(plan.memories).toEqual([]);
    });

    it('刪改一章列得出記下的好感度', () => {
        const story = { id: 's1', kind: 'story', story: { derived: { affinity: [{ charId: 'a', toId: 'b', eventIds: ['e1'] }] } } } as unknown as BondEntry;
        expect(storyDerivatives([story], story).affinity).toEqual([{ charId: 'a', toId: 'b', eventIds: ['e1'] }]);
        const bare = { id: 's2', kind: 'story', story: {} } as unknown as BondEntry;
        expect(storyDerivatives([bare], bare).affinity).toEqual([]);
    });
});

describe('家園：成員之間讀寫同一套', () => {
    it('這一拍碰到誰：給了關係變化或提到名字，而且建好檔的', async () => {
        const a = mkChar({ name: '阿澈' }); const b = mkChar({ name: '小雨' }); const c = mkChar({ name: '老陳' }); const d = mkChar({ name: '阿杰' });
        for (const y of [b, c]) await applyAffinityBuild(a, { stage: 2, dims: {} }, { how: 'fresh' }, pairTarget(a.id, y.id));
        const beat = { charId: a.id, relationshipDeltas: [{ withName: '小雨', delta: 2 }] } as unknown as WorldCharBeat;
        const targets = worldBeatTargets(beat, '早上跟老陳吵了一架，又遇到阿杰', [a, b, c, d]);
        // 阿杰提到了但沒建檔
        expect(targets.map(t => t.name).sort()).toEqual(['小雨', '老陳'].sort());
    });

    it('建好檔的邊照實際好感、沒有就補；沒建檔的不動', async () => {
        const a = mkChar(); const b = mkChar(); const c = mkChar();
        await applyAffinityBuild(a, { stage: 2, dims: { admire: 30, ease: 30, values: null, understood: null, trust: 20, care: 20 } }, { how: 'estimate' }, pairTarget(a.id, b.id));
        const world = { relationships: [{ fromId: a.id, toId: c.id, value: 7 }, { fromId: b.id, toId: a.id, value: 3, label: '損友' }] } as unknown as WorldProfile;
        syncWorldRelationValues(world, [a, b, c]);
        const ab = world.relationships.find(r => r.fromId === a.id && r.toId === b.id)!;
        expect(typeof ab.value).toBe('number');
        expect(Number.isInteger(ab.value)).toBe(true);
        expect(world.relationships.find(r => r.fromId === a.id && r.toId === c.id)!.value).toBe(7);
        expect(world.relationships.find(r => r.fromId === b.id && r.toId === a.id)).toEqual({ fromId: b.id, toId: a.id, value: 3, label: '損友' });
    });
});
