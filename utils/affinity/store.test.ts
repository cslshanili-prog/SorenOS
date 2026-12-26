import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CharacterProfile } from '../../types';
import { DB } from '../db';
import { affinityForChar, setAffinityRegistry } from './registry';
import { affinityCharFor, affinityEvalSectionFor, exchangeIdsOf } from './evalRun';
import { affinityPromptBlock } from './promptBlock';
import type { Message } from '../../types';
import {
    adjustAffinity, applyAffinityBuild, applyWeightsToRecords, fixOverCapAffinity, landAffinity, purgeAffinityHistory, rebaseAffinityStart, refreshAffinityRegistry, rollbackAffinityForMessages,
    undoAffinityEvent,
} from './store';

let n = 0;
const mkChar = (patch: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: `aff_c${++n}_${Date.now()}`, name: 'Julian', avatar: '', description: '', systemPrompt: '', memories: [], primaryPersonaKey: 'p1',
    ...patch,
} as unknown as CharacterProfile);

const caseADims = { admire: 26, ease: 24, values: 20, understood: 14, trust: 8.5, care: null };

beforeEach(() => setAffinityRegistry([]));

describe('好感度的讀寫', () => {
    it('還沒建檔：不結算（等建檔讀到這一輪）', async () => {
        const char = mkChar();
        expect(await landAffinity(char, { affinity: { events: [{ fact: 'x', dims: [{ key: 'ease', level: 'tiny', dir: 1 }] }] } }, { scene: 'chat' })).toBe(false);
        expect(affinityForChar(char)).toBeUndefined();
    });

    it('建檔 → 結算 → 同一件事 sameAs 不再算 → 指標 → 撤回重放', async () => {
        const char = mkChar({ affinity: { difficulty: 'hard' } });
        const built = await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate', stageFact: '她替同事解圍時的分寸讓他留下印象' });
        expect(built.state!.weighted).toBeCloseTo(16.8, 6);
        expect(built.state!.actual).toBe(16.8);
        expect(built.state!.difficulty).toBe('hard');
        expect(built.stageLog[0].fact).toContain('解圍');

        const raw = JSON.stringify({ buffs: [], affinity: {
            events: [{ fact: '她替他擋下公開追問，也守住受託的私事', known: '他親自確認', tag: 'boundary', dims: [
                { key: 'understood', level: 'shift', dir: 1, amount: 20 }, { key: 'trust', level: 'clear', dir: 1, amount: 5 },
            ] }],
            indicators: { attraction: 94.4, romance: 12 },
            conduct: '願意再單獨約她，暫時不願對外定義兩人的關係。',
        } });
        expect(await landAffinity(char, raw, { scene: 'date', messageIds: [101] })).toBe(true);
        let rec = affinityForChar(char)!;
        expect(rec.state!.actual).toBe(18.3);
        expect(rec.state!.indicators.romance).toBe(12);
        expect(rec.state!.conduct).toContain('願意再單獨約她');
        const evId = rec.recent![0].id;
        expect(rec.recent![0].fact).toContain('他親自確認');

        // 電話裡又提起同一件事：沿用，不再算
        expect(await landAffinity(char, { affinity: { events: [{ fact: '又提起那件事', sameAs: evId, dims: [] }] } }, { scene: 'call', messageIds: [102] })).toBe(false);
        expect(affinityForChar(char)!.state!.actual).toBe(18.3);

        // 指標一樣、分寸一樣：不多寫一筆
        expect(await landAffinity(char, { affinity: { events: [], indicators: { attraction: 94.4 } } }, { scene: 'chat' })).toBe(false);

        // 撤回那筆：回到 16.8，指標也回去
        rec = (await undoAffinityEvent(rec.id, evId))!;
        expect(rec.state!.actual).toBe(16.8);
        expect(rec.state!.indicators.romance).toBeUndefined();
        expect(rec.recent).toEqual([]);
    });

    it('重新生成：那則訊息結算的事件撤回、後面的照新起點重算', async () => {
        const char = mkChar();
        await applyAffinityBuild(char, { stage: 3, dims: caseADims }, { how: 'manual' });
        await landAffinity(char, { affinity: { events: [{ fact: '一起把展看完', tag: 'shared', dims: [{ key: 'ease', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat', messageIds: [7] });
        await landAffinity(char, { affinity: { events: [{ fact: '她記得他討厭臨時邀約', tag: 'understood', dims: [{ key: 'understood', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat', messageIds: [9] });
        expect(affinityForChar(char)!.state!.actual).toBe(18.6); // 16.8 + 自在 5×20% + 被理解 5×15%
        await rollbackAffinityForMessages(char.id, [7], 'regenerate');
        const rec = affinityForChar(char)!;
        expect(rec.state!.actual).toBe(17.6);
        const events = await DB.getAffinityEvents(rec.id);
        expect(events.find(e => e.messageIds?.includes(7))!.deletedWhy).toBe('regenerate');
    });

    it('建檔同一毫秒落下的事件：重放時照樣算、撤回也留得住', async () => {
        const char = mkChar();
        const spy = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
        try {
            await applyAffinityBuild(char, { stage: 3, dims: caseADims }, { how: 'manual' });
            await landAffinity(char, { affinity: { events: [{ fact: '一起把展看完', tag: 'shared', dims: [{ key: 'ease', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat', messageIds: [7] });
            await landAffinity(char, { affinity: { events: [{ fact: '她記得他討厭臨時邀約', tag: 'understood', dims: [{ key: 'understood', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat', messageIds: [9] });
            expect(affinityForChar(char)!.state!.actual).toBe(18.6);
            await rollbackAffinityForMessages(char.id, [7], 'regenerate');
            const rec = affinityForChar(char)!;
            expect(rec.state!.actual).toBe(17.6);
            const events = await DB.getAffinityEvents(rec.id);
            expect(events.find(e => e.messageIds?.includes(7))!.deletedWhy).toBe('regenerate');
            expect(events.find(e => e.messageIds?.includes(9))!.deletedWhy).toBeUndefined();
        } finally {
            spy.mockRestore();
        }
    });

    it('已經建檔的線改起始關係：當場換起點、之後的事照新起點重算', async () => {
        const char = mkChar();
        const built = await applyAffinityBuild(char, { stage: 3, dims: caseADims }, { how: 'estimate', stageFact: '估的' });
        expect(built.state!.stage).toBe(3);
        expect(built.state!.actual).toBe(16.8);
        await landAffinity(char, { affinity: { events: [{ fact: '她記得他討厭臨時邀約', tag: 'understood', dims: [{ key: 'understood', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat', messageIds: [9] });
        expect(affinityForChar(char)!.state!.actual).toBe(17.6);

        const rec = (await rebaseAffinityStart(char, { stage: 1, reason: '其實才剛認識' }))!;
        expect(rec.start!.how).toBe('manual');
        expect(rec.start!.at).toBe(built.start!.at);
        expect(rec.start!.snapshot.stage).toBe(1);
        expect(rec.setup!.start).toEqual({ stage: 1, reason: '其實才剛認識' });
        expect(rec.stageLog[0]).toMatchObject({ stage: 1, fact: '其實才剛認識' });
        expect(rec.state!.stage).toBe(1);
        // 起點照①的上限收（一般難度 20，16.8 沒超過），之後那件事照新起點重算
        expect(rec.start!.snapshot.actual).toBe(16.8);
        expect(rec.state!.actual).toBe(17.6);
        // 六維留著原本估的
        expect(rec.start!.snapshot.dims.admire).toEqual({ value: 26, judged: true });
        expect(rec.start!.snapshot.dims.care.judged).toBe(false);
        const events = await DB.getAffinityEvents(rec.id);
        expect(events.filter(e => !e.deletedAt)).toHaveLength(1);

        // 地獄難：③的上限 20，換成①（上限 10）就照 10 收
        const hard = mkChar({ affinity: { difficulty: 'hell' } });
        await applyAffinityBuild(hard, { stage: 3, dims: caseADims }, { how: 'estimate' });
        expect(affinityForChar(hard)!.state!.actual).toBe(16.8);
        const capped = (await rebaseAffinityStart(hard, { stage: 1, reason: '其實才剛認識' }))!;
        expect(capped.state!.actual).toBe(10);
        expect(capped.state!.difficulty).toBe('hell');

        // 沒建檔的線：不動
        expect(await rebaseAffinityStart(mkChar(), { stage: 2, reason: 'x' })).toBeNull();
    });

    it('換權重、手動改階段：實際好感不動；登記表重讀一致', async () => {
        const char = mkChar();
        const built = await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate' });
        await applyWeightsToRecords(char.id, { admire: 20, ease: 25, values: 10, understood: 20, trust: 20, care: 5 });
        let rec = affinityForChar(char)!;
        expect(rec.state!.actual).toBe(16.8);
        expect(rec.state!.weighted).toBeCloseTo(17.7, 6);
        rec = (await adjustAffinity(built.id, { stage: 4, reason: '補登：大學室友四年' }))!;
        expect(rec.state!.stage).toBe(4);
        expect(rec.state!.actual).toBe(16.8);
        expect(rec.stageLog.at(-1)!.fact).toBe('補登：大學室友四年');
        setAffinityRegistry([]);
        await refreshAffinityRegistry();
        expect(affinityForChar(char)!.state!.stage).toBe(4);
    });

    it('手動調低階段：好感降到新上限、紀錄寫 change、撤回就回來（2026-12-26 網友回報）', async () => {
        const char = mkChar({ affinity: { difficulty: 'hell' } });
        const all80 = { admire: 80, ease: 80, values: 80, understood: 80, trust: 80, care: 80 };
        const built = await applyAffinityBuild(char, { stage: 5, dims: all80 }, { how: 'estimate' });
        expect(built.state!.actual).toBe(50);
        const rec = (await adjustAffinity(built.id, { stage: 4, reason: '手動改成④ 穩定偏好' }))!;
        expect(rec.state!.stage).toBe(4);
        expect(rec.state!.actual).toBe(35);
        const events = await DB.getAffinityEvents(built.id);
        const manual = events.find(e => e.kind === 'manual')!;
        expect(manual.change).toBe(-15);
        const undone = (await undoAffinityEvent(built.id, manual.id))!;
        expect(undone.state!.stage).toBe(5);
        expect(undone.state!.actual).toBe(50);
    });

    it('以前調低階段沒降下來的紀錄：開機重放一次修好，再跑不重寫；換難度造成的高過上限不動', async () => {
        const all80 = { admire: 80, ease: 80, values: 80, understood: 80, trust: 80, care: 80 };
        // 舊版留下的樣子：④ 地獄難上限 35，好感還存著 50，那筆手動事件 change 0
        const char = mkChar({ affinity: { difficulty: 'hell' } });
        const built = await applyAffinityBuild(char, { stage: 5, dims: all80 }, { how: 'estimate' });
        const at = built.start!.at + 1000;
        const oldEvent = {
            id: 'A-old-stage', recordId: built.id, at, kind: 'manual' as const, scene: 'manual' as const, change: 0, stageTo: 4,
            set: { stage: 4, reason: '手動改成④ 穩定偏好' }, before: built.state!, after: { ...built.state!, stage: 4 },
        };
        await DB.saveAffinity({ ...built, state: { ...built.state!, stage: 4 } }, [oldEvent], []);
        // 換難度造成的：⑤ 一般 60，換地獄難（上限 50）照規則留著
        const char2 = mkChar();
        const built2 = await applyAffinityBuild(char2, { stage: 5, dims: all80 }, { how: 'estimate' });
        await adjustAffinity(built2.id, { difficulty: 'hell', reason: '換了這條線的難度' });
        expect(affinityForChar(char2)!.state!.actual).toBe(60);

        expect(await fixOverCapAffinity()).toBe(1);
        expect(affinityForChar(char)!.state!.actual).toBe(35);
        expect((await DB.getAffinityEvents(built.id)).find(e => e.id === 'A-old-stage')!.change).toBe(-15);
        expect(affinityForChar(char2)!.state!.actual).toBe(60);
        expect(await fixOverCapAffinity()).toBe(0);
    });

    it('重估以前的紀錄：撤回標記存得下來（以前按了撤回沒反應）；起點以前的、撤回的可以清掉，好感不變', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const char = mkChar();
            vi.setSystemTime(new Date('2026-12-01T10:00:00Z'));
            await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate' });
            vi.setSystemTime(new Date('2026-12-02T10:00:00Z'));
            await landAffinity(char, { affinity: { events: [{ fact: '重估以前記的事', tag: 'shared', dims: [{ key: 'ease', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat' });
            const oldEv = (await DB.getAffinityEvents(affinityForChar(char)!.id)).find(e => e.fact === '重估以前記的事')!;
            // 重估：起點換到現在，以前那筆不算了
            vi.setSystemTime(new Date('2026-12-03T10:00:00Z'));
            const rebuilt = await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate' });
            expect(rebuilt.state!.actual).toBe(16.8);
            vi.setSystemTime(new Date('2026-12-04T10:00:00Z'));
            await landAffinity(char, { affinity: { events: [{ fact: '重估以後的事', tag: 'shared', dims: [{ key: 'ease', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat' });
            const newEv = (await DB.getAffinityEvents(rebuilt.id)).find(e => e.fact === '重估以後的事')!;
            expect(affinityForChar(char)!.state!.actual).toBe(17.8);

            await undoAffinityEvent(rebuilt.id, oldEv.id);
            expect((await DB.getAffinityEvents(rebuilt.id)).find(e => e.id === oldEv.id)!.deletedAt).toBeTruthy();
            expect(affinityForChar(char)!.state!.actual).toBe(17.8);

            await undoAffinityEvent(rebuilt.id, newEv.id);
            expect(affinityForChar(char)!.state!.actual).toBe(16.8);

            expect(await purgeAffinityHistory(rebuilt.id, 'beforeStart')).toBe(1);
            expect(await purgeAffinityHistory(rebuilt.id, 'undone')).toBe(1);
            expect(await DB.getAffinityEvents(rebuilt.id)).toHaveLength(0);
            expect(affinityForChar(char)!.state!.actual).toBe(16.8);
            expect(await purgeAffinityHistory(rebuilt.id, 'undone')).toBe(0);
        } finally {
            vi.useRealTimers();
        }
    });

    it('角色把系統關掉：不結算', async () => {
        const char = mkChar();
        await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'estimate' });
        const off = { ...char, affinity: { enabled: false } } as CharacterProfile;
        expect(await landAffinity(off, { affinity: { events: [{ fact: 'x', dims: [{ key: 'ease', level: 'tiny', dir: 1 }] }] } }, { scene: 'chat' })).toBe(false);
    });

    it('刪訊息：一筆事件記的訊息都不在了才撤回', async () => {
        const char = mkChar();
        await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'manual' });
        const line = { charId: char.id };
        const a = await DB.saveMessage({ charId: char.id, role: 'user', type: 'text', content: '那天謝謝你', timestamp: Date.now() } as any);
        const b = await DB.saveMessage({ charId: char.id, role: 'assistant', type: 'text', content: '沒什麼', timestamp: Date.now() } as any);
        await landAffinity(char, { affinity: { events: [{ fact: '她道謝', tag: 'shared', dims: [{ key: 'ease', level: 'clear', dir: 1, amount: 5 }] }] } }, { scene: 'chat', messageIds: [a, b] });
        expect(affinityForChar(char)!.state!.actual).toBe(17.8);
        await DB.deleteMessage(b);
        await rollbackAffinityForMessages(char.id, [b], 'message');
        expect(affinityForChar(char)!.state!.actual).toBe(17.8);
        await DB.deleteMessage(a);
        await rollbackAffinityForMessages(char.id, [a], 'message');
        expect(affinityForChar(char)!.state!.actual).toBe(16.8);
        void line;
    });
});

describe('跟評估接上', () => {
    it('這一輪＝最後一串回覆＋前面你那幾則', () => {
        const now = 10_000_000;
        const m = (id: number, role: 'user' | 'assistant', ago = 0) => ({ id, role, timestamp: now - ago } as Message);
        expect(exchangeIdsOf([m(1, 'user', 3600_000), m(2, 'assistant'), m(3, 'user'), m(4, 'user'), m(5, 'assistant'), m(6, 'assistant')], now)).toEqual([3, 4, 5, 6]);
        // 回覆還沒落庫：只有你那幾則
        expect(exchangeIdsOf([m(2, 'assistant'), m(3, 'user')], now)).toEqual([3]);
        expect(exchangeIdsOf([m(1, 'user', 3600_000)], now)).toEqual([]);
    });

    it('評估那段：關著、沒建檔是空字串（提示詞一字不差）；建了檔有 affinity 區塊', async () => {
        const char = mkChar();
        expect(affinityEvalSectionFor({ ...char, affinity: { enabled: false } } as CharacterProfile, '林小姐')).toBe('');
        expect(affinityEvalSectionFor(char, '林小姐')).toBe('');
        await applyAffinityBuild(char, { stage: 2, dims: caseADims }, { how: 'manual', stageFact: '第一次見面' });
        const sec = affinityEvalSectionFor(char, '林小姐');
        expect(sec).toContain('(affinity)');
        expect(sec).toContain('Julian對林小姐');
    });

    it('雲端的 bondId 換成那條線', () => {
        const char = mkChar({ knownPersonaKeys: ['p1', 'p2'] } as any);
        expect(affinityCharFor(char, `${char.id}::p2`)).not.toBe(char);
        expect(affinityCharFor(char, `${char.id}::p1`)).toBe(char);
    });

    it('核心上下文那段：沒建檔空字串；建了檔寫走到哪了、不出現數字', async () => {
        const char = mkChar();
        expect(affinityPromptBlock(char, '林小姐')).toBe('');
        await applyAffinityBuild(char, { stage: 2, dims: caseADims, conduct: '願意再單獨約她。' }, { how: 'manual', stageFact: '她替同事解圍' });
        const block = affinityPromptBlock(char, '林小姐');
        expect(block).toContain('### 你跟林小姐走到哪了');
        expect(block).toContain('她替同事解圍');
        expect(block).toContain('願意再單獨約她');
        expect(block.replace(/[②③④⑤⑥⑦⑧①]/g, '')).not.toMatch(/\d/);
        expect(affinityPromptBlock({ ...char, affinity: { enabled: false } } as CharacterProfile, '林小姐')).toBe('');
    });
});
