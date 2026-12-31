/**
 * 年度報告「記憶」後面那四頁的數字（照上游 SullyOS 的「和 TA 的記憶」改寫）：
 * 點評角色這一年記下的事連了幾條線、想起過幾次、最長的一個故事、成真的期盼。
 * 全部從記憶宮殿現有的幾張表數，跟著快照存進歷史。
 * Soren 這邊不算的：事件盒摘要（isBoxSummary）、整理記憶時被合併掉的（mergedInto）、重整一段時封存的（redoneIn）、
 * 年度報告自己寫進去的那一條；壓進盒子裡的（archived）照算，那是記下過的事。
 */
import { AnticipationDB, EventBoxDB, MemoryLinkDB, MemoryNodeDB } from '../memoryPalace/db';
import type { Anticipation, EventBox, MemoryNode } from '../memoryPalace/types';
import { memorySourceKind } from '../memoryPalace/sourceLabel';
import { isYearReviewMemory } from './memoryNote';

export interface YearReviewPalace {
    /** 生成時的角色名 */
    name: string;
    /** 這一年記下的條數；是 0 時其餘各項都不出 */
    memories: number;
    /** 從這一年這些記憶連出去的線 */
    links: number;
    /** 第 100 件、第 1000 件這樣的整數記在哪天 */
    milestone: { count: number; at: number } | null;
    /** 記憶標籤裡最常出現的詞，由多到少 */
    words: string[];
    /** 每個詞出現在幾件事裡，跟 words 對應 */
    wordCounts: number[];
    /** 一起出現過的兩個詞，數字是 words 的下標 */
    wordLinks: [number, number][];
    /**
     * 「被翻出來」的次數只有累計值，分不了年。每次聊天、見面、主動找你之前召回一次就把候選的每一件 +1，
     * 所以數字很大；角色私聊、他們的故事（你不在的那些）不算。
     */
    recalled: { total: number; top: { count: number; text: string; at: number | null } } | null;
    story: { name: string; from: number; to: number; pieces: number; /** 每段在起止之間的位置，0 到 1 */ marks: number[] } | null;
    /** 這一年的事歸成了幾個故事 */
    stories: number;
    wishes: { fulfilled: number; /** 最近成真的幾件，照時間先後 */ items: { at: number; text: string }[]; waiting: number };
}

const WORD_LIMIT = 16;
const TEXT_LIMIT = 60;
const WISH_LIMIT = 3;
const MILESTONES = [5000, 2000, 1000, 500, 200, 100, 50, 10];
/** 程式自己加的標籤（期盼有結果、認知消化、整理好的總結固定帶的），不是從聊天裡來的；繁簡都放 */
const SYSTEM_TAGS = new Set([
    '期盼實現', '期盼落空', '溫暖', '遺憾', '回看', '擔憂', '自我困惑', '反芻', '人格風格', '自我認知',
    '期盼实现', '温暖', '遗憾', '担忧', '反刍', '人格风格', '自我认知',
    '見面', '線下故事', '線下', '總結', '劇情摘要', '故事總覽', '摘要', '記憶', '角色私聊', '回憶', '一起演過的戲',
]);
const UNNAMED_BOX = /^未命名事件$/;

const yearOf = (at: number) => new Date(at).getFullYear();
const dayOf = (at: number) => new Date(at).setHours(0, 0, 0, 0);
/** 記下的一件事：不是摘要、沒被合併掉或重整掉 */
export const isRememberedNode = (node: MemoryNode) => !node.isBoxSummary && !node.mergedInto && !node.redoneIn && !isYearReviewMemory(node);
const isOwn = (node: MemoryNode, year: number) => isRememberedNode(node) && Number.isFinite(node.createdAt) && yearOf(node.createdAt) === year;

function clip(text: string | undefined): string {
    const chars = Array.from((text ?? '').replace(/\s+/g, ' ').trim());
    return chars.length > TEXT_LIMIT ? `${chars.slice(0, TEXT_LIMIT).join('')}…` : chars.join('');
}

/** 一個漢字算兩格、一個字母算一格，中英文的詞照同樣的寬度取捨 */
const widthOf = (text: string) => Array.from(text).reduce((sum, char) => sum + (char.charCodeAt(0) < 256 ? 1 : 2), 0);

/** 這一年的記憶裡出現最多的詞，跟哪兩個詞常在同一條記憶裡。兩個人的名字幾乎條條都有，不算。 */
function pickWords(nodes: MemoryNode[], names: string[]): Pick<YearReviewPalace, 'words' | 'wordCounts' | 'wordLinks'> {
    const skipped = new Set([...SYSTEM_TAGS, ...names.map(name => name.trim()).filter(Boolean)]);
    const tagsOf = (node: MemoryNode) => [...new Set((Array.isArray(node.tags) ? node.tags : [])
        .filter((tag): tag is string => typeof tag === 'string').map(tag => tag.trim()))]
        .filter(tag => !skipped.has(tag) && Array.from(tag).length >= 2 && widthOf(tag) <= 16);
    const counts = new Map<string, number>();
    for (const node of nodes) for (const tag of tagsOf(node)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
    const words = [...counts].sort((a, b) => b[1] - a[1]).slice(0, WORD_LIMIT).map(([word]) => word);
    const at = new Map(words.map((word, i) => [word, i]));
    const pairs = new Map<string, number>();
    for (const node of nodes) {
        const here = tagsOf(node).flatMap(tag => at.get(tag) ?? []).sort((a, b) => a - b);
        here.forEach((a, i) => here.slice(i + 1).forEach(b => pairs.set(`${a}-${b}`, (pairs.get(`${a}-${b}`) ?? 0) + 1)));
    }
    const wordLinks = [...pairs].sort((a, b) => b[1] - a[1]).slice(0, WORD_LIMIT * 2)
        .map(([key]) => key.split('-').map(Number) as [number, number]);
    return { words, wordCounts: words.map(word => counts.get(word)!), wordLinks };
}

/** 滿員封盒後接著開的新盒算同一個故事，沿著前一盒一路找到頭。 */
function pickStories(boxes: EventBox[], nodes: Map<string, MemoryNode>, year: number): Pick<YearReviewPalace, 'story' | 'stories'> {
    const byId = new Map(boxes.map(box => [box.id, box]));
    const rootOf = (box: EventBox) => {
        const seen = new Set<string>();
        let root = box;
        while (root.predecessorBoxId && byId.has(root.predecessorBoxId) && !seen.has(root.id)) {
            seen.add(root.id);
            root = byId.get(root.predecessorBoxId)!;
        }
        return root;
    };
    const stories = new Map<EventBox, number[]>();
    for (const box of boxes) {
        const days = [...new Set([...(box.archivedMemoryIds ?? []), ...(box.liveMemoryIds ?? [])])].flatMap(id => {
            const node = nodes.get(id);
            return node && isOwn(node, year) ? [node.createdAt] : [];
        });
        if (!days.length) continue;
        const root = rootOf(box);
        stories.set(root, [...(stories.get(root) ?? []), ...days]);
    }
    const longest = [...stories]
        .map(([box, days]) => ({ name: box.name?.trim(), days: days.sort((a, b) => a - b) }))
        // 名字要顯示成大字；當天說完的畫不出時間線
        .filter(({ name, days }) => name && !UNNAMED_BOX.test(name) && dayOf(days[0]) !== dayOf(days[days.length - 1]))
        .sort((a, b) => b.days.length - a.days.length || (b.days[b.days.length - 1] - b.days[0]) - (a.days[a.days.length - 1] - a.days[0]))[0];
    if (!longest) return { story: null, stories: stories.size };
    const { name, days } = longest;
    const from = days[0], to = days[days.length - 1];
    return { story: { name: name!, from, to, pieces: days.length, marks: days.map(at => (at - from) / (to - from)) }, stories: stories.size };
}

/** 純函式：幾張表的原始行 → 數字。 */
export function buildYearReviewPalace(src: {
    year: number; name: string; userName: string;
    nodes: MemoryNode[]; links: number; boxes: EventBox[]; anticipations: Anticipation[];
}): YearReviewPalace {
    const { year } = src;
    const nodes = src.nodes.filter(node => !node.mergedInto && !node.redoneIn && !isYearReviewMemory(node));
    const own = nodes.filter(node => isOwn(node, year)).sort((a, b) => a.createdAt - b.createdAt);
    const reached = MILESTONES.find(count => own.length >= count);
    // 想起的次數只算跟你有關的：角色之間私下聊的、他們的故事不算（2026-12-31，Liora 回報「想起你們的事」大得離譜）
    const aboutYou = nodes.filter(node => memorySourceKind(node) !== 'pair');
    const total = aboutYou.reduce((sum, node) => sum + (node.accessCount || 0), 0);
    const top = aboutYou.reduce<MemoryNode | null>((best, node) => ((node.accessCount || 0) > (best?.accessCount || 0) ? node : best), null);
    // 摘要是幾百字的整段，改用那一盒的名字；沒有名字就還用摘要的開頭
    const topBox = top?.isBoxSummary ? src.boxes.find(box => box.id === top.eventBoxId && box.name && !UNNAMED_BOX.test(box.name)) : undefined;
    const fulfilled = src.anticipations
        .filter(a => a.status === 'fulfilled' && a.resolvedAt && yearOf(a.resolvedAt) === year)
        .sort((a, b) => a.resolvedAt! - b.resolvedAt!);
    return {
        name: src.name,
        memories: own.length,
        links: src.links,
        milestone: reached ? { count: reached, at: own[reached - 1].createdAt } : null,
        ...pickWords(own, [src.name, src.userName]),
        recalled: top && top.accessCount > 0
            ? { total, top: { count: top.accessCount, text: clip(topBox?.name ?? top.content), at: top.isBoxSummary ? null : top.createdAt } }
            : null,
        ...pickStories(src.boxes, new Map(nodes.map(node => [node.id, node])), year),
        wishes: {
            fulfilled: fulfilled.length,
            items: fulfilled.slice(-WISH_LIMIT).map(a => ({ at: a.resolvedAt!, text: clip(a.content) })),
            waiting: src.anticipations.filter(a => a.status === 'active' || a.status === 'anchor').length,
        },
    };
}

export async function readYearReviewPalace(char: { id: string; name: string }, year: number, userName: string): Promise<YearReviewPalace> {
    const [nodes, boxes, anticipations] = await Promise.all([
        MemoryNodeDB.getByCharId(char.id), EventBoxDB.getByCharId(char.id), AnticipationDB.getByCharId(char.id),
    ]);
    // 新記憶連向舊記憶，線的起點是新的那條，所以照起點分年
    const links = await MemoryLinkDB.countBySourceIds(nodes.filter(node => isOwn(node, year)).map(node => node.id));
    return buildYearReviewPalace({ year, name: char.name, userName, nodes, links, boxes, anticipations });
}
