/**
 * 私聊「清空、重新開始」的警示頁（全螢幕）。收在聊天設定 →「聊天記錄」裡，用戶要再按一次確認才真的清。
 * 邏輯在 utils/chatRestart.ts。
 */
import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretLeft, WarningCircle } from '@phosphor-icons/react';
import type { CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import { countChatRestart, restartChatLine, type ChatRestartCounts } from '../../utils/chatRestart';
import { bondForChar } from '../../utils/bond/registry';
import { trackEvent } from '../../utils/analytics';

const ChatRestartPage: React.FC<{
    char: CharacterProfile;
    /** 這條線上的你叫什麼（警示文字用） */
    userName: string;
    onClose: () => void;
    onDone: (deletedIds: number[]) => void;
}> = ({ char, userName, onClose, onDone }) => {
    const { characters, userProfileBase, updateCharacter, updateLine, remoteVectorConfig, addToast } = useOS();
    const [counts, setCounts] = useState<ChatRestartCounts | null>(null);
    const [memories, setMemories] = useState(false);
    const [bond, setBond] = useState(false);
    const [understood, setUnderstood] = useState(false);
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const hasBond = !!bondForChar(char);

    useEffect(() => {
        let cancelled = false;
        countChatRestart(char).then(c => { if (!cancelled) setCounts(c); }).catch(() => { if (!cancelled) setCounts({ messageCount: 0, memoryCount: 0, nodeCount: 0 }); });
        return () => { cancelled = true; };
    }, [char.id]);

    const run = async () => {
        setConfirming(false);
        setBusy(true);
        try {
            const ids = await restartChatLine({
                view: char, options: { memories, bond: bond && hasBond }, characters, profileBase: userProfileBase,
                updateCharacter, updateLine, remoteVectorConfig: remoteVectorConfig as any,
            });
            trackEvent('私聊重新开始', { 记忆: memories ? '一起清' : '保留', 羁绊: bond && hasBond ? '一起删' : '保留' });
            addToast('已清空，這條聊天重新開始了', 'success');
            onDone(ids);
        } catch (e: any) {
            console.error(e);
            addToast(e?.message || '沒清成，再試一次', 'error');
        } finally {
            setBusy(false);
        }
    };

    const memoryTotal = (counts?.memoryCount || 0) + (counts?.nodeCount || 0);
    return createPortal(
        <div className="fixed inset-0 z-[260] flex flex-col bg-slate-50 animate-fade-in" role="dialog" aria-label="清空這條聊天，重新開始">
            <div className="flex items-center gap-2 px-3 bg-white border-b border-slate-100 shrink-0" style={{ paddingTop: 'calc(0.6rem + var(--safe-top))', paddingBottom: '0.6rem' }}>
                <button onClick={onClose} aria-label="返回" disabled={busy} className="w-9 h-9 rounded-full flex items-center justify-center text-slate-600 hover:bg-slate-100">
                    <CaretLeft size={20} weight="bold" />
                </button>
                <div className="text-sm font-bold text-slate-800">清空這條聊天，重新開始</div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
                <div className="rounded-3xl border border-red-200 bg-red-50 p-4">
                    <div className="flex items-center gap-2 text-red-600 font-bold text-sm"><WarningCircle size={20} weight="fill" />刪了不能復原</div>
                    <p className="mt-2 text-[12.5px] leading-relaxed text-red-700/90">
                        {char.name} 和「{userName}」這條聊天裡的
                        <b> {counts ? counts.messageCount : '…'} 則 </b>
                        訊息（包含通話紀錄、語音條）會全部刪掉，像第一次認識一樣從頭開始。建議先到上面的「匯出聊天紀錄」備份。
                    </p>
                </div>

                <div className="rounded-3xl bg-white border border-slate-100 p-4 space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-400">這些不會動</div>
                    <ul className="text-[12px] leading-relaxed text-slate-500 list-disc pl-4">
                        <li>角色本身：人設、設定、頭像、這個聊天的外觀和各種開關</li>
                        <li>{char.name} 跟其他身份卡的聊天</li>
                        <li>見面的故事（在見面 App 裡各自管理）、群聊</li>
                    </ul>
                </div>

                <div className="space-y-2">
                    <div className="px-1 text-[11px] font-bold text-slate-400">要不要一起清</div>
                    <label className="flex items-start gap-3 rounded-2xl bg-white border border-slate-100 px-4 py-3">
                        <input type="checkbox" checked={memories} onChange={e => setMemories(e.target.checked)} className="mt-0.5 accent-red-500" />
                        <span className="text-[12.5px] text-slate-700 leading-relaxed">這條線的記憶
                            <span className="block text-[10.5px] text-slate-400">
                                {counts ? `${memoryTotal} 筆` : '…'}：神經鏈接裡這條線的日度記憶、記憶宮殿裡從這條線私聊整理出來的（群聊來的不算），還有 TA 對你的印象。不勾的話 TA 會記得以前的事，只是聊天記錄沒了。
                            </span>
                        </span>
                    </label>
                    {hasBond && (
                        <label className="flex items-start gap-3 rounded-2xl bg-white border border-slate-100 px-4 py-3">
                            <input type="checkbox" checked={bond} onChange={e => setBond(e.target.checked)} className="mt-0.5 accent-red-500" />
                            <span className="text-[12.5px] text-slate-700 leading-relaxed">這段關係的羈絆空間
                                <span className="block text-[10.5px] text-slate-400">片刻、日記、約定、禮物、信、留給以後全部刪掉（跟在羈絆裡按刪除一樣）。</span>
                            </span>
                        </label>
                    )}
                </div>

                <label className="flex items-start gap-3 px-1">
                    <input type="checkbox" checked={understood} onChange={e => setUnderstood(e.target.checked)} className="mt-0.5 accent-red-500" />
                    <span className="text-[12px] text-slate-600">我知道刪了不能復原</span>
                </label>
            </div>

            <div className="px-5 pt-2 shrink-0" style={{ paddingBottom: 'calc(1rem + var(--safe-bottom))' }}>
                <button type="button" disabled={!understood || busy || !counts} onClick={() => setConfirming(true)}
                    className="w-full py-3 rounded-2xl bg-red-500 text-white text-sm font-bold disabled:opacity-40">
                    {busy ? '清空中…' : '清空並重新開始'}
                </button>
            </div>

            {confirming && (
                <div className="fixed inset-0 z-[270] flex items-center justify-center bg-black/40 px-8 animate-fade-in" onClick={() => setConfirming(false)}>
                    <div className="w-full max-w-[300px] rounded-3xl bg-white p-5 shadow-2xl" onClick={e => e.stopPropagation()}>
                        <div className="text-[15px] font-bold text-slate-800">真的要清空嗎？</div>
                        <p className="mt-2 text-[12px] leading-relaxed text-slate-500">
                            {counts?.messageCount ?? 0} 則訊息{memories ? `、${memoryTotal} 筆記憶` : ''}{bond && hasBond ? '、羈絆空間' : ''}會刪掉，沒辦法復原。
                        </p>
                        <div className="mt-4 flex gap-2">
                            <button type="button" onClick={() => setConfirming(false)} className="flex-1 py-2.5 rounded-2xl bg-slate-100 text-sm font-bold text-slate-500">再想想</button>
                            <button type="button" onClick={() => void run()} className="flex-1 py-2.5 rounded-2xl bg-red-500 text-white text-sm font-bold">清空</button>
                        </div>
                    </div>
                </div>
            )}
        </div>,
        document.body,
    );
};

export default ChatRestartPage;
