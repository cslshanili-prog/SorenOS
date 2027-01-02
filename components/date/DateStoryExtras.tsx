import React, { useEffect, useRef, useState } from 'react';
import ExpandableTextarea from '../common/ExpandableTextarea';
import type { CharacterProfile, DateStory } from '../../types';
import { patchDateStory } from '../../utils/dateStory';
import { describeLength } from '../../utils/dateExtras';
import { retitleStory } from './dateStoryListRun';
import { dateGreetingsOf, greetingsOf, greetingsPatch, makeGreetingId, mergeDateEdits } from '../../utils/greetings';

// 見面設定裡的標題、劇情大綱、開場白、回應字數四塊（標題、大綱、開場白也拆成元件給入口的「場景與微調」頁用，components/date/DateSceneTunePage.tsx）。內建規則和自訂預設都吃後三項：
// 大綱進預設的「場景」佔位（{{scenario}} 也讀它），字數蓋預設裡讀字數的 getglobalvar。
// 輸入先放草稿，點別處才存，免得每打一個字就寫一次 DB。

type Greeting = { id: string; text: string };

interface Props {
    char: CharacterProfile;
    updateCharacter: (id: string, patch: Partial<CharacterProfile>) => void;
    addToast: (message: string, type?: 'success' | 'error' | 'info') => void;
    Section: React.FC<{ title: string; defaultOpen?: boolean; children: React.ReactNode }>;
    /** 進行中的故事：有的話大綱改的是這場的，沒有就是下一場的 */
    story?: DateStory | null;
}

const toNumber = (value: string): number | undefined => {
    const n = Math.floor(Number(value));
    return value.trim() && Number.isFinite(n) && n > 0 ? n : undefined;
};

type FieldProps = Pick<Props, 'char' | 'updateCharacter' | 'addToast' | 'story'>;

/** 這場的標題（見面設定和入口的「場景與微調」共用）：有進行中的故事改這場的，沒有就是下一場的；留空照開始日期 */
export const DateTitleField: React.FC<FieldProps> = ({ char, updateCharacter, addToast, story }) => {
    const saved = (story ? story.title : char.dateNextTitle) || '';
    const [title, setTitle] = useState(saved);
    useEffect(() => { setTitle(saved); }, [char.id, story?.id]);

    const save = () => {
        const next = title.trim();
        if (next === saved) return;
        if (story) void retitleStory(story.id, next);
        else updateCharacter(char.id, { dateNextTitle: next || undefined });
        addToast(next ? '標題已保存' : '標題已清空，會用開始日期', 'success');
    };
    // iPhone 上打完字直接按返回，輸入框不會先失焦：離開這頁時還沒存的補存一次
    const saveRef = useRef(save);
    saveRef.current = save;
    useEffect(() => () => saveRef.current(), []);

    return (
        <>
            <input
                value={title}
                onChange={e => setTitle(e.target.value)}
                onBlur={save}
                onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur(); }}
                placeholder="留空就用開始日期"
                aria-label="這場見面的標題"
                data-testid="date-story-title-input"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 focus:outline-none focus:ring-1 focus:ring-primary/30"
            />
            <p className="text-[10px] text-slate-300 mt-1">見面記錄裡就用這個名字，點別處會自動保存；之後在見面記錄也能再改。</p>
        </>
    );
};

/** 劇情大綱（見面設定和入口的「場景與微調」共用）：有進行中的故事改這場的，沒有就是下一場的 */
export const DateScenarioField: React.FC<FieldProps> = ({ char, updateCharacter, addToast, story }) => {
    const savedScenario = story ? (story.scenario || '') : (char.dateScenario || '');
    const [scenario, setScenario] = useState(savedScenario);
    // 換了故事（開新的、完結）就跟著換
    useEffect(() => { setScenario(savedScenario); }, [char.id, story?.id]);

    const saveScenario = (value: string = scenario) => {
        const trimmed = value.trim();
        if (trimmed === savedScenario) return;
        if (story) void patchDateStory(story.id, { scenario: trimmed || undefined });
        else updateCharacter(char.id, { dateScenario: trimmed || undefined });
        addToast(trimmed ? '劇情大綱已保存' : '劇情大綱已清空', 'success');
    };

    return (
        <>
            <p className="text-[11px] text-slate-400 mt-1 mb-3 leading-relaxed">
                {story ? '這場故事' : '下一場故事'}想往哪走：地點、背景、正在發生的事。角色會照著方向寫，細節自己發揮。用自訂預設時填進預設的「場景」位置。
                {!story && ' 開新故事時會帶進那場故事裡。'}
            </p>
            <ExpandableTextarea title="劇情大綱" onCommit={v => saveScenario(v)}
                value={scenario}
                onChange={v => setScenario(v)}
                onBlur={() => saveScenario()}
                rows={5}
                placeholder="例：雨夜，兩人被困在打烊的書店裡，{{char}}其實早就認出了{{user}}……"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 leading-relaxed focus:outline-none focus:ring-1 focus:ring-primary/30 resize-y"
            />
            <p className="text-[10px] text-slate-300 mt-1">點別處會自動保存；清空就不帶大綱。</p>
        </>
    );
};

/** 開場白（勾了見面的那幾段）＋預設開場（模型寫／用開場白）。見面設定和入口的「場景與微調」共用 */
export const DateGreetingsField: React.FC<Pick<Props, 'char' | 'updateCharacter'> & {
    /** 這一次用不到開場白時的說明（例如入口選了直接見面），會壓在「預設開場」下面 */
    sourceNote?: string;
}> = ({ char, updateCharacter, sourceNote }) => {
    // 只看得到勾了見面的那幾段（整份清單在神經鏈接編輯頁，utils/greetings.ts）
    const [greetings, setGreetings] = useState<Greeting[]>(dateGreetingsOf(char));
    useEffect(() => { setGreetings(dateGreetingsOf(char)); }, [char.id]);

    const saveGreetings = (next: Greeting[]) => {
        const cleaned = next.map(g => ({ ...g, text: g.text.trim() })).filter(g => g.text);
        const before = JSON.stringify(dateGreetingsOf(char).map(g => ({ id: g.id, text: g.text })));
        if (JSON.stringify(cleaned.map(g => ({ id: g.id, text: g.text }))) === before) return;
        updateCharacter(char.id, {
            ...greetingsPatch(mergeDateEdits(greetingsOf(char), cleaned)),
            // 見面的開場白都刪光了就退回讓模型寫
            ...(cleaned.length ? {} : { dateOpeningSource: undefined }),
        });
    };
    const editGreeting = (id: string, text: string) => setGreetings(list => list.map(g => (g.id === id ? { ...g, text } : g)));
    const addGreeting = () => setGreetings(list => [...list, { id: makeGreetingId(), text: '' }]);
    const removeGreeting = (id: string) => {
        const next = greetings.filter(g => g.id !== id);
        setGreetings(next);
        saveGreetings(next);
    };
    const hasGreetings = greetings.some(g => g.text.trim());
    const openingSource = char.dateOpeningSource || 'generate';

    return (
        <>
            <p className="text-[11px] text-slate-400 mt-1 mb-3 leading-relaxed">寫好幾段開場，感知頁可以選「用開場白」，每次隨機挑一段，重新感知就換一段。可以用 {'{{char}}'}、{'{{user}}'}。赴約那次還是讓模型寫，才接得上邀約。這裡列的是角色開場白裡勾了「見面」的那幾段（整份在神經鏈接的角色編輯頁），在這裡新增的會自動勾見面。</p>
            <div className="space-y-3">
                {greetings.map((g, i) => (
                    <div key={g.id} className="relative">
                        <div className="flex items-center justify-between mb-1">
                            <span className="text-[11px] font-bold text-slate-500">開場白 {i + 1}</span>
                            <button onClick={() => removeGreeting(g.id)} aria-label={`刪除開場白 ${i + 1}`} className="text-[11px] text-slate-300 hover:text-red-400">刪除</button>
                        </div>
                        <ExpandableTextarea title="開場白" onCommit={v => saveGreetings(greetings.map(x => (x.id === g.id ? { ...x, text: v } : x)))}
                            value={g.text}
                            onChange={v => editGreeting(g.id, v)}
                            onBlur={() => saveGreetings(greetings)}
                            rows={4}
                            className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 leading-relaxed focus:outline-none focus:ring-1 focus:ring-primary/30 resize-y"
                        />
                    </div>
                ))}
            </div>
            <button onClick={addGreeting} className="mt-3 w-full py-2.5 border border-dashed border-primary/40 text-primary text-sm font-bold rounded-xl active:scale-95">+ 新增開場白</button>
            {hasGreetings && (
                <div className="mt-4 flex items-center justify-between gap-3">
                    <span className="text-[11px] text-slate-500 font-bold">預設開場</span>
                    <div role="radiogroup" aria-label="預設開場" className="flex rounded-full bg-slate-100 p-1 text-xs">
                        {([['generate', '模型寫'], ['greeting', '用開場白']] as const).map(([value, label]) => (
                            <button key={value} role="radio" aria-checked={openingSource === value}
                                onClick={() => updateCharacter(char.id, { dateOpeningSource: value })}
                                className={`rounded-full px-3 py-1 transition ${openingSource === value ? 'bg-white text-primary font-bold shadow-sm' : 'text-slate-400'}`}>
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
            )}
            {sourceNote && <p className="text-[10px] text-amber-600 mt-2 leading-relaxed" data-testid="date-greetings-source-note">{sourceNote}</p>}
        </>
    );
};

const DateStoryExtras: React.FC<Props> = ({ char, updateCharacter, addToast, Section, story }) => {
    const [minDraft, setMinDraft] = useState(char.dateResponseLength?.min ? String(char.dateResponseLength.min) : '');
    const [maxDraft, setMaxDraft] = useState(char.dateResponseLength?.max ? String(char.dateResponseLength.max) : '');
    useEffect(() => {
        setMinDraft(char.dateResponseLength?.min ? String(char.dateResponseLength.min) : '');
        setMaxDraft(char.dateResponseLength?.max ? String(char.dateResponseLength.max) : '');
    }, [char.id]);

    const saveLength = () => {
        const min = toNumber(minDraft);
        const max = toNumber(maxDraft);
        const prev = char.dateResponseLength || {};
        if (min === prev.min && max === prev.max) return;
        updateCharacter(char.id, { dateResponseLength: min || max ? { ...(min ? { min } : {}), ...(max ? { max } : {}) } : undefined });
    };
    const lengthPreview = describeLength({ min: toNumber(minDraft), max: toNumber(maxDraft) });

    return (
        <>
            <Section title="標題 (Title)">
                <DateTitleField char={char} updateCharacter={updateCharacter} addToast={addToast} story={story} />
            </Section>

            <Section title="劇情大綱 (Scenario)">
                <DateScenarioField char={char} updateCharacter={updateCharacter} addToast={addToast} story={story} />
            </Section>

            <Section title="開場白 (Greetings)">
                <DateGreetingsField char={char} updateCharacter={updateCharacter} />
            </Section>

            <Section title="回應字數 (Length)">
                <p className="text-[11px] text-slate-400 mt-1 mb-3 leading-relaxed">每輪正文大概寫多長，只填一邊也可以。自訂預設裡有讀字數的變數（像「字数总要求」）就直接蓋過去，沒有才另外補一句。</p>
                <div className="flex items-center gap-2">
                    <input type="number" inputMode="numeric" min={1} value={minDraft} onChange={e => setMinDraft(e.target.value)} onBlur={saveLength} placeholder="最少" aria-label="最少字數"
                        className="w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 focus:outline-none focus:ring-1 focus:ring-primary/30" />
                    <span className="text-slate-300">–</span>
                    <input type="number" inputMode="numeric" min={1} value={maxDraft} onChange={e => setMaxDraft(e.target.value)} onBlur={saveLength} placeholder="最多" aria-label="最多字數"
                        className="w-0 flex-1 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 focus:outline-none focus:ring-1 focus:ring-primary/30" />
                    <span className="text-xs text-slate-400">字</span>
                </div>
                <p className="text-[10px] text-slate-300 mt-1">{lengthPreview ? `會跟模型說：大約 ${lengthPreview}` : '不填就不限制'}</p>
            </Section>
        </>
    );
};

export default DateStoryExtras;
