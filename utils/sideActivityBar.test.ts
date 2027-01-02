import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

vi.mock('../context/OSContext', () => ({
    useOS: () => ({ characters: [], groups: [], updateCharacter: () => {}, updateGroup: () => {}, addToast: () => {} }),
}));
vi.mock('../components/chat/sideCloud', () => ({ cancelSideCloudQueue: async () => 0, sideCloudWaiting: () => 0 }));
vi.mock('./sideMessageRun', () => ({ runningSideDms: () => 0 }));

import SideActivityBar from '../components/chat/SideActivityBar';
import { __resetSideMemory, noteThinking, stopAllSide } from './sideThink';

const html = () => renderToStaticMarkup(createElement(SideActivityBar));
beforeEach(() => { localStorage.clear(); __resetSideMemory(); });

// 2027-01-02：TA 每 30 秒想一次、每次都決定不找人，這條一直沒出現，停不掉
describe('訊息列表頂端「私下找人進行中」：光是在想也算', () => {
    it('沒事不出現；正在想就出現、能按停', () => {
        expect(html()).toBe('');
        const done = noteThinking('Julian', Date.now());
        expect(html()).toContain('Julian 正在想要不要找人');
        expect(html()).toContain('全部停下');
        done();
        // 聊完想一次是常態，想完就收起來
        expect(html()).toBe('');
    });

    it('這陣子一直在想（沒找人）：寫出想了幾次；按「全部停下」就收起來', () => {
        for (let i = 3; i > 0; i -= 1) noteThinking('Julian', Date.now() - i * 30_000)();
        expect(html()).toContain('最近 15 分鐘想了 3 次要不要找人');
        stopAllSide(Date.now());
        expect(html()).toBe('');
    });
});
