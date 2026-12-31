import { beforeEach, describe, expect, it, vi } from 'vitest';

// 羈絆邀請卡還沒回時，角色不再發第二張（plans/todo.md 羈絆第 1 批留下的小事）
const messages = new Map<number, any>();
let readFails = false;
vi.mock('../db', () => ({
    DB: {
        saveBond: vi.fn(async () => {}),
        getMessageById: vi.fn(async (id: number) => {
            if (readFails) throw new Error('boom');
            return messages.get(id) ?? null;
        }),
        updateMessageMetadata: vi.fn(async (id: number, fn: (prev: any) => any) => {
            const m = messages.get(id);
            if (m) m.metadata = fn(m.metadata);
        }),
    },
}));

import { canInviteBond } from './invite';
import { invitePendingHolds, markBondInvitePending, resolveBondInvite, settleBondInvitePending } from './inviteActions';
import { blankBond } from './model';
import { bondHasContent } from './openState';
import { bondById, setBondRegistry } from './registry';

const char = { id: 'c1', primaryPersonaKey: 'p1' } as any;
const BOND = 'c1::p1';
const card = (id: number, status = 'pending') => ({ id, type: 'bond_invite', metadata: { bondInvite: { text: '想留著', status, bondId: BOND } } });

beforeEach(() => {
    messages.clear();
    readFails = false;
    setBondRegistry([]);
});

describe('羈絆邀請卡等你回', () => {
    it('發了一張就記在那條線上：不再教、不收第二張；只記這個不算空間開了', async () => {
        expect(canInviteBond(char)).toBe(true);
        await markBondInvitePending(BOND, 42, 100);
        const b = bondById(BOND)!;
        expect(b.invitePending).toEqual({ messageId: 42, at: 100 });
        expect(canInviteBond(char)).toBe(false);
        expect(b.openState).toBeUndefined();
        expect(bondHasContent(b, { entries: 0, diaries: 0 })).toBe(false);
    });

    it('按好或先不要都放開等著的那筆', async () => {
        messages.set(42, card(42));
        await markBondInvitePending(BOND, 42, 100);
        await resolveBondInvite(messages.get(42), 'declined', 200);
        expect(bondById(BOND)!.invitePending).toBeUndefined();
        expect(bondById(BOND)!.inviteDeclinedAt).toBe(200);

        setBondRegistry([]);
        messages.set(43, card(43));
        await markBondInvitePending(BOND, 43, 300);
        await resolveBondInvite(messages.get(43), 'accepted', 400);
        expect(bondById(BOND)!.invitePending).toBeUndefined();
        expect(bondById(BOND)!.openState?.state).toBe('open');
    });

    it('卡還在等就留著；卡被刪了或已經回了就放開；讀不到先不動', async () => {
        setBondRegistry([
            { ...blankBond('c1::p1', 1), invitePending: { messageId: 1, at: 1 } },
            { ...blankBond('c2::p1', 1), invitePending: { messageId: 2, at: 1 } },
            { ...blankBond('c3::p1', 1), invitePending: { messageId: 3, at: 1 } },
        ]);
        messages.set(1, card(1));
        messages.set(3, card(3, 'declined'));
        expect(await settleBondInvitePending()).toBe(2);
        expect(bondById('c1::p1')!.invitePending).toEqual({ messageId: 1, at: 1 });
        expect(bondById('c2::p1')!.invitePending).toBeUndefined();
        expect(bondById('c3::p1')!.invitePending).toBeUndefined();

        readFails = true;
        setBondRegistry([{ ...blankBond('c4::p1', 1), invitePending: { messageId: 9, at: 1 } }]);
        expect(await settleBondInvitePending()).toBe(0);
        expect(bondById('c4::p1')!.invitePending).toBeDefined();
    });

    it('等著的判斷：只認還在等的邀請卡', () => {
        expect(invitePendingHolds(card(1) as any)).toBe(true);
        expect(invitePendingHolds(card(1, 'accepted') as any)).toBe(false);
        expect(invitePendingHolds({ type: 'text', metadata: {} } as any)).toBe(false);
        expect(invitePendingHolds(null)).toBe(false);
    });
});
