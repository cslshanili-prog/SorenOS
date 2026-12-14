/**
 * 整理記憶（plans/memory-palace-cleanup.md 第 3 節）：全螢幕頁，一次整理一個角色。
 *
 * 掃描在背景跑（utils/memoryPalace/tidyRun.ts，離開這頁照跑），跑完是一張提議清單：
 * 每一項有「原本／改成」，勾了才改、能改內文再收下；收下記一筆整理紀錄，最近那次能撤回。
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { CharacterProfile, UserProfile } from '../../types';
import ExpandableTextarea from '../common/ExpandableTextarea';
import { MemoryTidyRunDB } from '../../utils/memoryPalace/db';
import { memoryLineLabelsFor } from '../../utils/memoryPalace/lineLabels';
import { formatMemoryDateWithDistance, formatMemorySpanWithDistance } from '../../utils/memoryPalace/memoryDate';
import { DEFAULT_TIDY_CHECKS, TIDY_DUP_BATCH, TIDY_TEXT_BATCH, type TidyChecks, type TidyMemberView, type TidyPeople, type TidyProposal } from '../../utils/memoryPalace/memoryTidy';
import {
    applyTidyProposals, dropProposals, loadTidySession, onTidyChange, startTidyScan, stopTidyScan, tidyJobState,
    undoTidyRun, undoableRunId, type TidySession,
} from '../../utils/memoryPalace/tidyRun';
import type { LightLLMConfig } from '../../utils/memoryPalace/pipeline';
import type { EmbeddingConfig, MemoryTidyRun, RemoteVectorConfig } from '../../utils/memoryPalace/types';

interface Props {
    char: CharacterProfile;
    userName: string;
    userProfileBase: UserProfile | null | undefined;
    light?: LightLLMConfig;
    embedding?: EmbeddingConfig;
    remote?: RemoteVectorConfig;
    onClose: () => void;
    toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const ACCENT = '#7c3aed';
const PAGE = 30;

const CHECK_LABELS: { key: keyof TidyChecks; label: string; hint: string }[] = [
    { key: 'time', label: '時間', hint: '內文寫「今天、昨天、最近」的，改成日期' },
    { key: 'person', label: '人稱', hint: '把你寫成「我」、寫錯人的' },
    { key: 'dup', label: '重複', hint: '同一件事記了好幾條的' },
    { key: 'span', label: '事件盒日期', hint: '整合回憶標成整合那天的（不用 AI）' },
];

const PHASE_LABEL: Record<string, string> = {
    span: '重算事件盒日期',
    text: '檢查時間與人稱',
    group: '把很像的記憶分群',
    dup: '判斷是不是重複',
    apply: '收下中',
    undo: '撤回中',
    redo: '照新寫法重整一段',
};

const dateOf = (ts: number) => formatMemoryDateWithDistance(ts);
const clock = (ts: number) => new Date(ts).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });

function Section({ title, count, children, onAll, onNone }: { title: string; count: number; children: React.ReactNode; onAll: () => void; onNone: () => void }) {
    return (
        <div style={{ marginTop: 18 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <div style={{ fontSize: 14, fontWeight: 800, color: '#1f1147', flex: 1 }}>{title}<span style={{ marginLeft: 6, fontSize: 12, color: '#94a3b8', fontWeight: 600 }}>{count}</span></div>
                <button onClick={onAll} style={linkBtn}>全選</button>
                <button onClick={onNone} style={linkBtn}>全不選</button>
            </div>
            {children}
        </div>
    );
}

const linkBtn: React.CSSProperties = { border: 'none', background: 'transparent', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '2px 4px' };
const card: React.CSSProperties = { borderRadius: 14, border: '1px solid #ede9fe', background: '#fff', padding: '12px 12px 10px', marginBottom: 10 };
const chip = (bg: string, color: string): React.CSSProperties => ({ fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 999, background: bg, color });

function MemberList({ members }: { members: TidyMemberView[] }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 8 }}>
            {members.map(m => (
                <div key={m.id} style={{ fontSize: 12, lineHeight: 1.65, color: '#475569', padding: '6px 9px', borderRadius: 10, background: '#f8fafc' }}>
                    <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 2 }}>{dateOf(m.createdAt)}</div>
                    {m.content}
                </div>
            ))}
        </div>
    );
}

export default function MemoryTidyPage({ char, userName, userProfileBase, light, embedding, remote, onClose, toast }: Props) {
    const [session, setSession] = useState<TidySession | null>(null);
    const [job, setJob] = useState(() => tidyJobState(char.id));
    const [runs, setRuns] = useState<MemoryTidyRun[]>([]);
    const [checks, setChecks] = useState<TidyChecks>(DEFAULT_TIDY_CHECKS);
    /** 沒勾的（預設全勾：AI 已經篩過，你看過再收） */
    const [unchecked, setUnchecked] = useState<Set<string>>(new Set());
    const [edits, setEdits] = useState<Record<string, string>>({});
    const [editing, setEditing] = useState<string | null>(null);
    /** 合併的提議可以改成「綁成同一件事」 */
    const [asBind, setAsBind] = useState<Set<string>>(new Set());
    const [shown, setShown] = useState<Record<string, number>>({});
    const [lastFailed, setLastFailed] = useState<{ id: string; reason: string }[]>([]);
    const [confirmUndo, setConfirmUndo] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        const s = await loadTidySession(char.id);
        setSession(s);
        if (s && s.checks) setChecks(prev => (s.finished ? prev : s.checks));
        setJob(tidyJobState(char.id) ? { ...tidyJobState(char.id)! } : undefined);
        try { setRuns(await MemoryTidyRunDB.getByCharId(char.id)); } catch { setRuns([]); }
    }, [char.id]);

    useEffect(() => {
        void refresh();
        return onTidyChange(() => { void refresh(); });
    }, [refresh]);

    const people: TidyPeople = useMemo(() => {
        const labels = memoryLineLabelsFor(char, userProfileBase);
        return {
            charName: char.name,
            userNameFor: node => (labels ? labels.names[node.personaKey || labels.primaryKey] : undefined) || userName,
            userNames: labels ? [...new Set(Object.values(labels.names))] : [userName],
        };
    }, [char, userProfileBase, userName]);

    const running = !!job?.running;
    const proposals = session?.proposals || [];
    const dupList = proposals.filter(p => p.kind === 'merge' || p.kind === 'bind');
    const textList = proposals.filter(p => p.kind === 'rewrite');
    const spanList = proposals.filter(p => p.kind === 'span');
    const selected = proposals.filter(p => !unchecked.has(p.id));
    const needsEmbedding = selected.some(p => p.kind === 'rewrite' || (p.kind === 'merge' && !asBind.has(p.id)));
    const embeddingReady = !!(embedding?.baseUrl && embedding.apiKey && embedding.model);
    const lightReady = !!(light?.baseUrl && light.apiKey && light.model);
    const undoable = undoableRunId(runs);

    const toggle = (id: string) => setUnchecked(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });
    const setMany = (ids: string[], on: boolean) => setUnchecked(prev => {
        const next = new Set(prev);
        for (const id of ids) { if (on) next.delete(id); else next.add(id); }
        return next;
    });

    const scan = (fresh: boolean) => {
        if (!lightReady || !light) { toast('請先在記憶宮殿設置裡配好副 API', 'error'); return; }
        if (!Object.values(checks).some(Boolean)) { toast('至少勾一種要檢查的', 'error'); return; }
        setLastFailed([]);
        void startTidyScan({ charId: char.id, charName: char.name, people, light, checks, fresh });
    };

    const finalProposal = (p: TidyProposal): TidyProposal => {
        if (p.kind === 'merge' && asBind.has(p.id)) return { kind: 'bind', id: p.id, members: p.members, note: p.note };
        if ((p.kind === 'rewrite' || p.kind === 'merge') && edits[p.id] !== undefined) return { ...p, after: edits[p.id] };
        return p;
    };

    const apply = async () => {
        if (!selected.length) return;
        if (needsEmbedding && !embeddingReady) { toast('改內文要重新向量化，請先配好 Embedding API', 'error'); return; }
        try {
            const result = await applyTidyProposals(char.id, selected.map(finalProposal), { embedding, remote });
            setLastFailed(result.failed);
            if (result.applied.length) toast(`收下了 ${result.applied.length} 項${result.failed.length ? `，${result.failed.length} 項沒改成` : ''}`, result.failed.length ? 'info' : 'success');
            else toast('一項都沒改成，看下面的原因', 'error');
        } catch (e: any) {
            toast(e?.message || '收下失敗', 'error');
        }
    };

    const undo = async (runId: string) => {
        if (confirmUndo !== runId) { setConfirmUndo(runId); return; }
        setConfirmUndo(null);
        try {
            const result = await undoTidyRun(runId, { embedding, remote });
            toast(result.failed.length ? `撤回了，但有 ${result.failed.length} 項沒還原成` : '這次整理撤回了', result.failed.length ? 'info' : 'success');
        } catch (e: any) {
            toast(e?.message || '撤回失敗', 'error');
        }
    };

    const notDup = (id: string) => { void dropProposals(char.id, [id], { notDuplicate: true }); };
    const skip = (id: string) => { void dropProposals(char.id, [id]); };

    const more = (key: string, total: number) => {
        const n = shown[key] || PAGE;
        if (total <= n) return null;
        return (
            <button onClick={() => setShown(prev => ({ ...prev, [key]: n + PAGE }))}
                style={{ width: '100%', padding: '9px 0', borderRadius: 12, border: '1px dashed #ddd6fe', background: '#faf8ff', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                再顯示 {Math.min(PAGE, total - n)} 項（還有 {total - n} 項）
            </button>
        );
    };
    const page = <T,>(key: string, list: T[]) => list.slice(0, shown[key] || PAGE);

    // 用函式而不是元件：元件定義在 render 裡每次都是新的型別，輸入框打一個字就會被換掉、失去焦點
    const renderCheck = (id: string) => (
        <input type="checkbox" checked={!unchecked.has(id)} onChange={() => toggle(id)} disabled={running}
            style={{ width: 18, height: 18, accentColor: ACCENT, flexShrink: 0, marginTop: 2 }} />
    );

    const renderAfter = (id: string, value: string, label: string) => (
        <div style={{ marginTop: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 4 }}>
                <span style={{ fontSize: 11, fontWeight: 700, color: ACCENT }}>{label}</span>
                {edits[id] !== undefined && <span style={chip('#fef3c7', '#92400e')}>你改過</span>}
                <span style={{ flex: 1 }} />
                <button onClick={() => setEditing(editing === id ? null : id)} style={linkBtn} disabled={running}>{editing === id ? '收起' : '改內文'}</button>
            </div>
            {editing === id ? (
                <ExpandableTextarea
                    value={edits[id] ?? value}
                    onChange={v => setEdits(prev => ({ ...prev, [id]: v }))}
                    title={label}
                    rows={4}
                    style={{ width: '100%', boxSizing: 'border-box', borderRadius: 10, border: '1px solid #ddd6fe', padding: '8px 10px', fontSize: 13, lineHeight: 1.7, color: '#1f2937' }}
                />
            ) : (
                <div style={{ fontSize: 13, lineHeight: 1.7, color: '#1f2937', padding: '6px 9px', borderRadius: 10, background: '#f5f3ff' }}>{edits[id] ?? value}</div>
            )}
        </div>
    );

    const progress = job?.total ? Math.round((job.done / job.total) * 100) : 0;
    const unfinished = session && !session.finished;

    return (
        <div style={{
            position: 'fixed', inset: 0, zIndex: 230, background: '#ffffff',
            display: 'flex', flexDirection: 'column',
            paddingTop: 'var(--safe-top, env(safe-area-inset-top, 0px))',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px', borderBottom: '1px solid #f1f5f9' }}>
                <button onClick={onClose}
                    style={{ border: 'none', background: 'transparent', color: ACCENT, fontSize: 14, fontWeight: 600, cursor: 'pointer', padding: 4 }}>
                    ‹ 返回
                </button>
                <div style={{ fontSize: 16, fontWeight: 800, color: '#1f1147' }}>整理記憶 · {char.name}</div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 24px' }}>
                <div style={{ fontSize: 13, lineHeight: 1.8, color: '#475569', padding: '12px 14px', borderRadius: 14, background: '#f8f7ff', border: '1px solid #ede9fe' }}>
                    把舊記憶裡的「昨天」換成日期、寫錯人的改過來、同一件事記好幾條的合起來。
                    掃完會列出要改的地方，<b>勾了才改</b>，可以先改內文再收下；合併掉的舊記憶只是封存、不刪，收下之後也能撤回。
                    掃描在背景跑，離開這頁也會繼續。
                </div>

                {/* 檢查哪些 */}
                <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                    {CHECK_LABELS.map(c => (
                        <label key={c.key} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', padding: '10px 10px', borderRadius: 12, border: `1px solid ${checks[c.key] ? '#c4b5fd' : '#e2e8f0'}`, background: checks[c.key] ? '#faf8ff' : '#fff', cursor: running ? 'default' : 'pointer' }}>
                            <input type="checkbox" checked={checks[c.key]} disabled={running}
                                onChange={() => setChecks(prev => ({ ...prev, [c.key]: !prev[c.key] }))}
                                style={{ width: 16, height: 16, accentColor: ACCENT, marginTop: 1 }} />
                            <span>
                                <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: '#1f1147' }}>{c.label}</span>
                                <span style={{ display: 'block', fontSize: 11, color: '#94a3b8', lineHeight: 1.5 }}>{c.hint}</span>
                            </span>
                        </label>
                    ))}
                </div>

                {/* 進度與按鈕 */}
                <div style={{ marginTop: 14 }}>
                    {running ? (
                        <div style={{ padding: '12px 14px', borderRadius: 14, border: '1px solid #ede9fe' }}>
                            <div style={{ fontSize: 13, fontWeight: 700, color: '#1f1147' }}>
                                {PHASE_LABEL[job?.phase || ''] || '整理中'}{job?.phase !== 'redo' && job?.total ? `（${job.done}/${job.total}）` : '…'}
                            </div>
                            {job?.phase === 'redo' && job.note && <div style={{ marginTop: 4, fontSize: 12, color: '#64748b' }}>{job.note}</div>}
                            <div style={{ marginTop: 8, height: 6, borderRadius: 999, background: '#ede9fe', overflow: 'hidden' }}>
                                <div style={{ width: `${progress}%`, height: '100%', background: ACCENT, transition: 'width .3s' }} />
                            </div>
                            {(job?.phase === 'span' || job?.phase === 'text' || job?.phase === 'group' || job?.phase === 'dup') && (
                                <button onClick={() => stopTidyScan(char.id)}
                                    style={{ marginTop: 10, width: '100%', padding: '9px 0', borderRadius: 12, border: '1px solid #e2e8f0', background: '#fff', color: '#475569', fontSize: 13, fontWeight: 700, cursor: 'pointer' }}>
                                    先停在這裡（進度會留著）
                                </button>
                            )}
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {job?.error && job.phase !== 'redo' && <div style={{ fontSize: 12, color: '#dc2626', lineHeight: 1.6 }}>上次停在一半：{job.error}（已經掃過的留著，可以接著掃）</div>}
                            {job?.stopped && <div style={{ fontSize: 12, color: '#64748b' }}>停在一半了，進度留著。</div>}
                            {!lightReady && <div style={{ fontSize: 12, color: '#dc2626' }}>要先在記憶宮殿設置裡配好副 API 才能掃。</div>}
                            {unfinished && (
                                <button onClick={() => scan(false)} disabled={!lightReady}
                                    style={{ width: '100%', padding: '12px 0', borderRadius: 12, border: 'none', fontWeight: 700, fontSize: 14, color: '#fff', background: lightReady ? ACCENT : '#d4d4d4', cursor: lightReady ? 'pointer' : 'not-allowed' }}>
                                    接著掃（時間人稱 {Math.ceil(session!.textDone.length / TIDY_TEXT_BATCH)}/{session!.textTotal ?? '?'} 批・重複 {Math.ceil(session!.groupsDone.length / TIDY_DUP_BATCH)}/{session!.dupTotal ?? '?'} 批）
                                </button>
                            )}
                            <button onClick={() => scan(true)} disabled={!lightReady}
                                style={{ width: '100%', padding: unfinished ? '10px 0' : '12px 0', borderRadius: 12, fontWeight: 700, fontSize: unfinished ? 13 : 14,
                                    border: unfinished ? '1px solid #e2e8f0' : 'none',
                                    color: unfinished ? '#475569' : '#fff',
                                    background: unfinished ? '#fff' : lightReady ? ACCENT : '#d4d4d4',
                                    cursor: lightReady ? 'pointer' : 'not-allowed' }}>
                                {session ? '重新掃描' : '開始掃描'}
                            </button>
                            {session?.finished && (
                                <div style={{ fontSize: 11, color: '#94a3b8', textAlign: 'center' }}>
                                    上次掃完是 {clock(session.updatedAt)}。說過「不是重複」的之後不會再提。
                                </div>
                            )}
                        </div>
                    )}
                </div>

                {lastFailed.length > 0 && (
                    <div style={{ marginTop: 14, padding: '10px 12px', borderRadius: 12, background: '#fef2f2', border: '1px solid #fecaca', fontSize: 12, lineHeight: 1.7, color: '#991b1b' }}>
                        <div style={{ fontWeight: 700 }}>這幾項沒改成：</div>
                        {lastFailed.slice(0, 10).map(f => <div key={f.id}>・{f.reason}</div>)}
                        {lastFailed.length > 10 && <div>…還有 {lastFailed.length - 10} 項</div>}
                    </div>
                )}

                {session && proposals.length === 0 && session.finished && !running && (
                    <div style={{ marginTop: 18, textAlign: 'center', fontSize: 13, color: '#94a3b8', padding: '18px 0' }}>
                        沒有要整理的地方了 ✨
                    </div>
                )}

                {/* 重複 */}
                {dupList.length > 0 && (
                    <Section title="重複" count={dupList.length} onAll={() => setMany(dupList.map(p => p.id), true)} onNone={() => setMany(dupList.map(p => p.id), false)}>
                        {page('dup', dupList).map(p => {
                            if (p.kind !== 'merge' && p.kind !== 'bind') return null;
                            const bind = p.kind === 'bind' || asBind.has(p.id);
                            return (
                                <div key={p.id} style={card}>
                                    <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                                        {renderCheck(p.id)}
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                                                <span style={chip(bind ? '#e0f2fe' : '#ede9fe', bind ? '#075985' : '#5b21b6')}>{bind ? '綁成同一件事' : `合併成一條（${p.members.length} → 1）`}</span>
                                                {p.note && <span style={{ fontSize: 11, color: '#94a3b8' }}>{p.note}</span>}
                                            </div>
                                            <MemberList members={p.members} />
                                            {!bind && p.kind === 'merge' && renderAfter(p.id, p.after, '合併成')}
                                            <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                                                {p.kind === 'merge' && (
                                                    <button disabled={running} onClick={() => setAsBind(prev => { const n = new Set(prev); if (n.has(p.id)) n.delete(p.id); else n.add(p.id); return n; })} style={smallBtn}>
                                                        {bind ? '改回合併' : '不要合併，綁成同一件事'}
                                                    </button>
                                                )}
                                                <button disabled={running} onClick={() => notDup(p.id)} style={smallBtn}>不是重複</button>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                        {more('dup', dupList.length)}
                    </Section>
                )}

                {/* 時間與人稱 */}
                {textList.length > 0 && (
                    <Section title="時間與人稱" count={textList.length} onAll={() => setMany(textList.map(p => p.id), true)} onNone={() => setMany(textList.map(p => p.id), false)}>
                        {page('text', textList).map(p => p.kind === 'rewrite' && (
                            <div key={p.id} style={card}>
                                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                                    {renderCheck(p.id)}
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                                            {p.fixes.includes('time') && <span style={chip('#ecfdf5', '#065f46')}>時間</span>}
                                            {p.fixes.includes('person') && <span style={chip('#fff7ed', '#9a3412')}>人稱</span>}
                                            {p.auto && <span style={chip('#f1f5f9', '#475569')}>照日期換算</span>}
                                            <span style={{ fontSize: 10, color: '#94a3b8' }}>{dateOf(p.createdAt)}</span>
                                        </div>
                                        {p.note && !p.auto && <div style={{ fontSize: 11, color: '#94a3b8', marginTop: 4 }}>{p.note}</div>}
                                        <div style={{ marginTop: 8, fontSize: 11, fontWeight: 700, color: '#94a3b8' }}>原本</div>
                                        <div style={{ fontSize: 12, lineHeight: 1.65, color: '#64748b', padding: '6px 9px', borderRadius: 10, background: '#f8fafc' }}>{p.before}</div>
                                        {renderAfter(p.id, p.after, '改成')}
                                        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
                                            <button disabled={running} onClick={() => skip(p.id)} style={smallBtn}>不用改，拿掉這項</button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        ))}
                        {more('text', textList.length)}
                    </Section>
                )}

                {/* 事件盒日期 */}
                {spanList.length > 0 && (
                    <Section title="事件盒日期" count={spanList.length} onAll={() => setMany(spanList.map(p => p.id), true)} onNone={() => setMany(spanList.map(p => p.id), false)}>
                        {page('span', spanList).map(p => p.kind === 'span' && (
                            <div key={p.id} style={card}>
                                <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                                    {renderCheck(p.id)}
                                    <div style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 1.7, color: '#475569' }}>
                                        <div style={{ fontWeight: 700, color: '#1f1147', fontSize: 13 }}>{p.boxName || '（沒有名字的事件）'}</div>
                                        <div>原本：{p.before.spanStart && p.before.spanEnd ? formatMemorySpanWithDistance(p.before.spanStart, p.before.spanEnd) : dateOf(p.before.createdAt)}</div>
                                        <div style={{ color: ACCENT }}>改成：{formatMemorySpanWithDistance(p.after.spanStart, p.after.spanEnd)}</div>
                                    </div>
                                </div>
                            </div>
                        ))}
                        {more('span', spanList.length)}
                    </Section>
                )}

                {/* 整理紀錄 */}
                {runs.length > 0 && (
                    <div style={{ marginTop: 24 }}>
                        <div style={{ fontSize: 14, fontWeight: 800, color: '#1f1147', marginBottom: 8 }}>整理紀錄</div>
                        {runs.map(run => {
                            const c = run.counts;
                            const redo = run.items.filter(i => i.kind === 'redo');
                            const parts = [
                                c.redo && `照新寫法重整一段（新寫 ${redo.reduce((n, i) => n + i.createdNodeIds.length, 0)}、封存 ${redo.reduce((n, i) => n + i.nodesBefore.length, 0)}）`,
                                c.merge && `合併 ${c.merge}`, c.bind && `綁成一件事 ${c.bind}`, c.rewrite && `改寫 ${c.rewrite}`, c.span && `事件盒日期 ${c.span}`,
                            ].filter(Boolean);
                            return (
                                <div key={run.id} style={{ ...card, display: 'flex', alignItems: 'center', gap: 10 }}>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                        <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147' }}>{clock(run.createdAt)}</div>
                                        <div style={{ fontSize: 11, color: '#64748b' }}>{parts.join('・') || '沒有改動'}{run.undoneAt ? '（已撤回）' : ''}</div>
                                    </div>
                                    {run.id === undoable && (
                                        <button disabled={running} onClick={() => void undo(run.id)}
                                            style={{ ...smallBtn, color: confirmUndo === run.id ? '#fff' : '#b91c1c', background: confirmUndo === run.id ? '#dc2626' : '#fff', borderColor: '#fecaca' }}>
                                            {confirmUndo === run.id ? '再按一次確定撤回' : '撤回這次整理'}
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                        <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.6 }}>
                            撤回：改寫的內文改回去、合併掉的記憶放回來、合併出來的那條封存；照新寫法重整的，新寫的那批封存、舊的放回來。只能從最近那次往回撤。
                        </div>
                    </div>
                )}
            </div>

            {proposals.length > 0 && (
                <div style={{ padding: '12px 16px 14px', borderTop: '1px solid #f1f5f9' }}>
                    {needsEmbedding && !embeddingReady && (
                        <div style={{ fontSize: 11, color: '#dc2626', marginBottom: 6 }}>改內文要重新向量化，請先配好 Embedding API。</div>
                    )}
                    <button onClick={() => void apply()} disabled={running || !selected.length || (needsEmbedding && !embeddingReady)}
                        style={{ width: '100%', padding: '12px 0', borderRadius: 12, border: 'none', fontWeight: 700, fontSize: 14, color: '#fff',
                            background: running || !selected.length || (needsEmbedding && !embeddingReady) ? '#d4d4d4' : ACCENT,
                            cursor: running || !selected.length ? 'not-allowed' : 'pointer' }}>
                        {job?.phase === 'apply' && running ? `收下中（${job.done}/${job.total}）` : `收下勾選的 ${selected.length} 項`}
                    </button>
                </div>
            )}
        </div>
    );
}

const smallBtn: React.CSSProperties = { border: '1px solid #e2e8f0', background: '#fff', color: '#475569', fontSize: 11, fontWeight: 600, borderRadius: 999, padding: '4px 10px', cursor: 'pointer' };
