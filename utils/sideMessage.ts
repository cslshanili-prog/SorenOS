/**
 * 聊天中私下找人（plans/side-messages.md）。純邏輯，不碰資料庫。
 *
 * - `[[PRIVATE|身份名: 內容]]`：給你的某張身份卡（說話的人認識的，不用在場）。
 * - `[[DM|角色名: 內容]]`：給另一個角色（同一個世界的，或關係清單上的），對方會回一句。
 * - 認識才找得到；一輪 PRIVATE、DM 各最多 1 條；拉黑中不落；被私訊後回的那句不再觸發（深度 1）。
 * 群聊、角色私聊、你的私聊共用這一份：名單、提示詞、解析、上限。
 * 2.0（plans/side-messages-lively.md）：開著就活潑——不寫「罕見」，名單上每個角色帶一行「你跟 TA 的關係」。
 * 但活潑的是頻率不是口氣：怎麼開口照人設（`SIDE_IN_CHARACTER`），內斂的角色不會突然變八卦。
 */
import { matchPerson } from './personMatch';
import { charAliases } from './charIdentity';
import type { CharacterProfile, UserProfile } from '../types';
import { isOnStage } from './castRole';
import { isChatBlocked } from './chatBlock';
import { lineFor, lineView } from './chatLine';
import { personaAliasesForKey, personaNameForKey } from './userPersona';
import { charTag, nameTag, SIDE_IN_CHARACTER, SIDE_IN_CHARACTER_GROUP, type SideMessages, type SideTargets } from './sideThinkCore';

/** 落你私聊之後發的事件（utils/sideMessageRun.ts 發，OSContext 加未讀、提示） */
export const SIDE_MESSAGE_EVENT = 'soren-side-message';
export interface SideMessageDetail {
    charId: string;
    personaKey?: string;
    charName: string;
    /** 收到的那張卡的名字 */
    toName: string;
    content: string;
}

/** 你的私聊裡角色寫了 PRIVATE／DM：後處理發這個，OSContext 送出去（後處理拿不到 updateCharacter） */
export const SIDE_ACTION_EVENT = 'soren-side-action';
export interface SideActionDetail {
    speakerId: string;
    /** 現在這條私聊線的你（不算「私下找」） */
    personaKey?: string;
    side: Pick<SideMessages, 'privates' | 'dms'>;
}

export const SIDE_PRIVATE_PER_ROUND = 1;
export const SIDE_DM_PER_ROUND = 1;
/** 提示詞裡各列幾個 */
const LIST_MAX = 8;

// 名單的型別、名單上怎麼寫一個人、DM 給誰：零依賴的 sideThinkCore（worker 也用）
export { charTag, nameTag, resolveDmTarget, type SideTargets } from './sideThinkCore';

/** 關係那一行最多幾個字 */
const RELATION_MAX = 60;

const clip = (text: string, max: number): string => {
    const t = text.replace(/\s+/g, ' ').trim();
    return t.length > max ? `${t.slice(0, max)}…` : t;
};

/** 說話的人跟 TA 的關係：關係清單的描述＞手機聯繫人的備註；都沒有就不寫 */
function relationOf(speaker: CharacterProfile, target: CharacterProfile): string | undefined {
    const rel = (speaker.relationships || []).find(r => r.targetId === target.id)?.description?.trim();
    if (rel) return clip(rel, RELATION_MAX);
    const contact = speaker.phoneState?.contacts?.find(c => c.linkedCharId === target.id);
    const note = contact?.note?.trim();
    return note ? clip(note, RELATION_MAX) : undefined;
}

type ContactSide = Pick<CharacterProfile, 'id' | 'relationships' | 'phoneState'>;
const linkedContact = (owner: ContactSide, target: Pick<CharacterProfile, 'id'>) =>
    owner.phoneState?.contacts?.find(c => c.linkedCharId === target.id);
const listedIn = (owner: ContactSide, target: Pick<CharacterProfile, 'id'>): boolean =>
    (owner.relationships || []).some(r => r.targetId === target.id);

/**
 * 角色之間「認識、是朋友」：私訊只能傳給這些人（2026-12-14，Liora：不認識的要先認識、加了好友才找得到）。
 * 算數的是兩邊任一邊的關係清單上有對方，或任一邊手機通訊錄裡有連到對方的好友（沒寫狀態的舊聯繫人算好友）；
 * 任一邊把對方刪了、拉黑了就不算。同一個世界、同一個群裡不等於認識。
 */
export function charsAreFriends(a: ContactSide, b: ContactSide): boolean {
    const ab = linkedContact(a, b);
    const ba = linkedContact(b, a);
    const cut = (c: typeof ab) => c?.status === 'blocked' || c?.status === 'deleted';
    if (cut(ab) || cut(ba)) return false;
    const friend = (c: typeof ab) => !!c && (!c.status || c.status === 'friend');
    return listedIn(a, b) || listedIn(b, a) || friend(ab) || friend(ba);
}

const knownKeysOf = (c: Pick<CharacterProfile, 'knownPersonaKeys' | 'primaryPersonaKey'>): string[] =>
    c.knownPersonaKeys?.length ? c.knownPersonaKeys : (c.primaryPersonaKey ? [c.primaryPersonaKey] : []);

/**
 * 它可以私下找誰。personas：它認識的卡；chars：跟它是朋友的角色（`charsAreFriends`；不含自己、小號、下戲中的；
 * 你這邊拉黑中的那條不擋——拉黑只擋落你的私聊）。關係清單上的排前面。
 */
export function sideTargets(speaker: CharacterProfile, args: {
    characters: CharacterProfile[];
    profileBase: UserProfile;
    /** 關係線開關：關著只認主線那張、不能私訊角色（沒有角色私聊線） */
    multiPersona: boolean;
}): SideTargets {
    // 小號還沒加你好友：它不認識你
    const all = speaker.altOf && !speaker.altUserFriend ? [] : knownKeysOf(speaker);
    const keys = args.multiPersona ? all : all.slice(0, 1).map(() => speaker.primaryPersonaKey || all[0]);
    const personas = keys.map(key => { const aliases = personaAliasesForKey(args.profileBase, key); return { key, name: personaNameForKey(args.profileBase, key), ...(aliases.length ? { aliases } : {}) }; }).filter(p => p.name);
    const related = new Set((speaker.relationships || []).map(r => r.targetId));
    const ownerId = speaker.altOf || speaker.id;
    const chars = !args.multiPersona ? [] : args.characters
        .filter(c => c.id !== speaker.id && c.id !== ownerId && !c.altOf && isOnStage(c))
        .filter(c => charsAreFriends(speaker, c))
        .sort((a, b) => Number(related.has(b.id)) - Number(related.has(a.id)))
        // 名單上是小號那張卡就帶小號自己的別名；本人的別名不會出現在這裡
        .map(c => {
            const aliases = charAliases(c);
            const relation = relationOf(speaker, c);
            return { id: c.id, name: c.name, ...(aliases.length ? { aliases } : {}), ...(relation ? { relation } : {}) };
        });
    return { personas, chars };
}

/** 給一個人的那一段（私聊、角色私聊用）。名單空、或兩種都不准就回空字串。 */
export function buildSideMessagePrompt(args: {
    targets: SideTargets;
    allowPrivate: boolean;
    allowDm: boolean;
    /** 私聊裡現在跟你說話的那張卡：不列（就在跟它說話） */
    excludePersonaKey?: string;
    /** 角色私聊裡對面那位：不列 */
    excludeCharId?: string;
}): string {
    const personas = args.allowPrivate ? args.targets.personas.filter(p => p.key !== args.excludePersonaKey).slice(0, LIST_MAX) : [];
    const chars = args.allowDm ? args.targets.chars.filter(c => c.id !== args.excludeCharId).slice(0, LIST_MAX) : [];
    if (!personas.length && !chars.length) return '';
    const lines = ['', '### 私下找人'];
    lines.push('你是活生生的人，不是只會回話的對話框。聊著聊著，你想去找誰說、問誰、跟誰對質、去誰那裡告狀或炫耀，就去——有衝突、有戲、聽到好玩的想分享、搞不懂想問清楚、擔心想確認、八卦、討救兵都算；會惹出麻煩也沒關係，那就是你會做的事。想找就在回覆裡單獨寫一行：');
    if (personas.length) lines.push(`- 私聊真人：\`[[PRIVATE|名字: 內容]]\`，只能給你認識的：${personas.map(nameTag).join('、')}。這句只進你們的私聊。`);
    if (chars.length) {
        lines.push('- 私訊別的角色：`[[DM|名字: 內容]]`，對方會回你、可能聊上幾句。可以找（〔〕裡是你們的關係）：');
        for (const c of chars) lines.push(`  · ${charTag(c)}`);
    }
    lines.push('一次最多各一條；這一則不想找誰就不寫。別拿來當眾吐槽——私下說就是私下說。');
    lines.push(SIDE_IN_CHARACTER);
    return `${lines.join('\n')}\n`;
}

/** 群聊導演模式：每位成員各一行（名單不同） */
export function buildGroupSideMessageNote(args: {
    members: Array<{ name: string; targets: SideTargets }>;
    allowPrivate: boolean;
    allowDm: boolean;
}): string {
    const rows = args.members.map(m => {
        const p = args.allowPrivate ? m.targets.personas.slice(0, LIST_MAX).map(nameTag) : [];
        const c = args.allowDm ? m.targets.chars.slice(0, LIST_MAX).map(charTag) : [];
        if (!p.length && !c.length) return '';
        return `  · ${m.name}：${p.length ? `私聊 ${p.join('、')}` : ''}${p.length && c.length ? '；' : ''}${c.length ? `私訊 ${c.join('、')}` : ''}`;
    }).filter(Boolean);
    if (!rows.length) return '';
    const how = [
        args.allowPrivate ? '私聊真人寫 `[[PRIVATE|名字: 內容]]`（對方不用在群裡，只進你們的私聊）' : '',
        args.allowDm ? '私訊別的角色寫 `[[DM|名字: 內容]]`（群裡不顯示，對方會回你）' : '',
    ].filter(Boolean).join('；');
    return `
#### 私下找人
- 群裡聊到某件事，某個成員想私下找誰說、問誰、跟誰對質、去誰那裡告狀或炫耀、分享好玩的、確認擔心的事，就讓 TA 去——有衝突、有戲都算，會惹出麻煩也沒關係。在那位成員的內容裡單獨寫一行：${how}。
- 每位成員只能找自己認識的（〔〕裡是那位成員跟對方的關係）：
${rows.join('\n')}
- **整輪全員加起來**私聊最多 1 條、私訊最多 1 條，有理由就用。**嚴禁**拿來當眾吐槽群友——私下說就是私下說。
- ${SIDE_IN_CHARACTER_GROUP}
`;
}

// 兩種標記的解析在零依賴的 sideThinkCore（雲端的角色私訊回一句也剝）
export { extractSideMessages, type SideMessages } from './sideThinkCore';

/** 一輪的額度：群聊一輪（好幾位成員共用）、角色私聊一輪、你的私聊一則回覆 */
export interface SideBudget { private: number; dm: number }
export const newSideBudget = (): SideBudget => ({ private: SIDE_PRIVATE_PER_ROUND, dm: SIDE_DM_PER_ROUND });
/** 這一輪擲出來的額度（plans/side-messages-lively.md 第 10 節）：沒中的那種是 0，模型自己寫了也不送 */
export const sideBudgetFor = (roll: { private: boolean; dm: boolean }): SideBudget =>
    ({ private: roll.private ? SIDE_PRIVATE_PER_ROUND : 0, dm: roll.dm ? SIDE_DM_PER_ROUND : 0 });

/**
 * PRIVATE 落在哪張卡：寫了名字就照名字（只認它認識的）；沒寫就用 fallbackKey（群裡在場、它認識的那張），
 * 再沒有而它只認識一張就是那張。拉黑中的那條不落。回 null＝丟掉。
 */
export function resolvePrivateTarget(speaker: CharacterProfile, args: {
    name?: string;
    targets: SideTargets;
    fallbackKey?: string;
}): string | null {
    const { targets } = args;
    let key: string | undefined;
    if (args.name) key = matchPerson(args.name, targets.personas)?.key;
    else key = (args.fallbackKey && targets.personas.some(p => p.key === args.fallbackKey)) ? args.fallbackKey
        : targets.personas.length === 1 ? targets.personas[0].key : undefined;
    if (!key) return null;
    if (isChatBlocked(lineView(speaker, lineFor(speaker, key)))) return null;
    return key;
}
