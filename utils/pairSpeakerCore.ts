/**
 * 兩個角色私下聊天時「一方說一段」的提示詞與解析（查手機的角色對聊、角色私聊、私下找人的私訊來回）：零依賴，worker 也用。
 *
 * 本機的 utils/relationshipChat.ts 的 runRealConversation 拿這裡組 A 那一段、讀 A／B 回的話；
 * 雲端（私下找人第 3 批，worker/amsg/src/sideThinkFire.ts）用同一份組「被私訊的人回一句」。
 * 組出來的字跟搬過來以前一字不差。
 *
 * 往這裡加代碼前先確認：不 import 任何帶瀏覽器依賴的模塊。
 */
import { extractSideMessages, type SideMessages } from './sideThinkCore';
import { stripAltTags } from './altTagRe';
import { stripLeakedReasoning } from './reasoningLeak';

/** 私訊來回的「說完了」記號 */
export const END_MARK_RE = /\[\[\s*(?:完|END|結束|结束)\s*\]\]/gi;
export const PAIR_END_NOTE = (otherName: string) => `
如果這段私訊你已經說完了、或你不想再理「${otherName}」了，回完之後另起一行寫 [[完]]；還想繼續聊就不寫。`;

/** 角色私聊的劇情方向那段（跟群聊旁觀的 buildPlotDirectionNote 同一個口徑）；沒給是空字串 */
export const pairPlotDirectionNote = (direction: string | undefined, otherName: string): string => {
    const text = direction?.trim();
    if (!text) return '';
    return `

【劇情方向（幕後給的，這一輪往這個方向推）】
${text}
- 讓對話自然地往這裡走，可以只是開個頭、埋個伏筆，不必一次走完。
- 這是幕後的方向，你和「${otherName}」都不知道有人在指揮：不要照抄這段話，也不要提到「劇情」「方向」「導演」。`;
};

/**
 * 兩個角色私下聊天（查手機的角色對聊），而它們私下認識的你是不同的身份卡：
 * 給其中一方的提醒。selfKnown 是自己認識的那個你，otherKnown 是對方認識的。
 */
export function crossPersonaNote(selfKnown: string, otherCharName: string, otherKnown: string): string {
    if (!selfKnown || !otherKnown || selfKnown === otherKnown) return '';
    return `（注意：你私下認識的「${selfKnown}」跟「${otherCharName}」私下認識的「${otherKnown}」是兩個不同的人，你不知道他們之間有任何關係。你和「${selfKnown}」的事是你自己的私事，不是你跟「${otherCharName}」的共同話題；「${otherCharName}」聊到「${otherKnown}」時，那是另一個人，別算到「${selfKnown}」頭上，也別主動提起「${otherKnown}」。）`;
}

/** 好感那一行：建了檔是分寸（不帶數字），沒建檔照舊是數字 */
export const pairAffinityText = (affinity: number, lines?: string[]): string =>
    lines?.length ? lines.join('\n') : `你對 TA 的當前好感度：${affinity}（-100~100；>0 親近、=0 普通、<0 才有反感）。`;

/** 要不要它寫 [[Δ]]（建了檔就不要，好感度系統自己算）；帶結尾換行 */
export const pairDeltaAsk = (lines: string[] | undefined, when: string): string =>
    lines?.length ? '' : `然後另起一行，用 [[Δ:+N]] 標註${when}你對 TA 的好感變化（N 為 -20~20 的整數，沒變化寫 [[Δ:0]]）。\n`;

/**
 * 私下找人的私訊（plans/side-messages-lively.md 第 11 節）：短、像真的在手機上打字。
 * 背景那段的標題、任務的長度、只寫打出去的字那句；沒開 brief 時提示詞一字不差。
 */
export const PAIR_BRIEF_RECENT_HEADER = (userName: string) =>
    `### [你和用戶「${userName}」的私聊背景（只是背景：那是你跟「${userName}」之間的事，不是這場私訊；不要接著那邊的劇情、場景或時間往下寫）]`;
export const PAIR_BRIEF_TASK = '1-3 則短訊息，像真的在手機上打字，不用把話說滿';
export const PAIR_BRIEF_PLAIN = (userName: string) =>
    `這是手機私訊：一行就是你打出去的一則，只寫打出去的字。不寫 *動作*、（括號旁白）、時間地點開頭、「語音訊息」之類的標題，也不要寫成小說或劇本；你不是在跟「${userName}」說話，也不是在開始一場角色扮演。`;
/** 私下找人的私訊一段最多幾行（解析時照這個截） */
export const PAIR_BRIEF_MAX_LINES = 3;

/** 已經發生的對話，用名字標：「名字: 內容」一行一則 */
export const labeledTurns = (turns: Array<{ speaker: 'A' | 'B'; text: string }>, aName: string, bName: string): string =>
    turns.length ? turns.map(t => `${t.speaker === 'A' ? aName : bName}: ${t.text}`).join('\n') : '';

export interface PairSpeakerPromptArgs {
    /** 說話這位的核心上下文（含記憶宮殿、羈絆段） */
    ctx: string;
    /** 說話這位跟用戶的最近私聊（壓成純文本） */
    recent: string;
    selfName: string;
    otherName: string;
    /** 說話這位私下認識的那個你 */
    userName: string;
    /** 兩邊認識的不是同一張卡時的提醒（已經帶開頭換行；沒有是空字串） */
    crossNote: string;
    /** 機主對對方的備註、對對方的瞭解、跟對方更早聊過的（話題盒） */
    otherNote?: string;
    otherLearned?: string;
    selfSummary?: string;
    affinity: number;
    /**
     * 好感度建了檔（plans/affinity.md 13.3）：說話這位對對方的分寸（affinityPromptLines 那幾行）。
     * 給了就不出現好感數字、也不要它寫 [[Δ]]；沒給時一字不差。
     */
    affinityLines?: string[];
    /** 已經發生的對話（labeledTurns 的結果；空字串＝還沒開始） */
    labeled: string;
    plotDirection?: string;
    /** 回對方剛說的話（true）還是自己主動發（false） */
    replyMode: boolean;
    /** 動作描寫那段（開了才給） */
    actionsNote?: string;
    sideNote?: string;
    altNote?: string;
    /** 教「說完了寫 [[完]]」（只在 replyMode 時生效） */
    endNote?: boolean;
    /** 私下找人的私訊：短、只寫打出去的字、背景不接著寫（沒給時一字不差） */
    brief?: boolean;
}

/** A 這一段的提示詞（runRealConversation 的 aPrompt；雲端被私訊的人回一句也是這一份的 replyMode） */
export function buildPairSpeakerPrompt(p: PairSpeakerPromptArgs): string {
    const { selfName: a, otherName: b, userName } = p;
    return `${p.ctx}

${p.brief ? PAIR_BRIEF_RECENT_HEADER(userName) : `### [你和用戶「${userName}」的私聊背景（僅供參考，不是這場對話）]`}
${p.recent}

### [人際關係 · 私聊「${b}」]
你是「${a}」。你正在用手機和「${b}」私聊，這是你日常的社交往來。
⚠️ 分清人：「${b}」是**另一個獨立的人**，**不是**用戶「${userName}」。上面那段只是你和「${userName}」的背景；別把「${b}」當成「${userName}」，也別把只屬於「${userName}」的稱呼、暱稱、記憶、關係硬套到「${b}」身上。${p.crossNote}${
        p.otherNote ? `

【機主對「${b}」的備註 —— 這是已確立的事實/關係背景，必須當作真實情況嚴格遵守，不得無視或與之矛盾】：
${p.otherNote}` : ''
    }${
        p.otherLearned ? `

【你對「${b}」逐漸積累的瞭解 —— 這只是你憑相處得來的印象，**來源是 TA 自己說的，未必屬實**，可作參考但別當鐵證】：
${p.otherLearned}` : ''
    }${
        p.selfSummary ? `

【你和「${b}」更早聊過的（你自己的記憶/印象，第一人稱——原文較久遠已歸檔，這是你記得的部分）：
${p.selfSummary}】` : ''
    }
${pairAffinityText(p.affinity, p.affinityLines)}

${p.selfSummary ? '最近的對話' : '已經發生的對話'}（"${a}:" 是你，"${b}:" 是對方）：
"""
${p.labeled || '（還沒開始，由你起頭）'}
"""
${pairPlotDirectionNote(p.plotDirection, b)}
要求：
${p.replyMode ? `- 你是一個**完整、獨立的人格**，有自己的生活、立場和情緒。「${b}」剛發來最後那段話，你要**回覆 TA**：基於你自己的處境與態度去回應，別一味迎合、也別無故敵對，回應裡可以帶上你自己的目的（反問、打聽、提條件、迴避…）。
- 行為要前後一致、合乎動機，別莫名其妙地自我矛盾或忽冷忽熱。
` : `- 你是一個**完整、獨立的人格**，有自己的生活、立場和情緒。這條消息是**你主動發的**，一定**事出有因**。先想清楚這次的動機——可以是其中一種或幾種，也可以是別的：
  · 好奇「怎麼會有 ${b} 這麼個聯繫人」、想弄明白你倆是什麼關係；
  · 單純寒暄水聊、維繫關係；
  · 有具體的事要問 / 求助 / 約下一次；
  · 打聽某件事、套話、試探或確認對方的身份底細；
  · 報備近況、表達在意，或者表達不滿、對峙。
  帶著這個動機去說，讓人能感到你「為什麼現在找 TA」。
- 既然是你主動開口，就**貫徹你的目的、保持前後一致**：別莫名其妙地自我矛盾，別明明是自己找上門卻突然卑微討好、低聲下氣或反過來陰陽怪氣。該硬氣就硬氣，該客氣就客氣，但都要合乎你的人設與動機。
`}- 始終保持「${a}」的人設、語氣、說話習慣，**別 OOC**。
- 依據你們的真實關係（見上方備註）和好感度自然地聊；**不要憑空製造敵意、陰陽怪氣、攻擊或狗血衝突**——除非你的人設、備註或明顯的負好感確實如此。好感為正或中性時就正常、友好地交流。
- 緊扣已有對話的話題往下接，別跳戲、別把對方當成別人。

任務：以「${a}」的身份，${p.replyMode ? `回覆「${b}」剛說的話` : `發給「${b}」接下來的消息`}（${p.brief ? PAIR_BRIEF_TASK : '3-6 句、可連發幾條，IM 風格，信息量夠'}）。
只輸出消息正文，不要加「${a}:」之類前綴，不要解釋、不要旁白。${p.actionsNote ? `\n${p.actionsNote}` : p.brief ? `\n${PAIR_BRIEF_PLAIN(userName)}` : ''}
${pairDeltaAsk(p.affinityLines, '說完這段後')}如果這次交流讓你對「${b}」**有了新的認識**（TA 是誰、什麼身份、在意什麼、透露了什麼關鍵信息——記住這些只是 TA 自己說的、**未必是真的**，寫成你的判斷），再另起一行用 [[瞭解:一句話]] 記下來；沒有新認識就別寫這一行。${p.sideNote || ''}${p.altNote || ''}${p.endNote && p.replyMode ? PAIR_END_NOTE(b) : ''}`;
}

export interface PairReplyParsed<Alt> {
    text: string;
    /** 好感變化（夾在 -20～20） */
    delta: number;
    /** 新的瞭解（好幾條用「；」接） */
    learned: string;
    /** 寫了 [[完]] */
    ended: boolean;
    /** 這段寫的私下找人標記（一律剝掉，收不收是呼叫端的事） */
    side: Pick<SideMessages, 'privates' | 'dms'>;
    /** altExtract 回的小號標籤（沒給 altExtract 就只剝不收） */
    alt: Alt | null;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * 私訊只留打出去的字（plans/side-messages-lively.md 第 11 節，沒開動作描寫時）：*動作*、**旁白** 整段拿掉，
 * 整行是（括號旁白）的拿掉，整行被「」包著的拆掉引號；空行不留。
 */
export function plainChatLines(text: string): string {
    return text.split('\n')
        .map(l => l.replace(/\*{1,3}[^*\n]+?\*{1,3}/g, '').trim())
        .filter(l => l && !/^[（(][^）)]*[）)]$/.test(l) && !/^[【\[][^】\]]*[】\]]$/.test(l))
        .map(l => (/^「[^「」]*」$/.test(l) ? l.slice(1, -1).trim() : l))
        .filter(Boolean)
        .join('\n');
}

export interface PairReplyOptions {
    /** 只留打出去的字（plainChatLines） */
    plain?: boolean;
    /** 最多留幾行（多的截掉） */
    maxLines?: number;
}

/**
 * 讀一方回的那段：剝掉 [[完]]、私下找人、小號標籤、好感 [[Δ:+N]]、瞭解 [[瞭解:…]]，再去掉可能的「名字:」前綴與引號。
 * altExtract：要收小號標籤時給（本機的 extractAltTags）；不給就只剝。
 */
export function parsePairReply<Alt = never>(
    raw: string,
    selfName: string,
    altExtract?: (text: string) => { cleanedText: string } & Alt,
    opts?: PairReplyOptions,
): PairReplyParsed<Alt> {
    let delta = 0;
    let ended = false;
    raw = raw.replace(END_MARK_RE, () => { ended = true; return ''; });
    const learnedParts: string[] = [];
    const sm = extractSideMessages(raw);
    let alt: Alt | null = null;
    let afterAlt: string;
    if (altExtract) {
        const at = altExtract(sm.cleanedText);
        alt = at;
        afterAlt = at.cleanedText;
    } else {
        afterAlt = stripAltTags(sm.cleanedText);
    }
    let text = afterAlt.replace(/\[\[\s*Δ?\s*[:：]?\s*([+-]?\d+)\s*\]\]/g, (_m, n) => {
        delta += parseInt(n, 10) || 0;
        return '';
    });
    text = text.replace(/\[\[\s*[了瞭]解\s*[:：]\s*([\s\S]*?)\]\]/g, (_m, s) => {
        const t = String(s).trim();
        if (t) learnedParts.push(t);
        return '';
    });
    text = text
        .replace(/^[「"']|[」"']$/g, '')
        .replace(new RegExp(`^\\s*(我|${escapeRe(selfName)})\\s*[:：]\\s*`), '')
        .trim();
    if (opts?.plain) text = plainChatLines(text);
    if (opts?.maxLines && opts.maxLines > 0) {
        text = text.split('\n').map(l => l.trim()).filter(Boolean).slice(0, opts.maxLines).join('\n');
    }
    return {
        text, delta: Math.max(-20, Math.min(20, delta)), learned: learnedParts.join('；'), ended,
        side: { privates: sm.privates, dms: sm.dms }, alt,
    };
}

/** 把一條新「瞭解」累積進已有的瞭解文本里：逐行存、去重、保留最近 maxLines 行 */
export function appendLearned(prev: string | undefined, addition: string, maxLines = 8): string {
    const add = (addition || '').trim();
    const lines = (prev || '').split('\n').map(l => l.trim()).filter(Boolean);
    if (!add) return lines.join('\n');
    if (!lines.some(l => l === add)) lines.push(add);
    return lines.slice(-maxLines).join('\n');
}

/**
 * 洗掉對話裡以前漏進來的思考過程（relationshipChat 的 cleanTranscriptLeaks 本體）：同一個人連著的幾行先併成一段
 * （思考常常一個標籤一行），洗完再逐行拆開，空的拿掉。
 */
export function cleanTurnLeaks(turns: Array<{ isMe: boolean; text: string }>): Array<{ isMe: boolean; text: string }> {
    const merged: { isMe: boolean; text: string }[] = [];
    for (const seg of turns) {
        const last = merged[merged.length - 1];
        if (last && last.isMe === seg.isMe) last.text += `\n${seg.text}`;
        else merged.push({ ...seg });
    }
    return merged
        .flatMap(t => stripLeakedReasoning(t.text).content.split('\n').map(text => ({ isMe: t.isMe, text: text.trim() })))
        .filter(t => t.text);
}
