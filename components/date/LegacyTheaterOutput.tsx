/**
 * 從劇情搬進見面的舊段落（plans/meeting-merge.md 第 8 節、第 6 批）照劇情原本的面板畫：
 * 正文、這一幕、幕後與餘波、世界線、幕間頻道、下一步可以這樣寫、雙向關係、好感度紀錄。
 * 原本是劇情頁（StoryTheaterSession）的 StoryOutput，劇情退場時搬過來；解析在 utils/storyDisplayParse.ts。
 * 送給模型時不送這些面板（utils/legacyTheaterMeta.ts 的 legacyTheaterBody），這裡只管畫。
 */

import React from 'react';
import { ArrowBendDownRight, Broadcast, CaretDown, ChatCircleDots, Clock, Eye, EyeSlash, FilmSlate, HeartStraight, Key, MapPin } from '@phosphor-icons/react';
import type { Message } from '../../types';
import { parseStoryDisplayBlocks } from '../../utils/storyDisplayParse';
import { equalsAnyScript, scriptKey } from '../../utils/scriptKey';
import { legacyTheaterOf } from '../../utils/legacyTheaterMeta';

/** 劇情那頭記的「本輪 U→C 關係變化」 */
interface StoryAffinityInput {
    characterId?: string;
    characterName?: string;
    delta: number;
    reason: string;
    awareness?: 'noticed' | 'unnoticed';
    userKey?: string;
    userName?: string;
}

/** 劇情那頭記的好感度紀錄（系統算的，-100～100 的原值） */
interface StoryLanded {
    characterId: string;
    characterName: string;
    userKey: string;
    userName: string;
    actual: number;
    change: number;
    stage: number;
}

const normalizeAffinityInput = (value: any): StoryAffinityInput | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const delta = Math.max(-100, Math.min(100, Math.round(Number(value.delta) || 0)));
    const reason = String(value.reason || '').trim().slice(0, 200);
    const awareness = value.awareness === 'noticed' ? 'noticed' : 'unnoticed';
    return delta !== 0 || reason ? {
        characterId: String(value.characterId || ''),
        characterName: String(value.characterName || '當前角色'),
        delta,
        reason,
        awareness,
        ...(typeof value.userKey === 'string' && value.userKey ? { userKey: value.userKey, userName: String(value.userName || '') } : {}),
    } : undefined;
};

interface DisplayLine { label?: string; value: string; }

const splitDisplayLines = (text: string): DisplayLine[] => text.split(/\n+/).map(row => row.trim()).filter(Boolean).map(row => {
    const match = row.match(/^([^：]{1,14})：(.*)$/);
    return match ? { label: match[1].trim(), value: match[2].trim() } : { value: row };
});

const LabeledRows: React.FC<{ lines: DisplayLine[] }> = ({ lines }) => <div className='divide-y divide-current/10'>
    {lines.map((line, index) => <div key={index} className='py-2.5 grid grid-cols-[76px_1fr] gap-3 items-start'>
        <span className='text-[9px] tracking-wide font-bold text-slate-400'>{line.label || '記錄'}</span>
        <span className='text-[12px] leading-6 whitespace-pre-wrap text-slate-700'>{line.value || '—'}</span>
    </div>)}
</div>;

const AFFINITY_DIMENSIONS = ['信任', '安全感', '佔有拉力', '情緒壓強', '修復意願'] as const;

const affinityNumber = (lines: DisplayLine[], labels: string[]): number | undefined => {
    const raw = lines.find(line => line.label && labels.some(label => equalsAnyScript(label, line.label!)))?.value;
    const value = Number(String(raw || '').match(/-?\d+/)?.[0]);
    return Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : undefined;
};

const StoryAffinityGroup: React.FC<{ group: DisplayGroup }> = ({ group }) => {
    const cToU = affinityNumber(group.lines, ['角色對你的溫度', '關係溫度']);
    const uToC = affinityNumber(group.lines, ['你對角色的溫度', '你的關係溫度']);
    const dimensions = AFFINITY_DIMENSIONS.map(label => ({ label, value: affinityNumber(group.lines, [label]) })).filter(item => item.value !== undefined);
    const compactLabels = new Set<string>(['角色對你的溫度', '關係溫度', '你對角色的溫度', '你的關係溫度', ...AFFINITY_DIMENSIONS].map(scriptKey));
    const notes = group.lines.filter(line => !compactLabels.has(scriptKey(line.label || '')));
    return <section className='py-4 first:pt-0'>
        <div className='text-[11px] font-bold text-rose-700'>{group.title || '主要角色'}{group.target ? ` ↔ ${group.target}` : ''}</div>
        {(cToU !== undefined || uToC !== undefined) && <div className='mt-2 grid grid-cols-2 gap-2'>
            <div className='rounded-xl bg-rose-50 px-3 py-2'><div className='text-[8px] font-bold text-rose-400'>{group.title || '角色'} → {group.target || '你'}</div><div className='mt-0.5 text-lg font-serif font-semibold text-rose-700'>{cToU ?? '—'}<span className='ml-1 text-[8px] font-sans text-rose-300'>/ 100</span></div></div>
            <div className='rounded-xl bg-violet-50 px-3 py-2'><div className='text-[8px] font-bold text-violet-400'>{group.target || '你'} → {group.title || '角色'}</div><div className='mt-0.5 text-lg font-serif font-semibold text-violet-700'>{uToC ?? '—'}<span className='ml-1 text-[8px] font-sans text-violet-300'>/ 100</span></div></div>
        </div>}
        {dimensions.length > 0 && <div className='mt-3 grid gap-2'>{dimensions.map(item => <div key={item.label} className='grid grid-cols-[56px_1fr_24px] items-center gap-2'><span className='text-[8px] font-bold text-slate-400'>{item.label}</span><span className='h-1.5 rounded-full bg-slate-200 overflow-hidden'><i className='block h-full rounded-full bg-gradient-to-r from-violet-300 to-rose-400' style={{ width: `${item.value}%` }} /></span><span className='text-[8px] text-right tabular-nums text-slate-400'>{item.value}</span></div>)}</div>}
        {notes.length > 0 && <div className='mt-3'><LabeledRows lines={notes} /></div>}
    </section>;
};

interface DisplayGroup { title: string; lines: DisplayLine[]; /** 好感度：這一段是對哪一位用戶側身份（好幾個你同場時才有） */ target?: string; }

const groupDisplayLines = (lines: DisplayLine[], anchorLabel: string, ignoredLabels: string[] = [], ignoredValues: string[] = []): DisplayGroup[] => {
    const ignoredLabelSet = new Set(ignoredLabels);
    const ignoredValueSet = new Set(ignoredValues);
    const groups: DisplayGroup[] = [];
    let current: DisplayGroup | null = null;
    for (const line of lines) {
        if (line.label === anchorLabel) {
            if (current && (current.title || current.lines.length > 0)) groups.push(current);
            current = { title: line.value, lines: [] };
            continue;
        }
        if (ignoredLabelSet.has(line.label || '') || ignoredValueSet.has(line.value)) continue;
        if (!current) current = { title: '', lines: [] };
        current.lines.push(line);
    }
    if (current && (current.title || current.lines.length > 0)) groups.push(current);
    return groups;
};

const mergeDisplayGroupsByTitle = (groups: DisplayGroup[]): DisplayGroup[] => groups.reduce<DisplayGroup[]>((result, group) => {
    const existing = group.title && result.find(item => item.title === group.title);
    if (existing) existing.lines.push(...group.lines);
    else result.push({ title: group.title, lines: [...group.lines] });
    return result;
}, []);

const StorySceneRelationships: React.FC<{ inputs: StoryAffinityInput[] }> = ({ inputs }) => <div className='mt-4 pt-4 border-t border-violet-100'>
    <div className='flex items-center gap-2 text-[9px] font-bold text-slate-400'><HeartStraight size={13} weight='fill' className='text-rose-400' />本輪 U→C 關係變化</div>
    <div className='mt-2 divide-y divide-rose-100'>{inputs.map((input, index) => {
        const characterName = input.characterName || '當前角色';
        const movement = input.delta > 0 ? '更靠近了一點' : input.delta < 0 ? '退遠了一點' : '有了新的變化';
        const noticed = input.awareness === 'noticed';
        return <div key={`${input.characterId || characterName}-${input.userKey || ''}-${index}`} className='py-2.5 flex items-start gap-3'><div className='min-w-0 flex-1'><div className='text-[10px] font-bold text-slate-600'>{input.userName || '你'} → {characterName}</div><p className='mt-1 text-[11px] leading-5 text-slate-600'>{input.userName || '你'}{movement}{input.reason ? `：${input.reason}` : '。'}</p></div><div className={`shrink-0 mt-0.5 inline-flex items-center gap-1 text-[8px] font-bold ${noticed ? 'text-violet-600' : 'text-slate-400'}`}>{noticed ? <Eye size={11} weight='fill' /> : <EyeSlash size={11} />}{characterName}【{noticed ? '已察覺！' : '未察覺'}】</div></div>;
    })}</div>
</div>;

/** 真實時間陪伴：這一段系統記下的好感度（plans/affinity.md 13.2；跟面板裡的分數同一份，這裡是 -100～100 的原值） */
const StoryLandedStrip: React.FC<{ landed: StoryLanded[] }> = ({ landed }) => <div className='flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-slate-400' data-testid='story-affinity-landed'>
    <span className='inline-flex items-center gap-1 font-bold text-rose-400'><HeartStraight size={11} weight='fill' />好感度紀錄</span>
    {landed.map(l => <span key={`${l.characterId}-${l.userKey}`}>{l.characterName} → {l.userName}：{l.actual > 0 ? '+' : ''}{l.actual.toFixed(1)}{l.change ? `（${l.change > 0 ? '+' : ''}${l.change.toFixed(1)}）` : ''}</span>)}
</div>;


const StoryOutput: React.FC<{ content: string; onChoose?: (text: string) => void; affinityInputs: StoryAffinityInput[]; landed?: StoryLanded[] }> = ({ content, onChoose, affinityInputs, landed }) => {
    const blocks = parseStoryDisplayBlocks(content);
    const relationshipSceneIndex = blocks.findIndex(block => block.kind === 'scene');
    const hasScene = relationshipSceneIndex >= 0;
    const relationship = affinityInputs.length > 0 ? <StorySceneRelationships inputs={affinityInputs} /> : null;
    const backstageIndex = blocks.findIndex(block => block.kind === 'backstage');
    const debtIndex = blocks.findIndex(block => block.kind === 'debts');
    const aftermathIndex = backstageIndex < 0 ? debtIndex : debtIndex < 0 ? backstageIndex : Math.min(backstageIndex, debtIndex);
    const backstageLines = backstageIndex >= 0 ? splitDisplayLines(blocks[backstageIndex].text) : [];
    const debtLines = debtIndex >= 0 ? splitDisplayLines(blocks[debtIndex].text) : [];
    const backstageGroups = mergeDisplayGroupsByTitle(groupDisplayLines(backstageLines, '主體', [], ['幕後暗格']));
    const debtGroups = groupDisplayLines(debtLines, '起因', ['鏡頭債'], ['鏡頭債', '鏡頭債 · 後果尚未到帳']);
    const hasTrueMonologue = backstageLines.some(line => equalsAnyScript(line.label ?? '', '心聲') || equalsAnyScript(line.label ?? '', '真正的獨白'));
    return <div className='space-y-6'>
        {!hasScene && relationship}
        {landed && landed.length > 0 && <StoryLandedStrip landed={landed} />}
        {blocks.map((block, index) => {
            const lines = splitDisplayLines(block.text);
            if (block.kind === 'story') return <p key={index} className='font-serif text-[15px] leading-8 text-slate-800 whitespace-pre-wrap'>{block.text}</p>;
            if (block.kind === 'scene') return <section key={index} className='py-4 border-y border-slate-300'>
                <div className='flex items-center gap-2 text-[9px] tracking-[.22em] uppercase font-bold text-violet-600'><FilmSlate size={14} weight='fill' />{block.title}</div>
                <div className='mt-3 grid grid-cols-2 gap-x-5 gap-y-3'>{lines.map((line, lineIndex) => <div key={lineIndex} className={equalsAnyScript(line.label ?? '', '場面') ? 'col-span-2' : ''}><div className='flex items-center gap-1 text-[9px] font-bold text-slate-400'>{equalsAnyScript(line.label ?? '', '時間') ? <Clock size={11} /> : equalsAnyScript(line.label ?? '', '地點') ? <MapPin size={11} /> : null}{line.label || '場景'}</div><div className='mt-1 text-[12px] leading-5 text-slate-700'>{line.value}</div></div>)}</div>
                {index === relationshipSceneIndex && relationship}
            </section>;
            if (block.kind === 'backstage' || block.kind === 'debts') {
                if (index !== aftermathIndex) return null;
                const countText = [backstageGroups.length > 0 ? `${backstageGroups.length} 位人物` : '', debtGroups.length > 0 ? `${debtGroups.length} 筆餘波` : ''].filter(Boolean).join(' · ');
                return <details key={index} className='group border-y border-violet-200'>
                    <summary className='list-none cursor-pointer py-3.5 flex items-center gap-3'><span className='w-8 h-8 rounded-full bg-violet-100 grid place-items-center text-violet-600'><Key size={15} weight='fill' /></span><span className='min-w-0 flex-1'><strong className='block text-xs text-slate-700'>幕後與餘波</strong><span className={`block mt-0.5 text-[9px] ${hasTrueMonologue ? 'text-violet-600 font-bold' : 'text-slate-400'}`}>{countText || '本輪沒有額外記錄'}{hasTrueMonologue ? ' · 真話掉落' : ''}</span></span><CaretDown size={13} className='text-violet-500 transition-transform group-open:rotate-180' /></summary>
                    <div className='pb-4 pl-11'>
                        {backstageGroups.length > 0 && <section><div className='pb-2 text-[9px] tracking-[.16em] font-bold text-violet-500'>幕後暗格</div><div className='divide-y divide-violet-100'>{backstageGroups.map((group, groupIndex) => <div key={`${group.title}-${groupIndex}`} className='py-3 first:pt-1'><div className='text-[10px] font-bold text-slate-700'>{group.title || `人物 ${groupIndex + 1}`}</div><LabeledRows lines={group.lines} /></div>)}</div></section>}
                        {debtGroups.length > 0 && <section className={backstageGroups.length > 0 ? 'mt-3 pt-4 border-t border-amber-200' : ''}><div className='pb-2 text-[9px] tracking-[.16em] font-bold text-amber-600'>尚未到帳</div><div className='divide-y divide-amber-100'>{debtGroups.map((group, groupIndex) => <div key={`${group.title}-${groupIndex}`} className='py-3 first:pt-1'><div className='flex items-start gap-2'><span className='mt-0.5 w-4 h-4 shrink-0 rounded-full bg-amber-100 text-amber-700 grid place-items-center text-[8px] font-bold'>{groupIndex + 1}</span><p className='text-[11px] leading-5 font-semibold text-slate-700'>{group.title || '未命名餘波'}</p></div><div className='ml-6'><LabeledRows lines={group.lines} /></div></div>)}</div></section>}
                    </div>
                </details>;
            }
            if (block.kind === 'worldline') return <section key={index} className='py-4 border-y border-violet-200'>
                <div className='flex items-center gap-2 text-[10px] font-bold text-violet-700'><Broadcast size={15} weight='fill' />世界線仍在鏡頭外前進</div>
                <div className='mt-4 ml-1 border-l border-violet-300'>{lines.map((line, lineIndex) => <div key={lineIndex} className='relative pl-5 pb-4 last:pb-0'><span className='absolute -left-1 top-1.5 w-2 h-2 rounded-full bg-violet-500 ring-4 ring-stone-100' /><div className='text-[9px] font-bold text-violet-500'>{line.label || `節點 ${lineIndex + 1}`}</div><div className='mt-1 text-[12px] leading-6 text-slate-700'>{line.value}</div></div>)}</div>
            </section>;
            if (block.kind === 'theater') {
                const theater = block.theater;
                return <details key={index} className='group border-y border-violet-200'>
                    <summary className='list-none cursor-pointer py-4 flex items-center gap-3'><span className='w-8 h-8 rounded-full bg-violet-100 text-violet-600 grid place-items-center'><ChatCircleDots size={16} weight='fill' /></span><span className='min-w-0 flex-1'><span className='block text-[9px] tracking-[.16em] font-bold text-violet-500'>幕間頻道</span><strong className='block mt-0.5 truncate text-sm font-semibold text-slate-700'>{theater?.title || block.title || '小劇場'}</strong></span><span className='shrink-0 text-[9px] text-slate-400'>{theater?.messages.length || 0} 條</span><CaretDown size={13} className='text-violet-500 transition-transform group-open:rotate-180' /></summary>
                    <div className='pb-5'>{theater?.system && <div className='ml-11 pl-3 border-l-2 border-violet-200 text-[10px] leading-5 text-slate-500'>{theater.system}</div>}
                    <div className='mt-4 space-y-3'>{(theater?.messages || []).map((message, messageIndex) => <div key={messageIndex} className={`flex ${message.side === 'right' ? 'justify-end' : 'justify-start'}`}><div className='max-w-[86%]'><div className={`mb-1 text-[8px] font-bold text-slate-400 ${message.side === 'right' ? 'text-right' : ''}`}>{message.name}</div><div className={`px-3 py-2 rounded-2xl text-[11px] leading-5 ${message.side === 'right' ? 'bg-violet-100 text-violet-900 rounded-br-sm' : 'bg-white border border-slate-200 text-slate-700 rounded-bl-sm'}`}>{message.text}</div></div></div>)}</div></div>
                </details>;
            }
            if (block.kind === 'choices') {
                const replies = lines.filter(line => equalsAnyScript(line.label ?? '', '推進') && line.value).map(line => line.value);
                const options = replies.length > 0 ? replies : lines.filter(line => line.value).map(line => line.value);
                return <section key={index} className='py-4 border-y border-slate-300'><div className='flex items-center gap-2 text-[10px] font-bold text-slate-600'><ArrowBendDownRight size={15} />下一步可以這樣寫</div><div className='mt-3 divide-y divide-slate-200'>{options.map((option, optionIndex) => <button key={optionIndex} onClick={() => onChoose?.(option)} className='w-full py-3 flex items-start gap-3 text-left'><span className='w-5 h-5 shrink-0 rounded-full bg-violet-100 text-violet-700 grid place-items-center text-[9px] font-bold'>{optionIndex + 1}</span><span className='text-[12px] leading-5 text-slate-700'>{option}</span></button>)}</div></section>;
            }
            if (block.kind === 'affinity') {
                // 好幾個你同場時每段多一行「對象」：拿出來當這一段的對象，不當成一般備註列
                const personGroups: DisplayGroup[] = groupDisplayLines(lines, '人物', ['角色 ID', '對象 ID']).map(group => {
                    const target = group.lines.find(line => equalsAnyScript(line.label ?? '', '對象'))?.value;
                    return target ? { ...group, target, lines: group.lines.filter(line => !equalsAnyScript(line.label ?? '', '對象')) } : group;
                });
                const groups: DisplayGroup[] = personGroups.length > 0 ? personGroups : [{ title: '主要角色', lines: lines.filter(line => !equalsAnyScript(line.label ?? '', '角色 ID')) }];
                const preview = groups.slice(0, 3).map(group => {
                    const cToU = affinityNumber(group.lines, ['角色對你的溫度', '關係溫度']);
                    const uToC = affinityNumber(group.lines, ['你對角色的溫度', '你的關係溫度']);
                    const you = group.target || '你';
                    return `${group.title}${cToU !== undefined ? `→${you} ${cToU}` : ''}${uToC !== undefined ? ` · ${you}→${group.title} ${uToC}` : ''}`;
                }).join(' · ');
                return <details key={index} className='group border-y border-rose-200'>
                    <summary className='list-none cursor-pointer py-3.5 flex items-center gap-3'><span className='w-8 h-8 rounded-full bg-rose-50 text-rose-500 grid place-items-center'><HeartStraight size={15} weight='fill' /></span><span className='min-w-0 flex-1'><strong className='block text-xs text-rose-700'>雙向關係 · {new Set(groups.map(group => group.title)).size} 位角色</strong><span className='block mt-0.5 truncate text-[9px] text-slate-400'>{preview || '展開查看逐角色溫度與關係維度'}</span></span><CaretDown size={13} className='text-rose-400 transition-transform group-open:rotate-180' /></summary>
                    <div className='pb-3 pl-11 divide-y divide-rose-100'>{groups.map((group, groupIndex) => <StoryAffinityGroup key={`${group.title}-${group.target || ''}-${groupIndex}`} group={group} />)}</div>
                </details>;
            }
            return <section key={index} className='pl-4 border-l-2 border-slate-300'><div className='text-[10px] font-bold text-slate-500'>{block.title || '附加信息'}</div><div className='mt-2'><LabeledRows lines={lines} /></div></section>;
        })}
    </div>;
};

/** 一則搬過來的舊劇情段落：自己帶淺色底（見面的底圖、深色主題上照樣看得清） */
const LegacyTheaterOutput: React.FC<{ message: Pick<Message, 'content' | 'metadata'>; onChoose?: (text: string) => void }> = ({ message, onChoose }) => {
    const panel = legacyTheaterOf(message)?.panel;
    const inputs = Array.isArray(panel?.affinityInputs)
        ? (panel!.affinityInputs as unknown[]).map(normalizeAffinityInput).filter((v): v is StoryAffinityInput => !!v)
        : [];
    const landed = Array.isArray(panel?.landed) ? panel!.landed as StoryLanded[] : [];
    return <div className='rounded-2xl bg-stone-50/95 px-4 py-4 text-slate-800 shadow-sm' data-testid='legacy-theater-output'>
        <StoryOutput content={String(message.content || '')} onChoose={onChoose} affinityInputs={inputs} landed={landed} />
    </div>;
};

export default LegacyTheaterOutput;
