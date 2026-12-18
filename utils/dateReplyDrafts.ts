import type { APIConfig, CharacterProfile, Message, UserProfile } from '../types';
import { safeResponseJson, extractContent } from './safeApi';
import { stripThinkTags } from './thinkTags';
import { OBSERVE_CLOSE, OBSERVE_OPEN, stripObservation } from './dateObserve';
import { characterVoice } from './momentsVoice';
import { personaExtraSetting } from './personaSetting';
import { parseReplyDrafts, resolveReplyDraftApi, REPLY_DRAFT_COUNT } from './replyDrafts';
import { MEETING_CONTINUE_DISPLAY_TEXT } from './meetingContinue';
import { withApiCallMeta } from './apiCallLog';
import { dateOnStageOf } from './meetingCastMeta';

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

/** 好幾個人的見面：名單（id → 名字）、主角、現在在場的角色 */
export interface DraftMeeting {
    names: Record<string, string>;
    hostId: string;
    /** 現在在場的角色（主角在場就排第一） */
    onStage: DraftChar[];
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
        const text = visibleDateText(String(m.content ?? ''));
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
            if (m.metadata?.meetingContinue) line = `${userName}：（沒說話，讓大家繼續）`;
            else if (m.type !== 'text') line = `${userName}：［${m.type === 'image' ? '一張圖' : '非文字訊息'}］`;
            else {
                const text = squashBlankLines(String(m.content ?? ''));
                line = text && text !== MEETING_CONTINUE_DISPLAY_TEXT ? `${userName}：${clipHead(text, USER_LINE_MAX)}` : '';
            }
        } else if (m.metadata?.dateMoment) line = `（拍下了這一刻的照片）`;
        else if (m.type === 'text') {
            const text = visibleDateText(String(m.content ?? ''));
            line = text ? `見面正文：${clipTail(text, CHAR_LINE_MAX)}` : '';
        }
        if (!line) continue;
        const stage = (dateOnStageOf(m) ?? [meeting.hostId]).map(id => meeting.names[id]).filter(Boolean).join('、');
        if (stage && stage !== lastStage) {
            out.push(`〔這時在場：${stage}，還有${userName}〕`);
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
