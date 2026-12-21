/**
 * 待存記憶（plans/memory-palace-detail.md 5.6）：寫好了卻還沒存進記憶宮殿的記憶。
 *
 * - `PendingWritesNotice`：記憶宮殿裡的提示條（有才出現），點開全螢幕清單。
 * - `PendingWritesPage`：全螢幕清單，照角色分，每筆能「再試一次」「不要了」，上面有「全部再試」。
 * 資料與再存都在 utils/memoryPalace/pendingWrites.ts；背景每 2 分鐘自動再存（OSContext）。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    PENDING_ORIGIN_LABEL, PendingWriteDB, countOf, discardPending, isPendingInFlight, onPendingWritesChanged, retryPendingPalaceWrites,
    type PendingPalaceWrite, type PendingRetryContext,
} from '../../utils/memoryPalace/pendingWrites';

const ACCENT = '#7c3aed';
const card: React.CSSProperties = { borderRadius: 14, border: '1px solid #ede9fe', background: '#fff', padding: '11px 12px', marginBottom: 8 };
const smallBtn: React.CSSProperties = { border: '1px solid #e9e5ff', background: '#f8f6ff', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '5px 10px', borderRadius: 9 };
const clock = (ts: number) => new Date(ts).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

type RetryConfig = Omit<PendingRetryContext, 'now' | 'force' | 'onlyIds'>;

/** 讀待存記憶，變了就重讀 */
function usePendingWrites(): [PendingPalaceWrite[] | null, () => void] {
    const [list, setList] = useState<PendingPalaceWrite[] | null>(null);
    const load = useCallback(() => { void PendingWriteDB.all().then(setList).catch(() => setList([])); }, []);
    useEffect(() => {
        load();
        const off = onPendingWritesChanged(load);
        // 背景再存也會改到（下次時間、次數），每半分鐘再讀一次
        const timer = window.setInterval(load, 30_000);
        return () => { off(); window.clearInterval(timer); };
    }, [load]);
    return [list, load];
}

const WAITING_TEXT: Record<NonNullable<PendingPalaceWrite['waiting']>, string> = {
    busy: '記憶宮殿正在整理別的，等它整理完就存',
    'palace-off': '這個角色的記憶宮殿關著，打開了才會存',
    'no-embedding': '還沒設 Embedding（記憶宮殿設定），設好了才會存',
    'no-llm': '沒有可用的 API（記憶宮殿的副 API 或主 API），設好了才會存',
};

/** 這筆現在的狀況（一句） */
export function pendingStatusText(entry: PendingPalaceWrite, now = Date.now(), inFlight = false): string {
    if (inFlight) return '剛寫好，正在存';
    if (entry.waiting) return WAITING_TEXT[entry.waiting];
    if (entry.attempts === 0 && !entry.lastError) return entry.nextAt > now ? '剛寫好，正在存' : '存到一半中斷了，馬上補存';
    const next = entry.nextAt > now ? `，${clock(entry.nextAt)} 左右再試` : '，馬上再試';
    return `試過 ${entry.attempts} 次還沒存進去${next}`;
}

/** 記憶宮殿裡的提示條：有待存的記憶才出現；charId 給了只算這個角色的 */
export function PendingWritesNotice({ charId, ...config }: RetryConfig & {
    charId?: string;
    toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
    const [list] = usePendingWrites();
    const [open, setOpen] = useState(false);
    const mine = (list || []).filter(e => !charId || e.charId === charId);
    const count = mine.reduce((n, e) => n + countOf(e), 0);
    const others = charId ? (list || []).filter(e => e.charId !== charId).length : 0;
    if (!list || (mine.length === 0 && !open)) return null;
    return (
        <>
            {mine.length > 0 && (
                <div
                    data-testid="pending-writes-notice"
                    onClick={() => setOpen(true)}
                    style={{
                        marginTop: 10, padding: '10px 12px', borderRadius: 12, cursor: 'pointer', textAlign: 'left',
                        border: '1px solid #fde68a', background: '#fffbeb', color: '#92400e', fontSize: 12, lineHeight: 1.6,
                    }}
                >
                    <b>有 {count} 條記憶在等著存進來</b>
                    {others > 0 ? `（其他角色還有 ${others} 筆）` : ''}
                    <div style={{ color: '#a16207' }}>已經寫好了、不會丟，背景會自動再存。點開看是哪些 ›</div>
                </div>
            )}
            {open && <PendingWritesPage {...config} focusCharId={charId} onClose={() => setOpen(false)} />}
        </>
    );
}

export default function PendingWritesPage({ characters, palaceConfig, apiConfig, focusCharId, onClose, toast }: RetryConfig & {
    focusCharId?: string;
    onClose: () => void;
    toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
    const [list, reload] = usePendingWrites();
    const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
    const [allBusy, setAllBusy] = useState(false);
    const [confirmId, setConfirmId] = useState<string | null>(null);
    const [openIds, setOpenIds] = useState<Set<string>>(new Set());

    const groups = useMemo(() => {
        const by = new Map<string, PendingPalaceWrite[]>();
        for (const e of list || []) {
            if (!by.has(e.charId)) by.set(e.charId, []);
            by.get(e.charId)!.push(e);
        }
        return [...by.entries()]
            .map(([charId, items]) => ({ charId, name: characters.find(c => c.id === charId)?.name || items[0].charName || '已刪除的角色', items }))
            .sort((a, b) => (a.charId === focusCharId ? -1 : b.charId === focusCharId ? 1 : 0));
    }, [list, characters, focusCharId]);

    const retry = async (ids?: string[]) => {
        if (ids) setBusyIds(prev => new Set([...prev, ...ids]));
        else setAllBusy(true);
        try {
            const r = await retryPendingPalaceWrites({ characters, palaceConfig, apiConfig, force: true, ...(ids ? { onlyIds: ids } : {}) });
            if (r.tried === 0 && r.done === 0) toast(r.left > 0 ? '現在還不能存（看每一筆寫的在等什麼）' : '沒有要存的了', 'info');
            else if (r.done > 0 && r.left === 0) toast(`存進去了（${r.done} 筆）`, 'success');
            else if (r.done > 0) toast(`存進去 ${r.done} 筆，還有 ${r.left} 筆等著`, 'info');
            else toast('這次也沒存成，背景會照時間再試', 'error');
        } catch {
            toast('這次也沒存成，背景會照時間再試', 'error');
        } finally {
            if (ids) setBusyIds(prev => { const next = new Set(prev); ids.forEach(id => next.delete(id)); return next; });
            else setAllBusy(false);
            reload();
        }
    };

    const discard = async (id: string) => {
        setConfirmId(null);
        await discardPending(id);
        toast('那幾條記憶不存了', 'info');
        reload();
    };

    const total = (list || []).reduce((n, e) => n + countOf(e), 0);

    return (
        <div data-testid="pending-writes-page" style={{
            position: 'fixed', inset: 0, zIndex: 240, background: '#ffffff',
            display: 'flex', flexDirection: 'column',
            paddingTop: 'var(--safe-top, env(safe-area-inset-top, 0px))',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px', borderBottom: '1px solid #f1f5f9' }}>
                <button onClick={onClose} style={{ border: 'none', background: 'transparent', color: ACCENT, fontSize: 14, fontWeight: 600, cursor: 'pointer', padding: 4 }}>‹ 返回</button>
                <div style={{ fontSize: 16, fontWeight: 800, color: '#1f1147' }}>待存記憶</div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 24px' }}>
                <div style={{ fontSize: 13, lineHeight: 1.8, color: '#475569', padding: '12px 14px', borderRadius: 14, background: '#f8f7ff', border: '1px solid #ede9fe' }}>
                    這些記憶已經寫好了，只是還沒存進記憶宮殿：向量化沒成功、宮殿正在整理別的、或存到一半頁面關掉。
                    背景每兩分鐘會照順序自動再存，<b>不會重新叫模型寫，也不會存兩次</b>；設定改了（換 Key、換 Embedding）也照新的送。
                </div>

                {list === null && <div style={{ marginTop: 18, textAlign: 'center', fontSize: 13, color: '#94a3b8' }}>讀取中…</div>}
                {list && list.length === 0 && (
                    <div style={{ marginTop: 18, textAlign: 'center', fontSize: 13, color: '#16a34a' }}>都存進去了，沒有在等的記憶。</div>
                )}

                {list && list.length > 0 && (
                    <button
                        data-testid="pending-retry-all"
                        disabled={allBusy}
                        onClick={() => void retry()}
                        style={{ marginTop: 14, width: '100%', padding: '10px 0', borderRadius: 12, border: 'none', fontWeight: 700, fontSize: 13, color: 'white', background: allBusy ? '#a78bfa' : ACCENT, cursor: allBusy ? 'default' : 'pointer' }}
                    >
                        {allBusy ? '存進去中…' : `全部再試（${total} 條）`}
                    </button>
                )}

                {groups.map(g => (
                    <div key={g.charId} style={{ marginTop: 18 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: '#1f1147', marginBottom: 8 }}>
                            {g.name}
                            <span style={{ fontWeight: 500, color: '#94a3b8', marginLeft: 6 }}>{g.items.reduce((n, e) => n + countOf(e), 0)} 條</span>
                        </div>
                        {g.items.map(entry => {
                            const running = busyIds.has(entry.id) || allBusy;
                            const inFlight = isPendingInFlight(entry.id);
                            const expanded = openIds.has(entry.id);
                            const preview = entry.kind === 'nodes'
                                ? (entry.nodes || []).map(n => n.content)
                                : entry.kind === 'summary' ? [entry.summary?.content || ''] : [];
                            return (
                                <div key={entry.id} data-testid="pending-entry" style={card}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                                        <span style={{ fontSize: 11, fontWeight: 700, color: ACCENT, background: '#f3f0ff', borderRadius: 6, padding: '1px 6px' }}>
                                            {PENDING_ORIGIN_LABEL[entry.origin]}
                                        </span>
                                        <span style={{ fontSize: 13, fontWeight: 600, color: '#1f2937' }}>{entry.label}</span>
                                        <span style={{ fontSize: 11, color: '#94a3b8' }}>{countOf(entry)} 條 · {clock(entry.createdAt)} 寫好</span>
                                    </div>
                                    <div data-testid="pending-status" style={{ marginTop: 6, fontSize: 12, color: entry.waiting ? '#a16207' : '#475569', lineHeight: 1.6 }}>
                                        {pendingStatusText(entry, Date.now(), inFlight)}
                                    </div>
                                    {entry.lastError && !entry.waiting && (
                                        <div style={{ marginTop: 2, fontSize: 11, color: '#b91c1c', lineHeight: 1.6, wordBreak: 'break-word' }}>上次的原因：{entry.lastError}</div>
                                    )}
                                    {entry.kind === 'date-summary' && (
                                        <div style={{ marginTop: 2, fontSize: 11, color: '#94a3b8', lineHeight: 1.6 }}>照見面故事裡現在那段總結送（改過就送改過的，刪了就不送）</div>
                                    )}
                                    {preview.length > 0 && (
                                        <>
                                            <button
                                                onClick={() => setOpenIds(prev => { const next = new Set(prev); if (next.has(entry.id)) next.delete(entry.id); else next.add(entry.id); return next; })}
                                                style={{ marginTop: 4, border: 'none', background: 'transparent', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '2px 0' }}
                                            >
                                                {expanded ? '收起內容' : '看寫了什麼'}
                                            </button>
                                            {expanded && (
                                                <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 6 }}>
                                                    {preview.map((text, i) => (
                                                        <div key={i} style={{ fontSize: 12, color: '#334155', lineHeight: 1.7, background: '#f8fafc', borderRadius: 10, padding: '8px 10px', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{text}</div>
                                                    ))}
                                                </div>
                                            )}
                                        </>
                                    )}
                                    <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
                                        <button
                                            disabled={running || inFlight}
                                            onClick={() => void retry([entry.id])}
                                            style={{ ...smallBtn, opacity: running || inFlight ? 0.5 : 1, cursor: running || inFlight ? 'default' : 'pointer' }}
                                        >
                                            {busyIds.has(entry.id) ? '存進去中…' : '再試一次'}
                                        </button>
                                        {confirmId === entry.id ? (
                                            <>
                                                <span style={{ fontSize: 12, color: '#b91c1c', alignSelf: 'center' }}>這{countOf(entry) > 1 ? '幾' : ''}條記憶就不存了？</span>
                                                <button onClick={() => void discard(entry.id)} style={{ ...smallBtn, color: '#b91c1c', borderColor: '#fecaca', background: '#fef2f2' }}>不存了</button>
                                                <button onClick={() => setConfirmId(null)} style={smallBtn}>留著</button>
                                            </>
                                        ) : (
                                            <button onClick={() => setConfirmId(entry.id)} style={{ ...smallBtn, color: '#64748b', borderColor: '#e2e8f0', background: '#f8fafc' }}>不要了</button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                ))}
            </div>
        </div>
    );
}
