/**
 * 見面一則回覆怎麼變成畫面上的段落：跑「只改顯示」正則 → 切成文字段和裝飾卡片（HTML） → 文字段逐行解析。
 * 列表裡的每一則和生成中的那一則（plans/date-performance.md 第 6 節）都走這一份，寫完換上時才長得一樣。
 */

import type { MacroEnv } from './meetingPreset/macros';
import { applyRegexScripts, REGEX_PLACEMENT } from './meetingPreset/regex';
import type { MeetingRegexScript } from './meetingPreset/types';
import { cleanDisplayText, splitDisplaySegments, type DisplaySegment } from './meetingPreset/display';
import { parseDateBody, type DateLine } from './dateVoiceTags';

export type AiDisplayPart = { type: 'html'; html: string } | { type: 'text'; lines: DateLine[] };

export interface AiDisplayOptions {
    /** 這場用的預設的正則；內建規則是 null（不切卡片、不清標籤） */
    regex?: MeetingRegexScript[] | null;
    /** 巨集環境（帶這則的 randomSeed） */
    env: MacroEnv;
    /** 從最後一則往回數，最後一則是 0 */
    depth?: number;
}

/** 正文（觀測塊已經剝掉）→ 畫面上的段落 */
export function aiDisplayParts(shown: string, options: AiDisplayOptions): AiDisplayPart[] {
    const { regex } = options;
    const displayed = regex?.length
        ? applyRegexScripts(shown || '', regex, { placement: REGEX_PLACEMENT.aiOutput, stage: 'display', depth: options.depth, env: options.env })
        : shown || '';
    return displayPartsAfterRegex(displayed, !!regex);
}

/**
 * aiDisplayParts 的後半：顯示正則跑完之後切卡片、逐行解析。生成中那則的顯示正則在背景執行緒跑
 * （utils/dateLiveRegex.ts），回來接這一半。hasPreset：用的是自訂預設（內建規則不切卡片、不清標籤）。
 */
export function displayPartsAfterRegex(displayed: string, hasPreset: boolean): AiDisplayPart[] {
    const segments: DisplaySegment[] = hasPreset ? splitDisplaySegments(displayed) : [{ type: 'text', text: displayed }];
    return segments.map(part => (part.type === 'html'
        ? { type: 'html', html: part.html }
        : { type: 'text', lines: parseDateBody(hasPreset ? cleanDisplayText(part.text) : part.text) }));
}

/** 一則訊息的亂數種子（寫進 metadata.dateDisplaySeed 的那個） */
export const displaySeedOf = (metadata: Record<string, any> | undefined | null): number | undefined =>
    (typeof metadata?.dateDisplaySeed === 'number' && Number.isFinite(metadata.dateDisplaySeed) ? metadata.dateDisplaySeed : undefined);
