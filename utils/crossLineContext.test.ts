/**
 * 角色記得跟別張身份卡最近聊的（utils/crossLineContext.ts，2026-12-30）。
 * Liora 回報：角色跟 A 卡聊到 B 卡的事，回頭跟 B 卡聊時完全不記得——A 那條剛聊的那段沒進記憶宮殿（在熱區裡），
 * B 的聊天視窗又只有 B 的訊息。現在 B 那邊的提示詞會帶 A 那條還沒整理的原文。
 */
import { describe, expect, it } from 'vitest';
import { DB } from './db';
import { lineView } from './chatLine';
import { ChatPrompts } from './chatPrompts';
import { loadOtherChats, otherChatsText } from './otherChatsContext';
import { crossLineMessages, formatCrossLineContext, loadCrossLineContextText, CROSS_LINE_MAX_PER_LINE } from './crossLineContext';
import type { CharacterProfile, Message, UserProfile } from '../types';

const T0 = Date.parse('2026-12-20T10:00:00+08:00');

const profile = (extra: Partial<UserProfile> = {}): UserProfile => ({
    name: '真名',
    avatar: '',
    bio: '',
    personas: [
        { id: 'pA', name: '安安', avatar: '' },
        { id: 'pB', name: '小貝', avatar: '' },
        { id: 'pC', name: '阿丙', avatar: '' },
    ],
    ...extra,
} as unknown as UserProfile);

const charOf = (id: string, extra: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id, name: '朱利安', avatar: '', description: '', systemPrompt: '', memories: [],
    primaryPersonaKey: 'pB', knownPersonaKeys: ['pB', 'pA'],
    contextRangePolicyVersion: 1, contextRangeMode: 'manual', contextLimit: 50,
    timeAwareness: 'none',
    ...extra,
} as unknown as CharacterProfile);

async function seed(char: CharacterProfile, p: UserProfile, rows: Array<Partial<Message>>) {
    await DB.saveUserProfile(p);
    await DB.saveCharacter(char);
    const ids: number[] = [];
    for (const row of rows) ids.push(await DB.saveMessage({ charId: char.id, type: 'text', timestamp: T0, ...row } as Message));
    return ids;
}

describe('跟別張身份卡最近聊的', () => {
    it('B 那邊看得到 A 那條還沒整理的原文：寫 A 的名字、標 B 不在場、角色自己的寫「你」', async () => {
        const char = charOf('xl-1');
        await seed(char, profile(), [
            { personaKey: 'pA', role: 'user', content: '我昨天看到小貝在圖書館哭' },
            { personaKey: 'pA', role: 'assistant', content: '真的嗎？我晚點問問她' },
            { role: 'user', content: '嗨，今天好冷' },
        ]);
        const text = await loadCrossLineContextText(char);
        expect(text).toContain('你最近在別的對話裡聊的');
        expect(text).toContain('【跟「安安」私聊（「小貝」不在場）】');
        expect(text).toContain('安安: 我昨天看到小貝在圖書館哭');
        expect(text).toContain('你（朱利安）: 真的嗎？我晚點問問她');
        expect(text).toContain('別人跟你說起「小貝」的事，你記得是誰說的');
        // B 自己這條線的話不會跑進來
        expect(text).not.toContain('今天好冷');

        // 反過來，A 那邊也看得到 B 那條（主線）
        const viewA = lineView(char, { charId: char.id, personaKey: 'pA' });
        const fromA = await loadCrossLineContextText(viewA);
        expect(fromA).toContain('【跟「小貝」私聊（「安安」不在場）】');
        expect(fromA).toContain('小貝: 嗨，今天好冷');
        expect(fromA).not.toContain('圖書館');
    });

    it('私聊易變段、見面、電話讀同一份；群聊不帶', async () => {
        const char = charOf('xl-2');
        await seed(char, profile(), [{ personaKey: 'pA', role: 'user', content: '小貝下週生日，幫我保密' }]);
        const text = await loadCrossLineContextText(char);
        expect(text).toContain('小貝下週生日');
        const parts = await ChatPrompts.buildSystemPromptParts(char, profile() as any, [], [], [], []);
        expect(parts.volatileState).toContain(text);
        const date = await loadOtherChats(char, profile(), { scene: 'date', groups: [] });
        expect(date.lines).toBe(text);
        expect(otherChatsText(date)).toContain(text);
        const call = await loadOtherChats(char, profile(), { scene: 'call', groups: [] });
        expect(call.lines).toBe(text);
        const group = await loadOtherChats(char, profile(), { scene: 'date', groups: [], pairOnly: true });
        expect(group.lines).toBeUndefined();
    });

    it('只認識一張卡、別的線沒說過話：一字都沒有', async () => {
        const solo = charOf('xl-3', { knownPersonaKeys: ['pB'] });
        await seed(solo, profile(), [{ role: 'user', content: '哈囉' }]);
        expect(await loadCrossLineContextText(solo)).toBe('');
        const quiet = charOf('xl-4');
        await seed(quiet, profile(), [{ role: 'user', content: '哈囉' }]);
        expect(await loadCrossLineContextText(quiet)).toBe('');
        const parts = await ChatPrompts.buildSystemPromptParts(quiet, profile() as any, [], [], [], []);
        expect(parts.volatileState).not.toContain('你最近在別的對話裡聊的');
    });

    it('開了記憶宮殿：只帶水位線之後的（之前的已經在記憶裡，召回找得到）', async () => {
        const char = charOf('xl-5', { memoryPalaceEnabled: true } as Partial<CharacterProfile>);
        const ids = await seed(char, profile(), [
            { personaKey: 'pA', role: 'user', content: '舊的那段：上個月一起去看海' },
            { personaKey: 'pA', role: 'user', content: '新的這段：小貝說她想換工作' },
        ]);
        localStorage.setItem(`mp_lastMsgId_${char.id}`, String(ids[0]));
        const text = await loadCrossLineContextText(char);
        expect(text).toContain('小貝說她想換工作');
        expect(text).not.toContain('一起去看海');
        localStorage.removeItem(`mp_lastMsgId_${char.id}`);
    });

    it('沒開記憶宮殿：照那條線自己的上下文範圍（最近 N 則）', async () => {
        const char = charOf('xl-6', { lines: { pA: { contextLimit: 10 } } } as Partial<CharacterProfile>);
        await seed(char, profile(), Array.from({ length: 14 }, (_, i) => ({ personaKey: 'pA', role: 'user' as const, content: `第${i + 1}句` })));
        const text = await loadCrossLineContextText(char);
        expect(text).toContain('第14句');
        expect(text).toContain('第5句');
        expect(text).not.toContain('第4句');
    });

    it('小號：角色知道是同一個人就寫「TA 用 A 的身份」；不知道照兩個不同的人、不透露連結', async () => {
        const link = { id: 'lk1', kind: 'alt' as const, a: 'pA', b: 'pB', createdAt: T0 };
        const known = charOf('xl-7', { altKnowledge: { lk1: { state: 'known', since: T0 } } });
        await seed(known, profile({ personaLinks: [link] }), [{ personaKey: 'pA', role: 'user', content: '是我啦，換個帳號' }]);
        const same = await loadCrossLineContextText(known);
        expect(same).toContain('【TA 用「安安」的身份跟你私聊的（你知道「安安」就是「小貝」）】');
        expect(same).not.toContain('不在場');

        const unknown = charOf('xl-8');
        await seed(unknown, profile({ personaLinks: [link] }), [{ personaKey: 'pA', role: 'user', content: '初次見面' }]);
        const apart = await loadCrossLineContextText(unknown);
        expect(apart).toContain('【跟「安安」私聊（「小貝」不在場）】');
        expect(apart).not.toContain('就是');
    });

    it('多人見面裡也在場的卡不重複帶（那條線另外有自己的段）', async () => {
        const char = charOf('xl-9', { knownPersonaKeys: ['pB', 'pA', 'pC'] });
        await seed(char, profile(), [
            { personaKey: 'pA', role: 'user', content: 'A 那邊的話' },
            { personaKey: 'pC', role: 'user', content: 'C 那邊的話' },
        ]);
        const all = await loadCrossLineContextText(char);
        expect(all).toContain('A 那邊的話');
        expect(all).toContain('C 那邊的話');
        const without = await loadCrossLineContextText(char, { excludeKeys: ['pC'] });
        expect(without).toContain('A 那邊的話');
        expect(without).not.toContain('C 那邊的話');
    });

    it('時間照時間感知三檔、照那條線的時鐘（停著不標）', () => {
        const src = { key: 'pA', name: '安安', same: false, rows: [{ at: T0, who: '安安', text: '早' }], now: T0 + 3600_000, lastAt: T0 };
        const fmt = (ts: number) => new Date(ts).toISOString().slice(0, 16);
        const precise = formatCrossLineContext({ currentName: '小貝', sources: [src], formatDate: fmt, relativeAge: () => '約 1 小時前', awareness: 'precise' });
        expect(precise).toContain(`[${fmt(T0)} · 約 1 小時前] 安安: 早`);
        const coarse = formatCrossLineContext({ currentName: '小貝', sources: [src], formatDate: fmt, formatDay: () => '12月20日', awareness: 'coarse' });
        expect(coarse).toContain('[12月20日] 安安: 早');
        const none = formatCrossLineContext({ currentName: '小貝', sources: [src], formatDate: fmt, awareness: 'none' });
        expect(none).toContain('\n安安: 早');
        const frozen = formatCrossLineContext({ currentName: '小貝', sources: [{ ...src, frozen: true }], formatDate: fmt, awareness: 'precise' });
        expect(frozen).toContain('\n安安: 早');
        expect(formatCrossLineContext({ currentName: '小貝', sources: [], formatDate: fmt })).toBe('');
    });

    it('挑哪幾則：主動消息的隱藏提示不帶、一條線最多 CROSS_LINE_MAX_PER_LINE 則', () => {
        const msgs = Array.from({ length: CROSS_LINE_MAX_PER_LINE + 5 }, (_, i) => ({ id: i + 1, role: 'user', content: `${i}`, timestamp: T0 } as Message));
        msgs[msgs.length - 1] = { ...msgs[msgs.length - 1], metadata: { proactiveHint: true } } as Message;
        const picked = crossLineMessages(msgs, { hwm: 0, palaceOn: false });
        expect(picked.length).toBe(CROSS_LINE_MAX_PER_LINE);
        expect(picked.some(m => m.metadata?.proactiveHint)).toBe(false);
        expect(crossLineMessages(msgs, { hwm: msgs.length - 3, palaceOn: true }).map(m => m.id)).toEqual([msgs.length - 2, msgs.length - 1]);
    });
});
