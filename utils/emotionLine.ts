/**
 * 情緒總結是跟哪張身份卡聊完寫的（2026-12-30，Liora：用身份 A、B 聊，「當前情緒底色」和總結裡都寫「他」「你感受到的ta」，
 * 分不清是對誰）。
 *
 * 心情整個角色共用一份（activeBuffs／buffInjection 不是線的欄位）：人只有一個心情，剛被 A 惹哭，跟 B 聊時不會突然沒事。
 * 這裡只管「寫明是對誰」：
 * - 角色認識兩張以上身份卡（emotionNamesPeople）時，情緒評估寫到人一律寫名字（emotionEvalPeopleRule）。
 *   只認識一張卡的角色，提示詞一字不差。
 * - 總結落庫時記下寫的時候在跟哪幾張卡說話（CharacterProfile.buffInjectionFrom：keys＋總結內文的簽名）。
 *   別處（夢、人格模擬、記憶潛行）改寫了總結，簽名對不上就當不知道，不會標錯人。
 * - 換到別張卡聊、總結是另一張卡那邊寫的：注入提示詞時在總結前面說一句（emotionLineNote），
 *   情緒評估也看到同一句的評估版（emotionEvalFromNote）。小號照 personaLinks：認出是同一個人才說「A 就是 B」，
 *   沒認出來就當兩個人，不透露兩張卡有連結。
 * - 畫面（情緒面板、名片）標「跟「A」聊完寫的」（emotionWrittenLabel）。
 * 純邏輯，不碰資料庫。
 */
import type { CharacterProfile, UserProfile } from '../types';
import { knownPersonaKeysOf } from './chatLine';
import { sameIdentityKeys } from './personaLinks';
import { lineViewPersonaKey, personaKeyForChar, personaNameForKey } from './userPersona';

/** 總結是跟哪幾張卡說話時寫的；sig 是寫的那份總結的簽名（總結被別處改掉就對不上） */
export interface EmotionFrom {
    keys: string[];
    sig: string;
}

type FromChar = Pick<CharacterProfile, 'buffInjection'> & { buffInjectionFrom?: EmotionFrom };
type PeopleChar = Pick<CharacterProfile, 'knownPersonaKeys' | 'primaryPersonaKey'> & Partial<Pick<CharacterProfile, 'knowsNobody'>>;
type LineChar = PeopleChar & Pick<CharacterProfile, 'id'> & Partial<Pick<CharacterProfile, 'groupId' | 'altKnowledge'>>;
type EmotionChar = LineChar & FromChar;

/** 總結內文的簽名（FNV-1a，前後空白不算） */
export function emotionTextSig(text: string | undefined): string {
    const s = (text || '').trim();
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return `${s.length}:${h.toString(16)}`;
}

/** 寫好一份總結時記下的來源；沒有內文或不知道是誰回 undefined */
export function emotionFromFor(text: string | undefined, keys: ReadonlyArray<string | undefined> | undefined): EmotionFrom | undefined {
    const clean = [...new Set((keys || []).filter((k): k is string => !!k))];
    if (!(text || '').trim() || !clean.length) return undefined;
    return { keys: clean, sig: emotionTextSig(text) };
}

/** 現在這份總結是跟哪幾張卡說話時寫的；舊資料、被別處改過的回空陣列 */
export function emotionWrittenKeys(char: FromChar): string[] {
    const from = char.buffInjectionFrom;
    if (!from?.keys?.length || !(char.buffInjection || '').trim()) return [];
    return from.sig === emotionTextSig(char.buffInjection) ? [...from.keys] : [];
}

/** 在情緒面板手改了總結：原本知道是誰寫的就照舊記著（換上新的簽名），不知道的照舊不知道 */
export function emotionFromAfterEdit(char: FromChar, nextText: string): EmotionFrom | undefined {
    return emotionFromFor(nextText, emotionWrittenKeys(char));
}

/** 這條線是哪張卡（線的視圖照那條線；主線照 primaryPersonaKey；都沒有照你的檔案算） */
export function emotionLineKey(char: Pick<CharacterProfile, 'id' | 'primaryPersonaKey'> & Partial<Pick<CharacterProfile, 'groupId'>>, profile?: UserProfile | null): string | undefined {
    return lineViewPersonaKey(char) || char.primaryPersonaKey || (profile ? personaKeyForChar(profile, { id: char.id, groupId: char.groupId }) : undefined);
}

/** 角色認識兩張以上身份卡：情緒寫到人要寫名字 */
export function emotionNamesPeople(char: PeopleChar): boolean {
    return knownPersonaKeysOf(char).length > 1;
}

const q = (name: string) => `「${name}」`;
const names = (profile: UserProfile, keys: string[]): string =>
    [...new Set(keys.map(k => personaNameForKey(profile, k)).filter(Boolean))].map(q).join('、');

export interface EmotionFromOther {
    /** 寫總結時在跟誰說話（名字，已加「」） */
    writtenNames: string;
    /** 現在在跟誰說話（名字，已加「」） */
    currentNames: string;
    /** 角色知道寫的那張就是現在這張的另一個身份（小號認出來了） */
    same: boolean;
}

/**
 * 總結是不是別張卡那邊寫的。只認識一張卡、不知道是誰寫的、就是現在這張（或其中之一）都回 null。
 * currentKeys 沒給照這條線；好幾個你同場的見面給在場、它認識的那幾張。
 */
export function emotionFromOther(char: EmotionChar, profile: UserProfile | null | undefined, currentKeys?: ReadonlyArray<string>): EmotionFromOther | null {
    if (!profile || !emotionNamesPeople(char)) return null;
    const written = emotionWrittenKeys(char);
    if (!written.length) return null;
    const current = (currentKeys?.length ? [...currentKeys] : [emotionLineKey(char, profile)]).filter((k): k is string => !!k);
    if (!current.length || written.some(k => current.includes(k))) return null;
    const sameSet = new Set(current.flatMap(k => sameIdentityKeys(char, profile, k)));
    return {
        writtenNames: names(profile, written),
        currentNames: names(profile, current),
        same: written.every(k => sameSet.has(k)),
    };
}

/** 提示詞裡總結前面那一句（換到別張卡聊時）；不用說回空字串 */
export function emotionLineNote(char: EmotionChar, profile: UserProfile | null | undefined, currentKeys?: ReadonlyArray<string>): string {
    const other = emotionFromOther(char, profile, currentKeys);
    if (!other) return '';
    const { writtenNames: a, currentNames: b } = other;
    return other.same
        ? `（這段情緒是你跟${a}聊完寫的——你知道${a}就是${b}，只是換了個身份。）`
        : `（這段情緒是你跟${a}聊完寫的；現在跟你說話的是${b}。裡面寫的感受、說的 ta 都是對${a}的，不是對${b}。心情會跟著你，要不要、帶多少到${b}這裡，照你的性格和你們的關係。）`;
}

/** 沒有人在跟它說話的場合（TA 的一天）：只說這段情緒是跟誰聊完寫的；只認識一張卡、不知道是誰寫的回空字串 */
export function emotionAboutNote(char: EmotionChar, profile: UserProfile | null | undefined): string {
    if (!profile || !emotionNamesPeople(char)) return '';
    const written = emotionWrittenKeys(char);
    if (!written.length) return '';
    const a = names(profile, written);
    return `（這段情緒是你跟${a}聊完寫的，裡面的 ta 是${a}。）`;
}

/** 把那一句放進情緒段：開頭是「### …」標題就放在標題下面，不然放最前面 */
export function withEmotionLineNote(injection: string, note: string): string {
    if (!note || !injection.trim()) return injection;
    const nl = injection.indexOf('\n');
    const first = nl < 0 ? injection : injection.slice(0, nl);
    if (/^\s*#/.test(first)) return nl < 0 ? `${first}\n${note}` : `${first}\n${note}${injection.slice(nl)}`;
    return `${note}\n${injection}`;
}

/** 情緒評估「當前Buff狀態」底下那一句（總結是別張卡那邊寫的）；不用說回空字串 */
export function emotionEvalFromNote(char: EmotionChar, profile: UserProfile | null | undefined, currentKeys?: ReadonlyArray<string>): string {
    const other = emotionFromOther(char, profile, currentKeys);
    if (!other) return '';
    const { writtenNames: a, currentNames: b } = other;
    return other.same
        ? `（上面這份情緒與總結是你跟${a}聊完寫的——你知道${a}就是${b}，只是換了個身份。）`
        : `（上面這份情緒與總結是你跟${a}聊完寫的，裡面的 ta、對方指的是${a}；這一段對話的對象是${b}。重寫時，對${a}的感受還在就照樣寫明是對${a}；對${b}的感受另外寫，別把兩個人混成一個人。）`;
}

/**
 * 情緒評估「寫到人一律寫名字」那段（角色認識好幾張卡才有；只認識一張回空字串＝提示詞一字不差）。
 * who 是這一段對話的對象（名字；好幾位用頓號接）。
 */
export function emotionEvalPeopleRule(char: PeopleChar, who: string): string {
    if (!emotionNamesPeople(char) || !who.trim()) return '';
    return emotionPeopleRuleText(who);
}

/** 規則本文；lead 是開頭那句為什麼（好幾個人的見面換一句） */
export function emotionPeopleRuleText(who: string, lead = '你認識好幾個不同的人，這份情緒會跟著你走——換跟別人聊，它也還在。'): string {
    const people = who.split('、').map(n => n.trim()).filter(Boolean);
    const target = people.map(q).join('、');
    const third = people.length > 1
        ? `injection 第 3 點照人分開寫：${people.map(n => `而你感受到的${q(n)}：`).join('、')}`
        : `injection 第 3 點的開頭寫成：而你感受到的${target}：`;
    const subject = people.length > 1
        ? `這一段對話裡的人是${target}，寫到誰就寫誰的名字`
        : `這一段對話的對象是${target}，就寫${target}`;
    return `## 寫到人一律寫名字
${lead}所以 injection、每條 buff 的 description、innerState 寫到人一律寫名字：${subject}，不要只寫 ta、他、她、對方，不然之後分不清是對誰。${third}；上面規則和下面示例裡的 ta、對方，在這裡都${people.length > 1 ? '照說的是哪一位寫名字' : `是${target}`}。`;
}

/** 畫面上的「跟「A」聊完寫的」；只認識一張卡、不知道是誰寫的回空字串 */
export function emotionWrittenLabel(char: EmotionChar, profile: UserProfile | null | undefined): string {
    if (!profile || !emotionNamesPeople(char)) return '';
    const written = emotionWrittenKeys(char);
    return written.length ? `跟${names(profile, written)}聊完寫的` : '';
}
