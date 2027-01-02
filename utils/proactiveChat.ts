/**
 * Proactive Chat - schedule characters to send messages at regular intervals.
 *
 * How it works:
 *  1. Each character can persist an independent proactive schedule.
 *  2. The SW keeps timers for all active schedules and posts 'proactive-trigger'
 *     with the relevant charId.
 *  3. The main thread receives the trigger and runs the normal AI flow.
 *  4. If the app was backgrounded, visibility-change catch-up fires any overdue roles.
 *  5. If the optional Cloudflare Worker accelerator is configured (see
 *     `utils/proactivePushConfig.ts`), `start`/`stop` also register/unregister
 *     a Web Push wake-up schedule on the Worker.  The Worker's cron sends a
 *     `{type:'proactive-wake', charId}` push at interval time; the SW routes
 *     it through the same `proactive-trigger` channel so the main-thread AI
 *     flow runs exactly once per trigger regardless of source.
 */

import {
  loadPushConfig,
  isPushConfigReady,
  registerScheduleOnWorker,
  unregisterScheduleOnWorker,
  startHeartbeat,
  stopHeartbeat,
} from './proactivePushConfig';
import { normalizeProactiveRange, rollProactiveDelayMs } from './proactiveTiming';
import { DB } from './db';
import { emitSystemLog } from './systemLogStore';
import { knowsPersona, lineScheduleId } from './chatLine';
import type { CharacterProfile } from '../types';

export interface ProactiveSchedule {
  charId: string;
  intervalMs: number; // 落在設置頁拉桿的刻度上（PROACTIVE_INTERVAL_STOPS，5 分鐘起）— 範圍模式下是最短間隔
  /** 範圍模式的最長間隔（2026-10-08）；沒有就是固定間隔。每次觸發後在 [intervalMs, maxIntervalMs] 裡抽下一次。 */
  maxIntervalMs?: number;
}

type ProactiveScheduleMap = Record<string, ProactiveSchedule>;
type LastFireMap = Record<string, number>;

const STORAGE_KEY = 'proactive_schedules';
const LAST_FIRE_KEY = 'proactive_last_fire_map';
/**
 * 每個角色下一次該觸發的時刻。範圍間隔每次抽的值、「從最後一次聊天起算」延後的時刻都記在這。
 * 舊數據沒有這一項時退回「上次觸發＋間隔」。
 */
const NEXT_DUE_KEY = 'proactive_next_due_map';
const LEGACY_STORAGE_KEY = 'proactive_schedule';
const LEGACY_LAST_FIRE_KEY = 'proactive_last_fire';

/**
 * 排程平常放 localStorage，但手機上這一格靠不住（2027-01-02，網友回報新角色設了等於沒設）：
 *
 * - 滿了 setItem 會直接拋錯，新角色存不進去；先前就排著的改的是差不多長度的內容，照樣存得下。
 * - iPhone（WebKit）還有一種：setItem 當下收下、不報錯，真正存的那一頭不收，過一下整格退回原本那份，
 *   也不會有 storage 事件。畫面上就是「已啟動主動消息」跳了、視窗也關了，再打開卻沒有時間、icon 是暗的。
 * - 也可能這次開著都好好的，關掉重開就不見。
 *
 * 所以寫的時候記住自己寫了什麼，存不進去或被退回就改用記憶體那份（overflow，讀的時候優先）；
 * 三份內容每次改動都在資料庫另外留一份，重開 App 由 restore() 對回來，時刻不會重新起算。
 */
const STORED_KEYS = [STORAGE_KEY, LAST_FIRE_KEY, NEXT_DUE_KEY] as const;
export const PROACTIVE_BACKUP_ASSET_ID = 'proactive_overflow_v1';

/** localStorage 存不住的那幾份 */
const overflow = new Map<string, string>();
/** 剛寫進去、還不確定存住沒有的：寫了什麼、寫之前看過哪些內容（退回去就是回到其中一份） */
const unsettled = new Map<string, { value: string | null; before: Set<string | null> }>();
/** 寫完過這麼久還在，就當存住了；之後內容變了是別的分頁改的 */
const SETTLE_MS = 5_000;
let settleTimer: ReturnType<typeof setTimeout> | null = null;
let storageTroubleLogged = false;

let backupQueued = false;
let backupChain: Promise<void> = Promise.resolve();

/** 同一輪裡改好幾份只寫一次資料庫；排成一列，先寫的不會蓋掉後寫的。 */
function queueBackup() {
  if (backupQueued) return;
  backupQueued = true;
  backupChain = backupChain.then(async () => {
    backupQueued = false;
    const copy = Object.fromEntries(STORED_KEYS.map(key => [key, readStored(key) ?? '{}']));
    await DB.saveAssetRaw(PROACTIVE_BACKUP_ASSET_ID, copy);
  }).catch((e) => console.warn('[ProactiveChat] 排程備份到資料庫失敗', e));
}

/** 存不住時留一筆錯誤記錄（一次開著只記一次），附上是哪幾格佔最多，之後回報才查得到原因。 */
function noteStorageTrouble(how: string) {
  if (storageTroubleLogged) return;
  storageTroubleLogged = true;
  let detail = '';
  try {
    const sizes = Object.keys(localStorage)
      .map(key => ({ key, size: key.length + (localStorage.getItem(key)?.length ?? 0) }))
      .sort((a, b) => b.size - a.size);
    const kb = (n: number) => `${Math.round(n / 1024)}K 字`;
    detail = `共 ${sizes.length} 格、${kb(sizes.reduce((sum, x) => sum + x.size, 0))}；最大的：`
      + sizes.slice(0, 8).map(x => `${x.key} ${kb(x.size)}`).join('、');
  } catch { /* 量不到大小不影響排程 */ }
  console.warn(`[ProactiveChat] localStorage ${how}，排程改存資料庫。${detail}`);
  // 讀排程常常是畫面正在畫的時候，晚一拍再寫記錄
  setTimeout(() => emitSystemLog({
    type: 'system',
    source: '主動消息',
    message: `瀏覽器存放區${how}，主動消息的排程改存在資料庫，照常會發；其他小設定可能存不住`,
    detail,
    quiet: true,
  }), 0);
}

function readStored(key: string): string | null {
  const kept = overflow.get(key);
  if (kept !== undefined) return kept;
  const now = localStorage.getItem(key);
  const mine = unsettled.get(key);
  if (!mine || now === mine.value || !mine.before.has(now)) return now;
  // 寫進去的被退回去了
  unsettled.delete(key);
  const value = mine.value ?? '{}';
  overflow.set(key, value);
  noteStorageTrouble('收下之後又退回');
  queueBackup();
  return value;
}

/** value 給 null 是刪掉這一份。 */
function writeStored(key: string, value: string | null) {
  const before = unsettled.get(key)?.before ?? new Set<string | null>();
  try {
    before.add(localStorage.getItem(key));
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    before.delete(value);
    unsettled.set(key, { value, before });
    overflow.delete(key);
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = setTimeout(settleWrites, SETTLE_MS);
  } catch {
    unsettled.delete(key);
    overflow.set(key, value ?? '{}');
    noteStorageTrouble('滿了');
  }
  queueBackup();
}

function settleWrites() {
  settleTimer = null;
  for (const key of STORED_KEYS) readStored(key);
  unsettled.clear();
}

let restorePromise: Promise<void> | null = null;
/** localStorage 有、資料庫那份沒有的：多半是關掉時沒刪成（一樣會被退回），交給 reconcile 對角色卡 */
let notInBackup: string[] = [];

function loadSchedules(): ProactiveScheduleMap {
  try {
    const raw = readStored(STORAGE_KEY);
    if (!raw) {
      const legacyRaw = localStorage.getItem(LEGACY_STORAGE_KEY);
      if (!legacyRaw) return {};

      const legacySchedule = JSON.parse(legacyRaw) as ProactiveSchedule | null;
      if (!legacySchedule?.charId || !legacySchedule.intervalMs) return {};

      const migratedSchedules = { [legacySchedule.charId]: legacySchedule };
      saveSchedules(migratedSchedules);
      localStorage.removeItem(LEGACY_STORAGE_KEY);
      return migratedSchedules;
    }
    const parsed = JSON.parse(raw) as ProactiveScheduleMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveSchedules(schedules: ProactiveScheduleMap) {
  const entries = Object.entries(schedules);
  writeStored(STORAGE_KEY, entries.length === 0 ? null : JSON.stringify(schedules));
}

function loadLastFireTimes(): LastFireMap {
  try {
    const raw = readStored(LAST_FIRE_KEY);
    if (!raw) {
      const legacyRaw = localStorage.getItem(LEGACY_LAST_FIRE_KEY);
      const schedules = loadSchedules();
      const firstSchedule = Object.values(schedules)[0];
      const legacyTs = parseInt(legacyRaw || '0', 10);
      if (!firstSchedule || !legacyTs) return {};

      const migratedLastFire = { [firstSchedule.charId]: legacyTs };
      saveLastFireTimes(migratedLastFire);
      localStorage.removeItem(LEGACY_LAST_FIRE_KEY);
      return migratedLastFire;
    }
    const parsed = JSON.parse(raw) as LastFireMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveLastFireTimes(lastFireMap: LastFireMap) {
  const entries = Object.entries(lastFireMap);
  writeStored(LAST_FIRE_KEY, entries.length === 0 ? null : JSON.stringify(lastFireMap));
}

function getLastFireTime(charId: string): number {
  return loadLastFireTimes()[charId] || 0;
}

function setLastFireTime(charId: string, ts: number) {
  const lastFireMap = loadLastFireTimes();
  lastFireMap[charId] = ts;
  saveLastFireTimes(lastFireMap);
}

function removeLastFireTime(charId: string) {
  const lastFireMap = loadLastFireTimes();
  delete lastFireMap[charId];
  saveLastFireTimes(lastFireMap);
}

function loadNextDueMap(): LastFireMap {
  try {
    const parsed = JSON.parse(readStored(NEXT_DUE_KEY) || '{}') as LastFireMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function setNextDue(charId: string, ts: number | null) {
  const map = loadNextDueMap();
  if (ts === null) delete map[charId];
  else map[charId] = ts;
  writeStored(NEXT_DUE_KEY, Object.keys(map).length === 0 ? null : JSON.stringify(map));
}

/** 這個角色下一次該觸發的時刻；還沒起算（lastFire 為 0 且沒有 nextDue）是 0。 */
function getDueAt(schedule: ProactiveSchedule): number {
  const next = loadNextDueMap()[schedule.charId];
  if (next && next > 0) return next;
  const lastFire = getLastFireTime(schedule.charId);
  return lastFire > 0 ? lastFire + schedule.intervalMs : 0;
}

/** 從 now 起抽下一次的時刻並記下來。 */
function rollNextDue(schedule: ProactiveSchedule, now: number): number {
  const due = now + rollProactiveDelayMs(schedule.intervalMs, schedule.maxIntervalMs);
  setNextDue(schedule.charId, due);
  return due;
}

/**
 * 雲端推送加速：Worker 的 /subscribe 把 next_fire_at 設成「現在＋intervalMs」，之後按同一個間隔重複。
 * 所以每次重抽下一次時間就重新登記一次，間隔填「離下次還有多久」，Worker 那邊不用改。
 * 至少 5 分鐘：頁面死了、心跳還沒過期的那段時間，Worker 會照這個間隔一直推，別推得太密。
 */
const WORKER_MIN_WAKE_MS = 5 * 60_000;
function syncWorkerWake(charId: string, dueAt: number) {
  if (!isPushConfigReady(loadPushConfig())) return;
  void registerScheduleOnWorker(charId, Math.max(WORKER_MIN_WAKE_MS, dueAt - Date.now()));
}

/** 觸發一次：記觸發時間、抽下一次、重新登記雲端喚醒，然後跑主動消息。 */
function fireNow(schedule: ProactiveSchedule, now: number) {
  setLastFireTime(schedule.charId, now);
  const due = rollNextDue(schedule, now);
  syncWorkerWake(schedule.charId, due);
  void triggerCallback?.(schedule.charId);
}

/** 提前一分鐘內的喚醒也算到點：Worker cron、SW 計時都有幾十秒的誤差。 */
const DUE_TOLERANCE_MS = 60_000;

function postToSW(msg: any) {
  if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller) return;
  navigator.serviceWorker.controller.postMessage(msg);
}

function syncSchedulesToSW() {
  const schedules = Object.values(loadSchedules());
  postToSW({ type: 'proactive-sync', configs: schedules });
}

// --- Trigger callback management ---
let triggerCallback: ((charId: string) => void | Promise<void>) | null = null;
let swListener: ((e: MessageEvent) => void) | null = null;
let visibilityListener: (() => void) | null = null;
let focusListener: (() => void) | null = null;
let mainThreadTimer: ReturnType<typeof setInterval> | null = null;
let preciseTimer: ReturnType<typeof setTimeout> | null = null;

// Main-thread polling acts as the bottom-line safety net in case Service
// Worker timers get terminated by the browser AND the precise setTimeout gets
// throttled in a background tab.  20 s is cheap (just a localStorage read)
// and keeps the worst-case delay under one bucket for hidden-tab throttling.
const MAIN_THREAD_CHECK_INTERVAL = 20_000;

function handleSWMessage(e: MessageEvent) {
  if (e.data?.type !== 'proactive-trigger') return;
  const charId = e.data.charId;
  const schedule = loadSchedules()[charId];
  if (!schedule) return;
  if (!triggerCallback) {
    // Callback not ready yet — leave lastFire untouched so the main-thread
    // polling will fire once the callback is registered.
    return;
  }

  // De-dupe: when both the Worker's push and the main-thread catch-up fire
  // within a small window of each other (happens when the user returns after
  // an offline gap), the first one to land wins and the other gets silently
  // dropped.  Without this guard the character would send two proactive
  // messages back-to-back.
  const now = Date.now();
  const lastFire = getLastFireTime(charId);
  const minGap = Math.min(60_000, schedule.intervalMs * 0.1);
  if (lastFire > 0 && now - lastFire < minGap) {
    console.log(`[ProactiveChat] Ignoring duplicate trigger for ${charId} (fired ${Math.round((now - lastFire) / 1000)}s ago)`);
    return;
  }

  // SW 的 setInterval 和 Worker 推送只是鬧鐘，不跟 nextDue 對齊（範圍間隔、跟著聊天延後之後
  // 更對不上）：還沒到點就只重新對一下精確計時器。
  const due = getDueAt(schedule);
  if (due > 0 && now < due - DUE_TOLERANCE_MS) {
    schedulePreciseTimer();
    return;
  }

  fireNow(schedule, now);
  schedulePreciseTimer();
}

/** Check all schedules and fire any that are overdue. */
function checkOverdueSchedules() {
  if (!triggerCallback) return;

  const schedules = Object.values(loadSchedules());
  const now = Date.now();

  for (const schedule of schedules) {
    const due = getDueAt(schedule);
    if (due > 0 && now >= due) {
      console.log(`[ProactiveChat] Main-thread trigger: ${schedule.charId}, ${Math.round((now - due) / 60000)}min past due`);
      syncSchedulesToSW();
      fireNow(schedule, now);
    }
  }

  schedulePreciseTimer();
}

/**
 * Schedule a single setTimeout to fire exactly at the next due moment across
 * all active schedules.  This is the primary delivery mechanism while the tab
 * is visible — setInterval / setTimeout are accurate in the foreground, and
 * the user's specific complaint is "在角色也不給我發消息" (messages don't fire
 * when I'm sitting on the character screen).  Backs up the Service Worker
 * timer, which the browser may terminate at any time.
 */
function schedulePreciseTimer() {
  if (preciseTimer) {
    clearTimeout(preciseTimer);
    preciseTimer = null;
  }
  if (!triggerCallback) return;

  const schedules = Object.values(loadSchedules());
  if (schedules.length === 0) return;

  const now = Date.now();
  let nextDue = Infinity;
  for (const schedule of schedules) {
    const due = getDueAt(schedule) || now + schedule.intervalMs;
    if (due < nextDue) nextDue = due;
  }
  if (!Number.isFinite(nextDue)) return;

  // Clamp: at least 500ms to avoid tight loops, at most ~24d to fit a 32-bit timer.
  const delay = Math.min(Math.max(nextDue - now, 500), 2_147_000_000);
  preciseTimer = setTimeout(() => {
    preciseTimer = null;
    checkOverdueSchedules();
  }, delay);
}

function handleVisibility() {
  if (document.visibilityState !== 'visible') return;
  // When the page becomes visible again, do an immediate overdue check and
  // re-arm the precise timer (background throttling may have delayed it).
  checkOverdueSchedules();
}

function handleFocus() {
  checkOverdueSchedules();
}

function startMainThreadTimer() {
  if (mainThreadTimer) return;
  mainThreadTimer = setInterval(checkOverdueSchedules, MAIN_THREAD_CHECK_INTERVAL);
}

function stopMainThreadTimer() {
  if (mainThreadTimer) {
    clearInterval(mainThreadTimer);
    mainThreadTimer = null;
  }
}

function attachListeners() {
  detachListeners();
  swListener = handleSWMessage;
  navigator.serviceWorker?.addEventListener('message', swListener);
  visibilityListener = handleVisibility;
  document.addEventListener('visibilitychange', visibilityListener);
  focusListener = handleFocus;
  window.addEventListener('focus', focusListener);
  startMainThreadTimer();
  schedulePreciseTimer();
}

function detachListeners() {
  if (swListener) {
    navigator.serviceWorker?.removeEventListener('message', swListener);
    swListener = null;
  }
  if (visibilityListener) {
    document.removeEventListener('visibilitychange', visibilityListener);
    visibilityListener = null;
  }
  if (focusListener) {
    window.removeEventListener('focus', focusListener);
    focusListener = null;
  }
  stopMainThreadTimer();
  if (preciseTimer) {
    clearTimeout(preciseTimer);
    preciseTimer = null;
  }
}

/** 一條「角色卡上寫著開」的主動消息線：id 是 lineScheduleId（主線就是 charId）。 */
export interface EnabledProactiveLine {
  id: string;
  intervalMinutes: number;
  maxIntervalMinutes?: number;
}

/** 角色卡上開著主動消息的線：主線看 proactiveConfig.enabled，其他線看自己的 proactiveLineEnabled，間隔都照主線那份。 */
export function enabledProactiveLines(chars: CharacterProfile[]): EnabledProactiveLine[] {
  const out: EnabledProactiveLine[] = [];
  for (const char of chars) {
    const config = char.proactiveConfig;
    if (!config) continue;
    const range = { intervalMinutes: config.intervalMinutes, maxIntervalMinutes: config.maxIntervalMinutes };
    if (config.enabled) out.push({ id: char.id, ...range });
    for (const [personaKey, own] of Object.entries(char.lines || {})) {
      if (!own?.proactiveLineEnabled || personaKey === char.primaryPersonaKey || !knowsPersona(char, personaKey)) continue;
      out.push({ id: lineScheduleId({ charId: char.id, personaKey }), ...range });
    }
  }
  return out;
}

export const ProactiveChat = {
  /**
   * 開 App 時把資料庫那份對回來：localStorage 沒有的排程補上，都有的用比較新的那份。一次開著只對一次；
   * 要在 onTrigger 之前等它做完，不然會拿 localStorage 裡過時的時刻判斷到點。
   */
  restore(): Promise<void> {
    restorePromise ??= (async () => {
      const saved = await DB.getAssetRaw(PROACTIVE_BACKUP_ASSET_ID).catch(() => null);
      if (!saved || typeof saved !== 'object') {
        if (Object.keys(loadSchedules()).length > 0) queueBackup();
        return;
      }
      const read = <T,>(key: string): Record<string, T> => {
        try {
          const parsed = JSON.parse(saved[key] || '{}');
          return parsed && typeof parsed === 'object' ? parsed : {};
        } catch { return {}; }
      };
      const savedFires = read<number>(LAST_FIRE_KEY);
      const savedDues = read<number>(NEXT_DUE_KEY);
      const schedules = loadSchedules();
      const fires = loadLastFireTimes();
      const dues = loadNextDueMap();
      const savedSchedules = read<ProactiveSchedule>(STORAGE_KEY);
      if (typeof saved[STORAGE_KEY] === 'string') notInBackup = Object.keys(schedules).filter(id => !savedSchedules[id]);
      let changed = false;
      for (const [id, schedule] of Object.entries(savedSchedules)) {
        const fire = savedFires[id] || 0;
        if (schedules[id] && (fires[id] || 0) > fire) continue;
        if (schedules[id] && fires[id] === fire && dues[id] === savedDues[id]) continue;
        schedules[id] = schedule;
        if (fire) fires[id] = fire;
        if (savedDues[id]) dues[id] = savedDues[id];
        changed = true;
      }
      if (!changed) return;
      saveSchedules(schedules);
      saveLastFireTimes(fires);
      writeStored(NEXT_DUE_KEY, JSON.stringify(dues));
    })();
    return restorePromise;
  },

  /**
   * 角色卡上開著、卻沒有排程的補排一個（從現在起抽下一次）：排程不隨備份搬家，以前沒存住的也在這裡補回。
   * 彼方、家園的調度表也是開 App 時這樣對一次。只有資料庫那份已經沒有、角色卡也關著的才拿掉；
   * 其他關掉的角色到點時 OSContext 自己會跳過。
   */
  reconcile(active: EnabledProactiveLine[]) {
    const schedules = loadSchedules();
    const missing = active.filter(a => !schedules[a.id] || !getDueAt(schedules[a.id]));
    for (const a of missing) ProactiveChat.start(a.id, a.intervalMinutes, a.maxIntervalMinutes);
    const on = new Set(active.map(a => a.id));
    for (const id of notInBackup) if (!on.has(id)) ProactiveChat.stop(id);
    notInBackup = [];
  },

  /** 這台設備的 localStorage 現在存不住排程（滿了，或收下之後又退回），靠資料庫那份撐著。 */
  isStorageFull(): boolean {
    for (const key of STORED_KEYS) readStored(key);
    return overflow.size > 0;
  },

  /**
   * Register the callback that fires when it's time for a proactive message.
   * Call this once from app code. The callback should inject a system hint
   * and call the normal AI flow.
   */
  onTrigger(callback: (charId: string) => void | Promise<void>) {
    triggerCallback = callback;
    attachListeners();
    // Catch up anything that came due while the callback wasn't registered
    // yet (e.g. between `ProactiveChat.resume()` on boot and OSContext
    // finishing its first render).
    checkOverdueSchedules();
  },

  /**
   * Start or update one character's proactive schedule.
   */
  start(charId: string, intervalMinutes: number, maxIntervalMinutes?: number) {
    const { minMinutes: clamped, maxMinutes: maxClamped } = normalizeProactiveRange(intervalMinutes, maxIntervalMinutes);
    const intervalMs = clamped * 60 * 1000;
    const schedule: ProactiveSchedule = maxClamped > clamped
      ? { charId, intervalMs, maxIntervalMs: maxClamped * 60 * 1000 }
      : { charId, intervalMs };
    const schedules = loadSchedules();
    schedules[charId] = schedule;
    saveSchedules(schedules);
    const now = Date.now();
    setLastFireTime(charId, now);
    const due = rollNextDue(schedule, now);
    syncSchedulesToSW();
    attachListeners();

    // Cloud accelerator — fire-and-forget; if not configured, this no-ops.
    if (isPushConfigReady(loadPushConfig())) {
      syncWorkerWake(charId, due);
      startHeartbeat();
    }

    console.log(`[ProactiveChat] Started: ${charId}, every ${clamped}${maxClamped > clamped ? `~${maxClamped}` : ''}min`);
  },

  /**
   * Stop one character's proactive schedule.
   */
  stop(charId: string) {
    const schedules = loadSchedules();
    delete schedules[charId];
    saveSchedules(schedules);
    removeLastFireTime(charId);
    setNextDue(charId, null);
    syncSchedulesToSW();

    if (isPushConfigReady(loadPushConfig())) {
      void unregisterScheduleOnWorker(charId);
    }

    if (Object.keys(schedules).length === 0) {
      detachListeners();
      stopHeartbeat();
    } else {
      schedulePreciseTimer();
    }

    console.log(`[ProactiveChat] Stopped: ${charId}`);
  },

  /**
   * Resume all saved schedules after page reload.
   */
  resume() {
    const schedules = Object.values(loadSchedules());
    if (schedules.length === 0) return;

    console.log(`[ProactiveChat] Resuming ${schedules.length} proactive schedule(s)`);
    syncSchedulesToSW();
    attachListeners();
    handleVisibility();

    // Re-register schedules on the Worker in case the client token, VAPID
    // key, or push subscription has rotated since last run.  Also restart
    // the heartbeat loop.
    if (isPushConfigReady(loadPushConfig())) {
      for (const schedule of schedules) {
        syncWorkerWake(schedule.charId, getDueAt(schedule) || Date.now() + schedule.intervalMs);
      }
      startHeartbeat();
    }
  },

  /**
   * 「從最後一次聊天起算」、角色在睡覺時：這次先不發，下一次改到 ts。
   * 觸發那一刻已經抽過一次下一次的時間，這裡覆蓋掉。
   */
  deferUntil(charId: string, ts: number) {
    if (!loadSchedules()[charId]) return;
    setNextDue(charId, ts);
    syncWorkerWake(charId, ts);
    schedulePreciseTimer();
  },

  /** 閃電讓角色主動說了一句：算作剛觸發過，從現在重抽下一次，免得幾分鐘後又自動冒一條。 */
  markFired(charId: string) {
    const schedule = loadSchedules()[charId];
    if (!schedule) return;
    const now = Date.now();
    setLastFireTime(charId, now);
    syncWorkerWake(charId, rollNextDue(schedule, now));
    schedulePreciseTimer();
  },

  /** 下一次預計觸發的時刻（設置頁顯示用）；沒開是 null。 */
  getNextDueAt(charId: string): number | null {
    const schedule = loadSchedules()[charId];
    if (!schedule) return null;
    return getDueAt(schedule) || null;
  },

  /** Check if proactive is active for a given character */
  isActiveFor(charId: string): boolean {
    return !!loadSchedules()[charId];
  },

  /** Get current schedule interval in minutes for one character, or null */
  getIntervalMinutes(charId: string): number | null {
    const schedule = loadSchedules()[charId];
    return schedule ? schedule.intervalMs / 60000 : null;
  },

  /** Get current schedule for one character */
  getSchedule(charId: string): ProactiveSchedule | null {
    return loadSchedules()[charId] || null;
  },

  /** Get all active schedules */
  getSchedules(): ProactiveSchedule[] {
    return Object.values(loadSchedules());
  },
};
