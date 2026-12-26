/**
 * 從劇情搬進見面的虛構劇場（plans/meeting-merge.md 第 8 節、第 6 批）：劇情時代封存成向量的舊正文
 * 還在 `story-theater:<原本那齣的 id>` 那個分區，這場見面送出前從那裡召回一段，接在前情提要後面。
 *
 * 只有 `DateStory.theaterVector`（搬家時看到有向量封存才標）才查；沒標的見面一字不差、不多打請求。
 * 召回出來的是那齣戲自己的敘事檔案，不屬於任何一位角色的記憶（照劇情原本的寫法包起來）。
 */

import type { DateStory, Message } from '../../types';
import type { EmbeddingConfig, RemoteVectorConfig } from '../../utils/memoryPalace/types';
import { theaterVectorPartition } from '../../utils/theaterMigration';

/** 跟劇情原本的「本劇情共享檔案召回」同一段字 */
export const theaterArchiveEnvelope = (recalled: string): string => {
    const content = recalled.trim();
    if (!content) return '';
    return [
        '### 本劇情共享檔案召回',
        '歸屬規則：以下內容是本劇情自己的敘事檔案，只用於承接已經發生的劇情；它不屬於任何一位角色的個人記憶，也不得寫入或冒充角色的神經鏈接記憶。',
        '- 片段中的第一、第二人稱只保留原文敘事視角；應依據片段內明確出現的姓名與事件判斷身份。',
        '- 無法從片段確定指代時，保持模糊，不得擅自把“我/你”歸給當前面具或任一角色。',
        '【本劇情共享檔案開始】',
        content,
        '【本劇情共享檔案結束】',
    ].join('\n');
};

/** 前情提要接上舊劇情的向量召回；沒有要接的原樣回去 */
export const withTheaterArchive = (recap: string, recalled: string): string => {
    const block = theaterArchiveEnvelope(recalled);
    if (!block) return recap;
    return recap ? `${recap}\n${block}\n` : `${block}\n`;
};

/** 這場要不要查舊劇情的向量分區 */
export const needsTheaterArchive = (story: Pick<DateStory, 'theaterVector' | 'fromTheaterId'> | null | undefined): boolean =>
    !!story?.theaterVector && !!story.fromTheaterId;

/** 查一次；沒設向量、沒標、查不到都回空字串（不擋這一輪） */
export async function recallTheaterArchive(input: {
    story: Pick<DateStory, 'theaterVector' | 'fromTheaterId' | 'title'> | null | undefined;
    /** 這一輪的話（你剛說的；繼續時是空的，照最近幾則找） */
    query: string;
    recent: Message[];
    embedding?: EmbeddingConfig;
    remote?: RemoteVectorConfig;
    userName?: string;
}): Promise<string> {
    const { story } = input;
    if (!needsTheaterArchive(story)) return '';
    const embedding = input.embedding;
    if (!embedding?.baseUrl || !embedding?.apiKey) return '（這場有劇情時代封存的舊正文，但現在沒有可用的向量記憶設定。）';
    try {
        const { retrieveMemories } = await import('../../utils/memoryPalace/pipeline');
        return await retrieveMemories(
            input.recent.slice(-8), theaterVectorPartition(story!.fromTheaterId!), embedding,
            undefined, 'emotional', 0.3, input.query || undefined, input.userName, input.remote, story!.title,
        );
    } catch (e) {
        console.warn('[舊劇情召回] 沒查到，這輪照常', e);
        return '';
    }
}
