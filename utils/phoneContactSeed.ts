/**
 * 查手機「掃描通訊錄」先放確定認識的人（docs/relationship-system.md，2026-12-15 Liora：有些朋友角色怎麼都掃不出來）。
 *
 * 以前整份神經鏈接名單交給 AI 挑 4～6 個，名單上的「已知關係」只看手機通訊錄：還不在通訊錄裡的一律寫
 * 「未必認識」，就算角色卡的關係清單寫了大學好友也一樣，AI 常常就跳過。現在：
 * - 機主確定認識的人不靠 AI，直接進通訊錄、連成真實角色：機主的關係清單有 TA、TA 的關係清單有機主、
 *   或機主的人設／簡介點名到 TA（名字或別名，兩個字以上）。
 * - 通訊錄裡已經有連到 TA 的（好友、刪了、拉黑都算）一律不動；同名但沒連上的（以前被當成虛構的）連起來。
 * - 名單上每個人的關係照角色卡寫（cardRelationText），認識的人不再寫「未必認識」。
 * - 剛放進來、還沒有稱呼的，同一次掃描請 AI 照關係補稱呼、好感、備註（contactSeedPrompt），不另外叫一次。
 *
 * 純邏輯，型別以外只引 charIdentity。測試在 phoneContactSeed.test.ts。
 */
import type { CharacterProfile, PhoneContact } from '../types';
import { mentionsChar, nameKey } from './charIdentity';

type SeedChar = Pick<CharacterProfile, 'id' | 'name'>
    & Partial<Pick<CharacterProfile, 'aliases' | 'avatar' | 'relationships' | 'systemPrompt' | 'description' | 'altOf' | 'knowsNobody'>>;

/** 機主確定認識的一位角色，和認識的依據 */
export interface ContactSeed<C extends SeedChar = SeedChar> {
    char: C;
    /** 機主的關係清單上有 TA（描述可能是空的） */
    listedMine: boolean;
    /** 機主的關係清單怎麼寫 TA */
    mine?: string;
    /** TA 的關係清單上有機主 */
    listedTheirs: boolean;
    /** TA 的關係清單怎麼寫機主 */
    theirs?: string;
    /** 機主的人設／簡介點名到 TA */
    mentioned: boolean;
}

const RELATION_MAX = 80;
const LABEL_MAX = 12;

const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const descOf = (list: CharacterProfile['relationships'] | undefined, targetId: string) => {
    const r = (list || []).find(x => x.targetId === targetId);
    return r ? { listed: true, desc: r.description?.replace(/\s+/g, ' ').trim() || undefined } : { listed: false, desc: undefined };
};

/**
 * 機主確定認識哪些角色。不含自己、自己的小號、（機主是小號時）本人。人設點名只認不是小號、
 * 不是新生路人的角色（小號的名字是另一個身份，路人誰都不認識）；關係清單上寫了的照收。
 * 順序：機主關係清單上的 → 對方關係清單上有機主的 → 人設點名的。
 */
export function knownCharsForContacts<C extends SeedChar>(owner: SeedChar, chars: C[]): ContactSeed<C>[] {
    const personaText = `${owner.systemPrompt || ''}\n${owner.description || ''}`;
    const rank = (s: ContactSeed<C>) => (s.listedMine ? 0 : s.listedTheirs ? 1 : 2);
    const out: ContactSeed<C>[] = [];
    for (const c of chars) {
        if (c.id === owner.id || c.altOf === owner.id || (owner.altOf && owner.altOf === c.id)) continue;
        const mine = descOf(owner.relationships, c.id);
        const theirs = descOf(c.relationships, owner.id);
        const mentioned = !c.altOf && !c.knowsNobody && mentionsChar(personaText, c);
        if (!mine.listed && !theirs.listed && !mentioned) continue;
        out.push({
            char: c,
            listedMine: mine.listed, ...(mine.desc ? { mine: clip(mine.desc, RELATION_MAX) } : {}),
            listedTheirs: theirs.listed, ...(theirs.desc ? { theirs: clip(theirs.desc, RELATION_MAX) } : {}),
            mentioned,
        });
    }
    return out.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map(x => x.s);
}

/** 名單上那個人的關係（給 AI 看）：照角色卡寫；什麼都沒寫回空字串 */
export function cardRelationText(seed: ContactSeed): string {
    const parts: string[] = [];
    if (seed.mine) parts.push(`機主角色卡上寫的關係：${seed.mine}`);
    else if (seed.listedMine) parts.push('機主角色卡的關係清單上有 TA');
    if (seed.theirs) parts.push(`在 TA 的角色卡裡，機主是 TA 的：${seed.theirs}`);
    else if (seed.listedTheirs) parts.push('TA 的角色卡關係清單上有機主');
    if (seed.mentioned) parts.push('機主的人設裡提到 TA');
    return parts.join('；');
}

/** 通訊錄上顯示的備註名（AI 沒補時的底）：機主關係清單那句的第一段，太長截掉 */
export function seedLabel(seed: ContactSeed): string | undefined {
    const first = (seed.mine || '').split(/[，,。；;、\n]/)[0]?.trim();
    return first ? clip(first, LABEL_MAX) : undefined;
}

const contactNameKey = (s: string) => nameKey((s || '').replace(/[（(].*?[）)]/g, ''));

export interface SeedResult {
    contacts: PhoneContact[];
    /** 新放進通訊錄的 */
    added: PhoneContact[];
    /** 本來就在、但沒連上真實角色的（同名的虛構聯繫人），這次連起來後的樣子（id 不變） */
    linked: PhoneContact[];
    /** 要請 AI 補稱呼、好感、備註的角色 id（新放的、剛連上的、還沒有稱呼的；刪了拉黑的不算） */
    needsFill: string[];
}

/**
 * 把確定認識的人放進通訊錄。已經有連到 TA 的聯繫人不動（刪了、拉黑了也不加回來）；
 * 有同名（名字或別名）但沒連上的，連起來、改成真實角色；都沒有就新增一位好友。
 */
export function seedContacts(
    contacts: PhoneContact[],
    seeds: ContactSeed[],
    opts: { now?: number; makeId?: (i: number) => string } = {},
): SeedResult {
    const now = opts.now ?? Date.now();
    const makeId = opts.makeId || ((i: number) => `ct-${now}-${i}-${Math.random().toString(36).slice(2, 7)}`);
    let next = [...contacts];
    const added: PhoneContact[] = [];
    const linked: PhoneContact[] = [];
    const needsFill: string[] = [];
    seeds.forEach((seed, i) => {
        const c = seed.char;
        const label = seedLabel(seed);
        const existing = next.find(k => k.linkedCharId === c.id);
        if (existing) {
            const live = existing.status !== 'deleted' && existing.status !== 'blocked';
            if (live && !existing.identity?.trim() && !existing.identityManual) needsFill.push(c.id);
            return;
        }
        const keys = new Set([c.name, ...(c.aliases || [])].map(contactNameKey).filter(Boolean));
        const sameName = next.find(k => !k.linkedCharId && keys.has(contactNameKey(k.name)));
        if (sameName) {
            const fixed: PhoneContact = {
                ...sameName, kind: 'real', linkedCharId: c.id,
                ...(sameName.avatar || !c.avatar ? {} : { avatar: c.avatar }),
                ...(sameName.identity?.trim() || sameName.identityManual || !label ? {} : { identity: label }),
            };
            next = next.map(k => (k.id === sameName.id ? fixed : k));
            linked.push(fixed);
            if (fixed.status !== 'deleted' && fixed.status !== 'blocked') needsFill.push(c.id);
            return;
        }
        const fresh: PhoneContact = {
            id: makeId(i),
            name: c.name,
            ...(label ? { identity: label } : {}),
            ...(c.avatar ? { avatar: c.avatar } : {}),
            kind: 'real',
            linkedCharId: c.id,
            affinity: 0,
            status: 'friend',
            createdAt: now,
        };
        next = [...next, fresh];
        added.push(fresh);
        needsFill.push(c.id);
    });
    return { contacts: next, added, linked, needsFill };
}

/**
 * 掃描途中通訊錄可能被別處改過（對話落庫、手動加刪）：照最新的那份再放一次同一批結果，
 * 已經有連到那位的就不重複放，連起來的照 id 換（那筆已經被連到別人就不動）。
 */
export function applySeedResult(contacts: PhoneContact[], result: Pick<SeedResult, 'added' | 'linked'>): PhoneContact[] {
    let next = [...contacts];
    for (const fixed of result.linked) {
        if (next.some(k => k.linkedCharId === fixed.linkedCharId)) continue;
        next = next.map(k => (k.id === fixed.id && !k.linkedCharId ? { ...k, kind: 'real', linkedCharId: fixed.linkedCharId, avatar: k.avatar || fixed.avatar, identity: k.identity || fixed.identity } : k));
    }
    for (const fresh of result.added) {
        if (next.some(k => k.linkedCharId === fresh.linkedCharId)) continue;
        next = [...next, fresh];
    }
    return next;
}

/** 掃描提示詞裡那段：這幾位已經在通訊錄、一定要列出來補稱呼；沒有要補的回空字串 */
export function contactSeedPrompt(seeds: ContactSeed[], needsFill: string[]): string {
    const want = new Set(needsFill);
    const names = seeds.filter(s => want.has(s.char.id)).map(s => s.char.name);
    if (!names.length) return '';
    return `**你確定認識、已經放進通訊錄的人**（角色卡的關係清單、你的人設寫到的）：${names.join('、')}。
這幾位一定要列在結果裡（"kind":"real"，"linkedName" 填原名），照上面名單寫的關係給稱呼（identity）、好感和一句備註，別寫成不熟。`;
}
