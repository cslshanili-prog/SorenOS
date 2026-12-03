/**
 * 長按私聊訊息跳出的選單（plans/chat-reactions.md）。
 *
 * 像 iOS 那樣：背景變暗、那則氣泡留亮著，上面一排表情（按了就貼到氣泡角上），
 * 下面是原本「消息操作」的那些動作。＋ 打開全螢幕的表情挑選頁（最近用過、分組、自己輸入）。
 *
 * 位置靠量 `#chat-msg-<id>` 裡按下去的那塊（`[data-msg-press]`），量不到就置中。
 */
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { CaretLeft, Plus } from '@phosphor-icons/react';
import {
    DEFAULT_REACTIONS,
    REACTION_PICKER_GROUPS,
    loadRecentReactions,
    normalizeReactionEmoji,
} from '../../utils/chatReactions';

export type MenuActionTone = 'default' | 'danger' | 'bond' | 'violet' | 'emerald' | 'sky' | 'amber';

export interface MessageMenuAction {
    key: string;
    label: string;
    icon: React.ReactNode;
    onClick: () => void;
    tone?: MenuActionTone;
}

export type ReactionPickSource = 'bar' | 'picker' | 'recent' | 'typed';

interface Props {
    messageId: number;
    /** 這則能不能按表情（角色的訊息才行） */
    reactable: boolean;
    /** 你現在按著的那個（表情列上會圈起來） */
    currentEmoji?: string;
    onReact: (emoji: string, source: ReactionPickSource) => void;
    actions: MessageMenuAction[];
    onClose: () => void;
    /** 角色那則靠左、你的靠右 */
    side: 'left' | 'right';
}

const TONE_CLASS: Record<MenuActionTone, string> = {
    default: 'text-slate-700',
    danger: 'text-red-500',
    bond: 'text-[#8c4a52]',
    violet: 'text-violet-600',
    emerald: 'text-emerald-600',
    sky: 'text-sky-600',
    amber: 'text-amber-600',
};

const EDGE = 12;
const BAR_H = 48;
const GAP = 8;
const MENU_W = 232;

type Rect = { top: number; bottom: number; left: number; right: number; width: number; height: number };

function measureBubble(messageId: number): Rect | null {
    if (typeof document === 'undefined') return null;
    const row = document.getElementById(`chat-msg-${messageId}`);
    if (!row) return null;
    const el = (row.querySelector('[data-msg-press]') as HTMLElement | null) || row;
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) return null;
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
}

const MessageContextMenu: React.FC<Props> = ({ messageId, reactable, currentEmoji, onReact, actions, onClose, side }) => {
    const [rect] = useState<Rect | null>(() => measureBubble(messageId));
    const [picker, setPicker] = useState(false);
    const menuRef = useRef<HTMLDivElement>(null);
    const [menuH, setMenuH] = useState(0);
    const [viewport, setViewport] = useState(() => ({
        w: typeof window !== 'undefined' ? window.innerWidth : 390,
        h: typeof window !== 'undefined' ? window.innerHeight : 800,
    }));

    useLayoutEffect(() => {
        if (menuRef.current) setMenuH(menuRef.current.offsetHeight);
    }, [actions.length]);

    useEffect(() => {
        const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
        window.addEventListener('resize', onResize);
        window.addEventListener('keydown', onKey);
        return () => { window.removeEventListener('resize', onResize); window.removeEventListener('keydown', onKey); };
    }, [onClose]);

    // 位置：表情列在氣泡上方、選單在下方；放不下就往裡收
    const layout = useMemo(() => {
        const vw = viewport.w;
        const vh = viewport.h;
        const safeTop = EDGE + 40;
        const safeBottom = vh - EDGE - 16;
        const mh = menuH || actions.length * 44 + 8;
        const barW = Math.min(vw - EDGE * 2, 8 * 40 + 16);
        const menuW = Math.min(vw - EDGE * 2, MENU_W);
        if (!rect) {
            const total = (reactable ? BAR_H + GAP : 0) + mh;
            const top = Math.max(safeTop, (vh - total) / 2);
            return {
                barTop: top, barLeft: (vw - barW) / 2, barW,
                menuTop: top + (reactable ? BAR_H + GAP : 0), menuLeft: (vw - menuW) / 2, menuW,
            };
        }
        const alignLeft = (w: number) => side === 'left'
            ? Math.min(Math.max(EDGE, rect.left), vw - EDGE - w)
            : Math.max(EDGE, Math.min(rect.right - w, vw - EDGE - w));
        let barTop = rect.top - BAR_H - GAP;
        let menuTop = rect.bottom + GAP;
        if (barTop < safeTop) barTop = safeTop;
        if (menuTop + mh > safeBottom) {
            // 下面放不下：選單貼底（可能疊在長氣泡上，背景已暗，不礙事）
            menuTop = Math.max(reactable ? barTop + BAR_H + GAP : safeTop, safeBottom - mh);
        }
        return { barTop, barLeft: alignLeft(barW), barW, menuTop, menuLeft: alignLeft(menuW), menuW };
    }, [rect, viewport, menuH, actions.length, reactable, side]);

    const radius = 18;

    return (
        <div
            className="sully-message-menu fixed inset-x-0 top-0 z-[150] select-none"
            style={{ height: 'var(--app-height, 100%)' }}
            onClick={e => e.stopPropagation()}
            onContextMenu={e => e.preventDefault()}
        >
            {/* 點空白處關掉 */}
            <div className="absolute inset-0" onClick={onClose} style={rect ? undefined : { background: 'rgba(15,23,42,0.38)' }} />
            {/* 那則氣泡留亮著：一塊透明框，外面用陰影壓暗 */}
            {rect && (
                <div
                    className="absolute pointer-events-auto animate-fade-in"
                    onClick={onClose}
                    style={{
                        top: rect.top - 4,
                        left: rect.left - 4,
                        width: rect.width + 8,
                        height: rect.height + 8,
                        borderRadius: radius,
                        boxShadow: '0 0 0 200vmax rgba(15,23,42,0.38)',
                    }}
                />
            )}

            {reactable && (
                <div
                    className="absolute flex items-center gap-0.5 rounded-full bg-white px-1.5 shadow-xl shadow-black/15 animate-slide-up"
                    style={{ top: layout.barTop, left: layout.barLeft, height: BAR_H, maxWidth: layout.barW }}
                    data-message-menu-reactions
                >
                    {DEFAULT_REACTIONS.map(e => (
                        <button
                            key={e}
                            type="button"
                            onClick={() => onReact(e, 'bar')}
                            className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-[22px] leading-none transition-transform active:scale-125 ${currentEmoji === e ? 'bg-slate-200/80' : ''}`}
                            aria-label={`按 ${e}`}
                            aria-pressed={currentEmoji === e}
                        >
                            {e}
                        </button>
                    ))}
                    <button
                        type="button"
                        onClick={() => setPicker(true)}
                        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full text-slate-500 active:bg-slate-100 ${currentEmoji && !(DEFAULT_REACTIONS as readonly string[]).includes(currentEmoji) ? 'bg-slate-200/80 text-[20px]' : 'bg-slate-100'}`}
                        aria-label="更多表情"
                    >
                        {currentEmoji && !(DEFAULT_REACTIONS as readonly string[]).includes(currentEmoji)
                            ? currentEmoji
                            : <Plus size={18} weight="bold" />}
                    </button>
                </div>
            )}

            <div
                ref={menuRef}
                className="absolute overflow-hidden rounded-2xl bg-white py-1 shadow-xl shadow-black/15 animate-slide-up"
                style={{ top: layout.menuTop, left: layout.menuLeft, width: layout.menuW }}
                data-message-menu-actions
            >
                {actions.map((a, i) => (
                    <button
                        key={a.key}
                        type="button"
                        onClick={a.onClick}
                        className={`flex w-full items-center justify-between gap-3 px-4 py-[11px] text-left text-[15px] active:bg-slate-100 ${TONE_CLASS[a.tone || 'default']} ${i > 0 ? 'border-t border-slate-100' : ''}`}
                    >
                        <span className="min-w-0 truncate">{a.label}</span>
                        <span className="shrink-0 opacity-80">{a.icon}</span>
                    </button>
                ))}
            </div>

            {picker && (
                <ReactionPickerPage
                    currentEmoji={currentEmoji}
                    onBack={() => setPicker(false)}
                    onPick={(e, source) => onReact(e, source)}
                />
            )}
        </div>
    );
};

/** ＋ 打開的全螢幕表情挑選頁 */
const ReactionPickerPage: React.FC<{
    currentEmoji?: string;
    onBack: () => void;
    onPick: (emoji: string, source: ReactionPickSource) => void;
}> = ({ currentEmoji, onBack, onPick }) => {
    const [recent] = useState<string[]>(() => loadRecentReactions());
    const [typed, setTyped] = useState('');
    const typedEmoji = normalizeReactionEmoji(typed);

    const cell = (e: string, source: ReactionPickSource) => (
        <button
            key={`${source}-${e}`}
            type="button"
            onClick={() => onPick(e, source)}
            className={`grid aspect-square place-items-center rounded-xl text-[26px] leading-none active:scale-110 transition-transform ${currentEmoji === e ? 'bg-slate-200' : 'active:bg-slate-100'}`}
            aria-label={`按 ${e}`}
        >
            {e}
        </button>
    );

    return (
        <div className="absolute inset-0 z-10 flex flex-col bg-white animate-fade-in" data-reaction-picker>
            <div className="flex shrink-0 items-center gap-2 border-b border-slate-100 px-3 pb-2" style={{ paddingTop: 'calc(var(--safe-top, 0px) + 10px)' }}>
                <button type="button" onClick={onBack} className="grid h-9 w-9 place-items-center rounded-full text-slate-600 active:bg-slate-100" aria-label="返回">
                    <CaretLeft size={20} weight="bold" />
                </button>
                <div className="flex-1 text-[16px] font-semibold text-slate-800">選一個表情</div>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-8 pt-3">
                <div className="mb-4">
                    <div className="mb-1.5 text-[12px] font-medium text-slate-400">自己輸入</div>
                    <div className="flex items-center gap-2">
                        <input
                            value={typed}
                            onChange={e => setTyped(e.target.value)}
                            placeholder="打一個表情符號"
                            className="min-w-0 flex-1 rounded-xl bg-slate-100 px-3 py-2.5 text-[18px] outline-none placeholder:text-[14px] placeholder:text-slate-400"
                            inputMode="text"
                            enterKeyHint="done"
                            onKeyDown={e => { if (e.key === 'Enter' && typedEmoji) onPick(typedEmoji, 'typed'); }}
                        />
                        <button
                            type="button"
                            disabled={!typedEmoji}
                            onClick={() => typedEmoji && onPick(typedEmoji, 'typed')}
                            className="shrink-0 rounded-xl bg-slate-800 px-4 py-2.5 text-[14px] font-medium text-white disabled:opacity-30"
                        >
                            按這個
                        </button>
                    </div>
                    {typed.trim() && !typedEmoji && (
                        <div className="mt-1 text-[11px] text-slate-400">一次只能按一個表情</div>
                    )}
                </div>
                {recent.length > 0 && (
                    <div className="mb-4">
                        <div className="mb-1.5 text-[12px] font-medium text-slate-400">最近用過</div>
                        <div className="grid grid-cols-8 gap-1">{recent.map(e => cell(e, 'recent'))}</div>
                    </div>
                )}
                {REACTION_PICKER_GROUPS.map(g => (
                    <div key={g.label} className="mb-4">
                        <div className="mb-1.5 text-[12px] font-medium text-slate-400">{g.label}</div>
                        <div className="grid grid-cols-8 gap-1">{g.emojis.map(e => cell(e, 'picker'))}</div>
                    </div>
                ))}
            </div>
        </div>
    );
};

export default MessageContextMenu;
