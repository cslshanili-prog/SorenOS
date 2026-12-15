/**
 * 好感度建檔（plans/affinity.md 4.3）：一條線第一次要用時，背景裡估一次起點。
 *
 * 讀的材料：私聊真的會送出去的那份系統提示詞（只看不送：角色卡、世界、關係、記憶…）、這條線的每日總結、
 * 最近的聊天；舊數字當參考（日程/情緒的好感度舊分、羈絆的親近與信任）。用戶指定了起始關係就照它的階段。
 * 估的時候告訴模型你們實際相處了多少（幾則、幾段、幾條記憶）；估得跟這個量對不上（才聊一段就④、
 * 六維平均太高、指標太高，用戶指定的階段也照樣檢查六維）退回重估一次——檢查是本機算的，只有對不上
 * 才多問一次；還是一樣就照量往下收（fitEstimateToEvidence），標成待確認。
 * 材料裡寫明的前史也算共同經歷（2026-12-15）：模型照抄那句原文，本機確認真的在材料裡（backstoryQuoteHolds）
 * 就不照相處的量設上限；有前史卻六維全負、連牽掛也負的，再看一眼（mixedFeelingsReason，第二次照收）。
 *
 * OSContext 聽 AFFINITY_BUILD_REQUEST_EVENT 叫 runAffinityBuild；同一條線同時只跑一份。
 */
import type { APIConfig, CharacterProfile, GroupProfile, UserProfile } from '../../types';
import { DB } from '../../utils/db';
import { buildChatRequestPayload } from '../../utils/chatRequestPayload';
import { resolveCharacterMeterApi } from '../../utils/characterApi';
import { safeFetchJson } from '../../utils/safeApi';
import { extractAssistantText } from '../../utils/emotionApply';
import { parseJsonObject } from '../../utils/bond/outputPromptCore';
import { memoriesForLine } from '../../utils/bond/timeline';
import { bondForChar } from '../../utils/bond/registry';
import { bondEntriesOf } from '../../utils/bond/entryRegistry';
import { pairBondId } from '../../utils/bond/model';
import { lineArgOf, linePatchForChar, lineView } from '../../utils/chatLine';
import type { ChatLine } from '../../types';
import { lineViewPersonaKey } from '../../utils/userPersona';
import { normalizeAliases } from '../../utils/charIdentity';
import { anomalyReason, backstoryQuoteHolds, estimateEvidence, fitEstimateToEvidence, mixedFeelingsReason, pairHasBackstory, type EstimateEvidence } from '../../utils/affinity/engine';
import { buildAffinityEstimatePrompt, parseAffinityEstimate, type EstimateInput, type ParsedEstimate } from '../../utils/affinity/prompt';
import { affinityById, affinityForChar, affinityIdForChar, affinityOn, pairTarget, type AffinityTarget } from '../../utils/affinity/registry';
import { applyAffinityBuild, markAffinityBuilding, personaTarget } from '../../utils/affinity/store';
import { loadPairMessages, pairAffinityContext, pairHistoryText, pairOldHints } from './pairMaterials';
import { trackEvent } from '../../utils/analytics';

export interface AffinityBuildDeps {
    userProfile: UserProfile;
    groups: GroupProfile[];
    apiConfig: APIConfig;
}

/** 日程/情緒以前的「好感度」預設條目（plans/affinity.md 第 7 節：建檔時拿它的分數當參考） */
export const STARTER_AFFECTION_PREFIX = 'cm_starter_aff_affection_';

/**
 * 建檔用過舊分之後，把那條線的舊「好感度」條目拿掉（plans/affinity.md 第 7 節；用戶自己加的條目不動）。
 * 回要存到角色卡（本人，不是視圖）上的 patch；這條線沒有那條就回 null。
 */
export function retireStarterAffectionPatch(base: CharacterProfile, line: ChatLine): Partial<CharacterProfile> | null {
    const list = lineView(base, line).affinities || [];
    const kept = list.filter(m => !m.id.startsWith(STARTER_AFFECTION_PREFIX));
    if (kept.length === list.length) return null;
    return linePatchForChar(base, line, { affinities: kept });
}

const running = new Set<string>();

const flatten = (content: any): string => typeof content === 'string' ? content
    : Array.isArray(content) ? content.map((p: any) => (p?.type === 'text' ? p.text : '[圖片]')).join(' ') : '';

/** 舊數字（只當參考） */
export function oldHintsFor(char: CharacterProfile): string[] {
    const hints: string[] = [];
    const meter = (char.affinities || []).find(m => m.id.startsWith(STARTER_AFFECTION_PREFIX) && typeof m.value === 'number');
    if (meter) hints.push(`以前「${meter.title || '好感度'}」記的是 ${meter.value}${meter.range === 'bipolar' ? '（-100～100）' : '（0～100）'}${meter.statusNote ? `，當時的說法：「${meter.statusNote}」` : ''}`);
    const feeling = bondForChar(char)?.feeling;
    if (feeling) hints.push(`羈絆那邊記的親近 ${Math.round(feeling.closeness)}、信任 ${Math.round(feeling.trust)}（0～100）`);
    return hints;
}

async function ask(char: CharacterProfile, apiConfig: APIConfig, prompt: string): Promise<ParsedEstimate | null> {
    const api = resolveCharacterMeterApi(char, apiConfig);
    if (!api.baseUrl) throw new Error('還沒設定 API');
    const data = await safeFetchJson(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey || 'sk-none'}` },
        body: JSON.stringify({ model: api.model, messages: [{ role: 'user', content: prompt }], temperature: 0.4, max_tokens: 3000, stream: false }),
    }, 2, 120_000, { appName: '好感度', charId: char.id, charName: char.name, purpose: '好感度建檔' });
    return parseAffinityEstimate(parseJsonObject(extractAssistantText(data?.choices?.[0]?.message) || ''));
}

/**
 * 替這條線（char 是那條線的視圖）建檔。force＝重新估（已經建過也照樣跑，頁面上的「重估」）。
 */
export async function runAffinityBuild(char: CharacterProfile, deps: AffinityBuildDeps, opts: { force?: boolean } = {}): Promise<boolean> {
    if (!affinityOn(char)) return false;
    const id = affinityIdForChar(char);
    if (running.has(id)) return false;
    const existing = affinityForChar(char);
    if (existing?.start && !opts.force) return false;
    // 上次失敗的：半小時內不自動再試（每輪聊天都會來要），頁面上按「重估」不擋
    if (!opts.force && existing?.buildError && Date.now() - existing.updatedAt < 30 * 60_000) return false;
    running.add(id);
    try {
        await markAffinityBuilding(char, true);
        const otherName = deps.userProfile.name || '你';

        // 私聊真的會送出去的那份（只看不送）：拿系統提示詞當角色那頭的材料
        const { messages, totalCount } = await DB.getRecentMessagesWithCount(lineArgOf(char), 60).catch(() => ({ messages: [] as any[], totalCount: 0 }));
        let context = '';
        let history = '';
        try {
            const payload = await buildChatRequestPayload({
                char: { ...char }, userProfile: deps.userProfile, groups: deps.groups, emojis: [], categories: [],
                historyMsgs: messages, contextLimit: Math.max(1, messages.length),
                visionApiConfig: deps.apiConfig.visionApi, recallEntryPoint: 'chat_app', inspect: true,
            });
            context = payload.systemPrompt || '';
            history = payload.cleanedApiMessages.slice(-40)
                .map((m: any) => `${m.role === 'assistant' ? char.name : otherName}：${flatten(m.content).slice(0, 600)}`).join('\n');
        } catch (e) {
            console.warn('[好感度] 建檔組上下文失敗，改用簡單版', e);
            context = `你是${char.name}。\n${char.systemPrompt || ''}`;
            history = messages.slice(-40).map(m => `${m.role === 'assistant' ? char.name : otherName}：${String(m.content || '').slice(0, 600)}`).join('\n');
        }
        const lineMemories = memoriesForLine(char.memories, lineViewPersonaKey(char) || char.primaryPersonaKey, char.primaryPersonaKey)
            .sort((a, b) => a.date.localeCompare(b.date));
        const summaries = lineMemories.slice(-60)
            .map(m => `［${m.date}］${(m.summary || '').replace(/\s+/g, ' ').slice(0, 240)}`);
        const evidence = estimateEvidence({
            times: messages.map(m => m.timestamp), totalMessages: totalCount,
            memoryDates: lineMemories.map(m => m.date),
        });
        const setupStart = existing?.setup?.start;
        const { flagged, hasHistory } = await estimateAndApply(char, personaTarget(char), deps.apiConfig, {
            charName: char.name, otherName, context,
            memories: summaries.join('\n'), history,
            ...(setupStart ? { setupStart } : {}),
            oldHints: oldHintsFor(char),
            evidence,
        }, evidence, [otherName, ...normalizeAliases(deps.userProfile.aliases, otherName)]);
        trackEvent('好感度建档', { 方式: setupStart ? '指定起始' : hasHistory ? '估算' : '第一印象', 待确认: flagged ? '是' : '否' });
        return true;
    } catch (e: any) {
        console.warn('[好感度] 建檔失敗', e);
        await markAffinityBuilding(char, false, e?.message || '建檔失敗').catch(() => {});
        return false;
    } finally {
        running.delete(id);
    }
}

/**
 * 估一次、不合理退回重估、收下（身份卡和角色之間共用）。用誰的 API、權重、難度都照 char（看的那一方）。
 */
async function estimateAndApply(
    char: CharacterProfile, target: AffinityTarget, apiConfig: APIConfig,
    base: EstimateInput, evidence: EstimateEvidence, otherNames: string[],
): Promise<{ flagged: boolean; hasHistory: boolean }> {
    const setupStart = base.setupStart;
    const fixedStage = setupStart?.stage;
    // 模型照抄的前史要真的在送出去的材料裡、講的是兩人之間，才當成有前史（不照相處的量限制）
    const materials = `${base.context}\n${base.memories}`;
    const quoted = (e: ParsedEstimate) => !!e.backstory && backstoryQuoteHolds(e.backstory, materials, otherNames);
    const evFor = (e: ParsedEstimate): EstimateEvidence => (quoted(e) ? { ...evidence, backstory: true } : evidence);
    const pin = (e: ParsedEstimate | null) => (e && setupStart ? { ...e, stage: setupStart.stage, stageFact: setupStart.reason } : e);
    const again = (reason: string) => ask(char, apiConfig, buildAffinityEstimatePrompt({ ...base, retryReason: reason })).catch(() => null).then(pin);

    let est = pin(await ask(char, apiConfig, buildAffinityEstimatePrompt(base)));
    if (!est) est = pin(await ask(char, apiConfig, buildAffinityEstimatePrompt({ ...base, retryReason: '上一次輸出不是要求的 JSON' })));
    if (!est) throw new Error('這次沒估出來');

    let flagged = false;
    let ev = evFor(est);
    // 檢查在本機算，不打 API；只有對不上才多問一次
    const problem = anomalyReason(est, ev, fixedStage);
    if (problem) {
        const lost = est.backstory && !quoted(est) ? '；backstory 寫的那句不算：要照抄材料裡寫明兩人之間發生過什麼的原文（只寫個性的不算），沒有就留空' : '';
        const next = await again(problem + lost);
        const nextEv = next ? evFor(next) : ev;
        if (next && !anomalyReason(next, nextEv, fixedStage)) { est = next; ev = nextEv; }
        else {
            // 還是一樣：照相處的量往下收，標待確認
            est = fitEstimateToEvidence(next || est, next ? nextEv : ev, fixedStage);
            ev = next ? nextEv : ev;
            flagged = true;
        }
    } else {
        // 第二眼：有前史卻六維全負、連牽掛也負，再問一次，第二次怎麼估就照收（只要量對得上）
        const look = mixedFeelingsReason(est, ev);
        if (look) {
            const next = await again(look);
            if (next && !anomalyReason(next, evFor(next), fixedStage)) { est = next; ev = evFor(next); }
        }
    }
    const hasHistory = evidence.occasions > 0 || !!ev.backstory;
    const backstory = quoted(est) ? est.backstory : undefined;

    await applyAffinityBuild(char, {
        stage: est.stage, dims: est.dims,
        ...(est.indicators ? { indicators: est.indicators } : {}),
        ...(est.conduct ? { conduct: est.conduct } : {}),
    }, {
        how: hasHistory ? 'estimate' : 'fresh',
        ...(est.stageFact ? { stageFact: est.stageFact } : {}),
        ...(est.why ? { why: est.why } : {}),
        ...(backstory ? { backstory } : {}),
        ...(flagged ? { flagged: true } : {}),
    }, target);
    return { flagged, hasHistory };
}

const pairRunning = new Set<string>();

/**
 * 角色之間（第 4 批）：替「from 怎麼看 to」建檔。材料是 from 的人設、from 眼中的 to（角色卡關係、
 * 手機聯絡人的備註、瞭解、話題盒）、他們之間的羈絆段、這條角色私聊線最近的訊息；
 * 舊數字（聯絡人好感、家園的關係值）只當參考。
 */
export async function runPairAffinityBuild(from: CharacterProfile, to: CharacterProfile, deps: { apiConfig: APIConfig }, opts: { force?: boolean } = {}): Promise<boolean> {
    if (!affinityOn(from) || from.id === to.id) return false;
    const target = pairTarget(from.id, to.id);
    if (pairRunning.has(target.id)) return false;
    const existing = affinityById(target.id);
    if (existing?.start && !opts.force) return false;
    if (!opts.force && existing?.buildError && Date.now() - existing.updatedAt < 30 * 60_000) return false;
    pairRunning.add(target.id);
    try {
        await markAffinityBuilding(from, true, undefined, target);
        const msgs = await loadPairMessages(from.id, to.id).catch(() => []);
        const names = new Map([[from.id, from.name], [to.id, to.name]]);
        const history = pairHistoryText(msgs, names, undefined, 60);
        const stories = storySummariesOf(from.id, to.id);
        // 角色卡關係欄寫了對方、或人設直接提到對方（名字、別名）：有寫明的前史，不照聊天的量限制
        const backstory = pairHasBackstory(from, to);
        const evidence = estimateEvidence({
            times: msgs.map(m => m.timestamp),
            // 他們的故事一章算一段相處（沒有日子，用 id 區分）
            memoryDates: stories.map((_, i) => `story-${i}`),
            backstory,
        });
        const setupStart = existing?.setup?.start;
        const { flagged, hasHistory } = await estimateAndApply(from, target, deps.apiConfig, {
            charName: from.name, otherName: to.name,
            context: pairAffinityContext(from, to),
            memories: stories.join('\n'),
            memoriesTitle: `${from.name}和${to.name}之間寫下來的故事（摘要）`,
            history,
            historyTitle: `${from.name}和${to.name}最近的私下聊天`,
            otherIsChar: true,
            ...(setupStart ? { setupStart } : {}),
            oldHints: await pairOldHints(from, to),
            evidence,
        }, evidence, [to.name, ...normalizeAliases(to.aliases, to.name)]);
        trackEvent('好感度建档', { 方式: setupStart ? '指定起始' : hasHistory ? '估算' : '第一印象', 待确认: flagged ? '是' : '否' });
        return true;
    } catch (e: any) {
        console.warn('[好感度] 角色之間建檔失敗', e);
        await markAffinityBuilding(from, false, e?.message || '建檔失敗', target).catch(() => {});
        return false;
    } finally {
        pairRunning.delete(target.id);
    }
}

/** 他們的故事（羈絆第 6 批）每一章的摘要，照章節排 */
function storySummariesOf(aId: string, bId: string): string[] {
    try {
        return bondEntriesOf(pairBondId(aId, bId))
            .filter(e => e.kind === 'story' && e.status === 'published' && e.story)
            .sort((x, y) => (x.story!.chapter || 0) - (y.story!.chapter || 0))
            .map(e => `第${e.story!.chapter || '?'}章〈${e.title || ''}〉${(e.story!.summary || e.text || '').replace(/\s+/g, ' ').slice(0, 300)}`);
    } catch {
        return [];
    }
}
