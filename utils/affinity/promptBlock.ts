/**
 * 核心上下文的「好感度」段（plans/affinity.md 第 5 節）：這條線走到哪了、還沒走到的、分寸、底線。
 * 質性的寫法、不出現數字。沒開、沒建檔時空字串（提示詞一字不差）。
 * 私聊、電話、見面、群聊、劇情都讀核心上下文，所以同一份。
 * 第 3 批：羈絆的親近與信任併進來了——還沒修好的事、羈絆開著又定了路線的那句規範也在這段。
 */
import type { AffinityRecord, CharacterProfile } from '../../types';
import { affinityPromptLines } from './prompt';
import { affinityForChar, affinityForPair, affinityOn } from './registry';
import { bondForChar, bondForPair } from '../bond/registry';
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

const stageFactOf = (record: AffinityRecord) => [...(record.stageLog || [])].reverse().find(m => m.stage === record.state?.stage)?.fact;

/**
 * 角色之間（第 4 批）：from 怎麼看 to 的那幾行（角色私聊、私訊來回、查手機對聊、家園、他們的故事的提示詞用）。
 * 沒開、沒建檔回空陣列，呼叫端照原本的寫法。
 */
export function pairAffinityLines(from: Pick<CharacterProfile, 'id' | 'affinity'>, toId: string, toName: string): string[] {
    if (!affinityOn(from)) return [];
    const record = affinityForPair(from.id, toId);
    const state = record?.start ? record.state : undefined;
    if (!state) return [];
    const bond = bondForPair(from.id, toId);
    const route = bond && isBondOpen(bond) ? bond.route : undefined;
    return affinityPromptLines(state, toName || '對方', stageFactOf(record!), route);
}

/** from 對 to 建了檔沒（聯絡人好感改跟著它走、說話提示詞不再要 [[Δ]]） */
export function pairAffinityBuilt(from: Pick<CharacterProfile, 'id' | 'affinity'>, toId: string): boolean {
    return affinityOn(from) && !!affinityForPair(from.id, toId)?.start;
}
