import React, { useState } from 'react';
import { useOS } from '../../context/OSContext';
import { clearFailoverStay, getFailoverStays, isRetrievalSlot, type FailoverMode, type FailoverSlot } from '../../utils/apiFailover';
import { syncAmsgLlmCredentials } from '../../utils/amsgStateSync';

/**
 * 備援鏈頁共用的兩塊（2026-12-20 Liora 要的「輪班」）：
 *   - FailoverModePicker：換過去之後怎麼辦——原來那家好了就回去（預設）／換過去就留著用（輪班）。
 *   - FailoverDutyCard：輪班中現在誰值班、從什麼時候起，按「換回原來那家」就不輪了、下一條先打原來那家。
 * 對話那幾格和向量化／重排兩頁都用；選了之後怎麼存由各頁自己決定（對話那頁按「存」才存，向量化那頁改了就存）。
 */

const OPTIONS: Array<{ key: FailoverMode; title: string; desc: string }> = [
    {
        key: 'return',
        title: '原來那家好了就回去',
        desc: '永遠先用排最前面、還活著的那家。原來那家冷卻到了就回去試它，還是不行再換，冷卻越拉越長（5 → 10 → 20 → 40 → 60 分鐘）。適合備援比較差、只是先頂著的。',
    },
    {
        key: 'stay',
        title: '換過去就留著用（輪班）',
        desc: '換到誰就一直用誰，它也掛了才往鏈的下一家；鏈最後一家也不行才回原來那家，原來那家也不行再從鏈頭找。不會每隔幾分鐘回去試原來那家。適合備援跟原來那家差不多的（同一個模型、不同中轉站）。',
    },
];

export const FailoverModePicker: React.FC<{ mode: FailoverMode; onChange: (mode: FailoverMode) => void }> = ({ mode, onChange }) => (
    <section className="space-y-2" role="radiogroup" aria-label="換過去之後">
        <h2 className="px-1 text-[12px] font-bold text-slate-500">換過去之後</h2>
        {OPTIONS.map(o => {
            const on = mode === o.key;
            return (
                <button
                    key={o.key}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    data-failover-mode={o.key}
                    onClick={() => onChange(o.key)}
                    className={`w-full text-left rounded-2xl border px-3 py-2.5 transition-colors ${on ? 'bg-slate-800 border-slate-800' : 'bg-white border-slate-200'}`}
                >
                    <div className="flex items-center gap-2">
                        <span className={`h-4 w-4 shrink-0 rounded-full border-2 grid place-items-center ${on ? 'border-white' : 'border-slate-300'}`}>
                            {on && <span className="h-1.5 w-1.5 rounded-full bg-white" />}
                        </span>
                        <span className={`text-[13px] font-bold ${on ? 'text-white' : 'text-slate-700'}`}>{o.title}</span>
                    </div>
                    <p className={`mt-1 pl-6 text-[11px] leading-relaxed ${on ? 'text-white/75' : 'text-slate-500'}`}>{o.desc}</p>
                </button>
            );
        })}
    </section>
);

const fmtSince = (ms: number): string => {
    try {
        return new Date(ms).toLocaleString('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
    } catch { return ''; }
};

/** 輪班中才出現；按「換回原來那家」清掉這格的輪班、連原來那家的冷卻也清掉，雲端憑據行跟著回原來那家 */
export const FailoverDutyCard: React.FC<{ slot: FailoverSlot }> = ({ slot }) => {
    const { apiConfig, addToast } = useOS();
    const [, setTick] = useState(0);
    const stays = getFailoverStays(slot);
    if (stays.length === 0) return null;
    const giveBack = () => {
        clearFailoverStay(slot, { resetOrigin: true });
        if (!isRetrievalSlot(slot)) {
            try { syncAmsgLlmCredentials(apiConfig); } catch { /* 沒接 2.0 就算了 */ }
        }
        setTick(t => t + 1);
        addToast('換回原來那家了，下一條請求先打它', 'success');
    };
    return (
        <div className="rounded-2xl bg-emerald-50 border border-emerald-100 px-3 py-2.5 space-y-2" data-failover-duty={slot}>
            {stays.map(s => (
                <div key={`${s.fromFp}|${s.fromModel}|${s.scope}`} className="text-[11px] text-emerald-800 leading-relaxed">
                    <span className="font-bold">輪班中：現在是「{s.toName || '鏈裡的一家'}」值班</span>
                    {s.toModel ? `（${s.toModel}）` : ''}
                    {`，從 ${fmtSince(s.since)} 起`}
                    {s.scope === 'model' && s.fromModel ? `；頂替的是原來那家的 ${s.fromModel}` : '；頂替的是原來那家（這把 Key）'}
                </div>
            ))}
            <div className="flex items-center gap-2">
                <button type="button" onClick={giveBack} className="shrink-0 rounded-full bg-white border border-emerald-200 px-3 py-1.5 text-[12px] font-bold text-emerald-700">換回原來那家</button>
                <span className="text-[10px] text-emerald-700/80 leading-relaxed">按了下一條請求就先打原來那家；它還是不行，會再換、再找一家值班。</span>
            </div>
        </div>
    );
};
