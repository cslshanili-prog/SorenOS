/** 記帳（plans/life-record.md 第 6 節）：你現實花的、賺的錢，照月看；跟銀行 App 的錢包是兩本 */
import React, { useState } from 'react';
import { CaretLeft, CaretRight, Plus } from '@phosphor-icons/react';
import type { BankTransaction } from '../../types';
import { addMonths, dayTitle, monthKeyOf } from '../../utils/calendarView';
import { formatMoneyDisplay } from '../../utils/finance';
import { isIncomeTx } from '../../utils/lifeRecords';
import { ledgerMonth, mirrorOfTx, parseAmount } from '../../utils/lifeRecordView';
import { byWhom, Card, DeleteBlock, Empty, Field, lifeField, LIFE_SUB, LIFE_THEMES, LifePage, RecordRow, SaveButton, Segments, useSwipe } from './lifeUi';
import { newLifeId, type LifeStore } from './useLifeRecords';

const T = LIFE_THEMES.expense;
const INCOME = '#3e7c6f';

export const LifeLedgerPage: React.FC<{ store: LifeStore; day: string; onBack: () => void; onEdit: (tx: BankTransaction | null) => void }> = ({ store, day, onBack, onEdit }) => {
    const { data, today } = store;
    const [month, setMonth] = useState(monthKeyOf(day));
    const m = ledgerMonth(data.txs, month);
    const swipe = useSwipe(dir => setMonth(x => addMonths(x, dir)));
    const arrow = 'grid h-10 w-10 place-items-center rounded-full';
    return (
        <LifePage title="記帳" onBack={onBack} right={<button type="button" onClick={() => onEdit(null)} aria-label="記一筆" className="grid h-10 w-10 place-items-center rounded-full text-white" style={{ background: T.accent }}><Plus size={18} weight="bold" /></button>}>
            <section className="rounded-[1.5rem] border p-4" style={{ background: T.tint, borderColor: T.line }} {...swipe}>
                <div className="flex items-center justify-between">
                    <button type="button" aria-label="上個月" onClick={() => setMonth(addMonths(month, -1))} className={arrow}><CaretLeft size={16} /></button>
                    <span className="text-[15px] font-bold tabular-nums">{Number(month.slice(0, 4))} 年 {Number(month.slice(5, 7))} 月</span>
                    <button type="button" aria-label="下個月" disabled={month >= monthKeyOf(today)} onClick={() => setMonth(addMonths(month, 1))} className={`${arrow} disabled:opacity-25`}><CaretRight size={16} /></button>
                </div>
                <div className="grid grid-cols-2 pt-1 text-center">
                    <div><div className="text-[12px]" style={{ color: LIFE_SUB }}>花了</div><div className="text-[24px] font-medium tabular-nums">{formatMoneyDisplay(m.spent)}</div></div>
                    <div><div className="text-[12px]" style={{ color: LIFE_SUB }}>收入</div><div className="text-[24px] font-medium tabular-nums" style={{ color: m.earned ? INCOME : undefined }}>{formatMoneyDisplay(m.earned)}</div></div>
                </div>
            </section>
            {!m.days.length && <Card><Empty>這個月還沒有紀錄。</Empty></Card>}
            {m.days.map(d => (
                <Card key={d.day} title={d.day === today ? `${dayTitle(d.day)} 今天` : dayTitle(d.day)}
                    right={<span className="text-[12px] tabular-nums" style={{ color: LIFE_SUB }}>{[d.spent ? formatMoneyDisplay(d.spent) : '', d.earned ? `收入 ${formatMoneyDisplay(d.earned)}` : ''].filter(Boolean).join(' · ')}</span>}>
                    {d.items.map(t => {
                        const mirror = mirrorOfTx(data.records, t.id);
                        return (
                            <RecordRow key={t.id} label={`改這筆：${t.note || '沒寫用途'} ${t.amount}`} onClick={() => onEdit(t)}
                                main={t.note || '沒寫用途'} sub={mirror ? byWhom(mirror) : undefined}
                                right={<span className="shrink-0 text-[15px] tabular-nums" style={{ color: isIncomeTx(t) ? INCOME : undefined }}>{isIncomeTx(t) ? '+' : ''}{formatMoneyDisplay(t.amount)}</span>} />
                        );
                    })}
                </Card>
            ))}
            <p className="px-1 text-[11px] leading-relaxed" style={{ color: LIFE_SUB }}>這裡記的是你現實裡的錢。銀行 App 是故事裡的錢包，兩本分開，互不影響。</p>
        </LifePage>
    );
};

export const TxEditPage: React.FC<{ store: LifeStore; tx: BankTransaction | null; day: string; onDone: (msg?: string) => void }> = ({ store, tx, day, onDone }) => {
    const { data, today, saveTx, deleteTx } = store;
    const [kind, setKind] = useState<'spend' | 'income'>(tx && isIncomeTx(tx) ? 'income' : 'spend');
    const [amount, setAmount] = useState(tx ? String(tx.amount) : '');
    const [note, setNote] = useState(tx?.note || '');
    const [date, setDate] = useState(tx?.dateStr || day);
    const mirror = tx ? mirrorOfTx(data.records, tx.id) : undefined;
    const n = parseAmount(amount);
    const save = async () => {
        if (!n) return;
        const { kind: _k, ...rest } = tx || { id: newLifeId('tx-life'), category: 'general', timestamp: Date.now() } as BankTransaction;
        await saveTx({ ...rest, amount: n, note: note.trim(), dateStr: date, ...(kind === 'income' ? { kind: 'income' as const } : {}) });
        onDone(tx ? '改好了' : `記下了：${kind === 'income' ? '收入 ' : ''}${formatMoneyDisplay(n)}`);
    };
    const accent = kind === 'income' ? INCOME : T.accent;
    return (
        <LifePage title={tx ? '改這筆' : '記一筆'} sub={mirror ? byWhom(mirror) : undefined} onBack={() => onDone()} right={<SaveButton accent={accent} disabled={!n || !date || date > today} onClick={() => void save()} />}>
            <Card>
                <div className="space-y-3">
                    <Segments label="花的還是收的" accent={accent} value={kind} options={[['spend', '支出'], ['income', '收入']] as const} onChange={setKind} />
                    <Field label="多少錢"><input inputMode="decimal" autoFocus={!tx} value={amount} onChange={e => setAmount(e.target.value)} placeholder="0" className={`${lifeField} text-center !text-[28px] tabular-nums`} /></Field>
                    <Field label={kind === 'income' ? '哪來的' : '花在哪'}><input value={note} onChange={e => setNote(e.target.value)} placeholder={kind === 'income' ? '像「薪水」' : '像「午餐」'} className={lifeField} /></Field>
                    <Field label="哪天"><input type="date" value={date} max={today} onChange={e => setDate(e.target.value)} className={lifeField} /></Field>
                </div>
            </Card>
            {tx && <DeleteBlock label="刪掉這筆" ask={`刪掉「${tx.note || '沒寫用途'} ${formatMoneyDisplay(tx.amount)}」？`} onDelete={async () => { await deleteTx(tx.id); onDone('刪掉了'); }} />}
        </LifePage>
    );
};
