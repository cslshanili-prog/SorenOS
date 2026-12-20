/**
 * 向量化、重排的預設與備援鏈（plans/api-center-failover.md「向量化與重排的備援」）——純邏輯。
 *
 * 預設和鏈都存在記憶宮殿設定（memoryPalaceConfig）：embeddingPresets／rerankPresets、embeddingChain／rerankChain。
 * 攔截器（OSContext）照這裡排出能用的鏈；向量化不同模型、不同維度的預設在這裡就濾掉，
 * 之後改了記憶宮殿的向量化模型，舊的鏈不會偷偷拿別的模型頂上。
 */
import type { RetrievalApiPreset, RetrievalFailoverConfig } from '../types';
import { embeddingPresetBlock, failoverModeOf, type ChainEntry, type FailoverMode, type RetrievalFailoverSlot } from './apiFailover';

const cleanPreset = (p: unknown): RetrievalApiPreset | null => {
    if (!p || typeof p !== 'object') return null;
    const r = p as Record<string, unknown>;
    const id = typeof r.id === 'string' ? r.id.trim() : '';
    if (!id) return null;
    const dims = Number(r.dimensions);
    return {
        id,
        name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : '沒取名字',
        baseUrl: typeof r.baseUrl === 'string' ? r.baseUrl.trim() : '',
        apiKey: typeof r.apiKey === 'string' ? r.apiKey.trim() : '',
        model: typeof r.model === 'string' ? r.model.trim() : '',
        ...(Number.isFinite(dims) && dims > 0 ? { dimensions: Math.round(dims) } : {}),
    };
};

const cleanIds = (ids: unknown, presets: RetrievalApiPreset[] | undefined): string[] | undefined => {
    if (!Array.isArray(ids)) return undefined;
    const known = new Set((presets || []).map(p => p.id));
    const out: string[] = [];
    for (const id of ids) {
        if (typeof id === 'string' && known.has(id) && !out.includes(id)) out.push(id);
    }
    return out;
};

/** 讀設定／還原備份時整理一遍：壞掉的預設丟掉、鏈裡指不到預設的 id 丟掉；四格都沒有就回空物件（舊設定一字不差） */
export const normalizeRetrievalFailover = (value?: Partial<RetrievalFailoverConfig> | null): RetrievalFailoverConfig => {
    const out: RetrievalFailoverConfig = {};
    if (!value) return out;
    if (Array.isArray(value.embeddingPresets)) out.embeddingPresets = value.embeddingPresets.map(cleanPreset).filter((p): p is RetrievalApiPreset => !!p);
    if (Array.isArray(value.rerankPresets)) out.rerankPresets = value.rerankPresets.map(cleanPreset).filter((p): p is RetrievalApiPreset => !!p);
    const ec = cleanIds(value.embeddingChain, out.embeddingPresets);
    if (ec) out.embeddingChain = ec;
    const rc = cleanIds(value.rerankChain, out.rerankPresets);
    if (rc) out.rerankChain = rc;
    // 輪班（2026-12-20）：只記 'stay'，沒設＝回去（舊設定一字不差）
    if (value.embeddingChainMode === 'stay') out.embeddingChainMode = 'stay';
    if (value.rerankChainMode === 'stay') out.rerankChainMode = 'stay';
    return out;
};

export const presetsOfSlot = (cfg: RetrievalFailoverConfig, slot: RetrievalFailoverSlot): RetrievalApiPreset[] =>
    (slot === 'embedding' ? cfg.embeddingPresets : cfg.rerankPresets) || [];
export const chainIdsOfSlot = (cfg: RetrievalFailoverConfig, slot: RetrievalFailoverSlot): string[] =>
    (slot === 'embedding' ? cfg.embeddingChain : cfg.rerankChain) || [];
/** 這條鏈換過去之後怎麼辦：'stay'＝輪班，其他＝回去 */
export const chainModeOfSlot = (cfg: RetrievalFailoverConfig, slot: RetrievalFailoverSlot): FailoverMode =>
    failoverModeOf(slot === 'embedding' ? cfg.embeddingChainMode : cfg.rerankChainMode);

/** 這個預設現在能不能排進鏈；向量化要同模型同維度，重排什麼模型都行（分數不存起來，換模型不影響舊記憶） */
export const retrievalPresetBlock = (
    slot: RetrievalFailoverSlot,
    preset: RetrievalApiPreset,
    current: { model: string; dimensions?: number },
): string | null => {
    if (!preset.baseUrl || !preset.apiKey || !preset.model) return '網址、Key、模型沒填齊';
    return slot === 'embedding' ? embeddingPresetBlock(preset, current) : null;
};

/** 攔截器用的鏈：照順序、只留現在能用的 */
export const retrievalChain = (
    cfg: RetrievalFailoverConfig,
    slot: RetrievalFailoverSlot,
    current: { model: string; dimensions?: number },
): ChainEntry[] => {
    const presets = presetsOfSlot(cfg, slot);
    return chainIdsOfSlot(cfg, slot)
        .map(id => presets.find(p => p.id === id))
        .filter((p): p is RetrievalApiPreset => !!p && !retrievalPresetBlock(slot, p, current))
        .map(p => ({ presetId: p.id, name: p.name, baseUrl: p.baseUrl, apiKey: p.apiKey, model: p.model }));
};

/** 改某個槽的預設或鏈，回要交給 updateMemoryPalaceConfig 的那一塊 */
export const retrievalPatch = (
    slot: RetrievalFailoverSlot,
    next: { presets?: RetrievalApiPreset[]; chain?: string[]; mode?: FailoverMode },
): RetrievalFailoverConfig => {
    const out: RetrievalFailoverConfig = {};
    if (next.presets) out[slot === 'embedding' ? 'embeddingPresets' : 'rerankPresets'] = next.presets;
    if (next.chain) out[slot === 'embedding' ? 'embeddingChain' : 'rerankChain'] = next.chain;
    if (next.mode) out[slot === 'embedding' ? 'embeddingChainMode' : 'rerankChainMode'] = next.mode;
    return out;
};

/** 刪預設時順便從鏈裡拿掉 */
export const removeRetrievalPreset = (cfg: RetrievalFailoverConfig, slot: RetrievalFailoverSlot, id: string): RetrievalFailoverConfig =>
    retrievalPatch(slot, {
        presets: presetsOfSlot(cfg, slot).filter(p => p.id !== id),
        chain: chainIdsOfSlot(cfg, slot).filter(x => x !== id),
    });

export const newRetrievalPresetId = (slot: RetrievalFailoverSlot): string =>
    `${slot}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
