/**
 * 記憶的來源：看得到、跳得回去（plans/memory-palace-detail.md 第 4 節，第 3 批）。
 *
 * 新記憶有 `source`（第 1、2 批起本機回填）；舊記憶沒有，照手上的線索推斷：
 * `groupId` → 群聊；內容開頭〔見面〈X〉的故事總覽〕、標籤「見面」→ 見面；
 * 內容開頭〔這是你跟「X」私下聊的…〕、標籤「角色私聊」→ 角色私聊；〔這是你跟「X」之間發生的事…〕、標籤「角色故事」→ 他們的故事。
 * 推不出來就不標。
 *
 * 純邏輯，召回（formatter）、宮殿畫面、篩選共用這一份。
 */
import type { MemoryNode, MemorySource } from './types';

export type MemorySourceKind = MemorySource['kind'];

/** 推出來（或本來就記著）的來源 */
export interface ResolvedMemorySource extends MemorySource {
    /** 舊記憶照線索推的，不是存的時候記下來的 */
    inferred?: boolean;
    /** 見面：整場的總覽／手動送的一段摘要；角色私聊：他們的故事回寫 */
    flavor?: 'overview' | 'segment' | 'story';
}

/** 宮殿畫面上的小標（短）、篩選的選項 */
export const SOURCE_KIND_CHIP: Record<MemorySourceKind, string> = {
    chat: '私聊',
    date: '見面',
    call: '電話',
    story: '劇情',
    group: '群聊',
    pair: '角色私聊',
    diary: '日記',
    import: '搬來的',
    sim: '模擬',
    other: '其他',
};

/** 篩選列的順序 */
export const SOURCE_KIND_ORDER: MemorySourceKind[] = ['chat', 'date', 'call', 'group', 'pair', 'story', 'diary', 'import', 'sim', 'other'];

const DATE_OVERVIEW_RE = /^〔見面〈(.+?)〉的(故事總覽|劇情摘要)〕/;
// 角色之間的記憶開頭那句。2026-12-28 以前寫「，用戶不在場」，之後寫你的名字（「，「小雨」不在場」）或不寫，三種都認
const PAIR_CHAT_RE = /^〔這是你跟「(.+?)」私下聊的(?:，[^〕]*不在場)?〕/;
const PAIR_STORY_RE = /^〔這是你跟「(.+?)」之間發生的事(?:，[^〕]*不在場)?〕/;
const OLD_ABSENT_PREFIX_RE = /^(〔這是你跟「.+?」(?:私下聊的|之間發生的事))，用戶不在場〕/;

/**
 * 「誰不在場」那半句（2026-12-28，Liora：網友看到「用戶」兩個字很不舒服，直接寫名字）：
 * 名字是這個角色認識的你的身份卡；一張 →「「小雨」不在場」，好幾張 →「「小雨」「Lio」都不在場」，一張都不認識＝空字串（不寫這半句）。
 */
export function absentNamesText(names: readonly string[] | null | undefined): string {
    const list = [...new Set((names || []).map(n => n?.trim()).filter((n): n is string => !!n))];
    if (!list.length) return '';
    const quoted = list.map(n => `「${n}」`).join('');
    return list.length > 1 ? `${quoted}都不在場` : `${quoted}不在場`;
}

/** 角色私聊寫進宮殿的記憶開頭那句（存進內容裡；召回時換成來源標籤） */
export function pairChatPrefix(partnerName: string, absentNames?: readonly string[] | null): string {
    const absent = absentNamesText(absentNames);
    return `〔這是你跟「${partnerName}」私下聊的${absent ? `，${absent}` : ''}〕`;
}

/** 他們的故事寫進宮殿的記憶開頭那句 */
export function pairStoryPrefix(partnerName: string, absentNames?: readonly string[] | null): string {
    const absent = absentNamesText(absentNames);
    return `〔這是你跟「${partnerName}」之間發生的事${absent ? `，${absent}` : ''}〕`;
}

/**
 * 畫面上顯示記憶內容時，把以前存的「，用戶不在場〕」換成名字（存的不動）。
 * 名字給這個角色認識的你的身份卡；沒有就拿掉那半句。不是那兩種開頭的原樣回。
 */
export function displayMemoryContent(content: string, absentNames?: readonly string[] | null): string {
    if (!content || !OLD_ABSENT_PREFIX_RE.test(content)) return content;
    const absent = absentNamesText(absentNames);
    return content.replace(OLD_ABSENT_PREFIX_RE, (_m, head: string) => `${head}${absent ? `，${absent}` : ''}〕`);
}
const DATE_BASE_TAGS = new Set(['見面', '線下故事']);

type SourceNode = Pick<MemoryNode, 'content' | 'tags'> & Partial<Pick<MemoryNode, 'source' | 'groupId' | 'groupName' | 'aboutIds'>>;

const otherTag = (tags: string[] | undefined, skip: Set<string>) => (tags || []).find(t => t && !skip.has(t));

/** 這條記憶是從哪來的；推不出來回 null */
export function resolveMemorySource(node: SourceNode): ResolvedMemorySource | null {
    const content = node.content || '';
    const tags = node.tags || [];
    if (node.source) {
        const out: ResolvedMemorySource = { ...node.source };
        if (out.kind === 'date' && out.overview) out.flavor = DATE_OVERVIEW_RE.exec(content)?.[2] === '劇情摘要' ? 'segment' : 'overview';
        if (out.kind === 'pair' && (tags.includes('角色故事') || PAIR_STORY_RE.test(content))) out.flavor = 'story';
        return out;
    }
    if (node.groupId) {
        return { kind: 'group', refId: node.groupId, ...(node.groupName ? { label: node.groupName } : {}), inferred: true };
    }
    const overview = DATE_OVERVIEW_RE.exec(content);
    if (overview) return { kind: 'date', label: overview[1], overview: true, flavor: overview[2] === '劇情摘要' ? 'segment' : 'overview', inferred: true };
    const story = PAIR_STORY_RE.exec(content);
    if (story || tags.includes('角色故事')) {
        const label = story?.[1] || otherTag(tags, new Set(['角色故事']));
        return { kind: 'pair', flavor: 'story', ...(label ? { label } : {}), inferred: true };
    }
    const pair = PAIR_CHAT_RE.exec(content);
    if (pair || tags.includes('角色私聊')) {
        const label = pair?.[1] || otherTag(tags, new Set(['角色私聊']));
        return { kind: 'pair', ...(label ? { label } : {}), inferred: true };
    }
    if (tags.includes('見面')) {
        // 舊的見面總結：標籤是「見面」「線下故事」＋故事名
        const label = otherTag(tags, DATE_BASE_TAGS);
        return { kind: 'date', ...(label ? { label } : {}), overview: true, flavor: 'overview', inferred: true };
    }
    return null;
}

export interface SourceTextOptions {
    /** 角色 id → 名字（角色私聊、他們的故事找對方的名字） */
    nameOf?: (id: string) => string | undefined;
    /** 這條是誰的記憶（找「對方」時跳過自己） */
    ownerId?: string;
    /** 角色之間的事「誰不在場」寫誰：這個角色認識的你的身份卡名字（召回時給這條線的那張）；沒給就不寫那半句 */
    absentNames?: readonly string[];
}

/** 角色私聊／他們的故事的對方：aboutIds 裡第一個不是自己的；沒有就用 label（私下聊的 label 是對方名字） */
function partnerName(source: ResolvedMemorySource, node: Partial<Pick<MemoryNode, 'aboutIds'>>, opts: SourceTextOptions): string | undefined {
    const id = (node.aboutIds || []).find(x => x !== opts.ownerId);
    const byId = id ? opts.nameOf?.(id) : undefined;
    if (byId) return byId;
    return source.flavor === 'story' ? (source.inferred ? source.label : undefined) : source.label;
}

/** 召回、詳情頁用的一句來源（不含日期）；推不出來回空字串 */
export function memorySourceText(node: SourceNode, opts: SourceTextOptions = {}): string {
    const source = resolveMemorySource(node);
    return source ? sourceText(source, node, opts) : '';
}

export function sourceText(source: ResolvedMemorySource, node: Partial<Pick<MemoryNode, 'aboutIds'>> = {}, opts: SourceTextOptions = {}): string {
    const label = source.label?.trim();
    switch (source.kind) {
        case 'chat': return '私聊';
        case 'call': return '電話';
        case 'date':
            if (source.flavor === 'segment') return label ? `見面〈${label}〉的劇情摘要` : '見面的劇情摘要';
            if (source.overview) return label ? `見面〈${label}〉的故事總覽` : '見面的故事總覽';
            return label ? `見面〈${label}〉` : '見面';
        case 'story': return label ? `劇情〈${label}〉` : '劇情';
        case 'group': return label ? `群聊「${label}」` : '群聊';
        case 'pair': {
            const partner = partnerName(source, node, opts);
            const absent = absentNamesText(opts.absentNames);
            const tail = absent ? `（${absent}）` : '';
            if (source.flavor === 'story') {
                const chapter = !source.inferred && label ? `〈${label}〉` : '';
                return `${partner ? `和「${partner}」` : '你們'}的故事${chapter}${tail}`;
            }
            return `${partner ? `和「${partner}」` : ''}私下聊${tail}`;
        }
        case 'diary': return '交換日記';
        case 'import': return '搬來的記憶';
        case 'sim': return '模擬';
        default: return '';
    }
}

/**
 * 召回時來源已經標在前面了，內容開頭那句一樣意思的就拿掉（第 2 批以前寫在內容裡的〔…〕）。
 * 只拿掉認得的那幾種；內容存的照舊不動。
 */
export function stripSourcePrefix(content: string): string {
    for (const re of [DATE_OVERVIEW_RE, PAIR_CHAT_RE, PAIR_STORY_RE]) {
        if (re.test(content)) return content.replace(re, '').trimStart();
    }
    return content;
}

/** 篩選用：這條算哪一類（推不出來＝'unknown'） */
export function memorySourceKind(node: SourceNode): MemorySourceKind | 'unknown' {
    return resolveMemorySource(node)?.kind || 'unknown';
}

/** 能不能跳回原文、跳去哪 */
export type MemoryJumpTarget =
    | { kind: 'chat'; charId: string; personaKey?: string; messageId: number }
    | { kind: 'date'; charId: string; personaKey?: string; storyId: string; messageId: number }
    | { kind: 'pair'; pairId: string; messageId?: number }
    | { kind: 'group'; groupId: string };

export function memoryJumpTarget(node: SourceNode & Pick<MemoryNode, 'charId'> & Partial<Pick<MemoryNode, 'personaKey'>>): MemoryJumpTarget | null {
    const source = resolveMemorySource(node);
    if (!source) return null;
    const first = source.firstMsgId;
    const persona = node.personaKey ? { personaKey: node.personaKey } : {};
    switch (source.kind) {
        case 'chat':
        case 'call':
            return first ? { kind: 'chat', charId: node.charId, ...persona, messageId: first } : null;
        case 'date':
            if (!source.refId) return null;
            return first ? { kind: 'date', charId: node.charId, ...persona, storyId: source.refId, messageId: first } : null;
        case 'pair':
            if (!source.refId?.startsWith('pair~') || source.flavor === 'story') return null;
            return { kind: 'pair', pairId: source.refId, ...(first ? { messageId: first } : {}) };
        case 'group':
            return source.refId ? { kind: 'group', groupId: source.refId } : null;
        default:
            return null;
    }
}
