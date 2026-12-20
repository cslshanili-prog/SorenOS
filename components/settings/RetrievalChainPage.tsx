import React, { useState } from 'react';
import { ArrowDown, ArrowUp, CaretLeft, Check, PencilSimple, Plus, Trash } from '@phosphor-icons/react';
import type { RetrievalApiPreset } from '../../types';
import { useOS } from '../../context/OSContext';
import { FAILOVER_SLOT_LABEL, apiCooldownMinutes, getFailoverOverride, getFailoverStays, sameApiModel, type RetrievalFailoverSlot } from '../../utils/apiFailover';
import { chainIdsOfSlot, chainModeOfSlot, newRetrievalPresetId, presetsOfSlot, removeRetrievalPreset, retrievalPatch, retrievalPresetBlock } from '../../utils/retrievalFailover';
import { FailoverDutyCard, FailoverModePicker } from './FailoverModePicker';

/**
 * 向量化／重排的備援鏈（plans/api-center-failover.md「向量化與重排的備援」；全螢幕，不要半窗）。
 * 跟對話那幾格不一樣：這兩種沒有「我的預設」可以挑，所以預設就在這頁新增、測試、改、刪；勾進鏈裡、排順序。
 * 改了馬上存（存在記憶宮殿設定，跟著備份走）。
 */

type Draft = { id?: string; name: string; baseUrl: string; apiKey: string; model: string; dimensions: string };

const hostOf = (url: string) => { try { return new URL(url).host; } catch { return url; } };

const RetrievalChainPage: React.FC<{ slot: RetrievalFailoverSlot; onClose: () => void }> = ({ slot, onClose }) => {
    const { memoryPalaceConfig, updateMemoryPalaceConfig, addToast } = useOS();
    const isEmb = slot === 'embedding';
    const cur = isEmb ? memoryPalaceConfig.embedding : memoryPalaceConfig.rerank;
    const current = { baseUrl: cur.baseUrl || '', apiKey: cur.apiKey || '', model: cur.model || '', dimensions: isEmb ? memoryPalaceConfig.embedding.dimensions : undefined };
    const presets = presetsOfSlot(memoryPalaceConfig, slot);
    const chain = chainIdsOfSlot(memoryPalaceConfig, slot);
    const picked = chain.map(id => presets.find(p => p.id === id)).filter((p): p is RetrievalApiPreset => !!p);
    const rest = presets.filter(p => !chain.includes(p.id));
    const [draft, setDraft] = useState<Draft | null>(null);
    const [testMsg, setTestMsg] = useState<string | null>(null);
    const [testing, setTesting] = useState(false);

    const saveChain = (ids: string[]) => updateMemoryPalaceConfig(retrievalPatch(slot, { chain: ids }));
    const move = (i: number, d: -1 | 1) => {
        const n = [...chain]; const j = i + d;
        if (j < 0 || j >= n.length) return;
        [n[i], n[j]] = [n[j], n[i]];
        saveChain(n);
    };
    const toggle = (p: RetrievalApiPreset, inChain: boolean) => saveChain(inChain ? chain.filter(x => x !== p.id) : [...chain, p.id]);
    const override = getFailoverOverride(slot);
    const onDutyIds = new Set(getFailoverStays(slot).map(s => s.toPresetId));
    // 換過去之後怎麼辦（2026-12-20）：改了馬上存，跟這頁其他東西一樣
    const mode = chainModeOfSlot(memoryPalaceConfig, slot);
    const currentMatched = presets.find(p => sameApiModel(p, current));

    const startNew = (from?: Partial<Draft>) => {
        setTestMsg(null);
        setDraft({ name: '', baseUrl: '', apiKey: '', model: current.model, dimensions: isEmb ? String(current.dimensions || '') : '', ...from });
    };
    const saveCurrentAsPreset = () => {
        if (!current.baseUrl.trim()) return;
        const p: RetrievalApiPreset = {
            id: newRetrievalPresetId(slot), name: `${hostOf(current.baseUrl)}（記憶宮殿現在用的）`,
            baseUrl: current.baseUrl.trim(), apiKey: current.apiKey.trim(), model: current.model.trim(),
            ...(isEmb && current.dimensions ? { dimensions: current.dimensions } : {}),
        };
        updateMemoryPalaceConfig(retrievalPatch(slot, { presets: [...presets, p] }));
        addToast('存成預設了', 'success');
    };
    const draftPreset = (d: Draft): RetrievalApiPreset => ({
        id: d.id || newRetrievalPresetId(slot),
        name: d.name.trim() || hostOf(d.baseUrl.trim()) || '沒取名字',
        baseUrl: d.baseUrl.trim(), apiKey: d.apiKey.trim(), model: d.model.trim(),
        ...(isEmb && Number(d.dimensions) > 0 ? { dimensions: Math.round(Number(d.dimensions)) } : {}),
    });
    const saveDraft = () => {
        if (!draft) return;
        const p = draftPreset(draft);
        const exists = presets.some(x => x.id === p.id);
        const nextPresets = exists ? presets.map(x => x.id === p.id ? p : x) : [...presets, p];
        // 新增的、能用的直接排到鏈尾：大多數人新增就是為了當備援
        const nextChain = !exists && !retrievalPresetBlock(slot, p, current) ? [...chain, p.id] : chain;
        updateMemoryPalaceConfig(retrievalPatch(slot, { presets: nextPresets, chain: nextChain }));
        setDraft(null);
    };
    const remove = (p: RetrievalApiPreset) => {
        if (!window.confirm(`刪掉「${p.name}」？`)) return;
        updateMemoryPalaceConfig(removeRetrievalPreset(memoryPalaceConfig, slot, p.id));
    };
    const runTest = async () => {
        if (!draft) return;
        const p = draftPreset(draft);
        if (!p.baseUrl || !p.apiKey || !p.model) { setTestMsg('❌ 網址、Key、模型要填齊'); return; }
        setTesting(true); setTestMsg(null);
        try {
            if (isEmb) {
                const { getEmbedding } = await import('../../utils/memoryPalace/embedding');
                const vec = await getEmbedding('測試文本', { baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model, dimensions: p.dimensions || current.dimensions || 1024, noFailover: true });
                const want = p.dimensions || current.dimensions || 0;
                setTestMsg(want && vec.length !== want
                    ? `⚠️ 接通了，但回來的是 ${vec.length} 維，跟這裡填的 ${want} 維不一樣——維度不同的向量跟已存的記憶對不上，不能當備援`
                    : `✅ 接通了，回來 ${vec.length} 維`);
                if (!draft.dimensions && vec.length) setDraft(d => d ? { ...d, dimensions: String(vec.length) } : d);
            } else {
                const { rerankDocuments } = await import('../../utils/memoryPalace/rerank');
                const rows = await rerankDocuments({ baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model, noFailover: true },
                    '外公身體怎麼樣', ['外公前幾天去醫院做了心臟檢查，結果正常', '今天下雨了，路上有點堵'], 2);
                setTestMsg(rows.length ? `✅ 接通了，排第一的是第 ${rows[0].index + 1} 句` : '⚠️ 接通了但回來是空的，看看模型名對不對');
            }
        } catch (err) {
            setTestMsg(`❌ ${String((err as Error)?.message || err).slice(0, 160)}`);
        } finally {
            setTesting(false);
        }
    };

    const status = (p: RetrievalApiPreset) => {
        const m = apiCooldownMinutes(p);
        if (m > 0) return <span className="text-[10px] font-bold text-rose-500">剛掛過，{m} 分內先跳過</span>;
        if (onDutyIds.has(p.id)) return <span className="text-[10px] font-bold text-emerald-600">值班中</span>;
        if (override && sameApiModel(override.to, p)) return <span className="text-[10px] font-bold text-emerald-600">正在代班</span>;
        return null;
    };
    const row = (p: RetrievalApiPreset, i: number, inChain: boolean) => {
        const block = retrievalPresetBlock(slot, p, current);
        const isCurrent = sameApiModel(current, p);
        return (
            <div key={p.id} data-retrieval-preset={p.id} className={`flex items-center gap-2 rounded-2xl border px-3 py-2.5 ${inChain ? 'bg-white border-slate-200' : 'bg-white/60 border-dashed border-slate-200'} ${block && !inChain ? 'opacity-70' : ''}`}>
                <button type="button" aria-label={inChain ? `拿掉 ${p.name}` : `加入 ${p.name}`} disabled={!!block && !inChain} onClick={() => toggle(p, inChain)}
                    className={`h-6 w-6 shrink-0 rounded-full border grid place-items-center disabled:opacity-40 ${inChain ? 'bg-slate-800 border-slate-800 text-white' : 'border-slate-300 text-transparent'}`}><Check size={14} weight="bold" /></button>
                <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                        {inChain && <span className="text-[10px] font-bold text-slate-400 tabular-nums">{i + 1}.</span>}
                        <span className="truncate text-[13px] font-bold text-slate-700">{p.name}</span>
                        {isCurrent && <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-[9px] font-bold text-slate-500">現在用的</span>}
                    </div>
                    <div className="flex items-center gap-2 text-[10px] text-slate-400">
                        <span className="truncate">{p.model || '沒填模型'}{isEmb && p.dimensions ? ` · ${p.dimensions} 維` : ''} · {hostOf(p.baseUrl)}</span>{status(p)}
                    </div>
                    {block && <div className="text-[10px] font-bold text-amber-600 mt-0.5">{inChain ? '鏈裡會跳過它：' : '不能排進鏈：'}{block}</div>}
                </div>
                <button type="button" aria-label={`改 ${p.name}`} onClick={() => { setTestMsg(null); setDraft({ id: p.id, name: p.name, baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model, dimensions: p.dimensions ? String(p.dimensions) : '' }); }} className="p-1 text-slate-400"><PencilSimple size={15} /></button>
                <button type="button" aria-label={`刪 ${p.name}`} onClick={() => remove(p)} className="p-1 text-slate-300"><Trash size={15} /></button>
                {inChain && (
                    <div className="flex flex-col gap-0.5 shrink-0">
                        <button type="button" aria-label="往上" onClick={() => move(i, -1)} disabled={i === 0} className="text-slate-400 disabled:opacity-30"><ArrowUp size={14} /></button>
                        <button type="button" aria-label="往下" onClick={() => move(i, 1)} disabled={i === picked.length - 1} className="text-slate-400 disabled:opacity-30"><ArrowDown size={14} /></button>
                    </div>
                )}
            </div>
        );
    };
    const input = 'w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-sm font-mono';
    const label = 'text-[10px] font-bold text-slate-400 tracking-widest mb-1 block pl-1';
    const draftBlock = draft ? retrievalPresetBlock(slot, draftPreset(draft), current) : null;

    return (
        <div className="fixed inset-0 z-[100] flex flex-col bg-slate-50 animate-fade-in" role="dialog" aria-label={`${FAILOVER_SLOT_LABEL[slot]} 的備援鏈`}>
            <div className="shrink-0 bg-white/90 backdrop-blur-md border-b border-slate-100" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="relative flex items-center justify-between px-3 py-3">
                    <button type="button" onClick={onClose} aria-label="返回" className="p-1.5 rounded-full hover:bg-black/5"><CaretLeft size={22} weight="bold" className="text-slate-600" /></button>
                    <h1 className="absolute left-1/2 -translate-x-1/2 text-base font-bold text-slate-800">{FAILOVER_SLOT_LABEL[slot]} 的備援鏈</h1>
                    <span className="w-8" />
                </div>
            </div>
            <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 space-y-4" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 24px)' }}>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                    記憶召回時，{isEmb ? '向量化' : '重排'}現在用的那組掛了（網路錯、逾時、429、5xx、額度用完）<b>或 Key 被拒（401／403）</b>，就照這個順序換下一組再發一次，換的時候會跳一句提醒。
                    Key 被拒換家只是先頂著，Key 還是要去記憶宮殿換。改了馬上存。
                </p>
                {isEmb && (
                    <p className="rounded-2xl bg-amber-50 border border-amber-100 px-3 py-2.5 text-[11px] text-amber-700 leading-relaxed">
                        向量化只能排<b>同一個模型、同一個維度</b>的。不同模型算出來的向量不在同一個空間，拿去跟已經存好的記憶比，召回會變成亂抓，而且不會報錯。
                        模型名只比最後一段（BAAI/bge-m3 跟 bge-m3 算同一個），所以可以排別家提供的同一個模型。之後在記憶宮殿換了模型，鏈裡對不上的會自動跳過。
                    </p>
                )}
                {!isEmb && <p className="text-[11px] text-slate-400 leading-relaxed">重排什麼模型都可以：分數只拿來排這一輪的順序，不存起來。</p>}
                <FailoverDutyCard slot={slot} />

                <div className="rounded-2xl bg-white border border-slate-100 px-3 py-2.5 space-y-1.5" data-retrieval-current>
                    <div className="text-[10px] font-bold text-slate-400 tracking-widest">記憶宮殿現在用的</div>
                    {current.baseUrl.trim() ? (
                        <>
                            <div className="text-[12px] font-bold text-slate-700 truncate">{current.model || '沒填模型'}{isEmb && current.dimensions ? ` · ${current.dimensions} 維` : ''}</div>
                            <div className="text-[10px] text-slate-400 truncate">{hostOf(current.baseUrl)}{apiCooldownMinutes(current) > 0 && <span className="ml-1.5 font-bold text-rose-500">剛掛過</span>}</div>
                            {currentMatched
                                ? <div className="text-[10px] text-slate-400">已經存成預設「{currentMatched.name}」</div>
                                : <button type="button" onClick={saveCurrentAsPreset} className="text-[11px] font-bold text-slate-600 underline">把這組存成預設</button>}
                        </>
                    ) : <div className="text-[11px] text-slate-400">還沒設；先去記憶宮殿填{isEmb ? '向量化' : '重排'}的 API。</div>}
                </div>

                <section className="space-y-2">
                    <h2 className="px-1 text-[12px] font-bold text-slate-500">備援順序 <span className="font-normal text-slate-400">{picked.length ? `${picked.length} 個` : '還沒排'}</span></h2>
                    {picked.length === 0 && <div className="rounded-2xl border border-dashed border-slate-200 px-3 py-4 text-center text-[12px] text-slate-400">從下面勾預設進來，或新增一組。</div>}
                    {picked.map((p, i) => row(p, i, true))}
                </section>

                <FailoverModePicker mode={mode} onChange={next => updateMemoryPalaceConfig(retrievalPatch(slot, { mode: next }))} />

                <section className="space-y-2">
                    <h2 className="px-1 text-[12px] font-bold text-slate-500">{isEmb ? '向量化' : '重排'}預設</h2>
                    {rest.map((p, i) => row(p, i, false))}
                    {!draft && (
                        <button type="button" onClick={() => startNew()} className="w-full flex items-center justify-center gap-1.5 rounded-2xl border border-dashed border-slate-300 px-3 py-3 text-[12px] font-bold text-slate-500">
                            <Plus size={14} weight="bold" />新增一組
                        </button>
                    )}
                    {draft && (
                        <div className="rounded-2xl bg-white border border-slate-200 p-3 space-y-2" data-retrieval-draft>
                            <div className="text-[12px] font-bold text-slate-700">{draft.id ? '改這組' : '新增一組'}</div>
                            <div><label className={label}>名字</label><input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} placeholder="例：另一把硅基 Key" className={input} /></div>
                            <div><label className={label}>URL</label><input value={draft.baseUrl} onChange={e => setDraft({ ...draft, baseUrl: e.target.value })} placeholder="https://api.siliconflow.cn/v1" className={input} /></div>
                            <div><label className={label}>KEY</label><input type="password" value={draft.apiKey} onChange={e => setDraft({ ...draft, apiKey: e.target.value })} placeholder="sk-..." className={input} /></div>
                            <div><label className={label}>模型</label><input value={draft.model} onChange={e => setDraft({ ...draft, model: e.target.value })} placeholder={isEmb ? 'BAAI/bge-m3' : 'BAAI/bge-reranker-v2-m3'} className={input} /></div>
                            {isEmb && <div><label className={label}>維度</label><input inputMode="numeric" value={draft.dimensions} onChange={e => setDraft({ ...draft, dimensions: e.target.value.replace(/[^\d]/g, '') })} placeholder="測試時會自動填" className={input} /></div>}
                            {draftBlock && <div className="text-[11px] font-bold text-amber-600">存是可以存，但{draftBlock}，排不進鏈。</div>}
                            {testMsg && <div className="text-[11px] text-slate-600 leading-relaxed break-all" data-retrieval-test>{testMsg}</div>}
                            <div className="flex gap-2">
                                <button type="button" onClick={runTest} disabled={testing} className="flex-1 py-2 rounded-xl text-xs font-bold border border-slate-200 bg-white text-slate-600 disabled:opacity-50">{testing ? '測試中…' : '測試'}</button>
                                <button type="button" onClick={saveDraft} disabled={!draft.baseUrl.trim()} className="flex-1 py-2 rounded-xl text-xs font-bold bg-slate-800 text-white disabled:opacity-40">存</button>
                                <button type="button" onClick={() => setDraft(null)} className="px-3 py-2 rounded-xl text-xs font-bold text-slate-400">取消</button>
                            </div>
                        </div>
                    )}
                </section>
                <p className="text-[10px] text-slate-400 leading-relaxed px-1">「剛掛過」：剛剛失敗，這段時間先跳過它（429、5xx、逾時只躲那個模型；連不上、Key 被拒是整把 Key 一起躲）。「正在代班」：現在用的那組掛了，這段時間改用它。「值班中」：選了輪班，現在都先用它，它也掛了才換下一家。什麼都沒標＝這次開 App 以來沒失敗過。</p>
            </div>
        </div>
    );
};

export default RetrievalChainPage;
