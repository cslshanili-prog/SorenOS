/**
 * 選你們的形象（年度合影）。Soren 沒有桌寵，合影用 QQ捏人工坊捏好的 Q 版手辦：
 * TA 那邊是小小窩、彼方、520 三處的形象，你這邊是彼方裡的你、跟各個角色過 520 時捏的你。
 * 「現在捏一個」：TA 開工坊，你開彼方那個捏人器（存回彼方的形象）。選的只用在這次報告，不改原本的形象。
 */
import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { CaretLeft } from '@phosphor-icons/react';
import { useOS } from '../../context/OSContext';
import { trackEvent } from '../../utils/analytics';
import { YEAR_REVIEW_YEAR } from '../../utils/yearReview/opening';
import { charFigures, defaultYearPhoto, photoMembers, userFigures, type PhotoFigure, type PhotoSlot, type YearPhoto } from '../../utils/yearReview/photo';
import { YearReviewMusicButton } from './YearReviewMusic';
import YearPhotoScene, { FigureImage } from './YearPhotoScene';
import { useYearBack } from './yearBack';
import type { ChibiResult } from '../Like520Event';

const ChibiStudio = lazy(() => import('../character/ChibiStudio'));
const CreatorIframe = lazy(() => import('../Like520Event').then(m => ({ default: m.CreatorIframe })));

export const YR_HEADER_TOP = 'max(calc(var(--safe-top, 0px) + 12px), 34px)';

export function BackChevron({ onClick, label }: { onClick: () => void; label: string }) {
    return <button type="button" onClick={onClick} aria-label={label}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full text-slate-600 active:bg-black/5">
        <CaretLeft size={20} weight="bold" />
    </button>;
}

export function PhotoButton({ photo, onOpen }: { photo: YearPhoto; onOpen: () => void }) {
    const members = photoMembers(photo);
    return <button type="button" aria-label="年度合影" data-no-turn="" onClick={() => {
        trackEvent('打开年度合影', { 入口: '报告页' });
        onOpen();
    }} className="flex h-11 shrink-0 items-center gap-1 whitespace-nowrap px-2 font-semibold text-[#526346]">
        {members.length ? <span className="flex -space-x-1">{members.map(({ slot, figure }) =>
            <span key={slot} className="flex h-7 w-7 items-center justify-center"><FigureImage figure={figure} /></span>)}</span> : <>
            <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round">
                <path d="M3 6.5h4l2-3h6l2 3h4a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V7.5a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="4" />
            </svg>形象
        </>}
    </button>;
}

type Making = 'char' | 'user' | null;

export default function YearPhotoEditor({ photo, charId, opening, dressUp = opening, onApply, onCancel }: {
    photo: YearPhoto;
    /** 陪你看的那位（本人的 id） */
    charId: string;
    /** 翻開報告之前那一次：多一顆「跳過」，按鈕寫「一起翻開」 */
    opening?: boolean;
    /** 兩邊都沒穿時先各穿上第一套；這次已經選過（包括都不出鏡）就照選的，預設跟著 opening */
    dressUp?: boolean;
    onApply: (next: YearPhoto) => void;
    onCancel: () => void;
}) {
    const { characters, userProfile, updateUserProfile, addToast } = useOS();
    const [slot, setSlot] = useState<PhotoSlot>('user');
    const [making, setMaking] = useState<Making>(null);
    const partner = characters.find(c => c.id === charId);
    const charList = useMemo(() => (partner ? charFigures(partner) : []), [partner]);
    const userList = useMemo(() => userFigures(userProfile, characters, charId), [userProfile, characters, charId]);
    const [draft, setDraft] = useState<YearPhoto>(() => (dressUp && !photoMembers(photo).length ? defaultYearPhoto(charList, userList) : photo));
    // 剛捏好的那張自動穿上：等角色或你的資料更新，再挑新出現的那套
    const pending = useRef<{ slot: PhotoSlot; before: Set<string> } | null>(null);
    useEffect(() => {
        const wait = pending.current;
        if (!wait) return;
        const list = wait.slot === 'char' ? charList : userList;
        const fresh = list.find(f => !wait.before.has(f.look.src));
        if (!fresh) return;
        pending.current = null;
        setDraft(prev => ({ ...prev, [wait.slot]: fresh }));
    }, [charList, userList]);

    // 返回鍵：捏人的時候先關捏人，不然就是不改了
    const back = () => {
        if (making) { setMaking(null); pending.current = null; return true; }
        onCancel();
        return true;
    };
    useYearBack(back);

    const list = slot === 'user' ? userList : charList;
    const selected = draft[slot];
    const charName = partner?.name || 'TA';

    function finish(next: YearPhoto) {
        trackEvent('确认年度合影', { 状态: photoMembers(next).length ? '有形象' : '无形象' });
        onApply(next);
    }

    function startMaking(which: PhotoSlot) {
        const current = which === 'char' ? charList : userList;
        pending.current = { slot: which, before: new Set(current.map(f => f.look.src)) };
        trackEvent('年度合影捏形象', { 对象: which === 'char' ? '角色' : '自己' });
        setMaking(which);
    }

    function saveUserChibi(result: ChibiResult) {
        const uv = userProfile.vrState;
        updateUserProfile({ vrState: { ...(uv || {}), enabled: !!uv?.enabled, chibi: { img: result.transparentDataUrl, state: result.state }, updatedAt: Date.now() } });
        addToast('彼方裡的你換上新形象了', 'success');
        setMaking(null);
    }

    function figureButton(figure: PhotoFigure) {
        const active = selected?.id === figure.id && selected.look.src === figure.look.src;
        return <button type="button" key={figure.look.label + figure.look.src.slice(-12)} aria-pressed={active} className="yr-option"
            aria-label={`${figure.name} ${figure.look.label}`} onClick={() => setDraft(prev => ({ ...prev, [slot]: figure }))}>
            <span className="yr-swatch"><FigureImage figure={figure} lazy /></span>
            <span className="max-w-full truncate">{figure.look.label}</span>
        </button>;
    }

    return <div className="yr-editor relative flex h-full flex-col text-slate-700">
        <header className="flex shrink-0 items-center gap-1 px-4 pb-1" style={{ paddingTop: YR_HEADER_TOP }}>
            <BackChevron onClick={back} label="返回" />
            <div className="ml-auto"><YearReviewMusicButton /></div>
            {opening && <button type="button" className="h-11 px-2 text-sm text-slate-600" onClick={() => finish({})}>跳過</button>}
        </header>
        <div className="min-h-0 flex-1 no-scrollbar overflow-y-auto px-6 pb-2">
            <div className="yr-year"><span>✦</span>{YEAR_REVIEW_YEAR}<span>✦</span></div>
            <h1 className="mb-4 mt-1 text-center text-[26px] font-bold tracking-wide text-slate-800">選你們的形象</h1>
            <YearPhotoScene photo={draft} />
            <div className="mb-3 mt-2 flex border-b border-[#dce2da]">
                {(['user', 'char'] as const).map(key =>
                    <button key={key} type="button" aria-pressed={slot === key} onClick={() => setSlot(key)}
                        className={'h-12 min-w-0 flex-1 truncate border-b-2 px-1 text-sm font-semibold ' + (slot === key ? 'border-[#66735a] text-[#42533d]' : 'border-transparent text-slate-500')}>
                        {key === 'user' ? '我的形象' : `${charName} 的形象`}{draft[key] && <span aria-hidden="true" className="ml-1">✓</span>}
                    </button>)}
            </div>
            <div className="grid grid-cols-3 gap-2.5">
                {list.map(figureButton)}
                <button type="button" className="yr-option" onClick={() => startMaking(slot)}>
                    <span className="yr-swatch"><svg aria-hidden="true" width="29" height="29" viewBox="0 0 32 32" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                        <path d="M5 26l2-7L22 4q2-2 4 0l2 2q2 2 0 4L13 25Zm2-7 6 6m6-18 6 6M7 4v8M3 8h8m13 11v9m-4-4.5h8" />
                    </svg></span>{list.length ? '再捏一個' : '現在捏一個'}
                </button>
                <button type="button" className="yr-option" aria-pressed={!selected} onClick={() => setDraft(prev => {
                    const { [slot]: _gone, ...rest } = prev;
                    return rest;
                })}>
                    <span className="yr-swatch"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"><circle cx="12" cy="12" r="9" /><path d="M5.5 18.5 18.5 5.5" /></svg></span>
                    不出鏡
                </button>
            </div>
            {!list.length && <p className="mt-3 text-center text-xs leading-5 text-slate-500">
                {slot === 'user' ? '你還沒有 Q 版形象。在這裡捏一個，會存成彼方裡的你。' : `${charName} 還沒有 Q 版形象。可以在 QQ捏人工坊替 TA 捏一個。`}
            </p>}
        </div>
        <footer className="shrink-0 px-6 pt-2" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 18px)' }}>
            <p className="mb-2 text-center text-xs leading-5 text-slate-500">形象只用在這次年度報告，不會換掉原本的 Q 版形象。</p>
            <button type="button" className="h-[50px] w-full rounded-[18px] bg-[#596c50] font-bold text-white"
                onClick={() => finish(draft)}>{opening ? `一起翻開 ${YEAR_REVIEW_YEAR}` : '完成'}</button>
        </footer>

        <Suspense fallback={making ? <div className="absolute inset-0 z-[60] grid place-items-center bg-black/60 text-sm text-white">正在打開…</div> : null}>
            {making === 'char' && partner && <ChibiStudio charId={partner.id} onClose={() => setMaking(null)} />}
            {making === 'user' && <div className="fixed inset-0 z-[60] flex flex-col bg-black" style={{ paddingTop: 'var(--safe-top, 0px)' }}>
                <div className="flex shrink-0 items-center px-3 py-1">
                    <button type="button" onClick={() => setMaking(null)} aria-label="不捏了"
                        className="grid h-9 w-9 place-items-center rounded-full text-white/80 active:bg-white/10"><CaretLeft size={20} weight="bold" /></button>
                </div>
                <div className="min-h-0 flex-1">
                    <CreatorIframe mode="user" charName={userProfile.name || '你'} presets={userProfile.vrState?.chibi?.state?.selected}
                        savedState={userProfile.vrState?.chibi?.state} draftKey="vr_user"
                        title={`捏一個你自己 · ${userProfile.name || '你'}`} subtitle="年度合影 · 會存成彼方裡的你"
                        onConfirm={saveUserChibi} />
                </div>
            </div>}
        </Suspense>
    </div>;
}
