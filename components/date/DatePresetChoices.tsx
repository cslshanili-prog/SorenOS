import React, { useEffect, useState } from 'react';
import { useOS } from '../../context/OSContext';
import type { CharacterProfile } from '../../types';
import { DB } from '../../utils/db';
import { MEETING_PRESET_UPDATED_EVENT } from '../../utils/meetingPreset/store';
import type { MeetingPresetRecord } from '../../utils/meetingPreset/types';
import { BUILTIN_PRESET, charDateChoice, sceneDefault } from '../../utils/presetBinding';
import { DATE_STYLE_PRESETS } from '../../utils/datePrompts';
import { PRESET_SPEED_HINT } from '../../utils/meetingPreset/speedHint';

/**
 * 見面用哪份預設的那排選項（跟著預設 App／內建規則／每份自訂預設）。
 * 見面設定（components/date/DateSettings.tsx）和入口的「場景與微調」（DateSceneTunePage.tsx）共用：
 * 點一下就換，選哪份記在角色的 dateMeetingPresetId（utils/presetBinding.ts）。
 */

/** 所有角色共用的預設清單，有人改了（匯入、刪除、改條目）就重讀 */
export function useMeetingPresets(): MeetingPresetRecord[] {
    const [presets, setPresets] = useState<MeetingPresetRecord[]>([]);
    useEffect(() => {
        let cancelled = false;
        const load = () => { DB.getMeetingPresets().then(list => { if (!cancelled) setPresets(list); }).catch(() => { if (!cancelled) setPresets([]); }); };
        load();
        window.addEventListener(MEETING_PRESET_UPDATED_EVENT, load);
        return () => { cancelled = true; window.removeEventListener(MEETING_PRESET_UPDATED_EVENT, load); };
    }, []);
    return presets;
}

const POV_LABEL: Record<string, string> = { 'third-name': '第三人稱稱名字', 'third-you': '第三人稱稱你', 'first-you': '第一人稱' };

/** 內建規則現在照什麼寫：「電影感 · 第一人稱」 */
export function builtinStyleSummary(char: Pick<CharacterProfile, 'dateStyleConfig'>): string {
    const config = char.dateStyleConfig || {};
    const style = DATE_STYLE_PRESETS.find(p => p.id === (config.style || 'cinematic'))?.label || DATE_STYLE_PRESETS[0].label;
    const pov = config.pov ? POV_LABEL[config.pov] : '';
    return [style, pov].filter(Boolean).join(' · ');
}

const MoreIcon = () => (
    <svg xmlns="http://www.w3.org/2000/svg" fill="currentColor" viewBox="0 0 24 24" className="w-5 h-5"><circle cx="5" cy="12" r="1.6" /><circle cx="12" cy="12" r="1.6" /><circle cx="19" cy="12" r="1.6" /></svg>
);
const ActiveBadge = () => <span className="shrink-0 rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold text-white">使用中</span>;

interface Props {
    char: CharacterProfile;
    presets: MeetingPresetRecord[];
    /** 「管理」：打開那份預設的條目編輯（MeetingPresetManager） */
    onManage?: (presetId: string) => void;
    /** 「⋯」：複製、匯出、刪除（只有見面設定給） */
    onMenu?: (target: MeetingPresetRecord | 'builtin') => void;
    /** 內建規則那列的小字；不給就寫現在的文風與人稱 */
    builtinHint?: string;
}

const DatePresetChoices: React.FC<Props> = ({ char, presets, onManage, onMenu, builtinHint }) => {
    const { updateCharacter, userProfileBase } = useOS();
    const choice = charDateChoice(char);
    const sceneDefaultId = sceneDefault(userProfileBase, 'date');
    const sceneDefaultName = presets.find(p => p.id === sceneDefaultId)?.name || '內建規則';

    return (
        <div className="space-y-2" data-testid="date-preset-choices">
            {/* 跟著預設 App 的見面場景預設（不設＝這個） */}
            <button onClick={() => updateCharacter(char.id, { dateMeetingPresetId: undefined })}
                data-preset-choice="follow"
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all ${choice === 'follow' ? 'border-primary bg-primary/5 ring-1 ring-primary/20' : 'border-slate-100 bg-slate-50'}`}>
                <span className={`text-sm font-bold ${choice === 'follow' ? 'text-primary' : 'text-slate-600'}`}>跟著預設 App</span>
                {choice === 'follow' && <ActiveBadge />}
                <span className="text-[11px] text-slate-400 truncate">目前：{sceneDefaultName}</span>
            </button>
            <div className={`flex items-center gap-2 px-4 py-3 rounded-xl border transition-all ${choice === 'builtin' ? 'border-primary bg-primary/5 ring-1 ring-primary/20' : 'border-slate-100 bg-slate-50'}`}>
                <button onClick={() => updateCharacter(char.id, { dateMeetingPresetId: BUILTIN_PRESET })} data-preset-choice="builtin" className="flex-1 min-w-0 flex items-center gap-3 text-left">
                    <span className={`text-sm font-bold ${choice === 'builtin' ? 'text-primary' : 'text-slate-600'}`}>內建規則</span>
                    {choice === 'builtin' && <ActiveBadge />}
                    <span className="text-[11px] text-slate-400 truncate">{builtinHint ?? builtinStyleSummary(char)}</span>
                </button>
                {onMenu && (
                    <button onClick={() => onMenu('builtin')} aria-label="內建規則 的更多操作" className="p-1.5 text-slate-400 active:scale-95"><MoreIcon /></button>
                )}
            </div>
            {presets.map(preset => {
                const active = choice === preset.id;
                return (
                    <div key={preset.id} className={`flex items-center gap-2 px-4 py-3 rounded-xl border transition-all ${active ? 'border-primary bg-primary/5 ring-1 ring-primary/20' : 'border-slate-100 bg-slate-50'}`}>
                        <button onClick={() => updateCharacter(char.id, { dateMeetingPresetId: preset.id })} data-preset-choice={preset.id} className="flex-1 min-w-0 text-left">
                            <div className="flex items-center gap-1.5 min-w-0">
                                <span className={`text-sm font-bold truncate ${active ? 'text-primary' : 'text-slate-600'}`}>{preset.name}</span>
                                {active && <ActiveBadge />}
                            </div>
                            <div className="text-[11px] text-slate-400">開 {preset.doc.prompts.filter(p => p.enabled).length} / {preset.doc.prompts.length} 條 · 正則 {preset.doc.regexScripts.length}</div>
                        </button>
                        {onManage && (
                            <button onClick={() => onManage(preset.id)} className="px-3 py-1.5 rounded-lg bg-white text-xs font-bold text-slate-600 border border-slate-200 active:scale-95">管理</button>
                        )}
                        {onMenu && (
                            <button onClick={() => onMenu(preset)} aria-label={`${preset.name} 的更多操作`} className="p-1.5 text-slate-400 active:scale-95"><MoreIcon /></button>
                        )}
                    </div>
                );
            })}
            <p className="px-1 pt-1 text-[11px] leading-relaxed text-slate-400" data-testid="preset-speed-hint">{PRESET_SPEED_HINT}</p>
        </div>
    );
};

export default DatePresetChoices;
