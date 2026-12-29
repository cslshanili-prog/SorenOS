/**
 * 好幾個人的見面怎麼寫提示詞（plans/meeting-merge.md 第 4 節）。純邏輯，不碰資料庫。
 *
 * - **一對一不走這裡**：名單只有主角一位時，見面的提示詞照舊由 utils/datePrompts.ts（內建）和
 *   utils/meetingPresetSession.ts（自訂預設）組，一字不差（utils/meetingPromptParity.test.ts 鎖著）。
 * - 多人：一輪只送一次請求，寫所有在場的角色。這裡管「這場有誰、誰錯過什麼、怎麼寫好幾個人、
 *   名單變化的標籤怎麼教怎麼讀、巨集與開場」；讀每位的私聊、召回記憶、組人設在 utils/meetingMultiPayload.ts。
 * - 這場的經過（正本）在主角那條線上：每一段記 `dateOnStage`，沒記＝只有主角（加人之前的那些段落）。
 */

import type { CharacterProfile, DateStory, DateStyleConfig, MeetingArrival, Message } from '../types';
import { charNameLine } from './charIdentity';
import { extractJoinTags, joinProposalPool, resolveJoinProposal, JOIN_NAMES_MAX, type JoinTag } from './companionToStory';
import { dateOnStageOf, type DateCastChange } from './meetingCastMeta';
import { meetingCast, meetingCastAuto, meetingOnStage } from './meetingCast';
import { applyCastTags, extractCastTags, type CastActor } from './storyCast';
import type { AffinityMacroValues } from './affinity/presetMacros';

export type MeetingReturnKnowledge = 'told' | 'gist';

/** 名單上的一位（角色卡 id、名字、別名） */
export type MeetingActorRef = CastActor;

const quote = (names: string[]): string => names.map(name => `「${name}」`).join('');
const namesOf = (ids: string[], names: ReadonlyMap<string, string>): string[] =>
    ids.map(id => names.get(id)).filter((name): name is string => !!name);

/** {{char}}／{{group}} 在多人時的樣子：在場角色的名字用頓號接（照 ST 的 {{group}}） */
export const meetingNamesLabel = (names: string[]): string => names.filter(Boolean).join('、');

/**
 * 這場在場的你（設過「在場的你」才有，plans/meeting-merge.md 7.1）：names 照在場順序，空的是旁觀（用戶只當作者）。
 * 下面幾個寫法函式收這個；沒給＝照舊的一位（跟以前一字不差）。
 */
export interface MeetingYou { names: string[] }

const isSpectate = (you: MeetingYou | undefined): boolean => !!you && you.names.length === 0;
const isManyYou = (you: MeetingYou | undefined): boolean => !!you && you.names.length >= 2;
const youNames = (you: MeetingYou | undefined): string[] => you?.names || [];

// ── 這場的經過：誰在場 ──

/** 這一段在場的角色（正本沒記＝只有主角） */
export const meetingStageOf = (row: Pick<Message, 'metadata'> | undefined, hostId: string): string[] =>
    dateOnStageOf(row) ?? [hostId];

/**
 * 歷史裡名單變了的地方插的那一句：第一段寫當時在場的，之後只在變了的那段寫。
 * 沒變回空字串。「來了」是這一段才出現的，「離開了」是上一段在、這一段不在的。
 */
export function meetingStageMarker(previous: string[] | undefined, current: string[], names: ReadonlyMap<string, string>): string {
    const now = quote(namesOf(current, names)) || '（沒有角色）';
    if (!previous) return `〔這時在場：${now}〕`;
    const arrived = current.filter(id => !previous.includes(id));
    const left = previous.filter(id => !current.includes(id));
    if (arrived.length === 0 && left.length === 0) return '';
    return `〔這一段起在場：${now}${arrived.length ? `；來了：${quote(namesOf(arrived, names))}` : ''}${left.length ? `；離開了：${quote(namesOf(left, names))}` : ''}〕`;
}

/** 這場的經過（照順序）哪幾則前面要插名單那一句：訊息 id → 那一句 */
export function meetingTranscriptMarkers(
    rows: Array<Pick<Message, 'id' | 'metadata'>>,
    hostId: string,
    names: ReadonlyMap<string, string>,
): Map<number, string> {
    const out = new Map<number, string>();
    let previous: string[] | undefined;
    for (const row of rows) {
        const stage = meetingStageOf(row, hostId);
        const marker = meetingStageMarker(previous, stage, names);
        if (marker) out.set(row.id, marker);
        previous = stage;
    }
    return out;
}

/** 某位角色在這場錯過的段落：加進來之前的（before）和中途離開時的（away） */
export interface MeetingMissed<M> { before: M[]; away: M[] }

/** 在場的每位各自錯過了什麼（沒錯過的不列）。只看傳進來的這一窗 */
export function meetingMissed<M extends Pick<Message, 'id' | 'metadata'>>(rows: M[], actorIds: string[], hostId: string): Map<string, MeetingMissed<M>> {
    const out = new Map<string, MeetingMissed<M>>();
    for (const id of actorIds) {
        let seen = false;
        const missed: MeetingMissed<M> = { before: [], away: [] };
        for (const row of rows) {
            if (meetingStageOf(row, hostId).includes(id)) { seen = true; continue; }
            (seen ? missed.away : missed.before).push(row);
        }
        if (missed.before.length || missed.away.length) out.set(id, missed);
    }
    return out;
}

const snippet = (row: Pick<Message, 'content'>): string => {
    const text = String(row.content || '').replace(/<[^>]+>/g, '').replace(/\[\[[^\]]*\]\]/g, '').replace(/\s+/g, ' ').trim();
    return text.length > 18 ? `${text.slice(0, 18)}…` : text;
};

const rangeOf = (rows: Array<Pick<Message, 'content'>>): string => rows.length === 1
    ? `「${snippet(rows[0])}」那一段`
    : `「${snippet(rows[0])}」到「${snippet(rows[rows.length - 1])}」那 ${rows.length} 段`;

// ── 這場見面有誰（每輪都帶） ──

export const MEETING_CAST_TAG_RULE = (castNames: string[]) =>
    `- 有人離開現場（先走、去接電話、被叫走），在那一段的最後單獨一行寫 [[離席|名字]]；不在場的人回來，寫 [[入場|名字]]。名字只能是這場見面的人：${quote(castNames)}，在場的至少留一位。沒有人走或回來就不要寫。這兩個標籤不會顯示。`;

/**
 * 「這場見面有誰」那段：現在在場、不在場、後來才加進來的不知道之前的話、中途離開的錯過了什麼，
 * 以及（AI 能讓人來去時）離席／入場的標籤。多人才用，一定有內容。
 */
export function buildMeetingCastNote(input: {
    /** 這場的名單（主角第一位） */
    cast: MeetingActorRef[];
    onStage: string[];
    hostId: string;
    /** 這場的經過（這一窗） */
    rows: Array<Pick<Message, 'id' | 'metadata' | 'content'>>;
    knowledge: MeetingReturnKnowledge;
    /** AI 能不能自己讓人來去（castAuto） */
    teachTags: boolean;
}): string {
    const names = new Map(input.cast.map(actor => [actor.id, actor.name]));
    const castIds = input.cast.map(actor => actor.id);
    const off = castIds.filter(id => !input.onStage.includes(id));
    const lines: string[] = [`- 現在在場的角色：${quote(namesOf(input.onStage, names))}，都由你來寫。`];
    if (off.length) {
        lines.push(`- 現在不在場：${quote(namesOf(off, names))}。不要寫 TA 們在現場說話、行動或聽到什麼；在場的人可以提到 TA 們、打電話或傳訊息給 TA 們。`);
    }
    for (const [id, missed] of meetingMissed(input.rows, input.onStage, input.hostId)) {
        const name = names.get(id);
        if (!name) continue;
        if (missed.before.length) {
            lines.push(`- 「${name}」是後來才加進來的：在那之前的${rangeOf(missed.before)} TA 不在場，那時說過的話、發生的事 TA 不知道，除非有人告訴 TA、或 TA 自己看得出來。`);
        }
        if (missed.away.length) {
            lines.push(input.knowledge === 'gist'
                ? `- 「${name}」中途離開過，錯過了${rangeOf(missed.away)}：回來後大概知道發生了什麼（被告知或察覺到），但不知道細節和私下說的話。`
                : `- 「${name}」中途離開過，錯過了${rangeOf(missed.away)}：那段發生的事和說過的話 TA 不知道，除非有人告訴 TA、或 TA 自己看得出來。`);
        }
    }
    if (input.teachTags && castIds.length > 1) lines.push(MEETING_CAST_TAG_RULE(namesOf(castIds, names)));
    return ['### 這場見面有誰', ...lines].join('\n');
}

// ── 好幾個人同場的寫法（內建規則） ──

/** apart：各在各的地方、在線上見（utils/meetingPlace.ts）；不給＝面對面，跟以前一字不差 */
export const meetingProseIntro = (names: string[], userName: string, you?: MeetingYou, apart?: boolean): string => {
    const uname = userName || '用戶';
    const kind = apart ? '線上見面' : '面對面見面';
    const how = apart ? '**線上**的見面（大家各在各的地方，隔著螢幕）' : '**面對面**的見面';
    if (!you) {
        return `### [${kind} · 好幾個人同場 · 散文敘事]
這是一場${how}，在場的角色不只一位：${quote(names)}，全部由你來寫；${uname}由用戶自己寫。用小說式的散文寫，旁白、動作和台詞交織。`;
    }
    const actors = names.length > 1 ? `在場的角色不只一位：${quote(names)}，全部由你來寫` : `在場的角色是${quote(names)}，由你來寫`;
    if (isSpectate(you)) {
        return `### [${apart ? '線上見面' : '見面'} · 旁觀 · 散文敘事]
這一場用戶這一方沒有人在場：${actors}${apart ? '（各在各的地方，在線上見）' : ''}，用戶只當作者，給的是旁白與導演指示。用小說式的散文寫，旁白、動作和台詞交織。`;
    }
    const many = isManyYou(you);
    return `### [${kind} · ${many || names.length > 1 ? '好幾個人同場' : '一對一'} · 散文敘事]
這是一場${how}，${actors}；${many ? `用戶這一方在場的有${quote(youNames(you))}（是不同的人），都由用戶自己寫` : `${uname}由用戶自己寫`}。用小說式的散文寫，旁白、動作和台詞交織。`;
};

export const meetingMultiRules = (userName: string, you?: MeetingYou): string => {
    const uname = userName || '對方';
    if (you && (isSpectate(you) || isManyYou(you))) return meetingPresenceRules(you);
    return `### 好幾個人同場的寫法
1. **每個人是自己**：每位角色照自己的檔案說話、做事，有自己的聲音、立場和情緒；不要寫成同一個人換名字，也不要大家一起附和${uname}。
2. **各自只知道自己知道的**：每位角色只知道自己檔案裡的事（自己的記憶、自己跟${uname}的私下往來、自己的關係），和這場見面裡自己在場時聽到、看到的。別人的私事、別人跟${uname}私下說過的話，沒在現場說出來就不知道。
3. **不搶戲**：不用每個人每一輪都開口。照情境讓該說話的人說，其他人可以只有一個反應、一個動作，或這一段沒有戲份。
4. **看得出是誰說的**：每句台詞都要讓人看得出是誰說的：用旁白帶出說話的人（例如上一行寫「阿澈放下杯子。」，下一行接他的台詞），不要在行首寫「名字：」這種劇本前綴。
5. **角色之間也是真的**：角色之間有自己的關係和來往（照各自檔案裡的關係），可以彼此說話、互動，不是只圍著${uname}轉。`;
};

/** 好幾個你或旁觀時的那段寫法（meetingMultiRules 設過在場的你時用） */
function meetingPresenceRules(you: MeetingYou): string {
    const spectate = you.names.length === 0;
    const side = spectate ? '' : `用戶這一方的人（${quote(you.names)}）`;
    const lines = [
        `1. **每個人是自己**：每位角色照自己的檔案說話、做事，有自己的聲音、立場和情緒；不要寫成同一個人換名字，${spectate ? '也不要寫出一個「用戶」或「你」在現場' : `也不要大家一起附和${side}`}。`,
        '2. **各自只知道自己知道的**：每位角色只知道自己檔案裡的事（自己的記憶、自己私下跟誰的往來、自己的關係），和這場見面裡自己在場時聽到、看到的。別人的私事、別人私下說過的話，沒在現場說出來就不知道。',
        '3. **不搶戲**：不用每個人每一輪都開口。照情境讓該說話的人說，其他人可以只有一個反應、一個動作，或這一段沒有戲份。',
        '4. **看得出是誰說的**：每句台詞都要讓人看得出是誰說的：用旁白帶出說話的人（例如上一行寫「阿澈放下杯子。」，下一行接他的台詞），不要在行首寫「名字：」這種劇本前綴。',
        spectate
            ? '5. **角色之間就是這一段的戲**：角色之間有自己的關係和來往（照各自檔案裡的關係），照這些關係彼此說話、互動，過自己的這一段。'
            : `5. **角色之間也是真的**：角色之間有自己的關係和來往（照各自檔案裡的關係），可以彼此說話、互動，不是只圍著${side}轉。`,
    ];
    if (!spectate) {
        lines.push(`6. **用戶這一方是不同的人**：${quote(you.names)}是不同的人。每位角色認識誰、不認識誰照自己的檔案；不要把他們當成同一個人，也不要把某位角色跟其中一位私下的事算到另一位頭上。`);
    }
    return ['### 好幾個人同場的寫法', ...lines].join('\n');
}

/**
 * 每位角色檔案開頭那句：這塊只屬於這一位；presentName 是它認識的、在場的你（不認識就不給）。
 * absent：檔案裡的那位這場見面不在（設過在場的你：在場的都不是 TA，或旁觀）。
 */
export const meetingActorIntro = (name: string, knownName: string, presentName?: string, absent?: boolean): string => presentName
    ? `（以下是「${name}」的檔案：TA 是誰、TA 記得的事、TA 跟「${presentName}」之間的事。寫「${name}」的時候照這一塊，其他人不知道這裡的私事。）`
    : absent
        ? `（以下是「${name}」的檔案：TA 是誰、TA 記得的事。${knownName ? `檔案裡的「${knownName}」` : '檔案裡提到的用戶'}是 TA 私下認識的人，這場見面不在。寫「${name}」的時候照這一塊，其他人不知道這裡的私事。）`
        : `（以下是「${name}」的檔案：TA 是誰、TA 記得的事。${knownName ? `檔案裡的「${knownName}」` : '檔案裡提到的用戶'}是 TA 私下認識的人，不是這場見面在場的那位。寫「${name}」的時候照這一塊，其他人不知道這裡的私事。）`;

/** 設過在場的你時，每位角色檔案後面那段「在場的人你認識誰」（口徑跟劇情 buildStoryActorPresenceNote 同一套） */
export interface MeetingPresenceNoteInput {
    actorName: string;
    /** 它認識、在場、檔案照著寫的那位 */
    focalName?: string;
    /** 用戶這一方在場不只一位 */
    multi: boolean;
    /** 它也認識、也在場的其他卡：名字＋那條線的印象與長期記憶（已縮排，可空） */
    extras: Array<{ name: string; about: string }>;
    /** 在場、它私下不認識的 */
    strangerNames: string[];
    /** 它檔案裡的那位、這場見面不在的（沒有 focalName 時） */
    absentKnownName?: string;
    /** 用戶這一方沒有人在場 */
    spectate: boolean;
    /** 在場的卡之間的連結（照它知道的） */
    linkLines: string[];
}

/** 沒有要說的回空字串 */
export function meetingPresenceNote(input: MeetingPresenceNoteInput): string {
    const lines: string[] = [];
    if (input.focalName && (input.multi || input.extras.length > 0)) {
        lines.push(`- 在場的「${input.focalName}」就是你上面檔案裡的那個人，關係照舊。`);
    }
    if (!input.focalName && input.absentKnownName) {
        lines.push(input.spectate
            ? `- 你私下認識的「${input.absentKnownName}」這場見面不在；不要寫 TA 在現場，也不要把你跟 TA 之間的事當成現場發生的。`
            : `- 你私下認識的「${input.absentKnownName}」這場見面不在；在場的人不是 TA，不要把你跟「${input.absentKnownName}」之間的事算到在場的人頭上。`);
    }
    for (const extra of input.extras) {
        lines.push(`- 你也認識在場的「${extra.name}」（你們私下另有一段關係${extra.about ? '；以下是你跟 TA 之間的' : ''}）。${extra.about ? `\n${extra.about}` : ''}`);
    }
    if (input.strangerNames.length > 0) {
        const names = quote(input.strangerNames);
        lines.push(input.focalName
            ? `- 在場的${names}你私下不認識：當成第一次見面、或只是聽說過的人，從這場見面開始認識；是另一個人，不要把 TA 當成「${input.focalName}」。`
            : `- 在場的${names}你私下不認識：當成第一次見面、或只是聽說過的人，從這場見面開始認識。`);
    }
    for (const link of input.linkLines) lines.push(`- ${link.replace('群裡其他人', '在場其他人')}`);
    if (lines.length === 0) return '';
    return `### 【${input.actorName}】在場的人你認識誰\n${lines.join('\n')}`;
}

/** 這位角色私下不認識在場的你（照它認識的卡看）：當成剛認識的人 */
export function meetingStrangerNote(name: string, presentName: string, knownName: string): string {
    const other = knownName && knownName !== presentName
        ? `TA 私下認識的「${knownName}」是另一個人，不在這場見面；不要把兩個人混在一起。`
        : '';
    return `### 【${name}】跟在場的「${presentName}」\n「${name}」私下不認識「${presentName}」：當成第一次見面、或只是聽說過的人，從這場見面開始認識。${other}`;
}

/** 好幾個人同場時的敘事人稱：角色一律照名字（第三人稱），對方照設定叫名字或「你」；沒設回空字串 */
export function meetingPovBlock(config: DateStyleConfig | undefined, names: string[], userName: string, you?: MeetingYou): string {
    const uname = userName || '對方';
    const who = quote(names);
    if ((isSpectate(you) || isManyYou(you)) && (config?.pov === 'third-name' || config?.pov === 'third-you' || config?.pov === 'first-you')) {
        // 旁觀沒有「你」；好幾個你時「你」分不清是誰：一律照名字
        return isSpectate(you)
            ? `### 敘事人稱（必須嚴格遵守）
敘述行使用**第三人稱**：角色照名字稱呼（${who}）。敘述裡不要出現"我""你"，也不要寫出一個「用戶」。
（台詞引號內不受限，正常說話即可。）
`
            : `### 敘事人稱（必須嚴格遵守）
敘述行使用**第三人稱**：角色照名字稱呼（${who}），用戶這一方的人也照名字稱呼（${quote(youNames(you))}）。敘述裡不要出現"我""你"：在場的「你」不只一位，用"你"會分不清是誰。
（台詞引號內不受限，正常說話即可。）
`;
    }
    switch (config?.pov) {
        case 'third-name':
            return `### 敘事人稱（必須嚴格遵守）
敘述行使用**第三人稱**：角色照名字稱呼（${who}），稱呼對方為「${uname}」。敘述裡不要出現"我""你"。
（台詞引號內不受限，正常說話即可。）
`;
        case 'third-you':
        case 'first-you':
            // 好幾個角色同場時沒有一個「我」：第一人稱的設定也照第三人稱寫角色
            return `### 敘事人稱（必須嚴格遵守）
敘述行中角色照名字稱呼（${who}，第三人稱），稱呼對方為"你"。敘述裡不要用"我"指代任何角色。
（台詞引號內不受限，正常說話即可。）
`;
        default:
            return '';
    }
}

/** 好幾個人同場時的「聽得到什麼、看得到什麼」（對應 dateUserInput.buildDateInputPerceptionRule） */
export function meetingPerceptionRule(userName: string, you?: MeetingYou): string {
    const uname = userName || '對方';
    if (isSpectate(you)) {
        return `### 作者的指示
用戶這一方沒有人在場。用戶寫的是作者的旁白與導演指示（想看到什麼、往哪裡走），不是現場有人說的話或做的事：角色們聽不到、看不到，也不知道有作者。照這個方向讓角色們過自己的這一段；作者沒寫到的，照各自的檔案自然發展。
`;
    }
    if (isManyYou(you)) {
        const side = `用戶這一方的人（${quote(youNames(you))}）`;
        return `### 角色們聽得到什麼、看得到什麼
${side}的話裡，引號裡的是說出口的，在場的角色都聽得到；引號外的是旁白——其中做出來、看得見的動作在場的人看得到，心裡的想法、動機和感受誰都不知道。歷史裡標成【說出口的】【旁白】的也是這個意思。
用戶寫的每一段前面標了這段是誰寫的（〔這段是「某某」寫的〕），照那一位的身份理解；用戶這一段沒寫到的那幾位照樣在場，可以被看見、被搭話。
角色想知道他們在想什麼，就像真人一樣從看得到的表情、舉動和語氣去察覺：可以猜，但猜的要像猜的，每個人猜的也可以不一樣。
${side}的台詞、動作和決定由用戶自己寫。你寫角色們的動作和話，可以邀請、可以留話頭，接下來他們怎麼回應，留給用戶。
`;
    }
    return `### 角色們聽得到什麼、看得到什麼
${uname}的話裡，引號裡的是說出口的，在場的角色都聽得到；引號外的是旁白——其中做出來、看得見的動作在場的人看得到，心裡的想法、動機和感受誰都不知道。歷史裡標成【說出口的】【旁白】的也是這個意思。
角色想知道${uname}在想什麼，就像真人一樣從看得到的表情、舉動和語氣去察覺：可以猜，但猜的要像猜的，每個人猜的也可以不一樣。
${uname}的台詞、動作和決定由${uname}自己寫。你寫角色們的動作和話，可以邀請、可以留話頭，接下來${uname}怎麼回應，留給${uname}。
`;
}

/**
 * 好幾個人同場又開了語音：台詞最前面標說話的人 `[@名字]`，畫面藏掉、照那個人的聲音念（utils/dateVoiceTags.ts 解析）。
 * 接在語氣標籤規則（DATE_VOICE_GUIDE 或用戶自訂的那份）後面，一對一不帶。
 */
export const MEETING_VOICE_SPEAKER_RULE = `   - **好幾個人同場**：每句台詞最前面先標說話的人 \`[@名字]\`（名字照在場名單寫），再接語氣標籤。這個標籤畫面上看不到，只用來挑誰的聲音念，旁白照樣要讓人看得出是誰說的。
   - 例：\`[@阿澈][teasing] 「你再遲到一分鐘，這杯就歸我了。」\``;

/** 好幾個人的見面的語音規則：語氣標籤那份＋說話的人 */
export const meetingVoiceGuide = (guide: string): string => `${guide}\n${MEETING_VOICE_SPEAKER_RULE}`;

/** 每輪貼在用戶這句後面的提醒（多人版，對應 datePrompts.buildDateTurnNote） */
export const buildMeetingTurnNote = (variant: 'send' | 'reroll', voice: boolean, focusHint: string, names: string[], timeLine = '', you?: MeetingYou): string => {
    const focusLine = focusHint ? ` 本輪線索：${focusHint}。` : '';
    const voiceTag = voice ? '、開頭先標說話的人 [@名字] 再帶英文語氣標籤' : '';
    const timePart = timeLine ? ` ${timeLine}` : '';
    const youPart = isSpectate(you)
        ? ' 用戶這一段是作者的方向，不是現場的人說的話。'
        : isManyYou(you) ? ` 用戶這一方在場的有${quote(youNames(you))}，這一段沒寫到的照樣在場，但別替他們說話或做決定。` : '';
    const who = ` 在場的是${quote(names)}，台詞要看得出是誰說的；不用每個人都開口。${youPart}`;
    return variant === 'send'
        ? `(System Note: 台詞單獨成行、用引號包起來${voiceTag}。敘述行寫具體的感官細節和停頓，不要羅列動作。${who}${focusLine}${timePart})`
        : `(System Note: Reroll. 換一個切入角度重寫，不要複用上一版的展開思路。台詞依然單獨成行、用引號包起來${voiceTag}；敘述行寫具體的感官細節和停頓，不要羅列動作。${who}${focusLine}${timePart})`;
};

/** 剛加進來的人給提示詞看的樣子：第一次來的、先離開又回來的分開說 */
export interface MeetingArrivalView {
    newcomers: string[];
    returners: string[];
    /** 你請走的 */
    leavers?: string[];
    how?: string;
    /** 上一段已經寫到 TA 出現了（加入小卡） */
    shown?: boolean;
}

/**
 * 剛加進來、還沒寫到場的人（DateStory.arrival，你從加人頁、點頭像請回來、或加入小卡找來的）：貼在這一輪的提醒後面。
 * 一個名字都沒有回空字串。
 */
export function meetingArrivalNote(view: MeetingArrivalView): string {
    const why = view.how?.trim() ? `（${view.how.trim()}）` : '';
    const parts: string[] = [];
    if (view.newcomers.length > 0) {
        const who = quote(view.newcomers);
        parts.push(view.shown
            ? `${who}剛加進來${why}，上一段已經寫到 TA 出現，從這一段起在場、可以說話和行動了，不用再交代怎麼來的；TA 不知道到之前這裡說過的話、發生的事，除非有人告訴 TA 或 TA 自己看得出來`
            : `${who}剛到${why}，從這一段起在場。這一段先自然交代 TA 怎麼出現在這裡、看到了什麼，再照常寫；TA 不知道到之前這裡說過的話、發生的事，除非有人告訴 TA 或 TA 自己看得出來`);
    }
    if (view.returners.length > 0) {
        const who = quote(view.returners);
        parts.push(`${who}回來了${view.newcomers.length ? '' : why}，從這一段起在場。這一段自然交代 TA 回到這裡；TA 不在的時候發生的事，照前面標的知道多少`);
    }
    if (view.leavers?.length) {
        const who = quote(view.leavers);
        parts.push(`${who}先離開了，從這一段起不在場。這一段開頭自然帶過 TA 離開（一兩句就好，不用寫成大事），之後不要再寫 TA 的台詞和動作`);
    }
    return parts.length ? `(System Note: ${parts.join('。')}。)` : '';
}

/** 故事上記的（DateStory.arrival 或那則回覆的 dateArrival）換成那句提醒；沒有回空字串 */
export function meetingArrivalNoteFor(
    arrival: Pick<MeetingArrival, 'ids' | 'back' | 'left' | 'how' | 'shown'> | null | undefined,
    nameOf: (id: string) => string | undefined,
): string {
    if (!arrival) return '';
    const names = (ids: string[] | undefined) => (ids || []).map(id => nameOf(id)?.trim()).filter((name): name is string => !!name);
    const back = new Set(arrival.back || []);
    return meetingArrivalNote({
        newcomers: names((arrival.ids || []).filter(id => !back.has(id))),
        returners: names((arrival.ids || []).filter(id => back.has(id))),
        leavers: names(arrival.left),
        ...(arrival.how ? { how: arrival.how } : {}),
        ...(arrival.shown ? { shown: true } : {}),
    });
}

// ── 有人加進來（[[加入|名字|怎麼來的]]） ──

/**
 * AI 提議時給它看的名單：在場每一位的朋友和同世界的人（照 joinProposalPool），去掉已經在名單上的、去重，最多十來位。
 * 角色檔案要完整的（characters 是全部角色）。
 */
export function meetingJoinPool(onStage: CharacterProfile[], characters: CharacterProfile[], castIds: string[], max = JOIN_NAMES_MAX): CharacterProfile[] {
    const out: CharacterProfile[] = [];
    for (const actor of onStage) {
        for (const candidate of joinProposalPool(actor, characters, max)) {
            if (castIds.includes(candidate.id) || out.some(c => c.id === candidate.id)) continue;
            out.push(candidate);
        }
    }
    return out.slice(0, max);
}

/** 多人版的加人教法：名單空的回空字串 */
export function buildMeetingJoinRule(pool: Array<Pick<CharacterProfile, 'name' | 'aliases'>>): string {
    if (pool.length === 0) return '';
    return [
        '有人加進來：只有故事裡真的有人來到現場、要一起待下去時（剛好路過停下來、有人打電話叫來的、約好的朋友到了），才在這段最後單獨一行寫 [[加入|名字]]，想交代怎麼來的就寫 [[加入|名字|怎麼來的]]，例如 [[加入|小林|剛好下班路過]]。',
        `名字只能從這些人裡挑：${pool.map(c => charNameLine(c as CharacterProfile)).join('、')}。`,
        '只是提到、打電話、傳訊息、擦身而過都不算；不要為了熱鬧硬找人來，大部分時候就是現在這些人。寫了標籤之後先別替那個人說話、行動，對方決定要不要讓 TA 加進來。',
    ].join('\n');
}

// ── 回覆裡的名單標籤 ──

export interface MeetingCastPlan {
    /** 剝掉離席／入場／加入之後的正文 */
    cleaned: string;
    /** AI 讓人離開／回來（castAuto 關著時是 null；沒有人真的動也是 null） */
    change: { before: string[]; after: string[]; exits: string[]; enters: string[] } | null;
    /** AI 提議有人加進來（認得出的才算） */
    join: { ids: string[]; names: string[]; how?: string } | null;
    /** 原始的加入標籤 */
    joinTags: JoinTag[];
}

/**
 * 讀回覆裡的 [[離席|…]]／[[入場|…]]／[[加入|…]]：一律剝掉；離席入場照這場的名單套（castAuto 關著就只剝不套），
 * 加入照提議名單認人。先剝加入：離席入場的正則也認得「加入」。
 */
export function planMeetingCastTags(input: {
    text: string;
    cast: MeetingActorRef[];
    onStage: string[];
    castAuto: boolean;
    joinPool: CharacterProfile[];
}): MeetingCastPlan {
    const joined = extractJoinTags(input.text);
    const tags = extractCastTags(joined.cleaned);
    const join = joined.tags.length && input.joinPool.length ? resolveJoinProposal(joined.tags, input.joinPool) : null;
    let change: MeetingCastPlan['change'] = null;
    if (input.castAuto && (tags.exits.length || tags.enters.length)) {
        const applied = applyCastTags(input.cast, input.onStage, tags);
        if (applied.exits.length || applied.enters.length) {
            change = { before: [...input.onStage], after: applied.onStage, exits: applied.exits, enters: applied.enters };
        }
    }
    return { cleaned: tags.cleanedText, change, join, joinTags: joined.tags };
}

/**
 * 這場照某個名單看的樣子（不在 onStage 裡的都當不在場）：重擲照那段開始時的名單組提示詞用。
 * onStage 裡沒有名單上的人就照原樣。
 */
export function meetingAtStage<S extends Pick<DateStory, 'charId'> & Partial<Pick<DateStory, 'cast' | 'offstageIds'>>>(story: S, onStage: string[]): S {
    const cast = meetingCast(story);
    const keep = onStage.filter(id => cast.includes(id));
    if (keep.length === 0) return story;
    const off = cast.filter(id => !keep.includes(id));
    return { ...story, offstageIds: off.length ? off : undefined };
}

export interface MeetingReplyLanding {
    /** 剝掉標籤的正文 */
    cleaned: string;
    /** 寫在這則回覆上的：名單變化（撤回照它）、有人加進來的提議（加入小卡） */
    meta: { dateCastChange?: DateCastChange; dateJoinProposal?: NonNullable<MeetingCastPlan['join']> };
    /** 這一段的在場：開始時在場的＋這段裡回來的（離開的人也看到了離開前那段） */
    stage: string[];
    /** 這段之後的不在場名單（寫回這場）；名單沒變回 null */
    offstage: { offstageIds: string[] | undefined } | null;
}

/**
 * 多人的回覆落地前：讀名單標籤（planMeetingCastTags），算這段的在場、這段之後誰不在、要記在回覆上的東西。
 * onStage 是這段開始時的名單（沒給照這場現在的）。
 */
export function planMeetingReply(input: {
    story: Pick<DateStory, 'charId'> & Partial<Pick<DateStory, 'cast' | 'offstageIds' | 'castAuto'>>;
    cast: MeetingActorRef[];
    joinPool: CharacterProfile[];
    text: string;
    onStage?: string[];
}): MeetingReplyLanding {
    const onStage = input.onStage ?? meetingOnStage(input.story);
    const plan = planMeetingCastTags({ text: input.text, cast: input.cast, onStage, castAuto: meetingCastAuto(input.story), joinPool: input.joinPool });
    const meta: MeetingReplyLanding['meta'] = {
        ...(plan.change ? { dateCastChange: plan.change } : {}),
        ...(plan.join ? { dateJoinProposal: plan.join } : {}),
    };
    if (!plan.change) return { cleaned: plan.cleaned, meta, stage: onStage, offstage: null };
    const castIds = meetingCast(input.story);
    const stage = castIds.filter(id => onStage.includes(id) || plan.change!.enters.includes(id));
    const off = castIds.filter(id => !plan.change!.after.includes(id));
    return { cleaned: plan.cleaned, meta, stage, offstage: { offstageIds: off.length ? off : undefined } };
}

// ── 巨集與好感狀態欄 ──

export interface MeetingAffinityEntry { name: string; values: AffinityMacroValues | undefined }

/**
 * 多人時 {{affinity}}／{{affinity_stage}}／{{affinity_change}}：每位建了檔的列一個（「阿澈 62.0、小雨 40.5」）。
 * 一位都沒建檔回 undefined（巨集吐空字串）。
 */
export function meetingAffinityMacroValues(entries: MeetingAffinityEntry[]): AffinityMacroValues | undefined {
    const built = entries.filter((entry): entry is { name: string; values: AffinityMacroValues } => !!entry.values);
    if (built.length === 0) return undefined;
    return {
        actual: built.map(e => `${e.name} ${e.values.actual}`).join('、'),
        stage: built.map(e => `${e.name} ${e.values.stage}`).join('、'),
        change: built.map(e => `${e.name} ${e.values.change}`).join('、'),
    };
}

/** 預設寫了好感狀態欄時最後補的那句（多人版）；預設沒寫好感、或一位都沒建檔回空字串 */
export function meetingAffinityStatusLine(mentionsAffinity: boolean, entries: MeetingAffinityEntry[]): string {
    const built = entries.filter((entry): entry is { name: string; values: AffinityMacroValues } => !!entry.values);
    if (!mentionsAffinity || built.length === 0) return '';
    const list = built.map(e => `${e.name}：好感 ${e.values.actual}，階段 ${e.values.stage}，最近一件事 ${e.values.change}`).join('；');
    return `【好感狀態欄】要顯示好感的話，照系統給的數字寫（每位角色各自對對方的）：${list}。不要自己加減，也不要沿用上一則狀態欄裡的數字。`;
}

// ── 開場 ──

export type MeetingOpeningMode = 'approach' | 'invite';

/** 多人的開場任務（感知頁、自訂預設的開場都用）：你走近他們／他們一起來找你 */
export function meetingOpeningTask(mode: MeetingOpeningMode | undefined, names: string[], userName: string, you?: MeetingYou, apart?: boolean): string {
    const uname = userName || '對方';
    const who = quote(names);
    if (apart) {
        // 各在各的地方（utils/meetingPlace.ts）：不是走過去、來到面前，是連上線
        if (isSpectate(you)) return `寫${who}此刻各自在哪、在做什麼、怎麼連上線、彼此之間的樣子：大家各在各的地方，在線上見（視訊、通話、線上會議）；用戶這一方沒有人在場，不要寫出一個「你」或「用戶」來。停在一個可以往下發展的地方。`;
        return mode === 'invite'
            ? `由${who}找上${uname}，在線上見（視訊、通話、線上會議）：寫 TA 們各自在哪、怎麼連上線、彼此之間的樣子、誰先開口說什麼，停在留給${uname}回應的地方。${uname}怎麼反應、說什麼，都不要替${uname}寫。`
            : `${uname}正要連上線，跟各在各地的${who}在線上見：寫 TA 們此刻各自在哪、在做什麼、彼此之間的狀態和身邊的環境，停在${uname}連上線之前或剛連上的時候，不要替${uname}說話或做決定。`;
    }
    if (isSpectate(you)) {
        return `寫${who}此刻在做什麼、彼此之間的樣子和周圍的環境：用戶這一方沒有人在場，不要寫出一個「你」或「用戶」來。停在一個可以往下發展的地方。`;
    }
    return mode === 'invite'
        ? `由${who}一起以合理的方式去見${uname}：寫 TA 們怎麼來到${uname}面前、彼此之間的樣子、誰先開口說什麼，停在留給${uname}回應的地方。${uname}怎麼反應、答不答應、說什麼，都不要替${uname}寫。`
        : `${uname}正要走近${who}所在的地方：寫 TA 們此刻在做什麼、彼此之間的狀態和周圍的環境，停在${uname}出現之前或剛出現的時候，不要替${uname}說話或做決定。`;
}

/** 赴約那一句（多人）：約是主角發的，其他人一起來 */
export function meetingMeetupLine(meetup: { place?: string; plan?: string } | undefined, hostName: string, names: string[], userName: string, invite: boolean): string {
    const place = meetup?.place?.trim();
    const plan = meetup?.plan?.trim();
    if (!place && !plan) return '';
    const uname = userName || '對方';
    const others = names.filter(name => name !== hostName);
    const what = [place ? `地點是「${place}」` : '', plan ? `打算「${plan}」` : ''].filter(Boolean).join('，');
    const withOthers = others.length ? `，這次${quote(others)}也一起` : '';
    return invite
        ? `這次見面是赴${hostName}自己發出的邀約：${what}${withOthers}。${uname}已經答應了；寫 TA 們怎麼來接${uname}、或怎麼一起往那裡去。`
        : `這次見面是赴${hostName}自己發出的邀約：${what}${withOthers}。${uname}已經答應、正往那裡去；寫 TA 們此刻在約好的地方（或正在趕過去）的樣子。`;
}

/** 自訂預設時的開場指示（多人版，對應 datePrompts.buildDateOpeningInstruction） */
export function buildMeetingOpeningInstruction(input: {
    names: string[];
    hostName: string;
    userName: string;
    openingMode?: MeetingOpeningMode;
    meetup?: { place?: string; plan?: string };
    you?: MeetingYou;
    /** 各在各的地方、在線上見（utils/meetingPlace.ts） */
    apart?: boolean;
}): string {
    const invite = input.openingMode === 'invite';
    return [
        '（這一則是這場見面的開場，不是回覆。）',
        meetingOpeningTask(input.openingMode, input.names, input.userName, input.you, input.apart),
        isSpectate(input.you) ? '' : meetingMeetupLine(input.meetup, input.hostName, input.names, input.userName, invite),
        '在場的每位角色都由你來寫，台詞要看得出是誰說的。照預設要求的格式和結構輸出。',
    ].filter(Boolean).join('\n');
}
