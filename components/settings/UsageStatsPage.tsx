/**
 * 設定 →「使用情況」全螢幕頁（plans/year-review.md 第 1 批）。兩個分頁：統計、存儲用量。
 * 統計的資料來自 utils/usageStats.ts：先顯示上次存下的結果，同時背景核對刷新；排行在 utils/usageRanking.ts。
 * 只算這台設備上現有的紀錄，不上傳、不跟別人比。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CaretLeft } from '@phosphor-icons/react';
import { useOS } from '../../context/OSContext';
import { trackEvent } from '../../utils/analytics';
import {
    readCachedUsageStats, readFeatureCounts, refreshUsageStats, storyHostMap, summarizeUsage,
    type FeatureCount, type FeatureCounts, type UsageStats,
} from '../../utils/usageStats';
import { buildPairRanking, buildUsageRanking } from '../../utils/usageRanking';
import StorageUsagePanel from './StorageUsagePanel';
import UsageLoading from './UsageLoading';

export type UsageTab = 'stats' | 'storage';
const PAGE_TABS: { id: UsageTab; label: string }[] = [{ id: 'stats', label: '統計' }, { id: 'storage', label: '存儲用量' }];
/** 全部時間，或某一年 */
type Range = 'all' | number;
/** 排行先列的名次 */
const RANKING_PREVIEW = 5;

const formatNumber = (n: number) => n.toLocaleString('zh-TW');
const formatDate = (timestamp: number) => new Date(timestamp).toLocaleDateString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric' });
const formatDay = (dateKey: string) => {
    const [y, m, d] = dateKey.split('-').map(Number);
    return `${y} 年 ${m} 月 ${d} 日`;
};
const formatClock = (timestamp: number) => new Date(timestamp).toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
const countText = (n: number, unit: string) => (n > 0 ? `${formatNumber(n)} ${unit}` : '還沒有');
const durationText = (seconds: number) => {
    if (seconds <= 0) return '';
    const h = Math.floor(seconds / 3600);
    const m = Math.round((seconds % 3600) / 60);
    return h > 0 ? `${h} 小時${m ? ` ${m} 分鐘` : ''}` : `${Math.max(1, m)} 分鐘`;
};

const Card: React.FC<{ title?: string; children: React.ReactNode }> = ({ title, children }) => (
    <section className="rounded-3xl border border-slate-200/80 bg-[#fffefe] p-5 shadow-[0_8px_24px_rgba(15,23,42,0.05)]">
        {title && <h3 className="mb-3 text-sm font-semibold tracking-wider text-slate-600">{title}</h3>}
        {children}
    </section>
);

export default function UsageStatsPage({ initialTab, onClose }: { initialTab: UsageTab; onClose: () => void }) {
    const [tab, setTab] = useState<UsageTab>(initialTab);
    // 統計要掃訊息表，第一次切到「統計」才開始算；算過就留著，切回來時間範圍不重設
    const [statsShown, setStatsShown] = useState(initialTab === 'stats');
    const selectTab = (id: UsageTab) => { setTab(id); if (id === 'stats') setStatsShown(true); };
    return (
        <div className="fixed inset-0 z-[70] flex flex-col bg-slate-50" role="dialog" aria-label="使用情況">
            <div className="shrink-0 flex items-center gap-2 border-b border-slate-200 bg-white px-3 pb-3" style={{ paddingTop: 'max(calc(var(--safe-top, 0px) + 12px), 34px)' }}>
                <button type="button" onClick={onClose} className="h-9 w-9 grid place-items-center rounded-full text-slate-600 active:bg-slate-100" aria-label="返回"><CaretLeft size={20} /></button>
                <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-800">使用情況</div>
                    <div className="text-[11px] text-slate-400">只算這台設備上現有的紀錄</div>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 space-y-5" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 24px)' }}>
                <div role="tablist" aria-label="使用情況" className="flex gap-1 rounded-2xl border border-slate-200 bg-slate-100/80 p-1">
                    {PAGE_TABS.map(item => <button key={item.id} type="button" role="tab" id={`usage-tab-${item.id}`} aria-controls={`usage-panel-${item.id}`}
                        aria-selected={tab === item.id} tabIndex={tab === item.id ? 0 : -1} onClick={() => selectTab(item.id)}
                        onKeyDown={event => {
                            // 只有兩個分頁，左右方向鍵都是換到另一個
                            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
                            event.preventDefault();
                            const other = PAGE_TABS.find(t => t.id !== item.id)!.id;
                            selectTab(other);
                            document.getElementById(`usage-tab-${other}`)?.focus({ preventScroll: true });
                        }}
                        className={`flex-1 rounded-xl py-2.5 text-sm font-bold transition-all ${tab === item.id ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 active:bg-white/60'}`}>{item.label}</button>)}
                </div>
                {statsShown && <div role="tabpanel" id="usage-panel-stats" aria-labelledby="usage-tab-stats" hidden={tab !== 'stats'}><UsageStatsTab /></div>}
                {tab === 'storage' && <div role="tabpanel" id="usage-panel-storage" aria-labelledby="usage-tab-storage">
                    <Card><StorageUsagePanel /></Card>
                </div>}
            </div>
        </div>
    );
}

function UsageStatsTab() {
    const { characters, groups } = useOS();
    const [range, setRange] = useState<Range>('all');
    const [stats, setStats] = useState<UsageStats | null>(null);
    const [statsFailed, setStatsFailed] = useState(false);
    const [features, setFeatures] = useState<Partial<FeatureCounts> | null>(null);
    const [featuresFailed, setFeaturesFailed] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [progress, setProgress] = useState<{ read: number; total: number } | null>(null);
    const [showAllRanking, setShowAllRanking] = useState(false);
    const [showAllPairs, setShowAllPairs] = useState(false);
    const alive = useRef(true);

    const refresh = useCallback(async (force: boolean) => {
        setRefreshing(true);
        setStatsFailed(false);
        setFeaturesFailed(false);
        // 其餘幾張表另外讀，讀不出來只影響那幾項
        readFeatureCounts()
            .then(counts => {
                if (!alive.current) return;
                const ok: Partial<FeatureCounts> = {};
                let failed = false;
                for (const [key, value] of Object.entries(counts) as [keyof FeatureCounts, FeatureCount | null][]) {
                    if (value) ok[key] = value; else failed = true;
                }
                setFeatures(ok);
                setFeaturesFailed(failed);
            })
            .catch(() => { if (alive.current) setFeaturesFailed(true); });
        try {
            const { stats: next } = await refreshUsageStats({ force, onProgress: p => { if (alive.current) setProgress(p); } });
            if (alive.current) setStats(next);
        } catch {
            if (alive.current) setStatsFailed(true);
        } finally {
            if (alive.current) { setRefreshing(false); setProgress(null); }
        }
    }, []);

    useEffect(() => {
        alive.current = true;
        // 快取先頂上；背景刷新要是先回來了，就不拿舊快取蓋掉它
        readCachedUsageStats()
            .then(cached => { if (alive.current && cached) setStats(current => current ?? cached); })
            .catch(() => {});
        void refresh(false);
        return () => { alive.current = false; };
    }, [refresh]);

    const thisYear = new Date().getFullYear();
    const storyHost = useMemo(() => storyHostMap(characters), [characters]);
    const summary = useMemo(() => (stats ? summarizeUsage(stats, range, { storyHost }) : null), [stats, range, storyHost]);
    // 有紀錄的年份各一個選項，今年一定在；年份多了左右滑
    const years = useMemo(() => [...new Set([thisYear, ...(summary?.years ?? [])])].sort((a, b) => b - a), [summary, thisYear]);
    const ranking = useMemo(() => (summary ? buildUsageRanking(summary.objects, characters, groups) : []), [summary, characters, groups]);
    const pairRanking = useMemo(() => (summary ? buildPairRanking(summary.pairs, characters) : []), [summary, characters]);
    const topMessages = ranking[0]?.messages || 1;
    const topPair = pairRanking[0]?.messages || 1;
    const visibleRanking = showAllRanking ? ranking : ranking.slice(0, RANKING_PREVIEW);
    const visiblePairs = showAllPairs ? pairRanking : pairRanking.slice(0, RANKING_PREVIEW);
    const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.read / progress.total) * 100)) : null;

    const selectRange = (next: Range) => {
        if (next === range) return;
        trackEvent('切换使用情况时间范围', { 范围: next === 'all' ? '全部时间' : next === thisYear ? '今年' : '往年' });
        setRange(next);
    };

    /** 分不了年的表選了某一年也給總數，並標出是全部時間的數 */
    const featureValue = (count: FeatureCount | undefined) => {
        if (!count) return { value: null, allTime: false };
        if (range === 'all') return { value: count.total, allTime: false };
        if (!count.byYear) return { value: count.total, allTime: true };
        return { value: count.byYear[range] ?? 0, allTime: false };
    };
    const callNote = summary && summary.callSeconds > 0 ? `共 ${durationText(summary.callSeconds)}` : '';
    const featureRows: { label: string; unit: string; value: number | null; allTime?: boolean; note?: string }[] = [
        { label: '見面', unit: '場', value: summary ? summary.encounters : null },
        { label: '電話', unit: '通', value: summary ? summary.calls : null, note: callNote },
        { label: '群聊', unit: '則', value: summary ? summary.categories.group : null },
        { label: '角色私聊', unit: '則', value: summary ? summary.pairMessages : null },
        { label: '記憶宮殿', unit: '條記憶', ...featureValue(features?.palaceMemories) },
        { label: '記事牆', unit: '條', ...featureValue(features?.memos) },
        { label: '日記', unit: '篇', ...featureValue(features?.diaries) },
        { label: '資料庫', unit: '張', ...featureValue(features?.gallery) },
        { label: '記帳', unit: '筆', ...featureValue(features?.bankTransactions) },
        { label: '寫歌', unit: '首', ...featureValue(features?.songs) },
        { label: '朋友圈', unit: '則動態', ...featureValue(features?.momentPosts) },
        { label: '紀念日', unit: '個', ...featureValue(features?.anniversaries) },
        { label: '羈絆空間', unit: '個開著', ...featureValue(features?.bondSpaces) },
    ];

    // 最忙的一天字比較長，自己佔一整行
    const overview: { label: string; value: string; wide?: boolean }[] | null = summary && [
        { label: '訊息', value: countText(summary.messages, '則') },
        { label: '字數', value: countText(summary.userChars + summary.assistantChars, '字') },
        { label: '聊天天數', value: countText(summary.chatDays, '天') },
        { label: '最長連續', value: countText(summary.longestStreak, '天') },
        { label: '最忙的一天', value: summary.busiestDay ? `${formatDay(summary.busiestDay.date)} · ${formatNumber(summary.busiestDay.messages)} 則` : '還沒有', wide: true },
        { label: '最晚的一次', value: summary.latestNight ? `${formatDate(summary.latestNight.timestamp)} ${formatClock(summary.latestNight.timestamp)}` : '沒熬過夜' },
        { label: range === 'all' ? '第一次說話' : '這一年第一次說話', value: summary.firstUserMessageAt === null ? '還沒有' : formatDate(summary.firstUserMessageAt) },
    ];

    return <div className="space-y-5">
        <div role="radiogroup" aria-label="時間範圍" className="-mx-1 flex gap-2 overflow-x-auto px-1 no-scrollbar">
            {(['all', ...years] as Range[]).map(item => <button key={item} type="button" role="radio" aria-checked={range === item} onClick={() => selectRange(item)}
                className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-all ${range === item ? 'border-primary bg-primary text-white' : 'border-slate-200 bg-white text-slate-600 active:bg-slate-50'}`}>
                {item === 'all' ? '全部時間' : `${item} 年`}
            </button>)}
        </div>

        {/* 還沒有任何結果時，總覽和排行合成一張卡，顯示進度或失敗 */}
        {!summary && <Card>
            {statsFailed
                ? <p className="py-6 text-center text-xs leading-relaxed text-slate-500">聊天紀錄沒統計成，可以按下面的「重新統計」再試一次。</p>
                : <UsageLoading text="正在統計聊天紀錄">
                    {progress && <>
                        <p className="text-[11px] tabular-nums text-slate-500">{formatNumber(progress.read)} / {formatNumber(progress.total)} 則</p>
                        <div className="h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-slate-100">
                            <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${percent ?? 0}%` }} />
                        </div>
                    </>}
                </UsageLoading>}
        </Card>}

        {overview && <Card title="總覽">
            {statsFailed && <p className="mb-3 text-xs text-slate-500">這次沒更新成，下面是上次統計的結果。</p>}
            <dl className="grid grid-cols-2 gap-2">
                {overview.map(item => <div key={item.label} className={`min-w-0 rounded-xl bg-slate-50 px-3 py-2.5 ${item.wide ? 'col-span-2' : ''}`}>
                    <dt className="text-[11px] text-slate-500">{item.label}</dt>
                    <dd className="mt-0.5 truncate text-sm font-bold tabular-nums text-slate-700">{item.value}</dd>
                </div>)}
            </dl>
        </Card>}

        {summary && <Card title="跟誰聊得最多">
            {ranking.length === 0
                ? <p className="text-xs text-slate-500">{range === 'all' ? '還沒有聊天紀錄' : '這一年還沒有聊天紀錄'}</p>
                : <>
                    <ol className="space-y-3">
                        {visibleRanking.map((row, index) => {
                            const meta = [
                                row.kind === 'group' && '群聊',
                                row.encounters > 0 && `見面 ${formatNumber(row.encounters)} 場`,
                                row.calls > 0 && `電話 ${formatNumber(row.calls)} 通`,
                                row.firstChatAt !== null && `${formatDate(row.firstChatAt)}第一次聊天`,
                            ].filter(Boolean).join(' · ');
                            return <li key={row.key} className="min-w-0">
                                <div className="flex items-baseline gap-2">
                                    <span className="w-5 shrink-0 text-xs tabular-nums text-slate-500">{index + 1}</span>
                                    <span className={`min-w-0 flex-1 truncate text-sm font-semibold ${row.deleted ? 'text-slate-500' : 'text-slate-700'}`}>{row.name}</span>
                                    <span className="shrink-0 text-xs font-bold tabular-nums text-slate-600">{formatNumber(row.messages)} 則</span>
                                </div>
                                <div className="ml-7 mt-1 h-1 overflow-hidden rounded-full bg-slate-100">
                                    <div className="h-full rounded-full bg-primary" style={{ width: `${Math.max(2, (row.messages / topMessages) * 100)}%` }} />
                                </div>
                                {meta && <p className="ml-7 mt-1 truncate text-[11px] text-slate-500">{meta}</p>}
                            </li>;
                        })}
                    </ol>
                    {ranking.length > RANKING_PREVIEW && <button type="button" onClick={() => setShowAllRanking(value => !value)}
                        className="mt-3 w-full rounded-xl bg-slate-100 py-2 text-xs font-bold text-slate-600">
                        {showAllRanking ? '收起' : `看全部 ${ranking.length} 個`}
                    </button>}
                </>}
        </Card>}

        {summary && pairRanking.length > 0 && <Card title="角色之間聊得最多">
            <p className="-mt-1 mb-3 text-[11px] leading-relaxed text-slate-500">角色私聊裡他們自己說的話，不算進上面你聊的則數。</p>
            <ol className="space-y-3">
                {visiblePairs.map((row, index) => <li key={row.pairId} className="min-w-0">
                    <div className="flex items-baseline gap-2">
                        <span className="w-5 shrink-0 text-xs tabular-nums text-slate-500">{index + 1}</span>
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-slate-700">{row.names[0]} × {row.names[1]}</span>
                        <span className="shrink-0 text-xs font-bold tabular-nums text-slate-600">{formatNumber(row.messages)} 則</span>
                    </div>
                    <div className="ml-7 mt-1 h-1 overflow-hidden rounded-full bg-slate-100">
                        <div className="h-full rounded-full bg-primary/60" style={{ width: `${Math.max(2, (row.messages / topPair) * 100)}%` }} />
                    </div>
                </li>)}
            </ol>
            {pairRanking.length > RANKING_PREVIEW && <button type="button" onClick={() => setShowAllPairs(value => !value)}
                className="mt-3 w-full rounded-xl bg-slate-100 py-2 text-xs font-bold text-slate-600">
                {showAllPairs ? '收起' : `看全部 ${pairRanking.length} 對`}
            </button>}
        </Card>}

        <Card title="各功能">
            <dl className="divide-y divide-slate-100">
                {featureRows.map(item => <div key={item.label} className="flex items-baseline justify-between gap-3 py-2">
                    <dt className="text-xs text-slate-600">{item.label}</dt>
                    <dd className="text-right text-xs font-bold tabular-nums text-slate-700">
                        {item.value === null ? <span className="font-normal text-slate-500">—</span> : countText(item.value, item.unit)}
                        {item.note && item.value !== null && item.value > 0 && <span className="ml-1 font-normal text-slate-500">（{item.note}）</span>}
                        {item.allTime && item.value !== null && <span className="ml-1 font-normal text-slate-500">（全部時間）</span>}
                    </dd>
                </div>)}
            </dl>
            {featuresFailed && <p className="mt-2 text-xs leading-relaxed text-slate-500">有幾項沒讀出來（寫「—」的那幾項），可以按「重新統計」再試一次。</p>}
        </Card>

        <button type="button" disabled={refreshing} onClick={() => { trackEvent('重新统计使用情况'); void refresh(true); }}
            className="w-full rounded-xl bg-slate-100 py-3 text-xs font-bold text-slate-600 disabled:opacity-50">
            {refreshing ? `正在統計${percent !== null ? ` ${percent}%` : '…'}` : '重新統計'}
        </button>

        <p className="text-center text-[11px] leading-relaxed text-slate-500">
            只算這台設備上現有的紀錄：刪掉的對話不算，從別處匯入的照紀錄上的時間算。<br />
            隱藏的提示、多人見面裡其他人那份副本、分隔線不算進則數。
        </p>
    </div>;
}
