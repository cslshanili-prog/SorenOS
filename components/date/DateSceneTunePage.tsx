import React, { useEffect, useRef, useState } from 'react';
import { useOS } from '../../context/OSContext';
import { AppID, type CharacterProfile, type DateStory } from '../../types';
import { DATE_STORY_UPDATED_EVENT, loadActiveDateStory } from '../../utils/dateStory';
import { resolveDatePresetId } from '../../utils/presetBinding';
import type { DateEntryChoice } from '../../utils/dateEntry';
import DateStoryTimeSettings from './DateStoryTimeSettings';
import { DateGreetingsField, DateScenarioField, DateTitleField } from './DateStoryExtras';
import DatePresetChoices, { builtinStyleSummary, useMeetingPresets } from './DatePresetChoices';
import MeetingPresetManager from './MeetingPresetManager';
import DateApiPicker from './DateApiPicker';

/**
 * 見面入口底下的「場景與微調」（照上游 SullyOS 入口底下那顆，Soren 做成全螢幕頁、不用彈窗）。
 * 一頁看完這次見面會帶什麼：標題、故事時間、劇情大綱、開場白、用哪份預設、用哪組模型（只管這一場），當場就能改。
 * 欄位本身跟見面設定共用（DateStoryTimeSettings、DateStoryExtras 的標題／大綱／開場白、DatePresetChoices），
 * 存的位置也一樣：沒有進行中的故事就是下一場的（角色卡上的 dateNextTitle／dateNextStoryTime／dateScenario），開故事時帶進去。
 */

const Card: React.FC<{ title: string; defaultOpen?: boolean; children: React.ReactNode; testId?: string }> = ({ title, children, testId }) => (
    <section className="bg-white rounded-2xl border border-slate-100 shadow-sm px-4 py-4" data-testid={testId}>
        <h3 className="text-xs font-bold text-slate-400 mb-2">{title}</h3>
        {children}
    </section>
);

/** 時間那塊沿用見面設定的元件，標題換成「本次故事時間」（放在外面，別每次重畫都換一個元件型別、把欄位的草稿洗掉） */
const TimeCard: React.FC<{ title: string; defaultOpen?: boolean; children: React.ReactNode }> = ({ children }) => (
    <Card title="本次故事時間" testId="date-scene-tune-time">{children}</Card>
);

interface Props {
    char: CharacterProfile;
    /** 入口現在選的那張票：直接見面不寫開場，開場白那塊要說一聲 */
    choice: DateEntryChoice;
    onBack: () => void;
    /** 去完整的見面設定（匯入、複製、匯出、刪除預設，和其他設定） */
    onOpenSettings: () => void;
}

const DateSceneTunePage: React.FC<Props> = ({ char, choice, onBack, onOpenSettings }) => {
    const { updateCharacter: updateCharacterRaw, updateLine, addToast, userProfileBase, openApp, registerBackHandler } = useOS();
    // char 是這場那條線的視圖：大綱、下一場的時間跟著線走，寫回那條線（別張身份卡的見面以前會寫到主線去）
    const updateCharacter = (id: string, patch: Partial<CharacterProfile>) => (id === char.id ? updateLine(char, patch) : updateCharacterRaw(id, patch));
    const presets = useMeetingPresets();
    const [managingPresetId, setManagingPresetId] = useState<string | null>(null);

    // 進行中的故事（入口一般沒有；有的話大綱、時間改的是那場的，跟見面設定同一套）
    const [story, setStory] = useState<DateStory | null>(null);
    useEffect(() => {
        let cancelled = false;
        const load = () => { loadActiveDateStory(char).then(next => { if (!cancelled) setStory(next); }).catch(() => {}); };
        load();
        window.addEventListener(DATE_STORY_UPDATED_EVENT, load);
        return () => { cancelled = true; window.removeEventListener(DATE_STORY_UPDATED_EVENT, load); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [char.id, char.activeDateStoryId]);

    // 手機的返回：預設的條目頁開著時交給它自己（它會註冊自己的），關掉後再接回來
    const backRef = useRef(onBack);
    backRef.current = onBack;
    useEffect(() => {
        if (managingPresetId) return;
        return registerBackHandler(() => { backRef.current(); return true; });
    }, [registerBackHandler, managingPresetId]);

    const activePresetId = resolveDatePresetId(char, userProfileBase, id => presets.some(p => p.id === id));
    const activePreset = presets.find(p => p.id === activePresetId);
    const nowUsing = activePreset ? activePreset.name : `內建規則（${builtinStyleSummary(char)}）`;
    const sourceNote = choice === 'direct'
        ? '這次選了「直接見面」：不寫開場，你先開口，開場白這次用不到。'
        : undefined;

    return (
        <div className="relative h-full w-full bg-slate-50 flex flex-col" data-testid="date-scene-tune">
            <div className="min-h-16 flex items-center justify-between px-4 pb-2 border-b border-slate-200 bg-white shrink-0 z-20" style={{ paddingTop: 'max(0.5rem, var(--safe-top))' }}>
                <button onClick={onBack} className="p-2 -ml-2 text-slate-600 active:scale-95 transition-transform" aria-label="返回" data-testid="date-scene-tune-back">
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                </button>
                <div className="min-w-0 text-center">
                    <div className="font-bold text-slate-700">場景與微調</div>
                    <div className="text-[10px] text-slate-400 truncate">{char.name} · {story ? '這場故事' : '下一場故事'}</div>
                </div>
                <div className="w-8"></div>
            </div>
            <div className="flex-1 overflow-y-auto p-5 space-y-5" style={{ paddingBottom: 'calc(var(--safe-bottom) + 2rem)' }}>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                    {story
                        ? '有一場故事還在進行，這裡改的是那一場。'
                        : '這裡改的是下一場故事，按「確認進入」開始時帶進去；開始之後在見面右上的選單「見面設定」也能改。'}
                </p>

                <Card title={story ? '這場的標題' : '這次見面的標題'} testId="date-scene-tune-title">
                    <DateTitleField char={char} story={story} updateCharacter={updateCharacter} addToast={addToast} />
                </Card>

                <DateStoryTimeSettings char={char} story={story} updateCharacter={updateCharacter} addToast={addToast}
                    Section={TimeCard} />

                <Card title="場景大綱" testId="date-scene-tune-scenario">
                    <DateScenarioField char={char} story={story} updateCharacter={updateCharacter} addToast={addToast} />
                </Card>

                <Card title="開場白" testId="date-scene-tune-greetings">
                    <DateGreetingsField char={char} updateCharacter={updateCharacter} sourceNote={sourceNote} />
                </Card>

                <Card title="目前用的預設" testId="date-scene-tune-preset">
                    <div className="mb-3 rounded-xl bg-primary/5 border border-primary/20 px-3 py-2.5" data-testid="date-scene-tune-now">
                        <div className="text-[10px] font-bold text-primary/70">這次見面用</div>
                        <div className="text-sm font-bold text-primary truncate">{nowUsing}</div>
                    </div>
                    <p className="text-[11px] text-slate-400 mb-3 leading-relaxed">點一下就換，選哪份是{char.name}自己的；「管理」打開那份的條目。用自訂預設時，內建的文風與敘事不生效，大綱填進預設的「場景」位置。</p>
                    <DatePresetChoices char={char} presets={presets} onManage={setManagingPresetId} />
                    <button type="button" onClick={onOpenSettings} className="mt-3 w-full py-2 text-[12px] font-bold text-slate-500" data-testid="date-scene-tune-settings">匯入、複製、匯出預設，改內建文風 → 見面設定 ›</button>
                    <button type="button" onClick={() => openApp(AppID.Presets)} className="w-full py-2 text-[12px] font-bold text-slate-500">到「預設」App 設場景預設 ›</button>
                </Card>

                <Card title={story ? '這一場用的模型' : '這次用的模型'} testId="date-scene-tune-api">
                    <DateApiPicker char={char} story={story} where="场景与微调" />
                </Card>
            </div>
            {managingPresetId && <MeetingPresetManager presetId={managingPresetId} onClose={() => setManagingPresetId(null)} />}
        </div>
    );
};

export default DateSceneTunePage;
