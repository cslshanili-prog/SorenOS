
import React, { useEffect, useState } from 'react';
import ExpandableTextarea from '../common/ExpandableTextarea';
import { CharacterProfile, CharacterBuff } from '../../types';
import { isScheduleFeatureOn } from '../../utils/scheduleGenerator';
import { useOS } from '../../context/OSContext';
import { buffAge, buffRemaining, buffStrength, buffStrengthDots, chatEmotionTime, editBuff, liveBuffs, type BuffEdit, type EmotionTime } from '../../utils/emotionDecay';
import { emotionFromAfterEdit, emotionWrittenLabel } from '../../utils/emotionLine';

interface EmotionStatusPanelProps {
    char: CharacterProfile;
    onClearBuffs: () => void;
    /** 見面裡用：不看日程開關，有情緒就顯示 */
    alwaysShow?: boolean;
    /** 改動寫去哪：見面「線下情緒獨立」時寫進故事；沒給就寫角色 */
    onUpdate?: (patch: Partial<Pick<CharacterProfile, 'activeBuffs' | 'buffInjection' | 'buffInjectionAt'>>) => void;
    /** 照哪把尺褪（utils/emotionDecay.ts）：見面傳那場的時鐘；沒給照私聊這條線的時鐘 */
    timeAt?: (realNow: number) => EmotionTime;
}

const HOUR = 3_600_000;
const agoText = (ms: number) => ms < HOUR ? '剛剛' : ms < 48 * HOUR ? `${Math.round(ms / HOUR)} 小時前` : `${Math.round(ms / (24 * HOUR))} 天前`;

/**
 * 「當前情緒狀態」：私聊設定和見面共用。情緒會褪色（utils/emotionDecay.ts），強度條是此刻還剩多少；
 * 每條可改（名稱、強度、說明）、可刪，當下情緒總結可改，可整個重置。
 */

const LEVELS: Array<{ value: 1 | 2 | 3; text: string }> = [
    { value: 1, text: '淺' },
    { value: 2, text: '中' },
    { value: 3, text: '深' },
];

/** 一條情緒的編輯表單：名稱、表情、強度、說明 */
const BuffEditor: React.FC<{ buff: CharacterBuff; currentLevel: 1 | 2 | 3; onSave: (patch: BuffEdit) => void; onCancel: () => void }> = ({ buff, currentLevel, onSave, onCancel }) => {
    const [label, setLabel] = useState(buff.label);
    const [emoji, setEmoji] = useState(buff.emoji || '');
    const [intensity, setIntensity] = useState<1 | 2 | 3>(currentLevel);
    const [description, setDescription] = useState(buff.description || '');
    const inputCls = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600 focus:outline-none focus:ring-1 focus:ring-primary/30';
    return (
        <div className="space-y-2" data-emotion-edit>
            <div className="flex gap-2">
                <input value={emoji} onChange={e => setEmoji(e.target.value)} aria-label="表情" placeholder="表情" className={`${inputCls} w-14 text-center`} />
                <input value={label} onChange={e => setLabel(e.target.value)} aria-label="情緒名稱" placeholder="情緒名稱" className={inputCls} />
            </div>
            <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <span className="shrink-0">強度</span>
                {LEVELS.map(l => (
                    <button key={l.value} type="button" onClick={() => setIntensity(l.value)}
                        className={`px-3 py-1 rounded-full border transition-colors ${intensity === l.value ? 'border-primary/40 bg-primary/10 text-primary font-bold' : 'border-slate-200 text-slate-400'}`}>{l.text}</button>
                ))}
            </div>
            <ExpandableTextarea title={`情緒說明：${label || buff.label}`} value={description} onChange={v => setDescription(v)} rows={3}
                className={`${inputCls} leading-relaxed resize-y`} />
            <p className="text-[10px] text-slate-300 leading-relaxed">說明會帶給情緒評估參考。強度換了一檔就從現在重新開始褪；沒換照原本的時間繼續。</p>
            <div className="flex justify-end gap-2">
                <button type="button" onClick={onCancel} className="px-3 py-1 text-[11px] text-slate-400">取消</button>
                <button type="button" onClick={() => onSave({ label, emoji, intensity, description })} disabled={!label.trim()}
                    className="px-3 py-1 rounded-full bg-primary text-white text-[11px] font-bold disabled:opacity-40">保存</button>
            </div>
        </div>
    );
};
const EmotionStatusPanel: React.FC<EmotionStatusPanelProps> = ({ char, onClearBuffs, alwaysShow, onUpdate, timeAt }) => {
    const { updateCharacter, addToast, userProfileBase } = useOS();
    // 認識好幾張身份卡時標出總結是跟誰聊完寫的（utils/emotionLine.ts；只認識一張、不知道的不標）
    const writtenLabel = emotionWrittenLabel(char, userProfileBase);
    const apply = onUpdate ?? ((patch: Partial<CharacterProfile>) => updateCharacter(char.id, patch));
    // 每分鐘重算一次強度條
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);
    const stored: CharacterBuff[] = char.activeBuffs || [];
    // 褪色照故事時鐘（設了自定義時間、時間跳轉、靜止都算進去）；沒設時間就是現實
    const time = timeAt ? timeAt(now) : chatEmotionTime(char, now);
    const buffs = liveBuffs(stored, time);
    const faded = stored.length - buffs.length;
    const scheduleOn = isScheduleFeatureOn(char);

    const [summaryDraft, setSummaryDraft] = useState(char.buffInjection || '');
    useEffect(() => { setSummaryDraft(char.buffInjection || ''); }, [char.id, char.buffInjection]);
    const saveSummary = (value: string = summaryDraft) => {
        const next = value.trim();
        if (next === (char.buffInjection || '').trim()) return;
        // 手改的照舊記著是跟誰聊完寫的（換上新的簽名）；清空就不記
        apply({ buffInjection: next, buffInjectionAt: Date.now(), buffInjectionFrom: emotionFromAfterEdit(char, next) });
        addToast(next ? '當下情緒總結已修改' : '當下情緒總結已清空', 'success');
    };
    const removeBuff = (id: string) => {
        const next = stored.filter(buff => buff.id !== id);
        apply(next.length ? { activeBuffs: next } : { activeBuffs: [], buffInjection: '' });
    };
    const [editingId, setEditingId] = useState<string | null>(null);
    useEffect(() => { setEditingId(null); }, [char.id]);
    const saveBuff = (id: string, patch: BuffEdit) => {
        apply({ activeBuffs: editBuff(stored, id, patch, Date.now()) });
        setEditingId(null);
        addToast('情緒已修改', 'success');
    };

    if (buffs.length === 0 && !scheduleOn && !alwaysShow && !char.buffInjection) return null;

    return (
        <div data-emotion-panel>
            <div className="flex items-center justify-between mb-2">
                <label className="text-[10px] font-bold text-slate-400 uppercase tracking-widest pl-1">當前情緒狀態</label>
                {(stored.length > 0 || char.buffInjection) && (
                    <button onClick={() => { if (window.confirm('重置情緒狀態？所有情緒和當下情緒總結都會清掉。')) onClearBuffs(); }} className="text-xs text-slate-400 hover:text-red-400 transition-colors">重置情緒狀態</button>
                )}
            </div>
            {buffs.length > 0 ? (
                <ul className="space-y-2">
                    {buffs.map(buff => {
                        const color = buff.color || '#db2777';
                        const age = buffAge(buff, time);
                        return (
                            <li key={buff.id} className="rounded-xl border border-slate-100 bg-white px-3 py-2">
                                {editingId === buff.id ? (
                                    <BuffEditor buff={buff}
                                        currentLevel={(() => { const s = buffStrength(buff, time); return s >= 2.5 ? 3 : s >= 1.5 ? 2 : 1; })()}
                                        onSave={patch => saveBuff(buff.id, patch)} onCancel={() => setEditingId(null)} />
                                ) : (<>
                                <div className="flex items-center gap-2 text-xs">
                                    {buff.emoji && <span>{buff.emoji}</span>}
                                    <span className="font-bold truncate" style={{ color }}>{buff.label}</span>
                                    <span className="text-[10px] tracking-tighter opacity-70" style={{ color }}>{buffStrengthDots(buff, time)}</span>
                                    {age !== null && <span className="text-[10px] text-slate-300 ml-auto shrink-0">{agoText(age)}</span>}
                                    <button onClick={() => setEditingId(buff.id)} aria-label={`修改 ${buff.label}`} className={`${age !== null ? '' : 'ml-auto'} shrink-0 px-1 text-[11px] text-slate-300 hover:text-primary`}>改</button>
                                    <button onClick={() => removeBuff(buff.id)} aria-label={`刪除 ${buff.label}`} className="shrink-0 px-1 text-slate-300 hover:text-red-400">×</button>
                                </div>
                                <div className="mt-1.5 h-1 rounded-full bg-slate-100 overflow-hidden" title="此刻還剩多少">
                                    <div className="h-full rounded-full" style={{ width: `${Math.round(buffRemaining(buff, time) * 100)}%`, backgroundColor: color }} />
                                </div>
                                {buff.description && <p className="mt-1 text-[11px] text-slate-400 leading-relaxed">{buff.description}</p>}
                                </>)}
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <div className="text-xs text-slate-400 text-center py-2">
                    {stored.length ? '情緒都淡掉了，現在很平靜' : '暫無情緒狀態 — 發幾條消息後會自動生成'}
                </div>
            )}
            {faded > 0 && buffs.length > 0 && <p className="text-[10px] text-slate-300 mt-1.5">另有 {faded} 條已經淡掉，下次情緒評估時清掉。</p>}
            <p className="text-[10px] text-slate-300 mt-1.5 leading-relaxed">
                情緒會隨時間褪色：淺的幾小時、中等的一天、深的三四天。最多記 12 條，提示詞只帶最強的 6 條。按「改」可以改名稱、強度和說明。
                {time.story && (time.frozen ? '現在照故事裡的時間算，故事時間停著，情緒先不褪。' : '現在照故事裡的時間算（自定義時間、時間跳轉都算進去）。')}
            </p>

            {(char.buffInjection || stored.length > 0) && (
                <div className="mt-3">
                    <div className="flex items-baseline gap-2 pl-1">
                        <label className="text-[10px] font-bold text-slate-400">當下情緒總結</label>
                        {writtenLabel && <span className="text-[10px] text-slate-300 truncate">{writtenLabel}</span>}
                    </div>
                    <ExpandableTextarea title="當下情緒總結" onCommit={v => saveSummary(v)} value={summaryDraft} onChange={v => setSummaryDraft(v)} onBlur={() => saveSummary()} rows={4}
                        className="mt-1 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600 leading-relaxed focus:outline-none focus:ring-1 focus:ring-primary/30 resize-y" />
                    <p className="text-[10px] text-slate-300 mt-0.5">情緒評估寫的，會帶進提示詞；可以直接改，點別處就保存。下一次評估有變化時會重寫。</p>
                </div>
            )}
        </div>
    );
};

export default React.memo(EmotionStatusPanel);
