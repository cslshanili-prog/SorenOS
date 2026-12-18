import { describe, expect, it } from 'vitest';
import type { CharacterProfile, Message } from '../types';
import {
    buildMeetingCastNote, buildMeetingJoinRule, buildMeetingOpeningInstruction, buildMeetingTurnNote, meetingActorIntro,
    meetingAffinityMacroValues, meetingAffinityStatusLine, meetingMeetupLine, meetingMissed, meetingNamesLabel,
    meetingArrivalNote, meetingArrivalNoteFor, meetingAtStage, meetingPovBlock, meetingStageMarker, meetingStrangerNote, meetingTranscriptMarkers, planMeetingCastTags, planMeetingReply,
    meetingVoiceGuide, MEETING_VOICE_SPEAKER_RULE,
} from './meetingPrompt';

const names = new Map([['c1', '凱恩'], ['c2', '阿澈'], ['c3', '小林']]);
const cast = [{ id: 'c1', name: '凱恩' }, { id: 'c2', name: '阿澈' }, { id: 'c3', name: '小林' }];

const row = (id: number, content: string, onStage?: string[]): Pick<Message, 'id' | 'metadata' | 'content'> => ({
    id, content, metadata: { source: 'date', dateStoryId: 's1', ...(onStage ? { dateOnStage: onStage } : {}) },
});

describe('名單變化的標記', () => {
    it('第一段寫當時在場的，之後只在變了的那段寫', () => {
        expect(meetingStageMarker(undefined, ['c1'], names)).toBe('〔這時在場：「凱恩」〕');
        expect(meetingStageMarker(['c1'], ['c1'], names)).toBe('');
        expect(meetingStageMarker(['c1'], ['c1', 'c2'], names)).toBe('〔這一段起在場：「凱恩」「阿澈」；來了：「阿澈」〕');
        expect(meetingStageMarker(['c1', 'c2'], ['c1'], names)).toBe('〔這一段起在場：「凱恩」；離開了：「阿澈」〕');
    });

    it('沒記在場的段落當成只有主角', () => {
        const rows = [row(1, 'a'), row(2, 'b'), row(3, 'c', ['c1', 'c2']), row(4, 'd', ['c1', 'c2'])];
        const markers = meetingTranscriptMarkers(rows, 'c1', names);
        expect([...markers.entries()]).toEqual([
            [1, '〔這時在場：「凱恩」〕'],
            [3, '〔這一段起在場：「凱恩」「阿澈」；來了：「阿澈」〕'],
        ]);
    });

    it('錯過的段落：加進來之前的、中途離開的', () => {
        const rows = [row(1, 'a'), row(2, 'b', ['c1', 'c2']), row(3, 'c', ['c1']), row(4, 'd', ['c1', 'c2'])];
        const missed = meetingMissed(rows, ['c1', 'c2'], 'c1');
        expect(missed.has('c1')).toBe(false);
        expect(missed.get('c2')!.before.map(r => r.id)).toEqual([1]);
        expect(missed.get('c2')!.away.map(r => r.id)).toEqual([3]);
    });
});

describe('這場見面有誰', () => {
    it('在場、不在場、後來才來、中途離開，教標籤', () => {
        const rows = [row(1, '他抬頭看了你一眼。「來了。」'), row(2, '阿澈推門進來', ['c1', 'c2']), row(3, '凱恩去接電話', ['c2']), row(4, '凱恩回來了', ['c1', 'c2'])];
        const note = buildMeetingCastNote({ cast, onStage: ['c1', 'c2'], hostId: 'c1', rows, knowledge: 'told', teachTags: true });
        expect(note).toContain('### 這場見面有誰');
        expect(note).toContain('現在在場的角色：「凱恩」「阿澈」');
        expect(note).toContain('現在不在場：「小林」');
        expect(note).toContain('「阿澈」是後來才加進來的：在那之前的「他抬頭看了你一眼。「來了。」」那一段 TA 不在場');
        expect(note).toContain('「凱恩」中途離開過，錯過了「凱恩去接電話」那一段：那段發生的事和說過的話 TA 不知道');
        expect(note).toContain('[[離席|名字]]');
        expect(note).toContain('「凱恩」「阿澈」「小林」');
    });

    it('大概知道（gist）的寫法；不教標籤時不帶', () => {
        const rows = [row(1, 'a', ['c1', 'c2']), row(2, 'b', ['c1']), row(3, 'c', ['c1', 'c2'])];
        const note = buildMeetingCastNote({ cast: cast.slice(0, 2), onStage: ['c1', 'c2'], hostId: 'c1', rows, knowledge: 'gist', teachTags: false });
        expect(note).toContain('回來後大概知道發生了什麼');
        expect(note).not.toContain('[[離席');
        expect(note).not.toContain('現在不在場');
    });
});

describe('寫法', () => {
    it('名字用頓號接', () => {
        expect(meetingNamesLabel(['凱恩', '', '阿澈'])).toBe('凱恩、阿澈');
    });

    it('人稱：第一人稱的設定也照第三人稱寫角色；沒設回空字串', () => {
        expect(meetingPovBlock({ pov: 'first-you' } as any, ['凱恩', '阿澈'], '小雨')).toContain('不要用"我"指代任何角色');
        expect(meetingPovBlock({ pov: 'third-name' } as any, ['凱恩', '阿澈'], '小雨')).toContain('稱呼對方為「小雨」');
        expect(meetingPovBlock(undefined, ['凱恩'], '小雨')).toBe('');
    });

    it('每輪提醒帶在場名單', () => {
        expect(buildMeetingTurnNote('send', false, '', ['凱恩', '阿澈'])).toContain('在場的是「凱恩」「阿澈」');
        expect(buildMeetingTurnNote('reroll', true, '手', ['凱恩', '阿澈'], '（現在 8 點）')).toMatch(/Reroll.*開頭先標說話的人 \[@名字\] 再帶英文語氣標籤.*本輪線索：手.*（現在 8 點）/s);
        expect(buildMeetingTurnNote('send', false, '', ['凱恩', '阿澈'])).not.toContain('[@');
    });

    it('開了語音：語氣標籤規則後面接說話的人那條（畫面藏掉、照那個人的聲音念）', () => {
        const guide = meetingVoiceGuide('4. **台詞的語氣標籤**：…');
        expect(guide.startsWith('4. **台詞的語氣標籤**：…\n')).toBe(true);
        expect(guide).toContain(MEETING_VOICE_SPEAKER_RULE);
        expect(MEETING_VOICE_SPEAKER_RULE).toContain('`[@名字]`');
        expect(MEETING_VOICE_SPEAKER_RULE).toContain('`[@阿澈][teasing] 「你再遲到一分鐘，這杯就歸我了。」`');
    });

    it('檔案開頭那句與不認識的人', () => {
        expect(meetingActorIntro('阿澈', '小雨', '小雨')).toContain('TA 跟「小雨」之間的事');
        expect(meetingActorIntro('阿澈', '阿雨', undefined)).toContain('檔案裡的「阿雨」是 TA 私下認識的人，不是這場見面在場的那位');
        const note = meetingStrangerNote('阿澈', '小雨', '阿雨');
        expect(note).toContain('「阿澈」私下不認識「小雨」');
        expect(note).toContain('TA 私下認識的「阿雨」是另一個人');
        expect(meetingStrangerNote('阿澈', '小雨', '小雨')).not.toContain('另一個人');
    });
});

describe('回覆裡的名單標籤', () => {
    const pool = [{ id: 'c4', name: '老周', aliases: ['周叔'] } as unknown as CharacterProfile];

    it('離席入場照名單套，加入照提議名單認人，全部剝掉', () => {
        const plan = planMeetingCastTags({
            text: '凱恩看了眼手機。\n[[離席|凱恩]]\n[[加入|周叔|剛好路過]]',
            cast: cast.slice(0, 2), onStage: ['c1', 'c2'], castAuto: true, joinPool: pool,
        });
        expect(plan.cleaned.trim()).toBe('凱恩看了眼手機。');
        expect(plan.change).toEqual({ before: ['c1', 'c2'], after: ['c2'], exits: ['c1'], enters: [] });
        expect(plan.join?.ids).toEqual(['c4']);
        expect(plan.join?.how).toBe('剛好路過');
    });

    it('castAuto 關著只剝不套；在場的至少留一位', () => {
        const off = planMeetingCastTags({ text: '走了。[[離席|阿澈]]', cast: cast.slice(0, 2), onStage: ['c1', 'c2'], castAuto: false, joinPool: [] });
        expect(off.cleaned.trim()).toBe('走了。');
        expect(off.change).toBeNull();
        const all = planMeetingCastTags({ text: '[[離席|凱恩]][[離席|阿澈]]', cast: cast.slice(0, 2), onStage: ['c1', 'c2'], castAuto: true, joinPool: [] });
        expect(all.change?.after.length).toBeGreaterThan(0);
    });

    it('加人名單：空的不教', () => {
        expect(buildMeetingJoinRule([])).toBe('');
        expect(buildMeetingJoinRule(pool)).toContain('老周');
    });
});

describe('回覆落地', () => {
    const story = { charId: 'c1', cast: ['c1', 'c2', 'c3'], offstageIds: ['c3'] };

    it('有人離開：這段照開始時的名單（離開的人也看到），之後那人不在場', () => {
        const land = planMeetingReply({ story, cast, joinPool: [], text: '阿澈接起電話。\n[[離席|阿澈]]' });
        expect(land.cleaned.trim()).toBe('阿澈接起電話。');
        expect(land.stage).toEqual(['c1', 'c2']);
        expect(land.offstage).toEqual({ offstageIds: ['c2', 'c3'] });
        expect(land.meta.dateCastChange).toEqual({ before: ['c1', 'c2'], after: ['c1'], exits: ['c2'], enters: [] });
    });

    it('有人回來：這段算他看到了', () => {
        const land = planMeetingReply({ story, cast, joinPool: [], text: '門開了。[[入場|小林]]' });
        expect(land.stage).toEqual(['c1', 'c2', 'c3']);
        expect(land.offstage).toEqual({ offstageIds: undefined });
    });

    it('名單沒變：照這段開始時的、不寫回', () => {
        const land = planMeetingReply({ story, cast, joinPool: [], text: '安靜了一會。', onStage: ['c1'] });
        expect(land.stage).toEqual(['c1']);
        expect(land.offstage).toBeNull();
        expect(land.meta).toEqual({});
    });

    it('AI 不能讓人來去：只剝不動', () => {
        const land = planMeetingReply({ story: { ...story, castAuto: false }, cast, joinPool: [], text: '走了。[[離席|阿澈]]' });
        expect(land.cleaned.trim()).toBe('走了。');
        expect(land.offstage).toBeNull();
    });

    it('照某個名單看這場', () => {
        expect(meetingAtStage(story, ['c1', 'c2']).offstageIds).toEqual(['c3']);
        expect(meetingAtStage(story, ['c1', 'c2', 'c3']).offstageIds).toBeUndefined();
        expect(meetingAtStage(story, ['cX'])).toBe(story);
    });
});

describe('巨集與開場', () => {
    it('好感：每位建了檔的列一個；一位都沒有回 undefined', () => {
        const entries = [
            { name: '凱恩', values: { actual: '62.0', stage: '朋友', change: '+1' } },
            { name: '阿澈', values: undefined },
        ];
        expect(meetingAffinityMacroValues(entries as any)).toEqual({ actual: '凱恩 62.0', stage: '凱恩 朋友', change: '凱恩 +1' });
        expect(meetingAffinityMacroValues([{ name: '阿澈', values: undefined }])).toBeUndefined();
        expect(meetingAffinityStatusLine(true, entries as any)).toContain('凱恩：好感 62.0');
        expect(meetingAffinityStatusLine(false, entries as any)).toBe('');
    });

    it('開場：你走近／TA 們來找你，赴約帶其他人', () => {
        const text = buildMeetingOpeningInstruction({ names: ['凱恩', '阿澈'], hostName: '凱恩', userName: '小雨', openingMode: 'invite', meetup: { place: '咖啡店' } });
        expect(text).toContain('由「凱恩」「阿澈」一起以合理的方式去見小雨');
        expect(text).toContain('這次見面是赴凱恩自己發出的邀約：地點是「咖啡店」，這次「阿澈」也一起');
        expect(meetingMeetupLine(undefined, '凱恩', ['凱恩'], '小雨', false)).toBe('');
    });
});

// 第 3 批：你在見面畫面改了名單（加人、點頭像），下一段那句交代
describe('剛到、回來、先離開的那句', () => {
    it('剛到：先交代怎麼出現、TA 不知道之前的事', () => {
        const note = meetingArrivalNote({ newcomers: ['小林'], returners: [], how: '從車站趕來' });
        expect(note.startsWith('(System Note: ')).toBe(true);
        expect(note).toContain('「小林」剛到（從車站趕來），從這一段起在場。這一段先自然交代 TA 怎麼出現在這裡');
        expect(note).toContain('TA 不知道到之前這裡說過的話');
    });
    it('加入小卡（上一段已經寫到 TA 出現）：不用再交代怎麼來的', () => {
        const note = meetingArrivalNote({ newcomers: ['小林'], returners: [], shown: true });
        expect(note).toContain('上一段已經寫到 TA 出現');
        expect(note).not.toContain('先自然交代 TA 怎麼出現');
    });
    it('回來、先離開；什麼都沒有回空字串', () => {
        const note = meetingArrivalNote({ newcomers: [], returners: ['阿澈'], leavers: ['凱恩'], how: '買完咖啡' });
        expect(note).toContain('「阿澈」回來了（買完咖啡）');
        expect(note).toContain('「凱恩」先離開了，從這一段起不在場');
        expect(meetingArrivalNote({ newcomers: [], returners: [] })).toBe('');
    });
    it('照故事上記的換名字：回來的分開、名字找不到的不寫', () => {
        const nameOf = (id: string) => names.get(id);
        expect(meetingArrivalNoteFor({ ids: ['c3', 'c2'], back: ['c2'], left: ['c1'] }, nameOf))
            .toBe(meetingArrivalNote({ newcomers: ['小林'], returners: ['阿澈'], leavers: ['凱恩'] }));
        expect(meetingArrivalNoteFor(null, nameOf)).toBe('');
        expect(meetingArrivalNoteFor({ ids: ['gone'] }, nameOf)).toBe('');
    });
});
