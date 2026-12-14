/**
 * 照新寫法重整一段（plans/memory-palace-detail.md 5.1）：全螢幕頁。
 *
 * 從記憶宮殿的「區間總結」選好一段 → 這頁列出原本從這段寫出來的舊記憶給你勾 →
 * 開始後照第 1 批的寫法重寫這段（照場景、帶來源），新的存好了才把勾的舊記憶封存（不刪）。
 * 跑法在 utils/memoryPalace/redoRun.ts；撤回在「整理記憶 → 整理紀錄」。
 */
import React, { useEffect, useMemo, useState } from 'react';
import type { CharacterProfile, UserProfile } from '../../types';
import { MemoryNodeDB } from '../../utils/memoryPalace/db';
import { memoryLineLabelsFor } from '../../utils/memoryPalace/lineLabels';
import { formatMemoryDateWithDistance } from '../../utils/memoryPalace/memoryDate';
import type { LightLLMConfig } from '../../utils/memoryPalace/pipeline';
import type { RedoCandidate, RedoRunResult } from '../../utils/memoryPalace/redo';
import { planRedo, runRedo, type RedoPlan } from '../../utils/memoryPalace/redoRun';
import { onTidyChange, tidyJobState } from '../../utils/memoryPalace/tidyRun';
import type { EmbeddingConfig, MemoryNode } from '../../utils/memoryPalace/types';
import { MemorySourceChip } from './MemorySourceBits';

interface Props {
    char: CharacterProfile;
    userName: string;
    userProfileBase: UserProfile | null | undefined;
    fromId: number;
    toId: number;
    light?: LightLLMConfig;
    embedding?: EmbeddingConfig;
    onClose: () => void;
    /** 跑完（記憶變了）通知宮殿重讀 */
    onChanged?: () => void;
    /** 去整理記憶頁（撤回在那裡） */
    onOpenTidy?: () => void;
    toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const ACCENT = '#7c3aed';
const PAGE = 30;
const clock = (ts: number) => new Date(ts).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const card: React.CSSProperties = { borderRadius: 14, border: '1px solid #ede9fe', background: '#fff', padding: '11px 12px', marginBottom: 8 };
const linkBtn: React.CSSProperties = { border: 'none', background: 'transparent', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer', padding: '2px 4px' };

type Group = { key: string; title: string; hint: string; items: RedoCandidate[] };

export default function MemoryRedoPage({ char, userName, userProfileBase, fromId, toId, light, embedding, onClose, onChanged, onOpenTidy, toast }: Props) {
    const [plan, setPlan] = useState<RedoPlan | null>(null);
    const [planError, setPlanError] = useState('');
    const [checked, setChecked] = useState<Set<string>>(new Set());
    const [shown, setShown] = useState<Record<string, number>>({});
    const [job, setJob] = useState(() => tidyJobState(char.id));
    const [result, setResult] = useState<RedoRunResult | null>(null);
    const [created, setCreated] = useState<MemoryNode[]>([]);

    useEffect(() => onTidyChange(() => {
        const s = tidyJobState(char.id);
        setJob(s ? { ...s } : undefined);
    }), [char.id]);

    useEffect(() => {
        let alive = true;
        setPlan(null);
        setPlanError('');
        planRedo(char.id, char.name, userName, fromId, toId)
            .then(p => {
                if (!alive) return;
                setPlan(p);
                setChecked(new Set(p.candidates.filter(c => c.checked).map(c => c.id)));
            })
            .catch(e => { if (alive) setPlanError(e?.message || '讀不到這段'); });
        return () => { alive = false; };
    }, [char.id, char.name, userName, fromId, toId]);

    const labels = useMemo(() => memoryLineLabelsFor(char, userProfileBase), [char, userProfileBase]);
    const lineName = (key: string) => (labels ? labels.names[key || labels.primaryKey] : undefined) || userName || '你';

    const groups: Group[] = useMemo(() => {
        const list = plan?.candidates || [];
        return [
            { key: 'sure', title: '這段寫的', hint: '記憶自己記著來自這段，或日期就落在這段裡。', items: list.filter(c => c.match === 'sure') },
            { key: 'day', title: '同一天的', hint: '舊記憶只記了是哪一天；那天的對話整天都在你選的範圍裡。', items: list.filter(c => c.match === 'day' && !c.partial) },
            { key: 'partial', title: '同一天、對不準', hint: '那天只選了一部分，這條可能是沒選到的那段寫的，預設不勾。勾了它，新寫的又沒寫到那件事，那件事就只剩封存的這條。', items: list.filter(c => c.match === 'day' && c.partial) },
        ].filter(g => g.items.length > 0);
    }, [plan]);

    const running = !!job?.running && job.phase === 'redo';
    const otherBusy = !!job?.running && job.phase !== 'redo';
    const lightReady = !!(light?.baseUrl && light.apiKey && light.model);
    const embeddingReady = !!(embedding?.baseUrl && embedding.apiKey);

    const toggle = (id: string) => setChecked(prev => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id); else next.add(id);
        return next;
    });
    const setMany = (ids: string[], on: boolean) => setChecked(prev => {
        const next = new Set(prev);
        for (const id of ids) { if (on) next.add(id); else next.delete(id); }
        return next;
    });

    const start = async () => {
        if (!plan || running) return;
        if (!lightReady || !light) { toast('請先在記憶宮殿設置裡配好副 API', 'error'); return; }
        if (!embeddingReady || !embedding) { toast('請先配好 Embedding API', 'error'); return; }
        try {
            const r = await runRedo({ charId: char.id, charName: char.name, userName, plan, checkedIds: [...checked], embedding, llm: light });
            setResult(r);
            const nodes = (await Promise.all(r.storedIds.map(id => MemoryNodeDB.getById(id).catch(() => undefined)))).filter((n): n is MemoryNode => !!n);
            setCreated(nodes.sort((a, b) => a.createdAt - b.createdAt));
            onChanged?.();
            if (r.storedIds.length) toast(`新寫了 ${r.storedIds.length} 條${r.archivedIds.length ? `，封存 ${r.archivedIds.length} 條舊的` : ''}`, 'success');
            else toast(r.error || '這段沒有寫出新的記憶', 'error');
        } catch (e: any) {
            toast(e?.message || '沒整理成', 'error');
        }
    };

    const range = plan && plan.spans.length > 0
        ? `${clock(Math.min(...plan.spans.map(s => s.start)))} ～ ${clock(Math.max(...plan.spans.map(s => s.end)))}`
        : '';

    const renderNode = (c: RedoCandidate) => {
        const node = plan?.nodes[c.id];
        if (!node) return null;
        return (
            <label key={c.id} style={{ ...card, display: 'flex', gap: 10, alignItems: 'flex-start', cursor: running || result ? 'default' : 'pointer' }}>
                <input type="checkbox" checked={checked.has(c.id)} onChange={() => toggle(c.id)} disabled={running || !!result}
                    style={{ width: 18, height: 18, accentColor: ACCENT, flexShrink: 0, marginTop: 2 }} />
                <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 3 }}>
                        <span style={{ fontSize: 10, color: '#94a3b8' }}>{formatMemoryDateWithDistance(node.createdAt)}</span>
                        <MemorySourceChip node={node} />
                        {labels && <span style={{ fontSize: 10, color: '#94a3b8' }}>跟「{lineName(node.personaKey || '')}」</span>}
                    </div>
                    <div style={{ fontSize: 13, lineHeight: 1.7, color: '#1f2937' }}>{node.content}</div>
                </div>
            </label>
        );
    };

    return (
        <div style={{
            position: 'fixed', inset: 0, zIndex: 240, background: '#ffffff',
            display: 'flex', flexDirection: 'column',
            paddingTop: 'var(--safe-top, env(safe-area-inset-top, 0px))',
            paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px', borderBottom: '1px solid #f1f5f9' }}>
                <button onClick={onClose} style={{ border: 'none', background: 'transparent', color: ACCENT, fontSize: 14, fontWeight: 600, cursor: 'pointer', padding: 4 }}>‹ 返回</button>
                <div style={{ fontSize: 16, fontWeight: 800, color: '#1f1147' }}>照新寫法重整 · {char.name}</div>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '16px 16px 24px' }}>
                <div style={{ fontSize: 13, lineHeight: 1.8, color: '#475569', padding: '12px 14px', borderRadius: 14, background: '#f8f7ff', border: '1px solid #ede9fe' }}>
                    把選的這段照現在的寫法重新整理一次：一場一場寫、細節寫完整、記著是從哪裡來的。
                    新的存好之後，下面<b>勾的舊記憶會封存</b>（不刪，不會再被想起），之後可以在「整理記憶 → 整理紀錄」撤回。
                    新寫一條都沒存進去的話，舊的全部不動。
                </div>

                {planError && <div style={{ marginTop: 14, fontSize: 13, color: '#dc2626' }}>{planError}</div>}
                {!plan && !planError && <div style={{ marginTop: 18, textAlign: 'center', fontSize: 13, color: '#94a3b8' }}>讀取這段…</div>}

                {plan && (
                    <div style={{ marginTop: 14, padding: '12px 14px', borderRadius: 14, border: '1px solid #ede9fe', fontSize: 12, lineHeight: 1.8, color: '#475569' }}>
                        <div><b style={{ color: '#1f1147' }}>這段</b>：{plan.messageCount} 則訊息{range ? `（${range}）` : ''}</div>
                        {labels && plan.spans.length > 0 && (
                            <div>線：{plan.spans.map(s => `跟「${lineName(s.lineKey)}」`).join('、')}</div>
                        )}
                        <div>大概會叫副 API {plan.calls.extract} 次寫記憶{plan.calls.check ? `、${plan.calls.check} 次存前檢查（查重和關聯一起問）` : ''}。</div>
                        <div>原本從這段寫出來的舊記憶：{plan.candidates.length} 條，勾了 {checked.size} 條。</div>
                    </div>
                )}

                {plan && plan.candidates.length === 0 && (
                    <div style={{ marginTop: 14, fontSize: 12, color: '#94a3b8', lineHeight: 1.7 }}>
                        找不到這段原本寫的舊記憶（可能還沒整理過，或是都已經封存了）。照樣可以重整，只是不會封存任何東西。
                    </div>
                )}

                {groups.map(g => {
                    const n = shown[g.key] || PAGE;
                    return (
                        <div key={g.key} style={{ marginTop: 18 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                                <div style={{ fontSize: 14, fontWeight: 800, color: '#1f1147', flex: 1 }}>{g.title}<span style={{ marginLeft: 6, fontSize: 12, color: '#94a3b8', fontWeight: 600 }}>{g.items.length}</span></div>
                                {!result && <>
                                    <button onClick={() => setMany(g.items.map(c => c.id), true)} style={linkBtn} disabled={running}>全選</button>
                                    <button onClick={() => setMany(g.items.map(c => c.id), false)} style={linkBtn} disabled={running}>全不選</button>
                                </>}
                            </div>
                            <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.6, marginBottom: 8 }}>{g.hint}</div>
                            {g.items.slice(0, n).map(renderNode)}
                            {g.items.length > n && (
                                <button onClick={() => setShown(prev => ({ ...prev, [g.key]: n + PAGE }))}
                                    style={{ width: '100%', padding: '9px 0', borderRadius: 12, border: '1px dashed #ddd6fe', background: '#faf8ff', color: ACCENT, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                                    再顯示 {Math.min(PAGE, g.items.length - n)} 條（還有 {g.items.length - n} 條）
                                </button>
                            )}
                        </div>
                    );
                })}

                {result && (
                    <div style={{ marginTop: 22 }}>
                        <div style={{ fontSize: 14, fontWeight: 800, color: '#1f1147', marginBottom: 8 }}>重整好了</div>
                        <div style={{ ...card, fontSize: 12, lineHeight: 1.8, color: '#475569' }}>
                            <div>新寫 {result.storedIds.length} 條{result.skipped ? `（${result.skipped} 條跟別的記憶重複，沒存）` : ''}、封存舊的 {result.archivedIds.length} 條。</div>
                            {result.keptIds.length > 0 && result.storedIds.length > 0 && (
                                <div style={{ color: '#b45309' }}>有一段沒寫到（從那裡開始的對話太長被截斷或那一窗失敗），那段原本的 {result.keptIds.length} 條舊記憶留著沒封存。</div>
                            )}
                            {result.error && <div style={{ color: '#dc2626' }}>{result.error}</div>}
                            {result.runId && (
                                <div>
                                    想反悔的話：整理記憶 → 整理紀錄 →「撤回這次整理」。
                                    {onOpenTidy && <button onClick={onOpenTidy} style={linkBtn}>去整理記憶</button>}
                                </div>
                            )}
                        </div>
                        {created.map(node => (
                            <div key={node.id} style={card}>
                                <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', marginBottom: 3 }}>
                                    <span style={{ fontSize: 10, color: '#94a3b8' }}>{formatMemoryDateWithDistance(node.createdAt)}</span>
                                    <MemorySourceChip node={node} />
                                </div>
                                <div style={{ fontSize: 13, lineHeight: 1.7, color: '#1f2937' }}>{node.content}</div>
                            </div>
                        ))}
                    </div>
                )}
            </div>

            {!result && (
                <div style={{ padding: '12px 16px 14px', borderTop: '1px solid #f1f5f9' }}>
                    {running && (
                        <div style={{ fontSize: 12, color: '#475569', marginBottom: 8, lineHeight: 1.6 }}>
                            {job?.note || '整理中…'}（離開這頁也會跑完）
                        </div>
                    )}
                    {otherBusy && <div style={{ fontSize: 11, color: '#b45309', marginBottom: 6 }}>整理記憶那邊正在跑，等它跑完再開始。</div>}
                    {!lightReady && <div style={{ fontSize: 11, color: '#dc2626', marginBottom: 6 }}>要先在記憶宮殿設置裡配好副 API。</div>}
                    {lightReady && !embeddingReady && <div style={{ fontSize: 11, color: '#dc2626', marginBottom: 6 }}>要先配好 Embedding API。</div>}
                    <button onClick={() => void start()} disabled={!plan || running || otherBusy || !lightReady || !embeddingReady || plan.messageCount === 0}
                        style={{ width: '100%', padding: '12px 0', borderRadius: 12, border: 'none', fontWeight: 700, fontSize: 14, color: '#fff',
                            background: !plan || running || otherBusy || !lightReady || !embeddingReady || plan.messageCount === 0 ? '#d4d4d4' : ACCENT,
                            cursor: !plan || running ? 'not-allowed' : 'pointer' }}>
                        {running ? '重整中…' : checked.size ? `開始重整（封存勾選的 ${checked.size} 條）` : '開始重整（不封存舊記憶）'}
                    </button>
                </div>
            )}
        </div>
    );
}
