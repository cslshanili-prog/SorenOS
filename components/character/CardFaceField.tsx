/**
 * 角色設定頁的「卡面」（2026-11-30）：神經鏈接列表那張直式卡用哪張圖、怎麼取景。
 * 卡面圖可選（直的全身／半身照）；沒有就用頭像。取景跟羈絆紀念日小卡同一套（utils/bond/photoFrame.ts）。
 */
import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CharacterProfile } from '../../types';
import { processImage } from '../../utils/file';
import { migrateDataUrlToRef } from '../../utils/blobRef';
import { DEFAULT_PHOTO_FRAME, MAX_PHOTO_ZOOM, type PhotoFrame } from '../../utils/bond/photoFrame';
import { tileImage } from '../../utils/characterTile';
import { FramedPhoto } from '../bond/FramedPhoto';
import { CharacterTile } from './CharacterTile';

type ChangeFn = (field: keyof CharacterProfile, value: any) => void;

export const CardFaceField: React.FC<{
    char: CharacterProfile;
    onChange: ChangeFn;
    addToast?: (msg: string, type?: 'success' | 'error' | 'info') => void;
}> = ({ char, onChange, addToast }) => {
    const fileRef = useRef<HTMLInputElement>(null);
    const [busy, setBusy] = useState(false);
    const [framing, setFraming] = useState(false);
    const image = tileImage(char);
    const frameField: keyof CharacterProfile = image?.source === 'card' ? 'cardImageFrame' : 'avatarCardFrame';

    const upload = async (file: File) => {
        setBusy(true);
        try {
            // 卡面是直式大圖，比頭像多留一點解析度
            const data = await processImage(file, { maxWidth: 1600 });
            onChange('cardImage', await migrateDataUrlToRef(data));
            onChange('cardImageFrame', undefined);
            setFraming(true);
        } catch (e: any) {
            addToast?.(e?.message || '圖片讀不了', 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div>
            <div className="mb-1.5 px-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">卡面</div>
            <div className="flex gap-4 rounded-3xl border border-slate-100 bg-white p-3 shadow-sm">
                <div className="w-28 shrink-0">
                    <CharacterTile char={char} noMenu onOpen={() => image && setFraming(true)} onDelete={() => { /* 這裡只是預覽 */ }} />
                </div>
                <div className="flex min-w-0 flex-1 flex-col justify-center gap-2">
                    <p className="text-[11px] leading-relaxed text-slate-400">
                        神經鏈接列表上的那張卡。可以另外放一張直的照片（全身、半身都好）；沒放就用頭像。
                    </p>
                    <input ref={fileRef} type="file" accept="image/*" className="hidden"
                        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f); }} />
                    <button type="button" disabled={busy} onClick={() => fileRef.current?.click()}
                        className="rounded-full bg-violet-50 px-3 py-2 text-[12px] font-bold text-violet-600 active:bg-violet-100 disabled:opacity-50">
                        {busy ? '處理中…' : char.cardImage ? '換一張卡面圖' : '上傳卡面圖'}
                    </button>
                    {image && (
                        <button type="button" onClick={() => setFraming(true)}
                            className="rounded-full bg-slate-100 px-3 py-2 text-[12px] font-bold text-slate-600 active:bg-slate-200">
                            調整取景{image.source === 'avatar' ? '（頭像）' : ''}
                        </button>
                    )}
                    {char.cardImage && (
                        <button type="button" onClick={() => { onChange('cardImage', undefined); onChange('cardImageFrame', undefined); }}
                            className="text-[11.5px] text-slate-400 underline-offset-2 active:underline">
                            拿掉卡面圖，改用頭像
                        </button>
                    )}
                </div>
            </div>

            {framing && image && createPortal(
                <CardFramePage
                    url={image.url}
                    initial={image.frame}
                    title={`${char.name} 的卡面`}
                    onBack={() => setFraming(false)}
                    onSave={f => { onChange(frameField, f); setFraming(false); }}
                />,
                document.body,
            )}
        </div>
    );
};

/** 全螢幕取景：中間一個跟卡片一樣比例（2:3）的框，框外變暗；拖動、兩指或拉桿縮放 */
const CardFramePage: React.FC<{
    url: string;
    initial: PhotoFrame;
    title: string;
    onBack: () => void;
    onSave: (f: PhotoFrame) => void;
}> = ({ url, initial, title, onBack, onSave }) => {
    const [f, setF] = useState<PhotoFrame>(initial);
    const setZoom = (zoom: number) => setF(prev => ({ ...prev, zoom: Math.min(MAX_PHOTO_ZOOM, Math.max(1, zoom)) }));
    return (
        <div className="fixed inset-0 z-[400] flex flex-col bg-[#0f0d14] text-white animate-fade-in" role="dialog" aria-label="調整卡面取景">
            <div className="relative z-10 flex items-center justify-between px-4" style={{ paddingTop: 'max(calc(var(--safe-top, 0px) + 10px), 34px)' }}>
                <button type="button" onClick={onBack} className="h-9 rounded-full bg-white/10 px-4 text-[13.5px]">取消</button>
                <div className="min-w-0 truncate px-3 text-center text-[12.5px] text-white/85">{title}</div>
                <button type="button" onClick={() => onSave(f)} className="h-9 rounded-full bg-white px-4 text-[13.5px] text-[#1d1418]">好了</button>
            </div>
            <p className="relative z-10 mt-3 text-center text-[11.5px] text-white/70">拖動照片挑要露出的地方，兩指可以放大</p>
            <div className="flex flex-1 items-center justify-center px-10 py-5">
                <div className="relative aspect-[2/3] w-full max-w-[300px] overflow-hidden rounded-[1.6rem] bg-slate-200 shadow-[0_0_0_9999px_rgba(15,13,20,0.55)] ring-1 ring-white/40">
                    <FramedPhoto url={url} frame={f} onFrame={setF} className="h-full w-full" />
                    {/* 名字大概落在哪：下面這一塊會蓋上漸層和字 */}
                    <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[34%] border-t border-dashed border-white/45 bg-gradient-to-t from-black/45 to-transparent">
                        <span className="absolute inset-x-0 bottom-3 text-center text-[11px] text-white/80">名字和簡介在這裡</span>
                    </div>
                </div>
            </div>
            <div className="relative z-10 flex justify-center px-6" style={{ paddingBottom: 'max(calc(var(--safe-bottom, 0px) + 18px), 24px)' }}>
                <div className="flex w-full max-w-[320px] items-center gap-3 rounded-full bg-white/10 px-4 py-2">
                    <span className="shrink-0 text-[11.5px]">縮放</span>
                    <input type="range" min={1} max={MAX_PHOTO_ZOOM} step={0.01} value={f.zoom} aria-label="縮放"
                        onChange={e => setZoom(Number(e.target.value))} className="flex-1 accent-white" />
                    <button type="button" className="shrink-0 text-[11.5px] text-white/85" onClick={() => setF(DEFAULT_PHOTO_FRAME)}>置中</button>
                </div>
            </div>
        </div>
    );
};

export default CardFaceField;
