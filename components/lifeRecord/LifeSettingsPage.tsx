/** 生活紀錄右上「⋯」（plans/life-record.md 第 8 節）：要顯示哪幾個、行事曆那一行、哪些角色讀得到 */
import React, { useMemo, useState } from 'react';
import { CaretDown, MagnifyingGlass } from '@phosphor-icons/react';
import { useOS } from '../../context/OSContext';
import type { CharacterProfile, LifeRecordModule } from '../../types';
import { isAltChar } from '../../utils/charAlt';
import { isLifeModuleOn, isLifeRecordOn } from '../../utils/lifeRecords';
import { LIFE_MODULE_ORDER, visibleLifeModules } from '../../utils/lifeRecordView';
import { trackEvent } from '../../utils/analytics';
import TokenImg from '../os/TokenImg';
import { Card, Empty, lifeField, LIFE_SUB, LIFE_THEMES, LifePage, Toggle } from './lifeUi';
import type { LifeStore } from './useLifeRecords';

export const LIFE_CHAR_FIELD: Record<LifeRecordModule, 'lifeRecordPeriodEnabled' | 'lifeRecordMedEnabled' | 'lifeRecordExpenseEnabled' | 'lifeRecordExerciseEnabled'> = {
    period: 'lifeRecordPeriodEnabled', med: 'lifeRecordMedEnabled', expense: 'lifeRecordExpenseEnabled', exercise: 'lifeRecordExerciseEnabled',
};

const LifeSettingsPage: React.FC<{ store: LifeStore; onBack: () => void }> = ({ store, onBack }) => {
    const { characters, updateCharacter } = useOS();
    const { data, saveSettings } = store;
    const shown = visibleLifeModules(data.settings);
    const [query, setQuery] = useState('');
    const [openId, setOpenId] = useState<string | null>(null);
    const people = useMemo(() => characters.filter(c => !isAltChar(c)).sort((a, b) => Number(isLifeRecordOn(b)) - Number(isLifeRecordOn(a))),
        // 開關一按就重排會跳位置，只在進頁時排一次
        [characters.length]); // eslint-disable-line react-hooks/exhaustive-deps
    const q = query.trim().toLowerCase();
    const list = people.map(p => characters.find(c => c.id === p.id)).filter((c): c is CharacterProfile => !!c && (!q || c.name.toLowerCase().includes(q)));
    const toggleModule = (m: LifeRecordModule, on: boolean) => {
        const hidden = new Set(data.settings?.hiddenModules || []);
        if (on) hidden.delete(m); else hidden.add(m);
        void saveSettings({ hiddenModules: [...hidden] });
        trackEvent('开关生活记录模块', { state: on ? 'on' : 'off' });
    };
    return (
        <LifePage title="顯示與誰看得到" onBack={onBack}>
            <Card title="要用哪幾個">
                <p className="text-[11px] leading-relaxed" style={{ color: LIFE_SUB }}>關掉的不會出現，角色也讀不到、不會幫你記。紀錄都留著，打開就回來。</p>
                {LIFE_MODULE_ORDER.map(m => {
                    const t = LIFE_THEMES[m];
                    return <Toggle key={m} accent={t.accent} on={shown.includes(m)} onChange={on => toggleModule(m, on)} label={t.name} icon={<t.Icon size={20} style={{ color: t.accent }} />} />;
                })}
            </Card>
            <Card>
                <Toggle on={!data.settings?.calendarRowHidden} onChange={on => { void saveSettings({ calendarRowHidden: on ? undefined : true }); trackEvent('开关行事历的生活记录', { state: on ? 'on' : 'off' }); }} label="在行事曆的月曆顯示一行" sub="點某一天時，列出那天的藥、花費和運動。不想跟行程擺在一起就關掉。" />
            </Card>
            <Card title="哪些角色讀得到">
                <p className="text-[11px] leading-relaxed" style={{ color: LIFE_SUB }}>打開的角色會把這些當成背景知道，不會一直掛在嘴上；你聊天時說了，TA 還能幫你記一筆。預設都關著。</p>
                {people.length > 8 && (
                    <div className="relative mt-2">
                        <MagnifyingGlass size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#b5aa9e]" />
                        <input value={query} onChange={e => setQuery(e.target.value)} placeholder="找角色" aria-label="找角色" className={`${lifeField} !pl-9`} />
                    </div>
                )}
                {!list.length && <Empty>{q ? '沒有這個名字。' : '還沒有角色。'}</Empty>}
                {list.map(c => {
                    const on = isLifeRecordOn(c);
                    const reads = shown.filter(m => isLifeModuleOn(c, m));
                    const open = openId === c.id;
                    return (
                        <div key={c.id} className="border-t border-[#f0eadf] py-1 first:border-t-0">
                            <Toggle on={on} onChange={v => { updateCharacter(c.id, { lifeRecordEnabled: v }); if (v) setOpenId(c.id); trackEvent('开启角色生活记录注入', { state: v ? 'on' : 'off' }); }} label={c.name}
                                sub={on ? (reads.length ? `讀得到 ${reads.map(m => LIFE_THEMES[m].name).join('、')}` : '每一項都關著') : undefined}
                                icon={<TokenImg value={c.avatar} alt="" className="h-9 w-9 shrink-0 rounded-full object-cover" />} />
                            {on && (
                                <button type="button" onClick={() => setOpenId(open ? null : c.id)} aria-expanded={open} className="ml-12 flex h-9 items-center gap-1 text-[12px] font-bold" style={{ color: LIFE_SUB }}>
                                    一項一項選<CaretDown size={12} className={open ? 'rotate-180' : ''} />
                                </button>
                            )}
                            {on && open && (
                                <div className="ml-12">
                                    {shown.map(m => <Toggle key={m} accent={LIFE_THEMES[m].accent} on={isLifeModuleOn(c, m)} onChange={v => updateCharacter(c.id, { [LIFE_CHAR_FIELD[m]]: v })} label={LIFE_THEMES[m].name} />)}
                                </div>
                            )}
                        </div>
                    );
                })}
            </Card>
        </LifePage>
    );
};

export default LifeSettingsPage;
