// 見面總結用哪組 API 的接線守衛（2026-12-23 Liora：總結改用記憶副 API，沒設才用角色的對話模型；
// 2026-12-29 起這場另外選了模型，沒設記憶副 API 時退回這場的，utils/dateStoryApi.ts）。
// vitest 是純 Node、沒法渲染 DateApp／DateSummarySettings，這裡照其他 wiring 測試做源碼級斷言：
// 送總結的地方都要過 resolveDateSummaryApi 並帶這場的模型，拍照寫畫面用這一場的模型。
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

/** 每一個 `name(` 呼叫起算的一小段（夠蓋住它的參數） */
const callSites = (src: string, name: string, span = 400): string[] => {
    const out: string[] = [];
    let i = src.indexOf(`${name}(`);
    while (i > -1) {
        out.push(src.slice(i, i + span));
        i = src.indexOf(`${name}(`, i + name.length);
    }
    return out;
};

describe('見面總結走記憶副 API', () => {
    const dateApp = read('../apps/DateApp.tsx');
    const settings = read('../components/date/DateSummarySettings.tsx');

    it('DateApp：完結並總結、自動總結、見面記錄補寫整場總結都過 resolveDateSummaryApi', () => {
        for (const name of ['finishDateStoryWithSummary', 'runDateSummary', 'writeDateFinalSummary']) {
            const sites = callSites(dateApp, name).filter(s => /api:/.test(s));
            expect(sites.length, `DateApp 裡找不到帶 api 的 ${name}`).toBeGreaterThan(0);
            for (const s of sites) expect(s, name).toMatch(/api:\s*resolveDateSummaryApi\(memoryPalaceConfig\?\.lightLLM, \w+, apiConfig, summaryFallbackOf\(/);
        }
    });

    it('見面設定的手動總結與顯示的模型也照同一份', () => {
        const sites = callSites(settings, 'runDateSummary');
        expect(sites.length).toBeGreaterThan(0);
        for (const s of sites) expect(s).toMatch(/api:\s*resolveDateSummaryApi\([^)]*meetingView\.api\)/);
        expect(settings).toMatch(/dateSummaryApiSource\(memoryPalaceConfig\?\.lightLLM\)/);
        expect(settings).not.toMatch(/resolveCharacterChatApi/);
    });

    it('演後筆記也走記憶副 API（見面演的那場，自動與手動；劇情在第 6 批退場）', () => {
        const auto = callSites(dateApp, 'writeMeetingPlayNotes', 300);
        expect(auto.length).toBeGreaterThan(0);
        for (const s of auto) expect(s).toMatch(/api:\s*resolveDateSummaryApi\(memoryPalaceConfig\?\.lightLLM, host, apiConfig, summaryFallbackOf\(host, story\)\)/);
        const panel = read('../components/date/MeetingPlayNotesPanel.tsx');
        expect(panel).toMatch(/resolveDateSummaryApi\(memoryPalaceConfig\?\.lightLLM, host, apiConfig, dateChatApiFor\(host, story, apiConfig/);
        expect(panel).not.toMatch(/resolveCharacterChatApi/);
    });

    it('拍照寫畫面不是總結，用這一場的模型（沒另外選就是角色的對話模型）', () => {
        const photo = dateApp.match(/chatApi:\s*[^,\n]+/g) || [];
        expect(photo.length).toBeGreaterThanOrEqual(2);
        for (const t of photo) expect(t).toMatch(/^chatApi:\s*(\(await meetingApiView\(char\)\)\.api|view\.api)$/);
        expect(dateApp).not.toMatch(/resolveCharacterChatApi/);
    });
});
