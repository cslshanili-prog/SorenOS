/**
 * 角色頁「關係」分頁的「依戀類型」（plans/affinity-retreat.md 第 10 節）：安全／焦慮／恐懼迴避三選一，
 * 底下「進階」可以自己調波動係數、回撤的每一格、會不會想多（第 2 批）。設定存在角色卡的 `affinity`（跟著角色頁表單存），
 * 讀一律走 utils/affinity/attachment.ts 的 resolveAttachment。
 */
import React, { useEffect, useState } from 'react';
import { CaretDown, MagicWand } from '@phosphor-icons/react';
import type { AffinityAttachment, AffinityRetreatSettings, CharacterAffinitySettings } from '../../types';
import { ATTACHMENTS, ATTACHMENT_HINT, ATTACHMENT_LABEL, attachmentActive, cleanThresholds, resolveAttachment } from '../../utils/affinity/attachment';
import { RETREAT_COOLDOWN, RETREAT_MAX_ROUNDS, VOLATILITY_MAX, VOLATILITY_MIN } from '../../utils/affinity/engine';
import { trackEvent } from '../../utils/analytics';

const TYPE_EVENT: Record<AffinityAttachment, '安全' | '焦虑' | '恐惧回避'> = { secure: '安全', anxious: '焦虑', fearful: '恐惧回避' };

export interface AttachmentDraft {
    type: AffinityAttachment;
    why: string;
    fear?: string;
}

const Switch: React.FC<{ on: boolean; onChange: (v: boolean) => void; label: string }> = ({ on, onChange, label }) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
        className={`relative h-5 w-9 shrink-0 rounded-full transition-colors ${on ? 'bg-rose-500' : 'bg-slate-300'}`}>
        <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
);

/** 拿掉沒設的格子；全空回 undefined（存回去等於跟類型走） */
function tidyRetreat(r: AffinityRetreatSettings): AffinityRetreatSettings | undefined {
    const out = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== undefined)) as AffinityRetreatSettings;
    return Object.keys(out).length ? out : undefined;
}

export const AttachmentSection: React.FC<{
    charName: string;
    settings: CharacterAffinitySettings;
    set: (patch: Partial<CharacterAffinitySettings>) => void;
    suggesting: boolean;
    onSuggest: () => void;
    draft: AttachmentDraft | null;
    onDraftDone: () => void;
}> = ({ charName, settings, set, suggesting, onSuggest, draft, onDraftDone }) => {
    const resolved = resolveAttachment(settings);
    const type = resolved.type || 'secure';
    const [advanced, setAdvanced] = useState(() => !!settings.volatility || !!settings.retreat || settings.misread !== undefined);
    const [thresholds, setThresholds] = useState((resolved.retreat?.thresholds || []).join('、'));
    const [why, setWhy] = useState(settings.retreat?.why || '');
    useEffect(() => { setWhy(settings.retreat?.why || ''); }, [settings.retreat?.why]);
    useEffect(() => { setThresholds((resolveAttachment(settings).retreat?.thresholds || []).join('、')); }, [settings.retreat?.thresholds?.join(',')]);

    const volDefault = type === 'anxious' ? 1.5 : 1;
    const retreatDefaultOn = type === 'fearful';
    const misreadDefaultOn = type === 'anxious';

    /** 換類型＝波動、回撤、會想多回到那個類型的預設（「TA 怕什麼」留著）；點回同一種不動進階裡調過的 */
    const choose = (t: AffinityAttachment, how: '手动' | '照人设', fear?: string) => {
        const same = t === type;
        if (same && how === '手动') return;
        const keepWhy = settings.retreat?.why || (t === 'fearful' ? fear : undefined);
        set({
            attachment: t === 'secure' ? undefined : t,
            ...(same
                ? (keepWhy && !settings.retreat?.why ? { retreat: { ...(settings.retreat || {}), why: keepWhy } } : {})
                : { volatility: undefined, retreat: keepWhy ? { why: keepWhy } : undefined, misread: undefined }),
            attachmentWhy: how === '照人设' ? draft?.why || undefined : undefined,
        });
        trackEvent('设定依恋类型', { 类型: TYPE_EVENT[t], 方式: how });
    };
    const setRetreat = (patch: Partial<AffinityRetreatSettings>) => set({ retreat: tidyRetreat({ ...(settings.retreat || {}), ...patch }) });

    const r = resolved.retreat;
    return (
        <section className="rounded-3xl border border-slate-100 bg-white px-4 py-4 shadow-sm" data-affinity-attachment>
            <h3 className="text-[14px] font-bold text-slate-800">依戀類型</h3>
            <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-500">難度管多快，依戀類型管好感的曲線長什麼樣子。不選就是安全型：平穩地往上走。</p>
            <div className="mt-2 space-y-1.5">
                {ATTACHMENTS.map(t => (
                    <button key={t} type="button" onClick={() => choose(t, '手动')} data-attachment={t}
                        className={`block w-full rounded-xl border px-3 py-2 text-left ${type === t ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
                        <span className="block text-[12.5px] font-bold text-slate-700">{ATTACHMENT_LABEL[t]}{t === 'secure' ? '（不開）' : ''}</span>
                        <span className="block text-[10.5px] leading-snug text-slate-400">{ATTACHMENT_HINT[t]}</span>
                    </button>
                ))}
            </div>
            {settings.attachmentWhy && resolved.type && !draft && <p className="mt-2 text-[11.5px] leading-relaxed text-slate-500">「{settings.attachmentWhy}」</p>}

            {draft && (
                <div className="mt-2 rounded-2xl border border-rose-100 bg-rose-50/60 p-2.5" data-attachment-draft>
                    <div className="text-[11px] font-bold text-rose-500">照人設看，{charName}比較像{ATTACHMENT_LABEL[draft.type]}（還沒存）</div>
                    {draft.why && <p className="mt-1 text-[11.5px] leading-relaxed text-slate-600">{draft.why}</p>}
                    {draft.fear && <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">TA 怕的是：{draft.fear}</p>}
                    <div className="mt-2 flex gap-1.5">
                        <button type="button" onClick={() => { choose(draft.type, '照人设', draft.fear); onDraftDone(); }} className="flex-1 rounded-xl bg-rose-500 py-1.5 text-[12px] font-bold text-white">用這個</button>
                        <button type="button" onClick={onDraftDone} className="rounded-xl border border-slate-200 px-3 py-1.5 text-[12px] font-bold text-slate-500">不要</button>
                    </div>
                </div>
            )}

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
                {!draft && (
                    <button type="button" onClick={onSuggest} disabled={suggesting}
                        className="flex items-center gap-1 rounded-full bg-rose-500 px-3 py-1.5 text-[12px] font-bold text-white disabled:opacity-50">
                        <MagicWand size={13} weight="bold" />{suggesting ? '正在讀人設…' : '照人設幫我配'}
                    </button>
                )}
                <button type="button" onClick={() => setAdvanced(!advanced)} aria-expanded={advanced} data-attachment-advanced-toggle
                    className="ml-auto flex items-center gap-0.5 rounded-full px-2 py-1 text-[11.5px] font-bold text-slate-400 active:bg-slate-100">
                    進階{attachmentActive(resolved) && !advanced ? '（有開）' : ''}<CaretDown size={11} weight="bold" className={advanced ? 'rotate-180' : ''} />
                </button>
            </div>

            {advanced && (
                <div className="mt-3 space-y-4 border-t border-slate-100 pt-3" data-attachment-advanced>
                    <div>
                        <div className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 text-[12px] font-bold text-slate-600">波動係數</span>
                            <span className="text-[12.5px] font-bold tabular-nums text-rose-500">×{resolved.volatility}</span>
                            {settings.volatility !== undefined && (
                                <button type="button" onClick={() => set({ volatility: undefined })} className="rounded-full px-2 py-0.5 text-[10.5px] font-bold text-slate-400 active:bg-slate-100">跟類型（×{volDefault}）</button>
                            )}
                        </div>
                        <input type="range" min={VOLATILITY_MIN} max={VOLATILITY_MAX} step={0.1} value={resolved.volatility} aria-label="波動係數"
                            onChange={e => { const v = Math.round(Number(e.target.value) * 10) / 10; set({ volatility: v === volDefault ? undefined : v }); }}
                            className="mt-1 w-full accent-rose-500" />
                        <p className="text-[10.5px] leading-relaxed text-slate-400">每件事動多少都乘它，好的壞的都乘。1＝不放大；1.5＝容易被哄開心、也容易炸；0.7＝木頭。乘完照樣過單次上限和總閘。</p>
                    </div>

                    <div>
                        <div className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 text-[12px] font-bold text-slate-600">會想多：中性的小事也可能想歪</span>
                            <Switch on={resolved.misread} label="會想多" onChange={v => set({ misread: v === misreadDefaultOn ? undefined : v })} />
                        </div>
                        <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-400">
                            你隔很久才回、回得很短、臨時改期，TA 可能往壞處想：只扣一點點，一天最多一次，紀錄頁會列在「可能想多了的事」。你解釋清楚了（或在紀錄頁按「說清楚了」），扣掉的照原量補回來。
                        </p>
                    </div>

                    <div>
                        <div className="flex items-center gap-2">
                            <span className="min-w-0 flex-1 text-[12px] font-bold text-slate-600">回撤：靠近之後自己退半步</span>
                            <Switch on={!!r} label="回撤" onChange={v => setRetreat({ enabled: v === retreatDefaultOn ? undefined : v })} />
                        </div>
                        <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-400">
                            退法跟著階段長大：①～③ 冷下來（最多 {RETREAT_MAX_ROUNDS.cold} 輪）、④～⑤ 找理由退（{RETREAT_MAX_ROUNDS.excuse} 輪）、⑥ 以上說得出口「我需要一點空間」（{RETREAT_MAX_ROUNDS.named} 輪）。
                            退的時候一定會回訊息，只是冷一點、短一點；給空間會回暖，退掉的補回來；被追問、被逼會退更遠。退完 {RETREAT_COOLDOWN} 輪內不再退，每個觸發點一生只退一次。
                        </p>
                        {r && (
                            <div className="mt-2 space-y-2 rounded-2xl bg-slate-50 px-3 py-2.5">
                                <label className="flex items-center gap-2">
                                    <span className="min-w-0 flex-1 text-[11.5px] text-slate-600">關係往前走一階之後退</span>
                                    <Switch on={r.onStageUp} label="升階之後退" onChange={v => setRetreat({ onStageUp: v ? undefined : false })} />
                                </label>
                                <label className="flex items-center gap-2">
                                    <span className="min-w-0 flex-1 text-[11.5px] text-slate-600">被深深理解、對方交心之後退</span>
                                    <Switch on={r.onDeep} label="被看穿之後退" onChange={v => setRetreat({ onDeep: v ? undefined : false })} />
                                </label>
                                <div>
                                    <span className="text-[11.5px] text-slate-600">好感第一次到這些值也退</span>
                                    <input value={thresholds} onChange={e => setThresholds(e.target.value)} inputMode="numeric" placeholder="例如 40、60（不填就不看）"
                                        onBlur={() => { const list = cleanThresholds(thresholds.split(/[,，、\s]+/).filter(Boolean)); setRetreat({ thresholds: list.length ? list : undefined }); setThresholds(list.join('、')); }}
                                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px]" data-attachment-thresholds />
                                </div>
                                <div className="flex items-center gap-2">
                                    <span className="min-w-0 flex-1 text-[11.5px] text-slate-600">退的時候相處自在掉多少</span>
                                    {(['tiny', 'clear'] as const).map(e => (
                                        <button key={e} type="button" onClick={() => setRetreat({ ease: e === 'tiny' ? undefined : e })}
                                            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${r.ease === e ? 'border-rose-300 bg-rose-50 text-rose-500' : 'border-slate-200 bg-white text-slate-500'}`}>{e === 'tiny' ? '一點點' : '明顯'}</button>
                                    ))}
                                </div>
                                <label className="flex items-center gap-2">
                                    <span className="min-w-0 flex-1 text-[11.5px] text-slate-600">退的同時心裡更掛著（情感牽掛微升）</span>
                                    <Switch on={r.care} label="情感牽掛微升" onChange={v => setRetreat({ care: v === (type === 'fearful') ? undefined : v })} />
                                </label>
                                <div>
                                    <span className="text-[11.5px] text-slate-600">TA 怕的是什麼（一句，退的時候 TA 心裡會想到）</span>
                                    <input value={why} onChange={e => setWhy(e.target.value.slice(0, 60))} placeholder="例如：被看透之後會被丟下"
                                        onBlur={() => setRetreat({ why: why.trim() || undefined })}
                                        className="mt-1 w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-[12.5px]" data-attachment-why />
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </section>
    );
};

export default AttachmentSection;
