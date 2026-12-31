import { describe, expect, it } from 'vitest';
import type { CharacterProfile, UserProfile } from '../../types';
import { charFigures, charLooks, defaultYearPhoto, LIKE520_RECORD_KEY, photoFor, photoMembers, userFigures, userLooks } from './photo';

const char = (id: string, extra: Partial<CharacterProfile> = {}) => ({ id, name: id.toUpperCase(), ...extra }) as CharacterProfile;
const record520 = (charChibi?: string, userChibi?: string) => ({
    [LIKE520_RECORD_KEY]: { content: '', timestamp: 0, customData: { charChibi: charChibi ? { dataUrl: charChibi } : undefined, userChibi: userChibi ? { dataUrl: userChibi } : undefined } },
}) as unknown as CharacterProfile['specialMomentRecords'];
const user = (extra: Partial<UserProfile> = {}) => ({ name: '小雨', ...extra }) as UserProfile;

describe('角色的 Q 版形象', () => {
    it('三處各看自己存的，沒有才看工坊留的兜底圖', () => {
        const looks = charLooks(char('a', {
            sprites: { chibi: 'room.png' } as CharacterProfile['sprites'],
            chibiStudio: { room: { img: 'studio-room.png' }, vr: { img: 'studio-vr.png' }, like520: { img: 'studio-520.png' } } as CharacterProfile['chibiStudio'],
            specialMomentRecords: record520('520.png'),
        }));
        expect(looks).toEqual([
            { label: '小小窩', src: 'room.png' },
            { label: '彼方', src: 'studio-vr.png' },
            { label: '520', src: '520.png' },
        ]);
    });

    it('同一張圖只列一次、沒有圖的不列', () => {
        const looks = charLooks(char('a', {
            sprites: { chibi: 'same.png' } as CharacterProfile['sprites'],
            vrState: { chibi: { img: 'same.png' } } as CharacterProfile['vrState'],
        }));
        expect(looks).toEqual([{ label: '小小窩', src: 'same.png' }]);
        expect(charLooks(char('b'))).toEqual([]);
    });

    it('每一套都記著是哪位角色', () => {
        const figures = charFigures(char('a', { sprites: { chibi: 'room.png' } as CharacterProfile['sprites'] }));
        expect(figures).toEqual([{ id: 'char-a', name: 'A', look: { label: '小小窩', src: 'room.png' } }]);
    });
});

describe('你的 Q 版形象', () => {
    const characters = [
        char('a', { specialMomentRecords: record520(undefined, 'me-with-a.png') }),
        char('b', { specialMomentRecords: record520(undefined, 'me-with-b.png') }),
        char('b-alt', { altOf: 'b', specialMomentRecords: record520(undefined, 'me-with-alt.png') }),
    ];

    it('陪你看的那位 520 時捏的你排最前面，再來是彼方，再來是和別人捏的', () => {
        const looks = userLooks(user({ vrState: { enabled: true, chibi: { img: 'vr-me.png' } } }), characters, 'b');
        expect(looks.map(l => l.label)).toEqual(['520・B', '彼方', '520・A']);
        expect(looks[0].src).toBe('me-with-b.png');
    });

    it('小號不另列', () => {
        const looks = userLooks(user(), characters, null);
        expect(looks.map(l => l.src)).not.toContain('me-with-alt.png');
    });

    it('最多列八套', () => {
        const many = Array.from({ length: 12 }, (_, i) => char(`c${i}`, { specialMomentRecords: record520(undefined, `me-${i}.png`) }));
        expect(userLooks(user(), many, null)).toHaveLength(8);
    });

    it('沒取名字就叫「你」', () => {
        const figures = userFigures(user({ name: '', vrState: { enabled: false, chibi: { img: 'vr.png' } } }), [], null);
        expect(figures).toEqual([{ id: 'user', name: '你', look: { label: '彼方', src: 'vr.png' } }]);
    });
});

describe('合影', () => {
    const me = { id: 'user', name: '小雨', look: { label: '彼方', src: 'vr.png' } };
    const a = { id: 'char-a', name: 'A', look: { label: '小小窩', src: 'a.png' } };

    it('先替兩邊各穿上第一套；沒有形象的那邊空著', () => {
        expect(defaultYearPhoto([a], [me])).toEqual({ user: me, char: a });
        expect(defaultYearPhoto([], [me])).toEqual({ user: me });
        expect(defaultYearPhoto([], [])).toEqual({});
    });

    it('出鏡的照你在左、TA 在右排', () => {
        expect(photoMembers({ char: a, user: me }).map(m => m.slot)).toEqual(['user', 'char']);
        expect(photoMembers({})).toEqual([]);
    });

    it('換了陪你看的人，上一位的形象不帶過來、你的照留', () => {
        expect(photoFor({ user: me, char: a }, 'b')).toEqual({ user: me });
        expect(photoFor({ user: me, char: a }, 'a')).toEqual({ user: me, char: a });
        expect(photoFor({ char: a }, 'b')).toEqual({});
    });
});
