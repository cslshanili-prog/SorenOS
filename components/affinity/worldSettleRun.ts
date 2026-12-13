/**
 * 家園的好感度（plans/affinity.md 13.3）：成員之間的關係跟角色私聊、他們的故事讀寫同一套好感度。
 *
 * - 一拍演完：這位成員對「這一拍碰到的、建好檔的另一位成員」各結算一次（歷史＝這一拍他自己的經歷，只有他看得到的）。
 *   碰到＝演繹給了關係變化（relationships），或這一拍的文字裡提到對方。
 * - 落下的事件 id 記在那一段（WorldEpisode.affinity），重演那一拍／整段時撤回再重算。
 * - 建好檔的那幾條邊，家園的關係值跟著實際好感走（syncWorldRelationValues），演繹寫的 delta 不再加；label 照舊。
 * - NPC 不在這套裡，照家園自己的數字。
 * 失敗只記日誌，不擋演繹。
 */
import type { APIConfig, CharacterProfile, WorldCharBeat, WorldProfile } from '../../types';
import { resolveCharacterMeterApi } from '../../utils/characterApi';
import { runAffinityOnlyEval } from '../../utils/affinity/evalRun';
import { affinityForPair, affinityOn, pairTarget } from '../../utils/affinity/registry';
import { undoAffinityEventIds } from '../../utils/affinity/store';
import { matchPerson } from '../../utils/personMatch';
import { pairAffinityContext } from './pairMaterials';
import { ensurePairBuilt } from './pairSettleRun';

export type WorldAffinityRef = { charId: string; toId: string; eventIds: string[] };

const built = (x: CharacterProfile, y: CharacterProfile) => affinityOn(x) && !!affinityForPair(x.id, y.id)?.start;

/** 這一拍碰到了哪幾位成員（建好檔的那幾位） */
export function worldBeatTargets(beat: WorldCharBeat, beatText: string, members: CharacterProfile[], includeUnbuilt = false): CharacterProfile[] {
    const self = members.find(m => m.id === beat.charId);
    if (!self) return [];
    const ids = new Set<string>();
    for (const rd of beat.relationshipDeltas || []) {
        const hit = matchPerson(rd.withName, members);
        if (hit && hit.id !== self.id) ids.add(hit.id);
    }
    for (const m of members) {
        if (m.id === self.id || ids.has(m.id)) continue;
        const names = [m.name, ...(m.aliases || [])].map(n => n?.trim()).filter((n): n is string => !!n && n.length >= 2);
        if (names.some(n => beatText.includes(n))) ids.add(m.id);
    }
    return members.filter(m => ids.has(m.id) && (includeUnbuilt ? affinityOn(self) : built(self, m)));
}

/** 這一拍碰到、還沒建檔的那幾位：發建檔請求（跟角色私聊一樣，第一次有事要記時才建） */
export function requestWorldBeatBuilds(beat: WorldCharBeat, beatText: string, members: CharacterProfile[]): void {
    const self = members.find(m => m.id === beat.charId);
    if (!self) return;
    const all = worldBeatTargets(beat, beatText, members, true);
    for (const other of all) ensurePairBuilt(self, other);
}

export const WORLD_SETTLE_NOTE = (worldName: string, selfName: string, otherName: string) =>
    `這是家園「${worldName}」裡「${selfName}」這半天的經歷（TA 自己的視角），用戶不在場。只算這半天裡跟「${otherName}」之間真的發生、` +
    `「${selfName}」知道的事，「${selfName}」怎麼看「${otherName}」；之前的事已經算過了。`;

/** 幾拍各自結算（每位成員對他碰到的人），回傳落下的事件 */
export async function settleWorldBeats(args: {
    world: WorldProfile;
    beats: WorldCharBeat[];
    members: CharacterProfile[];
    apiConfig: APIConfig;
    beatText: (beat: WorldCharBeat) => string;
}): Promise<WorldAffinityRef[]> {
    const out: WorldAffinityRef[] = [];
    try {
        const jobs: Array<Promise<void>> = [];
        for (const beat of args.beats) {
            const self = args.members.find(m => m.id === beat.charId);
            if (!self) continue;
            const text = args.beatText(beat);
            requestWorldBeatBuilds(beat, text, args.members);
            for (const other of worldBeatTargets(beat, text, args.members)) {
                const api = resolveCharacterMeterApi(self, args.apiConfig);
                if (!api.baseUrl) continue;
                jobs.push((async () => {
                    let eventIds: string[] = [];
                    await runAffinityOnlyEval(self, other.name, pairAffinityContext(self, other), [], api, {
                        scene: 'pair', appName: '家園',
                        historyText: text,
                        historyTitle: `家園「${args.world.name}」這半天你的經歷`,
                        sceneNote: WORLD_SETTLE_NOTE(args.world.name, self.name, other.name),
                        target: pairTarget(self.id, other.id),
                        onLanded: ids => { eventIds = ids; },
                    });
                    if (eventIds.length) out.push({ charId: self.id, toId: other.id, eventIds });
                })().catch(e => console.warn('💞 [Affinity] world beat settle failed', e)));
            }
        }
        await Promise.all(jobs);
    } catch (e: any) {
        console.warn('💞 [Affinity] world settle failed (non-fatal):', e?.message);
    }
    return out;
}

/** 撤回某一段（或某一位）記下的好感度 */
export async function undoWorldAffinity(refs: WorldAffinityRef[] | undefined, charId?: string): Promise<void> {
    const ids = (refs || []).filter(r => !charId || r.charId === charId).flatMap(r => r.eventIds);
    if (!ids.length) return;
    try { await undoAffinityEventIds(ids, 'regenerate'); } catch (e) { console.warn('💞 [Affinity] world undo failed', e); }
}

/** 建好檔的成員之間，家園的關係值改成實際好感（沒有這條邊就補一條；label 不動） */
export function syncWorldRelationValues(world: WorldProfile, members: CharacterProfile[]): void {
    for (const x of members) {
        for (const y of members) {
            if (x.id === y.id || !built(x, y)) continue;
            const actual = affinityForPair(x.id, y.id)?.state?.actual;
            if (typeof actual !== 'number') continue;
            const value = Math.round(actual);
            const rel = world.relationships.find(r => r.fromId === x.id && r.toId === y.id);
            if (rel) rel.value = value;
            else world.relationships.push({ fromId: x.id, toId: y.id, value });
        }
    }
}
