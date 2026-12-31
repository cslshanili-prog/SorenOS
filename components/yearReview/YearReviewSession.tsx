/**
 * 「特別時光 · 年度報告」的會話：讀本機的數字 → 選誰陪你看（也是以前報告的入口）→ 選你們的形象 → 讀和 TA 的那幾頁 → 翻頁。
 * 邏輯都在 utils/yearReview/，這裡只做流程和接線。規劃見 plans/year-review.md。
 * 選了人：讀完和 TA 的那幾頁，請 TA 寫點評（一次請求，utils/yearReview/ai.ts），寫成了存進歷史、在背景寫進 TA 的記憶；
 * 沒寫成照寫死的文案出，報告上有一條提示可以重試。自己看、沒寫成的那份不先存，寫下第一則評論時才存，免得評論丟掉。
 * 以前的報告照存下的打開，不重算數字、不重寫點評（plans/year-review.md 第 4 批）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useOS } from '../../context/OSContext';
import type { CharacterProfile } from '../../types';
import { trackEvent } from '../../utils/analytics';
import { refreshUsageStats, storyHostMap, type UsageStats } from '../../utils/usageStats';
import { generateYearReviewAi, type YearReviewAi, type YearReviewAiResult } from '../../utils/yearReview/ai';
import type { YearReviewPageId, YearReviewReplies } from '../../utils/yearReview/copy';
import { addYearReviewRecord, deleteYearReviewRecord, readYearReviewHistory, saveYearReviewReplies, type YearReviewRecord } from '../../utils/yearReview/history';
import { saveYearReviewMemory } from '../../utils/yearReview/memory';
import { lineMemoryWriteClock } from '../../utils/lineStoryTimeLoad';
import { resolveUserProfileForChar } from '../../utils/userPersona';
import { isChatBlocked } from '../../utils/chatBlock';
import { collectYearReviewCharacter, collectYearReviewNumbers, sortCharactersByYearMessages, yearMessagesByOwner, type YearReviewNumbers } from '../../utils/yearReview/numbers';
import { YEAR_REVIEW_YEAR } from '../../utils/yearReview/opening';
import { photoFor, type YearPhoto } from '../../utils/yearReview/photo';
import ConfirmDialog from '../os/ConfirmDialog';
import UsageLoading from '../settings/UsageLoading';
import YearPhotoEditor, { BackChevron, YR_HEADER_TOP } from './YearPhotoEditor';
import { YEAR_REVIEW_FONT } from './YearReviewIntro';
import { YearReviewMusic, YearReviewMusicButton } from './YearReviewMusic';
import YearReviewAvatar from './YearReviewAvatar';
import YearReviewReport, { type YearReviewFailure } from './YearReviewReport';
import { runYearBack, YearBackContext, type YearBackPush } from './yearBack';
import './yearReview.css';

type View =
    | { kind: 'loading' }
    | { kind: 'loadFailed' }
    | { kind: 'pick' }
    | { kind: 'photo'; char: CharacterProfile }
    | { kind: 'collecting'; char: CharacterProfile }
    | { kind: 'generating'; char: CharacterProfile }
    | { kind: 'history' }
    | {
        kind: 'report';
        numbers: YearReviewNumbers;
        /** TA 的點評；自己看、沒寫成是 null */
        ai: YearReviewAi | null;
        charId: string | null;
        charName: string | null;
        /** 點評沒寫成：報告上那條提示和重試 */
        failure: { kind: YearReviewFailure; char: CharacterProfile } | null;
        replies: YearReviewReplies;
        /** 歷史裡的編號；還沒存進歷史是 null */
        recordId: string | null;
        /** 離開時回到哪 */
        from: 'pick' | 'history';
    };

/** 點評結果的埋點取值，全部寫死 */
const RESULT_LABEL: Record<YearReviewAiResult['status'], string> = {
    ok: '成功', noApi: '没配API', requestFailed: '请求失败', badFormat: '格式不对', cancelled: '中途离开',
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
    const { characters, groups, userProfile, userProfileBase, apiConfig, updateCharacter, addToast, registerBackHandler } = useOS();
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
    // 發給 TA 的名單：照今年聊得多少排，拉黑中的那條主線不列（發過去會被拒收／輸入框鎖著）
    const targets = useMemo(() => sorted.filter(c => !isChatBlocked(c)).map(c => ({ id: c.id, name: c.name, avatar: c.avatar })), [sorted]);
    const charById = (id: string | null) => (id ? characters.find(c => c.id === id) : undefined);

    /** 選好形象之後：讀和 TA 的那幾頁（聊天、記憶、好感度、羈絆…），讀完請 TA 寫點評 */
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
        if (!alive.current || controller.signal.aborted) return;
        trackEvent('翻开年度报告', { 陪看: '有', 所选角色: char.id === sorted[0]?.id ? '第一名' : '其他' });
        await generate(char, numbers, controller);
    };

    /**
     * 請 TA 寫點評。carry 是上一次沒寫成時已經寫下的評論和那份紀錄：重試寫成了，評論跟到新的那份、舊的那份刪掉。
     */
    const generate = async (char: CharacterProfile, numbers: YearReviewNumbers, controller: AbortController,
        carry?: { replies: YearReviewReplies; recordId: string | null }) => {
        abortRef.current = controller;
        setView({ kind: 'generating', char });
        const user = resolveUserProfileForChar(userProfileBase, char);
        const result: YearReviewAiResult = controller.signal.aborted ? { status: 'cancelled' }
            : await generateYearReviewAi({ char, user, apiConfig, numbers, signal: controller.signal });
        if (abortRef.current === controller) abortRef.current = null;
        trackEvent('生成年度报告', { 结果: RESULT_LABEL[result.status], 所选角色: char.id === sorted[0]?.id ? '第一名' : '其他' });
        if (!alive.current) return;
        if (result.status === 'cancelled') { setView({ kind: 'pick' }); return; }
        const replies = carry?.replies ?? {};
        if (result.status !== 'ok') {
            setView({ kind: 'report', numbers, ai: null, charId: char.id, charName: char.name, failure: { kind: result.status, char }, replies, recordId: carry?.recordId ?? null, from: 'pick' });
            return;
        }
        let recordId: string | null = null;
        try {
            recordId = (await addYearReviewRecord({ year: numbers.year, charId: char.id, charName: char.name, numbers, ai: result.ai, replies })).id;
        } catch (error) {
            console.error('[YearReview] 年度報告存進歷史失敗', error);
            // 歷史讀壞了時 addYearReviewRecord 先讀就丟錯，不會蓋掉原本的
            addToast('這份報告沒能存進以前的報告裡', 'error');
        }
        if (recordId && carry?.recordId) {
            await deleteYearReviewRecord(carry.recordId)
                .catch(error => console.warn('[YearReview] 沒寫成點評的那份沒能刪掉，以前的報告裡會多一份', error));
        }
        loadHistory();
        void rememberReport(char, numbers, result.ai, user.name);
        if (alive.current) setView({ kind: 'report', numbers, ai: result.ai, charId: char.id, charName: char.name, failure: null, replies, recordId, from: 'pick' });
    };

    /** TA 記得這份報告：在背景寫，不耽誤看。開了記憶宮殿走宮殿（存不成排進待存記憶），沒開寫一條每日記憶 */
    const rememberReport = async (char: CharacterProfile, numbers: YearReviewNumbers, ai: YearReviewAi, userName: string) => {
        try {
            const clock = await lineMemoryWriteClock(char).catch(() => undefined);
            const result = await saveYearReviewMemory({
                char, numbers, ai, userName, apiConfig, clock,
                updateCharacter: (id, update) => updateCharacter(id, update),
            });
            trackEvent('年度报告记忆', { 结果: result.status === 'saved' ? (result.where === 'palace' ? '记忆宫殿' : '每日记忆') : '待存' });
            if (result.status === 'queued') addToast(`${char.name} 會記得這份報告：記憶宮殿這次沒存成，放進待存記憶了`, 'info');
        } catch (error) {
            console.error('[YearReview] 年度報告沒能寫進角色的記憶', error);
            trackEvent('年度报告记忆', { 结果: '失败' });
            addToast(`這份報告沒能寫進 ${char.name} 的記憶`, 'error');
        }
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
        setView({ kind: 'report', numbers: base, ai: null, charId: null, charName: null, failure: null, replies: {}, recordId: null, from: 'pick' });
    };

    /** 自己看、沒寫成點評的報告寫下第一則評論時存成一份，免得評論丟掉。 */
    const saveReply = async (page: YearReviewPageId, text: string): Promise<boolean> => {
        if (view.kind !== 'report') return false;
        const { numbers, ai, charId, charName, replies: before, recordId } = view;
        const { [page]: previous, ...others } = before;
        const replies: YearReviewReplies = text ? { ...others, [page]: text } : others;
        try {
            let id = recordId;
            if (id) await saveYearReviewReplies(id, replies);
            else id = (await addYearReviewRecord({ year: numbers.year, charId, charName, numbers, ai, replies })).id;
            trackEvent('年度报告评论', { 操作: !text ? '删除' : previous ? '修改' : '新写' });
            loadHistory();
            setView(current => (current.kind === 'report' && current.numbers === numbers ? { ...current, replies, recordId: id } : current));
            return true;
        } catch (error) {
            console.error('[YearReview] 年度報告的評論沒能存下', error);
            addToast('評論沒能存下，可以再試一次', 'error');
            return false;
        }
    };

    const retry = () => {
        if (view.kind !== 'report' || !view.failure) return;
        trackEvent('重试年度报告点评');
        void generate(view.failure.char, view.numbers, new AbortController(), { replies: view.replies, recordId: view.recordId });
    };

    const openRecord = (record: YearReviewRecord) => {
        trackEvent('回看年度报告');
        setPhoto({});
        setView({ kind: 'report', numbers: record.numbers, ai: record.ai, charId: record.charId, charName: record.charName, failure: null, replies: record.replies ?? {}, recordId: record.id, from: 'history' });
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
        else if (view.kind === 'collecting' || view.kind === 'generating') { abortRef.current?.abort(); abortRef.current = null; setView({ kind: 'pick' }); }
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
    } else if (view.kind === 'generating') {
        body = <Screen onBack={back} backLabel="不等了">
            <div className="flex flex-1 flex-col items-center justify-center gap-2">
                <YearReviewAvatar name={view.char.name} avatar={view.char.avatar} size={56} />
                <UsageLoading text={`${view.char.name} 正在寫給你的話`} />
                <p className="m-0 max-w-[260px] text-center text-xs leading-[1.7] text-slate-500">TA 在翻這一年的數字和記憶，一次寫完每一頁要說的。</p>
                <button type="button" onClick={back} className="mt-2 rounded-2xl bg-[#e8ebe4] px-6 py-3 text-sm font-semibold text-slate-700">不等了</button>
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
                                            <span className="truncate text-xs text-slate-500">{timeText(record.createdAt)}{record.charName && !record.ai ? ' · 沒有點評' : ''}{replies ? ` · ${replies} 則評論` : ''}</span>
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
            ai={view.ai}
            userName={userProfile.name}
            userAvatar={userProfile.avatar}
            replies={view.replies}
            onReply={saveReply}
            failure={view.failure ? { kind: view.failure.kind, charName: view.failure.char.name } : null}
            onRetry={retry}
            char={view.charName ? { name: char?.name ?? view.charName, avatar: char?.avatar } : null}
            charId={char ? char.id : null}
            photo={char ? photoFor(photo, char.id) : {}}
            onPhotoChange={next => { photoChosen.current = true; setPhoto(next); }}
            topCharAvatar={top?.kind === 'character' ? charById(top.id)?.avatar : undefined}
            targets={targets}
            onExit={back}
            onChangeChar={() => { if (view.ai) trackEvent('再生成年度报告'); if (selected === NONE) setSelected(null); setView({ kind: 'pick' }); }}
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
