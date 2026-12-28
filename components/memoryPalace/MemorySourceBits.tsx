/**
 * 記憶宮殿畫面上的來源（plans/memory-palace-detail.md 4.2）：清單上的小標、照來源篩選、詳情頁的完整來源。
 * 推斷與文字一律走 utils/memoryPalace/sourceLabel.ts。
 */
import React from 'react';
import type { MemoryNode } from '../../utils/memoryPalace/types';
import {
    memoryJumpTarget, memorySourceKind, resolveMemorySource, sourceText,
    SOURCE_KIND_CHIP, SOURCE_KIND_ORDER, type MemorySourceKind,
} from '../../utils/memoryPalace/sourceLabel';

export type MemorySourceFilterValue = MemorySourceKind | 'unknown' | 'all';

const KIND_COLOR: Record<MemorySourceKind | 'unknown', string> = {
    chat: '#7c3aed',
    date: '#db2777',
    call: '#0891b2',
    story: '#9333ea',
    group: '#ea580c',
    pair: '#059669',
    diary: '#ca8a04',
    import: '#64748b',
    sim: '#6366f1',
    other: '#94a3b8',
    unknown: '#9ca3af',
};

const chipStyle = (color: string, active = true): React.CSSProperties => ({
    fontSize: 10, padding: '1px 6px', borderRadius: 4, fontWeight: 600, whiteSpace: 'nowrap',
    background: active ? `${color}1f` : 'white', color: active ? color : '#9ca3af',
    border: `1px solid ${active ? `${color}55` : '#e5e7eb'}`,
});

/** 清單上那條記憶的來源小標；推不出來就不顯示 */
export const MemorySourceChip: React.FC<{ node: MemoryNode }> = ({ node }) => {
    const source = resolveMemorySource(node);
    if (!source) return null;
    const color = KIND_COLOR[source.kind];
    const label = source.kind === 'date' && source.overview ? '見面總覽' : SOURCE_KIND_CHIP[source.kind];
    return <span style={chipStyle(color)} title={source.inferred ? '照舊記憶的線索推的' : undefined}>{label}</span>;
};

/** 只照種類的小標（記事牆的記事用：來源是本機回填的，不用推斷） */
export const SourceKindChip: React.FC<{ kind: MemorySourceKind }> = ({ kind }) => (
    <span style={chipStyle(KIND_COLOR[kind] || KIND_COLOR.other)}>{SOURCE_KIND_CHIP[kind] || SOURCE_KIND_CHIP.other}</span>
);

/** 照來源篩選：只列這些記憶裡有的類別，帶條數 */
export const MemorySourceFilter: React.FC<{
    nodes: MemoryNode[];
    value: MemorySourceFilterValue;
    onChange: (value: MemorySourceFilterValue) => void;
}> = ({ nodes, value, onChange }) => {
    const counts = new Map<MemorySourceKind | 'unknown', number>();
    for (const node of nodes) {
        const kind = memorySourceKind(node);
        counts.set(kind, (counts.get(kind) || 0) + 1);
    }
    const kinds = [...SOURCE_KIND_ORDER, 'unknown' as const].filter(kind => counts.get(kind));
    // 只有一種（或都不知道）就不用篩
    if (kinds.length <= 1 && value === 'all') return null;
    const button = (key: MemorySourceFilterValue, label: string, count: number) => {
        const active = value === key;
        const color = key === 'all' ? '#7c3aed' : KIND_COLOR[key];
        return (
            <button
                key={key}
                onClick={() => onChange(key)}
                style={{
                    padding: '3px 9px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                    border: active ? `2px solid ${color}` : '1px solid #d4d4d4',
                    background: active ? `${color}14` : 'white', color: active ? color : '#6b7280',
                }}
            >
                {label} <span style={{ opacity: 0.7 }}>{count}</span>
            </button>
        );
    };
    return (
        <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap', alignItems: 'center' }}>
            <span style={{ fontSize: 11, color: '#6b7280' }}>來源：</span>
            {button('all', '全部', nodes.length)}
            {kinds.map(kind => button(kind, kind === 'unknown' ? '不知道' : SOURCE_KIND_CHIP[kind], counts.get(kind) || 0))}
        </div>
    );
};

/** 篩選套在清單上 */
export const filterBySource = (nodes: MemoryNode[], value: MemorySourceFilterValue): MemoryNode[] =>
    value === 'all' ? nodes : nodes.filter(node => memorySourceKind(node) === value);

const fmtTime = (ts: number) => new Date(ts).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

/** 詳情頁：完整來源、場景時間、看原文、這條提到的人 */
export const MemorySourcePanel: React.FC<{
    node: MemoryNode;
    nameOf: (id: string) => string | undefined;
    onJump: () => void;
    onOpenPerson: (id: string) => void;
    /** 角色之間的事「誰不在場」寫這個角色認識的你的名字（不給就不寫這半句） */
    absentNames?: readonly string[];
}> = ({ node, nameOf, onJump, onOpenPerson, absentNames }) => {
    const source = resolveMemorySource(node);
    const jump = memoryJumpTarget(node);
    // 刪掉的角色找不到名字就不列
    const people = (node.aboutIds || []).filter(id => id !== node.charId)
        .flatMap(id => { const name = nameOf(id); return name ? [{ id, name }] : []; });
    const names = (node.aboutNames || []).filter(Boolean);
    if (!source && people.length === 0 && names.length === 0) return null;
    const color = source ? KIND_COLOR[source.kind] : KIND_COLOR.unknown;
    const span = source?.start && source?.end
        ? (source.start === source.end ? fmtTime(source.start) : `${fmtTime(source.start)} ～ ${fmtTime(source.end)}`)
        : '';
    return (
        <div style={{ padding: 10, borderRadius: 10, border: `1px solid ${color}33`, background: `${color}0d`, marginBottom: 12, fontSize: 12, color: '#4b5563' }}>
            {source && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <span style={chipStyle(color)}>{SOURCE_KIND_CHIP[source.kind]}</span>
                    <span style={{ fontWeight: 600, color: '#374151' }}>{sourceText(source, node, { ownerId: node.charId, nameOf, ...(absentNames?.length ? { absentNames } : {}) })}</span>
                    {source.inferred && <span style={{ fontSize: 10, color: '#9ca3af' }}>（舊記憶，照線索推的）</span>}
                </div>
            )}
            {span && <div style={{ marginTop: 4, fontSize: 11, color: '#6b7280' }}>那一場：{span}</div>}
            {jump && (
                <button
                    onClick={onJump}
                    style={{
                        marginTop: 8, padding: '4px 10px', borderRadius: 8, fontSize: 11, fontWeight: 700, cursor: 'pointer',
                        border: `1px solid ${color}66`, background: 'white', color,
                    }}
                >
                    {jump.kind === 'group' ? '打開這個群' : jump.kind === 'pair' && !jump.messageId ? '打開他們的私聊' : '看原文'}
                </button>
            )}
            {(people.length > 0 || names.length > 0) && (
                <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <span style={{ fontSize: 11, color: '#6b7280' }}>這條提到：</span>
                    {people.map(({ id, name }) => (
                        <button key={id} onClick={() => onOpenPerson(id)} style={{
                            fontSize: 11, padding: '2px 8px', borderRadius: 999, cursor: 'pointer',
                            border: '1px solid #ddd6fe', background: 'white', color: '#6d28d9', fontWeight: 600,
                        }}>{name}</button>
                    ))}
                    {names.map(name => (
                        <span key={name} style={{ fontSize: 11, padding: '2px 8px', borderRadius: 999, border: '1px solid #e5e7eb', color: '#6b7280' }}>{name}</span>
                    ))}
                </div>
            )}
        </div>
    );
};
