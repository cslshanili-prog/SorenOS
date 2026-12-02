import { describe, expect, it } from 'vitest';
import { actionDisplayText, actionLanguage, actionSegments, buildActionNote, isActionOnly, splitActionChunks, splitLeadingAction } from './chatAction';
import { buildChatLanguagePrompt, needsPostTranslation, resolveChatLanguage } from './chatLanguage';
import { sanitizeIntoSegments } from './sanitize';

describe('動作描寫', () => {
    it('整則只有括號動作才算', () => {
        expect(isActionOnly('（揉了揉眼睛）')).toBe(true);
        expect(isActionOnly(' (stretches) ')).toBe(true);
        expect(isActionOnly('（揉了揉眼睛）剛睡醒')).toBe(false);
        expect(isActionOnly('剛睡醒（笑）')).toBe(false);
        expect(isActionOnly('（揉眼睛）\n%%BILINGUAL%%\n(rubs eyes)')).toBe(false);
    });

    it('顯示文字：普通與雙語', () => {
        expect(actionDisplayText('（打了個哈欠）')).toBe('（打了個哈欠）');
        expect(actionDisplayText('好啊')).toBeNull();
        // 模型還是包了翻譯：原文是動作就顯示讀得懂的那一半
        expect(actionDisplayText('(yawns)\n%%BILINGUAL%%\n（打了個哈欠）')).toBe('（打了個哈欠）');
        expect(actionDisplayText('Hello\n%%BILINGUAL%%\n你好')).toBeNull();
    });

    it('台詞前面黏著動作才拆，條列和半形不拆', () => {
        expect(splitLeadingAction('（揉了揉眼睛）剛睡醒')).toEqual({ action: '（揉了揉眼睛）', rest: '剛睡醒' });
        expect(splitLeadingAction('（1）買牛奶')).toBeNull();
        expect(splitLeadingAction('（一）先這樣')).toBeNull();
        expect(splitLeadingAction('(1) buy milk')).toBeNull();
        expect(splitLeadingAction('剛睡醒（笑）')).toBeNull();
        expect(splitLeadingAction('（揉眼睛）')).toBeNull();
    });

    it('存之前把黏著的拆成兩則', () => {
        expect(splitActionChunks(['（揉了揉眼睛）剛睡醒', '你呢？'])).toEqual(['（揉了揉眼睛）', '剛睡醒', '你呢？']);
        expect(splitActionChunks(['好啊'])).toEqual(['好啊']);
    });

    it('worker 分段也照同一個規則拆', () => {
        const segs = sanitizeIntoSegments('（揉了揉眼睛）剛睡醒\n你呢？');
        expect(segs.map(s => s.raw)).toEqual(['（揉了揉眼睛）', '剛睡醒', '你呢？']);
    });

    it('多行訊息拆成動作／台詞段', () => {
        expect(actionSegments('（伸懶腰）\n好累\n今天好忙\n（揉眼睛）晚安')).toEqual([
            { kind: 'action', text: '（伸懶腰）' },
            { kind: 'speech', text: '好累\n今天好忙' },
            { kind: 'action', text: '（揉眼睛）' },
            { kind: 'speech', text: '晚安' },
        ]);
        expect(actionSegments('就一句')).toEqual([{ kind: 'speech', text: '就一句' }]);
    });

    it('語言：翻譯成優先，沒設就繁體中文', () => {
        expect(actionLanguage(undefined)).toBe('繁體中文');
        expect(actionLanguage({ translateTo: '日本語' } as any)).toBe(actionLanguage({ translateTo: '日本語' } as any));
        expect(buildActionNote('繁體中文')).toContain('一律用繁體中文寫');
        expect(buildActionNote()).not.toContain('一律用');
        expect(buildActionNote()).toContain('單獨寫一行');
    });

    it('整則動作不送去翻譯', () => {
        expect(needsPostTranslation('（揉了揉眼睛）')).toBe(false);
        expect(needsPostTranslation('剛睡醒')).toBe(true);
    });

    it('雙語規則只在開了動作描寫時多一行', () => {
        const r = resolveChatLanguage({ speak: '日本語', translateTo: '繁體中文', translator: 'chat' } as any);
        const off = buildChatLanguagePrompt(r);
        const on = buildChatLanguagePrompt(r, { actions: true });
        if (r.inlineTranslate) {
            expect(off).not.toContain('動作描寫');
            expect(on).toContain('動作描寫（整行用全形括號包起來的那種）不翻譯');
        } else {
            expect(on).toBe(off);
        }
    });
});
