/**
 * 自訂預設（見面、電話、私聊）讀好感度（plans/affinity.md 第 7 節，第 2 批）：
 * - 巨集 `{{affinity}}`（實際好感，一位小數）、`{{affinity_stage}}`（階段，例如「③ 再度往來」）、
 *   `{{affinity_change}}`（最近一件事動了多少，帶正負號）。沒開、沒建檔時三個都是空字串。
 * - 預設裡寫了好感狀態欄（內容提到「好感」或 affinity）的，最後補一句照系統的數字顯示，
 *   不讓模型自己接著上一則往下加。沒建檔就不補，預設照舊。
 * 內建的提示詞不經這裡：分數不給角色看，只有預設自己要狀態欄時才給。
 */
import type { CharacterProfile } from '../../types';
import type { MeetingPresetDoc } from '../meetingPreset/types';
import { affinityForChar, affinityOn } from './registry';
import { signed, stageLabel } from './view';

export interface AffinityMacroValues {
    actual: string;
    stage: string;
    change: string;
}

/** 巨集用的三個值；沒開或這條線沒建檔回 undefined */
export function affinityMacroValues(char: CharacterProfile | null | undefined): AffinityMacroValues | undefined {
    if (!char || !affinityOn(char)) return undefined;
    const record = affinityForChar(char);
    const state = record?.start ? record.state : undefined;
    if (!state) return undefined;
    return {
        actual: state.actual.toFixed(1),
        stage: stageLabel(state.stage),
        change: signed(record?.lastChange ?? 0),
    };
}

const MENTION_RE = /好感|affinity/i;

/** 預設裡（開著的條目）有沒有寫到好感 */
export function presetMentionsAffinity(doc: Pick<MeetingPresetDoc, 'prompts'>): boolean {
    return (doc.prompts || []).some(p => p.enabled && !p.slot && MENTION_RE.test(p.content || ''));
}

/** 補在最後的那句；預設沒寫好感或沒建檔回空字串 */
export function affinityStatusLine(doc: Pick<MeetingPresetDoc, 'prompts'>, values: AffinityMacroValues | undefined): string {
    if (!values || !presetMentionsAffinity(doc)) return '';
    return `【好感狀態欄】要顯示好感的話，照系統給的數字寫：好感 ${values.actual}，階段 ${values.stage}，最近一件事 ${values.change}。不要自己加減，也不要沿用上一則狀態欄裡的數字。`;
}

/**
 * 把那句補進組好的 messages：放在最後，但預設有 assistant 預填（最後一則是 assistant）時插在它前面，
 * 不然預填就不在尾巴了。沒有那句原樣回。
 */
export function withAffinityStatusLine<T extends { role: string; content: unknown }>(messages: T[], line: string, prefill?: T | null): T[] {
    if (!line) return messages;
    const extra = { role: 'system', content: line } as T;
    const tail = messages[messages.length - 1];
    // 給了預設交出來的預填（null＝這份預設沒有預填）：只認那一則，聊天記錄以角色的話結尾時不插進記錄裡
    const beforeTail = prefill !== undefined ? !!prefill && tail === prefill : tail?.role === 'assistant';
    return beforeTail
        ? [...messages.slice(0, -1), extra, tail]
        : [...messages, extra];
}
