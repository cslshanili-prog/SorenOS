/**
 * 藥盒：哪天該吃（plans/life-record.md 第 4 節）。只算不讀庫，畫面、給角色看的摘要、行事曆那一行都用這份。
 *
 * - 每天吃的：日期落在計劃裡就該吃，沒有順延這回事
 * - 隔幾天吃一次的：從錨點日一天一天往下排。手動順延（postpones）是「本來 from 那天、改到 to」，之後照 to 往下算；
 *   開了自動順延（autoPostponeSince）的，過了那天還沒打卡就隔天再問，直到吃了為止，再從真的吃的那天往下算
 * - 以前有沒有吃是現翻紀錄算的，不另外存：事後補打卡，後面的日子自己會對回來
 */
import type { LifeRecord, MedPlan } from '../types';
import { addLocalDays, getLocalDateKey } from './localDate';

const dayDiff = (a: string, b: string): number =>
    Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

export const medInterval = (plan: MedPlan): number => Math.max(1, plan.intervalDays || 1);
/** 從哪天開始算（沒設就是放進藥盒那天） */
export const medAnchor = (plan: MedPlan): string => plan.startDate || getLocalDateKey(new Date(plan.createdAt));
/** 有順延的計劃才要看打卡紀錄 */
export const medFollowsRecords = (plan: MedPlan): boolean =>
    medInterval(plan) > 1 && !!(plan.postpones?.length || plan.autoPostponeSince);

/** 這天這個計劃打卡的那筆（認計劃 id；角色代記的沒有 id，認藥名） */
export const medTakenRecord = (plan: MedPlan, records: LifeRecord[], day: string): LifeRecord | undefined =>
    records.find(r => r.module === 'med' && r.date === day && r.reviewStatus !== 'rejected'
        && (r.payload.planId ? r.payload.planId === plan.id : r.payload.name === plan.name));

/** 一天一天往下排到 until，回中間每個該吃的日子（只給有順延的計劃用） */
const walkDueDays = (plan: MedPlan, records: LifeRecord[], until: string, today: string): string[] => {
    const interval = medInterval(plan);
    const taken = new Set(records
        .filter(r => r.module === 'med' && r.reviewStatus !== 'rejected' && (r.payload.planId ? r.payload.planId === plan.id : r.payload.name === plan.name))
        .map(r => r.date));
    const moved = new Map((plan.postpones || []).filter(p => p.to > p.from).map(p => [p.from, p.to]));
    const since = plan.autoPostponeSince;
    const out: string[] = [];
    let end = plan.planKind === 'course' ? plan.endDate : undefined;
    let day = medAnchor(plan);
    while (day <= until && (!end || day <= end)) {
        const to = moved.get(day);
        if (to && !taken.has(day)) {
            // 手動順延：療程的天數不變，結束日跟著往後
            if (end) end = addLocalDays(end, dayDiff(day, to));
            day = to;
            continue;
        }
        out.push(day);
        const missed = !!since && day >= since && day < today && !taken.has(day);
        // 沒吃就隔天再來；療程的天數不變，結束日也跟著往後一天
        if (missed && end) end = addLocalDays(end, 1);
        day = addLocalDays(day, missed ? 1 : interval);
    }
    return out;
};

/** 這天該不該吃。records 只有開了順延的計劃才用得到；today 是「沒吃」以哪天為界 */
export const isMedPlanDue = (plan: MedPlan, day: string, records: LifeRecord[] = [], today: string = getLocalDateKey()): boolean => {
    if (!plan.enabled) return false;
    if (medFollowsRecords(plan)) return walkDueDays(plan, records, day, today).includes(day);
    if (plan.planKind === 'course') {
        if (plan.startDate && day < plan.startDate) return false;
        if (plan.endDate && day > plan.endDate) return false;
    }
    const diff = dayDiff(medAnchor(plan), day);
    return diff >= 0 && diff % medInterval(plan) === 0;
};

/** from 起（含）下一個該吃的日子；往後找 120 天，療程結束了就沒有 */
export const nextMedDay = (plan: MedPlan, from: string, records: LifeRecord[] = [], today: string = getLocalDateKey()): string | undefined => {
    if (!plan.enabled) return undefined;
    const until = addLocalDays(from, 120);
    if (medFollowsRecords(plan)) return walkDueDays(plan, records, until, today).find(d => d >= from);
    for (let d = from; d <= until; d = addLocalDays(d, 1)) if (isMedPlanDue(plan, d, records, today)) return d;
    return undefined;
};

/** 這天能不能手動順延：隔幾天吃一次的、這天該吃、還沒打卡 */
export const canPostponeMed = (plan: MedPlan, day: string, records: LifeRecord[], today: string = getLocalDateKey()): boolean =>
    medInterval(plan) > 1 && isMedPlanDue(plan, day, records, today) && !medTakenRecord(plan, records, day);

/** 手動順延：day 那次改到隔天（同一天按第二次就再往後一天） */
export const postponeMed = (plan: MedPlan, day: string): MedPlan => {
    const to = addLocalDays(day, 1);
    const list = plan.postpones || [];
    const chained = list.find(p => p.to === day);
    return {
        ...plan,
        postpones: chained ? list.map(p => (p === chained ? { ...p, to } : p)) : [...list.filter(p => p.from !== day), { from: day, to }],
    };
};

/** 取消順延：這天本來要吃、被挪走的那次放回來 */
export const undoPostponeMed = (plan: MedPlan, from: string): MedPlan => {
    const list = (plan.postpones || []).filter(p => p.from !== from);
    const { postpones: _drop, ...rest } = plan;
    return list.length ? { ...rest, postpones: list } : rest;
};
/** 這天本來該吃、被手動挪走的（畫面上列「順延到哪天」） */
export const medPostponedFrom = (plan: MedPlan, day: string): string | undefined =>
    plan.enabled && medInterval(plan) > 1 ? plan.postpones?.find(p => p.from === day)?.to : undefined;
