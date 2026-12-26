/**
 * 舊劇情回覆的排版協議（<scene_header>、<story_text>、<backstage>、<mini_theater>…）怎麼拆成展示塊。
 * 純函式、零依賴：見面畫面畫搬過來的舊劇情段落（components/date/LegacyTheaterOutput.tsx）、
 * 送給模型時只取正文和場景頭（utils/legacyTheaterMeta.ts），都讀這一份。
 * 原本住在 utils/storyTheater.ts，劇情退場（plans/meeting-merge.md 第 6 批）時搬出來。
 */

export type StoryDisplayBlockKind = 'story' | 'scene' | 'backstage' | 'worldline' | 'debts' | 'theater' | 'choices' | 'affinity' | 'other';
export interface StoryDisplayBlock {
    kind: StoryDisplayBlockKind;
    title?: string;
    text: string;
    theater?: StoryMiniTheaterDisplay;
}

export interface StoryMiniTheaterDisplayMessage {
    side: 'left' | 'right';
    name: string;
    text: string;
}

export interface StoryMiniTheaterDisplay {
    title: string;
    system?: string;
    messages: StoryMiniTheaterDisplayMessage[];
}

const DISPLAY_BLOCK_META: Record<string, { kind: StoryDisplayBlockKind; title?: string }> = {
    scene_header: { kind: 'scene', title: '這一幕' },
    story_text: { kind: 'story' },
    backstage: { kind: 'backstage', title: '幕後層' },
    mind_weather: { kind: 'backstage', title: '內心氣象' },
    worldline: { kind: 'worldline', title: '世界線' },
    world_line: { kind: 'worldline', title: '世界線' },
    shot_debts: { kind: 'debts', title: '尚未償還的鏡頭' },
    mini_theater: { kind: 'theater', title: '幕間劇場' },
    reply_choices: { kind: 'choices', title: '可以這樣推進' },
    affinity_panel: { kind: 'affinity', title: '關係變化' },
};

const DISPLAY_TAG_LABELS: Record<string, string> = {
    time: '時間', place: '地點', situation: '場面', owner: '主體', surface: '表層反應', undertow: '潛流',
    secret: '秘密', hidden: '隱藏事實', true_monologue: '真正的獨白', voice: '心聲', red: '危險信號',
    fracture: '裂紋', surge: '情緒峰值', world_line_title: '世界線', worldline_title: '世界線', world_event: '事件',
    scope: '影響範圍', change: '變化', debt_title: '鏡頭債', debt: '未結事項', origin: '起因', unpaid: '尚未償還',
    trigger: '觸發條件', mt_title: '幕間', mt_system: '旁白', mt_ai: '人物', mt_user: '右側', name: '人物',
    choice: '備選', label: '方向', reply: '推進', relation_note: '關係天氣', u_note: '你的說明', c_note: '變化原因',
    c_score: '關係溫度', u_score: '你的關係溫度', u_affinity: '你的關係備註', u_delta: '你的變化', c_delta: '本輪變化', relation_fragment: '關係碎片',
    character_id: '角色 ID', character_name: '人物', user_id: '對象 ID', user_name: '對象',
    c_to_u_score: '角色對你的溫度', c_to_u_delta: '角色本輪變化', c_to_u_note: '角色變化依據',
    u_to_c_score: '你對角色的溫度', u_to_c_delta: '你本輪的變化', u_to_c_note: '你的變化原因', awareness_state: '察覺狀態',
    trust: '信任', security: '安全感', possessive_pull: '佔有拉力', emotional_pressure: '情緒壓強', repair_will: '修復意願', state_note: '關係合力',
};

const HIDDEN_STORY_DISPLAY_TAGS = new Set(['u_score', 'u_delta', 'u_note']);

const decodeStoryCodePoint = (match: string, code: string, radix: number): string => {
    const value = parseInt(code, radix);
    return Number.isFinite(value) && value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : match;
};

const decodeStoryEntities = (value: string): string => value
    .replace(/&#(\d+);/g, (match, code) => decodeStoryCodePoint(match, code, 10))
    .replace(/&#x([0-9a-f]+);/gi, (match, code) => decodeStoryCodePoint(match, code, 16))
    .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, String.fromCharCode(34)).replace(/&#39;/gi, String.fromCharCode(39)).replace(/&amp;/gi, '&');

const cleanStoryMarkupText = (value: string): string => decodeStoryEntities(String(value || ''))
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/?[a-z][^>]*>/gi, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

const firstStoryTagValue = (source: string, tag: string): string => {
    const closed = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}\\s*>`, 'i').exec(source)?.[1];
    if (closed !== undefined) return cleanStoryMarkupText(closed);
    const openOnly = new RegExp(`<${tag}\\b[^>]*>([^<\\n]*)`, 'i').exec(source)?.[1];
    return cleanStoryMarkupText(openOnly || '');
};

/**
 * 小劇場單獨按語義解析：把 name/text 合併成一條消息，並容忍缺失閉合標籤、
 * 省略消息外殼或直接退化為純文本，避免把每個 XML 標籤渲染成一張卡。
 */
export const parseStoryMiniTheater = (fragment: string): StoryMiniTheaterDisplay => {
    const source = decodeStoryEntities(String(fragment || '')).replace(/\r\n?/g, '\n');
    const title = firstStoryTagValue(source, 'mt_title') || '幕間頻道';
    const systems = [...source.matchAll(/<mt_system\b[^>]*>([\s\S]*?)(?:<\/mt_system\s*>|(?=<(?:mt_ai|mt_user|mt_title)\b)|$)/gi)]
        .map(match => cleanStoryMarkupText(match[1]))
        .filter(Boolean);
    const messages: StoryMiniTheaterDisplayMessage[] = [];
    const messagePattern = /<(mt_ai|mt_user)\b[^>]*>([\s\S]*?)(?:<\/\1\s*>|(?=<(?:mt_ai|mt_user|mt_system|mt_title)\b)|$)/gi;
    let match: RegExpExecArray | null;
    while ((match = messagePattern.exec(source)) !== null) {
        const side = match[1].toLowerCase() === 'mt_user' ? 'right' : 'left';
        const body = match[2];
        const name = firstStoryTagValue(body, 'name') || (side === 'right' ? '右側' : '左側');
        const taggedText = firstStoryTagValue(body, 'text');
        const fallbackText = cleanStoryMarkupText(body).replace(name, '').trim();
        const text = taggedText || fallbackText;
        if (text) messages.push({ side, name, text });
    }

    if (messages.length === 0) {
        const pairPattern = /<name\b[^>]*>([\s\S]*?)<\/name\s*>\s*<text\b[^>]*>([\s\S]*?)<\/text\s*>/gi;
        for (const pair of source.matchAll(pairPattern)) {
            const name = cleanStoryMarkupText(pair[1]) || '頻道消息';
            const text = cleanStoryMarkupText(pair[2]);
            if (text) messages.push({ side: 'left', name, text });
        }
    }

    if (messages.length === 0) {
        const plain = cleanStoryMarkupText(source)
            .split(/\n+/)
            .map(line => line.trim())
            .filter(line => line && line !== title && !systems.includes(line));
        for (const line of plain) {
            const labeled = /^([^：:]{1,20})[：:]\s*(.+)$/.exec(line);
            messages.push({ side: 'left', name: labeled?.[1]?.trim() || '頻道消息', text: labeled?.[2]?.trim() || line });
        }
    }

    return { title, ...(systems.length > 0 ? { system: systems.join(' · ') } : {}), messages };
};

const formatTaggedStoryFragment = (fragment: string): string => {
    let clean = decodeStoryEntities(String(fragment || '')).replace(/\r\n?/g, '\n');
    const pair = /<([a-z][\w-]*)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
    for (let pass = 0; pass < 8 && pair.test(clean); pass += 1) {
        pair.lastIndex = 0;
        clean = clean.replace(pair, (_whole, rawTag: string, body: string) => {
            const tag = rawTag.toLowerCase();
            const label = DISPLAY_TAG_LABELS[tag];
            const inner = body.trim();
            if (!inner) return '';
            if (HIDDEN_STORY_DISPLAY_TAGS.has(tag)) return '';
            if (tag === 'story_text' || tag === 'text') return inner;
            return label ? `\n${label}：${inner}\n` : `\n${inner}\n`;
        });
    }
    clean = clean
        .replace(/<\/?[a-z][^>]*>/gi, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n[ \t]+/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    return clean;
};

/** 將模型的 XML 風格排版協議變成純文本展示塊；原始消息仍原樣參與下一輪上下文。 */
export const parseStoryDisplayBlocks = (content: string): StoryDisplayBlock[] => {
    const source = String(content || '');
    const blocks: StoryDisplayBlock[] = [];
    const topLevel = /<(scene_header|story_text|backstage|mind_weather|worldline|world_line|shot_debts|mini_theater|reply_choices|affinity_panel)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
    let cursor = 0;
    let match: RegExpExecArray | null;
    const push = (kind: StoryDisplayBlockKind, text: string, title?: string) => {
        const clean = formatTaggedStoryFragment(text);
        if (!clean) return;
        const previous = blocks[blocks.length - 1];
        if (kind === 'story' && previous?.kind === 'story') previous.text = `${previous.text}\n\n${clean}`;
        else blocks.push({ kind, text: clean, ...(title ? { title } : {}) });
    };
    const pushTheater = (fragment: string, title?: string) => {
        const theater = parseStoryMiniTheater(fragment);
        const text = [
            theater.title ? `幕間：${theater.title}` : '',
            theater.system ? `旁白：${theater.system}` : '',
            ...theater.messages.map(message => `${message.name}：${message.text}`),
        ].filter(Boolean).join('\n');
        if (text) blocks.push({ kind: 'theater', ...(title ? { title } : {}), text, theater });
    };
    while ((match = topLevel.exec(source)) !== null) {
        if (match.index > cursor) push('story', source.slice(cursor, match.index));
        const meta = DISPLAY_BLOCK_META[match[1].toLowerCase()] || { kind: 'other' as const };
        if (meta.kind === 'theater') {
            pushTheater(match[2], meta.title);
        } else {
            push(meta.kind, match[2], meta.title);
        }
        cursor = match.index + match[0].length;
    }
    if (cursor < source.length) {
        const tail = source.slice(cursor);
        const unclosedTheater = /<mini_theater\b[^>]*>([\s\S]*)$/i.exec(tail);
        if (unclosedTheater) {
            if (unclosedTheater.index > 0) push('story', tail.slice(0, unclosedTheater.index));
            pushTheater(unclosedTheater[1], DISPLAY_BLOCK_META.mini_theater.title);
        } else {
            push('story', tail);
        }
    }
    if (blocks.length === 0) push('story', source);
    return blocks;
};
