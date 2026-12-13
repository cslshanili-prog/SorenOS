/**
 * 角色之間的好感度結算（plans/affinity.md 13.3）：角色私聊聊完一輪、私訊來回落地、查手機的雙向對話之後叫一次。
 *
 * 兩個方向各算各的（A 怎麼看 B、B 怎麼看 A），只算建好檔的方向；用看的那位自己的情緒 API。
 * 落地後把手機聯絡人的「好感」改成好感度的實際好感，舊的 [[Δ]] 在建好檔的方向已經不寫了（commitPairToPhones）。
 * 失敗只記日誌，不擋聊天。
 */
import type { APIConfig, CharacterProfile } from '../../types';
import { resolveCharacterMeterApi } from '../../utils/characterApi';
import { runAffinityOnlyEval } from '../../utils/affinity/evalRun';
import { affinityForPair, affinityOn, pairTarget } from '../../utils/affinity/registry';
import { requestAffinityBuild } from '../../utils/affinity/store';
import { contactOf, loadPairMessages } from '../../utils/pairChatRun';
import { pairAffinityContext, pairHistoryText } from './pairMaterials';

type Updater = (id: string, updates: Partial<CharacterProfile> | ((prev: CharacterProfile) => Partial<CharacterProfile>)) => void;
type FnUpdater = (id: string, updates: (prev: CharacterProfile) => Partial<CharacterProfile>) => void;

/** 角色之間的場合說明（接在任務那行後面） */
export const PAIR_SETTLE_NOTE = (selfName: string, otherName: string) =>
    `這是「${selfName}」和「${otherName}」兩個角色之間的私下對話，用戶不在場。只算「${selfName}」怎麼看「${otherName}」；` +
    `標「▶」的是這一輪剛發生的，之前的只是背景、已經算過了，不要重算。`;

/** 好感度的實際好感寫回手機聯絡人（查手機、角色私聊頁讀的那格） */
export function mirrorPairContact(owner: CharacterProfile, partner: CharacterProfile, updateCharacter: FnUpdater): void {
    const actual = affinityForPair(owner.id, partner.id)?.state?.actual;
    if (typeof actual !== 'number' || !contactOf(owner, partner)) return;
    const value = Math.round(actual);
    updateCharacter(owner.id, prev => {
        const contacts = prev.phoneState?.contacts;
        const hit = contactOf(prev, partner);
        if (!contacts || !hit || hit.affinity === value) return {};
        return { phoneState: { ...prev.phoneState!, contacts: contacts.map(c => (c === hit ? { ...c, affinity: value } : c)) } };
    });
}

/**
 * x 對 y 還沒建檔：發建檔請求（OSContext 收到後跑 runPairAffinityBuild，估算會讀到這一輪），這次先不算。
 * 跟你的私聊一樣：第一次有事要記時才建。正在建、關掉好感度的不發。回 true＝已經建好可以結算。
 */
export function ensurePairBuilt(x: CharacterProfile, y: CharacterProfile): boolean {
    if (!affinityOn(x)) return false;
    const rec = affinityForPair(x.id, y.id);
    if (rec?.start) return true;
    if (!rec?.building) requestAffinityBuild(x, pairTarget(x.id, y.id));
    return false;
}

/** 線尾你代說的那幾則（按「讓 TA 回」之前存的；結算時跟回覆算同一輪） */
export function trailingImpersonatedIds(msgs: Array<{ id: number; metadata?: any }>): number[] {
    const out: number[] = [];
    for (let i = msgs.length - 1; i >= 0 && msgs[i].metadata?.impersonated; i--) out.unshift(msgs[i].id);
    return out;
}

/**
 * 這一輪（messageIds＝這輪存進角色私聊線的那幾則）兩個方向各結算一次。
 * 回傳哪幾個方向真的落了（測試、日誌用）。
 */
export async function settlePairRound(args: {
    a: CharacterProfile;
    b: CharacterProfile;
    messageIds: number[];
    apiConfig: APIConfig;
    updateCharacter: Updater;
}): Promise<Array<{ fromId: string; toId: string }>> {
    const { a, b, apiConfig } = args;
    const ids = args.messageIds.filter(id => typeof id === 'number');
    if (!ids.length) return [];
    const landed: Array<{ fromId: string; toId: string }> = [];
    try {
        const dirs = [[a, b], [b, a]].filter(([x, y]) => ensurePairBuilt(x, y));
        if (!dirs.length) return [];
        const msgs = await loadPairMessages(a.id, b.id);
        const names = new Map([[a.id, a.name], [b.id, b.name]]);
        const marked = new Set(ids);
        await Promise.all(dirs.map(async ([x, y]) => {
            const api = resolveCharacterMeterApi(x, apiConfig);
            if (!api.baseUrl) return;
            const ok = await runAffinityOnlyEval(x, y.name, pairAffinityContext(x, y), [], api, {
                scene: 'pair', appName: '角色私聊', messageIds: ids,
                historyText: pairHistoryText(msgs, names, marked, 40),
                historyTitle: `你和「${y.name}」最近的私聊`,
                sceneNote: PAIR_SETTLE_NOTE(x.name, y.name),
                target: pairTarget(x.id, y.id),
            });
            if (!ok) return;
            landed.push({ fromId: x.id, toId: y.id });
            mirrorPairContact(x, y, args.updateCharacter);
        }));
    } catch (e: any) {
        console.warn('💞 [Affinity] pair settle failed (non-fatal):', e?.message);
    }
    return landed;
}
