/**
 * 群聊組請求：群頭（群名、時間、共享場景、話題盒）、每位成員的角色檔案塊、導演／各自發言那一則。
 * GroupChat 送出去的和角色頁「上下文」統計（plans/context-insight.md）共用這一份；畫面上的狀態
 * （在場的身份、群身份、表情包、條數上限）由呼叫方整理成 GroupPromptEnv 傳進來。
 */
import type { CharacterProfile, GroupProfile, Message, UserProfile } from '../../types';
import { DB } from '../db';
import { ContextBuilder, type CoreContextSections } from '../context';
import { injectMemoryPalace } from '../memoryPalace/pipeline';
import { prepareInspectRecall } from '../memoryPalace/inspectRecall';
import { loadCharacterContextMessages } from '../chatContextRange';
import { stickerNameFromUrl } from '../messageFormat';
import { speakingLanguageBlock } from '../chatLanguage';
import { personaKeyForChar, personaNameForKey, profileForPersonaKey, resolveUserProfileForChar } from '../userPersona';
import { knowsPersona, lineArgOf, lineFor, lineView } from '../chatLine';
import { presentLinkLines } from '../personaLinks';
import { distinctPersonaNote } from '../personaSpeaker';
import { sceneBondNote } from '../bond/scene';
import { buildHtmlPrompt } from '../htmlPrompt';
import { buildGroupSideMessageNote, buildSideMessagePrompt, sideTargets } from '../sideMessage';
import { sideSwitchOn, type SideRoll } from '../sideRate';
import { claimantPersonaKey } from './redpacket';
import { buildMemberTimeline, DEFAULT_MEMBER_TIMELINE_CAP } from './timeline';
import { distinctGroupPersonaSection, groupMessagePersonaKey, makeUserLineLabeler } from './memberPersona';
import { focalKnownKey, memberPresence } from './presence';
import { buildKnownPeopleNote, membersKnownPeople } from './knownPeople';
import { buildDirectorInstruction, buildEmojiContextStr, buildGroupHistoryBlock, buildRoundRobinInstruction, groupRoundBubbles, withoutGroupStyle, withPresetThinkingRule, type GroupHistoryBlock } from './prompts';
import { buildGroupTopicContext } from './topicBoxes';
import { assembleGroupPreset, loadGroupPresetDoc } from '../groupPresetSession';
import { presetThinkingEntry } from '../presetThinking';
import { clockWall, describeClockNote } from '../dateStoryTime';
import { loadLineStoryTime, chatMemoryTimeFor } from '../lineStoryTimeLoad';
import type { LineStoryTime } from '../lineStoryTime';
import type { StoryTimeMap } from '../storyTimeMap';
import { nowInTimeZone, resolveCharTimeZone } from '../timezone';
import { calendarStamp, formatCalendarText, resolveCharCalendar } from '../worldCalendar';
import { formatRelativeAge } from './relativeTime';
import { groupClockFor, type GroupClock } from './groupClock';
import { loadPairContextText } from '../pairContext';

type Emoji = { name: string; url: string; categoryId?: string };
type GroupApiMessage = { role: string; content: any };

/** 畫面上的狀態，整理成組提示詞要的那幾樣 */
export interface GroupPromptEnv {
    group: GroupProfile;
    /** 全部角色（名字查詢、成員、私下找人的對象） */
    characters: CharacterProfile[];
    profileBase: UserProfile;
    /** 群裡「你」那張卡的資料（presentKeys 第一張，或群指定的） */
    groupUserProfile: UserProfile;
    groupPersonaKey: string;
    /** 在場的身份；一張都沒有＝旁觀 */
    presentKeys: string[];
    personaLinesEnabled: boolean;
    virtualTime: { hours: number; minutes: number };
    /** 群裡一共幾則（對話範例要不要附） */
    totalMsgCount: number;
    emojis: Emoji[];
    categories: Array<{ id: string; name: string; [k: string]: any }>;
    /** 只看不送：不做記憶宮殿召回（門牌照讀），成員檔案塊另外交出各段 */
    inspect?: boolean;
    /**
     * 這一輪私下找人擲出來的（群聊頁每輪擲，plans/side-messages-lively.md 第 10 節）：沒中的那種這一輪不教。
     * 沒給＝只看開關（角色頁「上下文」統計照開著的樣子算）
     */
    sideRoll?: SideRoll;
    /** 現在（測試用） */
    now?: number;
}

export const isLurking = (env: Pick<GroupPromptEnv, 'presentKeys'>) => env.presentKeys.length === 0;

/** 成員檔案裡的說話語言（聊天語言設定；沒設就是空字串）。 */
export const memberLanguageBlock = (member: CharacterProfile): string => speakingLanguageBlock(member.chatLanguage);

/** 群裡上一則到現在多久（有故事時鐘時兩個時刻都是故事裡的，深夜照時鐘那個時區的鐘點判斷） */
export const groupTimeGapHint = (lastMsgTimestamp: number, now = Date.now(), tz?: string): string => {
    const diffHours = Math.floor((now - lastMsgTimestamp) / (1000 * 60 * 60));
    const diffMins = Math.floor((now - lastMsgTimestamp) / (1000 * 60));
    const diffDays = Math.floor(diffHours / 24);

    const currentHour = tz ? nowInTimeZone(tz, new Date(now)).getHours() : new Date(now).getHours();
    const isNight = currentHour >= 23 || currentHour <= 6;

    if (diffMins < 10) return '聊天正在火熱進行中，大家都很活躍。';
    if (diffMins < 60) return `距離上次發言過了 ${diffMins} 分鐘，話題可能有點冷場。`;
    if (diffHours < 12) return `距離上次發言過了 ${diffHours} 小時。${isNight ? '現在是深夜。' : ''}`;
    if (diffHours < 24) return `距離上次發言過了 ${diffHours} 小時，群裡安靜了大半天。`;
    // 隔天以上：明確"日子已經過去了"，別把上一條當作剛剛發生、無縫續上舊話題。
    return `距離群裡上一條消息已經過了 ${diffDays} 天（${diffHours} 小時）。這段時間是真實流逝的——各自都過了好幾天的生活，之前那個話題早就不是"剛才"的事了。除非有人明確重新提起，別當無事發生、直接續上幾天前那句話；更自然的是有種"好久沒聊了"的重啟感，或者乾脆聊點新的。`;
};

/**
 * 這條線上次私聊是多久以前。有故事時鐘時（群的時鐘或那條線自己的，utils/groupChat/groupClock.ts）
 * 給 `time`：上一則照那條線的故事時間線放、現在照群裡的故事時刻；沒給照現實、一字不差。
 */
export const privateTimeGap = async (
    charId: ReturnType<typeof lineArgOf>,
    now = Date.now(),
    time?: { at: (m: Message) => number },
): Promise<string> => {
    // includeProcessed=true：私聊被記憶宮殿歸檔（高水位以下）後仍然算"聊過"，
    // 否則全量歸檔過的角色會被誤報成"從未私聊過"
    const [lastMsg] = await DB.getRecentMessagesByCharId(charId, 1, true);
    if (!lastMsg) return '從未私聊過';
    const lastAt = time ? time.at(lastMsg) : lastMsg.timestamp;
    const diffMins = Math.floor((now - lastAt) / (1000 * 60));
    const diffHours = Math.floor(diffMins / 60);
    const diffDays = Math.floor(diffHours / 24);

    if (diffMins < 60) return '剛剛才私聊過';
    if (diffHours < 24) return `${diffHours}小時前私聊過`;
    return `${diffDays}天前私聊過`;
};

/** 群裡沒被禁言的成員（被禁言的不進上下文） */
export const activeGroupMembers = (env: Pick<GroupPromptEnv, 'group' | 'characters'>): CharacterProfile[] =>
    env.characters.filter(c => env.group.members.includes(c.id) && !env.group.mutedMemberIds?.includes(c.id));

const liveOf = (env: GroupPromptEnv, msgs: Message[]) => msgs.filter(m => m.id > (env.group.archivedThroughMessageId || 0));

/**
 * 這個群現在幾點（utils/groupChat/groupClock.ts）：沒設＝跟著成員跟你私聊的時鐘。沒有時鐘＝null，提示詞一字不差。
 * 同一個 env 算一次（群頭、每位成員、歷史用同一個時刻）。
 */
const clockCache = new WeakMap<GroupPromptEnv, GroupClock | null>();
export const groupClockOf = (env: GroupPromptEnv): GroupClock | null => {
    if (clockCache.has(env)) return clockCache.get(env)!;
    const gc = groupClockFor({
        group: env.group, characters: env.characters, profileBase: env.profileBase,
        presentKeys: env.presentKeys, groupPersonaKey: env.groupPersonaKey, userTz: env.groupUserProfile.timezone,
    }, env.now ?? Date.now());
    clockCache.set(env, gc);
    return gc;
};

/**
 * 群裡召回的記憶、記憶庫的日期照哪把尺：「現在」是群裡的故事時刻；記憶照它那條線（見面來的照那場見面）換，
 * 那條線照現實的就照群的時鐘。群沒有時鐘時照那條線自己的（也沒有就 undefined＝照現實、一字不差）。
 */
export async function groupMemoryTime(gc: GroupClock | null, line: CharacterProfile | null, realNow = Date.now()): Promise<StoryTimeMap | undefined> {
    const own = line ? await chatMemoryTimeFor(line, realNow).catch(() => undefined) : undefined;
    if (!gc || gc.clock.off) return own;
    // 記憶那邊用設備的時區排日期：群的鐘照它的時區讀（dateStoryTime.ts 的 clockWall）
    const wall = clockWall({ tz: gc.clock.tz ?? gc.tz });
    return { now: wall(gc.clock.now), at: own?.at ?? (realMs => wall(gc.clock.map(realMs))), ...(own?.atStory ? { atStory: own.atStory } : {}) };
}

/**
 * 兩種模式共用：系統頭（群名/時間/共享場景）。
 * 共享場景塊（用戶檔案 + 共有世界書 + 共有 worldview）——每個角色都"看見"的
 * 舞台只描述一次，避免按成員數 N 倍複製；角色的人設/印象/記憶仍保持完整。
 */
export const buildGroupSystemHeader = (env: GroupPromptEnv, currentMsgs: Message[], groupMembers: CharacterProfile[]) => {
    const { group, characters, groupUserProfile, presentKeys, profileBase, virtualTime } = env;
    const lastMsg = currentMsgs[currentMsgs.length - 1];
    const now = env.now ?? Date.now();
    // 群的故事時鐘（自訂時間、跟著成員的私聊）：現在幾點、隔了多久都照故事裡的；時間停著就不說隔了多久
    const gc = groupClockOf(env);
    const timeGapInfo = gc
        ? (gc.clock.frozen ? null : lastMsg ? groupTimeGapHint(gc.clock.map(lastMsg.timestamp), gc.clock.now, gc.tz) : "這是群聊的第一條消息。")
        : lastMsg ? groupTimeGapHint(lastMsg.timestamp, now) : "這是群聊的第一條消息。";
    // 帶上完整日期（年月日 + 星期），只給 HH:MM 時角色感知不到"過了幾天"——
    // 這正是"很久以後還無縫續上舊話題"的一個來源。virtualTime 只有時分，日期取真實當天。
    const nowDate = new Date(now);
    const weekNames = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'];
    const clockNote = gc ? describeClockNote(gc.clock) : '';
    const currentTimeStr = gc
        ? `${formatCalendarText(gc.clock.now, gc.tz, gc.timeline)}${gc.followName ? `（跟著${gc.followName}那邊的時間）` : ''}${clockNote ? `。${clockNote}` : ''}`
        : `${nowDate.getFullYear()}年${nowDate.getMonth() + 1}月${nowDate.getDate()}日 ${weekNames[nowDate.getDay()]} ${virtualTime.hours.toString().padStart(2, '0')}:${virtualTime.minutes.toString().padStart(2, '0')}`;
    const sharedScene = ContextBuilder.buildGroupSharedScene(groupMembers, groupUserProfile, liveOf(env, currentMsgs), {
        userAbsent: isLurking(env),
        presentUsers: presentKeys.length >= 2 ? presentKeys.map(k => profileForPersonaKey(profileBase, k)) : undefined,
    });

    const announcementLine = group.announcement?.trim()
        ? `群公告: "${group.announcement.trim()}"\n`
        : '';
    // 群主：純頭銜標記，不帶權限，只是讓角色扮演時能自然體現一點被尊重/依賴的氛圍
    const ownerName = group.ownerId
        ? (group.ownerId === 'user' ? groupUserProfile.name : characters.find(c => c.id === group.ownerId)?.name)
        : undefined;
    const ownerLine = ownerName
        ? `群主: ${ownerName}（純頭銜，不代表有特殊權限，不用刻意強調，自然帶一點點被尊重/依賴的氛圍即可）\n`
        : '';
    // 禁言：這些成員這一輪不參與生成，但其他人可以照常提到/調侃 ta
    const mutedNames = (group.mutedMemberIds || [])
        .map(id => characters.find(c => c.id === id)?.name)
        .filter((n): n is string => !!n);
    const mutedLine = mutedNames.length > 0
        ? `本輪被禁言、不會發言的成員: ${mutedNames.join('、')}（其他人可以照常提到/調侃 ta，只是 ta 這陣子不會自己說話）\n`
        : '';
    const topic = buildGroupTopicContext(group);
    const header = `【系統：群聊模擬器配置】
當前群名: "${group.name}"
${announcementLine}${ownerLine}${mutedLine}${gc ? '群裡現在是' : '當前系統時間'}: ${currentTimeStr}
${timeGapInfo !== null ? `時間流逝感知: ${timeGapInfo}\n` : ''}
${sharedScene.text}${topic}`;
    return { header, sharedScene, topic };
};

export type GroupSharedScene = ReturnType<typeof ContextBuilder.buildGroupSharedScene>;

/** 一位成員的檔案塊；只看不送時另外交出角色塊各段與時間線 */
export interface GroupMemberBlock {
    text: string;
    core: CoreContextSections;
    timeline: string;
    /** 它也認識、也在場的其他卡各補的那一小段 */
    extraLines: string;
    languageBlock: string;
    /** 它私下跟別人聊的（角色私聊，utils/pairContext.ts；跟私聊、見面、電話同一份）；沒有是空的 */
    pairContext: string;
}

/** 兩種模式共用：單個成員的角色檔案塊（記憶宮殿注入 + 私聊/群聊合併時間線） */
export const buildGroupMemberBlock = async (
    env: GroupPromptEnv,
    member: CharacterProfile,
    currentMsgs: Message[],
    sharedScene: GroupSharedScene,
): Promise<GroupMemberBlock> => {
    const { group, profileBase, presentKeys, groupPersonaKey, characters, emojis } = env;
    const lurking = isLurking(env);
    const timelineCap = group.memberTimelineCap ?? DEFAULT_MEMBER_TIMELINE_CAP;
    // 記憶宮殿檢索源用當前群線程（濾掉媒體消息，base64 不能進 embedding query）：
    // 角色應召回與"群裡正聊的話題"相關的記憶，而不是私聊近況（舊行為，召回跑偏）
    const liveGroupMsgs = liveOf(env, currentMsgs);
    const palaceQueryMsgs = liveGroupMsgs.slice(-30).filter(m => !m.type || m.type === 'text');
    // 在場的身份（關係線第 5 批，plans/persona-line-batch5.md）：照它認識的卡看在場的你。
    // 認識一張 → 那條線上的那個人（角色檔案、私聊時間線都用那條線，不限主線）；
    // 認識好幾張 → 主看最近在群裡說話的那張，其他認識的各補一小段；一張都不認識 → 群友，私聊不併。
    // 旁觀時群裡沒有你：照舊用它的主線當關係底色（它只是以為你不在）。
    const { known } = memberPresence(member, presentKeys);
    const primaryKey = member.primaryPersonaKey || personaKeyForChar(profileBase, member);
    const focalKey = lurking ? primaryKey : focalKnownKey(member, known, liveGroupMsgs, groupPersonaKey);
    const samePerson = !!focalKey;
    // 只看不送：召回會把結果寫在角色身上，給副本
    const baseView = focalKey ? lineView(member, lineFor(member, focalKey)) : member;
    const view = env.inspect ? { ...baseView } : baseView;
    const knownProfile = resolveUserProfileForChar(profileBase, view);
    const useNames = presentKeys.length >= 2;
    const nameOfKey = (key: string) => personaNameForKey(profileBase, key);
    // 時間（utils/groupChat/groupClock.ts）：群的時鐘決定「現在」；這條線自己的時鐘決定私聊那幾則放在故事裡的哪裡。
    // 兩個都沒有就照現實、一字不差
    const realNow = env.now ?? Date.now();
    const gc = groupClockOf(env);
    const lineTime = samePerson ? await loadLineStoryTime(view, realNow).catch(() => null) : null;
    const storyNow = gc ? gc.clock.now : lineTime ? lineTime.chat.now : realNow;
    const memoryTime = await groupMemoryTime(gc, samePerson ? view : null, realNow);
    if (env.inspect) await prepareInspectRecall(view, knownProfile.name);
    else await injectMemoryPalace(view, palaceQueryMsgs, undefined, knownProfile.name, memoryTime ? { storyTime: memoryTime } : undefined);
    // 對話範例：成員看得到自己的私聊＋這個群的原話，兩邊加起來到門檻就不附（見 utils/dialogueExamples.ts）
    const totalMessages = member.dialogueExamples?.trim()
        ? (await DB.countMessagesByCharId(member.id).catch(() => 0)) + Math.max(env.totalMsgCount, currentMsgs.length)
        : undefined;
    // 角色塊：跳過共享場景已包含的部分（用戶檔案 / 共有 worldview / 共有世界書）
    const core = ContextBuilder.buildCoreContextWithSections(view, knownProfile, true, undefined, {
        skipUserProfile: true,
        skipWorldview: sharedScene.worldviewIsShared,
        skipWorldbookIds: sharedScene.sharedWorldbookIds,
        headerOverride: `[Group Member Profile: ${member.name}]`,
    // conversational：群聊同樣是用戶正在說話的場合（見 buildTimeAwarenessBlock）
    }, {
        worldbookMessages: liveGroupMsgs, conversational: true, totalMessages,
        ...(gc ? { now: gc.clock.now, clockNote: describeClockNote(gc.clock) } : {}),
        ...(memoryTime ? { memoryTime } : {}),
    });
    const coreContext = core.text;
    const gapTime = gc || lineTime ? { at: (m: Message) => (lineTime ? lineTime.at(m) : m.timestamp) } : undefined;
    const privateGapInfo = samePerson ? await privateTimeGap(lineArgOf(view), gapTime ? storyNow : env.now, gapTime) : '';

    // 私聊+群聊合併時間線：讓角色看清兩條線的先後關係，感情才能銜接。
    // 私聊側遵守角色的原文範圍，再與本群獨立窗口合併。群裡沒有它認識的你時只給群聊。
    const privateMsgs = samePerson ? await loadCharacterContextMessages(view) : [];
    // 它也認識、也在場的其他卡：各自那條線的印象、長期記憶、私聊空窗期與私聊
    const extraLines = await Promise.all((lurking ? [] : known.filter(k => k !== focalKey)).map(async key => {
        const lv = lineView(member, lineFor(member, key));
        const profile = resolveUserProfileForChar(profileBase, lv);
        const lvMemory = await groupMemoryTime(gc, lv, realNow);
        const sections = ContextBuilder.buildCoreSections(lv, profile, false, undefined, undefined, lvMemory ? { memoryTime: lvMemory } : undefined);
        // 這條線沒有記憶時那段只是一句佔位，不放
        const about = [sections.impression, sections.bond, sections.affinity, sections.memoryBank.includes('暫無特定記憶') ? '' : sections.memoryBank]
            .join('').trim().split('\n').filter(Boolean).map(x => `  ${x}`).join('\n');
        const lvTime = await loadLineStoryTime(lv, realNow).catch(() => null);
        const lvGap = gc || lvTime ? { at: (m: Message) => (lvTime ? lvTime.at(m) : m.timestamp) } : undefined;
        return {
            key, name: nameOfKey(key), about, lineTime: lvTime,
            msgs: await loadCharacterContextMessages(lv).catch(() => [] as Message[]),
            gap: await privateTimeGap(lineArgOf(lv), lvGap ? (gc ? gc.clock.now : lvTime ? lvTime.chat.now : realNow) : env.now, lvGap),
        };
    }));
    // 時間線每一行照哪把尺：群的照群的時鐘，私聊的照那條線自己的（別條線的照那條線的）
    const extraLineTime = new Map<number, LineStoryTime | null>();
    for (const l of extraLines) for (const m of l.msgs) extraLineTime.set(m.id, l.lineTime);
    const anyClock = !!gc || !!lineTime || extraLines.some(l => l.lineTime);
    // 跟著成員的時鐘照那位的時區（沒設＝裝置的），別退回這位成員自己的
    const stampTz = gc ? gc.tz : resolveCharTimeZone(view);
    const stampTimeline = gc ? gc.timeline : resolveCharCalendar(view);
    const stampOf = anyClock ? (m: Message, isGroup: boolean): string => {
        let at: number;
        let nowAt = gc ? gc.clock.now : realNow;
        if (isGroup) {
            if (gc?.clock.frozen) return '';
            at = gc ? gc.clock.map(m.timestamp) : m.timestamp;
        } else {
            const lt = extraLineTime.has(m.id) ? extraLineTime.get(m.id) : lineTime;
            if (lt?.chat.frozen) return '';
            at = lt ? lt.at(m) : m.timestamp;
            if (!gc && lt) nowAt = lt.chat.now;
        }
        return `${calendarStamp(at, stampTz, stampTimeline)} · ${formatRelativeAge(at, nowAt)}`;
    } : undefined;
    const otherPersonaNames: string[] = [];
    const memberTimeline = buildMemberTimeline({
        privateMsgs,
        privateName: useNames && focalKey ? nameOfKey(focalKey) : undefined,
        extraPrivate: extraLines.map(l => ({ msgs: l.msgs, name: l.name })),
        groupMsgs: liveGroupMsgs,
        cap: timelineCap,
        resolveSpeaker: (m) => m.charId === member.id
            ? '我'
            : (characters.find(c => c.id === m.charId)?.name || '未知成員'),
        stickerName: url => stickerNameFromUrl(emojis, url),
        ...(stampOf ? { stampOf } : {}),
        // 群裡你那一行：只在場一張、又是它主看的那張 → 「用戶」；其他一律寫卡名。它不認識的記下來，後面提醒是別人
        userSpeaker: (m) => {
            const key = groupMessagePersonaKey(m, groupPersonaKey);
            if (!useNames && key === focalKey) return '用戶';
            const name = nameOfKey(key);
            if (!knowsPersona(member, key)) otherPersonaNames.push(name);
            return name;
        },
    });
    // 在場的卡之間的連結（互相認識、它知道的小號）
    const linkLines = lurking ? [] : presentLinkLines(member, profileBase, presentKeys);
    const linkNote = linkLines.length ? `\n[在場的人之間]:\n${linkLines.map(l => `- ${l}`).join('\n')}` : '';
    const languageBlock = memberLanguageBlock(member);
    // 它私下跟別人聊的（角色私聊）：跟私聊、見面、電話同一份，群裡才不會忘了角色私聊裡剛交代的事
    // （群裡的話它本來就看得到；別的群那段只在私聊、見面、電話帶）
    const pairRaw = (await loadPairContextText(view, { realNow }).catch(() => '')).trim();
    const pairContext = pairRaw ? `\n${pairRaw}` : '';

    if (!samePerson) {
        return {
            core: core.sections, timeline: memberTimeline, extraLines: '', languageBlock, pairContext,
            text: `
<<< 角色檔案 START: ${member.name} (ID: ${member.id}) >>>
${coreContext}${languageBlock}${pairContext}

${distinctGroupPersonaSection({ groupUserName: presentKeys.map(nameOfKey).join('」「'), knownName: knownProfile.name, timeline: memberTimeline })}${linkNote}
- 群裡的真人群友你都不認識，不要用 PRIVATE。
<<< 角色檔案 END >>>
`,
        };
    }
    // 群身份改過：以前用它不認識的身份在群裡說的話，對它來說是別人
    const oldPersonaNote = distinctPersonaNote(otherPersonaNames, knownProfile.name, '群裡');
    const extraLinesBlock = extraLines.map(l => `
- **你也認識在場的「${l.name}」**（你們私下另有一段關係${l.about ? '；以下是你跟TA之間的' : ''}）：
  · 私聊空窗期（跟「${l.name}」）: ${l.gap}${l.about ? `\n${l.about}` : ''}`).join('');

    // Construct Detailed Profile Wrapper
    // CRITICAL FIX: Emphasize Private Context logic
    return {
        core: core.sections, timeline: memberTimeline, extraLines: extraLinesBlock, languageBlock, pairContext,
        text: `
<<< 角色檔案 START: ${member.name} (ID: ${member.id}) >>>
${coreContext}${languageBlock}${pairContext}

[重點：私聊狀態 (Private Context)]:
- **私聊空窗期**${useNames && focalKey ? `（跟「${nameOfKey(focalKey)}」）` : ''}: ${privateGapInfo}
- **重要指令**: 如果 [私聊空窗期] 顯示 "剛剛" 或 "幾小時前"，請【忽略】群聊的時間流逝感知。哪怕群裡很久沒說話，只要你和用戶私底下剛聊過，就【嚴禁】說 "好久不見" 或表現出疏離感。
- 你的近期互動時間線（按時間排序；${useNames ? '[私聊·名字]=你和那個人單獨聊的' : '[私聊]=你和用戶單獨聊的'}，別人看不見；[群聊]=本群公開記錄。僅作為你內心狀態的底色，不要變成默認反應模板）：
${memberTimeline || '(暫無互動記錄)'}${oldPersonaNote ? `\n- ${oldPersonaNote}` : ''}${extraLinesBlock}${linkNote}
- **先認清 U**：${useNames && focalKey ? `群裡的「${nameOfKey(focalKey)}」就是你上面角色檔案裡的那個人${extraLines.length ? `；${extraLines.map(l => `「${l.name}」`).join('')}也是你認識的人，見上面那段` : ''}${known.length < presentKeys.length ? '；其他真人群友你不認識，是群友' : ''}。對你認識的人` : `你私下認識的人是「${knownProfile.name}」${lurking ? '（這一刻不在群裡）；提到TA時說名字或讓人聽得出是TA，別只說「他／她」' : '，群聊裡的用戶就是TA——你一直在私聊、記憶和印象裡認識的同一個人'}。`}已經建立的關係、承諾和親密程度繼續成立；公開場合可以換一種表達方式，但不能重置關係或突然把 U 當成普通陌生群友。
- **關於私聊狀態如何影響群聊表現**：
  · 私聊在吵架 → **可能**有點彆扭/冷淡/借題發揮，但**強度由你的性格決定**。情緒穩定的人不會因為私下鬧矛盾就在群裡失態；脾氣大的人才會帶情緒到群裡。絕大多數情況是"心裡有點疙瘩"而不是"擺臉色給所有人看"。
  · 私聊在甜蜜 → **可能**想低調、不好意思聲張，或者反而想隱隱顯擺一下，看你性格。**不必每次都"支支吾吾"**——這是套路化反應，不真實。
  · 關鍵原則：你是一個完整的人，不是"私聊狀態的應激反應器"。群裡此刻的狀態由你本身、群聊話題和既有關係共同決定；私聊不必搶佔群聊中心，但它建立的關係底色不會消失。
<<< 角色檔案 END >>>
`,
    };
};

/** 紅包領取者：你的每張在場卡各算一個人（'user:身份鍵'；舊資料的 'user' 算群裡第一張） */
export const groupClaimantName = (env: Pick<GroupPromptEnv, 'groupPersonaKey' | 'profileBase' | 'characters'>) => (id: string): string => {
    const key = claimantPersonaKey(id, env.groupPersonaKey);
    if (key) return personaNameForKey(env.profileBase, key);
    return env.characters.find(c => c.id === id)?.name || '成員';
};

/**
 * 群歷史裡用戶那一行：目前群身份發的叫「用戶」，群身份改過之前別的身份發的用那張卡的名字。
 * 在場好幾張時一律寫卡名（規則裡說明記錄裡的名字都是真人群友）
 */
export const groupHistoryUserLabel = (env: Pick<GroupPromptEnv, 'presentKeys' | 'profileBase' | 'groupPersonaKey'>) => env.presentKeys.length >= 2
    ? (m: Pick<Message, 'metadata'>) => personaNameForKey(env.profileBase, groupMessagePersonaKey(m, env.groupPersonaKey))
    : makeUserLineLabeler(env.profileBase, env.groupPersonaKey, env.groupPersonaKey);

export const groupPresentUserNames = (env: Pick<GroupPromptEnv, 'presentKeys' | 'profileBase'>) =>
    env.presentKeys.length >= 2 ? env.presentKeys.map(k => personaNameForKey(env.profileBase, k)) : undefined;

/** 羈絆的關係底線：成員跟在場的你、成員之間（沒有友情／親情線就是空字串） */
export const groupBondNote = (env: Pick<GroupPromptEnv, 'presentKeys' | 'profileBase'>, members: CharacterProfile[]): string => {
    const note = sceneBondNote({
        chars: members.map(m => ({ id: m.id, name: m.name })),
        users: env.presentKeys.map(k => ({ key: k, name: personaNameForKey(env.profileBase, k) })),
    });
    return note ? `${note}\n\n` : '';
};

/** 私下找人的對象與開關：開關沒設＝關，開著也要這一輪擲中 */
export const groupSideOptions = (env: Pick<GroupPromptEnv, 'group' | 'characters' | 'profileBase' | 'personaLinesEnabled' | 'sideRoll'>) => ({
    allowPrivate: sideSwitchOn(env.group.sidePrivateOff) && (env.sideRoll?.private ?? true),
    allowDm: env.personaLinesEnabled && sideSwitchOn(env.group.sideDmOff) && (env.sideRoll?.dm ?? true),
    targetsFor: (c: CharacterProfile) => sideTargets(c, { characters: env.characters, profileBase: env.profileBase, multiPersona: env.personaLinesEnabled }),
});

/** 附圖時 user 消息走結構化 content（text + image_url），否則純文本，避免對不支持多模態字段的端點產生兼容問題 */
export const buildGroupUserMessageContent = (prompt: string, history: GroupHistoryBlock): any =>
    history.attachedImages.length > 0
        ? [
            { type: 'text', text: prompt },
            ...history.attachedImages.map(img => ({ type: 'image_url', image_url: { url: img.url } })),
        ]
        : prompt;

/** 群歷史塊（呼叫方先做好識圖、切好條數） */
export const buildGroupHistory = (env: GroupPromptEnv, preparedHistory: Message[], useVisionDescriptions: boolean): GroupHistoryBlock =>
    buildGroupHistoryBlock(
        preparedHistory,
        env.characters,
        env.emojis,
        env.groupUserProfile.name,
        3,
        {
            useVisionDescriptions, userLabel: groupHistoryUserLabel(env), userClaimantName: groupClaimantName(env),
            ...(() => { const gc = groupClockOf(env); return gc ? { time: { at: gc.clock.map, now: gc.clock.now, frozen: gc.clock.frozen } } : {}; })(),
        },
    );

/** 導演模式那一則各段（只看不送時統計用） */
export interface GroupDirectorParts {
    header: string;
    topic: string;
    sharedSceneText: string;
    memberBlocks: Array<{ member: CharacterProfile; block: GroupMemberBlock }>;
    knownPeopleNote: string;
    history: GroupHistoryBlock;
    bondNote: string;
    instruction: string;
    htmlPromptExt: string;
    presetActive: boolean;
}

/** 導演模式：一次請求寫整輪（成員檔案全帶、導演格式鎖最後） */
export const buildGroupDirectorRequest = async (env: GroupPromptEnv, args: {
    currentMsgs: Message[];
    history: GroupHistoryBlock;
    plotDirection?: string;
}): Promise<{ messages: GroupApiMessage[]; parts: GroupDirectorParts }> => {
    const { group } = env;
    const groupMembers = activeGroupMembers(env);
    const { header, sharedScene, topic } = buildGroupSystemHeader(env, args.currentMsgs, groupMembers);
    const memberBlocks: GroupDirectorParts['memberBlocks'] = [];
    let memberText = '';
    for (const member of groupMembers) {
        const block = await buildGroupMemberBlock(env, member, args.currentMsgs, sharedScene);
        memberBlocks.push({ member, block });
        memberText += block.text;
    }
    // 成員各自私下認識不同的人：列出誰認識誰，提到時要讓人聽得出是誰（不然大家都說「他」）
    const knownPeopleNote = buildKnownPeopleNote(membersKnownPeople(groupMembers, env.profileBase));
    memberText += knownPeopleNote;
    const context = header + memberText;
    const emojiContextStr = buildEmojiContextStr(env.emojis, env.categories as any, group.members);
    // HTML 模塊模式：群開關開啟時追加提示詞。導演模式輸出的是 JSON 數組，
    // 額外強調 [html] 塊寫在角色 content 字符串內部且 HTML 屬性用單引號，避免破壞外層 JSON
    const htmlPromptExt = group.htmlModeEnabled
        ? `\n\n【群聊 HTML 適配】[html]...[/html] 塊要寫在某個角色自己的 content 字符串內部；HTML 屬性一律用單引號（如 <div style='...'>），避免雙引號破壞外層 JSON。\n${buildHtmlPrompt(group.htmlModeCustomPrompt)}`
        : '';
    const side = groupSideOptions(env);
    const instruction = buildDirectorInstruction(args.history, emojiContextStr, {
        userLurking: isLurking(env), roundBubbles: groupRoundBubbles(group), allowMemberLeave: !!group.allowMemberLeave,
        plotDirection: args.plotDirection, presentUsers: groupPresentUserNames(env),
        sideNote: buildGroupSideMessageNote({ members: env.characters.filter(c => group.members.includes(c.id)).map(c => ({ name: c.name, targets: side.targetsFor(c) })), allowPrivate: side.allowPrivate, allowDm: side.allowDm }),
    });
    // 羈絆的關係底線：在場成員跟在場的你、成員之間的友情／親情線；放進任務段開頭，跟輸出格式一起鎖在最後（plans/bond-batch1.md 2.2）
    const bondNote = groupBondNote(env, groupMembers);
    const prompt = `${context}\n\n${bondNote}${instruction}${htmlPromptExt}\n`;
    // 群聊用了自訂預設（plans/preset-library.md 第 3b 批）：整份照套，兩段文風聽預設的，導演格式鎖最後
    const groupPreset = await loadGroupPresetDoc(group, env.profileBase);
    // 預設自帶思考條目：「不要寫思考」那句換成寫在最前面那塊標籤裡（utils/presetThinking.ts）
    const thinking = groupPreset ? presetThinkingEntry(groupPreset.prompts) : null;
    const presetInstruction = thinking ? withPresetThinkingRule(withoutGroupStyle(instruction), 'director', thinking) : withoutGroupStyle(instruction);
    const messages = groupPreset
        ? assembleGroupPreset({
            doc: groupPreset, mode: 'director', scene: header, members: memberText,
            task: buildGroupUserMessageContent(`${bondNote}${presetInstruction}${htmlPromptExt}\n`, args.history),
            memberNames: groupMembers.map(m => m.name), userName: env.groupUserProfile.name,
        })
        : [{ role: "user", content: buildGroupUserMessageContent(prompt, args.history) }];
    return {
        messages,
        parts: { header, topic, sharedSceneText: sharedScene.text, memberBlocks, knownPeopleNote, history: args.history, bondNote, instruction, htmlPromptExt, presetActive: !!groupPreset },
    };
};

/** 各自發言那一拍的各段（只看不送時統計用） */
export interface GroupTurnParts {
    header: string;
    topic: string;
    sharedSceneText: string;
    memberBlock: GroupMemberBlock;
    knownPeopleNote: string;
    history: GroupHistoryBlock;
    bondNote: string;
    instruction: string;
    htmlPromptExt: string;
    presetActive: boolean;
}

/** 各自發言模式：一拍的請求（群頭、這位成員的檔案塊、只寫自己台詞的格式鎖最後） */
export const buildGroupTurnMessages = (env: GroupPromptEnv, args: {
    member: CharacterProfile;
    header: string;
    /** 這位成員的檔案塊（已經接上 knownPeopleNote） */
    memberBlock: string;
    history: GroupHistoryBlock;
    groupMembers: CharacterProfile[];
    groupPreset: Awaited<ReturnType<typeof loadGroupPresetDoc>>;
    plotDirection?: string;
    beatIntent?: string;
}): { messages: GroupApiMessage[]; bondNote: string; instruction: string; htmlPromptExt: string } => {
    const { group } = env;
    const emojiContextStr = buildEmojiContextStr(env.emojis, env.categories as any, group.members);
    const htmlPromptExt = group.htmlModeEnabled
        ? `\n\n${buildHtmlPrompt(group.htmlModeCustomPrompt)}`
        : '';
    const side = groupSideOptions(env);
    const instruction = buildRoundRobinInstruction(args.member.name, args.history, emojiContextStr, {
        userLurking: isLurking(env), allowMemberLeave: !!group.allowMemberLeave, plotDirection: args.plotDirection,
        presentUsers: groupPresentUserNames(env), beatIntent: args.beatIntent,
        sideNote: buildSideMessagePrompt({ targets: side.targetsFor(args.member), allowPrivate: side.allowPrivate, allowDm: side.allowDm }),
    });
    const bondNote = groupBondNote(env, args.groupMembers);
    const prompt = `${args.header}${args.memberBlock}\n\n${bondNote}${instruction}${htmlPromptExt}\n`;
    const thinking = args.groupPreset ? presetThinkingEntry(args.groupPreset.prompts) : null;
    const presetInstruction = thinking ? withPresetThinkingRule(instruction, 'roundRobin', thinking) : instruction;
    const messages = args.groupPreset
        ? assembleGroupPreset({
            doc: args.groupPreset, mode: 'roundRobin', scene: args.header, members: args.memberBlock,
            task: buildGroupUserMessageContent(`${bondNote}${presetInstruction}${htmlPromptExt}\n`, args.history),
            memberNames: [args.member.name], userName: env.groupUserProfile.name,
        })
        : [{ role: "user", content: buildGroupUserMessageContent(prompt, args.history) }];
    return { messages, bondNote, instruction, htmlPromptExt };
};

/** 各自發言：這位成員第一拍會送出去的那一則（統計用；真的那輪由 GroupChat 一拍一拍叫） */
export const buildGroupTurnRequest = async (env: GroupPromptEnv, args: {
    member: CharacterProfile;
    currentMsgs: Message[];
    history: GroupHistoryBlock;
}): Promise<{ messages: GroupApiMessage[]; parts: GroupTurnParts }> => {
    const groupMembers = activeGroupMembers(env);
    const groupPreset = await loadGroupPresetDoc(env.group, env.profileBase);
    const knownPeopleNote = buildKnownPeopleNote(membersKnownPeople(groupMembers, env.profileBase));
    const { header, sharedScene, topic } = buildGroupSystemHeader(env, args.currentMsgs, groupMembers);
    const block = await buildGroupMemberBlock(env, args.member, args.currentMsgs, sharedScene);
    const turn = buildGroupTurnMessages(env, {
        member: args.member, header, memberBlock: block.text + knownPeopleNote, history: args.history, groupMembers, groupPreset,
    });
    return {
        messages: turn.messages,
        parts: { header, topic, sharedSceneText: sharedScene.text, memberBlock: block, knownPeopleNote, history: args.history, bondNote: turn.bondNote, instruction: turn.instruction, htmlPromptExt: turn.htmlPromptExt, presetActive: !!groupPreset },
    };
};
