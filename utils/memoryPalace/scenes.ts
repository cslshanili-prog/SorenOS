/**
 * 記憶整理前先在本機把原文切成一場一場（plans/memory-palace-detail.md 2.1）。
 *
 * 模型只負責寫內容；哪一段是私聊、見面、電話、劇情，什麼時候開始結束，
 * 原文是哪幾則，都由這裡照訊息上的標記算好，不信模型寫的。
 *
 * - 來源換了就切：私聊／見面（同一個 dateStoryId 是同一場）／電話（同一通）／劇情（同一齣）／模擬
 * - 同一來源裡兩則之間隔超過 SCENE_GAP_MS 也切開
 * - 一場超過一窗的字數再切（切在時間間隔最大的地方）
 * - 一窗裝好幾場，場景不拆到兩窗
 *
 * 純邏輯、不碰資料庫；訊息怎麼印成一行由呼叫的人給（textOf），這樣字數跟真的送出去的一樣。
 */

import type { Message } from '../../types';
import { memoryClockStamp, type MemoryCalendar } from '../memoryCalendar';

export type SceneKind = 'chat' | 'date' | 'call' | 'story' | 'sim' | 'diary' | 'group' | 'pair';

/** 同一來源裡隔多久就算另一場 */
export const SCENE_GAP_MS = 3 * 60 * 60 * 1000;
/** 一次請求最多送多少字的原文（場景不拆到兩窗） */
export const EXTRACT_WINDOW_CHARS = 40_000;
/** 單則訊息最多送多少字（HTML 卡片之類）；超過才截，並標「（後略）」 */
export const MESSAGE_MAX_CHARS = 4_000;

export const SCENE_KIND_LABEL: Record<SceneKind, string> = {
    chat: '私聊',
    date: '見面',
    call: '電話',
    story: '劇情',
    sim: '模擬',
    diary: '交換日記',
    group: '群聊',
    pair: '私下聊天',
};

export interface MemoryScene {
    /** 在這一窗裡的編號（S1、S2…），由 packSceneWindows 重新編 */
    index: number;
    kind: SceneKind;
    /** 故事名、劇情名 */
    label?: string;
    /** dateStoryId、通話 id、劇情 id */
    refId?: string;
    messages: Message[];
    start: number;
    end: number;
    /** 這一場印出來的字數 */
    chars: number;
}

/** 一則訊息屬於哪一種場景 */
export function sceneSourceOf(message: Message): { kind: SceneKind; refId?: string; label?: string } {
    const meta = message.metadata || {};
    const str = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : undefined);
    switch (meta.source) {
        case 'date':
            return { kind: 'date', refId: str(meta.dateStoryId) };
        case 'date_mirror':
            // 多人見面在這條線上的副本（plans/meeting-merge.md）：照那場見面算一場
            return { kind: 'date', refId: str(meta.dateStoryId), label: str(meta.dateTitle) };
        case 'call':
            return { kind: 'call', refId: str(meta.callSessionId) };
        case 'story_theater':
        case 'story_theater_memory':
            return { kind: 'story', refId: str(meta.theaterId), label: str(meta.theaterTitle) };
        case 'sar_simulation':
            return { kind: 'sim' };
        default:
            return { kind: 'chat' };
    }
}

const sameSource = (a: { kind: SceneKind; refId?: string }, b: { kind: SceneKind; refId?: string }) =>
    a.kind === b.kind && (a.refId || '') === (b.refId || '');

const tsOf = (message: Message) => (Number.isFinite(message.timestamp) && message.timestamp > 0 ? message.timestamp : 0);

/** 照最大的時間間隔把太長的一場切成好幾段，每段 ≤ maxChars（單則本身超過的自己一段） */
function splitLongScene(messages: Message[], lengths: number[], maxChars: number): number[][] {
    const total = lengths.reduce((a, b) => a + b, 0);
    if (total <= maxChars || messages.length <= 1) return [messages.map((_, i) => i)];
    // 在前綴字數不超過 maxChars 的切點裡挑時間間隔最大的；後半段遞迴
    let prefix = 0;
    let bestCut = -1;
    let bestGap = -1;
    for (let i = 1; i < messages.length; i++) {
        prefix += lengths[i - 1];
        if (prefix > maxChars) break;
        // 太早切會切出很碎的一段，至少裝到一半
        if (prefix < maxChars / 2) continue;
        const gap = tsOf(messages[i]) - tsOf(messages[i - 1]);
        if (gap >= bestGap) { bestGap = gap; bestCut = i; }
    }
    if (bestCut < 0) {
        // 第一則就超過一半：至少切一則出去
        let acc = 0;
        bestCut = 1;
        for (let i = 1; i < messages.length; i++) {
            acc += lengths[i - 1];
            if (acc > maxChars) break;
            bestCut = i;
        }
    }
    const head = messages.map((_, i) => i).slice(0, bestCut);
    const rest = splitLongScene(messages.slice(bestCut), lengths.slice(bestCut), maxChars)
        .map(part => part.map(i => i + bestCut));
    return [head, ...rest];
}

export interface SplitOptions {
    /** 這則訊息印成送給模型的那一行（字數照它算） */
    textOf: (message: Message) => string;
    gapMs?: number;
    maxChars?: number;
    /** 整批都是同一種東西（交換日記）時蓋過訊息自己的來源 */
    override?: { kind: SceneKind; label?: string; refId?: string };
    /** 訊息上沒帶名字的（見面的故事名）由呼叫的人照 refId 查好給 */
    labelFor?: (source: { kind: SceneKind; refId?: string }) => string | undefined;
}

/** 一批照 id 排好的訊息 → 一場一場（index 先照順序編，packSceneWindows 會照窗重編） */
export function splitIntoScenes(messages: Message[], options: SplitOptions): MemoryScene[] {
    const gapMs = options.gapMs ?? SCENE_GAP_MS;
    const maxChars = options.maxChars ?? EXTRACT_WINDOW_CHARS;
    const runs: { source: { kind: SceneKind; refId?: string; label?: string }; messages: Message[] }[] = [];
    for (const message of messages) {
        const source = options.override ? { ...options.override } : sceneSourceOf(message);
        if (!source.label && options.labelFor) {
            const label = options.labelFor(source);
            if (label) source.label = label;
        }
        const last = runs[runs.length - 1];
        const prev = last?.messages[last.messages.length - 1];
        const gap = prev && tsOf(message) && tsOf(prev) ? tsOf(message) - tsOf(prev) : 0;
        if (last && sameSource(last.source, source) && gap <= gapMs) {
            last.messages.push(message);
            if (!last.source.label && source.label) last.source.label = source.label;
        } else {
            runs.push({ source: { ...source }, messages: [message] });
        }
    }
    const scenes: MemoryScene[] = [];
    for (const run of runs) {
        const lengths = run.messages.map(m => options.textOf(m).length + 1);
        for (const part of splitLongScene(run.messages, lengths, maxChars)) {
            const msgs = part.map(i => run.messages[i]);
            const stamps = msgs.map(tsOf).filter(Boolean);
            scenes.push({
                index: scenes.length + 1,
                kind: run.source.kind,
                ...(run.source.label ? { label: run.source.label } : {}),
                ...(run.source.refId ? { refId: run.source.refId } : {}),
                messages: msgs,
                start: stamps.length ? Math.min(...stamps) : 0,
                end: stamps.length ? Math.max(...stamps) : 0,
                chars: part.reduce((sum, i) => sum + lengths[i], 0),
            });
        }
    }
    return scenes;
}

/** 好幾場裝進一窗（不拆場景）；每一窗裡的場景從 S1 重新編號 */
export function packSceneWindows(scenes: MemoryScene[], maxChars = EXTRACT_WINDOW_CHARS): MemoryScene[][] {
    const windows: MemoryScene[][] = [];
    let current: MemoryScene[] = [];
    let size = 0;
    for (const scene of scenes) {
        if (current.length > 0 && size + scene.chars > maxChars) {
            windows.push(current);
            current = [];
            size = 0;
        }
        current.push(scene);
        size += scene.chars;
    }
    if (current.length > 0) windows.push(current);
    return windows.map(win => win.map((scene, i) => ({ ...scene, index: i + 1 })));
}

/** 照這一場的份量給條數參考（不是上限；很短的閒聊可以 0 條） */
export function sceneCountHint(chars: number): string {
    if (chars < 300) return '0–1 條';
    if (chars < 1_500) return '1–2 條';
    if (chars < 5_000) return '2–4 條';
    if (chars < 12_000) return '3–6 條';
    if (chars < 25_000) return '5–10 條';
    return '8–14 條';
}

const sameDay = (a: number, b: number) => new Date(a).toDateString() === new Date(b).toDateString();

/**
 * 這一場的時間範圍：同一天只寫結束的時分。
 * calendar：角色所在世界的曆法（utils/memoryCalendar.ts），日期照時間線寫；沒有＝公元、一字不差。
 */
export function sceneTimeRange(scene: Pick<MemoryScene, 'start' | 'end'>, calendar?: MemoryCalendar): string {
    if (!scene.start) return '';
    const stampOf = (ts: number) => memoryClockStamp(ts, calendar);
    if (!scene.end || scene.end === scene.start) return stampOf(scene.start);
    const endStamp = stampOf(scene.end);
    const end = sameDay(scene.start, scene.end) ? endStamp.slice(endStamp.lastIndexOf(' ') + 1) : endStamp;
    return `${stampOf(scene.start)}～${end}`;
}

/** 這一場在故事時間線上的起訖（沒有時間戳的訊息不算） */
function storySpanOf(scene: MemoryScene, timeOf: (m: Message) => number): Pick<MemoryScene, 'start' | 'end'> {
    const stamps = scene.messages.filter(m => Number.isFinite(m.timestamp) && m.timestamp > 0).map(timeOf).filter(t => Number.isFinite(t) && t > 0);
    return stamps.length ? { start: Math.min(...stamps), end: Math.max(...stamps) } : { start: 0, end: 0 };
}

/** 「私聊」「見面〈雨夜的書店〉」 */
export function sceneTitle(scene: Pick<MemoryScene, 'kind' | 'label'>): string {
    return `${SCENE_KIND_LABEL[scene.kind]}${scene.label ? `〈${scene.label}〉` : ''}`;
}

/**
 * 送給模型的那一行標頭：`### 場景 S2｜見面〈雨夜的書店〉｜2026-12-03 20:10～22:40｜約 18,000 字｜通常寫 5–10 條`
 * perPerson：一次寫好幾個人的記憶（群聊、角色私聊）時，條數是「每個人」的參考
 */
export function sceneHeader(
    scene: MemoryScene,
    perPerson = false,
    /** 故事的時鐘（utils/storyTimeMap.ts 的 MemoryWriteClock.timeOf）：起訖寫故事裡的時刻；沒給照現實 */
    timeOf?: (m: Message) => number,
    /** 「通常寫幾條」是寫記憶的條數；只寫記事的補齊過往不帶（plans/memory-memos.md 第 3 批） */
    countHint = true,
    /** 角色所在世界的曆法：起訖的日期照時間線寫；沒有＝公元 */
    calendar?: MemoryCalendar,
): string {
    const parts = [`### 場景 S${scene.index}`, sceneTitle(scene)];
    const range = sceneTimeRange(timeOf ? storySpanOf(scene, timeOf) : scene, calendar);
    if (range) parts.push(range);
    parts.push(`約 ${scene.chars.toLocaleString('en-US')} 字`);
    if (countHint) parts.push(`${perPerson ? '每個人' : ''}通常寫 ${sceneCountHint(scene.chars)}`);
    return parts.join('｜');
}

/** 單則訊息超過上限才截，並標出來 */
export function clipMessageText(text: string, max = MESSAGE_MAX_CHARS): string {
    return text.length > max ? `${text.slice(0, max)}（後略）` : text;
}
