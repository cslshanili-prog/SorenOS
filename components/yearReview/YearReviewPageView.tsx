/**
 * 年度報告的一頁。文字全部來自 utils/yearReview/copy.ts 的 YearReviewPageText，這裡只管排版；
 * 條形和柱狀圖的長短取自數字快照。照上游的版式改寫：沒有排名、沒有「大家的這一年」，
 * 手辦不趴在數字上（合影在每頁頂端，見 YearReviewReport），多了見面、記事牆、好感度、羈絆、TA 的這一年。
 * 第 4 批會用 html2canvas 截成圖，所以樣式裡不用漸層背景、遮罩和 backdrop-filter。
 */
import React, { useEffect, useState } from 'react';
import { hourText, type YearReviewBlock, type YearReviewPageText } from '../../utils/yearReview/copy';
import type { YearReviewAchievement } from '../../utils/yearReview/achievements';
import type { YearReviewNumbers, YearReviewWithChar } from '../../utils/yearReview/numbers';
import type { YearReviewPhrase } from '../../utils/yearReview/phrases';
import { DB } from '../../utils/db';
import { photoMembers, type YearPhoto } from '../../utils/yearReview/photo';
import YearReviewPoster from './YearReviewPoster';
import { Envelope, RollingNumber, YearLights } from './YearMotion';
import YearMedal, { LevelDots } from './YearMedal';
import YearNeuralNet from './YearNeuralNet';
import YearPhotoScene from './YearPhotoScene';
import YearReviewAvatar from './YearReviewAvatar';
import TokenImg from '../os/TokenImg';

export interface YearReviewCharInfo { name: string; avatar?: string }

const CARD = 'rounded-3xl border border-slate-200 bg-[#fffefe] shadow-[0_8px_24px_rgba(15,23,42,0.05)]';
const EYEBROW = 'text-xs font-semibold tracking-[0.3em] text-[#66735a]';
const BAR_COLORS = ['#66735a', '#8f9c7d', '#b4bea6'];
/** 「見了 22 面」→ 前綴、數字、後綴；沒有數字時不配 */
const NUMBER_PARTS = /^(\D*?)(\d[\d,]*)\s*(.*)$/;
/** 「2026 年 3 月 4 日」→ 年份那行和月日那行 */
const DATE_PARTS = /^(\d{4} 年) (.+)$/;

const Title: React.FC<{ children: React.ReactNode; size?: number }> = ({ children, size = 20 }) => (
    <h2 className="m-0 min-w-0 break-words font-medium leading-[1.6] text-slate-700" style={{ fontSize: size }}>{children}</h2>
);

/** 大字：帶數字的拆成「小字＋大號數字＋小字」，沒有數字的照普通大字。 */
function Big({ text, size }: { text: string; size: string }) {
    const parts = text.match(NUMBER_PARTS);
    if (!parts) return <p className="m-0 break-words text-2xl font-semibold leading-snug text-slate-800">{text}</p>;
    return <p className="m-0 flex flex-wrap items-baseline gap-x-2 text-slate-700">
        {parts[1].trim() && <span className="text-base font-medium">{parts[1].trim()}</span>}
        <span className="font-semibold leading-[1.05] tracking-[-0.02em] text-slate-800 tabular-nums" style={{ fontSize: size }}><RollingNumber text={parts[2]} /></span>
        {parts[3] && <span className="text-lg font-medium">{parts[3]}</span>}
    </p>;
}

/** 一段的通用排法：有引子的放淺色塊裡；其餘是大字和說明。 */
function Block({ block, bigSize = 'min(80px, 20cqw)', plainBig }: { block: YearReviewBlock; bigSize?: string; plainBig?: boolean }) {
    if (block.lead) {
        return <div className="flex flex-col gap-1.5 rounded-[20px] bg-[#eef1ea] px-[18px] py-4">
            <span className="text-[13px] text-slate-600">{block.lead}</span>
            {block.big && <span className="break-words text-[22px] font-bold text-[#4d5744]">{block.big}</span>}
            {block.lines.map(line => <span key={line} className="text-xs text-slate-600">{line}</span>)}
        </div>;
    }
    return <div className="flex flex-col gap-1.5">
        {block.big && (plainBig
            ? <p className="m-0 break-words font-semibold leading-[1.1] tracking-[-0.02em] text-slate-800" style={{ fontSize: bigSize }}>{block.big}</p>
            : <Big text={block.big} size={bigSize} />)}
        {block.lines.map(line => <p key={line} className="m-0 text-base leading-[1.7] text-slate-700">{line}</p>)}
    </div>;
}

function Speech({ page, char }: { page: YearReviewPageText; char: YearReviewCharInfo | null }) {
    return <>{page.speech.map(s => <div key={s.text} className={`flex items-start gap-3 p-4 ${CARD}`}>
        <YearReviewAvatar name={s.speaker} avatar={char?.avatar} size={36} />
        <div className="flex min-w-0 flex-col gap-1">
            <span className="truncate text-xs text-slate-500">{s.speaker}</span>
            <p className="m-0 whitespace-pre-wrap break-words text-[15px] leading-[1.7] text-slate-700">{s.text}</p>
        </div>
    </div>)}</>;
}

/** 列表卡片：小字標籤在上、粗體值在下，行間細線。 */
function ItemList({ items, title }: { items: YearReviewPageText['items']; title?: string | null }) {
    if (!items.length) return null;
    return <dl className={`m-0 flex flex-col px-[18px] py-1 ${CARD}`}>
        {title && <span className="pt-3.5 text-xs text-slate-500">{title}</span>}
        {items.map((item, i) => <div key={item.label + i} className="flex flex-col gap-0.5 border-b border-slate-100 py-3.5 last:border-b-0">
            <dt className="text-xs text-slate-500">{item.label}</dt>
            <dd className="m-0 break-words text-base font-bold text-slate-800">{item.value}</dd>
        </div>)}
    </dl>;
}

/** 排名條：widths 是 0–100 的百分比。 */
function BarList({ items, widths, title }: { items: YearReviewPageText['items']; widths: number[]; title?: string | null }) {
    return <div className={`flex flex-col gap-3.5 p-[18px] ${CARD}`}>
        {title && <span className="text-xs text-slate-500">{title}</span>}
        <ol className="m-0 flex list-none flex-col gap-3.5 p-0">
            {items.map((item, i) => <li key={item.label + i} className="flex flex-col gap-1.5">
                <div className="flex justify-between gap-3 text-sm">
                    <span className={`min-w-0 truncate ${i === 0 ? 'font-bold text-slate-800' : 'font-semibold text-slate-700'}`}>{i + 1}　{item.label}</span>
                    <span className="shrink-0 text-slate-600">{item.value}</span>
                </div>
                <div className="h-1.5 rounded-full bg-[#f1f3ef]">
                    <div className="yr-stretch h-1.5 rounded-full" style={{ width: `${Math.max(2, Math.min(100, widths[i] ?? 0))}%`, background: BAR_COLORS[i] ?? BAR_COLORS[2], animationDelay: `${.15 + i * .15}s` }} />
                </div>
            </li>)}
        </ol>
    </div>;
}

function HourChart({ distribution, peak }: { distribution: number[]; peak: number }) {
    const max = Math.max(...distribution, 1);
    return <div role="img" aria-label={`一天 24 小時裡你說話的分布，${hourText(peak)}最多`} className="flex flex-col gap-1.5">
        <div className="flex h-[72px] items-end gap-[3px]">
            {distribution.map((value, hour) => <div key={hour} className="yr-rise flex-1 rounded-t-[3px]"
                style={{ animationDelay: `${hour * .03}s`, height: Math.max(2, (value / max) * 72), background: hour === peak ? '#66735a' : 'var(--yr-bar, #c3ccb6)' }} />)}
        </div>
        <div aria-hidden="true" className="flex justify-between text-[11px] text-slate-500"><span>0 點</span><span>6 點</span><span>12 點</span><span>18 點</span><span>23 點</span></div>
    </div>;
}

/** 你和 TA 各說了多少字：兩根柱子照字數定高低。 */
function CharsChart({ page, withChar }: { page: YearReviewPageText; withChar: YearReviewWithChar }) {
    const values = [withChar.userChars, withChar.charChars];
    const max = Math.max(...values, 1);
    return <div className="flex items-end justify-center gap-9">
        {page.items.map((item, i) => <div key={i} className="flex w-28 flex-col items-center gap-0.5">
            <div className="relative w-full" style={{ height: 44 + 106 * values[i] / max }}>
                <div className="yr-rise absolute inset-0 rounded-t-[14px]" style={{ background: i ? '#8b6878' : '#dfae9b', animationDelay: `${.2 + i * .2}s` }} />
            </div>
            <span className="mt-2 max-w-full truncate text-xs text-slate-500">{item.label}</span>
            <span className="whitespace-nowrap text-xl font-bold text-slate-800">{item.value}</span>
        </div>)}
    </div>;
}

/** 12 個月各月則數 */
function MonthChart({ months, name }: { months: number[]; name: string }) {
    const max = Math.max(...months, 1);
    const peak = months.indexOf(max);
    return <div role="img" aria-label={`一年裡各月和 ${name} 聊的則數，${peak + 1} 月最多`} className="relative flex items-end gap-1.5">
        {months.map((value, i) => <div key={i} className="flex flex-1 flex-col items-center gap-1">
            <div className="yr-rise w-full rounded-t-md" style={{ height: Math.max(3, value / max * 150), background: i === peak ? '#66735a' : '#a9c6ba', animationDelay: `${i * .06}s` }} />
            <span aria-hidden="true" className="text-[11px] leading-4 text-slate-500">{i + 1}</span>
        </div>)}
    </div>;
}

/** 封著、正在拆、拆開了 */
export type LetterState = 'sealed' | 'opening' | 'open';

/** 「打開看看」：具體的記憶預設收著，看的人自己點開。 */
function SecretButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
    return <button type="button" aria-expanded={open} onClick={onToggle}
        className="-my-1 min-h-[44px] self-start rounded-full text-[13px] font-bold text-[#4d5744] underline decoration-[#b4bea6] underline-offset-4">{open ? '收起來' : '打開看看'}</button>;
}

/** 最長的一個故事：一條線，每段記憶一個結。 */
function StoryLine({ marks }: { marks: number[] }) {
    return <div aria-hidden="true" className="relative h-3.5">
        <div className="yr-line absolute inset-x-0 h-1.5 rounded-full bg-[#c59a80]" />
        {marks.map((at, i) => <span key={i} className="yr-bead absolute -top-1 h-3.5 w-3.5 rounded-full border-[3px] border-[#9c6f57]"
            style={{ animationDelay: `${.3 + at * 1.8 + i * .03}s`, left: `calc(${at * 100}% - ${at * 14}px)`, background: i && i < marks.length - 1 ? '#fffdf4' : '#9c6f57' }} />)}
    </div>;
}

/** 最開始的幾句，照聊天的樣子左右排開。 */
function FirstLines({ page, char, children }: { page: YearReviewPageText; char: string; children: React.ReactNode }) {
    return <div className={`flex flex-col gap-2.5 px-[18px] py-4 ${CARD}`}>
        <span className="text-xs text-slate-500">最開始的幾句</span>
        {page.items.map((item, i) => <p key={i} className={`yr-step m-0 max-w-[85%] break-words rounded-2xl px-3.5 py-2 text-[15px] leading-[1.6] ${item.label === char ? 'self-start bg-[#f1f3ef] text-slate-700' : 'self-end bg-[#66735a] text-white'}`}
            style={{ animationDelay: `${i * .2}s` }}>{item.value}</p>)}
        {children}
    </div>;
}

/** 常說的幾句，說得越多字越大。 */
function PhraseCard({ label, phrases, hidden }: { label: string; phrases: YearReviewPhrase[]; hidden: string }) {
    return <div className={`flex flex-col gap-2.5 p-[18px] ${CARD}`}>
        <span className="truncate text-xs text-slate-500">{label}</span>
        {hidden ? <span className="text-lg font-semibold text-slate-800">{hidden}</span>
            : phrases.map((phrase, i) => <div key={phrase.text} className="yr-step flex items-baseline justify-between gap-3" style={{ animationDelay: `${.15 + i * .2}s` }}>
                <span className="min-w-0 break-words font-bold leading-[1.3] text-slate-800" style={{ fontSize: [30, 23, 18][i] ?? 18 }}>{phrase.text}</span>
                <span className="shrink-0 text-[13px] tabular-nums text-slate-600">{phrase.count.toLocaleString('en-US')} 次</span>
            </div>)}
    </div>;
}

/** 報告裡只存表情的名字，圖現從表情庫裡找；已經刪掉的只剩名字。 */
function Sticker({ name }: { name: string }) {
    /** undefined 是還在找，null 是沒有 */
    const [url, setUrl] = useState<string | null>();
    useEffect(() => {
        let live = true;
        DB.getEmojis().then(list => { if (live) setUrl(list.find(emoji => emoji.name === name)?.url ?? null); },
            error => { console.warn('[YearReview] 表情庫沒能讀出來，只顯示名字', error); if (live) setUrl(null); });
        return () => { live = false; };
    }, [name]);
    // 存圖時會等這個記號消失再截
    if (url === undefined) return <span hidden data-yr-pending="" />;
    return url ? <TokenImg value={url} alt={name} onError={() => setUrl(null)} className="h-16 w-16 shrink-0 rounded-xl object-contain" /> : null;
}

/** 月日那種日期：年份一行、月日一行 */
function DateBig({ text }: { text?: string }) {
    const date = text?.match(DATE_PARTS);
    if (!date) return text ? <Block block={{ lead: null, big: text, lines: [] }} /> : null;
    return <div className="flex flex-col gap-1">
        <span className="text-lg font-semibold text-[#66735a]">{date[1]}</span>
        <span className="font-semibold leading-[1.05] tracking-[-0.02em] text-slate-800" style={{ fontSize: 'min(72px, 18cqw)' }}>{date[2]}</span>
    </div>;
}

export default function YearReviewPageView({ page, numbers, char, topCharAvatar, photo = {}, open = false, onToggleSecret, letter = 'open', onOpenLetter = () => {}, badge, onSwapBadge }: {
    /** 匯總海報上掛的徽章 */
    badge?: YearReviewAchievement;
    onSwapBadge?: () => void;
    /** 寄語那封信拆到哪一步了 */
    letter?: LetterState;
    onOpenLetter?: () => void;
    /** 具體的記憶露出來了沒有 */
    open?: boolean;
    /** 給了才顯示「打開看看」；第 4 批存圖時不給，截圖裡就沒有這顆按鈕 */
    onToggleSecret?: () => void;
    photo?: YearPhoto;
    page: YearReviewPageText;
    numbers: YearReviewNumbers;
    /** 點評角色；沒選時是 null */
    char: YearReviewCharInfo | null;
    /** 「陪你最久的」第一名的頭像 */
    topCharAvatar?: string;
}) {
    const [first, ...rest] = page.blocks;
    const [word, setWord] = useState<number | null>(null);
    const secretButton = page.secret && onToggleSecret ? <SecretButton open={open} onToggle={onToggleSecret} /> : null;
    switch (page.id) {
        case 'cover':
            return <>
                {photoMembers(photo).length > 0 && <YearPhotoScene photo={photo} page={page.id} open />}
                <div className="flex flex-col gap-1.5">
                    <span className={`${EYEBROW} text-[13px]`}>{page.title}</span>
                    <p className="m-0 font-semibold leading-none tracking-[-0.02em] text-slate-800" style={{ fontSize: 'min(104px, 26cqw)' }}>{first?.big}</p>
                    {first?.lines.map(line => <p key={line} className="m-0 mt-2.5 break-words text-xl font-medium leading-[1.6] text-slate-700">{line}</p>)}
                </div>
                <Speech page={page} char={char} />
            </>;

        case 'firstDay': {
            const [lead, ...notes] = first?.lines ?? [];
            return <>
                <Title size={22}>{page.title}</Title>
                {first?.big ? <DateBig text={first.big} /> : null}
                {lead && <p className="m-0 text-lg leading-[1.7] text-slate-700">{lead.split(/(\d[\d,]*)/).map((part, i) =>
                    i % 2 ? <strong key={i} className="text-[28px] font-bold text-slate-800">{part}</strong> : part)}</p>}
                {notes.map(note => <p key={note} className="m-0 text-xs leading-[1.7] text-slate-500">{note}</p>)}
            </>;
        }

        case 'topChar': {
            const top = numbers.topChars[0]?.messages || 1;
            const hasTop = numbers.topChars.length > 0;
            return <>
                <Title>{page.title}</Title>
                {hasTop && first?.big
                    ? <div className="flex items-center gap-4">
                        <YearReviewAvatar name={first.big} avatar={topCharAvatar} size={88} tone="deep" />
                        <div className="flex min-w-0 flex-col gap-1">
                            <span className="break-words font-bold leading-[1.1] text-slate-800" style={{ fontSize: 'min(44px, 11cqw)' }}>{first.big}</span>
                            {first.lines.map(line => <span key={line} className="text-[15px] text-slate-700">{line}</span>)}
                        </div>
                    </div>
                    : first && <Block block={first} />}
                {page.items.length > 1 && <BarList items={page.items} widths={numbers.topChars.map(c => (c.messages / top) * 100)} />}
                {rest.map((block, i) => <div key={i} className="rounded-[20px] bg-[#eef1ea] px-[18px] py-4 text-[15px] leading-[1.6] text-slate-700">
                    {block.lines.map(line => <span key={line} className="block">{line}</span>)}
                </div>)}
                <Speech page={page} char={char} />
            </>;
        }

        case 'total':
            return <>
                <Title>{page.title}</Title>
                {first && <Block block={first} />}
                {rest.map((block, i) => <div key={i} className="rounded-[20px] bg-[#eef1ea] px-[18px] py-4 text-[15px] leading-[1.6] text-slate-700">
                    {block.lines.map(line => <span key={line} className="block">{line}</span>)}
                </div>)}
                <Speech page={page} char={char} />
            </>;

        case 'withChar':
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} bigSize="min(64px, 16cqw)" />}
                </div>
                {numbers.withChar && <CharsChart page={page} withChar={numbers.withChar} />}
                {rest.map((block, i) => <div key={i} className="flex flex-col gap-1.5 rounded-[20px] bg-[#eef1ea] px-[18px] py-4 text-[15px] leading-[1.6] text-slate-700">
                    {block.lines.map(line => <span key={line}>{line}</span>)}
                </div>)}
            </>;

        case 'firstTalk':
            return <>
                <Title>{page.title}</Title>
                <DateBig text={first?.big ?? undefined} />
                {rest.map((block, i) => <Block key={i} block={block} />)}
                {(page.items.length > 0 || secretButton) && <FirstLines page={page} char={numbers.withChar?.name ?? ''}>{secretButton}</FirstLines>}
            </>;

        case 'bestMonth':
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    <p className="m-0 font-semibold leading-[1.1] tracking-[-0.02em] text-slate-800" style={{ fontSize: 'min(64px, 16cqw)' }}>{first?.big}</p>
                </div>
                {numbers.withChar && <MonthChart months={numbers.withChar.months} name={numbers.withChar.name} />}
                {first?.lines.map(line => <p key={line} className="m-0 text-base leading-[1.7] text-slate-700">{line}</p>)}
            </>;

        case 'hours':
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} plainBig bigSize="min(64px, 15cqw)" />}
                </div>
                {numbers.hours.peakHour !== null && <HourChart distribution={numbers.hours.distribution} peak={numbers.hours.peakHour} />}
                <ItemList items={page.items} />
                <Speech page={page} char={char} />
            </>;

        case 'lights':
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} bigSize="min(72px, 18cqw)" />}
                </div>
                <div className="yr-night px-2 py-2"><div className="mx-auto max-w-[460px]"><YearLights year={numbers.year} lights={numbers.lights ?? ''} /></div></div>
            </>;

        case 'phrases': {
            const chat = numbers.chat;
            const phrases = chat?.phrases;
            // 收著時兩張卡都只寫「只有你們知道」
            const hidden = open ? '' : page.items[0]?.value ?? '';
            return <>
                <Title>{page.title}</Title>
                {phrases && phrases.mine.length > 0 && <PhraseCard label="你常說" phrases={phrases.mine} hidden={hidden} />}
                {phrases && phrases.theirs.length > 0 && <PhraseCard label={`${chat!.name} 常說`} phrases={phrases.theirs} hidden={hidden} />}
                {page.blocks.map((block, i) => <Block key={i} block={block} />)}
                {secretButton}
            </>;
        }

        case 'habits':
            return <>
                <Title>{page.title}</Title>
                <dl className={`m-0 flex flex-col px-[18px] py-1 ${CARD}`}>
                    {(numbers.chat?.habits ?? []).map((habit, i) => page.items[i] && <div key={habit.key} className="yr-step flex items-center gap-3 border-b border-slate-100 py-3.5 last:border-b-0" style={{ animationDelay: `${.15 + i * .2}s` }}>
                        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                            <dt className="text-xs text-slate-500">{page.items[i].label}</dt>
                            <dd className="m-0 break-words text-[15px] font-semibold leading-[1.65] text-slate-800">{page.items[i].value}</dd>
                        </div>
                        {habit.key === 'sticker' && open && <Sticker name={habit.name} />}
                    </div>)}
                    {secretButton && <div className="py-1">{secretButton}</div>}
                </dl>
                <Speech page={page} char={char} />
            </>;

        case 'apart': {
            const [back] = rest;
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} />}
                </div>
                {back && <div className={`flex flex-col gap-1.5 px-[18px] py-4 ${CARD}`}>
                    <span className="text-xs text-slate-500">{back.lead}</span>
                    <p className="m-0 break-words text-[17px] font-semibold leading-[1.7] text-slate-800">{back.big}</p>
                    {secretButton}
                </div>}
            </>;
        }

        case 'meetings':
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} bigSize="min(80px, 20cqw)" />}
                </div>
                {page.items.length > 0 && <div className={`flex flex-col px-[18px] py-1 ${CARD}`}>
                    <dl className="m-0 flex flex-col">
                        {page.items.map((item, i) => <div key={item.label} className="yr-step flex flex-col gap-0.5 border-b border-slate-100 py-3.5 last:border-b-0" style={{ animationDelay: `${.3 + i * .25}s` }}>
                            <dt className="text-xs text-slate-500">{item.label}</dt>
                            <dd className="m-0 break-words text-base font-bold text-slate-800">{item.value}</dd>
                        </div>)}
                    </dl>
                    {secretButton && <div className="py-1">{secretButton}</div>}
                </div>}
                <Speech page={page} char={char} />
            </>;

        case 'once':
            return <>
                <Title>{page.title}</Title>
                <dl className="m-0 flex flex-col gap-3">
                    {page.items.map((item, i) => <div key={i} className={`yr-step flex flex-col gap-1 px-[18px] py-4 ${CARD}`} style={{ animationDelay: `${.15 + i * .3}s` }}>
                        <dt className="text-[13px] font-bold text-[#66735a]">{item.label}</dt>
                        <dd className="m-0 break-words text-lg font-semibold leading-[1.6] text-slate-800">{item.value}</dd>
                    </div>)}
                </dl>
                {secretButton}
            </>;

        case 'life':
            return <>
                <Title>{page.title}</Title>
                {page.items.length > 0 && <dl className="m-0 grid grid-cols-2 gap-2.5">
                    {page.items.map(item => {
                        const parts = item.value.match(NUMBER_PARTS);
                        const label = parts?.[1].trim() ? `${item.label} · ${parts[1].trim()}` : item.label;
                        return <div key={item.label} className="flex min-w-0 flex-col gap-0.5 rounded-[20px] border border-slate-200 bg-[#fffefe] p-4">
                            <dt className="truncate text-xs text-slate-500">{label}</dt>
                            <dd className="m-0 text-[30px] font-semibold text-slate-800 tabular-nums">
                                {parts ? <>{parts[2]} <span className="text-sm font-medium text-slate-700">{parts[3]}</span></> : item.value}
                            </dd>
                        </div>;
                    })}
                </dl>}
                {page.blocks.map((block, i) => <Block key={i} block={block} />)}
                <Speech page={page} char={char} />
            </>;

        case 'achievements': {
            // 頂端站著人時三行放不下，改成一行四枚小一點的
            const small = photoMembers(photo).length > 0 && page.items.length > 6;
            return <>
                <Title>{page.title}</Title>
                <ul className={`m-0 flex list-none flex-wrap justify-center gap-y-5 p-0 ${small ? '-mx-3' : ''}`}>
                    {numbers.achievements?.map((achievement, i) => {
                        const item = page.items[i];
                        if (!item) return null;
                        return <li key={achievement.key} className={`yr-bead flex flex-col items-center gap-0.5 text-center ${small ? 'w-1/4' : 'w-1/3'}`} style={{ animationDelay: `${.2 + i * .18}s` }}>
                            <YearMedal achievement={achievement} width={small ? 74 : 84} />
                            <span className="text-xs text-slate-600">{item.label}</span>
                            <span className="whitespace-nowrap text-[15px] font-bold tabular-nums tracking-tight text-slate-800">{item.value.split('，')[0]}</span>
                            <span className="flex items-center gap-1.5 whitespace-nowrap text-[11px] font-semibold text-slate-600">第 {achievement.level} 級<LevelDots level={achievement.level} /></span>
                        </li>;
                    })}
                </ul>
            </>;
        }

        case 'memory':
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} />}
                </div>
                {page.items.length > 0 && <div className={`flex flex-col gap-3 p-[18px] ${CARD}`}>
                    {page.itemsTitle && <div className="flex items-center gap-2.5">
                        {char && <YearReviewAvatar name={char.name} avatar={char.avatar} size={28} />}
                        <span className="min-w-0 truncate text-[13px] text-slate-600">{page.itemsTitle}</span>
                    </div>}
                    <ol className="m-0 flex list-none flex-col gap-3 p-0">
                        {page.items.map((item, i) => <li key={item.label + item.value} className="yr-step flex gap-3" style={{ animationDelay: `${.3 + i * .25}s` }}>
                            <span className="w-11 shrink-0 pt-0.5 text-[13px] font-bold text-[#66735a]">{item.label}</span>
                            <span className="min-w-0 break-words text-[15px] leading-[1.65] text-slate-700">{item.value}</span>
                        </li>)}
                    </ol>
                </div>}
            </>;

        case 'links': {
            const palace = numbers.palace;
            const focus = page.items.length ? word : null;
            const told = first && palace && focus !== null && palace.words[focus]
                ? { ...first, lines: [`「${palace.words[focus]}」出現在 ${(palace.wordCounts[focus] ?? 0).toLocaleString('en-US')} 件事裡。`] }
                : first;
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {told && <Block block={told} bigSize="min(72px, 18cqw)" />}
                </div>
                {palace && palace.words.length > 0 && <YearNeuralNet words={palace.words} links={palace.wordLinks} memories={palace.memories}
                    covered={!page.items.length} focus={focus} onFocus={setWord} />}
                {/* 收著詞的時候點不了，存圖裡也不需要這句 */}
                {page.items.length > 0 && <p data-html2canvas-ignore="true" className="m-0 -mt-3 text-center text-xs text-slate-500">點一個詞看看</p>}
                {secretButton && <div className="-mt-2 flex justify-center">{secretButton}</div>}
                {rest.map((block, i) => <Block key={i} block={block} />)}
            </>;
        }

        case 'recalled': {
            const [top] = rest;
            return <>
                <Title>{page.title}</Title>
                {first && <Block block={first} bigSize="min(72px, 18cqw)" />}
                {top && <div className={`flex flex-col gap-1.5 px-[18px] py-4 ${CARD}`}>
                    <span className="text-xs text-slate-500">{top.lead}</span>
                    <p className="m-0 break-words text-[17px] font-semibold leading-[1.7] text-slate-800">{top.big}</p>
                    {top.lines.map(line => <span key={line} className="text-xs text-slate-500">{line}</span>)}
                    {secretButton}
                </div>}
            </>;
        }

        case 'story': {
            const marks = numbers.palace?.story?.marks;
            return <>
                <div className="flex flex-col gap-2">
                    <Title>{page.title}</Title>
                    <p className="m-0 break-words font-semibold leading-[1.25] text-slate-800" style={{ fontSize: Array.from(first?.big ?? '').length > 12 ? 'min(32px, 8cqw)' : 'min(44px, 11cqw)' }}>{first?.big}</p>
                    {first?.lines.map(line => <p key={line} className="m-0 text-base leading-[1.7] text-slate-700">{line}</p>)}
                    {secretButton}
                </div>
                {marks && marks.length > 0 && <StoryLine marks={marks} />}
                {rest.map((block, i) => <Block key={i} block={block} />)}
            </>;
        }

        case 'wishes':
        case 'bond':
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} bigSize="min(80px, 20cqw)" />}
                </div>
                {page.id === 'bond' && rest.map((block, i) => <div key={i} className="flex flex-col gap-1.5 rounded-[20px] bg-[#eef1ea] px-[18px] py-4 text-[15px] leading-[1.6] text-slate-700">
                    {block.lines.map(line => <span key={line}>{line}</span>)}
                </div>)}
                {page.items.length > 0 && <div className={`flex flex-col px-[18px] py-1 ${CARD}`}>
                    {page.itemsTitle && <span className="pt-3.5 text-xs text-slate-500">{page.itemsTitle}</span>}
                    <dl className="m-0 flex flex-col">
                        {page.items.map((item, i) => <div key={i} className="yr-step flex gap-3 border-b border-slate-100 py-3 last:border-b-0" style={{ animationDelay: `${.4 + i * .3}s` }}>
                            <dt className={`${page.id === 'bond' ? 'w-[74px]' : 'w-11'} shrink-0 pt-0.5 text-[13px] font-bold text-[#66735a]`}>{item.label}</dt>
                            <dd className="m-0 min-w-0 break-words text-[15px] leading-[1.65] text-slate-700">{item.value}</dd>
                        </div>)}
                    </dl>
                    {secretButton}
                </div>}
                {page.id === 'wishes' && rest.map((block, i) => <Block key={i} block={block} />)}
                <Speech page={page} char={char} />
            </>;

        case 'affinity': {
            const [moment] = rest;
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} plainBig bigSize="min(56px, 14cqw)" />}
                </div>
                {page.items.map(item => <div key={item.label} className="flex items-center justify-between gap-3 rounded-[20px] bg-[#eef1ea] px-[18px] py-3.5">
                    <span className="text-[13px] text-slate-600">{item.label}</span>
                    <span className="text-[17px] font-bold text-[#4d5744]">{item.value}</span>
                </div>)}
                {moment && <div className={`flex flex-col gap-1.5 px-[18px] py-4 ${CARD}`}>
                    <span className="text-xs text-slate-500">{moment.lead}</span>
                    <p className="m-0 break-words text-[17px] font-semibold leading-[1.7] text-slate-800">{moment.big}</p>
                    {moment.lines.map(line => <span key={line} className="text-xs text-slate-500">{line}</span>)}
                    {secretButton}
                </div>}
                <Speech page={page} char={char} />
            </>;
        }

        case 'taYear': {
            const top = numbers.taYear?.top[0]?.messages || 1;
            return <>
                <div className="flex flex-col gap-1">
                    <Title>{page.title}</Title>
                    {first && <Block block={first} />}
                </div>
                {page.items.length > 0 && <BarList items={page.items} widths={(numbers.taYear?.top ?? []).map(p => (p.messages / top) * 100)} />}
                <Speech page={page} char={char} />
            </>;
        }

        case 'keywords':
            return <>
                <div className="flex items-center gap-2.5">
                    {char && <YearReviewAvatar name={char.name} avatar={char.avatar} size={36} />}
                    <Title size={18}>{page.title}</Title>
                </div>
                <div className="flex flex-col gap-[22px]">
                    {page.items.map((item, i) => <div key={item.label} className="yr-step flex flex-col gap-1" style={{ animationDelay: `${.2 + i * .45}s` }}>
                        <span className={`break-words font-bold leading-[1.2] ${i === 1 ? 'text-[#4d5744]' : 'text-slate-800'}`} style={{ fontSize: 'min(48px, 12cqw)' }}>{item.label}</span>
                        {item.value && <span className="text-[15px] leading-[1.7] text-slate-700">{item.value}</span>}
                    </div>)}
                </div>
                {page.blocks.map((block, i) => <div key={i} className={`flex flex-col gap-1.5 p-[18px] ${CARD}`}>
                    <span className="text-xs text-slate-500">{block.lead}</span>
                    <span className="break-words text-[26px] font-bold text-slate-800">{block.big}</span>
                </div>)}
            </>;

        case 'letter': {
            const [speech] = page.speech;
            return <>
                <Title>{page.title}</Title>
                {speech && <div className="relative" style={{ minHeight: letter === 'open' ? undefined : 'calc(100cqw * 214 / 342)' }}>
                    {/* 信沒拆也先佔好位置，拆開時標題不會跳 */}
                    {letter !== 'open' && <div className="absolute inset-x-0 top-0"><Envelope opening={letter === 'opening'} onOpen={onOpenLetter} /></div>}
                    <div className={`${letter === 'open' ? 'yr-letter' : 'invisible'} flex flex-col gap-4 rounded-[28px] px-[22px] py-6 ${CARD}`}>
                        {speech.text.split(/\n+/).map((paragraph, i) => <p key={i} className={`${letter === 'open' ? 'yr-step' : ''} m-0 break-words text-base leading-[1.9] text-slate-700`} style={{ animationDelay: `${.35 + i * .35}s` }}>{paragraph}</p>)}
                        <div className="mt-1 flex items-center justify-end gap-2.5">
                            <span className="min-w-0 truncate text-[15px] font-bold text-slate-800">{speech.speaker}</span>
                            <YearReviewAvatar name={speech.speaker} avatar={char?.avatar} size={36} />
                        </div>
                    </div>
                </div>}
            </>;
        }

        case 'summary':
            return <YearReviewPoster page={page} photo={photo} badge={badge} onSwapBadge={onSwapBadge} />;

        default:
            // meet、memos：標題、各段、列表、點評
            return <>
                <Title>{page.title}</Title>
                <div className="flex flex-col gap-5">
                    {page.blocks.map((block, i) => <Block key={i} block={block} bigSize="min(72px, 18cqw)" />)}
                </div>
                <ItemList items={page.items} title={page.itemsTitle} />
                {secretButton}
                <Speech page={page} char={char} />
            </>;
    }
}
