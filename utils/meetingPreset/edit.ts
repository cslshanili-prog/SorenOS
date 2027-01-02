/**
 * 預設管理頁的編輯動作（純函式，回傳新的 doc）：條目新增／複製／刪除／上下移、正則複製／上下移、複製預設。
 *
 * 條目的送出順序是 doc.prompts 的順序；分組（doc.groups）只管介面怎麼分區，畫面上同一區的順序照
 * group.promptIds。上下移先跟「同一區的鄰居」換位置，doc.prompts 和 promptIds 一起換，兩邊不會走樣；
 * 到了那區的頭尾再按，就移進上一區的最後／下一區的最前（2026-12-06 用戶回報要能跨組排）。
 * 整組也能上下移（moveGroup）：兩組換位置，送出順序裡兩組佔的位置照新的先後重填，其他條目不動。
 */

import { copyNameFor } from '../copyName';
import type { MeetingPresetDoc, MeetingPresetPrompt, MeetingPresetRecord, MeetingRegexScript } from './types';

const makeRegexId = () => `rx_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
const makePromptId = () => `custom_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

/** 不在任何分組裡的條目，畫面上歸到「未分組／全部條目」那區 */
export const UNGROUPED_SECTION_ID = '__rest__';

/** 某一區（分組或未分組）在畫面上的條目 id，照畫面順序 */
export const sectionPromptIds = (doc: MeetingPresetDoc, sectionId: string): string[] => {
    const exists = new Set(doc.prompts.map(p => p.id));
    if (sectionId !== UNGROUPED_SECTION_ID) {
        return (doc.groups.find(g => g.id === sectionId)?.promptIds || []).filter(id => exists.has(id));
    }
    const grouped = new Set(doc.groups.flatMap(g => g.promptIds));
    return doc.prompts.filter(p => !grouped.has(p.id)).map(p => p.id);
};

/** 這個條目在畫面上的哪一區 */
export const sectionOfPrompt = (doc: MeetingPresetDoc, promptId: string): string =>
    doc.groups.find(g => g.promptIds.includes(promptId))?.id || UNGROUPED_SECTION_ID;
const sectionOf = sectionOfPrompt;

/** 畫面上的區，照先後：各分組，最後是「未分組」（有條目、或根本沒有分組時才有） */
export const sectionOrder = (doc: MeetingPresetDoc): string[] => {
    const ids = doc.groups.map(g => g.id);
    return sectionPromptIds(doc, UNGROUPED_SECTION_ID).length || !doc.groups.length ? [...ids, UNGROUPED_SECTION_ID] : ids;
};

/** 移到相鄰那區：往上接在上一區最後，往下排在下一區最前；送出順序也跟著挪到那區旁邊 */
const movePromptAcross = (doc: MeetingPresetDoc, promptId: string, from: string, direction: -1 | 1): MeetingPresetDoc => {
    const order = sectionOrder(doc);
    const target = order[order.indexOf(from) + direction];
    if (!target) return doc;
    const targetIds = sectionPromptIds(doc, target);
    const moving = doc.prompts.find(p => p.id === promptId)!;
    let prompts = doc.prompts.filter(p => p.id !== promptId);
    const anchor = direction === -1 ? targetIds[targetIds.length - 1] : targetIds[0];
    if (anchor) {
        const at = prompts.findIndex(p => p.id === anchor);
        const insertAt = direction === -1 ? at + 1 : at;
        prompts = [...prompts.slice(0, insertAt), moving, ...prompts.slice(insertAt)];
    } else {
        prompts = doc.prompts; // 那區是空的：送出位置不動，只換區
    }
    const groups = doc.groups.map(g => {
        if (g.id !== target && !g.promptIds.includes(promptId)) return g;
        const ids = g.promptIds.filter(id => id !== promptId);
        if (g.id !== target) return { ...g, promptIds: ids };
        return { ...g, promptIds: direction === -1 ? [...ids, promptId] : [promptId, ...ids] };
    });
    return { ...doc, prompts, groups };
};

/** 跟同一區的上一個／下一個換位置；到了那區的頭尾就移進相鄰那區；整份的頭尾就原樣 */
export const movePrompt = (doc: MeetingPresetDoc, promptId: string, direction: -1 | 1): MeetingPresetDoc => {
    const section = sectionOf(doc, promptId);
    const ids = sectionPromptIds(doc, section);
    const at = ids.indexOf(promptId);
    if (at < 0) return doc;
    const neighbor = ids[at + direction];
    if (!neighbor) return movePromptAcross(doc, promptId, section, direction);
    const prompts = [...doc.prompts];
    const a = prompts.findIndex(p => p.id === promptId);
    const b = prompts.findIndex(p => p.id === neighbor);
    [prompts[a], prompts[b]] = [prompts[b], prompts[a]];
    const groups = doc.groups.map(g => {
        if (g.id !== section) return g;
        const next = [...g.promptIds];
        const i = next.indexOf(promptId);
        const j = next.indexOf(neighbor);
        if (i >= 0 && j >= 0) [next[i], next[j]] = [next[j], next[i]];
        return { ...g, promptIds: next };
    });
    return { ...doc, prompts, groups };
};

/**
 * 整組上下移（「未分組」那區不算組，固定在最後）。送出順序：兩組條目原本佔的那些位置，照新的先後
 * 重新填——上面那組的條目先、下面那組的後，各組內照原本的送出先後；其他條目的位置不動。
 */
export const moveGroup = (doc: MeetingPresetDoc, groupId: string, direction: -1 | 1): MeetingPresetDoc => {
    const at = doc.groups.findIndex(g => g.id === groupId);
    const to = at + direction;
    if (at < 0 || to < 0 || to >= doc.groups.length) return doc;
    const groups = [...doc.groups];
    [groups[at], groups[to]] = [groups[to], groups[at]];
    const [upper, lower] = direction === -1 ? [groups[to], groups[at]] : [groups[at], groups[to]];
    const upperIds = new Set(upper.promptIds);
    const lowerIds = new Set(lower.promptIds);
    const slots: number[] = [];
    doc.prompts.forEach((p, i) => { if (upperIds.has(p.id) || lowerIds.has(p.id)) slots.push(i); });
    const refill = [...doc.prompts.filter(p => upperIds.has(p.id)), ...doc.prompts.filter(p => lowerIds.has(p.id))];
    const prompts = [...doc.prompts];
    slots.forEach((slot, k) => { prompts[slot] = refill[k]; });
    return { ...doc, prompts, groups };
};

/**
 * 拖拉排序（2026-12-10 用戶回報：箭頭一格一格點到昏）：把條目放到某一區、某個條目前面（beforeId 為 null＝那區最後）。
 * 畫面順序：分組照 promptIds；送出順序：插到新鄰居旁邊（前面那個的後面，或後面那個的前面）。目標區是空的就只換區、送出位置不動。
 */
export const movePromptTo = (doc: MeetingPresetDoc, promptId: string, targetSection: string, beforeId: string | null): MeetingPresetDoc => {
    const moving = doc.prompts.find(p => p.id === promptId);
    if (!moving || beforeId === promptId) return doc;
    if (targetSection !== UNGROUPED_SECTION_ID && !doc.groups.some(g => g.id === targetSection)) return doc;
    const targetIds = sectionPromptIds(doc, targetSection).filter(id => id !== promptId);
    const insertAt = beforeId ? targetIds.indexOf(beforeId) : targetIds.length;
    if (insertAt < 0) return doc;
    const from = sectionOf(doc, promptId);
    if (from === targetSection) {
        // 沒動：放回原位
        const reordered = [...targetIds.slice(0, insertAt), promptId, ...targetIds.slice(insertAt)];
        if (reordered.join('\u0000') === sectionPromptIds(doc, from).join('\u0000')) return doc;
    }
    const after = targetIds[insertAt - 1];
    const before = targetIds[insertAt];
    let prompts = doc.prompts.filter(p => p.id !== promptId);
    if (before || after) {
        const at = before ? prompts.findIndex(p => p.id === before) : prompts.findIndex(p => p.id === after) + 1;
        prompts = [...prompts.slice(0, at), moving, ...prompts.slice(at)];
    } else {
        prompts = doc.prompts;
    }
    const groups = doc.groups.map(g => {
        if (g.id !== targetSection && !g.promptIds.includes(promptId)) return g;
        const ids = g.promptIds.filter(id => id !== promptId);
        if (g.id !== targetSection) return { ...g, promptIds: ids };
        // promptIds 裡可能有已經不存在的條目，照「插在哪個條目前面」找位置
        const pos = before ? ids.indexOf(before) : after ? ids.indexOf(after) + 1 : ids.length;
        return { ...g, promptIds: [...ids.slice(0, pos < 0 ? ids.length : pos), promptId, ...ids.slice(pos < 0 ? ids.length : pos)] };
    });
    return { ...doc, prompts, groups };
};

/** 整組拖到第 toIndex 組的位置（一格一格走 moveGroup，送出順序的重填規則一樣） */
export const moveGroupTo = (doc: MeetingPresetDoc, groupId: string, toIndex: number): MeetingPresetDoc => {
    let at = doc.groups.findIndex(g => g.id === groupId);
    if (at < 0) return doc;
    const to = Math.max(0, Math.min(doc.groups.length - 1, toIndex));
    let next = doc;
    while (at !== to) {
        const direction = to > at ? 1 : -1;
        next = moveGroup(next, groupId, direction);
        at += direction;
    }
    return next;
};

/** 正則拖到第 toIndex 條的位置 */
export const moveRegexScriptTo = (doc: MeetingPresetDoc, scriptId: string, toIndex: number): MeetingPresetDoc => {
    const at = doc.regexScripts.findIndex(r => r.id === scriptId);
    if (at < 0) return doc;
    const to = Math.max(0, Math.min(doc.regexScripts.length - 1, toIndex));
    if (to === at) return doc;
    const regexScripts = [...doc.regexScripts];
    const [moving] = regexScripts.splice(at, 1);
    regexScripts.splice(to, 0, moving);
    return { ...doc, regexScripts };
};

/** 在某一區最後面加一個空白條目（送出順序上也接在那區最後一個後面，但不越過聊天記錄）；回傳新 doc 和新條目 */
export const addPrompt = (doc: MeetingPresetDoc, sectionId: string): { doc: MeetingPresetDoc; prompt: MeetingPresetPrompt } => {
    const prompt: MeetingPresetPrompt = { id: makePromptId(), name: '新條目', enabled: true, role: 'system', content: '' };
    const chatIndex = doc.prompts.findIndex(p => p.slot === 'chatHistory');
    // 聊天記錄不算：新條目預設送在聊天記錄前面，要放後面再拖過去
    const ids = sectionPromptIds(doc, sectionId).filter(id => id !== doc.prompts[chatIndex]?.id);
    const last = ids[ids.length - 1];
    const lastIndex = last ? doc.prompts.findIndex(p => p.id === last) : -1;
    // 那區是空的（或只有聊天記錄）：放在聊天記錄前面，沒有聊天記錄就放最後
    const fallback = chatIndex >= 0 ? chatIndex : doc.prompts.length;
    const insertAt = lastIndex >= 0 ? lastIndex + 1 : fallback;
    const prompts = [...doc.prompts.slice(0, insertAt), prompt, ...doc.prompts.slice(insertAt)];
    const groups = sectionId === UNGROUPED_SECTION_ID
        ? doc.groups
        : doc.groups.map(g => (g.id === sectionId ? { ...g, promptIds: [...g.promptIds, prompt.id] } : g));
    return { doc: { ...doc, prompts, groups }, prompt };
};

/** 資料位置（聊天記錄、角色描述這些）不能刪，只能關 */
export const canDeletePrompt = (prompt: MeetingPresetPrompt): boolean => !prompt.slot;

/** 資料位置也不能複製：同一份資料會送兩次 */
export const canCopyPrompt = canDeletePrompt;

/** 複製一條，排在原本那條正下方（同一組、送出順序也緊接著）；內容、角色、位置、開關都一樣。不能複製就回 null */
export const copyPrompt = (doc: MeetingPresetDoc, promptId: string): { doc: MeetingPresetDoc; prompt: MeetingPresetPrompt } | null => {
    const at = doc.prompts.findIndex(p => p.id === promptId);
    const source = doc.prompts[at];
    if (!source || !canCopyPrompt(source)) return null;
    const prompt: MeetingPresetPrompt = {
        ...source,
        ...(source.inChat ? { inChat: { ...source.inChat } } : {}),
        id: makePromptId(),
        name: copyNameFor(source.name, doc.prompts.map(p => p.name)),
    };
    return {
        doc: {
            ...doc,
            prompts: [...doc.prompts.slice(0, at + 1), prompt, ...doc.prompts.slice(at + 1)],
            groups: doc.groups.map(g => (g.promptIds.includes(promptId)
                ? { ...g, promptIds: g.promptIds.flatMap(id => (id === promptId ? [id, prompt.id] : [id])) }
                : g)),
        },
        prompt,
    };
};

export const removePrompt = (doc: MeetingPresetDoc, promptId: string): MeetingPresetDoc => {
    const target = doc.prompts.find(p => p.id === promptId);
    if (!target || !canDeletePrompt(target)) return doc;
    return {
        ...doc,
        prompts: doc.prompts.filter(p => p.id !== promptId),
        groups: doc.groups.map(g => ({ ...g, promptIds: g.promptIds.filter(id => id !== promptId) })),
    };
};

/** 正則照清單順序一條接一條跑；上下移就是換順序 */
export const moveRegexScript = (doc: MeetingPresetDoc, scriptId: string, direction: -1 | 1): MeetingPresetDoc => {
    const at = doc.regexScripts.findIndex(r => r.id === scriptId);
    const to = at + direction;
    if (at < 0 || to < 0 || to >= doc.regexScripts.length) return doc;
    const regexScripts = [...doc.regexScripts];
    [regexScripts[at], regexScripts[to]] = [regexScripts[to], regexScripts[at]];
    return { ...doc, regexScripts };
};

/** 複製一條正則，排在原本那條正下方 */
export const copyRegexScript = (doc: MeetingPresetDoc, scriptId: string): { doc: MeetingPresetDoc; script: MeetingRegexScript } | null => {
    const at = doc.regexScripts.findIndex(r => r.id === scriptId);
    const source = doc.regexScripts[at];
    if (!source) return null;
    const script: MeetingRegexScript = {
        ...source,
        trimStrings: [...source.trimStrings],
        placement: [...source.placement],
        id: makeRegexId(),
        scriptName: copyNameFor(source.scriptName, doc.regexScripts.map(r => r.scriptName)),
    };
    return { doc: { ...doc, regexScripts: [...doc.regexScripts.slice(0, at + 1), script, ...doc.regexScripts.slice(at + 1)] }, script };
};

/** 複製一份：深拷貝，名字加「（副本）」 */
export const duplicatePresetDoc = (doc: MeetingPresetDoc): MeetingPresetDoc => ({
    ...JSON.parse(JSON.stringify(doc)),
    name: `${doc.name}（副本）`,
});

/**
 * 見面畫面重讀預設時用：同一份、沒改過就沿用手上那份；正則內容沒變就沿用原本那個正則陣列。
 * 見面畫面的顯示快取跟著正則陣列走，陣列換了就整串重跑正則、裝飾卡片的 iframe 全部重建
 * （正則裡有 {{random}} 時每則的結果還會不一樣）——只改了條目文字不該付這個代價（2026-12-18）。
 */
export const keepSameRegexScripts = (
    prev: MeetingPresetRecord | null,
    next: MeetingPresetRecord | null,
): MeetingPresetRecord | null => {
    if (!prev || !next || prev.id !== next.id) return next;
    if (prev.name === next.name && JSON.stringify(prev.doc) === JSON.stringify(next.doc)) return prev;
    const before = prev.doc.regexScripts;
    const after = next.doc.regexScripts;
    if (before === after) return next;
    if (JSON.stringify(before ?? null) !== JSON.stringify(after ?? null)) return next;
    return { ...next, doc: { ...next.doc, regexScripts: before } };
};
