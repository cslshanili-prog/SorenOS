/**
 * 私下找人交給雲端的「角色名片」（plans/side-messages-lively.md 第 3 批；契約 utils/sideCloudJob.ts）：本機這一半。
 *
 * 一張名片＝一位角色在雲端想一想、私訊回一句要用的東西，照本機那幾條路原本組的方式組
 * （想一想的核心上下文、私訊回一句的核心上下文、跟每位能私訊的角色之間那段：記憶宮殿召回、羈絆、備註、瞭解、好感、
 * 這一對的時鐘與動作描寫、還沒歸檔的對話），「現在幾點」和記憶宮殿兩段換成記號，雲端到點照每一對填。
 *
 * 誰要名片：想一想的那位，加上一串私訊可能傳到的人（從他的私訊名單往外三層）。內容變了才重傳，
 * 兩天沒重傳的也重傳一次（雲端那邊放 7 天沒人碰就清掉）。記憶宮殿召回每一對最多一小時重找一次、說話那位跟你的私聊動了就重找。
 */
import { sideRate, sideSwitchOn, SIDE_RATE_LINE_DEFAULT, SIDE_RATE_MAX } from '../../utils/sideRate';
import type { CharacterProfile, UserProfile } from '../../types';
import { ContextBuilder } from '../../utils/context';
import { speakingLanguageBlock } from '../../utils/chatLanguage';
import { isOnStage } from '../../utils/castRole';
import { isChatBlocked } from '../../utils/chatBlock';
import { lineFor, lineView } from '../../utils/chatLine';
import { describeClockNote, type DateClock } from '../../utils/dateStoryTime';
import type { StoryTimeMap } from '../../utils/storyTimeMap';
import { isPersonaLinesEnabled } from '../../utils/devDebug';
import { DB } from '../../utils/db';
import { charCredId } from '../../utils/amsgLlmCredentials';
import { pairLineId, pairSpeakerOf, pairTranscript } from '../../utils/pairLine';
import { contactOf, loadPairMessages } from '../../utils/pairChatRun';
import { crossPersonaNote } from '../../utils/pairSpeakerCore';
import { pairActionsNote, pairClockFor, pairSettingsFor } from '../../utils/pairSettings';
import { pairBondSuffix, parseTranscript, speakerCloudBase, speakerPalaceFor, topicText } from '../../utils/relationshipChat';
import { sideTargets } from '../../utils/sideMessage';
import { sideLogFor } from '../../utils/sideThink';
import { SIDE_CHAIN_MAX_HOPS } from '../../utils/sideThinkCore';
import { resolveTimeAwareness } from '../../utils/timeAwareness';
import { resolveCharTimeZone } from '../../utils/timezone';
import { cloudCalendarFields, resolveCharCalendar } from '../../utils/worldCalendar';
import { personaKeyForChar, resolveUserProfileForChar } from '../../utils/userPersona';
import { pairAffinityLines } from '../../utils/affinity/promptBlock';
import { SIDE_TIME_TOKEN, type SideCard, type SideEdge, type SideTimeSpec } from '../../utils/sideCloudJob';

/** 能有名片的人：關係線開著、在戲上、不是小號（私訊名單本來就不列小號） */
export const sideCardEligible = (c: CharacterProfile | undefined): c is CharacterProfile =>
    !!c && isPersonaLinesEnabled() && !c.altOf && isOnStage(c);

/** 一串私訊可能碰到的人：從想一想的那位沿著私訊名單往外三層（含他自己） */
export function sideCloudReach(thinker: CharacterProfile, characters: CharacterProfile[], profileBase: UserProfile): CharacterProfile[] {
    const seen = new Map<string, CharacterProfile>([[thinker.id, thinker]]);
    let frontier = [thinker];
    for (let hop = 0; hop < SIDE_CHAIN_MAX_HOPS && frontier.length; hop++) {
        const next: CharacterProfile[] = [];
        for (const c of frontier) {
            for (const t of sideTargets(c, { characters, profileBase, multiPersona: true }).chars) {
                const other = characters.find(x => x.id === t.id);
                if (!sideCardEligible(other) || seen.has(other.id)) continue;
                seen.set(other.id, other);
                next.push(other);
            }
        }
        frontier = next;
    }
    return [...seen.values()];
}

/**
 * 想一想的系統段（ContextBuilder.buildCoreContext(view, user, true, …, timeOptions)）做成模板：「當前時間」換成記號。
 * 剛好跨過一分鐘兩次算的對不上就重來；真的對不上就照原樣（時間停在組的那一刻）。
 *
 * 有時鐘（跟你私聊那條線的私聊時鐘，2026-12-24）：timeOptions 帶本機那份（sideThinkRun 的 sideCoreTimeOptions），
 * 時間那段到點照「跟現實差多少」或「停在哪一刻」現寫（跟 buildSideEdge 同一個做法）。沒給＝照現實、跟以前一字不差。
 */
export function thinkCoreTemplate(
    view: CharacterProfile,
    user: UserProfile,
    opts?: {
        timeOptions?: { now?: number; clockNote?: string; skipUserHoliday?: boolean; memoryTime?: StoryTimeMap };
        clock?: DateClock | null;
        /** 組的這一刻（現實） */
        now?: number;
    },
): { template: string; time: SideTimeSpec | null } {
    const t = opts?.timeOptions;
    const clock = opts?.clock || null;
    let block = '';
    let core = '';
    for (let i = 0; i < 3; i++) {
        block = ContextBuilder.buildTimeAwarenessBlock(view, {
            ...(t?.now !== undefined ? { now: t.now, clockNote: t.clockNote } : {}), userTz: user.timezone,
        });
        core = t ? ContextBuilder.buildCoreContext(view, user, true, undefined, undefined, t) : ContextBuilder.buildCoreContext(view, user, true);
        if (!block || core.includes(block)) break;
    }
    const level = resolveTimeAwareness(view);
    // 說話語言（想一想寫出去的私訊照它寫；跟 sideThinkRun 本機那份同一個位置）
    const lang = speakingLanguageBlock(view.chatLanguage);
    if (!block || level === 'none' || !core.includes(block)) return { template: `${core}${lang}`, time: null };
    const realNow = opts?.now ?? Date.now();
    return {
        template: `${core.replace(block, () => SIDE_TIME_TOKEN)}${lang}`,
        time: {
            // 年份寫法另外放 era（舊的 Worker 照公元寫，不會寫成「民國 1931 年」）
            level, tz: resolveCharTimeZone(view), ...cloudCalendarFields(resolveCharCalendar(view)), userTz: user.timezone,
            ...(clock ? {
                clockNote: describeClockNote(clock),
                ...(clock.frozen ? { frozenAt: clock.now } : { offsetMs: clock.now - realNow }),
            } : {}),
        },
    };
}

// ─── 記憶宮殿召回的快取（每一對一份） ───────────────────

const PALACE_TTL_MS = 60 * 60_000;
const palaceCache = new Map<string, { sig: string; at: number; palace: string; plates: string }>();

/** 測試用 */
export const clearSidePalaceCache = (): void => palaceCache.clear();

type SpeakerBase = Awaited<ReturnType<typeof speakerCloudBase>>;

async function palaceFor(a: CharacterProfile, b: CharacterProfile, userA: UserProfile, base: SpeakerBase, now: number) {
    if (!a.memoryPalaceEnabled) return { palace: '', plates: '' };
    const last = base.recentMsgs[base.recentMsgs.length - 1];
    const sig = `${base.recentMsgs.length}:${last?.id ?? ''}:${last?.timestamp ?? ''}`;
    const key = `${a.id}>${b.id}`;
    const hit = palaceCache.get(key);
    if (hit && hit.sig === sig && now - hit.at < PALACE_TTL_MS) return hit;
    // 記憶上的日期照這一對的時鐘（跟本機 runRealConversation → buildSpeakerContext 同一把）
    const fresh = await speakerPalaceFor(a, base.recentMsgs, b.name, userA.name, pairClockFor(a, b, now));
    palaceCache.set(key, { sig, at: now, ...fresh });
    return fresh;
}

/** a 私訊 b 時 a 那一段（runPairRound → runRealConversation 給 A 的那些） */
export async function buildSideEdge(args: {
    a: CharacterProfile;
    b: CharacterProfile;
    userA: UserProfile;
    profileBase: UserProfile;
    base: SpeakerBase;
    now: number;
}): Promise<SideEdge> {
    const { a, b, userA, base, now } = args;
    const userB = resolveUserProfileForChar(args.profileBase, b);
    const samePersona = personaKeyForChar(args.profileBase, b) === personaKeyForChar(args.profileBase, a);
    const contact = contactOf(a, b);
    const clock = pairClockFor(a, b, now);
    const time: SideTimeSpec | null = !base.time ? null : clock
        ? {
            level: base.time.level, tz: base.time.tz,
            ...(base.time.timeline ? { timeline: base.time.timeline } : {}), ...(base.time.era ? { era: base.time.era } : {}),
            userTz: userA.timezone, clockNote: describeClockNote(clock),
            ...(clock.frozen ? { frozenAt: clock.now } : { offsetMs: clock.now - now }),
        }
        : base.time;
    const pairId = pairLineId(a.id, b.id);
    const msgs = await loadPairMessages(a.id, b.id);
    const aAll = parseTranscript(pairTranscript(msgs, a.id));
    const archived = Math.min(contact?.archivedThru ?? 0, aAll.length);
    // 被私訊後想一想讀的那幾則（本機 sideThinkRun 的 dm 場合：最近 40 則裡有字的、最後 20 則）
    const recent = (await DB.getRecentMessagesByCharId(pairId, 40)).filter(m => typeof m.content === 'string' && m.content.trim());
    const { palace, plates } = await palaceFor(a, b, userA, base, now);
    const summary = topicText(contact?.topicBox);
    const affinityLines = pairAffinityLines(a, b.id, b.name);
    return {
        pairId, otherName: b.name, time, palace, plates,
        bond: pairBondSuffix(a, b.name, b.id),
        crossNote: samePersona ? '' : `\n${crossPersonaNote(userA.name, b.name, userB.name)}`,
        ...(contact?.note ? { note: contact.note } : {}),
        ...(contact?.learned ? { learned: contact.learned } : {}),
        ...(summary ? { summary } : {}),
        affinity: contact?.affinity ?? 0,
        ...(affinityLines.length ? { affinityLines } : {}),
        ...(pairSettingsFor(a, b).onlineActions ? { actionsNote: pairActionsNote(a) } : {}),
        tail: aAll.slice(archived),
        history: recent.slice(-20).map(m => ({ isMe: pairSpeakerOf(m) === a.id, text: String(m.content) })),
    };
}

/** 一位角色的名片 */
export async function buildSideCard(args: {
    char: CharacterProfile;
    characters: CharacterProfile[];
    profileBase: UserProfile;
    now: number;
}): Promise<SideCard> {
    const { char: c, characters, profileBase, now } = args;
    const user = resolveUserProfileForChar(profileBase, c);
    const think = thinkCoreTemplate(c, user);
    const base = await speakerCloudBase(c, user);
    const targets = sideTargets(c, { characters, profileBase, multiPersona: true });
    const blocked = targets.personas.filter(p => isChatBlocked(lineView(c, lineFor(c, p.key)))).map(p => p.key);
    const edges: Record<string, SideEdge> = {};
    for (const t of targets.chars) {
        const other = characters.find(x => x.id === t.id);
        if (!other) continue;
        edges[other.id] = await buildSideEdge({ a: c, b: other, userA: user, profileBase, base, now });
    }
    const tz = resolveCharTimeZone(c);
    const rate = sideRate(c.sideMessagesRate, SIDE_RATE_LINE_DEFAULT);
    return {
        v: 1, charId: c.id, name: c.name, refreshedAt: now, credId: charCredId(c.id, 'side'),
        canThink: sideSwitchOn(c.sideMessagesOff), ...(rate < SIDE_RATE_MAX ? { thinkRate: rate } : {}), ...(tz ? { tz } : {}),
        thinkCore: think.template, thinkTime: think.time, userName: user.name,
        speakerCore: base.template, recent: base.recent,
        targets, ...(blocked.length ? { blocked } : {}),
        log: sideLogFor(c.id, now), edges,
    };
}

/** 名片的指紋（不看 refreshedAt）：一樣就不用重傳 */
export function sideCardHash(card: SideCard, cred?: unknown): string {
    const text = JSON.stringify({ ...card, refreshedAt: 0 }) + (cred ? JSON.stringify(cred) : '');
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
    return `${text.length.toString(36)}-${(h >>> 0).toString(36)}`;
}
