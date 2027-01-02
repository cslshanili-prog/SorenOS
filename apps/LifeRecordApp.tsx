/**
 * 生活紀錄（plans/life-record.md）：記現實中的你——生理期、藥盒、記帳、鍛鍊。2027-01 從檔案 App 的分頁搬出來。
 * 全 App 只有一份，不跟身份卡走；行事曆的月曆讀它顯示一行，待辦反過來讀行事曆的。
 * 這裡只管哪一頁開著；資料在 useLifeRecords，計算在 utils/lifeRecordView.ts。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useOS } from '../context/OSContext';
import { AppID, type BankTransaction, type CalendarEvent, type LifeRecord, type LifeRecordModule, type MedPlan } from '../types';
import { appReturn, calendarLaunch, lifeRecordLaunch } from '../utils/appLaunch';
import { trackEvent } from '../utils/analytics';
import { loadCalendarEvents } from '../utils/calendarEvents';
import { monthKeyOf } from '../utils/calendarView';
import { DB } from '../utils/db';
import { periodCycles, type PeriodCycle } from '../utils/lifeRecordView';
import { TODO_CHANGED_EVENT } from '../utils/todoTag';
import { personaNameForKey } from '../utils/userPersona';
import LifeToday from '../components/lifeRecord/LifeToday';
import LifeSettingsPage from '../components/lifeRecord/LifeSettingsPage';
import { LifeExercisePage, ExerciseEditPage } from '../components/lifeRecord/LifeExercisePages';
import { LifeLedgerPage, TxEditPage } from '../components/lifeRecord/LifeLedgerPages';
import { LifeMedPage, MedPlanEditPage, MedRecordEditPage } from '../components/lifeRecord/LifeMedPages';
import { LifePeriodPage, PeriodCycleEditPage } from '../components/lifeRecord/LifePeriodPages';
import { LIFE_BG, LIFE_INK, LIFE_SUB } from '../components/lifeRecord/lifeUi';
import { useLifeRecords } from '../components/lifeRecord/useLifeRecords';

type Page = LifeRecordModule | 'settings' | null;
type Edit =
    | { type: 'med'; record: LifeRecord | null }
    | { type: 'plan'; plan: MedPlan | null }
    | { type: 'cycle'; cycle: PeriodCycle | null; ending?: boolean; day: string }
    | { type: 'tx'; tx: BankTransaction | null }
    | { type: 'exercise'; record: LifeRecord | null }
    | null;

const LifeRecordApp: React.FC = () => {
    const { closeApp, openApp, addToast, registerBackHandler, userProfileBase } = useOS();
    const store = useLifeRecords();
    const { data, loaded, today } = store;
    // 從行事曆那一行點過來：停在同一天
    const [day, setDayRaw] = useState(() => lifeRecordLaunch.peek()?.dateKey || today);
    const [page, setPage] = useState<Page>(() => lifeRecordLaunch.peek()?.module || null);
    const [edit, setEdit] = useState<Edit>(null);
    const [monthOpen, setMonthOpen] = useState(false);
    const [monthKey, setMonthKey] = useState(() => monthKeyOf(day));
    const [fromCaller] = useState(() => appReturn.pending(AppID.LifeRecord));
    useEffect(() => { lifeRecordLaunch.consume(); }, []);
    const setDay = useCallback((d: string) => { setDayRaw(d); setMonthKey(monthKeyOf(d)); }, []);
    // 停在今天時跨了午夜就跟著換天；自己翻到別天的不動
    const lastToday = useRef(today);
    useEffect(() => {
        if (lastToday.current !== today && day === lastToday.current) setDay(today);
        lastToday.current = today;
    }, [today, day, setDay]);

    // 待辦讀行事曆的（calendar_events），勾了寫回同一筆
    const [events, setEvents] = useState<CalendarEvent[]>([]);
    const reloadEvents = useCallback(() => { loadCalendarEvents().then(setEvents).catch(() => setEvents([])); }, []);
    useEffect(() => {
        reloadEvents();
        window.addEventListener(TODO_CHANGED_EVENT, reloadEvents);
        return () => window.removeEventListener(TODO_CHANGED_EVENT, reloadEvents);
    }, [reloadEvents]);
    const toggleTodo = async (e: CalendarEvent) => {
        await DB.saveCalendarEvent({ ...e, done: !e.done, doneBy: e.done ? undefined : 'user', completedAt: e.done ? undefined : Date.now(), updatedAt: Date.now() });
        reloadEvents();
    };
    const manyPersonas = new Set(events.filter(e => e.owner.kind === 'persona').map(e => e.owner.id)).size > 1;

    // 返回鍵：一層一層退，退完才離開
    const back = useRef<() => boolean>(() => false);
    back.current = () => {
        // 還在打字的框先收尾（失焦才存的那種）
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        if (edit) { setEdit(null); return true; }
        if (page) { setPage(null); return true; }
        return false;
    };
    useEffect(() => registerBackHandler(() => back.current()), [registerBackHandler]);

    const openCalendar = () => {
        // 自己也是從別處點過來的：看完行事曆回到這裡，再返回還是回原處
        const origin = appReturn.peek(AppID.LifeRecord);
        appReturn.set(AppID.Calendar, () => {
            if (origin) appReturn.set(AppID.LifeRecord, origin);
            lifeRecordLaunch.request({ dateKey: day });
            openApp(AppID.LifeRecord);
        });
        calendarLaunch.request({ tab: 'mine', dateKey: day });
        openApp(AppID.Calendar);
    };
    /** 記東西的那天：看著還沒到的日子時就記在今天 */
    const writeDay = day > today ? today : day;
    const addTo = (m: LifeRecordModule) => {
        // 藥盒還是空的：先放進去，跟卡片上寫的一樣
        if (m === 'med') setEdit(data.plans.some(p => p.enabled) ? { type: 'med', record: null } : { type: 'plan', plan: null });
        else if (m === 'expense') setEdit({ type: 'tx', tx: null });
        else if (m === 'exercise') setEdit({ type: 'exercise', record: null });
        else {
            const cycle = periodCycles(data.records, data.settings, today).find(c => c.start <= writeDay && writeDay <= c.end) || null;
            setEdit({ type: 'cycle', cycle, ending: !!cycle?.ongoing, day: writeDay });
        }
    };
    /** 編輯頁收起來；有話（存了、刪了）才跳提示。統計不帶是哪個模組 */
    const done = (msg?: string) => {
        setEdit(null);
        if (!msg) return;
        addToast(msg, 'success');
        trackEvent('记一笔生活记录');
    };

    return (
        <div className="relative h-full w-full overflow-hidden" style={{ background: LIFE_BG, color: LIFE_INK }} data-life-record-app>
            {!loaded ? <div className="grid h-full place-items-center text-[13px]" style={{ color: LIFE_SUB }}>翻開中…</div> : (
                <LifeToday data={data} today={today} day={day} onDay={setDay} monthOpen={monthOpen} monthKey={monthKey} onMonthKey={setMonthKey}
                    onMonthOpen={open => { setMonthOpen(open); setMonthKey(monthKeyOf(day)); }}
                    todos={events} onToggleTodo={e => void toggleTodo(e)} ownerLabel={e => (manyPersonas ? personaNameForKey(userProfileBase, e.owner.id) : '')}
                    onOpenCalendar={openCalendar} onOpenModule={setPage} onAdd={addTo} onOpenSettings={() => setPage('settings')} onClose={closeApp} fromCaller={fromCaller} />
            )}
            {page === 'settings' && <LifeSettingsPage store={store} onBack={() => setPage(null)} />}
            {page === 'med' && <LifeMedPage store={store} day={day} onDay={setDay} onBack={() => setPage(null)} onEditRecord={record => setEdit({ type: 'med', record })} onEditPlan={plan => setEdit({ type: 'plan', plan })} />}
            {page === 'period' && <LifePeriodPage store={store} onBack={() => setPage(null)} onEdit={(cycle, opts) => setEdit({ type: 'cycle', cycle, ending: opts?.ending, day: opts?.today ? today : writeDay })} />}
            {page === 'expense' && <LifeLedgerPage store={store} day={writeDay} onBack={() => setPage(null)} onEdit={tx => setEdit({ type: 'tx', tx })} />}
            {page === 'exercise' && <LifeExercisePage store={store} day={day} onDay={setDay} onBack={() => setPage(null)} onEdit={record => setEdit({ type: 'exercise', record })} toast={msg => addToast(msg, 'success')} />}

            {edit?.type === 'med' && <MedRecordEditPage store={store} record={edit.record} day={writeDay} onDone={done} />}
            {edit?.type === 'plan' && <MedPlanEditPage store={store} plan={edit.plan} day={writeDay} onDone={done} />}
            {edit?.type === 'cycle' && <PeriodCycleEditPage store={store} cycle={edit.cycle} day={edit.day} ending={edit.ending} onDone={done} />}
            {edit?.type === 'tx' && <TxEditPage store={store} tx={edit.tx} day={writeDay} onDone={done} />}
            {edit?.type === 'exercise' && <ExerciseEditPage store={store} record={edit.record} day={writeDay} onDone={done} />}
        </div>
    );
};

export default LifeRecordApp;
