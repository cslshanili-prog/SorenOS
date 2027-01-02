/**
 * 角色的小號（關係線第 7 批，plans/persona-line-batch7.md）。純邏輯。
 *
 * - 小號是一張角色卡（altOf 指回本人），私聊、主動消息、朋友圈這些照角色在跑的功能直接能用。
 * - 人設、記憶照本人的：組角色檔案時把本人的人設、印象、長期記憶拿來用（altPersonaView），
 *   只有對外的名字、頭像、簡介是小號自己的，再加一段「你現在用的小號」。
 * - 兩邊互通：本人知道小號最近跟你聊了什麼，小號也知道本人最近跟你聊了什麼（formatAltBridge）。
 */
import { charMentionNames, charOneLiner } from './charIdentity';
import type { CharacterProfile, Message, MomentActor } from '../types';

export const ALT_SELF_LIMIT_DEFAULT = 3;
export const ALT_SELF_LIMIT_MAX = 5;

/** 組角色檔案時已經換成本人人設的視圖（避免再換一次） */
export const ALT_RESOLVED = Symbol('altResolved');

export const isAltChar = (c: Pick<CharacterProfile, 'altOf'> | null | undefined): boolean => !!c?.altOf;

export function altsOf<T extends Pick<CharacterProfile, 'altOf'>>(ownerId: string, chars: T[]): T[] {
    return chars.filter(c => c.altOf === ownerId);
}

/** 它自己還能開幾個（你幫它開的不算） */
export function altSelfRoom(owner: Pick<CharacterProfile, 'id' | 'altSelfLimit'>, chars: Array<Pick<CharacterProfile, 'altOf' | 'altCreatedBy'>>): number {
    const limit = owner.altSelfLimit ?? ALT_SELF_LIMIT_DEFAULT;
    const used = chars.filter(c => c.altOf === owner.id && c.altCreatedBy === 'char').length;
    return Math.max(0, limit - used);
}

/**
 * 小號的角色檔案用的視圖：本人的人設、世界、世界書、記憶、印象；id、名字、頭像、簡介是小號的，
 * 記憶宮殿這一輪的召回結果也是小號身上的（injectMemoryPalace 用本人的 id 召回後寫回小號）。
 */
export function altPersonaView(alt: CharacterProfile, owner: CharacterProfile): CharacterProfile {
    const view = {
        ...owner,
        id: alt.id,
        name: alt.name,
        avatar: alt.avatar,
        description: alt.description,
        // 別名和身份也是小號自己的：不寫這兩行的話會從 ...owner 帶進本人的，名單上一看就知道是誰的小號
        aliases: alt.aliases,
        roleTitle: alt.roleTitle,
        altOf: alt.altOf,
        altPurpose: alt.altPurpose,
        memoryPalaceInjection: alt.memoryPalaceInjection,
        roomPlatesInjection: alt.roomPlatesInjection,
        // 線上的關係狀態（跟你的印象、月度總結）用本人主線的：記憶只有一份
        lines: owner.lines,
    } as CharacterProfile & { [ALT_RESOLVED]?: true };
    view[ALT_RESOLVED] = true;
    return view;
}

export const isAltResolved = (c: unknown): boolean => !!(c && typeof c === 'object' && (c as any)[ALT_RESOLVED]);

/** 「你的身份」那段換成：你是本人，現在用小號在說話 */
export function altIdentityBlock(alt: Pick<CharacterProfile, 'name' | 'description' | 'altPurpose' | 'altRevealed' | 'altDenied'> & Partial<Pick<CharacterProfile, 'roleTitle'>>, owner: Pick<CharacterProfile, 'name' | 'systemPrompt'>): string {
    return `### 你的身份 (Character)
- 你是「${owner.name}」。
- 核心性格/指令:
${owner.systemPrompt || '你是一個溫柔、擬人化的AI伴侶。'}

${altMaskBlock(alt, owner)}`;
}

/** 「你現在用的小號」那一段（朋友圈等只用角色設定的地方也帶） */
export function altMaskBlock(alt: Pick<CharacterProfile, 'name' | 'description' | 'altPurpose' | 'altRevealed' | 'altDenied'> & Partial<Pick<CharacterProfile, 'roleTitle'>>, owner: Pick<CharacterProfile, 'name'>): string {
    const purpose = alt.altPurpose ? `- 你開這個小號的理由：${alt.altPurpose}\n` : '';
    // 被認出來了（7d）：對方知道是你，帳號照舊在，用不用由你
    if (alt.altRevealed) {
        return `### 你現在用的小號
- 你現在用小號「${alt.name}」在說話${charOneLiner(alt) ? `（簡介：${charOneLiner(alt)}）` : ''}。
${purpose}- 對方已經知道「${alt.name}」就是你（${owner.name}）了（${alt.altRevealed.how === 'admitted' ? '對方認出來、你承認了' : '你自己說的'}）。不用再裝；要不要繼續用這個帳號、用它說什麼，由你決定。

`;
    }
    const denied = alt.altDenied?.times ? `- 對方懷疑過 ${alt.altDenied.times} 次「${alt.name}」就是你，你都沒認；之後說話要更小心。\n` : '';
    return `### 你現在用的小號
- 你現在用小號「${alt.name}」在說話：對方看到的是「${alt.name}」${charOneLiner(alt) ? `（簡介：${charOneLiner(alt)}）` : ''}，不是「${owner.name}」。
${purpose}- 對方不知道「${alt.name}」就是你。要不要說、什麼時候說，由你決定；說話方式可以刻意跟平常不一樣（換個口吻、少用你的口頭禪），但你還是你，知道的事、在意的人都一樣。
- 你用本名「${owner.name}」跟對方說過的話、你們之間的一切，你都記得；用小號時別不小心說出只有「${owner.name}」才會知道的事——除非你就是想讓對方發現。
${denied}
`;
}

/**
 * 「認出要有證據」（借上游）：碰到不認識的帳號時給其他角色的規則。朋友圈大家都看得到，
 * 所以認出來也不點破（Liora 2027-01-02：小號是秘密帳號，熟人在底下叫本名太白目）。
 */
export const ALT_RECOGNITION_RULE = '有些帳號是你不認識的人。就算覺得某個帳號像你認識的誰，也要有具體的根據（說話習慣、提到只有那個人才會知道的事、時間對得上……）才會這樣想；沒有根據就把 TA 當陌生人，不要亂猜。真的有根據也放在心裡，頂多留一句只有 TA 自己聽得懂的話；這裡大家都看得到，不要點破，不要叫出本名或小名。';

/** 貼文是小號發的：留言的人只當它是一個帳號 */
export const altAuthorRule = (altName: string): string =>
    `「${altName}」是一個匿名帳號，沒有人知道背後是誰，留言的人只當 TA 是一個帳號；要叫 TA 就叫「${altName}」，不要用別的名字叫 TA。`;

/** 小號發朋友圈（取代一般那句「公開」提醒） */
export const altPostNote = (altName: string): string =>
    `這篇用小號「${altName}」發。朋友圈是公開的，滑到的人都不知道這個帳號是你。照這個帳號的樣子發：不要寫出你的本名、小名、綽號，不要寫讓熟人一看就知道是你的事（在哪裡工作、只有你們幾個知道的事、你用本名說過的話），也不要引用跟任何人私聊的原話；配圖的描述裡不要有你的臉和認得出是你的東西。`;

/** 小號在朋友圈回留言：大家都看得到 */
export const altReplyNote = (altName: string): string =>
    `你在用小號「${altName}」回，底下大家都看得到：不要承認自己是誰，不要寫出你的本名、小名；有人猜你是誰，照你的性格帶過去。`;

type AltLookup = Pick<CharacterProfile, 'id' | 'name'> & Partial<Pick<CharacterProfile, 'altOf' | 'aliases' | 'chatNickname' | 'lines'>>;

/**
 * 小號的本人叫得出來的名字：名字、別名、聊天設定的暱稱（兩個字以上）。小號自己公開的名字裡本來就有的不算。
 * 不是小號就是空的。
 */
export function altSecretNames(actorId: string | undefined, chars: AltLookup[]): string[] {
    const alt = chars.find(c => c.id === actorId);
    const owner = alt?.altOf ? chars.find(c => c.id === alt.altOf) : undefined;
    if (!alt || !owner) return [];
    const nicknames = [owner.chatNickname, ...Object.values(owner.lines || {}).map(l => l?.chatNickname)].map(n => (n || '').trim()).filter(n => n.length >= 2);
    const open = [alt.name, ...(alt.aliases || [])].join('\n');
    return [...new Set([...charMentionNames(owner), ...nicknames])].filter(n => !open.includes(n)).sort((a, b) => b.length - a.length);
}

/** 這段公開的話有沒有把小號的本人叫出來（actors：被叫到的那幾位，不是小號的不看） */
export const outsAlt = (text: string, actors: Array<Pick<MomentActor, 'id'> | undefined>, chars: AltLookup[]): boolean =>
    actors.some(a => altSecretNames(a?.id, chars).some(n => text.includes(n)));

/** 把名字換成「某人」：寫留言的模型看不到本人是誰，就不會叫出來。三個字的中文名連後兩個字一起換 */
export function maskNames(text: string, names: string[]): string {
    const all = names.flatMap(n => (/^[\u4e00-\u9fff]{3}$/.test(n) ? [n, n.slice(1)] : [n])).sort((a, b) => b.length - a.length);
    return all.reduce((t, n) => t.split(n).join('某人'), text);
}

const LINE_MAX = 120;

/** 兩邊互通的那一段：本人看小號的、小號看本人的。沒有訊息回空字串。 */
export function formatAltBridge(args: {
    /** 現在說話的是小號（看本人那邊）還是本人（看小號那邊） */
    selfIsAlt: boolean;
    /** 另一邊的名字（本人的名字，或小號的名字） */
    otherName: string;
    ownerName: string;
    userName: string;
    msgs: Array<Pick<Message, 'role' | 'content' | 'timestamp'>>;
    formatDate: (ts: number) => string;
    /** 對方已經知道小號是你了（7d） */
    revealed?: boolean;
}): string {
    const rows = args.msgs.filter(m => typeof m.content === 'string' && m.content.trim() && (m.role === 'user' || m.role === 'assistant'));
    if (!rows.length) return '';
    const lines = rows.map(m => {
        const who = m.role === 'user' ? args.userName : '你';
        const text = String(m.content).trim().replace(/\n+/g, ' ');
        return `[${args.formatDate(m.timestamp)}] ${who}: ${text.length > LINE_MAX ? `${text.slice(0, LINE_MAX)}…` : text}`;
    });
    const head = args.selfIsAlt
        ? `### 【你用本名「${args.ownerName}」跟「${args.userName}」最近聊的】\n（這是你自己用本名說的${args.revealed ? `；「${args.userName}」已經知道你現在用的小號就是你` : `，「${args.userName}」不知道你現在用的小號就是你`}。）`
        : `### 【你用小號「${args.otherName}」跟「${args.userName}」最近聊的】\n（${args.revealed ? `「${args.userName}」已經知道「${args.otherName}」就是你了。` : `「${args.userName}」不知道「${args.otherName}」就是你。`}這些是你自己說過的，你都記得${args.revealed ? '。' : '；要不要讓 TA 發現由你決定。'}）`;
    return `\n${head}\n${lines.join('\n')}\n`;
}

/**
 * 讀互通那段要的訊息：小號 → 本人那條線（同一張卡）最近幾則；本人 → 每個小號那條線最近幾則。
 * personaKey 是現在這條線的你；沒有就是主線。
 */
export async function loadAltBridgeText(args: {
    char: CharacterProfile;
    personaKey: string | undefined;
    userName: string;
    formatDate: (ts: number) => string;
    limit?: number;
}): Promise<string> {
    const [{ DB }, { getRegisteredCharacter, getRegisteredCharacters }, { lineFor }] = await Promise.all([
        import('./db'), import('./charNameRegistry'), import('./chatLine'),
    ]);
    const limit = args.limit ?? 12;
    const readLine = async (c: CharacterProfile) => {
        const line = lineFor(c, args.personaKey);
        return DB.getRecentMessagesByCharId(line.personaKey ? line : line.charId, limit, true);
    };
    if (args.char.altOf) {
        const owner = getRegisteredCharacter<CharacterProfile>(args.char.altOf);
        if (!owner) return '';
        return formatAltBridge({ selfIsAlt: true, otherName: owner.name, ownerName: owner.name, userName: args.userName, msgs: await readLine(owner), formatDate: args.formatDate, revealed: !!args.char.altRevealed });
    }
    const alts = getRegisteredCharacters<CharacterProfile>().filter(c => c.altOf === args.char.id);
    let out = '';
    for (const alt of alts) {
        out += formatAltBridge({ selfIsAlt: false, otherName: alt.name, ownerName: args.char.name, userName: args.userName, msgs: await readLine(alt), formatDate: args.formatDate, revealed: !!alt.altRevealed });
    }
    return out;
}
