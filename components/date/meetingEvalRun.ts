/**
 * 好幾個人的見面：每輪之後一次評所有在場角色，再照原本那套分別落地（plans/meeting-merge.md 第 5 節）。
 *
 * - 一次請求（主角的情緒 API）：誰評情緒、誰評對你的好感、誰評對誰（角色之間）由這裡決定，提示詞與解析在 utils/meetingEval.ts。
 * - 情緒：主角照一對一那套（線下情緒獨立寫 story.emotion、不然寫回角色身上）；其他人開了線下情緒獨立寫 story.emotions[自己]，
 *   沒開寫回自己身上（跟私聊共用）。時鐘一律照這場見面（主角的）。
 * - 好感：對你照那位看你的那條線（landAffinityFromEval）；角色之間照 pairTarget，落了就把手機聯絡人的好感跟著改。
 *   事件都記這一輪的正本訊息 id，重新生成、刪除時 rollbackAffinityForMessages(null, …) 一起撤回。
 * 失敗只記日誌（情緒失敗跳一次提示），不擋見面。一對一不走這裡（utils/dateEmotion.ts 的 runDateEmotionEval）。
 */
import type { CharacterProfile, DateStory } from '../../types';
import type { ApiMessage } from '../../utils/datePrompts';
import type { ApiLike } from '../../utils/apiCenter';
import type { MeetingGathered } from '../../utils/meetingMultiPayload';
import {
    applyDateEmotionRaw, applyMeetingGuestEmotionRaw, applySharedDateEmotionRaw, isDateEmotionIndependent, shouldEvaluateDateEmotion,
    splitForEmotionEval,
} from '../../utils/dateEmotion';
import { buffsForEvaluation, dateEmotionTime, emotionSkipNote } from '../../utils/emotionDecay';
import { meetingClockTz } from '../../utils/meetingPlace';
import { formatCalendarClock, resolveCharCalendar } from '../../utils/worldCalendar';
import { isEmotionEvalSkipped } from '../../utils/devDebug';
import { affinitySectionInput, landAffinityFromEval } from '../../utils/affinity/evalRun';
import { pairTarget } from '../../utils/affinity/registry';
import { resolveCharacterMeterApi } from '../../utils/characterApi';
import { safeFetchJson } from '../../utils/safeApi';
import { announceEmotionFailed, extractAssistantText } from '../../utils/emotionApply';
import { announceChatGen, CHAT_GEN_EVENTS } from '../../utils/chatGenEvents';
import { trackEvent } from '../../utils/analytics';
import { buildMeetingEvalPrompt, meetingEvalNeeded, parseMeetingEval, type MeetingEvalMember } from '../../utils/meetingEval';
import { mirrorPairContact } from '../affinity/pairSettleRun';
import { emotionEvalFromNote, emotionLineKey, emotionNamesPeople } from '../../utils/emotionLine';

type FnUpdater = (id: string, updates: (prev: CharacterProfile) => Partial<CharacterProfile>) => void;

interface PlannedMember extends MeetingEvalMember {
    /** 照它看你的那條線的角色卡（檔案照著寫的那張；情緒照它） */
    view: CharacterProfile;
    /** 對你的好感落在哪條線（towardUser 那段；好幾個你時是 towardUsers 各自的鍵 → 那條線上的它） */
    userViews: Record<string, CharacterProfile>;
    /** towardUser 那段是哪張卡（設過在場的你才有） */
    userKey?: string;
    /** 原樣的角色卡（情緒、手機聯絡人） */
    raw: CharacterProfile;
    isHost: boolean;
    /** 這一段它在跟哪幾張卡說話（情緒總結記下來，utils/emotionLine.ts）：設過在場的你是它認識、在場的那幾張，不然是它那條線 */
    writtenKeys: string[];
}

/** 這一輪誰要評什麼（沒開、沒建檔的不評；角色之間沒建檔的方向會發建檔請求，這次先不評） */
export function planMeetingEval(input: {
    story: DateStory;
    gathered: Pick<MeetingGathered, 'onStage'> & Partial<Pick<MeetingGathered, 'present'>>;
    characters: CharacterProfile[];
    host: CharacterProfile;
    userName: string;
    /** 這一段在場的（回覆落地的 stage）；沒給＝收集時在場的 */
    stage?: string[];
}): PlannedMember[] {
    const time = dateEmotionTime(input.host, input.story);
    // 時鐘是主角這場的：寫成字照這場的時區（同一個地方設了照那邊，utils/meetingPlace.ts）與主角的曆法
    const fmt = (ms: number) => formatCalendarClock(ms, meetingClockTz(input.story, input.host), resolveCharCalendar(input.host));
    const skipEmotion = isEmotionEvalSkipped();
    const stage = input.stage ? new Set(input.stage) : null;
    const actors = input.gathered.onStage.filter(a => !stage || stage.has(a.view.id));
    return actors.map(actor => {
        const view = actor.view;
        const raw = actor.isHost ? input.host : input.characters.find(c => c.id === view.id) || view;
        const lineKey = emotionLineKey(view, actor.profile);
        const writtenKeys = input.gathered.present ? [...(actor.knownKeys || [])] : (actor.knowsUser && lineKey ? [lineKey] : []);
        const emotion = !skipEmotion && shouldEvaluateDateEmotion(view)
            ? (() => {
                const buffs = buffsForEvaluation(view.activeBuffs, time);
                const hasInjection = !!(view.buffInjection || '').trim();
                const skipNote = buffs.length || hasInjection ? emotionSkipNote(time, view.buffInjectionAt, fmt) : '';
                // 總結是別張身份卡那邊寫的：說一聲（只認識一張卡、旁觀時沒有）
                const fromNote = writtenKeys.length && hasInjection ? emotionEvalFromNote(view, actor.profile, writtenKeys) : '';
                const namesPeople = emotionNamesPeople(view);
                return {
                    buffs, hasInjection, scheduleStyle: view.scheduleStyle,
                    ...(skipNote ? { skipNote } : {}), ...(fromNote ? { fromNote } : {}), ...(namesPeople ? { namesPeople } : {}),
                };
            })()
            : undefined;
        // 對在場的你：沒設過照它認識的那張卡；設過了每張它認識、這段在場的卡各一份（那條線的好感度），旁觀不評
        const present = input.gathered.present;
        let towardUser: ReturnType<typeof affinitySectionInput> = null;
        let userKey: string | undefined;
        const userViews: Record<string, CharacterProfile> = {};
        const towardUsers: NonNullable<MeetingEvalMember['towardUsers']> = [];
        if (!present) {
            towardUser = actor.knowsUser ? affinitySectionInput(view, actor.profile.name || input.userName) : null;
        } else {
            const cards = (actor.knownKeys || []).flatMap(key => {
                const card = present.find(p => p.personaKey === key);
                const lineView = actor.lineViews?.[key];
                const sectionInput = card && lineView ? affinitySectionInput(lineView, card.name) : null;
                return card && lineView && sectionInput ? [{ key, name: card.name, view: lineView, input: sectionInput }] : [];
            });
            for (const card of cards) userViews[card.key] = card.view;
            if (cards.length === 1) { towardUser = cards[0].input; userKey = cards[0].key; }
            else if (cards.length >= 2) towardUsers.push(...cards.map(({ key, name, input }) => ({ key, name, input })));
        }
        const towardOthers = actors
            .filter(other => other.view.id !== view.id)
            .map(other => ({ id: other.view.id, name: other.view.name, input: affinitySectionInput(view, other.view.name, pairTarget(view.id, other.view.id)) }))
            .filter((o): o is { id: string; name: string; input: NonNullable<typeof o.input> } => !!o.input);
        return {
            id: view.id, name: view.name, view, raw, isHost: actor.isHost, userViews, writtenKeys,
            ...(userKey ? { userKey } : {}),
            ...(emotion ? { emotion } : {}),
            ...(towardUser ? { towardUser } : {}),
            ...(towardUsers.length ? { towardUsers } : {}),
            towardOthers,
        };
    });
}

async function askOnce(prompt: string, api: { baseUrl: string; apiKey: string; model: string; stream?: boolean }, meta: { charId: string; charName: string }, members: number): Promise<string> {
    const baseUrl = api.baseUrl.replace(/\/+$/, '');
    const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${api.apiKey || 'sk-none'}` };
    // 每位的 injection＋innerState 都很長，額度跟著人數給（太小會被截成半截 JSON）
    const body = { model: api.model, messages: [{ role: 'user', content: prompt }], temperature: 0.85, max_tokens: Math.min(16000, 8000 + 4000 * Math.max(0, members - 1)) };
    const evalMeta = { appName: '見面', charId: meta.charId, charName: meta.charName, purpose: '情緒評估' };
    let data: any;
    try {
        data = await safeFetchJson(`${baseUrl}/chat/completions`, {
            method: 'POST', headers,
            body: JSON.stringify({ ...body, stream: !!api.stream, ...(api.stream ? { stream_options: { include_usage: true } } : {}) }),
        }, 2, 0, evalMeta);
    } catch (e: any) {
        if (!api.stream) throw e;
        // 跟一個角色那份同一招：串流被拒就非串流重發一次
        console.warn('🎭 [Emotion] meeting eval streamed failed, retrying non-stream:', e?.message);
        data = await safeFetchJson(`${baseUrl}/chat/completions`, { method: 'POST', headers, body: JSON.stringify({ ...body, stream: false }) }, 1, 0, evalMeta);
    }
    return extractAssistantText(data?.choices?.[0]?.message) || '';
}

export async function runMeetingEval(input: {
    story: DateStory;
    gathered: Pick<MeetingGathered, 'onStage'> & Partial<Pick<MeetingGathered, 'present'>>;
    /** 全部角色（原樣） */
    characters: CharacterProfile[];
    /** 主角（原樣、照主角那條線） */
    host: CharacterProfile;
    userName: string;
    messages: ApiMessage[];
    reply: string;
    apiConfig: ApiLike & { baseUrl: string; apiKey: string; model: string; stream?: boolean };
    /** 這一輪的正本訊息 id（你那則＋這則回覆） */
    messageIds: number[];
    stage?: string[];
    updateCharacter?: FnUpdater;
}): Promise<void> {
    const { story, host, apiConfig } = input;
    const messageIds = input.messageIds.filter(id => typeof id === 'number' && id > 0);
    const members = planMeetingEval(input);
    if (!meetingEvalNeeded(members)) return;
    const meter = resolveCharacterMeterApi(host, apiConfig);
    const own = host.emotionConfig?.api?.baseUrl ? host.emotionConfig.api : null;
    const api = { baseUrl: meter.baseUrl, apiKey: meter.apiKey, model: meter.model, stream: (own as any)?.stream ?? !!apiConfig.stream };
    if (!api.baseUrl) return;
    const { systemPrompt, history } = splitForEmotionEval(input.messages, input.reply);
    const spectate = !!input.gathered.present && input.gathered.present.length === 0;
    const prompt = buildMeetingEvalPrompt({ members, userName: input.userName, systemPrompt, history, spectate });
    const feeling = members.filter(m => m.emotion);
    const size = members.length >= 3 ? '3+' : String(members.length);
    feeling.forEach(m => announceChatGen(CHAT_GEN_EVENTS.emotionStart, { charId: m.id, charName: m.name }));
    try {
        const raw = await askOnce(prompt, api, { charId: host.id, charName: host.name }, members.length);
        const parsed = raw ? parseMeetingEval(raw, members) : null;
        if (!parsed) {
            trackEvent('见面多人评估', { 人数: size, 结果: '读不懂' });
            if (feeling[0]) announceEmotionFailed(feeling[0].raw, raw ? '見面的多人評估輸出不是可解析的 JSON（模型掉格式，可換個評估模型試試）' : '評估模型沒有輸出內容');
            return;
        }
        trackEvent('见面多人评估', { 人数: size, 结果: '成功' });
        // 一位一位落（同一場故事的情緒要依序寫，不然後寫的會蓋掉先寫的）
        for (const member of members) {
            const result = parsed.get(member.id);
            if (!result) continue;
            if (member.emotion && result.emotion) {
                try {
                    // 記下這一段在跟誰說話（旁觀時是空的＝不知道，畫面不標）
                    const keys = member.writtenKeys;
                    if (member.isHost) {
                        if (isDateEmotionIndependent(host)) await applyDateEmotionRaw(result.emotion, host, story.id, keys);
                        else await applySharedDateEmotionRaw(result.emotion, host, story, host, keys);
                    } else if (isDateEmotionIndependent(member.raw)) {
                        await applyMeetingGuestEmotionRaw(result.emotion, member.raw, host, story.id, keys);
                    } else {
                        await applySharedDateEmotionRaw(result.emotion, member.raw, story, host, keys);
                    }
                } catch (e: any) {
                    announceEmotionFailed(member.raw, `見面的情緒評估結果落庫失敗：${e?.message || '未知錯誤'}`);
                }
            }
            if (member.towardUser && result.affinity) {
                const lineView = (member.userKey && member.userViews[member.userKey]) || member.view;
                await landAffinityFromEval(JSON.stringify(result.affinity), lineView, { scene: 'date', messageIds });
            }
            // 好幾個你：每張卡那條線各落一份
            for (const you of member.towardUsers || []) {
                const got = result.users.get(you.key);
                const lineView = member.userViews[you.key];
                if (got && lineView) await landAffinityFromEval(JSON.stringify(got), lineView, { scene: 'date', messageIds });
            }
            for (const other of member.towardOthers) {
                const pair = result.pairs.get(other.id);
                if (!pair || !messageIds.length) continue;
                const ok = await landAffinityFromEval(JSON.stringify(pair), member.view, { scene: 'date', messageIds, target: pairTarget(member.id, other.id) });
                const otherRaw = members.find(m => m.id === other.id)?.raw || input.characters.find(c => c.id === other.id);
                if (ok && input.updateCharacter && otherRaw) mirrorPairContact(member.raw, otherRaw, input.updateCharacter);
            }
        }
    } catch (e: any) {
        console.warn('🎭 [Emotion] meeting eval failed:', e?.message);
        trackEvent('见面多人评估', { 人数: size, 结果: '失败' });
        if (feeling[0]) announceChatGen(CHAT_GEN_EVENTS.emotionFailed, { charId: feeling[0].id, charName: feeling[0].name, reason: e?.message || '請求失敗' });
    } finally {
        feeling.forEach(m => announceChatGen(CHAT_GEN_EVENTS.emotionEnd, { charId: m.id, charName: m.name }));
    }
}
