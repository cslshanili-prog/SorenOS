import { beforeEach, describe, expect, it, vi } from 'vitest';

const store: { config: Record<string, unknown> } = { config: { workerUrl: 'https://w', initializedAt: 1 } };
const cron = { enabled: true, setOk: true, calls: [] as boolean[] };

vi.mock('./activeMsgStore', () => ({
  ActiveMsgStore: {
    getGlobalConfig: vi.fn(async () => ({ ...store.config })),
    saveGlobalConfig: vi.fn(async (u: Record<string, unknown>) => { store.config = { ...store.config, ...u }; return store.config; }),
  },
}));
vi.mock('./activeMsgClient', () => ({
  ActiveMsgClient: {
    getCronTriggerState: vi.fn(async () => ({ supported: true, enabled: cron.enabled })),
    setCronTriggerEnabled: vi.fn(async (on: boolean) => {
      cron.calls.push(on);
      if (!cron.setOk) return { ok: false, message: '連不上' };
      cron.enabled = on;
      return { ok: true, message: 'ok' };
    }),
  },
}));
vi.mock('./activeMsgRuntime', () => ({ catchUpMissedPushes: vi.fn(async () => 'drained') }));
vi.mock('./amsgStateSync', () => ({ flushAmsgState: vi.fn(async () => {}), resumePendingAmsgStateSync: vi.fn() }));

import { setAmsg2GlobalEnabled } from './amsgGlobalSwitch';
import { isAmsg2GloballyEnabled, isAmsg2WorkerActive, isAmsgMasterPausedSync, mirrorMasterEnabled, readMasterPausedCron, writeMasterPausedCron } from './amsgGlobalGate';
import { resumePendingAmsgStateSync } from './amsgStateSync';

const scope = { characters: [], userProfile: { name: 'x' } as never, groups: [] };

beforeEach(() => {
  localStorage.clear();
  store.config = { workerUrl: 'https://w', initializedAt: 1 };
  cron.enabled = true; cron.setOk = true; cron.calls = [];
});

describe('amsgGlobalGate', () => {
  it('沒存過＝開著；只認明確的 false', () => {
    expect(isAmsg2GloballyEnabled(undefined)).toBe(true);
    expect(isAmsg2GloballyEnabled({})).toBe(true);
    expect(isAmsg2GloballyEnabled({ enabled: false })).toBe(false);
    expect(isAmsg2WorkerActive({ workerUrl: 'https://w' })).toBe(true);
    expect(isAmsg2WorkerActive({ workerUrl: 'https://w', enabled: false })).toBe(false);
    expect(isAmsg2WorkerActive({ workerUrl: ' ' })).toBe(false);
  });
  it('同步讀的那份跟著存儲走', () => {
    mirrorMasterEnabled(false);
    expect(isAmsgMasterPausedSync()).toBe(true);
    mirrorMasterEnabled(true);
    expect(isAmsgMasterPausedSync()).toBe(false);
  });
});

describe('setAmsg2GlobalEnabled', () => {
  it('關：本機先停，原本開著的定時觸發一起摘、記成總開關停的', async () => {
    const r = await setAmsg2GlobalEnabled(false);
    expect(store.config.enabled).toBe(false);
    expect(r).toMatchObject({ enabled: false, cron: 'paused' });
    expect(cron.calls).toEqual([false]);
    expect(readMasterPausedCron()).toBe(true);
  });

  it('關：你自己停的後台任務不記，打開時也不替你開', async () => {
    cron.enabled = false;
    const off = await setAmsg2GlobalEnabled(false);
    expect(off.cron).toBe('untouched');
    expect(readMasterPausedCron()).toBe(false);
    const on = await setAmsg2GlobalEnabled(true, scope);
    expect(on).toMatchObject({ enabled: true, cron: 'untouched' });
    expect(cron.calls).toEqual([]);
    expect(cron.enabled).toBe(false);
  });

  it('關：雲端摘不掉也照樣關掉本機', async () => {
    cron.setOk = false;
    const r = await setAmsg2GlobalEnabled(false);
    expect(store.config.enabled).toBe(false);
    expect(r.cron).toBe('failed');
    expect(readMasterPausedCron()).toBe(false);
  });

  it('開：總開關停的定時觸發先加回來，成了才算開，再補送攢著的同步', async () => {
    await setAmsg2GlobalEnabled(false);
    const r = await setAmsg2GlobalEnabled(true, scope);
    expect(r).toMatchObject({ enabled: true, cron: 'resumed' });
    expect(cron.calls).toEqual([false, true]);
    expect(store.config.enabled).toBe(true);
    expect(readMasterPausedCron()).toBe(false);
    expect(resumePendingAmsgStateSync).toHaveBeenCalled();
  });

  it('開：定時觸發加不回來就維持關著、報錯', async () => {
    await setAmsg2GlobalEnabled(false);
    cron.setOk = false;
    await expect(setAmsg2GlobalEnabled(true, scope)).rejects.toThrow(/維持關著/);
    expect(store.config.enabled).toBe(false);
    expect(readMasterPausedCron()).toBe(true);
  });

  it('連點關、開：照順序跑完，最後是開著', async () => {
    const a = setAmsg2GlobalEnabled(false);
    const b = setAmsg2GlobalEnabled(true, scope);
    await Promise.all([a, b]);
    expect(store.config.enabled).toBe(true);
    expect(cron.enabled).toBe(true);
    writeMasterPausedCron(false);
  });
});
