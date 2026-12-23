import type { ApiCallMeta } from '../../../utils/apiCallLog';
import { sceneBondNote } from '../../../utils/bond/scene';
import { personaNameForKey } from '../../../utils/userPersona';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { loadStoryActorContext, replaceStoryTheaterReply, STORY_REROLL_INSTRUCTION } from '../../../utils/storyTheaterReply';
import { bridgeStoryTime, storyTheaterClock, storyTimeNote, storyTimeOwner, storyTimeZoneOf } from '../../../utils/storyTheaterTime';
import StoryBridgePage, { type StoryBridgeRequest } from './StoryBridgePage';
import StoryPlayMemoryPage from './StoryPlayMemoryPage';
import StoryTimePage from './StoryTimePage';
import { aiJumpTarget, extractTimeJumpTags } from '../../../utils/timeJump';
import { theaterJumpsForMessages, theaterWithJump, theaterWithoutJumps } from '../../../utils/timeJumpRun';
import { formatCalendarClock } from '../../../utils/worldCalendar';
import { subscribePlayMemory, writePlayMemory } from './playMemoryRun';
import { PLAY_RECAP_AUTO_EVERY, playRecapApplies, playRecapAutoOn } from '../../../utils/storyPlayMemory';
import { buildStoryKnownPeopleNote } from '../../../utils/storyActorView';
import { applyCastTags, buildCastNote, buildHearsayPrompt, castAutoOf, castChangeLabel, castChangeNote, castChangeOf, extractCastTags, HEARSAY_PREFIX, lastRosterAfter, messageOnStage, offstageFor, onStageIds, returnKnowledgeOf, trailingMissed, undoCastChange, type CastActor, type CastChangeRecord } from '../../../utils/storyCast';
import { buildStoryActorBlock } from '../../../utils/storyActorContext';
import { mirrorIdsOf, mirrorKeyCharId, storyMirrorMetadata, storyMirrorTargets } from '../../../utils/storyMirror';
import { withLineFields } from '../../../utils/chatLine';
import { currentStoryScores, settleStoryTurn, storySettleItems, writeStoryLanded, type StoryLanded } from '../../affinity/storySettleRun';
import { rollbackAffinityForMessages } from '../../../utils/affinity/store';
import { memoryLineLabelsFor } from '../../../utils/memoryPalace/lineLabels';
import { resolveUserProfileForChar } from '../../../utils/userPersona';
import { defaultWriterKeys, lastRecordedPresent, messageWriters, presenceChangeNote, presenceMetadata, presentStamps, resolveStoryPresence, resolveWriters, storyPromptIdentityName, storyYouLabel } from '../../../utils/storyPresence';
import { Archive, ArrowBendDownRight, Brain, ArrowSquareOut, ArrowClockwise, ArrowLeft, Broadcast, CaretDown, CaretLeft, CaretRight, ChatCircleDots, Clock, Database, DownloadSimple, Eye, EyeSlash, FilmSlate, GearSix, HeartStraight, Key, MapPin, PaperPlaneTilt, PencilSimple, SlidersHorizontal, SpinnerGap, Trash, X } from '@phosphor-icons/react';
import { useOS } from '../../../context/OSContext';
import TokenImg from '../../os/TokenImg';
import ExpandableTextarea from '../../common/ExpandableTextarea';
import type { CharacterProfile, Message, StoryTheaterEntry, StoryTheaterMask, StoryTheaterPreset } from '../../../types';
import { DB } from '../../../utils/db';
import { trackEvent } from '../../../utils/analytics';
import { ContextBuilder } from '../../../utils/context';
import { safeResponseJson, extractContent } from '../../../utils/safeApi';
import {
    appendStoryAffinityInputs,
    appendStoryUserTurn,
    buildBareTheaterActorContext,
    buildStoryAffinityAwarenessReminder,
    buildStoryBackstageAftermathReminder,
    buildStoryActorMemoryEnvelope,
    buildStoryArchiveMemoryEnvelope,
    buildStoryMultiAffinityGuide,
    buildStoryIdentityGuard,
    buildStoryMiniTheaterReminder,
    buildStoryWorldbookScanMessages,
    buildTheaterPersonas,
    formatStoryHistoryText,
    buildTheaterWorldbookSlots,
    compileStoryPreset,
    prepareStoryGenerationSettings,
    reconcileStoryAffinityScores,
    dedupeTheaterWorldbooks,
    describeEmptyStoryCompletion,
    describeStoryApiError,
    estimateStoryTokens,
    formatActorRecentMessages,
    formatStoryTheaterExport,
    getActiveStoryMiniTheaterPrompt,
    getPendingStoryRetryInput,
    isStoryUserLastCompatibilityError,
    makeStoryTheaterId,
    makeStoryTheaterFileName,
    memoryTimestampForCharacter,
    parseStoryDisplayBlocks,
    REAL_COMPANION_MEMORY_GUARD,
    RELATIONSHIP_TEXTURE_GUIDE,
    buildStorySystemScoreNote,
    resolveStoryPresetDocument,
    selectStoryArchiveBatch,
    storyTheaterMemoryRecipientIds,
    storyTheaterThreadId,
    type StoryAffinityInput,
    type StoryAffinityUser,
    type StoryGenerationSettings,
} from '../../../utils/storyTheater';
import {
    getMemoryPalaceHighWaterMark,
    processMessageRange,
    retrieveMemories,
} from '../../../utils/memoryPalace/pipeline';
import { processNewMessagesWithAutoArchive } from '../../../utils/memoryPalace/autoArchive';
import { incrementDigestRound, runCognitiveDigestion } from '../../../utils/memoryPalace';
import StoryQuickPresetPanel from './StoryQuickPresetPanel';
import { StoryAppearanceButton } from './StoryTheaterTheme';
import { shareOrDownloadFile } from '../../../utils/shareExport';
import {
    buildStoryContinueInstruction,
    MEETING_CONTINUE_DISPLAY_TEXT,
} from '../../../utils/meetingContinue';
import { equalsAnyScript, scriptKey } from '../../../utils/scriptKey';
import { withGlobalWorldbooks } from '../../../utils/globalWorldbooks';
import { buildCompanionOpeningTask, companionScenarioNote, fromCompanionOf } from '../../../utils/companionToStory';
import { memoryLightOr } from '../../../utils/dateSummary';

interface Props {
    entry: StoryTheaterEntry;
    preset: StoryTheaterPreset;
    masks: StoryTheaterMask[];
    onBack: () => void;
    onEdit: () => void;
    onOpenVectorMemory?: () => void;
    onEntryChange: (entry: StoryTheaterEntry) => Promise<void> | void;
    /** 帶去陪伴（plans/story-to-companion.md） */
    onBringToCompanion?: (request: StoryBridgeRequest) => void;
}


const STORY_PAGE_SIZE = 10;

const StoryPagination: React.FC<{ page: number; pageCount: number; onChange: (page: number) => void; className?: string }> = ({ page, pageCount, onChange, className = '' }) => (
    <nav className={`${className} py-2 border-y border-slate-200 flex items-center justify-between`}>
        <button disabled={page === 0} onClick={() => onChange(Math.max(0, page - 1))} className='w-9 h-9 rounded-full grid place-items-center disabled:opacity-20' aria-label='更早一頁'><CaretLeft size={17} /></button>
        <div className='text-center'><div className='text-[10px] font-bold text-slate-600'>第 {page + 1} / {pageCount} 頁</div><div className='mt-0.5 text-[9px] text-slate-400'>每頁最多 {STORY_PAGE_SIZE} 條內容</div></div>
        <button disabled={page >= pageCount - 1} onClick={() => onChange(Math.min(pageCount - 1, page + 1))} className='w-9 h-9 rounded-full grid place-items-center disabled:opacity-20' aria-label='更新一頁'><CaretRight size={17} /></button>
    </nav>
);

const normalizeAffinityInput = (value: any, actor?: CharacterProfile): StoryAffinityInput | undefined => {
    if (!value || typeof value !== 'object') return undefined;
    const delta = Math.max(-100, Math.min(100, Math.round(Number(value.delta) || 0)));
    const reason = String(value.reason || '').trim().slice(0, 200);
    const awareness = value.awareness === 'noticed' ? 'noticed' : 'unnoticed';
    return delta !== 0 || reason ? {
        characterId: String(value.characterId || actor?.id || ''),
        characterName: String(value.characterName || actor?.name || '當前角色'),
        delta,
        reason,
        awareness,
        // 好幾個你同場時：這條是哪一個你的
        ...(typeof value.userKey === 'string' && value.userKey ? { userKey: value.userKey, userName: String(value.userName || '') } : {}),
    } : undefined;
};

const affinityInputsFromMessage = (message: Message | undefined, actors: CharacterProfile[]): StoryAffinityInput[] => {
    const values = message?.metadata?.theaterAffinityInputs;
    if (Array.isArray(values)) return values
        .map(value => normalizeAffinityInput(value, actors.find(actor => actor.id === value?.characterId)))
        .filter((value): value is StoryAffinityInput => Boolean(value));
    const legacy = normalizeAffinityInput(message?.metadata?.theaterAffinityInput, actors[0]);
    return legacy ? [legacy] : [];
};

interface AffinityDraft { delta: number; reason: string; awareness: 'noticed' | 'unnoticed'; }
const EMPTY_AFFINITY_DRAFT: AffinityDraft = { delta: 0, reason: '', awareness: 'unnoticed' };
const affinityDraftKey = (actorId: string, userKey?: string): string => userKey ? `${actorId}|${userKey}` : actorId;

const mirrorArchived = (message: Message, entry: StoryTheaterEntry): boolean => {
    if (!entry.writesToCharacterMemory) return message.metadata?.theaterArchived === true;
    // 鏡像以「線」為鍵（utils/storyMirror.ts）；記憶宮殿的水位一個角色只有一條
    const mirrorIds = message.metadata?.theaterMirrorIds as Record<string, number> | undefined;
    const mirrorKeys = Object.keys(mirrorIds || {});
    if (!mirrorIds || mirrorKeys.length === 0) return false;
    return mirrorKeys.every(key => {
        const mirrorId = Number(mirrorIds[key] || 0);
        return mirrorId > 0 && mirrorId <= getMemoryPalaceHighWaterMark(mirrorKeyCharId(key));
    });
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

const landedOf = (message: Message): StoryLanded[] => Array.isArray(message.metadata?.theaterAffinityLanded) ? message.metadata!.theaterAffinityLanded as StoryLanded[] : [];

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

const StoryTheaterSession: React.FC<Props> = ({ entry, preset, masks, onBack, onEdit, onOpenVectorMemory, onEntryChange, onBringToCompanion }) => {
    const { characters, userProfile, userProfileBase, apiConfig, memoryPalaceConfig, remoteVectorConfig, updateCharacter, addToast, personaLinesEnabled } = useOS();
    const [showBridge, setShowBridge] = useState(false);
    const [showPlayMemory, setShowPlayMemory] = useState(false);
    const [showTime, setShowTime] = useState(false);
    const [playStatus, setPlayStatus] = useState('');
    const threadId = storyTheaterThreadId(entry.id);
    const actors = useMemo(() => characters.filter(char => entry.characterIds.includes(char.id)), [characters, entry.characterIds]);
    const sceneActorNames = useMemo(() => actors.map(a => a.name), [actors]);
    const memoryActors = useMemo(() => {
        const recipientIds = new Set(storyTheaterMemoryRecipientIds(entry));
        return characters.filter(char => recipientIds.has(char.id));
    }, [characters, entry]);
    // 劇情裡的人可以來去（plans/story-cast-flow.md）：現在在場的演員；全員在場時就是 actors
    const entryRef = useRef(entry);
    entryRef.current = entry;
    const castActors = useMemo<CastActor[]>(() => actors.map(a => ({ id: a.id, name: a.name, aliases: a.aliases })), [actors]);
    const castNames = useMemo(() => new Map(actors.map(a => [a.id, a.name])), [actors]);
    const stageActorsFor = useCallback((ids: string[] | undefined): CharacterProfile[] => {
        if (!ids) return actors;
        const stage = actors.filter(a => ids.includes(a.id));
        return stage.length > 0 ? stage : actors;
    }, [actors]);
    const liveStageActors = useMemo(() => stageActorsFor(onStageIds(entry)), [entry, stageActorsFor]);
    const liveOnStage = useMemo(() => liveStageActors.map(a => a.id), [liveStageActors]);
    // 故事裡的時間（plans/story-time.md）：時區、曆法照第一位演員
    const timeZoneInfo = useMemo(() => storyTimeZoneOf(storyTimeOwner(entry, characters)), [characters, entry]);
    // 在場的你（好幾個、或旁觀）：一律從 utils/storyPresence.ts 拿，別直接讀 entry.mask
    const present = useMemo(() => resolveStoryPresence(entry, userProfileBase, characters, masks), [characters, entry, masks, userProfileBase]);
    const lurking = present.length === 0;
    const youLabel = storyYouLabel(present);
    const promptIdentityName = storyPromptIdentityName(present);
    // 從陪伴轉過來的（plans/companion-to-story.md）：第一幕接著見面那一刻、每輪前提多一段
    const fromCompanion = useMemo(() => fromCompanionOf(entry), [entry]);
    const companionNames = useMemo(() => fromCompanion ? {
        char: castNames.get(fromCompanion.charId) || 'TA',
        user: promptIdentityName,
        joiners: fromCompanion.joinerIds.flatMap(id => { const name = castNames.get(id); return name ? [name] : []; }),
        title: entry.title,
    } : null, [castNames, entry.title, fromCompanion, promptIdentityName]);
    // 記憶信封、歸檔、匯出這些只要一個稱呼的地方：一位照他的名字（跟以前一樣），好幾位用頓號接，旁觀是「作者」
    const identityLabel = present.length === 1 ? present[0].name : promptIdentityName;
    const identityNames = useMemo(() => present.map(item => item.name), [present]);
    const presentCharacterIds = useMemo(() => present.flatMap(item => item.characterId ? [item.characterId] : []), [present]);
    // 「這段是誰」：在場兩位以上才用得到；沒點過就照上一段（utils/storyPresence.ts 的 defaultWriterKeys）
    const [writerKeys, setWriterKeys] = useState<string[] | null>(null);
    // 好感度裡的 U：用戶側在場的每一位。兩位以上時每位角色對每一位各一格（plans/story-multi-persona.md 第 4 批）
    const affinityUsers = useMemo<StoryAffinityUser[]>(() => present.map(item => ({ key: item.key, name: item.name })), [present]);
    const multiAffinity = affinityUsers.length >= 2;
    // 你寫的那一段標誰：只有一位在場、寫的也是他，照舊寫「你」；其他情況寫名字；旁觀時寫的是「作者」
    const writerLabel = (message: Pick<Message, 'metadata'>, suffix: string): string => {
        const writers = messageWriters(message);
        if (!writers) return `你${suffix}`;
        if (writers.length === 0) return `作者${suffix}`;
        if (present.length === 1 && writers.length === 1 && writers[0].key === present[0].key) return `你${suffix}`;
        return `${writers.map(writer => writer.name).join('、')}${suffix}`;
    };
    const effectivePreset = useMemo<StoryTheaterPreset>(() => ({
        ...preset,
        document: resolveStoryPresetDocument(preset, entry.presetOverride),
    }), [entry.presetOverride, preset]);
    const activeMiniTheater = useMemo(() => getActiveStoryMiniTheaterPrompt(effectivePreset.document), [effectivePreset.document]);
    // 旁觀時沒有 U，好感度那套整個不跑
    const affinityEnabled = useMemo(() => !lurking && effectivePreset.document.prompts.some(prompt => prompt.id === 'nmj-v65-affinity-control' && prompt.enabled), [effectivePreset.document, lurking]);
    const selectedBooks = useMemo(() => dedupeTheaterWorldbooks(actors).filter(book => entry.selectedWorldbookIds.includes(book.id)), [actors, entry.selectedWorldbookIds]);
    const [messages, setMessages] = useState<Message[]>([]);
    const [messagesLoaded, setMessagesLoaded] = useState(false);
    const [input, setInput] = useState('');
    const [sending, setSending] = useState(false);
    const [memoryStatus, setMemoryStatus] = useState('');
    const [contextTokens, setContextTokens] = useState(0);
    const [contextTokensExact, setContextTokensExact] = useState(false);
    const [showAffinityInput, setShowAffinityInput] = useState(false);
    const [affinityDrafts, setAffinityDrafts] = useState<Record<string, AffinityDraft>>({});
    const [selectedAffinityActorId, setSelectedAffinityActorId] = useState('');
    // 好幾個你同場時：這條關係備註是哪一個你的（沒點過就是第一位）
    const [selectedAffinityUserKey, setSelectedAffinityUserKey] = useState('');
    const [messagePage, setMessagePage] = useState(0);
    const [expandedArchivedIds, setExpandedArchivedIds] = useState<Set<number>>(() => new Set());
    const [exporting, setExporting] = useState(false);
    const [showQuickPreset, setShowQuickPreset] = useState(false);
    const [rerollingId, setRerollingId] = useState<number | null>(null);
    const [messageMenu, setMessageMenu] = useState<Message | null>(null);
    const [editingMessage, setEditingMessage] = useState<Message | null>(null);
    const [deletingMessage, setDeletingMessage] = useState<Message | null>(null);
    const [editDraft, setEditDraft] = useState('');
    const [mutatingMessage, setMutatingMessage] = useState(false);
    // React state does not update synchronously. A rapid double tap can enter send()
    // twice before `sending` re-renders the disabled button, creating two billable
    // completions. Keep the state for UI only and use this ref as the real mutex.
    const sendLock = useRef(false);
    const archiveLock = useRef(false);
    const bottomRef = useRef<HTMLDivElement>(null);
    const longPressTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const longPressOrigin = useRef<{ x: number; y: number } | null>(null);

    const loadMessages = useCallback(async () => {
        const rows = await DB.getMessagesByCharId(threadId, true);
        setMessages(rows.filter(message => message.metadata?.source === 'story_theater').sort((a, b) => a.id - b.id));
        setMessagesLoaded(true);
    }, [threadId]);

    useEffect(() => { void loadMessages(); }, [loadMessages]);
    useEffect(() => {
        setContextTokens(0);
        setContextTokensExact(false);
        setShowAffinityInput(false);
        setAffinityDrafts({});
        setSelectedAffinityActorId('');
        setExpandedArchivedIds(new Set());
        setMessageMenu(null);
        setEditingMessage(null);
        setDeletingMessage(null);
    }, [entry.id]);
    // 草稿的鍵：只有一個你時就是角色 id（跟以前一樣）；好幾個你同場時是「角色|哪一個你」
    const patchAffinityDraft = useCallback((draftKey: string, patch: Partial<AffinityDraft>) => {
        setAffinityDrafts(current => ({
            ...current,
            [draftKey]: { ...(current[draftKey] || EMPTY_AFFINITY_DRAFT), ...patch },
        }));
    }, []);
    const cancelLongPress = useCallback(() => {
        if (longPressTimer.current) clearTimeout(longPressTimer.current);
        longPressTimer.current = null;
        longPressOrigin.current = null;
    }, []);
    useEffect(() => () => cancelLongPress(), [cancelLongPress]);
    const beginLongPress = useCallback((message: Message, event: React.PointerEvent<HTMLElement>) => {
        if ((event.target as HTMLElement).closest('button, a, input, textarea, select, summary')) return;
        cancelLongPress();
        longPressOrigin.current = { x: event.clientX, y: event.clientY };
        longPressTimer.current = setTimeout(() => {
            setMessageMenu(message);
            longPressTimer.current = null;
            longPressOrigin.current = null;
        }, 520);
    }, [cancelLongPress]);
    const moveLongPress = useCallback((event: React.PointerEvent<HTMLElement>) => {
        const origin = longPressOrigin.current;
        if (origin && Math.hypot(event.clientX - origin.x, event.clientY - origin.y) > 10) cancelLongPress();
    }, [cancelLongPress]);
    const openMessageMenu = useCallback((message: Message, event?: React.MouseEvent<HTMLElement>) => {
        event?.preventDefault();
        if (event && (event.target as HTMLElement).closest('button, a, input, textarea, select, summary')) return;
        cancelLongPress();
        setMessageMenu(message);
    }, [cancelLongPress]);
    const pressHandlersFor = (message: Message) => ({
        onPointerDown: (event: React.PointerEvent<HTMLElement>) => beginLongPress(message, event),
        onPointerMove: moveLongPress,
        onPointerUp: cancelLongPress,
        onPointerCancel: cancelLongPress,
        onPointerLeave: cancelLongPress,
        onContextMenu: (event: React.MouseEvent<HTMLElement>) => openMessageMenu(message, event),
    });

    const relatedMessageIds = useCallback((message: Message): number[] => {
        return [...new Set([message.id, ...mirrorIdsOf(message)])];
    }, []);
    const saveMessageEdit = useCallback(async () => {
        if (!editingMessage || !editDraft.trim() || mutatingMessage) return;
        setMutatingMessage(true);
        try {
            await Promise.all(relatedMessageIds(editingMessage).map(id => DB.updateMessage(id, editDraft.trim())));
            await loadMessages();
            setEditingMessage(null);
            setEditDraft('');
            addToast(entry.writesToCharacterMemory ? '這一層和角色側鏡像記憶已同步修改' : '這一層已修改', 'success');
        } catch (error: any) {
            addToast(`修改失敗：${error?.message || error}`, 'error');
        } finally {
            setMutatingMessage(false);
        }
    }, [addToast, editDraft, editingMessage, entry.writesToCharacterMemory, loadMessages, mutatingMessage, relatedMessageIds]);
    const deleteStoryMessage = useCallback(async () => {
        if (!deletingMessage || mutatingMessage) return;
        setMutatingMessage(true);
        try {
            await DB.deleteMessages(relatedMessageIds(deletingMessage));
            void rollbackAffinityForMessages(null, [deletingMessage.id], 'message');
            // 這段帶來的時間跳轉一起撤回（plans/time-jump.md）
            const deadJumps = theaterJumpsForMessages(entryRef.current, [deletingMessage.id]).map(j => j.id);
            if (deadJumps.length) {
                const next = { ...theaterWithoutJumps(entryRef.current, deadJumps), updatedAt: Date.now() };
                entryRef.current = next;
                await onEntryChange(next);
            }
            await loadMessages();
            setDeletingMessage(null);
            addToast(entry.writesToCharacterMemory ? '這一層和角色側鏡像記憶已同步刪除' : '這一層已刪除', 'success');
        } catch (error: any) {
            addToast(`刪除失敗：${error?.message || error}`, 'error');
        } finally {
            setMutatingMessage(false);
        }
    }, [addToast, deletingMessage, entry.writesToCharacterMemory, loadMessages, mutatingMessage, relatedMessageIds]);
    useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages.length, sending]);
    const pageCount = Math.max(1, Math.ceil(messages.length / STORY_PAGE_SIZE));
    useEffect(() => { setMessagePage(Math.max(0, pageCount - 1)); }, [messages.length, pageCount]);
    const pageMessages = useMemo(() => messages.slice(messagePage * STORY_PAGE_SIZE, (messagePage + 1) * STORY_PAGE_SIZE), [messagePage, messages]);
    const pageArchivedIds = useMemo(() => pageMessages.filter(message => mirrorArchived(message, entry)).map(message => message.id), [entry, pageMessages]);
    const allPageArchivesExpanded = pageArchivedIds.length > 0 && pageArchivedIds.every(id => expandedArchivedIds.has(id));
    const togglePageArchives = useCallback(() => {
        setExpandedArchivedIds(current => {
            const next = new Set(current);
            if (pageArchivedIds.every(id => next.has(id))) pageArchivedIds.forEach(id => next.delete(id));
            else pageArchivedIds.forEach(id => next.add(id));
            return next;
        });
    }, [pageArchivedIds]);
    const setArchiveExpanded = useCallback((messageId: number, open: boolean) => {
        setExpandedArchivedIds(current => {
            if (current.has(messageId) === open) return current;
            const next = new Set(current);
            if (open) next.add(messageId);
            else next.delete(messageId);
            return next;
        });
    }, []);
    const storedTokenInfo = useMemo(() => {
        const source = [...messages].reverse().find(message => Number(message.metadata?.theaterPromptTokens) > 0);
        return source ? {
            count: Number(source.metadata.theaterPromptTokens),
            exact: source.metadata.theaterPromptTokensExact === true,
        } : { count: 0, exact: false };
    }, [messages]);
    const displayedTokenInfo = contextTokens > 0 ? { count: contextTokens, exact: contextTokensExact } : storedTokenInfo;

    const exportStory = useCallback(async () => {
        if (messages.length === 0 || exporting) {
            if (messages.length === 0) addToast('暫無可導出的劇情原文', 'info');
            return;
        }
        setExporting(true);
        try {
            const result = await shareOrDownloadFile({
                content: formatStoryTheaterExport(entry, identityLabel, sceneActorNames, messages),
                fileName: makeStoryTheaterFileName(entry.title),
                mimeType: 'text/plain;charset=utf-8',
                shareTitle: `${entry.title || '未命名劇情'}的完整原文`,
            });
            addToast(result === 'shared' ? '已打開分享面板' : '劇情原文已導出', 'success');
        } catch (error: any) {
            console.error('[StoryTheater] export failed', error);
            addToast(`劇情原文導出失敗：${error?.message || error}`, 'error');
        } finally {
            setExporting(false);
        }
    }, [addToast, entry, exporting, identityLabel, messages, sceneActorNames]);

    const callCompletion = useCallback(async (payload: Array<{ role: string; content: string }>, settings?: Partial<StoryGenerationSettings>, onPromptTokens?: (tokens: number) => void, stage: CharacterProfile[] = actors): Promise<string> => {
        const generationSettings = prepareStoryGenerationSettings(settings, entry.omitSamplingParams === true);
        // 羈絆的關係底線：在場的角色跟在場的你、角色跟角色之間的友情／親情線，貼在最後（plans/bond-batch1.md 2.2）
        const bondNote = sceneBondNote({
            chars: stage.map(a => ({ id: a.id, name: a.name })),
            users: present.flatMap(item => item.personaKey ? [{ key: item.personaKey, name: personaNameForKey(userProfileBase, item.personaKey) }] : []),
        });
        const messages = bondNote ? [...payload, { role: 'system', content: bondNote }] : payload;
        const response = await fetch(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
            body: JSON.stringify({ model: apiConfig.model, messages, stream: false, ...generationSettings }),
            __sullyMeta: { appId: 'date', appName: '見面', charId: actors.length === 1 ? actors[0].id : undefined, charName: sceneActorNames.join('、') || undefined, purpose: '劇情見面生成' },
        } as RequestInit & { __sullyMeta: ApiCallMeta });
        const data = await safeResponseJson(response);
        if (!response.ok) throw new Error(describeStoryApiError(response.status, data));
        const reportedPromptTokens = Number(data?.usage?.prompt_tokens);
        if (Number.isFinite(reportedPromptTokens) && reportedPromptTokens > 0) onPromptTokens?.(reportedPromptTokens);
        const content = extractContent(data).trim();
        if (!content) throw new Error(describeEmptyStoryCompletion(data));
        return content;
    }, [actors, apiConfig, entry.omitSamplingParams, present, sceneActorNames, userProfileBase]);

    /**
     * 存中央那則，並鏡像進演員的私聊紀錄（只有寫進角色記憶的劇情）。
     * 每個演員照自己認識的卡落線：認識、而且這一段在場的每條線各一份（utils/storyMirror.ts）。
     */
    const saveCentralAndMirrors = useCallback(async (
        role: 'user' | 'assistant',
        content: string,
        centralMetadata: Record<string, unknown> = {},
        scene: { storyMsgs: Message[]; writerKeys: string[]; onStage?: string[] } = { storyMsgs: [], writerKeys: [] },
    ): Promise<number> => {
        const now = Date.now();
        const centralId = await DB.saveMessage({ charId: threadId, role, type: 'text', content, timestamp: now, metadata: { source: 'story_theater', theaterId: entry.id, ...centralMetadata } });
        if (!entry.writesToCharacterMemory) return centralId;
        const presentPersonaKeys = present.flatMap(item => item.personaKey ? [item.personaKey] : []);
        const theaterMirrorIds: Record<string, number> = {};
        for (const rawActor of memoryActors) {
            // 這一段不在場的演員不收（離席的人記憶裡就真的沒有那段）；你演的角色照舊每段都收
            if (scene.onStage && entry.characterIds.includes(rawActor.id) && !scene.onStage.includes(rawActor.id) && !presentCharacterIds.includes(rawActor.id)) continue;
            const actor = withLineFields(userProfileBase, rawActor);
            for (const target of storyMirrorTargets({ actor, profileBase: userProfileBase, presentPersonaKeys, storyMsgs: scene.storyMsgs, role, writerKeys: scene.writerKeys })) {
                theaterMirrorIds[target.key] = await DB.saveMessage({
                    charId: actor.id,
                    ...(target.personaKey ? { personaKey: target.personaKey } : {}),
                    role,
                    type: 'text',
                    content,
                    timestamp: memoryTimestampForCharacter(entry, actor.id, now, storyTheaterClock(entryRef.current, timeZoneInfo, now)),
                    metadata: { source: 'story_theater_memory', theaterId: entry.id, theaterTitle: entry.title, theaterCentralId: centralId, ...storyMirrorMetadata(target) },
                });
            }
        }
        await DB.updateMessageMetadata(centralId, previous => ({ ...previous, theaterMirrorIds }));
        return centralId;
    }, [entry, memoryActors, present, presentCharacterIds, threadId, timeZoneInfo, userProfileBase]);

    /**
     * 每個演員的檔案塊。演員照自己認識的卡看在場的你（plans/story-multi-persona.md 第 2 批，口徑跟群聊同一套）：
     * 主看的那條線建檔案、帶那條線的最近聊天；其他認識的在場卡各補一段；不認識的照資料認人。
     * 記憶宮殿只有一份，召回一次，別條線的記憶照主看的線加標籤。
     */
    const buildActorContexts = useCallback(async (query: string, storyMsgs: Message[], stage: CharacterProfile[] = actors): Promise<string> => {
        const allBookIds = new Set(actors.flatMap(actor => withGlobalWorldbooks(actor.mountedWorldbooks).map(book => book.id)));
        const blocks: string[] = [];
        const presentPersonaKeys = present.flatMap(item => item.personaKey ? [item.personaKey] : []);
        const embedding = memoryPalaceConfig.embedding;
        for (const rawActor of stage) {
            if (!entry.carryCharacterMemory) {
                blocks.push(buildBareTheaterActorContext(rawActor));
                continue;
            }
            const limit = Math.max(0, Math.min(500, entry.characterContextLimits[rawActor.id] ?? 100));
            blocks.push(await buildStoryActorBlock({
                actor: rawActor,
                profileBase: userProfileBase,
                presentPersonaKeys,
                identityNames,
                identityLabel,
                lurking,
                storyMsgs,
                loadRecent: view => loadStoryActorContext(view, entry.id, limit),
                recall: async (view, recent, userName) => rawActor.memoryPalaceEnabled && embedding?.baseUrl && embedding?.apiKey
                    ? retrieveMemories(recent, rawActor.id, embedding, rawActor.activeBuffs?.[0]?.name, rawActor.personalityStyle || 'emotional', rawActor.ruminationTendency ?? 0.3, query, userName, remoteVectorConfig, rawActor.name, undefined, { lineLabels: memoryLineLabelsFor(view, userProfileBase) })
                    : '',
                buildCore: (view, profile, recalled) => ContextBuilder.buildCoreContext({ ...view, memoryPalaceInjection: recalled }, profile, true, recalled, {
                    skipUserProfile: true,
                    skipWorldbookIds: allBookIds,
                    headerOverride: `[劇情角色：${rawActor.name}]`,
                }, { skipTimeAwareness: true }),
                lineSections: (view, profile) => ContextBuilder.buildCoreSections(view, profile, false),
            }));
        }
        // 演員各自私下認識的人不是同一位：幕後須知（不帶記憶的劇情用不到）
        const knownPeopleNote = entry.carryCharacterMemory ? buildStoryKnownPeopleNote(stage, userProfileBase) : '';
        return [blocks.join('\n\n---\n\n'), knownPeopleNote].filter(Boolean).join('\n\n---\n\n');
    }, [actors, entry.id, entry.carryCharacterMemory, entry.characterContextLimits, identityLabel, identityNames, lurking, memoryPalaceConfig.embedding, present, remoteVectorConfig, userProfile.name, userProfileBase]);

    const buildMaskMemoryContext = useCallback(async (query: string): Promise<string> => {
        if (!entry.carryCharacterMemory || presentCharacterIds.length === 0) return '';
        // 你演的角色（現在可以好幾個）：各自帶自己的記憶和最近聊天
        const blocks: string[] = [];
        for (const characterId of presentCharacterIds) {
        const maskCharacter = characters.find(char => char.id === characterId);
        if (!maskCharacter) continue;
        const maskKnown = resolveUserProfileForChar(userProfileBase, maskCharacter);
        const limit = Math.max(0, Math.min(500, entry.characterContextLimits[maskCharacter.id] ?? 100));
        const recent = await loadStoryActorContext(maskCharacter, entry.id, limit);
        let recalled = '';
        const embedding = memoryPalaceConfig.embedding;
        if (maskCharacter.memoryPalaceEnabled && embedding?.baseUrl && embedding?.apiKey) {
            const rawRecall = await retrieveMemories(recent, maskCharacter.id, embedding, maskCharacter.activeBuffs?.[0]?.name, maskCharacter.personalityStyle || 'emotional', maskCharacter.ruminationTendency ?? 0.3, query, maskKnown.name, remoteVectorConfig, maskCharacter.name);
            recalled = buildStoryActorMemoryEnvelope(maskCharacter.name, rawRecall, maskKnown.name, maskCharacter.name);
        }
        const skipWorldbookIds = new Set([
            ...withGlobalWorldbooks(maskCharacter.mountedWorldbooks).map(book => book.id),
            ...actors.flatMap(actor => withGlobalWorldbooks(actor.mountedWorldbooks).map(book => book.id)),
        ]);
        const core = ContextBuilder.buildCoreContext({ ...maskCharacter, memoryPalaceInjection: recalled }, maskKnown, true, recalled, {
            skipUserProfile: true,
            skipWorldbookIds,
            headerOverride: `[你當前身份的既有記憶：${maskCharacter.name}]`,
        }, { skipTimeAwareness: true });
        blocks.push(`${core}\n${formatActorRecentMessages(maskCharacter, recent, maskKnown.name, maskCharacter.name)}`.trim());
        }
        return blocks.join('\n\n---\n\n');
    }, [actors, characters, entry.id, entry.carryCharacterMemory, entry.characterContextLimits, presentCharacterIds, memoryPalaceConfig.embedding, remoteVectorConfig, userProfileBase]);

    const independentRecall = useCallback(async (query: string, recent: Message[], activeEntry: StoryTheaterEntry = entry): Promise<string> => {
        if (activeEntry.writesToCharacterMemory || !activeEntry.archives.some(archive => archive.strategy === 'vector')) return '';
        const embedding = memoryPalaceConfig.embedding;
        if (!embedding?.baseUrl || !embedding?.apiKey) return '（本劇情存在向量歸檔，但當前沒有可用的向量記憶配置。）';
        return retrieveMemories(recent, threadId, embedding, undefined, 'emotional', 0.3, query, identityLabel, remoteVectorConfig, activeEntry.title);
    }, [entry, identityLabel, memoryPalaceConfig.embedding, remoteVectorConfig, threadId]);

    const applyActorMemoryPipeline = useCallback(async (onStage?: string[]) => {
        if (!entry.writesToCharacterMemory) return;
        const embedding = memoryPalaceConfig.embedding;
        const light = memoryPalaceConfig.lightLLM?.baseUrl ? memoryPalaceConfig.lightLLM : { baseUrl: apiConfig.baseUrl, apiKey: apiConfig.apiKey, model: apiConfig.model };
        if (!embedding?.baseUrl || !embedding?.apiKey || !light.baseUrl) return;
        for (const actor of memoryActors) {
            if (!actor.memoryPalaceEnabled) continue;
            // 這一段不在場的演員沒收到新的，不用整理
            if (onStage && entry.characterIds.includes(actor.id) && !onStage.includes(actor.id)) continue;
            try {
                setMemoryStatus(`${actor.name}正在整理這段相處……`);
                const recent = await DB.getRecentMessagesByCharId(actor.id, 50);
                // 主線上的你叫什麼（別條線管線自己會換成那條線的名字）；不是「在場的名字全部接起來」
                const mainName = resolveUserProfileForChar(userProfileBase, actor).name;
                await processNewMessagesWithAutoArchive(recent, actor.id, actor.name, embedding, light, mainName, false, setMemoryStatus);
                if (incrementDigestRound(actor.id)) {
                    await runCognitiveDigestion(actor.id, actor.name, [actor.systemPrompt, actor.worldview].filter(Boolean).join('\n'), light, false, mainName, embedding);
                }
            } catch (error: any) {
                console.warn('[StoryTheater] actor memory pipeline failed', actor.id, error?.message || error);
            }
        }
        setMemoryStatus('');
        await loadMessages();
    }, [apiConfig, characters, entry.characterIds, entry.writesToCharacterMemory, loadMessages, memoryActors, memoryPalaceConfig, updateCharacter, userProfileBase]);

    // 虛構劇場的演後筆記（plans/story-play-memory.md）：自動補寫；背景跑，離開頁面也會寫完
    const autoPlayMemory = useCallback((minPending: number) => {
        const current = entryRef.current;
        if (!playRecapApplies(current) || !playRecapAutoOn(current) || actors.length === 0) return;
        void writePlayMemory({ entry: current, actors, profileBase: userProfileBase, present, apiConfig: memoryLightOr(memoryPalaceConfig?.lightLLM, apiConfig), minPending })
            .then(names => { if (names.length > 0) trackEvent('剧情写进角色记忆', { 方式: '自动' }); })
            .catch(error => console.warn('[StoryPlayMemory] auto failed', error));
    }, [actors, apiConfig, memoryPalaceConfig?.lightLLM, present, userProfileBase]);
    useEffect(() => subscribePlayMemory(entry.id, status => setPlayStatus(status.running && status.actorName ? `${status.actorName}正在寫演後筆記……` : '')), [entry.id]);
    const leave = useCallback(() => { autoPlayMemory(1); onBack(); }, [autoPlayMemory, onBack]);

    const archiveIfNeeded = useCallback(async (): Promise<StoryTheaterEntry | null> => {
        if (entry.writesToCharacterMemory || archiveLock.current) return null;
        archiveLock.current = true;
        try {
            const rows = (await DB.getMessagesByCharId(threadId, true))
                .filter(message => message.metadata?.source === 'story_theater' && !message.metadata?.theaterArchived)
                .sort((a, b) => a.id - b.id);
            const batch = selectStoryArchiveBatch(rows, entry.archiveAfter, entry.archiveKeepRecent ?? 5);
            if (batch.length === 0) return null;
            const first = batch[0];
            const last = batch[batch.length - 1];
            let summary: string | undefined;

            if (entry.archiveStrategy === 'summary') {
                setMemoryStatus(`正在把 ${batch.length} 條正文壓成事件盒……`);
                // 你寫的那幾段照執筆者標名字（好幾個你同場時才分得出誰做了什麼）；舊訊息沒記就照舊寫「推進」
                const transcript = batch.map(message => {
                    const writers = message.role === 'user' ? messageWriters(message) : undefined;
                    const label = message.role !== 'user' ? '正文' : !writers ? '推進' : writers.length === 0 ? '作者的推進' : `${writers.map(writer => writer.name).join('、')}的推進`;
                    return `${label}：${message.content}`;
                }).join('\n\n');
                summary = await callCompletion([
                    { role: 'system', content: '把劇場片段壓縮成一隻可長期常駐上下文的事件盒。使用第三人稱，嚴格保留人物、因果、承諾、關係變化、未解決衝突和當前場景落點；不要評論寫作，不要虛構片段外事實。控制在 800 字以內。' },
                    { role: 'user', content: `劇情：${entry.title}\n\n${transcript}` },
                ], { temperature: 0.2, max_tokens: 1600 });
            } else {
                const embedding = memoryPalaceConfig.embedding;
                const light = memoryPalaceConfig.lightLLM?.baseUrl ? memoryPalaceConfig.lightLLM : { baseUrl: apiConfig.baseUrl, apiKey: apiConfig.apiKey, model: apiConfig.model };
                if (!embedding?.baseUrl || !embedding?.apiKey || !light.baseUrl) {
                    addToast('獨立向量歸檔需要先完成向量記憶配置', 'error');
                    return null;
                }
                setMemoryStatus(`正在寫入「${entry.title}」的獨立向量分區……`);
                const result = await processMessageRange(threadId, entry.title, embedding, light, first.id, last.id, identityLabel, setMemoryStatus);
                if (result.error && result.stored === 0 && result.skipped === 0) throw new Error('這批正文沒有生成可用的向量記憶');
            }

            await Promise.all(batch.map(message => DB.updateMessageMetadata(message.id, previous => ({ ...previous, theaterArchived: true, theaterArchiveStrategy: entry.archiveStrategy }))));
            // 在場名單可能剛在這一輪改過：以最新的劇情為底
            const base = entryRef.current;
            const next: StoryTheaterEntry = {
                ...base,
                archives: [...base.archives, {
                    id: makeStoryTheaterId(),
                    strategy: entry.archiveStrategy,
                    fromMessageId: first.id,
                    toMessageId: last.id,
                    messageCount: batch.length,
                    ...(summary ? { summary } : {}),
                    createdAt: Date.now(),
                }],
                updatedAt: Date.now(),
            };
            entryRef.current = next;
            await onEntryChange(next);
            await loadMessages();
            addToast(entry.archiveStrategy === 'summary' ? '舊正文已收進事件盒' : '舊正文已寫入獨立向量分區', 'success');
            return next;
        } catch (error: any) {
            console.error('[StoryTheater] archive failed', error);
            addToast(`劇情歸檔失敗：${error?.message || error}`, 'error');
            return null;
        } finally {
            archiveLock.current = false;
            setMemoryStatus('');
        }
    }, [addToast, apiConfig, callCompletion, entry, loadMessages, identityLabel, memoryPalaceConfig, onEntryChange, threadId]);

    /** 存回在場名單（以最新的劇情為底，歸檔剛改過的也不會蓋掉） */
    const persistOnStage = useCallback(async (onStage: string[]) => {
        const base = entryRef.current;
        const offstageIds = offstageFor(base.characterIds, onStage);
        const next: StoryTheaterEntry = { ...base, offstageIds: offstageIds.length > 0 ? offstageIds : undefined, updatedAt: Date.now() };
        entryRef.current = next;
        await onEntryChange(next);
    }, [onEntryChange]);

    /**
     * 「回來後大概知道」（returnKnowledge = gist）＋寫進角色記憶：回來的人私聊裡記一筆「你不在的時候」，
     * 用同一組 API 寫兩三句。回傳寫下的訊息 id（AI 讓他到場、之後撤回時一起刪）。
     */
    const writeHearsay = useCallback(async (items: Array<{ id: string; missed: Message[] }>): Promise<number[]> => {
        const base = entryRef.current;
        if (!base.writesToCharacterMemory || returnKnowledgeOf(base) !== 'gist') return [];
        const presentPersonaKeys = present.flatMap(item => item.personaKey ? [item.personaKey] : []);
        const written: number[] = [];
        for (const { id, missed } of items) {
            const raw = actors.find(a => a.id === id);
            if (!raw || missed.length === 0) continue;
            try {
                setMemoryStatus(`${raw.name}正在弄清楚剛才發生了什麼……`);
                const prompt = buildHearsayPrompt(raw.name, missed.slice(-12));
                const text = (await callCompletion([
                    { role: 'system', content: prompt.system },
                    { role: 'user', content: prompt.user },
                ], { temperature: 0.4, max_tokens: 400 }, undefined, [])).trim();
                if (!text) continue;
                const actor = withLineFields(userProfileBase, raw);
                const now = Date.now();
                for (const target of storyMirrorTargets({ actor, profileBase: userProfileBase, presentPersonaKeys, storyMsgs: missed, role: 'assistant', writerKeys: [] })) {
                    written.push(await DB.saveMessage({
                        charId: actor.id,
                        ...(target.personaKey ? { personaKey: target.personaKey } : {}),
                        role: 'assistant',
                        type: 'text',
                        content: `${HEARSAY_PREFIX}${text}`,
                        timestamp: memoryTimestampForCharacter(base, actor.id, now, storyTheaterClock(base, timeZoneInfo, now)),
                        metadata: { source: 'story_theater_memory', theaterId: base.id, theaterTitle: base.title, theaterHearsay: true, ...storyMirrorMetadata(target) },
                    }));
                }
            } catch (error: any) {
                console.warn('[StoryTheater] hearsay failed', id, error?.message || error);
            }
        }
        setMemoryStatus('');
        return written;
    }, [actors, callCompletion, present, timeZoneInfo, userProfileBase]);

    /** 你手動點演員：下一段起生效；最後一位不能離開 */
    const toggleOnStage = useCallback(async (id: string) => {
        if (sending) return;
        const leaving = liveOnStage.includes(id);
        const next = leaving ? liveOnStage.filter(item => item !== id) : actors.map(a => a.id).filter(item => item === id || liveOnStage.includes(item));
        if (next.length === 0) { addToast('至少要留一位角色在場', 'info'); return; }
        await persistOnStage(next);
        trackEvent('剧情角色进出', { 方式: '手动', 动作: leaving ? '离席' : '到场' });
    }, [actors, addToast, liveOnStage, persistOnStage, sending]);

    /** 撤回 AI 改的名單：只改在場名單，正文不動；那一段寫的「你不在的時候」一起刪 */
    const undoCastFor = useCallback(async (message: Message) => {
        const change = castChangeOf(message);
        if (!change || change.undone || sending) return;
        const next = undoCastChange(actors.map(a => a.id), liveOnStage, change);
        // 「你不在的時候」是背景寫的，id 晚一點才記上去：從資料庫讀最新的
        const fresh = await DB.getMessageById(message.id);
        const hearsayIds = Array.isArray(fresh?.metadata?.theaterHearsayIds) ? (fresh!.metadata!.theaterHearsayIds as number[]) : [];
        if (hearsayIds.length > 0) await DB.deleteMessages(hearsayIds);
        await DB.updateMessageMetadata(message.id, previous => {
            const { theaterHearsayIds: _drop, ...rest } = previous || {};
            return { ...rest, theaterCastChange: { ...change, undone: true } };
        });
        await persistOnStage(next);
        await loadMessages();
        trackEvent('剧情角色进出', { 方式: '撤回', 动作: change.exits.length > 0 ? '离席' : '到场' });
    }, [actors, liveOnStage, loadMessages, persistOnStage, sending]);

    const send = useCallback(async (rerollTarget?: Message, continueRequested = false) => {
        if (sendLock.current || actors.length === 0) return;
        sendLock.current = true;
        setSending(true);
        setRerollingId(rerollTarget?.id || null);
        try {
            const before = (await DB.getMessagesByCharId(threadId, true))
                .filter(message => message.metadata?.source === 'story_theater')
                .sort((a, b) => a.id - b.id);
            const latest = before[before.length - 1];
            const isReroll = Boolean(rerollTarget && latest?.id === rerollTarget.id && latest.role === 'assistant' && !mirrorArchived(latest, entry));
            if (rerollTarget && !isReroll) return;
            const openingPrompt = fromCompanion && companionNames
                ? buildCompanionOpeningTask(fromCompanion, companionNames)
                : `請直接寫出「${entry.title}」的第一幕。${entry.premise ? `劇情介紹：${entry.premise}` : '沒有額外劇情介紹，請根據角色、世界與預設自然建立場景。'}直接開始，不要求補充信息，也不要替當前由你執筆的身份做重大決定。`;
            const typedText = input.trim();
            const rerollIndex = isReroll ? before.findIndex(message => message.id === rerollTarget?.id) : -1;
            const previousUser = rerollIndex > 0 ? [...before.slice(0, rerollIndex)].reverse().find(message => message.role === 'user') : undefined;
            const assistantOpening = !isReroll && !continueRequested && before.length === 0 && entry.openingMode === 'assistant' && !typedText;
            const text = isReroll
                ? (previousUser?.content.trim() || openingPrompt)
                : (continueRequested ? MEETING_CONTINUE_DISPLAY_TEXT : (typedText || getPendingStoryRetryInput(before) || (assistantOpening ? openingPrompt : '')));
            if (!text) return;
            const retry = !isReroll && latest?.role === 'user' && latest.content === text;
            // 重新生成與失敗重試都從消息標記恢復“繼續”，模型始終收到模式專屬調度詞；
            // 數據庫、閱讀頁與角色鏡像只留下簡潔的“（繼續）”。
            // 這段是誰寫的：點過的照點的，沒點過照上一段；「繼續」那輪沒有人執筆
            const writers = resolveWriters(present, writerKeys ?? defaultWriterKeys(present, before));
            const isContinueTurn = isReroll
                ? previousUser?.metadata?.theaterContinue === true
                : continueRequested || (retry && latest?.metadata?.theaterContinue === true);
            const modelText = isContinueTurn ? buildStoryContinueInstruction(promptIdentityName) : text;
            // 這一段在場的演員：重新生成照那一段開始時的名單（AI 那段改的名單作廢、重來）；其他照現在的
            const turnOnStage = stageActorsFor(
                (isReroll ? (messageOnStage(rerollTarget) ?? messageOnStage(previousUser)) : undefined) ?? onStageIds(entryRef.current),
            ).map(a => a.id);
            const stageActors = stageActorsFor(turnOnStage);
            const stageNames = stageActors.map(a => a.name);
            const draftAffinityInputs = affinityEnabled ? stageActors.flatMap(actor => (multiAffinity ? affinityUsers : [undefined]).map(user => {
                const draft = affinityDrafts[affinityDraftKey(actor.id, user?.key)] || EMPTY_AFFINITY_DRAFT;
                return normalizeAffinityInput({ ...draft, characterId: actor.id, characterName: actor.name, ...(user ? { userKey: user.key, userName: user.name } : {}) }, actor);
            })).filter((value): value is StoryAffinityInput => Boolean(value)) : [];
            const savedAffinityInputs = affinityInputsFromMessage(isReroll ? previousUser : retry ? latest : undefined, actors);
            const rerollAffinityInputs = isReroll ? affinityInputsFromMessage(rerollTarget, actors) : [];
            const affinityInputs = savedAffinityInputs.length > 0 ? savedAffinityInputs : rerollAffinityInputs.length > 0 ? rerollAffinityInputs : draftAffinityInputs;
            const userMessageId = isReroll
                ? (previousUser?.id || 0)
                : assistantOpening
                    ? 0
                    : retry
                        ? latest.id
                        : await saveCentralAndMirrors('user', text, {
                            ...(affinityInputs.length > 0 ? { theaterAffinityInputs: affinityInputs } : {}),
                            ...(isContinueTurn ? { theaterContinue: true } : {}),
                            // 這段當時誰在場、誰執筆：之後標名字、歸線都照這裡記的（「繼續」那輪沒有人執筆，只記在場）
                            ...(isContinueTurn ? { theaterPresent: presentStamps(present) } : presenceMetadata(present, writers)),
                            theaterOnStage: turnOnStage,
                        }, { storyMsgs: before, writerKeys: isContinueTurn ? [] : writers.flatMap(item => item.personaKey ? [item.personaKey] : []), onStage: turnOnStage });
            if (!isReroll && !assistantOpening) await loadMessages();

            // 歸檔不能只放在成功生成之後：一旦會話已經碰到上游上下文上限，正文永遠生成
            // 不出來，後置歸檔也就永遠沒有機會執行。重試已有 user 樓層時先歸檔，窗口可自愈。
            const promptEntry = await archiveIfNeeded() || entry;

            const current = (await DB.getMessagesByCharId(threadId, true))
                .filter(message => message.metadata?.source === 'story_theater')
                .sort((a, b) => a.id - b.id);
            const history = current.filter(message => message.id !== userMessageId && message.id !== rerollTarget?.id);
            // 在場的人換了：這一輪跟模型說一聲（照上一段記的在場名單比）
            const presenceNote = presenceChangeNote(lastRecordedPresent(history), present);
            // 演員的在場：你手動換人的那一輪提醒一次；誰不在、誰錯過了什麼每輪都給（沒有人離開過時是空的）
            const rosterBefore = lastRosterAfter(history);
            const castNote = [
                isReroll ? '' : castChangeNote(rosterBefore, turnOnStage, castNames),
                buildCastNote({ cast: castActors, onStage: turnOnStage, history, knowledge: returnKnowledgeOf(promptEntry), teachTags: castAutoOf(promptEntry) }),
            ].filter(Boolean).join('\n\n');
            // 故事裡的時間（plans/story-time.md）：關著時是空的，提示詞一字不差
            // 重新生成：被換掉的那段帶來的時間跳轉不算（寫完撤回，plans/time-jump.md）
            const staleJumpIds = isReroll && rerollTarget ? theaterJumpsForMessages(promptEntry, [rerollTarget.id]).map(j => j.id) : [];
            const turnClock = storyTheaterClock(staleJumpIds.length ? theaterWithoutJumps(promptEntry, staleJumpIds) : promptEntry, timeZoneInfo);
            const timeNote = storyTimeNote(turnClock, timeZoneInfo);
            // 你手動叫回來的人：照「回來後大概知道」記一筆（錯過的是這一輪之前那一串）
            const manualEntrants = !isReroll && rosterBefore ? turnOnStage.filter(id => !rosterBefore.includes(id)).map(id => ({ id, missed: trailingMissed(history, id) })) : [];
            const visibleHistory = history.filter(message => !mirrorArchived(message, promptEntry));
            const [actorContext, maskMemoryContext, vectorRecall] = await Promise.all([
                buildActorContexts(modelText, history, stageActors),
                buildMaskMemoryContext(modelText),
                independentRecall(modelText, visibleHistory.slice(-8), promptEntry),
            ]);
            const summaries = promptEntry.archives.filter(archive => archive.summary).map((archive, index) => `事件盒 ${index + 1}：${archive.summary}`).join('\n\n');
            const scenario = [
                `### 當前劇情\n標題：${entry.title}\n前提：${entry.premise || '沿用已經發生的正文自然繼續。'}`,
                fromCompanion && companionNames ? companionScenarioNote(fromCompanion, companionNames) : '',
                summaries ? `### 常駐事件盒\n${summaries}` : '',
                vectorRecall ? buildStoryArchiveMemoryEnvelope(vectorRecall) : '',
            ].filter(Boolean).join('\n\n');
            const worldbookScanMessages = buildStoryWorldbookScanMessages(
                visibleHistory.map(message => ({ role: message.role, content: message.content })),
                modelText,
            );
            const worldbookSlots = buildTheaterWorldbookSlots(selectedBooks, worldbookScanMessages, promptIdentityName, stageNames);
            const compiled = compileStoryPreset({
                preset: effectivePreset,
                userName: promptIdentityName,
                characterNames: stageNames,
                userCount: present.length,
                slots: {
                    actors: actorContext,
                    persona: [buildTheaterPersonas(present), maskMemoryContext].filter(Boolean).join('\n\n'),
                    scenario,
                    worldBefore: worldbookSlots.worldBefore,
                    worldAfter: worldbookSlots.worldAfter,
                    history: formatStoryHistoryText(visibleHistory, promptIdentityName, { ids: actors.map(a => a.id), names: castNames }),
                },
            });
            const miniTheaterReminder = buildStoryMiniTheaterReminder(effectivePreset.document, promptIdentityName, stageNames, present.length);
            const backstageAftermathReminder = buildStoryBackstageAftermathReminder(effectivePreset.document);
            const multiAffinityGuide = affinityEnabled ? buildStoryMultiAffinityGuide(stageActors.map(actor => ({ id: actor.id, name: actor.name })), affinityUsers) : '';
            // 真實時間陪伴（plans/affinity.md 13.2）：在場演員對他認識的在場身份卡，照好感度系統記；面板那幾格照抄系統的數字
            const settleItems = promptEntry.writesToCharacterMemory && !lurking ? storySettleItems(stageActors, present, userProfileBase, history) : [];
            const systemScoreNote = affinityEnabled && settleItems.length ? buildStorySystemScoreNote(currentStoryScores(settleItems, multiAffinity), promptIdentityName) : '';
            const affinityAwarenessReminder = affinityInputs.map(item => buildStoryAffinityAwarenessReminder(item, item.characterName || '當前角色')).filter(Boolean).join('\n\n');
            const identityGuard = buildStoryIdentityGuard(effectivePreset.document, promptIdentityName, stageNames, identityNames);
            const modelInput = appendStoryAffinityInputs(modelText, affinityInputs);
            const payloadBeforeTurn = [
                ...compiled.messages,
                ...(promptEntry.writesToCharacterMemory ? [{ role: 'system' as const, content: REAL_COMPANION_MEMORY_GUARD }] : []),
                ...(backstageAftermathReminder ? [{ role: 'system' as const, content: backstageAftermathReminder }] : []),
                ...(miniTheaterReminder ? [{ role: 'system' as const, content: miniTheaterReminder }] : []),
                ...(multiAffinityGuide ? [{ role: 'system' as const, content: multiAffinityGuide }] : []),
                ...(systemScoreNote ? [{ role: 'system' as const, content: systemScoreNote }] : []),
                ...(affinityEnabled ? [{ role: 'system' as const, content: RELATIONSHIP_TEXTURE_GUIDE }] : []),
                ...(affinityAwarenessReminder ? [{ role: 'system' as const, content: affinityAwarenessReminder }] : []),
                { role: 'system' as const, content: identityGuard },
                ...(presenceNote ? [{ role: 'system' as const, content: presenceNote }] : []),
                ...(castNote ? [{ role: 'system' as const, content: castNote }] : []),
                ...(timeNote ? [{ role: 'system' as const, content: timeNote }] : []),
                ...(isReroll ? [{ role: 'system' as const, content: STORY_REROLL_INSTRUCTION }] : []),
            ];
            const payload = appendStoryUserTurn(payloadBeforeTurn, modelInput, compiled.assistantPrefill, promptEntry.forceUserLastMessage === true);
            let promptTokenCount = estimateStoryTokens(payload.map(message => `${message.role}\n${message.content}`).join('\n'));
            let promptTokenCountExact = false;
            setContextTokens(promptTokenCount);
            setContextTokensExact(false);
            const generated = await callCompletion(payload, compiled.settings, reported => {
                promptTokenCount = reported;
                promptTokenCountExact = true;
                setContextTokens(reported);
                setContextTokensExact(true);
            }, stageActors);
            const prefill = compiled.assistantPrefill?.content || '';
            const generatedFull = prefill && !generated.startsWith(prefill) ? `${prefill}${generated}` : generated;
            // [[離席|名字]]／[[入場|名字]]：一律剝掉；設定開著才套用，這一段寫完才生效
            const castTags = extractCastTags(generatedFull);
            // [[時間|…]]：一律剝掉；時間開著才跳（plans/time-jump.md）
            const jumpTags = extractTimeJumpTags(castTags.cleanedText);
            const rawContent = jumpTags.cleaned;
            const castChange = castAutoOf(promptEntry) && actors.length > 1 ? applyCastTags(castActors, turnOnStage, castTags) : null;
            const castChanged = !!castChange && (castChange.exits.length > 0 || castChange.enters.length > 0);
            const castRecord: CastChangeRecord | null = castChanged && castChange ? { before: turnOnStage, after: castChange.onStage, exits: castChange.exits, enters: castChange.enters } : null;
            // 關係絕對值要承接最近一輪，即使那輪剛被摺疊進事件盒，也不能回退到 50。
            // 由新到舊全部給：有人離場幾輪再回來、或某一輪模型漏了面板，都接得回原本的分數
            const previousAssistantContents = [...history].reverse().filter(message => message.role === 'assistant').map(message => message.content || '');
            const content = affinityEnabled
                ? reconcileStoryAffinityScores(
                    rawContent,
                    previousAssistantContents,
                    affinityInputs,
                    stageActors.map(actor => ({ id: actor.id, name: actor.name })),
                    affinityUsers,
                )
                : rawContent;
            const replyMetadata: Record<string, unknown> = {
                theaterPresent: presentStamps(present),
                theaterOnStage: turnOnStage,
                ...(castRecord ? { theaterCastChange: castRecord } : {}),
                theaterPromptTokens: promptTokenCount,
                theaterPromptTokensExact: promptTokenCountExact,
                ...(affinityInputs.length > 0 ? { theaterAffinityInputs: affinityInputs } : {}),
            };
            let replyId = 0;
            if (isReroll && rerollTarget) {
                if (mirrorArchived(rerollTarget, promptEntry)) throw new Error('這條回覆已進入記憶歸檔，請刷新後查看');
                // 舊的那段改過名單、寫過「你不在的時候」：作廢
                const freshTarget = await DB.getMessageById(rerollTarget.id);
                const staleHearsay = Array.isArray(freshTarget?.metadata?.theaterHearsayIds) ? freshTarget!.metadata!.theaterHearsayIds as number[] : [];
                if (staleHearsay.length > 0) await DB.deleteMessages(staleHearsay);
                // 這一段重來：照它算的好感先撤回，寫完再算
                await rollbackAffinityForMessages(null, [rerollTarget.id], 'regenerate').catch(() => {});
                await replaceStoryTheaterReply(rerollTarget, content, { ...replyMetadata, theaterCastChange: castRecord || undefined, theaterHearsayIds: undefined });
                replyId = rerollTarget.id;
            } else {
                replyId = await saveCentralAndMirrors('assistant', content, replyMetadata, { storyMsgs: current, writerKeys: [], onStage: turnOnStage });
            }
            // 名單：AI 改了就存；重新生成時舊的那段改過、這次沒改，退回那一段開始時的名單
            const rerollHadChange = isReroll && !!castChangeOf(rerollTarget) && !castChangeOf(rerollTarget)!.undone;
            if (castRecord) {
                await persistOnStage(castRecord.after);
                trackEvent('剧情角色进出', { 方式: '故事', 动作: castRecord.exits.length > 0 ? '离席' : '到场' });
            } else if (rerollHadChange) {
                await persistOnStage(turnOnStage);
            }
            // 時間跳轉：舊的那段跳過的撤回，這段寫了 [[時間|…]] 就跳（存在 entry.time）
            {
                let timeEntry = entryRef.current;
                let changed = false;
                if (staleJumpIds.length) { timeEntry = theaterWithoutJumps(timeEntry, staleJumpIds); changed = true; }
                const jumpTo = turnClock && replyId ? aiJumpTarget(jumpTags.raws, turnClock.now, timeZoneInfo.tz, timeZoneInfo.timeline) : null;
                if (jumpTo !== null && turnClock) {
                    const jumped = theaterWithJump(timeEntry, { at: Date.now(), to: jumpTo, from: turnClock.now, by: 'ai', messageId: replyId });
                    if (jumped) {
                        timeEntry = jumped;
                        changed = true;
                        const jump = theaterJumpsForMessages(jumped, [replyId]).find(j => j.by === 'ai' && j.to === jumpTo)!;
                        await DB.updateMessageMetadata(replyId, previous => ({ ...previous, timeJump: { id: jump.id, to: jumpTo, from: turnClock.now } }));
                        trackEvent('时间跳转', { 场景: '剧情', 来源: 'AI', 私聊一起跳: '否' });
                        addToast(`故事時間跳到 ${formatCalendarClock(jumpTo, timeZoneInfo.tz, timeZoneInfo.timeline)}（頂端時鐘能撤回）`, 'info');
                    }
                }
                if (changed) {
                    const next = { ...timeEntry, updatedAt: Date.now() };
                    entryRef.current = next;
                    await onEntryChange(next);
                }
            }
            // 「你不在的時候」：手動叫回來的、這一段 AI 讓他到場的
            const aiEntrants = castRecord ? castRecord.enters.map(id => ({ id, missed: [...trailingMissed(history, id), { id: replyId, role: 'assistant', content, metadata: { theaterOnStage: turnOnStage } } as Message] })) : [];
            if (manualEntrants.length > 0 || aiEntrants.length > 0) {
                void (async () => {
                    await writeHearsay(manualEntrants);
                    const ids = await writeHearsay(aiEntrants);
                    if (ids.length > 0 && replyId) await DB.updateMessageMetadata(replyId, previous => ({ ...previous, theaterHearsayIds: ids }));
                })();
            }
            if (!isContinueTurn) setInput('');
            setAffinityDrafts({});
            setShowAffinityInput(false);
            await loadMessages();
            if (entry.writesToCharacterMemory) void applyActorMemoryPipeline(turnOnStage);
            if (settleItems.length > 0 && replyId) {
                void (async () => {
                    const all = (await DB.getMessagesByCharId(threadId, true))
                        .filter(message => message.metadata?.source === 'story_theater')
                        .sort((a, b) => a.id - b.id);
                    const landed = await settleStoryTurn({
                        items: settleItems, profileBase: userProfileBase, apiConfig, storyMsgs: all,
                        userMessageId, replyId, title: entry.title, youLabel: promptIdentityName,
                    });
                    const reply = all.find(message => message.id === replyId) || await DB.getMessageById(replyId);
                    if (!reply || landed.length === 0) return;
                    await writeStoryLanded({ reply, relatedIds: relatedMessageIds(reply), landed, panel: affinityEnabled, users: affinityUsers });
                    await loadMessages();
                })().catch(error => console.warn('[StoryTheater] 好感度結算失敗', error));
            }
            else { void archiveIfNeeded(); autoPlayMemory(PLAY_RECAP_AUTO_EVERY); }
        } catch (error: any) {
            console.error('[StoryTheater] send failed', error);
            const message = String(error?.message || error);
            const isOpaqueBrowserFailure = /load failed|failed to fetch|networkerror|network request failed/i.test(message);
            addToast(
                isOpaqueBrowserFailure
                    ? '劇情請求被上游/網關斷開，瀏覽器讀不到真實錯誤。若陪伴原版同 API 正常，可在劇情設置嘗試“不發送高級採樣參數”或“400 兼容模式”；請求差異已寫入 Network 日誌，請勿連續重發。'
                    : message.includes('API Error 400') && isStoryUserLastCompatibilityError(message) && !entry.forceUserLastMessage
                    ? '劇情續寫失敗：API 400。若日誌提示最後一條必須是 user，可在右上角設置開啟“400 兼容模式”；更建議更換模型。'
                    : `劇情續寫失敗：${message}`,
                'error',
            );
        } finally {
            sendLock.current = false;
            setSending(false);
            setRerollingId(null);
        }
    }, [actors, addToast, affinityDrafts, affinityEnabled, affinityUsers, multiAffinity, apiConfig, lurking, relatedMessageIds, userProfileBase, applyActorMemoryPipeline, archiveIfNeeded, buildActorContexts, buildMaskMemoryContext, callCompletion, castActors, castNames, companionNames, fromCompanion, timeZoneInfo, effectivePreset, entry, independentRecall, input, loadMessages, persistOnStage, present, writerKeys, identityNames, promptIdentityName, saveCentralAndMirrors, selectedBooks, stageActorsFor, threadId, writeHearsay]);

    // 從陪伴轉過來、還一段都沒有：進來就接著見面那一刻寫第一幕（只自動一次；失敗了照舊按推進）
    const companionAutoOpened = useRef(false);
    useEffect(() => {
        if (!fromCompanion || !messagesLoaded || messages.length > 0 || companionAutoOpened.current || entry.openingMode !== 'assistant' || actors.length === 0) return;
        companionAutoOpened.current = true;
        void send();
    }, [actors.length, entry.openingMode, fromCompanion, messages.length, messagesLoaded, send]);

    // 「這段是誰」現在亮著的：點過的照點的（濾掉已經不在場的），沒點過照上一段
    const activeWriterKeys = useMemo(() => resolveWriters(present, writerKeys ?? defaultWriterKeys(present, messages)).map(item => item.key), [messages, present, writerKeys]);
    const toggleWriter = (key: string) => setWriterKeys(() => {
        const next = activeWriterKeys.includes(key) ? activeWriterKeys.filter(item => item !== key) : [...activeWriterKeys, key];
        // 至少留一位：全部點掉等於沒選，回到「照上一段」
        return next.length > 0 ? next : null;
    });
    const archivedCount = messages.filter(message => mirrorArchived(message, entry)).length;
    const pendingRetryInput = getPendingStoryRetryInput(messages);
    const canWriteOpening = messages.length === 0 && entry.openingMode === 'assistant';
    const filledAffinityActorIds = liveStageActors.filter(actor => {
        // 這位角色有沒有填過（好幾個你同場時，任何一位填了都算）
        return Object.entries(affinityDrafts).some(([key, draft]) => (key === actor.id || key.startsWith(`${actor.id}|`)) && (draft.delta !== 0 || draft.reason.trim()));
    }).map(actor => actor.id);
    const selectedAffinityActor = liveStageActors.find(actor => actor.id === selectedAffinityActorId) || liveStageActors[0];
    const selectedAffinityUser = multiAffinity ? (affinityUsers.find(user => user.key === selectedAffinityUserKey) || affinityUsers[0]) : undefined;
    const selectedAffinityKey = selectedAffinityActor ? affinityDraftKey(selectedAffinityActor.id, selectedAffinityUser?.key) : '';
    const selectedAffinityDraft = selectedAffinityActor ? (affinityDrafts[selectedAffinityKey] || EMPTY_AFFINITY_DRAFT) : EMPTY_AFFINITY_DRAFT;
    const affinityDraftFilled = (key: string) => { const draft = affinityDrafts[key]; return Boolean(draft && (draft.delta !== 0 || draft.reason.trim())); };

    return <div className='relative h-full w-full flex flex-col bg-stone-100 text-slate-800'>
        <header className='story-safe-header shrink-0 bg-stone-100/95 backdrop-blur border-b border-slate-200 z-10'>
            <div className='h-16 px-4 flex items-center gap-3'>
                <button onClick={leave} className='w-9 h-9 rounded-full grid place-items-center'><ArrowLeft size={20} /></button>
                <div className='min-w-0 flex-1'><div className='text-[9px] tracking-[.24em] uppercase font-bold text-violet-500'>Story theater</div><h1 className='font-serif font-semibold truncate'>{entry.title}</h1></div>
                {onOpenVectorMemory && <button onClick={onOpenVectorMemory} className='w-9 h-9 rounded-full grid place-items-center text-violet-600' title='本劇情向量記憶' aria-label='本劇情向量記憶'><Database size={18} /></button>}
                <button disabled={exporting || messages.length === 0} onClick={() => void exportStory()} className='w-9 h-9 rounded-full grid place-items-center text-violet-600 disabled:opacity-30' title='導出全部劇情原文' aria-label='導出全部劇情原文'>{exporting ? <SpinnerGap size={18} className='animate-spin' /> : <DownloadSimple size={18} />}</button>
                {playRecapApplies(entry) && actors.length > 0 && <button onClick={() => setShowPlayMemory(true)} className='w-9 h-9 rounded-full grid place-items-center text-violet-600' title='寫進角色記憶' aria-label='寫進角色記憶' data-testid='story-play-memory-open'><Brain size={18} /></button>}
                {onBringToCompanion && actors.length > 0 && <button disabled={sending} onClick={() => setShowBridge(true)} className='w-9 h-9 rounded-full grid place-items-center text-violet-600 disabled:opacity-30' title='帶去陪伴' aria-label='帶去陪伴' data-testid='story-bridge-open'><ArrowSquareOut size={18} /></button>}
                <button onClick={() => setShowTime(true)} className='w-9 h-9 rounded-full grid place-items-center text-violet-600' title='時間' aria-label='時間' data-testid='story-time-open'><Clock size={18} /></button>
                <StoryAppearanceButton />
                <button onClick={onEdit} className='w-9 h-9 rounded-full grid place-items-center'><GearSix size={19} /></button>
            </div>
            <details className='group'>
                <summary className='list-none cursor-pointer px-5 pb-3 flex items-center gap-3'>
                    <span className='flex -space-x-1.5 shrink-0'>{lurking
                        ? <span className='w-7 h-7 rounded-full bg-slate-200 text-slate-500 border-2 border-stone-100 grid place-items-center text-[9px] font-bold relative z-10' title='旁觀'>觀</span>
                        : present.slice(0, 3).map(item => item.avatar
                            ? <TokenImg key={item.key} value={item.avatar} alt='' className='w-7 h-7 rounded-full object-cover border-2 border-stone-100 relative z-10' />
                            : <span key={item.key} className='w-7 h-7 rounded-full bg-violet-100 text-violet-700 border-2 border-stone-100 grid place-items-center text-[9px] font-bold relative z-10'>{item.name.slice(0, 1)}</span>)}{actors.slice(0, 2).map(actor => <TokenImg key={actor.id} value={actor.avatar} alt='' className='w-7 h-7 rounded-full object-cover border-2 border-stone-100' />)}</span>
                    <span className='min-w-0 flex-1'><strong className='block truncate text-[11px] text-slate-700'>{youLabel} · 角色：{sceneActorNames.join('、')}</strong><span className='block mt-0.5 truncate text-[9px] text-slate-400'>{entry.writesToCharacterMemory ? '真實時間陪伴' : '虛構劇場'}{activeMiniTheater ? ` · ${activeMiniTheater.name.replace(/^\S+小[剧劇][场場][｜·]?\s*/, '')}` : ''}</span></span>
                    <span className='shrink-0 text-[9px] font-bold text-slate-400' title={displayedTokenInfo.exact ? '本輪實際使用的完整上下文' : '按本輪完整上下文估算'}>{displayedTokenInfo.count > 0 ? `${(displayedTokenInfo.count / 1000).toFixed(displayedTokenInfo.count >= 10000 ? 0 : 1)}k` : '—'}</span>
                    <CaretDown size={13} className='shrink-0 text-slate-400 transition-transform group-open:rotate-180' />
                </summary>
                <div className='mx-5 mb-3 pt-3 border-t border-slate-200 grid grid-cols-2 gap-x-6 gap-y-3 text-[10px]'>
                    <div><span className='block text-[8px] font-bold text-slate-400'>你</span><span className='block mt-1 truncate text-slate-600'>{lurking ? '旁觀（只當作者）' : present.length === 1 && present[0].selection.type === 'user' ? '本人' : identityLabel}</span></div>
                    <div><span className='block text-[8px] font-bold text-slate-400'>記憶方式</span><span className='block mt-1 truncate text-slate-600'>{entry.writesToCharacterMemory ? '寫入角色記憶' : entry.archiveStrategy === 'summary' ? '獨立事件盒' : '獨立向量分區'}</span></div>
                    <div><span className='block text-[8px] font-bold text-slate-400'>結尾模塊</span><span className='block mt-1 truncate text-slate-600'>{activeMiniTheater?.name || '未啟用小劇場'}</span></div>
                    <div><span className='block text-[8px] font-bold text-slate-400'>完整上下文</span><span className='block mt-1 truncate text-slate-600'>{displayedTokenInfo.count > 0 ? `${sending ? '本輪' : '上輪'}${displayedTokenInfo.exact ? '使用' : '估算'} ${displayedTokenInfo.count.toLocaleString()} tokens` : '推進時統計全部內容'}</span></div>
                    <div><span className='block text-[8px] font-bold text-slate-400'>API 兼容</span><span className={`block mt-1 truncate ${entry.forceUserLastMessage ? 'font-semibold text-amber-700' : 'text-slate-600'}`}>{entry.forceUserLastMessage ? '400 兼容模式' : '原生預填（推薦）'}</span></div>
                    <div><span className='block text-[8px] font-bold text-slate-400'>採樣參數</span><span className={`block mt-1 truncate ${entry.omitSamplingParams ? 'font-semibold text-amber-700' : 'text-slate-600'}`}>{entry.omitSamplingParams ? '不發送高級參數' : '完整發送預設參數'}</span></div>
                </div>
            </details>
            {actors.length >= 2 && <div className='px-5 pb-2.5 flex items-center gap-1.5 overflow-x-auto no-scrollbar' role='group' aria-label='誰在場' data-testid='story-cast-picker'>
                <span className='shrink-0 text-[9px] font-bold text-slate-400'>在場</span>
                {actors.map(actor => {
                    const on = liveOnStage.includes(actor.id);
                    return <button key={actor.id} type='button' aria-pressed={on} disabled={sending} onClick={() => void toggleOnStage(actor.id)}
                        title={on ? `讓${actor.name}離席（下一段起）` : `讓${actor.name}回到現場（下一段起）`}
                        className={`shrink-0 h-7 pl-1 pr-2.5 rounded-full border flex items-center gap-1.5 text-[10px] font-bold transition disabled:opacity-50 ${on ? 'bg-white border-violet-300 text-violet-700' : 'bg-transparent border-dashed border-slate-300 text-slate-400'}`}>
                        <TokenImg value={actor.avatar} alt='' className={`w-5 h-5 rounded-full object-cover ${on ? '' : 'grayscale opacity-60'}`} />
                        <span className='max-w-[6rem] truncate'>{actor.name}</span>
                        {!on && <span className='text-[8px] font-normal'>不在</span>}
                    </button>;
                })}
            </div>}
        </header>
        {showTime && <StoryTimePage
            entry={entry}
            zone={timeZoneInfo}
            disabled={sending}
            onEntryChange={onEntryChange}
            onOpenSettings={() => { setShowTime(false); onEdit(); }}
            onClose={() => setShowTime(false)}
            toast={addToast}
        />}
        {showPlayMemory && <StoryPlayMemoryPage
            entry={entry}
            actors={actors}
            present={present}
            profileBase={userProfileBase}
            apiConfig={memoryLightOr(memoryPalaceConfig?.lightLLM, apiConfig)}
            onEntryChange={onEntryChange}
            onClose={() => setShowPlayMemory(false)}
        />}
        {showBridge && onBringToCompanion && <StoryBridgePage
            entry={entry}
            actors={actors}
            onStage={liveOnStage}
            present={present}
            profileBase={userProfileBase}
            linesOn={personaLinesEnabled}
            messages={messages}
            callCompletion={payload => callCompletion(payload, { temperature: 0.4, max_tokens: 800 }, undefined, [])}
            onCancel={() => setShowBridge(false)}
            onBring={request => { setShowBridge(false); const bridgeTime = bridgeStoryTime(storyTheaterClock(entryRef.current, timeZoneInfo), timeZoneInfo); if (bridgeTime) request = { ...request, time: bridgeTime }; trackEvent('剧情带去陪伴', { 剧情: entry.writesToCharacterMemory ? '真实时间陪伴' : '虚构剧场', 接回原本那场: request.rejoinStoryId ? '是' : '否' }); autoPlayMemory(1); onBringToCompanion(request); }}
        />}

        <main className='story-page-scroll flex-1 overflow-y-auto overflow-x-hidden [overflow-wrap:anywhere] px-5 py-7'>
            <div className='max-w-2xl mx-auto'>
                {messages.length === 0 ? <section className='py-10 border-y border-slate-200'>
                    <div className='text-[9px] tracking-[.25em] uppercase font-bold text-violet-500'>Opening note</div>
                    <h2 className='mt-3 text-3xl font-serif font-semibold leading-tight'>{entry.title}</h2>
                    <p className='mt-5 text-sm leading-7 text-slate-600 whitespace-pre-wrap'>{entry.premise || (canWriteOpening ? '人物與世界已經就位，可以讓故事先寫下第一幕。' : '寫下第一句話，讓人物走進這座只屬於本條劇情的劇場。')}</p>
                    <p className='mt-6 text-[10px] text-slate-400'>{canWriteOpening ? '輸入框留空，點擊推進即可開場' : '這一幕由你先落筆'}</p>
                </section> : entry.writesToCharacterMemory && <div className='mb-8 py-3 border-y border-amber-200 text-center text-[11px] text-amber-700'>和朋友們已經分別相處了一段時間……</div>}

                {pageCount > 1 && <StoryPagination className='mb-4' page={messagePage} pageCount={pageCount} onChange={setMessagePage} />}
                {pageArchivedIds.length > 0 && <div className='mb-7 px-1 flex items-center justify-between gap-3 text-[9px] text-slate-400'><span>本頁 {pageArchivedIds.length} 條歸檔原文 · 展開時才渲染正文</span><button onClick={togglePageArchives} className='shrink-0 px-3 py-1.5 rounded-full bg-white border border-slate-200 font-bold text-violet-600'>{allPageArchivesExpanded ? '全部收起' : '全部展開'}</button></div>}

                <div className='space-y-8'>
                    {pageMessages.map(message => {
                        const archived = mirrorArchived(message, entry);
                        if (archived) {
                            const archiveLabel = entry.writesToCharacterMemory
                                ? '已作為正常記憶歸檔'
                                : message.metadata?.theaterArchiveStrategy === 'vector'
                                    ? '已存入本劇情向量分區'
                                    : '已收進劇場事件盒';
                            const isExpanded = expandedArchivedIds.has(message.id);
                            return <details key={message.id} open={isExpanded} onToggle={event => setArchiveExpanded(message.id, event.currentTarget.open)} className='group border-y border-slate-200'>
                                <summary className='list-none cursor-pointer py-3 flex items-center gap-3 text-slate-400 [&::-webkit-details-marker]:hidden'>
                                    <Archive size={13} className='shrink-0' />
                                    <span className='min-w-0 flex-1'>
                                        <strong className='block text-[10px] font-semibold tracking-wide'>{archiveLabel}</strong>
                                        <span className='block mt-0.5 text-[9px]'>{message.role === 'user' ? writerLabel(message, '的推進') : '劇場正文'} · 展開查看原文</span>
                                    </span>
                                    <CaretDown size={14} className='shrink-0 transition-transform group-open:rotate-180' />
                                </summary>
                                {isExpanded && <div className='pb-5 pl-7'>
                                    {message.role === 'user'
                                        ? <p className='text-sm leading-7 text-slate-600 whitespace-pre-wrap'>{message.content}</p>
                                        : <StoryOutput content={message.content} affinityInputs={affinityInputsFromMessage(message, actors)} landed={landedOf(message)} />}
                                </div>}
                            </details>;
                        }
                        if (message.role === 'user') return <section key={message.id} {...pressHandlersFor(message)} className='pl-4 border-l-2 border-violet-300'><div className='text-[9px] tracking-[.16em] font-bold text-violet-500'>{writerLabel(message, '寫下')}</div><p className='mt-2 text-sm leading-7 text-slate-600 whitespace-pre-wrap'>{message.content}</p></section>;
                        const isLatest = message.id === messages[messages.length - 1]?.id;
                        const castChange = castChangeOf(message);
                        const castLine = castChange ? castChangeLabel(castChange, castNames) : '';
                        return <article key={message.id} {...pressHandlersFor(message)}><StoryOutput content={message.content} onChoose={choice => setInput(choice)} affinityInputs={affinityInputsFromMessage(message, actors)} landed={landedOf(message)} />{castLine && <div className='mt-3 flex items-center gap-2 text-[10px] text-slate-400' data-testid='story-cast-change'>
                            <span className='h-px w-6 bg-slate-300' />
                            <span className={castChange!.undone ? 'line-through' : ''}>{castLine}</span>
                            {castChange!.undone ? <span>（已撤回）</span> : isLatest && <button type='button' disabled={sending} onClick={() => void undoCastFor(message)} className='font-bold text-violet-600 disabled:opacity-40'>撤回</button>}
                        </div>}{isLatest && <div className='mt-4 flex items-center justify-end gap-2'><span className='w-1.5 h-1.5 rounded-full bg-violet-400' /><button disabled={sending} onClick={() => void send(message)} className='inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border border-slate-200 bg-white text-[10px] font-bold text-slate-500 disabled:opacity-40'>{rerollingId === message.id ? <SpinnerGap size={12} className='animate-spin' /> : <ArrowClockwise size={12} />}換一種寫法</button></div>}</article>;
                    })}
                </div>
                {pageCount > 1 && <StoryPagination className='mt-8' page={messagePage} pageCount={pageCount} onChange={setMessagePage} />}
                {archivedCount > 0 && <div className='mt-10 flex items-center justify-center gap-2 text-[9px] text-slate-400'><Archive size={13} />{archivedCount} 條舊內容已歸檔，仍會通過所選記憶方式參與續寫</div>}
                <div ref={bottomRef} className='h-6' />
            </div>
        </main>

        <div className='story-quick-preset pointer-events-none absolute inset-x-0 z-20 px-4'>
            <div className='max-w-2xl mx-auto flex justify-end pr-2'>
                <button onClick={() => setShowQuickPreset(true)} className='pointer-events-auto w-11 h-11 rounded-xl bg-violet-600 text-white shadow-lg grid place-items-center active:scale-95 transition-transform' title='本劇情快速預設' aria-label='本劇情快速預設'><SlidersHorizontal size={19} weight='bold' /></button>
            </div>
        </div>

        <footer className='story-safe-footer shrink-0 px-4 pt-3 bg-stone-100/95 backdrop-blur border-t border-slate-200'>
            <div className='max-w-2xl mx-auto'>
                {memoryStatus && <div className='mb-2 flex items-center gap-2 text-[10px] text-violet-600'><SpinnerGap size={13} className='animate-spin' />{memoryStatus}</div>}
                {!memoryStatus && playStatus && <div className='mb-2 flex items-center gap-2 text-[10px] text-violet-600' data-testid='story-play-memory-status'><SpinnerGap size={13} className='animate-spin' />{playStatus}</div>}
                {!sending && !memoryStatus && !input.trim() && pendingRetryInput && <div className='mb-2 text-[10px] text-violet-600'>上次續寫可能中斷了，點擊推進即可繼續</div>}
                {!sending && !memoryStatus && canWriteOpening && <div className='mb-2 text-[10px] text-violet-600'>準備好了，點擊推進讓故事寫下第一幕</div>}
                {affinityEnabled && <div className='mb-2 overflow-hidden rounded-2xl border border-rose-200 bg-rose-50/70'>
                    <button type='button' aria-expanded={showAffinityInput} onClick={() => setShowAffinityInput(value => !value)} className='w-full px-3 py-2.5 flex items-center gap-2 text-left'>
                        <HeartStraight size={15} weight={filledAffinityActorIds.length > 0 ? 'fill' : 'regular'} className='text-rose-500' />
                        <span className='min-w-0 flex-1'><strong className='block text-[10px] text-rose-800'>這輪關係備註 · 可選</strong><span className='block mt-0.5 truncate text-[9px] text-rose-500'>{filledAffinityActorIds.length > 0 ? `已填寫 ${filledAffinityActorIds.length} 位：${liveStageActors.filter(actor => filledAffinityActorIds.includes(actor.id)).map(actor => actor.name).join('、')}` : '先選擇角色，再分別填寫你對 TA 的變化'}</span></span>
                        <span className='text-[9px] font-bold text-rose-500'>{showAffinityInput ? '收起' : '填寫'}</span>
                    </button>
                    {showAffinityInput && <div className='px-3 pb-3 border-t border-rose-200/70'>
                        <div className='pt-3 flex gap-2 overflow-x-auto'>{liveStageActors.map(actor => { const filled = filledAffinityActorIds.includes(actor.id); const selected = selectedAffinityActor?.id === actor.id; return <button key={actor.id} type='button' onClick={() => setSelectedAffinityActorId(actor.id)} className={`shrink-0 px-2.5 py-2 rounded-xl flex items-center gap-2 border text-[10px] font-bold ${selected ? 'bg-white border-rose-300 text-rose-700' : 'border-transparent text-slate-500'}`}><TokenImg value={actor.avatar} alt='' className='w-6 h-6 rounded-full object-cover' /><span>{actor.name}</span><span className={`w-1.5 h-1.5 rounded-full ${filled ? 'bg-rose-500' : 'bg-slate-200'}`} /></button>; })}</div>
                        {multiAffinity && selectedAffinityActor && <div className='mt-3 flex items-center gap-1.5 overflow-x-auto no-scrollbar' role='group' aria-label='這條關係備註是哪一個你的' data-testid='story-affinity-user-picker'>
                            <span className='shrink-0 text-[9px] font-bold text-rose-600'>哪一個你</span>
                            {affinityUsers.map(user => {
                                const active = selectedAffinityUser?.key === user.key;
                                return <button key={user.key} type='button' aria-pressed={active} disabled={sending} onClick={() => setSelectedAffinityUserKey(user.key)}
                                    className={`shrink-0 h-7 px-2.5 rounded-full border flex items-center gap-1.5 text-[10px] font-bold ${active ? 'bg-rose-500 border-rose-500 text-white' : 'bg-white border-rose-200 text-slate-500'}`}>
                                    <span className='max-w-[6rem] truncate'>{user.name}</span>
                                    <span className={`w-1.5 h-1.5 rounded-full ${affinityDraftFilled(affinityDraftKey(selectedAffinityActor.id, user.key)) ? (active ? 'bg-white' : 'bg-rose-500') : (active ? 'bg-white/40' : 'bg-slate-200')}`} />
                                </button>;
                            })}
                        </div>}
                        {selectedAffinityActor && <div className='mt-3 pt-3 border-t border-rose-200/70'>
                            <div className='flex items-center justify-between gap-3'><div><span className='block text-[9px] font-bold text-rose-700'>{selectedAffinityUser?.name || '你'} → {selectedAffinityActor.name}</span><span className='block mt-0.5 text-[8px] text-slate-400'>{selectedAffinityUser ? `這一欄只改變「${selectedAffinityUser.name}」和這位角色的關係` : '這一欄只改變你和這位角色的關係'}</span></div><button type='button' onClick={() => setAffinityDrafts(current => { const next = { ...current }; delete next[selectedAffinityKey]; return next; })} className='text-[9px] font-bold text-slate-400'>清空這位</button></div>
                            <div className='mt-3 flex items-center gap-3'><span className='text-[9px] font-bold text-rose-600'>變化</span><input disabled={sending} type='range' min={-10} max={10} step={1} value={selectedAffinityDraft.delta} onChange={event => patchAffinityDraft(selectedAffinityKey, { delta: Number(event.target.value) })} className='min-w-0 flex-1 accent-rose-500' /><strong className={`w-8 text-right text-xs ${selectedAffinityDraft.delta > 0 ? 'text-rose-600' : selectedAffinityDraft.delta < 0 ? 'text-slate-600' : 'text-slate-400'}`}>{selectedAffinityDraft.delta >= 0 ? '+' : ''}{selectedAffinityDraft.delta}</strong></div>
                            <input disabled={sending} maxLength={200} value={selectedAffinityDraft.reason} onChange={event => patchAffinityDraft(selectedAffinityKey, { reason: event.target.value })} placeholder={`為什麼你對 ${selectedAffinityActor.name} 有這點變化？`} className='mt-2 w-full px-3 py-2.5 rounded-xl bg-white border border-rose-200 text-xs outline-none placeholder:text-slate-300' />
                            <div className='mt-2 grid grid-cols-2 p-1 rounded-xl bg-white border border-rose-200'><button type='button' disabled={sending} onClick={() => patchAffinityDraft(selectedAffinityKey, { awareness: 'unnoticed' })} className={`py-2 rounded-lg text-[9px] font-bold ${selectedAffinityDraft.awareness === 'unnoticed' ? 'bg-slate-100 text-slate-700' : 'text-slate-400'}`}><span className='inline-flex items-center gap-1'><EyeSlash size={12} />未察覺 · 只變氛圍</span></button><button type='button' disabled={sending} onClick={() => patchAffinityDraft(selectedAffinityKey, { awareness: 'noticed' })} className={`py-2 rounded-lg text-[9px] font-bold ${selectedAffinityDraft.awareness === 'noticed' ? 'bg-violet-100 text-violet-700' : 'text-slate-400'}`}><span className='inline-flex items-center gap-1'><Eye size={12} />已察覺 · 完全透視</span></button></div>
                            <div className='mt-2 text-[9px] leading-4 text-rose-500'>可以繼續點另一位角色填寫；沒有填寫的角色本輪保持原關係。</div>
                        </div>}
                    </div>}
                </div>}
                {present.length >= 2 && <div className='mb-2 flex items-center gap-1.5 overflow-x-auto no-scrollbar' role='group' aria-label='這段是誰寫的' data-testid='story-writer-picker'>
                    <span className='shrink-0 text-[9px] font-bold text-slate-400'>這段是誰</span>
                    {present.map(item => {
                        const active = activeWriterKeys.includes(item.key);
                        return <button key={item.key} type='button' aria-pressed={active} disabled={sending} onClick={() => toggleWriter(item.key)}
                            className={`shrink-0 h-7 pl-1 pr-2.5 rounded-full border flex items-center gap-1.5 text-[10px] font-bold transition disabled:opacity-50 ${active ? 'bg-violet-600 border-violet-600 text-white' : 'bg-white border-slate-200 text-slate-500'}`}>
                            {item.avatar ? <TokenImg value={item.avatar} alt='' className='w-5 h-5 rounded-full object-cover' /> : <span className={`w-5 h-5 rounded-full grid place-items-center text-[9px] ${active ? 'bg-white/25' : 'bg-violet-100 text-violet-700'}`}>{item.name.slice(0, 1)}</span>}
                            <span className='max-w-[6rem] truncate'>{item.name}</span>
                        </button>;
                    })}
                </div>}
                {lurking && <div className='mb-2 text-[10px] text-slate-400' data-testid='story-lurking-note'>旁觀中：你只當作者，寫旁白或導演指示，角色演自己的戲。</div>}
                <div className='flex items-end gap-2 p-2 rounded-2xl bg-white border border-slate-200 shadow-sm'>
                    <button type='button' onClick={() => void send(undefined, true)} disabled={sending || actors.length === 0} className='self-end h-11 shrink-0 px-3 rounded-xl border border-violet-200 bg-violet-50 text-violet-700 text-xs font-bold active:scale-95 transition-transform disabled:opacity-30' title='本輪不主動行動，讓劇情按當前預設繼續' aria-label='繼續當前劇情'>繼續</button>
                    {/* 看不見的中性標籤：iOS Safari 才不會拿提示字猜成聯絡資料、跳「自動填寫」（同見面輸入框，2026-12-17） */}
                    <label htmlFor="story-message-input" className="sr-only">Message</label>
                    <textarea id="story-message-input" value={input} onChange={event => setInput(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void send(); } }} disabled={sending} rows={2} placeholder={pendingRetryInput ? '留空並點擊推進，可繼續上次中斷' : canWriteOpening ? '也可以先寫一句；留空推進則由故事開場' : lurking ? '寫旁白、導演指示，或你希望故事發生的事……' : '寫下動作、對白、時間跳轉，或你希望故事發生的事……'} className='min-w-0 min-h-12 max-h-36 flex-1 px-2 py-2 bg-transparent text-sm leading-6 resize-none outline-none disabled:opacity-50' />
                    <button onClick={() => void send()} disabled={sending || (!input.trim() && !pendingRetryInput && !canWriteOpening)} title={!input.trim() && pendingRetryInput ? '繼續上次中斷' : canWriteOpening && !input.trim() ? '讓故事先開場' : '推進'} className='story-send-button self-end w-11 h-11 shrink-0 rounded-xl bg-slate-900 text-white grid place-items-center disabled:opacity-30'>{sending ? <SpinnerGap size={18} className='animate-spin' /> : <PaperPlaneTilt size={18} weight='fill' />}</button>
                </div>
                <div className='mt-2 text-center text-[9px] text-slate-400'>Ctrl / ⌘ + Enter 推進 · 長按樓層可編輯或刪除</div>
            </div>
        </footer>
        {showQuickPreset && <StoryQuickPresetPanel
            document={effectivePreset.document}
            hasOverride={Boolean(entry.presetOverride)}
            onApply={async document => { await onEntryChange({ ...entry, presetOverride: document, updatedAt: Date.now() }); addToast('快捷預設已應用到本劇情', 'success'); }}
            onReset={async () => { await onEntryChange({ ...entry, presetOverride: undefined, updatedAt: Date.now() }); addToast('已恢復本劇情的原預設', 'info'); }}
            onClose={() => setShowQuickPreset(false)}
        />}
        {messageMenu && <div className='fixed inset-0 z-[70] flex items-end bg-slate-900/25' onClick={() => setMessageMenu(null)}>
            <div className='story-safe-sheet w-full rounded-t-3xl bg-stone-100 px-5 pt-4 shadow-2xl' onClick={event => event.stopPropagation()}>
                <div className='mx-auto mb-4 h-1 w-9 rounded-full bg-slate-300' />
                <div className='flex items-start justify-between gap-4'><div><div className='text-[9px] tracking-[.18em] font-bold text-violet-500'>{messageMenu.role === 'user' ? writerLabel(messageMenu, '的推進') : '劇場正文'}</div><p className='mt-1 max-w-[75vw] truncate text-xs text-slate-500'>{messageMenu.content.replace(/<[^>]+>/g, ' ').trim()}</p></div><button onClick={() => setMessageMenu(null)} className='w-8 h-8 rounded-full grid place-items-center text-slate-400'><X size={16} /></button></div>
                <div className='mt-5 divide-y divide-slate-200 border-y border-slate-200'><button onClick={() => { setEditingMessage(messageMenu); setEditDraft(messageMenu.content); setMessageMenu(null); }} className='w-full py-4 flex items-center gap-3 text-left'><PencilSimple size={17} className='text-violet-600' /><span><strong className='block text-xs text-slate-700'>編輯這一層</strong><span className='block mt-0.5 text-[9px] text-slate-400'>{entry.writesToCharacterMemory ? '同步修改每位角色收到的鏡像內容' : '只修改本劇情沙盒'}</span></span></button><button onClick={() => { setDeletingMessage(messageMenu); setMessageMenu(null); }} className='w-full py-4 flex items-center gap-3 text-left'><Trash size={17} className='text-rose-500' /><span><strong className='block text-xs text-rose-600'>刪除這一層</strong><span className='block mt-0.5 text-[9px] text-slate-400'>不會自動刪除相鄰的推進或正文</span></span></button></div>
            </div>
        </div>}
        {editingMessage && <div className='fixed inset-0 z-[75] flex items-end overflow-y-auto overscroll-contain bg-slate-900/30' onClick={() => !mutatingMessage && setEditingMessage(null)}>
            <div className='story-safe-sheet story-keyboard-sheet flex max-h-full w-full flex-col overflow-y-auto overscroll-contain rounded-t-3xl bg-stone-100 px-5 pt-5 shadow-2xl' onClick={event => event.stopPropagation()}>
                <div className='flex items-center justify-between'><div><div className='text-[9px] tracking-[.18em] font-bold text-violet-500'>編輯樓層</div><h2 className='mt-1 text-base font-semibold'>{editingMessage.role === 'user' ? '修改這次推進' : '修改這段正文'}</h2></div><button disabled={mutatingMessage} onClick={() => setEditingMessage(null)} className='w-9 h-9 rounded-full grid place-items-center text-slate-400 disabled:opacity-30'><X size={17} /></button></div>
                {editingMessage.role === 'assistant' && <p className='mt-3 text-[9px] leading-4 text-amber-700'>正文中的結構標籤負責摺疊區渲染；可以修改內容，刪改成對標籤可能會讓該區退化為純文字。</p>}
                <ExpandableTextarea title={editingMessage.role === 'user' ? '修改這次推進' : '修改這段正文'} wrapperClassName='mt-4' autoFocus value={editDraft} onChange={setEditDraft} rows={8} className='w-full min-h-48 max-h-[48vh] overflow-y-auto overscroll-contain rounded-2xl border border-slate-200 bg-white p-4 text-xs leading-6 outline-none resize-y' />
                <button disabled={mutatingMessage || !editDraft.trim()} onClick={() => void saveMessageEdit()} className='mt-3 w-full h-12 rounded-2xl bg-slate-900 text-white text-xs font-bold disabled:opacity-30'>{mutatingMessage ? '正在同步…' : '保存這一層'}</button>
            </div>
        </div>}
        {deletingMessage && <div className='fixed inset-0 z-[75] flex items-end bg-slate-900/30' onClick={() => !mutatingMessage && setDeletingMessage(null)}>
            <div className='story-safe-sheet w-full rounded-t-3xl bg-stone-100 px-5 pt-5 shadow-2xl' onClick={event => event.stopPropagation()}>
                <div className='text-[9px] tracking-[.18em] font-bold text-rose-500'>刪除樓層</div><h2 className='mt-1 text-lg font-semibold'>只刪除選中的這一層？</h2><p className='mt-3 text-[10px] leading-5 text-slate-500'>相鄰樓層會保留。{entry.writesToCharacterMemory ? '尚未歸檔的角色側鏡像會一併刪除；已經被總結進長期記憶的舊內容不會被反向改寫。' : '本劇情的既有事件盒或向量歸檔不會被反向改寫。'}</p>
                <div className='mt-5 grid grid-cols-2 gap-3'><button disabled={mutatingMessage} onClick={() => setDeletingMessage(null)} className='h-12 rounded-2xl border border-slate-200 bg-white text-xs font-bold text-slate-600 disabled:opacity-30'>取消</button><button disabled={mutatingMessage} onClick={() => void deleteStoryMessage()} className='h-12 rounded-2xl bg-rose-600 text-white text-xs font-bold disabled:opacity-30'>{mutatingMessage ? '正在刪除…' : '確認刪除'}</button></div>
            </div>
        </div>}
    </div>;
};

export default StoryTheaterSession;
