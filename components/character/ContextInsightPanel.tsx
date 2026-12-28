/**
 * 神經鏈接角色頁「上下文」分頁（plans/context-insight.md）：這個角色每一次私聊、見面、電話、群聊、生成日程，
 * 實際會送出去哪些東西、各多少字、大約多少 token。拿真的組提示詞那條路只看不送跑一次，不叫模型。
 * 只看不改：要改就跳去改的地方（設定、記憶、印象、門牌、世界書 App、記憶宮殿）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { ArrowClockwise, CaretDown, CaretRight } from '@phosphor-icons/react';
import type { APIConfig, CharacterProfile, GroupProfile, UserProfile } from '../../types';
import { inspectCallContext, inspectChatContext, inspectDateContext, inspectGroupContext, inspectScheduleContext, loadLoggedCalls } from '../../utils/contextInsightRun';
import {
    INSIGHT_GROUP_NOTES, INSIGHT_TASK_NOTES, WORLDBOOK_STATUS_LABELS, lastRealCall, tokenRatioFor,
    type ContextInsight, type InsightGroupKey, type InsightScene, type LoggedCall, type WorldbookRowStatus,
} from '../../utils/contextInsight';
import { coreModelName } from '../../utils/apiCallLog';
import { resolveCharacterChatApi, resolveCharacterMeterApi } from '../../utils/characterApi';
import { isScheduleFeatureOn } from '../../utils/scheduleFeature';
import { WORLDBOOK_POSITION_LABELS } from '../../utils/worldbook';
import { trackEvent } from '../../utils/analytics';
import { useOS } from '../../context/OSContext';

export type InsightJump = 'identity' | 'memory' | 'impression' | 'plates' | 'worldbook' | 'palace';

const GROUP_COLOR: Record<InsightGroupKey, string> = {
    character: '#8b5cf6', worldbook: '#10b981', you: '#f472b6', memory: '#f59e0b', life: '#38bdf8',
    history: '#fb923c', live: '#06b6d4', rules: '#94a3b8', task: '#818cf8', members: '#a3a3a3', other: '#cbd5e1',
};

const SCENES: Array<[InsightScene, string]> = [['chat', '私聊'], ['date', '見面'], ['call', '電話'], ['group', '群聊'], ['schedule', '生成日程']];

/** 一句話說這一頁在看什麼 */
const SCENE_DOING: Record<InsightScene, string> = {
    chat: '回你一句私聊', date: '在見面裡回你一段', call: '在電話裡回你一句', group: '在群裡說話', schedule: '排今天的日程',
};

/** 沒算進來的 */
const SCENE_EXCLUDED: Record<InsightScene, string> = {
    chat: '記憶宮殿的召回（每一輪照你說的話現撈）、天氣／新聞／Notion 日記這些要連網的實時資訊、你這一輪要說的話。',
    schedule: '記憶宮殿的召回（每一輪照你說的話現撈）。',
    date: '記憶宮殿的召回（每一輪照你說的話現撈）、你這一輪要說的話（這裡當成空的）、還沒識圖的圖片描述。',
    call: '記憶宮殿的召回（每一輪照你說的話現撈）、你這一輪要說的話、視訊才有的動作與攝像頭內容（這裡照語音通話算）。',
    group: '成員們記憶宮殿的召回、還沒識圖的圖片描述；各自發言模式真的那輪會先另外請一次排出場順序，這裡沒算。',
};

const PRESET_NOTE: Partial<Record<InsightScene, string>> = {
    chat: '這個角色的私聊用自訂預設', date: '這個角色的見面用自訂預設', call: '這個角色的電話用自訂預設', group: '這個群用自訂預設',
};

/** 每一大類能跳去哪裡改 */
const GROUP_JUMPS: Partial<Record<InsightGroupKey, Array<[InsightJump, string]>>> = {
    character: [['identity', '去設定改']],
    worldbook: [['worldbook', '去世界書 App']],
    you: [['impression', '看印象']],
    memory: [['memory', '看記憶'], ['plates', '看門牌'], ['palace', '去記憶宮殿']],
    history: [['palace', '去記憶宮殿（整理就會往前推）']],
};

const n = (x: number) => x.toLocaleString('en-US');
const pct = (x: number, total: number) => (total ? x / total * 100 : 0);
const pctLabel = (x: number, total: number) => { const p = pct(x, total); return p < 1 ? '<1%' : `${Math.round(p)}%`; };
const timeLabel = (ts: number) => { const d = new Date(ts); return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };

const STATUS_STYLE: Record<WorldbookRowStatus, string> = {
    constant: 'bg-emerald-50 text-emerald-700', triggered: 'bg-violet-50 text-violet-600', chance: 'bg-amber-50 text-amber-700',
    waiting: 'bg-slate-100 text-slate-500', disabled: 'bg-slate-100 text-slate-400', empty: 'bg-slate-100 text-slate-400', outlet: 'bg-slate-100 text-slate-400',
};

type BookFilter = 'counted' | 'waiting' | 'all';

const ContextInsightPanel: React.FC<{
    char: CharacterProfile;
    userProfile: UserProfile;
    apiConfig: APIConfig;
    groups: GroupProfile[];
    /** 群聊要照群的在場身份算 */
    profileBase: UserProfile;
    characters: CharacterProfile[];
    personaLinesEnabled: boolean;
    onJump: (to: InsightJump) => void;
}> = ({ char, userProfile, apiConfig, groups, profileBase, characters, personaLinesEnabled, onJump }) => {
    const scheduleOn = isScheduleFeatureOn(char);
    // 見面那一場可能選了別的模型（utils/dateStoryApi.ts 認預設要用 API 預設清單）
    const { apiPresets } = useOS();
    const [scene, setScene] = useState<InsightScene>('chat');
    // 群聊：它在的群（小號、配角也可能在群裡），選一個看
    const memberGroups = useMemo(() => groups.filter(g => g.members.includes(char.id)), [groups, char.id]);
    const [groupId, setGroupId] = useState<string>('');
    const group = memberGroups.find(g => g.id === groupId) || memberGroups[0];
    const roundRobin = group?.replyMode === 'roundRobin' && !group.mutedMemberIds?.includes(char.id);
    const [insight, setInsight] = useState<ContextInsight | null>(null);
    const [calls, setCalls] = useState<LoggedCall[]>([]);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const [open, setOpen] = useState<Partial<Record<InsightGroupKey, boolean>>>({});
    const [bookFilter, setBookFilter] = useState<BookFilter>('counted');
    const [bookLimit, setBookLimit] = useState(30);

    useEffect(() => {
        let cancelled = false;
        setInsight(null); setError('');
        const run = scene === 'chat' ? inspectChatContext(char, userProfile, { groups, apiConfig })
            : scene === 'date' ? inspectDateContext(char, userProfile, { apiConfig, characters, profileBase, apiPresets })
            : scene === 'call' ? inspectCallContext(char, userProfile)
            : scene === 'group' ? (group ? inspectGroupContext(char, group, { profileBase, characters, personaLinesEnabled, apiConfig }) : Promise.reject(new Error('它不在任何群裡')))
            : inspectScheduleContext(char, userProfile);
        Promise.all([run, loadLoggedCalls()])
            .then(([r, c]) => { if (!cancelled) { setInsight(r); setCalls(c); } })
            .catch(e => { if (!cancelled) setError(String((e as Error)?.message || e)); });
        return () => { cancelled = true; };
        // 角色存檔變了就重算（只看存好的）
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [char, userProfile, scene, revision, groups, apiConfig, group?.id, profileBase, personaLinesEnabled]);

    // 用哪個模型：日程是副 API；群聊導演模式是全域那組，各自發言是它自己的對話模型
    const model = scene === 'schedule' ? resolveCharacterMeterApi(char, apiConfig).model
        : scene === 'group' && !roundRobin ? apiConfig.model
        : resolveCharacterChatApi(char, apiConfig).model;
    const ratio = useMemo(() => tokenRatioFor(model || '', calls, coreModelName), [model, calls]);
    const last = useMemo(() => lastRealCall(calls, char.id, scene, { groupName: group?.name }), [calls, char.id, scene, group?.name]);

    const books = useMemo(() => {
        const rows = insight?.worldbook || [];
        const filtered = bookFilter === 'counted' ? rows.filter(r => r.counted)
            : bookFilter === 'waiting' ? rows.filter(r => r.status === 'waiting' || r.status === 'chance')
            : rows;
        return [...filtered].sort((a, b) => Number(b.counted) - Number(a.counted) || b.chars - a.chars);
    }, [insight, bookFilter]);

    const total = insight?.total || 0;
    const tokens = ratio ? Math.round(total * ratio.ratio) : total;

    return (
        <section className="space-y-5 animate-fade-in" aria-label="上下文">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">每一次送出去的東西</div>
                    <p className="mt-1 text-[12px] leading-relaxed text-slate-500">
                        照真的組法跑一次、不送出去，看{char.name}{SCENE_DOING[scene]}時會帶哪些東西、各多少字。照存好的設定算。
                    </p>
                </div>
                <button type="button" onClick={() => setRevision(v => v + 1)} aria-label="重新算"
                    className="shrink-0 h-9 w-9 grid place-items-center rounded-full bg-white text-slate-500 shadow-sm active:scale-95">
                    <ArrowClockwise size={16} />
                </button>
            </div>

            <div className="flex gap-1 overflow-x-auto no-scrollbar rounded-2xl bg-slate-100 p-1 text-[13px] font-bold">
                {SCENES.map(([s, label]) => (
                    <button key={s} type="button" disabled={(s === 'schedule' && !scheduleOn) || (s === 'group' && !memberGroups.length)}
                        onClick={() => { setScene(s); trackEvent('查看角色上下文', { scene: s }); }}
                        className={`shrink-0 flex-1 whitespace-nowrap rounded-xl px-3 py-2 transition-colors disabled:opacity-40 ${scene === s ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500'}`}>
                        {label}
                    </button>
                ))}
            </div>
            {(!scheduleOn || !memberGroups.length) && (
                <p className="-mt-3 text-[11px] text-slate-400">
                    {[!memberGroups.length ? '它不在任何群裡，所以沒有「群聊」' : '', !scheduleOn ? '沒開日程功能，所以沒有「生成日程」' : ''].filter(Boolean).join('；')}。
                </p>
            )}
            {scene === 'group' && group && (
                <div className="-mt-2 space-y-2">
                    {memberGroups.length > 1 && (
                        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
                            {memberGroups.map(g => (
                                <button key={g.id} type="button" onClick={() => setGroupId(g.id)}
                                    className={`shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-[12px] font-bold ${g.id === group.id ? 'bg-slate-800 text-white' : 'bg-white text-slate-500 shadow-sm'}`}>{g.name}</button>
                            ))}
                        </div>
                    )}
                    <p className="text-[11.5px] leading-relaxed text-slate-500">
                        {roundRobin
                            ? `「${group.name}」是各自發言：每位成員各送一次，這裡看${char.name}自己那一拍（群頭＋它的檔案＋群聊記錄＋只寫自己台詞的指令）。`
                            : `「${group.name}」是導演模式：一次請求寫整輪，群裡每位成員的檔案都在同一則裡，${char.name}那份拆開看，其他人各一行。${group.replyMode === 'roundRobin' ? `${char.name}被禁言了，這一輪不發言，照導演模式看整則。` : ''}`}
                    </p>
                </div>
            )}

            {error ? (
                <div role="alert" className="rounded-2xl bg-rose-50 px-4 py-4 text-[13px] text-rose-600">算不出來：{error}。按右上的重新算再試一次。</div>
            ) : !insight ? (
                <div role="status" className="rounded-2xl bg-white px-4 py-8 text-center text-[13px] text-slate-400 shadow-sm">正在照真的組法跑一次…</div>
            ) : (
                <>
                    {/* 總數 */}
                    <div className="rounded-3xl bg-white px-5 py-5 shadow-sm">
                        <div className="text-[11px] font-bold text-slate-400">這次會送出去</div>
                        <div className="mt-1 flex items-baseline gap-2">
                            <span className="font-mono text-[34px] leading-none tracking-tight text-slate-800">{n(total)}</span>
                            <span className="text-[12px] text-slate-400">字</span>
                        </div>
                        <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-slate-100" aria-hidden>
                            {insight.groups.map(g => <div key={g.key} style={{ width: `${pct(g.chars, total)}%`, background: GROUP_COLOR[g.key] }} />)}
                        </div>
                        <div className="mt-3 flex flex-wrap gap-x-3 gap-y-1.5 text-[11px] text-slate-500">
                            {insight.groups.map(g => (
                                <span key={g.key} className="inline-flex items-center gap-1">
                                    <span className="h-2 w-2 rounded-full" style={{ background: GROUP_COLOR[g.key] }} />{g.label} <b className="font-mono font-medium">{pctLabel(g.chars, total)}</b>
                                </span>
                            ))}
                        </div>
                        <div className="mt-4 rounded-2xl bg-violet-50/70 px-4 py-3">
                            <div className="text-[14px] font-bold text-violet-700">≈ {n(tokens)} token</div>
                            <p className="mt-1 text-[11.5px] leading-relaxed text-violet-700/80">
                                {ratio
                                    ? `照你最近 ${ratio.samples} 次用「${model}」的真實請求算：一個字約 ${ratio.ratio.toFixed(2)} token。不同模型切字的方法不一樣，換模型會變。`
                                    : `還沒有「${model || '這個模型'}」成功的請求記錄，先用一字一 token 粗估。用過幾次以後會照你的真實用量算。`}
                            </p>
                        </div>
                        {last && (
                            <p className="mt-3 text-[11.5px] leading-relaxed text-slate-500">
                                最近一次真的送出去（{timeLabel(last.timestamp)}）：{n(last.promptBreakdown!.reduce((s, b) => s + b.chars, 0))} 字
                                {last.promptTokens ? ` · ${n(last.promptTokens)} token` : ''}{last.ok ? '' : ' · 失敗'}。那次含記憶宮殿召回和當時的實時資訊，所以會跟上面差一些。
                            </p>
                        )}
                        <p className="mt-3 text-[11px] leading-relaxed text-slate-400">
                            沒算進來的：{SCENE_EXCLUDED[scene]}
                            {insight.presetActive && PRESET_NOTE[scene] ? ` ${PRESET_NOTE[scene]}，預設自己的條目算在「其他」。` : ''}
                        </p>
                    </div>

                    {/* 各大類 */}
                    <div className="space-y-2">
                        {insight.groups.map(g => {
                            const isOpen = !!open[g.key];
                            return (
                                <div key={g.key} className="rounded-2xl bg-white shadow-sm">
                                    <button type="button" onClick={() => setOpen(o => ({ ...o, [g.key]: !o[g.key] }))} className="w-full px-4 py-3 text-left">
                                        <div className="flex items-baseline justify-between gap-2">
                                            <span className="flex min-w-0 items-center gap-1.5 text-[14px] font-bold text-slate-700">
                                                {isOpen ? <CaretDown size={12} className="text-slate-400" /> : <CaretRight size={12} className="text-slate-400" />}
                                                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: GROUP_COLOR[g.key] }} />
                                                <span className="truncate">{g.label}</span>
                                            </span>
                                            <span className="shrink-0 font-mono text-[12px] text-slate-500">{n(g.chars)} 字 · {pctLabel(g.chars, total)}</span>
                                        </div>
                                        <div className="mt-2 h-1 overflow-hidden rounded-full bg-slate-100">
                                            <div className="h-full rounded-full" style={{ width: `${Math.max(pct(g.chars, total), 1)}%`, background: GROUP_COLOR[g.key] }} />
                                        </div>
                                    </button>
                                    {isOpen && (
                                        <div className="border-t border-slate-100 px-4 pb-4 pt-3">
                                            {(g.key === 'task' ? INSIGHT_TASK_NOTES[scene] : INSIGHT_GROUP_NOTES[g.key]) && <p className="mb-3 text-[11.5px] leading-relaxed text-slate-400">{g.key === 'task' ? INSIGHT_TASK_NOTES[scene] : INSIGHT_GROUP_NOTES[g.key]}</p>}
                                            <div className="space-y-1.5">
                                                {g.parts.map(p => (
                                                    <div key={p.key} className="flex items-baseline justify-between gap-3 text-[12.5px]">
                                                        <span className="min-w-0 truncate text-slate-600">{p.label}</span>
                                                        <span className="shrink-0 font-mono text-[11.5px] text-slate-400">{n(p.chars)}</span>
                                                    </div>
                                                ))}
                                            </div>
                                            {g.key === 'history' && <HistoryDetail insight={insight} />}
                                            {GROUP_JUMPS[g.key] && !(g.key === 'history' && insight.history.mode !== 'adaptive') && (
                                                <div className="mt-3 flex flex-wrap gap-2">
                                                    {GROUP_JUMPS[g.key]!.map(([to, label]) => (
                                                        <button key={to} type="button" onClick={() => onJump(to)} className="rounded-full bg-slate-100 px-3 py-1.5 text-[12px] font-bold text-slate-600 active:bg-slate-200">{label} ›</button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>

                    {/* 世界書逐條 */}
                    {insight.worldbook.length > 0 && (
                        <div className="rounded-2xl bg-white px-4 py-4 shadow-sm">
                            <div className="flex items-baseline justify-between gap-2">
                                <span className="text-[14px] font-bold text-slate-700">世界書逐條</span>
                                <span className="font-mono text-[11.5px] text-slate-400">
                                    會帶 {insight.worldbook.filter(r => r.counted).length} 條 · 共 {insight.worldbook.length} 條
                                </span>
                            </div>
                            <p className="mt-1 text-[11.5px] leading-relaxed text-slate-400">
                                照最近的{scene === 'group' ? '群聊' : '聊天'}掃關鍵詞，所以下一輪說了別的話，「被觸發」的會換。看機率的條目每一輪抽一次，沒算進總數。{scene === 'group' ? '成員共用的條目放在共享場景裡只帶一次。' : ''}
                            </p>
                            <div className="mt-3 flex gap-1.5">
                                {([['counted', '會帶的'], ['waiting', '等關鍵詞／看機率'], ['all', '全部']] as Array<[BookFilter, string]>).map(([f, label]) => (
                                    <button key={f} type="button" onClick={() => { setBookFilter(f); setBookLimit(30); }}
                                        className={`rounded-full px-3 py-1 text-[12px] font-bold ${bookFilter === f ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-500'}`}>{label}</button>
                                ))}
                            </div>
                            <div className="mt-3 divide-y divide-slate-100">
                                {books.slice(0, bookLimit).map(r => (
                                    <div key={r.id} className="flex items-start justify-between gap-3 py-2.5">
                                        <div className="min-w-0">
                                            <div className="truncate text-[13px] text-slate-700">{r.title}</div>
                                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10.5px]">
                                                <span className={`rounded-full px-2 py-0.5 ${STATUS_STYLE[r.status]}`}>{WORLDBOOK_STATUS_LABELS[r.status]}{r.status === 'chance' ? ` ${r.probability}%` : ''}</span>
                                                <span className="text-slate-400">{WORLDBOOK_POSITION_LABELS[(r.position ?? 1) as keyof typeof WORLDBOOK_POSITION_LABELS] || ''}</span>
                                                {r.category && <span className="truncate text-slate-400">· {r.category}</span>}
                                                {r.global && <span className="rounded-full bg-sky-50 px-2 py-0.5 text-sky-600">全局</span>}
                                            </div>
                                        </div>
                                        <span className={`shrink-0 font-mono text-[11.5px] ${r.counted ? 'text-slate-500' : 'text-slate-300'}`}>{n(r.chars)}</span>
                                    </div>
                                ))}
                                {books.length === 0 && <p className="py-4 text-center text-[12px] text-slate-400">這一類沒有條目</p>}
                            </div>
                            {books.length > bookLimit && (
                                <button type="button" onClick={() => setBookLimit(l => l + 50)} className="mt-2 w-full rounded-xl bg-slate-50 py-2 text-[12px] font-bold text-slate-500">再看 {Math.min(50, books.length - bookLimit)} 條</button>
                            )}
                            <button type="button" onClick={() => onJump('worldbook')} className="mt-3 rounded-full bg-slate-100 px-3 py-1.5 text-[12px] font-bold text-slate-600 active:bg-slate-200">去世界書 App 改 ›</button>
                        </div>
                    )}
                </>
            )}
        </section>
    );
};

/** 聊天記錄：讀到哪、照什麼範圍、從哪些地方來 */
const HistoryDetail: React.FC<{ insight: ContextInsight }> = ({ insight }) => {
    const h = insight.history;
    const range = h.note ? `${h.note}。` : h.mode === 'adaptive'
        ? (h.hwm > 0 ? `跟著記憶宮殿的整理水位：只讀已經整理進記憶以後的 ${n(h.count)} 則。整理一次，這段就會變短。` : `跟著記憶宮殿的整理水位，但還沒整理過，所以從第一則讀到現在，共 ${n(h.count)} 則。`)
        : `照你設的條數：最近 ${n(h.count)} 則（在聊天設定裡改）。`;
    return (
        <div className="mt-3 space-y-2">
            <p className="text-[11.5px] leading-relaxed text-slate-500">
                {range}{h.userStartMessageId ? ' 你在聊天裡設了「從這則開始讀」，前面的不帶。' : ''}
            </p>
            {h.sources.length > 1 && (
                <div className="space-y-1.5">
                    {h.sources.map(s => (
                        <div key={s.label}>
                            <div className="flex items-baseline justify-between text-[12px]">
                                <span className="text-slate-600">{s.label} <span className="text-slate-400">{n(s.count)} 則</span></span>
                                <span className="font-mono text-[11px] text-slate-400">約 {n(s.chars)} 字</span>
                            </div>
                            <div className="mt-1 h-1 overflow-hidden rounded-full bg-slate-100">
                                <div className="h-full rounded-full bg-orange-300" style={{ width: `${Math.max(pct(s.chars, h.chars), 1)}%` }} />
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

export default ContextInsightPanel;
