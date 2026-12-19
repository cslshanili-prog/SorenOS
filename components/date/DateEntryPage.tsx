import React, { useEffect, useRef, useState } from 'react';
import { CaretLeft, GearSix, Quotes, SlidersHorizontal } from '@phosphor-icons/react';
import type { CharacterGroup, CharacterProfile, StoryTheaterMaskSelection, UserProfile } from '../../types';
import type { StoryPresent } from '../../utils/storyPresence';
import { useOS } from '../../context/OSContext';
import { useBlobRefUrl } from '../../utils/blobRef';
import { entryChoiceNote, entryChoicesFor, type DateEntryChoice } from '../../utils/dateEntry';
import type { JoinCandidate } from '../../utils/companionToStory';
import TokenImg from '../os/TokenImg';
import { MeetingGuestPickerPage } from './MeetingPeoplePicker';
import { MeetingPresencePickerPage, PresenceFace } from './MeetingPresencePicker';
import { meetingYouLabel } from '../../utils/meetingPresence';
import { DateFlourish, DateTicketFrame, DateTicketIcon } from './DateEntryArtwork';
import rainWindow from '../../assets/date/rain-window.jpg';
import DateSceneTunePage from './DateSceneTunePage';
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
    /** 底下「場景與微調」那頁開著沒（狀態放在 DateApp：從那頁去見面設定再回來，還停在那頁） */
    tuneOpen: boolean;
    onTune: (open: boolean) => void;
    /** 從「場景與微調」去完整的見面設定 */
    onTuneSettings: () => void;
    /** 一起見面的人（主角以外；plans/meeting-merge.md 第 6 節）：沒有＝一對一 */
    guests: string[];
    onGuests: (ids: string[]) => void;
    /** 能找來一起見面的人（utils/companionToStory.ts 的 joinCandidates） */
    candidates: JoinCandidate[];
    groups: CharacterGroup[];
    /** 在場的你（plans/meeting-merge.md 7.2）：解析好的（[]＝旁觀）與原本選的 */
    present: StoryPresent[];
    presenceSelections: StoryTheaterMaskSelection[];
    onPresence: (selections: StoryTheaterMaskSelection[]) => void;
    profileBase: UserProfile;
    /** 這場那條線的那張卡 */
    lineKey: string | undefined;
}

/**
 * 見面入口（utils/dateEntry.ts）：選完角色先到這頁，三張票選一張，按「確認進入」才開始。
 * 版面照上游 SullyOS 的 DateEntryScreen；底下兩排：「開場怎麼來」（寫了開場白才有）和「場景與微調」
 * （上游是彈窗，Soren 開全螢幕的 DateSceneTunePage：故事時間、劇情大綱、開場白、用哪份預設）。
 * 底圖：角色設了見面背景就用它（壓暗），沒有就用雨夜玻璃。
 */
const DateEntryPage: React.FC<Props> = ({ char, choice, onChoice: setChoice, hasGreetings, openingSource, onOpeningSource, onBack, onSettings, onConfirm, tuneOpen, onTune, onTuneSettings, guests, onGuests, candidates, groups, present, presenceSelections, onPresence, profileBase, lineKey }) => {
    const { registerBackHandler } = useOS();
    const [pickingGuests, setPickingGuests] = useState(false);
    const [pickingPresence, setPickingPresence] = useState(false);
    const guestChars = guests.flatMap(id => { const c = candidates.find(x => x.char.id === id)?.char; return c ? [c] : []; });
    const multi = guestChars.length > 0;
    // 旁觀：你不在場，只當作者（兩張票）
    const spectate = present.length === 0;
    // 在場的不只這條線那張卡（好幾位、換了別張）：「你」那格寫名字
    const youChanged = spectate || present.length > 1 || present[0]?.personaKey !== lineKey;
    const choices = entryChoicesFor(multi, spectate);
    const [entering, setEntering] = useState(false);
    const [error, setError] = useState('');
    const enteringRef = useRef(false);
    const mounted = useRef(true);
    const radios = useRef<(HTMLButtonElement | null)[]>([]);
    const background = useBlobRefUrl(char.dateBackground || '');
    useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

    const backRef = useRef(onBack);
    backRef.current = onBack;
    // 「場景與微調」、「一起見面」開著時返回交給那頁自己（關掉時這裡重新接回來）
    useEffect(() => {
        if (tuneOpen || pickingGuests || pickingPresence) return;
        return registerBackHandler(() => {
            if (!enteringRef.current) backRef.current();
            return true;
        });
    }, [registerBackHandler, tuneOpen, pickingGuests, pickingPresence]);

    const confirm = async () => {
        if (enteringRef.current) return;
        enteringRef.current = true; setEntering(true); setError('');
        try { await onConfirm(choice); }
        catch { if (mounted.current) setError('沒進得去，再試一次'); }
        finally { if (mounted.current) { enteringRef.current = false; setEntering(false); } }
    };

    if (tuneOpen) return <DateSceneTunePage char={char} choice={choice} onBack={() => onTune(false)} onOpenSettings={onTuneSettings} />;
    if (pickingGuests) return (
        <MeetingGuestPickerPage host={char} candidates={candidates} groups={groups} initial={guests}
            onCancel={() => setPickingGuests(false)}
            onDone={ids => { setPickingGuests(false); onGuests(ids); }} />
    );
    if (pickingPresence) return (
        <MeetingPresencePickerPage host={char} cast={[char, ...guestChars]} profileBase={profileBase} lineKey={lineKey}
            initial={presenceSelections}
            onCancel={() => setPickingPresence(false)}
            onDone={selections => { setPickingPresence(false); onPresence(selections); }} />
    );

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
                    <div className="date-entry__identity">
                        <div className="date-entry__name"><h2 title={char.name}>{char.name}</h2></div>
                        <div className="date-entry__people">
                        {/* 一起見面的人：點了開全螢幕選人頁（沒選人時是一顆小小的「＋ 一起見面」，取代花飾） */}
                        <button type="button" className="date-entry__guests" disabled={entering} onClick={() => setPickingGuests(true)}
                            aria-label={multi ? `一起見面：${guestChars.map(c => c.name).join('、')}，點了改` : '找人一起見面'} data-testid="date-entry-guests">
                            {multi ? (
                                <>
                                    <span className="date-entry__guest-faces" aria-hidden="true">
                                        {guestChars.slice(0, 4).map(c => (c.avatar
                                            ? <TokenImg key={c.id} value={c.avatar} alt="" />
                                            : <span key={c.id} className="date-entry__guest-initial">{c.name.slice(0, 1)}</span>))}
                                    </span>
                                    <span className="date-entry__guest-names">和 {guestChars.map(c => c.name).join('、')}</span>
                                    <span className="date-entry__guest-plus" aria-hidden="true">＋</span>
                                </>
                            ) : (
                                <><span className="date-entry__guest-plus" aria-hidden="true">＋</span><span className="date-entry__guest-names">一起見面</span></>
                            )}
                        </button>
                        {/* 在場的你：預設這條線那張卡；點了開全螢幕選人頁（好幾張、旁觀） */}
                        <button type="button" className="date-entry__guests date-entry__you" disabled={entering} onClick={() => setPickingPresence(true)}
                            aria-label={`在場的你：${meetingYouLabel(present)}，點了改`} data-testid="date-entry-you" data-changed={youChanged ? true : undefined}>
                            {present.length > 0 && (
                                <span className="date-entry__guest-faces" aria-hidden="true">
                                    {present.slice(0, 3).map(p => <PresenceFace key={p.key} name={p.name} avatar={p.avatar} className="date-entry__you-face" />)}
                                </span>
                            )}
                            <span className="date-entry__guest-names">{spectate ? '旁觀' : youChanged ? meetingYouLabel(present) : '你'}</span>
                        </button>
                        </div>
                    </div>
                    <div className="date-entry__question"><p>這次，怎樣見面？</p><DateFlourish /></div>
                    <div className="date-entry__tickets" role="radiogroup" aria-label="選擇見面方式">
                        {choices.map((item, index) => (
                            <button key={item.id} type="button" role="radio" aria-checked={choice === item.id} aria-label={item.label}
                                tabIndex={choice === item.id ? 0 : -1} ref={el => { radios.current[index] = el; }} disabled={entering}
                                data-entry-choice={item.id}
                                className={`date-ticket${choice === item.id ? ' is-selected' : ''}`}
                                onClick={() => { setChoice(item.id); setError(''); }}
                                onKeyDown={event => {
                                    const direction = ['ArrowRight', 'ArrowDown'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(event.key) ? -1 : 0;
                                    if (!direction && event.key !== 'Home' && event.key !== 'End') return;
                                    event.preventDefault();
                                    const count = choices.length;
                                    const next = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1 : (index + direction + count) % count;
                                    setChoice(choices[next].id); radios.current[next]?.focus();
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
                        <p aria-live="polite">{error || entryChoiceNote(choice, multi, spectate)}</p>
                    </div>
                    <footer className="date-entry__controls">
                        {/* 開場白是寫給一對一的：好幾個人一起、換了在場的你（好幾位、旁觀）時照舊讓模型寫 */}
                        {hasGreetings && (
                            <div className="date-entry__tune date-entry__source" data-off={choice === 'direct' || multi || youChanged ? true : undefined}>
                                <Quotes className="date-entry__control-icon" size={26} weight="thin" aria-hidden="true" />
                                <span className="date-entry__control-divider" aria-hidden="true" />
                                <span className="date-entry__control-label">開場</span>
                                <div className="date-entry__segments" role="radiogroup" aria-label="開場怎麼來">
                                    {([['generate', '模型寫'], ['greeting', '用開場白']] as const).map(([value, label]) => (
                                        <button key={value} type="button" role="radio" aria-checked={openingSource === value}
                                            disabled={entering || choice === 'direct' || multi || youChanged}
                                            onClick={() => { if (openingSource !== value) onOpeningSource(value); }}>
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                        <button className="date-entry__tune" type="button" disabled={entering} onClick={() => onTune(true)} data-testid="date-entry-tune">
                            <SlidersHorizontal className="date-entry__control-icon" size={29} weight="thin" aria-hidden="true" />
                            <span className="date-entry__control-divider" aria-hidden="true" />
                            <span className="date-entry__control-label">場景與微調</span>
                            <svg className="date-entry__tune-arrow" viewBox="0 0 10 18" fill="none" aria-hidden="true"><path d="m1 1 8 8-8 8" stroke="currentColor" strokeWidth=".8" /></svg>
                        </button>
                    </footer>
                </main>
            </div>
        </div>
    );
};

export default DateEntryPage;
