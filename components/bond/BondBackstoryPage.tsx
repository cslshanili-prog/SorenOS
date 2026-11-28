/**
 * 角色之間「讓 AI 補齊他們的過往」（plans/bond-backstory.md）：全螢幕。
 * 進來先看說明（收下過的能整次撤回）→ 按「開始」叫 AI → 照區塊列出來（預設全勾、每項能改字和日期）→「全部收下」。
 */
import React, { useMemo, useRef, useState } from 'react';
import { ArrowCounterClockwise, Check, Sparkle } from '@phosphor-icons/react';
import type { APIConfig, CharacterProfile } from '../../types';
import type { ResolvedSpace } from './space';
import { BondHeader, SectionLabel } from './bondUi';
import { applyBackstory, prepareBackstory, retractBackstory } from './backstoryRun';
import { BACKSTORY_SECTIONS, DAY_LABEL, type BackstoryItem } from '../../utils/bond/backstory';
import { milestoneLabel, repeatLabel } from '../../utils/bond/pact';
import { ROUTE_LABEL, stageLabel } from '../../utils/bond/routes';
import { trackEvent } from '../../utils/analytics';
import { countBucket } from '../../utils/bond/storyExtract';

type Toast = (m: string, t?: 'success' | 'error' | 'info') => void;

const HINT: Partial<Record<BackstoryItem['kind'], string>> = {
    day: '首頁的天數（相識、交往、結婚）',
    route: '你勾了才改；算「修正設定」，之後可以在路線頁改',
    anniversary: '寫進兩人的行事曆，每年都記得；首頁會顯示下一個',
    milestone: '約定 › 里程碑，也上拾光時間線',
    moment: '拾光時間線，帶日期',
    gift: '珍藏 › 禮物，誰送誰',
    keepsake: '珍藏 › 共同的物品，不算誰送誰',
    letter: '珍藏 › 信件；全文是寄信的那位寫的',
    wish: '約定 › 願望',
    promise: '約定 › 約定，已經成立',
    habit: '約定 › 默契，兩人都認',
    overview: '首頁的「他們現在」',
};

const KIND_TITLE: Record<BackstoryItem['kind'], string> = {
    day: '天數', route: '關係', anniversary: '紀念日', milestone: '里程碑', moment: '片刻',
    gift: '禮物', keepsake: '共同的物品', letter: '信', wish: '願望', promise: '約定', habit: '默契', overview: '他們現在',
};

export const BondBackstoryPage: React.FC<{
    space: ResolvedSpace;
    characters: CharacterProfile[];
    apiConfig: APIConfig;
    onBack: () => void;
    /** 收下或撤回後（重新讀行事曆） */
    onChanged: () => void;
    addToast: Toast;
}> = ({ space, characters, apiConfig, onBack, onChanged, addToast }) => {
    const a = space.char, b = space.other!;
    const [items, setItems] = useState<BackstoryItem[] | null>(null);
    const [checked, setChecked] = useState<Set<string>>(new Set());
    const [failed, setFailed] = useState<string[]>([]);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<'prep' | 'save' | 'retract' | null>(null);
    const abortRef = useRef<AbortController | null>(null);
    const runs = space.bond.backstoryRuns || [];

    const prepare = async () => {
        abortRef.current?.abort();
        const ctrl = new AbortController();
        abortRef.current = ctrl;
        setBusy('prep'); setError(''); setItems(null);
        try {
            const d = await prepareBackstory(space, characters, apiConfig, ctrl.signal);
            if (ctrl.signal.aborted) return;
            setItems(d.items);
            setChecked(new Set(d.items.map(i => i.key)));
            setFailed(d.failed);
            trackEvent('补齐过往', { 动作: '生成', 件数: countBucket(d.items.length) });
        } catch (e: any) {
            if (!ctrl.signal.aborted) setError(e?.message || '這次沒整理出來');
        } finally {
            if (!ctrl.signal.aborted) setBusy(null);
        }
    };

    const save = async () => {
        if (!items) return;
        setBusy('save');
        try {
            const picked = items.filter(i => checked.has(i.key));
            const r = await applyBackstory(space, picked);
            addToast(r.count ? `收下了 ${r.count} 項${r.calendar ? `，${r.calendar} 個紀念日在行事曆` : ''}` : '都沒收', 'success');
            onChanged();
            onBack();
        } catch (e: any) {
            addToast(`沒寫成功：${e?.message || e}`, 'error');
            setBusy(null);
        }
    };

    const retract = async (runId: string) => {
        setBusy('retract');
        try {
            const n = await retractBackstory(space.id, runId);
            addToast(`撤回了 ${n} 項`, 'success');
            onChanged();
        } catch (e: any) {
            addToast(`沒撤回成功：${e?.message || e}`, 'error');
        } finally {
            setBusy(null);
        }
    };

    const leave = () => { abortRef.current?.abort(); onBack(); };
    const patch = (key: string, p: Record<string, unknown>) => setItems(prev => (prev || []).map(i => (i.key === key ? { ...i, ...p } as BackstoryItem : i)));
    const toggle = (key: string) => setChecked(prev => { const next = new Set(prev); if (next.has(key)) next.delete(key); else next.add(key); return next; });
    const nameOf = (side: 'a' | 'b') => (side === 'a' ? a.name : b.name);

    const sections = useMemo(() => BACKSTORY_SECTIONS
        .map(s => ({ ...s, list: (items || []).filter(i => s.kinds.includes(i.kind)) }))
        .filter(s => s.list.length), [items]);

    const tag = (it: BackstoryItem): string => {
        switch (it.kind) {
            case 'day': return DAY_LABEL[it.which];
            case 'route': return `設成${ROUTE_LABEL[it.route]}線・${stageLabel({ route: it.route, stage: it.stage, stageLabel: it.stageLabel })}`;
            case 'milestone': return milestoneLabel(it.what, it.label);
            case 'gift': return `${nameOf(it.from)} 送 ${nameOf(it.from === 'a' ? 'b' : 'a')}${it.occasion ? `・${it.occasion}` : ''}`;
            case 'letter': return `${nameOf(it.from)} 寫給 ${nameOf(it.from === 'a' ? 'b' : 'a')}${it.about ? `・${it.about}` : ''}`;
            case 'wish': return it.owner === 'both' ? '兩人的' : `${nameOf(it.owner)}的`;
            case 'promise': return repeatLabel(it.repeat);
            default: return KIND_TITLE[it.kind];
        }
    };

    const dateField = (it: BackstoryItem & { date?: string }) => (
        <input className="bond-input !py-1.5 text-[12.5px] tabular-nums max-w-[11rem]" value={it.date || ''} placeholder="YYYY-MM-DD（可以空）"
            onChange={e => patch(it.key, { date: e.target.value.trim() })} />
    );

    const count = items ? items.filter(i => checked.has(i.key)).length : 0;

    return (
        <div className="absolute inset-0 flex flex-col bond-root">
            <BondHeader title="補齊他們的過往" onBack={leave} />
            <div className="flex-1 overflow-y-auto no-scrollbar px-5 py-5">
                {!items && busy !== 'prep' && (
                    <>
                        <section className="bond-block bg-[var(--bond-block-sand)] px-5 py-5">
                            <div className="flex items-center gap-2 text-[13px] text-[var(--bond-ink-2)]"><Sparkle size={17} />讓 AI 補齊</div>
                            <p className="mt-2 text-[13px] leading-relaxed text-[var(--bond-ink-2)]">
                                照 {a.name} 和 {b.name} 的人設（加上關係設定、他們私下聊過的），整理出他們一路走來的樣子：天數、紀念日、里程碑、互送的禮物、共同的物品、信、願望與默契，還有一段「他們現在」。
                            </p>
                            <p className="mt-2 text-[12px] leading-relaxed text-[var(--bond-muted)]">整理好先給你看，預設全勾、每項都能改；按「全部收下」才寫。收下過的可以整次撤回。</p>
                            <button type="button" className="mt-4 w-full bond-btn bond-btn-primary !py-2.5" onClick={() => void prepare()}>
                                <Sparkle size={14} />{runs.length ? '再補一次' : '開始'}
                            </button>
                        </section>
                        {runs.length > 0 && (
                            <section className="mt-6">
                                <SectionLabel>收下過的</SectionLabel>
                                <div className="divide-y bond-hair border-y">
                                    {[...runs].reverse().map(r => (
                                        <div key={r.id} className="py-3 flex items-center justify-between gap-3">
                                            <span className="text-[12.5px] text-[var(--bond-ink-2)]">{new Date(r.at).toLocaleDateString()}・{r.count} 項</span>
                                            <button type="button" disabled={!!busy} className="bond-btn !py-1 !text-[12px]" onClick={() => void retract(r.id)}>
                                                <ArrowCounterClockwise size={13} />撤回這次
                                            </button>
                                        </div>
                                    ))}
                                </div>
                                <p className="mt-2 text-[11px] leading-relaxed text-[var(--bond-muted)]">撤回會刪掉那次寫的卡和紀念日；天數、他們現在如果之後沒改過就還原。關係路線不會改回去，要改去路線頁。</p>
                            </section>
                        )}
                    </>
                )}
                {busy === 'prep' && (
                    <div className="mt-16 text-center text-[13px] leading-relaxed text-[var(--bond-muted)]">
                        正在翻 {a.name} 和 {b.name} 的人設…<br /><span className="text-[11.5px]">信由寄信的那位另外寫，會久一點</span>
                    </div>
                )}
                {error && (
                    <div className="mt-10 text-center">
                        <div className="text-[13px] text-[var(--bond-ink-2)]">{error}</div>
                        <button type="button" className="bond-btn mt-3" onClick={() => void prepare()}><Sparkle size={14} />再整理一次</button>
                    </div>
                )}
                {items && busy !== 'prep' && (
                    <>
                        <p className="text-[12px] leading-relaxed text-[var(--bond-ink-2)]">勾起來的才會寫進他們的空間，每一項都能改；不想要的取消勾就好。</p>
                        {failed.length > 0 && (
                            <div className="mt-3 rounded-xl border border-[var(--bond-line)] px-3.5 py-3 text-[12px] text-[var(--bond-ink-2)]">
                                這幾樣這次沒寫出來：{failed.join('、')}。<button type="button" className="ml-1 underline underline-offset-2 text-[var(--bond-accent)]" onClick={() => void prepare()}>整份重來</button>
                            </div>
                        )}
                        {!items.length && <div className="mt-10 text-center text-[13px] text-[var(--bond-muted)]">人設裡沒整理出可以記的過往。</div>}
                        {sections.map(sec => (
                            <section key={sec.title} className="mt-6">
                                <SectionLabel>{sec.title}</SectionLabel>
                                <div className="divide-y bond-hair border-y">
                                    {sec.list.map(it => {
                                        const on = checked.has(it.key);
                                        return (
                                            <div key={it.key} className={`py-3.5 flex gap-3 ${on ? '' : 'opacity-55'}`}>
                                                <button type="button" aria-pressed={on} aria-label={on ? '取消勾' : '勾起來'} onClick={() => toggle(it.key)}
                                                    className={`mt-1 h-4 w-4 shrink-0 rounded-[4px] border grid place-items-center ${on ? 'bg-[var(--bond-accent)] border-[var(--bond-accent)] text-[var(--bond-on-accent)]' : 'border-[var(--bond-rose)]'}`}>
                                                    {on && <Check size={11} weight="bold" />}
                                                </button>
                                                <div className="min-w-0 flex-1 space-y-1.5">
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                        <span className="inline-block px-1.5 py-px rounded border border-[var(--bond-line)] text-[10.5px] text-[var(--bond-accent)]">{tag(it)}</span>
                                                        {HINT[it.kind] && <span className="text-[10.5px] text-[var(--bond-muted)]">{HINT[it.kind]}</span>}
                                                    </div>
                                                    {it.kind === 'day' && dateField(it)}
                                                    {(it.kind === 'anniversary' || it.kind === 'moment' || it.kind === 'gift' || it.kind === 'keepsake') && (
                                                        <input className="bond-input bond-serif text-[14.5px]" value={it.title} maxLength={40}
                                                            placeholder={it.kind === 'moment' ? '標題（可以空著）' : '名字'} onChange={e => patch(it.key, { title: e.target.value })} />
                                                    )}
                                                    {'text' in it && (
                                                        <textarea className={`bond-input leading-relaxed ${it.kind === 'letter' || it.kind === 'overview' ? 'bond-serif min-h-[160px] text-[14px]' : 'min-h-[60px] text-[13.5px]'}`}
                                                            value={it.text} placeholder={it.kind === 'letter' ? '信沒寫出來；可以自己補，空著就不寫' : ''}
                                                            onChange={e => patch(it.key, { text: e.target.value })} />
                                                    )}
                                                    {it.kind === 'anniversary' && dateField(it)}
                                                    {(it.kind === 'milestone' || it.kind === 'moment' || it.kind === 'gift' || it.kind === 'keepsake' || it.kind === 'letter') && dateField(it)}
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </section>
                        ))}
                    </>
                )}
            </div>
            {items && busy !== 'prep' && items.length > 0 && (
                <div className="shrink-0 px-5 pt-3 border-t bond-hair flex gap-2" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 12px)' }}>
                    <button type="button" className="bond-btn flex-1" disabled={busy === 'save'} onClick={leave}>先不要</button>
                    <button type="button" className="bond-btn bond-btn-primary flex-1" disabled={!!busy || !count} onClick={() => void save()}>
                        {busy === 'save' ? '寫進去…' : `全部收下（${count} 項）`}
                    </button>
                </div>
            )}
        </div>
    );
};
