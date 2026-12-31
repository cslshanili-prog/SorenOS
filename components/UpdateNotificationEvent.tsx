import { SARUpdatePopup } from './os/SARUpdatePopup';
import { SAR_UPDATE_KEY, SAR_CHANGELOG, sarLaunch } from '../utils/sarUpdate';
/**
 * 全局版本更新提醒。
 *
 * 每個版本使用獨立的 localStorage key；用戶明確選擇「立刻體驗」或「先逛逛」後
 * 才會記為已讀，避免僅僅渲染過一次就把通知吞掉。
 */

import React from 'react';
import {
    AirplaneTilt, ArrowRight, ArrowsClockwise, Brain, Heart, UserPlus, BookmarkSimple, ClockCounterClockwise, Gift, LinkSimple, NotePencil, Archive, ArrowsLeftRight, BellRinging, BookOpenText, Briefcase, CalendarBlank, ChatTeardropDots, Clock, Coffee, FileText, FolderOpen, PaperPlaneTilt, PaintBrush, SlidersHorizontal, SmileyWink, Sparkle, Translate, UsersThree, VideoCamera, Wallet,
} from '@phosphor-icons/react';
import { CHANGELOG_SOREN_2026_11_10, CHANGELOG_SOREN_2026_11_14, CHANGELOG_SOREN_2026_11_15, CHANGELOG_SOREN_2026_11_18, CHANGELOG_SOREN_2026_11_28, CHANGELOG_SOREN_2026_12_31, FAQ_TARGET_CHANGELOG_LIST } from '../utils/sorenChangelog';
import { useOS } from '../context/OSContext';
import { AppID } from '../types';
import { trackEvent } from '../utils/analytics';
import { requestProxyWorkerSettingsFocus } from '../utils/proxyWorker';

// 歷史 key —— 保留給備份兼容與舊版本日誌使用。
export const UPDATE_NOTIFICATION_KEY = 'sullyos_update_2026_04_seen';
export const UPDATE_NOTIFICATION_KEY_2026_05 = 'sullyos_update_2026_05_seen';
export const UPDATE_NOTIFICATION_KEY_2026_05_10 = 'sullyos_update_2026_05_10_seen';
export const UPDATE_NOTIFICATION_KEY_2026_05_17 = 'sullyos_update_2026_05_17_seen';
export const UPDATE_NOTIFICATION_KEY_2026_05_25 = 'sullyos_update_2026_05_25_seen';
export const UPDATE_NOTIFICATION_KEY_2026_06_05 = 'sullyos_update_2026_06_05_seen';
export const UPDATE_NOTIFICATION_KEY_2026_06_14 = 'sullyos_update_2026_06_14_seen';
export const UPDATE_NOTIFICATION_KEY_2026_06_21 = 'sullyos_update_2026_06_21_seen';
export const UPDATE_NOTIFICATION_KEY_2026_06_26 = 'sullyos_update_2026_06_26_seen';
export const UPDATE_NOTIFICATION_KEY_2026_07_10 = 'sullyos_update_2026_07_10_seen';
// 本次更新：主動消息 2.0。
export const UPDATE_NOTIFICATION_KEY_2026_08_03 = 'sullyos_update_2026_08_03_amsg2_seen';
// 本次更新：Live2D 視頻通話與陪伴桌面。
export const UPDATE_NOTIFICATION_KEY_2026_08_10 = 'sullyos_update_2026_08_10_live2d_seen';
// 本次更新：角色協同工作台。
export const UPDATE_NOTIFICATION_KEY_2026_08_30 = 'sullyos_update_2026_08_30_collaboration_seen';
// 例行維護補充：靜態網頁環境下部分聯網功能的數據流說明。
export const NETWORK_TRANSIT_NOTICE_KEY_2026_08 = 'sullyos_notice_2026_08_network_transit_seen';
/** Soren 自己的第一則更新提醒：9/14 起到 11/10 的五篇更新日誌 */
export const UPDATE_NOTIFICATION_KEY_SOREN_2026_11_10 = 'soren_update_2026_11_10_seen';
/** S2.0：桌面＋關係線 */
export const UPDATE_NOTIFICATION_KEY_SOREN_2026_11_14 = 'soren_update_2026_11_14_v2_seen';
/** S3.0：Sore、預設 App、聊天紀錄搬家 */
export const UPDATE_NOTIFICATION_KEY_SOREN_2026_11_15 = 'soren_update_2026_11_15_v3_seen';
/** S4.0：行事曆、時間系統、裝扮、聊天語言、聲音、群聊節奏 */
export const UPDATE_NOTIFICATION_KEY_SOREN_2026_11_18 = 'soren_update_2026_11_18_v4_seen';
/** S4.9：羈絆（六批＋開空間＋外觀） */
export const UPDATE_NOTIFICATION_KEY_SOREN_2026_11_28 = 'soren_update_2026_11_28_bond_seen';
/** S5.0：見面合併、好感度、記憶宮殿與記事牆、新的朋友與私下找人、時間、備援（11/28～12/31，七篇） */
export const UPDATE_NOTIFICATION_KEY_SOREN_2026_12_31 = 'soren_update_2026_12_31_v5_seen';

export const FAQ_TARGET_SECTION_KEY = 'sullyos_faq_target_section';
export const CHANGELOG_2026_04 = 'changelog-2026-04';
export const CHANGELOG_2026_05 = 'changelog-2026-05';
export const CHANGELOG_2026_05_10 = 'changelog-2026-05-10';
export const CHANGELOG_2026_05_17 = 'changelog-2026-05-17';
export const CHANGELOG_2026_05_27 = 'changelog-2026-05-27';
export const CHANGELOG_2026_06_05 = 'changelog-2026-06-05';
export const CHANGELOG_2026_06_14 = 'changelog-2026-06-14';
export const CHANGELOG_2026_06_21 = 'changelog-2026-06-21';
export const CHANGELOG_2026_06_26 = 'changelog-2026-06-26';
export const CHANGELOG_2026_07_10 = 'changelog-2026-07-10';
export const CHANGELOG_2026_08_03 = 'changelog-2026-08-03';
export const CHANGELOG_2026_08_10 = 'changelog-2026-08-10';
export const CHANGELOG_2026_08_30 = 'changelog-2026-08-30';

/** storage 讀不出來時當成看過：寧可少彈一次，也別每次開機都糊用戶一臉。 */
const isUpdateSeen = (key: string): boolean => {
    try {
        return !!localStorage.getItem(key);
    } catch {
        return true;
    }
};

const markUpdateSeen = (key: string): void => {
    try {
        localStorage.setItem(key, Date.now().toString());
    } catch { /* storage 不可用時不阻斷按鈕行為 */ }
};

interface UpdatePopupProps {
    /** 這條用戶自己關掉了 —— 接著彈隊列裡的下一條。 */
    onDone: () => void;
    /**
     * 用戶點了「立刻體驗」這類按鈕、已經被帶去別的 App 了 —— 整串提醒收起來。
     * 後面那幾條不標已讀，下次啟動照彈，免得剛跳過去就被新彈窗蓋住。
     */
    onExit: () => void;
}

const COLLABORATION_FEATURES = [
    { icon: Briefcase, eyebrow: '兩種協同模式', text: '保留完整陪伴上下文，或只帶核心關係與少量相關記憶。' },
    { icon: FileText, eyebrow: '真正交付文件', text: '讀取 Word / PDF，製作並分享文檔，也能把成果交回日常聊天。' },
    { icon: FolderOpen, eyebrow: '製作、預覽、安裝', text: '氣泡、白框、界面、日記本、角色卡與世界書都能邊聊邊做。' },
] as const;

const CollaborationUpdatePopup: React.FC<UpdatePopupProps> = ({ onDone, onExit }) => {
    const { openApp } = useOS();

    React.useEffect(() => {
        trackEvent('弹出版本更新提醒', { 版本: CHANGELOG_2026_08_30 });
    }, []);

    const markSeen = () => markUpdateSeen(UPDATE_NOTIFICATION_KEY_2026_08_30);
    const handleOpenChat = () => {
        markSeen();
        openApp(AppID.Chat);
        onExit();
        trackEvent('点立刻体验', { 版本: CHANGELOG_2026_08_30 });
    };
    const handleGuide = () => {
        markSeen();
        try { sessionStorage.setItem(FAQ_TARGET_SECTION_KEY, CHANGELOG_2026_08_30); } catch { /* 打開手冊首頁 */ }
        openApp(AppID.FAQ);
        onExit();
        trackEvent('查看更新说明', { 版本: CHANGELOG_2026_08_30 });
    };
    const handleDismiss = () => {
        markSeen();
        onDone();
        trackEvent('跳过本次更新说明', { 版本: CHANGELOG_2026_08_30 });
    };

    return (
        <div
            className="collaboration-update-overlay fixed inset-0 z-[9998] flex items-start justify-center overflow-y-auto bg-[#10111a]/75 px-4 backdrop-blur-md"
            style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))', paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="collaboration-update-title"
        >
            <style>{`
                @keyframes collaborationUpdateIn { from { opacity:0; transform:translateY(22px) scale(.98); } to { opacity:1; transform:none; } }
                @keyframes collaborationUpdateReveal { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
                .collaboration-update-card{animation:collaborationUpdateIn 440ms cubic-bezier(.2,.8,.2,1) both}
                .collaboration-update-reveal{animation:collaborationUpdateReveal 380ms ease-out both}
                @media (prefers-reduced-motion:reduce){.collaboration-update-card,.collaboration-update-reveal{animation:none!important}}
            `}</style>
            <section className="collaboration-update-card relative my-auto w-full max-w-[23rem] overflow-hidden rounded-[2rem] bg-[#faf9f6] text-[#20212a] shadow-[0_28px_85px_rgba(0,0,0,.48)] ring-1 ring-white/20">
                <div className="relative overflow-hidden bg-[#20212a] px-6 pb-7 pt-6 text-white">
                    <div className="pointer-events-none absolute right-[-4rem] top-[-5rem] h-48 w-48 rounded-full border-[28px] border-[#7772ff]/20" aria-hidden="true" />
                    <div className="collaboration-update-reveal relative flex items-center justify-between">
                        <p className="text-[9px] font-bold tracking-[.3em] text-[#aaa6ff]">COLLABORATION · 2026.08.30</p>
                        <span className="rounded-full border border-[#8e89ff]/40 px-2.5 py-1 text-[9px] font-bold tracking-[.12em] text-[#c5c2ff]">NEW</span>
                    </div>
                    <div className="collaboration-update-reveal relative mt-8 max-w-[17rem]" style={{ animationDelay: '90ms' }}>
                        <p className="mb-2 text-[10px] font-semibold tracking-[.18em] text-[#9f9aff]">陪伴之外，一起把事情做好</p>
                        <h2 id="collaboration-update-title" className="text-[28px] font-black leading-[1.22] tracking-[-.04em]">角色現在有了<br />自己的協同工作台。</h2>
                        <p className="mt-3 text-[12px] leading-6 text-[#c9cad2]">還是同一個人，只是把更多注意力放在製作、檢查和交付上。</p>
                    </div>
                </div>

                <div className="px-6 pb-5 pt-5">
                    <div className="divide-y divide-[#e3e0d9]">
                        {COLLABORATION_FEATURES.map(({ icon: Icon, eyebrow, text }, index) => (
                            <div key={eyebrow} className="collaboration-update-reveal flex items-start gap-3 py-3 first:pt-0" style={{ animationDelay: `${170 + index * 65}ms` }}>
                                <div className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#ebe9ff] text-[#5650c9]"><Icon size={18} weight="duotone" /></div>
                                <div><p className="text-[12px] font-extrabold text-[#32303f]">{eyebrow}</p><p className="mt-1 text-[11px] leading-5 text-[#74737b]">{text}</p></div>
                            </div>
                        ))}
                    </div>

                    <div className="collaboration-update-reveal mt-3 border-l-2 border-[#6d67e8] bg-[#f0efff] px-3 py-2.5 text-[11px] leading-5 text-[#555172]" style={{ animationDelay: '370ms' }}>
                        入口：打開一位角色的 <b>ChatApp</b>，點輸入框左側的 <b>＋</b>，在加號菜單第一頁選擇 <b>「協同工作」</b>。
                    </div>

                    <div className="collaboration-update-reveal mt-5" style={{ animationDelay: '430ms' }}>
                        <button type="button" onClick={handleOpenChat} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#25242d] px-5 py-3.5 text-[13px] font-extrabold text-white transition-transform active:scale-[.975]">打開 ChatApp <ArrowRight size={16} weight="bold" /></button>
                        <div className="mt-1.5 grid grid-cols-2 gap-2">
                            <button type="button" onClick={handleGuide} className="rounded-xl py-2.5 text-[11px] font-semibold text-[#585465] active:bg-[#efedf0]">查看完整說明</button>
                            <button type="button" onClick={handleDismiss} className="rounded-xl py-2.5 text-[11px] font-semibold text-[#8b8990] active:bg-[#efedf0]">稍後看看</button>
                        </div>
                    </div>
                </div>
            </section>
        </div>
    );
};

const LIVE2D_FEATURES = [
    {
        icon: VideoCamera,
        eyebrow: '視頻通話',
        text: '電話裡切到「視頻」，VRM / Live2D 會跟著台詞做表情與動作。',
    },
    {
        icon: Sparkle,
        eyebrow: 'L2D 陪伴桌面',
        text: '在外觀裡啟用「觸感陪伴」，讓角色常駐桌面、回應觸摸並切換專屬框架。',
    },
] as const;

const Live2DUpdatePopup: React.FC<UpdatePopupProps> = ({ onDone, onExit }) => {
    const { openApp } = useOS();

    React.useEffect(() => {
        trackEvent('弹出版本更新提醒', { 版本: CHANGELOG_2026_08_10 });
    }, []);

    const handleGuide = () => {
        markUpdateSeen(UPDATE_NOTIFICATION_KEY_2026_08_10);
        try {
            sessionStorage.setItem(FAQ_TARGET_SECTION_KEY, CHANGELOG_2026_08_10);
        } catch { /* storage 不可用時仍可打開使用手冊首頁 */ }
        openApp(AppID.FAQ);
        onExit();
        trackEvent('点立刻体验', { 版本: CHANGELOG_2026_08_10 });
    };

    const handleDismiss = () => {
        markUpdateSeen(UPDATE_NOTIFICATION_KEY_2026_08_10);
        onDone();
        trackEvent('跳过本次更新说明', { 版本: CHANGELOG_2026_08_10 });
    };

    return (
        <div
            className="live2d-update-overlay fixed inset-0 z-[9998] flex items-start justify-center overflow-y-auto bg-[#070b14]/80 px-4 backdrop-blur-md"
            style={{
                paddingTop: 'max(1rem, env(safe-area-inset-top))',
                paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="live2d-update-title"
        >
            <style>{`
                @keyframes live2dUpdateOverlayIn { from { opacity: 0; } to { opacity: 1; } }
                @keyframes live2dUpdateCardIn {
                    from { opacity: 0; transform: translateY(22px) scale(.975); }
                    to { opacity: 1; transform: translateY(0) scale(1); }
                }
                @keyframes live2dUpdateReveal {
                    from { opacity: 0; transform: translateY(8px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                @keyframes live2dSignal { 0%, 100% { opacity: .35; } 50% { opacity: .9; } }
                .live2d-update-overlay { animation: live2dUpdateOverlayIn 220ms ease-out both; }
                .live2d-update-card { animation: live2dUpdateCardIn 460ms cubic-bezier(.2,.8,.2,1) both; }
                .live2d-update-reveal { animation: live2dUpdateReveal 420ms ease-out both; }
                .live2d-update-signal { animation: live2dSignal 2.4s ease-in-out infinite; }
                @media (prefers-reduced-motion: reduce) {
                    .live2d-update-overlay,
                    .live2d-update-card,
                    .live2d-update-reveal,
                    .live2d-update-signal { animation: none !important; }
                    .live2d-update-action { transition: none !important; }
                }
            `}</style>

            <section className="live2d-update-card relative my-auto w-full max-w-[23rem] overflow-hidden rounded-[2rem] bg-[#f5f7fb] text-[#17202b] shadow-[0_28px_90px_rgba(0,0,0,0.58)] ring-1 ring-white/20">
                <div className="relative min-h-[15.5rem] overflow-hidden bg-[linear-gradient(150deg,#111a2c_0%,#18283b_52%,#253a43_100%)] px-6 pb-7 pt-6 text-white">
                    <div className="pointer-events-none absolute -right-12 -top-10 h-44 w-44 rounded-full bg-[#6fffe1]/15 blur-3xl" aria-hidden="true" />
                    <div className="pointer-events-none absolute bottom-0 right-3 h-[12.5rem] w-[10rem]" aria-hidden="true">
                        <div className="absolute left-1/2 top-0 h-16 w-16 -translate-x-1/2 rounded-full border border-[#9effec]/25 bg-[#82dec8]/10 shadow-[0_0_32px_rgba(111,255,225,.12)]" />
                        <div className="absolute bottom-0 left-1/2 h-36 w-28 -translate-x-1/2 rounded-t-[50%] border-x border-t border-[#9effec]/20 bg-[linear-gradient(180deg,rgba(111,255,225,.08),rgba(58,91,104,.25))]" />
                        <div className="absolute inset-y-4 left-1/2 w-px bg-[#9effec]/20" />
                    </div>
                    <div className="live2d-update-signal pointer-events-none absolute inset-x-5 bottom-5 h-px bg-[linear-gradient(90deg,transparent,#76f7dc,transparent)]" aria-hidden="true" />

                    <div className="live2d-update-reveal relative flex items-center justify-between" style={{ animationDelay: '80ms' }}>
                        <p className="text-[9px] font-bold tracking-[0.3em] text-[#8be9d5]">LIVE2D · NOW IN FRAME</p>
                        <span className="rounded-full border border-[#8be9d5]/40 bg-[#8be9d5]/10 px-2.5 py-1 text-[9px] font-bold tracking-[0.14em] text-[#b8f8ea]">NEW · L2D</span>
                    </div>

                    <div className="live2d-update-reveal relative mt-8 max-w-[14.5rem]" style={{ animationDelay: '145ms' }}>
                        <p className="mb-2 text-[10px] font-semibold tracking-[0.22em] text-[#74d8c4]">從一張頭像，到真實在場</p>
                        <h2 id="live2d-update-title" className="text-[27px] font-black leading-[1.22] tracking-[-0.035em]">
                            這一次，ta 真正<br />出現在屏幕裡。
                        </h2>
                        <p className="mt-3 text-[12px] leading-6 text-[#c5d4dc]">
                            一套模型，兩種新的陪伴方式。
                        </p>
                    </div>
                </div>

                <div className="px-6 pb-5 pt-5">
                    <div className="divide-y divide-[#dce3e8]">
                        {LIVE2D_FEATURES.map(({ icon: Icon, eyebrow, text }, index) => (
                            <div
                                key={eyebrow}
                                className="live2d-update-reveal flex items-start gap-3 py-3 first:pt-0"
                                style={{ animationDelay: `${230 + index * 75}ms` }}
                            >
                                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#dff7f1] text-[#187864]">
                                    <Icon size={18} weight="duotone" />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-[12px] font-extrabold tracking-[0.07em] text-[#1c4d45]">{eyebrow}</p>
                                    <p className="mt-1 text-[12px] leading-5 text-[#67747d]">{text}</p>
                                </div>
                            </div>
                        ))}
                    </div>

                    <p className="live2d-update-reveal mt-2 border-l-2 border-[#62cbb5] pl-3 text-[10px] leading-[1.7] text-[#7a878f]" style={{ animationDelay: '410ms' }}>
                        模型入口在「電話」的視頻模式；桌面入口在「外觀 → 觸感陪伴」。
                    </p>

                    <div className="live2d-update-reveal mt-5" style={{ animationDelay: '480ms' }}>
                        <button
                            type="button"
                            onClick={handleGuide}
                            className="live2d-update-action flex w-full items-center justify-center gap-2 rounded-2xl bg-[#176f60] px-5 py-3.5 text-[13px] font-extrabold tracking-[0.04em] text-white shadow-[0_10px_24px_rgba(23,111,96,0.25)] transition-transform duration-200 active:scale-[0.975]"
                        >
                            查看本次更新
                            <ArrowRight size={16} weight="bold" />
                        </button>
                        <button
                            type="button"
                            onClick={handleDismiss}
                            className="live2d-update-action mt-1.5 w-full py-2.5 text-[11px] font-semibold text-[#89949a] transition-colors active:text-[#4d585d]"
                        >
                            稍後看看
                        </button>
                    </div>
                </div>
            </section>
        </div>
    );
};

const AMSG2_FEATURES = [
    {
        icon: BellRinging,
        eyebrow: '到點就響',
        text: 'App 關著、手機鎖著，消息一樣送得到。',
    },
    {
        icon: ChatTeardropDots,
        eyebrow: '說一聲就行',
        text: '「明早八點叫我」，ta 自己把任務排上。',
    },
    {
        icon: PaperPlaneTilt,
        eyebrow: '話沒說完',
        text: '後台順手排下一條，事辦完了回來報備。',
    },
] as const;

const Amsg2UpdatePopup: React.FC<UpdatePopupProps> = ({ onDone, onExit }) => {
    const { openApp } = useOS();

    React.useEffect(() => {
        trackEvent('弹出版本更新提醒', { 版本: CHANGELOG_2026_08_03 });
    }, []);

    const handleGuide = () => {
        markUpdateSeen(UPDATE_NOTIFICATION_KEY_2026_08_03);
        // 直接展開這一版的更新說明：怎麼部署、有哪些邊界都寫在那頁裡。
        try {
            sessionStorage.setItem(FAQ_TARGET_SECTION_KEY, CHANGELOG_2026_08_03);
        } catch { /* storage 不可用就退回 FAQ 首頁，別攔著跳轉 */ }
        openApp(AppID.FAQ);
        onExit();
        trackEvent('点立刻体验', { 版本: CHANGELOG_2026_08_03 });
    };

    const handleDismiss = () => {
        markUpdateSeen(UPDATE_NOTIFICATION_KEY_2026_08_03);
        onDone();
        trackEvent('跳过本次更新说明', { 版本: CHANGELOG_2026_08_03 });
    };

    return (
        <div
            className="amsg-brief-overlay fixed inset-0 z-[9998] flex items-start justify-center overflow-y-auto bg-[#0c1020]/78 px-4 backdrop-blur-sm"
            style={{
                paddingTop: 'max(1rem, env(safe-area-inset-top))',
                paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="amsg-brief-title"
        >
            <style>{`
                @keyframes amsgBriefOverlayIn {
                    from { opacity: 0; }
                    to { opacity: 1; }
                }
                @keyframes amsgBriefCardIn {
                    from { opacity: 0; transform: translateY(24px) scale(.975); }
                    to { opacity: 1; transform: translateY(0) scale(1); }
                }
                @keyframes amsgBriefReveal {
                    from { opacity: 0; transform: translateY(9px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                .amsg-brief-overlay { animation: amsgBriefOverlayIn 220ms ease-out both; }
                .amsg-brief-card { animation: amsgBriefCardIn 460ms cubic-bezier(.2,.8,.2,1) both; }
                .amsg-brief-reveal { animation: amsgBriefReveal 420ms ease-out both; }
                @media (prefers-reduced-motion: reduce) {
                    .amsg-brief-overlay,
                    .amsg-brief-card,
                    .amsg-brief-reveal { animation: none !important; }
                    .amsg-brief-action { transition: none !important; }
                }
            `}</style>

            <section className="amsg-brief-card relative my-auto w-full max-w-[23rem] overflow-hidden rounded-[2rem] bg-[#f7f8fd] text-[#232838] shadow-[0_28px_80px_rgba(8,11,26,0.5)] ring-1 ring-white/20">
                {/* 上半截是一塊深夜裡的鎖屏：功能本身長什麼樣，比講一遍更省事 */}
                <div className="relative overflow-hidden bg-[#171d33] px-6 pb-7 pt-6 text-[#f3f5ff]">
                    <div className="pointer-events-none absolute -right-12 -top-14 h-44 w-44 rounded-full bg-[#5b7cfa]/25 blur-2xl" aria-hidden="true" />

                    <div className="amsg-brief-reveal relative flex items-center justify-between" style={{ animationDelay: '90ms' }}>
                        <p className="text-[9px] font-bold tracking-[0.32em] text-[#93a9ff]">LOCK SCREEN · 02:47</p>
                        <span className="rounded-full border border-[#93a9ff]/45 px-2.5 py-1 text-[9px] font-bold tracking-[0.16em] text-[#b9c6ff]">NEW · 主動消息</span>
                    </div>

                    <div className="amsg-brief-reveal relative mt-7" style={{ animationDelay: '150ms' }}>
                        <p className="mb-2 text-[10px] font-semibold tracking-[0.24em] text-[#8fa4f5]">主動消息 2.0</p>
                        <h2 id="amsg-brief-title" className="max-w-[18rem] text-[27px] font-black leading-[1.25] tracking-[-0.035em]">
                            這回換 ta<br />自己挑時間找你。
                        </h2>
                        <p className="mt-3 text-[12px] leading-6 text-[#c6cce6]">
                            消息在後台生成、直接推到手機，你不用一直開著 App。
                        </p>
                    </div>

                    <div
                        className="amsg-brief-reveal relative mt-5 flex items-start gap-3 rounded-2xl bg-white/[0.12] px-3.5 py-3 ring-1 ring-white/15"
                        style={{ animationDelay: '210ms' }}
                    >
                        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#5b7cfa]/85 text-white">
                            <BellRinging size={15} weight="fill" />
                        </div>
                        <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                                <p className="truncate text-[11px] font-bold text-white">Sully</p>
                                <span className="shrink-0 text-[9px] text-[#aab4d8]">02:47</span>
                            </div>
                            <p className="mt-0.5 text-[11px] leading-4 text-[#dfe4f7]">湯燉好了，說好要叫你的——起來喝一口再睡。</p>
                        </div>
                    </div>

                    <div className="absolute -bottom-3 -left-3 h-6 w-6 rounded-full bg-[#f7f8fd]" aria-hidden="true" />
                    <div className="absolute -bottom-3 -right-3 h-6 w-6 rounded-full bg-[#f7f8fd]" aria-hidden="true" />
                </div>

                <div className="px-6 pb-5 pt-5">
                    <div className="divide-y divide-[#dde1ef]">
                        {AMSG2_FEATURES.map(({ icon: Icon, eyebrow, text }, index) => (
                            <div
                                key={eyebrow}
                                className="amsg-brief-reveal flex items-start gap-3 py-3 first:pt-0"
                                style={{ animationDelay: `${260 + index * 70}ms` }}
                            >
                                <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e6ebff] text-[#3f5fd4]">
                                    <Icon size={18} weight="duotone" />
                                </div>
                                <div className="min-w-0">
                                    <p className="text-[12px] font-extrabold tracking-[0.08em] text-[#39456e]">{eyebrow}</p>
                                    <p className="mt-1 text-[12px] leading-5 text-[#6c7186]">{text}</p>
                                </div>
                            </div>
                        ))}
                    </div>

                    <p className="amsg-brief-reveal mt-2 border-l-2 border-[#8fa4f5] pl-3 text-[10px] leading-[1.7] text-[#848a9d]" style={{ animationDelay: '500ms' }}>
                        要用得先自己搭一個小後端，全程在網頁上點，大約 15 分鐘；步驟和邊界都寫在說明裡。
                    </p>

                    <div className="amsg-brief-reveal mt-5" style={{ animationDelay: '560ms' }}>
                        <button
                            type="button"
                            onClick={handleGuide}
                            className="amsg-brief-action flex w-full items-center justify-center gap-2 rounded-2xl bg-[#3f5fd4] px-5 py-3.5 text-[13px] font-extrabold tracking-[0.05em] text-white shadow-[0_10px_24px_rgba(63,95,212,0.28)] transition-transform duration-200 active:scale-[0.975]"
                        >
                            看看怎麼開
                            <ArrowRight size={16} weight="bold" />
                        </button>
                        <button
                            type="button"
                            onClick={handleDismiss}
                            className="amsg-brief-action mt-1.5 w-full py-2.5 text-[11px] font-semibold text-[#8b90a2] transition-colors active:text-[#4a4f60]"
                        >
                            先不折騰
                        </button>
                    </div>
                </div>
            </section>
        </div>
    );
};

const NetworkTransitNoticePopup: React.FC<UpdatePopupProps> = ({ onDone, onExit }) => {
    const { openApp } = useOS();

    React.useEffect(() => {
        trackEvent('弹出联网方式说明', { 版本: 'network-transit-2026-08' });
    }, []);

    const handleDismiss = () => {
        markUpdateSeen(NETWORK_TRANSIT_NOTICE_KEY_2026_08);
        onDone();
        trackEvent('知悉联网方式说明', { 去向: '关闭' });
    };

    const handleSettings = () => {
        markUpdateSeen(NETWORK_TRANSIT_NOTICE_KEY_2026_08);
        requestProxyWorkerSettingsFocus();
        openApp(AppID.Settings);
        onExit();
        trackEvent('知悉联网方式说明', { 去向: '设置' });
    };

    return (
        <div
            className="fixed inset-0 z-[9998] flex items-center justify-center overflow-hidden bg-[#111827]/65 px-4 backdrop-blur-sm"
            style={{
                paddingTop: 'max(1rem, env(safe-area-inset-top))',
                paddingBottom: 'max(1rem, env(safe-area-inset-bottom))',
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="network-transit-notice-title"
        >
            <section className="relative flex max-h-full w-full max-w-[23rem] flex-col overflow-hidden rounded-[2rem] bg-[#f8fafc] text-slate-700 shadow-[0_24px_80px_rgba(15,23,42,0.4)] ring-1 ring-white/30">
                <header className="shrink-0 bg-[linear-gradient(145deg,#334155,#475569)] px-6 pb-5 pt-6 text-white">
                    <div className="mb-3 inline-flex rounded-full bg-white/10 px-2.5 py-1 text-[9px] font-bold tracking-[0.16em] text-slate-200 ring-1 ring-white/15">
                        例行維護 · 說明補充
                    </div>
                    <h2 id="network-transit-notice-title" className="text-[21px] font-black tracking-[-0.02em]">
                        關於部分聯網功能
                    </h2>
                    <p className="mt-2 text-[11px] leading-5 text-slate-300">
                        這次只補充此前寫得不夠清楚的聯網路徑，功能和使用方式沒有變化。
                    </p>
                </header>

                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-6 py-5 text-[12px] leading-[1.75]">
                    <p>
                        例行排查中，我們發現部分功能對“請求會怎麼走”的說明不夠清楚。靜態網頁下，以下入口會在你實際啟用或使用時經過網絡 Worker：
                    </p>
                    <ul className="space-y-1.5 rounded-2xl bg-white px-3.5 py-3 text-[11px] leading-[1.65] ring-1 ring-slate-200/70">
                        <li><b>聊天 / 實時感知：</b>Brave 聯網搜索與新聞、Notion / 飛書日記、網頁鏈接讀取</li>
                        <li><b>音樂 App：</b>網易雲登錄狀態、搜索、歌單與播放相關請求</li>
                        <li><b>小紅書 Lite：</b>登錄校驗、搜索瀏覽、互動與發佈</li>
                        <li><b>語音 / 寫歌：</b>Fish Audio 語音合成、Replicate / ACE-Step</li>
                        <li><b>點單：</b>麥當勞與瑞幸 MCP</li>
                        <li><b>雲備份：</b>WebDAV；GitHub 的 Worker 中轉路徑當前默認關閉，僅在你手動開啟後使用</li>
                    </ul>
                    <p>
                        這些請求經過 Worker，只是為了替靜態網頁完成跨域請求並把結果返回。項目代碼不會將請求內容寫入數據庫、對象存儲或業務日誌；轉發完成後，項目側沒有可供回看或恢復的內容副本。Worker 源碼公開可查。
                    </p>
                    <div className="rounded-2xl bg-sky-50 px-3.5 py-3 text-[11px] leading-[1.7] text-sky-900 ring-1 ring-sky-100">
                        <p>
                            這和你平時使用<b>聯網搜索、第三方登錄或在線音樂</b>時的接口請求相近：只有主動使用對應功能時，當次必要數據才會經過服務端，不會把 Soren 的聊天記錄或本地資料整體上傳。
                        </p>
                        <p className="mt-1.5">
                            如果你平時能夠接受 API 中轉站，可以把它作為參照：API 中轉站能夠接觸完整的模型請求與聊天內容；這裡的 Worker 只接觸對應功能的當次請求，並在轉發後不保留請求內容。
                        </p>
                    </div>
                    <p className="text-[11px] text-slate-500">
                        介意中轉的話，可以關閉對應功能，或在設置中換成自己部署的 Worker。
                    </p>
                </div>

                <footer className="grid shrink-0 grid-cols-[0.9fr_1.1fr] gap-2.5 border-t border-slate-200/70 bg-[#f8fafc] px-6 pb-6 pt-3">
                    <button
                        type="button"
                        onClick={handleSettings}
                        className="rounded-2xl bg-slate-100 px-3 py-3 text-[11px] font-bold text-slate-600 transition-transform active:scale-[0.98]"
                    >
                        查看代理設置
                    </button>
                    <button
                        type="button"
                        onClick={handleDismiss}
                        className="rounded-2xl bg-slate-700 px-3 py-3 text-[12px] font-extrabold text-white shadow-lg shadow-slate-300 transition-transform active:scale-[0.98]"
                    >
                        我知道了
                    </button>
                </footer>
            </section>
        </div>
    );
};

interface SorenRelease {
    /** 已讀記在哪個 key */
    seenKey: string;
    /** 統計的「版本」屬性（固定是更新日誌的 id） */
    changelogId: string;
    label: string;
    eyebrow: string;
    title: React.ReactNode;
    lede: string;
    features: ReadonlyArray<{ icon: React.ComponentType<any>; eyebrow: string; text: string }>;
    note?: React.ReactNode;
    /** 主按鈕直接打開某個 App（有的話「看看更新日誌」退成次要的） */
    primary?: { label: string; appId: AppID };
}

const SOREN_FEATURES = [
    { icon: Coffee, eyebrow: '見面改版', text: '匯入 SillyTavern 預設；每次見面是一場有大綱、總結、會完結的故事。' },
    { icon: Archive, eyebrow: '資料庫', text: '相簿長成資料庫，照片和文件分給角色，角色也能原樣傳給你。' },
    { icon: UsersThree, eyebrow: '朋友圈與多身份', text: '大家在同一個朋友圈；同一個世界裡，不同身份就是不同的人。' },
    { icon: Wallet, eyebrow: '銀行與購物中心', text: 'Net Worth、固定收支，角色也會主動下單送你東西。' },
] as const;

/** S1.0：Soren 從上游分出來之後的第一則（9/14～11/10 五篇） */
const SOREN_RELEASE_S1: SorenRelease = {
    seenKey: UPDATE_NOTIFICATION_KEY_SOREN_2026_11_10,
    changelogId: CHANGELOG_SOREN_2026_11_10,
    label: 'SOREN S1.0 · FIRST LIGHT',
    eyebrow: '從 9 月中到現在',
    title: <>這兩個月，<br />Soren 長大了不少。</>,
    lede: '一共寫了五篇更新日誌，先挑幾個最大的：',
    features: SOREN_FEATURES,
    note: <>有用主動消息 2.0 的話，記得到設定頁<b>重新部署一次 Worker</b>，角色在雲端才傳得了資料庫的照片。</>,
};

/** S2.0：桌面（11/11）＋關係線那一大批（11/12～11/14） */
const SOREN_RELEASE_S2: SorenRelease = {
    seenKey: UPDATE_NOTIFICATION_KEY_SOREN_2026_11_14,
    changelogId: CHANGELOG_SOREN_2026_11_14,
    label: 'SOREN S2.0 · CONSTELLATION',
    eyebrow: '11 月 11 日到現在',
    title: <>一個角色，<br />可以認識好幾個你。</>,
    lede: '這幾天改了兩大塊：桌面，和身份。先挑幾個最大的：',
    features: [
        { icon: UsersThree, eyebrow: '關係線', text: '每張身份卡跟每個角色各一條線；卡跟卡可以互相認識、可以是小號。' },
        { icon: ChatTeardropDots, eyebrow: '配角與角色私聊', text: 'NPC 變成配角；角色之間有自己的私聊，也會私下找人。' },
        { icon: Sparkle, eyebrow: '畫風庫與鎖臉', text: '存好幾套畫風和 API，每一處各自設；鎖臉分平衡和還原。' },
        { icon: FolderOpen, eyebrow: '桌面自由排版', text: '4×6 格想放哪就放哪，小組件換尺寸、從範本做、自己寫。' },
    ],
    note: <>有用主動消息 2.0 的話，記得到設定頁<b>重新部署一次 Worker</b>，雲端回的訊息才帶得出私下找人。NPC 會在第一次打開時自動搬成配角，舊資料留著備份。</>,
};

/** S3.0：Sore（11/14～11/15）、預設 App、聊天紀錄搬家（S2.0 之後這一批） */
const SOREN_RELEASE_S3: SorenRelease = {
    seenKey: UPDATE_NOTIFICATION_KEY_SOREN_2026_11_15,
    changelogId: CHANGELOG_SOREN_2026_11_15,
    label: 'SOREN S3.0 · MERIDIAN',
    eyebrow: '11 月 14 日到現在',
    title: <>手機裡多了一個<br />會幫你修手機的。</>,
    lede: '兩個新 App，再加上聊天紀錄終於能搬家。先挑幾個最大的：',
    features: [
        { icon: SmileyWink, eyebrow: 'Sore', text: '問怎麼用、查哪裡壞了；也能幫你寫美化、改預設、整理世界書、做小組件。都先給你看，按套用才寫，能一鍵還原。' },
        { icon: SlidersHorizontal, eyebrow: '預設 App', text: '預設集中一處，私聊、群聊、電話、見面各設場景預設，角色和群也能自己另選。' },
        { icon: ArrowsLeftRight, eyebrow: '聊天紀錄搬家', text: '匯入 ST 角色卡、別家的私聊群聊、ST 聊天；私聊和見面故事也能匯出。' },
        { icon: BookOpenText, eyebrow: '世界書全局啟用', text: '整組一鍵打開，所有角色都讀得到，不用一個一個掛。' },
    ],
    note: <>這一版<b>不用重新部署 Worker</b>。預設裡的正則目前只在見面生效。</>,
    primary: { label: '去找 Sore 聊聊', appId: AppID.Assistant },
};

/** S4.0：11/15 之後這一批——行事曆＋時間系統是主菜，裝扮、聊天語言、聲音、群聊節奏一起上 */
const SOREN_RELEASE_S4: SorenRelease = {
    seenKey: UPDATE_NOTIFICATION_KEY_SOREN_2026_11_18,
    changelogId: CHANGELOG_SOREN_2026_11_18,
    label: 'SOREN S4.0 · ALMANAC',
    eyebrow: '11 月 15 日到現在',
    title: <>你的一天，<br />和他的一天。</>,
    lede: '時光契約退役，換成行事曆；時間系統整個理過一遍。還有四套一起上：',
    features: [
        { icon: CalendarBlank, eyebrow: '行事曆', text: '月曆、我的、TA 的：日程、約好的事、待辦、紀念日、旅行一個 App 看全。角色自己記待辦、自己勾；一天或一週讓 AI 排，身份卡也能。' },
        { icon: Clock, eyebrow: '時間系統', text: '架空曆法掛在世界上，聊天線有自己的鐘，身份卡有所在地，時間感知改三檔。旅行期間時區換成目的地。' },
        { icon: PaintBrush, eyebrow: '裝扮 App', text: '氣泡工坊長成模板：一套管好幾個聊天，改模板全部一起變，Sore 也能幫你改。' },
        { icon: Translate, eyebrow: '聊天語言與你的聲音', text: '角色用自己的語言說話、夾一點第二語言、幫你翻譯；身份卡設了音色，私聊就能發語音條。' },
        { icon: UsersThree, eyebrow: '群聊節奏', text: '你一句我一句，一次只寫一兩個氣泡；旁觀 ▸ 讓他們自己聊。切換聊天改全螢幕，世界底下能分組。' },
    ],
    note: <>要用雲端自動生成日程、或讓雲端照聊天語言寫，記得到設定頁<b>重新部署一次 Worker</b>；只用本機的不用。時光契約的待辦和紀念日會自動搬進行事曆。</>,
    primary: { label: '打開行事曆', appId: AppID.Calendar },
};

/** S4.9：羈絆（11/26～11/28 六批，加上開了才有、外觀改版） */
const SOREN_RELEASE_S4_9: SorenRelease = {
    seenKey: UPDATE_NOTIFICATION_KEY_SOREN_2026_11_28,
    changelogId: CHANGELOG_SOREN_2026_11_28,
    label: 'SOREN S4.9 · ALMANAC',
    eyebrow: '新 App：羈絆',
    title: <>一段關係，<br />有自己的房間。</>,
    lede: '你的身份卡和一位角色、或兩位角色之間，可以開一個專屬空間。開了才有，不會自動把每個角色排進來。',
    features: [
        { icon: LinkSimple, eyebrow: '我們', text: '路線與階段、相識第幾天、等級和下一個里程碑；選了友情或親情，角色在哪裡都不會往戀愛走。' },
        { icon: ClockCounterClockwise, eyebrow: '拾光', text: '每日總結串成時間線，從聊天收存片刻、請 TA 寫隨筆，再帶回私聊聊聊。' },
        { icon: NotePencil, eyebrow: '心意', text: '交換日記搬進來了；盲答的問答、心靈角落的紙條。TA 也會照你設的頻率自己寫。' },
        { icon: BookmarkSimple, eyebrow: '約定', text: '願望、約定、默契、里程碑；完成會升等級、解鎖事件卡，成了由你確認才改階段。' },
        { icon: Gift, eyebrow: '珍藏與他們的故事', text: '禮物圖鑑、慢寄的信、留給以後；兩位角色之間你當讀者，一章一章寫他們的故事。' },
    ],
    note: <>以前就有內容的空間會自己留著。要讓角色在 App 關著時也寫日記、寫信，記得到設定頁<b>重新部署一次 Worker</b>。</>,
    primary: { label: '打開羈絆', appId: AppID.Bond },
};

/** S5.0：11/28～12/31 這一個月（七篇，見 utils/sorenChangelog.ts），點進去是更新日誌清單 */
const SOREN_RELEASE_S5: SorenRelease = {
    seenKey: UPDATE_NOTIFICATION_KEY_SOREN_2026_12_31,
    changelogId: CHANGELOG_SOREN_2026_12_31,
    label: 'SOREN S5.0 · SOLSTICE',
    eyebrow: '這一個月的更新',
    title: <>見面可以約好幾個人，<br />角色也記得更多了。</>,
    lede: '從 11 月底到現在寫了七篇更新日誌，先挑最大的幾件：',
    features: [
        { icon: UsersThree, eyebrow: '見面', text: '一場見面可以有好幾個角色，人可以來去；好幾個你同場、旁觀，或演一場戲。劇情搬進見面了。' },
        { icon: Heart, eyebrow: '好感度', text: '六個面向、八個階段，私聊、見面、電話、群聊、角色之間都會算；依戀類型會退、會想多。' },
        { icon: Brain, eyebrow: '記憶宮殿與記事牆', text: '記憶照場景寫、看得到出處、跳得回原文；一句話的小事和說好的約定記在記事牆。' },
        { icon: UserPlus, eyebrow: '新的朋友與私下找人', text: '陌生人和角色的小號會來加你；角色之間會私下聯絡，多常由你決定。' },
        { icon: Clock, eyebrow: '時間', text: '自定義時間、跳轉、世界的曆法，從私聊一路走到見面、群聊、電話、日程和記憶。' },
        { icon: ArrowsClockwise, eyebrow: '備援', text: '額度用完也換下一家、連著掛就拉長冷卻，也能選輪班：換到誰就一直用誰。' },
    ],
    note: <>有用主動消息 2.0 的話，這個月雲端也改了不少，記得到系統設置點一次<b>更新 Worker</b>。</>,
};

/**
 * Soren 從上游分出來（2026-09-14）之後的第一則更新提醒：一次講這兩個月，點進去是更新日誌清單
 * （五篇，見 utils/sorenChangelog.ts）。舊的上游提醒都先從隊列拿下來了。
 */
const SorenUpdatePopup: React.FC<UpdatePopupProps & { release: SorenRelease }> = ({ onDone, onExit, release }) => {
    const { openApp } = useOS();

    React.useEffect(() => {
        trackEvent('弹出版本更新提醒', { 版本: release.changelogId });
    }, [release.changelogId]);

    const markSeen = () => markUpdateSeen(release.seenKey);
    const handleGuide = () => {
        markSeen();
        try { sessionStorage.setItem(FAQ_TARGET_SECTION_KEY, FAQ_TARGET_CHANGELOG_LIST); } catch { /* 打開手冊首頁 */ }
        openApp(AppID.FAQ);
        onExit();
        trackEvent('查看更新说明', { 版本: release.changelogId });
    };
    const handleDismiss = () => {
        markSeen();
        onDone();
        trackEvent('跳过本次更新说明', { 版本: release.changelogId });
    };
    const handlePrimary = () => {
        if (!release.primary) return;
        markSeen();
        openApp(release.primary.appId);
        onExit();
        trackEvent('查看更新说明', { 版本: release.changelogId });
    };

    return (
        <div
            className="soren-update-overlay fixed inset-0 z-[9998] flex items-start justify-center overflow-y-auto bg-[#1b1f17]/70 px-4 backdrop-blur-md"
            style={{ paddingTop: 'max(1rem, env(safe-area-inset-top))', paddingBottom: 'max(1rem, env(safe-area-inset-bottom))' }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="soren-update-title"
        >
            <style>{`
                @keyframes sorenUpdateIn { from { opacity:0; transform:translateY(22px) scale(.98); } to { opacity:1; transform:none; } }
                @keyframes sorenUpdateReveal { from { opacity:0; transform:translateY(8px); } to { opacity:1; transform:none; } }
                .soren-update-card{animation:sorenUpdateIn 440ms cubic-bezier(.2,.8,.2,1) both}
                .soren-update-reveal{animation:sorenUpdateReveal 380ms ease-out both}
                @media (prefers-reduced-motion:reduce){.soren-update-card,.soren-update-reveal{animation:none!important}}
            `}</style>
            <section className="soren-update-card relative my-auto w-full max-w-[23rem] overflow-hidden rounded-[2rem] bg-[#f8f7f2] text-[#23261f] shadow-[0_28px_85px_rgba(0,0,0,.45)] ring-1 ring-white/20">
                <div className="relative overflow-hidden bg-[#2f3529] px-6 pb-7 pt-6 text-white">
                    <div className="pointer-events-none absolute right-[-4rem] top-[-5rem] h-48 w-48 rounded-full border-[28px] border-[#a9bb84]/20" aria-hidden="true" />
                    <div className="soren-update-reveal relative flex items-center justify-between">
                        <p className="text-[9px] font-bold tracking-[.3em] text-[#c3d1a3]">{release.label}</p>
                        <span className="rounded-full border border-[#c3d1a3]/40 px-2.5 py-1 text-[9px] font-bold tracking-[.12em] text-[#dfe8c8]">NEW</span>
                    </div>
                    <div className="soren-update-reveal relative mt-8 max-w-[17rem]" style={{ animationDelay: '90ms' }}>
                        <p className="mb-2 text-[10px] font-semibold tracking-[.18em] text-[#b9c99a]">{release.eyebrow}</p>
                        <h2 id="soren-update-title" className="text-[27px] font-black leading-[1.25] tracking-[-.04em]">{release.title}</h2>
                        <p className="mt-3 text-[12px] leading-6 text-[#d4d8cc]">{release.lede}</p>
                    </div>
                </div>

                <div className="px-6 pb-5 pt-5">
                    <div className="divide-y divide-[#e2e0d6]">
                        {release.features.map(({ icon: Icon, eyebrow, text }, index) => (
                            <div key={eyebrow} className="soren-update-reveal flex items-start gap-3 py-3 first:pt-0" style={{ animationDelay: `${170 + index * 65}ms` }}>
                                <div className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-[#eaefdc] text-[#5d7040]"><Icon size={18} weight="duotone" /></div>
                                <div><p className="text-[12px] font-extrabold text-[#30342a]">{eyebrow}</p><p className="mt-1 text-[11px] leading-5 text-[#73766c]">{text}</p></div>
                            </div>
                        ))}
                    </div>

                    {release.note && (
                        <div className="soren-update-reveal mt-3 border-l-2 border-[#7a8a5b] bg-[#eef1e4] px-3 py-2.5 text-[11px] leading-5 text-[#52583f]" style={{ animationDelay: '430ms' }}>
                            {release.note}
                        </div>
                    )}

                    <div className="soren-update-reveal mt-5" style={{ animationDelay: '490ms' }}>
                        {release.primary ? (
                            <>
                                <button type="button" onClick={handlePrimary} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#2f3529] px-5 py-3.5 text-[13px] font-extrabold text-white transition-transform active:scale-[.975]">{release.primary.label} <ArrowRight size={16} weight="bold" /></button>
                                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                                    <button type="button" onClick={handleGuide} className="rounded-xl py-2.5 text-[11px] font-bold text-[#5d7040] active:bg-[#efeee8]">看更新日誌</button>
                                    <button type="button" onClick={handleDismiss} className="rounded-xl py-2.5 text-[11px] font-semibold text-[#8a8c83] active:bg-[#efeee8]">稍後看看</button>
                                </div>
                            </>
                        ) : (
                            <>
                                <button type="button" onClick={handleGuide} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#2f3529] px-5 py-3.5 text-[13px] font-extrabold text-white transition-transform active:scale-[.975]">看看更新日誌 <ArrowRight size={16} weight="bold" /></button>
                                <button type="button" onClick={handleDismiss} className="mt-1.5 w-full rounded-xl py-2.5 text-[11px] font-semibold text-[#8a8c83] active:bg-[#efeee8]">稍後看看</button>
                            </>
                        )}
                    </div>
                </div>
            </section>
        </div>
    );
};

/**
 * 這一批要彈的更新提醒，新的排前面。
 *
 * 同時上線好幾個功能時，各自值得單獨說一次，所以排成隊列：關掉一條接著彈下一條，
 * 已讀各記各的 key——點掉其中一條不影響另一條還會不會露面。
 */
const SARUpdateAnnouncement: React.FC<UpdatePopupProps> = ({ onDone, onExit }) => {
    const { openApp } = useOS();
    return <SARUpdatePopup onDone={onDone} onVisit={() => {
        sarLaunch.request(); openApp(AppID.VRWorld); onExit();
    }} onGuide={() => {
        try { sessionStorage.setItem(FAQ_TARGET_SECTION_KEY, SAR_CHANGELOG); } catch { /* 手冊首頁仍可打開 */ }
        openApp(AppID.FAQ); onExit();
    }}/>;
};

// 2026-11-10：換成 Soren 自己那則，上游的舊提醒（SAR、聯網說明、Live2D）先拿下來不彈；
// 元件和 key 留著（備份相容、舊的 QA 腳本還引用），要放回來就加回這個陣列。
const UPDATE_QUEUE: { key: string; render: (props: UpdatePopupProps) => React.ReactNode }[] = [
    // S5.0 取代 S4.9（羈絆）那則（一路取代上來）：只彈最新這一則，舊的都在更新日誌清單裡
    { key: UPDATE_NOTIFICATION_KEY_SOREN_2026_12_31, render: (props) => <SorenUpdatePopup {...props} release={SOREN_RELEASE_S5} /> },
];
void SOREN_RELEASE_S1; void SOREN_RELEASE_S2; void SOREN_RELEASE_S3; void SOREN_RELEASE_S4; void SOREN_RELEASE_S4_9;
// 拿下來的那幾則，先標成用到，免得被當成死碼清掉
void SARUpdateAnnouncement; void NetworkTransitNoticePopup; void Live2DUpdatePopup; void SAR_UPDATE_KEY;

export const shouldShowUpdateNotification = (): boolean => UPDATE_QUEUE.some((entry) => !isUpdateSeen(entry.key));

interface UpdateNotificationControllerProps {
    onClose: () => void;
}

export const UpdateNotificationController: React.FC<UpdateNotificationControllerProps> = ({ onClose }) => {
    // 進場時把沒看過的挑出來定住。每次渲染重算的話，當前這條一被標記已讀就會自己從隊列裡
    // 消失、直接跳到下一條，用戶還沒來得及點——推進隊列的只能是下面 onDone 那一下。
    const [pending, setPending] = React.useState(() => UPDATE_QUEUE.filter((entry) => !isUpdateSeen(entry.key)));
    const current = pending[0];

    React.useEffect(() => {
        if (!current) onClose();
    }, [current, onClose]);

    if (!current) return null;

    return (
        <React.Fragment key={current.key}>
            {current.render({
                onDone: () => setPending((rest) => rest.slice(1)),
                onExit: onClose,
            })}
        </React.Fragment>
    );
};
