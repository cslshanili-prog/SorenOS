import { describe, expect, it } from 'vitest';
import type { CharacterProfile, UserProfile } from '../types';
import { buildGroupSideMessageNote, buildSideMessagePrompt, extractSideMessages, newSideBudget, sideBudgetFor, resolveDmTarget, resolvePrivateTarget, sideTargets } from './sideMessage';

const profileBase = { name: '小星', avatar: '', bio: '', personas: [{ id: 'pB', name: '身份B', avatar: '', bio: '', createdAt: 1, updatedAt: 1 }] } as unknown as UserProfile;
const ch = (id: string, patch: Partial<CharacterProfile> = {}) => ({ id, name: id, description: '', systemPrompt: '', avatar: '', memories: [], ...patch }) as CharacterProfile;
const A = ch('阿澈', {
    groupId: 'w1', primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__', 'pB'], relationships: [{ id: 'r', targetId: '老陳', description: '' }],
    phoneState: { contacts: [{ id: 'k1', name: '小雨', linkedCharId: '小雨' }, { id: 'k2', name: '陸薇寧', linkedCharId: '陸薇寧', status: 'friend' }], records: [] },
} as unknown as Partial<CharacterProfile>);
const chars = [A, ch('小雨', { groupId: 'w1' }), ch('老陳', { groupId: 'w2' }), ch('路人', { groupId: 'w2' }), ch('夜航', { groupId: 'w1', altOf: '阿澈' }), ch('下戲', { groupId: 'w1', castRole: 'supporting', benchedAt: 1 })];

describe('能找誰', () => {
    it('認識的卡都算（不用在場）；角色是朋友（關係清單、通訊錄），不含小號、下戲的', () => {
        const t = sideTargets(A, { characters: chars, profileBase, multiPersona: true });
        expect(t.personas.map(p => p.name)).toEqual(['小星', '身份B']);
        expect(t.chars.map(c => c.name)).toEqual(['老陳', '小雨']);
    });
    it('關係線關著：只有主線那張、不能私訊角色', () => {
        const t = sideTargets(A, { characters: chars, profileBase, multiPersona: false });
        expect(t.personas.map(p => p.name)).toEqual(['小星']);
        expect(t.chars).toEqual([]);
    });
    it('小號沒加你好友：不認識你', () => {
        expect(sideTargets(ch('夜航', { altOf: '阿澈', knownPersonaKeys: ['__real__'] }), { characters: chars, profileBase, multiPersona: true }).personas).toEqual([]);
    });
});

describe('只找得到朋友（2026-12-14）', () => {
    const me = (contacts: unknown[] = [], relationships: unknown[] = []) =>
        ch('我', { groupId: 'w1', phoneState: { contacts, records: [] }, relationships } as unknown as Partial<CharacterProfile>);
    const ids = (speaker: CharacterProfile, others: CharacterProfile[]) =>
        sideTargets(speaker, { characters: [speaker, ...others], profileBase, multiPersona: true }).chars.map(c => c.id);
    it('同一個世界但不認識：找不到', () => {
        expect(ids(me(), [ch('鄰居', { groupId: 'w1' })])).toEqual([]);
        expect(ids(ch('無世界'), [ch('也無世界')])).toEqual([]);
    });
    it('別的世界的朋友：找得到', () => {
        expect(ids(me([{ id: 'c', name: '遠方', linkedCharId: '遠方', status: 'friend' }]), [ch('遠方', { groupId: 'w9' })])).toEqual(['遠方']);
    });
    it('還在等對方同意、刪了、拉黑了：找不到；對方刪了你也找不到', () => {
        const other = ch('他', { groupId: 'w1' });
        for (const status of ['pending', 'deleted', 'blocked']) {
            expect(ids(me([{ id: 'c', name: '他', linkedCharId: '他', status }]), [other])).toEqual([]);
        }
        expect(ids(me([], [{ id: 'r', targetId: '他', description: '前任' }]), [other])).toEqual(['他']);
        const cutMe = ch('他', { groupId: 'w1', phoneState: { contacts: [{ id: 'c', name: '我', linkedCharId: '我', status: 'deleted' }], records: [] } } as unknown as Partial<CharacterProfile>);
        expect(ids(me([], [{ id: 'r', targetId: '他', description: '前任' }]), [cutMe])).toEqual([]);
    });
    it('只有對方那邊記著你：也算認識', () => {
        const other = ch('他', { groupId: 'w1', relationships: [{ id: 'r', targetId: '我', description: '哥哥' }] });
        expect(ids(me(), [other])).toEqual(['他']);
    });
});

describe('落在哪', () => {
    const t = sideTargets(A, { characters: chars, profileBase, multiPersona: true });
    it('照名字；沒名字用在場那張，再沒有就只認識一張時那張', () => {
        expect(resolvePrivateTarget(A, { name: '身份B', targets: t })).toBe('pB');
        expect(resolvePrivateTarget(A, { name: '陌生人', targets: t })).toBeNull();
        expect(resolvePrivateTarget(A, { targets: t, fallbackKey: 'pB' })).toBe('pB');
        expect(resolvePrivateTarget(A, { targets: t })).toBeNull();
        expect(resolvePrivateTarget(A, { targets: { personas: [t.personas[0]], chars: [] } })).toBe('__real__');
    });
    it('拉黑中那條不落', () => {
        const blocked = { ...A, lines: { pB: { chatBlock: { by: 'user', since: 1 } } } } as unknown as CharacterProfile;
        expect(resolvePrivateTarget(blocked, { name: '身份B', targets: t })).toBeNull();
        const mainBlocked = { ...A, chatBlock: { by: 'char', since: 1 } } as unknown as CharacterProfile;
        expect(resolvePrivateTarget(mainBlocked, { name: '小星', targets: t })).toBeNull();
    });
    it('DM 照名單', () => {
        expect(resolveDmTarget(t, '「老陳」')).toBe('老陳');
        expect(resolveDmTarget(t, '路人')).toBeNull();
    });
    it('一輪各 1', () => {
        expect(newSideBudget()).toEqual({ private: 1, dm: 1 });
    });
});

describe('解析與提示詞', () => {
    it('兩種都剝掉', () => {
        const r = extractSideMessages('好啊\n[[PRIVATE|身份B: 你要出國？]]\n[[DM|老陳: 她生病了嗎]]\n[[PRIVATE: 晚點說]]');
        expect(r.cleanedText).toBe('好啊');
        expect(r.privates).toEqual([{ name: '身份B', content: '你要出國？' }, { content: '晚點說' }]);
        expect(r.dms).toEqual([{ to: '老陳', content: '她生病了嗎' }]);
        expect(extractSideMessages('沒事')).toEqual({ cleanedText: '沒事', privates: [], dms: [] });
    });
    it('私聊那段：排除現在說話的那張、對面那位；開關關著不教', () => {
        const t = sideTargets(A, { characters: chars, profileBase, multiPersona: true });
        const p = buildSideMessagePrompt({ targets: t, allowPrivate: true, allowDm: true, excludePersonaKey: '__real__', excludeCharId: '小雨' });
        expect(p).toContain('「身份B」');
        expect(p).not.toContain('「小星」');
        expect(p).toContain('「老陳」');
        expect(p).not.toContain('「小雨」');
        expect(buildSideMessagePrompt({ targets: t, allowPrivate: false, allowDm: false })).toBe('');
    });
    it('群聊那段：每位成員各一行', () => {
        const t = sideTargets(A, { characters: chars, profileBase, multiPersona: true });
        const n = buildGroupSideMessageNote({ members: [{ name: '阿澈', targets: t }, { name: '空', targets: { personas: [], chars: [] } }], allowPrivate: true, allowDm: true });
        expect(n).toContain('· 阿澈：私聊 「小星」、「身份B」；私訊 「老陳」、「小雨」');
        expect(n).not.toContain('· 空');
        expect(buildGroupSideMessageNote({ members: [{ name: '阿澈', targets: t }], allowPrivate: false, allowDm: false })).toBe('');
    });
});

describe('別名（plans/character-identity-fields.md 3.5）', () => {
    const named = [A, ch('陸薇寧', { groupId: 'w1', aliases: ['Vivian', '陸姐'] }), ch('小雨', { groupId: 'w1' }), ch('夜航', { groupId: 'w1', altOf: '阿澈' })];
    const t = sideTargets(A, { characters: named, profileBase, multiPersona: true });
    it('名單帶著別名；沒別名的人不多欄位', () => {
        expect(t.chars).toEqual([{ id: '陸薇寧', name: '陸薇寧', aliases: ['Vivian', '陸姐'] }, { id: '小雨', name: '小雨' }]);
    });
    it('寫別名也認得出來（大小寫、繁簡不計）；沒這個人照樣丟', () => {
        expect(resolveDmTarget(t, 'vivian')).toBe('陸薇寧');
        expect(resolveDmTarget(t, '陆姐')).toBe('陸薇寧');
        expect(resolveDmTarget(t, '陸薇寧')).toBe('陸薇寧');
        expect(resolveDmTarget(t, 'Vivi')).toBeNull();
    });
    it('兩個人別名撞在一起：不猜', () => {
        const clash = { personas: [], chars: [{ id: 'a', name: '陸薇寧', aliases: ['小陸'] }, { id: 'b', name: '陸遠', aliases: ['小陸'] }] };
        expect(resolveDmTarget(clash, '小陸')).toBeNull();
        expect(resolveDmTarget(clash, '陸遠')).toBe('b');
    });
    it('提示詞名單寫出別名；沒別名的人字面跟以前一樣', () => {
        const p = buildSideMessagePrompt({ targets: t, allowPrivate: true, allowDm: true });
        expect(p).toContain('  · 「陸薇寧」（又叫 Vivian、陸姐）\n  · 「小雨」');
        const g = buildGroupSideMessageNote({ members: [{ name: '阿澈', targets: t }], allowPrivate: false, allowDm: true });
        expect(g).toContain('私訊 「陸薇寧」（又叫 Vivian、陸姐）、「小雨」');
    });
    it('小號：名單上沒有小號，本人的別名也不會把它帶出來', () => {
        const withAlias = [ch('阿澈', { ...A, aliases: ['Che'] } as Partial<CharacterProfile>), ch('小雨', { groupId: 'w1' }), ch('夜航', { groupId: 'w1', altOf: '阿澈', aliases: ['夜貓'] })];
        const fromRain = sideTargets(withAlias[1], { characters: withAlias, profileBase, multiPersona: true });
        expect(fromRain.chars.map(c => c.id)).toEqual(['阿澈']);
        expect(resolveDmTarget(fromRain, '夜貓')).toBeNull();
        expect(resolveDmTarget(fromRain, 'Che')).toBe('阿澈');
    });
});

describe('身份卡的別名', () => {
    const named = { ...profileBase, aliases: ['星星'], personas: [{ ...profileBase.personas![0], aliases: ['B 哥', 'Bee'] }] } as unknown as UserProfile;
    const t = sideTargets(A, { characters: chars, profileBase: named, multiPersona: true });
    it('名單帶著每張卡自己的別名', () => {
        expect(t.personas).toEqual([{ key: '__real__', name: '小星', aliases: ['星星'] }, { key: 'pB', name: '身份B', aliases: ['B 哥', 'Bee'] }]);
        expect(buildSideMessagePrompt({ targets: t, allowPrivate: true, allowDm: false })).toContain('「小星」（又叫 星星）、「身份B」（又叫 B 哥、Bee）');
    });
    it('角色寫你的別名也落得到那張卡', () => {
        expect(resolvePrivateTarget(A, { name: 'bee', targets: t })).toBe('pB');
        expect(resolvePrivateTarget(A, { name: '星星', targets: t })).toBe('__real__');
        expect(resolvePrivateTarget(A, { name: '月亮', targets: t })).toBeNull();
    });
});

describe('2.0：活潑、名單帶關係（plans/side-messages-lively.md）', () => {
    const B = ch('阿澈', {
        groupId: 'w1', primaryPersonaKey: '__real__', knownPersonaKeys: ['__real__'],
        relationships: [{ id: 'r', targetId: '小雨', description: '  暗戀很久的\n青梅竹馬 ' }],
        phoneState: { contacts: [{ id: 'k', name: '老周', linkedCharId: '老周', note: '討債的' }], records: [] },
    } as unknown as Partial<CharacterProfile>);
    // 路過：他的通訊錄有阿澈（反過來也算認識），阿澈這邊沒寫關係
    const cast = [B, ch('小雨', { groupId: 'w1' }), ch('老周', { groupId: 'w1' }), ch('路過', { groupId: 'w1', phoneState: { contacts: [{ id: 'x', name: '阿澈', linkedCharId: '阿澈' }], records: [] } } as unknown as Partial<CharacterProfile>)];
    const t = sideTargets(B, { characters: cast, profileBase, multiPersona: true });
    it('關係清單的描述＞聯繫人備註；都沒有就不寫', () => {
        expect(t.chars).toEqual([
            { id: '小雨', name: '小雨', relation: '暗戀很久的 青梅竹馬' },
            { id: '老周', name: '老周', relation: '討債的' },
            { id: '路過', name: '路過' },
        ]);
    });
    it('私聊那段不再寫「罕見」，每個角色一行帶關係', () => {
        const p = buildSideMessagePrompt({ targets: t, allowPrivate: false, allowDm: true });
        expect(p).not.toContain('罕見');
        expect(p).not.toContain('不要每次都用');
        expect(p).toContain('  · 「小雨」〔暗戀很久的 青梅竹馬〕\n  · 「老周」〔討債的〕\n  · 「路過」');
        expect(p).toContain('會惹出麻煩也沒關係');
    });
    it('活潑的是頻率不是口氣：私聊、群聊兩段都要照人設開口', () => {
        const p = buildSideMessagePrompt({ targets: t, allowPrivate: false, allowDm: true });
        expect(p).toContain('照你的人設來，別 OOC');
        expect(p).toContain('不要因為是私下找人就突然變活潑、變八卦');
        const g = buildGroupSideMessageNote({ members: [{ name: '阿澈', targets: t }], allowPrivate: false, allowDm: true });
        expect(g).toContain('照那位成員的人設來，別 OOC');
    });
    it('群聊那段：不再寫「絕大多數是 0」，名單帶關係', () => {
        const g = buildGroupSideMessageNote({ members: [{ name: '阿澈', targets: t }], allowPrivate: false, allowDm: true });
        expect(g).not.toContain('絕大多數');
        expect(g).not.toContain('罕見');
        expect(g).toContain('私訊 「小雨」〔暗戀很久的 青梅竹馬〕、「老周」〔討債的〕、「路過」');
    });
});

describe('這一輪擲出來的額度（side-messages-lively 第 10 節）', () => {
    it('沒擲中的那種是 0、擲中的照原本的一條', () => {
        expect(sideBudgetFor({ private: true, dm: false })).toEqual({ private: newSideBudget().private, dm: 0 });
        expect(sideBudgetFor({ private: false, dm: true })).toEqual({ private: 0, dm: newSideBudget().dm });
        expect(sideBudgetFor({ private: true, dm: true })).toEqual(newSideBudget());
    });
});
