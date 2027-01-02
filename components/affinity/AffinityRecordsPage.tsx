/**
 * 好感度的全螢幕頁（plans/affinity.md 6.2）：全部紀錄（照時間、可篩場景、可撤回）＋調整
 * （改階段、手動改六維、這條線的難度、重估）。手動的一律寫成 scene: 'manual' 的事件，不加分（調低階段時好感超過新上限的那截拿掉）、可以撤回。
 * 頭像卡「關係」分頁、角色頁「關係」分頁、羈絆首頁的「我們現在」都開它。掛到 body。
 * 第 3 批：上面列「還沒修好的事」（可以按「好好談過、也補救了」），從羈絆搬過來的舊紀錄照時間列著、不另計、不能撤回。
 * 依戀類型第 2 批：「TA 可能想多了的事」（可以按「說清楚了」，照原量補回）。
 * 2026-12-26（網友回報有的撤回不了、紀錄一長串沒有刪除鍵）：起點以前的紀錄（重估以前的、搬過來的舊紀錄）收到起點底下、
 * 不給撤回鍵（重放本來就不算它們）；只更新了感覺的那種預設收起來；一次列 50 筆；起點以前的、撤回了的可以清掉。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowsClockwise, CaretLeft, ChatCircleDots, HandHeart } from '@phosphor-icons/react';
import type { AffinityDifficulty, AffinityDimKey, AffinityEvent, CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import { useYearBack } from '../yearReview/yearBack';
import { resolveUserProfileForChar } from '../../utils/userPersona';
import { DIFFICULTIES, DIFFICULTY_HINT, DIFFICULTY_LABEL, DIM_KEYS, DIM_LABEL, DIM_QUESTION, REPAIR_RATIO, STAGE_NAMES, STAGE_RULES, openHurts, openMisreads, stageCap } from '../../utils/affinity/engine';
import { RETREAT_FORM_LABEL } from '../../utils/affinity/attachment';
import { adjustAffinity, clarifyAffinityMisread, difficultyOf, purgeAffinityHistory, repairAffinityHurt, requestAffinityBuild, saveAffinitySetup } from '../../utils/affinity/store';
import { affinityIdForPair, affinityOn, pairTarget } from '../../utils/affinity/registry';
import { BUILD_HOW_LABEL, SCENE_LABEL, isBeforeStart, isQuietEvent, signed, stageLabel, visibleEvents } from '../../utils/affinity/view';
import { runAffinityBuild, runPairAffinityBuild } from './buildRun';
import { AffinityEventRow } from './AffinityEventRow';
import { useAffinityEvents, useAffinityRecord, useAffinityRecordById } from './useAffinity';
import { AffinityStageGuide } from './AffinityStageGuide';
import { trackEvent } from '../../utils/analytics';

/** 全部紀錄／調整／說明（階段怎麼升、上限、為什麼漲得慢） */
export type AffinityRecordsTab = 'records' | 'adjust' | 'guide';
type PageTab = AffinityRecordsTab;
type SceneFilter = 'all' | AffinityEvent['scene'];

/** 全部紀錄一次列幾筆（2026-12-26，紀錄一長串） */
const PAGE_SIZE = 50;

const fmtDate = (at: number) => new Date(at).toLocaleString('zh-TW', { year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

export const AffinityRecordsPage: React.FC<{
    char: CharacterProfile;
    otherName: string;
    onClose: () => void;
    initialTab?: PageTab;
    /** 從哪裡開的（只給埋點） */
    from?: 'card' | 'relation' | 'bond';
    /** 角色對角色（plans/affinity.md 13.3）：char 怎麼看 toChar；沒給＝對你這條線 */
    toChar?: CharacterProfile;
}> = ({ char, otherName, onClose, initialTab = 'records', from = 'card', toChar }) => {
    const { userProfileBase, groups, apiConfig, addToast } = useOS();
    // 在羈絆裡打開時接系統的返回；別的地方沒有這層，不作用
    useYearBack(() => { onClose(); return true; });
    const target = toChar ? pairTarget(char.id, toChar.id) : undefined;
    const personaRecord = useAffinityRecord(toChar ? null : char);
    const pairRecord = useAffinityRecordById(toChar ? affinityIdForPair(char.id, toChar.id) : undefined);
    const record = toChar ? pairRecord : personaRecord;
    const events = useAffinityEvents(record);
    const [tab, setTab] = useState<PageTab>(initialTab);
    const [scene, setScene] = useState<SceneFilter>('all');
    const [showGone, setShowGone] = useState(false);
    const [showQuiet, setShowQuiet] = useState(false);
    const [showOlder, setShowOlder] = useState(false);
    const [limit, setLimit] = useState(PAGE_SIZE);
    const state = record?.start ? record.state : undefined;

    // 看了說明（一次打開記一次）
    const guideSeen = useRef(false);
    useEffect(() => {
        if (tab !== 'guide' || guideSeen.current) return;
        guideSeen.current = true;
        trackEvent('查看好感度说明', { 来源: from === 'bond' ? '羁绊' : from === 'relation' ? '角色页' : '名片' });
    }, [tab, from]);

    // ── 調整 ──
    const [stage, setStage] = useState<number>(state?.stage || 1);
    const [stageWhy, setStageWhy] = useState('');
    const [dims, setDims] = useState<Record<AffinityDimKey, string>>(() =>
        Object.fromEntries(DIM_KEYS.map(k => [k, state?.dims[k].judged ? String(Math.round(state.dims[k].value)) : ''])) as Record<AffinityDimKey, string>);
    const [dimsWhy, setDimsWhy] = useState('');
    const [busy, setBusy] = useState<string | null>(null);

    // 起點以前的（重估以前記的、從羈絆搬過來的）重放不算，收到起點底下；上面只列現在這段的
    const current = useMemo(() => events.filter(e => !isBeforeStart(record, e)), [events, record]);
    const older = useMemo(() => visibleEvents(events.filter(e => isBeforeStart(record, e))), [events, record]);
    const scenes = useMemo(() => [...new Set(current.map(e => e.scene))], [current]);
    const inScene = (showGone ? [...current].sort((a, b) => b.at - a.at) : visibleEvents(current))
        .filter(e => scene === 'all' || e.scene === scene);
    const quietCount = inScene.filter(isQuietEvent).length;
    const filtered = showQuiet ? inScene : inScene.filter(e => !isQuietEvent(e));
    const shown = filtered.slice(0, limit);
    const goneCount = current.filter(e => e.deletedAt).length;

    const purge = (which: 'beforeStart' | 'undone', n: number) => {
        if (!record || busy) return;
        const msg = which === 'beforeStart'
            ? `清掉起點以前的 ${n} 筆紀錄？\n它們是重估以前記的（或從羈絆搬過來的舊紀錄），現在本來就不算分，清掉好感不會變；清了就找不回來。`
            : `清掉撤回了的 ${n} 筆紀錄？\n撤回的本來就不算分，清掉好感不會變；清了就不能再看到、也不能反悔撤回。`;
        if (!window.confirm(msg)) return;
        void run(`purge-${which}`, () => purgeAffinityHistory(record.id, which), which === 'beforeStart' ? '起點以前的紀錄清掉了' : '撤回的紀錄清掉了');
        trackEvent('清理好感度纪录', { 种类: which === 'beforeStart' ? '起点以前' : '撤回的' });
    };

    const run = async (key: string, fn: () => Promise<unknown>, done: string) => {
        if (busy) return;
        setBusy(key);
        try {
            await fn();
            addToast(done, 'success');
        } catch (e: any) {
            addToast(`沒成功：${String(e?.message || e).slice(0, 80)}`, 'error');
        } finally {
            setBusy(null);
        }
    };

    const saveStage = () => record && state && run('stage', async () => {
        await adjustAffinity(record.id, { stage, reason: stageWhy.trim() || `手動改成${stageLabel(stage)}` });
        setStageWhy('');
        trackEvent('手动调整好感度', { 项目: '阶段' });
    }, '階段改好了');

    const changedDims = (): Partial<Record<AffinityDimKey, number | null>> => {
        const out: Partial<Record<AffinityDimKey, number | null>> = {};
        for (const k of DIM_KEYS) {
            const raw = dims[k].trim();
            const next = raw === '' ? null : Math.max(-100, Math.min(100, Number(raw)));
            if (next !== null && !Number.isFinite(next)) continue;
            const cur = state!.dims[k];
            const curVal = cur.judged ? Math.round(cur.value) : null;
            if (next !== curVal) out[k] = next;
        }
        return out;
    };
    const saveDims = () => record && state && run('dims', async () => {
        const changed = changedDims();
        if (!Object.keys(changed).length) throw new Error('六維沒有改動');
        await adjustAffinity(record.id, { dims: changed, reason: dimsWhy.trim() || '手動改了六維' });
        setDimsWhy('');
        trackEvent('手动调整好感度', { 项目: '六维' });
    }, '六維改好了（實際好感不動，之後的事照新的看法算）');

    const lineDifficulty = record?.setup?.difficulty;
    const saveDifficulty = (d: AffinityDifficulty | undefined) => run('difficulty', async () => {
        await saveAffinitySetup(char, { ...(record?.setup || {}), difficulty: d }, target);
        trackEvent('手动调整好感度', { 项目: '难度' });
    }, d ? `這條線改成${DIFFICULTY_LABEL[d]}` : '這條線跟著角色的難度預設');

    const hurts = openHurts(state);
    const repair = (hurtId: string, fact: string) => record && run(`repair:${hurtId}`, async () => {
        const r = await repairAffinityHurt(record.id, { hurtId, fact: `好好談過「${fact}」，也補救了` });
        if (!r) throw new Error('這件事已經修好了');
        trackEvent('修好一件事', { 来源: from === 'bond' ? '羁绊' : '纪录页' });
    }, '記下了：好好談過，也補救了');

    const misreads = openMisreads(state);
    const clarify = (misreadId: string, fact: string) => record && run(`clarify:${misreadId}`, async () => {
        const r = await clarifyAffinityMisread(record.id, { misreadId, fact: `說清楚了「${fact}」，是${char.name}想多了` });
        if (!r) throw new Error('這件事已經說清楚了');
        trackEvent('澄清误会', { 来源: from === 'bond' ? '羁绊' : '纪录页' });
    }, '記下了：說清楚了，扣掉的補回來了');

    const startBuild = () => {
        requestAffinityBuild(char, target);
        trackEvent('好感度开始记', { 来源: from === 'bond' ? '羁绊' : from === 'relation' ? '角色页' : '名片' });
    };

    const rebuild = () => run('rebuild', async () => {
        const ok = toChar
            ? await runPairAffinityBuild(char, toChar, { apiConfig }, { force: true })
            : await runAffinityBuild(char, { userProfile: resolveUserProfileForChar(userProfileBase, char), groups, apiConfig }, { force: true });
        if (!ok) throw new Error('這次沒估出來，再試一次');
        trackEvent('好感度建档', { 方式: '重估', 待确认: '否' });
    }, '重新估好了');

    const page = (
        <div className="sully-affinity-page fixed inset-0 z-[140] flex flex-col bg-slate-50 animate-fade-in" data-affinity-page>
            <div className="shrink-0 border-b border-slate-100 bg-white px-3" style={{ paddingTop: 'calc(0.6rem + var(--safe-top))', paddingBottom: '0.6rem' }}>
                <div className="flex items-center gap-2">
                    <button type="button" onClick={onClose} aria-label="返回" className="rounded-full p-1.5 text-slate-500 active:bg-slate-100"><CaretLeft size={20} weight="bold" /></button>
                    <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] text-slate-400">{char.name} → {otherName}</div>
                        <h1 className="truncate text-[16px] font-bold text-slate-800">好感度</h1>
                    </div>
                    {state && <span className="text-[18px] font-black tabular-nums text-rose-500">{signed(state.actual)}</span>}
                </div>
                <div className="mt-2 flex gap-1.5" role="tablist">
                    {([['records', '全部紀錄'], ['adjust', '調整'], ['guide', '說明']] as const).map(([id, label]) => (
                        <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)}
                            className={`rounded-full px-3.5 py-1 text-[12.5px] font-bold ${tab === id ? 'bg-rose-500 text-white' : 'bg-slate-100 text-slate-500'}`}>{label}</button>
                    ))}
                </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-10 pt-3" style={{ paddingBottom: 'calc(2.5rem + var(--safe-bottom, 0px))' }}>
                {!state && tab !== 'guide' && (
                    <div className="py-16 text-center text-[13px] leading-relaxed text-slate-400">
                        <p>{record?.building ? '正在估算起點，好了這裡就會有東西。' : !affinityOn(char) ? `${char.name}的好感度關著（角色頁「關係」分頁可以打開）。` : '這條線還沒開始記。'}</p>
                        {!record?.building && affinityOn(char) && (
                            <button type="button" onClick={startBuild} className="mt-3 rounded-full bg-rose-500 px-4 py-1.5 text-[12.5px] font-bold text-white">開始記</button>
                        )}
                        {record?.buildError && !record.building && <p className="mt-2 text-[11.5px] text-amber-600">上次沒估出來：{record.buildError}</p>}
                    </div>
                )}

                {state && tab === 'records' && state.retreat && (
                    <section className="mb-3 rounded-2xl border border-violet-100 bg-white px-3.5 py-3" data-affinity-retreat>
                        <h2 className="text-[12.5px] font-bold text-violet-500">{char.name}正在退半步（{RETREAT_FORM_LABEL[state.retreat.form]}）</h2>
                        <p className="mt-1 text-[12px] leading-relaxed text-slate-600">{state.retreat.reason}{state.retreat.why ? `——${state.retreat.why}` : ''}</p>
                        <p className="mt-1 text-[10.5px] leading-relaxed text-slate-400">TA 還是會回你，只是冷一點、短一點。給 TA 空間、不追問，TA 會慢慢鬆下來（退掉的會補回來）；被追問、被逼著表態，TA 會退得更遠。一直沒回暖，過一陣子也會自己平復。</p>
                    </section>
                )}

                {state && tab === 'records' && hurts.length > 0 && (
                    <section className="mb-3 rounded-2xl border border-rose-100 bg-white px-3.5 py-3" data-affinity-hurts>
                        <h2 className="text-[12.5px] font-bold text-rose-500">還沒修好的事</h2>
                        <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-400">好好談過、也有具體補救，最多補回當初扣掉的 {Math.round(REPAIR_RATIO * 100)}%。聊天裡真的補救了，模型也會自己記。</p>
                        <div className="mt-2 space-y-2">
                            {hurts.map(h => (
                                <div key={h.id} className="rounded-xl bg-rose-50/60 px-3 py-2">
                                    <div className="text-[12.5px] leading-relaxed text-slate-700">{h.fact}{h.severity === 'major' && <span className="ml-1 text-[10.5px] font-bold text-rose-500">重大</span>}</div>
                                    <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-slate-400">
                                        <span>{fmtDate(h.at)} · 扣了 {Math.round(h.lost * 10) / 10}</span>
                                        <button type="button" disabled={!!busy} onClick={() => repair(h.id, h.fact)}
                                            className="ml-auto inline-flex items-center gap-1 rounded-full border border-rose-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-rose-500 disabled:opacity-40">
                                            <HandHeart size={12} weight="bold" />好好談過、也補救了
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>
                )}

                {state && tab === 'records' && misreads.length > 0 && (
                    <section className="mb-3 rounded-2xl border border-amber-100 bg-white px-3.5 py-3" data-affinity-misreads>
                        <h2 className="text-[12.5px] font-bold text-amber-600">{char.name}可能想多了的事</h2>
                        <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-400">本來中性的小事被 TA 往壞處想了，只扣了一點點。說清楚了，扣掉的照原量補回來；聊天裡解釋清楚了，模型也會自己記。</p>
                        <div className="mt-2 space-y-2">
                            {misreads.map(m => (
                                <div key={m.id} className="rounded-xl bg-amber-50/60 px-3 py-2">
                                    <div className="text-[12.5px] leading-relaxed text-slate-700">{m.fact}</div>
                                    <div className="mt-0.5 flex items-center gap-2 text-[10.5px] text-slate-400">
                                        <span>{fmtDate(m.at)}{m.lostActual ? ` · 好感 ${signed(-m.lostActual)}` : ''}</span>
                                        <button type="button" disabled={!!busy} onClick={() => clarify(m.id, m.fact)} data-affinity-action="clarify"
                                            className="ml-auto inline-flex items-center gap-1 rounded-full border border-amber-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-amber-600 disabled:opacity-40">
                                            <ChatCircleDots size={12} weight="bold" />說清楚了
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </section>
                )}

                {state && tab === 'records' && <>
                    <div className="mb-3 flex flex-wrap items-center gap-1.5">
                        {(['all', ...scenes] as SceneFilter[]).map(s => (
                            <button key={s} type="button" onClick={() => { setScene(s); setLimit(PAGE_SIZE); }}
                                className={`rounded-full border px-2.5 py-0.5 text-[11.5px] font-bold ${scene === s ? 'border-rose-300 bg-rose-50 text-rose-500' : 'border-slate-200 bg-white text-slate-500'}`}>
                                {s === 'all' ? '全部' : SCENE_LABEL[s]}
                            </button>
                        ))}
                    </div>
                    {(quietCount > 0 || goneCount > 0) && (
                        <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-slate-500">
                            {quietCount > 0 && (
                                <label className="flex items-center gap-1" data-affinity-show-quiet>
                                    <input type="checkbox" checked={showQuiet} onChange={e => setShowQuiet(e.target.checked)} />顯示只更新了感覺的（{quietCount}）
                                </label>
                            )}
                            {goneCount > 0 && (
                                <label className="flex items-center gap-1">
                                    <input type="checkbox" checked={showGone} onChange={e => setShowGone(e.target.checked)} />顯示撤回的（{goneCount}）
                                </label>
                            )}
                            {goneCount > 0 && showGone && (
                                <button type="button" disabled={!!busy} onClick={() => purge('undone', goneCount)} data-affinity-purge="undone"
                                    className="ml-auto rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-500 disabled:opacity-40">清掉撤回的</button>
                            )}
                        </div>
                    )}
                    <div className="space-y-2">
                        {shown.map(ev => <AffinityEventRow key={ev.id} ev={ev} from="page" />)}
                        {!shown.length && <p className="py-6 text-center text-[12px] text-slate-400">這裡還沒有紀錄。</p>}
                    </div>
                    {filtered.length > shown.length && (
                        <button type="button" onClick={() => setLimit(n => n + PAGE_SIZE)} data-affinity-more
                            className="mt-2 w-full rounded-xl border border-slate-200 bg-white py-2 text-[12px] font-bold text-slate-500">
                            再列 {Math.min(PAGE_SIZE, filtered.length - shown.length)} 筆（還有 {filtered.length - shown.length} 筆）
                        </button>
                    )}
                    {record!.start && (
                        <div className="mt-4 rounded-2xl border border-dashed border-rose-200 bg-rose-50/50 px-3.5 py-3 text-[12px] leading-relaxed text-slate-600">
                            <div className="font-bold text-rose-500">起點 · {BUILD_HOW_LABEL[record!.start.how]}</div>
                            <div className="mt-0.5 text-[11px] text-slate-400">{fmtDate(record!.start.at)}</div>
                            <div className="mt-1">{stageLabel(record!.start.snapshot.stage)}，好感 {signed(record!.start.snapshot.actual)}</div>
                            {record!.start.stageFact && <div className="mt-0.5">「{record!.start.stageFact}」</div>}
                            {record!.start.why && <div className="mt-0.5 text-slate-500">{record!.start.why}</div>}
                            {record!.start.backstory && <div className="mt-1 text-[11px] text-slate-500" data-affinity-backstory>照角色卡寫的前史估：「{record!.start.backstory}」</div>}
                            {record!.start.flagged && <div className="mt-1 text-amber-600">估出來的數字跟你們相處的量對不上，先往下收了。可以到「調整」改或重估；本來就有前史的，到角色頁「關係」指定起始階段再重估。</div>}
                        </div>
                    )}
                    {older.length > 0 && (
                        <section className="mt-3" data-affinity-older>
                            <div className="flex items-center gap-2">
                                <button type="button" onClick={() => setShowOlder(v => !v)} className="text-[12px] font-bold text-slate-500">
                                    起點以前的紀錄（{older.length}）<span className="font-normal text-slate-400"> · {showOlder ? '收起' : '展開'}</span>
                                </button>
                                <button type="button" disabled={!!busy} onClick={() => purge('beforeStart', older.length)} data-affinity-purge="beforeStart"
                                    className="ml-auto rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-bold text-slate-500 disabled:opacity-40">清掉</button>
                            </div>
                            <p className="mt-0.5 text-[10.5px] leading-relaxed text-slate-400">重估（或從羈絆搬過來）以前記的。現在的好感從上面的起點算，這些不算分，所以也不能撤回；留著只是看，不想看可以清掉，好感不會變。</p>
                            {showOlder && (
                                <div className="mt-2 space-y-2 opacity-80">
                                    {older.map(ev => <AffinityEventRow key={ev.id} ev={ev} from="page" readonly />)}
                                </div>
                            )}
                        </section>
                    )}
                </>}

                {tab === 'guide' && (
                    <AffinityStageGuide name={char.name} otherName={otherName} record={record} state={state}
                        difficulty={state?.difficulty || difficultyOf(char, record)} onAdjust={state ? () => setTab('adjust') : undefined} />
                )}

                {state && tab === 'adjust' && <div className="space-y-4">
                    <p className="px-1 text-[11.5px] leading-relaxed text-slate-500">手動調整不會加分；調低階段時，好感超過新一階上限的那截會拿掉。每一次都留一筆，可以在紀錄裡撤回。</p>

                    <section className="rounded-2xl border border-slate-100 bg-white px-4 py-3.5">
                        <div className="flex items-center gap-2">
                            <h2 className="text-[13px] font-bold text-slate-700">共同經歷階段</h2>
                            <button type="button" onClick={() => setTab('guide')} data-affinity-action="guide"
                                className="ml-auto text-[11.5px] font-bold text-rose-500 active:opacity-60">各階段怎麼升？</button>
                        </div>
                        <div className="mt-2 space-y-1">
                            {STAGE_NAMES.slice(1).map((name, i) => {
                                const n = i + 1;
                                return (
                                    <label key={n} className={`flex cursor-pointer items-start gap-2 rounded-xl px-2.5 py-1.5 ${stage === n ? 'bg-rose-50' : ''}`}>
                                        <input type="radio" name="aff-stage" checked={stage === n} onChange={() => setStage(n)} className="mt-1" />
                                        <span className="min-w-0 text-[12px] leading-relaxed">
                                            <span className="font-bold text-slate-700">{stageLabel(n)}</span>{n === state.stage && <span className="ml-1 text-[10.5px] text-rose-400">現在</span>}
                                            <span className="block text-slate-500">{STAGE_RULES[n]}</span>
                                        </span>
                                    </label>
                                );
                            })}
                        </div>
                        <input value={stageWhy} onChange={e => setStageWhy(e.target.value)} placeholder="為什麼（例如：大學室友四年）"
                            className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-[12.5px]" />
                        {stage !== state.stage && (() => {
                            const cap = stageCap(stage, state.difficulty);
                            return (
                                <p className="mt-2 px-1 text-[11.5px] leading-relaxed text-slate-500" data-affinity-stage-preview>
                                    {stage < state.stage && cap < state.actual
                                        ? <>改成{stageLabel(stage)}，好感會從 {signed(state.actual)} 降到 {signed(cap)}（這一階的上限）。</>
                                        : stage > state.stage
                                            ? <>上限放寬到 {cap}，好感不補分，之後靠發生的事慢慢加。</>
                                            : <>好感 {signed(state.actual)} 沒超過這一階的上限 {cap}，不會變。</>}
                                </p>
                            );
                        })()}
                        <button type="button" onClick={saveStage} disabled={!!busy || stage === state.stage}
                            className="mt-2 w-full rounded-xl bg-rose-500 py-2 text-[13px] font-bold text-white disabled:opacity-40">改階段</button>
                    </section>

                    <section className="rounded-2xl border border-slate-100 bg-white px-4 py-3.5">
                        <h2 className="text-[13px] font-bold text-slate-700">六個面向</h2>
                        <p className="mt-0.5 text-[11px] text-slate-400">−100～100，空著＝還沒有依據（未判定）。</p>
                        <div className="mt-2 space-y-2">
                            {DIM_KEYS.map(k => (
                                <label key={k} className="block">
                                    <span className="flex items-center gap-2">
                                        <span className="w-16 shrink-0 text-[12px] font-bold text-slate-700">{DIM_LABEL[k]}</span>
                                        <input inputMode="numeric" value={dims[k]} onChange={e => setDims(d => ({ ...d, [k]: e.target.value.replace(/[^\d-]/g, '') }))}
                                            placeholder="未判定" className="w-24 rounded-lg border border-slate-200 px-2 py-1 text-right text-[12.5px] tabular-nums" />
                                    </span>
                                    <span className="mt-0.5 block text-[10.5px] leading-relaxed text-slate-400">{DIM_QUESTION[k]}</span>
                                </label>
                            ))}
                        </div>
                        <input value={dimsWhy} onChange={e => setDimsWhy(e.target.value)} placeholder="為什麼改"
                            className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-[12.5px]" />
                        <button type="button" onClick={saveDims} disabled={!!busy}
                            className="mt-2 w-full rounded-xl bg-rose-500 py-2 text-[13px] font-bold text-white disabled:opacity-40">改六維</button>
                    </section>

                    <section className="rounded-2xl border border-slate-100 bg-white px-4 py-3.5">
                        <h2 className="text-[13px] font-bold text-slate-700">這條線的難度</h2>
                        <p className="mt-0.5 text-[11px] text-slate-400">現在是{DIFFICULTY_LABEL[difficultyOf(char, record)]}{lineDifficulty ? '（這條線自己設的）' : '（跟著角色的預設）'}。換成更難的不扣分：好感高過新的上限就先留著，暫停往上加。</p>
                        <div className="mt-2 grid grid-cols-2 gap-1.5">
                            {DIFFICULTIES.map(d => (
                                <button key={d} type="button" onClick={() => saveDifficulty(d)} disabled={!!busy}
                                    className={`rounded-xl border px-2.5 py-2 text-left ${lineDifficulty === d ? 'border-rose-300 bg-rose-50' : 'border-slate-200 bg-white'}`}>
                                    <span className="block text-[12.5px] font-bold text-slate-700">{DIFFICULTY_LABEL[d]}</span>
                                    <span className="block text-[10.5px] leading-snug text-slate-400">{DIFFICULTY_HINT[d]}</span>
                                </button>
                            ))}
                        </div>
                        {lineDifficulty && (
                            <button type="button" onClick={() => saveDifficulty(undefined)} disabled={!!busy}
                                className="mt-2 w-full rounded-xl border border-slate-200 py-1.5 text-[12px] font-bold text-slate-500">跟著角色的預設</button>
                        )}
                    </section>

                    <section className="rounded-2xl border border-slate-100 bg-white px-4 py-3.5">
                        <h2 className="text-[13px] font-bold text-slate-700">重新估起點</h2>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">照現在的人設、記憶和最近的聊天重新估一次，估出來的會照你們實際相處的量檢查。以前記的事留著當紀錄，不再算進新的起點。</p>
                        <button type="button" onClick={rebuild} disabled={!!busy}
                            className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 py-2 text-[13px] font-bold text-rose-500 disabled:opacity-40">
                            <ArrowsClockwise size={14} weight="bold" className={busy === 'rebuild' ? 'animate-spin motion-reduce:animate-none' : ''} />{busy === 'rebuild' ? '正在估…' : '重估'}
                        </button>
                    </section>
                </div>}
            </div>
        </div>
    );
    return typeof document === 'undefined' ? page : createPortal(page, document.body);
};

export default AffinityRecordsPage;
