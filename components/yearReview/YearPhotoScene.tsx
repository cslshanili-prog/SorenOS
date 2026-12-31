/**
 * 年度合影：雪地上站著你和 TA 的 Q 版手辦（utils/yearReview/photo.ts）。照上游的畫面改寫：
 * Soren 的手辦是靜態圖，沒有桌寵的動作，點一下只輕彈一下；每章腳邊放一兩樣跟著天色走的小東西。
 */
import React, { useEffect, useRef, useState } from 'react';
import { photoMembers, type PhotoFigure, type YearPhoto } from '../../utils/yearReview/photo';
import type { YearReviewPageId } from '../../utils/yearReview/copy';
import TokenImg from '../os/TokenImg';
import { chapters, Cottage, PALETTES, Pine } from './YearSnowBackdrop';
import './yearReview.css';

export function FigureImage({ figure, lazy }: { figure: PhotoFigure; lazy?: boolean }) {
    const [failed, setFailed] = useState<string>();
    const { src } = figure.look;
    if (!src || failed === src) return <span className="text-xs text-slate-500">缺圖</span>;
    return <TokenImg value={src} alt={figure.name} loading={lazy ? 'lazy' : 'eager'} draggable={false}
        className="h-auto max-h-full w-auto max-w-full" onError={() => setFailed(src)} />;
}

type PokePhase = 'a' | 'b';

function Heart() {
    return <g transform="translate(180 21) scale(.85)">
        <g className="yr-heart">
            <path d="M0 10C-2 8-11 2-11-3A5.7 5.7 0 0 1 0-5a5.7 5.7 0 0 1 11 2C11 2 2 8 0 10Z" fill="#dc797a" stroke="#fff9eb" strokeWidth="1.6" />
            <path d="M-7-3q0-2 2-2" stroke="#fff9eb" strokeWidth="1.6" strokeLinecap="round" fill="none" />
        </g>
    </g>;
}

// 一整張內聯 SVG，第 4 批存圖時遠景也畫得出來。人另外疊在上面（手辦是 blobref，要 TokenImg 解析）。
function Winter({ pair }: { pair: boolean }) {
    return <svg aria-hidden="true" className="absolute inset-0 h-full w-full" viewBox="0 0 360 180" xmlns="http://www.w3.org/2000/svg">
        <path fill="#dae5df" d="M0 0H360V180H0Z" />
        <circle cx="294" cy="42" r="26" fill="#fff0c9" />
        <path fill="#b5c9bf" d="M0 73Q67 44 122 78T240 77T360 71V180H0Z" />
        <path fill="#90ad9f" d="M0 82Q77 108 149 83T274 88T360 80V180H0Z" />
        <path fill="#f7f8f4" d="M0 104Q67 87 175 111T360 100V180H0Z" />
        <Pine x={24} y={109} size={1.13} /><Pine x={58} y={104} size={0.65} />
        <Pine x={340} y={113} size={0.95} /><Pine x={320} y={116} size={0.56} />
        <Cottage />
        <path d="M0 121Q90 150 192 119T360 126V180H0Z" fill="#e5ede9" />
        <path d="M0 144Q88 114 177 134T360 130V180H0Z" fill="#fffef9" />
        <g fill="#c1d5cd">
            {[0, 1, 2, 3, 4, 5].map(i => <ellipse key={i} cx={12 + i * 13} cy={173 - i * 3 + (i % 2) * 5} rx="4" ry="1.8" />)}
        </g>
        <g fill="#fff">{Array.from({ length: 44 }, (_, i) =>
            <circle key={i} cx={(i * 47 + 9) % 360} cy={(i * i * 13 + 7 * i + 9) % 128} r={i % 3 * 0.55 + 0.8} />)}</g>
        <path d="M82 23l2 8 6 2-6 2-2 8-2-8-6-2 6-2ZM237 12l2 6 5 2-5 2-2 6-2-6-5-2 5-2Z" fill="#fffdf2" />
        {pair && <Heart />}
    </svg>;
}

/** 每章腳邊的小東西，跟著那一章在說什麼 */
type Prop = 'letter' | 'chat' | 'music' | 'stars' | 'wish' | 'think' | 'wait' | 'hello' | 'sleep' | 'cheer' | null;
const PROPS: Partial<Record<YearReviewPageId, Prop>> = {
    firstDay: 'hello', total: 'chat', topChar: 'cheer', withChar: 'chat', firstTalk: 'hello', bestMonth: 'cheer',
    hours: 'sleep', lights: 'stars', phrases: 'chat', habits: 'music', apart: 'wait', meet: 'hello', meetings: 'hello',
    memory: 'stars', links: 'stars', recalled: 'think', story: 'think', wishes: 'wish', memos: 'letter',
    affinity: 'wish', bond: 'letter', taYear: 'chat', once: 'wish', life: 'music', achievements: 'cheer',
    keywords: 'wish', letter: 'letter',
};

// 報告裡人直接站在整頁的雪景上：腳下一小堆雪，加上這一章的小東西。viewBox 跟 .yr-scene 的長寬比一樣。
function Mound({ page, pair, compact }: { page: YearReviewPageId; pair: boolean; compact?: boolean }) {
    const ink = PALETTES[chapters[page]].line;
    const prop = PROPS[page] ?? null;
    return <svg className="absolute inset-0 h-full w-full" viewBox={compact ? '0 0 360 108' : '0 0 360 180'} aria-hidden="true" xmlns="http://www.w3.org/2000/svg">
        {!compact ? <>
            <path d="M66 166C96 150 136 143 180 143S264 150 294 166Q180 182 66 166Z" fill="#fffef8" />
            {pair && <Heart />}
        </> : <>
            <path d="M84 103C108 92 140 87 180 87S252 92 276 103Q180 114 84 103Z" fill="#fffef8" />
            {prop === 'letter' ? <g transform="translate(100 35) rotate(-12)" stroke="#b67d70" strokeWidth="1.4">
                <rect width="23" height="15" rx="2" fill="#fffbef" /><path d="M1 1l10.5 8L22 1" fill="none" />
            </g> : prop === 'chat' ? <g transform="translate(96 24)" fill="#fffefa">
                <rect width="30" height="18" rx="9" /><path d="M19 16l7 5-2-7Z" />
                {[8, 15, 22].map(cx => <circle key={cx} cx={cx} cy="9" r="1.7" fill={ink} />)}
            </g> : prop === 'music' ? <>
                <path d="M105 39V22l15-4v16M105 26l15-4" fill="none" stroke={ink} strokeWidth="3" strokeLinecap="round" />
                <g fill={ink}><ellipse cx="101" cy="39" rx="5" ry="3.6" /><ellipse cx="116" cy="34" rx="5" ry="3.6" /></g>
            </> : prop === 'cheer' ? <g fill="#e6b34e">
                <path transform="translate(106 28)" d="M0-9L2.2-2.2L9 0L2.2 2.2L0 9L-2.2 2.2L-9 0L-2.2-2.2Z" />
                <path transform="translate(254 24) scale(.75)" d="M0-9L2.2-2.2L9 0L2.2 2.2L0 9L-2.2 2.2L-9 0L-2.2-2.2Z" />
                <circle cx="122" cy="18" r="2.2" fill={ink} opacity=".6" />
                <circle cx="240" cy="36" r="2" fill="#dc797a" opacity=".75" />
            </g> : prop === 'sleep' ? <g fill={ink} fontFamily="system-ui, sans-serif" fontWeight="700">
                <text x="102" y="36" fontSize="14" opacity=".85">Z</text>
                <text x="115" y="25" fontSize="10" opacity=".6">z</text>
            </g> : prop === 'stars' ? <g fill="#f0c96a">
                <path transform="translate(108 24) scale(.85)" d="M0-8L2-2L8 0L2 2L0 8L-2 2L-8 0L-2-2Z" />
                <path transform="translate(252 22) scale(.65)" d="M0-8L2-2L8 0L2 2L0 8L-2 2L-8 0L-2-2Z" />
                <circle cx="242" cy="34" r="1.8" fill="#fffdf4" />
            </g> : prop === 'wish' ? <g>
                <path transform="translate(180 15)" d="M0-9L2.2-2.2L9 0L2.2 2.2L0 9L-2.2 2.2L-9 0L-2.2-2.2Z" fill="#e6b34e" />
                <circle cx="164" cy="20" r="1.6" fill="#fffdf4" />
                <circle cx="196" cy="20" r="1.6" fill="#fffdf4" />
            </g> : prop === 'think' ? <g fill="#fffefa" stroke={ink} strokeWidth="1.4">
                <circle cx="116" cy="40" r="2.3" stroke="none" fill={ink} opacity=".5" />
                <circle cx="112" cy="33" r="3.4" stroke="none" fill={ink} opacity=".65" />
                <path d="M97 24a6 6 0 0 1 4-10.5 7 7 0 0 1 13-1 5.5 5.5 0 0 1 4 9.5H97Z" />
            </g> : prop === 'wait' ? <g fill="#fffefa">
                <rect x="234" y="24" width="28" height="16" rx="8" />
                <circle cx="243" cy="32" r="1.6" fill={ink} opacity=".7" />
                <circle cx="248" cy="32" r="1.6" fill={ink} opacity=".7" />
                <circle cx="253" cy="32" r="1.6" fill={ink} opacity=".7" />
            </g> : prop === 'hello' ? <g stroke={ink} strokeWidth="1.8" strokeLinecap="round" opacity=".75">
                <path d="M102 25l-6-4M106 20l-2-6M258 25l6-4M254 20l2-6" />
            </g> : null}
        </>}
    </svg>;
}

export default function YearPhotoScene({ photo, page = 'cover', compact, open = compact, poster }: {
    photo: YearPhoto;
    page?: YearReviewPageId;
    /** 封面以外各頁的小尺寸 */
    compact?: boolean;
    /** 不畫框，人直接站在整頁雪景上 */
    open?: boolean;
    /** 海報上那一排：背景海報自己畫 */
    poster?: boolean;
}) {
    const members = photoMembers(photo);
    const pair = members.length === 2;
    const [poke, setPoke] = useState<{ left?: PokePhase; right?: PokePhase }>({});
    const down = useRef<{ x: number; y: number } | null>(null);
    useEffect(() => { setPoke({}); }, [page]);
    const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        down.current = { x: event.clientX, y: event.clientY };
    };
    const onClick = (event: React.MouseEvent<HTMLDivElement>) => {
        const start = down.current;
        down.current = null;
        // 橫向滑著翻頁、上下捲的時候不彈
        if (start && Math.hypot(event.clientX - start.x, event.clientY - start.y) > 10) return;
        const flip = (phase?: PokePhase): PokePhase => (phase === 'a' ? 'b' : 'a');
        setPoke(prev => ({ left: flip(prev.left), right: pair ? flip(prev.right) : prev.right }));
    };
    return <div className="yr-scene" data-compact={compact || undefined} data-open={open || undefined} data-pair={pair || undefined}
        data-no-turn={members.length ? '' : undefined}
        data-poke-left={poke.left} data-poke-right={poke.right}
        onPointerDown={members.length ? onPointerDown : undefined}
        onClick={members.length ? onClick : undefined}
        role="img" aria-label={members.length ? '年度合影，' + members.map(m => m.figure.name).join('、') : '冬日雪景'}>
        {!poster && (open ? <Mound page={page} pair={pair} compact={compact} /> : <Winter pair={pair} />)}
        {!open && <div className="yr-snow" aria-hidden="true" />}
        <div className="yr-cast">{members.map(({ slot, figure }) =>
            <div key={slot + figure.id + figure.look.label} className="yr-figure">
                <FigureImage figure={figure} />
            </div>)}</div>
    </div>;
}
