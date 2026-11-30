/**
 * 基本資料三格：性別、國籍、生日（plans/profile-basics.md）。神經鏈接的角色頁和身份卡編輯頁共用。
 * 生日分「月／日」和選填的「年」：不知道年份也能記，填了年份才算歲數。
 */
import React, { useEffect, useState } from 'react';
import {
    GENDER_CHOICES, GENDER_MAX_LENGTH, NATIONALITY_MAX_LENGTH, NATIONALITY_SUGGESTIONS,
    birthdayLabel, cleanGender, cleanNationality, formatBirthdayValue, nextBirthday, parseBirthday,
} from '../../utils/birthday';
import { getLocalDateKey } from '../../utils/localDate';

export interface ProfileBasics { gender?: string; nationality?: string; birthday?: string }

interface Props {
    value: ProfileBasics;
    onChange: (patch: ProfileBasics) => void;
    /** 給提示用：「TA」或「你」 */
    who?: string;
    /** 性別只給固定選項（身份卡沿用 UserGender），角色可以自己填 */
    freeGender?: boolean;
    className?: string;
}

const LABEL = 'mb-1 block text-[11px] font-bold text-slate-500';
const INPUT = 'w-full rounded-2xl bg-white px-4 py-2.5 text-sm text-slate-700 shadow-sm outline-none placeholder:text-slate-400 focus:ring-1 focus:ring-primary/20';
const SELECT = `${INPUT} appearance-none`;
const DATALIST_ID = 'profile-basics-nationalities';

const ProfileBasicsFields: React.FC<Props> = ({ value, onChange, who = 'TA', freeGender = true, className }) => {
    const parsed = parseBirthday(value.birthday);
    const [month, setMonth] = useState(parsed ? String(parsed.month) : '');
    const [day, setDay] = useState(parsed ? String(parsed.day) : '');
    const [year, setYear] = useState(parsed?.year ? String(parsed.year) : '');
    const presetGender = (GENDER_CHOICES as readonly string[]).includes(value.gender || '');
    const [customGender, setCustomGender] = useState(!!value.gender && !presetGender);
    const [nationality, setNationality] = useState(value.nationality || '');

    useEffect(() => {
        const p = parseBirthday(value.birthday);
        setMonth(p ? String(p.month) : ''); setDay(p ? String(p.day) : ''); setYear(p?.year ? String(p.year) : '');
    }, [value.birthday]);
    useEffect(() => { setNationality(value.nationality || ''); }, [value.nationality]);

    const commitBirthday = (m: string, d: string, y: string) => {
        if (!m || !d) { if (value.birthday) onChange({ birthday: undefined }); return; }
        const yy = /^\d{4}$/.test(y) ? Number(y) : undefined;
        const raw = formatBirthdayValue({ month: Number(m), day: Number(d), ...(yy ? { year: yy } : {}) });
        const ok = parseBirthday(raw) ? raw : formatBirthdayValue({ month: Number(m), day: Number(d) });
        if (parseBirthday(ok) && ok !== value.birthday) onChange({ birthday: ok });
    };
    const daysIn = month ? new Date(Date.UTC(2000, Number(month), 0)).getUTCDate() : 31;
    const today = getLocalDateKey(new Date());
    const next = nextBirthday(value.birthday, today);

    return (
        <div className={`space-y-3 ${className || ''}`} data-profile-basics>
            <span className="block text-[10px] font-bold uppercase tracking-widest text-slate-400">基本資料</span>
            <div className="grid grid-cols-2 gap-2.5">
                <label className="block">
                    <span className={LABEL}>性別</span>
                    {customGender ? (
                        <input autoFocus={!value.gender} value={value.gender || ''} maxLength={GENDER_MAX_LENGTH} aria-label="性別（自己填）"
                            onChange={e => onChange({ gender: e.target.value || undefined })}
                            onBlur={e => { const g = cleanGender(e.target.value); onChange({ gender: g || undefined }); if (!g) setCustomGender(false); }}
                            placeholder="自己填" className={INPUT} />
                    ) : (
                        <select value={value.gender || ''} aria-label="性別" className={SELECT}
                            onChange={e => { if (e.target.value === '__custom') { setCustomGender(true); onChange({ gender: undefined }); } else onChange({ gender: e.target.value || undefined }); }}>
                            <option value="">不寫</option>
                            {GENDER_CHOICES.map(g => <option key={g} value={g}>{g}</option>)}
                            {freeGender && <option value="__custom">自己填…</option>}
                        </select>
                    )}
                </label>
                <label className="block">
                    <span className={LABEL}>國籍</span>
                    <input value={nationality} maxLength={NATIONALITY_MAX_LENGTH} list={DATALIST_ID} aria-label="國籍"
                        onChange={e => setNationality(e.target.value)}
                        onBlur={() => { const n = cleanNationality(nationality); setNationality(n); if (n !== (value.nationality || '')) onChange({ nationality: n || undefined }); }}
                        placeholder="例如 台灣、日本" className={INPUT} />
                    <datalist id={DATALIST_ID}>{NATIONALITY_SUGGESTIONS.map(n => <option key={n} value={n} />)}</datalist>
                </label>
            </div>
            <div>
                <span className={LABEL}>生日</span>
                <div className="grid grid-cols-[1fr_1fr_1.2fr] gap-2">
                    <select value={month} aria-label="生日的月" className={SELECT}
                        onChange={e => { const m = e.target.value; setMonth(m); const d = day && m && Number(day) > new Date(Date.UTC(2000, Number(m), 0)).getUTCDate() ? '' : day; setDay(d); commitBirthday(m, d, year); }}>
                        <option value="">月</option>
                        {Array.from({ length: 12 }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1} 月</option>)}
                    </select>
                    <select value={day} aria-label="生日的日" className={SELECT} disabled={!month}
                        onChange={e => { setDay(e.target.value); commitBirthday(month, e.target.value, year); }}>
                        <option value="">日</option>
                        {Array.from({ length: daysIn }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1} 日</option>)}
                    </select>
                    <input value={year} inputMode="numeric" maxLength={4} aria-label="生日的年（可以空著）" placeholder="年（可空）" className={INPUT}
                        onChange={e => setYear(e.target.value.replace(/\D/g, ''))}
                        onBlur={() => commitBirthday(month, day, year)} />
                </div>
                <span className="mt-1 block text-[11px] leading-relaxed text-slate-400">
                    {next
                        ? `${birthdayLabel(value.birthday)}${next.daysLeft === 0 ? '，就是今天' : `，下一次還有 ${next.daysLeft} 天`}${next.age !== undefined ? `（滿 ${next.age} 歲）` : ''}。會出現在行事曆，${who === '你' ? '認識你的角色快到時會知道' : `${who}自己和認識${who}的人快到時會知道`}。`
                        : '填了會出現在行事曆，快到時角色會知道。年份不知道可以空著。'}
                </span>
                {value.birthday && (
                    <button type="button" className="mt-1 text-[11px] font-bold text-slate-400 underline-offset-2 hover:underline" onClick={() => onChange({ birthday: undefined })}>清掉生日</button>
                )}
            </div>
        </div>
    );
};

export default ProfileBasicsFields;
