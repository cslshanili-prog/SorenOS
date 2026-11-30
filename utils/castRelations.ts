/**
 * 提示詞「你身邊的人」（關係線第 6 批，plans/persona-line-batch6.md 第 6 節）：角色的關係清單，
 * 加上別人關係清單裡記到它的（不然生了一個聯姻對象，主角自己卻不知道）。主角配角都適用。純邏輯。
 *
 * 描述一律是「對方是我的什麼人」（站在寫清單那個角色的角度）：哥哥的清單裡對象選妹妹，寫「妹妹」。
 * 提示詞把方向寫死，不讓模型猜：自己的寫「「小雨」是你的：妹妹」，別人記到你的寫「在「哥哥」眼裡，你是TA的：妹妹」。
 *
 * 對象也可以是身份卡（2026-11-30）：`'user'`＝主線那張（舊資料），`'persona:<身份鍵>'`＝指定那張。
 * 它認識的每一張都列（每條線都知道全家），現在這條線的那張標出來；不認識的卡不列。
 */
import type { CharacterProfile } from '../types';

export const PERSONA_TARGET_PREFIX = 'persona:';
export const personaTargetId = (personaKey: string) => `${PERSONA_TARGET_PREFIX}${personaKey}`;

/** 關係對象是哪張身份卡（`'user'`＝主線那張）；對象是角色回 null */
export function relationPersonaKey(targetId: string, primaryPersonaKey: string): string | null {
    if (targetId === 'user') return primaryPersonaKey;
    if (targetId.startsWith(PERSONA_TARGET_PREFIX)) return targetId.slice(PERSONA_TARGET_PREFIX.length) || null;
    return null;
}

type Relation = { targetId: string; description: string };
type RelationSource = { id: string; name: string; relationships: ReadonlyArray<Relation> };

export const CAST_RELATION_LIMIT = 20;

export function castRelationLines(args: {
    char: Pick<CharacterProfile, 'id' | 'relationships'>;
    /** 所有有關係清單的角色（含自己也沒關係） */
    others: ReadonlyArray<RelationSource>;
    nameOf: (id: string) => string | null | undefined;
    /** 這個人的別名（plans/character-identity-fields.md 3.5）：有就寫在名字後面，聊到「Vivian」時角色才知道是清單上的誰 */
    aliasesOf?: (id: string) => ReadonlyArray<string> | null | undefined;
    /** 現在這條線的那張卡的名字 */
    userName: string;
    /** 身份卡：主線那張、現在這條線的那張（不給＝主線）、它認識哪幾張、各叫什麼。不給名字就只列現在這張 */
    persona?: {
        primaryKey: string;
        currentKey?: string;
        knownKeys: ReadonlyArray<string>;
        nameOf: (key: string) => string;
    };
    /** 跟某個角色的羈絆路線補一句（友情、親情線；plans/bond-batch1.md 2.2）。沒有就不加 */
    routeNoteOf?: (id: string) => string | undefined;
}): string[] {
    const { char, others, nameOf, aliasesOf, userName, persona, routeNoteOf } = args;
    const primaryKey = persona?.primaryKey ?? '';
    const currentKey = persona?.currentKey || primaryKey;
    const knows = (key: string) => !persona || key === currentKey || persona.knownKeys.includes(key);
    // 記了不只一張卡時，現在這條線的那張要標出來，不然分不清誰是正在說話的人
    const personaRels = (char.relationships || []).filter(r => r.description?.trim() && relationPersonaKey(r.targetId, primaryKey) !== null);
    const multiCard = new Set(personaRels.map(r => relationPersonaKey(r.targetId, primaryKey)).filter(k => k && knows(k))).size > 1;
    const withRoute = (id: string, line: string) => { const note = routeNoteOf?.(id); return note ? `${line}（${note}）` : line; };
    const tag = (id: string, name: string) => {
        const aliases = (aliasesOf?.(id) || []).filter(a => a && a !== name);
        return aliases.length ? `「${name}」（又叫 ${aliases.join('、')}）` : `「${name}」`;
    };
    const lines: string[] = [];
    const seen = new Set<string>();
    for (const r of char.relationships || []) {
        const desc = r.description?.trim();
        if (!desc) continue;
        const cardKey = relationPersonaKey(r.targetId, primaryKey);
        if (cardKey !== null) {
            if (!knows(cardKey)) continue;
            if (cardKey === currentKey) lines.push(`「${userName}」是你的：${desc}${multiCard ? '（就是現在跟你說話的這位）' : ''}`);
            else if (persona) lines.push(`「${persona.nameOf(cardKey)}」是你的：${desc}`);
            continue;
        }
        const name = nameOf(r.targetId);
        if (!name) continue;
        seen.add(r.targetId);
        lines.push(withRoute(r.targetId, `${tag(r.targetId, name)}是你的：${desc}`));
    }
    for (const o of others) {
        if (o.id === char.id) continue;
        for (const r of o.relationships) {
            const desc = r.description?.trim();
            if (r.targetId !== char.id || !desc) continue;
            lines.push(seen.has(o.id) ? `（在「${o.name}」眼裡，你是TA的：${desc}）` : withRoute(o.id, `在${tag(o.id, o.name)}眼裡，你是TA的：${desc}`));
        }
    }
    return lines.slice(0, CAST_RELATION_LIMIT);
}

export function formatCastRelationsBlock(args: Parameters<typeof castRelationLines>[0]): string {
    const lines = castRelationLines(args);
    if (!lines.length) return '';
    return `### 你身邊的人\n${lines.map(l => `- ${l}`).join('\n')}\n\n`;
}
