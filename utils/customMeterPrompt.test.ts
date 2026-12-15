import { describe, it, expect } from 'vitest';
import {
    buildMeterMessages,
    buildMeterBatchPrompt,
    buildMeterTaskPrompt,
    looksLikeSetupAck,
    meterMaxTokens,
    parseMeterBatch,
    parseMeterReply,
    type MeterTask,
} from './customMeterPrompt';
import { buildInnerStateBlock } from './customMeterContext';

const HOUR = 3600_000;
const core: MeterTask = { kind: 'text', entry: { title: '核心心聲', prompt: '真實的內心想法，200字內' } };
const unsent: MeterTask = { kind: 'text', entry: { title: '撤回的心聲', prompt: '在輸入框打好又默默刪掉的未發送草稿，200字內' } };
const owning: MeterTask = { kind: 'number', entry: { title: '佔有慾', prompt: '對她的佔有慾', range: 'bipolar' } };

describe('心聲請求的結構', () => {
    it('資料放 system、任務放最後一則 user；資料裡的聊天規則說明不適用', () => {
        const msgs = buildMeterMessages('Julian', '## 人設\n人物獨立性：……\n## 最近的聊天記錄\nLiora: 晚安', [core]);
        expect(msgs.map(m => m.role)).toEqual(['system', 'user']);
        expect(msgs[0].content).toContain('<參考資料>');
        expect(msgs[0].content).toContain('人物獨立性：……');
        expect(msgs[0].content).toContain('不要確認收到');
        expect(msgs[0].content).toContain('這次都不適用');
        // 任務不在 system 裡，人設不在最後一則
        expect(msgs[0].content).not.toContain('真實的內心想法');
        expect(msgs[1].content).toContain('心聲「核心心聲」');
        expect(msgs[1].content).toContain('真實的內心想法，200字內');
        expect(msgs[1].content).not.toContain('Liora: 晚安');
    });

    it('好感度單條：照舊兩行格式，雙向的寫出負號', () => {
        const prompt = buildMeterTaskPrompt('Julian', owning);
        expect(prompt).toContain('好感度「佔有慾」');
        expect(prompt).toContain('-100 到 100');
        expect(prompt).toContain('第一行是分數');
        expect(prompt).toContain('負數帶負號');
    });

    it('上一次那段照聊天的時鐘算：時間停著就是剛剛', () => {
        const real = Date.UTC(2026, 11, 16, 2, 0);
        const story = Date.UTC(2026, 11, 4, 22, 0);
        const frozen = { now: story, at: () => story };
        const task: MeterTask = { kind: 'text', entry: { ...core.entry, content: '上次的心裡話', updatedAt: real - 10 * 24 * HOUR } };
        expect(buildMeterTaskPrompt('Julian', task, frozen)).toContain('上一次的心聲（剛剛）');
        expect(buildMeterTaskPrompt('Julian', task, { now: real, at: ms => ms })).toContain('上一次的心聲（約 10 天前）');
        // 上一次寫的「十天沒聯絡」不能被照抄下去
        expect(buildMeterTaskPrompt('Julian', task, frozen)).toContain('不要照抄');
    });

    it('好幾條一次寫：編號、各自的提示詞、標籤格式', () => {
        const prompt = buildMeterBatchPrompt('Julian', [core, unsent, owning]);
        expect(prompt).toContain('一次寫 3 條');
        expect(prompt).toContain('【1】心聲「核心心聲」');
        expect(prompt).toContain('【2】心聲「撤回的心聲」');
        expect(prompt).toContain('【3】好感度「佔有慾」');
        expect(prompt).toContain('<條目 n="編號">');
        expect(meterMaxTokens(1)).toBe(1200);
        expect(meterMaxTokens(3)).toBe(3600);
        expect(meterMaxTokens(20)).toBe(7200);
    });
});

describe('讀回覆', () => {
    it('Liora 回報的兩種崩法都當沒生成', () => {
        expect(looksLikeSetupAck('Julian Sterling 的角色設定與世界觀已載入。我會守住他的節奏。把下一段劇情交給我吧，baby')).toBe(true);
        expect(looksLikeSetupAck('妳這是打算把我的人生履歷、家族帳本交代清楚了？行，我會按照這套設定延續 Julian Sterling：人物獨立性……')).toBe(true);
        expect(parseMeterReply('角色設定已載入，請開始劇情。', core)).toBeNull();
    });

    it('正常的心裡話照收，不誤判', () => {
        const text = '她又在凌晨傳訊息來，我看了三遍才放下手機。不是不想回，是怕一回就停不下來。';
        expect(looksLikeSetupAck(text)).toBe(false);
        expect(parseMeterReply(text, core)).toEqual({ kind: 'text', content: text });
        expect(looksLikeSetupAck('鬧鐘設定好了，明天七點。我把她的照片設成桌布，又改回來。')).toBe(false);
    });

    it('好感度：分數夾範圍、那句心聲去引號', () => {
        expect(parseMeterReply('-130\n「她不該對別人笑」', owning)).toEqual({ kind: 'number', value: -100, note: '她不該對別人笑' });
        expect(parseMeterReply('沒有數字', owning)).toBeNull();
    });

    it('好幾條：照編號拆，順序亂、結尾標籤漏了也認得，缺的是 null', () => {
        const raw = [
            '<條目 n="3">72\n她是我的</條目>',
            '<條目 n="1">我想她了。',
            '<條目 n=2>打了「妳在哪」又刪掉。</條目>',
            '後面多寫的一句',
        ].join('\n');
        const out = parseMeterBatch(raw, [core, unsent, owning]);
        expect(out[0]).toEqual({ kind: 'text', content: '我想她了。' });
        expect(out[1]).toEqual({ kind: 'text', content: '打了「妳在哪」又刪掉。' });
        expect(out[2]).toEqual({ kind: 'number', value: 72, note: '她是我的' });

        const partial = parseMeterBatch('<條目 n="2">只寫了這條</條目>', [core, unsent]);
        expect(partial[0]).toBeNull();
        expect(partial[1]).toEqual({ kind: 'text', content: '只寫了這條' });
        // 整段在回應設定 → 那條不收
        expect(parseMeterBatch('<條目 n="1">設定已載入，劇情交給我。</條目>', [core])[0]).toBeNull();
    });
});

describe('聊天裡「你此刻的心裡話」的時間', () => {
    it('給了聊天時鐘就照故事時間說幾小時前', () => {
        const real = Date.UTC(2026, 11, 16, 2, 0);
        const entry = { id: 'a', title: '核心心聲', prompt: '', color: '#fff', content: '想她', shareWithChar: true, updatedAt: real - 5 * HOUR };
        expect(buildInnerStateBlock([entry], [], { now: real })).toContain('核心心聲（約 5 小時前）');
        const story = Date.UTC(2026, 11, 4, 22, 0);
        expect(buildInnerStateBlock([entry], [], { now: story, at: () => story })).toContain('核心心聲（剛剛）');
    });
});
