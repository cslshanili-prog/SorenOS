/**
 * 角色之間的好感度（plans/affinity.md 第 13 節）：建檔和結算要用的材料。
 *
 * 一個方向（X 怎麼看 Y）的背景＝X 的人設、X 眼中的 Y（角色卡上的關係、手機聯絡人的備註與瞭解、
 * 跟 Y 更早聊過的話題盒）、他們之間的羈絆段（pairBondSuffix）。跟你的那條線、你的名字一律不放：
 * 這是兩個角色之間的事，你不在場。
 */
import type { CharacterProfile, Message } from '../../types';
import { DB } from '../../utils/db';
import { charIdentityLines, charOneLiner } from '../../utils/charIdentity';
import { contactOf, loadPairMessages } from '../../utils/pairChatRun';
import { pairBondSuffix, topicText } from '../../utils/relationshipChat';
import { pairSpeakerOf } from '../../utils/pairLine';
import { messagePlainText } from '../../utils/bond/collect';

const clip = (s: string | undefined, n: number) => (s || '').replace(/\s+\n/g, '\n').trim().slice(0, n);

/** 人設放多長（寫到對方的那段常在後面，2026-12-15 從 4000 放寬） */
const PERSONA_MAX = 8000;

/** X 怎麼看 Y 的背景（評估、建檔的系統那段） */
export function pairAffinityContext(x: CharacterProfile, y: CharacterProfile): string {
    const lines: string[] = [];
    lines.push(`你是「${x.name}」。`);
    const ident = charIdentityLines(x);
    if (ident.length) lines.push(ident.join('\n'));
    const persona = clip(x.systemPrompt, PERSONA_MAX);
    if (persona) lines.push(`### 你的人設\n${persona}`);
    const yLine = charOneLiner(y);
    lines.push(`### 「${y.name}」是誰\n${yLine || `${y.name}（另一個角色，不是用戶）`}`);
    const rel = x.relationships?.find(r => r.targetId === y.id)?.description?.trim();
    if (rel) lines.push(`### 你角色卡上寫的你跟「${y.name}」的關係\n${clip(rel, 800)}`);
    const contact = contactOf(x, y);
    if (contact?.note?.trim()) lines.push(`### 你手機裡對「${y.name}」的備註（已確立的事實）\n${clip(contact.note, 600)}`);
    if (contact?.learned?.trim()) lines.push(`### 你對「${y.name}」逐漸積累的瞭解（TA 自己說的，未必屬實）\n${clip(contact.learned, 600)}`);
    const topics = topicText(contact?.topicBox);
    if (topics) lines.push(`### 你跟「${y.name}」更早聊過的（你自己的記憶）\n${clip(topics, 2400)}`);
    const bond = pairBondSuffix(x, y.name, y.id).trim();
    if (bond) lines.push(bond);
    return lines.join('\n\n');
}

/** 角色私聊線排成「名字：內容」一行一則；marked 裡的那幾則前面加「▶」（這一輪剛發生的） */
export function pairHistoryText(msgs: Message[], names: Map<string, string>, marked?: Set<number>, limit = 40): string {
    return msgs.slice(-limit).map(m => {
        const who = names.get(pairSpeakerOf(m) || '') || '某人';
        const text = messagePlainText(m).replace(/\s+/g, ' ').slice(0, 400);
        if (!text) return '';
        return `${marked?.has(m.id) ? '▶ ' : ''}${who}：${text}`;
    }).filter(Boolean).join('\n');
}

/** 舊數字當參考：手機聯絡人的好感、家園的關係值 */
export async function pairOldHints(x: CharacterProfile, y: CharacterProfile): Promise<string[]> {
    const hints: string[] = [];
    const contact = contactOf(x, y);
    if (contact && typeof contact.affinity === 'number' && contact.affinity !== 0) {
        hints.push(`以前手機聯絡人記的好感是 ${Math.round(contact.affinity)}（-100～100）`);
    }
    try {
        const worlds = await DB.getWorlds();
        for (const w of worlds) {
            const rel = w.relationships?.find(r => r.fromId === x.id && r.toId === y.id);
            if (rel) hints.push(`家園「${w.name || '世界'}」裡記的是 ${Math.round(rel.value)}${rel.label ? `（「${rel.label}」）` : ''}`);
        }
    } catch { /* 家園讀不到就算了 */ }
    return hints;
}

export { loadPairMessages };
