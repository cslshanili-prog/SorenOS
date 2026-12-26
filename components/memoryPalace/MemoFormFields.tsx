/**
 * 記事牆「寫一條」「改這條」、私聊長按「記到記事牆」共用的兩格（plans/memory-memos.md 第 4 批）：
 * - 約定的狀態：只是一句話／還沒做到（說好什麼時候）／做到了（哪天）／沒做成
 * - 提到誰：角色從選人頁挑（跟行事曆同一頁，搜尋、照世界分組），不是角色的人寫名字
 */
import React, { useMemo, useState } from 'react';
import type { CharacterGroup, CharacterProfile } from '../../types';
import { MEMO_PROMISE_LABEL, type MemoPromiseState } from '../../utils/memoryPalace/memos';
import { isAltChar } from '../../utils/charAlt';
import { personKey } from '../../utils/personMatch';
import PersonPickerPage from '../calendar/PersonPickerPage';

const ACCENT = '#7c3aed';
const chip = (active: boolean, color = ACCENT): React.CSSProperties => ({
    padding: '5px 11px', borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
    border: `1px solid ${active ? color : '#e5e7eb'}`, background: active ? `${color}14` : '#fff', color: active ? color : '#64748b',
});
const label: React.CSSProperties = { fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' };
const input: React.CSSProperties = { padding: '8px 10px', borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 13, outline: 'none', boxSizing: 'border-box' };
const hint: React.CSSProperties = { fontSize: 11, color: '#94a3b8', marginTop: 4, lineHeight: 1.6 };

/** 約定狀態的顏色（牆上的小標也用） */
export const PROMISE_TONE: Record<'pending' | 'late' | 'done' | 'dropped', { color: string; bg: string }> = {
    pending: { color: '#b45309', bg: '#fffbeb' },
    late: { color: '#dc2626', bg: '#fef2f2' },
    done: { color: '#15803d', bg: '#f0fdf4' },
    dropped: { color: '#64748b', bg: '#f1f5f9' },
};

export type PromiseChoice = 'none' | MemoPromiseState;

export interface PromiseDraft {
    choice: PromiseChoice;
    due: string;
    dueDateKey: string;
    /** 做到了、沒做成是哪天 */
    settledDay: string;
}

export const MemoPromiseEditor: React.FC<{
    value: PromiseDraft;
    onChange: (next: PromiseDraft) => void;
    /** 這條線有故事的時鐘：日子是故事裡的日子 */
    hasClock: boolean;
}> = ({ value, onChange, hasClock }) => {
    const set = (patch: Partial<PromiseDraft>) => onChange({ ...value, ...patch });
    const choices: { key: PromiseChoice; text: string }[] = [
        { key: 'none', text: '只是記住這句話' },
        { key: 'pending', text: MEMO_PROMISE_LABEL.pending },
        { key: 'done', text: MEMO_PROMISE_LABEL.done },
        { key: 'dropped', text: MEMO_PROMISE_LABEL.dropped },
    ];
    return (
        <>
            <div style={label}>是要去做的事嗎</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {choices.map(c => <button key={c.key} onClick={() => set({ choice: c.key })} style={chip(value.choice === c.key, c.key === 'done' ? '#15803d' : c.key === 'pending' ? '#b45309' : ACCENT)}>{c.text}</button>)}
            </div>
            {value.choice !== 'none' && (
                <>
                    <div style={{ ...label, fontWeight: 600, color: '#475569' }}>說好什麼時候（照原話，可以不填）</div>
                    <input value={value.due} onChange={e => set({ due: e.target.value })} placeholder="例：年底前、下雪時、下週六" maxLength={24}
                        style={{ ...input, width: '100%' }} />
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                        <span style={{ fontSize: 12, color: '#475569' }}>講得出是哪天</span>
                        <input type="date" value={value.dueDateKey} onChange={e => set({ dueDateKey: e.target.value })} style={input} />
                        {value.dueDateKey && <button onClick={() => set({ dueDateKey: '' })} style={{ border: 'none', background: 'transparent', color: ACCENT, fontSize: 12, cursor: 'pointer' }}>清掉</button>}
                    </div>
                    {value.choice === 'pending' && <div style={hint}>聊天時這條會優先記得；過了那天還沒做，牆上會標出來，但不會自己改成沒做成。</div>}
                </>
            )}
            {(value.choice === 'done' || value.choice === 'dropped') && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 10 }}>
                    <span style={{ fontSize: 12, color: '#475569' }}>{value.choice === 'done' ? '哪天做到的' : '哪天確定做不成'}</span>
                    <input type="date" value={value.settledDay} onChange={e => set({ settledDay: e.target.value })} style={input} />
                </div>
            )}
            {hasClock && value.choice !== 'none' && <div style={hint}>這條線設了故事的時間，日子都是故事裡的日子。</div>}
        </>
    );
};

/** 提到誰：角色＋寫名字的人 */
export const MemoPeopleField: React.FC<{
    aboutIds: string[];
    aboutNames: string[];
    onChange: (ids: string[], names: string[]) => void;
    characters: CharacterProfile[];
    worlds: CharacterGroup[];
    /** 記事的主人（不能選自己） */
    ownerId: string;
    /** 名字下面那行小字 */
    note?: string;
}> = ({ aboutIds, aboutNames, onChange, characters, worlds, ownerId, note }) => {
    const [picking, setPicking] = useState(false);
    const [name, setName] = useState('');
    // 小號不列（列角色的地方一律藏小號），自己也不列
    const pickable = useMemo(() => characters.filter(c => c.id !== ownerId && !isAltChar(c)), [characters, ownerId]);
    const addName = () => {
        const n = name.trim().slice(0, 20);
        if (!n) return;
        // 寫的剛好是角色的名字：當成那位角色
        const hit = pickable.find(c => personKey(c.name) === personKey(n));
        if (hit) { if (!aboutIds.includes(hit.id)) onChange([...aboutIds, hit.id], aboutNames); }
        else if (!aboutNames.some(x => personKey(x) === personKey(n))) onChange(aboutIds, [...aboutNames, n]);
        setName('');
    };
    return (
        <>
            <div style={label}>提到誰</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                {aboutIds.map(id => (
                    <button key={id} onClick={() => onChange(aboutIds.filter(x => x !== id), aboutNames)} style={{ ...chip(true, '#475569'), padding: '3px 10px' }} aria-label="拿掉">
                        {characters.find(c => c.id === id)?.name || '（角色已不在）'} ×
                    </button>
                ))}
                {aboutNames.map(n => (
                    <button key={n} onClick={() => onChange(aboutIds, aboutNames.filter(x => x !== n))} style={{ ...chip(true, '#475569'), padding: '3px 10px' }} aria-label="拿掉">
                        {n} ×
                    </button>
                ))}
                <button onClick={() => setPicking(true)} style={{ ...chip(false), padding: '3px 10px' }}>＋ 選角色</button>
            </div>
            <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                <input value={name} onChange={e => setName(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') addName(); }}
                    placeholder="不是角色的人：寫名字（例：小雨的媽媽）" style={{ ...input, flex: 1, minWidth: 0 }} />
                <button onClick={addName} disabled={!name.trim()} style={{ ...chip(!!name.trim()), opacity: name.trim() ? 1 : 0.5 }}>加</button>
            </div>
            <div style={hint}>{note || '聊到這些人時，這條會比較容易想起來。內文裡寫到的角色存的時候會自己補上。'}</div>
            {picking && (
                <PersonPickerPage
                    characters={pickable}
                    worlds={worlds}
                    recent={[]}
                    title="提到誰"
                    scheduleBadge={false}
                    fixed
                    openWorldId={characters.find(c => c.id === ownerId)?.groupId}
                    onPick={p => {
                        if (p.kind !== 'persona' && !aboutIds.includes(p.id)) onChange([...aboutIds, p.id], aboutNames);
                        setPicking(false);
                    }}
                    onClose={() => setPicking(false)}
                />
            )}
        </>
    );
};
