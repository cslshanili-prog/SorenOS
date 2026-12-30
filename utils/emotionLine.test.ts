/**
 * 情緒總結寫明是對誰（utils/emotionLine.ts，2026-12-30）。
 * Liora 回報：用身份 A、B 聊，「當前情緒底色」和總結裡都寫「他」「你感受到的ta」，分不清是對誰。
 * 心情照舊整個角色共用；認識好幾張卡時寫到人要寫名字、記下是跟誰聊完寫的、換卡時說一聲。
 */
import { describe, expect, it } from 'vitest';
import { DB } from './db';
import { lineView } from './chatLine';
import { ContextBuilder } from './context';
import { buildEmotionEvalPrompt } from './emotionEvalPrompt';
import { landEmotionOnCharacter, settleEmotionEval, type EmotionEvalResult } from './emotionApply';
import { profileForPersonaKey } from './userPersona';
import {
    emotionAboutNote, emotionEvalFromNote, emotionEvalPeopleRule, emotionFromAfterEdit, emotionFromFor,
    emotionLineNote, emotionPeopleRuleText, emotionTextSig, emotionWrittenKeys, emotionWrittenLabel, withEmotionLineNote,
} from './emotionLine';
import type { CharacterProfile, UserProfile } from '../types';

const T0 = Date.parse('2026-12-20T10:00:00+08:00');
const SUMMARY = '### 情緒底色\n我剛剛被說得有點委屈。而你感受到的「安安」：她其實也在逞強。';

const profile = (extra: Partial<UserProfile> = {}): UserProfile => ({
    name: '真名', avatar: '', bio: '',
    personas: [
        { id: 'pA', name: '安安', avatar: '' },
        { id: 'pB', name: '小貝', avatar: '' },
    ],
    ...extra,
} as unknown as UserProfile);

const charOf = (extra: Partial<CharacterProfile> = {}): CharacterProfile => ({
    id: 'em-1', name: '朱利安', avatar: '', description: '', systemPrompt: '', memories: [],
    primaryPersonaKey: 'pB', knownPersonaKeys: ['pB', 'pA'],
    emotionConfig: { enabled: true }, scheduleStyle: 'lifestyle',
    ...extra,
} as unknown as CharacterProfile);

/** 跟 A 那條線聊完寫的那份 */
const writtenByA = (extra: Partial<CharacterProfile> = {}) => charOf({
    buffInjection: SUMMARY, buffInjectionAt: T0, buffInjectionFrom: emotionFromFor(SUMMARY, ['pA']), ...extra,
});

describe('記下是跟誰聊完寫的', () => {
    it('簽名對得上才算數；別處改了總結就當不知道', () => {
        const char = writtenByA();
        expect(emotionWrittenKeys(char)).toEqual(['pA']);
        expect(emotionWrittenKeys({ ...char, buffInjection: '（夢留下的）有點悵然' })).toEqual([]);
        expect(emotionWrittenKeys({ ...char, buffInjection: `  ${SUMMARY}\n` })).toEqual(['pA']);
        expect(emotionWrittenKeys(charOf({ buffInjection: SUMMARY }))).toEqual([]);
        expect(emotionTextSig('abc')).not.toBe(emotionTextSig('abd'));
    });

    it('手改總結照舊記著是誰；清空就不記；不知道的照舊不知道', () => {
        const char = writtenByA();
        const edited = emotionFromAfterEdit(char, '改過的總結');
        expect(edited?.keys).toEqual(['pA']);
        expect(emotionWrittenKeys({ ...char, buffInjection: '改過的總結', buffInjectionFrom: edited })).toEqual(['pA']);
        expect(emotionFromAfterEdit(char, '')).toBeUndefined();
        expect(emotionFromAfterEdit(charOf({ buffInjection: SUMMARY }), '改過')).toBeUndefined();
    });

    it('評估落地：新總結記這次的卡、只改 buffs 留著原本的、清空了就不記', () => {
        const fresh: EmotionEvalResult = { changed: true, buffs: [], injection: '新的總結' } as any;
        const a = settleEmotionEval(fresh, {}, T0, ['pA'])!;
        expect(a.buffInjectionFrom).toEqual(emotionFromFor('新的總結', ['pA']));
        // buffs、injection 都沒拿到：不動（回 null，原本的總結和來源留著）
        expect(settleEmotionEval({ changed: true } as any, a, T0, ['pB'])).toBeNull();
        // 只搶救到 injection：換成新的、記這次的卡
        expect(settleEmotionEval({ changed: true, injection: '搶救的' } as any, a, T0, ['pB'])!.buffInjectionFrom?.keys).toEqual(['pB']);
        const cleared = settleEmotionEval({ changed: true, buffs: [] } as any, a, T0, ['pB'])!;
        expect(cleared.buffInjection).toBe('');
        expect(cleared.buffInjectionFrom).toBeUndefined();
        // 沒給 keys＝不知道
        expect(settleEmotionEval(fresh, {}, T0)!.buffInjectionFrom).toBeUndefined();
    });

    it('落庫照那條線記；廣播帶上來源', async () => {
        const base = charOf({ id: 'em-land' });
        await DB.saveUserProfile(profile());
        await DB.saveCharacter(base);
        const viewA = lineView(base, { charId: base.id, personaKey: 'pA' });
        const seen: any[] = [];
        const onEvt = (e: Event) => seen.push((e as CustomEvent).detail);
        const hasWindow = typeof window !== 'undefined';
        if (hasWindow) window.addEventListener('emotion-updated', onEvt);
        await landEmotionOnCharacter({ changed: true, buffs: [], injection: '跟安安吵了一架' } as any, viewA, { real: T0, now: T0, at: (ms: number) => ms } as any);
        if (hasWindow) window.removeEventListener('emotion-updated', onEvt);
        const saved = (await DB.getAllCharacters()).find(c => c.id === base.id)!;
        expect(emotionWrittenKeys(saved)).toEqual(['pA']);
        if (hasWindow) expect(seen[0]?.buffInjectionFrom?.keys).toEqual(['pA']);
    });
});

describe('換到別張卡聊時說一聲', () => {
    it('B 那邊的提示詞：總結是跟 A 聊完寫的、ta 是 A、帶不帶照性格', () => {
        const note = emotionLineNote(writtenByA(), profile());
        expect(note).toContain('這段情緒是你跟「安安」聊完寫的；現在跟你說話的是「小貝」');
        expect(note).toContain('都是對「安安」的，不是對「小貝」');
        expect(note).toContain('照你的性格和你們的關係');
    });

    it('A 那邊（就是寫的那張）、只認識一張卡、不知道是誰寫的：一個字都不加', () => {
        const char = writtenByA();
        const viewA = lineView(char, { charId: char.id, personaKey: 'pA' });
        expect(emotionLineNote(viewA, profile())).toBe('');
        expect(emotionLineNote(writtenByA({ knownPersonaKeys: ['pB'] }), profile())).toBe('');
        expect(emotionLineNote(charOf({ buffInjection: SUMMARY }), profile())).toBe('');
    });

    it('小號：認出是同一個人說「就是」；沒認出來照兩個人、不透露連結', () => {
        const link = { id: 'lk1', kind: 'alt' as const, a: 'pA', b: 'pB', createdAt: T0 };
        const known = writtenByA({ altKnowledge: { lk1: { state: 'known', since: T0 } } } as any);
        const note = emotionLineNote(known, profile({ personaLinks: [link] } as any));
        expect(note).toContain('你知道「安安」就是「小貝」');
        expect(note).not.toContain('不是對');
        const unknown = emotionLineNote(writtenByA(), profile({ personaLinks: [link] } as any));
        expect(unknown).toContain('不是對「小貝」');
        expect(unknown).not.toContain('就是');
        expect(unknown).not.toContain('身份');
    });

    it('放在情緒段標題下面；沒標題放最前面；沒有就原樣', () => {
        expect(withEmotionLineNote('### 情緒\n內容', '（註）')).toBe('### 情緒\n（註）\n內容');
        expect(withEmotionLineNote('內容', '（註）')).toBe('（註）\n內容');
        expect(withEmotionLineNote('### 情緒\n內容', '')).toBe('### 情緒\n內容');
        expect(withEmotionLineNote('', '（註）')).toBe('');
    });

    it('私聊易變段帶那一句（B 那條線）、A 那條線不帶', () => {
        const char = writtenByA();
        const p = profile();
        const fromB = ContextBuilder.buildVolatileCoreState(char, { timeOptions: { skipTimeAwareness: true }, profile: profileForPersonaKey(p, 'pB') });
        expect(fromB).toContain('這段情緒是你跟「安安」聊完寫的');
        const viewA = lineView(char, { charId: char.id, personaKey: 'pA' });
        const fromA = ContextBuilder.buildVolatileCoreState(viewA, { timeOptions: { skipTimeAwareness: true }, profile: profileForPersonaKey(p, 'pA') });
        expect(fromA).not.toContain('聊完寫的');
        expect(fromA).toContain('而你感受到的「安安」');
    });

    it('沒有人在跟它說話的場合只說是跟誰聊完寫的', () => {
        expect(emotionAboutNote(writtenByA(), profile())).toBe('（這段情緒是你跟「安安」聊完寫的，裡面的 ta 是「安安」。）');
        expect(emotionAboutNote(writtenByA({ knownPersonaKeys: ['pB'] }), profile())).toBe('');
    });
});

describe('情緒評估：寫到人一律寫名字', () => {
    it('認識好幾張卡才加；只認識一張的提示詞一字不差', () => {
        const single = charOf({ knownPersonaKeys: ['pB'], buffInjection: SUMMARY, buffInjectionFrom: emotionFromFor(SUMMARY, ['pA']) });
        const p = profileForPersonaKey(profile(), 'pB');
        const withRecord = buildEmotionEvalPrompt(single, p, 'SYS', [], true);
        const withoutRecord = buildEmotionEvalPrompt({ ...single, buffInjectionFrom: undefined }, p, 'SYS', [], true);
        expect(withRecord).toBe(withoutRecord);
        expect(withRecord).not.toContain('寫到人一律寫名字');
        expect(emotionEvalPeopleRule(single, '小貝')).toBe('');
    });

    it('B 那條線：規則寫「小貝」、看到總結是跟安安聊完寫的', () => {
        const prompt = buildEmotionEvalPrompt(writtenByA(), profileForPersonaKey(profile(), 'pB'), 'SYS', [], true);
        expect(prompt).toContain('## 寫到人一律寫名字');
        expect(prompt).toContain('而你感受到的「小貝」：');
        expect(prompt).toContain('上面這份情緒與總結是你跟「安安」聊完寫的');
        expect(prompt).toContain('對「安安」的感受還在就照樣寫明是對「安安」');
        // 規則在情緒規則前面、示例照舊
        expect(prompt.indexOf('寫到人一律寫名字')).toBeLessThan(prompt.indexOf('輸出格式示例'));
    });

    it('A 那條線自己寫的：只有點名規則，沒有換卡那句', () => {
        const char = writtenByA();
        const viewA = lineView(char, { charId: char.id, personaKey: 'pA' });
        const prompt = buildEmotionEvalPrompt(viewA, profileForPersonaKey(profile(), 'pA'), 'SYS', [], true);
        expect(prompt).toContain('而你感受到的「安安」：');
        expect(prompt).not.toContain('聊完寫的');
        expect(emotionEvalFromNote(viewA, profile())).toBe('');
    });

    it('好幾個你同場：照人分開寫', () => {
        const rule = emotionPeopleRuleText('安安、小貝');
        expect(rule).toContain('寫到誰就寫誰的名字');
        expect(rule).toContain('而你感受到的「安安」：、而你感受到的「小貝」：');
    });
});

describe('畫面標示', () => {
    it('認識好幾張卡、知道是誰寫的才標', () => {
        expect(emotionWrittenLabel(writtenByA(), profile())).toBe('跟「安安」聊完寫的');
        expect(emotionWrittenLabel(writtenByA({ knownPersonaKeys: ['pB'] }), profile())).toBe('');
        expect(emotionWrittenLabel(charOf({ buffInjection: SUMMARY }), profile())).toBe('');
        expect(emotionWrittenLabel(writtenByA(), null)).toBe('');
    });
});
