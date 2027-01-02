
import React, { useState, useRef, useEffect } from 'react';
import { ArrowsClockwise, DotsThree, PencilSimple, Trash, X } from '@phosphor-icons/react';
import { CharacterCustomMeter } from '../../types';
import { convertMeterValue, formatMeterValue } from '../../utils/customMeterContext';

interface CustomMeterPanelProps {
    /** 'text' = 心聲（一段正文）；'number' = 好感度（數值條，0～100 或雙向 -100～100） */
    kind: 'text' | 'number';
    heading: string;
    icon: string;
    description: string;
    entries: CharacterCustomMeter[];
    onChange: (entries: CharacterCustomMeter[]) => void;
    /** 傳整條 entry：生成時要接著上一次的結果寫 */
    onGenerate: (entry: CharacterCustomMeter) => Promise<Partial<Pick<CharacterCustomMeter, 'content' | 'value' | 'statusNote'>> | null>;
    emptyHint: string;
    /** 「+ 新增…」那顆的字（沒給用 heading） */
    addLabel?: string;
    /** 標題說明底下多放的東西（好感度系統的連結） */
    note?: React.ReactNode;
}

function randomPastelHex(): string {
    const h = Math.floor(Math.random() * 360);
    return hslToHex(h, 62, 82);
}

function hslToHex(h: number, s: number, l: number): string {
    const sNorm = s / 100, lNorm = l / 100;
    const k = (n: number) => (n + h / 30) % 12;
    const a = sNorm * Math.min(lNorm, 1 - lNorm);
    const f = (n: number) => lNorm - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    const toHex = (x: number) => Math.round(255 * x).toString(16).padStart(2, '0');
    return `#${toHex(f(0))}${toHex(f(8))}${toHex(f(4))}`;
}

/** 選單、確認打開時自己捲到看得見的地方（寫在元件外，重畫時才不會一直捲） */
const keepInView = (node: HTMLElement | null) => node?.scrollIntoView({ block: 'nearest' });

const genId = () => `cm_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

type AutoMode = 'manual' | 'hours' | 'turns';
type MeterRangeForm = 'bipolar' | 'unipolar';

/** 雙向條的負分顏色：偏冷，跟條目本身的粉嫩色一眼分得出正負 */
const NEGATIVE_COLOR = '#8ea6d6';

/** entry.autoUpdate ↔ 表單裡的 (mode, interval 字符串) 互轉，manual 就是沒有 autoUpdate。 */
function autoUpdateToForm(au?: CharacterCustomMeter['autoUpdate']): { mode: AutoMode; interval: string } {
    if (!au) return { mode: 'manual', interval: '24' };
    return { mode: au.mode, interval: String(au.interval) };
}

function formToAutoUpdate(mode: AutoMode, interval: string): CharacterCustomMeter['autoUpdate'] {
    if (mode === 'manual') return undefined;
    const n = Math.max(1, parseInt(interval, 10) || (mode === 'hours' ? 24 : 5));
    return { mode, interval: n };
}

const CustomMeterPanel: React.FC<CustomMeterPanelProps> = ({
    kind, heading, icon, description, entries, onChange, onGenerate, emptyHint, addLabel, note
}) => {
    const [adding, setAdding] = useState(false);
    const [newTitle, setNewTitle] = useState('');
    const [newPrompt, setNewPrompt] = useState('');
    const [newAutoMode, setNewAutoMode] = useState<AutoMode>('manual');
    const [newAutoInterval, setNewAutoInterval] = useState('24');
    const [newShare, setNewShare] = useState(false);
    // 新增的好感度預設雙向（2026-10-11）；舊條目沒設 range，照舊 0～100
    const [newRange, setNewRange] = useState<MeterRangeForm>('bipolar');
    const [busyId, setBusyId] = useState<string | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    /** 哪張卡的「⋯」開著、走到哪一步（選單／問要不要刪） */
    const [menu, setMenu] = useState<{ id: string; step: 'menu' | 'delete' } | null>(null);
    const [editTitle, setEditTitle] = useState('');
    const [editPrompt, setEditPrompt] = useState('');
    const [editAutoMode, setEditAutoMode] = useState<AutoMode>('manual');
    const [editAutoInterval, setEditAutoInterval] = useState('24');
    const [editShare, setEditShare] = useState(false);
    const [editRange, setEditRange] = useState<MeterRangeForm>('unipolar');

    const entriesRef = useRef(entries);
    useEffect(() => { entriesRef.current = entries; }, [entries]);

    const regenerate = async (entry: CharacterCustomMeter) => {
        setBusyId(entry.id);
        try {
            const patch = await onGenerate(entry);
            if (patch === null) return;
            onChange(entriesRef.current.map(e => e.id === entry.id ? { ...e, ...patch, updatedAt: Date.now() } : e));
        } finally {
            setBusyId(null);
        }
    };

    const handleAdd = async () => {
        const title = newTitle.trim();
        const prompt = newPrompt.trim();
        if (!title || !prompt) return;
        const autoUpdate = formToAutoUpdate(newAutoMode, newAutoInterval);
        const entry: CharacterCustomMeter = {
            id: genId(), title, prompt, color: randomPastelHex(), autoUpdate,
            ...(newShare ? { shareWithChar: true } : {}),
            ...(kind === 'number' && newRange === 'bipolar' ? { range: 'bipolar' as const } : {}),
        };
        setAdding(false);
        setNewShare(false);
        setNewTitle('');
        setNewPrompt('');
        setNewAutoMode('manual');
        setNewAutoInterval('24');
        setNewRange('bipolar');
        onChange([...entriesRef.current, entry]);
        await regenerate(entry);
    };

    const handleDelete = (id: string) => {
        onChange(entriesRef.current.filter(e => e.id !== id));
        setMenu(null);
    };

    const startEdit = (entry: CharacterCustomMeter) => {
        setMenu(null);
        setEditingId(entry.id);
        setEditTitle(entry.title);
        setEditPrompt(entry.prompt);
        const form = autoUpdateToForm(entry.autoUpdate);
        setEditAutoMode(form.mode);
        setEditAutoInterval(form.interval);
        setEditShare(!!entry.shareWithChar);
        setEditRange(entry.range === 'bipolar' ? 'bipolar' : 'unipolar');
    };

    const saveEdit = () => {
        const title = editTitle.trim();
        const prompt = editPrompt.trim();
        if (!title || !prompt || !editingId) { setEditingId(null); return; }
        const autoUpdate = formToAutoUpdate(editAutoMode, editAutoInterval);
        onChange(entriesRef.current.map(e => {
            if (e.id !== editingId) return e;
            // 切換範圍時把分數換算過去（50 → 0、85 → 70），意思不變
            const range = kind === 'number' && editRange === 'bipolar' ? 'bipolar' as const : undefined;
            const value = kind === 'number' ? convertMeterValue(e.value, e.range, range) : e.value;
            return {
                ...e, title, prompt, autoUpdate, shareWithChar: editShare || undefined, range, value,
                ...(autoUpdate?.mode === 'turns' ? {} : { turnsSinceAutoUpdate: undefined }),
            };
        }));
        setEditingId(null);
    };

    /** 自動更新節奏的三段選擇 + 數字輸入，加號表單和編輯表單共用。 */
    const renderAutoUpdateControl = (mode: AutoMode, setMode: (m: AutoMode) => void, intervalValue: string, setIntervalValue: (v: string) => void) => (
        <div>
            <div className="text-[10px] font-bold text-slate-400 mb-1">自動更新</div>
            <div className="flex gap-1.5">
                {([
                    ['manual', '不自動'],
                    ['hours', '按小時'],
                    ['turns', '按對話輪數'],
                ] as [AutoMode, string][]).map(([m, label]) => (
                    <button
                        key={m}
                        type="button"
                        onClick={() => setMode(m)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors ${mode === m ? 'bg-pink-500 text-white' : 'bg-slate-100 text-slate-500'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>
            {mode !== 'manual' && (
                <div className="flex items-center gap-1.5 mt-1.5">
                    <span className="text-[11px] text-slate-500">每</span>
                    <input
                        type="number"
                        min={1}
                        value={intervalValue}
                        onChange={e => setIntervalValue(e.target.value)}
                        className="w-14 bg-white/70 border border-slate-200/60 rounded-lg px-2 py-1 text-xs text-center"
                    />
                    <span className="text-[11px] text-slate-500">{mode === 'hours' ? '小時自動重新生成一次（填 24 即一天一更）' : '輪對話（角色回覆計數）自動重新生成一次'}</span>
                </div>
            )}
        </div>
    );

    /** 好感度的範圍（雙向／單向），加號表單和編輯表單共用；心聲沒有這個。 */
    const renderRangeControl = (value: MeterRangeForm, setValue: (v: MeterRangeForm) => void) => kind === 'number' && (
        <div>
            <div className="text-[10px] font-bold text-slate-400 mb-1">範圍</div>
            <div className="flex gap-1.5">
                {([
                    ['bipolar', '雙向 -100～100'],
                    ['unipolar', '單向 0～100'],
                ] as [MeterRangeForm, string][]).map(([r, label]) => (
                    <button
                        key={r}
                        type="button"
                        onClick={() => setValue(r)}
                        className={`px-2.5 py-1 rounded-lg text-[10px] font-bold transition-colors ${value === r ? 'bg-pink-500 text-white' : 'bg-slate-100 text-slate-500'}`}
                    >
                        {label}
                    </button>
                ))}
            </div>
            <div className="text-[10px] text-slate-400 mt-1">{value === 'bipolar' ? '0 是中立，負數是反感、失望；可以掉到負的' : '0 到 100，最低就是 0'}</div>
        </div>
    );

    /** 「帶進聊天」開關，加號表單和編輯表單共用。 */
    const renderShareControl = (value: boolean, setValue: (v: boolean) => void) => (
        <label className="flex items-start gap-2 cursor-pointer select-none">
            <input type="checkbox" checked={value} onChange={e => setValue(e.target.checked)} className="mt-0.5 accent-pink-500" />
            <span className="text-[11px] text-slate-600 leading-snug">
                帶進聊天
                <span className="block text-[10px] text-slate-400">
                    {kind === 'text' ? '角色自己知道心裡在想什麼，會影響說話的語氣' : '只帶那句狀態心聲，不帶數字；角色知道自己現在的狀態'}
                </span>
            </span>
        </label>
    );

    return (
        <div className="space-y-3">
            <div>
                <div className="text-xs font-bold text-slate-700 mb-1">{icon} {heading}</div>
                <p className="text-[11px] text-slate-500 leading-relaxed">{description}</p>
                {note}
            </div>

            {entries.length === 0 && !adding && (
                <div className="text-[11px] text-slate-400 bg-slate-50 border border-dashed border-slate-200 rounded-lg px-3 py-2">
                    {emptyHint}
                </div>
            )}

            <div className="space-y-2">
                {entries.map(entry => (
                    <div
                        key={entry.id}
                        className="rounded-2xl border px-3.5 py-3"
                        style={{ backgroundColor: entry.color + '1a', borderColor: entry.color + '55' }}
                    >
                        {editingId === entry.id ? (
                            <div className="space-y-2">
                                <input
                                    type="text"
                                    value={editTitle}
                                    onChange={e => setEditTitle(e.target.value)}
                                    placeholder="標題"
                                    className="w-full bg-white/70 border border-slate-200/60 rounded-xl px-3 py-2 text-xs font-bold focus:bg-white transition-all"
                                />
                                <textarea
                                    value={editPrompt}
                                    onChange={e => setEditPrompt(e.target.value)}
                                    placeholder="生成用的提示詞"
                                    rows={2}
                                    className="w-full bg-white/70 border border-slate-200/60 rounded-xl px-3 py-2 text-xs resize-none focus:bg-white transition-all"
                                />
                                {renderRangeControl(editRange, setEditRange)}
                                {renderAutoUpdateControl(editAutoMode, setEditAutoMode, editAutoInterval, setEditAutoInterval)}
                                {renderShareControl(editShare, setEditShare)}
                                <div className="flex gap-2">
                                    <button onClick={saveEdit} className="flex-1 py-1.5 bg-pink-500 text-white text-[11px] font-bold rounded-lg active:scale-95 transition-transform">保存</button>
                                    <button onClick={() => setEditingId(null)} className="flex-1 py-1.5 bg-slate-100 text-slate-500 text-[11px] font-bold rounded-lg active:scale-95 transition-transform">取消</button>
                                </div>
                            </div>
                        ) : (
                            <>
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                    <span className="text-xs font-bold" style={{ color: entry.color }}>{entry.title}</span>
                                    <div className="flex items-center gap-1 -mr-2 -my-1.5 shrink-0 text-slate-400">
                                        <button
                                            onClick={() => regenerate(entry)}
                                            disabled={busyId === entry.id}
                                            aria-label="重新生成"
                                            title="重新生成"
                                            className="w-9 h-9 grid place-items-center rounded-full hover:text-pink-500 hover:bg-pink-500/10 transition-colors disabled:opacity-50"
                                        >
                                            <ArrowsClockwise size={14} weight="bold" className={busyId === entry.id ? 'animate-spin' : ''} />
                                        </button>
                                        {/* 編輯、刪除收在「⋯」裡：以前垃圾桶跟鉛筆擠在一起，誤按整條就沒了；搬進編輯表單又沒人找得到（Liora 2027-01-02） */}
                                        <button
                                            onClick={() => setMenu(menu?.id === entry.id ? null : { id: entry.id, step: 'menu' })}
                                            aria-label={menu?.id === entry.id ? '收回' : '更多'}
                                            aria-expanded={menu?.id === entry.id}
                                            className="w-9 h-9 grid place-items-center rounded-full hover:text-pink-500 hover:bg-pink-500/10 transition-colors"
                                        >
                                            {menu?.id === entry.id ? <X size={14} weight="bold" /> : <DotsThree size={20} weight="bold" />}
                                        </button>
                                    </div>
                                </div>
                                {menu?.id === entry.id && (menu.step === 'menu' ? (
                                    <div key="menu" ref={keepInView} className="mb-2 flex gap-2">
                                        <button onClick={() => startEdit(entry)} className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-white border border-slate-200 text-slate-600 text-xs font-bold rounded-xl active:scale-95 transition-transform">
                                            <PencilSimple size={14} weight="bold" />編輯
                                        </button>
                                        <button onClick={() => setMenu({ id: entry.id, step: 'delete' })} className="flex-1 flex items-center justify-center gap-1.5 py-2.5 bg-white border border-red-200 text-red-500 text-xs font-bold rounded-xl active:scale-95 transition-transform">
                                            <Trash size={14} weight="bold" />刪除
                                        </button>
                                    </div>
                                ) : (
                                    <div key="delete" ref={keepInView} className="mb-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2.5" role="alertdialog" aria-label="確定刪除">
                                        <p className="text-[11px] leading-relaxed text-red-600">刪掉「{entry.title}」？標題、提示詞和現在的內容會一起消失，救不回來。</p>
                                        {/* 「確定刪除」放左邊：「刪除」在右邊，下面的卡捲動後兩者會疊在同一個位置，手快連點兩下要碰到的是「先不刪」 */}
                                        <div className="mt-2 flex gap-2">
                                            <button onClick={() => handleDelete(entry.id)} className="flex-1 py-2.5 bg-red-500 text-white text-xs font-bold rounded-xl active:scale-95 transition-transform">確定刪除</button>
                                            <button onClick={() => setMenu(null)} className="flex-1 py-2.5 bg-white border border-slate-200 text-slate-600 text-xs font-bold rounded-xl active:scale-95 transition-transform">先不刪</button>
                                        </div>
                                    </div>
                                ))}
                                {kind === 'text' ? (
                                    <p className="text-[11px] text-slate-600 leading-relaxed whitespace-pre-wrap">
                                        {entry.content || (busyId === entry.id ? '生成中…' : '尚未生成，點「重新生成」試試')}
                                    </p>
                                ) : (
                                    <div>
                                        {(entry.statusNote || busyId === entry.id) && (
                                            <div className="text-[9px] text-slate-500 truncate mb-1">
                                                {busyId === entry.id ? '生成中…' : entry.statusNote}
                                            </div>
                                        )}
                                        {entry.range === 'bipolar' ? (
                                            // 雙向：0 在正中間，正的往右（條目顏色）、負的往左（冷色）
                                            <div className="relative h-2 w-full rounded-full bg-white/70 overflow-hidden">
                                                <div
                                                    className="absolute top-0 h-full transition-all"
                                                    style={(entry.value ?? 0) >= 0
                                                        ? { left: '50%', width: `${Math.min(100, entry.value ?? 0) / 2}%`, backgroundColor: entry.color, borderRadius: '0 9999px 9999px 0' }
                                                        : { right: '50%', width: `${Math.min(100, -(entry.value ?? 0)) / 2}%`, backgroundColor: NEGATIVE_COLOR, borderRadius: '9999px 0 0 9999px' }}
                                                />
                                                <div className="absolute top-0 left-1/2 h-full w-px -translate-x-1/2 bg-slate-400/60" />
                                            </div>
                                        ) : (
                                            <div className="h-2 w-full rounded-full bg-white/70 overflow-hidden">
                                                <div
                                                    className="h-full rounded-full transition-all"
                                                    style={{ width: `${Math.max(0, Math.min(100, entry.value ?? 0))}%`, backgroundColor: entry.color }}
                                                />
                                            </div>
                                        )}
                                        <div className="text-[10px] text-slate-500 mt-1 text-right">
                                            {typeof entry.value === 'number'
                                                ? `${formatMeterValue(entry.value, entry)}${entry.range === 'bipolar' ? '（-100～100）' : ' / 100'}`
                                                : (busyId === entry.id ? '生成中…' : '未評估')}
                                        </div>
                                    </div>
                                )}
                                {entry.shareWithChar && (
                                    <div className="text-[9px] font-bold mt-1.5" style={{ color: entry.color }}>💬 已帶進聊天{kind === 'number' ? '（只帶狀態，不帶數字）' : ''}</div>
                                )}
                                {entry.autoUpdate && (
                                    <div className="text-[9px] font-bold mt-1.5" style={{ color: entry.color }}>
                                        {entry.autoUpdate.mode === 'hours'
                                            ? `⏱ 每 ${entry.autoUpdate.interval} 小時自動更新`
                                            : `💬 每 ${entry.autoUpdate.interval} 輪對話自動更新${typeof entry.turnsSinceAutoUpdate === 'number' ? `（還差 ${Math.max(0, entry.autoUpdate.interval - entry.turnsSinceAutoUpdate)} 輪）` : ''}`}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                ))}
            </div>

            {adding ? (
                <div className="rounded-2xl border border-dashed border-slate-300 px-3.5 py-3 space-y-2">
                    <input
                        type="text"
                        value={newTitle}
                        onChange={e => setNewTitle(e.target.value)}
                        placeholder="標題，如「今日心事」"
                        className="w-full bg-white/70 border border-slate-200/60 rounded-xl px-3 py-2 text-xs font-bold focus:bg-white transition-all"
                        autoFocus
                    />
                    <textarea
                        value={newPrompt}
                        onChange={e => setNewPrompt(e.target.value)}
                        placeholder="針對這個標題的提示詞，會拼進生成請求裡"
                        rows={2}
                        className="w-full bg-white/70 border border-slate-200/60 rounded-xl px-3 py-2 text-xs resize-none focus:bg-white transition-all"
                    />
                    {renderRangeControl(newRange, setNewRange)}
                    {renderAutoUpdateControl(newAutoMode, setNewAutoMode, newAutoInterval, setNewAutoInterval)}
                    {renderShareControl(newShare, setNewShare)}
                    <div className="flex gap-2">
                        <button onClick={handleAdd} disabled={!newTitle.trim() || !newPrompt.trim()} className="flex-1 py-1.5 bg-pink-500 text-white text-[11px] font-bold rounded-lg active:scale-95 transition-transform disabled:opacity-40">
                            生成
                        </button>
                        <button onClick={() => { setAdding(false); setNewTitle(''); setNewPrompt(''); setNewAutoMode('manual'); setNewAutoInterval('24'); setNewShare(false); setNewRange('bipolar'); }} className="flex-1 py-1.5 bg-slate-100 text-slate-500 text-[11px] font-bold rounded-lg active:scale-95 transition-transform">
                            取消
                        </button>
                    </div>
                </div>
            ) : (
                <button
                    onClick={() => setAdding(true)}
                    className="w-full py-2 rounded-xl border border-dashed border-slate-300 text-slate-400 text-xs font-bold hover:bg-slate-50 transition-colors"
                >
                    + 新增{addLabel || heading}
                </button>
            )}
        </div>
    );
};

export default React.memo(CustomMeterPanel);
