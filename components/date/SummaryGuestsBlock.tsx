import React, { useMemo, useState } from 'react';
import type { CharacterProfile, DateStory, DateStorySummary, Message } from '../../types';
import { useOS } from '../../context/OSContext';
import { trackEvent } from '../../utils/analytics';
import {
    dropQueuedDateSummary, guestOutcomeText, markGuestSummaryInPalace, resolveDatePalaceConfig, sendSummaryToGuestsOrQueue,
    type PalaceSnapshot,
} from '../../utils/dateSummaryPalace';
import { guestsToSend, planSummaryGuests, summaryGuestRows, summaryRangeOf, type GuestRow } from '../../utils/meetingSummaryPalace';
import { isFictionMeeting, isMultiMeeting } from '../../utils/meetingCast';
import PalaceDupPage from './PalaceDupPage';

/**
 * 好幾個人的見面：一段總結（summary 沒給＝整場總覽）底下列其他在場的人送了沒（plans/meeting-merge.md 6.6）。
 * 全程在場、開了宮殿的才送；沒開宮殿、只在場一部分的照實寫原因。撞上很像的那位點了開比對頁。
 * 不是好幾個角色的見面、演的那場不畫。
 */
const STATE_TEXT: Record<GuestRow['state'], string> = {
    in: '✓ 已在記憶宮殿',
    dup: '宮殿裡有很像的、沒存 ›',
    missing: '宮殿裡找不到這段',
    queued: '排隊中',
    none: '還沒送',
    off: '沒開記憶宮殿',
    partial: '只在場一部分，不送整段',
};

const SummaryGuestsBlock: React.FC<{
    host: CharacterProfile;
    story: DateStory;
    summary?: DateStorySummary;
    /** 主角那條線的見面訊息 */
    messages: Message[];
    userName?: string;
    /** 每位的宮殿快照（父層一次讀好；沒有的照打的勾顯示） */
    palaceOf: (charId: string) => PalaceSnapshot | null;
    /** 父層在忙（主角那段送出中）時不給按 */
    disabled?: boolean;
    onChanged?: () => void;
}> = ({ host, story, summary, messages, userName, palaceOf, disabled, onChanged }) => {
    const { characters, memoryPalaceConfig, apiConfig, addToast } = useOS();
    const target = summary || story.finalSummary;
    const plan = useMemo(() => planSummaryGuests({
        story, messages, characters,
        configFor: c => resolveDatePalaceConfig(c, memoryPalaceConfig, apiConfig),
        ...(summary ? { range: summaryRangeOf(summary) } : {}),
    }), [story, messages, characters, memoryPalaceConfig, apiConfig, summary]);
    const [busy, setBusy] = useState(false);
    const [dupFor, setDupFor] = useState<string | null>(null);
    if (!target || !isMultiMeeting(story) || isFictionMeeting(story)) return null;
    const rows = summaryGuestRows({ story, target, plan, palaceOf });
    if (!rows.length) return null;
    const scope = summary ? '分段' : '整场';
    const lastAt = () => {
        const to = summary?.toMessageId;
        const pick = to ? messages.find(m => m.id === to) : [...messages].filter(m => m.metadata?.dateStoryId === story.id).sort((a, b) => a.id - b.id).pop();
        return pick?.timestamp ?? summary?.createdAt ?? story.completedAt ?? Date.now();
    };
    const send = async (ids: string[], force = false) => {
        const guests = plan.send.filter(g => ids.includes(g.char.id));
        if (!guests.length || busy) return;
        setBusy(true);
        try {
            // 自己按的送：排著的那幾筆拿掉（不然背景之後又送一次）
            for (const g of guests) await dropQueuedDateSummary(story.id, summary?.id, g.char.id);
            const out = await sendSummaryToGuestsOrQueue({
                host, story, ...(summary ? { summary } : {}), guests, happenedAt: lastAt(), messages,
                ...(userName ? { userName } : {}), ...(force ? { force: true } : {}),
            });
            const text = guestOutcomeText(out, id => characters.find(c => c.id === id)?.name || '');
            if (text) addToast(text, Object.values(out).some(r => r === 'error' || r === 'busy') ? 'error' : 'info');
            if (force && out[ids[0]] === 'stored') setDupFor(null);
            for (const r of Object.values(out)) {
                trackEvent('总结送进记忆宫殿', { 范围: scope, 方式: force ? '还是存' : '其他人', 结果: r === 'stored' ? '存了' : r === 'duplicate' ? '很像没存' : r === 'busy' || r === 'queued' ? '忙' : '失败' });
            }
        } finally {
            setBusy(false);
            onChanged?.();
        }
    };
    const accept = async (id: string) => {
        await dropQueuedDateSummary(story.id, summary?.id, id);
        await markGuestSummaryInPalace(story.id, summary?.id, id, target.palaceGuests?.[id]?.dup);
        setDupFor(null);
        trackEvent('总结送进记忆宫殿', { 范围: scope, 方式: '算已在', 结果: '算已在' });
        onChanged?.();
    };
    const pending = guestsToSend(rows);
    const queued = rows.filter(r => r.state === 'queued').map(r => r.char.id);
    const dupRow = dupFor ? rows.find(r => r.char.id === dupFor && r.state === 'dup') : undefined;
    const dup = dupRow ? target.palaceGuests?.[dupRow.char.id]?.dup : undefined;
    return (
        <div className="mt-2 rounded-xl bg-slate-50/80 border border-slate-100 px-3 py-2 space-y-1" data-testid="summary-guests">
            <div className="text-[10px] text-slate-400 font-bold">其他在場的人</div>
            {rows.map(row => (
                <div key={row.char.id} className="flex items-center justify-between gap-2 text-[11px]" data-testid="summary-guest-row">
                    <span className="text-slate-600 truncate">{row.char.name}</span>
                    {row.state === 'dup' ? (
                        <button onClick={() => setDupFor(row.char.id)} disabled={busy || disabled} className="text-amber-600 font-bold disabled:opacity-40">{STATE_TEXT.dup}</button>
                    ) : (
                        <span className={row.state === 'in' ? 'text-emerald-500 font-bold' : row.state === 'missing' ? 'text-amber-600' : 'text-slate-400'}>
                            {STATE_TEXT[row.state]}
                        </span>
                    )}
                </div>
            ))}
            {plan.partial.length > 0 && (
                <p className="text-[10px] text-slate-400 leading-relaxed">只在場一部分的人，總結裡有他沒看到的事，不送整段；他在場的那幾段照場景整理時會用他自己的角度寫。</p>
            )}
            {plan.off.length > 0 && (
                <p className="text-[10px] text-slate-400 leading-relaxed">沒開記憶宮殿的人：到記憶宮殿的角色清單打開，再回來送。</p>
            )}
            {(pending.length > 0 || queued.length > 0) && (
                <div className="flex justify-end pt-0.5">
                    <button onClick={() => void send([...pending, ...queued])} disabled={busy || disabled}
                        className="text-[11px] text-primary font-bold disabled:opacity-40" data-testid="summary-guests-send">
                        {busy ? '送出中…' : `送給${[...pending, ...queued].map(id => characters.find(c => c.id === id)?.name).filter(Boolean).join('、')}`}
                    </button>
                </div>
            )}
            {dupRow && dup && (
                <PalaceDupPage title={`${summary ? '這段總結' : '整場總結'}（${dupRow.char.name}）`} text={target.text} dup={dup} busy={busy}
                    onBack={() => setDupFor(null)}
                    onForce={() => void send([dupRow.char.id], true)}
                    onAccept={() => void accept(dupRow.char.id)}
                    onSend={() => void send([dupRow.char.id])} />
            )}
        </div>
    );
};

export default SummaryGuestsBlock;
