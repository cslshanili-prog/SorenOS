/**
 * 角色之間「讓 AI 補齊他們的過往」的 App 那半（plans/bond-backstory.md）：
 * 叫 AI（兩人的人設一起帶）→ 清單（純邏輯在 utils/bond/backstory.ts）→ 你勾了收下 → 寫卡、紀念日、天數、路線、他們現在；
 * 每一次收下記在 bonds.backstoryRuns，能整次撤回。
 */
import type { APIConfig, BondEntry, CharacterProfile } from '../../types';
import type { ResolvedSpace } from './space';
import { DB } from '../../utils/db';
import { ContextBuilder } from '../../utils/context';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { extractContent, safeFetchJson } from '../../utils/safeApi';
import { bondFinalLock } from '../../utils/bond/prompt';
import {
    backstoryCandidates, buildBackstoryPrompt, entriesOfRun, knownForBackstory, parseBackstory, planBackstory,
    type BackstoryItem,
} from '../../utils/bond/backstory';
import { buildStoryLetterPrompt, cleanStoryLetter, countBucket } from '../../utils/bond/storyExtract';
import { bondEntriesOf } from '../../utils/bond/entryRegistry';
import { deleteBondEntries, saveBondEntries } from '../../utils/bond/entries';
import { bondOrBlank, ensureSpaceOpen, updateBond } from '../../utils/bond/store';
import { applyRouteChange } from '../../utils/bond/model';
import { storyChapters } from '../../utils/bond/story';
import { charParticipant, newEvent } from '../../utils/calendarEvents';
import { askAs } from './storyWriteback';
import { pairViewLines, recentPairChat, relationLineOf } from './storyRun';
import { trackEvent } from '../../utils/analytics';

export interface BackstoryDraft {
    items: BackstoryItem[];
    /** 哪幾樣沒成功（清單照樣給） */
    failed: string[];
}

/** 叫 AI 整理他們的過往：兩人的人設（含記憶）放 system，一次寫完；信的全文由寄信的那位另外寫 */
export async function prepareBackstory(space: ResolvedSpace, characters: CharacterProfile[], apiConfig: APIConfig, signal?: AbortSignal): Promise<BackstoryDraft> {
    const a = space.char, b = space.other;
    if (!b) throw new Error('這不是角色之間的空間');
    const api = resolveCharacterChatApi(a, apiConfig);
    if (!api.baseUrl || !api.apiKey) throw new Error('還沒設定 API');
    const recent = await recentPairChat(space, characters, 30).catch(() => [] as string[]);
    const prompt = buildBackstoryPrompt({
        aName: a.name, bName: b.name, relationLines: pairViewLines(space), routeNow: relationLineOf(space),
        today: space.todayKey, recentChat: recent.join('\n'), known: knownForBackstory(bondEntriesOf(space.id)),
    });
    const lock = bondFinalLock(space.bond, b.name);
    const system = `下面是兩個角色的設定。\n\n【${a.name}】\n${ContextBuilder.buildRoleSettingsContext(a)}\n\n【${b.name}】\n${ContextBuilder.buildRoleSettingsContext(b)}`;
    const data = await safeFetchJson(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey}` },
        body: JSON.stringify({
            model: api.model,
            messages: [{ role: 'system', content: system }, { role: 'user', content: lock ? `${prompt}\n\n${lock}` : prompt }],
            temperature: 0.8,
            max_tokens: 6000,
        }),
        ...(signal ? { signal } : {}),
    }, 1, 240_000, { appName: '羈絆', charId: a.id, charName: a.name, purpose: '補齊過往' });
    const parsed = parseBackstory(extractContent(data), a.name, b.name, space.todayKey);
    if (!parsed) throw new Error('這次沒整理出來，再試一次');
    const items = backstoryCandidates(parsed, { route: space.bond.route, stage: space.bond.stage || 'friend', stageLabel: space.bond.stageLabel });
    const failed: string[] = [];
    // 信：寄信的那位用自己的口吻寫全文
    const letters = items.filter((i): i is Extract<BackstoryItem, { kind: 'letter' }> => i.kind === 'letter');
    await Promise.all(letters.map(async it => {
        const from = it.from === 'a' ? a : b;
        const to = it.from === 'a' ? b : a;
        try {
            const raw = await askAs(from, apiConfig, buildStoryLetterPrompt({ fromName: from.name, toName: to.name, about: it.about, title: '他們的過往', summary: parsed.overview || it.about }), 1500, '補齊過往・信', signal);
            it.text = cleanStoryLetter(raw);
        } catch {
            if (!failed.includes('信')) failed.push('信');
        }
    }));
    return { items, failed };
}

/** 收下勾了的：卡、紀念日、天數、路線、他們現在；記一次 run 供撤回。回傳寫了幾項 */
export async function applyBackstory(space: ResolvedSpace, items: BackstoryItem[]): Promise<{ count: number; calendar: number }> {
    const a = space.char, b = space.other!;
    const runId = `bs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const bond = bondOrBlank(space.id);
    const plan = planBackstory(items, { bondId: space.id, runId, aId: a.id, bId: b.id, days: bond.days });
    if (plan.entries.length) await saveBondEntries(plan.entries);
    const calendarIds: string[] = [];
    for (const an of plan.anniversaries) {
        const ev = newEvent({
            owner: charParticipant(a.id), participants: [charParticipant(b.id)], title: an.title, start: an.date, allDay: true,
            kind: 'anniversary', repeat: 'yearly', charRemembers: true, ...(an.note ? { note: an.note } : {}), source: 'ai',
        });
        await DB.saveCalendarEvent(ev);
        calendarIds.push(ev.id);
    }
    const now = Date.now();
    const chapter = storyChapters(bondEntriesOf(space.id)).at(-1)?.story?.chapter || 0;
    await ensureSpaceOpen(space.id, 'user');
    await updateBond(space.id, cur => {
        let next = cur;
        // 路線、階段：清單上你勾了才有（AI 不能自己改路線）；算「修正設定」
        if (plan.route) next = applyRouteChange(next, plan.route, { kind: 'fix', storyDay: space.todayKey, note: '補齊過往', now });
        const run = {
            id: runId, at: now, calendarIds, count: items.length,
            ...(plan.days ? { prevDays: cur.days, setDays: plan.days } : {}),
            ...(plan.overview ? { prevOverview: cur.pairOverview, setOverviewAt: now } : {}),
        };
        return {
            ...next,
            ...(plan.days ? { days: plan.days } : {}),
            ...(plan.overview ? { pairOverview: { text: plan.overview, at: now, chapter } } : {}),
            backstoryRuns: [...(cur.backstoryRuns || []), run],
            updatedAt: now,
        };
    });
    trackEvent('补齐过往', { 动作: '收下', 件数: countBucket(items.length) });
    return { count: items.length, calendar: calendarIds.length };
}

/**
 * 撤回這一次：卡、紀念日刪掉；天數、他們現在如果收下後沒再改過就還原。路線不回退（要改去路線頁）。
 */
export async function retractBackstory(spaceId: string, runId: string): Promise<number> {
    const bond = bondOrBlank(spaceId);
    const run = (bond.backstoryRuns || []).find(r => r.id === runId);
    if (!run) return 0;
    const cards: BondEntry[] = entriesOfRun(bondEntriesOf(spaceId), runId);
    if (cards.length) await deleteBondEntries(cards.map(e => e.id));
    for (const id of run.calendarIds) await DB.deleteCalendarEvent(id).catch(() => undefined);
    await updateBond(spaceId, cur => {
        const sameDays = run.setDays && JSON.stringify(cur.days) === JSON.stringify(run.setDays);
        const sameOverview = run.setOverviewAt && cur.pairOverview?.at === run.setOverviewAt;
        const next = { ...cur, backstoryRuns: (cur.backstoryRuns || []).filter(r => r.id !== runId), updatedAt: Date.now() };
        if (sameDays && run.prevDays) next.days = run.prevDays;
        if (sameOverview) { if (run.prevOverview) next.pairOverview = run.prevOverview; else delete next.pairOverview; }
        return next;
    });
    trackEvent('补齐过往', { 动作: '撤回', 件数: countBucket(cards.length + run.calendarIds.length) });
    return cards.length + run.calendarIds.length;
}
