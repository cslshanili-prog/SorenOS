import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// 見面合併第 3 批（plans/meeting-merge.md 第 6 節）：畫面這頭的接線
const read = (relative: string): string => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const date = read('../apps/DateApp.tsx');
const session = read('../components/date/DateSession.tsx');
const entry = read('../components/date/DateEntryPage.tsx');
const settings = read('../components/date/DateSettings.tsx');
const turnRun = read('../components/date/meetingTurnRun.ts');
const multi = read('./meetingMultiPayload.ts');

describe('見面畫面的名單', () => {
    it('你改的名單：送出和重新生成都帶「剛到／先離開」那句，存在回覆上，寫到了才清', () => {
        expect(date).toContain('arrival: meetingArrivalNoteFor(arrival, castNameOf) || undefined');
        expect(date).toContain('arrival: meetingArrivalNoteFor(rerollArrival, castNameOf) || undefined');
        expect(date).toContain('...(arrival ? { dateArrival: arrival } : {})');
        expect(date).toContain('...(rerollArrival ? { dateArrival: rerollArrival } : {})');
        expect(date).toContain('if (arrival) await settleArrival(arrival)');
        // 中途你又改了名單：只清寫到的那筆
        expect(date).toContain('prev.arrival && prev.arrival.at === arrival.at');
        expect(turnRun).toContain('...(input.arrival ? { arrival: input.arrival } : {})');
        expect(multi.match(/arrival/g)?.length).toBeGreaterThanOrEqual(3);
    });
    it('演員列：點＝離開／回來、長按＝名片、＋＝加人頁；加人頁「接著寫」照繼續跑一輪', () => {
        expect(session).toContain('data-testid="date-actors"');
        expect(session).toContain('data-testid="date-actors-add"');
        expect(date).toContain('onToggleActor={');
        expect(date).toContain('<CharacterCard');
        expect(date).toContain('setContinueRequest(n => n + 1)');
        expect(session).toContain('if (continueRequest === continueSeen.current) return;');
    });
    it('AI 改的名單底下一條線可以撤回；撤回過的重新生成不再把名單改回去', () => {
        expect(session).toContain('data-date-cast-change');
        expect(session).toContain('data-date-cast-undo');
        expect(date).toContain('const patch = undoCastChange(story, change)');
        expect(date).toContain('previous && !previous.undone');
    });
    it('票券頁加人、見面設定有「這場見面」', () => {
        expect(entry).toContain('data-testid="date-entry-guests"');
        expect(entry).toContain('entryChoicesFor(multi, spectate)');
        expect(settings).toContain('<DateMeetingSettings');
    });
});
