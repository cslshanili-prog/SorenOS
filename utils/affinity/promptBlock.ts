/**
 * 核心上下文的「好感度」段（plans/affinity.md 第 5 節）：這條線走到哪了、還沒走到的、分寸、底線。
 * 質性的寫法、不出現數字。沒開、沒建檔時空字串（提示詞一字不差）。
 * 私聊、電話、見面、群聊、劇情都讀核心上下文，所以同一份。
 */
import type { CharacterProfile } from '../../types';
import { affinityPromptLines } from './prompt';
import { affinityForChar, affinityOn } from './registry';

export function affinityPromptBlock(char: CharacterProfile, otherName: string): string {
    if (!affinityOn(char)) return '';
    const record = affinityForChar(char);
    const state = record?.start ? record.state : undefined;
    if (!state) return '';
    const stageFact = [...(record!.stageLog || [])].reverse().find(m => m.stage === state.stage)?.fact;
    const lines = affinityPromptLines(state, otherName || '對方', stageFact);
    return lines.length ? `${lines.join('\n')}\n\n` : '';
}
