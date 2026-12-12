import { describe, expect, it } from 'vitest';
import { buildAmsgCapabilityRows, type AmsgCapabilityInput } from './amsgCapabilities';

const base: AmsgCapabilityInput = {
  enabled: true, worker: 'ok', push: 'ok', cronPaused: false, instantOn: true, instantBlocked: '',
  scheduleChars: 2, scheduleGenChars: 1, bondOutputSpaces: 3,
  scheduleJobSupport: 'supported', bondJobSupport: 'supported', mcpServers: 1,
  cloudGenOn: ['人格模擬', '夢境'], cloudGenNotify: true, cloudGenSupport: 'supported',
  newFriendsOn: true, newFriendsNotify: true, newFriendsSupport: 'supported',
  sideOn: true, sideNotify: true, sideSupport: 'supported',
};
const byId = (input: Partial<AmsgCapabilityInput>) =>
  Object.fromEntries(buildAmsgCapabilityRows({ ...base, ...input }).map(r => [r.id, r]));

describe('buildAmsgCapabilityRows', () => {
  it('都正常：全部可用，寫幾位角色', () => {
    const rows = byId({});
    expect(Object.values(rows).every(r => r.state === 'ok')).toBe(true);
    expect(rows.schedule.note).toBe('2 位角色開著');
    expect(rows.bondOutput.note).toBe('3 段關係交給雲端');
    expect(Object.keys(rows)).toEqual(['worker', 'push', 'schedule', 'instant', 'cloudGen', 'scheduleGen', 'bondOutput', 'newFriends', 'side', 'mcp']);
  });

  it('總開關關了：全紅、原因是總開關，即時對話寫回本機', () => {
    const rows = buildAmsgCapabilityRows({ ...base, enabled: false });
    expect(rows.every(r => r.state === 'bad' && r.cause === 'master')).toBe(true);
    expect(rows.find(r => r.id === 'instant')!.note).toContain('本機');
  });

  it('沒開先於壞了：沒人開的不因為 Worker 連不上標紅', () => {
    const rows = byId({ worker: 'unreachable', scheduleChars: 0, scheduleGenChars: 0, bondOutputSpaces: 0, instantOn: false, mcpServers: 0 });
    expect(rows.worker.state).toBe('bad');
    expect(rows.schedule.state).toBe('off');
    expect(rows.instant.state).toBe('off');
    expect(rows.scheduleGen.state).toBe('off');
    expect(rows.mcp.state).toBe('off');
  });

  it('Worker 連不上：開著的標紅、原因去 Worker', () => {
    const rows = byId({ worker: 'unreachable' });
    expect(rows.schedule).toMatchObject({ state: 'bad', cause: 'worker' });
    expect(rows.instant).toMatchObject({ state: 'bad', cause: 'worker' });
  });

  it('後台任務暫停：靠定時觸發的三項標紅，即時對話照常', () => {
    const rows = byId({ cronPaused: true });
    expect(rows.schedule).toMatchObject({ state: 'bad', cause: 'cron', note: '後台任務已暫停' });
    expect(rows.scheduleGen).toMatchObject({ state: 'bad', cause: 'cron' });
    expect(rows.bondOutput).toMatchObject({ state: 'bad', cause: 'cron' });
    expect(rows.instant.state).toBe('ok');
    expect(rows.mcp.state).toBe('ok');
  });

  it('通知沒開：定時主動消息和即時對話標紅，雲端生成不靠通知', () => {
    const rows = byId({ push: 'none' });
    expect(rows.push.state).toBe('off');
    expect(rows.schedule).toMatchObject({ state: 'bad', cause: 'push' });
    expect(rows.instant).toMatchObject({ state: 'bad', cause: 'push' });
    expect(rows.scheduleGen.state).toBe('ok');
  });

  it('Worker 不認得後台任務：日程／羈絆標紅要更新', () => {
    const rows = byId({ scheduleJobSupport: 'unsupported', bondJobSupport: 'checking' });
    expect(rows.scheduleGen).toMatchObject({ state: 'bad', cause: 'worker' });
    expect(rows.scheduleGen.note).toContain('更新');
    expect(rows.bondOutput.state).toBe('checking');
  });

  it('即時對話被擋：寫擋的原因', () => {
    expect(byId({ instantBlocked: 'Worker 太舊' }).instant).toMatchObject({ state: 'bad', note: 'Worker 太舊' });
  });

  it('還在探：顯示檢查中', () => {
    const rows = byId({ worker: 'checking', push: 'checking' });
    expect(rows.worker.state).toBe('checking');
    expect(rows.schedule.state).toBe('checking');
  });

  it('雲端生成：不靠後台任務；通知沒開只說不會彈通知；Worker 不認得要更新', () => {
    expect(byId({ cronPaused: true }).cloudGen.state).toBe('ok');
    expect(byId({ push: 'none' }).cloudGen).toMatchObject({ state: 'bad', cause: 'push', note: '通知沒開，寫好時不會彈通知' });
    expect(byId({ push: 'none', cloudGenNotify: false }).cloudGen.state).toBe('ok');
    expect(byId({ cloudGenSupport: 'unsupported' }).cloudGen).toMatchObject({ state: 'bad', cause: 'worker' });
    expect(byId({ cloudGenOn: [] }).cloudGen).toMatchObject({ state: 'off', note: '都在本機生成' });
    expect(byId({ cloudGenOn: ['夢境'] }).cloudGen.note).toBe('已開：夢境');
  });

  it('新的朋友：沒開寫只在 App 開著時來；Worker 不認得要更新；通知沒開只是不彈、靠定時觸發', () => {
    expect(byId({ newFriendsOn: false }).newFriends).toMatchObject({ state: 'off', note: '只在 App 開著時來' });
    expect(byId({}).newFriends).toMatchObject({ state: 'ok', note: '小號、陌生人 App 關著也會來' });
    expect(byId({ newFriendsSupport: 'unsupported' }).newFriends).toMatchObject({ state: 'bad', cause: 'worker' });
    expect(byId({ push: 'none' }).newFriends).toMatchObject({ state: 'bad', cause: 'push', note: '通知沒開，有人來加你時不會彈通知' });
    expect(byId({ push: 'none', newFriendsNotify: false }).newFriends.state).toBe('ok');
    expect(byId({ cronPaused: true }).newFriends).toMatchObject({ state: 'bad', cause: 'cron' });
  });

  it('私下找人（雲端）：沒開、能用、Worker 不認得、通知沒開、後台暫停', () => {
    expect(byId({ sideOn: false }).side).toMatchObject({ state: 'off', note: '只在 App 開著時想' });
    expect(byId({}).side).toMatchObject({ state: 'ok', note: 'App 關著角色聊完也會想、會找人' });
    expect(byId({ sideSupport: 'unsupported' }).side).toMatchObject({ state: 'bad', cause: 'worker' });
    expect(byId({ push: 'none' }).side).toMatchObject({ state: 'bad', cause: 'push', note: '通知沒開，有人私下找你時不會彈通知' });
    expect(byId({ push: 'none', sideNotify: false }).side.state).toBe('ok');
    expect(byId({ cronPaused: true }).side).toMatchObject({ state: 'bad', cause: 'cron' });
  });
});
