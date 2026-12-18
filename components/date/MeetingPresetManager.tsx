import React, { useEffect, useMemo, useRef, useState } from 'react';
import ExpandableTextarea from '../common/ExpandableTextarea';
import { useOS } from '../../context/OSContext';
import { DB } from '../../utils/db';
import { notifyMeetingPresetUpdated, saveMeetingPresetDoc } from '../../utils/meetingPreset/store';
import { addPrompt, canDeletePrompt, moveGroupTo, movePromptTo, moveRegexScriptTo, removePrompt, sectionOfPrompt, UNGROUPED_SECTION_ID } from '../../utils/meetingPreset/edit';
import { DragHandle, DropLine, useDragSort, type DragSortItem } from '../common/useDragSort';
import MeetingRegexEditor, { newMeetingRegexScript } from './MeetingRegexEditor';
import type { MeetingPresetDoc, MeetingPresetPrompt, MeetingPresetRecord, MeetingPresetSlot } from '../../utils/meetingPreset/types';
import { isPresetFeatureSlot, PRESET_FEATURE_OFF_WARNING, PRESET_SLOT_LABELS } from '../../utils/meetingPreset/slotLabels';
import AskSoreButton from '../assistant/AskSoreButton';
import { PRESET_SPEED_HINT } from '../../utils/meetingPreset/speedHint';

// 見面自訂預設的管理頁：條目開關（照預設自帶的分組）、條目內容、{{getglobalvar}} 變數、
// 正則開關、生成參數。條目能新增、刪除（資料佔位只能關）、排序（按住把手拖：條目可跨組、整組也能拖）；正則能拖拉排序。
// 條目和正則的編輯頁都是全螢幕（2026-12-06 用戶回報：半窗跳出鍵盤後推不上去，上面的欄位碰不到）。
// 改了 600ms 後存一次（只存不廣播），關掉編輯頁時才發一次事件讓開著的見面畫面重讀——
// 每存一次就廣播的話，見面畫面會整串重跑正則、重建裝飾卡片，打字一卡十幾秒（2026-12-18）。

const SLOT_LABELS = PRESET_SLOT_LABELS;
const FEATURE_OFF_WARNING = PRESET_FEATURE_OFF_WARNING;
const isFeatureSlot = isPresetFeatureSlot;

type Tab = 'prompts' | 'vars' | 'regex' | 'params';

const Switch: React.FC<{ on: boolean; onToggle: () => void; label: string }> = ({ on, onToggle, label }) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={onToggle}
        className={`w-10 h-6 shrink-0 rounded-full transition-colors relative ${on ? 'bg-primary' : 'bg-slate-200'}`}>
        <span className={`absolute left-0 top-0.5 w-5 h-5 bg-white rounded-full shadow transition-transform ${on ? 'translate-x-[18px]' : 'translate-x-0.5'}`} />
    </button>
);


const MeetingPresetManager: React.FC<{ presetId: string; onClose: () => void }> = ({ presetId, onClose }) => {
    const { addToast, registerBackHandler } = useOS();
    const [record, setRecord] = useState<MeetingPresetRecord | null>(null);
    const [doc, setDoc] = useState<MeetingPresetDoc | null>(null);
    const [tab, setTab] = useState<Tab>('prompts');
    const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
    const [editing, setEditing] = useState<MeetingPresetPrompt | null>(null);
    const [editingRegexId, setEditingRegexId] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const [sorting, setSorting] = useState(false);
    const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scrollRef = useRef<HTMLDivElement | null>(null);

    // 拖拉排序（2026-12-10：箭頭一格一格點太累）。放的位置照手指的 y 算：條目＝哪一區、哪一條前面；整組／正則＝第幾個
    type DropTarget = { kind: 'prompt'; section: string; beforeId: string | null } | { kind: 'group' | 'regex'; index: number };
    const inRect = (el: Element, y: number) => { const r = el.getBoundingClientRect(); return y >= r.top && y <= r.bottom; };
    const midOf = (el: Element) => { const r = el.getBoundingClientRect(); return r.top + r.height / 2; };
    const resolveDrop = (item: DragSortItem, y: number): DropTarget | null => {
        const root = scrollRef.current;
        if (!root) return null;
        if (item.kind === 'group' || item.kind === 'regex') {
            const selector = item.kind === 'group' ? '[data-drag-card][data-group="1"]' : '[data-drag-regex]';
            const others = [...root.querySelectorAll<HTMLElement>(selector)].filter(el => (el.dataset.dragCard || el.dataset.dragRegex) !== item.id);
            return { kind: item.kind, index: others.filter(el => midOf(el) < y).length };
        }
        const rows = [...root.querySelectorAll<HTMLElement>('[data-drag-prompt]')].filter(el => el.dataset.dragPrompt !== item.id);
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            if (!inRect(row, y)) continue;
            const section = row.dataset.section!;
            if (y < midOf(row)) return { kind: 'prompt', section, beforeId: row.dataset.dragPrompt! };
            const next = rows[i + 1];
            return { kind: 'prompt', section, beforeId: next && next.dataset.section === section ? next.dataset.dragPrompt! : null };
        }
        for (const header of root.querySelectorAll<HTMLElement>('[data-drag-header]')) {
            if (!inRect(header, y)) continue;
            const section = header.dataset.dragHeader!;
            const first = header.dataset.open === '1' ? rows.find(r => r.dataset.section === section) : undefined;
            return { kind: 'prompt', section, beforeId: first ? first.dataset.dragPrompt! : null };
        }
        for (const card of root.querySelectorAll<HTMLElement>('[data-drag-card]')) {
            if (inRect(card, y)) return { kind: 'prompt', section: card.dataset.dragCard!, beforeId: null };
        }
        return null;
    };
    const { drag, start: startDrag, ghost } = useDragSort<DropTarget>({
        scrollRef,
        resolve: resolveDrop,
        onDrop: (item, target) => {
            const current = latest.current.doc;
            if (!current) return;
            if (target.kind === 'prompt') {
                const next = movePromptTo(current, item.id, target.section, target.beforeId);
                if (next === current) return;
                update(next);
                // 拖進收起的組：把那組打開，免得條目一放就看不見
                const landed = sectionOfPrompt(next, item.id);
                setOpenGroups(prev => (prev.has(landed) ? prev : new Set(prev).add(landed)));
            } else if (target.kind === 'group') {
                const next = moveGroupTo(current, item.id, target.index);
                if (next !== current) update(next);
            } else {
                const next = moveRegexScriptTo(current, item.id, target.index);
                if (next !== current) update(next);
            }
        },
    });
    const dropAt = (kind: 'prompt', section: string, beforeId: string | null) =>
        drag?.target?.kind === kind && drag.target.section === section && drag.target.beforeId === beforeId;
    const latest = useRef<{ record: MeetingPresetRecord | null; doc: MeetingPresetDoc | null }>({ record: null, doc: null });
    latest.current = { record, doc };

    useEffect(() => {
        DB.getMeetingPreset(presetId).then(found => {
            if (!found) { addToast('找不到這份預設', 'error'); onClose(); return; }
            setRecord(found);
            setDoc(found.doc);
        });
    }, [presetId]);

    // 自動存檔只存不廣播；關掉編輯頁時（存過才）發一次事件，開著的見面畫面這時才重讀。
    // 存檔排成一串，關掉時的那次和卸載時的那次不會重複存、重複發。
    const saveChain = useRef<Promise<void>>(Promise.resolve());
    const unsentChange = useRef(false);
    const flush = (final = false): Promise<void> => {
        if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
        saveChain.current = saveChain.current.then(async () => {
            const { record: r, doc: d } = latest.current;
            if (r && d && r.doc !== d) {
                const saved = await saveMeetingPresetDoc(r, d, { silent: true });
                latest.current = { record: saved, doc: latest.current.doc };
                setRecord(saved);
                unsentChange.current = true;
            }
            if (final && unsentChange.current) {
                unsentChange.current = false;
                notifyMeetingPresetUpdated();
            }
        }).catch(() => { addToast('預設沒存成功，再改一下試試', 'error'); });
        return saveChain.current;
    };
    useEffect(() => () => { void flush(true); }, []);

    const close = () => { void flush(true); onClose(); };
    useEffect(() => registerBackHandler(() => {
        if (editing) { setEditing(null); return true; }
        if (editingRegexId) { setEditingRegexId(null); return true; }
        close();
        return true;
    }), [registerBackHandler, editing, editingRegexId]);

    const update = (next: MeetingPresetDoc) => {
        setDoc(next);
        if (saveTimer.current) clearTimeout(saveTimer.current);
        saveTimer.current = setTimeout(() => { void flush(); }, 600);
    };
    const patchPrompt = (id: string, patch: Partial<MeetingPresetPrompt>) => {
        if (!doc) return;
        update({ ...doc, prompts: doc.prompts.map(p => (p.id === id ? { ...p, ...patch } : p)) });
    };

    // 分組：照預設自帶的分組；沒分到組的照順序歸到「未分組」
    const sections = useMemo(() => {
        if (!doc) return [];
        const byId = new Map(doc.prompts.map(p => [p.id, p]));
        const grouped = new Set<string>();
        const out = doc.groups.map(g => {
            const prompts = g.promptIds.map(id => byId.get(id)).filter((p): p is MeetingPresetPrompt => !!p);
            prompts.forEach(p => grouped.add(p.id));
            return { id: g.id, name: g.name, prompts };
        });
        const rest = doc.prompts.filter(p => !grouped.has(p.id));
        if (rest.length || !doc.groups.length) out.push({ id: UNGROUPED_SECTION_ID, name: doc.groups.length ? '未分組' : '全部條目', prompts: rest });
        const q = query.trim().toLowerCase();
        return q ? out.map(s => ({ ...s, prompts: s.prompts.filter(p => p.name.toLowerCase().includes(q)) })).filter(s => s.prompts.length) : out;
    }, [doc, query]);

    if (!doc || !record) {
        return <div className="fixed inset-0 z-[300] bg-slate-50 flex items-center justify-center text-sm text-slate-400">讀取中…</div>;
    }

    const tabButton = (id: Tab, label: string) => (
        <button key={id} onClick={() => { setTab(id); setSorting(false); }} className={`flex-1 py-2 rounded-lg text-xs font-bold transition-colors ${tab === id ? 'bg-white text-slate-700 shadow-sm' : 'text-slate-400'}`}>{label}</button>
    );
    const enabledCount = doc.prompts.filter(p => p.enabled).length;
    const genField = (key: keyof MeetingPresetDoc['generation'], label: string, step: string) => (
        <label key={key} className="flex items-center justify-between gap-4 py-3 border-b border-slate-100 last:border-0">
            <span className="text-sm text-slate-600">{label}</span>
            <input type="number" step={step} value={doc.generation[key] ?? ''} placeholder="不送"
                onChange={e => update({ ...doc, generation: { ...doc.generation, [key]: e.target.value === '' ? undefined : Number(e.target.value) } })}
                className="w-28 px-3 py-2 bg-slate-100 rounded-lg text-sm text-right outline-none focus:ring-1 focus:ring-primary/30" />
        </label>
    );

    return (
        <div className="fixed inset-0 z-[300] bg-slate-50 flex flex-col">
            {ghost}
            <div className="shrink-0 bg-white border-b border-slate-200 px-4 pb-3" style={{ paddingTop: 'max(0.75rem, var(--safe-top))' }}>
                <div className="flex items-center gap-2">
                    <button onClick={close} aria-label="返回" className="p-2 -ml-2 text-slate-600 active:scale-95">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                    </button>
                    <input value={doc.name} onChange={e => update({ ...doc, name: e.target.value })} aria-label="預設名稱"
                        className="flex-1 min-w-0 font-bold text-slate-700 bg-transparent outline-none" />
                    <span className="text-[11px] text-slate-400 shrink-0">開 {enabledCount} / {doc.prompts.length}</span>
                    <AskSoreButton compact location="preset" targetId={presetId} targetName={doc.name} />
                </div>
                <div className="mt-3 flex gap-1 p-1 bg-slate-100 rounded-xl">
                    {tabButton('prompts', '條目')}
                    {tabButton('vars', `變數${Object.keys(doc.globalVars).length ? ` ${Object.keys(doc.globalVars).length}` : ''}`)}
                    {tabButton('regex', `正則 ${doc.regexScripts.length}`)}
                    {tabButton('params', '參數')}
                </div>
            </div>

            <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3" style={{ paddingBottom: 'calc(var(--safe-bottom) + 2rem)' }}>
                {tab === 'prompts' && (
                    <>
                        <div className="flex gap-2 sticky -top-4 z-10 -mx-4 px-4 py-2 -mt-2 bg-slate-50">
                            <input value={query} onChange={e => setQuery(e.target.value)} placeholder="搜尋條目名稱" disabled={sorting}
                                className="flex-1 min-w-0 px-4 py-2.5 bg-white border border-slate-200 rounded-xl text-sm outline-none focus:ring-1 focus:ring-primary/30 disabled:opacity-50" />
                            <button type="button" onClick={() => { setSorting(v => !v); setQuery(''); }}
                                className={`shrink-0 px-4 rounded-xl text-sm font-bold border ${sorting ? 'bg-primary text-white border-primary' : 'bg-white text-slate-600 border-slate-200'}`}>{sorting ? '完成' : '排序'}</button>
                        </div>
                        <p className="px-1 text-[11px] leading-relaxed text-slate-400" data-testid="preset-speed-hint">{PRESET_SPEED_HINT}</p>
                        {(() => {
                            // 整組拖拉：第幾個「別的組」前面要畫線
                            const otherGroups = sections.filter(sec => sec.id !== UNGROUPED_SECTION_ID && sec.id !== (drag?.item.kind === 'group' ? drag.item.id : ''));
                            const groupLineAt = drag?.item.kind === 'group' && drag.target?.kind === 'group' ? drag.target.index : -1;
                            return sections.map(section => {
                            const open = openGroups.has(section.id) || !!query.trim() || sections.length === 1;
                            const on = section.prompts.filter(p => p.enabled).length;
                            const isGroup = section.id !== UNGROUPED_SECTION_ID;
                            const otherIndex = otherGroups.findIndex(sec => sec.id === section.id);
                            const lineBefore = groupLineAt >= 0 && ((otherIndex >= 0 && otherIndex === groupLineAt) || (!isGroup && groupLineAt === otherGroups.length));
                            const lineAfterLastGroup = groupLineAt >= 0 && isGroup && otherIndex === otherGroups.length - 1 && groupLineAt === otherGroups.length && !sections.some(sec => sec.id === UNGROUPED_SECTION_ID);
                            const draggingThis = drag?.item.kind === 'group' && drag.item.id === section.id;
                            return (
                                <React.Fragment key={section.id}>
                                {lineBefore && <DropLine />}
                                <div className={`bg-white rounded-2xl border border-slate-100 shadow-sm overflow-hidden ${draggingThis ? 'opacity-40' : ''}`} data-testid="preset-section"
                                    data-drag-card={section.id} data-group={isGroup ? '1' : '0'}>
                                    <div className={`flex items-center gap-2 pr-3 ${drag?.item.kind === 'prompt' && drag.target?.kind === 'prompt' && drag.target.section === section.id && !open ? 'bg-primary/10' : ''}`}
                                        data-drag-header={section.id} data-open={open ? '1' : '0'}>
                                        <button onClick={() => setOpenGroups(prev => { const n = new Set(prev); if (n.has(section.id)) n.delete(section.id); else n.add(section.id); return n; })}
                                            className="flex-1 min-w-0 flex items-center justify-between pl-4 py-3 text-left active:bg-slate-50">
                                            <span className="text-sm font-bold text-slate-700 truncate">{section.name}</span>
                                            <span className="text-[11px] text-slate-400 shrink-0 ml-2">{on} / {section.prompts.length}</span>
                                        </button>
                                        {sorting && isGroup && (
                                            <DragHandle label={`整組 ${section.name}`} onStart={e => startDrag({ kind: 'group', id: section.id, label: `整組：${section.name}` }, e)} />
                                        )}
                                    </div>
                                    {open && (
                                        <div className="border-t border-slate-100 divide-y divide-slate-50">
                                            {section.prompts.map(p => (
                                                <React.Fragment key={p.id}>
                                                {dropAt('prompt', section.id, p.id) && <DropLine className="my-0.5" />}
                                                <div className={`flex items-center gap-3 px-4 py-2.5 ${drag?.item.kind === 'prompt' && drag.item.id === p.id ? 'opacity-40' : ''}`}
                                                    data-drag-prompt={p.id} data-section={section.id}>
                                                    <button onClick={() => { if (!sorting) setEditing(p); }} className="flex-1 min-w-0 text-left">
                                                        <div className={`text-[13px] truncate ${p.enabled ? 'text-slate-700' : 'text-slate-400'}`}>{p.name}</div>
                                                        <div className="text-[10px] text-slate-300 truncate">
                                                            {p.slot ? (isFeatureSlot(p.slot) ? '內容由 Soren 照角色設定產生' : `資料佔位 · ${SLOT_LABELS[p.slot]}`) : `${p.role}${p.inChat ? ` · 插在倒數第 ${p.inChat.depth} 則` : ''}${p.content.trim() ? '' : ' · 空白'}`}
                                                        </div>
                                                        {isFeatureSlot(p.slot) && !p.enabled && (
                                                            <div className="text-[10px] text-amber-500 leading-snug whitespace-normal">{FEATURE_OFF_WARNING[p.slot]}</div>
                                                        )}
                                                    </button>
                                                    {sorting
                                                        ? <DragHandle label={p.name} onStart={e => startDrag({ kind: 'prompt', id: p.id, label: p.name }, e)} />
                                                        : <Switch on={p.enabled} onToggle={() => patchPrompt(p.id, { enabled: !p.enabled })} label={`切換 ${p.name}`} />}
                                                </div>
                                                </React.Fragment>
                                            ))}
                                            {dropAt('prompt', section.id, null) && <DropLine className="my-1" />}
                                            {!sorting && !query.trim() && (
                                                <button type="button" onClick={() => { const added = addPrompt(doc, section.id); update(added.doc); setEditing(added.prompt); }}
                                                    className="w-full px-4 py-2.5 text-left text-[13px] font-bold text-primary active:bg-slate-50">+ 新增條目</button>
                                            )}
                                        </div>
                                    )}
                                </div>
                                {lineAfterLastGroup && <DropLine />}
                                </React.Fragment>
                            );
                            });
                        })()}
                        <p className="text-[11px] text-slate-400 leading-relaxed px-1">條目照這裡的順序送出。按「排序」後，按住條目右邊的把手（六個點）上下拖，可以一口氣拖到想放的位置，也能拖進別的組（拖到收起的組名上就放進那組最後）；組名旁邊的把手是整組拖。拖到畫面上下邊緣會自動捲動。聊天記錄、角色描述這類資料佔位只能關、不能刪。Soren 的記憶、情緒、時間、語氣標籤這些（私聊還有表情包、轉帳這些功能），預設裡沒放的會補上；放了但關掉的就是不要，不補。</p>
                    </>
                )}

                {tab === 'vars' && (
                    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm p-4 space-y-3">
                        <p className="text-[11px] text-slate-400 leading-relaxed">預設裡用 {'{{getglobalvar::名字}}'} 讀的值。在 SillyTavern 裡通常由「預設助手」之類的腳本填，這裡直接寫。</p>
                        {Object.keys(doc.globalVars).length === 0 && <p className="text-sm text-slate-400">這份預設沒有用到。</p>}
                        {Object.entries(doc.globalVars).map(([name, value]) => (
                            <label key={name} className="block">
                                <span className="text-[11px] font-bold text-slate-500">{name}</span>
                                <textarea value={value} rows={value.length > 40 ? 3 : 1}
                                    onChange={e => update({ ...doc, globalVars: { ...doc.globalVars, [name]: e.target.value } })}
                                    className="mt-1 w-full px-3 py-2 bg-slate-100 rounded-lg text-sm outline-none resize-y focus:ring-1 focus:ring-primary/30" />
                            </label>
                        ))}
                    </div>
                )}

                {tab === 'regex' && (
                    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm divide-y divide-slate-50">
                        {doc.regexScripts.length === 0 && <p className="p-4 text-sm text-slate-400">這份預設沒有內嵌正則。</p>}
                        {doc.regexScripts.length > 1 && (
                            <div className="flex justify-end px-3 py-2">
                                <button type="button" onClick={() => setSorting(v => !v)}
                                    className={`px-3 py-1 rounded-lg text-xs font-bold border ${sorting ? 'bg-primary text-white border-primary' : 'bg-white text-slate-500 border-slate-200'}`}>{sorting ? '完成' : '排序'}</button>
                            </div>
                        )}
                        {doc.regexScripts.map((script, index) => {
                            const others = doc.regexScripts.filter(r => !(drag?.item.kind === 'regex' && drag.item.id === r.id));
                            const regexLineAt = drag?.item.kind === 'regex' && drag.target?.kind === 'regex' ? drag.target.index : -1;
                            const otherIndex = others.findIndex(r => r.id === script.id);
                            void index;
                            return (
                            <React.Fragment key={script.id}>
                            {regexLineAt >= 0 && otherIndex === regexLineAt && <DropLine className="my-0.5" />}
                            <div className={`flex items-center gap-3 px-4 py-2.5 ${drag?.item.kind === 'regex' && drag.item.id === script.id ? 'opacity-40' : ''}`} data-drag-regex={script.id}>
                                <button type="button" onClick={() => { if (!sorting) setEditingRegexId(script.id); }} className="flex-1 min-w-0 text-left">
                                    <div className={`text-[13px] truncate ${script.disabled ? 'text-slate-400' : 'text-slate-700'}`}>{script.scriptName}</div>
                                    <div className="text-[10px] text-slate-300">
                                        {[script.placement.includes(1) ? '用戶輸入' : '', script.placement.includes(2) ? 'AI 輸出' : ''].filter(Boolean).join('、') || '其它'}
                                        {' · '}{script.markdownOnly && script.promptOnly ? '只改顯示和送出' : script.markdownOnly ? '只改顯示' : script.promptOnly ? '只改送出' : '改存下的原文'}
                                    </div>
                                </button>
                                {sorting
                                    ? <DragHandle label={script.scriptName} onStart={e => startDrag({ kind: 'regex', id: script.id, label: script.scriptName }, e)} />
                                    : <Switch on={!script.disabled} label={`切換 ${script.scriptName}`}
                                        onToggle={() => update({ ...doc, regexScripts: doc.regexScripts.map(r => (r.id === script.id ? { ...r, disabled: !r.disabled } : r)) })} />}
                            </div>
                            {regexLineAt >= 0 && otherIndex === others.length - 1 && regexLineAt === others.length && <DropLine className="my-0.5" />}
                            </React.Fragment>
                            );
                        })}
                        {!sorting && <button type="button" onClick={() => { const created = newMeetingRegexScript(); update({ ...doc, regexScripts: [...doc.regexScripts, created] }); setEditingRegexId(created.id); }}
                            className="w-full px-4 py-3 text-left text-sm font-bold text-primary active:bg-slate-50">+ 新增正則</button>}
                    </div>
                )}
                {tab === 'regex' && <p className="text-[11px] text-slate-400 leading-relaxed px-1 mt-3">點一條就能改。正則照這個順序一條接一條跑，按「排序」後按住右邊的把手上下拖就能換順序。</p>}

                {tab === 'params' && (
                    <div className="bg-white rounded-2xl border border-slate-100 shadow-sm px-4">
                        {genField('temperature', '溫度', '0.05')}
                        {genField('topP', 'Top P', '0.01')}
                        {genField('frequencyPenalty', '頻率懲罰', '0.01')}
                        {genField('presencePenalty', '存在懲罰', '0.01')}
                        {genField('maxTokens', '最大回應長度（token）', '100')}
                        <label className="block py-3">
                            <span className="text-sm text-slate-600">助手預填（prefill）</span>
                            <ExpandableTextarea title="正文起筆（預填）" value={doc.assistantPrefill || ''} rows={2} placeholder="留空不送"
                                onChange={v => update({ ...doc, assistantPrefill: v || undefined })}
                                className="mt-2 w-full px-3 py-2 bg-slate-100 rounded-lg text-sm outline-none resize-y focus:ring-1 focus:ring-primary/30" />
                            <span className="text-[10px] text-slate-400">只有部分模型／中轉接受最後一則是助手訊息，不確定就留空。</span>
                        </label>
                    </div>
                )}
            </div>

            {editingRegexId && (() => {
                const script = doc.regexScripts.find(r => r.id === editingRegexId);
                if (!script) return null;
                return (
                    <MeetingRegexEditor
                        script={script}
                        onChange={next => update({ ...doc, regexScripts: doc.regexScripts.map(r => (r.id === next.id ? next : r)) })}
                        onDelete={() => { update({ ...doc, regexScripts: doc.regexScripts.filter(r => r.id !== script.id) }); setEditingRegexId(null); }}
                        onClose={() => setEditingRegexId(null)}
                    />
                );
            })()}

            {editing && (
                <div className="fixed inset-0 z-[310] bg-white flex flex-col" data-testid="preset-entry-page">
                    <div className="flex-1 min-h-0 w-full flex flex-col">
                        <div className="shrink-0 px-4 pb-3 border-b border-slate-100 flex items-center gap-2" style={{ paddingTop: 'max(0.75rem, var(--safe-top))' }}>
                            <button onClick={() => setEditing(null)} aria-label="返回" className="p-2 -ml-2 text-slate-600 active:scale-95">
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                            </button>
                            <input value={editing.name} onChange={e => { setEditing({ ...editing, name: e.target.value }); patchPrompt(editing.id, { name: e.target.value }); }}
                                className="flex-1 min-w-0 font-bold text-slate-700 outline-none" aria-label="條目名稱" />
                            <button onClick={() => setEditing(null)} className="text-sm text-primary font-bold px-2">完成</button>
                        </div>
                        <div className="flex-1 min-h-0 p-4 space-y-3 overflow-y-auto" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 2rem)' }}>
                            {editing.slot ? (
                                <p className="text-sm text-slate-500 leading-relaxed">這是{isFeatureSlot(editing.slot) ? ' Soren 功能' : '資料佔位'}：{SLOT_LABELS[editing.slot]}。內容由 Soren 照角色設定和開關產生，這裡只決定它放在哪個位置、要不要送。{isFeatureSlot(editing.slot) ? `關掉的話：${FEATURE_OFF_WARNING[editing.slot]}` : ''}</p>
                            ) : (
                                <>
                                    <div className="flex gap-2">
                                        {(['system', 'user', 'assistant'] as const).map(role => (
                                            <button key={role} onClick={() => { setEditing({ ...editing, role }); patchPrompt(editing.id, { role }); }}
                                                className={`px-3 py-1.5 rounded-full text-xs font-bold ${editing.role === role ? 'bg-primary text-white' : 'bg-slate-100 text-slate-500'}`}>{role}</button>
                                        ))}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-2 text-xs">
                                        <span className="text-slate-400">位置</span>
                                        {([['order', '照順序'], ['chat', '插進聊天記錄']] as const).map(([mode, label]) => {
                                            const active = mode === 'chat' ? !!editing.inChat : !editing.inChat;
                                            return (
                                                <button key={mode} type="button" onClick={() => {
                                                    const inChat = mode === 'chat' ? (editing.inChat || { depth: 4, order: 100 }) : undefined;
                                                    setEditing({ ...editing, inChat }); patchPrompt(editing.id, { inChat });
                                                }} className={`px-3 py-1.5 rounded-full font-bold ${active ? 'bg-primary text-white' : 'bg-slate-100 text-slate-500'}`}>{label}</button>
                                            );
                                        })}
                                        {editing.inChat && (
                                            <label className="flex items-center gap-1 text-slate-500">倒數第
                                                <input type="number" min={0} value={editing.inChat.depth} aria-label="插入深度"
                                                    onChange={e => { const inChat = { ...editing.inChat!, depth: Math.max(0, Math.floor(Number(e.target.value) || 0)) }; setEditing({ ...editing, inChat }); patchPrompt(editing.id, { inChat }); }}
                                                    className="w-14 px-2 py-1 bg-slate-100 rounded-lg text-center outline-none" />則
                                            </label>
                                        )}
                                    </div>
                                    <ExpandableTextarea title="預設條目" value={editing.content} rows={14}
                                        onChange={v => { setEditing({ ...editing, content: v }); patchPrompt(editing.id, { content: v }); }}
                                        className="w-full px-3 py-2 bg-slate-50 border border-slate-100 rounded-xl text-[13px] font-mono leading-relaxed outline-none resize-y select-text" />
                                </>
                            )}
                            {canDeletePrompt(editing) && (
                                <button type="button" onClick={() => {
                                    if (!window.confirm(`刪除條目「${editing.name}」？`)) return;
                                    update(removePrompt(doc, editing.id)); setEditing(null);
                                }} className="w-full py-2.5 rounded-xl bg-red-50 text-red-500 text-sm font-bold active:scale-95">刪除這個條目</button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default MeetingPresetManager;
