/**
 * 「特別時光 · 年度報告」的會話：讀本機的數字 → 選誰陪你看（也是以前報告的入口）→ 選你們的形象 → 讀和 TA 的那幾頁 → 翻頁。
 * 邏輯都在 utils/yearReview/，這裡只做流程和接線。規劃見 plans/year-review.md。
 * TA 的點評、評論、分享、海報是第 4 批；這一批的報告照寫死的文案出，不存進歷史，歷史裡以前的報告照樣能打開、刪掉。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOS } from '../../context/OSContext';
import type { CharacterProfile } from '../../types';
import { trackEvent } from '../../utils/analytics';
import { refreshUsageStats, storyHostMap, type UsageStats } from '../../utils/usageStats';
import { deleteYearReviewRecord, readYearReviewHistory, type YearReviewRecord } from '../../utils/yearReview/history';
import { collectYearReviewCharacter, collectYearReviewNumbers, sortCharactersByYearMessages, yearMessagesByOwner, type YearReviewNumbers } from '../../utils/yearReview/numbers';
import { YEAR_REVIEW_YEAR } from '../../utils/yearReview/opening';
import { photoFor, type YearPhoto } from '../../utils/yearReview/photo';
import ConfirmDialog from '../os/ConfirmDialog';
import UsageLoading from '../settings/UsageLoading';
import YearPhotoEditor, { BackChevron, YR_HEADER_TOP } from './YearPhotoEditor';
import { YEAR_REVIEW_FONT } from './YearReviewIntro';
import { YearReviewMusic, YearReviewMusicButton } from './YearReviewMusic';
import YearReviewAvatar from './YearReviewAvatar';
import YearReviewReport from './YearReviewReport';
import { runYearBack, YearBackContext, type YearBackPush } from './yearBack';
import './yearReview.css';

type View =
    | { kind: 'loading' }
    | { kind: 'loadFailed' }
    | { kind: 'pick' }
    | { kind: 'photo'; char: CharacterProfile }
    | { kind: 'collecting'; char: CharacterProfile }
    | { kind: 'history' }
    | {
        kind: 'report';
        numbers: YearReviewNumbers;
        charId: string | null;
        charName: string | null;
        /** 離開時回到哪 */
        from: 'pick' | 'history';
    };

const NONE = 'none';
const fmt = (n: number) => n.toLocaleString('en-US');
const timeText = (at: number) => new Date(at).toLocaleString('zh-TW', { year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

/** 選人、歷史、等待這幾頁的外框：左上角返回，內容區自己捲。 */
const Screen: React.FC<{ onBack: () => void; backLabel: string; children: React.ReactNode }> = ({ onBack, backLabel, children }) => (
    <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center justify-between px-4 pb-1" style={{ paddingTop: YR_HEADER_TOP }}>
            <BackChevron onClick={onBack} label={backLabel} />
            <YearReviewMusicButton />
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-6 px-6" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 28px)' }}>{children}</div>
    </div>
);

export default function YearReviewSession({ onClose }: { onClose: () => void }) {
    const { characters, groups, userProfile, addToast, registerBackHandler } = useOS();
    const [view, setView] = useState<View>({ kind: 'loading' });
    const [progress, setProgress] = useState<{ read: number; total: number } | null>(null);
    const [stats, setStats] = useState<UsageStats | null>(null);
    const [base, setBase] = useState<YearReviewNumbers | null>(null);
    /** null 是還在讀；讀壞了是 'error'，不當成空清單 */
    const [history, setHistory] = useState<YearReviewRecord[] | 'error' | null>(null);
    const [photo, setPhoto] = useState<YearPhoto>({});
    /** 這次打開以後選過形象了（包括都不出鏡）：再進選形象頁就照選的，不再替兩邊穿上 */
    const photoChosen = useRef(false);
    const [selected, setSelected] = useState<string | null>(null);
    const [confirmDelete, setConfirmDelete] = useState<YearReviewRecord | null>(null);
    const alive = useRef(true);
    const abortRef = useRef<AbortController | null>(null);
    const latest = useRef({ characters, groups, userName: userProfile.name });
    latest.current = { characters, groups, userName: userProfile.name };

    const loadHistory = useCallback(() => {
        readYearReviewHistory()
            .then(records => { if (alive.current) setHistory(records); })
            .catch(error => {
                console.error('[YearReview] 以前的年度報告讀不出來', error);
                if (alive.current) setHistory('error');
            });
    }, []);

    const load = useCallback(async () => {
        setView({ kind: 'loading' });
        setProgress(null);
        try {
            const { stats: next } = await refreshUsageStats({ onProgress: p => { if (alive.current) setProgress(p); } });
            const { characters: chars, groups: groupList, userName } = latest.current;
            const collected = await collectYearReviewNumbers({ characters: chars, groups: groupList, userName, stats: next });
            if (!alive.current) return;
            setStats(next);
            setBase(collected);
            setView({ kind: 'pick' });
        } catch (error) {
            console.error('[YearReview] 年度報告的統計失敗', error);
            if (alive.current) setView({ kind: 'loadFailed' });
        }
    }, []);

    useEffect(() => {
        alive.current = true;
        void load();
        loadHistory();
        return () => {
            alive.current = false;
            abortRef.current?.abort();
        };
    }, [load, loadHistory]);

    const storyHost = useMemo(() => storyHostMap(characters), [characters]);
    const sorted = useMemo(() => (stats ? sortCharactersByYearMessages(stats, characters, YEAR_REVIEW_YEAR, storyHost)
        : characters.filter(c => !c.altOf || !characters.some(o => o.id === c.altOf))), [stats, characters, storyHost]);
    const yearMessages = useMemo(() => (stats ? yearMessagesByOwner(stats, characters, YEAR_REVIEW_YEAR, storyHost) : new Map<string, number>()), [stats, characters, storyHost]);
    const choice = selected ?? sorted[0]?.id ?? NONE;
    const charById = (id: string | null) => (id ? characters.find(c => c.id === id) : undefined);

    /** 選好形象之後：讀和 TA 的那幾頁（聊天、記憶、好感度、羈絆…），讀完翻開 */
    const collect = async (char: CharacterProfile) => {
        if (!base || !stats) return;
        const controller = new AbortController();
        abortRef.current = controller;
        setView({ kind: 'collecting', char });
        let numbers = base;
        try {
            numbers = await collectYearReviewCharacter({ numbers: base, stats, char, characters, userName: userProfile.name, signal: controller.signal });
        } catch (error) {
            if (controller.signal.aborted) return;
            console.warn('[YearReview] 和這個角色的那幾頁沒能讀出來，這份報告不帶它們', error);
            addToast(`和 ${char.name} 的那幾頁沒能讀出來，先看這一年的數字`, 'info');
        }
        if (abortRef.current === controller) abortRef.current = null;
        if (!alive.current || controller.signal.aborted) return;
        trackEvent('翻开年度报告', { 陪看: '有', 所选角色: char.id === sorted[0]?.id ? '第一名' : '其他' });
        setView({ kind: 'report', numbers, charId: char.id, charName: char.name, from: 'pick' });
    };

    const start = () => {
        if (!base) return;
        const char = sorted.find(c => c.id === choice);
        if (char) {
            trackEvent('打开年度合影', { 入口: '选人' });
            setView({ kind: 'photo', char });
            return;
        }
        setPhoto({});
        trackEvent('翻开年度报告', { 陪看: '无', 所选角色: '无' });
        setView({ kind: 'report', numbers: base, charId: null, charName: null, from: 'pick' });
    };

    const openRecord = (record: YearReviewRecord) => {
        trackEvent('回看年度报告');
        setPhoto({});
        setView({ kind: 'report', numbers: record.numbers, charId: record.charId, charName: record.charName, from: 'history' });
    };
    const removeRecord = async (record: YearReviewRecord) => {
        setConfirmDelete(null);
        try {
            await deleteYearReviewRecord(record.id);
            trackEvent('删除年度报告');
            loadHistory();
        } catch (error) {
            console.error('[YearReview] 刪除年度報告失敗', error);
            addToast('沒能刪掉，可以再試一次', 'error');
        }
    };

    const back = () => {
        if (confirmDelete) setConfirmDelete(null);
        else if (view.kind === 'collecting') { abortRef.current?.abort(); abortRef.current = null; setView({ kind: 'pick' }); }
        else if (view.kind === 'report') setView({ kind: view.from });
        else if (view.kind === 'history' || view.kind === 'photo') setView({ kind: 'pick' });
        else onClose();
        return true;
    };
    // 系統的返回鍵只登記這一次；裡面一層層的（合影、捏人、指引）在 yearBack 排隊，先問它們
    const stack = useRef<(() => boolean)[]>([]);
    const push = useCallback<YearBackPush>(handler => {
        stack.current = [...stack.current, handler];
        return () => { stack.current = stack.current.filter(h => h !== handler); };
    }, []);
    const backRef = useRef(back);
    backRef.current = back;
    useEffect(() => registerBackHandler(() => runYearBack(stack.current) || backRef.current()), [registerBackHandler]);

    let body: React.ReactNode;
    if (view.kind === 'loading' || view.kind === 'loadFailed') {
        const percent = progress && progress.total > 0 ? Math.min(100, Math.round((progress.read / progress.total) * 100)) : 0;
        body = <Screen onBack={back} backLabel="離開年度報告">
            <div className="flex flex-1 flex-col justify-center">
                {view.kind === 'loading'
                    ? <UsageLoading text="正在整理這一年的紀錄">
                        {progress && <>
                            <p className="text-[11px] tabular-nums text-slate-400">{fmt(progress.read)} / {fmt(progress.total)} 則</p>
                            <div className="h-1.5 w-full max-w-[220px] overflow-hidden rounded-full bg-slate-200">
                                <div className="h-full rounded-full bg-[#66735a] transition-all" style={{ width: `${percent}%` }} />
                            </div>
                        </>}
                    </UsageLoading>
                    : <div className="flex flex-col items-center gap-4 text-center">
                        <p className="m-0 text-sm text-slate-600">這一年的紀錄沒能統計出來。</p>
                        <button type="button" onClick={() => void load()} className="rounded-2xl bg-[#66735a] px-6 py-3 text-sm font-bold text-white">再試一次</button>
                    </div>}
            </div>
        </Screen>;
    } else if (view.kind === 'photo') {
        body = <YearPhotoEditor opening dressUp={!photoChosen.current} photo={photoFor(photo, view.char.id)} charId={view.char.id}
            onCancel={back} onApply={next => { photoChosen.current = true; setPhoto(next); void collect(view.char); }} />;
    } else if (view.kind === 'collecting') {
        body = <Screen onBack={back} backLabel="不看了">
            <div className="flex flex-1 flex-col items-center justify-center gap-2">
                <YearReviewAvatar name={view.char.name} avatar={view.char.avatar} size={56} />
                <UsageLoading text={`正在翻你和 ${view.char.name} 的這一年`} />
            </div>
        </Screen>;
    } else if (view.kind === 'pick') {
        const records = Array.isArray(history) ? history : [];
        const option = (id: string, title: string, detail: string, avatar?: React.ReactNode) => {
            const checked = choice === id;
            return <button key={id} type="button" role="radio" aria-checked={checked} onClick={() => setSelected(id)}
                className={`flex w-full items-center gap-3 rounded-[20px] bg-[#fffefe] text-left ${checked ? 'border-2 border-[#66735a] px-4 py-3.5' : 'border border-slate-200 px-[17px] py-[15px]'}`}>
                <span aria-hidden="true" className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${checked ? 'border-[#66735a]' : 'border-slate-300'}`}>
                    {checked && <span className="h-2.5 w-2.5 rounded-full bg-[#66735a]" />}
                </span>
                {avatar}
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-base font-bold text-slate-800">{title}</span>
                    <span className="truncate text-xs text-slate-500">{detail}</span>
                </span>
            </button>;
        };
        body = <Screen onBack={back} backLabel="離開年度報告">
            <div className="flex min-h-0 flex-1 flex-col gap-4 no-scrollbar overflow-y-auto">
                <div className="flex shrink-0 flex-col gap-2">
                    <span className="text-xs font-semibold tracking-[0.3em] text-[#66735a]">{YEAR_REVIEW_YEAR} 年度報告</span>
                    <h1 id="year-review-pick-title" className="m-0 text-[28px] font-bold leading-[1.4] text-slate-800">誰來陪你看這一年</h1>
                </div>
                <div role="radiogroup" aria-labelledby="year-review-pick-title" className="flex min-h-[76px] flex-col gap-2.5 no-scrollbar overflow-y-auto">
                    {sorted.map(c => {
                        const count = yearMessages.get(c.id) ?? 0;
                        return option(c.id, c.name, count > 0 ? `今年聊了 ${fmt(count)} 則` : '今年還沒聊過',
                            <YearReviewAvatar name={c.name} avatar={c.avatar} size={40} />);
                    })}
                    {option(NONE, '自己看', '不帶和誰的那幾頁')}
                </div>
                <p className="m-0 shrink-0 text-xs leading-[1.7] text-slate-500">{choice === NONE ? '只看這一年的數字。' : '會帶上你和 TA 的那幾頁。'}</p>
            </div>
            <div className="mt-auto flex shrink-0 flex-col gap-1">
                <button type="button" onClick={start} className="h-[52px] rounded-[18px] bg-[#66735a] text-base font-bold text-white">{choice === NONE ? '開始' : '下一步'}</button>
                {history === 'error'
                    ? <p className="m-0 py-2 text-center text-[13px] text-slate-500">以前的報告沒能讀出來</p>
                    : records.length > 0 && <button type="button" onClick={() => setView({ kind: 'history' })}
                        className="py-2 text-[13px] font-semibold text-[#66735a]">看以前的 {records.length} 份</button>}
            </div>
        </Screen>;
    } else if (view.kind === 'history') {
        body = <Screen onBack={back} backLabel="返回">
            <h1 className="m-0 shrink-0 text-[28px] font-bold leading-[1.4] text-slate-800">以前的報告</h1>
            {history === 'error'
                ? <p className="m-0 text-sm text-slate-600">以前的報告沒能讀出來。</p>
                : history === null ? <UsageLoading text="正在讀取" />
                    : !history.length ? <p className="m-0 text-sm text-slate-500">還沒有存過報告。</p>
                        : <ul className="-mx-1 m-0 flex min-h-0 list-none flex-col gap-2.5 no-scrollbar overflow-y-auto px-1 py-0">
                            {history.map(record => {
                                const replies = Object.keys(record.replies ?? {}).length;
                                return <li key={record.id} className="flex items-center gap-2 rounded-[20px] border border-slate-200 bg-[#fffefe] py-2 pl-3 pr-2">
                                    <button type="button" onClick={() => openRecord(record)} className="flex min-w-0 flex-1 items-center gap-3 py-1 text-left">
                                        <YearReviewAvatar name={record.charName ?? userProfile.name} avatar={record.charName ? charById(record.charId)?.avatar : userProfile.avatar} size={40} />
                                        <span className="flex min-w-0 flex-col gap-0.5">
                                            <span className="truncate text-base font-bold text-slate-800">{record.charName ?? '自己看'}</span>
                                            <span className="truncate text-xs text-slate-500">{timeText(record.createdAt)}{replies ? ` · ${replies} 則評論` : ''}</span>
                                        </span>
                                    </button>
                                    <button type="button" onClick={() => setConfirmDelete(record)} aria-label={record.charName ? `刪掉和 ${record.charName} 一起看的報告` : '刪掉自己看的報告'}
                                        className="shrink-0 rounded-full px-3 py-2 text-xs font-bold text-red-500 active:bg-red-50">刪除</button>
                                </li>;
                            })}
                        </ul>}
        </Screen>;
    } else {
        const char = charById(view.charId);
        const top = view.numbers.topChars[0];
        body = <YearReviewReport
            key={`${view.charId ?? NONE}-${view.numbers.computedAt}`}
            numbers={view.numbers}
            userName={userProfile.name}
            char={view.charName ? { name: char?.name ?? view.charName, avatar: char?.avatar } : null}
            charId={char ? char.id : null}
            photo={char ? photoFor(photo, char.id) : {}}
            onPhotoChange={next => { photoChosen.current = true; setPhoto(next); }}
            topCharAvatar={top?.kind === 'character' ? charById(top.id)?.avatar : undefined}
            onExit={back}
            onChangeChar={() => { if (selected === NONE) setSelected(null); setView({ kind: 'pick' }); }}
            onHistory={Array.isArray(history) && history.length ? () => setView({ kind: 'history' }) : undefined}
        />;
    }

    const doomed = confirmDelete;
    return <div className="relative h-full w-full bg-[#f5f6f4] text-slate-700" style={{ fontFamily: YEAR_REVIEW_FONT }}>
        <YearBackContext.Provider value={push}>
            <YearReviewMusic>{body}</YearReviewMusic>
        </YearBackContext.Provider>
        <ConfirmDialog
            isOpen={!!doomed}
            title="刪掉這份報告"
            message={doomed ? `會刪掉${doomed.charName ? `和 ${doomed.charName} 一起看、` : '自己看、'}${timeText(doomed.createdAt)} 存下的這份報告${Object.keys(doomed.replies ?? {}).length ? '和上面的評論' : ''}，刪了就找不回來。` : ''}
            confirmText="刪除"
            cancelText="留著"
            variant="danger"
            onConfirm={() => { if (doomed) void removeRecord(doomed); }}
            onCancel={() => setConfirmDelete(null)}
        />
    </div>;
}
