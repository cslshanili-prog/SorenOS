/**
 * 見面自訂預設的存取（meeting_presets 表）。預設在所有角色間共用；
 * 哪個角色用哪份記在角色的 dateMeetingPresetId。改過就發 MEETING_PRESET_UPDATED_EVENT，
 * 開著的見面畫面收到會重讀（編輯頁的自動存檔例外：關掉編輯頁才發一次）。
 */

import { DB } from '../db';
import type { DateStyleConfig } from '../../types';
import { buildBuiltinMeetingPresetDoc } from './builtin';
import { duplicatePresetDoc } from './edit';
import { parseStPreset } from './stImport';
import type { MeetingPresetDoc, MeetingPresetRecord } from './types';

export const MEETING_PRESET_UPDATED_EVENT = 'soren-meeting-preset-updated';

const notify = () => {
    try { window.dispatchEvent(new Event(MEETING_PRESET_UPDATED_EVENT)); } catch { /* 測試環境沒有 window */ }
};

const makeId = () => `mp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

export const importStPresetFile = async (rawText: string, fileName: string): Promise<MeetingPresetRecord> => {
    const doc = parseStPreset(rawText, fileName);
    const now = Date.now();
    const record: MeetingPresetRecord = { id: makeId(), name: doc.name, sourceFileName: fileName, doc, createdAt: now, updatedAt: now };
    await DB.saveMeetingPreset(record);
    notify();
    return record;
};

/** 通知開著的畫面重讀預設。編輯頁連續改的時候先不發（`silent`），關掉時才發這一次 */
export const notifyMeetingPresetUpdated = notify;

/**
 * 存一份預設。`silent`：只存不廣播——編輯頁的自動存檔用（2026-12-18 Liora 回報：見面裡改預設，
 * 每存一次見面畫面就整串重跑正則、裝飾卡片 iframe 全部重建，打一個字卡十幾秒）。
 */
export const saveMeetingPresetDoc = async (
    record: MeetingPresetRecord,
    doc: MeetingPresetDoc,
    opts: { silent?: boolean } = {},
): Promise<MeetingPresetRecord> => {
    const next: MeetingPresetRecord = { ...record, name: doc.name, doc, updatedAt: Date.now() };
    await DB.saveMeetingPreset(next);
    if (!opts.silent) notify();
    return next;
};

export const deleteMeetingPresetRecord = async (id: string): Promise<void> => {
    await DB.deleteMeetingPreset(id);
    notify();
};

/** 複製一份：新 id、名字加「（副本）」，原本那份不動 */
export const duplicateMeetingPresetRecord = async (record: MeetingPresetRecord): Promise<MeetingPresetRecord> => {
    const doc = duplicatePresetDoc(record.doc);
    const now = Date.now();
    const copy: MeetingPresetRecord = { id: makeId(), name: doc.name, sourceFileName: record.sourceFileName, doc, createdAt: now, updatedAt: now };
    await DB.saveMeetingPreset(copy);
    notify();
    return copy;
};

/** 內建規則複製成一份自訂預設（文風、人稱、深挖照這個角色現在的設定先開好） */
/** 把一份文件存成新的一列（預設 App 從私聊內建複製等用；doc 由呼叫端備好） */
export const saveNewMeetingPresetDoc = async (doc: MeetingPresetDoc): Promise<MeetingPresetRecord> => {
    const now = Date.now();
    const record: MeetingPresetRecord = { id: makeId(), name: doc.name, doc, createdAt: now, updatedAt: now };
    await DB.saveMeetingPreset(record);
    notify();
    return record;
};

export const copyBuiltinMeetingPreset = async (config?: DateStyleConfig): Promise<MeetingPresetRecord> => {
    const doc = duplicatePresetDoc(buildBuiltinMeetingPresetDoc(config));
    const now = Date.now();
    const record: MeetingPresetRecord = { id: makeId(), name: doc.name, doc, createdAt: now, updatedAt: now };
    await DB.saveMeetingPreset(record);
    notify();
    return record;
};
