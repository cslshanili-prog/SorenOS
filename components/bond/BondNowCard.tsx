/**
 * 首頁的「他們現在／我們現在」（Liora 2026-11-28）：一張可以收起的卡，取代以前散在首頁下方的
 * 此刻的我們／他們、親近與信任、近來、他們怎麼看對方、故事走到哪了。
 * 由上到下：數值條（好感、親近、信任、自訂好感）→ 首字放大的一段概覽 → 兩人各寫的一段 → 眼中的對方 → 帶圖示的事實列表 → 開關。
 * 收起與否只是這台裝置的偏好（localStorage，讀不到就展開）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
    ArrowsClockwise, BookOpen, CalendarHeart, CaretDown, EnvelopeSimple, Eye, Gift, HandHeart, Handshake, Heart, Key, PencilSimple,
    ShieldCheck, Sparkle, UsersThree, type Icon,
} from '@phosphor-icons/react';
import type { APIConfig, BondEntry, BondRecord, CharacterCustomMeter, CharacterProfile, GroupProfile } from '../../types';
import type { ResolvedSpace } from './space';
import { BondAvatar, BusyIcon } from './bondUi';
import { DB } from '../../utils/db';
import { useAffinityRecordById } from '../affinity/useAffinity';
import { affinityIdForLine, affinityIdForPair } from '../../utils/affinity/registry';
import { AffinityRecordsPage } from '../affinity/AffinityRecordsPage';
import { openHurts } from '../../utils/affinity/engine';
import { stageLabel } from '../../utils/affinity/view';
import { overviewStale, storyChapters } from '../../utils/bond/story';
import { runOverview } from './storyRun';
import { updateBond } from '../../utils/bond/store';
import type { TimelineItem } from '../../utils/bond/timeline';
import { trackEvent } from '../../utils/analytics';

const collapseKey = (id: string) => `bond_now_collapsed_${id}`;
const readCollapsed = (id: string): boolean => { try { return localStorage.getItem(collapseKey(id)) === '1'; } catch { return false; } };
const writeCollapsed = (id: string, v: boolean) => { try { if (v) localStorage.setItem(collapseKey(id), '1'); else localStorage.removeItem(collapseKey(id)); } catch { /* 存不了就算了 */ } };

interface Stat { key: string; icon: Icon; label: string; value: number; min: number; max: number; note?: string; /** 不顯示數字、改顯示這句（還沒判定） */ text?: string }

/** 一條數值：圖示、名稱、條、數字（雙向的從中間長） */
const StatBar: React.FC<{ s: Stat }> = ({ s }) => {
    const bipolar = s.min < 0;
    const pct = Math.max(0, Math.min(100, ((s.value - s.min) / (s.max - s.min)) * 100));
    return (
        <div>
            <div className="flex items-center gap-2.5">
                <s.icon size={16} weight="duotone" className="shrink-0 text-[var(--bond-accent)]" />
                <span className="min-w-0 flex-1 truncate text-[12.5px] text-[var(--bond-ink-2)]">{s.label}</span>
                <span className="shrink-0 text-[12.5px] tabular-nums text-[var(--bond-ink)]">{s.text ?? s.value}{s.note ? <span className="ml-1 text-[11px] text-[var(--bond-muted)]">{s.note}</span> : null}</span>
            </div>
            <div className="mt-1.5 ml-[26px] relative h-[6px] rounded-full bg-[var(--bond-track)] overflow-hidden">
                {bipolar ? (
                    <span className="absolute inset-y-0 rounded-full bg-[var(--bond-accent)]"
                        style={pct >= 50 ? { left: '50%', width: `${pct - 50}%` } : { left: `${pct}%`, width: `${50 - pct}%`, opacity: 0.55 }} />
                ) : (
                    <span className="absolute inset-y-0 left-0 rounded-full bg-[var(--bond-accent)]" style={{ width: `${Math.max(2, pct)}%` }} />
                )}
                {bipolar && <span className="absolute inset-y-0 left-1/2 w-px bg-[var(--bond-card)]" />}
            </div>
        </div>
    );
};

const meterStat = (m: CharacterCustomMeter): Stat => ({
    key: `m:${m.id}`, icon: Heart, label: m.title, value: m.value!, min: m.range === 'bipolar' ? -100 : 0, max: 100, ...(m.statusNote ? { note: m.statusNote.slice(0, 14) } : {}),
});

export const BondNowCard: React.FC<{
    space: ResolvedSpace;
    bond: BondRecord;
    onBond: (b: BondRecord) => void;
    apiConfig: APIConfig;
    entries: BondEntry[];
    timelineItems: TimelineItem[];
    /** 主視覺那個天數（null＝沒起點） */
    counter: { label: string; days: number | null };
    /** 一位寫「此刻的…」（persona：角色；pair：左或右那位） */
    onWrite: (who: 'char' | 'other') => void;
    writing: string | null;
    /** persona：改我眼中的我們 */
    onEditMine?: () => void;
    /** persona：好感度的紀錄頁（親近與信任現在讀好感度，plans/affinity.md 第 12 節） */
    onOpenFeeling?: () => void;
    addToast: (m: string, t?: 'success' | 'error' | 'info') => void;
}> = ({ space, bond, onBond, apiConfig, entries, timelineItems, counter, onWrite, writing, onEditMine, onOpenFeeling, addToast }) => {
    const isPair = space.kind === 'pair';
    const aff = useAffinityRecordById(isPair ? undefined : affinityIdForLine(space.id));
    // 角色之間：兩個方向各一筆好感度（plans/affinity.md 13.3）；沒建檔的方向照舊讀手機聯絡人的好感
    const affAB = useAffinityRecordById(isPair && space.other ? affinityIdForPair(space.char.id, space.other.id) : undefined);
    const affBA = useAffinityRecordById(isPair && space.other ? affinityIdForPair(space.other.id, space.char.id) : undefined);
    const [pairPage, setPairPage] = useState<{ from: CharacterProfile; to: CharacterProfile } | null>(null);
    const [collapsed, setCollapsed] = useState(() => readCollapsed(space.id));
    const [groups, setGroups] = useState<GroupProfile[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    useEffect(() => { setCollapsed(readCollapsed(space.id)); }, [space.id]);
    useEffect(() => {
        if (!isPair) return;
        let alive = true;
        DB.getGroups().then(g => { if (alive) setGroups(g); }).catch(() => undefined);
        return () => { alive = false; };
    }, [isPair]);
    const toggle = () => setCollapsed(c => { writeCollapsed(space.id, !c); return !c; });

    const contactAffinity = (from: CharacterProfile, toId: string) => from.phoneState?.contacts?.find(c => c.linkedCharId === toId)?.affinity;

    // 數值條
    const stats = useMemo<Stat[]>(() => {
        if (isPair) {
            const a = space.char, b = space.other!;
            return ([[a, b, affAB], [b, a, affBA]] as const).flatMap(([from, to, rec]) => {
                const st = rec?.start ? rec.state : undefined;
                if (st) return [{ key: `aff:${from.id}`, icon: Heart, label: `${from.name} 對 ${to.name} 的好感`, value: Math.round(st.actual), min: -100, max: 100, note: stageLabel(st.stage) }];
                const v = contactAffinity(from, to.id);
                return typeof v === 'number' ? [{ key: `aff:${from.id}`, icon: Heart, label: `${from.name} 對 ${to.name} 的好感`, value: v, min: -100, max: 100 }] : [];
            });
        }
        const out: Stat[] = [];
        // 親近＝實際好感、信任＝六維的信任（好感度第 3 批）
        const st = aff?.state;
        if (st) {
            out.push({ key: 'closeness', icon: HandHeart, label: `${space.rightName}對你的親近`, value: Math.round(st.actual), min: -100, max: 100, note: stageLabel(st.stage) });
            const t = st.dims.trust;
            out.push({ key: 'trust', icon: ShieldCheck, label: `${space.rightName}對你的信任`, value: t.judged ? Math.round(t.value) : 0, min: -100, max: 100, ...(t.judged ? {} : { text: '未判定' }) });
        }
        for (const m of space.view?.affinities || []) if (typeof m.value === 'number') out.push(meterStat(m));
        return out;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isPair, space, aff, affAB, affBA]);
    const textMeters = !isPair ? (space.view?.affinities || []).filter(m => typeof m.value !== 'number' && m.content) : [];
    const hurts = !isPair ? openHurts(aff?.state) : [];
    const pairHurts = isPair && space.other ? ([[space.char, affAB], [space.other, affBA]] as const)
        .flatMap(([from, rec]) => openHurts(rec?.state).map(h => `${from.name}：${h.fact}`)) : [];

    // 概覽：pair 是讀者視角的「故事走到哪了」；persona 是 TA 寫的此刻的我們
    const charText = bond.ourNow?.char?.text;
    const otherText = isPair ? bond.ourNow?.other?.text : bond.ourNow?.user?.text;
    const overview = isPair ? bond.pairOverview?.text : charText;
    const stale = isPair && overviewStale(bond.pairOverview, entries);
    const chapters = useMemo(() => storyChapters(entries), [entries]);

    const refreshOverview = async () => {
        setRefreshing(true);
        try {
            const out = await runOverview(space, apiConfig, timelineItems, entries);
            const chapter = chapters.at(-1)?.story?.chapter || 0;
            onBond(await updateBond(space.id, b => ({ ...b, pairOverview: { text: out, at: Date.now(), chapter }, updatedAt: Date.now() })));
            trackEvent('更新关系概览', {});
        } catch (e: any) {
            addToast(e?.message || '這次沒寫出來', 'error');
        } finally {
            setRefreshing(false);
        }
    };

    // 事實列表
    const facts = useMemo(() => {
        const pub = entries.filter(e => e.status === 'published');
        const gifts = pub.filter(e => e.kind === 'gift' && e.gift && (e.gift.state === 'given' || e.gift.state === 'bought'));
        const shared = gifts.filter(e => e.gift!.shared).length;
        const letters = pub.filter(e => e.kind === 'letter' && e.letter?.sentAt).length;
        const promises = pub.filter(e => e.kind === 'promise' && e.promise && (e.promise.state === 'active' || e.promise.state === 'done')).length;
        const habits = pub.filter(e => e.kind === 'habit' && e.habit && e.habit.state === 'active').length;
        const milestones = pub.filter(e => e.kind === 'milestone').length;
        const both = isPair ? groups.filter(g => g.members.includes(space.char.id) && g.members.includes(space.other!.id)) : [];
        const rows: Array<{ icon: Icon; text: string }> = [];
        if (counter.days !== null) rows.push({ icon: CalendarHeart, text: `${counter.label}第 ${counter.days} 天` });
        if (timelineItems.length) rows.push({ icon: Sparkle, text: `拾光 ${timelineItems.length} 件${milestones ? `・里程碑 ${milestones}` : ''}` });
        if (isPair && chapters.length) rows.push({ icon: BookOpen, text: `故事 ${chapters.length} 章` });
        if (gifts.length - shared) rows.push({ icon: Gift, text: `互送的禮物 ${gifts.length - shared} 件` });
        if (shared) rows.push({ icon: Key, text: `共同的物品 ${shared} 件` });
        if (letters) rows.push({ icon: EnvelopeSimple, text: `信 ${letters} 封` });
        if (promises || habits) rows.push({ icon: Handshake, text: [promises ? `約定 ${promises}` : '', habits ? `默契 ${habits}` : ''].filter(Boolean).join('・') });
        if (both.length) rows.push({ icon: UsersThree, text: `同在 ${both.length} 個群：${both.slice(0, 2).map(g => g.name).join('、')}${both.length > 2 ? '…' : ''}` });
        return rows;
    }, [entries, groups, isPair, space, counter, timelineItems.length, chapters.length]);

    const pairViews = isPair ? [
        { from: space.char, to: space.other!, desc: space.char.relationships?.find(r => r.targetId === space.other!.id)?.description },
        { from: space.other!, to: space.char, desc: space.other!.relationships?.find(r => r.targetId === space.char.id)?.description },
    ] : [];

    // 收起時的一行摘要
    const summary = [
        ...stats.slice(0, 2).map(s => `${isPair ? s.label.split(' 對 ')[0] : s.label.replace(`${space.rightName}對你的`, '')} ${s.text ?? s.value}`),
        ...(isPair && chapters.length ? [`故事 ${chapters.length} 章`] : []),
    ].join(' · ');

    const writeBtn = (who: 'char' | 'other', has: boolean) => (
        <button type="button" className="mt-1.5 inline-flex items-center gap-1 text-[11.5px] text-[var(--bond-accent)] disabled:opacity-40" disabled={!!writing} onClick={() => onWrite(who)}>
            <BusyIcon busy={writing === who} icon={Sparkle} size={12} />{writing === who ? '寫著…' : has ? '讓 TA 重寫' : '讓 TA 寫'}
        </button>
    );

    return (
        <section className="bond-panel overflow-hidden">
            <button type="button" onClick={toggle} aria-expanded={!collapsed} className="w-full px-5 py-4 flex items-center gap-3 text-left">
                <span className="grid place-items-center h-8 w-8 shrink-0 rounded-full bg-[var(--bond-block-blush)] text-[var(--bond-accent)]"><Heart size={16} weight="fill" /></span>
                <span className="min-w-0 flex-1">
                    <span className="block bond-serif text-[16px] font-semibold">{isPair ? '他們現在' : '我們現在'}</span>
                    {collapsed && summary && <span className="block mt-0.5 text-[11.5px] text-[var(--bond-muted)] truncate">{summary}</span>}
                </span>
                <CaretDown size={16} className={`shrink-0 text-[var(--bond-muted)] transition-transform ${collapsed ? '' : 'rotate-180'}`} />
            </button>
            {!collapsed && (
                <div className="px-5 pb-5 space-y-5">
                    {/* 數值條 */}
                    {stats.length > 0 && <div className="space-y-3">{stats.map(s => <StatBar key={s.key} s={s} />)}</div>}
                    {!isPair && !aff?.state && onOpenFeeling && (
                        <button type="button" onClick={onOpenFeeling} className="text-[12px] text-[var(--bond-muted)] underline underline-offset-4 decoration-[var(--bond-line)]">
                            {space.rightName}對你的好感還沒建檔——去看看
                        </button>
                    )}
                    {hurts.length > 0 && <div className="text-[11.5px] text-[var(--bond-accent)]">還有沒修好的事：{hurts.map(h => h.fact).join('；')}</div>}
                    {pairHurts.length > 0 && <div className="text-[11.5px] text-[var(--bond-accent)]">還有沒修好的事：{pairHurts.join('；')}</div>}
                    {isPair && space.other && (affAB?.start || affBA?.start) && (
                        <div className="-mt-2 flex flex-wrap gap-x-4 gap-y-1">
                            {([[space.char, space.other, affAB], [space.other, space.char, affBA]] as const).filter(([, , r]) => r?.start).map(([from, to]) => (
                                <button key={from.id} type="button" onClick={() => setPairPage({ from, to })} className="text-[11.5px] text-[var(--bond-ink-2)]">{from.name} 的好感度紀錄 ›</button>
                            ))}
                        </div>
                    )}
                    {!isPair && aff?.state && onOpenFeeling && (
                        <button type="button" onClick={onOpenFeeling} className="-mt-2 text-[11.5px] text-[var(--bond-ink-2)]">好感度的紀錄 ›</button>
                    )}

                    {/* 概覽（首字放大） */}
                    <div className={stats.length ? 'pt-4 border-t bond-hair' : ''}>
                        <div className="flex items-center justify-between gap-3 mb-2">
                            <span className={`text-[11.5px] text-[var(--bond-muted)] ${isPair ? 'tracking-[0.2em]' : ''}`}>{isPair ? '故事走到哪了' : `${space.char.name} 寫的`}</span>
                            {isPair ? (
                                <button type="button" disabled={refreshing} onClick={() => void refreshOverview()} className="inline-flex items-center gap-1 text-[11.5px] text-[var(--bond-accent)] disabled:opacity-40">
                                    <ArrowsClockwise size={12} className={refreshing ? 'animate-spin' : ''} />{refreshing ? '寫著…' : overview ? '更新' : '寫一段'}
                                </button>
                            ) : writeBtn('char', !!charText)}
                        </div>
                        {overview
                            ? <p className="bond-serif bond-dropcap text-[14.5px] leading-[1.9] text-[var(--bond-ink)] whitespace-pre-wrap">{overview}</p>
                            : <p className="text-[12.5px] text-[var(--bond-muted)]">{isPair ? '按「寫一段」，用讀者的口吻寫一段他們現在怎麼樣了。' : '還沒寫。'}</p>}
                        {stale && <div className="mt-1.5 text-[11px] text-[var(--bond-accent)]">有新章節，可以更新。</div>}
                    </div>

                    {/* 兩人各寫的一段 */}
                    {isPair ? (
                        <div className="pt-4 border-t bond-hair space-y-4">
                            <div className="text-[11.5px] tracking-[0.2em] text-[var(--bond-muted)]">此刻的他們</div>
                            {([['char', space.char, charText], ['other', space.other!, otherText]] as const).map(([who, c, t]) => (
                                <div key={who} className="flex gap-3">
                                    <BondAvatar value={c.avatar} name={c.name} size={30} />
                                    <div className="min-w-0 flex-1">
                                        <div className="text-[11.5px] text-[var(--bond-muted)]">{c.name} 寫的</div>
                                        {t ? <p className="mt-0.5 bond-serif text-[13.5px] leading-[1.85] whitespace-pre-wrap">{t}</p> : <p className="mt-0.5 text-[12.5px] text-[var(--bond-muted)]">還沒寫。</p>}
                                        {writeBtn(who, !!t)}
                                    </div>
                                </div>
                            ))}
                        </div>
                    ) : (
                        <div className="pt-4 border-t bond-hair">
                            <div className="flex items-center justify-between gap-3 mb-1.5">
                                <span className="text-[11.5px] tracking-[0.2em] text-[var(--bond-muted)]">我眼中的我們</span>
                                {onEditMine && (
                                    <button type="button" className="inline-flex items-center gap-1 text-[11.5px] text-[var(--bond-accent)]" onClick={onEditMine}>
                                        <PencilSimple size={12} />{otherText ? '改一改' : '寫一段'}
                                    </button>
                                )}
                            </div>
                            {otherText ? <p className="bond-serif text-[13.5px] leading-[1.85] whitespace-pre-wrap">{otherText}</p> : <p className="text-[12.5px] text-[var(--bond-muted)]">寫一段你眼中的你們，TA 看得到。</p>}
                        </div>
                    )}

                    {/* 眼中的對方（pair）／自訂心聲（persona） */}
                    {isPair && (
                        <div className="pt-4 border-t bond-hair space-y-3">
                            <div className="text-[11.5px] tracking-[0.2em] text-[var(--bond-muted)]">怎麼看對方</div>
                            {pairViews.map(v => (
                                <div key={v.from.id} className="flex gap-2.5 text-[13px] leading-relaxed">
                                    <Eye size={15} className="mt-[3px] shrink-0 text-[var(--bond-accent)]" />
                                    <span className="min-w-0"><span className="bond-serif">{v.from.name}</span><span className="text-[var(--bond-muted)]"> 眼中的 {v.to.name}：</span>{v.desc || <span className="text-[var(--bond-muted)]">沒寫</span>}</span>
                                </div>
                            ))}
                        </div>
                    )}
                    {textMeters.length > 0 && (
                        <div className="pt-4 border-t bond-hair space-y-2.5">
                            <div className="text-[11.5px] tracking-[0.2em] text-[var(--bond-muted)]">近來</div>
                            {textMeters.map(m => (
                                <div key={m.id} className="text-[13px] leading-relaxed"><span className="text-[var(--bond-ink-2)]">{m.title}：</span>{m.content!.slice(0, 80)}</div>
                            ))}
                        </div>
                    )}

                    {/* 事實列表 */}
                    {facts.length > 0 && (
                        <div className="pt-4 border-t bond-hair grid grid-cols-1 gap-2.5">
                            {facts.map((f, i) => (
                                <div key={i} className="flex items-center gap-2.5 text-[12.5px] text-[var(--bond-ink-2)]">
                                    <f.icon size={16} weight="duotone" className="shrink-0 text-[var(--bond-accent)]" />
                                    <span className="min-w-0 truncate">{f.text}</span>
                                </div>
                            ))}
                        </div>
                    )}

                    {isPair && (
                        <label className="flex items-center justify-between gap-3 pt-4 border-t bond-hair">
                            <span className="text-[12px] text-[var(--bond-ink-2)]">他們私下聊了一大段、或存下一章故事時，各自留一篇日記</span>
                            <input type="checkbox" className="h-4 w-4 accent-[var(--bond-accent)]" checked={bond.pairAutoDiary !== false}
                                onChange={async () => onBond(await updateBond(space.id, b => ({ ...b, pairAutoDiary: b.pairAutoDiary === false })))} />
                        </label>
                    )}
                </div>
            )}
            {pairPage && (
                <AffinityRecordsPage char={pairPage.from} toChar={pairPage.to} otherName={pairPage.to.name} onClose={() => setPairPage(null)} from="bond" />
            )}
        </section>
    );
};
