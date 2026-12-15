/**
 * 神經鏈接角色頁的「關係」分頁（plans/affinity.md 6.3）：不用開聊天就能設好感度。
 * - 角色層：記錄好感（開關）、難度預設、依戀類型（plans/affinity-retreat.md，進階可調波動與回撤）、
 *   權重（通用／專屬）；「照人設幫我配」同一次請求配權重和建議依戀類型，存之前不寫入。
 *   這些是角色卡的 `affinity` 欄位，跟著表單存（onChange 交給角色頁的 setFormData）。
 * - 每條線一列（他認識的每張身份卡）：階段與實際好感、這條線的難度、起始關係（照人設估／指定階段＋理由）、
 *   打開全螢幕紀錄頁。這些存在好感度的紀錄上（utils/affinity/store.ts），馬上生效。
 */
import React, { useMemo, useState } from 'react';
import { CaretRight, MagicWand } from '@phosphor-icons/react';
import type { AffinityDifficulty, AffinityRecord, AffinityWeights, CharacterAffinitySettings, CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import { lineFor, lineView } from '../../utils/chatLine';
import { personaNameForKey, resolveUserProfileForChar } from '../../utils/userPersona';
import { resolveCharacterMeterApi } from '../../utils/characterApi';
import { charOneLiner } from '../../utils/charIdentity';
import { safeFetchJson } from '../../utils/safeApi';
import { extractAssistantText } from '../../utils/emotionApply';
import { parseJsonObject } from '../../utils/bond/outputPromptCore';
import { DIFFICULTIES, DIFFICULTY_HINT, DIFFICULTY_LABEL, DIM_KEYS, DIM_LABEL, GENERAL_WEIGHTS, STAGE_NAMES, validWeights } from '../../utils/affinity/engine';
import { buildWeightSuggestPrompt, parseAttachmentSuggest, parseWeightSuggest } from '../../utils/affinity/prompt';
import { AttachmentSection, type AttachmentDraft } from './AttachmentSection';
import { affinityIdForPair, affinityIdForPersona, affinityRecordsOfChar, pairTarget } from '../../utils/affinity/registry';
import { applyDefaultDifficulty, applyWeightsToRecords, rebaseAffinityStart, requestAffinityBuild, saveAffinitySetup } from '../../utils/affinity/store';
import { signed, stageLabel } from '../../utils/affinity/view';
import { AffinityRecordsPage } from './AffinityRecordsPage';
import { useAffinityRecordById, useAffinityTick } from './useAffinity';
import { trackEvent } from '../../utils/analytics';

const Toggle: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string }> = ({ on, onChange, label }) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${on ? 'bg-rose-500' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[22px]' : 'left-0.5'}`} />
    </button>
);

const LineRow: React.FC<{
    char: CharacterProfile;
    personaKey: string;
    personaName: string;
    onOpen: () => void;
}> = ({ char, personaKey, personaName, onOpen }) => {
    const view = useMemo(() => lineView(char, lineFor(char, personaKey)), [char, personaKey]);
    const record: AffinityRecord | undefined = useAffinityRecordById(affinityIdForPersona(char.id, personaKey));
    const state = record?.start ? record.state : undefined;
    const setup = record?.setup || {};
    const [open, setOpen] = useState(false);
    const [startStage, setStartStage] = useState<number>(setup.start?.stage || 0);
    const [startWhy, setStartWhy] = useState(setup.start?.reason || '');
    const [saving, setSaving] = useState(false);
    const [note, setNote] = useState('');

    const save = async (next: AffinityRecord['setup']) => {
        setSaving(true);
        try { await saveAffinitySetup(view, next); } finally { setSaving(false); }
    };
    const saveStart = async () => {
        const start = startStage > 0 ? { stage: startStage, reason: startWhy.trim() || `${stageLabel(startStage)}（你指定的）` } : undefined;
        setNote('');
        if (state && start) {
            // 已經建檔：當場換起點，之後的事件照新起點重算
            if (start.stage !== record?.start?.snapshot.stage
                && !window.confirm(`把起點改成「${stageLabel(start.stage)}」？\n之後記下的事會照新的起點重算，好感也會照這一階的上限重算。`)) return;
            setSaving(true);
            try {
                const next = await rebaseAffinityStart(view, start);
                if (next?.state) setNote(`改好了：現在是${stageLabel(next.state.stage)}，好感 ${signed(next.state.actual)}`);
            } finally { setSaving(false); }
        } else {
            await save({ ...setup, start });
            if (state) setNote('存好了。要照人設重新估，到紀錄頁的「調整」按「重估」。');
        }
        trackEvent('设定好感度起始关系', { 方式: start ? '指定' : '照人设估' });
    };

    return (
        <div className="rounded-2xl border border-slate-100 bg-white px-3.5 py-3" data-affinity-line={personaKey}>
            <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-bold text-slate-700">對「{personaName}」</div>
                    <div className="text-[11px] text-slate-400">
                        {state ? <>{stageLabel(state.stage)} · 好感 <span className="font-bold tabular-nums text-rose-500">{signed(state.actual)}</span>{state.retreat && <span className="text-violet-500"> · 正在退半步</span>}</>
                            : record?.building ? '正在估算…' : '還沒開始'}
                    </div>
                </div>
                {state
                    ? <button type="button" onClick={onOpen} className="flex items-center gap-0.5 text-[12px] font-bold text-slate-500 active:opacity-60">紀錄<CaretRight size={12} weight="bold" /></button>
                    : !record?.building && <button type="button" onClick={() => { requestAffinityBuild(view); trackEvent('好感度开始记', { 来源: '角色页' }); }}
                        className="rounded-full bg-rose-50 px-3 py-1 text-[11.5px] font-bold text-rose-500">開始記</button>}
                <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="rounded-full px-2 py-1 text-[11.5px] font-bold text-slate-400 active:bg-slate-100">{open ? '收起' : '設定'}</button>
            </div>
            {record?.buildError && !state && <p className="mt-1 text-[11px] text-rose-500">上次沒估出來：{record.buildError}</p>}
            {open && (
                <div className="mt-3 space-y-3 border-t border-slate-100 pt-3">
                    <div>
                        <div className="text-[11.5px] font-bold text-slate-600">這條線的難度</div>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            <button type="button" disabled={saving} onClick={() => save({ ...setup, difficulty: undefined })}
                                className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${!setup.difficulty ? 'border-rose-300 bg-rose-50 text-rose-500' : 'border-slate-200 text-slate-500'}`}>跟角色預設</button>
                            {DIFFICULTIES.map(d => (
                                <button key={d} type="button" disabled={saving} onClick={() => save({ ...setup, difficulty: d })}
                                    className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${setup.difficulty === d ? 'border-rose-300 bg-rose-50 text-rose-500' : 'border-slate-200 text-slate-500'}`}>{DIFFICULTY_LABEL[d]}</button>
                            ))}
                        </div>
                    </div>
                    <div>
                        <div className="text-[11.5px] font-bold text-slate-600">起始關係</div>
                        <p className="text-[10.5px] leading-relaxed text-slate-400">{state ? '已經建過檔了：選一個階段存下去，會當場換掉起點、之後的事照新起點重算；選「照人設和過往估」要到紀錄頁按「重估」。' : '建檔時照這個。'}</p>
                        <select value={startStage} onChange={e => setStartStage(Number(e.target.value))}
                            className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px]">
                            <option value={0}>照人設和過往估</option>
                            {STAGE_NAMES.slice(1).map((_, i) => <option key={i + 1} value={i + 1}>{stageLabel(i + 1)}</option>)}
                        </select>
                        {startStage > 0 && (
                            <input value={startWhy} onChange={e => setStartWhy(e.target.value)} placeholder="一句理由（例如：青梅竹馬、從小一起長大）"
                                className="mt-1.5 w-full rounded-xl border border-slate-200 px-2.5 py-1.5 text-[12.5px]" />
                        )}
                        <button type="button" onClick={saveStart} disabled={saving}
                            className="mt-1.5 w-full rounded-xl bg-slate-700 py-1.5 text-[12px] font-bold text-white disabled:opacity-40">{state && startStage > 0 ? '換成這個起點' : '存起始關係'}</button>
                        {note && <p className="mt-1.5 text-[11px] font-bold text-emerald-600">{note}</p>}
                    </div>
                </div>
            )}
        </div>
    );
};

/** 對另一個角色（plans/affinity.md 13.3）：階段、實際好感；沒建檔可以先開始記 */
const PairRow: React.FC<{ char: CharacterProfile; other: CharacterProfile; onOpen: () => void }> = ({ char, other, onOpen }) => {
    const record = useAffinityRecordById(affinityIdForPair(char.id, other.id));
    const state = record?.start ? record.state : undefined;
    return (
        <div className="rounded-2xl border border-slate-100 bg-white px-3.5 py-3" data-affinity-pair={other.id}>
            <div className="flex items-center gap-2">
                <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-bold text-slate-700">對「{other.name}」</div>
                    <div className="text-[11px] text-slate-400">
                        {state ? <>{stageLabel(state.stage)} · 好感 <span className="font-bold tabular-nums text-rose-500">{signed(state.actual)}</span></>
                            : record?.building ? '正在估算…' : '還沒開始'}
                    </div>
                </div>
                {state
                    ? <button type="button" onClick={onOpen} className="flex items-center gap-0.5 text-[12px] font-bold text-slate-500 active:opacity-60">紀錄<CaretRight size={12} weight="bold" /></button>
                    : !record?.building && <button type="button" onClick={() => { requestAffinityBuild(char, pairTarget(char.id, other.id)); trackEvent('好感度开始记', { 来源: '角色页' }); }}
                        className="rounded-full bg-rose-50 px-3 py-1 text-[11.5px] font-bold text-rose-500">開始記</button>}
            </div>
            {record?.buildError && !state && <p className="mt-1 text-[11px] text-rose-500">上次沒估出來：{record.buildError}</p>}
        </div>
    );
};

export const CharacterRelationTab: React.FC<{
    char: CharacterProfile;
    onChange: (patch: { affinity: CharacterAffinitySettings }) => void;
}> = ({ char, onChange }) => {
    const { userProfileBase, apiConfig, addToast, characters } = useOS();
    const tick = useAffinityTick();
    const [openPair, setOpenPair] = useState<string | null>(null);
    // 對其他角色：已經有紀錄的，加上手機裡連著真角色的聯絡人（小號、自己不列）
    const pairOthers = useMemo(() => {
        const ids = new Set<string>(affinityRecordsOfChar(char.id).filter(r => r.toKind === 'char').map(r => r.toId));
        for (const c of char.phoneState?.contacts || []) if (c.linkedCharId) ids.add(c.linkedCharId);
        ids.delete(char.id);
        return characters.filter(c => ids.has(c.id) && !c.altOf);
    }, [char.id, char.phoneState?.contacts, characters, tick]);
    const settings = char.affinity || {};
    const on = settings.enabled !== false;
    const custom = validWeights(settings.weights);
    const weights: AffinityWeights = custom ? settings.weights! : GENERAL_WEIGHTS;
    const [draft, setDraft] = useState<{ weights: AffinityWeights; why: string } | null>(null);
    const [attachDraft, setAttachDraft] = useState<AttachmentDraft | null>(null);
    const [editing, setEditing] = useState<Record<string, string> | null>(null);
    const [suggesting, setSuggesting] = useState(false);
    const [openLine, setOpenLine] = useState<string | null>(null);

    const set = (patch: Partial<CharacterAffinitySettings>) => onChange({ affinity: { ...settings, ...patch } });
    const keys = (char.knownPersonaKeys?.length ? char.knownPersonaKeys : char.primaryPersonaKey ? [char.primaryPersonaKey] : []);

    const setDifficulty = (d: AffinityDifficulty) => {
        set({ difficulty: d });
        void applyDefaultDifficulty({ ...char, affinity: { ...settings, difficulty: d } }, d);
        trackEvent('设定好感度难度', { 难度: d });
    };
    const saveWeights = (w: AffinityWeights | undefined, why?: string) => {
        set({ weights: w, weightsWhy: w ? why : undefined });
        void applyWeightsToRecords(char.id, w || GENERAL_WEIGHTS);
        setDraft(null);
        setEditing(null);
    };
    const suggest = async () => {
        if (suggesting) return;
        setSuggesting(true);
        try {
            const api = resolveCharacterMeterApi(char, apiConfig);
            if (!api.baseUrl) throw new Error('還沒設定 API');
            const persona = `你是${char.name}。${charOneLiner(char) ? `\n${charOneLiner(char)}` : ''}\n${(char.systemPrompt || '').slice(0, 8000)}`;
            const data = await safeFetchJson(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey || 'sk-none'}` },
                body: JSON.stringify({ model: api.model, messages: [{ role: 'user', content: buildWeightSuggestPrompt({ charName: char.name, persona }) }], temperature: 0.4, max_tokens: 1200, stream: false }),
            }, 1, 90_000, { appName: '神經鏈接', charId: char.id, charName: char.name, purpose: '好感度權重建議' });
            const obj = parseJsonObject(extractAssistantText(data?.choices?.[0]?.message) || '');
            const out = parseWeightSuggest(obj);
            // 同一次請求順便建議依戀類型（plans/affinity-retreat.md 第 10 節）
            const att = parseAttachmentSuggest(obj);
            if (!out && !att) throw new Error('這次沒配出來，再試一次');
            if (out) setDraft(out);
            if (att) setAttachDraft(att);
            trackEvent('好感度权重建议');
        } catch (e: any) {
            addToast(String(e?.message || e).slice(0, 80), 'error');
        } finally {
            setSuggesting(false);
        }
    };
    const editSum = editing ? DIM_KEYS.reduce((a, k) => a + (Number(editing[k]) || 0), 0) : 0;
    const openChar = openLine ? lineView(char, lineFor(char, openLine)) : null;

    return (
        <div className="space-y-4 animate-fade-in" data-character-relation>
            <section className="rounded-3xl border border-slate-100 bg-white px-4 py-4 shadow-sm">
                <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1">
                        <h3 className="text-[14px] font-bold text-slate-800">記錄好感</h3>
                        <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">
                            記{char.name}對每一張身份卡的看法：六個面向、共同經歷到哪一階、關係分寸。分數要有經歷撐著才會往上，慢熱的角色不會突然愛得死去活來。
                            TA 只知道階段和分寸，不知道數字。
                        </p>
                    </div>
                    <Toggle on={on} label="記錄好感" onChange={v => { set({ enabled: v }); trackEvent('切换好感度系统', { 状态: v ? '开' : '关' }); }} />
                </div>
            </section>

            {on && <>
                <section className="rounded-3xl border border-slate-100 bg-white px-4 py-4 shadow-sm">
                    <h3 className="text-[14px] font-bold text-slate-800">難度預設</h3>
                    <p className="mt-0.5 text-[11.5px] text-slate-500">新的線照這個；某條線想不一樣，在下面那條線另外設。更困難、地獄難另有總閘：一輪、一天最多漲多少（修好一件事不算在內）。</p>
                    <div className="mt-2 grid grid-cols-2 gap-1.5">
                        {DIFFICULTIES.map(d => (
                            <button key={d} type="button" onClick={() => setDifficulty(d)}
                                className={`rounded-xl border px-2.5 py-2 text-left ${(settings.difficulty || 'normal') === d ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
                                <span className="block text-[12.5px] font-bold text-slate-700">{DIFFICULTY_LABEL[d]}</span>
                                <span className="block text-[10.5px] leading-snug text-slate-400">{DIFFICULTY_HINT[d]}</span>
                            </button>
                        ))}
                    </div>
                </section>

                <AttachmentSection charName={char.name} settings={settings} set={set} suggesting={suggesting} onSuggest={suggest}
                    draft={attachDraft} onDraftDone={() => setAttachDraft(null)} />

                <section className="rounded-3xl border border-slate-100 bg-white px-4 py-4 shadow-sm">
                    <div className="flex items-center gap-2">
                        <h3 className="min-w-0 flex-1 text-[14px] font-bold text-slate-800">看人最在意什麼（權重）</h3>
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10.5px] font-bold text-slate-500">{custom ? '專屬' : '通用'}</span>
                    </div>
                    <p className="mt-0.5 text-[11.5px] text-slate-500">六項加總 100。換權重不會讓好感跳，只影響之後的事怎麼算。</p>
                    {!editing && !draft && (
                        <div className="mt-2 grid grid-cols-3 gap-1.5">
                            {DIM_KEYS.map(k => (
                                <div key={k} className="rounded-xl bg-slate-50 px-2 py-1.5 text-center">
                                    <div className="text-[10.5px] text-slate-500">{DIM_LABEL[k]}</div>
                                    <div className="text-[14px] font-bold tabular-nums text-slate-700">{weights[k]}</div>
                                </div>
                            ))}
                        </div>
                    )}
                    {custom && settings.weightsWhy && !editing && !draft && <p className="mt-2 text-[11.5px] leading-relaxed text-slate-500">「{settings.weightsWhy}」</p>}
                    {draft && (
                        <div className="mt-2 rounded-2xl border border-rose-100 bg-rose-50/60 p-2.5">
                            <div className="text-[11px] font-bold text-rose-500">照人設配的（還沒存）</div>
                            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
                                {DIM_KEYS.map(k => (
                                    <div key={k} className="rounded-xl bg-white px-2 py-1.5 text-center">
                                        <div className="text-[10.5px] text-slate-500">{DIM_LABEL[k]}</div>
                                        <div className="text-[14px] font-bold tabular-nums text-slate-700">{draft.weights[k]}<span className="ml-0.5 text-[10px] text-slate-400">{draft.weights[k] !== weights[k] ? `(${signed(draft.weights[k] - weights[k], 0)})` : ''}</span></div>
                                    </div>
                                ))}
                            </div>
                            {draft.why && <p className="mt-1.5 text-[11.5px] leading-relaxed text-slate-600">{draft.why}</p>}
                            <div className="mt-2 flex gap-1.5">
                                <button type="button" onClick={() => { saveWeights(draft.weights, draft.why); trackEvent('设定好感度权重', { 方式: '照人设' }); }} className="flex-1 rounded-xl bg-rose-500 py-1.5 text-[12px] font-bold text-white">用這組</button>
                                <button type="button" onClick={() => setDraft(null)} className="rounded-xl border border-slate-200 px-3 py-1.5 text-[12px] font-bold text-slate-500">不要</button>
                            </div>
                        </div>
                    )}
                    {editing && (
                        <div className="mt-2 space-y-1.5">
                            {DIM_KEYS.map(k => (
                                <label key={k} className="flex items-center gap-2">
                                    <span className="w-16 text-[12px] font-bold text-slate-600">{DIM_LABEL[k]}</span>
                                    <input inputMode="numeric" value={editing[k]} onChange={e => setEditing(ed => ({ ...ed!, [k]: e.target.value.replace(/\D/g, '') }))}
                                        className="w-20 rounded-lg border border-slate-200 px-2 py-1 text-right text-[12.5px] tabular-nums" />
                                </label>
                            ))}
                            <p className={`text-[11.5px] font-bold ${editSum === 100 ? 'text-emerald-600' : 'text-rose-500'}`}>加總 {editSum}{editSum === 100 ? '' : '，要剛好 100'}</p>
                            <div className="flex gap-1.5">
                                <button type="button" disabled={editSum !== 100} onClick={() => { saveWeights(Object.fromEntries(DIM_KEYS.map(k => [k, Number(editing[k]) || 0])) as AffinityWeights); trackEvent('设定好感度权重', { 方式: '手动' }); }}
                                    className="flex-1 rounded-xl bg-rose-500 py-1.5 text-[12px] font-bold text-white disabled:opacity-40">存</button>
                                <button type="button" onClick={() => setEditing(null)} className="rounded-xl border border-slate-200 px-3 py-1.5 text-[12px] font-bold text-slate-500">取消</button>
                            </div>
                        </div>
                    )}
                    {!editing && !draft && (
                        <div className="mt-2.5 flex flex-wrap gap-1.5">
                            <button type="button" onClick={suggest} disabled={suggesting}
                                className="flex items-center gap-1 rounded-full bg-rose-500 px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-50">
                                <MagicWand size={13} weight="bold" />{suggesting ? '正在讀人設…' : '照人設幫我配'}
                            </button>
                            <button type="button" onClick={() => setEditing(Object.fromEntries(DIM_KEYS.map(k => [k, String(weights[k])])))}
                                className="rounded-full border border-slate-200 px-3 py-1.5 text-[12px] font-bold text-slate-500">自己填</button>
                            {custom && <button type="button" onClick={() => { saveWeights(undefined); trackEvent('设定好感度权重', { 方式: '通用' }); }}
                                className="rounded-full border border-slate-200 px-3 py-1.5 text-[12px] font-bold text-slate-500">換回通用</button>}
                        </div>
                    )}
                </section>

                <section className="space-y-2">
                    <h3 className="px-1 text-[13px] font-bold text-slate-700">每一條線</h3>
                    {keys.length === 0 && <p className="px-1 text-[12px] text-slate-400">{char.name}還不認識任何一張身份卡。</p>}
                    {keys.map(k => (
                        <LineRow key={k} char={char} personaKey={k} personaName={personaNameForKey(userProfileBase, k)} onOpen={() => { setOpenLine(k); trackEvent('打开好感度纪录页', { 来源: '角色页' }); }} />
                    ))}
                </section>

                {pairOthers.length > 0 && (
                    <section className="space-y-2">
                        <h3 className="px-1 text-[13px] font-bold text-slate-700">對其他角色</h3>
                        <p className="px-1 text-[11px] leading-relaxed text-slate-400">{char.name}和別的角色私下聊天、寫進他們的故事、在家園裡相處，也照同一套記。</p>
                        {pairOthers.map(o => (
                            <PairRow key={o.id} char={char} other={o} onOpen={() => { setOpenPair(o.id); trackEvent('打开好感度纪录页', { 来源: '角色页' }); }} />
                        ))}
                    </section>
                )}
            </>}

            {openPair && (() => {
                const other = characters.find(c => c.id === openPair);
                return other ? <AffinityRecordsPage char={char} toChar={other} otherName={other.name} onClose={() => setOpenPair(null)} from="relation" /> : null;
            })()}

            {openChar && (
                <AffinityRecordsPage char={openChar} otherName={resolveUserProfileForChar(userProfileBase, openChar).name || '你'} onClose={() => setOpenLine(null)} from="relation" />
            )}
        </div>
    );
};

export default CharacterRelationTab;
