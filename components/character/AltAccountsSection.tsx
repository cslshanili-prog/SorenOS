import React, { useState } from 'react';
import type { CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import { ALT_SELF_LIMIT_DEFAULT, ALT_SELF_LIMIT_MAX, altsOf } from '../../utils/charAlt';
import AltDraftForm from './AltDraftForm';
import AltRow from './AltRow';

/**
 * 本人編輯頁的「小號」那一區（關係線第 7 批，plans/persona-line-batch7.md）：上帝視角，列得出來；
 * 聊天裡的你不知道。可以幫它開一個（自己填或 AI 想），設它自己最多開幾個。
 */
const AltAccountsSection: React.FC<{
    owner: CharacterProfile;
    onOpenAlt: (alt: CharacterProfile) => void;
    onChangeLimit: (n: number) => void;
}> = ({ owner, onOpenAlt, onChangeLimit }) => {
    const { characters } = useOS();
    const alts = altsOf(owner.id, characters);
    const [drafting, setDrafting] = useState(false);
    const limit = owner.altSelfLimit ?? ALT_SELF_LIMIT_DEFAULT;

    return (
        <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 block">小號</label>
            <p className="text-[10px] text-slate-400 mb-2 leading-relaxed">你是上帝視角看得到；聊天、朋友圈裡的你不知道這些帳號是 TA。小號的人設和記憶都是本人的，對外只換名字、頭像和簡介。寫了招呼的小號過一陣子會來加你好友（訊息列表頂端「新的朋友」，所有角色的小號也在那裡一起看）；被拒了要不要再來，由 TA 自己決定。</p>
            {alts.length > 0 && (
                <div className="space-y-1.5 mb-2">
                    {alts.map(a => <AltRow key={a.id} alt={a} onOpen={() => onOpenAlt(a)} />)}
                </div>
            )}

            {drafting ? (
                <AltDraftForm owner={owner} source="角色页" onDone={() => setDrafting(false)} onCancel={() => setDrafting(false)} />
            ) : (
                <button onClick={() => setDrafting(true)} className="w-full py-2.5 rounded-2xl bg-white text-xs font-bold text-violet-600 shadow-sm">＋ 幫 TA 開一個小號</button>
            )}

            <div className="flex items-center gap-2 mt-2.5">
                <span className="text-[10px] text-slate-400 shrink-0">它自己最多開幾個</span>
                <div className="flex gap-1">
                    {Array.from({ length: ALT_SELF_LIMIT_MAX + 1 }, (_, n) => (
                        <button key={n} onClick={() => onChangeLimit(n)} aria-pressed={n === limit}
                            className={`w-7 h-7 rounded-lg text-[11px] font-bold ${n === limit ? 'bg-violet-500 text-white' : 'bg-white text-slate-500 shadow-sm'}`}>{n}</button>
                    ))}
                </div>
            </div>
            <p className="text-[9px] text-slate-400 mt-1">它每天的總結寫好之後、跟別的角色私聊時，會自己想要不要開。0 ＝ 不讓它自己開；你幫它開的不算在裡面。</p>
        </div>
    );
};

export default AltAccountsSection;
