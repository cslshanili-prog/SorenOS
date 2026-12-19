import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import type { CharacterProfile, StoryTheaterMask, UserProfile } from '../types';
import { meetingPlayedCharacterIds, presenceToStore, resolveMeetingPresence } from './meetingPresence';

// 見面合併 5c「這場是演的」的畫面（plans/meeting-merge.md 7.3）：票券頁開關、選人頁的角色與原創人物、設定、開場與直接見面帶上
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');

const profileBase = { name: '小雨', personas: [{ id: 'pB', name: '阿夜', bio: '夜班記者' }] } as unknown as UserProfile;
const chars = [
    { id: 'host', name: '阿澈' },
    { id: 'c2', name: '小林' },
    { id: 'c3', name: '阿凱' },
] as CharacterProfile[];
const masks = [{ id: 'm1', name: '女偵探', description: '冷靜的偵探', createdAt: 1, updatedAt: 1 }] as StoryTheaterMask[];

describe('演的那場的在場的你', () => {
    it('原創人物和你演的角色存得下來；不是演的那場只認身份卡', () => {
        const picked = [{ type: 'custom', id: 'm1' }, { type: 'character', id: 'c3' }] as const;
        expect(presenceToStore([...picked], 'pB', profileBase)).toEqual(picked);
        const play = resolveMeetingPresence({ charId: 'host', fiction: true, presence: [...picked] }, 'pB', profileBase, chars, masks);
        expect(play.map(p => p.name)).toEqual(['女偵探', '阿凱']);
        // 不是演的：面具和角色都不算，濾完沒了回到這條線那張卡
        const real = resolveMeetingPresence({ charId: 'host', presence: [...picked] }, 'pB', profileBase, chars, masks);
        expect(real.map(p => p.personaKey)).toEqual(['pB']);
    });
    it('主角不能拿來演；你演的角色記得出來', () => {
        const present = resolveMeetingPresence({ charId: 'host', fiction: true, presence: [{ type: 'character', id: 'host' }, { type: 'character', id: 'c2' }] }, 'pB', profileBase, chars, masks);
        expect(present.map(p => p.name)).toEqual(['小林']);
        expect(meetingPlayedCharacterIds({ fiction: true, presence: [{ type: 'character', id: 'c2' }, { type: 'custom', id: 'm1' }] })).toEqual(['c2']);
        expect(meetingPlayedCharacterIds({ presence: [{ type: 'character', id: 'c2' }] })).toEqual([]);
    });
});

describe('畫面接線', () => {
    const app = read('../apps/DateApp.tsx');
    const entry = read('../components/date/DateEntryPage.tsx');
    const picker = read('../components/date/MeetingPresencePicker.tsx');
    const settings = read('../components/date/DateMeetingSettings.tsx');

    it('票券頁有「這場」和「演員的記憶」兩排，演的那場不給用開場白', () => {
        expect(entry).toContain('data-testid="date-entry-fiction"');
        expect(entry).toContain('data-testid="date-entry-carry"');
        expect(entry).toMatch(/greetingOff = [^;]*fiction/);
        expect(entry).toContain('fiction={fiction} carryMemory={carryMemory} characters={characters}');
    });

    it('感知開場、開場落庫、直接見面三條路都帶演一場戲', () => {
        expect(app).toContain('guestCastFor(c, guests, presence, play)');
        expect(app).toContain('guestCastFor(char, entryGuestsRef.current, entryPresenceRef.current, entryPlayRef.current)');
        expect(app).toContain('guestCastFor(c, guests, entryPresenceRef.current, entryPlayRef.current)');
        expect(app).toContain("...(play ? { fiction: true as const, carryMemory: play.carryMemory } : {})");
        // 擬一場還沒存的故事寫開場：演的那場也要擬
        expect(app).toContain('draftCast.cast || draftCast.presence || draftCast.fiction');
        // 開場白是寫給真的見面的
        expect(app).toContain('!presenceDraft && !play ? pickGreeting');
        // 掛起再回來照樣是演的
        expect(app).toContain('setEntryPlay(ctx.play)');
        expect(read('./dateSuspend.ts')).toContain('play?: { carryMemory: boolean }');
    });

    it('換成真的見面只留身份卡；赴約、從劇情來的清掉', () => {
        expect(app).toContain('entryPresence.filter(isPersonaSelection)');
        expect(app.match(/setEntryPlay\(undefined\)/g)?.length).toBeGreaterThanOrEqual(2);
    });

    it('面具進提示詞、選人頁、設定（同一份清單）', () => {
        expect(app).toContain('masks: meetingMasks');
        expect(settings).toContain('resolveMeetingPresence(story, lineKey, userProfileBase, characters, masks)');
        expect(picker).toContain('useMeetingMasks()');
    });

    it('選人頁：這場的演員不能拿來演、小號不單獨列；不是演的那場只有身份卡', () => {
        expect(picker).toContain('!isAltChar(c) && !castIds.has(c.id)');
        expect(picker).toContain('if (!fiction && !isPersonaSelection(pinned)) return [];');
        expect(picker).toMatch(/\{fiction && \(\s*<section data-testid="meeting-presence-characters">/);
        expect(picker).toMatch(/\{fiction && \(\s*<section data-testid="meeting-presence-masks">/);
    });

    it('你演的角色不能同時被找來一起、不能被加進來', () => {
        expect(app).toContain('!played.has(id)');
        expect(app).toContain('!meetingPlayedCharacterIds(activeStory).includes(c.char.id)');
        expect(entry).toContain('candidates.filter(c => !played.has(c.char.id))');
    });

    it('設定：演的那場標出來，演員記憶能改；不帶記憶時不給選最近私聊', () => {
        expect(settings).toContain('data-testid="date-meeting-fiction"');
        expect(settings).toContain("save({ carryMemory: carry ? undefined : true }, '演员记忆')");
        expect(settings).toContain('{(!fiction || carry) && <div>');
    });

    it('演的那場開始時記一次埋點', () => {
        expect(app).toContain("trackEvent('开始演戏见面'");
        // 兩條開始的路：感知開場落庫、直接見面
        expect(app.match(/trackPlayStart\(/g)?.length).toBe(2);
    });
});
