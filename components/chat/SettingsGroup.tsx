import React, { useId, useState } from 'react';
import { CaretDown } from '@phosphor-icons/react';

/**
 * 聊天設定頁的一大段（認識的你、關係、聊天語言、時間、預設、場景與玩法…），可以收起來（Liora 2026-12-01）。
 * 收起時只剩一張小卡：標題＋一行目前的設定；展開才是原本那張卡。每段開或關記在這台裝置上
 * （localStorage，跨角色共用；讀不到就全部收著）。
 */
const STORE_KEY = 'chat_settings_groups_open_v1';

export const readOpen = (): Record<string, boolean> => {
    try {
        const raw = localStorage.getItem(STORE_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
};

export const writeOpen = (id: string, open: boolean) => {
    try {
        localStorage.setItem(STORE_KEY, JSON.stringify({ ...readOpen(), [id]: open }));
    } catch { /* 存不了就算了，下次照預設 */ }
};

const SettingsGroup: React.FC<{
    /** 記開關用的鍵，別跟標題綁在一起（標題改字不影響） */
    id: string;
    title: string;
    /** 收起時顯示的目前設定 */
    summary?: React.ReactNode;
    defaultOpen?: boolean;
    children: React.ReactNode;
}> = ({ id, title, summary, defaultOpen = false, children }) => {
    const [open, setOpen] = useState(() => readOpen()[id] ?? defaultOpen);
    const contentId = useId();
    const toggle = () => setOpen(v => { writeOpen(id, !v); return !v; });
    return (
        <section data-settings-group={id}>
            <button type="button" onClick={toggle} aria-expanded={open} aria-controls={contentId}
                className={`flex w-full items-center gap-3 text-left transition-colors ${open
                    ? 'px-2 pb-2'
                    : 'rounded-[1.5rem] border border-slate-100 bg-white px-5 py-3.5 shadow-[0_10px_30px_-18px_rgba(80,70,120,0.25)] active:bg-slate-50'}`}>
                <span className="min-w-0 flex-1">
                    <span className={open
                        ? 'block text-[11px] font-bold tracking-widest text-slate-400'
                        : 'block text-[14px] font-bold text-slate-700'}>{title}</span>
                    {!open && summary && <span className="mt-0.5 block text-[11px] leading-relaxed text-slate-400 line-clamp-2">{summary}</span>}
                </span>
                <CaretDown aria-hidden="true" size={open ? 12 : 14} weight="bold"
                    className={`shrink-0 text-slate-400 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} />
            </button>
            <div id={contentId} hidden={!open}>{open && children}</div>
        </section>
    );
};

export default SettingsGroup;
