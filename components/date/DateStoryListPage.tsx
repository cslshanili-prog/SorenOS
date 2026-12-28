import React, { useEffect, useMemo, useState } from 'react';
import { ArrowsDownUp, BookOpen, CaretLeft, Check, Export, ListChecks, PencilSimple, Stack, Trash } from '@phosphor-icons/react';
import Modal from '../os/Modal';
import { joinedHostOf, listDateLabel, storyStatusText, type DateStoryListItem } from '../../utils/dateStoryList';
import { isFictionMeeting, meetingCast, meetingWithLabel } from '../../utils/meetingCast';
import type { DateStory } from '../../types';
import TokenImg from '../os/TokenImg';

/**
 * 見面記錄（plans/date-story-list.md）：一場故事一列，點進去用見面畫面讀（唯讀）。
 * 管理模式勾好幾場：導出、合併（照時間從舊到新接成一場，每場一章）、刪除。
 * 寫庫在 components/date/dateStoryListRun.ts，這頁只管畫面和確認。
 * 多人見面（plans/meeting-merge.md）：列上疊著其他人的頭像、寫「和A、B」；被找去的那場（掛在主角線上）
 * 只能讀、導出，改名、合併、刪除都在主角的見面記錄裡做。
 * 演的那場（plans/meeting-merge.md 7.4）：主角和每位演員的見面記錄都列，標「演的」；不能跟別場合併（訊息在演戲線程裡）。
 */

export interface StoryListPerson { name: string; avatar?: string }

export type StoryExportFormat = 'txt' | 'st';

/** 改名的小視窗（清單和閱讀頁共用） */
export const StoryRenameModal: React.FC<{
    item: DateStoryListItem | null;
    /** 合併完跳出來的：標題多一句提示 */
    afterMerge?: boolean;
    onClose: () => void;
    onSave: (item: DateStoryListItem, title: string) => Promise<void> | void;
}> = ({ item, afterMerge, onClose, onSave }) => {
    const [value, setValue] = useState('');
    const [saving, setSaving] = useState(false);
    useEffect(() => { setValue(item?.story?.title || (item && !item.story ? item.title : '')); }, [item?.key]);
    const save = async () => {
        if (!item || saving) return;
        setSaving(true);
        try { await onSave(item, value); onClose(); } finally { setSaving(false); }
    };
    return (
        <Modal isOpen={!!item} title={afterMerge ? '合併好了，取個名字？' : '故事名字'} onClose={() => { if (!saving) onClose(); }} footer={
            <div className="flex gap-3 w-full">
                <button onClick={onClose} disabled={saving} className="flex-1 py-3 bg-slate-100 rounded-2xl text-slate-600 font-bold">{afterMerge ? '先不改' : '取消'}</button>
                <button onClick={() => void save()} disabled={saving} className="flex-1 py-3 bg-slate-800 text-white rounded-2xl font-bold disabled:opacity-60">保存</button>
            </div>
        }>
            <input
                value={value}
                onChange={e => setValue(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') void save(); }}
                placeholder="留空就用開始日期"
                autoFocus
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-slate-300"
                data-testid="date-story-rename-input"
            />
            {item && !item.story && (
                <p className="mt-2 text-[11px] leading-relaxed text-slate-400">這是故事功能之前的見面，取了名字就收成一場已完結的故事。</p>
            )}
        </Modal>
    );
};

/** 導出一場：純文字或 SillyTavern 聊天檔 */
export const StoryExportModal: React.FC<{
    item: DateStoryListItem | null;
    onClose: () => void;
    onExport: (items: DateStoryListItem[], format: StoryExportFormat) => void;
}> = ({ item, onClose, onExport }) => (
    <Modal isOpen={!!item} title={`導出「${item?.title || ''}」`} onClose={onClose}>
        <div className="space-y-2">
            <button onClick={() => { if (item) onExport([item], 'txt'); onClose(); }}
                className="w-full py-3 rounded-2xl bg-slate-50 text-slate-700 text-sm font-medium">純文字（.txt）</button>
            <button onClick={() => { if (item) onExport([item], 'st'); onClose(); }}
                className="w-full py-3 rounded-2xl bg-violet-50 text-violet-600 text-sm font-medium">SillyTavern 聊天檔（.jsonl）</button>
        </div>
    </Modal>
);

interface Props {
    charName: string;
    /** 這份記錄是誰的（多人見面裡誰是「其他人」、哪幾場是被找去的） */
    viewerId?: string;
    /** 看的是哪條線：主角自己在別條線上那場（這張卡也在場過）也當成「別人那場」，只能讀（plans/meeting-merge.md 7.2） */
    viewerLine?: { personaKey?: string };
    /** 那場掛的那條線是哪張卡（標「X那條線」用） */
    lineNameOf?: (story: DateStory) => string | undefined;
    /** 頭像與名字（多人見面那幾列用） */
    people?: ReadonlyMap<string, StoryListPerson>;
    items: DateStoryListItem[];
    loading: boolean;
    busy: boolean;
    order: 'newest' | 'oldest';
    onToggleOrder: () => void;
    onBack: () => void;
    onOpen: (item: DateStoryListItem) => void;
    onRename: (item: DateStoryListItem, title: string) => Promise<void>;
    onExport: (items: DateStoryListItem[], format: StoryExportFormat) => void;
    onExportAll: () => void;
    /** 回傳合完那場在清單上的 key（拿來接著跳改名） */
    onMerge: (items: DateStoryListItem[]) => Promise<string | null>;
    onDelete: (items: DateStoryListItem[]) => Promise<void>;
    onImportSt: () => void;
}

const DateStoryListPage: React.FC<Props> = ({
    charName, viewerId, viewerLine, lineNameOf, people, items, loading, busy, order, onToggleOrder, onBack, onOpen, onRename, onExport, onExportAll, onMerge, onDelete, onImportSt,
}) => {
    const hostOf = (item: DateStoryListItem) => (viewerId ? joinedHostOf(item, viewerId, viewerLine) : undefined);
    const nameOf = (id: string) => people?.get(id)?.name;
    /** 頭像疊起來：這場除了自己以外的人，最多三位 */
    const othersOf = (item: DateStoryListItem) => (item.story && viewerId ? meetingCast(item.story).filter(id => id !== viewerId) : []);
    const [managing, setManaging] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [renameKey, setRenameKey] = useState<string | null>(null);
    const [renameAfterMerge, setRenameAfterMerge] = useState(false);
    const [exportKey, setExportKey] = useState<string | null>(null);
    const [confirm, setConfirm] = useState<null | { kind: 'merge' | 'delete'; keys: string[] }>(null);
    const [working, setWorking] = useState(false);

    // 清單變了（刪掉、合併）就把勾不到的拿掉
    useEffect(() => {
        setSelected(prev => {
            const alive = new Set(items.map(i => i.key));
            const next = new Set([...prev].filter(k => alive.has(k)));
            return next.size === prev.size ? prev : next;
        });
    }, [items]);

    const byKey = useMemo(() => new Map(items.map(i => [i.key, i] as const)), [items]);
    const pick = (keys: Iterable<string>) => [...keys].map(k => byKey.get(k)).filter((i): i is DateStoryListItem => !!i);
    const chosen = pick(selected);
    const renameItem = renameKey ? byKey.get(renameKey) ?? null : null;
    const exportItem = exportKey ? byKey.get(exportKey) ?? null : null;
    const confirmItems = confirm ? pick(confirm.keys).sort((a, b) => a.startAt - b.startAt) : [];

    const toggle = (key: string) => setSelected(prev => {
        const item = byKey.get(key);
        if (item && hostOf(item)) return prev;
        const next = new Set(prev);
        if (next.has(key)) next.delete(key); else next.add(key);
        return next;
    });
    const stopManaging = () => { setManaging(false); setSelected(new Set()); };

    const runConfirm = async () => {
        if (!confirm || working) return;
        setWorking(true);
        try {
            if (confirm.kind === 'merge') {
                const key = await onMerge(confirmItems);
                stopManaging();
                if (key) { setRenameAfterMerge(true); setRenameKey(key); }
            } else {
                await onDelete(confirmItems);
                stopManaging();
            }
            setConfirm(null);
        } finally {
            setWorking(false);
        }
    };

    const exportSelected = () => {
        if (!chosen.length) return;
        if (chosen.length === 1) { setExportKey(chosen[0].key); return; }
        onExport([...chosen].sort((a, b) => a.startAt - b.startAt), 'txt');
    };

    const iconButton = 'w-9 h-9 shrink-0 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-100 active:scale-95 transition disabled:opacity-40';
    const topButton = 'h-8 px-3 rounded-full text-xs font-bold flex items-center gap-1 active:scale-95 transition disabled:opacity-40';
    const confirmMessages = confirmItems.reduce((n, i) => n + i.messages.length, 0);

    return (
        <div className="h-full w-full bg-slate-50 flex flex-col" data-testid="date-story-list">
            <div className="border-b border-slate-200 bg-white shrink-0" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="h-14 flex items-center gap-2 px-3">
                    {managing ? (
                        <>
                            <div className="flex-1 text-sm font-bold text-slate-700 pl-1">已選 {selected.size} 場</div>
                            <button className={`${topButton} bg-slate-100 text-slate-600`} disabled={!chosen.length || busy} onClick={exportSelected}>
                                <Export size={14} />導出
                            </button>
                            <button className={`${topButton} bg-indigo-50 text-indigo-600`} disabled={chosen.length < 2 || busy || chosen.some(i => isFictionMeeting(i.story))}
                                title={chosen.some(i => isFictionMeeting(i.story)) ? '演的那場不能合併' : undefined}
                                onClick={() => setConfirm({ kind: 'merge', keys: [...selected] })} data-testid="date-story-merge">
                                <Stack size={14} />合併
                            </button>
                            <button className={`${topButton} bg-red-50 text-red-500`} disabled={!chosen.length || busy}
                                onClick={() => setConfirm({ kind: 'delete', keys: [...selected] })} data-testid="date-story-delete-many">
                                <Trash size={14} />刪除
                            </button>
                            <button className={`${topButton} bg-slate-800 text-white`} onClick={stopManaging}>
                                <Check size={14} />完成
                            </button>
                        </>
                    ) : (
                        <>
                            <button onClick={onBack} aria-label="返回" className="p-2 rounded-full text-slate-600 hover:bg-slate-100"><CaretLeft size={22} /></button>
                            <div className="flex-1 min-w-0">
                                <div className="font-bold text-slate-700 leading-tight">見面記錄</div>
                                <div className="text-[11px] text-slate-400 truncate">{charName}</div>
                            </div>
                            <button onClick={onToggleOrder} className={`${topButton} text-slate-500 border border-slate-200`} title="切換排序">
                                <ArrowsDownUp size={13} />{order === 'newest' ? '新 → 舊' : '舊 → 新'}
                            </button>
                            <button onClick={() => setManaging(true)} disabled={!items.length} className={`${topButton} text-slate-600 border border-slate-200`} data-testid="date-story-manage">
                                <ListChecks size={14} />管理
                            </button>
                        </>
                    )}
                </div>
            </div>

            <div className="flex-1 overflow-y-auto px-4 pt-4 space-y-2.5" style={{ paddingBottom: 'calc(var(--safe-bottom) + 1.5rem)' }}>
                {loading ? (
                    <div className="py-20 text-center text-xs text-slate-400">讀取中…</div>
                ) : items.length === 0 ? (
                    <div className="flex flex-col items-center justify-center h-64 text-slate-400 gap-2"><BookOpen size={44} className="opacity-50" /><span className="text-xs">還沒有見面記錄</span></div>
                ) : items.map(item => {
                    const active = item.status === 'active';
                    const checked = selected.has(item.key);
                    const chapters = item.story?.chapters?.length || 0;
                    const summary = item.story?.finalSummary?.text;
                    const host = hostOf(item);
                    const others = othersOf(item);
                    const withLabel = item.story && viewerId && others.length ? meetingWithLabel(item.story, viewerId, nameOf) : '';
                    const locked = managing && !!host;
                    return (
                        <div key={item.key}
                            role="button"
                            tabIndex={0}
                            data-testid="date-story-item"
                            data-status={item.status}
                            data-joined={host ? 'true' : undefined}
                            onClick={() => (managing ? toggle(item.key) : onOpen(item))}
                            className={`flex items-center gap-3 rounded-2xl border px-4 py-3 cursor-pointer transition active:scale-[0.99] ${
                                active ? 'bg-emerald-50 border-emerald-200' : 'bg-white border-slate-100'
                            } ${managing && checked ? 'ring-2 ring-indigo-300' : ''} ${locked ? 'opacity-50' : ''}`}
                        >
                            {managing && (
                                <span className={`w-5 h-5 shrink-0 rounded-md border-2 flex items-center justify-center ${checked ? 'bg-indigo-500 border-indigo-500 text-white' : locked ? 'border-slate-200 bg-slate-100' : 'border-slate-300 bg-white'}`}>
                                    {checked && <Check size={12} weight="bold" />}
                                </span>
                            )}
                            {others.length > 0 && (
                                <div className="flex -space-x-2 shrink-0" aria-hidden="true">
                                    {others.slice(0, 3).map(id => {
                                        const person = people?.get(id);
                                        return person?.avatar
                                            ? <TokenImg key={id} value={person.avatar} alt="" className="w-8 h-8 rounded-full object-cover ring-2 ring-white bg-slate-100" />
                                            : <span key={id} className="w-8 h-8 rounded-full ring-2 ring-white bg-slate-200 text-slate-500 text-xs font-bold flex items-center justify-center">{(person?.name || '?').slice(0, 1)}</span>;
                                    })}
                                </div>
                            )}
                            <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2 min-w-0">
                                    <span className={`font-bold truncate ${active ? 'text-emerald-800' : 'text-slate-800'}`}>{item.title}</span>
                                    {item.status !== 'completed' && (
                                        <span className={`shrink-0 text-[10px] px-1.5 py-0.5 rounded-full ${
                                            active ? 'bg-emerald-500 text-white' : item.status === 'ongoing' ? 'bg-amber-50 text-amber-600' : 'bg-slate-100 text-slate-500'
                                        }`}>{storyStatusText(item.status)}</span>
                                    )}
                                    {isFictionMeeting(item.story) && (
                                        <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-amber-50 text-amber-600" data-testid="date-story-play">演的</span>
                                    )}
                                    {host && (
                                        <span className="shrink-0 text-[10px] px-1.5 py-0.5 rounded-full bg-violet-50 text-violet-500" data-testid="date-story-joined">{host === viewerId ? `${(item.story && lineNameOf?.(item.story)) || '另一張卡'}那條線` : `${nameOf(host) || '別人'}那場`}</span>
                                    )}
                                </div>
                                <div className={`mt-0.5 text-[11px] ${active ? 'text-emerald-600/80' : 'text-slate-400'}`}>
                                    {item.messages.length} 條 · {listDateLabel(item.startAt)}{chapters > 1 ? ` · ${chapters} 章` : ''}{withLabel ? ` · ${withLabel}` : ''}
                                </div>
                                {summary && <div className="mt-1 text-[11px] text-slate-400 line-clamp-1">{summary}</div>}
                            </div>
                            {!managing && (
                                <div className="flex items-center -mr-2" onClick={e => e.stopPropagation()}>
                                    <button className={iconButton} aria-label="導出" disabled={busy} onClick={() => setExportKey(item.key)}><Export size={17} /></button>
                                    {!host && (
                                        <>
                                            <button className={iconButton} aria-label="改名" onClick={() => { setRenameAfterMerge(false); setRenameKey(item.key); }} data-testid="date-story-rename"><PencilSimple size={17} /></button>
                                            <button className={`${iconButton} hover:text-red-500`} aria-label="刪除" disabled={busy} onClick={() => setConfirm({ kind: 'delete', keys: [item.key] })}><Trash size={17} /></button>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    );
                })}

                {!managing && !loading && (
                    <div className="pt-4 grid grid-cols-2 gap-2">
                        <button onClick={onExportAll} disabled={busy || !items.length}
                            className="rounded-xl border border-slate-200 bg-white py-2.5 text-[11px] font-bold text-slate-500 disabled:opacity-40">導出全部（.txt）</button>
                        <button onClick={onImportSt}
                            className="rounded-xl border border-dashed border-slate-200 py-2.5 text-[11px] font-bold text-slate-500">匯入 SillyTavern 聊天</button>
                    </div>
                )}
            </div>

            <StoryRenameModal item={renameItem} afterMerge={renameAfterMerge} onClose={() => { setRenameKey(null); setRenameAfterMerge(false); }} onSave={onRename} />
            <StoryExportModal item={exportItem} onClose={() => setExportKey(null)} onExport={onExport} />

            <Modal isOpen={!!confirm} title={confirm?.kind === 'merge' ? `合併這 ${confirmItems.length} 場？` : `刪除這 ${confirmItems.length} 場？`}
                onClose={() => { if (!working) setConfirm(null); }} footer={
                    <div className="flex gap-3 w-full">
                        <button onClick={() => setConfirm(null)} disabled={working} className="flex-1 py-3 bg-slate-100 rounded-2xl text-slate-600 font-bold">取消</button>
                        <button onClick={() => void runConfirm()} disabled={working} data-testid="date-story-confirm"
                            className={`flex-1 py-3 rounded-2xl font-bold text-white disabled:opacity-60 ${confirm?.kind === 'merge' ? 'bg-indigo-500' : 'bg-red-500'}`}>
                            {working ? '處理中…' : confirm?.kind === 'merge' ? '合併' : '刪除'}
                        </button>
                    </div>
                }>
                {confirm?.kind === 'merge' ? (
                    <div className="text-sm text-slate-600 space-y-3">
                        <p className="text-xs text-slate-500 leading-relaxed">照時間從舊到新接成一場，每一場變成一章，像小說的篇章。合完可以取新名字。</p>
                        <ol className="space-y-1.5">
                            {confirmItems.map((item, index) => (
                                <li key={item.key} className="flex items-baseline gap-2">
                                    <span className="text-[10px] text-slate-400 w-10 shrink-0">第 {index + 1} 章</span>
                                    <span className="font-medium truncate">{item.title}</span>
                                    <span className="ml-auto text-[10px] text-slate-400 shrink-0">{listDateLabel(item.startAt)}</span>
                                </li>
                            ))}
                        </ol>
                        {confirmItems.some(i => i.status === 'active') && (
                            <p className="text-[11px] text-emerald-600">裡面有進行中的那場：合完還是進行中，下次見面接著演。</p>
                        )}
                        {confirmItems.some(i => i.story?.finalSummary) && (
                            <p className="text-[11px] text-slate-400">原本各場的整場總結會拿掉，要的話合完再寫一份。</p>
                        )}
                    </div>
                ) : (
                    <div className="text-sm text-slate-600 space-y-2">
                        <p>{confirmItems.map(i => `「${i.title}」`).join('、')}，共 {confirmMessages} 則，刪了就找不回來。</p>
                        {confirmItems.some(i => i.status === 'active') && (
                            <p className="text-[11px] text-amber-600">其中有進行中的那場，刪掉後下次見面會是新的故事。</p>
                        )}
                        {confirmItems.some(i => othersOf(i).length > 0) && (
                            <p className="text-[11px] text-slate-500">有幾場是好幾個人一起的：同場的人那邊的這幾段也會一起拿掉。</p>
                        )}
                        {confirmItems.some(i => isFictionMeeting(i.story)) && (
                            <p className="text-[11px] text-amber-600">演的那場：演員寫的演後筆記（「一起演過的戲」）也一起刪。</p>
                        )}
                        <p className="text-[11px] text-slate-400">已經整理進記憶宮殿的記憶不會跟著刪。</p>
                    </div>
                )}
            </Modal>
        </div>
    );
};

export default DateStoryListPage;
