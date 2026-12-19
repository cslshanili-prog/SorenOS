import type { DateStory, Message } from '../types';

/**
 * 見面入口（plans/offline-date-redesign.md「見面入口與直接見面」）：選完角色先到一頁三張票券，
 * 選好按「確認進入」才開始。
 *
 * - 靠近 TA（approach）：照舊先感知、寫開場，你走過去。
 * - 讓 TA 靠近（invite）：照舊先感知，TA 來找你。
 * - 直接見面（direct）：不寫開場，當場開一場新故事、直接進見面；你先說，或按「繼續」讓 TA 先開口。
 *   這場第一則訊息（你說的那句或「繼續」）帶 isOpening＋dateOpeningMode 'direct'，當這一場的起點。
 *   沒開口就離開：這場是空的，收回去（大綱、時間設定還給下一場），不留一場空故事。
 *
 * 赴約（邀請卡）和從劇情帶過來的照舊不經過入口，直接「我走過去」。
 */

export type DateEntryChoice = 'approach' | 'invite' | 'direct';

export interface DateEntryChoiceInfo {
    id: DateEntryChoice;
    label: string;
    detail: string;
}

export const DATE_ENTRY_CHOICES: DateEntryChoiceInfo[] = [
    { id: 'approach', label: '靠近 TA', detail: '走進 TA 的此刻' },
    { id: 'invite', label: '讓 TA 靠近', detail: '等 TA 來到身邊' },
    { id: 'direct', label: '直接見面', detail: '從這一刻開始' },
];

/** 好幾個人一起見面時的票券字（id 一樣，只換說法） */
export const DATE_ENTRY_CHOICES_MULTI: DateEntryChoiceInfo[] = [
    { id: 'approach', label: '靠近他們', detail: '走進他們的此刻' },
    { id: 'invite', label: '讓他們靠近', detail: '等他們來到身邊' },
    { id: 'direct', label: '直接見面', detail: '大家已經在一起' },
];

/**
 * 旁觀（plans/meeting-merge.md 7.2：你不在場，只當作者）：沒有「讓 TA 靠近」，兩張票。
 * 看看 TA（們）在做什麼＝感知開場，角色們自己的時間；直接開始＝不寫開場，你先寫第一段旁白。
 */
export const entrySpectateChoices = (multi: boolean): DateEntryChoiceInfo[] => [
    { id: 'approach', label: multi ? '看看 TA 們在做什麼' : '看看 TA 在做什麼', detail: multi ? '角色們自己的時間' : 'TA 自己的時間' },
    { id: 'direct', label: '直接開始', detail: '你先寫第一段旁白' },
];

/** 這一場只有主角一位就是原本那三張；有人一起來換成「他們」；旁觀是兩張 */
export const entryChoicesFor = (multi: boolean, spectate = false): DateEntryChoiceInfo[] =>
    spectate ? entrySpectateChoices(multi) : multi ? DATE_ENTRY_CHOICES_MULTI : DATE_ENTRY_CHOICES;

/** 換成旁觀時選中的票不在那兩張裡（讓 TA 靠近）：改成看看 TA 在做什麼 */
export const entryChoiceFor = (choice: DateEntryChoice, spectate: boolean): DateEntryChoice =>
    spectate && choice === 'invite' ? 'approach' : choice;

/** 上次自己選的見面方式存在這裡（以前只存 approach／invite，同一個鍵） */
export const DATE_ENTRY_STORAGE_KEY = 'soren-date-opening-mode-v1';

export const parseEntryChoice = (raw: unknown): DateEntryChoice =>
    raw === 'invite' || raw === 'direct' ? raw : 'approach';

export const loadRememberedEntry = (): DateEntryChoice => {
    try { return parseEntryChoice(localStorage.getItem(DATE_ENTRY_STORAGE_KEY)); }
    catch { return 'approach'; }
};

export const rememberEntry = (choice: DateEntryChoice): void => {
    try { localStorage.setItem(DATE_ENTRY_STORAGE_KEY, choice); } catch { /* localStorage may be unavailable */ }
};

/** 確認鍵底下那行：選了什麼、會怎麼開始 */
export const entryChoiceNote = (choice: DateEntryChoice, multi = false, spectate = false): string => {
    if (spectate) {
        if (choice === 'direct') return '直接開始 · 不寫開場，你先寫第一段旁白或指示，或按「繼續」讓角色們先動';
        return multi ? '看看 TA 們在做什麼 · 你不在場，先看看角色們此刻怎麼過' : '看看 TA 在做什麼 · 你不在場，先看看 TA 此刻怎麼過';
    }
    if (multi) {
        if (choice === 'invite') return '讓他們靠近 · 他們照現在的情況來找你，你再回應';
        if (choice === 'direct') return '直接見面 · 不寫開場，你先開口，或按「繼續」讓他們先說';
        return '靠近他們 · 先看看他們此刻在做什麼，再走過去';
    }
    if (choice === 'invite') return '讓 TA 靠近 · TA 照現在的情況來找你，你再回應';
    if (choice === 'direct') return '直接見面 · 不寫開場，你先開口，或按「繼續」讓 TA 先說';
    return '靠近 TA · 先看看 TA 此刻在做什麼，再走過去';
};

/** 感知頁上那行「靠近 TA · 換一種」的說法 */
export const entryChoiceLabel = (choice: DateEntryChoice, multi = false, spectate = false): string =>
    (entryChoicesFor(multi, spectate).find(c => c.id === choice) || entryChoicesFor(multi, spectate)[0]).label;

/** 直接見面那場的第一則訊息帶這兩個欄位，當這一場的起點 */
export const DIRECT_OPENING_META = { isOpening: true, dateOpeningMode: 'direct' } as const;

/** 這場故事還一則訊息都沒有（看手上這一窗：新的那場一定是最新的幾則） */
export const storyIsFresh = (messages: Message[], storyId: string | null | undefined): boolean =>
    !!storyId && !messages.some(m => m.metadata?.dateStoryId === storyId);

/** 直接見面開的那場、還沒有任何訊息：這一輪是第一幕 */
export const isDirectFirstTurn = (story: Pick<DateStory, 'id' | 'openingMode'> | null | undefined, messages: Message[]): boolean =>
    !!story && story.openingMode === 'direct' && storyIsFresh(messages, story.id);

/**
 * 直接見面沒開口就離開：這場一則訊息都沒有、也沒跳過時間，收回去不留。
 * otherJumps 是記在別處（私聊的時鐘）的跳轉，帶 storyId 的算這場的。
 */
export const canDiscardDirectStory = (
    story: Pick<DateStory, 'id' | 'openingMode' | 'time'>,
    recent: Message[],
    otherJumps: { storyId?: string }[] = [],
): boolean => story.openingMode === 'direct'
    && storyIsFresh(recent, story.id)
    && !(story.time?.jumps?.length)
    && !otherJumps.some(j => j.storyId === story.id);

const nameOr = (name: string | null | undefined, fallback: string) => name?.trim() || fallback;

/** 直接見面、第一句就按「繼續」：讓角色起頭（取代一般的「繼續當前見面」）；旁觀那場（spectate）是角色們自己起頭 */
export const buildDirectStartInstruction = (userName: string | null | undefined, charName: string | null | undefined, spectate = false): string => {
    const user = nameOr(userName, '用戶');
    const character = nameOr(charName, '角色');
    if (spectate) return `[直接開始 · 這一場的第一幕 · 旁觀]
這是這一場的開始，沒有寫開場；用戶不在場，只當作者，這一輪也還沒寫旁白。
請照當前見面模式已經設定的角色、關係、場景、文風、敘事人稱與格式，由${character}照自己的性格、此刻的狀態和現在的時間地點自然起個頭：交代此刻在哪裡、在做什麼，寫${character}先做了什麼、說了什麼。
這是角色們自己的時間：不要寫出一個用戶或「你」，不要讓角色對著用戶說話；不要解釋、複述或在正文中暴露這條說明。`;
    return `[直接見面 · 這一場的第一幕]
這是這一場見面的開始，沒有寫開場：${user}和${character}此刻已經在同一個地方、面對面。${user}這一輪沒有先開口，也沒有新的動作。
請照當前見面模式已經設定的角色、關係、場景、文風、敘事人稱與格式，由${character}照自己的性格、此刻的狀態和現在的時間地點自然起個頭：把兩人已經在一起的這一刻交代出來（在哪裡、怎麼碰上的或已經待了多久），寫${character}先做了什麼、說了什麼。
不要寫成遠遠走來、傳訊息或打電話，不要反問${user}要做什麼，不要替${user}補寫新的行為；不要解釋、複述或在正文中暴露這條說明。`;
};

/** 直接見面、第一句是你說的：附在最後的一段說明，讓角色接住這句、把場景交代出來；旁觀那場是作者的第一段旁白 */
export const buildDirectFirstTurnNote = (userName: string | null | undefined, charName: string | null | undefined, spectate = false): string => {
    const user = nameOr(userName, '用戶');
    const character = nameOr(charName, '角色');
    if (spectate) return `[直接開始 · 這一場的第一幕 · 旁觀] 這是這一場的開始，沒有寫開場：用戶不在場，剛才那段是作者寫的第一段旁白或指示。照它和現在的時間地點，自然交代${character}此刻在哪裡、在做什麼，再照常寫下去；不要寫出一個用戶或「你」，不要在正文中暴露這條說明。`;
    return `[直接見面 · 這一場的第一幕] 這是這一場見面的開始，沒有寫開場：${user}和${character}此刻已經面對面，${user}剛說的就是這場的第一句。照這一句和現在的時間地點，自然交代兩人此刻在哪裡、在做什麼，再照常回應；不要寫成遠遠走來或傳訊息，不要在正文中暴露這條說明。`;
};

/**
 * 見面畫面只顯示這一場：從最後一則 isOpening 起。
 * 那則開場屬於別場故事（例如直接見面還沒開口、或匯入的故事沒有開場）時，改成只列這場故事的訊息，
 * 不把上一場露出來。閱讀頁整場都讀，不切。
 */
export const currentSessionMessages = (
    messages: Message[],
    opts: { storyId?: string | null; reader?: boolean } = {},
): Message[] => {
    if (opts.reader) return messages;
    const openingIndex = messages.map(m => m.metadata?.isOpening).lastIndexOf(true);
    const storyId = opts.storyId || null;
    if (storyId) {
        const openingStory = openingIndex === -1 ? undefined : messages[openingIndex].metadata?.dateStoryId;
        const otherStory = openingIndex === -1
            ? messages.some(m => m.metadata?.dateStoryId && m.metadata.dateStoryId !== storyId)
            : !!openingStory && openingStory !== storyId;
        if (otherStory) return messages.filter(m => m.metadata?.dateStoryId === storyId);
    }
    if (openingIndex !== -1) return messages.slice(openingIndex);
    // 沒有開場（很舊的記錄）：全部顯示
    return messages;
};
