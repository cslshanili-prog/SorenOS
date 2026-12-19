/**
 * 見面裡演的那場的演後筆記（plans/meeting-merge.md 7.4）。純邏輯、零 UI。
 *
 * 演的那場的正本放在演戲線程 `meet-play:<故事 id>`，不寫副本：演員私下根本不知道演過什麼。
 * 跟劇情的虛構劇場一樣（utils/storyPlayMemory.ts），每位演員寫一則自己的「一起演過的戲」：
 * - 落在 TA 的私聊：認識的在場身份卡那幾條線（照 storyMirrorTargets；面具、你演的角色、旁觀時落主線），
 *   metadata 跟劇情那份一樣（`source: 'story_theater_memory'`＋`theaterPlayRecap: true`），
 *   `theaterId` 寫 `meet-play:<故事 id>`、`theaterRecapThrough` 寫這次寫到演戲線程的哪一則。
 *   私聊提示詞、記憶宮殿的讀法都是現成的（`[一起演過的戲：標題]`）。
 * - 所有演員的筆記**一次請求寫完**（AGENTS.md：省呼叫次數不省字數），每位只寫自己在場的那幾段。
 * - 自動（`playMemoryAuto` 沒設＝開）：你離開見面、完結時寫；演的過程中某位累積 12 段沒寫也先補一則。
 * App 那半（叫 AI、落庫）在 components/date/meetingPlayNotesRun.ts。
 */
import type { DateStory, DateStorySummary, Message } from '../types';
import { cleanRecapText, PLAY_RECAP_AUTO_EVERY, recapsOf, recapThrough } from './storyPlayMemory';
import { dateOnStageOf, datePresentOf, dateWriterNames, stampPersonaKeys } from './meetingCastMeta';
import { meetingCast, playThreadId } from './meetingCast';

/** 某位演員累積這麼多段沒寫進筆記時，演的過程中就先補一則（跟劇情同一個數） */
export const MEETING_PLAY_NOTE_EVERY = PLAY_RECAP_AUTO_EVERY;
/** 一次請求最多帶多少字的原文（所有演員要寫的段落合起來；超過的取最新的，更早的靠這場的總結和上一則筆記） */
export const MEETING_PLAY_NOTE_SOURCE_CHARS = 60000;

/** 演的那場寫演後筆記嗎（只有演的那場；自動沒設＝開） */
export const meetingPlayNotesApply = (story: Pick<DateStory, 'fiction'> | null | undefined): boolean => story?.fiction === true;
export const meetingPlayNotesAutoOn = (story: Pick<DateStory, 'fiction' | 'playMemoryAuto'> | null | undefined): boolean =>
    meetingPlayNotesApply(story) && story?.playMemoryAuto !== false;

/** 筆記上的 theaterId：演戲線程的 id */
export const meetingPlayTheaterId = (storyId: string): string => playThreadId(storyId);

/** 演戲線程裡算「一段」的：你寫的、正文（開場也算）；空的、照片不算 */
export const meetingPlaySegments = (thread: Message[]): Message[] =>
    thread
        .filter(m => m.metadata?.source === 'date'
            && (m.role === 'user' || m.role === 'assistant')
            && (!m.type || m.type === 'text')
            && !m.metadata?.dateMoment
            && String(m.content || '').trim())
        .sort((a, b) => a.id - b.id);

/** 這段誰在場：記了名單照它；沒記＝只有主角 */
export const playSegmentStage = (message: Message, hostId: string): string[] => dateOnStageOf(message) ?? [hostId];

/** 這場演過的演員：名單上的（主角在最前）＋段落上出現過的（照出現順序） */
export function meetingPlayActorIds(story: Pick<DateStory, 'charId' | 'cast'>, segments: Message[]): string[] {
    const ids = [...meetingCast(story)];
    for (const m of segments) for (const id of playSegmentStage(m, story.charId)) if (!ids.includes(id)) ids.push(id);
    return ids;
}

/** 這位演員在場、還沒寫進筆記的段落（不在場的段落 TA 本來就不知道） */
export const meetingPendingFor = (segments: Message[], actorId: string, hostId: string, through: number): Message[] =>
    segments.filter(m => m.id > through && playSegmentStage(m, hostId).includes(actorId));

/** 這位演員在這場寫到哪、寫過幾則（筆記在 TA 自己的私聊，所有線一起看） */
export function meetingRecapProgress(actorMessages: Message[], storyId: string): { through: number; recaps: Message[] } {
    const theaterId = meetingPlayTheaterId(storyId);
    return { through: recapThrough(actorMessages, theaterId), recaps: recapsOf(actorMessages, theaterId) };
}

/** 原文太長時：留最新的那些（第一則一定留），回傳留下的和被略過的 */
export function fitMeetingSegments(segments: Message[], budget = MEETING_PLAY_NOTE_SOURCE_CHARS): { kept: Message[]; dropped: Message[] } {
    const kept: Message[] = [];
    let used = 0;
    for (let i = segments.length - 1; i >= 0; i--) {
        const len = String(segments[i].content || '').length;
        if (kept.length > 0 && used + len > budget) return { kept: kept.reverse(), dropped: segments.slice(0, i + 1) };
        kept.push(segments[i]);
        used += len;
    }
    return { kept: kept.reverse(), dropped: [] };
}

/** 被略過的那段有這場的總結就用它（只取跟略過範圍重疊的） */
export const meetingSummariesFor = (summaries: DateStorySummary[] | undefined, dropped: Message[]): string[] => {
    if (!dropped.length || !summaries?.length) return [];
    const from = dropped[0].id;
    const to = dropped[dropped.length - 1].id;
    return summaries
        .filter(s => s.text?.trim() && s.toMessageId >= from && s.fromMessageId <= to)
        .sort((a, b) => a.fromMessageId - b.fromMessageId)
        .map(s => s.text.trim());
};

/**
 * 這幾段裡用戶那邊在戲裡是誰：段落記了在場的你就照記的（身份卡的鍵、其他人物的名字、有沒有旁觀過）；
 * 一段都沒記＝沒設過在場的你，照 fallback（現在的在場名單）。
 */
export interface PlayYouSide {
    /** 上台的身份卡（身份鍵） */
    personaKeys: string[];
    /** 不是身份卡的人物（原創人物、你演的角色）的名字 */
    roles: string[];
    /** 上台過的所有名字（照出現順序） */
    names: string[];
}

export function playYouSide(
    segments: Message[],
    fallback: Array<{ key: string; name: string; personaKey?: string }>,
): PlayYouSide {
    const personaKeys: string[] = [];
    const roles: string[] = [];
    const names: string[] = [];
    const add = (key: string, name: string, personaKey?: string) => {
        if (name && !names.includes(name)) names.push(name);
        if (personaKey) { if (!personaKeys.includes(personaKey)) personaKeys.push(personaKey); return; }
        if (!key.startsWith('persona:') && name && !roles.includes(name)) roles.push(name);
    };
    let stamped = false;
    for (const m of segments) {
        const present = datePresentOf(m);
        if (!present) continue;
        stamped = true;
        for (const stamp of present) add(stamp.key, stamp.name, stampPersonaKeys([stamp])[0]);
    }
    if (!stamped) for (const item of fallback) add(item.key, item.name, item.personaKey);
    return { personaKeys, roles, names };
}

const quote = (names: string[]): string => names.map(name => `「${name}」`).join('');

/**
 * 給這位演員看的「用戶那邊」那句。
 * - knownNames：上台的身份卡裡 TA 私下認識的；strangerNames：上台但 TA 不認識的
 * - roles：原創人物、你演的角色；userName：TA 私下認識的那位（筆記落主線時是主線那張卡）
 * 身份卡彼此是不同的人：不認識的卡不跟認識的那位扯在一起。
 */
export function playYouLine(input: { userName: string; knownNames: string[]; strangerNames: string[]; roles: string[] }): string {
    const { userName, knownNames, strangerNames, roles } = input;
    if (knownNames.length > 0) {
        return [
            `你私下認識的${quote(knownNames)}也上台演了`,
            roles.length ? `用戶那邊在戲裡還有${quote(roles)}` : '',
            strangerNames.length ? `同台的${quote(strangerNames)}你私下不認識` : '',
        ].filter(Boolean).join('；') + '。';
    }
    if (strangerNames.length > 0) {
        return [
            `上台的${quote(strangerNames)}你私下不認識`,
            roles.length ? `戲裡另外還有${quote(roles)}` : '',
            `你私下認識的「${userName}」這次沒有上台`,
        ].filter(Boolean).join('；') + '。';
    }
    if (roles.length > 0) return `你私下認識的「${userName}」也一起演，這次在戲裡是：${roles.join('、')}。`;
    return `「${userName}」這次沒有上場，在旁邊當導演推劇情（給的是旁白和走向）。`;
}

/** 段落編號壓成「第 1～5、9 段」 */
export function segmentRangeText(numbers: number[]): string {
    const sorted = [...new Set(numbers)].sort((a, b) => a - b);
    const parts: string[] = [];
    for (let i = 0; i < sorted.length; i++) {
        let j = i;
        while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
        parts.push(i === j ? `${sorted[i]}` : `${sorted[i]}～${sorted[j]}`);
        i = j;
    }
    return parts.length ? `第 ${parts.join('、')} 段` : '';
}

export interface MeetingPlayNoteActorInput {
    name: string;
    /** 給 TA 看的用戶那邊那句（playYouLine） */
    youLine: string;
    /** 這次要寫的段落（帶上的那些，在下面 segments 裡的 id） */
    segmentIds: number[];
    /** TA 要寫的段落裡有被略過、只剩摘要的 */
    hasDropped: boolean;
    /** 上一則筆記（接著寫） */
    previousRecap?: string;
}

export interface MeetingPlayNotesPromptInput {
    title: string;
    premise: string;
    actors: MeetingPlayNoteActorInput[];
    /** 這次帶上的段落（所有演員要寫的合起來，照 id） */
    segments: Array<Pick<Message, 'id' | 'role' | 'content'> & { onStage: string[]; writer?: string }>;
    /** 更早、這次讀不到原文的部分的摘要 */
    earlierSummaries: string[];
}

/** 一次請求寫所有演員的筆記 */
export function buildMeetingPlayNotesPrompt(input: MeetingPlayNotesPromptInput): { system: string; user: string } {
    const title = input.title?.trim() || '未命名';
    const names = input.actors.map(a => a.name);
    const many = names.length > 1;
    const system = [
        `${many ? `你要替這齣戲的每一位演員（${quote(names)}）各寫一則` : `你是${names[0]}，要寫一則`}「演後筆記」。《${title}》是大家在見面時一起演的一齣虛構的戲——不是真的發生過的事。`,
        input.premise.trim() ? `這齣戲的設定：${input.premise.trim()}` : '',
        '',
        `${many ? '每位演員都' : ''}用自己的口吻、第一人稱寫，之後${many ? 'TA' : '你'}私下跟對方聊天時會記得這次一起演過戲：`,
        '- 這齣戲大概在演什麼、自己在戲裡演的是誰（照設定和段落判斷；演的就是自己的話就說演自己）、對方那邊演誰（照「用戶那邊」那句）。',
        '- 這次演到的重點情節，和印象最深的一兩幕（有「上次寫的筆記」的，記過的不用重講，寫「接著又演了什麼」）。',
        '- 演完的感受：好玩的、入戲的、想吐槽的、想下次再演的都可以。',
        '- 戲裡的身份、關係、發生的事都是演的：寫成「我在戲裡…」「戲裡的我們…」，不能寫成現實裡真的發生過。',
        `- 只寫自己在場的那幾段（段落標了「在場」）：不在場時發生的事${many ? 'TA' : '你'}不知道，不能寫進去。`,
        '- 段落標「某某寫」的是那個人寫的，裡面的「我」是那個人；標「正文」的是旁白寫的場景，別人做的事不是自己做的。',
        `- 每則 150～400 字，自然的筆記，不要標題、不要條列、不要加引號包起來。${many ? '每位的口吻照自己的個性，不要寫得一樣。' : ''}`,
        '',
        '輸出格式（照這個順序，每位一則，標頭照抄名字，不要別的字）：',
        ...names.flatMap(name => [`【筆記：${name}】`, `（${name}的筆記）`]),
    ].filter((line, i, all) => line !== '' || (all[i - 1] !== '' && i > 0)).join('\n');
    const position = new Map(input.segments.map((s, i) => [s.id, i + 1]));
    const parts: string[] = [];
    parts.push(`【要寫筆記的演員】\n${input.actors.map(a => {
        const nums = a.segmentIds.map(id => position.get(id)).filter((n): n is number => typeof n === 'number');
        const range = segmentRangeText(nums);
        return [
            `◆ ${a.name}`,
            `- 這次寫：${range ? `${range}（只寫${a.name}在場的這幾段）` : '這次的原文太早沒帶上，照下面的前情摘要寫'}${a.hasDropped && range ? '；更早的部分照前情摘要' : ''}`,
            `- 用戶那邊：${a.youLine}`,
            a.previousRecap?.trim() ? `- ${a.name}上次寫的筆記：${a.previousRecap.trim()}` : '',
        ].filter(Boolean).join('\n');
    }).join('\n\n')}`);
    if (input.earlierSummaries.length > 0) parts.push(`【更早演過的部分（前情摘要）】\n${input.earlierSummaries.join('\n')}`);
    parts.push(`【這次演到的段落】\n${input.segments.map((s, i) => {
        const head = [`第 ${i + 1} 段`, `在場：${s.onStage.join('、') || '—'}`, s.role === 'user' ? `${s.writer || '用戶'}寫` : '正文'].join('｜');
        return `〔${head}〕${String(s.content || '').trim()}`;
    }).join('\n\n')}`);
    return { system, user: parts.join('\n\n') };
}

/**
 * 讀回覆：照「【筆記：名字】」切開，每位一則（名字對不上的丟掉；只有一位又沒寫標頭就整段當 TA 的）。
 * 回傳名字 → 筆記。
 */
export function parseMeetingPlayNotes(raw: string, names: string[]): Map<string, string> {
    const out = new Map<string, string>();
    const text = String(raw || '').replace(/\r\n/g, '\n');
    const header = /^[ \t]*[*#]*[ \t]*【\s*(?:演後)?筆記\s*[:：]\s*([^】\n]+?)\s*】[ \t]*[*]*[ \t]*$/gm;
    const hits: Array<{ name: string; start: number; end: number }> = [];
    let match: RegExpExecArray | null;
    while ((match = header.exec(text))) hits.push({ name: match[1].trim(), start: match.index, end: match.index + match[0].length });
    const resolve = (label: string): string | undefined => {
        if (names.includes(label)) return label;
        const loose = names.filter(name => label.includes(name) || name.includes(label));
        return loose.length === 1 ? loose[0] : undefined;
    };
    if (hits.length === 0) {
        if (names.length === 1) {
            const only = cleanRecapText(text);
            if (only) out.set(names[0], only);
        }
        return out;
    }
    hits.forEach((hit, i) => {
        const name = resolve(hit.name);
        if (!name || out.has(name)) return;
        const body = cleanRecapText(text.slice(hit.end, i + 1 < hits.length ? hits[i + 1].start : text.length));
        if (body) out.set(name, body);
    });
    return out;
}

/** 段落上標的執筆者（給提示詞看）：記了照記的，旁觀是「作者」 */
export const segmentWriter = (message: Message): string | undefined => dateWriterNames(message) || undefined;
