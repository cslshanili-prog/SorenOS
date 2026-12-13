/**
 * 劇情的好感度結算（plans/affinity.md 13.2）：只有真實時間陪伴（writesToCharacterMemory）。
 *
 * 每段回覆存好後，這一段在場的演員 × 他認識的在場身份卡各算一次（scene: 'story'），用演員那條線的核心上下文、
 * 演員自己的情緒 API。算完把面板裡「角色對你」的分數換成系統的（面板開著才有），結果記在那段的
 * metadata.theaterAffinityLanded（畫面、下一輪提示詞都讀它）。虛構劇場不算。
 */
import type { APIConfig, CharacterProfile, Message, UserProfile } from '../../types';
import { DB } from '../../utils/db';
import { ContextBuilder } from '../../utils/context';
import { lineFor, lineView, withLineFields } from '../../utils/chatLine';
import { profileForPersonaKey } from '../../utils/userPersona';
import { resolveCharacterMeterApi } from '../../utils/characterApi';
import { storyActorPresence } from '../../utils/storyActorView';
import type { StoryPresent } from '../../utils/storyPresence';
import { messageWriters } from '../../utils/storyPresence';
import { overrideStoryCToUScores, storyPanelScoreOf, type StoryAffinityUser, type StorySystemScore } from '../../utils/storyTheater';
import { runAffinityOnlyEval } from '../../utils/affinity/evalRun';
import { affinityById, affinityOn } from '../../utils/affinity/registry';
import { personaTarget } from '../../utils/affinity/store';

export interface StoryLanded {
    characterId: string;
    characterName: string;
    /** 在場那一位的 key（'persona:<鍵>'） */
    userKey: string;
    userName: string;
    actual: number;
    /** 這一段動了多少（實際好感） */
    change: number;
    stage: number;
}

export interface StorySettleItem {
    actor: CharacterProfile;
    personaKey: string;
    user: Pick<StoryPresent, 'key' | 'name'>;
}

/** 誰對誰：這一段在場的演員 × 他認識的在場身份卡（面具、你演的角色不算） */
export function storySettleItems(stageActors: CharacterProfile[], present: StoryPresent[], profileBase: UserProfile, storyMsgs: Message[]): StorySettleItem[] {
    const personas = present.filter(p => p.kind === 'persona' && p.personaKey);
    const keys = personas.map(p => p.personaKey!);
    const out: StorySettleItem[] = [];
    for (const raw of stageActors) {
        if (!affinityOn(raw)) continue;
        const actor = withLineFields(profileBase, raw);
        const { known } = storyActorPresence(actor, keys, storyMsgs);
        for (const key of known) {
            const user = personas.find(p => p.personaKey === key)!;
            out.push({ actor, personaKey: key, user: { key: user.key, name: user.name } });
        }
    }
    return out;
}

const PANEL_RE = /<affinity_panel\b[\s\S]*?<\/affinity_panel\s*>/gi;
const TAG_RE = /<\/?[a-z_]{1,40}\b[^>]*>/gi;
const plain = (s: string) => String(s || '').replace(PANEL_RE, '').replace(TAG_RE, '').replace(/\s+/g, ' ').trim();

/** 最近幾段排成「誰：內容」（這一段前面加 ▶） */
export function storyHistoryText(msgs: Message[], roundIds: Set<number>, youLabel: string, limit = 8): string {
    return msgs.slice(-limit).map(m => {
        const text = plain(m.content).slice(0, 1200);
        if (!text) return '';
        const who = m.role === 'user'
            ? (messageWriters(m)?.map(w => w.name).join('、') || youLabel)
            : '劇情';
        return `${roundIds.has(m.id) ? '▶ ' : ''}${who}：${text}`;
    }).filter(Boolean).join('\n\n');
}

export async function settleStoryTurn(args: {
    items: StorySettleItem[];
    profileBase: UserProfile;
    apiConfig: APIConfig;
    /** 劇情到這一段為止（照 id 排，含這一段） */
    storyMsgs: Message[];
    userMessageId: number;
    replyId: number;
    title: string;
    youLabel: string;
}): Promise<StoryLanded[]> {
    const roundIds = [args.userMessageId, args.replyId].filter(id => id > 0);
    const history = storyHistoryText(args.storyMsgs, new Set(roundIds), args.youLabel);
    const out: StoryLanded[] = [];
    await Promise.all(args.items.map(async item => {
        const view = lineView(item.actor, lineFor(item.actor, item.personaKey));
        const target = personaTarget(view);
        const before = affinityById(target.id)?.state?.actual;
        const user = profileForPersonaKey(args.profileBase, item.personaKey);
        const api = resolveCharacterMeterApi(item.actor, args.apiConfig);
        if (api.baseUrl) {
            let context = '';
            try { context = ContextBuilder.buildCoreContext(view, user, true); } catch { context = `你是${item.actor.name}。\n${item.actor.systemPrompt || ''}`; }
            await runAffinityOnlyEval(view, user.name || item.user.name, context, [], api, {
                scene: 'story', appName: '劇情', messageIds: roundIds, historyText: history,
                historyTitle: `劇情「${args.title}」最近幾段（真實時間陪伴，「▶」是這一段）`,
                sceneNote: `這是真實時間陪伴的劇情，發生的事都算${item.actor.name}真的經歷；只看${item.actor.name}在場、知道的部分。`,
            }).catch(() => false);
        }
        const after = affinityById(target.id)?.state;
        if (!after || typeof before !== 'number') return;
        out.push({
            characterId: item.actor.id, characterName: item.actor.name, userKey: item.user.key, userName: item.user.name,
            actual: after.actual, change: Math.round((after.actual - before) * 10) / 10, stage: after.stage,
        });
    }));
    return out;
}

/** 面板那幾格（照 landed 換算成面板刻度） */
export function storySystemScores(landed: StoryLanded[], multi: boolean): StorySystemScore[] {
    return landed.map(l => {
        const score = storyPanelScoreOf(l.actual);
        const prev = storyPanelScoreOf(l.actual - l.change);
        return {
            characterId: l.characterId, characterName: l.characterName,
            ...(multi ? { userKey: l.userKey, userName: l.userName } : {}),
            score, delta: score - prev,
        };
    });
}

/** 算完寫回：metadata 記結果；面板開著就把那幾格換成系統的（中央＋鏡像同一份內容） */
export async function writeStoryLanded(args: {
    reply: Message;
    relatedIds: number[];
    landed: StoryLanded[];
    panel: boolean;
    users: StoryAffinityUser[];
}): Promise<void> {
    if (!args.landed.length) return;
    await DB.updateMessageMetadata(args.reply.id, previous => ({ ...previous, theaterAffinityLanded: args.landed }));
    if (!args.panel) return;
    const next = overrideStoryCToUScores(args.reply.content, storySystemScores(args.landed, args.users.length >= 2), args.users);
    if (next !== args.reply.content) await Promise.all(args.relatedIds.map(id => DB.updateMessage(id, next)));
}

/** 現在的分數（下一段的提示詞：讓模型照抄） */
export function currentStoryScores(items: StorySettleItem[], multi: boolean): StorySystemScore[] {
    const out: StorySystemScore[] = [];
    for (const item of items) {
        const state = affinityById(personaTarget(lineView(item.actor, lineFor(item.actor, item.personaKey))).id)?.state;
        if (!state) continue;
        out.push({
            characterId: item.actor.id, characterName: item.actor.name,
            ...(multi ? { userKey: item.user.key, userName: item.user.name } : {}),
            score: storyPanelScoreOf(state.actual), delta: 0,
        });
    }
    return out;
}
