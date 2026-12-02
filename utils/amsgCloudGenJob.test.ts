import { describe, expect, it } from 'vitest';
import { buildCloudGenResult, parseCloudGenJobInput, parseCloudGenResult, readFinishReason } from './amsgCloudGenJob';

describe('amsgCloudGenJob', () => {
  it('輸入：認得的功能才收，訊息形狀要對', () => {
    const ok = parseCloudGenJobInput(JSON.stringify({ v: 1, purpose: 'personaSim', charId: 'c', charName: 'A', messages: [{ role: 'user', content: 'x' }] }));
    expect(ok).toMatchObject({ purpose: 'personaSim', notify: null });
    expect(parseCloudGenJobInput(JSON.stringify({ v: 1, purpose: 'schedule', charId: 'c', messages: [{ role: 'user', content: 'x' }] }))).toBeNull();
    expect(parseCloudGenJobInput(JSON.stringify({ v: 1, purpose: 'dream', charId: 'c', messages: [] }))).toBeNull();
    expect(parseCloudGenJobInput('nope')).toBeNull();
  });
  it('結果：來回一致', () => {
    const r = buildCloudGenResult({ jobId: 'j', purpose: 'dream', charId: 'c', text: 't', finishReason: 'length', generatedAt: 1 });
    expect(parseCloudGenResult(JSON.parse(JSON.stringify(r)))).toEqual(r);
    expect(parseCloudGenResult({ resultKind: 'other' })).toBeNull();
  });
  it('finish_reason 撈得到就撈', () => {
    expect(readFinishReason({ choices: [{ finish_reason: 'length' }] })).toBe('length');
    expect(readFinishReason(null)).toBeUndefined();
  });
});
