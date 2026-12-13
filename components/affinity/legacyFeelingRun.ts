/**
 * 開機時把羈絆的「親近與信任」搬進好感度（plans/affinity.md 第 12 節）。
 * 只搬身份卡 × 角色、有數字或有事件帳的；搬過的那條線（`legacyFeelingAt`）不再碰。
 * 羈絆那邊的資料不動（`bonds.feeling`、`bond_feeling_log` 照存，只是沒人再讀寫）。
 */
import type { BondFeelingEvent } from '../../types';
import { DB } from '../../utils/db';
import { parseBondId } from '../../utils/bond/model';
import { affinityById, affinityIdForLine } from '../../utils/affinity/registry';
import { importLegacyFeeling } from '../../utils/affinity/store';

const HEADER = '[好感度·搬親近與信任]';

export async function migrateLegacyFeeling(): Promise<number> {
    const [bonds, log] = await Promise.all([
        DB.getAllBonds().catch(() => []),
        DB.getBondFeelingLog().catch(() => [] as BondFeelingEvent[]),
    ]);
    const byBond = new Map<string, BondFeelingEvent[]>();
    for (const e of log) {
        if (!e?.bondId) continue;
        const list = byBond.get(e.bondId) || [];
        list.push(e);
        byBond.set(e.bondId, list);
    }
    const feelings = new Map(bonds.filter(b => b?.feeling).map(b => [b.id, b.feeling!]));
    const ids = new Set([...feelings.keys(), ...byBond.keys()]);
    let moved = 0;
    for (const id of ids) {
        if (parseBondId(id)?.kind !== 'persona') continue;
        if (affinityById(affinityIdForLine(id))?.legacyFeelingAt) continue;
        try {
            if (await importLegacyFeeling(id, feelings.get(id), byBond.get(id) || [])) moved++;
        } catch (e) {
            console.warn(HEADER, id, e);
        }
    }
    return moved;
}
