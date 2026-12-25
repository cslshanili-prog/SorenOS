/**
 * 私聊長按「記到記事牆」（plans/memory-memos.md 第 2 批）：全螢幕頁。
 * 一打開就請模型把那則寫成一句（記憶副 API，沒設用角色的對話模型；一次請求、最多 3 條候選），
 * 你挑一條、改過再存；也可以不等模型自己寫。存的是那則的時間與來源、那條線，存走 addManualMemo。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { APIConfig, CharacterProfile, Message, UserProfile } from '../../types';
import { trackEvent } from '../../utils/analytics';
import { charAliases } from '../../utils/charIdentity';
import { cleanMemoText, MEMO_KIND_LABEL, MEMO_KINDS, MEMO_MAX_CHARS, type MemoKind, type MemoSubject, type ParsedMemo } from '../../utils/memoryPalace/memos';
import { addManualMemo, MemoDB, memoWallEnabled } from '../../utils/memoryPalace/memoStore';
import { guessMemoSubject, memoAboutIds, memoDayLabel, memoTextUsable } from '../../utils/memoryPalace/memoWall';
import { getLocalDateKey } from '../../utils/localDate';
import { draftMemoFromMessage, memoLineUser, memoPeopleOf, messageStoryDateKey } from '../memoryPalace/memoWallRun';

const ACCENT = '#7c3aed';
const chip = (active: boolean, color = ACCENT): React.CSSProperties => ({
    padding: '5px 11px', borderRadius: 999, fontSize: 12, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
    border: `1px solid ${active ? color : '#e5e7eb'}`, background: active ? `${color}14` : '#fff', color: active ? color : '#64748b',
});
const primaryBtn: React.CSSProperties = { flex: 1, padding: '11px 0', borderRadius: 12, border: 'none', fontWeight: 700, fontSize: 14, color: '#fff', background: ACCENT, cursor: 'pointer' };
const ghostBtn: React.CSSProperties = { flex: 1, padding: '11px 0', borderRadius: 12, border: '1px solid #ddd6fe', fontWeight: 600, fontSize: 13, color: ACCENT, background: '#faf8ff', cursor: 'pointer' };

interface Props {
    char: CharacterProfile;
    message: Message;
    /** 聊天畫面上這條線的訊息（拿前面幾則幫模型看懂） */
    around: Message[];
    characters: CharacterProfile[];
    userProfileBase: UserProfile;
    lightLLM?: { baseUrl?: string; apiKey?: string; model?: string } | null;
    apiConfig: APIConfig;
    onClose: () => void;
    /** 存好後「去記事牆看」 */
    onOpenWall: (memoId: string) => void;
    toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type Phase = 'drafting' | 'ready' | 'saved';

export const MemoFromMessagePage: React.FC<Props> = ({ char, message, around, characters, userProfileBase, lightLLM, apiConfig, onClose, onOpenWall, toast }) => {
    const [phase, setPhase] = useState<Phase>('drafting');
    const [error, setError] = useState('');
    const [drafts, setDrafts] = useState<ParsedMemo[]>([]);
    const [picked, setPicked] = useState<number>(-1);
    const [text, setText] = useState('');
    const [kind, setKind] = useState<MemoKind>('taste');
    const [subject, setSubject] = useState<MemoSubject>('user');
    const [subjectTouched, setSubjectTouched] = useState(false);
    const [replaces, setReplaces] = useState<{ id: string; text: string } | null>(null);
    const [storyDateKey, setStoryDateKey] = useState<string | undefined>(undefined);
    const [pinned, setPinned] = useState(false);
    const [saving, setSaving] = useState(false);
    const [savedId, setSavedId] = useState('');
    const abortRef = useRef<AbortController | null>(null);
    const people = useMemo(() => memoPeopleOf(characters), [characters]);
    const lineUser = memoLineUser(userProfileBase, char, message.personaKey);
    const wallOn = memoWallEnabled();
    const quoted = String(message.content || '').trim();

    const applyDraft = (d: ParsedMemo | undefined, index: number) => {
        setPicked(index);
        if (!d) return;
        setText(d.memo.text);
        setKind(d.memo.kind);
        setSubject(d.memo.subject);
        setSubjectTouched(true);
        if (d.replacesId) {
            void MemoDB.getById(d.replacesId).then(m => setReplaces(m && m.status === 'active' ? { id: m.id, text: m.text } : null)).catch(() => setReplaces(null));
        } else setReplaces(null);
    };

    const draft = async () => {
        abortRef.current?.abort();
        const ac = new AbortController();
        abortRef.current = ac;
        setPhase('drafting');
        setError('');
        try {
            const result = await draftMemoFromMessage({
                char, message, around, characters, userProfileBase, lightLLM, apiConfig, signal: ac.signal,
            });
            if (ac.signal.aborted) return;
            setStoryDateKey(result.storyDateKey);
            setDrafts(result.drafts);
            if (result.drafts.length) applyDraft(result.drafts[0], 0);
            else setError('模型沒寫出可以記的一句，可以自己寫。');
            setPhase('ready');
        } catch (e: any) {
            if (ac.signal.aborted) return;
            setError(`沒寫成：${String(e?.message || e).slice(0, 160)}`);
            setPhase('ready');
            trackEvent('记到记事墙', { 结果: '出错' });
        }
    };

    useEffect(() => {
        void draft();
        void messageStoryDateKey(char, message).then(setStoryDateKey).catch(() => {});
        return () => abortRef.current?.abort();
    // 只在打開時請一次
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (subjectTouched || !text) return;
        setSubject(guessMemoSubject(text, { userNames: [lineUser.name, ...lineUser.aliases], charNames: [char.name, ...charAliases(char)] }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [text, subjectTouched]);

    const writeMyself = () => {
        abortRef.current?.abort();
        setPicked(-1);
        setReplaces(null);
        if (!text) setText(cleanMemoText(quoted).slice(0, MEMO_MAX_CHARS));
        setSubjectTouched(false);
        setPhase('ready');
    };

    const effectiveSubject: MemoSubject = kind === 'thought' ? 'self' : subject;
    const tooLong = Array.from(text.trim()).length > MEMO_MAX_CHARS;
    const usable = memoTextUsable(text) && !tooLong;
    const pickedDraft = picked >= 0 ? drafts[picked] : undefined;

    const save = async () => {
        if (!usable || saving) return;
        setSaving(true);
        try {
            const result = await addManualMemo({
                charId: char.id, text, kind, subject: effectiveSubject,
                ...(message.personaKey ? { personaKey: message.personaKey } : {}),
                at: message.timestamp,
                ...(storyDateKey ? { storyDateKey } : {}),
                aboutIds: memoAboutIds(text, people, char.id, pickedDraft?.memo.aboutIds || []),
                ...(pickedDraft?.memo.aboutNames?.length ? { aboutNames: pickedDraft.memo.aboutNames } : {}),
                source: { kind: 'chat', messageId: message.id },
                ...(pinned ? { pinned: true } : {}),
                ...(replaces ? { replacesId: replaces.id } : {}),
            });
            const 写法 = !pickedDraft ? '自己写' : cleanMemoText(text) === pickedDraft.memo.text ? '帮写' : '帮写后改';
            if (!result.memo) {
                toast('這條已經記過了', 'info');
                trackEvent('记到记事墙', { 结果: '已记过', 写法 });
                setSaving(false);
                return;
            }
            trackEvent('记到记事墙', { 结果: '存了', 写法 });
            setSavedId(result.memo.id);
            setPhase('saved');
        } catch (e: any) {
            toast(`沒存成：${e?.message || e}`, 'error');
            setSaving(false);
        }
    };

    const dayText = memoDayLabel(storyDateKey || getLocalDateKey(new Date(message.timestamp)));

    return (
        <div style={{
            position: 'fixed', inset: 0, zIndex: 300, background: '#ffffff', display: 'flex', flexDirection: 'column',
            paddingTop: 'var(--safe-top, env(safe-area-inset-top, 0px))', paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '14px 16px', borderBottom: '1px solid #f1f5f9' }}>
                <button onClick={onClose} style={{ border: 'none', background: 'transparent', color: ACCENT, fontSize: 14, fontWeight: 600, cursor: 'pointer', padding: 4 }}>‹ 返回</button>
                <div style={{ fontSize: 16, fontWeight: 800, color: '#1f1147' }}>記到{char.name}的記事牆</div>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '14px 16px 28px' }}>
                <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 4 }}>{message.role === 'user' ? lineUser.name : char.name} · {dayText}{storyDateKey ? '（故事裡的日子）' : ''}</div>
                <div style={{ fontSize: 13, lineHeight: 1.7, color: '#334155', padding: '10px 12px', borderRadius: 14, background: '#f8fafc', border: '1px solid #e2e8f0', maxHeight: 160, overflowY: 'auto', whiteSpace: 'pre-wrap' }}>
                    {quoted.length > 600 ? `${quoted.slice(0, 600)}…` : quoted}
                </div>
                {!wallOn && (
                    <div style={{ marginTop: 10, fontSize: 12, lineHeight: 1.7, color: '#b45309', padding: '10px 12px', borderRadius: 14, background: '#fffbeb', border: '1px solid #fde68a' }}>
                        記事牆現在關著：存了也先不會在聊天時想起來，要到「記憶宮殿 → 全局設置」打開。
                    </div>
                )}

                {phase === 'saved' ? (
                    <div style={{ marginTop: 18 }}>
                        <div style={{ fontSize: 14, fontWeight: 700, color: '#166534' }}>記下了</div>
                        <div style={{ fontSize: 14, lineHeight: 1.7, color: '#1f2937', marginTop: 6 }}>{cleanMemoText(text)}</div>
                        {replaces && <div style={{ fontSize: 12, color: '#94a3b8', marginTop: 4 }}>以前那條（<span style={{ textDecoration: 'line-through' }}>{replaces.text}</span>）劃掉了。</div>}
                        <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
                            <button onClick={onClose} style={ghostBtn}>回到聊天</button>
                            <button onClick={() => onOpenWall(savedId)} style={primaryBtn}>去記事牆看</button>
                        </div>
                    </div>
                ) : (
                    <>
                        {phase === 'drafting' && (
                            <div style={{ marginTop: 16, fontSize: 13, color: '#64748b', display: 'flex', alignItems: 'center', gap: 10 }}>
                                <span>幫你寫成一句…</span>
                                <button onClick={writeMyself} style={{ border: 'none', background: 'transparent', color: ACCENT, fontWeight: 600, fontSize: 13, cursor: 'pointer' }}>不等了，自己寫</button>
                            </div>
                        )}
                        {error && <div style={{ marginTop: 14, fontSize: 12, color: '#dc2626', lineHeight: 1.6 }}>{error}</div>}
                        {phase === 'ready' && drafts.length > 1 && (
                            <div style={{ marginTop: 14 }}>
                                <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', marginBottom: 6 }}>這則可以記的（挑一條）</div>
                                {drafts.map((d, i) => (
                                    <div key={i} onClick={() => applyDraft(d, i)} style={{
                                        padding: '9px 12px', borderRadius: 12, marginBottom: 6, cursor: 'pointer', fontSize: 13, lineHeight: 1.6,
                                        border: `1px solid ${picked === i ? ACCENT : '#ede9fe'}`, background: picked === i ? '#f5f3ff' : '#fff',
                                    }}>
                                        {d.memo.text}<span style={{ marginLeft: 6, fontSize: 10, color: '#94a3b8' }}>{MEMO_KIND_LABEL[d.memo.kind]}</span>
                                    </div>
                                ))}
                            </div>
                        )}

                        {phase === 'ready' && (
                            <>
                                <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' }}>一句話（看過、改好再存）</div>
                                <textarea value={text} onChange={e => setText(e.target.value)} rows={2}
                                    placeholder={`${MEMO_MAX_CHARS} 字以內，不用寫日期`}
                                    style={{ width: '100%', boxSizing: 'border-box', padding: '10px 12px', borderRadius: 12, border: `1px solid ${tooLong ? '#fca5a5' : '#e5e7eb'}`, fontSize: 14, lineHeight: 1.6, outline: 'none', resize: 'none', fontFamily: 'inherit' }} />
                                <div style={{ textAlign: 'right', fontSize: 11, color: tooLong ? '#dc2626' : '#94a3b8' }}>{Array.from(text.trim()).length}/{MEMO_MAX_CHARS}</div>
                                <div style={{ fontSize: 11, color: '#94a3b8', lineHeight: 1.6 }}>用{char.name}的口吻：{char.name}自己寫「我」、你寫「{lineUser.name}」、別人寫名字。</div>

                                <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' }}>種類</div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                    {MEMO_KINDS.map(k => <button key={k} onClick={() => setKind(k)} style={chip(kind === k)}>{MEMO_KIND_LABEL[k]}</button>)}
                                </div>
                                <div style={{ fontSize: 12, fontWeight: 700, color: '#1f1147', margin: '14px 0 6px' }}>關於誰</div>
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                    {(['user', 'self', 'other'] as MemoSubject[]).map(sv => (
                                        <button key={sv} disabled={kind === 'thought'} onClick={() => { setSubject(sv); setSubjectTouched(true); }}
                                            style={{ ...chip(effectiveSubject === sv), opacity: kind === 'thought' && sv !== 'self' ? 0.4 : 1 }}>
                                            {sv === 'user' ? `你（${lineUser.name}）` : sv === 'self' ? `我（${char.name}）` : '身邊的人'}
                                        </button>
                                    ))}
                                </div>
                                {replaces && (
                                    <div style={{ marginTop: 14, fontSize: 12, lineHeight: 1.7, color: '#475569', padding: '10px 12px', borderRadius: 14, background: '#f8f7ff', border: '1px solid #ede9fe' }}>
                                        這條會換掉以前記的：<span style={{ textDecoration: 'line-through', color: '#94a3b8' }}>{replaces.text}</span>
                                        <button onClick={() => setReplaces(null)} style={{ marginLeft: 8, border: 'none', background: 'transparent', color: ACCENT, fontWeight: 600, fontSize: 12, cursor: 'pointer' }}>不換，兩條都留</button>
                                    </div>
                                )}
                                <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 13, color: '#334155' }}>
                                    <input type="checkbox" checked={pinned} onChange={e => setPinned(e.target.checked)} />
                                    釘起來（每次聊天都帶著）
                                </label>
                                <div style={{ display: 'flex', gap: 8, marginTop: 20 }}>
                                    <button onClick={() => void draft()} style={ghostBtn}>請模型重寫</button>
                                    <button onClick={save} disabled={!usable || saving} style={{ ...primaryBtn, opacity: !usable || saving ? 0.5 : 1 }}>{saving ? '存檔中…' : '存'}</button>
                                </div>
                            </>
                        )}
                    </>
                )}
            </div>
        </div>
    );
};
