/**
 * 好感度紀錄頁的「說明」分頁（2026-12-23，網友問「共同經歷階段怎麼升」）：
 * 這條線現在在哪一階、下一階要什麼、八個階段的條件與上限、每一階是靠哪件事走到的，
 * 還有升階、上限、不會往下掉、為什麼漲得慢、想自己改去哪裡。
 * 數字都從 utils/affinity/stageGuide.ts 讀（那邊讀引擎的常數），這裡只排版。還沒建檔也能看（只列規則）。
 */
import React, { useMemo } from 'react';
import { CaretRight, CheckCircle, Flag } from '@phosphor-icons/react';
import type { AffinityDifficulty, AffinityRecord, AffinitySnapshot } from '../../types';
import { DIFFICULTIES, DIFFICULTY_LABEL, STEP_CAP } from '../../utils/affinity/engine';
import {
    GUIDE_NUMBERS, cappedByStage, cappedTagsText, gateText, nextStageRow, repeatText, stageGuideRows, stepCapText,
} from '../../utils/affinity/stageGuide';
import { signed, stageLabel } from '../../utils/affinity/view';

const fmtDay = (at: number) => new Date(at).toLocaleDateString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric' });

const Section: React.FC<{ title: string; children: React.ReactNode; tone?: 'rose' | 'slate' }> = ({ title, children, tone = 'slate' }) => (
    <section className={`rounded-2xl border px-4 py-3.5 ${tone === 'rose' ? 'border-rose-100 bg-gradient-to-b from-rose-50/80 to-white' : 'border-slate-100 bg-white'}`}>
        <h2 className={`text-[13px] font-bold ${tone === 'rose' ? 'text-rose-500' : 'text-slate-700'}`}>{title}</h2>
        <div className="mt-1.5 text-[12px] leading-relaxed text-slate-600">{children}</div>
    </section>
);

const Points: React.FC<{ items: React.ReactNode[] }> = ({ items }) => (
    <ul className="space-y-1.5">
        {items.map((it, i) => (
            <li key={i} className="flex gap-1.5"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-rose-300" /><span className="min-w-0">{it}</span></li>
        ))}
    </ul>
);

/** 一階的「算／不算」（資料在 utils/affinity/engine.ts 的 STAGE_EVIDENCE，跟評估、建檔的提示詞同一份） */
const Evidence: React.FC<{ evidence: { yes: string; no: string }; small?: boolean }> = ({ evidence, small }) => {
    if (!evidence.yes) return null;
    const size = small ? 'text-[10.5px]' : 'text-[11.5px]';
    return (
        <div className={`mt-1 space-y-0.5 ${size} leading-relaxed`} data-affinity-guide-evidence>
            <p className="text-slate-500"><b className="text-emerald-600">算</b>　{evidence.yes}</p>
            {evidence.no && <p className="text-slate-400"><b className="text-slate-500">不算</b>　{evidence.no}</p>}
        </div>
    );
};

export const AffinityStageGuide: React.FC<{
    /** 看的那一方 */
    name: string;
    otherName: string;
    record?: AffinityRecord;
    /** 建了檔才有 */
    state?: AffinitySnapshot;
    /** 這條線的難度（沒建檔時照角色預設） */
    difficulty: AffinityDifficulty;
    /** 開「調整」分頁（建了檔才給） */
    onAdjust?: () => void;
}> = ({ name, otherName, record, state, difficulty, onAdjust }) => {
    const rows = useMemo(() => stageGuideRows({ stage: state?.stage, difficulty, stageLog: record?.stageLog }), [state?.stage, difficulty, record?.stageLog]);
    const next = state ? nextStageRow(rows) : null;
    const current = rows.find(r => r.status === 'current');
    const capped = state ? cappedByStage(state) : null;
    const gate = gateText(difficulty);
    const diff = DIFFICULTY_LABEL[difficulty];

    return (
        <div className="space-y-3" data-affinity-guide>
            {state && current && (
                <Section title="現在" tone="rose">
                    <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-full bg-rose-500 px-2.5 py-0.5 text-[11.5px] font-bold text-white">{stageLabel(current.stage)}</span>
                        <span className="rounded-full border border-rose-200 bg-white px-2 py-0.5 text-[11px] font-bold text-rose-500">{diff} · 上限 {current.cap}</span>
                        <span className="text-[11.5px] text-slate-500">好感 <b className="tabular-nums text-rose-500">{signed(state.actual)}</b></span>
                    </div>
                    {current.reached?.fact && (
                        <p className="mt-2 text-[12px] text-slate-600">
                            {current.reached.start ? '開始記的時候就在這一階' : '走到這一階的那件事'}：「{current.reached.fact}」
                            <span className="ml-1 text-[10.5px] text-slate-400">{fmtDay(current.reached.at)}</span>
                        </p>
                    )}
                    {next ? (
                        <div className="mt-2 rounded-xl bg-white/80 px-3 py-2" data-affinity-guide-next>
                            <div className="flex items-center gap-1 text-[11.5px] font-bold text-rose-500"><Flag size={13} weight="fill" />下一階：{next.mark} {next.name}（上限 {next.cap}）</div>
                            <p className="mt-0.5 text-[12px] text-slate-600">要真的發生過：{next.rule}。</p>
                            <Evidence evidence={next.evidence} />
                        </div>
                    ) : (
                        <p className="mt-2 text-[12px] text-slate-600">已經是最高的一階了，好感最高可以到 100。</p>
                    )}
                    {capped !== null && (
                        <p className="mt-2 text-[11.5px] text-amber-700" data-affinity-guide-capped>
                            {name}對{otherName}的看法（六個面向加起來）已經是 {signed(state.weighted)}，比這一階的上限 {capped} 高，好感先停在 {capped}。等升到下一階，上限往上，之後的事才加得上去。
                        </p>
                    )}
                </Section>
            )}

            <Section title="八個階段">
                <p className="text-[11.5px] text-slate-500">
                    階段記的是{name}跟{otherName}<b>真的一起經歷過什麼</b>，不是聊了多久。每一階都有好感上限，下面的上限照這條線的難度（{diff}）。
                </p>
                <ol className="mt-2 space-y-1.5">
                    {rows.map(r => (
                        <li key={r.stage} data-affinity-guide-stage={r.stage} data-status={r.status}
                            className={`rounded-xl px-3 py-2 ${r.status === 'current' ? 'bg-rose-50 ring-1 ring-rose-200' : r.status === 'next' ? 'border border-dashed border-rose-200' : r.status === 'passed' ? 'bg-slate-50' : ''}`}>
                            <div className="flex items-center gap-1.5">
                                <span className={`text-[12.5px] font-bold ${r.status === 'later' ? 'text-slate-500' : 'text-slate-700'}`}>{r.mark} {r.name}</span>
                                {r.status === 'current' && <span className="rounded-full bg-rose-500 px-1.5 text-[10px] font-bold text-white">現在</span>}
                                {r.status === 'next' && <span className="rounded-full border border-rose-300 px-1.5 text-[10px] font-bold text-rose-500">下一階</span>}
                                {r.status === 'passed' && <CheckCircle size={13} weight="fill" className="text-rose-300" aria-label="走過了" />}
                                <span className="ml-auto shrink-0 text-[11px] tabular-nums text-slate-400">上限 {r.cap}</span>
                            </div>
                            <p className="mt-0.5 text-[11.5px] text-slate-500">{r.rule}</p>
                            {r.status !== 'passed' && r.stage > 1 && <Evidence evidence={r.evidence} small />}
                            {r.status === 'passed' && r.reached && (
                                <p className="mt-0.5 text-[10.5px] text-slate-400">
                                    {fmtDay(r.reached.at)}{r.reached.start ? ' · 從這一階開始記' : ''}{r.reached.fact ? ` ·「${r.reached.fact}」` : ''}
                                </p>
                            )}
                            {state && r.status === 'passed' && !r.reached && (
                                <p className="mt-0.5 text-[10.5px] text-slate-400">開始記的時候就已經越過這一階了</p>
                            )}
                        </li>
                    ))}
                </ol>
            </Section>

            <Section title="怎麼升一階">
                <Points items={[
                    <>每次結算（私聊回完、見面每一輪、電話掛斷、群聊一輪結束、劇情的真實時間陪伴、角色之間聊完）會看這次<b>新發生</b>的事。其中有一件剛好符合<b>下一階</b>的條件，而且說得出是哪件事、哪句話，才會升。</>,
                    <>一次只升一階，不能跳。</>,
                    <>不需要配角、第三個人或世界大事：一對一的相處一樣走得到每一階，上面每一階都寫了「算」和「不算」的例子。</>,
                    <>這些都<b>不算</b>升階：過了一天、換了場景、從見面回到私聊、聊得很久、生日或節日本身。</>,
                    <>升了不會一下補分：上限變高了，好感還是靠之後的事一件一件加上去。</>,
                    <>每次升階的那件事都會記下來：紀錄裡寫「升到…」，名片上階段底下引號裡那句就是依據。</>,
                ]} />
            </Section>

            <Section title="上限是什麼">
                <Points items={[
                    <>「看法」是六個面向照權重加起來，「好感」是實際的數。看法可以一直變，好感超不過這一階的上限；超過的那截不會算進好感（升了階也不補），名片上會寫「經歷還不夠，先停在上限」。在「調整」手動調低階段，好感超過新一階上限的那截會拿掉（撤回那筆就回來）；換成更難的難度不扣，高過新的上限就先留著、暫停往上加。</>,
                    <>越難的線，同一階的上限越低。這條線是{diff}，換難度到「調整」或角色頁「關係」。</>,
                ]} />
                <div className="mt-2 overflow-x-auto">
                    <table className="w-full min-w-[280px] border-collapse text-[11px] tabular-nums" data-affinity-guide-caps>
                        <thead>
                            <tr className="text-slate-400">
                                <th className="py-1 pr-1 text-left font-bold">階段</th>
                                {DIFFICULTIES.map(d => <th key={d} className={`px-1 py-1 text-right font-bold ${d === difficulty ? 'text-rose-500' : ''}`}>{DIFFICULTY_LABEL[d]}</th>)}
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map(r => (
                                <tr key={r.stage} className={`border-t border-slate-100 ${r.status === 'current' ? 'bg-rose-50/70' : ''}`}>
                                    <td className="py-1 pr-1 text-slate-600">{r.mark} {r.name}</td>
                                    {DIFFICULTIES.map(d => <td key={d} className={`px-1 py-1 text-right ${d === difficulty ? 'font-bold text-rose-500' : 'text-slate-500'}`}>{r.caps[d]}</td>)}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Section>

            <Section title="會不會往下掉">
                <Points items={[
                    <>階段<b>不會自己往下掉</b>：經歷過的事不會消失。吵架、受傷扣的是好感和六個面向。</>,
                    <>扣得比較重的傷會記成「還沒修好的事」，{name}心裡會卡著，不會因為親近就自動原諒。好好談過、也有具體補救，最多補回當初扣掉的 {GUIDE_NUMBERS.repairPercent}%。</>,
                    <>一件事最多扣 {GUIDE_NUMBERS.negCap}。你很久沒來不算冷落（現實裡沒開 App 不扣分，故事裡真的冷落了才會記）。</>,
                ]} />
            </Section>

            <Section title="為什麼好感漲得慢">
                <Points items={[
                    <>大部分的對話不會動好感：只有真的發生了新的、讓{name}改變看法的事才記。禮貌、送禮、外貌、心動本身都不會自動加分。</>,
                    <>一件事最多加多少看難度：{stepCapText()}。這條線是{diff}，一件事最多 +{STEP_CAP[difficulty]}。</>,
                    gate.gated
                        ? <>{gate.who}還有總量上限：一輪最多 +{gate.turn}（電話、見面整場算一次，最多 +{gate.scene}），往回 24 小時最多 +{gate.day}。</>
                        : <>{gate.who}另外有一輪、一天的總量上限；這條線是{diff}，沒有。</>,
                    <>同一類的事 24 小時內一再發生會打折：{repeatText()}。{cappedTagsText()}一天合計最多加 {GUIDE_NUMBERS.cappedDaily}。</>,
                    <>道歉：{GUIDE_NUMBERS.apologyDays} 天內第一次最多加 {GUIDE_NUMBERS.apologyBudget}；第二次不加；一再道歉卻沒有行動，信任會扣一點。</>,
                ]} />
            </Section>

            <Section title="想自己改">
                <Points items={[
                    <>覺得階段不對：到「調整」直接改階段（每次改都留一筆紀錄，可以撤回），或按「重估」照現在的人設、記憶和聊天重新估。</>,
                    <>本來就有前史（家人、多年好友）：角色頁「關係」分頁，這條線按「設定」選起始關係，再按「存下並重估」。</>,
                    <>{name}只知道你們在哪一階和「關係分寸」那一兩句，不知道數字。</>,
                ]} />
                {onAdjust && (
                    <button type="button" onClick={onAdjust} className="mt-2.5 flex w-full items-center justify-center gap-0.5 rounded-xl border border-rose-200 bg-rose-50 py-2 text-[12.5px] font-bold text-rose-500 active:opacity-70">
                        去調整<CaretRight size={12} weight="bold" />
                    </button>
                )}
            </Section>
        </div>
    );
};

export default AffinityStageGuide;
