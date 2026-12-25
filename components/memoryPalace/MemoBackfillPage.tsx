/**
 * 補齊過往（plans/memory-memos.md 第 3 批）：記事牆的全螢幕頁。
 * 從現有的記憶、從私聊原文（全部或選的一段）補寫記事；跑著可以停、停了接著補、每一次都能整次撤回。
 * 跑法在 memoBackfillRun.ts（離開這頁照跑），純邏輯在 utils/memoryPalace/memoBackfill.ts。
 */
import React, { useEffect, useState } from 'react';
import type { APIConfig, CharacterProfile, UserProfile } from '../../types';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { memoryLightOr } from '../../utils/dateSummary';
import type { EmbeddingConfig } from '../../utils/memoryPalace/types';
import { memoRunResumable, type MemoBackfillRun } from '../../utils/memoryPalace/memoBackfill';
import { memoWallEnabled, onMemoRunsChanged } from '../../utils/memoryPalace/memoStore';
import {
    loadMemoBackfillRuns, memoBackfillJob, memoBackfillMemoryEstimate, memoBackfillMessageCount, onMemoBackfillJob,
    startMemoBackfill, stopMemoBackfill, undoMemoBackfill,
} from './memoBackfillRun';

const ACCENT = '#7c3aed';
const card: React.CSSProperties = { borderRadius: 14, border: '1px solid #ede9fe', background: '#fff', padding: '12px 13px' };
const primaryBtn: React.CSSProperties = { padding: '10px 0', borderRadius: 12, border: 'none', fontWeight: 700, fontSize: 14, color: '#fff', background: ACCENT, cursor: 'pointer', width: '100%' };
const ghostBtn: React.CSSProperties = { padding: '9px 0', borderRadius: 12, border: '1px solid #ddd6fe', fontWeight: 600, fontSize: 13, color: ACCENT, background: '#faf8ff', cursor: 'pointer', flex: 1 };
const dangerBtn: React.CSSProperties = { ...ghostBtn, border: '1px solid #fecaca', color: '#dc2626', background: '#fff5f5' };
const note: React.CSSProperties = { fontSize: 12, lineHeight: 1.7, color: '#64748b' };
const disabled = (style: React.CSSProperties, off: boolean): React.CSSProperties => (off ? { ...style, opacity: 0.45, cursor: 'default' } : style);

const STATUS_TEXT: Record<MemoBackfillRun['status'], string> = {
    running: '補齊中', done: '補完了', stopped: '停下了', error: '沒跑完', undone: '撤回了',
};

const dateText = (ms: number) => {
    const d = new Date(ms);
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const statsText = (run: MemoBackfillRun) => {
    const parts = [`寫了 ${run.stored} 條`];
    if (run.replaced) parts.push(`換掉 ${run.replaced} 條舊的`);
    if (run.skipped) parts.push(`${run.skipped} 條已經記得`);
    parts.push(`${run.requests} 次請求`);
    return parts.join('・');
};

interface Props {
    char: CharacterProfile;
    characters: CharacterProfile[];
    userProfileBase: UserProfile;
    lightLLM?: { baseUrl?: string; apiKey?: string; model?: string } | null;
    embedding?: EmbeddingConfig | null;
    apiConfig: APIConfig;
    /** 從區間總結那頁開過來：選的那一段 */
    initialRange?: { from: number; to: number; label?: string };
    onClose: () => void;
    toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

export const MemoBackfillPage: React.FC<Props> = ({ char, characters, userProfileBase, lightLLM, embedding, apiConfig, initialRange, onClose, toast }) => {
    const [runs, setRuns] = useState<MemoBackfillRun[] | null>(null);
    const [job, setJob] = useState<MemoBackfillRun | undefined>(() => memoBackfillJob(char.id));
    const [memoryEstimate, setMemoryEstimate] = useState<{ count: number; requests: number } | null>(null);
    const [allCount, setAllCount] = useState<number | null>(null);
    const [rangeCount, setRangeCount] = useState<number | null>(null);
    const [confirmUndo, setConfirmUndo] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    // 重讀可能一次發好幾個、回來的先後不一定：只收最後一次的
    const reloadSeq = React.useRef(0);
    const reload = React.useCallback(() => {
        const seq = ++reloadSeq.current;
        const latest = () => seq === reloadSeq.current;
        loadMemoBackfillRuns(char.id).then(r => { if (latest()) setRuns(r); }).catch(() => { if (latest()) setRuns([]); });
        memoBackfillMemoryEstimate(char.id).then(e => { if (latest()) setMemoryEstimate(e); }).catch(() => { if (latest()) setMemoryEstimate({ count: 0, requests: 0 }); });
    }, [char.id]);

    useEffect(() => {
        reload();
        memoBackfillMessageCount(char.id).then(setAllCount).catch(() => setAllCount(0));
        if (initialRange) memoBackfillMessageCount(char.id, initialRange).then(setRangeCount).catch(() => setRangeCount(0));
        const offJob = onMemoBackfillJob(() => {
            const next = memoBackfillJob(char.id);
            setJob(next ? { ...next } : undefined);
        });
        const offRuns = onMemoRunsChanged(charId => { if (!charId || charId === char.id) reload(); });
        return () => { offJob(); offRuns(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [char.id]);

    const wallOn = memoWallEnabled();
    const api = memoryLightOr(lightLLM, resolveCharacterChatApi(char, apiConfig));
    const hasApi = !!(api.baseUrl && api.model);
    const hasEmbedding = !!(embedding?.baseUrl && embedding.apiKey && embedding.model);
    const running = !!job;
    const canStart = wallOn && hasApi && !running && !busy;

    const start = async (req: Parameters<typeof startMemoBackfill>[1]) => {
        if (!canStart) return;
        setBusy(true);
        try {
            const promise = startMemoBackfill({ char, characters, userProfileBase, lightLLM, embedding, apiConfig }, req);
            setBusy(false);
            const done = await promise;
            if (done.status === 'done') toast(done.stored ? `補完了：寫了 ${done.stored} 條記事` : '補完了：沒有新的小事要記', 'success');
            else if (done.status === 'error') toast(`沒跑完：${done.error || '出錯了'}（可以接著補）`, 'error');
            else if (done.status === 'stopped') toast('停下了，進度留著，可以接著補', 'info');
        } catch (error) {
            setBusy(false);
            toast(error instanceof Error ? error.message : '開始不了', 'error');
        } finally {
            reload();
        }
    };

    const undo = async (run: MemoBackfillRun) => {
        setConfirmUndo(null);
        try {
            const res = await undoMemoBackfill(run);
            toast(`撤回了：刪掉 ${res.removed} 條${res.restored ? `、${res.restored} 條舊的放回牆上` : ''}`, 'success');
        } catch (error) {
            toast(error instanceof Error ? error.message : '撤回不了', 'error');
        } finally {
            reload();
        }
    };

    const progress = job && job.total ? Math.min(1, (job.seen || 0) / job.total) : 0;

    return (
        <div style={{
            position: 'fixed', inset: 0, zIndex: 250, background: '#ffffff', display: 'flex', flexDirection: 'column',
            paddingTop: 'var(--safe-top, env(safe-area-inset-top, 0px))', paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px', borderBottom: '1px solid #f1f5f9' }}>
                <button onClick={onClose} style={{ border: 'none', background: 'transparent', color: ACCENT, fontSize: 14, fontWeight: 600, cursor: 'pointer', padding: 4 }}>‹ 返回</button>
                <div style={{ fontSize: 16, fontWeight: 800, color: '#1f1147', flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>補齊過往 · {char.name}</div>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px 28px' }}>
                <div style={{ fontSize: 12, lineHeight: 1.8, color: '#475569', padding: '10px 12px', borderRadius: 14, background: '#f8f7ff', border: '1px solid #ede9fe' }}>
                    記事牆是後來才有的。以前聊過的、早就寫成記憶的事，裡面的小事（誰給了誰什麼、喜好、說好的事、身邊的人）可以從這裡補寫到牆上。
                    一次請求讀一大段，已經記得的不會重複寫；讀到的是比牆上那條早的樣子時，會掛在那條底下當「以前」。每一次都能整次撤回。
                </div>
                {!wallOn && (
                    <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.7, color: '#b45309', padding: '10px 12px', borderRadius: 14, background: '#fffbeb', border: '1px solid #fde68a' }}>
                        記事牆現在關著。要補齊先到「記憶宮殿 → 全局設置」打開記事牆。
                    </div>
                )}
                {wallOn && !hasApi && (
                    <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.7, color: '#b45309', padding: '10px 12px', borderRadius: 14, background: '#fffbeb', border: '1px solid #fde68a' }}>
                        還沒設好 API：補齊用記憶副 API，沒設就用{char.name}的對話模型。
                    </div>
                )}
                {wallOn && hasApi && (
                    <div style={{ ...note, marginTop: 8 }}>
                        用 {api.model}{lightLLM?.baseUrl ? '（記憶副 API）' : '（對話模型）'}。{hasEmbedding ? '' : '還沒設向量化：記事先不帶向量存，下次整理時補上。'}
                    </div>
                )}

                {job && (
                    <div style={{ ...card, marginTop: 14, borderColor: '#c4b5fd', background: '#faf8ff' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{ fontSize: 14, fontWeight: 800, color: '#1f1147', flex: 1 }}>正在補：{job.label}</div>
                            <span style={{ fontSize: 12, color: ACCENT }}>{job.total ? `${Math.round(progress * 100)}%` : '準備中'}</span>
                        </div>
                        <div style={{ height: 6, borderRadius: 999, background: '#ede9fe', marginTop: 8, overflow: 'hidden' }}>
                            <div style={{ height: '100%', width: `${Math.round(progress * 100)}%`, background: ACCENT, transition: 'width .3s' }} />
                        </div>
                        <div style={{ ...note, marginTop: 6 }}>
                            {job.kind === 'memories' ? `看了 ${job.seen || 0} / ${job.total || 0} 條記憶` : `讀了 ${job.seen || 0} / ${job.total || 0} 則訊息`}
                            ・{statsText(job)}
                        </div>
                        <div style={{ ...note, marginTop: 2 }}>離開這頁也會繼續跑。</div>
                        <button onClick={() => stopMemoBackfill(char.id)} style={{ ...dangerBtn, width: '100%', flex: 'none', marginTop: 10 }}>停下</button>
                    </div>
                )}

                <div style={{ fontSize: 13, fontWeight: 800, color: '#1f1147', margin: '18px 0 8px' }}>從現有的記憶</div>
                <div style={card}>
                    <div style={{ fontSize: 13, lineHeight: 1.7, color: '#334155' }}>
                        宮殿裡的記憶一條一條讀，把埋在裡面的小事抽出來；日子、來源照那條記憶。
                    </div>
                    <div style={{ ...note, marginTop: 4 }}>
                        {memoryEstimate === null ? '數一下…' : memoryEstimate.count === 0
                            ? '記憶都看過了（撤回某一次，那次看過的就算沒看過）。'
                            : `還沒看過的記憶 ${memoryEstimate.count} 條，大約 ${memoryEstimate.requests} 次請求。`}
                    </div>
                    <button
                        onClick={() => start({ kind: 'memories', label: '現有的記憶' })}
                        disabled={!canStart || !memoryEstimate?.count}
                        style={{ ...disabled(primaryBtn, !canStart || !memoryEstimate?.count), marginTop: 10 }}
                    >從記憶補</button>
                </div>

                <div style={{ fontSize: 13, fontWeight: 800, color: '#1f1147', margin: '18px 0 8px' }}>從聊天原文</div>
                <div style={card}>
                    <div style={{ fontSize: 13, lineHeight: 1.7, color: '#334155' }}>
                        照記憶整理那套切成一場一場，一次讀一大段；日子、來源照說那句話的那一則。私聊、見面、你們之間的每條線都讀。
                    </div>
                    {initialRange && (
                        <>
                            <div style={{ ...note, marginTop: 6 }}>
                                選的那一段{initialRange.label ? `（${initialRange.label}）` : ''}：{rangeCount === null ? '數一下…' : `${rangeCount} 則訊息`}
                            </div>
                            <button
                                onClick={() => start({ kind: 'range', range: { from: initialRange.from, to: initialRange.to }, label: initialRange.label ? `原文 ${initialRange.label}` : '一段原文' })}
                                disabled={!canStart || !rangeCount}
                                style={{ ...disabled(primaryBtn, !canStart || !rangeCount), marginTop: 8 }}
                            >補選的這一段</button>
                        </>
                    )}
                    <div style={{ ...note, marginTop: 8 }}>全部私聊原文：{allCount === null ? '數一下…' : `${allCount} 則訊息`}</div>
                    <button
                        onClick={() => start({ kind: 'range', label: '全部原文' })}
                        disabled={!canStart || !allCount}
                        style={{ ...disabled(initialRange ? { ...ghostBtn, width: '100%', flex: 'none' } : primaryBtn, !canStart || !allCount), marginTop: 8 }}
                    >從頭補全部</button>
                </div>

                <div style={{ fontSize: 13, fontWeight: 800, color: '#1f1147', margin: '18px 0 8px' }}>每一次</div>
                {runs === null ? (
                    <div style={note}>讀取中…</div>
                ) : runs.length === 0 ? (
                    <div style={note}>還沒補過。</div>
                ) : runs.map(r => {
                    const live = job?.id === r.id;
                    const shown = live && job ? job : r;
                    return (
                        <div key={r.id} style={{ ...card, marginBottom: 8, opacity: r.status === 'undone' ? 0.6 : 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <div style={{ fontSize: 14, fontWeight: 700, color: '#1f2937', flex: 1, minWidth: 0 }}>{shown.label}</div>
                                <span style={{ fontSize: 11, color: shown.status === 'error' ? '#dc2626' : shown.status === 'done' ? '#059669' : '#64748b' }}>{STATUS_TEXT[shown.status]}</span>
                            </div>
                            <div style={{ ...note, marginTop: 3 }}>{dateText(shown.createdAt)}・{statsText(shown)}</div>
                            {shown.status === 'error' && shown.error && <div style={{ ...note, color: '#dc2626', marginTop: 2 }}>{shown.error}</div>}
                            {!live && r.status !== 'undone' && (
                                confirmUndo === r.id ? (
                                    <div style={{ marginTop: 8 }}>
                                        <div style={{ ...note, color: '#334155' }}>這一次寫的 {r.stored} 條都刪掉，被它換掉的舊記事放回牆上。</div>
                                        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                                            <button onClick={() => setConfirmUndo(null)} style={ghostBtn}>算了</button>
                                            <button onClick={() => undo(r)} style={dangerBtn}>撤回</button>
                                        </div>
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                                        {memoRunResumable(r) && (
                                            <button onClick={() => start({ kind: r.kind, resume: r })} disabled={!canStart} style={disabled(ghostBtn, !canStart)}>接著補</button>
                                        )}
                                        <button onClick={() => setConfirmUndo(r.id)} disabled={running} style={disabled(dangerBtn, running)}>撤回這次</button>
                                    </div>
                                )
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};
