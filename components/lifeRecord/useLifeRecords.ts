/**
 * 生活紀錄 App 的資料：讀四張表、寫完重讀，順便給主動消息 2.0 打髒。
 * 這些會注入給所有開了開關的角色，改完不刷雲端，角色到點還照改之前那份說話（藥停了還催你吃）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useOS } from '../../context/OSContext';
import { useLocalDateKey } from '../../hooks/useLocalDateKey';
import type { BankTransaction, LifeRecord, LifeRecordModule, LifeRecordSettings, MedPlan } from '../../types';
import { DB } from '../../utils/db';
import { markAmsgStateDirtyForAll } from '../../utils/amsgStateSync';
import { mirrorOfTx, syncTxMirror, type LifeData } from '../../utils/lifeRecordView';

export const newLifeId = (prefix: string): string => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export const loadLifeData = async (): Promise<LifeData> => {
    const [records, plans, settings, txs] = await Promise.all([
        DB.getAllLifeRecords().catch(() => [] as LifeRecord[]),
        DB.getAllMedPlans().catch(() => [] as MedPlan[]),
        DB.getLifeRecordSettings().catch(() => null),
        DB.getAllTransactions().catch(() => [] as BankTransaction[]),
    ]);
    return {
        records: records.sort((a, b) => b.timestamp - a.timestamp),
        plans: plans.sort((a, b) => a.time.localeCompare(b.time)),
        settings, txs,
    };
};

const EMPTY: LifeData = { records: [], plans: [], txs: [], settings: null };

export const useLifeRecords = () => {
    const { characters, userProfileBase, groups, realtimeConfig } = useOS();
    const [data, setData] = useState<LifeData>(EMPTY);
    const [loaded, setLoaded] = useState(false);
    const today = useLocalDateKey();
    const scope = useRef({ characters, userProfileBase, groups, realtimeConfig });
    scope.current = { characters, userProfileBase, groups, realtimeConfig };

    const reload = useCallback(async () => { setData(await loadLifeData()); setLoaded(true); }, []);
    useEffect(() => { void reload(); }, [reload]);

    const write = useCallback(async (fn: () => Promise<unknown>) => {
        await fn();
        await reload();
        markAmsgStateDirtyForAll(scope.current);
    }, [reload]);

    const addRecord = (module: LifeRecordModule, kind: string, date: string, payload: Record<string, unknown>) =>
        write(() => DB.saveLifeRecord({ id: newLifeId('life'), module, kind, date, timestamp: Date.now(), payload, recordedBy: 'user', reviewStatus: 'confirmed' }));
    const saveRecords = (save: LifeRecord[], remove: string[] = []) => write(async () => {
        for (const id of remove) await DB.deleteLifeRecord(id);
        for (const r of save) await DB.saveLifeRecord(r);
    });
    const savePlan = (plan: MedPlan) => write(() => DB.saveMedPlan(plan));
    const deletePlan = (id: string) => write(() => DB.deleteMedPlan(id));
    const saveTx = (tx: BankTransaction) => write(async () => {
        await DB.saveTransaction(tx);
        const mirror = mirrorOfTx(data.records, tx.id);
        if (mirror) await DB.saveLifeRecord(syncTxMirror(mirror, tx));
    });
    const deleteTx = (id: string) => write(async () => {
        await DB.deleteTransaction(id);
        const mirror = mirrorOfTx(data.records, id);
        if (mirror) await DB.deleteLifeRecord(mirror.id);
    });
    /** 設定只有一份：先讀最新的再併，不拿畫面上那份蓋回去 */
    const saveSettings = (patch: Partial<LifeRecordSettings>) => write(async () => {
        const now = await DB.getLifeRecordSettings().catch(() => null);
        await DB.saveLifeRecordSettings({ ...(now || {}), ...patch, id: 'main' });
    });

    return { data, loaded, today, addRecord, saveRecords, savePlan, deletePlan, saveTx, deleteTx, saveSettings };
};
export type LifeStore = ReturnType<typeof useLifeRecords>;
