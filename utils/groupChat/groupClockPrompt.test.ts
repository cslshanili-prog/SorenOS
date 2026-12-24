/**
 * 群聊時間接進提示詞（2026-12-24，Liora：群聊還沒接上自訂時間）。
 * 沒設時間（成員也都照現實）時群頭、歷史、成員檔案一字不差；設了就照群的故事時鐘寫。
 */
import { describe, expect, it } from 'vitest';
import type { CharacterProfile, GroupProfile, Message, UserProfile } from '../../types';
import { buildGroupDirectorRequest, buildGroupHistory, buildGroupSystemHeader, groupHistoryUserLabel, type GroupPromptEnv } from './requestBuild';
import { buildGroupHistoryBlock } from './prompts';
import { buildMemberTimeline } from './timeline';
import { buildGroupTopicPrompt } from './topicBoxes';
import { groupClockForGroup, groupTopicTimeLabel } from './groupClock';
import { wallClockToTimestamp } from '../timezone';

const TZ = 'Asia/Taipei';
const NOW = 1_765_000_000_000; // 2025-12-06 13:46 台北
const user = { name: '小林', timezone: TZ } as UserProfile;
const members = [
    { id: 'gt-a', name: '阿澈' },
    { id: 'gt-b', name: '小雨' },
] as CharacterProfile[];
const baseGroup = { id: 'grp-time', name: '週末小組', members: ['gt-a', 'gt-b'] } as GroupProfile;
const env = (group: GroupProfile, chars: CharacterProfile[] = members): GroupPromptEnv => ({
    group, characters: chars.map(m => ({ ...m })), profileBase: user, groupUserProfile: user, groupPersonaKey: '__real__',
    presentKeys: ['__real__'], personaLinesEnabled: false, virtualTime: { hours: 20, minutes: 5 }, totalMsgCount: 2,
    emojis: [], categories: [], now: NOW,
});
const msgs = [
    { id: 11, charId: 'gt-a', groupId: 'grp-time', role: 'assistant', type: 'text', content: '明天幾點？', timestamp: NOW - 4 * 3600_000 },
    { id: 12, charId: 'user', groupId: 'grp-time', role: 'user', type: 'text', content: '八點吧', timestamp: NOW - 10 * 60_000 },
] as Message[];
/** 群自己設了：故事從 12/6 19:00 起，現實 29 分鐘前開始流 */
const ownTime = (flow: 'flowing' | 'frozen' = 'flowing'): GroupProfile => ({
    ...baseGroup, timeFrom: 'own',
    time: { source: 'custom', flow, customStart: '2026-12-06T19:00', anchorAt: NOW - 29 * 60_000 },
});

describe('群頭', () => {
    it('沒有時鐘：照舊寫「當前系統時間」＋時間流逝感知（裝置當天＋virtualTime 的時分）', () => {
        const { header } = buildGroupSystemHeader(env(baseGroup), msgs, members);
        const d = new Date(NOW);
        const week = ['週日', '週一', '週二', '週三', '週四', '週五', '週六'][d.getDay()];
        expect(header).toContain(`當前系統時間: ${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${week} 20:05\n時間流逝感知: `);
        expect(header).not.toContain('群裡現在是');
    });

    it('群自己設了時間：寫故事裡現在幾點、那句提醒，隔了多久照故事時間算', () => {
        const { header } = buildGroupSystemHeader(env(ownTime()), msgs, members);
        expect(header).toContain('群裡現在是: 2026年12月6日 週日 19:29。這是故事裡的時間，跟現實不同');
        expect(header).toContain('時間流逝感知: ');
        expect(header).not.toContain('當前系統時間');
        expect(header).not.toContain('20:05');
    });

    it('時間停著：不寫「時間流逝感知」', () => {
        const { header } = buildGroupSystemHeader(env(ownTime('frozen')), msgs, members);
        expect(header).toContain('群裡現在是: 2026年12月6日 週日 19:00');
        expect(header).toContain('時間停在這一刻');
        expect(header).not.toContain('時間流逝感知');
    });

    it('自動：跟著有設時間的成員那條線，寫出跟著誰', () => {
        const chars = [
            { ...members[0], primaryPersonaKey: '__real__', chatTime: { source: 'custom', flow: 'flowing', customStart: '2026-12-04T22:00', anchorAt: NOW } },
            { ...members[1], primaryPersonaKey: '__real__' },
        ] as CharacterProfile[];
        const { header } = buildGroupSystemHeader(env(baseGroup, chars), msgs, chars);
        expect(header).toContain('群裡現在是: 2026年12月4日 週五 22:00（跟著阿澈那邊的時間）');
    });
});

describe('群裡的記錄', () => {
    it('沒有時鐘：跟直接呼叫 buildGroupHistoryBlock 一字不差', () => {
        const e = env(baseGroup);
        const viaEnv = buildGroupHistory(e, msgs, false);
        const direct = buildGroupHistoryBlock(msgs, e.characters, e.emojis, user.name, 3, { useVisionDescriptions: false, userLabel: groupHistoryUserLabel(e) });
        expect(viaEnv.text).toBe(direct.text);
    });

    it('有時鐘：「多久以前」照故事時間；停著就不標、不插隔了多久', () => {
        const older = [{ ...msgs[0], timestamp: NOW - 2 * 86400_000 }, msgs[1]] as Message[];
        const real = buildGroupHistoryBlock(older, members, [], '用戶');
        expect(real.text).toContain('這裡隔了');
        const at = (ts: number) => ts + 365 * 86400_000;
        const flowing = buildGroupHistoryBlock(older, members, [], '用戶', 3, { time: { at, now: at(NOW), frozen: false } });
        expect(flowing.text).toContain('這裡隔了');
        expect(flowing.text).toContain('約 10 分鐘前');
        const frozen = buildGroupHistoryBlock(older, members, [], '用戶', 3, { time: { at: () => NOW, now: NOW, frozen: true } });
        expect(frozen.text).not.toContain('這裡隔了');
        expect(frozen.text).not.toMatch(/\[[^\]]*前\]/);
    });
});

describe('成員的時間線', () => {
    it('給了 stampOf 照它標，回空字串就不標', () => {
        const text = buildMemberTimeline({
            privateMsgs: [{ id: 1, charId: 'gt-a', role: 'user', type: 'text', content: '私下說', timestamp: 100 } as Message],
            groupMsgs: [{ id: 2, charId: 'gt-a', groupId: 'g', role: 'assistant', type: 'text', content: '群裡說', timestamp: 200 } as Message],
            cap: 10, resolveSpeaker: () => '我',
            stampOf: (_m, isGroup) => (isGroup ? '' : '2026-12-06 19:00 · 約 1 小時前'),
        });
        expect(text).toContain('[私聊][2026-12-06 19:00 · 約 1 小時前] 用戶: 私下說');
        expect(text).toContain('[群聊] 我: 群裡說');
    });

    it('導演模式整串：成員檔案裡的「現在」照群的時鐘', async () => {
        const e = env(ownTime());
        const history = buildGroupHistory(e, msgs, false);
        const { messages } = await buildGroupDirectorRequest(e, { currentMsgs: msgs, history });
        const all = messages.map(m => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content))).join('\n');
        expect(all).toContain('2026');
        expect(all).toContain('19:29');
        // 群裡的記錄照故事時間：最後一則是故事裡 10 分鐘前
        expect(all).toContain('[群聊][2026-12-06 19:19 · 約 10 分鐘前]');
    });
});

describe('話題盒原文與近期群聊的時間', () => {
    it('沒給 timeLabel 照現實寫；給了照群的時鐘，停著不標', () => {
        const real = buildGroupTopicPrompt(baseGroup, msgs, members, '小林');
        expect(real).toMatch(/\[\d{2}\/\d{2}[ ,]+\d{2}:\d{2}\] 阿澈: 明天幾點？/);
        const gc = groupClockForGroup(ownTime(), members, user, NOW)!;
        const story = buildGroupTopicPrompt(baseGroup, msgs, members, '小林', undefined, '', groupTopicTimeLabel(gc));
        expect(story).toContain('[2026-12-06 19:19] 小林: 八點吧');
        const frozen = groupClockForGroup(ownTime('frozen'), members, user, NOW)!;
        const none = buildGroupTopicPrompt(baseGroup, msgs, members, '小林', undefined, '', groupTopicTimeLabel(frozen));
        expect(none).toContain('\n小林: 八點吧');
    });

    it('群的時鐘照你那張卡的所在地：自定義的牆上時間對得回去', () => {
        const gc = groupClockForGroup(ownTime(), members, user, NOW)!;
        expect(gc.clock.now).toBe(wallClockToTimestamp('2026-12-06T19:29', TZ));
    });
});
