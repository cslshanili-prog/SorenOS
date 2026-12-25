/**
 * 記事牆（plans/memory-memos.md 第 2 批）：宮殿裡的全螢幕頁。
 * 分「你／我／我想到的／身邊的人／往事」，篩選、搜尋、跳回原文、改、釘、刪、手寫一條；
 * 被換掉的劃掉顯示，看得到被哪條換掉。分類、篩選、那串的純邏輯在 utils/memoryPalace/memoWall.ts。
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { APIConfig, CharacterProfile, UserProfile } from '../../types';
import type { EmbeddingConfig } from '../../utils/memoryPalace/types';
import { personaNameForKey } from '../../utils/userPersona';
import { charAliases } from '../../utils/charIdentity';
import { trackEvent } from '../../utils/analytics';
import { MEMO_KIND_LABEL, MEMO_KINDS, MEMO_MAX_CHARS, MEMO_RECALL_PINNED_MAX, type MemoKind, type MemoryMemo, type MemoSubject } from '../../utils/memoryPalace/memos';
import {
    addManualMemo, deleteMemo, MemoDB, memoWallEnabled, onMemosChanged, restoreMemo, updateMemo,
} from '../../utils/memoryPalace/memoStore';
import {
    filterMemoWall, guessMemoSubject, manualMemoTime, memoAboutIds, memoCurrentVersion, memoDayLabel, memoHistory,
    memoJumpTarget, memoLineOf, memoTextUsable, memoWallCounts, memoWallDayKey, memoWallSections, MEMO_WALL_TABS,
    pinnedOverflow, type MemoWallTab,
} from '../../utils/memoryPalace/memoWall';
import { SourceKindChip } from './MemorySourceBits';
import { memoLineToday, memoLineUser, memoPeopleOf } from './memoWallRun';
import { MemoBackfillPage } from './MemoBackfillPage';
import { memoBackfillJob, onMemoBackfillJob } from './memoBackfillRun';

const ACCENT = '#7c3aed';
const PAGE = 60;

const card: React.CSSProperties = { borderRadius: 14, border: '1px solid #ede9fe', background: '#fff', padding: '11px 12px' };
const chip = (active: boolean, color = ACCENT): React.CSSProperties => ({
    padding: '5px 11px', borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
    border: `1px solid ${active ? color : '#e5e7eb'}`, background: active ? `${color}14` : '#fff', color: active ? color : '#64748b',
});
const smallTag: React.CSSProperties = { fontSize: 10, color: '#94a3b8', whiteSpace: 'nowrap' };
const primaryBtn: React.CSSProperties = { flex: 1, padding: '11px 0', borderRadius: 12, border: 'none', fontWeight: 700, fontSize: 14, color: '#fff', background: ACCENT, cursor: 'pointer' };
const ghostBtn: React.CSSProperties = { flex: 1, padding: '11px 0', borderRadius: 12, border: '1px solid #ddd6fe', fontWeight: 600, fontSize: 13, color: ACCENT, background: '#faf8ff', cursor: 'pointer' };
const dangerBtn: React.CSSProperties = { ...ghostBtn, border: '1px solid #fecaca', color: '#dc2626', background: '#fff5f5' };

const ORIGIN_LABEL: Record<MemoryMemo['origin'], string> = { extraction: '整理時寫的', manual: '你記下的', backfill: '補齊過往時寫的' };
/** 詳情頁「關於」那格：你、我帶上名字 */
const subjectText = (memo: MemoryMemo, charName: string, userName: string): string => {
    if (memo.kind === 'thought') return `${charName}自己想到的`;
    if (memo.subject === 'user') return `你（${userName}）`;
    if (memo.subject === 'self') return `${charName}自己`;
    return '身邊的人';
};

const Shell: React.FC<{ title: string; onBack: () => void; right?: React.ReactNode; children: React.ReactNode; z?: number }> = ({ title, onBack, right, children, z = 240 }) => (
    <div style={{
        position: 'fixed', inset: 0, zIndex: z, background: '#ffffff', display: 'flex', flexDirection: 'column',
        paddingTop: 'var(--safe-top, env(safe-area-inset-top, 0px))', paddingBottom: 'env(safe-area-inset-bottom, 0px)',
    }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px', borderBottom: '1px solid #f1f5f9' }}>
            <button onClick={onBack} style={{ border: 'none', background: 'transparent', color: ACCENT, fontSize: 14, fontWeight: 600, cursor: 'pointer', padding: 4 }}>‹ 返回</button>
            <div style={{ fontSize: 16, fontWeight: 800, color: '#1f1147', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</div>
            {right}
        </div>
        <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px 28px' }}>{children}</div>
    </div>
);

interface Props {
    char: CharacterProfile;
    characters: CharacterProfile[];
    userProfileBase: UserProfile;
    /** 從「看原文」回來：直接開這條 */
    focusMemoId?: string;
    onClose: () => void;
    onJump: (memo: MemoryMemo) => void;
    onOpenPerson: (memo: MemoryMemo, personId: string) => void;
    /** 補的記事出自哪條記憶：打開那條（plans/memory-memos.md 第 3 批） */
    onOpenMemory?: (memo: MemoryMemo, memoryId: string) => void;
    /** 補齊過往要的 API（記憶副 API、向量化、主 API） */
    backfill: {
        lightLLM?: { baseUrl?: string; apiKey?: string; model?: string } | null;
        embedding?: EmbeddingConfig | null;
        apiConfig: APIConfig;
    };
    toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type FormState = { mode: 'add'; replaces?: MemoryMemo } | { mode: 'edit'; memo: MemoryMemo };

export const MemoWallPage: React.FC<Props> = ({ char, characters, userProfileBase, focusMemoId, onClose, onJump, onOpenPerson, onOpenMemory, backfill, toast }) => {
    const [memos, setMemos] = useState<MemoryMemo[] | null>(null);
    const [tab, setTab] = useState<MemoWallTab>('all');
    const [kind, setKind] = useState<MemoKind | 'all'>('all');
    const [line, setLine] = useState<string>('all');
    const [pinnedOnly, setPinnedOnly] = useState(false);
    const [query, setQuery] = useState('');
    const [shown, setShown] = useState(PAGE);
    const [detailId, setDetailId] = useState<string | null>(focusMemoId || null);
    const [form, setForm] = useState<FormState | null>(null);
    const [backfillOpen, setBackfillOpen] = useState(false);
    const [backfillRunning, setBackfillRunning] = useState(() => !!memoBackfillJob(char.id));
    useEffect(() => onMemoBackfillJob(() => setBackfillRunning(!!memoBackfillJob(char.id))), [char.id]);

    const reload = React.useCallback(() => {
        MemoDB.getByCharId(char.id).then(setMemos).catch(() => setMemos([]));
    }, [char.id]);
    useEffect(() => { reload(); return onMemosChanged(charId => { if (!charId || charId === char.id) reload(); }); }, [char.id, reload]);
    useEffect(() => { setShown(PAGE); }, [tab, kind, line, pinnedOnly, query]);

    const lineKeys = useMemo(() => {
        const keys = [...(char.knownPersonaKeys || [])];
        if (char.primaryPersonaKey && !keys.includes(char.primaryPersonaKey)) keys.unshift(char.primaryPersonaKey);
        return keys;
    }, [char.knownPersonaKeys, char.primaryPersonaKey]);
    const primaryKey = char.primaryPersonaKey || lineKeys[0];
    const multiLine = lineKeys.length > 1;
    const lineName = (key: string) => personaNameForKey(userProfileBase, key);
    const nameOf = (id: string) => characters.find(c => c.id === id)?.name;
    const ctx = { primaryKey, nameOf };
    const all = memos || [];
    const wallOn = memoWallEnabled();

    const filter = { kind, line: multiLine ? line : 'all', pinnedOnly, query };
    const list = useMemo(() => filterMemoWall(all, { tab, ...filter }, ctx),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [all, tab, kind, line, pinnedOnly, query, primaryKey]);
    const counts = useMemo(() => memoWallCounts(all, filter, ctx),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [all, kind, line, pinnedOnly, query, primaryKey]);
    const sections = useMemo(() => memoWallSections(list), [list]);
    const overflow = pinnedOverflow(all);

    const track = (动作: string) => trackEvent('记事墙操作', { 动作 });

    // 照日子分組的那幾段，組頭就是日子，每條不再寫一次；釘起來的那段才寫
    const metaLine = (m: MemoryMemo, withDate: boolean) => (
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 5 }}>
            {withDate && <span style={smallTag}>{memoDayLabel(memoWallDayKey(m))}</span>}
            <span style={{ ...smallTag, color: '#7c3aed' }}>{MEMO_KIND_LABEL[m.kind]}</span>
            {m.source && <SourceKindChip kind={m.source.kind} />}
            {multiLine && <span style={smallTag}>跟「{lineName(memoLineOf(m, primaryKey))}」</span>}
            {m.origin !== 'extraction' && <span style={smallTag}>{ORIGIN_LABEL[m.origin]}</span>}
        </div>
    );

    const renderRow = (m: MemoryMemo, withDate: boolean) => {
        const changed = m.status === 'changed';
        const history = changed ? [] : memoHistory(m, all);
        return (
            <div key={m.id} onClick={() => setDetailId(m.id)} style={{ ...card, marginBottom: 8, cursor: 'pointer', opacity: changed ? 0.7 : 1 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                    <div style={{ flex: 1, fontSize: 14, lineHeight: 1.6, color: '#1f2937', textDecoration: changed ? 'line-through' : 'none' }}>{m.text}</div>
                    {m.pinned && !changed && <span style={{ fontSize: 12, color: ACCENT }} aria-label="釘起來的">📌</span>}
                </div>
                {metaLine(m, withDate)}
                {changed && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>已經不是這樣了（換成的那條不在了）</div>}
                {history.length > 0 && (
                    <div style={{ marginTop: 6, paddingTop: 6, borderTop: '1px dashed #ede9fe' }}>
                        {history.slice(-2).map(h => (
                            <div key={h.id} style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.6 }}>
                                以前：<span style={{ textDecoration: 'line-through' }}>{h.text}</span>
                            </div>
                        ))}
                        {history.length > 2 && <div style={{ fontSize: 11, color: '#94a3b8' }}>還有 {history.length - 2} 條更早的</div>}
                    </div>
                )}
            </div>
        );
    };

    const detail = detailId ? all.find(m => m.id === detailId) : undefined;
    // 那條被刪了就回清單。只認「讀到過、現在不見了」的：剛存好的新一條，清單還沒重讀時也是找不到
    const seenIds = React.useRef(new Set<string>());
    useEffect(() => {
        if (!detailId || !memos) return;
        if (memos.some(m => m.id === detailId)) seenIds.current.add(detailId);
        else if (seenIds.current.has(detailId)) setDetailId(null);
    }, [detailId, memos]);

    if (backfillOpen) {
        return (
            <MemoBackfillPage
                char={char}
                characters={characters}
                userProfileBase={userProfileBase}
                lightLLM={backfill.lightLLM}
                embedding={backfill.embedding}
                apiConfig={backfill.apiConfig}
                onClose={() => setBackfillOpen(false)}
                toast={toast}
            />
        );
    }

    if (form) {
        return (
            <MemoForm
                key={form.mode === 'edit' ? form.memo.id : `add-${form.replaces?.id || ''}`}
                state={form}
                char={char}
                characters={characters}
                userProfileBase={userProfileBase}
                lineKeys={lineKeys}
                multiLine={multiLine}
                lineName={lineName}
                defaultLine={line !== 'all' ? line : undefined}
                onClose={() => setForm(null)}
                onSaved={(id, verb) => { setForm(null); if (id) setDetailId(id); track(verb); }}
                toast={toast}
            />
        );
    }

    if (detail) {
        return (
            <MemoDetail
                memo={detail}
                all={all}
                charName={char.name}
                multiLine={multiLine}
                lineName={lineName}
                primaryKey={primaryKey}
                nameOf={nameOf}
                onBack={() => setDetailId(null)}
                onOpen={id => setDetailId(id)}
                onEdit={() => setForm({ mode: 'edit', memo: detail })}
                onReplace={() => setForm({ mode: 'add', replaces: detail })}
                onJump={() => { track('看原文'); onJump(detail); }}
                onOpenPerson={id => onOpenPerson(detail, id)}
                onOpenMemory={onOpenMemory && detail.source?.memoryId ? () => { track('看那条记忆'); onOpenMemory(detail, detail.source!.memoryId!); } : undefined}
                onTogglePin={async () => {
                    await updateMemo(detail, { pinned: !detail.pinned });
                    track(detail.pinned ? '取消钉' : '钉');
                }}
                onRestore={async (m) => {
                    await restoreMemo(m);
                    track('恢复');
                    toast('放回牆上了', 'success');
                }}
                onDelete={async (mode) => {
                    await deleteMemo(detail, mode);
                    track('删');
                    setDetailId(null);
                    toast('刪掉了', 'success');
                }}
            />
        );
    }

    return (
        <Shell title={`記事牆 · ${char.name}`} onBack={onClose} right={
            <button onClick={() => setForm({ mode: 'add' })} style={{ border: 'none', background: ACCENT, color: '#fff', fontSize: 13, fontWeight: 700, borderRadius: 10, padding: '6px 12px', cursor: 'pointer' }}>＋ 寫一條</button>
        }>
            <div style={{ fontSize: 12, lineHeight: 1.8, color: '#475569', padding: '10px 12px', borderRadius: 14, background: '#f8f7ff', border: '1px solid #ede9fe' }}>
                一句話的小事：誰給了誰什麼、喜歡和不吃的、習慣、答應的事、身邊的人、往事、{char.name}自己想到的。
                整理記憶時順便寫，聊天時相關的會想起來；釘起來的每次都帶著。
            </div>
            {!wallOn && (
                <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.7, color: '#b45309', padding: '10px 12px', borderRadius: 14, background: '#fffbeb', border: '1px solid #fde68a' }}>
                    記事牆現在關著：整理時不會寫新的，聊天時也不會想起來。要打開到「記憶宮殿 → 全局設置」。
                </div>
            )}
            <button onClick={() => { track('补齐过往'); setBackfillOpen(true); }} style={{
                display: 'flex', alignItems: 'center', gap: 8, width: '100%', marginTop: 10, padding: '10px 12px', borderRadius: 14,
                border: '1px solid #ede9fe', background: '#fff', cursor: 'pointer', textAlign: 'left',
            }}>
                <span style={{ flex: 1, fontSize: 13, color: '#334155', lineHeight: 1.6 }}>
                    <b style={{ color: '#1f1147' }}>補齊過往</b>　以前聊過的、早就寫成記憶的事，把裡面的小事補上牆
                </span>
                <span style={{ fontSize: 12, color: ACCENT, whiteSpace: 'nowrap' }}>{backfillRunning ? '補齊中 ›' : '›'}</span>
            </button>
            {overflow > 0 && (
                <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.7, color: '#475569' }}>
                    釘起來的有 {overflow + MEMO_RECALL_PINNED_MAX} 條，聊天時只帶最新的 {MEMO_RECALL_PINNED_MAX} 條。
                </div>
            )}

            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', marginTop: 14, paddingBottom: 2 }}>
                {MEMO_WALL_TABS.map(t => (
                    <button key={t.key} onClick={() => setTab(t.key)} style={chip(tab === t.key)}>
                        {t.label}<span style={{ marginLeft: 4, fontSize: 11, opacity: 0.7 }}>{counts[t.key]}</span>
                    </button>
                ))}
            </div>

            <input
                value={query}
                onChange={e => setQuery(e.target.value)}
                placeholder="搜尋（內文、提到的人、種類）"
                style={{ marginTop: 10, width: '100%', boxSizing: 'border-box', padding: '9px 12px', borderRadius: 12, border: '1px solid #e5e7eb', fontSize: 13, outline: 'none' }}
            />

            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', marginTop: 10, paddingBottom: 2 }}>
                <button onClick={() => setKind('all')} style={chip(kind === 'all', '#475569')}>全部種類</button>
                {MEMO_KINDS.map(k => (
                    <button key={k} onClick={() => setKind(kind === k ? 'all' : k)} style={chip(kind === k, '#475569')}>{MEMO_KIND_LABEL[k]}</button>
                ))}
            </div>
            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', marginTop: 8, paddingBottom: 2 }}>
                <button onClick={() => setPinnedOnly(!pinnedOnly)} style={chip(pinnedOnly, '#db2777')}>📌 只看釘起來的</button>
                {multiLine && <>
                    <button onClick={() => setLine('all')} style={chip(line === 'all', '#0891b2')}>每條線</button>
                    {lineKeys.map(k => (
                        <button key={k} onClick={() => setLine(line === k ? 'all' : k)} style={chip(line === k, '#0891b2')}>跟「{lineName(k)}」</button>
                    ))}
                </>}
            </div>

            {memos === null && <div style={{ marginTop: 24, textAlign: 'center', fontSize: 13, color: '#94a3b8' }}>讀取中…</div>}
            {memos !== null && list.length === 0 && (
                <div style={{ marginTop: 24, textAlign: 'center', fontSize: 13, color: '#94a3b8', lineHeight: 1.8 }}>
                    {all.length === 0 ? '還沒有記事。整理記憶時會順便寫，也可以按右上角自己寫一條。' : '這裡沒有符合的記事。'}
                </div>
            )}
            {(() => {
                let budget = shown;
                return sections.map(sec => {
                    if (budget <= 0) return null;
                    const items = sec.memos.slice(0, budget);
                    budget -= items.length;
                    return (
                        <div key={sec.key} style={{ marginTop: 16 }}>
                            <div style={{ fontSize: 12, fontWeight: 800, color: sec.key === 'pinned' ? '#db2777' : '#1f1147', marginBottom: 6 }}>{sec.title}</div>
                            {items.map(m => renderRow(m, sec.key === 'pinned'))}
                        </div>
                    );
                });
            })()}
            {list.length > shown && (
                <button onClick={() => setShown(shown + PAGE)}
                    style={{ width: '100%', marginTop: 8, padding: '9px 0', borderRadius: 12, border: '1px dashed #ddd6fe', background: '#faf8ff', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                    再顯示 {Math.min(PAGE, list.length - shown)} 條（還有 {list.length - shown} 條）
                </button>
            )}
        </Shell>
    );
};

// ─── 一條的詳情 ────────────────────────────────────────

const MemoDetail: React.FC<{
    memo: MemoryMemo;
    all: MemoryMemo[];
    charName: string;
    multiLine: boolean;
    lineName: (key: string) => string;
    primaryKey?: string;
    nameOf: (id: string) => string | undefined;
    onBack: () => void;
    onOpen: (id: string) => void;
    onEdit: () => void;
    onReplace: () => void;
    onJump: () => void;
    onOpenPerson: (id: string) => void;
    onOpenMemory?: () => void;
    onTogglePin: () => Promise<void>;
    onRestore: (memo: MemoryMemo) => Promise<void>;
    onDelete: (mode: 'restore' | 'all') => Promise<void>;
}> = ({ memo, all, charName, multiLine, lineName, primaryKey, nameOf, onBack, onOpen, onEdit, onReplace, onJump, onOpenPerson, onOpenMemory, onTogglePin, onRestore, onDelete }) => {
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [busy, setBusy] = useState(false);
    useEffect(() => { setConfirmDelete(false); }, [memo.id]);
    const changed = memo.status === 'changed';
    const history = changed ? [] : memoHistory(memo, all);
    const current = changed ? memoCurrentVersion(memo, all) : undefined;
    const target = memoJumpTarget(memo);
    const run = (fn: () => Promise<void>) => async () => {
        if (busy) return;
        setBusy(true);
        try { await fn(); } finally { setBusy(false); }
    };
    const jumpLabel = target?.kind === 'group' ? '打開這個群' : target?.kind === 'pair' ? '打開他們的私聊' : '看原文';
    const row = (label: string, value: React.ReactNode) => (
        <div style={{ display: 'flex', gap: 10, fontSize: 13, lineHeight: 1.7, padding: '6px 0', borderBottom: '1px solid #f8fafc' }}>
            <div style={{ width: 64, flexShrink: 0, color: '#94a3b8' }}>{label}</div>
            <div style={{ flex: 1, color: '#334155', minWidth: 0 }}>{value}</div>
        </div>
    );
    return (
        <Shell title="記事" onBack={onBack}>
            <div style={{ ...card, padding: '14px 14px' }}>
                <div style={{ fontSize: 16, lineHeight: 1.7, color: '#1f2937', fontWeight: 600, textDecoration: changed ? 'line-through' : 'none' }}>{memo.text}</div>
                {memo.pinned && !changed && <div style={{ fontSize: 12, color: '#db2777', marginTop: 4 }}>📌 釘起來了：每次聊天都帶著</div>}
            </div>

            {changed && (
                <div style={{ marginTop: 10, fontSize: 13, lineHeight: 1.7, color: '#475569', padding: '10px 12px', borderRadius: 14, background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                    已經不是這樣了。
                    {current
                        ? <> 換成了：<button onClick={() => onOpen(current.id)} style={{ border: 'none', background: 'transparent', color: ACCENT, fontWeight: 600, cursor: 'pointer', padding: 0, fontSize: 13 }}>{current.text} ›</button></>
                        : ' 換成的那條已經不在了。'}
                </div>
            )}

            <div style={{ marginTop: 12 }}>
                {row('種類', MEMO_KIND_LABEL[memo.kind])}
                {row('關於', subjectText(memo, charName, lineName(memoLineOf(memo, primaryKey))))}
                {row('哪天', `${memoDayLabel(memoWallDayKey(memo))}${memo.storyDateKey ? '（故事裡的日子）' : ''}`)}
                {multiLine && row('哪條線', `跟「${lineName(memoLineOf(memo, primaryKey))}」`)}
                {row('來源', memo.source
                    ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}><SourceKindChip kind={memo.source.kind} />{memo.source.label && <span>{memo.source.label}</span>}</span>
                    : '—')}
                {row('怎麼來的', ORIGIN_LABEL[memo.origin])}
                {((memo.aboutIds?.length || 0) + (memo.aboutNames?.length || 0)) > 0 && row('提到的人', (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {(memo.aboutIds || []).map(id => {
                            const name = nameOf(id);
                            return name
                                ? <button key={id} onClick={() => onOpenPerson(id)} style={{ ...chip(false), padding: '3px 10px' }}>{name} ›</button>
                                : <span key={id} style={{ fontSize: 12, color: '#94a3b8' }}>（角色已不在）</span>;
                        })}
                        {(memo.aboutNames || []).map(n => <span key={n} style={{ fontSize: 12, color: '#475569', padding: '3px 0' }}>{n}</span>)}
                    </div>
                ))}
            </div>

            {target && (
                <button onClick={onJump} style={{ ...ghostBtn, width: '100%', flex: 'none', marginTop: 14 }}>{jumpLabel}</button>
            )}
            {onOpenMemory && (
                <button onClick={onOpenMemory} style={{ ...ghostBtn, width: '100%', flex: 'none', marginTop: 8 }}>看那條記憶</button>
            )}

            {history.length > 0 && (
                <div style={{ marginTop: 18 }}>
                    <div style={{ fontSize: 13, fontWeight: 800, color: '#1f1147', marginBottom: 6 }}>以前（被這條換掉的）</div>
                    {[...history].reverse().map(h => (
                        <div key={h.id} style={{ ...card, marginBottom: 8, background: '#fafafa' }}>
                            <div style={{ fontSize: 13, color: '#64748b', textDecoration: 'line-through', lineHeight: 1.6 }}>{h.text}</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                                <span style={smallTag}>{memoDayLabel(memoWallDayKey(h))}</span>
                                <span style={{ flex: 1 }} />
                                <button onClick={run(() => onRestore(h))} disabled={busy} style={{ border: 'none', background: 'transparent', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>其實還是這樣，放回牆上</button>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
                {!changed && <button onClick={onEdit} style={ghostBtn}>改</button>}
                {!changed && <button onClick={run(onTogglePin)} disabled={busy} style={ghostBtn}>{memo.pinned ? '取消釘' : '釘起來'}</button>}
                {!changed && <button onClick={onReplace} style={ghostBtn}>這件事變了</button>}
                {changed && <button onClick={run(() => onRestore(memo))} disabled={busy} style={ghostBtn}>其實還是這樣，放回牆上</button>}
            </div>
            {!confirmDelete
                ? <button onClick={() => setConfirmDelete(true)} style={{ ...dangerBtn, width: '100%', flex: 'none', marginTop: 10 }}>刪除</button>
                : (
                    <div style={{ marginTop: 12, padding: '12px 12px', borderRadius: 14, border: '1px solid #fecaca', background: '#fff5f5' }}>
                        <div style={{ fontSize: 13, color: '#7f1d1d', lineHeight: 1.7, marginBottom: 10 }}>
                            {history.length > 0 ? '這條換掉過別條。要怎麼刪？' : '刪了就想不起來了，確定嗎？'}
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {history.length > 0 && <button onClick={run(() => onDelete('restore'))} disabled={busy} style={{ ...dangerBtn, flex: 'none' }}>刪掉，讓上一條回到牆上</button>}
                            <button onClick={run(() => onDelete('all'))} disabled={busy} style={{ ...dangerBtn, flex: 'none' }}>{history.length > 0 ? '連以前的一起刪' : '確定刪除'}</button>
                            <button onClick={() => setConfirmDelete(false)} style={{ ...ghostBtn, flex: 'none' }}>不刪了</button>
                        </div>
                    </div>
                )}
        </Shell>
    );
};

// ─── 手寫一條、改一條、這件事變了 ─────────────────────────

export const MemoForm: React.FC<{
    state: FormState;
    char: CharacterProfile;
    characters: CharacterProfile[];
    userProfileBase: UserProfile;
    lineKeys: string[];
    multiLine: boolean;
    lineName: (key: string) => string;
    defaultLine?: string;
    onClose: () => void;
    onSaved: (id: string | undefined, verb: string) => void;
    toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ state, char, characters, userProfileBase, lineKeys, multiLine, lineName, defaultLine, onClose, onSaved, toast }) => {
    const editing = state.mode === 'edit' ? state.memo : undefined;
    const replaces = state.mode === 'add' ? state.replaces : undefined;
    const base = editing || replaces;
    const [text, setText] = useState(editing?.text || '');
    const [kind, setKind] = useState<MemoKind>(base?.kind || 'taste');
    const [subject, setSubject] = useState<MemoSubject>(base?.subject || 'user');
    const [subjectTouched, setSubjectTouched] = useState(!!base);
    const [personaKey, setPersonaKey] = useState<string | undefined>(base ? base.personaKey : (defaultLine && defaultLine !== char.primaryPersonaKey ? defaultLine : undefined));
    const [day, setDay] = useState('');
    const [hasClock, setHasClock] = useState(false);
    const [pinned, setPinned] = useState(!!replaces?.pinned);
    const [aboutIds, setAboutIds] = useState<string[]>(editing?.aboutIds || replaces?.aboutIds || []);
    const [saving, setSaving] = useState(false);
    const people = useMemo(() => memoPeopleOf(characters), [characters]);
    const lineUser = memoLineUser(userProfileBase, char, personaKey);

    useEffect(() => {
        if (editing) return;
        let alive = true;
        void memoLineToday(char, personaKey).then(r => { if (alive) { setDay(r.dayKey); setHasClock(r.hasClock); } });
        return () => { alive = false; };
    }, [char, personaKey, editing]);
    useEffect(() => {
        if (subjectTouched || !text) return;
        setSubject(guessMemoSubject(text, { userNames: [lineUser.name, ...lineUser.aliases], charNames: [char.name, ...charAliases(char)] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [text, subjectTouched]);

    const effectiveSubject: MemoSubject = kind === 'thought' ? 'self' : subject;
    const tooLong = Array.from(text.trim()).length > MEMO_MAX_CHARS;
    const usable = memoTextUsable(text) && !tooLong && (editing || !!day);
    const lineChoice = (key: string) => (key === char.primaryPersonaKey ? undefined : key);
    const currentLineKey = personaKey || char.primaryPersonaKey || lineKeys[0];

    const save = async () => {
        if (!usable || saving) return;
        setSaving(true);
        try {
            if (editing) {
                const next = await updateMemo(editing, {
                    text, kind, subject: effectiveSubject,
                    aboutIds: memoAboutIds(text, people, char.id, aboutIds),
                });
                toast('改好了', 'success');
                onSaved(next.id, '改');
                return;
            }
            const now = Date.now();
            const time = manualMemoTime(day, { hasClock, now });
            const result = await addManualMemo({
                charId: char.id, text, kind, subject: effectiveSubject,
                ...(personaKey ? { personaKey } : {}),
                ...time,
                aboutIds: memoAboutIds(text, people, char.id, aboutIds),
                ...(pinned ? { pinned: true } : {}),
                ...(replaces ? { replacesId: replaces.id } : {}),
                now,
            });
            if (!result.memo) { toast('這條已經記過了', 'info'); setSaving(false); return; }
            toast(replaces ? '記下了，舊的那條劃掉了' : '記下了', 'success');
            onSaved(result.memo.id, replaces ? '这件事变了' : '手写');
        } catch (e: any) {
            toast(`沒存成：${e?.message || e}`, 'error');
            setSaving(false);
        }
    };

    const title = editing ? '改這條記事' : replaces ? '這件事變了' : '寫一條記事';
    return (
        <Shell title={title} onBack={onClose} z={250}>
            {replaces && (
                <div style={{ fontSize: 12, lineHeight: 1.7, color: '#475569', padding: '10px 12px', borderRadius: 14, background: '#f8f7ff', border: '1px solid #ede9fe', marginBottom: 12 }}>
                    存了之後，原本那條會劃掉，留在這條的「以前」：<br />
                    <span style={{ textDecoration: 'line-through', color: '#94a3b8' }}>{replaces.text}</span>
                </div>
            )}
            <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', marginBottom: 6 }}>一句話</div>
            <textarea
                value={text}
                onChange={e => setText(e.target.value)}
                rows={2}
                placeholder={`${MEMO_MAX_CHARS} 字以內，不用寫日期。例：${lineUser.name}不喜歡吃海鮮`}
                style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 12, border: `1px solid ${tooLong ? '#fca5a5' : '#e5e7eb'}`, fontSize: 14, lineHeight: 1.6, outline: 'none', resize: 'none', fontFamily: 'inherit' }}
            />
            <div style={{ textAlign: 'right', fontSize: 11, color: tooLong ? '#dc2626' : '#94a3b8' }}>{Array.from(text.trim()).length}/{MEMO_MAX_CHARS}</div>
            <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.6 }}>用{char.name}的口吻：{char.name}自己寫「我」、你寫「{lineUser.name}」、別人寫名字。</div>

            <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' }}>種類</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {MEMO_KINDS.map(k => <button key={k} onClick={() => setKind(k)} style={chip(kind === k)}>{MEMO_KIND_LABEL[k]}</button>)}
            </div>

            <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' }}>關於誰</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(['user', 'self', 'other'] as MemoSubject[]).map(sv => (
                    <button key={sv} disabled={kind === 'thought'} onClick={() => { setSubject(sv); setSubjectTouched(true); }}
                        style={{ ...chip(effectiveSubject === sv), opacity: kind === 'thought' && sv !== 'self' ? 0.4 : 1 }}>
                        {sv === 'user' ? `你（${lineUser.name}）` : sv === 'self' ? `我（${char.name}）` : '身邊的人'}
                    </button>
                ))}
            </div>
            {kind === 'thought' && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>「我想到的」一定是{char.name}自己的念頭。</div>}

            {!editing && !replaces && multiLine && (
                <>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' }}>哪條線（{char.name}跟哪張身份卡之間的事）</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {lineKeys.map(k => <button key={k} onClick={() => setPersonaKey(lineChoice(k))} style={chip(currentLineKey === k, '#0891b2')}>跟「{lineName(k)}」</button>)}
                    </div>
                </>
            )}

            {!editing && (
                <>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' }}>哪天的事</div>
                    <input type="date" value={day} onChange={e => setDay(e.target.value)}
                        style={{ padding: '8px 10px', borderRadius: 10, border: '1px solid #e5e7eb', fontSize: 13 }} />
                    {hasClock && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>這條線設了故事的時間，這裡是故事裡的日子。</div>}
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13, color: '#334155' }}>
                        <input type="checkbox" checked={pinned} onChange={e => setPinned(e.target.checked)} />
                        釘起來（每次聊天都帶著）
                    </label>
                </>
            )}

            {aboutIds.length > 0 && (
                <>
                    <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' }}>提到的人</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        {aboutIds.map(id => (
                            <button key={id} onClick={() => setAboutIds(aboutIds.filter(x => x !== id))} style={{ ...chip(true, '#475569'), padding: '3px 10px' }}>
                                {characters.find(c => c.id === id)?.name || '（角色已不在）'} ×
                            </button>
                        ))}
                    </div>
                    <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>內文裡寫到的角色存的時候會自己補上。</div>
                </>
            )}

            <div style={{ display: 'flex', gap: 8, marginTop: 22 }}>
                <button onClick={onClose} style={ghostBtn}>取消</button>
                <button onClick={save} disabled={!usable || saving} style={{ ...primaryBtn, opacity: !usable || saving ? 0.5 : 1 }}>{saving ? '存檔中…' : '存'}</button>
            </div>
        </Shell>
    );
};
