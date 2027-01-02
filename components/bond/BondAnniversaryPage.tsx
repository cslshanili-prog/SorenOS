/**
 * 紀念日小卡（首頁「下一個紀念日」點進來，2026-11-29 Liora 給的版面）：全螢幕。
 * 上面一大張照片（點了換：上傳或從資料庫選）、底下壓一塊黑；白色小卡寫「至今第幾天」、標題、日期，左右換張。
 * 右上：行事曆、刪除、新增。資料就是行事曆的紀念日（calendar_events），照片記在 bonds.anniversaryPhotos（資料庫照片 id），
 * 取景（拖、縮放）記在 bonds.anniversaryPhotoFrames（utils/bond/photoFrame.ts）。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CalendarBlank, CaretLeft, ImageSquare, Plus, Trash } from '@phosphor-icons/react';
import type { CalendarEvent, GalleryImage } from '../../types';
import type { ResolvedSpace } from './space';
import { BondHeader, SectionLabel } from './bondUi';
import { useYearBack } from '../yearReview/yearBack';
import { BondPhotoPicker } from './BondPhotoPicker';
import { FramedPhoto } from './FramedPhoto';
import { DB } from '../../utils/db';
import { spaceAnniversaries, type AnniversaryCard } from '../../utils/bond/spaces';
import { updateBond } from '../../utils/bond/store';
import { DEFAULT_PHOTO_FRAME, MAX_PHOTO_ZOOM, normalizePhotoFrame, type PhotoFrame } from '../../utils/bond/photoFrame';
import { charParticipant, newEvent, personaParticipant } from '../../utils/calendarEvents';
import { processImageToBlob } from '../../utils/file';
import { putImageBlob } from '../../utils/blobRef';
import { makeLibraryImageId } from '../../utils/library';
import { getLocalDateKey } from '../../utils/localDate';
import { trackEvent } from '../../utils/analytics';
import { birthdayEventOwner, isBirthdayEvent } from '../../utils/calendarBirthdays';
import { nextBirthday, parseBirthday } from '../../utils/birthday';
import { REAL_IDENTITY_PERSONA_ID } from '../../utils/userPersona';
import UserPersonaEditor from '../user/UserPersonaEditor';

type Toast = (m: string, t?: 'success' | 'error' | 'info') => void;

const PLAYFAIR = "'Playfair Display', 'Noto Serif TC', serif";
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-05-18 → 18 May 2026 */
export const anniversaryDateLabel = (key: string): string => {
    const [y, m, d] = key.split('-').map(Number);
    return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : key;
};

/** 生日卡的日期：有年份寫出生那天，沒有就只寫幾月幾日（錨點的 2000 年是假的） */
const birthdayDateLabel = (raw: string | undefined): string => {
    const b = parseBirthday(raw);
    if (!b) return '';
    return b.year ? `${b.day} ${MONTHS[b.month - 1]} ${b.year}` : `${b.day} ${MONTHS[b.month - 1]}`;
};

export const BondAnniversaryPage: React.FC<{
    space: ResolvedSpace;
    events: CalendarEvent[];
    onBack: () => void;
    onOpenCalendar: () => void;
    /** 新增、改、刪之後（重新讀行事曆） */
    onChanged: () => void;
    /** 生日卡點了：去神經鏈接的角色頁改（身份卡的生日在這頁直接開身份卡） */
    onOpenCharacter: (charId: string) => void;
    addToast: Toast;
}> = ({ space, events, onBack, onOpenCalendar, onChanged, onOpenCharacter, addToast }) => {
    const who = useMemo(() => ({ charIds: space.kind === 'pair' ? [space.char.id, space.other!.id] : [space.char.id], personaKey: space.personaKey }), [space]);
    const cards = useMemo(() => spaceAnniversaries(events, who, space.todayKey), [events, who, space.todayKey]);
    const [index, setIndex] = useState(0);
    const [photos, setPhotos] = useState<Record<string, string>>(space.bond.anniversaryPhotos || {});
    const [frames, setFrames] = useState<Record<string, PhotoFrame>>(space.bond.anniversaryPhotoFrames || {});
    const [images, setImages] = useState<Record<string, GalleryImage>>({});
    const [framing, setFraming] = useState(false);
    const [menu, setMenu] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);
    const [picking, setPicking] = useState(false);
    const [editing, setEditing] = useState<CalendarEvent | 'new' | null>(null);
    const [pendingFocus, setPendingFocus] = useState<string | null>(null);
    const [editingPersona, setEditingPersona] = useState<string | null>(null);
    const fileRef = useRef<HTMLInputElement>(null);
    const touch = useRef<number | null>(null);

    useEffect(() => { setPhotos(space.bond.anniversaryPhotos || {}); }, [space.bond.anniversaryPhotos]);
    useEffect(() => { setFrames(space.bond.anniversaryPhotoFrames || {}); }, [space.bond.anniversaryPhotoFrames]);
    // 新增或改完回到那一張
    useEffect(() => {
        if (!pendingFocus) return;
        const i = cards.findIndex(c => c.event.id === pendingFocus);
        if (i >= 0) { setIndex(i); setPendingFocus(null); }
    }, [cards, pendingFocus]);
    useEffect(() => { if (index > 0 && index >= cards.length) setIndex(Math.max(0, cards.length - 1)); }, [cards.length, index]);

    const card: AnniversaryCard | undefined = cards[index];
    const photoId = card ? photos[card.event.id] : undefined;
    useEffect(() => {
        if (!photoId || images[photoId]) return;
        let alive = true;
        DB.getGalleryImageById(photoId).then(img => { if (alive && img) setImages(prev => ({ ...prev, [photoId]: img })); }).catch(() => undefined);
        return () => { alive = false; };
    }, [photoId, images]);
    const photoUrl = photoId ? images[photoId]?.url : undefined;
    const frame = card && frames[card.event.id] ? normalizePhotoFrame(frames[card.event.id]) : DEFAULT_PHOTO_FRAME;

    const go = (d: number) => setIndex(i => Math.min(cards.length - 1, Math.max(0, i + d)));
    /** 換照片（null＝拿掉）；換了照片取景就重來，有新照片接著開調整位置 */
    const savePhoto = async (eventId: string, galleryId: string | null) => {
        const next = { ...photos };
        if (galleryId) next[eventId] = galleryId; else delete next[eventId];
        setPhotos(next);
        setFrames(prev => { const m = { ...prev }; delete m[eventId]; return m; });
        await updateBond(space.id, b => {
            const map = { ...(b.anniversaryPhotos || {}) };
            if (galleryId) map[eventId] = galleryId; else delete map[eventId];
            const fm = { ...(b.anniversaryPhotoFrames || {}) };
            delete fm[eventId];
            return { ...b, anniversaryPhotos: map, anniversaryPhotoFrames: fm, updatedAt: Date.now() };
        });
        trackEvent('羁绊纪念日', { 动作: galleryId ? '换照片' : '拿掉照片' });
        if (galleryId) setFraming(true);
    };
    const saveFrame = async (eventId: string, f: PhotoFrame) => {
        setFrames(prev => ({ ...prev, [eventId]: f }));
        await updateBond(space.id, b => ({ ...b, anniversaryPhotoFrames: { ...(b.anniversaryPhotoFrames || {}), [eventId]: f }, updatedAt: Date.now() }));
        trackEvent('羁绊纪念日', { 动作: '调整位置' });
    };
    const upload = async (file: File) => {
        if (!card) return;
        try {
            const blob = await processImageToBlob(file, { maxWidth: 2048, quality: 0.9 });
            const url = await putImageBlob(blob);
            const image: GalleryImage = {
                id: makeLibraryImageId(), charId: '', url, timestamp: Date.now(), sender: 'user', origin: 'upload',
                access: { mode: 'none' }, savedDate: getLocalDateKey(new Date()), description: `紀念日照片：${card.event.title}`,
            };
            await DB.saveGalleryImage(image);
            setImages(prev => ({ ...prev, [image.id]: image }));
            await savePhoto(card.event.id, image.id);
            addToast('換好了（也存進資料庫，只有你看得到）', 'success');
        } catch (e: any) {
            addToast(`沒換成：${e?.message || e}`, 'error');
        }
    };
    const remove = async () => {
        if (!card) return;
        setConfirmDelete(false);
        try {
            await DB.deleteCalendarEvent(card.event.id);
            if (photos[card.event.id]) await savePhoto(card.event.id, null);
            trackEvent('羁绊纪念日', { 动作: '删除' });
            addToast('刪掉了', 'success');
            onChanged();
        } catch (e: any) {
            addToast(`沒刪成：${e?.message || e}`, 'error');
        }
    };

    // 這頁、調整位置、改身份卡都沒有 BondHeader，系統的返回自己接
    useYearBack(() => {
        if (framing && card && photoUrl) setFraming(false);
        else if (editingPersona) setEditingPersona(null);
        else if (confirmDelete) setConfirmDelete(false);
        else if (menu) setMenu(false);
        else onBack();
        return true;
    });

    if (picking && card) {
        return <BondPhotoPicker initial={photoId ? [photoId] : []} onBack={() => setPicking(false)}
            onDone={ids => { setPicking(false); const id = ids.filter(x => x !== photoId).at(-1) || ids.at(-1); if (id !== photoId) void savePhoto(card.event.id, id || null); }} />;
    }
    if (framing && card && photoUrl) {
        return <AnniversaryFramePage url={photoUrl} initial={frame} title={card.event.title} onBack={() => setFraming(false)}
            onSave={f => { setFraming(false); void saveFrame(card.event.id, f); }} />;
    }
    if (editingPersona) {
        return <UserPersonaEditor target={editingPersona === REAL_IDENTITY_PERSONA_ID ? 'real' : editingPersona} onClose={() => setEditingPersona(null)} />;
    }
    if (editing) {
        return <AnniversaryEditPage space={space} event={editing === 'new' ? undefined : editing} onBack={() => setEditing(null)} addToast={addToast}
            onSaved={id => { setEditing(null); setPendingFocus(id); onChanged(); }} />;
    }

    // 生日卡：照角色卡／身份卡現算的，不能在這裡刪改；點了去改生日的地方，數字只算「還有幾天」
    const birthday = card && isBirthdayEvent(card.event) ? { owner: birthdayEventOwner(card.event), next: nextBirthday(card.event.note, space.todayKey) } : null;
    const openCard = () => {
        if (!card) return;
        if (!birthday) { setEditing(card.event); return; }
        if (birthday.owner?.kind === 'persona') setEditingPersona(birthday.owner.id);
        else if (birthday.owner) onOpenCharacter(birthday.owner.id);
    };
    const iconBtn = 'h-10 w-10 grid place-items-center rounded-full text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.5)] active:bg-white/15';
    return (
        <div className="absolute inset-0 overflow-hidden bg-black bond-root" style={{ background: '#000' }}
            onTouchStart={e => { touch.current = e.touches[0].clientX; }}
            onTouchEnd={e => { const x0 = touch.current; touch.current = null; if (x0 === null) return; const dx = e.changedTouches[0].clientX - x0; if (Math.abs(dx) > 48) go(dx < 0 ? 1 : -1); }}>
            {/* 照片（點了換） */}
            <button type="button" className="absolute inset-x-0 top-0 bottom-[250px] block w-full overflow-hidden" aria-label="換照片" disabled={!card} onClick={() => setMenu(true)}>
                {photoUrl ? (
                    <FramedPhoto original url={photoUrl} frame={frame} className="h-full w-full" />
                ) : (
                    <div className="h-full w-full flex flex-col items-center justify-center gap-2 text-white/80"
                        style={{ background: 'radial-gradient(120% 90% at 30% 20%, #b8505f 0%, #6e2235 45%, #2a0b14 100%)' }}>
                        {card && <><ImageSquare size={34} weight="light" /><span className="text-[12.5px] tracking-wide">點這裡放一張照片</span></>}
                    </div>
                )}
            </button>
            {/* 底下那塊黑 */}
            <div className="absolute inset-x-0 bottom-0 h-[250px] bg-black" />

            {/* 頂端：返回、行事曆、刪除、新增 */}
            <div className="absolute inset-x-0 top-0 flex items-center justify-between px-4" style={{ paddingTop: 'max(calc(var(--safe-top, 0px) + 10px), 34px)' }}>
                <button type="button" onClick={onBack} aria-label="返回" className="h-10 w-10 grid place-items-center rounded-full bg-black/25 backdrop-blur-md text-white">
                    <CaretLeft size={20} />
                </button>
                <div className="flex items-center gap-1">
                    <button type="button" className={iconBtn} aria-label="到行事曆" onClick={onOpenCalendar}><CalendarBlank size={24} /></button>
                    {card && !birthday && <button type="button" className={iconBtn} aria-label="刪掉這個紀念日" onClick={() => setConfirmDelete(true)}><Trash size={22} /></button>}
                    <button type="button" className={iconBtn} aria-label="新增紀念日" onClick={() => setEditing('new')}><Plus size={26} /></button>
                </div>
            </div>

            {/* 白色小卡 390×270，壓在黑塊上 */}
            <div className="absolute left-0 bottom-[40px] h-[270px] bg-white text-[#1d1418] flex flex-col" style={{ width: 'min(390px, calc(100% - 50px))' }}>
                {card ? (
                    <>
                        <div className="flex items-start justify-between px-7 pt-6">
                            <div>
                                <div className="leading-none" style={{ fontFamily: PLAYFAIR, fontSize: 58 }}>
                                    {birthday ? (birthday.next?.daysLeft ?? 0) : (card.since ?? card.daysLeft ?? 0)}
                                </div>
                                <div className="mt-2 text-[11px] tracking-[0.18em] text-[#a8939a]">{birthday ? (birthday.next?.daysLeft === 0 ? '就 是 今 天' : '還 有 · 天') : card.since !== null ? '至 今 · 天' : '還 有 · 天'}</div>
                            </div>
                            <div className="flex items-center gap-4 pt-3">
                                <button type="button" aria-label="上一個" disabled={index === 0} onClick={() => go(-1)} className="disabled:text-[#c9c2c4] text-[#1d1418]"><ArrowLeft size={28} weight="light" /></button>
                                <button type="button" aria-label="下一個" disabled={index >= cards.length - 1} onClick={() => go(1)} className="disabled:text-[#c9c2c4] text-[#1d1418]"><ArrowRight size={28} weight="light" /></button>
                            </div>
                        </div>
                        <button type="button" className="mt-auto px-7 pb-6 text-left" onClick={openCard}
                            aria-label={birthday ? (birthday.owner?.kind === 'persona' ? '到身份卡改生日' : '到角色頁改生日') : '改這個紀念日'}>
                            {birthday ? (
                                <div className="mb-1.5 text-[11.5px] text-[#a8939a]">
                                    {birthday.next?.age !== undefined ? `${birthday.next.daysLeft === 0 ? '今天' : '這次'}滿 ${birthday.next.age} 歲 · ` : ''}{birthday.owner?.kind === 'persona' ? '在身份卡上改' : '在神經鏈接的角色頁改'}
                                </div>
                            ) : card.daysLeft !== null && card.since !== null && (
                                <div className="mb-1.5 text-[11.5px] text-[#a8939a]">{card.daysLeft === 0 ? '就是今天' : `下一次還有 ${card.daysLeft} 天`}</div>
                            )}
                            <div className="text-[19px] leading-snug line-clamp-2">{card.event.title}</div>
                            <div className="mt-1 text-[16px] italic text-[#E7C7CF]" style={{ fontFamily: PLAYFAIR }}>{birthday ? birthdayDateLabel(card.event.note) : anniversaryDateLabel(card.anchor)}</div>
                        </button>
                        {cards.length > 1 && (
                            <div className="absolute right-4 bottom-3 text-[10.5px] tabular-nums text-[#c9bcc0]" style={{ fontFamily: PLAYFAIR }}>{index + 1} / {cards.length}</div>
                        )}
                    </>
                ) : (
                    <div className="m-auto px-8 text-center">
                        <div className="text-[15px]">還沒有紀念日</div>
                        <p className="mt-1.5 text-[12px] leading-relaxed text-[#a8939a]">按右上的 ＋ 記一個；行事曆裡跟{space.kind === 'pair' ? '他們' : '你們'}有關的紀念日也會出現在這裡。</p>
                        <button type="button" className="mt-4 inline-flex items-center gap-1 rounded-full bg-[#1d1418] px-5 py-2 text-[13px] text-white" onClick={() => setEditing('new')}><Plus size={14} />記一個紀念日</button>
                    </div>
                )}
            </div>

            <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />

            {/* 換照片：置中的小選單 */}
            {menu && card && (
                <div className="absolute inset-0 z-20 grid place-items-center bg-black/45 px-8" onClick={() => setMenu(false)}>
                    <div className="w-full max-w-[300px] rounded-2xl bg-white p-2 text-[#1d1418]" onClick={e => e.stopPropagation()}>
                        <div className="px-3 pt-2 pb-1 text-[12px] text-[#a8939a]">「{card.event.title}」的照片</div>
                        <button type="button" className="w-full rounded-xl px-3 py-3 text-left text-[14px] active:bg-black/5" onClick={() => { setMenu(false); fileRef.current?.click(); }}>上傳照片</button>
                        <button type="button" className="w-full rounded-xl px-3 py-3 text-left text-[14px] active:bg-black/5" onClick={() => { setMenu(false); setPicking(true); }}>從資料庫選</button>
                        {photoUrl && <button type="button" className="w-full rounded-xl px-3 py-3 text-left text-[14px] active:bg-black/5" onClick={() => { setMenu(false); setFraming(true); }}>調整位置</button>}
                        {photoId && <button type="button" className="w-full rounded-xl px-3 py-3 text-left text-[14px] text-[#8e2d3b] active:bg-black/5" onClick={() => { setMenu(false); void savePhoto(card.event.id, null); }}>拿掉照片</button>}
                        <button type="button" className="w-full rounded-xl px-3 py-3 text-left text-[14px] text-[#a8939a] active:bg-black/5" onClick={() => setMenu(false)}>取消</button>
                    </div>
                </div>
            )}
            {confirmDelete && card && (
                <div className="absolute inset-0 z-20 grid place-items-center bg-black/45 px-8" onClick={() => setConfirmDelete(false)}>
                    <div className="w-full max-w-[300px] rounded-2xl bg-white p-5 text-[#1d1418]" onClick={e => e.stopPropagation()}>
                        <div className="text-[15px]">刪掉「{card.event.title}」？</div>
                        <p className="mt-1.5 text-[12px] leading-relaxed text-[#8a777d]">行事曆上的這個紀念日也會一起刪掉；照片留在資料庫。</p>
                        <div className="mt-4 flex gap-2">
                            <button type="button" className="flex-1 rounded-xl border border-[#e6dade] py-2.5 text-[13.5px]" onClick={() => setConfirmDelete(false)}>先不要</button>
                            <button type="button" className="flex-1 rounded-xl bg-[#8e2d3b] py-2.5 text-[13.5px] text-white" onClick={() => void remove()}>刪掉</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

/**
 * 調整照片位置：版面跟小卡一模一樣（照片區、白卡、黑塊），白卡和黑塊半透明，看得到哪裡會被蓋住；
 * 拖照片挑要露哪一塊，兩指（或滑鼠滾輪、下面的拉桿）縮放，最小就是剛好蓋滿。
 */
const AnniversaryFramePage: React.FC<{
    url: string;
    initial: PhotoFrame;
    title: string;
    onBack: () => void;
    onSave: (f: PhotoFrame) => void;
}> = ({ url, initial, title, onBack, onSave }) => {
    const [f, setF] = useState<PhotoFrame>(initial);
    // 拉桿沒有手指位置：框中央那一點不動（x、y 本來就是中央那點，只換倍數；邊界由排版夾住）
    const setZoom = (zoom: number) => setF(prev => ({ ...prev, zoom: Math.min(MAX_PHOTO_ZOOM, Math.max(1, zoom)) }));
    return (
        <div className="absolute inset-0 overflow-hidden bond-root" style={{ background: '#000' }}>
            <div className="absolute inset-x-0 top-0 bottom-[250px]">
                <FramedPhoto original url={url} frame={f} onFrame={setF} className="h-full w-full" />
            </div>
            <div className="absolute inset-x-0 bottom-0 h-[250px] bg-black/70 pointer-events-none" />
            <div className="absolute left-0 bottom-[40px] h-[270px] bg-white/35 border border-dashed border-white/80 pointer-events-none grid place-items-center" style={{ width: 'min(390px, calc(100% - 50px))' }}>
                <span className="text-[12px] tracking-wide text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">小卡蓋住的地方</span>
            </div>

            <div className="absolute inset-x-0 top-0 px-4 flex items-center justify-between" style={{ paddingTop: 'max(calc(var(--safe-top, 0px) + 10px), 34px)' }}>
                <button type="button" onClick={onBack} className="h-9 rounded-full bg-black/45 backdrop-blur-md px-4 text-[13.5px] text-white">取消</button>
                <div className="min-w-0 px-3 text-center text-[12.5px] text-white drop-shadow-[0_1px_3px_rgba(0,0,0,0.6)] truncate">{title}</div>
                <button type="button" onClick={() => onSave(f)} className="h-9 rounded-full bg-white px-4 text-[13.5px] text-[#1d1418]">好了</button>
            </div>
            <div className="absolute inset-x-0 px-5 pointer-events-none flex flex-col items-center gap-2.5" style={{ top: 'max(calc(var(--safe-top, 0px) + 58px), 82px)' }}>
                <p className="text-center text-[11.5px] text-white/90 drop-shadow-[0_1px_2px_rgba(0,0,0,0.6)]">拖動照片挑要露出的地方，兩指可以放大</p>
                <div className="pointer-events-auto flex w-full max-w-[320px] items-center gap-3 rounded-full bg-black/50 backdrop-blur-md px-4 py-1.5 text-white">
                    <span className="text-[11.5px] shrink-0">縮放</span>
                    <input type="range" min={1} max={MAX_PHOTO_ZOOM} step={0.01} value={f.zoom} aria-label="縮放"
                        onChange={e => setZoom(Number(e.target.value))} className="flex-1 accent-white" />
                    <button type="button" className="shrink-0 text-[11.5px] text-white/85" onClick={() => setF(DEFAULT_PHOTO_FRAME)}>置中</button>
                </div>
            </div>
        </div>
    );
};

/** 新增／改一個紀念日：寫進行事曆（身份卡 × 角色：你的卡＋TA；角色之間：兩人） */
const AnniversaryEditPage: React.FC<{
    space: ResolvedSpace;
    event?: CalendarEvent;
    onBack: () => void;
    onSaved: (id: string) => void;
    addToast: Toast;
}> = ({ space, event, onBack, onSaved, addToast }) => {
    const [title, setTitle] = useState(event?.title || '');
    const [date, setDate] = useState(event?.start.slice(0, 10) || space.todayKey);
    const [note, setNote] = useState(event?.note || '');
    const [yearly, setYearly] = useState(event ? event.repeat === 'yearly' : true);
    const [remember, setRemember] = useState(event ? !!event.charRemembers : true);
    const [busy, setBusy] = useState(false);
    const ok = title.trim() && /^\d{4}-\d{2}-\d{2}$/.test(date);
    const save = async () => {
        if (!ok) return;
        setBusy(true);
        try {
            const base = { title: title.trim(), start: date, allDay: true, kind: 'anniversary' as const, charRemembers: remember, ...(note.trim() ? { note: note.trim() } : {}) };
            let saved: CalendarEvent;
            if (event) {
                saved = { ...event, ...base, updatedAt: Date.now() };
                if (!note.trim()) delete saved.note;
                if (yearly) saved.repeat = 'yearly'; else delete saved.repeat;
            } else {
                const owner = space.kind === 'pair' ? charParticipant(space.char.id) : personaParticipant(space.personaKey);
                const participants = space.kind === 'pair' ? [charParticipant(space.other!.id)] : [charParticipant(space.char.id)];
                saved = newEvent({ owner, participants, ...base, ...(yearly ? { repeat: 'yearly' as const } : {}), source: 'user' });
            }
            await DB.saveCalendarEvent(saved);
            trackEvent('羁绊纪念日', { 动作: event ? '修改' : '新增' });
            addToast(event ? '改好了' : '記下了', 'success');
            onSaved(saved.id);
        } catch (e: any) {
            addToast(`沒存成：${e?.message || e}`, 'error');
            setBusy(false);
        }
    };
    const toggle = (on: boolean, set: (v: boolean) => void, label: string, hint: string) => (
        <label className="flex items-start justify-between gap-3 py-3">
            <span><span className="block text-[13.5px]">{label}</span><span className="block mt-0.5 text-[11.5px] text-[var(--bond-muted)]">{hint}</span></span>
            <input type="checkbox" className="mt-1 h-4 w-4 accent-[var(--bond-accent)]" checked={on} onChange={() => set(!on)} />
        </label>
    );
    return (
        <div className="absolute inset-0 flex flex-col bond-root">
            <BondHeader title={event ? '改紀念日' : '記一個紀念日'} onBack={onBack} />
            <div className="flex-1 overflow-y-auto no-scrollbar px-5 py-5 space-y-5">
                <section><SectionLabel>是 什 麼 日 子</SectionLabel><input className="bond-input bond-serif" value={title} maxLength={40} placeholder="例如：在一起紀念日" onChange={e => setTitle(e.target.value)} /></section>
                <section><SectionLabel>第 一 次 那 天</SectionLabel><input type="date" className="bond-input tabular-nums" value={date} onChange={e => setDate(e.target.value)} /></section>
                <section><SectionLabel>想 記 一 句（可 以 空 著）</SectionLabel><textarea className="bond-input min-h-[80px] leading-relaxed" value={note} maxLength={200} onChange={e => setNote(e.target.value)} /></section>
                <section className="divide-y divide-[var(--bond-line)] bond-hair border-y">
                    {toggle(yearly, setYearly, '每年都記得', '每年這天都是紀念日；關掉就只有那一天')}
                    {toggle(remember, setRemember, space.kind === 'pair' ? '讓他們記住這一天' : '讓 TA 記住這一天', '快到的時候 TA 會知道')}
                </section>
                <p className="text-[11.5px] leading-relaxed text-[var(--bond-muted)]">存在行事曆裡，行事曆那邊也看得到、改得到。</p>
            </div>
            <div className="shrink-0 px-5 pt-3 border-t bond-hair" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 12px)' }}>
                <button type="button" className="bond-btn bond-btn-primary w-full" disabled={!ok || busy} onClick={() => void save()}>{busy ? '存檔中…' : '存'}</button>
            </div>
        </div>
    );
};
