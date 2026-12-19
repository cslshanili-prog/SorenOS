/**
 * 見面訊息上記的「誰在場、副本在哪」怎麼讀（plans/meeting-merge.md 第 2 節）。只看 metadata、零依賴，
 * 私聊提示詞、記憶管線、訊息格式化、worker 這些底層的地方都能用。寫的那頭在 utils/meetingMirror.ts。
 *
 * - 正本：`source: 'date'`，在主角那條線上。多人那場的每一段記 `dateOnStage`（那一段在場的角色 id）；
 *   沒有＝只有主角（一對一、或加人之前的那些段落）。
 * - 副本：`source: 'date_mirror'`，在同一段在場的其他角色那條線上，聊天畫面看不到，
 *   記 `dateStoryId`、`dateCentralId`（正本的 id）、`dateTitle`。
 * - 主角沒在場的段落還是放在主角線上，但主角沒看到：讀主角那條線的地方一律問 witnessedBy。
 */

/** 副本的 source */
export const DATE_MIRROR_SOURCE = 'date_mirror';

type WithMeta = { metadata?: any };
type WithLine = WithMeta & { charId?: string };

const sourceOf = (message: WithMeta | undefined): unknown => message?.metadata?.source;

/** 這則是不是見面的副本 */
export const isDateMirror = (message: WithMeta | undefined): boolean => sourceOf(message) === DATE_MIRROR_SOURCE;

/** 見面的訊息：正本或副本 */
export const isMeetingRow = (message: WithMeta | undefined): boolean => {
    const source = sourceOf(message);
    return source === 'date' || source === DATE_MIRROR_SOURCE;
};

/** 這則見面訊息（正本或副本）屬於哪一場 */
export const meetingStoryIdOf = (message: WithMeta | undefined): string | undefined => {
    if (!isMeetingRow(message)) return undefined;
    const id = message?.metadata?.dateStoryId;
    return typeof id === 'string' && id ? id : undefined;
};

/** 正本這一段在場的角色；沒記回 undefined＝只有主角 */
export const dateOnStageOf = (message: WithMeta | undefined): string[] | undefined => {
    if (sourceOf(message) !== 'date') return undefined;
    const raw = message?.metadata?.dateOnStage;
    return Array.isArray(raw) ? raw.filter((id: unknown): id is string => typeof id === 'string' && !!id) : undefined;
};

/**
 * AI 在這段讓人離開／回來（`[[離席|…]]`／`[[入場|…]]`）：這段開始時的名單、之後的名單；沒有回 undefined。
 * undone＝你在見面畫面按了撤回（名單改回去了，正文不動；重新生成照樣用 before 當這段開始時的名單）。
 */
export interface DateCastChange { before: string[]; after: string[]; exits: string[]; enters: string[]; undone?: boolean }
const idList = (value: unknown): string[] => (Array.isArray(value) ? value.filter((id: unknown): id is string => typeof id === 'string' && !!id) : []);
export const dateCastChangeOf = (message: WithMeta | undefined): DateCastChange | undefined => {
    const raw = message?.metadata?.dateCastChange;
    if (!raw || typeof raw !== 'object') return undefined;
    const before = idList(raw.before);
    const after = idList(raw.after);
    if (!before.length || !after.length) return undefined;
    return { before, after, exits: idList(raw.exits), enters: idList(raw.enters), ...(raw.undone === true ? { undone: true } : {}) };
};

/** 訊息上記的在場的你（名字一起存，卡改名或刪了還標得出來） */
export interface DatePresentStamp { key: string; name: string }
const stamps = (value: unknown): DatePresentStamp[] | undefined => (Array.isArray(value)
    ? value.filter((item: any): item is DatePresentStamp => !!item && typeof item.key === 'string' && typeof item.name === 'string')
    : undefined);

/** 這段在場的你（plans/meeting-merge.md 7.1）；沒記回 undefined＝這場沒設過在場的你（這條線那張卡一位）；[]＝旁觀 */
export const datePresentOf = (message: WithMeta | undefined): DatePresentStamp[] | undefined =>
    isMeetingRow(message) ? stamps(message?.metadata?.datePresent) : undefined;

/** 你寫的這段是誰寫的；沒記回 undefined（「繼續」那輪、模型寫的、或沒設過在場的你）；旁觀是 [] */
export const dateWritersOf = (message: WithMeta | undefined): DatePresentStamp[] | undefined =>
    isMeetingRow(message) ? stamps(message?.metadata?.dateWriters) : undefined;

/** 好幾段裡在場過的你：名字照出現順序、有沒有旁觀的段落 */
export interface MeetingYouAcross { names: string[]; spectate: boolean }

/** 從這幾段記的 datePresent 收在場過的你；一段都沒記（沒設過在場的你）回 undefined */
export function meetingYouAcross(messages: Array<WithMeta | undefined>): MeetingYouAcross | undefined {
    const names: string[] = [];
    let spectate = false;
    let any = false;
    for (const m of messages) {
        const present = datePresentOf(m);
        if (!present) continue;
        any = true;
        if (present.length === 0) spectate = true;
        for (const p of present) if (p.name && !names.includes(p.name)) names.push(p.name);
    }
    return any ? { names, spectate } : undefined;
}

/** 你寫的這段在逐字稿裡標誰：記了執筆者照它（旁觀是「作者」），沒記回空字串 */
export const dateWriterNames = (message: (WithMeta & { role?: string }) | undefined): string => {
    if (message?.role !== 'user') return '';
    const writers = dateWritersOf(message);
    if (!writers) return '';
    return writers.length === 0 ? '作者' : writers.map(w => w.name).join('、');
};

/** 在場的你裡身份卡的鍵（`persona:<鍵>`）；面具、你演的角色不算 */
export const stampPersonaKeys = (list: DatePresentStamp[] | undefined): string[] =>
    (list || []).flatMap(item => (item.key.startsWith('persona:') ? [item.key.slice('persona:'.length)] : []));

/** 這段寫的是誰剛到（加人頁、加入小卡加進來的；重新生成照它再交代一次） */
export const dateArrivalOf = (message: WithMeta | undefined): { ids: string[]; back?: string[]; left?: string[]; how?: string; shown?: boolean; at: number } | undefined => {
    const raw = message?.metadata?.dateArrival;
    if (!raw || typeof raw !== 'object') return undefined;
    const ids = idList(raw.ids);
    const left = idList(raw.left).filter(id => !ids.includes(id));
    if (!ids.length && !left.length) return undefined;
    const how = typeof raw.how === 'string' && raw.how.trim() ? raw.how.trim() : undefined;
    const back = idList(raw.back).filter(id => ids.includes(id));
    return { ids, ...(back.length ? { back } : {}), ...(left.length ? { left } : {}), ...(how ? { how } : {}), ...(raw.shown === true ? { shown: true } : {}), at: typeof raw.at === 'number' ? raw.at : 0 };
};

/**
 * 這一段這個角色看到了沒。只有「多人那場、正本記了在場名單、名單裡沒有他」才是沒看到；
 * 副本只會寫給在場的人，一律算看到。charId 沒給就是這則所在那條線的角色。
 */
export const witnessedBy = (message: WithLine | undefined, charId?: string): boolean => {
    const stage = dateOnStageOf(message);
    if (!stage) return true;
    const who = charId ?? message?.charId;
    return !who || stage.includes(who);
};

/** 正本記的所有副本 id（鍵是線：主線就是 charId，別條線 charId::身份鍵） */
export const dateMirrorIdsOf = (message: WithMeta | undefined): number[] =>
    Object.values((message?.metadata?.dateMirrorIds || {}) as Record<string, unknown>)
        .map(Number)
        .filter(id => Number.isFinite(id) && id > 0);

/** 副本記的正本 id */
export const dateCentralIdOf = (message: WithMeta | undefined): number | undefined => {
    if (!isDateMirror(message)) return undefined;
    const id = Number(message?.metadata?.dateCentralId);
    return Number.isFinite(id) && id > 0 ? id : undefined;
};

/** 記憶宮殿不抽的副本（同一個角色好幾條線都在場時，主看那條以外的） */
export const isSecondaryDateMirror = (message: WithMeta | undefined): boolean =>
    isDateMirror(message) && message?.metadata?.dateMirrorSecondary === true;

/** 「你不在的時候」那種副本（回來的人大概知道，plans/meeting-merge.md 4） */
export const isDateHearsay = (message: WithMeta | undefined): boolean =>
    isDateMirror(message) && message?.metadata?.dateHearsay === true;

/** 寫的時候算好的那一句：同場還有誰、這條線的你在不在、誰執筆；正本副本都可能有 */
export const dateSceneNote = (message: WithMeta | undefined): string => {
    if (!isMeetingRow(message)) return '';
    const note = message?.metadata?.dateSceneNote;
    return typeof note === 'string' ? note : '';
};

/** 你寫的那一段要標成誰寫的（不是這條線的你自己寫的時候才有） */
export const dateWriterLabel = (message: WithMeta | undefined): string => {
    if (!isMeetingRow(message)) return '';
    const label = message?.metadata?.dateWriterLabel;
    return typeof label === 'string' ? label : '';
};

/** 副本記的這場名字 */
export const dateMirrorTitle = (message: WithMeta | undefined): string => {
    if (!isDateMirror(message)) return '';
    const title = message?.metadata?.dateTitle;
    return typeof title === 'string' ? title.trim() : '';
};

/** 這則是好幾個人的見面裡的一段（正本記了名單，或是副本）：記憶、歸檔要照「旁白寫的場景」標 */
export const isMultiMeetingRow = (message: WithMeta | undefined): boolean =>
    isDateMirror(message) || !!dateOnStageOf(message);

/**
 * 好幾個人的見面那幾段由見面那條（utils/meetingPalace.ts）一次替每個在場的人寫記憶，
 * 各自那條線的自動整理、區間總結不再拿它寫一次（plans/meeting-merge.md 第 3 節）。
 * 「你不在的時候」那種副本是聽來的，照舊由那條線自己整理。
 */
export const handledByMeetingPalace = (message: WithMeta | undefined): boolean =>
    isMultiMeetingRow(message) && !isDateHearsay(message);

/**
 * 撤回好感度時照誰的紀錄找（rollbackAffinityForMessages 的第一個參數）：好幾個人的見面那幾段可能被
 * 在場每一位算過（對你、角色之間），給 null＝所有人的紀錄都看；不然只看主角。
 */
export const affinityScopeOf = (charId: string, messages: Array<WithMeta | undefined>): string | null =>
    messages.some(message => isMultiMeetingRow(message)) ? null : charId;

/** 同一個角色好幾條線都收到副本時，同場、它也認識的其他卡（身份鍵）：記憶節點的 withPersonaKeys */
export const dateMirrorWithKeys = (message: WithMeta | undefined): string[] => {
    const keys = isDateMirror(message) ? message?.metadata?.dateWithKeys : undefined;
    return Array.isArray(keys) ? keys.filter((key: unknown): key is string => typeof key === 'string' && !!key) : [];
};

/** dateMirrorIds 的鍵（線）取回是哪個角色 */
export const dateMirrorKeyCharId = (key: string): string => key.split('::')[0];
