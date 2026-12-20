/**
 * 見面「拍下這一刻」（plans/offline-date-redesign.md 第 4 項）。
 *
 * 1. 對話模型讀最近幾輪劇情，寫一段「此刻這一幕」的畫面描述（人物一＝角色、人物二＝你，不寫名字：生圖模型看不懂名字）
 * 2. 拼上角色的人物特徵（imageGenCharConfig）和你這張身份卡的外觀（UserProfile.imageGenConfig）
 * 3. 兩張參考圖一起送（第一張角色、第二張你）；這家不收多張就只鎖角色，再不行純文字（utils/imageGeneration.ts）
 * 結果存進見面記錄（插在這一輪後面）和相簿（origin: 'date_moment'）。只有用戶自己按，角色不會主動拍。
 *
 * 點照片開全螢幕的照片頁（components/date/DateMomentPage.tsx，2026-12-06）：保存、照同一段描述重洗、
 * 改畫面描述（自己改，或說一句想怎麼改讓 AI 改寫描述）、這次換畫風／API、刪掉；重洗的圖蓋掉見面記錄和資料庫那張，
 * 沒離開照片頁前能換回上一張。
 *
 * 好幾個人的見面（plans/meeting-merge.md 第 5 節）是合照：拍的那一刻在場的角色（`people`，照名單順序）＋你一起入鏡，
 * 人物一～人物 N 是角色、最後一位是你；參考圖照這個順序送、鎖臉取最強那張（faceLock 合照規則）。
 * 誰在照片裡記在那則的 `metadata.momentCast`，重洗、改描述照它。只有一位角色時跟一對一一字不差。
 */

import { faceLockOf, strongestFaceLock } from './faceLock';
import type { CharacterProfile, DateStory, ImageGenApiConfig, Message, UserProfile } from '../types';
import { canGenerateFor } from './imageStyle';
import type { ApiMessage } from './datePrompts';
import { formatDateTranscript, formatMeetingTranscript, storyMessages, callDateSummaryLLM, dateSummaryMeta, type DateSummaryApi } from './dateSummary';
import { generateImage, resolveCharacterReferenceImage, type GenerateImageOptions } from './imageGeneration';

/** 生圖總開關開著、API 填好了才能拍 */
export const canCaptureDateMoment = (config: ImageGenApiConfig | undefined): config is ImageGenApiConfig =>
    canGenerateFor(config, 'dateMoment');

/** 讀最近幾則就夠（畫的是「此刻」） */
export const MOMENT_CONTEXT_MESSAGES = 8;

export const buildMomentSceneMessages = (input: {
    charName: string;
    userName: string;
    scenario?: string;
    /** 故事裡此刻的時間（有設時間模式才給），讓光線對得上 */
    timeText?: string;
    messages: Message[];
}): ApiMessage[] => [
    {
        role: 'system',
        content: [
            `你是一位攝影師，替一場線下故事拍下「此刻」這一幕。畫面裡有兩個人：人物一是${input.charName}，人物二是${input.userName || '對方'}。`,
            input.scenario?.trim() ? `故事大綱：${input.scenario.trim()}` : '',
            input.timeText ? `故事裡現在是：${input.timeText}` : '',
            '根據最近的劇情，用一段話（80–200 字）寫出這張照片的畫面，給生圖模型看：地點、光線和天氣、兩人的位置、姿勢、動作和表情、劇情裡提到的穿著、鏡頭的距離和角度。',
            '兩個人都要在畫面裡。用「人物一」「人物二」稱呼，不要寫名字；不要寫長相細節（另外會給）；畫面裡不要出現文字或對話框。只輸出畫面描述本身。',
        ].filter(Boolean).join('\n'),
    },
    { role: 'user', content: `最近的劇情：\n\n${formatDateTranscript(input.messages, input.charName, input.userName)}` },
];

const NUMERALS = ['一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
/** 人物一、人物二…（超過十位照數字寫） */
export const personLabel = (index: number): string => `人物${NUMERALS[index] ?? String(index + 1)}`;

/** 合照：畫面裡誰是人物幾（角色照順序，最後是你；好幾個你照順序排在後面，旁觀時沒有你） */
const castLine = (names: string[], userName: string, yous?: string[]): string =>
    [...names, ...(yous ?? [userName || '對方'])].map((name, i) => `${personLabel(i)}是${name}`).join('，');

/** 好幾個人的見面的合照畫面描述 */
export const buildMeetingMomentSceneMessages = (input: {
    /** 照片裡的角色（照名單順序） */
    names: string[];
    userName: string;
    scenario?: string;
    timeText?: string;
    /** 這場見面的經過（formatMeetingTranscript） */
    transcript: string;
    /** 設過在場的你（plans/meeting-merge.md 7.2）：入鏡的你的名字（[]＝旁觀，只拍角色）；沒給＝你一位 */
    yous?: string[];
}): ApiMessage[] => {
    const total = input.names.length + (input.yous ? input.yous.length : 1);
    const userLabel = personLabel(total - 1);
    return [
        {
            role: 'system',
            content: [
                `你是一位攝影師，替一場線下故事拍下「此刻」這一幕。這是一張 ${total} 個人的${total > 1 ? '合照' : '照片'}：${castLine(input.names, input.userName, input.yous)}。`,
                input.scenario?.trim() ? `故事大綱：${input.scenario.trim()}` : '',
                input.timeText ? `故事裡現在是：${input.timeText}` : '',
                `根據最近的劇情，用一段話（100–260 字）寫出這張照片的畫面，給生圖模型看：地點、光線和天氣、每個人的位置、姿勢、動作和表情、劇情裡提到的穿著、鏡頭的距離和角度。`,
                `${total} 個人都要在畫面裡，不要漏掉誰、也不要多出別人。用「人物一」…「${userLabel}」稱呼，不要寫名字；不要寫長相細節（另外會給）；畫面裡不要出現文字或對話框。只輸出畫面描述本身。`,
            ].filter(Boolean).join('\n'),
        },
        { role: 'user', content: `最近的劇情：\n\n${input.transcript}` },
    ];
};

const genderWord = (gender?: string) => (gender === '男' ? '男性' : gender === '女' ? '女性' : '');

/** 畫面描述＋兩個人的長相 → 生圖提示詞 */
export const buildMomentImagePrompt = (input: {
    scene: string;
    charAppearance?: string;
    userAppearance?: string;
    userGender?: string;
    /** 哪幾個人有參考圖（照角色、你的順序送）：寫清楚誰對哪一張，免得只有一張時被套到兩個人臉上 */
    refs?: { char: boolean; user: boolean };
}): string => {
    const refs = input.refs ?? { char: false, user: false };
    const charRefNo = refs.char ? 1 : 0;
    const userRefNo = refs.user ? (refs.char ? 2 : 1) : 0;
    const refNote = (no: number) => (no ? `長相照第 ${no} 張參考圖` : '');
    const lines = [
        input.scene.trim(),
        `人物一：${[input.charAppearance?.trim(), refNote(charRefNo)].filter(Boolean).join('；') || '照劇情自然發揮'}`,
        `人物二：${[genderWord(input.userGender), input.userAppearance?.trim(), refNote(userRefNo)].filter(Boolean).join('；') || '照劇情自然發揮'}`,
        refs.char !== refs.user ? `只有${refs.char ? '人物一' : '人物二'}有參考圖，另一個人別套用它的長相。` : '',
        '風格：像當下隨手拍下的一張照片，構圖自然，畫面裡沒有文字。',
    ];
    return lines.filter(Boolean).join('\n');
};

type MomentYouLook = { appearance?: string; gender?: string; ref: boolean };

/** 合照的生圖提示詞：人物一～人物 N 是角色、後面是你（好幾個你照順序；users 是空的＝旁觀）；參考圖照有圖的人的順序編號 */
export const buildMeetingMomentImagePrompt = (input: {
    scene: string;
    people: Array<{ appearance?: string; ref: boolean }>;
    user?: MomentYouLook;
    /** 設過在場的你：每位入鏡的你（照順序）；給了就不看 user */
    users?: MomentYouLook[];
}): string => {
    let refNo = 0;
    const refNote = (has: boolean) => (has ? `長相照第 ${++refNo} 張參考圖` : '');
    const yous = input.users ?? (input.user ? [input.user] : []);
    const lines = [
        input.scene.trim(),
        ...input.people.map((p, i) => `${personLabel(i)}：${[p.appearance?.trim(), refNote(p.ref)].filter(Boolean).join('；') || '照劇情自然發揮'}`),
        ...yous.map((u, i) => `${personLabel(input.people.length + i)}：${[genderWord(u.gender), u.appearance?.trim(), refNote(u.ref)].filter(Boolean).join('；') || '照劇情自然發揮'}`),
    ];
    const total = input.people.length + yous.length;
    const withRef = input.people.filter(p => p.ref).length + yous.filter(u => u.ref).length;
    if (withRef > 0 && withRef < total) lines.push('沒有參考圖的人別套用別人的長相，每個人長得都不一樣。');
    lines.push(`畫面裡剛好 ${total} 個人。`);
    lines.push('風格：像當下隨手拍下的一張照片，構圖自然，畫面裡沒有文字。');
    return lines.filter(Boolean).join('\n');
};

/** 鎖了幾張臉：一對一是 both／char／user／none；合照是 all（每個人）／some（只鎖到部分）／none */
export type MomentLock = 'both' | 'char' | 'user' | 'none' | 'all' | 'some';

export const describeMomentLock = (lock: MomentLock | undefined, error?: string): string => {
    switch (lock) {
        case 'all': return '每個人的臉都鎖了';
        case 'some': return error ? '只鎖了部分人的臉（生圖服務收的參考圖張數有限）' : '只鎖了有參考圖的人的臉';
        case 'both': return '兩張臉都鎖了';
        case 'char': return error ? '只鎖了角色的臉（生圖服務不收兩張參考圖）' : '只鎖了角色的臉';
        case 'user': return '只鎖了你的臉';
        case 'none': return error ? '沒鎖臉（參考圖沒送成）' : '沒鎖臉（沒設參考圖）';
        default: return '';
    }
};

export interface DateMomentResult {
    dataUrl: string;
    scene: string;
    prompt: string;
    lock: MomentLock;
    lockError?: string;
}

/** 拍一張。回傳圖和要記下來的東西；存不存由呼叫的人決定 */
export const captureDateMoment = async (input: {
    char: CharacterProfile;
    /** 這個角色眼中的你（resolveUserProfileForChar） */
    user: UserProfile;
    story: DateStory | null;
    /** 角色的見面訊息 */
    messages: Message[];
    chatApi: DateSummaryApi;
    imageConfig: ImageGenApiConfig;
    timeText?: string;
    /** 好幾個人的見面：拍的那一刻在場的角色（照名單順序）；一位或沒給＝一對一 */
    people?: CharacterProfile[];
    /** 好幾個人的見面：名單 id → 名字（經過裡標在場的人用） */
    castNames?: Record<string, string>;
    /** 設過在場的你：入鏡的你（每張卡照它自己的長相；[]＝旁觀，只拍角色）；沒給＝user 一位 */
    yous?: UserProfile[];
    fetchImpl?: typeof fetch;
}): Promise<DateMomentResult> => {
    const recent = (input.story ? storyMessages(input.messages, input.story) : input.messages.filter(m => m.metadata?.source === 'date' && (m.type || 'text') === 'text'))
        .slice(-MOMENT_CONTEXT_MESSAGES);
    if (!recent.length) throw new Error('還沒有劇情可以拍');
    const group = isGroupShot(input.char, input.people, input.yous);
    const scene = await callDateSummaryLLM(input.chatApi, group
        ? buildMeetingMomentSceneMessages({
            names: group.map(c => c.name),
            userName: input.user.name,
            scenario: input.story?.scenario,
            timeText: input.timeText,
            transcript: formatMeetingTranscript(recent, input.castNames || Object.fromEntries(group.map(c => [c.id, c.name])), input.char.id, input.user.name),
            ...(input.yous ? { yous: input.yous.map(u => u.name || '對方') } : {}),
        })
        : buildMomentSceneMessages({
            charName: input.char.name,
            userName: input.user.name,
            scenario: input.story?.scenario,
            timeText: input.timeText,
            messages: recent,
        }), input.fetchImpl, dateSummaryMeta(input.char, '見面拍照（寫畫面）'));
    return paintDateMoment({ char: input.char, user: input.user, scene, imageConfig: input.imageConfig, people: group || undefined, ...(input.yous ? { yous: input.yous } : {}) });
};

/** 是不是合照：照片裡有兩位以上的角色，或那一位不是主角，或設過在場的你（yous 給了） */
const isGroupShot = (host: CharacterProfile, people?: CharacterProfile[], yous?: UserProfile[]): CharacterProfile[] | null => {
    if (people && people.length && (people.length > 1 || people[0].id !== host.id)) return people;
    return yous ? (people && people.length ? people : [host]) : null;
};

/** 這一次換哪套畫風、哪組 API（照片頁的下拉；沒給照設定） */
export type MomentStyleOptions = Pick<GenerateImageOptions, 'styleId' | 'apiId'>;

/**
 * 照一段畫面描述洗一張：拼上兩個人的長相、兩張參考圖一起送。拍下這一刻和照片頁的重洗共用這一份。
 */
export const paintDateMoment = async (input: {
    char: CharacterProfile;
    user: UserProfile;
    scene: string;
    imageConfig: ImageGenApiConfig;
    style?: MomentStyleOptions;
    /** 合照：照片裡的角色（照名單順序）；一位主角或沒給＝一對一 */
    people?: CharacterProfile[];
    /** 設過在場的你：入鏡的你（[]＝旁觀）；沒給＝user 一位 */
    yous?: UserProfile[];
}): Promise<DateMomentResult & { apiFallbackFrom?: string }> => {
    const scene = input.scene.trim();
    if (!scene) throw new Error('畫面描述是空的');
    const group = isGroupShot(input.char, input.people, input.yous);
    if (group) return paintGroupMoment({ ...input, scene, people: group, users: input.yous ?? [input.user] });
    // 合照一定有人，參考圖照送（不看「非自拍不帶參考圖」那個開關）
    const charRef = await resolveCharacterReferenceImage(input.char, { forceReference: true });
    const userRef = await resolveCharacterReferenceImage({ imageGenCharConfig: input.user.imageGenConfig }, { forceReference: true });
    const prompt = buildMomentImagePrompt({
        scene,
        charAppearance: input.char.imageGenCharConfig?.characterPrompt,
        userAppearance: input.user.imageGenConfig?.characterPrompt,
        userGender: input.user.gender,
        refs: { char: !!charRef, user: !!userRef },
    });
    const refs = [charRef, userRef].filter((blob): blob is Blob => !!blob);
    const result = await generateImage(input.imageConfig, prompt, refs.length ? refs : undefined, {
        feature: 'dateMoment', char: input.char, hasPerson: true,
        faceLock: strongestFaceLock([faceLockOf(input.char.imageGenCharConfig), faceLockOf(input.user.imageGenConfig)]),
        ...(input.style?.styleId ? { styleId: input.style.styleId } : {}),
        ...(input.style?.apiId ? { apiId: input.style.apiId } : {}),
    });
    let lock: MomentLock = 'none';
    if (result.referenceUsed) {
        if (charRef && userRef) lock = (result.referenceCount ?? 1) >= 2 ? 'both' : 'char';
        else lock = charRef ? 'char' : 'user';
    }
    return {
        dataUrl: result.dataUrl, scene, prompt, lock,
        ...(result.referenceError ? { lockError: result.referenceError } : {}),
        ...(result.apiFallbackFrom ? { apiFallbackFrom: result.apiFallbackFrom } : {}),
    };
};

/** 合照：每個角色＋每位入鏡的你的參考圖照順序送，鎖臉取最強那張 */
const paintGroupMoment = async (input: {
    char: CharacterProfile;
    scene: string;
    imageConfig: ImageGenApiConfig;
    style?: MomentStyleOptions;
    people: CharacterProfile[];
    /** 入鏡的你（照順序；旁觀是空的） */
    users: UserProfile[];
}): Promise<DateMomentResult & { apiFallbackFrom?: string }> => {
    const charRefs = await Promise.all(input.people.map(c => resolveCharacterReferenceImage(c, { forceReference: true })));
    const userRefs = await Promise.all(input.users.map(u => resolveCharacterReferenceImage({ imageGenCharConfig: u.imageGenConfig }, { forceReference: true })));
    const prompt = buildMeetingMomentImagePrompt({
        scene: input.scene,
        people: input.people.map((c, i) => ({ appearance: c.imageGenCharConfig?.characterPrompt, ref: !!charRefs[i] })),
        users: input.users.map((u, i) => ({ appearance: u.imageGenConfig?.characterPrompt, gender: u.gender, ref: !!userRefs[i] })),
    });
    const refs = [...charRefs, ...userRefs].filter((blob): blob is Blob => !!blob);
    const result = await generateImage(input.imageConfig, prompt, refs.length ? refs : undefined, {
        feature: 'dateMoment', char: input.char, hasPerson: true,
        faceLock: strongestFaceLock([...input.people.map(c => faceLockOf(c.imageGenCharConfig)), ...input.users.map(u => faceLockOf(u.imageGenConfig))]),
        ...(input.style?.styleId ? { styleId: input.style.styleId } : {}),
        ...(input.style?.apiId ? { apiId: input.style.apiId } : {}),
    });
    const total = input.people.length + input.users.length;
    const used = result.referenceUsed ? (result.referenceCount ?? 1) : 0;
    const lock: MomentLock = used === 0 ? 'none' : used >= total ? 'all' : 'some';
    return {
        dataUrl: result.dataUrl, scene: input.scene, prompt, lock,
        ...(result.referenceError ? { lockError: result.referenceError } : {}),
        ...(result.apiFallbackFrom ? { apiFallbackFrom: result.apiFallbackFrom } : {}),
    };
};

/** 照片頁「說一句想怎麼改」：讓對話模型照這句改寫畫面描述，其他照舊 */
export const buildMomentReviseMessages = (input: { scene: string; instruction: string; charName: string; userName: string; names?: string[]; yous?: string[] }): ApiMessage[] => [
    {
        role: 'system',
        content: [
            input.names && (input.names.length > 1 || input.yous)
                ? `你在修改一張合照的畫面描述，這段描述是給生圖模型看的。畫面裡有 ${input.names.length + (input.yous ? input.yous.length : 1)} 個人：${castLine(input.names, input.userName, input.yous)}。`
                : `你在修改一張照片的畫面描述，這段描述是給生圖模型看的。畫面裡有兩個人：人物一是${input.charName}，人物二是${input.userName || '對方'}。`,
            '照用戶說的改，沒提到的地方（地點、光線、姿勢、穿著、鏡頭）盡量保留原樣。',
            input.names && (input.names.length > 1 || input.yous)
                ? `照舊用「人物一」…「${personLabel(input.names.length + (input.yous ? input.yous.length : 1) - 1)}」稱呼，不要寫名字；每個人都要留在畫面裡；不要寫長相細節（另外會給）；畫面裡不要出現文字或對話框。長度 100–260 字。只輸出改好的畫面描述本身。`
                : '照舊用「人物一」「人物二」稱呼，不要寫名字；不要寫長相細節（另外會給）；畫面裡不要出現文字或對話框。長度 80–200 字。只輸出改好的畫面描述本身。',
        ].join('\n'),
    },
    { role: 'user', content: `原本的畫面描述：\n${input.scene.trim()}\n\n想怎麼改：${input.instruction.trim()}` },
];

/** 模型回的描述去掉引號、前綴這些包裝 */
export const cleanRevisedScene = (text: string): string =>
    text.trim()
        .replace(/^```[a-z]*\s*|\s*```$/g, '')
        .replace(/^(改好的)?畫面描述[:：]\s*/, '')
        .replace(/^[「『"“]([\s\S]*)[」』"”]$/, '$1')
        .trim();

export const reviseMomentScene = async (input: {
    chatApi: DateSummaryApi;
    scene: string;
    instruction: string;
    charName: string;
    userName: string;
    /** 合照：照片裡的角色名字（照順序） */
    names?: string[];
    /** 設過在場的你：入鏡的你的名字（[]＝旁觀） */
    yous?: string[];
    fetchImpl?: typeof fetch;
}): Promise<string> => {
    if (!input.instruction.trim()) throw new Error('先寫想怎麼改');
    let text: string;
    try {
        text = await callDateSummaryLLM(input.chatApi, buildMomentReviseMessages(input), input.fetchImpl, dateSummaryMeta({ name: input.charName }, '見面拍照（改畫面）'));
    } catch (e: any) {
        throw new Error(String(e?.message || e).replace('總結失敗', '改寫失敗').replace('沒有回總結', '沒有回描述'));
    }
    const scene = cleanRevisedScene(text);
    if (!scene) throw new Error('模型沒有回描述，請重試或換個模型');
    return scene;
};
