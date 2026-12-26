/**
 * 虛構劇場的「一起演過的戲」（plans/story-play-memory.md）。純邏輯、零 UI。
 *
 * 虛構劇場不寫鏡像，演員私下根本不知道演過什麼。這裡讓每位演員演完寫一則自己的「演後筆記」：
 * 一則隱藏的 assistant 訊息落在他的私聊（照線，跟鏡像同一套 storyMirrorTargets），
 * metadata 是 `source: 'story_theater_memory'`＋`theaterPlayRecap: true`。
 * - 私聊提示詞立刻讀得到（`[一起演過的戲：標題]`），不等記憶宮殿；記憶宮殿之後照常抽。
 * - 記成「我們一起演了一齣戲」：戲裡的情節、身份、關係都是演的，不能當成真的發生過。
 * - 寫到哪一段記在那則筆記上（`theaterRecapThrough`＝劇情中央訊息 id），不另存進度；
 *   下一則接著寫「上次之後又演了什麼」。
 * 劇情那頭的跑法跟著劇情退場了（plans/meeting-merge.md 第 8 節）；見面演的那場用 components/date/meetingPlayNotesRun.ts。
 */
import type { Message, StoryTheaterArchive, StoryTheaterEntry } from '../types';
import { messageOnStage } from './storyCast';

/** 自動補寫：某位演員累積這麼多段沒寫進筆記時，演的過程中就先補一則 */
export const PLAY_RECAP_AUTO_EVERY = 12;
/** 一則筆記最多讀多少字的原文（超過的取最新的，更早的靠事件盒摘要和上一則筆記） */
export const PLAY_RECAP_SOURCE_CHARS = 30000;

type Meta = Pick<Message, 'metadata'>;

export const isPlayRecap = (message: Meta | undefined): boolean =>
    message?.metadata?.source === 'story_theater_memory' && message?.metadata?.theaterPlayRecap === true;

/** 自動寫（沒設＝開） */
export const playRecapAutoOn = (entry: Pick<StoryTheaterEntry, 'playMemoryAuto'>): boolean => entry.playMemoryAuto !== false;

/** 這齣戲能不能寫演後筆記：只有虛構劇場（真實時間陪伴本來就逐段寫進私聊了） */
export const playRecapApplies = (entry: Pick<StoryTheaterEntry, 'writesToCharacterMemory'>): boolean => !entry.writesToCharacterMemory;

/** 某位演員在這齣戲寫過的筆記（舊到新） */
export function recapsOf(actorMessages: Message[], theaterId: string): Message[] {
    return actorMessages
        .filter(m => isPlayRecap(m) && m.metadata?.theaterId === theaterId)
        .sort((a, b) => a.id - b.id);
}

/** 寫到哪一段了（劇情中央訊息 id；沒寫過是 0） */
export function recapThrough(actorMessages: Message[], theaterId: string): number {
    let through = 0;
    for (const m of recapsOf(actorMessages, theaterId)) {
        const value = Number(m.metadata?.theaterRecapThrough);
        if (Number.isFinite(value) && value > through) through = value;
    }
    return through;
}

/** 劇情的中央段落（照 id 排）：你寫的推進＋正文 */
export const centralSegments = (threadMessages: Message[]): Message[] =>
    threadMessages
        .filter(m => m.metadata?.source === 'story_theater' && (m.role === 'user' || m.role === 'assistant') && String(m.content || '').trim())
        .sort((a, b) => a.id - b.id);

/** 這位演員在場、還沒寫進筆記的段落（不在場的段落他本來就不知道） */
export const pendingSegmentsFor = (central: Message[], actorId: string, through: number): Message[] =>
    central.filter(m => m.id > through && (messageOnStage(m)?.includes(actorId) ?? true));

/** 原文太長時：留最新的那些，回傳留下的和被略過的 */
export function fitSegments(segments: Message[], budget = PLAY_RECAP_SOURCE_CHARS): { kept: Message[]; dropped: Message[] } {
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

/** 被略過的那段有事件盒摘要就用它（只取跟略過範圍重疊的） */
export const archiveSummariesFor = (archives: StoryTheaterArchive[], dropped: Message[]): string[] => {
    if (dropped.length === 0) return [];
    const from = dropped[0].id;
    const to = dropped[dropped.length - 1].id;
    return archives
        .filter(a => a.summary?.trim() && a.toMessageId >= from && a.fromMessageId <= to)
        .sort((a, b) => a.fromMessageId - b.fromMessageId)
        .map(a => a.summary!.trim());
};

export interface PlayRecapPromptInput {
    actorName: string;
    title: string;
    premise: string;
    /** 這條線上你叫什麼（演員私下認識的那位） */
    userName: string;
    /** 你這次在戲裡是誰（好幾個就好幾個）；空陣列＝旁觀、只當作者 */
    youPlayed: string[];
    /** 同台的其他演員 */
    coStars: string[];
    /** 上一則筆記（接著寫） */
    previousRecap?: string;
    /** 更早、這次讀不到原文的部分的摘要 */
    earlierSummaries: string[];
    /** 要寫的段落 */
    segments: Array<Pick<Message, 'role' | 'content'> & { writer?: string }>;
}

export function buildPlayRecapPrompt(input: PlayRecapPromptInput): { system: string; user: string } {
    const { actorName: me, userName: you } = input;
    const youLine = input.youPlayed.length > 0
        ? `你私下認識的「${you}」也一起演，這次在戲裡是：${input.youPlayed.join('、')}。`
        : `「${you}」這次沒有上場，在旁邊當作者推劇情。`;
    const costarLine = input.coStars.length > 0 ? `同台的還有：${input.coStars.join('、')}。` : '';
    const system = [
        `你是${me}。你剛跟「${you}」一起演了一齣虛構的戲《${input.title || '未命名'}》——這是你們一起玩的劇情，不是真的發生過的事。`,
        input.premise.trim() ? `這齣戲的設定：${input.premise.trim()}` : '',
        youLine,
        costarLine,
        '',
        '請用你自己的口吻、第一人稱寫一則「演後筆記」，之後你私下跟對方聊天時會記得這次一起演過戲：',
        '- 這齣戲大概在演什麼、你在戲裡演的是誰（照設定和段落判斷；演的就是你自己的話就說演自己）、對方演誰。',
        `- 這次演到的重點情節，和你印象最深的一兩幕${input.previousRecap ? '（上次的筆記已經記過的不用重講，寫「接著又演了什麼」）' : ''}。`,
        '- 演完的感受：好玩的、入戲的、想吐槽的、想下次再演的都可以。',
        `- 戲裡的身份、關係、發生的事都是演的：寫成「我在戲裡…」「戲裡的我們…」，不能寫成現實裡真的發生過。`,
        `- 段落裡標「某某寫」的是那個人寫的，裡面的「我」是那個人；正文是旁白寫的，別人做的事不是你做的。`,
        '- 150～400 字，自然的筆記，不要標題、不要條列、不要加引號包起來。直接輸出筆記。',
    ].filter(line => line !== '').join('\n');
    const parts: string[] = [];
    if (input.previousRecap?.trim()) parts.push(`【你上次寫的筆記】\n${input.previousRecap.trim()}`);
    if (input.earlierSummaries.length > 0) parts.push(`【更早演過的部分（摘要）】\n${input.earlierSummaries.join('\n')}`);
    parts.push(`【這次演到的段落】\n${input.segments.map(s => `${s.role === 'user' ? `〔${s.writer || you}寫〕` : '〔正文〕'}${String(s.content || '').trim()}`).join('\n\n')}`);
    return { system, user: parts.join('\n\n') };
}

/** 模型偶爾會包一層引號或加「演後筆記：」開頭，剝掉 */
export const cleanRecapText = (raw: string): string =>
    String(raw || '')
        .trim()
        .replace(/^```[a-z]*\s*|\s*```$/g, '')
        .replace(/^["「『](.*)["」』]$/s, '$1')
        .trim()
        .replace(/^(?:【演後筆記】|演後筆記[:：]?)\s*/, '')
        .trim();
