import { describe, expect, it } from 'vitest';
import {
    buildSendPhotoPrompt,
    charPhotoSendOn,
    extractSendPhotoCommands,
    libraryPhotoGuide,
    parseSendPhotoBody,
    photoRefsOf,
    photoReferenceNote,
    sendPhotoActionLine,
} from './sendPhoto';
import { FEATURE_OFF } from './imageStyle';

describe('現拍標籤：描述、照著、有你', () => {
    it('只有描述：跟以前一樣', () => {
        expect(parseSendPhotoBody('窗邊的貓')).toEqual({ description: '窗邊的貓', refCodes: [], withUser: false });
    });

    it('照著編號（半形全形冒號、#、大小寫、逗號頓號），最多兩張', () => {
        expect(parseSendPhotoBody('牆上裱好的合照|照著:A1B2').refCodes).toEqual(['a1b2']);
        expect(parseSendPhotoBody('牆上裱好的合照｜照著：#a1b2、c3d4，e5f6').refCodes).toEqual(['a1b2', 'c3d4']);
        expect(parseSendPhotoBody('同一家咖啡廳|參考:zz99').refCodes).toEqual(['zz99']);
    });

    it('有你', () => {
        const parsed = parseSendPhotoBody('海邊的合照，我們都在笑|有你');
        expect(parsed).toEqual({ description: '海邊的合照，我們都在笑', refCodes: [], withUser: true });
        expect(parseSendPhotoBody('牆上的合照|照著:a1b2|有你')).toEqual({ description: '牆上的合照', refCodes: ['a1b2'], withUser: true });
    });

    it('認不出來的段落接回描述，不把角色寫的字丟掉；沒冒號的「照著」是描述', () => {
        expect(parseSendPhotoBody('窗邊|夕陽').description).toBe('窗邊，夕陽');
        expect(parseSendPhotoBody('對鏡自拍|照著鏡子比耶').description).toBe('對鏡自拍，照著鏡子比耶');
        // 編號亂寫的不算數
        expect(parseSendPhotoBody('牆上的合照|照著:那張合照').refCodes).toEqual([]);
    });

    it('從正文剝掉、好幾個都找到；舊寫法照舊', () => {
        const out = extractSendPhotoCommands('裱好了！\n[[ACTION:SEND_PHOTO|客廳牆上的合照|照著:a1b2]]\n你看\n[[ACTION：SEND_PHOTO｜窗邊的貓]]');
        expect(out.content).toBe('裱好了！\n\n你看');
        expect(out.commands.map(c => [c.description, c.refCodes, c.withUser])).toEqual([
            ['客廳牆上的合照', ['a1b2'], false],
            ['窗邊的貓', [], false],
        ]);
        expect(extractSendPhotoCommands('給你看張照片\n[[ACTION:SEND_PHOTO|窗邊的貓]]').content).toBe('給你看張照片');
        expect(extractSendPhotoCommands('沒有標籤').content).toBe('沒有標籤');
    });
});

describe('能不能現拍', () => {
    it('總開關、角色自主發圖、API、聊天照片那一處都要', () => {
        const ok = { charImageGenEnabled: true, charImageSendEnabled: true, baseUrl: 'https://x.test/v1', model: 'm' };
        expect(charPhotoSendOn(ok)).toBe(true);
        expect(charPhotoSendOn({ ...ok, charImageSendEnabled: false })).toBe(false);
        expect(charPhotoSendOn({ ...ok, model: '' })).toBe(false);
        expect(charPhotoSendOn({ ...ok, featureStyles: { chatPhoto: FEATURE_OFF } } as never)).toBe(false);
        expect(charPhotoSendOn(undefined)).toBe(false);
    });
});

describe('metadata.photoRefs', () => {
    it('讀得回來、壞掉的當沒有、最多兩張', () => {
        expect(photoRefsOf({ photoRefs: { libraryImageIds: ['a', 'b', 'c'], withUser: true } })).toEqual({ libraryImageIds: ['a', 'b'], withUser: true });
        expect(photoRefsOf({ photoRefs: { libraryImageIds: [1, ''], withUser: 'yes' } })).toBeUndefined();
        expect(photoRefsOf({})).toBeUndefined();
        expect(photoRefsOf(undefined)).toBeUndefined();
    });
});

describe('教角色的那幾句', () => {
    it('有資料庫時講清楚現拍還是傳現成的、說了要拍就真的拍、有你', () => {
        const line = sendPhotoActionLine('小星', { library: true });
        expect(line).toContain('[[ACTION:SEND_PHOTO|畫面描述]]');
        expect(line).toContain('|有你');
        expect(line).toContain('把東西裱好掛上牆');
        expect(line).toContain('就算畫面裡要出現一張以前的照片，也是現拍一張新的');
        expect(line).toContain('「那張照片本身」');
        expect(line).toContain('就在同一則裡真的拍');
        expect(line).toContain('給小星看');
    });

    it('沒有資料庫的路不提現成的', () => {
        const line = sendPhotoActionLine('小星', { library: false });
        expect(line).not.toContain('現成');
        expect(line).toContain('就在同一則裡真的拍');
    });

    it('資料庫那段：能現拍才教照著；不能現拍時照舊', () => {
        expect(libraryPhotoGuide('小星', true)).toContain('|照著:編號');
        expect(libraryPhotoGuide('小星', true)).toContain('SEND_SAVED_PHOTO');
        expect(libraryPhotoGuide('小星', false)).toBe('（這些是你手機裡現有的照片，你知道每張拍的是什麼。想給小星看哪張，就單獨起一行輸出 `[[ACTION:SEND_SAVED_PHOTO|編號]]`，那張照片會原樣傳過去，不用再描述畫面。聊到相關的事再自然地用，剛傳過的別重複傳。）');
    });
});

describe('生圖提示詞與參考圖說明', () => {
    it('有你：寫清楚「我」「你」是誰、兩個人的特徵', () => {
        const prompt = buildSendPhotoPrompt({
            description: '我們在海邊的合照', charName: 'Julian', charAppearance: '黑髮、灰眼',
            user: { name: '小星', appearance: '短髮', gender: '女' }, photos: [],
        });
        expect(prompt).toBe('我們在海邊的合照\n（描述裡的「我」是Julian，「你」是小星。畫面裡出現誰照描述，描述沒提到的人別畫進來。）\nJulian的特徵：黑髮、灰眼\n小星的特徵：女性；短髮');
    });

    it('照著照片：只有角色時特徵照舊寫法，多一句照片照參考圖', () => {
        expect(buildSendPhotoPrompt({ description: '客廳牆上裱好框的合照', charName: 'Julian', charAppearance: '黑髮', photos: ['我們在遊樂園的合照'] }))
            .toBe('客廳牆上裱好框的合照\n人物特徵：黑髮\n畫面裡要出現的那張照片照參考圖畫（拍的是：我們在遊樂園的合照），內容別換成另一張。');
        expect(buildSendPhotoPrompt({ description: '冰箱上貼著兩張照片', charName: 'Julian', photos: ['', '海邊'] }))
            .toBe('冰箱上貼著兩張照片\n畫面裡要出現的照片照參考圖畫（第 2 張拍的是：海邊），內容別換成另一張。');
    });

    it('參考圖說明照真的送出去的張數講', () => {
        const note = photoReferenceNote([{ kind: 'photo' }, { kind: 'face', who: 'Julian' }, { kind: 'face', who: '小星' }], 'balanced');
        const all = note(3);
        expect(all).toContain('第 1 張是一張現成的照片');
        expect(all).toContain('第 2 張是Julian的長相');
        expect(all).toContain('第 3 張是小星的長相');
        expect(all).toContain('不要照抄參考圖的畫風');
        const one = note(1);
        expect(one).toContain('第 1 張是一張現成的照片');
        expect(one).not.toContain('長相');
        expect(note(0)).toBe('');
        expect(photoReferenceNote([{ kind: 'face', who: 'Julian' }], 'exact')(1)).toContain('高度一致');
    });
});
