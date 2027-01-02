import { hasTimeAwareness } from '../../utils/timeAwareness';
import React, { useEffect, useMemo, useState } from 'react';
import { pickOptions, type ImageStylePick } from '../image/ImageStylePicker';
import { canGenerateFor, isImageFeatureOff } from '../../utils/imageStyle';
import { ArrowsClockwise, CalendarBlank, CircleNotch, DownloadSimple, PaperPlaneTilt, PencilSimple, Sparkle, Trash, X } from '@phosphor-icons/react';
import ImagePromptEditor from '../chat/ImagePromptEditor';
import type { CharacterProfile, ImageGenApiConfig, TrajectoryOotdPost } from '../../types';
import TokenImg from '../os/TokenImg';
import {
    OOTD_FACE_NOTE,
    buildTrajectoryOotdPrompt, createTrajectoryOotdPost, groupTrajectoryOotdByDate, parseTrajectoryOotdDraft,
} from '../../utils/trajectory';
import { ContextBuilder } from '../../utils/context';
import { safeResponseJson, extractContent, extractJson } from '../../utils/safeApi';
import { generateImage, buildCharacterImagePrompt, resolveCharacterReferenceImage } from '../../utils/imageGeneration';
import { deleteBlobRefIfUnreferenced, getBlobForRef, migrateDataUrlToRef } from '../../utils/blobRef';
import { shareOrDownloadBlob } from '../../utils/shareExport';
import { DB } from '../../utils/db';
import { isScheduleFeatureOn } from '../../utils/scheduleFeature';
import { getDailyScheduleForChar } from '../../utils/dailySchedule';
import { syncButtonLabel, syncToastText, upsertChatCard } from '../../utils/chatCardSync';

/** 帶參考圖時加上 OOTD 的臉部要求；沒帶參考圖（角色沒開）就不加，免得要求一張沒有的臉。 */
const withOotdFaceNote = (prompt: string, withReference: boolean) => (withReference ? `${prompt}\n${OOTD_FACE_NOTE}` : prompt);
import { resolveCharTimeZone, nowInTimeZone } from '../../utils/timezone';

import { withApiCallMeta } from '../../utils/apiCallLog';
interface Props {
    char: CharacterProfile;
    posts: TrajectoryOotdPost[];
    onCommit: (next: TrajectoryOotdPost[]) => void;
    apiConfig: { baseUrl: string; apiKey: string; model: string } | null | undefined;
    imageGenConfig: ImageGenApiConfig | undefined;
    addToast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

const formatDateHeading = (dateKey: string): string => {
    const [, m, d] = dateKey.split('-');
    return `${parseInt(m, 10)}月${parseInt(d, 10)}日`;
};

const formatTime = (ts: number): string => {
    const d = new Date(ts);
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

/**
 * 拼「現在幾點／正在做什麼」給 OOTD 生成用，讓穿搭貼合當下時間和日程——不然模型不知道
 * 現在是深夜還是工作時段，穿搭跟時間/日程對不上（深夜穿正裝、運動時段穿西裝這類）。
 * 日程總開關關著（isScheduleFeatureOn=false）或讀取失敗時，退化成只給基礎時間塊。
 */
const buildOotdTimeContext = async (char: CharacterProfile): Promise<string> => {
    const timeAwareness = ContextBuilder.buildTimeAwarenessBlock(char);
    if (!isScheduleFeatureOn(char)) return timeAwareness;
    try {
        const schedule = await getDailyScheduleForChar(char);
        if (!schedule) return timeAwareness;
        const charNow = nowInTimeZone(resolveCharTimeZone(char));
        const scheduleNote = ContextBuilder.buildScheduleInjection(schedule, undefined, charNow, {
            includeFullDay: false,
            includeClock: hasTimeAwareness(char),
        });
        return `${timeAwareness}${scheduleNote}`;
    } catch (e) {
        console.warn('[Trajectory] OOTD 讀取日程失敗，跳過日程上下文:', e);
        return timeAwareness;
    }
};

const TrajectoryOotdTab: React.FC<Props> = ({ char, posts, onCommit, apiConfig, imageGenConfig, addToast }) => {
    const [dateFilter, setDateFilter] = useState<string>('all');
    const [showDatePicker, setShowDatePicker] = useState(false);
    const [generating, setGenerating] = useState(false);
    const [detailPost, setDetailPost] = useState<TrajectoryOotdPost | null>(null);
    const [regeneratingPhoto, setRegeneratingPhoto] = useState(false);
    const [savingPhoto, setSavingPhoto] = useState(false);
    const [syncingToChat, setSyncingToChat] = useState(false);
    const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
    const [editingPhotoPrompt, setEditingPhotoPrompt] = useState(false);
    // 換一張、關掉詳情時收起「改照片描述」抽屜
    useEffect(() => { setEditingPhotoPrompt(false); }, [detailPost?.id]);

    useEffect(() => { setConfirmDeleteOpen(false); }, [detailPost?.id]);

    const grouped = useMemo(() => groupTrajectoryOotdByDate(posts), [posts]);
    const visibleGroups = dateFilter === 'all' ? grouped : grouped.filter(g => g.dateKey === dateFilter);

    const handleGenerate = async () => {
        if (!apiConfig?.baseUrl || !apiConfig?.apiKey) { addToast('先在設置裡配置好 API', 'info'); return; }
        if (!canGenerateFor(imageGenConfig, 'ootd')) {
            addToast(isImageFeatureOff(imageGenConfig, 'ootd') ? '穿搭的生圖在「設置 → API 配置 → 生圖 → 各處畫風」關掉了' : '先在設置裡開啟並配置好生圖 API', 'info');
            return;
        }
        setGenerating(true);
        try {
            const roleSettingsBlock = ContextBuilder.buildRoleSettingsContext(char, { skipMemories: true });
            const timeContext = await buildOotdTimeContext(char);
            const prompt = buildTrajectoryOotdPrompt(roleSettingsBlock, posts, timeContext);
            const response = await fetch(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, withApiCallMeta({
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
                body: JSON.stringify({
                    model: apiConfig.model,
                    messages: [{ role: 'system', content: roleSettingsBlock }, { role: 'user', content: prompt }],
                    temperature: 0.95,
                }),
            }, { charId: char.id, charName: char.name, purpose: '軌跡·穿搭' }));
            if (!response.ok) throw new Error(`API Error ${response.status}`);
            const data = await safeResponseJson(response);
            const draft = parseTrajectoryOotdDraft(extractJson(extractContent(data)));
            if (!draft) { addToast('這次沒解析出穿搭內容，再試一次', 'error'); return; }

            const referenceBlob = await resolveCharacterReferenceImage(char, { forceSelfie: true });
            const imagePrompt = withOotdFaceNote(buildCharacterImagePrompt(char, draft.imagePrompt), !!referenceBlob);
            const { dataUrl } = await generateImage(imageGenConfig, imagePrompt, referenceBlob || undefined, { feature: 'ootd', char, hasPerson: true });
            const image = await migrateDataUrlToRef(dataUrl);

            const post = createTrajectoryOotdPost(draft, image);
            onCommit([post, ...posts]);
            addToast('今天的穿搭生成好了', 'success');
        } catch (e) {
            console.warn('[Trajectory] OOTD 生成失敗:', e);
            addToast('生成失敗，稍後再試', 'error');
        } finally {
            setGenerating(false);
        }
    };

    // 只重生成照片，文案（風格/配色/上下裝等）原樣不動——複用生成當下存下來的 imagePrompt，
    // 保證新照片還是貼合這身穿搭的文字描述，不會圖文不符。
    // description 來自「✎ 改照片描述」：改過的存回 imagePrompt，之後 ⟳ 就照新的跑
    const handleRegeneratePhoto = async (post: TrajectoryOotdPost, description?: string, pick?: ImageStylePick) => {
        if (!canGenerateFor(imageGenConfig, 'ootd')) {
            addToast(isImageFeatureOff(imageGenConfig, 'ootd') ? '穿搭的生圖在「設置 → API 配置 → 生圖 → 各處畫風」關掉了' : '先在設置裡開啟並配置好生圖 API', 'info');
            return;
        }
        setRegeneratingPhoto(true);
        try {
            const promptText = description || post.imagePrompt;
            const referenceBlob = await resolveCharacterReferenceImage(char, { forceSelfie: true });
            const imagePrompt = withOotdFaceNote(buildCharacterImagePrompt(char, promptText), !!referenceBlob);
            const result = await generateImage(imageGenConfig, imagePrompt, referenceBlob || undefined, { feature: 'ootd', char, hasPerson: true, ...pickOptions(pick) });
            if (result.apiFallbackFrom) addToast(`「${result.apiFallbackFrom}」沒回應，這張改用全域那組 API`, 'info');
            const image = await migrateDataUrlToRef(result.dataUrl);
            const patch = { image, imagePrompt: promptText };
            const next = posts.map(p => p.id === post.id ? { ...p, ...patch } : p);
            onCommit(next);
            setDetailPost(prev => prev && prev.id === post.id ? { ...prev, ...patch } : prev);
            void deleteBlobRefIfUnreferenced(post.image);
            setEditingPhotoPrompt(false);
            if (referenceBlob && !result.referenceUsed) addToast(`參考圖沒送成功，這張沒鎖臉${result.referenceError ? `：${result.referenceError.slice(0, 60)}` : ''}`, 'error');
            else addToast('照片已重新生成', 'success');
        } catch (e) {
            console.warn('[Trajectory] OOTD 照片重新生成失敗:', e);
            addToast('生成失敗，稍後再試', 'error');
        } finally {
            setRegeneratingPhoto(false);
        }
    };

    const handleSavePhoto = async (post: TrajectoryOotdPost) => {
        setSavingPhoto(true);
        try {
            const blob = await getBlobForRef(post.image);
            if (!blob) { addToast('圖片已丟失，無法保存', 'error'); return; }
            const result = await shareOrDownloadBlob({ blob, fileName: `OOTD-${post.id}.png`, shareTitle: `${char.name} 的穿搭` });
            if (result !== 'cancelled') addToast(result === 'shared' ? '已打開保存面板' : '已保存到本地', 'success');
        } catch (e) {
            console.warn('[Trajectory] OOTD 照片保存失敗:', e);
            addToast('保存失敗，稍後再試', 'error');
        } finally {
            setSavingPhoto(false);
        }
    };

    const handleDelete = (post: TrajectoryOotdPost) => {
        onCommit(posts.filter(p => p.id !== post.id));
        void deleteBlobRefIfUnreferenced(post.image);
        setDetailPost(null);
        addToast('已刪除', 'success');
    };

    const handleSyncToChat = async (post: TrajectoryOotdPost) => {
        setSyncingToChat(true);
        try {
            const detailLines = [
                `風格：${post.style}`,
                post.colors.length ? `配色：${post.colors.join('、')}` : null,
                post.tops ? `上裝：${post.tops}` : null,
                post.bottoms ? `下裝：${post.bottoms}` : null,
                post.shoes ? `鞋履：${post.shoes}` : null,
                post.accessories.length ? `配飾：${post.accessories.join('、')}` : null,
            ].filter(Boolean).join('\n');
            const { id: messageId, updated } = await upsertChatCard(post.syncedMessageId, char.id, {
                role: 'assistant', type: 'phone_card',
                content: `[你手機的 OOTD App] ${post.style} · ${post.tops || post.bottoms || '今天的穿搭'}`,
                metadata: { phoneCard: { app: 'OOTD', title: `${post.style} 穿搭`, detail: detailLines, image: post.image } },
            });
            const next = posts.map(p => p.id === post.id ? { ...p, syncedMessageId: messageId } : p);
            onCommit(next);
            setDetailPost(prev => prev && prev.id === post.id ? { ...prev, syncedMessageId: messageId } : prev);
            addToast(syncToastText(updated), 'success');
        } catch (e) {
            console.warn('[Trajectory] OOTD 同步私聊失敗:', e);
            addToast('同步失敗，稍後再試', 'error');
        } finally {
            setSyncingToChat(false);
        }
    };

    return (
        <div className="flex-1 min-h-0 flex flex-col text-white/90">
            <div className="shrink-0 flex items-center justify-between px-5 pt-3 pb-2">
                <div className="text-[11px] tracking-widest text-white/40">
                    {dateFilter === 'all' ? `共 ${posts.length} 條` : formatDateHeading(dateFilter)}
                </div>
                <div className="flex items-center gap-2">
                    <button onClick={() => setShowDatePicker(v => !v)} aria-label="按日期篩選"
                        className="w-8 h-8 rounded-full flex items-center justify-center transition"
                        style={{ color: dateFilter !== 'all' ? '#a78bfa' : 'rgba(255,255,255,0.6)', background: dateFilter !== 'all' ? 'rgba(167,139,250,0.12)' : 'transparent' }}>
                        <CalendarBlank size={17} weight={dateFilter !== 'all' ? 'fill' : 'light'} />
                    </button>
                    <button onClick={handleGenerate} disabled={generating} aria-label="生成今天的穿搭"
                        className="w-8 h-8 rounded-full flex items-center justify-center transition disabled:opacity-50"
                        style={{ color: '#a78bfa', background: 'rgba(167,139,250,0.12)' }}>
                        {generating ? <CircleNotch size={16} weight="bold" className="animate-spin" /> : <Sparkle size={16} weight="bold" />}
                    </button>
                </div>
            </div>

            {showDatePicker && (
                <div className="shrink-0 px-5 pb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                    <button onClick={() => { setDateFilter('all'); setShowDatePicker(false); }}
                        className="shrink-0 px-3 py-1 rounded-full text-[11px] font-bold"
                        style={{ background: dateFilter === 'all' ? '#a78bfa' : 'rgba(255,255,255,0.08)', color: dateFilter === 'all' ? '#15111f' : 'rgba(255,255,255,0.6)' }}>
                        全部
                    </button>
                    {grouped.map(g => (
                        <button key={g.dateKey} onClick={() => { setDateFilter(g.dateKey); setShowDatePicker(false); }}
                            className="shrink-0 px-3 py-1 rounded-full text-[11px] font-bold"
                            style={{ background: dateFilter === g.dateKey ? '#a78bfa' : 'rgba(255,255,255,0.08)', color: dateFilter === g.dateKey ? '#15111f' : 'rgba(255,255,255,0.6)' }}>
                            {formatDateHeading(g.dateKey)}
                        </button>
                    ))}
                </div>
            )}

            <div className="flex-1 overflow-y-auto no-scrollbar px-5 pb-28 space-y-5">
                {posts.length === 0 && (
                    <div className="text-center pt-16 text-[12px] text-white/40">
                        還沒有穿搭記錄，點右上角 ✦ 生成 {char.name} 今天的穿搭
                    </div>
                )}
                {visibleGroups.map(g => (
                    <div key={g.dateKey}>
                        <div className="text-[11px] text-white/35 mb-2 tracking-wide">{formatDateHeading(g.dateKey)}</div>
                        <div className="grid grid-cols-3 gap-2.5">
                            {g.posts.map(p => (
                                <button key={p.id} onClick={() => setDetailPost(p)} className="text-left">
                                    <div className="aspect-square rounded-xl overflow-hidden bg-white/5 border border-white/10">
                                        {/* 生圖多半是直的（2:3），方格縮圖貼頂裁，頭才不會被切掉 */}
                                        <TokenImg value={p.image} alt="" className="w-full h-full object-cover object-top" />
                                    </div>
                                    <div className="text-[9px] text-white/40 mt-1">{formatTime(p.timestamp)}</div>
                                </button>
                            ))}
                        </div>
                    </div>
                ))}
            </div>

            {detailPost && (
                <div className="fixed inset-0 z-[100] flex items-center justify-center p-6" onClick={() => setDetailPost(null)}>
                    <div className="absolute inset-0 bg-black/60" />
                    <div className="relative w-full max-w-xs max-h-[85vh] overflow-y-auto no-scrollbar rounded-[2rem] shadow-2xl"
                        style={{ background: '#1a1626' }} onClick={e => e.stopPropagation()}>
                        <button onClick={() => setDetailPost(null)} aria-label="關閉"
                            className="absolute top-3 right-3 z-10 w-7 h-7 rounded-full bg-black/40 flex items-center justify-center text-white/80">
                            <X size={14} weight="bold" />
                        </button>
                        <div className="absolute top-3 left-3 z-10 flex items-center gap-2">
                            <button onClick={() => void handleSavePhoto(detailPost)} disabled={savingPhoto} aria-label="保存照片"
                                className="w-7 h-7 rounded-full bg-black/40 flex items-center justify-center text-white/80 disabled:opacity-50">
                                <DownloadSimple size={14} weight="bold" />
                            </button>
                            <button onClick={() => void handleRegeneratePhoto(detailPost)} disabled={regeneratingPhoto} aria-label="重新生成照片"
                                className="w-7 h-7 rounded-full bg-black/40 flex items-center justify-center text-white/80 disabled:opacity-50">
                                <ArrowsClockwise size={14} weight="bold" className={regeneratingPhoto ? 'animate-spin' : ''} />
                            </button>
                            <button onClick={() => setEditingPhotoPrompt(true)} disabled={regeneratingPhoto} aria-label="改照片描述"
                                className="w-7 h-7 rounded-full bg-black/40 flex items-center justify-center text-white/80 disabled:opacity-50">
                                <PencilSimple size={14} weight="bold" />
                            </button>
                            <button onClick={() => setConfirmDeleteOpen(true)} aria-label="刪除"
                                className="w-7 h-7 rounded-full bg-black/40 flex items-center justify-center text-rose-200">
                                <Trash size={14} weight="bold" />
                            </button>
                        </div>
                        {editingPhotoPrompt && (
                            <ImagePromptEditor
                                key={detailPost.id}
                                placement="fixed"
                                title="照片描述"
                                hint="生成這套穿搭照片時用的描述（英文也可以直接改中文）。生成時還會自動加上：專屬生圖設定的人物特徵、畫風；OOTD 一律帶參考圖鎖臉。"
                                initialDescription={detailPost.imagePrompt}
                                referenceAvailable={false}
                                defaultForceReference={false}
                                busy={regeneratingPhoto}
                                onCancel={() => setEditingPhotoPrompt(false)}
                                styleContext={{ config: imageGenConfig, feature: 'ootd', char }}
                                onSubmit={(description, _force, pick) => void handleRegeneratePhoto(detailPost, description, pick)}
                            />
                        )}
                        {confirmDeleteOpen && (
                            <div className="absolute inset-0 z-20 flex items-center justify-center p-6 rounded-[2rem]" style={{ background: 'rgba(10,8,15,0.94)' }}>
                                <div className="text-center">
                                    <div className="text-[13px] font-bold text-white/90 mb-1">刪除這條穿搭記錄？</div>
                                    <div className="text-[11px] text-white/45 mb-4">刪除後無法恢復</div>
                                    <div className="flex gap-2 justify-center">
                                        <button onClick={() => setConfirmDeleteOpen(false)}
                                            className="px-4 py-2 rounded-xl text-[12px] font-bold" style={{ background: 'rgba(255,255,255,0.08)', color: 'rgba(255,255,255,0.7)' }}>
                                            取消
                                        </button>
                                        <button onClick={() => handleDelete(detailPost)}
                                            className="px-4 py-2 rounded-xl text-[12px] font-bold" style={{ background: 'rgba(244,63,94,0.18)', color: '#fca5a5', border: '1px solid rgba(244,63,94,0.35)' }}>
                                            確認刪除
                                        </button>
                                    </div>
                                </div>
                            </div>
                        )}
                        {/* 詳情照原圖比例整張顯示，不裁（以前固定 4:5 置中裁，2:3 的圖頭被切掉） */}
                        <div className="bg-white/5">
                            <TokenImg original value={detailPost.image} alt="" className="block w-full h-auto" />
                        </div>
                        <div className="px-5 pt-4 pb-2">
                            <div className="text-[10px] tracking-[0.2em] text-white/40 uppercase">Outfit of the Day</div>
                            <div className="text-[12px] text-white/60 mt-0.5">
                                {new Date(detailPost.timestamp).getMonth() + 1}/{new Date(detailPost.timestamp).getDate()} {formatTime(detailPost.timestamp)}
                            </div>
                        </div>
                        <div className="px-5 pb-5 pt-1 space-y-2 text-[11.5px]">
                            {[
                                ['STYLE', detailPost.style],
                                ['COLOR', detailPost.colors.join('、') || '—'],
                                ['TOPS', detailPost.tops || '—'],
                                ['BOTTOMS', detailPost.bottoms || '—'],
                                ['SHOE', detailPost.shoes || '—'],
                                ['ACCESSORY', detailPost.accessories.join('、') || '—'],
                            ].map(([label, value]) => (
                                <div key={label} className="flex items-start justify-between gap-3 py-1.5" style={{ borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                                    <span className="text-white/35 tracking-widest text-[9px] shrink-0 pt-0.5">{label}</span>
                                    <span className="text-white/85 text-right">{value}</span>
                                </div>
                            ))}
                            <button onClick={() => void handleSyncToChat(detailPost)} disabled={syncingToChat}
                                className="w-full mt-2 py-3 rounded-2xl text-[12px] font-semibold flex items-center justify-center gap-2 disabled:opacity-60"
                                style={{ background: 'rgba(167,139,250,0.14)', color: '#c4b5fd', border: '1px solid rgba(167,139,250,0.25)' }}>
                                <PaperPlaneTilt size={15} weight="bold" />
                                {syncButtonLabel(!!detailPost.syncedMessageId, syncingToChat)}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default TrajectoryOotdTab;
