/**
 * 角色在別處聊過的（utils/otherChatsContext.ts，2026-12-24）：見面、電話、群聊讀的跟私聊同一份。
 * 近期群聊那段只有「在哪裡被問起」兩個詞照場合換；角色私聊那段一字不差。
 */
import { describe, expect, it } from 'vitest';
import { DB } from './db';
import { setCharNameRegistry } from './charNameRegistry';
import { ChatPrompts } from './chatPrompts';
import { loadRecentGroupContext } from './recentGroupContext';
import { loadOtherChats, otherChatsText } from './otherChatsContext';
import { pairLineId } from './pairLine';
import { buildGroupMemberBlock, type GroupPromptEnv } from './groupChat/requestBuild';

const charA = { id: 'oc-a', name: '阿一' } as any;
const user = { name: '條條' } as any;
const groups = [{ id: 'g-oc', name: '深夜茶話會', members: ['oc-a', 'oc-b'] }] as any;

describe('別處聊過的', () => {
    it('近期群聊：見面、電話照場合換詞，其餘跟私聊一字不差', async () => {
        setCharNameRegistry([{ id: 'oc-a', name: '阿一' }, { id: 'oc-b', name: '阿二' }]);
        await DB.saveMessage({ charId: 'user', groupId: 'g-oc', role: 'user', type: 'text', content: '誰明天去送機' } as any);
        await DB.saveMessage({ charId: 'oc-b', groupId: 'g-oc', role: 'assistant', type: 'text', content: '阿一去' } as any);

        const chat = await loadRecentGroupContext({ char: charA, userProfile: user, groups });
        const date = await loadRecentGroupContext({ char: charA, userProfile: user, groups, scene: 'date' });
        const call = await loadRecentGroupContext({ char: charA, userProfile: user, groups, scene: 'call' });
        expect(chat).toContain('私聊裡對方問起');
        expect(date).toContain('見面時對方問起');
        expect(call).toContain('電話裡對方問起');
        expect(date.replace('見面時', '私聊裡')).toBe(chat);
        expect(call.replace('電話裡', '私聊裡')).toBe(chat);

        // 私聊那份還是同一個函式出來的（沒有因為抽出來變了字）
        const parts = await ChatPrompts.buildSystemPromptParts(charA, user, groups, [], [], []);
        expect(parts.volatileState).toContain(chat);
    });

    it('loadOtherChats：不在任何群就不讀群；pairOnly 只要角色私聊；接起來群在前', async () => {
        const lone = { id: 'oc-lone', name: '獨行' } as any;
        const blocks = await loadOtherChats(lone, user, { scene: 'date', groups });
        expect(blocks).toEqual({ pair: '', group: '' });
        const onlyPair = await loadOtherChats(charA, user, { scene: 'call', groups, pairOnly: true });
        expect(onlyPair.group).toBe('');
        const both = await loadOtherChats(charA, user, { scene: 'date', groups });
        expect(both.group).toContain('見面時對方問起');
        expect(otherChatsText({ group: 'G', pair: 'P' })).toBe('GP');
        expect(otherChatsText(null)).toBe('');
    });

    it('角色私聊（配角交代的事）：見面、電話、群聊成員都看得到（Liora 回報：見面裡說沒人告訴他）', async () => {
        const kane = { id: 'oc-k', name: '凱恩' } as any;
        const lin = { id: 'oc-l', name: '林小姐' } as any;
        setCharNameRegistry([kane, lin]);
        const pairId = pairLineId(kane.id, lin.id);
        await DB.saveMessage({ charId: pairId, role: 'assistant', type: 'text', content: '明天記得去機場送她', timestamp: Date.now() - 3600_000, metadata: { pairSpeakerId: lin.id } } as any);
        await DB.saveMessage({ charId: pairId, role: 'assistant', type: 'text', content: '知道了', timestamp: Date.now() - 3500_000, metadata: { pairSpeakerId: kane.id } } as any);

        const date = await loadOtherChats(kane, user, { scene: 'date', groups: [] });
        expect(date.pair).toContain('用戶不在場');
        expect(date.pair).toContain('林小姐: 明天記得去機場送她');
        expect(date.pair).toContain('你（凱恩）: 知道了');
        const call = await loadOtherChats(kane, user, { scene: 'call', groups: [] });
        expect(call.pair).toBe(date.pair);

        const group = { id: 'g-pair', name: '學生會', members: [kane.id, lin.id] } as any;
        const env: GroupPromptEnv = {
            group, characters: [kane, lin], profileBase: user, groupUserProfile: user, groupPersonaKey: '__real__',
            presentKeys: ['__real__'], personaLinesEnabled: false, virtualTime: { hours: 20, minutes: 0 }, totalMsgCount: 0,
            emojis: [], categories: [], inspect: true,
        } as GroupPromptEnv;
        const shared = { worldviewIsShared: false, sharedWorldbookIds: new Set<string>() } as any;
        const block = await buildGroupMemberBlock(env, kane, [], shared);
        expect(block.pairContext).toContain('林小姐: 明天記得去機場送她');
        expect(block.text).toContain(block.pairContext);
        // 沒有角色私聊的成員那段是空的
        const loner = { id: 'oc-z', name: '路人' } as any;
        setCharNameRegistry([kane, lin, loner]);
        const none = await buildGroupMemberBlock({ ...env, characters: [kane, lin, loner] }, loner, [], shared);
        expect(none.pairContext).toBe('');
    });
});
