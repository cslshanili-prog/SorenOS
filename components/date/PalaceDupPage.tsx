import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretLeft } from '@phosphor-icons/react';
import type { DatePalaceDup } from '../../types';
import type { MemoryNode } from '../../utils/memoryPalace/types';
import { MemoryNodeDB } from '../../utils/memoryPalace/db';
import { displayMemoryContent, memorySourceText } from '../../utils/memoryPalace/sourceLabel';
import { knownPersonaNames } from '../../utils/chatLine';
import { useOS } from '../../context/OSContext';
import { formatDateHistoryTime } from '../../utils/dateHistory';

/**
 * 總結送進記憶宮殿時撞上「很像的」那條：兩段並排給用戶看，讓他決定（plans/memory-palace-detail.md 5.5）。
 * 還是存進去＝不判重複、只問是不是同一件事；算它已經在宮殿裡＝打勾、不存。全螢幕，掛到 body。
 */
const WHY_TEXT: Record<DatePalaceDup['why'], string> = {
    identical: '宮殿裡已經有一模一樣的一段（同一份總結送過了），所以沒有再存一次。',
    judged: '送進去之前，記憶宮殿的副 API 拿它跟宮殿裡最像的幾條比，判斷下面這條已經記過這段經過，所以沒有存。如果你覺得不是同一段（例如不同天、這段是里程碑），就按「還是存進去」。',
    similar: '向量相似度太高，被當成同一段直接跳過，沒有給模型看。如果你覺得不是同一段，就按「還是存進去」。',
};

const PalaceDupPage: React.FC<{
    /** 「這段總結」「整場總結」 */
    title: string;
    text: string;
    dup: DatePalaceDup;
    busy: boolean;
    onBack: () => void;
    /** 還是存進去（一模一樣的時候不給） */
    onForce: () => void;
    /** 算它已經在宮殿裡 */
    onAccept: () => void;
    /** 宮殿裡那條已經不在了：照一般的送 */
    onSend: () => void;
}> = ({ title, text, dup, busy, onBack, onForce, onAccept, onSend }) => {
    const { characters, userProfileBase } = useOS();
    const [node, setNode] = useState<MemoryNode | null | undefined>(undefined);
    useEffect(() => {
        let cancelled = false;
        if (!dup.memoryId) { setNode(null); return; }
        MemoryNodeDB.getById(dup.memoryId)
            .then(found => { if (!cancelled) setNode(found || null); })
            .catch(() => { if (!cancelled) setNode(null); });
        return () => { cancelled = true; };
    }, [dup.memoryId]);

    const card = 'rounded-2xl bg-white p-4 shadow-sm space-y-2';
    const h = 'text-[11px] font-bold tracking-wide text-slate-400';
    const gone = node === null;
    // 角色之間的那條：「誰不在場」照那位角色認識的你的名字
    const owner = node ? characters.find(c => c.id === node.charId) : undefined;
    const absentNames = owner ? knownPersonaNames(userProfileBase, owner) : [];
    const source = node ? memorySourceText(node, absentNames.length ? { absentNames } : undefined) : '';
    const page = (
        <div role="dialog" aria-label="宮殿裡有一條很像的" data-testid="palace-dup-page"
            className="fixed inset-0 z-[10040] flex flex-col bg-slate-50 text-slate-800" style={{ height: 'var(--app-height, 100%)' }}>
            <div className="shrink-0 bg-white/90 backdrop-blur border-b border-slate-100" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="relative flex items-center px-3 py-3">
                    <button type="button" onClick={onBack} aria-label="返回" className="p-1.5 rounded-full hover:bg-black/5"><CaretLeft size={22} weight="bold" className="text-slate-600" /></button>
                    <h1 className="absolute left-1/2 -translate-x-1/2 text-base font-bold">宮殿裡有一條很像的</h1>
                </div>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-3">
                <p className="text-[12px] leading-relaxed text-slate-500">
                    {gone ? '當時跟這段撞上的那條記憶已經不在宮殿裡了（可能刪掉了），可以直接再送一次。' : WHY_TEXT[dup.why]}
                </p>
                <div className={card}>
                    <div className={h}>要送的{title}</div>
                    <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{text}</p>
                </div>
                <div className={card}>
                    <div className={h}>宮殿裡那條</div>
                    {node === undefined && <p className="text-[12px] text-slate-400">讀取中…</p>}
                    {gone && <p className="text-[12px] text-slate-400">已經不在了</p>}
                    {node && (
                        <>
                            <div className="text-[10px] text-slate-400">
                                {formatDateHistoryTime(node.createdAt, true)}{source ? ` · ${source}` : ''}{node.archived ? ' · 已收進事件盒' : ''}
                            </div>
                            <p className="text-[13px] leading-relaxed whitespace-pre-wrap">{displayMemoryContent(node.content, absentNames)}</p>
                        </>
                    )}
                </div>
            </div>
            <div className="shrink-0 bg-white border-t border-slate-100 px-4 pt-3 space-y-2" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 0.75rem)' }}>
                {gone ? (
                    <button type="button" onClick={onSend} disabled={busy}
                        className="w-full h-11 rounded-xl bg-slate-900 text-white text-sm font-bold disabled:opacity-40">{busy ? '送出中…' : '送進記憶宮殿'}</button>
                ) : (
                    <>
                        {dup.why !== 'identical' && (
                            <button type="button" onClick={onForce} disabled={busy || node === undefined}
                                className="w-full h-11 rounded-xl bg-slate-900 text-white text-sm font-bold disabled:opacity-40">{busy ? '送出中…' : '還是存進去'}</button>
                        )}
                        <button type="button" onClick={onAccept} disabled={busy || node === undefined}
                            className="w-full h-11 rounded-xl border border-slate-200 text-slate-600 text-sm font-bold disabled:opacity-40">算它已經在宮殿裡</button>
                        {dup.why !== 'identical' && <p className="text-[10px] text-slate-400 text-center">還是存進去：不再判斷重不重複；是同一件事的話會跟那條歸在一起</p>}
                    </>
                )}
            </div>
        </div>
    );
    return typeof document !== 'undefined' ? createPortal(page, document.body) : page;
};

export default PalaceDupPage;
