/**
 * 神經鏈接角色編輯頁（主角、配角都用）：
 * - 「主線是跟誰」：換主線那張身份卡（NPC 搬來的配角常常掛在當時唯一那張卡上）。
 * - 「關係」：TA 跟你、跟其他角色是什麼關係（提示詞「你身邊的人」讀的就是這份，utils/castRelations.ts）。
 * 兩個都改 formData，跟著編輯頁的自動保存走。
 */
import React, { useState } from 'react';
import type { CharacterProfile, NPCRelationship } from '../../types';
import { useOS } from '../../context/OSContext';
import { DB } from '../../utils/db';
import { switchPrimaryPersona } from '../../utils/chatLine';
import { knowPersonaDirectly } from '../../utils/friendRequest';
import { personaNameForKey, REAL_IDENTITY_PERSONA_ID } from '../../utils/userPersona';
import { personaTargetId, relationPersonaKey } from '../../utils/castRelations';

type ChangeFn = (field: keyof CharacterProfile, value: any) => void;

const genId = () => `rel-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

export const PrimaryPersonaField: React.FC<{ char: CharacterProfile; onChange: ChangeFn }> = ({ char, onChange }) => {
    const { userProfileBase, addToast } = useOS();
    // 新生的路人（plans/new-friends.md 第 3 批）還不認識你任何一張卡：選一張＝直接認識，那張就是主線
    const nobody = !!char.knowsNobody;
    const primary = nobody ? '' : char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID;
    const known = nobody ? [] : char.knownPersonaKeys?.length ? char.knownPersonaKeys : [primary];
    const cards = [
        { key: REAL_IDENTITY_PERSONA_ID, name: userProfileBase.name || '我' },
        ...(userProfileBase.personas || []).map(p => ({ key: p.id, name: p.name })),
    ];

    const pick = async (key: string) => {
        if (!key || key === primary) return;
        if (nobody) {
            const patch = knowPersonaDirectly(char, key);
            for (const [field, value] of Object.entries(patch)) onChange(field as keyof CharacterProfile, value);
            addToast(`${char.name} 現在認識「${personaNameForKey(userProfileBase, key)}」了，這張就是主線`, 'success');
            return;
        }
        // 藏起來的舊線還有紀錄：換過去會跟主線疊在一起，先擋
        const hidden = await DB.getRecentMessagesByCharId({ charId: char.id, personaKey: key } as any, 1).catch(() => []);
        if (hidden.length) {
            addToast(`跟「${personaNameForKey(userProfileBase, key)}」那條線以前聊過，不能換成主線（在聊天設定「認識的你」把它勾回來就好）`, 'info');
            return;
        }
        const next = switchPrimaryPersona(char, key);
        if (!next) return;
        onChange('primaryPersonaKey', next.primaryPersonaKey);
        onChange('knownPersonaKeys', next.knownPersonaKeys);
        addToast(`主線改成「${personaNameForKey(userProfileBase, key)}」了`, 'success');
    };

    return (
        <div>
            <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest mb-1.5 block">主線是跟誰</label>
            <select
                value={primary}
                onChange={e => void pick(e.target.value)}
                aria-label="主線是跟誰"
                className="w-full bg-white rounded-2xl px-4 py-2.5 text-sm shadow-sm border border-slate-100"
            >
                {nobody && <option value="">還不認識你（等 TA 的好友申請，或在這裡直接選一張）</option>}
                {cards.map(c => {
                    const otherLine = c.key !== primary && known.includes(c.key);
                    return (
                        <option key={c.key} value={c.key} disabled={otherLine}>
                            {c.name}{c.key === primary ? '（現在的主線）' : otherLine ? '（已經是另一條線）' : ''}
                        </option>
                    );
                })}
            </select>
            <p className="text-[10px] text-slate-400 mt-1.5 leading-relaxed">
                主線是 {char.name} 原本認識的那個你。換成別張卡：主線的聊天記錄、記憶都留著，只是改認那張卡；原本那張就不再認識（之後要再認識可以在聊天設定「認識的你」勾回來，會是新的一條線）。已經是另一條線的卡不能選。
            </p>
        </div>
    );
};

const RELATIONS_OPEN_KEY = 'soren_char_relations_open_v1';

export const CharRelationsField: React.FC<{ char: CharacterProfile; onChange: ChangeFn }> = ({ char, onChange }) => {
    const { characters, userProfileBase } = useOS();
    const rels: NPCRelationship[] = char.relationships || [];
    const primaryKey = char.primaryPersonaKey || REAL_IDENTITY_PERSONA_ID;
    const primaryName = personaNameForKey(userProfileBase, primaryKey);
    // 身份卡也能當對象：它認識的每一張（每條線都知道全家）；舊資料的 'user' 是主線那張
    const knownKeys = char.knownPersonaKeys?.length ? char.knownPersonaKeys : [primaryKey];
    const cardOf = (targetId: string) => relationPersonaKey(targetId, primaryKey);
    const targets = characters.filter(c => c.id !== char.id && !c.altOf);
    const set = (next: NPCRelationship[]) => onChange('relationships', next);
    // 可以收起（2026-12-03，Liora：有的角色關係很長）。收起時一段一行摘要；開或收記在這台裝置上，
    // 沒動過就照數量：三段以內打開、更多就先收起。新增一段會自動打開。
    const [open, setOpenRaw] = useState<boolean>(() => {
        try {
            const v = localStorage.getItem(RELATIONS_OPEN_KEY);
            if (v === '1') return true;
            if (v === '0') return false;
        } catch { /* 讀不到就照數量 */ }
        return rels.length <= 3;
    });
    const setOpen = (next: boolean) => {
        setOpenRaw(next);
        try { localStorage.setItem(RELATIONS_OPEN_KEY, next ? '1' : '0'); } catch { /* 存不了就只這次 */ }
    };
    const targetName = (targetId: string) => {
        const key = cardOf(targetId);
        if (key !== null) return `你（${personaNameForKey(userProfileBase, key)}）`;
        return targets.find(c => c.id === targetId)?.name || '對方';
    };

    return (
        <div>
            <div className="flex items-center justify-between mb-1.5 px-1">
                <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? '收起關係' : '展開關係'}
                    className="flex items-center gap-1 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
                    關係{rels.length ? <span className="normal-case tracking-normal font-normal">（{rels.length}）</span> : null}
                    {rels.length > 0 && <span className={`inline-block transition-transform ${open ? 'rotate-180' : ''}`}>▾</span>}
                </button>
                <button
                    type="button"
                    onClick={() => { setOpen(true); set([...rels, { id: genId(), targetId: personaTargetId(primaryKey), description: '' }]); }}
                    className="text-[10px] bg-violet-50 text-violet-600 px-2.5 py-1 rounded-full font-bold"
                >
                    + 新增關係
                </button>
            </div>
            {rels.length === 0 ? (
                <div className="text-center py-4 bg-white rounded-2xl border border-dashed border-slate-200 text-slate-400 text-xs">
                    還沒有設定關係——可以寫 TA 跟你、跟其他角色各自是什麼關係
                </div>
            ) : !open ? (
                <button type="button" onClick={() => setOpen(true)} className="w-full text-left bg-white rounded-2xl border border-slate-100 shadow-sm px-3 py-2 space-y-1" data-char-relations-collapsed>
                    {rels.map(rel => (
                        <div key={rel.id} className="flex items-baseline gap-1.5 text-xs min-w-0">
                            <span className="shrink-0 font-bold text-slate-600">{targetName(rel.targetId)}</span>
                            <span className="truncate text-slate-400">{rel.description.trim() || '（還沒寫）'}</span>
                        </div>
                    ))}
                    <div className="pt-0.5 text-[10px] font-bold text-violet-500">點開來改</div>
                </button>
            ) : (
                <div className="space-y-2">
                    {rels.map(rel => (
                        <div key={rel.id} className="bg-white rounded-2xl border border-slate-100 shadow-sm p-3 space-y-2" data-char-relation>
                            <div className="flex items-center gap-2">
                                <select
                                    value={cardOf(rel.targetId) !== null ? personaTargetId(cardOf(rel.targetId)!) : rel.targetId}
                                    onChange={e => set(rels.map(r => r.id === rel.id ? { ...r, targetId: e.target.value } : r))}
                                    aria-label="關係對象"
                                    className="flex-1 bg-slate-50 border border-slate-200/60 rounded-lg px-2.5 py-1.5 text-xs font-bold"
                                >
                                    {knownKeys.map(key => (
                                        <option key={key} value={personaTargetId(key)}>你（{personaNameForKey(userProfileBase, key)}）{knownKeys.length > 1 && key === primaryKey ? '・主線' : ''}</option>
                                    ))}
                                    {cardOf(rel.targetId) !== null && !knownKeys.includes(cardOf(rel.targetId)!) && <option value={personaTargetId(cardOf(rel.targetId)!)}>（它已經不認識的身份卡）</option>}
                                    {targets.map(c => <option key={c.id} value={c.id}>{c.name}{c.castRole === 'supporting' ? '（配角）' : ''}</option>)}
                                    {cardOf(rel.targetId) === null && !targets.some(c => c.id === rel.targetId) && <option value={rel.targetId}>（已刪除的角色）</option>}
                                </select>
                                <button
                                    type="button"
                                    onClick={() => set(rels.filter(r => r.id !== rel.id))}
                                    aria-label="刪掉這段關係"
                                    className="shrink-0 px-2 text-slate-300 hover:text-red-400"
                                >
                                    ×
                                </button>
                            </div>
                            <div className="px-0.5 text-[10.5px] text-slate-400">
                                {targetName(rel.targetId)}是 {char.name} 的…
                            </div>
                            <textarea
                                value={rel.description}
                                onChange={e => set(rels.map(r => r.id === rel.id ? { ...r, description: e.target.value } : r))}
                                placeholder="這段關係的描述，如「妹妹，從小玩到大，愛耍賴」"
                                rows={2}
                                className="w-full bg-slate-50 border border-slate-200/60 rounded-lg px-2.5 py-2 text-xs resize-none"
                            />
                        </div>
                    ))}
                </div>
            )}
            {open && rels.length > 3 && (
                <button type="button" onClick={() => setOpen(false)} className="mt-2 w-full rounded-xl bg-slate-50 py-1.5 text-[11px] font-bold text-slate-400">收起關係</button>
            )}
            {(open || rels.length === 0) && <p className="text-[10px] text-slate-400 mt-1.5 leading-relaxed">
                站在 {char.name} 的角度寫對方是誰。例如 {char.name} 是哥哥、對象選你，就寫「妹妹」：{char.name} 的提示詞會看到「{primaryName} 是你的：妹妹」；對象是角色的話，對方那邊會看到「在「{char.name}」眼裡，你是TA的：妹妹」。
                對象可以選 {char.name} 認識的每一張身份卡（在聊天設定的「認識的你」加），每條線都看得到全部，正在聊的那張會標出來。這裡寫的是不會變的身份（妹妹、表哥、青梅竹馬）；你們現在算什麼關係、會不會變，在各條線的聊天設定「關係」裡。
            </p>}
        </div>
    );
};
