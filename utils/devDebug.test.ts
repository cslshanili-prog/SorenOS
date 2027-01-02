// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { appendDevDebugLog, clearDevDebugLog, readDevDebugLog, redactDevDebugSecrets, unlockDevDebug, updateDevDebugFlags } from './devDebug';

describe('dev debug privacy redaction', () => {
  it('never persists camera image data URLs in request detail logs', () => {
    expect(redactDevDebugSecrets({
      messages: [{
        role: 'user',
        content: [{ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,PRIVATEPIXELS' } }],
      }],
    })).toEqual({
      messages: [{
        role: 'user',
        content: [{ type: 'image_url', image_url: { url: '<image data omitted · 36 chars>' } }],
      }],
    });
  });
});

describe('捕獲日誌存進 localStorage 的上限', () => {
  it('這次開著都看得到；存下來的最多 20 萬字，留最新的，單獨一條就太大的跳過', () => {
    localStorage.clear();
    unlockDevDebug();
    updateDevDebugFlags(flags => ({ ...flags, captureEnabled: true, captureLogs: ['api'] }));
    clearDevDebugLog();
    for (let i = 0; i < 8; i++) appendDevDebugLog('api', { label: `l${i}`, data: { text: 'x'.repeat(40_000) } });
    appendDevDebugLog('api', { label: 'huge', data: { text: 'x'.repeat(300_000) } });

    expect(readDevDebugLog().map(e => e.label)).toEqual(['l0', 'l1', 'l2', 'l3', 'l4', 'l5', 'l6', 'l7', 'huge']);
    const key = Object.keys(localStorage).find(k => k.startsWith('sullyos.devDebug.log.v1'))!;
    const raw = localStorage.getItem(key)!;
    expect(raw.length).toBeLessThanOrEqual(200_000);
    expect(JSON.parse(raw).map((e: { label: string }) => e.label)).toEqual(['l4', 'l5', 'l6', 'l7']);
    updateDevDebugFlags(flags => ({ ...flags, captureEnabled: false }));
  });
});
