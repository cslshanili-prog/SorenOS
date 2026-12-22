/**
 * 情緒評估提示詞的快照（2026-12-18 從 hooks/useChatAI.ts 搬出來、拆出共用的規則段落給見面多人評估用）。
 * 一個角色那份送出去的字不能變：私聊、主動消息、見面一對一、即時對話的佔位版都吃它。
 */
import { describe, expect, it } from 'vitest';
import type { CharacterProfile, UserProfile } from '../types';
import { buildEmotionEvalPrompt } from './emotionEvalPrompt';

const NOW = Date.UTC(2026, 11, 18, 12, 0, 0);
const time = { real: NOW, now: NOW, at: (ms: number) => ms };

const user = { name: 'Liora' } as UserProfile;
const life = {
    id: 'c1', name: '阿澈', scheduleStyle: 'lifestyle',
    activeBuffs: [{ id: 'b1', name: 'calm', label: '安心', intensity: 2, emoji: '🌿', color: '#22c55e', description: '剛吃完飯', since: NOW - 3 * 3600_000 }],
    buffInjection: '### [當前情緒底色]\\n安心',
} as unknown as CharacterProfile;
const mind = { id: 'c2', name: '小雨', scheduleStyle: 'mindful', activeBuffs: [] } as unknown as CharacterProfile;
const history = [
    { role: 'user', content: '今天好累' },
    { role: 'assistant', content: [{ type: 'text', text: '那先坐一下' }, { type: 'image_url', image_url: { url: 'x' } }] },
    { role: 'system', content: '（時間過了一小時）' },
];

describe('情緒評估提示詞（一個角色那份一字不差）', () => {
    it('生活系、有情緒、帶上下文與小屋動態', () => {
        expect(buildEmotionEvalPrompt(life, user, '系統提示', history, true, '\n\n## 小屋動態', time)).toMatchSnapshot();
    });
    it('意識系、沒有情緒、即時對話的佔位版', () => {
        expect(buildEmotionEvalPrompt(mind, user, '系統提示', history, false, '', time)).toMatchSnapshot();
    });
});

// 2026-12-23 Liora：見面跳到隔天早上，情緒總結還寫著前一晚 23:38——評估每輪回「沒有變化」，總結就一直沒改
describe('時間跳過之後一定重寫情緒總結', () => {
    const H = 3600_000;
    const wall = (text: string) => new Date(`${text}:00+08:00`).getTime();
    const taipei = { ...life, customTimezoneEnabled: true, customTimezone: 'Asia/Taipei', buffInjectionAt: NOW - 2 * H } as unknown as CharacterProfile;
    // 故事時鐘靜止：總結寫的時候是 12/5 23:38，之後跳到 12/6 10:18
    const frozen = (now: number) => ({ real: NOW, now, at: (ms: number) => (ms < NOW - H ? wall('2026-12-05T23:38') : now), story: true, frozen: true });

    it('跳過半小時以上：帶「這次一定要 changed: true」，寫出上次與現在的故事時間', () => {
        const prompt = buildEmotionEvalPrompt(taipei, user, '系統提示', history, true, '', frozen(wall('2026-12-06T10:18')));
        expect(prompt).toContain('⏩ 時間跳過了：上一次寫情緒總結時，故事裡是 2026-12-05 23:38 週六；現在是 2026-12-06 10:18 週日，中間跳過了約 11 小時。這次一定要 changed: true');
    });
    it('跳得少、照現實走、不知道總結哪時寫的：一字不差', () => {
        const base = buildEmotionEvalPrompt({ ...taipei, buffInjectionAt: undefined } as CharacterProfile, user, '系統提示', history, true, '', time);
        expect(buildEmotionEvalPrompt(taipei, user, '系統提示', history, true, '', frozen(wall('2026-12-05T23:58')))).not.toContain('⏩');
        expect(buildEmotionEvalPrompt(taipei, user, '系統提示', history, true, '', time)).toBe(base);
        expect(buildEmotionEvalPrompt({ ...taipei, buffInjectionAt: undefined } as CharacterProfile, user, '系統提示', history, true, '', frozen(wall('2026-12-06T10:18')))).not.toContain('⏩');
    });
});
