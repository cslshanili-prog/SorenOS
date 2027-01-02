/**
 * 羈絆 App 的共用外觀（plans/bond-batch1.md 3.6、plans/bond-look.md）：紙色底、圓角色塊分區、襯線字，
 * 灰粉／低彩度酒紅點綴；淺色、深色兩套變數，深色掛在外層的 data-bond-theme="dark"。只套在 .bond-root 底下。
 */
import React from 'react';
import { BookmarkSimple, CaretLeft, ClockCounterClockwise, Gift, Layout, LinkSimple, NotePencil, Sparkle, X, type Icon } from '@phosphor-icons/react';
import { useYearBack } from '../yearReview/yearBack';
import TokenImg from '../os/TokenImg';
import { GIFTBOX_CSS } from './treasure/GiftBox';
import { ENVELOPE_CSS } from './treasure/Envelope';
import { CAPSULE_CSS } from './treasure/CapsuleBand';

export const BOND_CSS = `
/* 玫瑰色板（Liora 2026-11-28 給的）：Black Cherry #3A0E1E、Cranberry Silk #8E2D3B、
   Dusty Mauve #A07A80、Blush Veil #E7C7CF、Porcelain Pink #F5E9ED。淺色以瓷粉為紙、黑櫻桃為字；深色倒過來。 */
.bond-root {
  --bond-paper: #faf4f6;
  --bond-paper-2: #f5e9ed;
  --bond-card: #fffcfd;
  --bond-ink: #3a0e1e;
  --bond-ink-2: #6b3d48;
  --bond-muted: #9a737a;
  --bond-line: #eedde2;
  --bond-accent: #8e2d3b;
  --bond-accent-soft: #f5e9ed;
  --bond-rose: #a07a80;
  --bond-on-accent: #fdf3f5;
  --bond-block-sand: #f6ebee;
  --bond-block-blush: #f1dbe1;
  --bond-block-mist: #efe6e8;
  --bond-track: #e7c7cf;
  --bond-bar: #fffcfd;
  --bond-shadow: 0 1px 2px rgba(58, 14, 30, .04), 0 10px 24px -18px rgba(58, 14, 30, .22);
  color-scheme: light;
  background: var(--bond-paper);
  color: var(--bond-ink);
}
[data-bond-theme="dark"] .bond-root, .bond-root[data-bond-theme="dark"] {
  --bond-paper: #1d0a11;
  --bond-paper-2: #34111d;
  --bond-card: #28111a;
  --bond-ink: #f5e9ed;
  --bond-ink-2: #dcbfc6;
  --bond-muted: #a8858b;
  --bond-line: #44212c;
  --bond-accent: #e7c7cf;
  --bond-accent-soft: #42182a;
  --bond-rose: #a07a80;
  --bond-on-accent: #3a0e1e;
  --bond-block-sand: #2e1219;
  --bond-block-blush: #47192a;
  --bond-block-mist: #2a1720;
  --bond-track: #5a2c3a;
  --bond-bar: #220c14;
  --bond-shadow: none;
  color-scheme: dark;
}
.bond-serif { font-family: 'Noto Serif TC', 'Songti TC', 'Shippori Mincho', 'PMingLiU', serif; }
/* AI 在寫／找／想的時候：一閃一閃的星光（Twinkle、BondThinking） */
@keyframes bond-twinkle { 0%, 100% { transform: scale(0.78) rotate(0deg); opacity: 0.5; } 50% { transform: scale(1.12) rotate(20deg); opacity: 1; } }
.bond-twinkle { display: inline-flex; animation: bond-twinkle 1.3s ease-in-out infinite; transform-origin: center; }
@media (prefers-reduced-motion: reduce) { .bond-twinkle { animation-duration: 3.2s; } }
/* 首字放大（「他們現在」的概覽） */
.bond-dropcap::first-letter { float: left; font-size: 2.6em; line-height: 1; margin: 0.06em 0.12em 0 0; color: var(--bond-accent); font-family: 'Noto Serif TC', 'Songti TC', 'Shippori Mincho', 'PMingLiU', serif; font-weight: 600; }
.bond-hair { border-color: var(--bond-line); }
.bond-note { font-size: 10.5px; letter-spacing: 0.18em; color: var(--bond-muted); }
.bond-eyebrow { font-size: 11px; letter-spacing: 0.3em; color: var(--bond-ink-2); }
.bond-panel { border-radius: 20px; background: var(--bond-card); box-shadow: var(--bond-shadow); }
.bond-block { border-radius: 22px; }
.bond-input {
  width: 100%; background: var(--bond-card); border: 1px solid var(--bond-line); border-radius: 10px;
  padding: 9px 12px; font-size: 14px; color: var(--bond-ink); outline: none;
}
.bond-input:focus { border-color: var(--bond-rose); }
.bond-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  border-radius: 10px; padding: 8px 14px; font-size: 13px; font-weight: 600;
  border: 1px solid var(--bond-line); background: var(--bond-card); color: var(--bond-ink-2);
}
.bond-btn:active { transform: scale(0.97); }
.bond-btn[disabled] { opacity: 0.45; }
.bond-btn-primary { background: var(--bond-accent); border-color: var(--bond-accent); color: var(--bond-on-accent); }
.bond-chip {
  display: inline-flex; align-items: center; border: 1px solid var(--bond-line); border-radius: 999px;
  padding: 3px 11px; font-size: 12px; color: var(--bond-ink-2); background: var(--bond-card);
}
.bond-chip[aria-pressed="true"] { border-color: var(--bond-accent); color: var(--bond-accent); background: var(--bond-accent-soft); }
.bond-tabbar { background: var(--bond-bar); border-top: 1px solid var(--bond-line); }
/* 拾光片段的 tag（plans/bond-moments-v2.md；2026-11-29 Liora：每個 tag 一個色相，同一條路線裡不撞色）：
   里程碑黑櫻桃、爭執灰紫、日常淡粉；心動桃粉、曖昧淡紫、約會玫瑰紅、驚喜金、禮物杏、和好天藍、約定鼠尾草綠、低潮灰藍…，對照在 utils/bond/fragment.ts 的 tagTone */
.bond-tag { display: inline-flex; align-items: center; gap: 4px; border-radius: 999px; padding: 1px 9px; font-size: 11px; letter-spacing: .08em; line-height: 1.6; }
.bond-tag[data-tone="cherry"] { background: #3a0e1e; color: #f5e9ed; }
.bond-tag[data-tone="cranberry"] { background: #8e2d3b; color: #fdf3f5; }
.bond-tag[data-tone="mauve"] { background: #ead9dc; color: #6e4a51; }
.bond-tag[data-tone="blush"] { background: #f5e9ed; color: #8e2d3b; border: 1px solid #ecd3da; }
.bond-tag[data-tone="peach"] { background: #fbd3dc; color: #9b2448; }
.bond-tag[data-tone="lilac"] { background: #e6dcf3; color: #5d3d86; }
.bond-tag[data-tone="rose"] { background: #c9344f; color: #fff3f5; }
.bond-tag[data-tone="gold"] { background: #f7e2a6; color: #7a5608; }
.bond-tag[data-tone="apricot"] { background: #f8d4bc; color: #8c4519; }
.bond-tag[data-tone="sage"] { background: #d4e6dc; color: #2f5f4b; }
.bond-tag[data-tone="sky"] { background: #d5e5f3; color: #2b5679; }
.bond-tag[data-tone="slate"] { background: #dfe2ea; color: #4b5469; }
.bond-tag[data-tone="coral"] { background: #f9b7a6; color: #6e1f12; }
.bond-tag[data-tone="olive"] { background: #e3e7c6; color: #545d1d; }
.bond-tag[data-tone="teal"] { background: #cdeceb; color: #1f6461; }
[data-bond-theme="dark"] .bond-tag[data-tone="cherry"] { background: #e7c7cf; color: #3a0e1e; }
[data-bond-theme="dark"] .bond-tag[data-tone="cranberry"] { background: #b8505f; color: #fff4f6; }
[data-bond-theme="dark"] .bond-tag[data-tone="mauve"] { background: #4a2d34; color: #e2c4ca; }
[data-bond-theme="dark"] .bond-tag[data-tone="blush"] { background: #3a2229; color: #e7c7cf; border-color: #4f2f37; }
[data-bond-theme="dark"] .bond-tag[data-tone="peach"] { background: #5a2232; color: #ffc9d6; }
[data-bond-theme="dark"] .bond-tag[data-tone="lilac"] { background: #3c2d55; color: #dccdf2; }
[data-bond-theme="dark"] .bond-tag[data-tone="rose"] { background: #c9445d; color: #fff3f5; }
[data-bond-theme="dark"] .bond-tag[data-tone="gold"] { background: #4d3c12; color: #f4dc95; }
[data-bond-theme="dark"] .bond-tag[data-tone="apricot"] { background: #533018; color: #f6cfae; }
[data-bond-theme="dark"] .bond-tag[data-tone="sage"] { background: #24402f; color: #c8e3d2; }
[data-bond-theme="dark"] .bond-tag[data-tone="sky"] { background: #213a52; color: #cfe2f3; }
[data-bond-theme="dark"] .bond-tag[data-tone="slate"] { background: #2e3340; color: #d3d8e4; }
[data-bond-theme="dark"] .bond-tag[data-tone="coral"] { background: #5a2a20; color: #ffc2b3; }
[data-bond-theme="dark"] .bond-tag[data-tone="olive"] { background: #3a3f1c; color: #e0e5bd; }
[data-bond-theme="dark"] .bond-tag[data-tone="teal"] { background: #183f3e; color: #bfe7e5; }
.bond-dot[data-tone="cherry"] { background: #3a0e1e; }
.bond-dot[data-tone="cranberry"] { background: #8e2d3b; }
.bond-dot[data-tone="mauve"] { background: #a07a80; }
.bond-dot[data-tone="blush"] { background: #e7c7cf; }
.bond-dot[data-tone="peach"] { background: #ef8aa3; }
.bond-dot[data-tone="lilac"] { background: #a184cc; }
.bond-dot[data-tone="rose"] { background: #c9344f; }
.bond-dot[data-tone="gold"] { background: #dcae38; }
.bond-dot[data-tone="apricot"] { background: #e2955c; }
.bond-dot[data-tone="sage"] { background: #6fa88a; }
.bond-dot[data-tone="sky"] { background: #6d9ccc; }
.bond-dot[data-tone="slate"] { background: #8a93a8; }
.bond-dot[data-tone="coral"] { background: #e8765f; }
.bond-dot[data-tone="olive"] { background: #9aa646; }
.bond-dot[data-tone="teal"] { background: #4fa9a5; }
[data-bond-theme="dark"] .bond-dot[data-tone="cherry"] { background: #f5e9ed; }
[data-bond-theme="dark"] .bond-dot[data-tone="cranberry"] { background: #d47282; }
[data-bond-theme="dark"] .bond-dot[data-tone="peach"] { background: #f39ab0; }
[data-bond-theme="dark"] .bond-dot[data-tone="lilac"] { background: #b9a1e0; }
[data-bond-theme="dark"] .bond-dot[data-tone="rose"] { background: #e0667c; }
[data-bond-theme="dark"] .bond-dot[data-tone="gold"] { background: #e6c25a; }
[data-bond-theme="dark"] .bond-dot[data-tone="apricot"] { background: #eaa874; }
[data-bond-theme="dark"] .bond-dot[data-tone="sage"] { background: #86bea0; }
[data-bond-theme="dark"] .bond-dot[data-tone="sky"] { background: #88b2dd; }
[data-bond-theme="dark"] .bond-dot[data-tone="slate"] { background: #a3abbe; }
[data-bond-theme="dark"] .bond-dot[data-tone="coral"] { background: #f08d78; }
[data-bond-theme="dark"] .bond-dot[data-tone="olive"] { background: #b0bb5e; }
[data-bond-theme="dark"] .bond-dot[data-tone="teal"] { background: #6cc0bc; }
/* line-clamp 的元素本身也鎖住最高幾行（外層按鈕被撐高的真正原因是基線對齊，修在 index.html 的 button:has(line-clamp)） */
.bond-root .line-clamp-1 { max-height: 1lh; }
.bond-root .line-clamp-2 { max-height: 2lh; }
.bond-root .line-clamp-3 { max-height: 3lh; }
.bond-root .line-clamp-4 { max-height: 4lh; }
`;

export const BondStyle: React.FC = () => <style>{BOND_CSS + GIFTBOX_CSS + ENVELOPE_CSS + CAPSULE_CSS}</style>;

/**
 * 空間的首頁與各分頁（plans/bond-open-spaces.md、plans/bond-look.md）：頂欄換成大標題「你與 TA」＋右上「切換」。
 * BondApp 只在空間那幾個根頁給值，子頁（讀一封信、改一個約定…）拿不到，照舊是返回＋標題的細頂欄。
 */
export interface BondRootNav { title: string; onSwitch: () => void }
export const BondSwitchContext = React.createContext<BondRootNav | undefined>(undefined);

/** 全螢幕頁的頂欄：返回、標題（襯線）、右邊放一顆動作；在空間的根頁換成大標題那款 */
export const BondHeader: React.FC<{ title: string; onBack: () => void; right?: React.ReactNode; backLabel?: string }> = ({ title, onBack, right, backLabel = '返回' }) => {
    const root = React.useContext(BondSwitchContext);
    useYearBack(() => { onBack(); return true; });
    if (root) {
        return (
            <div className="shrink-0 px-5 pb-3" style={{ paddingTop: 'calc(var(--safe-top, 0px) + 6px)' }}>
                {/* 根頁的關閉是右上角的 X：左上放箭頭會被當成「回上一頁」，一按整個 App 就退出去了（Liora 2027-01-02） */}
                <div className="flex items-center justify-between">
                    <span className="bond-eyebrow">SOREN · 羈絆</span>
                    <button type="button" onClick={onBack} aria-label="關閉羈絆" className="-mr-2 h-9 w-9 grid place-items-center rounded-full text-[var(--bond-ink-2)] active:bg-[var(--bond-paper-2)]">
                        <X size={18} />
                    </button>
                </div>
                <div className="mt-0.5 flex items-center gap-2">
                    <h1 className="bond-serif flex-1 min-w-0 truncate text-[26px] leading-tight font-semibold tracking-wide">{root.title}</h1>
                    {right}
                    <button type="button" onClick={root.onSwitch} aria-label="切換空間"
                        className="shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 text-[14px] text-[var(--bond-ink)] active:bg-[var(--bond-paper-2)]">
                        <Layout size={19} />切換
                    </button>
                </div>
            </div>
        );
    }
    return (
        <div className="shrink-0 flex items-center gap-2 px-3 pb-2 border-b bond-hair" style={{ paddingTop: 'calc(var(--safe-top, 0px) + 8px)' }}>
            <button type="button" onClick={onBack} aria-label={backLabel} className="h-9 w-9 grid place-items-center rounded-full text-[var(--bond-ink-2)] active:bg-[var(--bond-paper-2)]">
                <CaretLeft size={18} />
            </button>
            <h1 className="bond-serif flex-1 min-w-0 truncate text-[17px] tracking-wide">{title}</h1>
            {right}
        </div>
    );
};

/** 一個頭像；沒設頭像時用名字的第一個字（不顯示破圖） */
export const BondAvatar: React.FC<{ value?: string; name?: string; size: number; className?: string; style?: React.CSSProperties }> = ({ value, name, size, className = '', style }) => {
    const base = `rounded-full bg-[var(--bond-paper-2)] ${className}`;
    if (!value) {
        return (
            <div className={`${base} grid place-items-center bond-serif text-[var(--bond-ink-2)]`} style={{ width: size, height: size, fontSize: Math.round(size * 0.4), ...style }} aria-hidden>
                {(name || '').trim().slice(0, 1)}
            </div>
        );
    }
    return <TokenImg value={value} alt="" className={`${base} object-cover`} style={{ width: size, height: size, ...style }} />;
};

/** 兩個頭像疊在一起（我們） */
export const AvatarPair: React.FC<{ a?: string; b?: string; aName?: string; bName?: string; size?: number }> = ({ a, b, aName, bName, size = 40 }) => (
    <div className="relative shrink-0" style={{ width: size * 1.6, height: size }}>
        <BondAvatar value={a} name={aName} size={size} className="absolute left-0 top-0 border-2 border-[var(--bond-paper)]" />
        <BondAvatar value={b} name={bName} size={size} className="absolute top-0 border-2 border-[var(--bond-paper)]" style={{ left: size * 0.6 }} />
    </div>
);

/** 區塊標題：細字、拉開字距，像書頁上的小標 */
export const SectionLabel: React.FC<{ children: React.ReactNode; right?: React.ReactNode }> = ({ children, right }) => (
    <div className="flex items-baseline justify-between mb-2">
        <div className="bond-note">{children}</div>
        {right}
    </div>
);

/** 羈絆空間的五個分頁，放在最底下（plans/bond-look.md）；選中的那格墊一塊淡色 */
export type BondTab = 'us' | 'moments' | 'heart' | 'pact' | 'treasure';
export const BOND_TABS: Array<{ id: BondTab; label: string; icon: Icon }> = [
    { id: 'us', label: '我們', icon: LinkSimple },
    { id: 'moments', label: '拾光', icon: ClockCounterClockwise },
    { id: 'heart', label: '心意', icon: NotePencil },
    { id: 'pact', label: '約定', icon: BookmarkSimple },
    { id: 'treasure', label: '珍藏', icon: Gift },
];
/** 分頁：身份卡 × 角色和角色 × 角色一樣五個（角色之間的「我們」叫「他們」，plans/bond-batch6.md 第 3 節） */
export const bondTabsFor = (_kind: 'persona' | 'pair'): BondTab[] => ['us', 'moments', 'heart', 'pact', 'treasure'];
/**
 * 各分頁把它放在頂欄後面，靠 order-last 排到整頁最底下（頁面都是 flex-col），不用每頁搬位置。
 */
export const BondTabs: React.FC<{ value: BondTab; onChange: (t: BondTab) => void; tabs?: BondTab[]; dots?: Partial<Record<BondTab, boolean>>; labels?: Partial<Record<BondTab, string>> }> = ({ value, onChange, tabs, dots, labels }) => (
    <nav className="bond-tabbar order-last shrink-0 px-3 pt-2" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 8px)' }} role="tablist" aria-label="羈絆分頁">
        <div className="grid grid-cols-5 gap-1.5">
            {BOND_TABS.filter(t => !tabs || tabs.includes(t.id)).map(t => {
                const on = value === t.id;
                const Ico = t.icon;
                return (
                    <button key={t.id} type="button" role="tab" aria-selected={on} onClick={() => onChange(t.id)}
                        className={`relative flex flex-col items-center gap-1 rounded-2xl py-2 transition-colors ${on ? 'bg-[var(--bond-accent-soft)] text-[var(--bond-accent)]' : 'text-[var(--bond-ink-2)] active:bg-[var(--bond-paper-2)]'}`}>
                        <Ico size={22} weight={on ? 'regular' : 'light'} />
                        <span className="text-[12.5px] tracking-[0.12em]">{labels?.[t.id] || t.label}</span>
                        {dots?.[t.id] && <span className="absolute top-1.5 right-[calc(50%-17px)] h-2 w-2 rounded-full bg-[var(--bond-accent)] ring-2 ring-[var(--bond-bar)]" aria-label="有新的" />}
                    </button>
                );
            })}
        </div>
    </nav>
);

/** AI 在寫／找／想的時候的小星光（會一閃一閃），放在按鈕裡取代原本的圖示 */
export const Twinkle: React.FC<{ size?: number; className?: string }> = ({ size = 14, className = '' }) => (
    <span className={`bond-twinkle${className ? ` ${className}` : ''}`} aria-hidden><Sparkle size={size} weight="fill" /></span>
);

/** 按鈕上的圖示：busy 時換成會動的星光 */
export const BusyIcon: React.FC<{ busy: boolean; icon: Icon; size?: number; className?: string }> = ({ busy, icon: Ico, size = 14, className }) =>
    busy ? <Twinkle size={size} /> : <Ico size={size} className={className} />;

/** 整頁等 AI 的時候：置中的星光＋一句話（可以再一行小字） */
export const BondThinking: React.FC<{ text: React.ReactNode; sub?: React.ReactNode; className?: string }> = ({ text, sub, className = '' }) => (
    <div role="status" aria-live="polite" className={`flex flex-col items-center gap-3 text-center ${className}`}>
        <span className="text-[var(--bond-accent)]"><Twinkle size={30} /></span>
        <div className="text-[13px] leading-relaxed text-[var(--bond-muted)]">
            {text}
            {sub && <div className="mt-1 text-[11.5px]">{sub}</div>}
        </div>
    </div>
);
