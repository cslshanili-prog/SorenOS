/**
 * 角色私聊線的刪改（2026-12-01，用戶反饋：角色私聊跑完 OOC 想刪改，私聊頁不能動、查手機刪了又回來）。
 *
 * 角色私聊只存一份（utils/pairLine.ts 的那條線），兩邊查手機聯繫人裡的聊天是它的抄本。
 * 以前查手機只改抄本，下一輪一聊又照線整份重寫，刪掉的全回來。現在一律改線，再照線重寫兩邊抄本。
 *
 * - 純邏輯：腳本的每一行對回哪則訊息的第幾行（pairTurnRefs）、刪幾行／改一行要怎麼動訊息、話題盒水位線怎麼退。
 * - App 那半：applyPairEdit 動資料庫、syncPairPhones 重寫兩邊抄本（紀錄、水位線、聊天裡那張查手機卡片）。
 */
import type { CharacterProfile, Message, PhoneEvidence } from '../types';
import { DB } from './db';
import { rollbackAffinityForMessages } from './affinity/store';
import { mirrorPairContact } from '../components/affinity/pairSettleRun';
import { normName } from './relationshipChat';
import { pairLineId, pairSpeakerOf, pairTranscript } from './pairLine';
import { forgetPairMarks } from './pairArchiveMarks';

type Updater = (id: string, updates: (prev: CharacterProfile) => Partial<CharacterProfile>) => void;

/** 腳本裡的一行：哪則訊息、那則的第幾行（一則訊息可能好幾行） */
export interface PairTurnRef {
    messageId: number;
    part: number;
    isMe: boolean;
    text: string;
}

const linesOf = (content: unknown): string[] =>
    typeof content === 'string' ? content.split('\n').map(l => l.trim()).filter(Boolean) : [];

/** 照時間排好（跟 loadPairMessages 同一個排法） */
export const sortPairMessages = <T extends Pick<Message, 'timestamp' | 'id'>>(msgs: T[]): T[] =>
    [...msgs].sort((x, y) => x.timestamp - y.timestamp || x.id - y.id);

/**
 * viewer 眼中的腳本一行一行對回訊息。跟 pairTranscript → parseTranscript 出來的行數、順序一致
 * （多行訊息每行算一行，空內容不算）。
 */
export function pairTurnRefs(msgs: Array<Pick<Message, 'id' | 'timestamp' | 'content' | 'metadata' | 'charId'>>, viewerId: string): PairTurnRef[] {
    const out: PairTurnRef[] = [];
    for (const m of sortPairMessages(msgs)) {
        const isMe = pairSpeakerOf(m) === viewerId;
        linesOf(m.content).forEach((text, part) => out.push({ messageId: m.id, part, isMe, text }));
    }
    return out;
}

export interface PairEditPlan {
    /** 整則刪掉 */
    deleteIds: number[];
    /** 改內容（刪掉其中幾行、或改一行） */
    updates: Array<{ id: number; content: string }>;
    /** 腳本裡被拿掉的是第幾行（算話題盒水位線要退多少） */
    removedTurns: number[];
    /** 改一則訊息讓它多了幾行（在第 at 行之後）：水位線在它後面的話跟著往後挪 */
    grow?: { at: number; by: number };
}

const contentOf = (msgs: Array<Pick<Message, 'id' | 'content'>>, id: number) => msgs.find(m => m.id === id)?.content;

/** 刪掉腳本裡的這幾行（查手機用下標選的）：整則都刪光的訊息刪掉，刪一部分的改內容 */
export function planDeleteTurns(msgs: Array<Pick<Message, 'id' | 'timestamp' | 'content' | 'metadata' | 'charId'>>, viewerId: string, turnIdxs: number[]): PairEditPlan {
    const refs = pairTurnRefs(msgs, viewerId);
    const drop = new Set(turnIdxs.filter(i => i >= 0 && i < refs.length));
    const byMsg = new Map<number, { keep: string[]; dropped: number }>();
    refs.forEach((r, i) => {
        const cur = byMsg.get(r.messageId) || { keep: [], dropped: 0 };
        if (drop.has(i)) cur.dropped++; else cur.keep.push(r.text);
        byMsg.set(r.messageId, cur);
    });
    const plan: PairEditPlan = { deleteIds: [], updates: [], removedTurns: [...drop].sort((a, b) => a - b) };
    for (const [id, v] of byMsg) {
        if (!v.dropped) continue;
        if (v.keep.length) plan.updates.push({ id, content: v.keep.join('\n') });
        else plan.deleteIds.push(id);
    }
    return plan;
}

/** 整則刪掉這幾則訊息（角色私聊頁用） */
export function planDeleteMessages(msgs: Array<Pick<Message, 'id' | 'timestamp' | 'content' | 'metadata' | 'charId'>>, viewerId: string, ids: number[]): PairEditPlan {
    const set = new Set(ids);
    const refs = pairTurnRefs(msgs, viewerId);
    return {
        deleteIds: msgs.filter(m => set.has(m.id)).map(m => m.id),
        updates: [],
        removedTurns: refs.map((r, i) => (set.has(r.messageId) ? i : -1)).filter(i => i >= 0),
    };
}

/** 從這則開始（含）後面全部刪掉：OOC 了退回去重來 */
export function planRewindFrom(msgs: Array<Pick<Message, 'id' | 'timestamp' | 'content' | 'metadata' | 'charId'>>, viewerId: string, fromId: number): PairEditPlan {
    const sorted = sortPairMessages(msgs);
    const at = sorted.findIndex(m => m.id === fromId);
    if (at < 0) return { deleteIds: [], updates: [], removedTurns: [] };
    return planDeleteMessages(msgs, viewerId, sorted.slice(at).map(m => m.id));
}

/** 改腳本裡的某一行（查手機）：說話的人不變，只換那一行的字 */
export function planEditTurn(msgs: Array<Pick<Message, 'id' | 'timestamp' | 'content' | 'metadata' | 'charId'>>, viewerId: string, turnIdx: number, text: string): PairEditPlan | null {
    const refs = pairTurnRefs(msgs, viewerId);
    const ref = refs[turnIdx];
    const clean = text.trim();
    if (!ref || !clean) return null;
    const lines = linesOf(contentOf(msgs, ref.messageId));
    lines[ref.part] = clean;
    return { deleteIds: [], updates: [{ id: ref.messageId, content: lines.join('\n') }], removedTurns: [] };
}

/** 角色私聊頁改一整則訊息：內容換掉，少了幾行算拿掉、多了幾行記在 grow */
export function planEditMessage(msgs: Array<Pick<Message, 'id' | 'timestamp' | 'content' | 'metadata' | 'charId'>>, viewerId: string, id: number, text: string): PairEditPlan | null {
    const clean = text.split('\n').map(l => l.trim()).filter(Boolean);
    if (!clean.length) return null;
    const refs = pairTurnRefs(msgs, viewerId);
    const idxs = refs.map((r, i) => (r.messageId === id ? i : -1)).filter(i => i >= 0);
    if (!msgs.some(m => m.id === id)) return null;
    const plan: PairEditPlan = { deleteIds: [], updates: [{ id, content: clean.join('\n') }], removedTurns: [] };
    if (clean.length < idxs.length) plan.removedTurns = idxs.slice(clean.length);
    else if (clean.length > idxs.length && idxs.length) plan.grow = { at: idxs[idxs.length - 1], by: clean.length - idxs.length };
    return plan;
}

/** 拿掉 removedTurns 這幾行（或在 grow.at 後面多了幾行）之後，話題盒的水位線（已經整理到第幾行）要挪到哪 */
export const adjustArchivedThru = (mark: number | undefined, removedTurns: number[], grow?: { at: number; by: number }): number => {
    const m = mark ?? 0;
    const shifted = grow && grow.at < m ? m + grow.by : m;
    return Math.max(0, shifted - removedTurns.filter(i => i < m).length);
};

// ───────────────────────── App 那半 ─────────────────────────

const isChatWith = (r: PhoneEvidence, contactId: string | undefined, name: string) =>
    r.type === 'chat' && (r.contactId === contactId || normName(r.title) === normName(name));

/** 查手機卡片的內容（跟查手機頁送進聊天的那張同一個寫法） */
const phoneCardFields = (partnerName: string, detail: string) => ({
    content: `[你手機的聊天軟件] 你和「${partnerName}」的對話：${detail.replace(/\n/g, ' ')}`,
    metadata: { phoneCard: { app: '聊天軟件', kind: 'chat', title: partnerName, detail } },
});

/**
 * 照線重寫兩邊查手機的抄本：紀錄的內容、話題盒水位線（照拿掉的行退；clear 就連話題盒一起清），
 * 聊天裡那張「你手機的聊天軟件」卡片原地換成新內容（線空了就刪掉卡片和紀錄）。
 */
export async function syncPairPhones(args: {
    a: CharacterProfile;
    b: CharacterProfile;
    /** 動過之後線上的訊息 */
    msgs: Message[];
    removedTurns?: number[];
    grow?: { at: number; by: number };
    clear?: boolean;
    updateCharacter: Updater;
}): Promise<void> {
    const { a, b, msgs, updateCharacter } = args;
    // 水位線照聯絡人上改過的算，剛整理完記下的那份不要了
    if (args.clear || args.removedTurns?.length || args.grow) forgetPairMarks(pairLineId(a.id, b.id));
    for (const [owner, partner] of [[a, b], [b, a]] as const) {
        const contact = owner.phoneState?.contacts?.find(c => c.linkedCharId === partner.id || normName(c.name) === normName(partner.name));
        const detail = args.clear ? '' : pairTranscript(msgs, owner.id);
        const record = (owner.phoneState?.records || []).find(r => isChatWith(r, contact?.id, partner.name));
        if (record?.systemMessageId) {
            try {
                if (detail) await DB.replaceMessageFields(record.systemMessageId, phoneCardFields(partner.name, detail) as any);
                else await DB.deleteMessage(record.systemMessageId);
            } catch (e) { console.warn('[角色私聊] 查手機卡片沒換成', e); }
        }
        updateCharacter(owner.id, cur => {
            const records = cur.phoneState?.records || [];
            const nextRecords = detail
                ? records.map(r => (isChatWith(r, contact?.id, partner.name) ? { ...r, detail } : r))
                : records.filter(r => !isChatWith(r, contact?.id, partner.name));
            const contacts = (cur.phoneState?.contacts || []).map(c => {
                if (!contact || c.id !== contact.id) return c;
                if (args.clear) return { ...c, topicBox: [], archivedThru: 0, palaceThru: 0 };
                // 記憶寫進宮殿到哪（utils/pairArchiveMarks.ts）跟話題盒那條同一把尺，一起挪
                return {
                    ...c,
                    archivedThru: adjustArchivedThru(c.archivedThru, args.removedTurns || [], args.grow),
                    ...(c.palaceThru !== undefined ? { palaceThru: adjustArchivedThru(c.palaceThru, args.removedTurns || [], args.grow) } : {}),
                };
            });
            return { phoneState: { ...cur.phoneState, records: nextRecords, contacts } };
        });
    }
}

/** 動資料庫照計畫刪改，再重寫兩邊抄本；回傳動過之後線上的訊息 */
export async function applyPairEdit(args: {
    a: CharacterProfile;
    b: CharacterProfile;
    plan: PairEditPlan;
    updateCharacter: Updater;
}): Promise<Message[]> {
    const { a, b, plan } = args;
    for (const u of plan.updates) {
        await DB.updateMessage(u.id, u.content);
        // 原文改了，舊譯文（utils/pairTranslate.ts）和「沒翻成」一起拿掉
        await DB.updateMessageMetadata(u.id, prev => {
            if (!prev || (!('pairTranslation' in prev) && !('translationFailed' in prev))) return prev;
            const { pairTranslation: _t, translationFailed: _f, ...rest } = prev;
            return rest;
        });
    }
    if (plan.deleteIds.length) {
        // 好感度（plans/affinity.md 13.3）：刪掉的那幾則記過的事一起撤回（兩個方向都掃）；失敗不擋刪除
        await rollbackAffinityForMessages(null, plan.deleteIds, 'message').catch(e => console.warn('💞 [Affinity] pair rollback failed', e));
        await DB.deleteMessages(plan.deleteIds);
    }
    const msgs = sortPairMessages(await DB.getMessagesByCharId(pairLineId(a.id, b.id), true));
    await syncPairPhones({ a, b, msgs, removedTurns: plan.removedTurns, grow: plan.grow, updateCharacter: args.updateCharacter });
    if (plan.deleteIds.length) {
        // 撤回之後聯絡人那格跟著好感度回去
        mirrorPairContact(a, b, args.updateCharacter);
        mirrorPairContact(b, a, args.updateCharacter);
    }
    return msgs;
}

/** 清空這段角色私聊：線上的訊息全刪，兩邊抄本、話題盒、水位線一起清（從訊息列表消失） */
export async function clearPairLine(args: { a: CharacterProfile; b: CharacterProfile; updateCharacter: Updater }): Promise<void> {
    await DB.clearMessages(pairLineId(args.a.id, args.b.id));
    await syncPairPhones({ a: args.a, b: args.b, msgs: [], clear: true, updateCharacter: args.updateCharacter });
}
