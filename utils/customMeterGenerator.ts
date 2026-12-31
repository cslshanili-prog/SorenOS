/**
 * 「日程/情緒」面板裡用戶自定義的心聲 / 好感度條目——按用戶自己填的標題 + 提示詞，
 * 調用角色當前生效的 API 生成一段心聲短文，或刷新一個好感度數值（0～100 或雙向 -100～100）。
 *
 * 複用日程生成同一套"人設上下文 + 最近聊天記錄"拼 prompt 的方式（utils/scheduleGenerator.ts），
 * 只是任務更單一。記憶宮殿自己照私聊的時鐘召回一次（寫在副本上），不讀角色卡上別處留下的那份：
 * 神經鏈接、日程等路徑召回時用現實日期，留在卡上的「約十天前」會被心聲照抄（2026-12-16 Liora 回報）。
 * 請求怎麼組、回覆怎麼讀在 utils/customMeterPrompt.ts（資料放 system、任務放最後；好幾條到期併成一次）。
 */
import { prepareMeetingHistory } from './meetingHistoryView';
import { describeClockNote, makeChatClock, memoryTimeOf } from './dateStoryTime';
import { resolveCharTimeZone } from './timezone';
import { chatHistoryTimeOptionsFor, chatMemoryTimeFor } from './lineStoryTimeLoad';
import { injectMemoryPalace } from './memoryPalace/pipeline';
import { CharacterProfile, CharacterCustomMeter, UserProfile } from '../types';
import { ContextBuilder } from './context';
import { safeResponseJson, extractContent } from './safeApi';
import { loadCharacterContextRange } from './chatContextRange';
import { formatChatHistoryForSchedule } from './scheduleGenerator';
import { DB } from './db';
import {
  buildMeterMessages, meterMaxTokens, parseMeterBatch, parseMeterReply, METER_BATCH_MAX,
  type CustomMeterGenInput, type MeterChatMessage, type MeterResult, type MeterTask, type MeterTime,
} from './customMeterPrompt';
import { isCustomMeterHoursDue, tickCustomMeterTurns } from './customMeterAutoUpdate';

interface ApiConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

interface MeterContext {
  block: string;
  /** 「上一次」那段的時間照聊天的時鐘算 */
  time: MeterTime;
}

/**
 * 在角色卡的副本上照私聊的時鐘召回一次記憶宮殿（日期跟聊天記錄同一把尺，見面來的記憶照那場見面的時間）。
 * 沒開宮殿就原樣回；召回失敗時，設了時鐘的線不用卡上留下的那份（可能是別處照現實日期召回的），沒設的照舊用。
 */
async function recallForMeter(
  char: CharacterProfile,
  historyMessages: Parameters<typeof injectMemoryPalace>[1],
  user: UserProfile,
  clockRealNow: number | undefined,
): Promise<CharacterProfile> {
  if (!char.memoryPalaceEnabled) return char;
  const view: CharacterProfile = { ...char };
  // 召回的日期照私聊的時鐘；照現實的角色在跟設備不同的時區照那邊的日子（都不用換是 undefined）
  const storyTime = await chatMemoryTimeFor(char, clockRealNow ?? Date.now()).catch(() => undefined);
  try {
    await injectMemoryPalace(view, historyMessages, undefined, user?.name, { storyTime });
  } catch (e) {
    console.warn('[CustomMeter] memory palace recall failed (non-fatal):', e);
    if (clockRealNow !== undefined || storyTime) { view.memoryPalaceInjection = ''; view.roomPlatesInjection = ''; }
    else { view.memoryPalaceInjection = char.memoryPalaceInjection; view.roomPlatesInjection = char.roomPlatesInjection; }
  }
  return view;
}

async function buildPersonaAndHistoryBlock(char: CharacterProfile, user: UserProfile): Promise<MeterContext> {
  const historyMessages = await loadCharacterContextRange(char)
    .then(snapshot => snapshot.messages)
    .catch(() => []);
  const emojis = await DB.getEmojis().catch(() => []);
  // 私聊設了自定義／靜止的時間：「現在是」和記錄上的時間都照聊天的時鐘（見面裡的話照那場見面的時間），
  // 跟私聊回覆同一把尺；不然心聲會拿現實時間算「多久沒聯絡」（2026-12-15 Liora 回報）
  const realNow = Date.now();
  const clock = makeChatClock(char, realNow);
  // 私聊照現實時，自己設了時間的見面那幾則也照那場的時間（utils/lineStoryTimeLoad.ts）
  const historyTimeOpts = await chatHistoryTimeOptionsFor(char, realNow).catch(() => ({}));
  const view = await recallForMeter(char, historyMessages, user, clock ? realNow : undefined);
  const baseContext = ContextBuilder.buildCoreContext(
    view,
    user,
    true,
    undefined,
    undefined,
    { worldbookMessages: historyMessages, ...(clock ? { now: clock.now, clockNote: describeClockNote(clock) } : {}), memoryTime: memoryTimeOf(clock, resolveCharTimeZone(char), realNow) },
  );
  const chatHistoryBlock = formatChatHistoryForSchedule(await prepareMeetingHistory(historyMessages, char, user?.name), char, user, emojis, historyTimeOpts);
  // 「上一次」那段照聊天的時鐘說（跟聊天記錄同一套，時間停著就是「剛剛」，見 memoryTimeOf）
  const time: MeterTime = memoryTimeOf(clock) ?? { now: realNow, at: ms => ms };
  return { block: `${baseContext}\n${chatHistoryBlock}`, time };
}

async function callCustomMeterApi(apiConfig: ApiConfig, char: CharacterProfile, messages: MeterChatMessage[], maxTokens: number, purpose: string): Promise<string | null> {
  try {
    const response = await fetch(`${apiConfig.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiConfig.apiKey}` },
      body: JSON.stringify({
        model: apiConfig.model,
        messages,
        temperature: 0.85,
        max_tokens: maxTokens,
      }),
      __sullyMeta: { appName: '日程/情緒', charId: char.id, charName: char.name, purpose },
    } as RequestInit);
    if (!response.ok) {
      console.error('[CustomMeter] API error:', response.status);
      return null;
    }
    const data = await safeResponseJson(response);
    return extractContent(data);
  } catch (e) {
    console.error('[CustomMeter] Generation failed:', e);
    return null;
  }
}

export type { CustomMeterGenInput } from './customMeterPrompt';

/**
 * 寫好幾條心聲／好感度：一條就照單條的寫法，兩條以上併成一次請求（每批最多 METER_BATCH_MAX 條）。
 * 回傳跟 tasks 同長，沒生成成功的那條是 null（不蓋掉上一次）。人設與聊天記錄只組一次。
 */
export async function generateMeters(
  char: CharacterProfile,
  user: UserProfile,
  apiConfig: ApiConfig,
  tasks: MeterTask[],
): Promise<Array<MeterResult | null>> {
  if (tasks.length === 0) return [];
  const ctx = await buildPersonaAndHistoryBlock(char, user);
  const out: Array<MeterResult | null> = [];
  for (let i = 0; i < tasks.length; i += METER_BATCH_MAX) {
    const batch = tasks.slice(i, i + METER_BATCH_MAX);
    const purpose = batch.length === 1
      ? `${batch[0].kind === 'text' ? '生成心聲' : '評估好感度'}：${batch[0].entry.title}`
      : `更新心聲／好感度（${batch.length} 條）`;
    const raw = await callCustomMeterApi(apiConfig, char, buildMeterMessages(char.name, ctx.block, batch, ctx.time), meterMaxTokens(batch.length), purpose);
    if (!raw) { out.push(...batch.map(() => null)); continue; }
    if (batch.length === 1) out.push(parseMeterReply(raw, batch[0]));
    else out.push(...parseMeterBatch(raw, batch));
  }
  return out;
}

/** 生成一段心聲正文（第一人稱內心獨白，用戶自定義標題 + 提示詞驅動）。 */
export async function generateInnerVoiceContent(
  char: CharacterProfile,
  user: UserProfile,
  apiConfig: ApiConfig,
  entry: CustomMeterGenInput,
): Promise<string | null> {
  const [result] = await generateMeters(char, user, apiConfig, [{ kind: 'text', entry }]);
  return result?.kind === 'text' ? result.content : null;
}

/**
 * 生成/刷新一個好感度數值 + 一句第一人稱狀態心聲（用戶自定義標題 + 提示詞驅動）。
 * 範圍看條目：0～100，或雙向 -100～100（0 中立、負數是反感／厭惡，見 meterRange）。
 */
export async function generateAffinityValue(
  char: CharacterProfile,
  user: UserProfile,
  apiConfig: ApiConfig,
  entry: CustomMeterGenInput,
): Promise<{ value: number; note: string } | null> {
  const [result] = await generateMeters(char, user, apiConfig, [{ kind: 'number', entry }]);
  return result?.kind === 'number' ? { value: result.value, note: result.note } : null;
}

type MeterPatch = Partial<Pick<CharacterProfile, 'innerVoices' | 'affinities'>>;

/**
 * 自動更新一輪檢查——心聲、好感度兩組一起看，同時處理「hours」和「turns」兩種節奏：
 * - tickTurns=true 時先按 turns 節奏推進一格（本地聊天每發一次請求算一輪；不到期只加計數、不生成）；
 * - 不管 tickTurns 是否傳，都會順帶檢查 hours 節奏是否到期——這樣同一個聊天窗口裡連續聊很久
 *   不切換角色，到點了也能在下一輪順手觸發，不用非得重新進一次聊天頁才檢查。
 * 兩組到期的條目併成一次請求（generateMeters）；沒生成成功的那條原樣留著（不動 content/value、
 * 不刷新 updatedAt——hours 節奏下次檢查會再試）。
 * 返回 null＝兩組都完全沒變化（沒有到期的，turns 計數也沒變），調用方可以跳過落庫；
 * 不然只帶有變的那組。
 */
export async function checkCustomMetersAutoUpdate(
  char: CharacterProfile,
  user: UserProfile,
  apiConfig: ApiConfig,
  options: { tickTurns?: boolean } = {},
): Promise<MeterPatch | null> {
  const groups: Array<{ kind: 'text' | 'number'; key: keyof MeterPatch; entries: CharacterCustomMeter[] }> = [
    { kind: 'text', key: 'innerVoices', entries: char.innerVoices || [] },
    { kind: 'number', key: 'affinities', entries: char.affinities || [] },
  ];
  const plans = groups.map(g => {
    const hasTurnsMode = !!options.tickTurns && g.entries.some(e => e.autoUpdate?.mode === 'turns');
    const { entries: ticked, due: dueByTurns } = hasTurnsMode
      ? tickCustomMeterTurns(g.entries)
      : { entries: g.entries, due: [] as CharacterCustomMeter[] };
    const dueByHours = ticked.filter(e => !dueByTurns.some(d => d.id === e.id) && isCustomMeterHoursDue(e));
    return { ...g, ticked, ticks: hasTurnsMode, due: [...dueByTurns, ...dueByHours] };
  });
  const tasks = plans.flatMap(p => p.due.map(entry => ({ group: p, entry })));
  const results = tasks.length
    ? await generateMeters(char, user, apiConfig, tasks.map(t => ({ kind: t.group.kind, entry: t.entry })))
    : [];
  const refreshed = new Map<string, CharacterCustomMeter>();
  const now = Date.now();
  tasks.forEach((t, i) => {
    const r = results[i];
    if (!r) return;
    refreshed.set(t.entry.id, r.kind === 'text'
      ? { ...t.entry, content: r.content, updatedAt: now }
      : { ...t.entry, value: r.value, statusNote: r.note, updatedAt: now });
  });
  const patch: MeterPatch = {};
  for (const p of plans) {
    if (!p.ticks && p.due.length === 0) continue;
    patch[p.key] = p.ticked.map(e => refreshed.get(e.id) || e);
  }
  return Object.keys(patch).length ? patch : null;
}

/**
 * 角色回了一輪 → 心聲、好感度兩組都按「每幾輪對話」推進一格，到期的順手重新生成。
 * 所有會讓角色回話的路徑（本機聊天、即時對話、背景延遲回覆）都調這一個，別各寫一份。
 * fire-and-forget：不 await，失敗只 warn，不影響回覆本身。
 */
export function tickCustomMeterTurnsForChar(
  char: CharacterProfile,
  user: UserProfile,
  apiConfig: ApiConfig,
  update: (charId: string, patch: Partial<CharacterProfile>) => void,
): void {
  void checkCustomMetersAutoUpdate(char, user, apiConfig, { tickTurns: true })
    .then(patch => { if (patch) update(char.id, patch); })
    .catch(e => console.warn('[CustomMeter] 心聲／好感度按輪自動更新失敗:', e));
}
