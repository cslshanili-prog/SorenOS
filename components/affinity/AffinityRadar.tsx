/**
 * 好感度的六邊形能力圖（plans/affinity.md 6.1 第 3 點）。
 * 範圍 −100～100：中心是 −100、虛線那圈是 0（中性）、最外圈是 100，負的會縮進虛線裡。
 * 未判定的點畫空心、小牌寫「未判定」。
 */
import React from 'react';
import type { AffinityDims } from '../../types';
import { DIM_KEYS, DIM_LABEL } from '../../utils/affinity/engine';

const SIZE = 300;
const C = SIZE / 2;
const R = 92;

const angleOf = (i: number) => (-90 + i * 60) * Math.PI / 180;
const radiusOf = (v: number) => R * (Math.max(-100, Math.min(100, v)) + 100) / 200;
const point = (i: number, r: number) => [C + r * Math.cos(angleOf(i)), C + r * Math.sin(angleOf(i))] as const;
const ring = (r: number) => DIM_KEYS.map((_, i) => point(i, r).join(',')).join(' ');

const fmt = (v: number) => (v > 0 ? `+${Math.round(v)}` : `${Math.round(v)}`);

export const AffinityRadar: React.FC<{ dims: AffinityDims; accent?: string; className?: string }> = ({ dims, accent = '#e11d74', className }) => {
    const pts = DIM_KEYS.map((k, i) => point(i, radiusOf(dims[k].judged ? dims[k].value : 0)));
    const summary = DIM_KEYS.map(k => `${DIM_LABEL[k]} ${dims[k].judged ? fmt(dims[k].value) : '未判定'}`).join('、');
    return (
        <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className={className} role="img" aria-label={`六個面向：${summary}。中心是 −100，虛線是 0，最外圈是 100。`}>
            {/* 底：−50、50、100 三圈實線，0 是虛線 */}
            {[R / 4, (3 * R) / 4, R].map(r => <polygon key={r} points={ring(r)} fill="none" stroke="#e2e8f0" strokeWidth={1} />)}
            <polygon points={ring(R / 2)} fill="none" stroke="#94a3b8" strokeWidth={1.2} strokeDasharray="4 4" />
            {DIM_KEYS.map((_, i) => {
                const [x, y] = point(i, R);
                return <line key={i} x1={C} y1={C} x2={x} y2={y} stroke="#e2e8f0" strokeWidth={1} />;
            })}
            {/* 這條線的形狀 */}
            <polygon points={pts.map(p => p.join(',')).join(' ')} fill={accent} fillOpacity={0.18} stroke={accent} strokeWidth={2} strokeLinejoin="round" />
            {DIM_KEYS.map((k, i) => {
                const [x, y] = pts[i];
                const judged = dims[k].judged;
                const neg = judged && dims[k].value < 0;
                return <circle key={k} cx={x} cy={y} r={judged ? 4 : 4.5} fill={judged ? (neg ? '#64748b' : accent) : '#fff'} stroke={judged ? '#fff' : '#94a3b8'} strokeWidth={judged ? 1.5 : 1.6} />;
            })}
            {/* 角上的名字與分數小牌 */}
            {DIM_KEYS.map((k, i) => {
                const [x, y] = point(i, R + 30);
                const judged = dims[k].judged;
                const v = dims[k].value;
                const anchor = Math.abs(x - C) < 4 ? 'middle' : x > C ? 'start' : 'end';
                const dx = anchor === 'start' ? -10 : anchor === 'end' ? 10 : 0;
                return (
                    <g key={k}>
                        <text x={x + dx} y={y - 3} textAnchor={anchor} fontSize={12} fontWeight={700} fill="#475569">{DIM_LABEL[k]}</text>
                        <text x={x + dx} y={y + 12} textAnchor={anchor} fontSize={11} fontWeight={700}
                            fill={!judged ? '#94a3b8' : v < 0 ? '#64748b' : accent}>{judged ? fmt(v) : '未判定'}</text>
                    </g>
                );
            })}
        </svg>
    );
};

export default AffinityRadar;
