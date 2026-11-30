/**
 * 只看不送（角色頁「上下文」統計，plans/context-insight.md）用的記憶宮殿替身：
 * 召回是照這一輪說的話現撈的（要叫向量 API），統計時不跑，把上一輪留在角色身上的清掉；
 * 門牌跟召回那條路一樣現讀（純本機 IndexedDB，不叫模型）。會改寫傳進來的角色，呼叫方要給副本。
 */
import type { RecallTrace } from './trace';

export async function prepareInspectRecall(
    char: { id: string; memoryPalaceEnabled?: boolean; memoryPalaceInjection?: string; roomPlatesInjection?: string; knownPersonaKeys?: string[]; primaryPersonaKey?: string },
    userName?: string,
): Promise<RecallTrace> {
    char.memoryPalaceInjection = '';
    char.roomPlatesInjection = '';
    if (char.memoryPalaceEnabled) {
        try {
            const { buildRoomPlatesInjection } = await import('./roomPlates');
            const { buildMemoryLineLabels } = await import('./lineLabels');
            char.roomPlatesInjection = await buildRoomPlatesInjection(char.id, userName, await buildMemoryLineLabels(char));
        } catch { /* 讀不到就當沒有 */ }
    }
    return {} as RecallTrace;
}
