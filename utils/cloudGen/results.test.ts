import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../apps/PersonaSim', () => ({
  finishPersonaScript: (text: string, fr?: string) => {
    if (fr === 'length') throw new Error('演出生成被截斷');
    return { title: text, beats: [{ kind: 'end' }] };
  },
}));
vi.mock('../../apps/DreamTheater', () => ({
  finishDreamScript: (text: string) => ({ archetype: text, fragments: [] }),
}));
vi.mock('../analytics', () => ({ trackEvent: vi.fn() }));

import { applyCloudGenResult } from './results';
import { addCloudGenPending, findCloudGenPending } from './pending';
import { buildCloudGenResult } from '../amsgCloudGenJob';
import { personaSimStore } from '../personaSimStore';
import { dreamSimStore } from '../dreamSimStore';

beforeEach(() => {
  localStorage.clear();
  personaSimStore.reset();
  dreamSimStore.reset();
});

describe('applyCloudGenResult', () => {
  it('對得上在飛的那份：用原本的解析落地成「就緒」，記成落過地', async () => {
    addCloudGenPending({ jobId: 'j1', purpose: 'personaSim', charId: 'c1', charName: '沈硯', at: Date.now(), meta: { mode: 'event', theme: '告白當天' } });
    const ok = await applyCloudGenResult(buildCloudGenResult({ jobId: 'j1', purpose: 'personaSim', charId: 'c1', text: '劇本', generatedAt: 1 }));
    expect(ok).toBe(true);
    expect(personaSimStore.get()).toMatchObject({ status: 'ready', mode: 'event', theme: '告白當天', charId: 'c1', cloud: true });
    expect(findCloudGenPending('j1')).toBeNull();
    // 同一份再送一次：不重複落地
    personaSimStore.reset();
    expect(await applyCloudGenResult(buildCloudGenResult({ jobId: 'j1', purpose: 'personaSim', charId: 'c1', text: '劇本', generatedAt: 1 }))).toBe(true);
    expect(personaSimStore.get().status).toBe('idle');
  });

  it('截斷照原本規則報錯', async () => {
    addCloudGenPending({ jobId: 'j2', purpose: 'personaSim', charId: 'c1', charName: '沈硯', at: Date.now() });
    await applyCloudGenResult(buildCloudGenResult({ jobId: 'j2', purpose: 'personaSim', charId: 'c1', text: 'x', finishReason: 'length', generatedAt: 1 }));
    expect(personaSimStore.get().status).toBe('error');
  });

  it('沒有在飛記錄（又按了一次、或改在本機跑）：收下就丟', async () => {
    expect(await applyCloudGenResult(buildCloudGenResult({ jobId: 'zz', purpose: 'dream', charId: 'c1', text: 'sea', generatedAt: 1 }))).toBe(true);
    expect(dreamSimStore.get().status).toBe('idle');
  });

  it('那格正在顯示別的角色：先不銷帳，下次再來', async () => {
    addCloudGenPending({ jobId: 'j3', purpose: 'dream', charId: 'c1', charName: '沈硯', at: Date.now() });
    dreamSimStore.set({ status: 'loading', charId: 'c2', charName: '林晚' });
    expect(await applyCloudGenResult(buildCloudGenResult({ jobId: 'j3', purpose: 'dream', charId: 'c1', text: 'sea', generatedAt: 1 }))).toBe(false);
    expect(findCloudGenPending('j3')).not.toBeNull();
    dreamSimStore.reset();
    expect(await applyCloudGenResult(buildCloudGenResult({ jobId: 'j3', purpose: 'dream', charId: 'c1', text: 'sea', generatedAt: 1 }))).toBe(true);
    expect(dreamSimStore.get()).toMatchObject({ status: 'ready', charId: 'c1', cloud: true });
  });

  it('雲端沒拿到東西：顯示失敗', async () => {
    addCloudGenPending({ jobId: 'j4', purpose: 'dream', charId: 'c1', charName: '沈硯', at: Date.now() });
    await applyCloudGenResult(buildCloudGenResult({ jobId: 'j4', purpose: 'dream', charId: 'c1', error: '模型沒有回東西', generatedAt: 1 }));
    expect(dreamSimStore.get().status).toBe('error');
  });
});
