/**
 * 主動消息 2.0「功能總覽」那張「能力 · 勾叉」表的判定（照上游 SullyOS 8804b3f2b，換成 Soren 有的功能）。
 * 純函式，畫面只負責畫。
 *
 * 四種狀態：
 * - ok：現在能用
 * - bad：開了（或依賴的東西開了），但現在用不了：Worker 連不上、通知沒登記、後台任務暫停了、總開關關了……
 * - off：還沒開，點進去能開
 * - checking：正在探，還不知道
 *
 * 「沒開」先於「壞了」：一位角色都沒開的能力，不因為 Worker 連不上就標紅，免得用戶以為自己開過。
 * 總開關關掉時例外，所有行一律標紅：這是用戶自己暫停的，表要一眼說明「現在什麼都不會發」。
 */

export type AmsgCapabilityState = 'ok' | 'bad' | 'off' | 'checking';

export type AmsgCapabilityId = 'worker' | 'push' | 'schedule' | 'instant' | 'cloudGen' | 'scheduleGen' | 'bondOutput' | 'newFriends' | 'side' | 'mcp';

/** 紅叉的原因落在哪個開關或頁面上，點這一行就去那裡。 */
export type AmsgCapabilityCause = 'master' | 'worker' | 'push' | 'cron';

export interface AmsgCapabilityRow {
  id: AmsgCapabilityId;
  label: string;
  state: AmsgCapabilityState;
  /** 只有 bad 才有；沒有時點這一行照能力本身的設定位置走 */
  cause?: AmsgCapabilityCause;
  /** 名字下面那行小字：壞了寫原因、開著寫幾位角色，正常又沒什麼好補的時候是空的 */
  note: string;
}

/** 這台 Worker 認不認得後台任務（某一種）；unknown＝這一刻問不到 */
export type AmsgJobSupport = 'checking' | 'supported' | 'unsupported' | 'unknown';

export interface AmsgCapabilityInput {
  /** 2.0 總開關（沒連上也當成關） */
  enabled: boolean;
  /** Worker 現在的情況（體檢＋版本探測） */
  worker: 'checking' | 'ok' | 'unreachable' | 'outdated';
  /** 這台設備的通知 */
  push: 'checking' | 'ok' | 'none' | 'error';
  /** 後台任務（Worker 的定時觸發）被暫停了。定時主動消息、日程自動生成、羈絆主動產出都靠它到點跑 */
  cronPaused: boolean;
  /** 即時對話開關 */
  instantOn: boolean;
  /** 即時對話開著但被擋的原因（Worker 不支援等），沒有是空字串 */
  instantBlocked: string;
  /** 開了 2.0 的角色數 */
  scheduleChars: number;
  /** 日程自動生成交給雲端的角色數 */
  scheduleGenChars: number;
  /** 羈絆主動產出交給雲端的空間數 */
  bondOutputSpaces: number;
  /** 這台 Worker 認不認得日程那種後台任務 */
  scheduleJobSupport: AmsgJobSupport;
  /** 這台 Worker 認不認得羈絆那種後台任務 */
  bondJobSupport: AmsgJobSupport;
  /** 會上雲的 MCP 伺服器數 */
  mcpServers: number;
  /** 雲端生成開著的功能（人格模擬、夢境）；沒帶＝都沒開 */
  cloudGenOn?: string[];
  /** 開著的功能裡有沒有要「完成時通知」的（只有這一點靠推送） */
  cloudGenNotify?: boolean;
  /** 這台 Worker 認不認得雲端生成那種後台任務 */
  cloudGenSupport?: AmsgJobSupport;
  /** 新的朋友交給雲端（小號的判斷、陌生人自己來）開著沒；沒帶＝沒開 */
  newFriendsOn?: boolean;
  /** 有人來加你時通知 */
  newFriendsNotify?: boolean;
  /** 這台 Worker 認不認得新的朋友那兩種後台任務 */
  newFriendsSupport?: AmsgJobSupport;
  /** 私下找人交給雲端（聊完想一想、私訊來回）開著沒；沒帶＝沒開 */
  sideOn?: boolean;
  /** 有人私下找你時通知 */
  sideNotify?: boolean;
  /** 這台 Worker 認不認得 side-think */
  sideSupport?: AmsgJobSupport;
}

const LABELS: Record<AmsgCapabilityId, string> = {
  worker: '後台連接',
  push: '這台設備的通知',
  schedule: '定時主動消息',
  instant: '私聊雲端生成（即時對話）',
  cloudGen: '雲端生成（人格模擬／夢境）',
  scheduleGen: '日程自動生成（雲端）',
  bondOutput: '羈絆主動產出（雲端）',
  newFriends: '新的朋友（雲端）',
  side: '私下找人（雲端）',
  mcp: '後台調用 MCP 工具',
};

const ORDER: AmsgCapabilityId[] = ['worker', 'push', 'schedule', 'instant', 'cloudGen', 'scheduleGen', 'bondOutput', 'newFriends', 'side', 'mcp'];

export function buildAmsgCapabilityRows(input: AmsgCapabilityInput): AmsgCapabilityRow[] {
  const row = (id: AmsgCapabilityId, state: AmsgCapabilityState, note = '', cause?: AmsgCapabilityCause): AmsgCapabilityRow =>
    ({ id, label: LABELS[id], state, note, ...(cause ? { cause } : {}) });

  // 暫停後私聊和日程回到本機生成，不是用不了，這一句要說清楚。
  if (!input.enabled) {
    return ORDER.map(id => row(id, 'bad',
      id === 'instant' ? '總開關已暫停 · 聊天在本機生成'
        : id === 'scheduleGen' || id === 'bondOutput' || id === 'cloudGen' || id === 'newFriends' || id === 'side' ? '總開關已暫停 · 改在本機跑'
          : '總開關已暫停', 'master'));
  }

  const workerRow = input.worker === 'checking' ? row('worker', 'checking', '正在檢查')
    : input.worker === 'ok' ? row('worker', 'ok')
      : row('worker', 'bad', input.worker === 'outdated' ? 'Worker 版本太舊，要更新' : '這一刻連不上 Worker', 'worker');
  const pushRow = input.push === 'checking' ? row('push', 'checking', '正在檢查')
    : input.push === 'ok' ? row('push', 'ok')
      : input.push === 'none' ? row('push', 'off', '還沒開通知')
        : row('push', 'bad', '一時查不到通知狀態', 'push');

  /**
   * 依賴後台的能力：沒開 → 探測中 → Worker 壞 → 通知壞 → 後台任務暫停 → 能用。
   * needsPush：結果靠推送送到；needsCron：雲端任務靠定時觸發到點跑。
   */
  const dependent = (id: AmsgCapabilityId, count: number, opts: { offNote: string; okNote: string; needsPush?: boolean; needsCron?: boolean }) => {
    if (count <= 0) return row(id, 'off', opts.offNote);
    if (input.worker === 'checking' || (opts.needsPush && input.push === 'checking')) return row(id, 'checking', '正在檢查');
    if (input.worker !== 'ok') return row(id, 'bad', input.worker === 'outdated' ? 'Worker 版本太舊' : 'Worker 連不上', 'worker');
    if (opts.needsPush && input.push !== 'ok') return row(id, 'bad', '通知沒開，消息送不到', 'push');
    if (opts.needsCron && input.cronPaused) return row(id, 'bad', '後台任務已暫停', 'cron');
    return row(id, 'ok', opts.okNote);
  };

  /** 後台任務那兩種：Worker 本身沒問題時再看認不認得，不認得的話什麼都交不上去 */
  const job = (base: AmsgCapabilityRow, support: AmsgJobSupport): AmsgCapabilityRow => {
    if (base.state !== 'ok') return base;
    if (support === 'supported') return base;
    if (support === 'checking') return row(base.id, 'checking', '正在檢查');
    return row(base.id, 'bad', support === 'unsupported' ? 'Worker 版本還不支援，要更新' : '一時查不到 Worker 支不支援', 'worker');
  };

  let instant = dependent('instant', input.instantOn ? 1 : 0, { offNote: '開關沒開', okNote: '', needsPush: true });
  if (instant.state === 'ok' && input.instantBlocked) instant = row('instant', 'bad', input.instantBlocked, 'worker');

  /**
   * 雲端生成：交了就叫起跳器當場跑，不靠定時觸發，所以不看 cronPaused。生成本身不靠推送：
   * 通知沒開結果照樣回來（回到 App 就看得到），只是「完成時通知」彈不出來，紅字寫的是這一句。
   */
  const cloudGenOn = input.cloudGenOn || [];
  let cloudGen = dependent('cloudGen', cloudGenOn.length, {
    offNote: '都在本機生成',
    okNote: cloudGenOn.length >= 2 ? '' : `已開：${cloudGenOn.join('、')}`,
    needsPush: !!input.cloudGenNotify,
  });
  const workerFine = cloudGen.state === 'ok' || cloudGen.cause === 'push';
  if (workerFine && (input.cloudGenSupport ?? 'checking') !== 'supported') {
    cloudGen = job(row('cloudGen', 'ok'), input.cloudGenSupport ?? 'checking');
  } else if (cloudGen.cause === 'push') {
    cloudGen = { ...cloudGen, note: '通知沒開，寫好時不會彈通知' };
  }

  /**
   * 新的朋友：靠定時觸發到點跑（小號過一陣子才想、陌生人每天看一次）。想本身不靠推送：通知沒開，
   * 結果照樣回來（回到 App 就收下），只是「有人來加你」彈不出來，紅字寫的是這一句。
   */
  let newFriends = job(dependent('newFriends', input.newFriendsOn ? 1 : 0, {
    offNote: '只在 App 開著時來', okNote: '小號、陌生人 App 關著也會來', needsCron: true,
  }), input.newFriendsSupport ?? 'checking');
  if (newFriends.state === 'ok' && input.newFriendsNotify && input.push !== 'ok') {
    newFriends = input.push === 'checking' ? row('newFriends', 'checking', '正在檢查') : row('newFriends', 'bad', '通知沒開，有人來加你時不會彈通知', 'push');
  }

  /** 私下找人：角色回你 3 分鐘後到點（靠定時觸發）；通知沒開結果照樣回來，只是「有人私下找你」彈不出來 */
  let side = job(dependent('side', input.sideOn ? 1 : 0, {
    offNote: '只在 App 開著時想', okNote: 'App 關著角色聊完也會想、會找人', needsCron: true,
  }), input.sideSupport ?? 'checking');
  if (side.state === 'ok' && input.sideNotify && input.push !== 'ok') {
    side = input.push === 'checking' ? row('side', 'checking', '正在檢查') : row('side', 'bad', '通知沒開，有人私下找你時不會彈通知', 'push');
  }

  return [
    workerRow,
    pushRow,
    dependent('schedule', input.scheduleChars, {
      offNote: '還沒有角色開', okNote: `${input.scheduleChars} 位角色開著`, needsPush: true, needsCron: true,
    }),
    instant,
    cloudGen,
    // 生成本身不靠推送：通知沒開結果照樣回來，打開 App 就收下
    job(dependent('scheduleGen', input.scheduleGenChars, {
      offNote: '都在本機生成', okNote: `${input.scheduleGenChars} 位角色交給雲端`, needsCron: true,
    }), input.scheduleJobSupport),
    job(dependent('bondOutput', input.bondOutputSpaces, {
      offNote: '都在本機產出', okNote: `${input.bondOutputSpaces} 段關係交給雲端`, needsCron: true,
    }), input.bondJobSupport),
    newFriends,
    side,
    dependent('mcp', input.mcpServers, { offNote: '還沒有能上雲的伺服器', okNote: `${input.mcpServers} 台伺服器` }),
  ];
}

/** 開關不在主動消息 2.0 頁裡的能力：點了只說去哪開 */
export const CAPABILITY_ELSEWHERE: Partial<Record<AmsgCapabilityId, string>> = {
  schedule: '照角色開：在跟 TA 的聊天裡點「＋」→「主動消息 2.0」。',
  scheduleGen: '照角色開：行事曆 → 生成日程 → 自動生成，勾「頁面關著也排（雲端）」。',
  bondOutput: '照關係開：羈絆 →「心意」右上角的齒輪（主動產出）。那條線開了主動消息 2.0，App 關著時就由雲端寫。',
  mcp: '在系統設置的「擴展連接 → MCP」加伺服器並打開。',
};

export const CAPABILITY_STATE_TEXT: Record<AmsgCapabilityState, string> = { ok: '可用', bad: '不可用', off: '沒開', checking: '檢查中' };
