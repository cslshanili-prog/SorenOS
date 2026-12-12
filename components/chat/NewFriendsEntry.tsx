import React, { useEffect, useState } from 'react';
import { UserPlus, CaretRight } from '@phosphor-icons/react';
import { useOS } from '../../context/OSContext';
import TokenImg from '../os/TokenImg';
import { friendInbox, heldFriendRequestCount, strangerAddsOn } from '../../utils/newFriends';

/**
 * 訊息列表頂端「新的朋友」那一列（plans/new-friends.md）：有人等你回就帶數字和頭像，點進去是 NewFriendsPage。
 */
const NewFriendsEntry: React.FC<{ onOpen: () => void }> = ({ onOpen }) => {
    const { characters, userProfileBase } = useOS();
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const t = window.setInterval(() => setNow(Date.now()), 30_000);
        return () => window.clearInterval(t);
    }, []);
    const due = friendInbox(characters, now, userProfileBase);
    const held = heldFriendRequestCount(characters, userProfileBase);
    const sub = due.length
        ? `${[...new Set(due.map(d => d.char.name))].slice(0, 2).join('、')}${due.length > 2 ? ` 等 ${due.length} 人` : ''}想加你好友`
        : !strangerAddsOn(userProfileBase)
            ? held ? `陌生人與小號關著，${held} 則申請先擱著` : '陌生人與小號關著'
            : '好友申請、陌生人與小號、所有角色的小號';
    return (
        <button onClick={onOpen} data-new-friends-entry
            className="w-full mb-3 flex items-center gap-3 bg-white rounded-2xl px-3 py-2.5 shadow-sm text-left active:bg-slate-50">
            <span className="w-11 h-11 rounded-2xl bg-sky-50 text-sky-500 flex items-center justify-center shrink-0"><UserPlus size={22} /></span>
            <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-slate-800">新的朋友</div>
                <div className="text-[11px] text-slate-400 truncate">{sub}</div>
            </div>
            {due.length > 0 && (
                <div className="flex -space-x-2 shrink-0">
                    {due.slice(0, 3).map(d => <TokenImg key={d.key} value={d.char.avatar} className="w-7 h-7 rounded-full object-cover bg-slate-100 ring-2 ring-white" alt="" />)}
                </div>
            )}
            {due.length > 0 && <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shrink-0">{due.length}</span>}
            <CaretRight size={16} className="text-slate-300 shrink-0" />
        </button>
    );
};

export default NewFriendsEntry;
