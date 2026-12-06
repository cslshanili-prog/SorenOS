import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// 情緒評估（和跟它同一套 API 的演出導演）用哪組 API 一律走 resolveCharacterMeterApi：
// 角色自己的情緒 API ＞ 系統設置的情緒／日程 API ＞ 主 API。
// 2026-12-06 Liora：設了全局情緒／日程 API，本機的私聊、見面、電話、記憶潛水、演出導演卻跳過它直接打主 API。
const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

describe('情緒評估照系統設置的情緒／日程 API', () => {
    it.each([
        ['hooks/useChatAI.ts', 'const emotionMeter = emotionEvalEnabled ? resolveCharacterMeterApi(char, apiConfig) : null;'],
        ['context/OSContext.tsx', 'const meter = resolveCharacterMeterApi(char, apiConfigRef.current);'],
        ['utils/dateEmotion.ts', 'const meter = resolveCharacterMeterApi(char, apiConfig);'],
        ['apps/CallApp.tsx', 'return resolveCharacterMeterApi(character, apiConfig);'],
        ['apps/pixelHome/MemoryDiveMode.tsx', 'const emotionApi = resolveCharacterMeterApi(charProfile, apiConfig);'],
        ['utils/companionPerformanceDirector.ts', 'const directorApi = resolveCharacterMeterApi(character, apiConfig);'],
    ])('%s', (file, line) => {
        expect(read(file)).toContain(line);
    });

    it('沒有哪裡再自己寫「角色沒設就打主 API」', () => {
        for (const file of ['hooks/useChatAI.ts', 'context/OSContext.tsx', 'utils/dateEmotion.ts', 'apps/CallApp.tsx', 'apps/pixelHome/MemoryDiveMode.tsx']) {
            expect(read(file)).not.toMatch(/emotionConfig!?\.api\??\.baseUrl\)?\s*\n?\s*\?\s*[^:]+:\s*\{\s*baseUrl:\s*apiConfig/);
        }
    });
});
