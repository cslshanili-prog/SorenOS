import { describe, expect, it } from 'vitest';
import type { CharacterProfile, DateStory, Message, UserProfile } from '../types';
import {
    isMultiMeeting, joinMeeting, meetingCast, meetingCastAuto, meetingGuests, meetingIncludes, meetingOnStage,
    meetingReturnKnowledge, meetingThreadOf, meetingWithLabel, segmentStage, setMeetingOffstage,
} from './meetingCast';
import {
    dateCentralIdOf, dateMirrorIdsOf, dateMirrorKeyCharId, dateMirrorTitle, dateMirrorWithKeys, dateOnStageOf, dateSceneNote,
    dateWriterLabel, isDateHearsay, isDateMirror, isMeetingRow, isMultiMeetingRow, isSecondaryDateMirror, meetingStoryIdOf, witnessedBy,
} from './meetingCastMeta';
import { arriveMeeting, arrivalText, castChangeText, leaveMeeting, pendingArrival, undoCastChange } from './meetingCast';
import { dateArrivalOf, dateCastChangeOf } from './meetingCastMeta';
import {
    castNote, centralMeetingMeta, hostSceneNote, meetingMirrorTargets, mirrorMetadata, mirrorRow, planMirrorSync, stripMeetingMeta,
} from './meetingMirror';

// 見面合併第 1 批（plans/meeting-merge.md 第 1、2 節）：一場見面裡有誰、訊息上記什麼、副本落哪

const story = (over: Partial<DateStory> = {}): DateStory => ({ id: 'ds1', charId: 'host', status: 'ongoing', createdAt: 1, updatedAt: 1, ...over });

describe('名單', () => {
    it('沒有 cast＝只有主角：一對一，新段落不記名單', () => {
        const s = story();
        expect(meetingCast(s)).toEqual(['host']);
        expect(meetingGuests(s)).toEqual([]);
        expect(isMultiMeeting(s)).toBe(false);
        expect(segmentStage(s)).toBeUndefined();
        expect(segmentStage(null)).toBeUndefined();
        expect(meetingOnStage(s)).toEqual(['host']);
    });
    it('主角永遠是第一位，重複的、空的拿掉', () => {
        const s = story({ cast: ['b', 'host', 'b', '', 'c'] });
        expect(meetingCast(s)).toEqual(['host', 'b', 'c']);
        expect(meetingGuests(s)).toEqual(['b', 'c']);
        expect(isMultiMeeting(s)).toBe(true);
        expect(meetingIncludes(s, 'c')).toBe(true);
        expect(meetingIncludes(s, 'x')).toBe(false);
    });
    it('在場照名單順序；全被標成不在時當主角在場', () => {
        expect(meetingOnStage(story({ cast: ['host', 'b', 'c'], offstageIds: ['b'] }))).toEqual(['host', 'c']);
        expect(segmentStage(story({ cast: ['host', 'b', 'c'], offstageIds: ['host'] }))).toEqual(['b', 'c']);
        expect(meetingOnStage(story({ cast: ['host', 'b'], offstageIds: ['host', 'b'] }))).toEqual(['host']);
    });
    it('加入過就算多人：只剩主角在場也照多人的寫法記名單', () => {
        expect(segmentStage(story({ cast: ['host', 'b'], offstageIds: ['b'] }))).toEqual(['host']);
    });
    it('加人：加進名單、走開的回來；沒變回 null', () => {
        const s = story({ cast: ['host', 'b'], offstageIds: ['b'] });
        expect(joinMeeting(s, ['c'])).toEqual({ cast: ['host', 'b', 'c'], offstageIds: ['b'] });
        expect(joinMeeting(s, ['b', 'c'])).toEqual({ cast: ['host', 'b', 'c'], offstageIds: undefined });
        expect(joinMeeting(story(), ['host'])).toBeNull();
        expect(joinMeeting(story({ cast: ['host', 'b'] }), ['b'])).toBeNull();
        // 一對一加第一個人：名單從主角開始
        expect(joinMeeting(story(), ['b'])).toEqual({ cast: ['host', 'b'], offstageIds: undefined });
    });
    it('離開／回來：最後一位在場的不能走，不在名單上的不理', () => {
        const s = story({ cast: ['host', 'b'] });
        expect(setMeetingOffstage(s, 'host', true)).toEqual({ offstageIds: ['host'] });
        expect(setMeetingOffstage({ ...s, offstageIds: ['host'] }, 'b', true)).toBeNull();
        expect(setMeetingOffstage({ ...s, offstageIds: ['host'] }, 'host', false)).toEqual({ offstageIds: undefined });
        expect(setMeetingOffstage(s, 'x', true)).toBeNull();
        expect(setMeetingOffstage(s, 'b', false)).toBeNull();
    });
    it('設定的預設：AI 能讓人來去、回來的人只知道別人告訴他的', () => {
        expect(meetingCastAuto(story())).toBe(true);
        expect(meetingCastAuto(story({ castAuto: false }))).toBe(false);
        expect(meetingReturnKnowledge(story())).toBe('told');
        expect(meetingReturnKnowledge(story({ returnKnowledge: 'gist' }))).toBe('gist');
    });
    it('正本在主角那條線；清單小字不含自己', () => {
        expect(meetingThreadOf(story())).toEqual({ charId: 'host' });
        expect(meetingThreadOf(story({ personaKey: 'p2' }))).toEqual({ charId: 'host', personaKey: 'p2' });
        const names: Record<string, string> = { host: '阿澈', b: '小林', c: '小雨' };
        expect(meetingWithLabel(story({ cast: ['host', 'b', 'c'] }), 'b', id => names[id])).toBe('和阿澈、小雨');
        expect(meetingWithLabel(story(), 'host', id => names[id])).toBe('');
    });
});

const msg = (metadata: Record<string, unknown>, over: Partial<Message> = {}): Message =>
    ({ id: 1, charId: 'host', role: 'assistant', type: 'text', content: '那段', timestamp: 1, metadata, ...over } as Message);

describe('訊息上記的東西（零依賴）', () => {
    it('一對一的見面訊息：主角看到了，不是多人的段落', () => {
        const m = msg({ source: 'date', dateStoryId: 'ds1' });
        expect(isMeetingRow(m)).toBe(true);
        expect(isDateMirror(m)).toBe(false);
        expect(meetingStoryIdOf(m)).toBe('ds1');
        expect(dateOnStageOf(m)).toBeUndefined();
        expect(witnessedBy(m)).toBe(true);
        expect(isMultiMeetingRow(m)).toBe(false);
        expect(dateMirrorIdsOf(m)).toEqual([]);
        expect(dateSceneNote(m)).toBe('');
    });
    it('主角不在場的那段：主角那邊當沒發生，在場的人看到了', () => {
        const m = msg({ source: 'date', dateStoryId: 'ds1', dateOnStage: ['b', 'c'], dateMirrorIds: { b: 7, 'c::p2': 8, bad: 'x' } });
        expect(witnessedBy(m)).toBe(false);
        expect(witnessedBy(m, 'b')).toBe(true);
        expect(isMultiMeetingRow(m)).toBe(true);
        expect(dateMirrorIdsOf(m)).toEqual([7, 8]);
        expect(dateMirrorKeyCharId('c::p2')).toBe('c');
    });
    it('副本：一律算看到，讀得到正本、名字、那句、次要、你不在時的事', () => {
        const m = msg({
            source: 'date_mirror', dateStoryId: 'ds1', dateCentralId: 5, dateTitle: ' 海邊 ', dateMirrorSecondary: true,
            dateSceneNote: '同場還有「阿澈」', dateWriterLabel: '姊姊', dateHearsay: true, dateWithKeys: ['p1', 3],
        }, { charId: 'b' });
        expect(isMeetingRow(m)).toBe(true);
        expect(isDateMirror(m)).toBe(true);
        expect(witnessedBy(m)).toBe(true);
        expect(meetingStoryIdOf(m)).toBe('ds1');
        expect(dateCentralIdOf(m)).toBe(5);
        expect(dateMirrorTitle(m)).toBe('海邊');
        expect(isSecondaryDateMirror(m)).toBe(true);
        expect(isDateHearsay(m)).toBe(true);
        expect(dateSceneNote(m)).toBe('同場還有「阿澈」');
        expect(dateWriterLabel(m)).toBe('姊姊');
        expect(dateMirrorWithKeys(m)).toEqual(['p1']);
        expect(isMultiMeetingRow(m)).toBe(true);
    });
    it('別的訊息一律不是', () => {
        const chat = msg({ dateOnStage: ['x'], dateSceneNote: 'x' });
        expect(isMeetingRow(chat)).toBe(false);
        expect(witnessedBy(chat)).toBe(true);
        expect(dateSceneNote(chat)).toBe('');
        expect(meetingStoryIdOf(undefined)).toBeUndefined();
    });
});

const profileBase = {
    name: 'Liora', avatar: '', bio: '', activePersonaId: 'sis',
    personas: [
        { id: 'sis', name: '妹妹', avatar: '', bio: '' },
        { id: 'elder', name: '姊姊', avatar: '', bio: '' },
    ],
} as unknown as UserProfile;
const host = { id: 'host', name: '阿澈', primaryPersonaKey: 'sis', knownPersonaKeys: ['sis'] } as CharacterProfile;
const lin = { id: 'b', name: '小林', primaryPersonaKey: 'sis', knownPersonaKeys: ['sis', 'elder'] } as CharacterProfile;
const yu = { id: 'c', name: '小雨', primaryPersonaKey: 'elder', knownPersonaKeys: ['elder'] } as CharacterProfile;
const actors = new Map([[host.id, host], [lin.id, lin], [yu.id, yu]]);
const nameOf = (id: string) => actors.get(id)?.name;

describe('副本落哪', () => {
    it('主角那份記「同場還有誰」；一對一什麼都不記', () => {
        expect(hostSceneNote(['host', 'b', 'c'], 'host', nameOf)).toBe('同場還有「小林」「小雨」');
        expect(hostSceneNote(undefined, 'host', nameOf)).toBe('');
        expect(castNote(['host'], 'host', nameOf)).toBe('');
        expect(centralMeetingMeta(undefined, '')).toEqual({});
        expect(centralMeetingMeta(['host', 'b'], '同場還有「小林」', { b: 9 })).toEqual({ dateOnStage: ['host', 'b'], dateSceneNote: '同場還有「小林」', dateMirrorIds: { b: 9 } });
        expect(centralMeetingMeta(['host'], '', {})).toEqual({ dateOnStage: ['host'] });
    });
    it('在場的其他角色各一份；認識的寫那條線，不認識的寫主線並標清楚', () => {
        const list = meetingMirrorTargets({ stage: ['host', 'b', 'c'], hostId: 'host', actors, profileBase, presentPersonaKeys: ['sis'], role: 'assistant' });
        expect(list.map(t => [t.key, t.charId, t.personaKey, t.secondary])).toEqual([
            ['b', 'b', undefined, false],
            ['c', 'c', undefined, false],
        ]);
        expect(list[0].sceneNote).toBe('同場還有「阿澈」「小雨」');
        expect(list[1].sceneNote).toBe('同場還有「阿澈」「小林」；在場的是「妹妹」，都不是你私下認識的「姊姊」');
    });
    it('你寫的段落：不認識你的那位標成誰寫的', () => {
        const list = meetingMirrorTargets({ stage: ['host', 'c'], hostId: 'host', actors, profileBase, presentPersonaKeys: ['sis'], role: 'user' });
        expect(list).toHaveLength(1);
        expect(list[0].writerLabel).toBe('妹妹');
    });
    it('主角不在場：在場的都有，主角沒有；系統訊息不抄；拿不到檔案的不寫', () => {
        expect(meetingMirrorTargets({ stage: ['b', 'x'], hostId: 'host', actors, profileBase, presentPersonaKeys: ['sis'], role: 'assistant' }).map(t => t.charId)).toEqual(['b']);
        expect(meetingMirrorTargets({ stage: ['host', 'b'], hostId: 'host', actors, profileBase, presentPersonaKeys: ['sis'], role: 'system' })).toEqual([]);
    });
    it('非主線的你：副本落在它認識的那條線', () => {
        const [only] = meetingMirrorTargets({ stage: ['host', 'b'], hostId: 'host', actors, profileBase, presentPersonaKeys: ['elder'], role: 'assistant' });
        expect([only.key, only.personaKey]).toEqual(['b::elder', 'elder']);
    });
    it('副本整列：內容、角色、時間照正本，記這場、正本、名字、預設', () => {
        const [target] = meetingMirrorTargets({ stage: ['host', 'b'], hostId: 'host', actors, profileBase, presentPersonaKeys: ['elder'], role: 'assistant' });
        const central = { role: 'assistant' as const, type: 'text' as const, content: '大家都笑了', timestamp: 42, metadata: { source: 'date', datePresetName: '甜', dateOnStage: ['host', 'b'] } };
        expect(mirrorRow(central, 11, target, { id: 'ds1', title: ' 海邊 ' })).toEqual({
            charId: 'b', personaKey: 'elder', role: 'assistant', type: 'text', content: '大家都笑了', timestamp: 42,
            metadata: { source: 'date_mirror', dateStoryId: 'ds1', dateCentralId: 11, dateTitle: '海邊', datePresetName: '甜', dateSceneNote: '同場還有「阿澈」' },
        });
        expect(mirrorMetadata({ metadata: {} }, 3, { ...target, secondary: true, withKeys: ['sis'], sceneNote: '', writerLabel: '妹妹' }, { id: 'ds1' }, { dateHearsay: true }))
            .toEqual({ source: 'date_mirror', dateStoryId: 'ds1', dateCentralId: 3, dateMirrorSecondary: true, dateWithKeys: ['sis'], dateWriterLabel: '妹妹', dateHearsay: true });
    });
    it('重擲時從舊那則抄來的副本、名單不沿用', () => {
        expect(stripMeetingMeta({ source: 'date', dateStoryId: 'ds1', dateMirrorIds: { b: 1 }, dateOnStage: ['host'], dateSceneNote: 'x', isOpening: true }))
            .toEqual({ source: 'date', dateStoryId: 'ds1', isOpening: true });
        expect(stripMeetingMeta(undefined)).toEqual({});
    });
    it('對帳：正本改了內容的副本跟著改，正本不在了的收掉', () => {
        const centrals = new Map<number, Pick<Message, 'content' | 'type'>>([[1, { content: '新', type: 'image' }], [2, { content: '同', type: 'text' }]]);
        const plan = planMirrorSync(centrals, [
            { id: 10, content: '舊', type: 'text', metadata: { dateCentralId: 1 } },
            { id: 11, content: '同', type: 'text', metadata: { dateCentralId: 2 } },
            { id: 12, content: 'x', type: 'text', metadata: { dateCentralId: 3 } },
        ]);
        expect(plan).toEqual({ updates: [{ id: 10, content: '新', type: 'image' }], orphans: [12] });
    });
});

// 見面合併第 3 批（plans/meeting-merge.md 第 6 節）：你在見面畫面改名單，下一段交代；AI 改的可以撤回
describe('你改名單（加人頁、點頭像、加入小卡）', () => {
    it('加人：進名單、在場、記成剛到（怎麼來的收成一行、最多 80 字）', () => {
        const patch = arriveMeeting(story(), ['b'], '  從車站\n趕來 ', 100)!;
        expect(patch.cast).toEqual(['host', 'b']);
        expect(patch.offstageIds).toBeUndefined();
        expect(patch.arrival).toEqual({ ids: ['b'], how: '從車站 趕來', at: 100 });
        expect(arriveMeeting(story(), ['b'], 'x'.repeat(200), 1)!.arrival!.how).toHaveLength(80);
    });
    it('已經在場的人＝沒變；請回來的記成回來', () => {
        expect(arriveMeeting(story({ cast: ['host', 'b'] }), ['b'], undefined, 1)).toBeNull();
        const back = arriveMeeting(story({ cast: ['host', 'b'], offstageIds: ['b'] }), ['b'], undefined, 5)!;
        expect(back.offstageIds).toBeUndefined();
        expect(back.arrival).toEqual({ ids: ['b'], back: ['b'], at: 5 });
    });
    it('還沒寫到又加一位：併在一起，怎麼來的照新的、沒寫就留舊的', () => {
        const first = { ...story(), ...arriveMeeting(story(), ['b'], '路過', 1)! };
        const second = arriveMeeting(first, ['c'], undefined, 2)!;
        expect(second.cast).toEqual(['host', 'b', 'c']);
        expect(second.arrival).toEqual({ ids: ['b', 'c'], how: '路過', at: 2 });
    });
    it('加入小卡（上一段已經寫到 TA 出現）記 shown；跟還沒寫到的併在一起就不算', () => {
        expect(arriveMeeting(story(), ['b'], '敲門', 1, true)!.arrival).toEqual({ ids: ['b'], how: '敲門', shown: true, at: 1 });
        const pending = { ...story(), ...arriveMeeting(story(), ['b'], undefined, 1)! };
        expect(arriveMeeting(pending, ['c'], undefined, 2, true)!.arrival!.shown).toBeUndefined();
    });
    it('點頭像請走：從下一段起不在、記成剛走；最後一位在場的不能走', () => {
        const s = story({ cast: ['host', 'b'] });
        const patch = leaveMeeting(s, 'b', 3)!;
        expect(patch.offstageIds).toEqual(['b']);
        expect(patch.arrival).toEqual({ ids: [], left: ['b'], at: 3 });
        expect(leaveMeeting(story({ cast: ['host', 'b'], offstageIds: ['b'] }), 'host', 4)).toBeNull();
        expect(leaveMeeting(s, 'nobody', 4)).toBeNull();
    });
    it('剛加進來還沒寫到就請走＝當作沒來過；請走又請回來＝兩筆抵掉', () => {
        const added = { ...story(), ...arriveMeeting(story(), ['b'], '路過', 1)! };
        const gone = leaveMeeting(added, 'b', 2)!;
        expect(gone.offstageIds).toEqual(['b']);
        expect(gone.arrival).toBeUndefined();
        const left = { ...story({ cast: ['host', 'b'] }), ...leaveMeeting(story({ cast: ['host', 'b'] }), 'b', 1)! };
        const back = arriveMeeting(left, ['b'], undefined, 2)!;
        expect(back.offstageIds).toBeUndefined();
        expect(back.arrival).toBeUndefined();
    });
    it('加入小卡加進來的（已經寫到 TA 出現）又請走：照樣交代 TA 離開', () => {
        const added = { ...story(), ...arriveMeeting(story(), ['b'], undefined, 1, true)! };
        expect(leaveMeeting(added, 'b', 2)!.arrival).toEqual({ ids: [], left: ['b'], at: 2 });
    });
    it('還沒寫到的：剛到只算現在還在場的、剛走只算現在還不在的', () => {
        expect(pendingArrival(story())).toBeNull();
        const s = story({ cast: ['host', 'b', 'c', 'd'], offstageIds: ['c'], arrival: { ids: ['b', 'c', 'host'], left: ['c', 'd'], at: 9 } });
        expect(pendingArrival(s)).toEqual({ ids: ['b'], left: ['c'], at: 9 });
        expect(pendingArrival(story({ cast: ['host', 'b'], arrival: { ids: [], left: ['b'], at: 1 } }))).toBeNull();
    });
    it('撤回 AI 改的名單：離開的請回來、回來的請走，最後一位在場的留著', () => {
        const s = story({ cast: ['host', 'b', 'c'], offstageIds: ['b'] });
        expect(undoCastChange(s, { exits: ['b'], enters: [] })).toEqual({ offstageIds: undefined });
        expect(undoCastChange(story({ cast: ['host', 'b'] }), { exits: [], enters: ['b'] })).toEqual({ offstageIds: ['b'] });
        expect(undoCastChange(story({ cast: ['host', 'b'], offstageIds: ['host'] }), { exits: [], enters: ['b'] })).toBeNull();
        expect(undoCastChange(s, { exits: [], enters: [] })).toBeNull();
    });
});

describe('名單變化那幾條線的字', () => {
    const nameOf = (id: string) => ({ b: '小雨', c: '阿澈', d: '小林' } as Record<string, string>)[id];
    it('AI 改的：誰離開了、誰回來了；名字找不到的不寫', () => {
        expect(castChangeText({ exits: ['b'], enters: ['c'] }, nameOf)).toBe('小雨離開了，阿澈回來了');
        expect(castChangeText({ exits: ['b', 'd'], enters: [] }, nameOf)).toBe('小雨、小林離開了');
        expect(castChangeText({ exits: ['gone'], enters: [] }, nameOf)).toBe('');
    });
    it('你改的：加進來的帶怎麼來的、回來的、先離開的', () => {
        expect(arrivalText({ ids: ['b'], how: '從車站趕來' }, nameOf)).toBe('小雨加進來了（從車站趕來）');
        expect(arrivalText({ ids: ['b', 'c'], back: ['c'], left: ['d'], how: '敲門' }, nameOf)).toBe('小雨加進來了（敲門），阿澈回來了，小林先離開了');
        expect(arrivalText({ ids: ['c'], back: ['c'], how: '買完咖啡' }, nameOf)).toBe('阿澈回來了（買完咖啡）');
        expect(arrivalText({ ids: [], left: ['gone'] }, nameOf)).toBe('');
    });
    it('訊息上記的：dateArrival 讀回來（回來的只算 ids 裡的、走的不能同時在 ids）；撤回過的 dateCastChange 帶 undone', () => {
        const msg = (metadata: Record<string, unknown>) => ({ metadata } as unknown as Message);
        expect(dateArrivalOf(msg({ dateArrival: { ids: ['b', 'c'], back: ['c', 'x'], left: ['b', 'd'], how: ' 路過 ', shown: true, at: 7 } })))
            .toEqual({ ids: ['b', 'c'], back: ['c'], left: ['d'], how: '路過', shown: true, at: 7 });
        expect(dateArrivalOf(msg({ dateArrival: { ids: [], left: [] } }))).toBeUndefined();
        expect(dateArrivalOf(msg({}))).toBeUndefined();
        const change = { before: ['host', 'b'], after: ['host'], exits: ['b'], enters: [] };
        expect(dateCastChangeOf(msg({ dateCastChange: change }))).toEqual(change);
        expect(dateCastChangeOf(msg({ dateCastChange: { ...change, undone: true } }))).toEqual({ ...change, undone: true });
    });
});
