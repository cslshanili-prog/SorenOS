import { describe, it, expect } from 'vitest';
import { assembleCallPresetParts, buildCallPresetSlots } from './callPresetSession';
import { assembleGroupPreset } from './groupPresetSession';
import { withAffinityStatusLine } from './affinity/presetMacros';
import { shouldSendThinkingParams } from './thinkingGate';
import { presetThinkingEntry, presetThinkingLock, thinkingPrefillText } from './presetThinking';
import { assembleMeetingPreset } from './meetingPreset/assemble';

// 預設的預填留在最後（utils/presetPrefill.ts，2027-01-02）：每條組預設的路補東西都插在預填前面

const baseDoc = (extra: Record<string, unknown> = {}): any => ({
    schema: 'soren.meeting-preset', version: 1, name: '預填', generation: {}, regexScripts: [], groups: [], globalVars: {},
    prompts: [
        { id: 'main', name: '主提示', enabled: true, role: 'system', content: '你是{{char}}。{{affinity}}' },
        { id: 'chatHistory', name: '聊天記錄', enabled: true, role: 'system', content: '', slot: 'chatHistory' },
    ],
    ...extra,
});

describe('組預設時交出預填', () => {
    it('assembleMeetingPreset：預填在最後，也另外交出來（同一個物件）', () => {
        const built = assembleMeetingPreset({
            doc: baseDoc({ assistantPrefill: '好的，{{char}}接著說：' }), slots: {}, history: [{ role: 'user', content: '在嗎' }],
            env: { charName: '阿一', userName: '小明' },
        } as any);
        expect(built.prefill).toEqual({ role: 'assistant', content: '好的，阿一接著說：' });
        expect(built.messages[built.messages.length - 1]).toBe(built.prefill);
        const none = assembleMeetingPreset({ doc: baseDoc(), slots: {}, history: [{ role: 'user', content: '在嗎' }], env: { charName: '阿一', userName: '小明' } } as any);
        expect(none.prefill).toBeUndefined();
    });

    it('好感狀態欄：給了預填就只認它；沒預填（null）時以角色的話結尾也補在最後', () => {
        const prefill = { role: 'assistant', content: '<狀態>' };
        expect(withAffinityStatusLine([{ role: 'user', content: 'b' }, prefill], 'L', prefill).map(m => m.content)).toEqual(['b', 'L', '<狀態>']);
        const endsWithChar = [{ role: 'user', content: 'b' }, { role: 'assistant', content: '我在' }];
        expect(withAffinityStatusLine(endsWithChar, 'L', null).map(m => m.content)).toEqual(['b', '我在', 'L']);
    });
});

describe('電話', () => {
    const core: any = new Proxy({}, { get: () => '' });
    const segments = { scene: '', talk: '', voiceActing: '', format: '【格式】', voiceLang: '', time: '' };
    const slots = buildCallPresetSlots({ core, segments, video: '', modes: '', fixedLine: '' });
    it('預設有預填：交出來、在最後', () => {
        const built = assembleCallPresetParts({
            doc: baseDoc({ assistantPrefill: '（電話那頭）' }), slots, history: [{ role: 'user', content: '喂' }], char: { id: 'c1', name: '阿澈' } as any, userName: '小星',
        });
        expect(built.prefill?.content).toBe('（電話那頭）');
        expect(built.messages[built.messages.length - 1]).toBe(built.prefill);
    });
});

describe('群聊', () => {
    it('群聊本來就不帶預設的預填（輸出格式是 JSON／台詞），格式鎖照舊在最後', () => {
        const input = { mode: 'director' as const, scene: '群', members: '成員', task: '任務', memberNames: ['阿一', '阿二'], userName: '小明' };
        const built = assembleGroupPreset({ ...input, doc: baseDoc({ assistantPrefill: '[' }) });
        expect(built.some(m => m.role === 'assistant')).toBe(false);
        expect(built[built.length - 1].role).toBe('system');
    });
});

describe('思考開頭的預填', () => {
    const entry = presetThinkingEntry([{ id: 'x', name: '雙信', enabled: true, role: 'system', content: '<thinking>\n兩封信\n</thinking>' } as any])!;

    it('預填的字照條目的標籤', () => {
        expect(thinkingPrefillText(entry)).toBe('<thinking>\n');
    });

    it('格式行：預填了就說開頭已經寫好；沒預填一字不差', () => {
        const normal = presetThinkingLock(entry, '小明');
        expect(presetThinkingLock(entry, '小明', {})).toBe(normal);
        const prefilled = presetThinkingLock(entry, '小明', { prefilled: true });
        expect(prefilled).not.toBe(normal);
        expect(prefilled).toContain('已經替你寫好了');
        expect(prefilled).toContain('</thinking>');
    });

    it('有預填時不送原生思考參數', () => {
        const base = { thinkingActive: true, legacyToolModeActive: false, amsg2ToolsInjected: false, model: 'claude-sonnet-5-5' };
        expect(shouldSendThinkingParams(base)).toBe(true);
        expect(shouldSendThinkingParams({ ...base, prefilled: true })).toBe(false);
    });
});
