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
