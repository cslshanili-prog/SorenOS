/**
 * 見面總結送進記憶宮殿（utils/dateSummary.ts 的另一半，分開是因為這裡會拉進整個記憶宮殿管線）。
 * 跟見面每輪的記憶整理用同一套設定：角色開了記憶宮殿、設了 Embedding 才送；
 * 副 API 沒設就用主 API（同 DateApp 的 runMemoryPalacePostHook）。
 */

import type { CharacterProfile, DateStory, DateStorySummary } from '../types';
import type { EmbeddingConfig } from './memoryPalace/types';
import { importDateStorySummary, type LightLLMConfig } from './memoryPalace/pipeline';
import { updateDateSummary } from './dateSummary';
import { dateStoryLabel } from './dateStory';
import { meetingWriteClock } from './lineStoryTimeLoad';

export interface DatePalaceConfig { embedding: EmbeddingConfig; llm: LightLLMConfig }

/**
 * 總結送進宮殿時開頭那一句（plans/memory-palace-detail.md 3.3）：總結是第三人稱的回顧，
 * 召回時要看得出不是角色自己的第一人稱記憶。final＝完結時的故事總覽，否則是其中一段的劇情摘要。
 * host（主角那張卡）給了，沒取名的故事照故事裡開始的那天叫（見面設在 12/5 就是「12月5日開始的故事」）
 */
export const datePalaceSummaryContent = (story: DateStory, text: string, final: boolean, host?: CharacterProfile | null): string =>
    `〔見面〈${dateStoryLabel(story, host)}〉的${final ? '故事總覽' : '劇情摘要'}〕${text.trim()}`;

/** 總結送進宮殿那條的來源 */
export const datePalaceSummarySource = (story: DateStory, host?: CharacterProfile | null) => ({
    kind: 'date' as const, label: dateStoryLabel(story, host), refId: story.id, overview: true,
});

export const resolveDatePalaceConfig = (
    char: CharacterProfile,
    memoryPalaceConfig: { embedding?: EmbeddingConfig; lightLLM?: LightLLMConfig } | undefined,
    apiConfig: { baseUrl: string; apiKey: string; model: string },
): DatePalaceConfig | null => {
    if (!char.memoryPalaceEnabled) return null;
    const embedding = memoryPalaceConfig?.embedding;
    if (!embedding?.baseUrl || !embedding?.apiKey) return null;
    const light = memoryPalaceConfig?.lightLLM;
    const llm = light?.baseUrl ? light : { baseUrl: apiConfig.baseUrl, apiKey: apiConfig.apiKey, model: apiConfig.model };
    if (!llm.baseUrl) return null;
    return { embedding, llm };
};

/** 送一段總結進宮殿；成功就在總結上記下送進去的時間。回傳要給用戶看的結果 */
export const sendDateSummaryToPalace = async (input: {
    char: CharacterProfile;
    story: DateStory;
    summary: DateStorySummary;
    happenedAt: number;
    config: DatePalaceConfig;
    final?: boolean;
    /** 用戶在這場叫什麼（照內容分房間時用） */
    userName?: string;
}): Promise<'stored' | 'duplicate' | 'busy' | 'error'> => {
    const result = await importDateStorySummary({
        charId: input.char.id,
        content: datePalaceSummaryContent(input.story, input.summary.text, !!input.final, input.char),
        happenedAt: input.happenedAt,
        final: input.final,
        tags: [dateStoryLabel(input.story, input.char)],
        source: datePalaceSummarySource(input.story, input.char),
        // 總結裡的「今天、今晚」照這場見面的時鐘定成故事裡的那天（見面設在 12/5 就是 12 月 5 日）
        clock: meetingWriteClock(input.char, input.story),
        // 房間、標籤、心情照內容分（存前檢查那一次順便，classifyRules.ts）
        charName: input.char.name, ...(input.userName ? { userName: input.userName } : {}),
    }, input.config.embedding, input.config.llm);
    if (result.error === 'lock') return 'busy';
    if (result.error) return 'error';
    // 跟已有記憶太像被去重跳過，也當送過了（宮殿裡已經有這件事）
    await updateDateSummary(input.story.id, input.summary.id, { palaceAt: Date.now() });
    return result.stored > 0 ? 'stored' : 'duplicate';
};
