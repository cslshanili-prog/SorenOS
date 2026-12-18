import React, { useEffect, useRef, useState } from 'react';
import { CaretLeft, GearSix, Quotes } from '@phosphor-icons/react';
import type { CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import { useBlobRefUrl } from '../../utils/blobRef';
import { DATE_ENTRY_CHOICES, entryChoiceNote, type DateEntryChoice } from '../../utils/dateEntry';
import { DateFlourish, DateTicketFrame, DateTicketIcon } from './DateEntryArtwork';
import rainWindow from '../../assets/date/rain-window.jpg';
import './dateEntry.css';

interface Props {
    char: CharacterProfile;
    /** 選中的那張（一開始是上次自己選的，utils/dateEntry.ts 的 loadRememberedEntry；去設定再回來還在） */
    choice: DateEntryChoice;
    onChoice: (choice: DateEntryChoice) => void;
    /** 寫了開場白才給選「模型寫開場／用開場白」 */
    hasGreetings: boolean;
    openingSource: 'generate' | 'greeting';
    onOpeningSource: (value: 'generate' | 'greeting') => void;
    onBack: () => void;
    onSettings: () => void;
    onConfirm: (choice: DateEntryChoice) => void | Promise<void>;
}

/**
 * 見面入口（utils/dateEntry.ts）：選完角色先到這頁，三張票選一張，按「確認進入」才開始。
 * 版面照上游 SullyOS 的 DateEntryScreen；上游底下的「本次文風／場景與微調」Soren 沒有，換成「開場怎麼來」。
 * 底圖：角色設了見面背景就用它（壓暗），沒有就用雨夜玻璃。
 */
const DateEntryPage: React.FC<Props> = ({ char, choice, onChoice: setChoice, hasGreetings, openingSource, onOpeningSource, onBack, onSettings, onConfirm }) => {
    const { registerBackHandler } = useOS();
    const [entering, setEntering] = useState(false);
    const [error, setError] = useState('');
    const enteringRef = useRef(false);
    const mounted = useRef(true);
    const radios = useRef<(HTMLButtonElement | null)[]>([]);
    const background = useBlobRefUrl(char.dateBackground || '');
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

    const backRef = useRef(onBack);
    backRef.current = onBack;
    useEffect(() => registerBackHandler(() => {
        if (!enteringRef.current) backRef.current();
        return true;
    }), [registerBackHandler]);

    const confirm = async () => {
        if (enteringRef.current) return;
        enteringRef.current = true; setEntering(true); setError('');
        try { await onConfirm(choice); }
        catch { if (mounted.current) setError('沒進得去，再試一次'); }
        finally { if (mounted.current) { enteringRef.current = false; setEntering(false); } }
    };

    return (
        <div className="date-entry" data-testid="date-entry">
            <div className="date-entry__photo" data-custom={background ? true : undefined} aria-hidden="true">
                <img src={background || rainWindow} alt="" onError={event => {
                    if (event.currentTarget.getAttribute('src') !== rainWindow) event.currentTarget.src = rainWindow;
                }} />
            </div>
            <div className="date-entry__scroll">
                <main className={`date-entry__canvas${entering ? ' is-entering' : ''}`}>
                    <header className="date-entry__header">
                        <button type="button" aria-label="返回" onClick={onBack} disabled={entering} data-testid="date-entry-back"><CaretLeft size={25} weight="thin" /></button>
                        <div className="date-entry__masthead"><span aria-hidden="true" /><h1>見面</h1><span aria-hidden="true" /></div>
                        <button type="button" aria-label="打開見面設定" disabled={entering} onClick={onSettings}><GearSix size={25} weight="thin" /></button>
                    </header>
                    <div className="date-entry__identity"><div className="date-entry__name"><h2 title={char.name}>{char.name}</h2></div><DateFlourish /></div>
                    <div className="date-entry__question"><p>這次，怎樣見面？</p><DateFlourish /></div>
                    <div className="date-entry__tickets" role="radiogroup" aria-label="選擇見面方式">
                        {DATE_ENTRY_CHOICES.map((item, index) => (
                            <button key={item.id} type="button" role="radio" aria-checked={choice === item.id} aria-label={item.label}
                                tabIndex={choice === item.id ? 0 : -1} ref={el => { radios.current[index] = el; }} disabled={entering}
                                data-entry-choice={item.id}
                                className={`date-ticket${choice === item.id ? ' is-selected' : ''}`}
                                onClick={() => { setChoice(item.id); setError(''); }}
                                onKeyDown={event => {
                                    const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0;
                                    if (!direction && event.key !== 'Home' && event.key !== 'End') return;
                                    event.preventDefault();
                                    const count = DATE_ENTRY_CHOICES.length;
                                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (index + direction + count) % count;
                                    setChoice(DATE_ENTRY_CHOICES[next].id); radios.current[next]?.focus();
                                }}>
                                <DateTicketFrame /><DateTicketIcon choice={item.id} />
                                <span className="date-ticket__title">{item.label}</span>
                                <span className="date-ticket__divider" aria-hidden="true"><i /></span>
                                <span className="date-ticket__detail">{item.detail}</span>
                                <svg className="date-ticket__arrow" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="m4 15 8-8 8 8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
                            </button>
                        ))}
                    </div>
                    <div className="date-entry__confirmation">
                        <button className="date-entry__confirm" type="button" onClick={() => void confirm()} disabled={entering} aria-label="確認進入見面" data-testid="date-entry-confirm">
                            <span aria-hidden="true">◇</span><span>{entering ? '正在進入…' : '確認進入'}</span><span aria-hidden="true">◇</span>
                        </button>
                        <p aria-live="polite">{error || entryChoiceNote(choice)}</p>
                    </div>
                    {hasGreetings && (
                        <footer className="date-entry__controls">
                            <div className="date-entry__tune date-entry__source" data-off={choice === 'direct' ? true : undefined}>
                                <Quotes className="date-entry__control-icon" size={26} weight="thin" aria-hidden="true" />
                                <span className="date-entry__control-divider" aria-hidden="true" />
                                <span className="date-entry__control-label">開場</span>
                                <div className="date-entry__segments" role="radiogroup" aria-label="開場怎麼來">
                                    {([['generate', '模型寫'], ['greeting', '用開場白']] as const).map(([value, label]) => (
                                        <button key={value} type="button" role="radio" aria-checked={openingSource === value}
                                            disabled={entering || choice === 'direct'}
                                            onClick={() => { if (openingSource !== value) onOpeningSource(value); }}>
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </footer>
                    )}
                </main>
            </div>
        </div>
    );
};

export default DateEntryPage;
