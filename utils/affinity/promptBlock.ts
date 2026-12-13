/**
 * 核心上下文的「好感度」段（plans/affinity.md 第 5 節）：這條線走到哪了、還沒走到的、分寸、底線。
 * 質性的寫法、不出現數字。沒開、沒建檔時空字串（提示詞一字不差）。
 * 私聊、電話、見面、群聊、劇情都讀核心上下文，所以同一份。
 * 第 3 批：羈絆的親近與信任併進來了——還沒修好的事、羈絆開著又定了路線的那句規範也在這段。
 */
import type { CharacterProfile } from '../../types';
import { affinityPromptLines } from './prompt';
import { affinityForChar, affinityOn } from './registry';
import { bondForChar } from '../bond/registry';
import { isBondOpen } from '../bond/openState';

export function affinityPromptBlock(char: CharacterProfile, otherName: string): string {
    if (!affinityOn(char)) return '';
    const record = affinityForChar(char);
    const state = record?.start ? record.state : undefined;
    if (!state) return '';
    const stageFact = [...(record!.stageLog || [])].reverse().find(m => m.stage === state.stage)?.fact;
    const bond = bondForChar(char);
    const route = bond && isBondOpen(bond) ? bond.route : undefined;
    const lines = affinityPromptLines(state, otherName || '對方', stageFact, route);
    return lines.length ? `${lines.join('\n')}\n\n` : '';
}
