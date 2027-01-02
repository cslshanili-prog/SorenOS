import { describe, expect, it } from 'vitest';
import { addPrompt, copyPrompt, copyRegexScript, duplicatePresetDoc, keepSameRegexScripts, moveGroup, moveGroupTo, movePrompt, movePromptTo, moveRegexScript, moveRegexScriptTo, removePrompt, sectionOrder, sectionPromptIds, UNGROUPED_SECTION_ID } from './edit';
import { buildStPreset, stPresetFileName } from './stExport';
import { parseStPreset } from './stImport';
import type { MeetingPresetDoc, MeetingPresetPrompt, MeetingPresetRecord, MeetingRegexScript } from './types';

const prompt = (id: string, patch: Partial<MeetingPresetPrompt> = {}): MeetingPresetPrompt => ({ id, name: id, enabled: true, role: 'system', content: `${id} 的內容`, ...patch });
const regex = (id: string): MeetingRegexScript => ({
    id, scriptName: id, findRegex: '/a/g', replaceString: 'b', trimStrings: [], placement: [2], disabled: false,
    markdownOnly: true, promptOnly: false, runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null,
});

const makeDoc = (patch: Partial<MeetingPresetDoc> = {}): MeetingPresetDoc => ({
    schema: 'soren.meeting-preset', version: 1, name: '測試預設', generation: { temperature: 1.1, maxTokens: 4000 },
    prompts: [
        prompt('a'), prompt('x'), prompt('b', { inChat: { depth: 2, order: 50 } }),
        prompt('charDescription', { name: '角色', slot: 'charDescription', content: '' }),
        prompt('mem', { name: '記憶', slot: 'memory', content: '' }),
        prompt('chatHistory', { name: '聊天記錄', slot: 'chatHistory', content: '' }),
    ],
    regexScripts: [regex('r1'), regex('r2'), regex('r3')],
    groups: [{ id: 'g1', name: '文風', promptIds: ['a', 'b'] }],
    globalVars: { 字數: '800' },
    ...patch,
});

describe('預設編輯 · 條目', () => {
    it('分區：分組照 promptIds，其餘歸未分組', () => {
        const doc = makeDoc();
        expect(sectionPromptIds(doc, 'g1')).toEqual(['a', 'b']);
        expect(sectionPromptIds(doc, UNGROUPED_SECTION_ID)).toEqual(['x', 'charDescription', 'mem', 'chatHistory']);
    });

    it('上下移只跟同一區的鄰居換，送出順序和分組一起換；到頭不動', () => {
        const doc = makeDoc();
        const moved = movePrompt(doc, 'b', -1);
        expect(moved.prompts.map(p => p.id)).toEqual(['b', 'x', 'a', 'charDescription', 'mem', 'chatHistory']);
        expect(moved.groups[0].promptIds).toEqual(['b', 'a']);
        expect(movePrompt(doc, 'a', -1)).toBe(doc);
        expect(movePrompt(doc, 'chatHistory', 1)).toBe(doc);
        expect(movePrompt(doc, 'x', 1).prompts.map(p => p.id).slice(0, 4)).toEqual(['a', 'charDescription', 'b', 'x']);
    });

    it('到了那區的頭尾再按，移進相鄰那區：往上接在上一區最後、往下排在下一區最前，送出順序跟著挪', () => {
        const doc = makeDoc({
            prompts: ['h1', 'h2', 'w1', 'w2', 'x'].map(id => prompt(id)),
            groups: [{ id: 'head', name: '頭部', promptIds: ['h1', 'h2'] }, { id: 'world', name: '世界', promptIds: ['w1', 'w2'] }],
        });
        expect(sectionOrder(doc)).toEqual(['head', 'world', UNGROUPED_SECTION_ID]);
        // 世界的第一個往上 → 頭部最後
        const up = movePrompt(doc, 'w1', -1);
        expect(up.groups.map(g => g.promptIds)).toEqual([['h1', 'h2', 'w1'], ['w2']]);
        expect(up.prompts.map(p => p.id)).toEqual(['h1', 'h2', 'w1', 'w2', 'x']);
        // 頭部最後一個往下 → 世界最前，送出順序排到 w1 前面
        const down = movePrompt(doc, 'h2', 1);
        expect(down.groups.map(g => g.promptIds)).toEqual([['h1'], ['h2', 'w1', 'w2']]);
        expect(down.prompts.map(p => p.id)).toEqual(['h1', 'h2', 'w1', 'w2', 'x']);
        // 最後一組的最後一個往下 → 未分組最前
        const out = movePrompt(doc, 'w2', 1);
        expect(out.groups[1].promptIds).toEqual(['w1']);
        expect(sectionPromptIds(out, UNGROUPED_SECTION_ID)).toEqual(['w2', 'x']);
        // 整份的頭尾不動
        expect(movePrompt(doc, 'h1', -1)).toBe(doc);
        expect(movePrompt(doc, 'x', 1)).toBe(doc);
    });

    it('整組上下移：兩組換位置，送出順序裡兩組佔的位置照新的先後重填，其他條目不動', () => {
        const doc = makeDoc({
            prompts: ['h1', 'x', 'h2', 'w1', 'chat', 'w2'].map(id => prompt(id)),
            groups: [{ id: 'head', name: '頭部', promptIds: ['h1', 'h2'] }, { id: 'world', name: '世界', promptIds: ['w1', 'w2'] }],
        });
        const moved = moveGroup(doc, 'world', -1);
        expect(moved.groups.map(g => g.id)).toEqual(['world', 'head']);
        // h1,h2,w1,w2 原本佔 0,2,3,5 → 照新的先後填 w1,w2,h1,h2；x、chat 原位
        expect(moved.prompts.map(p => p.id)).toEqual(['w1', 'x', 'w2', 'h1', 'chat', 'h2']);
        expect(moveGroup(moved, 'world', 1).prompts.map(p => p.id)).toEqual(['h1', 'x', 'h2', 'w1', 'chat', 'w2']);
        expect(moveGroup(doc, 'head', -1)).toBe(doc);
        expect(moveGroup(doc, 'world', 1)).toBe(doc);
    });

    it('拖拉：放到某區某條前面（或最後），畫面順序和送出順序一起換；放回原位不動', () => {
        const doc = makeDoc({
            prompts: ['h1', 'h2', 'h3', 'w1', 'w2', 'x'].map(id => prompt(id)),
            groups: [{ id: 'head', name: '頭部', promptIds: ['h1', 'h2', 'h3'] }, { id: 'world', name: '世界', promptIds: ['w1', 'w2'] }],
        });
        // 組內一口氣從第三個拉到最前
        const top = movePromptTo(doc, 'h3', 'head', 'h1');
        expect(top.groups[0].promptIds).toEqual(['h3', 'h1', 'h2']);
        expect(top.prompts.map(p => p.id)).toEqual(['h3', 'h1', 'h2', 'w1', 'w2', 'x']);
        // 跨組拉到世界的兩個中間
        const cross = movePromptTo(doc, 'h1', 'world', 'w2');
        expect(cross.groups.map(g => g.promptIds)).toEqual([['h2', 'h3'], ['w1', 'h1', 'w2']]);
        expect(cross.prompts.map(p => p.id)).toEqual(['h2', 'h3', 'w1', 'h1', 'w2', 'x']);
        // 拉到某區最後（beforeId null）
        const end = movePromptTo(doc, 'h1', 'world', null);
        expect(end.groups[1].promptIds).toEqual(['w1', 'w2', 'h1']);
        expect(end.prompts.map(p => p.id)).toEqual(['h2', 'h3', 'w1', 'w2', 'h1', 'x']);
        // 拉進未分組
        const out = movePromptTo(doc, 'w1', UNGROUPED_SECTION_ID, 'x');
        expect(out.groups[1].promptIds).toEqual(['w2']);
        expect(sectionPromptIds(out, UNGROUPED_SECTION_ID)).toEqual(['w1', 'x']);
        // 放回原位、放在自己前面、目標不存在都不動
        expect(movePromptTo(doc, 'h2', 'head', 'h3')).toBe(doc);
        expect(movePromptTo(doc, 'h2', 'head', 'h2')).toBe(doc);
        expect(movePromptTo(doc, 'h2', 'nope', null)).toBe(doc);
    });

    it('複製條目：同一組、送出順序都緊接在原本那條後面，設定照抄；資料佔位不能複製', () => {
        const doc = makeDoc();
        const { doc: once, prompt: copy } = copyPrompt(doc, 'b')!;
        expect(copy).toMatchObject({ name: 'b（副本）', enabled: true, role: 'system', content: 'b 的內容', inChat: { depth: 2, order: 50 } });
        expect(copy.inChat).not.toBe(doc.prompts[2].inChat);
        expect(once.prompts.map(p => p.name)).toEqual(['a', 'x', 'b', 'b（副本）', '角色', '記憶', '聊天記錄']);
        expect(sectionPromptIds(once, 'g1')).toEqual(['a', 'b', copy.id]);
        expect(copyPrompt(once, copy.id)!.prompt.name).toBe('b（副本 2）');
        // 沒分組的照樣留在未分組
        const loose = copyPrompt(doc, 'x')!;
        expect(sectionPromptIds(loose.doc, UNGROUPED_SECTION_ID).slice(0, 2)).toEqual(['x', loose.prompt.id]);
        expect(copyPrompt(doc, 'chatHistory')).toBeNull();
        expect(copyPrompt(doc, '沒有')).toBeNull();
    });

    it('複製正則：排在原本那條後面', () => {
        const { doc, script } = copyRegexScript(makeDoc(), 'r1')!;
        expect(doc.regexScripts.map(r => r.scriptName)).toEqual(['r1', 'r1（副本）', 'r2', 'r3']);
        expect(script.id).not.toBe('r1');
    });

    it('拖拉：整組拖到第幾組、正則拖到第幾條', () => {
        const doc = makeDoc({
            prompts: ['a1', 'b1', 'c1'].map(id => prompt(id)),
            groups: [{ id: 'A', name: 'A', promptIds: ['a1'] }, { id: 'B', name: 'B', promptIds: ['b1'] }, { id: 'C', name: 'C', promptIds: ['c1'] }],
        });
        const moved = moveGroupTo(doc, 'C', 0);
        expect(moved.groups.map(g => g.id)).toEqual(['C', 'A', 'B']);
        expect(moved.prompts.map(p => p.id)).toEqual(['c1', 'a1', 'b1']);
        expect(moveGroupTo(doc, 'A', 0)).toBe(doc);
        const regexMoved = moveRegexScriptTo(makeDoc(), 'r3', 0);
        expect(regexMoved.regexScripts.map(r => r.id)).toEqual(['r3', 'r1', 'r2']);
    });

    it('新增：接在那區最後一個後面，分組記上；空的區放在聊天記錄前', () => {
        const { doc, prompt: added } = addPrompt(makeDoc(), 'g1');
        expect(doc.prompts.map(p => p.id).indexOf(added.id)).toBe(3);
        expect(doc.groups[0].promptIds).toEqual(['a', 'b', added.id]);
        expect(added).toMatchObject({ name: '新條目', enabled: true, role: 'system', content: '' });

        const empty = makeDoc({ groups: [...makeDoc().groups, { id: 'g2', name: '空組', promptIds: [] }] });
        const result = addPrompt(empty, 'g2');
        expect(result.doc.prompts.map(p => p.id).indexOf(result.prompt.id)).toBe(5);

        // 未分組的最後一個是聊天記錄：新條目放在它前面
        const rest = addPrompt(makeDoc(), UNGROUPED_SECTION_ID);
        expect(rest.doc.prompts.map(p => p.id).slice(-2)).toEqual([rest.prompt.id, 'chatHistory']);
        expect(rest.doc.groups).toEqual(makeDoc().groups);

        // 只有聊天記錄的區、整份沒有聊天記錄
        const onlyChat = makeDoc({ prompts: [prompt('a'), prompt('chatHistory', { slot: 'chatHistory', content: '' })], groups: [{ id: 'g1', name: '文風', promptIds: ['a'] }] });
        expect(addPrompt(onlyChat, UNGROUPED_SECTION_ID).doc.prompts.map(p => p.id).at(-1)).toBe('chatHistory');
        const noChat = makeDoc({ prompts: [prompt('a')], groups: [] });
        expect(addPrompt(noChat, UNGROUPED_SECTION_ID).doc.prompts.map(p => p.id)[0]).toBe('a');
    });

    it('刪除：一般條目連分組一起刪；資料佔位刪不掉', () => {
        const doc = makeDoc();
        const removed = removePrompt(doc, 'a');
        expect(removed.prompts.map(p => p.id)).not.toContain('a');
        expect(removed.groups[0].promptIds).toEqual(['b']);
        expect(removePrompt(doc, 'chatHistory')).toBe(doc);
        expect(removePrompt(doc, 'mem')).toBe(doc);
    });
});

describe('預設編輯 · 正則與複製', () => {
    it('正則上下移；到頭不動', () => {
        const doc = makeDoc();
        expect(moveRegexScript(doc, 'r3', -1).regexScripts.map(r => r.id)).toEqual(['r1', 'r3', 'r2']);
        expect(moveRegexScript(doc, 'r1', -1)).toBe(doc);
    });

    it('複製是深拷貝，名字加副本', () => {
        const doc = makeDoc();
        const copy = duplicatePresetDoc(doc);
        expect(copy.name).toBe('測試預設（副本）');
        copy.prompts[0].content = '改掉';
        expect(doc.prompts[0].content).toBe('a 的內容');
    });
});

describe('見面畫面重讀預設：正則沒變就沿用原本的陣列', () => {
    const record = (doc: MeetingPresetDoc, updatedAt = 1): MeetingPresetRecord => ({ id: 'mp1', name: doc.name, doc, createdAt: 0, updatedAt });
    // 從資料庫讀回來的是新物件：用 JSON 來回一次模擬
    const reread = (r: MeetingPresetRecord, patch: Partial<MeetingPresetDoc> = {}, updatedAt = 2): MeetingPresetRecord => {
        const doc = { ...JSON.parse(JSON.stringify(r.doc)), ...patch } as MeetingPresetDoc;
        return { ...r, name: doc.name, doc, updatedAt };
    };

    it('只改了條目文字：拿到新內容，但正則陣列還是原本那個', () => {
        const prev = record(makeDoc());
        const next = reread(prev, { prompts: [prompt('a', { content: '改了' })] });
        const kept = keepSameRegexScripts(prev, next)!;
        expect(kept.doc.prompts[0].content).toBe('改了');
        expect(kept.doc.regexScripts).toBe(prev.doc.regexScripts);
        expect(kept.updatedAt).toBe(2);
    });

    it('整份沒變（別的預設被改了也會發事件）：直接沿用手上那份，畫面不用重畫', () => {
        const prev = record(makeDoc());
        expect(keepSameRegexScripts(prev, reread(prev, {}, 1))).toBe(prev);
    });

    it('正則改了：用新的陣列', () => {
        const prev = record(makeDoc());
        const next = reread(prev, { regexScripts: [regex('r1'), { ...regex('r2'), replaceString: 'c' }] });
        expect(keepSameRegexScripts(prev, next)).toBe(next);
    });

    it('換了一份預設、或沒有預設：照新的', () => {
        const prev = record(makeDoc());
        const other = { ...reread(prev), id: 'mp2' };
        expect(keepSameRegexScripts(prev, other)).toBe(other);
        expect(keepSameRegexScripts(prev, null)).toBeNull();
        expect(keepSameRegexScripts(null, prev)).toBe(prev);
    });
});

describe('預設匯出（SillyTavern 格式）', () => {
    it('照 ST 的欄位寫：順序、開關、插入深度、佔位、參數、正則、分組', () => {
        const doc = makeDoc({ prompts: makeDoc().prompts.map(p => (p.id === 'x' ? { ...p, enabled: false } : p)) });
        const data: any = buildStPreset(doc);
        expect(data.temperature).toBe(1.1);
        expect(data.openai_max_tokens).toBe(4000);
        expect(data).not.toHaveProperty('top_p');
        expect(data.prompt_order[0].character_id).toBe(100001);
        expect(data.prompt_order[0].order).toContainEqual({ identifier: 'x', enabled: false });
        expect(data.prompts.find((p: any) => p.identifier === 'b')).toMatchObject({ injection_position: 1, injection_depth: 2, injection_order: 50 });
        expect(data.prompts.find((p: any) => p.identifier === 'chatHistory')).toMatchObject({ marker: true });
        expect(data.prompts.find((p: any) => p.identifier === 'mem')).toMatchObject({ marker: false, content: '' });
        expect(data.extensions.regex_scripts.map((r: any) => r.id)).toEqual(['r1', 'r2', 'r3']);
        expect(data.extensions.baibaiToolkit.presetPromptGroups.prompts.a).toEqual({ groupId: 'g1' });
    });

    it('丟回 Soren：沒改過就整份還原（變數值、Soren 佔位都在）', () => {
        const doc = makeDoc();
        const back = parseStPreset(JSON.stringify(buildStPreset(doc)), '測試預設.json');
        expect(back).toEqual(doc);
    });

    it('在酒館改過（指紋對不上）就照一般 ST 檔讀，酒館的修改不會被蓋掉', () => {
        const data: any = buildStPreset(makeDoc());
        data.prompts.find((p: any) => p.identifier === 'a').content = '酒館裡改的';
        const back = parseStPreset(JSON.stringify(data), '改過.json');
        expect(back.name).toBe('改過');
        expect(back.prompts.find(p => p.id === 'a')?.content).toBe('酒館裡改的');
        expect(back.prompts.find(p => p.id === 'b')?.inChat).toEqual({ depth: 2, order: 50 });
        expect(back.groups).toEqual([{ id: 'g1', name: '文風', promptIds: ['a', 'b'] }]);
        expect(back.regexScripts).toEqual(makeDoc().regexScripts);
    });

    it('檔名去掉不合法字元', () => {
        expect(stPresetFileName(makeDoc({ name: 'a/b:c?' }))).toBe('a b c.json');
        expect(stPresetFileName(makeDoc({ name: '  ' }))).toBe('見面預設.json');
    });
});
