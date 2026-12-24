import { describe, expect, it } from 'vitest';
import { buildMeetingPresetPayload } from './meetingPresetSession';
import { ContextBuilder, CORE_SECTION_ORDER } from './context';
import type { CharacterProfile, Message, UserProfile } from '../types';
import type { MeetingPresetDoc } from './meetingPreset/types';
import { setGlobalWorldbooks } from './globalWorldbooks';

const char = {
    id: 'c1', name: '凱恩', avatar: '', description: '會長', systemPrompt: '你是凱恩。', memories: [],
    worldview: '學園都市', dateVoiceEnabled: true,
    mountedWorldbooks: [{ id: 'w1', title: '前', content: '世界書在前', position: 0, constant: true }, { id: 'w2', title: '深', content: '深度條目', position: 4, depth: 0, constant: true }],
} as unknown as CharacterProfile;
const user = { name: '小雨', bio: '學生' } as UserProfile;
const msg = (id: number, role: 'user' | 'assistant', content: string): Message => ({ id, charId: 'c1', role, type: 'text', content, timestamp: id, metadata: { source: 'date' } } as Message);

const doc: MeetingPresetDoc = {
    schema: 'soren.meeting-preset', version: 1, name: 't', generation: { temperature: 1.2 }, regexScripts: [], groups: [], globalVars: {},
    prompts: [
        { id: 'main', name: 'main', enabled: true, role: 'system', content: '主提示：{{char}}' },
        { id: 'worldInfoBefore', name: 'wb', enabled: true, role: 'system', content: '', slot: 'worldInfoBefore' },
        { id: 'charDescription', name: 'cd', enabled: true, role: 'system', content: '', slot: 'charDescription' },
        { id: 'personaDescription', name: 'pd', enabled: true, role: 'system', content: '', slot: 'personaDescription' },
        { id: 'chatHistory', name: 'h', enabled: true, role: 'system', content: '', slot: 'chatHistory' },
    ],
};

describe('buildMeetingPresetPayload', () => {
    it('Soren 的各段照佔位放，沒放的補在聊天記錄前；世界書深度條目插進對話', async () => {
        const { messages, generation } = await buildMeetingPresetPayload({
            preset: doc, char, userProfile: user, emojis: [], userText: '「你好」',
            allMsgs: [msg(1, 'assistant', '他抬頭。'), msg(2, 'user', '「你好」')],
        });
        expect(generation).toEqual({ temperature: 1.2 });
        expect(messages[0]).toEqual({ role: 'system', content: '主提示：凱恩' });
        expect(messages[1].content).toContain('世界書在前');
        expect(messages[2].content).toContain('你是凱恩。');
        expect(messages[3].content).toContain('### 互動對象 (User)');
        // 記憶、語氣標籤沒有佔位 → 補在聊天記錄前
        const voiceAt = messages.findIndex(m => m.content.includes('台詞的語氣標籤'));
        // 歷史照 Soren 的格式帶時間和來源標記（同內建模式）
        const historyAt = messages.findIndex(m => m.role === 'assistant' && m.content.endsWith('[約會] 他抬頭。'));
        expect(voiceAt).toBeGreaterThan(3);
        expect(voiceAt).toBeLessThan(historyAt);
        expect(messages.slice(-2)).toEqual([{ role: 'user', content: '「你好」' }, { role: 'system', content: '深度條目' }]);
        // 內建模式的格式規則不帶
        expect(messages.some(m => m.content.includes('散文敘事') || m.content.includes('表達底線'))).toBe(false);
    });
});

describe('自訂預設的見面：世界書關鍵詞、固定台詞、別處聊過的（2026-12-24）', () => {
    const withMemory: MeetingPresetDoc = { ...doc, prompts: [...doc.prompts, { id: 'memory', name: 'm', enabled: true, role: 'system', content: '', slot: 'memory' }] };

    it('全局啟用的世界書也照前幾輪的見面原文掃關鍵詞（不只看這一輪）', async () => {
        // position 0＝角色設定前（這份預設放了 worldInfoBefore 那格）
        setGlobalWorldbooks([{ id: 'g1', title: '鐘樓', content: '共用的鐘樓設定', category: '共用', global: true, constant: false, key: ['鐘樓'], scanDepth: 4, position: 0 } as any]);
        try {
            const { messages } = await buildMeetingPresetPayload({
                preset: doc, char, userProfile: user, emojis: [], userText: '「走吧」',
                allMsgs: [msg(1, 'assistant', '他望向遠處的鐘樓。'), msg(2, 'user', '「走吧」')],
            });
            expect(messages.map(m => m.content).join('\n')).toContain('共用的鐘樓設定');
            const miss = await buildMeetingPresetPayload({
                preset: doc, char, userProfile: user, emojis: [], userText: '「走吧」',
                allMsgs: [msg(1, 'assistant', '他抬頭。'), msg(2, 'user', '「走吧」')],
            });
            expect(miss.messages.map(m => m.content).join('\n')).not.toContain('共用的鐘樓設定');
        } finally {
            setGlobalWorldbooks([]);
        }
    });

    it('固定台詞只送一份（角色塊不再放）', async () => {
        const fixed = { ...char, fixedLines: [{ id: 'f1', trigger: '晚安', reply: '晚安，明天見。' }] } as CharacterProfile;
        const { messages } = await buildMeetingPresetPayload({
            preset: { ...doc, prompts: [...doc.prompts, { id: 'soren', name: 's', enabled: true, role: 'system', content: '', slot: 'soren' }] },
            char: fixed, userProfile: user, emojis: [], userText: '「晚安」',
            allMsgs: [msg(1, 'assistant', '他抬頭。'), msg(2, 'user', '「晚安」')],
        });
        expect(messages.map(m => m.content).join('\n').split('「晚安，明天見。」').length - 1).toBe(1);
    });

    it('別處聊過的放在記憶那格；沒給一字不差', async () => {
        const input = { preset: withMemory, char, userProfile: user, emojis: [], userText: '「你好」', allMsgs: [msg(1, 'assistant', '他抬頭。'), msg(2, 'user', '「你好」')] };
        const none = await buildMeetingPresetPayload(input);
        const empty = await buildMeetingPresetPayload({ ...input, otherChats: '' });
        expect(empty.messages).toEqual(none.messages);
        const withOthers = await buildMeetingPresetPayload({ ...input, otherChats: '\n### 【你私下跟別人聊的 · 用戶不在場】\n小林：明天記得去機場送小雨\n' });
        const memory = withOthers.messages.find(m => m.content.includes('明天記得去機場送小雨'));
        expect(memory?.role).toBe('system');
    });
});

describe('ContextBuilder.buildCoreSections', () => {
    it('buildCoreContext 就是各段照順序接起來', () => {
        const sections = ContextBuilder.buildCoreSections(char, user, true);
        expect(ContextBuilder.buildCoreContext(char, user, true)).toBe(CORE_SECTION_ORDER.map(key => sections[key]).join(''));
    });
});
