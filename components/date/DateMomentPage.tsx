import React, { useEffect, useState } from 'react';
import { ArrowCounterClockwise, ArrowLeft, ArrowsClockwise, DownloadSimple, PencilSimple, Sparkle, SpinnerGap, Trash } from '@phosphor-icons/react';
import type { CharacterProfile, ImageGenApiConfig, Message } from '../../types';
import TokenImg from '../os/TokenImg';
import ExpandableTextarea from '../common/ExpandableTextarea';
import ImageStylePicker, { EMPTY_PICK, type ImageStylePick } from '../image/ImageStylePicker';
import { describeMomentLock } from '../../utils/dateMoment';

/**
 * 見面「拍下這一刻」的照片頁（2026-12-06，utils/dateMoment.ts）：點見面記錄裡的照片打開，全螢幕。
 * 保存、照同一段描述重洗、改畫面描述（自己改，或說一句想怎麼改讓 AI 改寫）、這次換畫風／API、刪掉。
 * 寫庫都交給 DateApp；這裡只管畫面和輸入。
 */
interface Props {
    char: CharacterProfile;
    userName: string;
    msg: Message;
    imageConfig: ImageGenApiConfig | undefined;
    /** 這次洗之前那張還在：可以換回去 */
    canRevert: boolean;
    onClose: () => void;
    onSave: () => Promise<void>;
    onRepaint: (scene: string, pick: ImageStylePick, how: 'same' | 'edited' | 'revised') => Promise<boolean>;
    onRevise: (scene: string, instruction: string) => Promise<string>;
    onRevert: () => Promise<void>;
    onDelete: () => Promise<void>;
}

const DateMomentPage: React.FC<Props> = ({ char, userName, msg, imageConfig, canRevert, onClose, onSave, onRepaint, onRevise, onRevert, onDelete }) => {
    const scene = typeof msg.metadata?.imagePrompt === 'string' ? msg.metadata.imagePrompt : '';
    const [mode, setMode] = useState<'view' | 'edit'>('view');
    const [draft, setDraft] = useState(scene);
    const [instruction, setInstruction] = useState('');
    const [revised, setRevised] = useState(false);
    const [pick, setPick] = useState<ImageStylePick>(EMPTY_PICK);
    const [busy, setBusy] = useState<'' | 'paint' | 'revise' | 'save' | 'revert' | 'delete'>('');
    const [error, setError] = useState('');
    const [confirmDelete, setConfirmDelete] = useState(false);

    // 換了一張（重洗、換回上一張）就把編輯框對回現在這張的描述
    useEffect(() => { setDraft(scene); setRevised(false); }, [scene]);

    const run = async (kind: typeof busy, task: () => Promise<void>) => {
        if (busy) return;
        setBusy(kind);
        setError('');
        try { await task(); } catch (e: any) { setError(e?.message || String(e)); } finally { setBusy(''); }
    };

    const repaint = (text: string, how: 'same' | 'edited' | 'revised') => run('paint', async () => {
        const ok = await onRepaint(text, pick, how);
        if (ok) { setMode('view'); setInstruction(''); }
    });

    const revise = () => run('revise', async () => {
        const next = await onRevise(draft, instruction);
        setDraft(next);
        setRevised(true);
    });

    const lockText = describeMomentLock(msg.metadata?.momentLock, msg.metadata?.momentLockError);
    const iconBtn = 'flex flex-col items-center gap-1 text-[10px] font-semibold text-white/75 disabled:opacity-40';
    const iconWrap = 'w-11 h-11 rounded-full bg-white/10 grid place-items-center';

    if (mode === 'edit') {
        const draftEdited = draft.trim() !== scene.trim();
        return (
            <div className="absolute inset-0 z-[150] flex flex-col bg-stone-100 text-slate-800" data-testid="date-moment-edit">
                <header className="shrink-0 border-b border-slate-200 bg-white" style={{ paddingTop: 'max(1rem, var(--safe-top))' }}>
                    <div className="h-14 px-4 flex items-center gap-3">
                        <button onClick={() => { setMode('view'); setError(''); }} disabled={!!busy} className="w-9 h-9 rounded-full grid place-items-center disabled:opacity-40" aria-label="返回"><ArrowLeft size={20} /></button>
                        <h1 className="flex-1 font-semibold">改這張照片</h1>
                    </div>
                </header>
                <main className="flex-1 overflow-y-auto px-5 py-5">
                    <div className="max-w-2xl mx-auto space-y-6">
                        <div className="flex gap-3 items-start">
                            <TokenImg value={msg.content} alt="" className="w-20 h-20 rounded-xl object-cover shrink-0 ring-1 ring-slate-200" />
                            <p className="text-[11px] leading-5 text-slate-500">改的是畫面描述，按「照這段重新洗」會用新的描述再洗一張，蓋掉見面記錄和資料庫裡這張；離開照片頁前都能換回上一張。生成時還會自動加上{char.name}和{userName || '你'}的長相，有參考圖就鎖臉。</p>
                        </div>

                        <section>
                            <div className="text-sm font-semibold">說一句想怎麼改</div>
                            <p className="mt-1 text-[10px] text-slate-500">例如：讓他笑出來、換成從背後拍、天色暗一點、兩個人靠近一些。AI 會照這句改寫底下的描述，其他照舊。</p>
                            <div className="mt-2 flex gap-2">
                                <input value={instruction} onChange={e => setInstruction(e.target.value)} placeholder="想怎麼改…" data-testid="date-moment-instruction"
                                    className="min-w-0 flex-1 rounded-2xl border border-slate-200 bg-white px-3 py-2.5 text-[13px] outline-none" />
                                <button type="button" onClick={revise} disabled={!!busy || !instruction.trim() || !draft.trim()} data-testid="date-moment-revise"
                                    className="shrink-0 h-10 px-3 rounded-2xl bg-violet-600 text-white text-[12px] font-bold inline-flex items-center gap-1.5 disabled:opacity-40">
                                    {busy === 'revise' ? <SpinnerGap size={14} className="animate-spin" /> : <Sparkle size={14} weight="fill" />}改寫描述
                                </button>
                            </div>
                        </section>

                        <section>
                            <div className="flex items-center justify-between gap-3">
                                <div className="text-sm font-semibold">畫面描述</div>
                                {draftEdited && <button type="button" onClick={() => { setDraft(scene); setRevised(false); }} disabled={!!busy} className="text-[11px] text-slate-500 underline disabled:opacity-40">改回原本的</button>}
                            </div>
                            {revised && <p className="mt-1 text-[10px] text-violet-600">AI 改寫好了，可以再自己改一改。</p>}
                            <ExpandableTextarea title="畫面描述" wrapperClassName="mt-2" value={draft} onChange={v => { setDraft(v); }} rows={7}
                                className="w-full min-h-40 rounded-2xl border border-slate-200 bg-white p-4 text-[13px] leading-6 outline-none resize-y" />
                        </section>

                        <section>
                            <div className="text-sm font-semibold">這次的畫風</div>
                            <ImageStylePicker config={imageConfig} feature="dateMoment" char={char} value={pick} onChange={setPick} className="mt-2" />
                        </section>

                        {error && <p className="text-[11px] text-rose-600" data-testid="date-moment-error">{error}</p>}
                    </div>
                </main>
                <footer className="shrink-0 px-4 pt-3 border-t border-slate-200 bg-white" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 12px)' }}>
                    <div className="max-w-2xl mx-auto flex gap-2">
                        <button type="button" onClick={() => { setMode('view'); setError(''); }} disabled={!!busy} className="flex-1 rounded-2xl bg-slate-100 py-3.5 text-sm font-bold text-slate-500 disabled:opacity-40">取消</button>
                        <button type="button" onClick={() => repaint(draft, revised ? 'revised' : draftEdited ? 'edited' : 'same')} disabled={!!busy || !draft.trim()} data-testid="date-moment-repaint-edited"
                            className="flex-[2] rounded-2xl bg-slate-900 py-3.5 text-sm font-bold text-white inline-flex items-center justify-center gap-2 disabled:opacity-40">
                            {busy === 'paint' ? <><SpinnerGap size={16} className="animate-spin" />洗照片中…</> : '照這段重新洗'}
                        </button>
                    </div>
                </footer>
            </div>
        );
    }

    return (
        <div className="absolute inset-0 z-[150] flex flex-col bg-black text-white" data-testid="date-moment-page">
            <header className="shrink-0" style={{ paddingTop: 'max(1rem, var(--safe-top))' }}>
                <div className="h-14 px-4 flex items-center gap-3">
                    <button onClick={onClose} disabled={busy === 'paint'} className="w-9 h-9 rounded-full bg-white/10 grid place-items-center disabled:opacity-40" aria-label="返回"><ArrowLeft size={20} /></button>
                    <div className="min-w-0 flex-1">
                        <h1 className="text-sm font-semibold">拍下這一刻</h1>
                        {lockText && <div className="text-[10px] text-white/45 truncate">{lockText}</div>}
                    </div>
                </div>
            </header>
            <main className="relative flex-1 min-h-0 flex items-center justify-center px-3">
                <TokenImg original value={msg.content} alt="拍下這一刻" className={`max-w-full max-h-full object-contain rounded-lg ${busy === 'paint' ? 'opacity-40' : ''}`} />
                {busy === 'paint' && <div className="absolute inset-0 grid place-items-center"><span className="inline-flex items-center gap-2 rounded-full bg-black/60 px-4 py-2 text-[12px]"><SpinnerGap size={15} className="animate-spin" />洗照片中…</span></div>}
            </main>
            {scene && (
                <details className="shrink-0 mx-4 mt-3 rounded-2xl bg-white/5 px-4 py-2.5 text-[11px] leading-5 text-white/60">
                    <summary className="cursor-pointer text-white/75 font-semibold">畫面描述</summary>
                    <p className="mt-1.5 whitespace-pre-wrap">{scene}</p>
                </details>
            )}
            {error && <p className="shrink-0 mx-4 mt-2 text-[11px] text-rose-300" data-testid="date-moment-error">{error}</p>}
            {canRevert && (
                <div className="shrink-0 mx-4 mt-2">
                    <button type="button" onClick={() => void run('revert', onRevert)} disabled={!!busy} data-testid="date-moment-revert"
                        className="w-full rounded-2xl bg-white/10 py-2.5 text-[12px] font-semibold text-white/85 inline-flex items-center justify-center gap-1.5 disabled:opacity-40">
                        <ArrowCounterClockwise size={14} weight="bold" />換回上一張
                    </button>
                </div>
            )}
            <footer className="shrink-0 px-6 pt-4" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 16px)' }}>
                {confirmDelete ? (
                    <div className="rounded-2xl bg-white/10 p-4 text-center" data-testid="date-moment-confirm-delete">
                        <div className="text-[13px] font-bold">從見面記錄刪掉這張？</div>
                        <div className="mt-1 text-[11px] text-white/50">資料庫裡那張會留著。</div>
                        <div className="mt-3 flex gap-2">
                            <button type="button" onClick={() => setConfirmDelete(false)} disabled={!!busy} className="flex-1 rounded-xl bg-white/10 py-2.5 text-[12px] font-bold">取消</button>
                            <button type="button" onClick={() => void run('delete', onDelete)} disabled={!!busy} className="flex-1 rounded-xl bg-rose-500/80 py-2.5 text-[12px] font-bold">刪掉</button>
                        </div>
                    </div>
                ) : (
                    <div className="flex items-start justify-between">
                        <button type="button" className={iconBtn} onClick={() => void run('save', onSave)} disabled={!!busy} aria-label="保存照片">
                            <span className={iconWrap}>{busy === 'save' ? <SpinnerGap size={18} className="animate-spin" /> : <DownloadSimple size={18} weight="bold" />}</span>保存
                        </button>
                        <button type="button" className={iconBtn} onClick={() => repaint(scene, 'same')} disabled={!!busy || !scene} aria-label="照同一段描述重洗" data-testid="date-moment-repaint">
                            <span className={iconWrap}><ArrowsClockwise size={18} weight="bold" className={busy === 'paint' ? 'animate-spin' : ''} /></span>重洗一張
                        </button>
                        <button type="button" className={iconBtn} onClick={() => { setDraft(scene); setRevised(false); setError(''); setMode('edit'); }} disabled={!!busy} aria-label="改這張照片" data-testid="date-moment-edit-open">
                            <span className={iconWrap}><PencilSimple size={18} weight="bold" /></span>改照片
                        </button>
                        <button type="button" className={iconBtn} onClick={() => setConfirmDelete(true)} disabled={!!busy} aria-label="刪掉這張">
                            <span className={`${iconWrap} text-rose-200`}><Trash size={18} weight="bold" /></span>刪掉
                        </button>
                    </div>
                )}
            </footer>
        </div>
    );
};

export default DateMomentPage;
