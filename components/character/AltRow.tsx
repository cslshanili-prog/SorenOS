import React from 'react';
import type { CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import TokenImg from '../os/TokenImg';
import { altRequestStatusText, unblockAltRequest } from '../../utils/altFriend';

/**
 * 一個小號的上帝視角那一列（關係線第 7 批；plans/new-friends.md 抽出來共用）：名字、誰開的、理由、跟你的狀態，
 * 「現在就來」「解除封鎖」「收掉」。角色頁「小號」那一區和「新的朋友」的小號總覽都用它。
 */
const AltRow: React.FC<{ alt: CharacterProfile; onOpen: () => void }> = ({ alt: a, onOpen }) => {
    const { deleteCharacter, updateCharacter } = useOS();
    const now = Date.now();
    return (
        <div className="flex items-center gap-2 bg-white rounded-2xl px-3 py-2 shadow-sm" data-alt-row={a.id}>
            <TokenImg value={a.avatar} className="w-9 h-9 rounded-full object-cover bg-slate-100 shrink-0" alt="" />
            <button onClick={onOpen} className="min-w-0 flex-1 text-left">
                <div className="text-sm font-bold text-slate-700 truncate">{a.name}<span className="ml-1.5 text-[9px] font-bold text-slate-400">{a.altCreatedBy === 'char' ? '它自己開的' : '你幫它開的'}</span></div>
                <div className="text-[10px] text-slate-400 truncate">{a.altPurpose || a.description || '（沒寫理由）'}</div>
                <div className="text-[10px] font-semibold text-violet-400 truncate">{altRequestStatusText(a, now)}{a.altRevealed ? ' · 你已經知道是 TA 了' : a.altDenied?.times ? ` · 你懷疑過 ${a.altDenied.times} 次，TA 沒認` : ''}</div>
            </button>
            {a.altFriendRequest?.status === 'pending' && a.altFriendRequest.at > now && (
                <button onClick={() => updateCharacter(a.id, { altFriendRequest: { ...a.altFriendRequest!, at: Date.now() } })}
                    className="shrink-0 px-2 py-1 rounded-lg bg-violet-50 text-[10px] font-bold text-violet-500">現在就來</button>
            )}
            {a.altFriendRequest?.status === 'blocked' && (
                <button onClick={() => updateCharacter(a.id, { altFriendRequest: unblockAltRequest(a.altFriendRequest!) })}
                    className="shrink-0 px-2 py-1 rounded-lg bg-slate-100 text-[10px] font-bold text-slate-500">解除封鎖</button>
            )}
            <button onClick={async () => { if (window.confirm(`收掉小號「${a.name}」？它的聊天紀錄會一起刪掉。`)) await deleteCharacter(a.id, { force: true }); }}
                aria-label={`收掉 ${a.name}`} className="text-slate-300 hover:text-rose-400 px-1 text-lg leading-none">×</button>
        </div>
    );
};

export default AltRow;
