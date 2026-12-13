/**
 * 羈絆的「親近與信任」（plans/bond-batch4.md 1.8）在好感度第 3 批併進好感度了（plans/affinity.md 第 12 節）：
 * 舊的事件帳開機時搬成好感度的紀錄（components/affinity/legacyFeelingRun.ts），之後沒人再寫。
 * 這裡只剩刪角色、刪身份卡、刪關係時把那幾段的舊帳一起清掉。
 */
import type { BondFeelingEvent } from '../../types';
import { DB } from '../db';
import { parseBondId } from './model';

/** 刪角色、刪身份卡時：那幾段關係的事件帳 */
export async function deleteFeelingLogWhere(match: (bondId: string) => boolean): Promise<void> {
    const log = await DB.getBondFeelingLog().catch(() => [] as BondFeelingEvent[]);
    await DB.deleteBondFeelingEvents(log.filter(e => match(e.bondId)).map(e => e.id));
}
export const deleteFeelingLogOfChar = (charId: string) => deleteFeelingLogWhere(id => {
    const p = parseBondId(id);
    return !!p && (p.charId === charId || (p.kind === 'pair' && p.otherCharId === charId));
});
export const deleteFeelingLogOfPersona = (personaKey: string) => deleteFeelingLogWhere(id => {
    const p = parseBondId(id);
    return !!p && p.kind === 'persona' && p.personaKey === personaKey;
});
