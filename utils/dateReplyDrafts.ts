import type { APIConfig, CharacterProfile, Message, UserProfile } from '../types';
import { safeResponseJson, extractContent } from './safeApi';
import { stripThinkTags } from './thinkTags';
import { OBSERVE_CLOSE, OBSERVE_OPEN, stripObservation } from './dateObserve';
import { characterVoice } from './momentsVoice';
import { personaExtraSetting } from './personaSetting';
import { parseReplyDrafts, resolveReplyDraftApi, REPLY_DRAFT_COUNT } from './replyDrafts';
import { MEETING_CONTINUE_DISPLAY_TEXT } from './meetingContinue';
import { withApiCallMeta } from './apiCallLog';
import { dateOnStageOf, dateWritersOf } from './meetingCastMeta';
import { legacyAwareContent } from './legacyTheaterMeta';

/**
 * 見面的「幫我回覆」：輸入欄左邊那顆燈泡，替你想三個「這一輪要做什麼、說什麼」，掛在輸入欄上方；
 * 點一個就放進輸入框，改完再送。跟私聊的「AI 幫我回覆」（utils/replyDrafts.ts）同一套：
 * 草稿不存、不進記錄，角色看不到；輸入框打了一半就當方向；API 優先用副 API。
 *
 * 不同的地方：見面是面對面，一輪可以有動作、神態和台詞；寫法照你在這場見面裡平常的寫法（人稱、動作怎麼標、
 * 說的話有沒有引號），所以整句是台詞時引號留著。歷史只帶這一場（DateSession 畫面上那一段），
 * 角色那邊的回覆先剝掉思考、觀測卡、語氣標籤、HTML 裝飾和譯文，只留看得到的正文。
 *
 * 好幾個人的見面（plans/meeting-merge.md 第 5 節）：帶 `meeting`，歷史裡角色寫的段落標「見面正文」、在場的人換了插一行，
 * 提示詞寫出現在在場的每一位、不替其中任何一位寫。沒帶 `meeting` 時一字不差。
 *
 * 好幾個你、旁觀（plans/meeting-merge.md 7.2）：`meeting.you` 給了就照那份——
 * 好幾位時替這段選好的那幾位（`writers`）寫、你寫的段落標執筆的人；旁觀時寫作者接下來想看的方向（旁白與指示），不替任何角色說話。
 */

export const DATE_REPLY_DRAFT_MAX = 320;
const HISTORY_LIMIT = 14;
const USER_LINE_MAX = 300;
const CHAR_LINE_MAX = 600;

type DraftUser = Pick<UserProfile, 'name' | 'bio' | 'customSetting' | 'otherDetails'>;
type DraftChar = Pick<CharacterProfile, 'name' | 'description' | 'systemPrompt' | 'briefPersona'
    | 'chatNickname' | 'userNickname' | 'userViewRelationship' | 'charViewRelationship'>;

const squashBlankLines = (text: string) => text.replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();
const clipHead = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);
/** 角色那一段留尾巴：你要接的是最後發生的事 */
const clipTail = (text: string, max: number) => (text.length > max ? `…${text.slice(text.length - max)}` : text);

/** 角色回覆裡看得到的正文（給草稿看的，不是給畫面的） */
export const visibleDateText = (raw: string): string => {
    let text = stripThinkTags(String(raw ?? ''));
    // 觀測卡：成對的整塊拿掉（欄位認不認得都一樣），再交給 stripObservation 收沒包好的
    text = text.split(OBSERVE_OPEN).map((part, i) => (i === 0 ? part : part.includes(OBSERVE_CLOSE) ? part.slice(part.indexOf(OBSERVE_CLOSE) + OBSERVE_CLOSE.length) : part)).join('');
    text = stripObservation(text, { lenient: true });
    text = text
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<譯文>[\s\S]*?<\/譯文>/g, '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/?[A-Za-z_\u4e00-\u9fff][^<>]*>/g, '')
        .replace(/\[\[[^\]]*\]\]/g, '')
        // 台詞前的語氣標籤（[softly]、[whispers]…，DATE_VOICE_GUIDE）
        .replace(/\[[A-Za-z][A-Za-z '\-]{0,30}\]\s*/g, '')
        // 好幾個人的見面：台詞前的說話的人（[@阿澈]）
        .replace(/\[@[^\[\]\n@]{1,24}\]\s*/g, '');
    return squashBlankLines(text);
};

const visible = (m: Message) => !m.metadata?.hidden && !m.metadata?.proactiveHint && m.role !== 'system';

/** 在場的你（好幾位或旁觀）：每位的名字與簡介 */
export interface DraftYou {
    name: string;
    bio?: string;
    /** 這場那條線的那張卡（只有它一位在場時照原本的寫法） */
    line?: boolean;
}

/** 好幾個人的見面：名單（id → 名字）、主角、現在在場的角色 */
export interface DraftMeeting {
    names: Record<string, string>;
    hostId: string;
    /** 現在在場的角色（主角在場就排第一） */
    onStage: DraftChar[];
    /** 設過在場的你才給：現在在場的你（[]＝旁觀） */
    you?: DraftYou[];
    /** 這段是誰寫的（在場兩位以上時；沒給＝全部在場的你） */
    writers?: DraftYou[];
}

/** 這一場見面的歷史（舊到新），一則一段；好幾個人的見面帶 meeting */
export function dateDraftHistory(messages: Message[], charName: string, userName: string, meeting?: DraftMeeting): string[] {
    if (meeting) return meetingDraftHistory(messages, userName, meeting);
    return messages.filter(visible).slice(-HISTORY_LIMIT).map(m => {
        if (m.role === 'user') {
            if (m.metadata?.meetingContinue) return `${userName}：（沒說話，讓 ${charName} 繼續）`;
            if (m.type !== 'text') return `${userName}：［${m.type === 'image' ? '一張圖' : '非文字訊息'}］`;
            const text = squashBlankLines(String(m.content ?? ''));
            return text && text !== MEETING_CONTINUE_DISPLAY_TEXT ? `${userName}：${clipHead(text, USER_LINE_MAX)}` : '';
        }
        if (m.metadata?.dateMoment) return `（拍下了這一刻的照片）`;
        if (m.type !== 'text') return '';
        const text = visibleDateText(legacyAwareContent(m));
        return text ? `${charName}：${clipTail(text, CHAR_LINE_MAX)}` : '';
    }).filter(Boolean);
}

/** 好幾個人的見面：角色寫的段落標「見面正文」（裡面有好幾個人），在場的人換了就插一行〔這時在場：…〕 */
function meetingDraftHistory(messages: Message[], userName: string, meeting: DraftMeeting): string[] {
    const out: string[] = [];
    let lastStage = '';
    for (const m of messages.filter(visible).slice(-HISTORY_LIMIT)) {
        let line = '';
        if (m.role === 'user') {
            // 設過在場的你：這段記了是誰寫的就標誰（旁觀是作者）
            const writers = meeting.you ? dateWritersOf(m) : undefined;
            const who = writers ? (writers.length ? writers.map(w => w.name).join('、') : '作者') : userName;
            if (m.metadata?.meetingContinue) line = `${who}：${writers && !writers.length ? '（沒寫新的，讓大家繼續）' : '（沒說話，讓大家繼續）'}`;
            else if (m.type !== 'text') line = `${who}：［${m.type === 'image' ? '一張圖' : '非文字訊息'}］`;
            else {
                const text = squashBlankLines(String(m.content ?? ''));
                line = text && text !== MEETING_CONTINUE_DISPLAY_TEXT ? `${who}：${clipHead(text, USER_LINE_MAX)}` : '';
            }
        } else if (m.metadata?.dateMoment) line = `（拍下了這一刻的照片）`;
        else if (m.type === 'text') {
            const text = visibleDateText(legacyAwareContent(m));
            line = text ? `見面正文：${clipTail(text, CHAR_LINE_MAX)}` : '';
        }
        if (!line) continue;
        const stage = (dateOnStageOf(m) ?? [meeting.hostId]).map(id => meeting.names[id]).filter(Boolean).join('、');
        if (stage && stage !== lastStage) {
            const youTail = meeting.you ? (meeting.you.length ? `，還有${meeting.you.map(y => y.name).join('、')}` : '（用戶不在場）') : `，還有${userName}`;
            out.push(`〔這時在場：${stage}${youTail}〕`);
            lastStage = stage;
        }
        out.push(line);
    }
    return out;
}

export function buildDateReplyDraftPrompt(params: {
    char: DraftChar;
    user: DraftUser;
    history: string[];
    partial?: string;
    /** 這場見面的大綱（DateStory.scenario） */
    scenario?: string;
    /** 直接見面、這場還一則都沒有：寫的是這場的第一句 */
    firstTurn?: boolean;
    /** 好幾個人的見面 */
    meeting?: DraftMeeting;
}): string {
    if (params.meeting && params.meeting.onStage.length && params.meeting.you) {
        if (params.meeting.you.length === 0) return buildSpectateDraftPrompt({ ...params, meeting: params.meeting });
        const onlyLine = params.meeting.you.length === 1 && params.meeting.you[0].line;
        if (!onlyLine) return buildManyYouDraftPrompt({ ...params, meeting: params.meeting, you: params.meeting.you });
    }
    if (params.meeting && params.meeting.onStage.length) return buildMeetingReplyDraftPrompt({ ...params, meeting: params.meeting });
    const { char, user, history } = params;
    const partial = params.partial?.trim();
    const me = user.name?.trim() || '我';
    const userPersona = [user.bio, personaExtraSetting(user)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const relation = [
        char.userViewRelationship?.trim() && `${me} 認為兩人的關係：${char.userViewRelationship.trim()}`,
        char.charViewRelationship?.trim() && `${char.name} 認為兩人的關係：${char.charViewRelationship.trim()}`,
        char.chatNickname?.trim() && `${me} 叫 TA「${char.chatNickname.trim()}」`,
        char.userNickname?.trim() && `TA 叫 ${me}「${char.userNickname.trim()}」`,
    ].filter(Boolean).join('；');
    const voice = characterVoice(char);
    const scenario = params.scenario?.trim();

    const historyBlock = history.length
        ? history.join('\n\n')
        : params.firstTurn
            ? `（這場見面剛開始，沒有寫開場：${me} 和 ${char.name} 已經面對面，還沒有人開口。三個草稿都是這場的第一句，可以順手交代一下兩人此刻在哪裡、在做什麼。）`
            : '（還沒有內容）';

    return [
        `你在幫「${me}」想這一場見面裡，${me} 下一輪要做什麼、說什麼。這是面對面的線下見面（不是手機聊天），你寫的是 ${me} 這一輪的輸入。`,
        voice && `【${char.name} 是怎樣的人】\n${voice}`,
        userPersona && `【${me}】\n${clipHead(userPersona, 400)}`,
        relation && `【關係】\n${relation}`,
        scenario && `【這場見面的大綱】\n${clipHead(scenario, 400)}`,
        `【這場見面到目前（舊到新）】\n${historyBlock}`,
        partial && `【${me} 已經寫了一半】\n「${clipHead(partial, 300)}」\n三個草稿都順著這個意思寫完或潤色，不要改掉原意。`,
        `要求：
- 站在 ${me} 的立場寫 ${me} 這一輪：可以有動作、神態和說出口的話。不要替 ${char.name} 寫任何反應、動作或台詞，不要寫旁白式的總結、分析或心得。
- ${REPLY_DRAFT_COUNT} 個草稿方向要明顯不同（例如順著接、主動做點什麼把場面往前推、表達情緒或換個話題），不要換湯不換藥。
- 寫法跟 ${me} 在這場見面裡平常的一樣：用第幾人稱、動作怎麼標（括號、星號或直接敘述）、說的話加不加引號，都照著來；沒有可參考的，就用「（動作或神態）說出口的話」。
- 長度像一輪見面的輸入，一到四句，不要長篇。
- 只輸出 JSON：{"drafts":["…","…","…"]}`,
    ].filter(Boolean).join('\n\n');
}

/** 好幾個人同場的版本：寫出在場的每一位，誰都不替他們寫 */
function buildMeetingReplyDraftPrompt(params: {
    char: DraftChar;
    user: DraftUser;
    history: string[];
    partial?: string;
    scenario?: string;
    firstTurn?: boolean;
    meeting: DraftMeeting;
}): string {
    const { char, user, history, meeting } = params;
    const partial = params.partial?.trim();
    const me = user.name?.trim() || '我';
    const userPersona = [user.bio, personaExtraSetting(user)].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const people = meeting.onStage;
    const names = people.map(p => p.name).join('、');
    // 關係只寫主角的（掛在這條線上的就是主角那邊的稱呼與看法），其他人照人設看
    const relation = people.some(p => p.name === char.name) ? [
        char.userViewRelationship?.trim() && `${me} 認為和 ${char.name} 的關係：${char.userViewRelationship.trim()}`,
        char.charViewRelationship?.trim() && `${char.name} 認為兩人的關係：${char.charViewRelationship.trim()}`,
        char.chatNickname?.trim() && `${me} 叫 ${char.name}「${char.chatNickname.trim()}」`,
        char.userNickname?.trim() && `${char.name} 叫 ${me}「${char.userNickname.trim()}」`,
    ].filter(Boolean).join('；') : '';
    const voices = people.map(p => {
        const voice = characterVoice(p);
        return voice ? `【${p.name} 是怎樣的人】\n${voice}` : '';
    }).filter(Boolean);
    const scenario = params.scenario?.trim();

    const historyBlock = history.length
        ? history.join('\n\n')
        : params.firstTurn
            ? `（這場見面剛開始，沒有寫開場：${me} 和 ${names} 已經在同一個地方，還沒有人開口。三個草稿都是這場的第一句，可以順手交代一下大家此刻在哪裡、在做什麼。）`
            : '（還沒有內容）';

    return [
        `你在幫「${me}」想這一場見面裡，${me} 下一輪要做什麼、說什麼。這是面對面的線下見面（不是手機聊天），在場的有 ${names} 和 ${me}；你寫的是 ${me} 這一輪的輸入。`,
        ...voices,
        userPersona && `【${me}】\n${clipHead(userPersona, 400)}`,
        relation && `【關係】\n${relation}`,
        scenario && `【這場見面的大綱】\n${clipHead(scenario, 400)}`,
        `【這場見面到目前（舊到新；「見面正文」是角色們那邊寫的，裡面有好幾個人）】\n${historyBlock}`,
        partial && `【${me} 已經寫了一半】\n「${clipHead(partial, 300)}」\n三個草稿都順著這個意思寫完或潤色，不要改掉原意。`,
        `要求：
- 站在 ${me} 的立場寫 ${me} 這一輪：可以有動作、神態和說出口的話，可以對某一位說、也可以對大家說。不要替 ${names} 任何一位寫反應、動作或台詞，不要寫旁白式的總結、分析或心得。
- 只能跟現在在場的人互動（${names}）；先離開的人不在這裡。
- ${REPLY_DRAFT_COUNT} 個草稿方向要明顯不同（例如順著接、對其中一位說話、主動做點什麼把場面往前推、表達情緒或換個話題），不要換湯不換藥。
- 寫法跟 ${me} 在這場見面裡平常的一樣：用第幾人稱、動作怎麼標（括號、星號或直接敘述）、說的話加不加引號，都照著來；沒有可參考的，就用「（動作或神態）說出口的話」。
- 長度像一輪見面的輸入，一到四句，不要長篇。
- 只輸出 JSON：{"drafts":["…","…","…"]}`,
    ].filter(Boolean).join('\n\n');
}

type MeetingDraftParams = {
    char: DraftChar;
    user: DraftUser;
    history: string[];
    partial?: string;
    scenario?: string;
    firstTurn?: boolean;
    meeting: DraftMeeting;
};

const voicesOf = (people: DraftChar[]) => people.map(p => {
    const voice = characterVoice(p);
    return voice ? `【${p.name} 是怎樣的人】\n${voice}` : '';
}).filter(Boolean);

/** 好幾個你同場：替這段選好的那幾位寫（各是各的人） */
function buildManyYouDraftPrompt(params: MeetingDraftParams & { you: DraftYou[] }): string {
    const { history, meeting, you } = params;
    const partial = params.partial?.trim();
    const people = meeting.onStage;
    const names = people.map(p => p.name).join('、');
    const writers = meeting.writers?.length ? meeting.writers : you;
    const writerNames = writers.map(w => w.name).join('、');
    const youNames = you.map(y => y.name).join('、');
    const others = you.filter(y => !writers.some(w => w.name === y.name)).map(y => y.name);
    const scenario = params.scenario?.trim();
    const historyBlock = history.length
        ? history.join('\n\n')
        : params.firstTurn
            ? `（這場見面剛開始，沒有寫開場：${youNames}和 ${names} 已經在同一個地方，還沒有人開口。三個草稿都是這場的第一句。）`
            : '（還沒有內容）';
    const youLine = you.length >= 2 ? `用戶這一方在場的有 ${youNames}（是不同的人，都由用戶執筆）` : `用戶這一方在場的是 ${youNames}`;
    return [
        `你在幫用戶想這一場見面裡，「${writerNames}」下一輪要做什麼、說什麼。這是面對面的線下見面；在場的角色有 ${names}，${youLine}。你寫的是「${writerNames}」這一段的輸入。`,
        ...voicesOf(people),
        ...you.map(y => (y.bio ? `【${y.name}】\n${clipHead(y.bio, 300)}` : '')).filter(Boolean),
        scenario && `【這場見面的大綱】\n${clipHead(scenario, 400)}`,
        `【這場見面到目前（舊到新；「見面正文」是角色們那邊寫的，用戶那邊的段落標了是誰寫的）】\n${historyBlock}`,
        partial && `【已經寫了一半】\n「${clipHead(partial, 300)}」\n三個草稿都順著這個意思寫完或潤色，不要改掉原意。`,
        `要求：
- 只寫「${writerNames}」這一段：可以有動作、神態和說出口的話${writers.length >= 2 ? '，好幾位一起時分清楚誰做了什麼、誰說了什麼' : ''}。${others.length ? `不要替${others.join('、')}寫，` : ''}不要替 ${names} 任何一位寫反應、動作或台詞，不要寫旁白式的總結、分析或心得。
- 只能跟現在在場的人互動；先離開的人不在這裡。
- ${REPLY_DRAFT_COUNT} 個草稿方向要明顯不同，不要換湯不換藥。
- 寫法跟用戶在這場見面裡平常的一樣（人稱、動作怎麼標、說的話加不加引號）；沒有可參考的，就用「名字（動作或神態）說出口的話」。
- 長度像一輪見面的輸入，一到四句，不要長篇。
- 只輸出 JSON：{"drafts":["…","…","…"]}`,
    ].filter(Boolean).join('\n\n');
}

/** 旁觀：用戶不在場、只當作者；寫接下來想看的方向（旁白與指示） */
function buildSpectateDraftPrompt(params: MeetingDraftParams): string {
    const { history, meeting } = params;
    const partial = params.partial?.trim();
    const people = meeting.onStage;
    const names = people.map(p => p.name).join('、');
    const scenario = params.scenario?.trim();
    const historyBlock = history.length
        ? history.join('\n\n')
        : params.firstTurn
            ? `（這場剛開始，沒有寫開場：還沒有內容。三個草稿都是作者的第一段旁白或指示，可以交代 ${names} 此刻在哪裡、在做什麼。）`
            : '（還沒有內容）';
    return [
        `你在幫作者想這一場見面接下來的旁白或指示。用戶不在場、只當作者：這是 ${names} 自己的時間，沒有一個用戶或「你」在場。`,
        ...voicesOf(people),
        scenario && `【這場見面的大綱】\n${clipHead(scenario, 400)}`,
        `【這場到目前（舊到新；「見面正文」是角色們那邊寫的，「作者」是用戶寫的旁白與指示）】\n${historyBlock}`,
        partial && `【作者已經寫了一半】\n「${clipHead(partial, 300)}」\n三個草稿都順著這個意思寫完或潤色，不要改掉原意。`,
        `要求：
- 寫作者這一段：場景裡發生了什麼（環境、時間流動、一件意外的事）、或想讓故事往哪裡走的指示。不要替 ${names} 寫台詞或心理，不要寫出一個用戶或「你」。
- ${REPLY_DRAFT_COUNT} 個草稿方向要明顯不同（例如環境變化、推一把劇情、換到另一個時間或地點），不要換湯不換藥。
- 寫法跟作者在這場裡平常的一樣；沒有可參考的，就用一兩句簡短的旁白或「（指示：……）」。
- 長度一到三句，不要長篇。
- 只輸出 JSON：{"drafts":["…","…","…"]}`,
    ].filter(Boolean).join('\n\n');
}

/** 模型輸出 → 最多三個草稿（動作留著、整句台詞的引號留著） */
export const parseDateReplyDrafts = (raw: string): string[] =>
    parseReplyDrafts(raw, true, { max: DATE_REPLY_DRAFT_MAX, keepQuotes: true });

/** 打一次 API，回傳草稿（沒生成出東西就丟錯）。messages 給這一場畫面上的那一段 */
export async function generateDateReplyDrafts(params: {
    char: CharacterProfile;
    user: DraftUser;
    apiConfig: APIConfig;
    lightLLM?: Partial<{ baseUrl: string; apiKey: string; model: string }>;
    messages: Message[];
    partial?: string;
    scenario?: string;
    firstTurn?: boolean;
    /** 好幾個人的見面 */
    meeting?: DraftMeeting;
}): Promise<string[]> {
    const { char, user, apiConfig, lightLLM } = params;
    const api = resolveReplyDraftApi(lightLLM, char, apiConfig);
    if (!api.baseUrl) throw new Error('請先在設定裡配置 API');
    const prompt = buildDateReplyDraftPrompt({
        char, user,
        history: dateDraftHistory(params.messages, char.name, user.name?.trim() || '我', params.meeting),
        partial: params.partial,
        scenario: params.scenario,
        firstTurn: params.firstTurn,
        meeting: params.meeting,
    });
    const response = await fetch(`${api.baseUrl.replace(/\/+$/, '')}/chat/completions`, withApiCallMeta({
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${api.apiKey || 'sk-none'}` },
        body: JSON.stringify({
            model: api.model,
            messages: [{ role: 'user', content: prompt }],
            temperature: 0.9,
        }),
    }, { appName: '見面', charId: char.id, charName: char.name, purpose: '幫我回草稿' }));
    if (!response.ok) throw new Error(`API 返回 ${response.status}`);
    const drafts = parseDateReplyDrafts(extractContent(await safeResponseJson(response)) || '');
    if (!drafts.length) throw new Error('這次沒想出來，再試一次');
    return drafts;
}
