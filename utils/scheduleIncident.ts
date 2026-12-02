/**
 * 行事曆的突發事件（plans/schedule-incidents.md）——純函數、零依賴（只 import type），
 * 瀏覽器、雲端 standing job 的 extra、worker 的日程注入都用這一份。
 *
 * - 跟日程同一次請求一起排，不多打 API：提示詞多一段（buildIncidentDayBlock／buildIncidentWeekBlock），
 *   JSON 多一欄 incidents，解析在 parseIncidents。
 * - 角色在聊天裡只知道已經發生的（renderIncidentsForPrompt 照現在的鐘篩），沒到點的不先透露。
 * - 全局設定在 UserProfile.scheduleIncidents，角色自己的（參不參與、單獨的文風）在 CharacterProfile.scheduleIncident；
 *   沒開時提示詞一字不差。
 */

import type { CharScheduleIncidentConfig, ScheduleIncident, ScheduleIncidentSettings, ScheduleIncidentStyle } from '../types';

export const DEFAULT_INCIDENT_SETTINGS: ScheduleIncidentSettings = {
    enabled: false,
    style: 'daily',
    display: 'banner',
    frequency: 'sometimes',
};

export const INCIDENT_STYLE_LABELS: Record<ScheduleIncidentStyle, string> = {
    daily: '細膩日常',
    drama: '戲劇衝突',
    humor: '輕鬆幽默',
    custom: '自定義',
};

export const INCIDENT_DISPLAY_LABELS: Record<ScheduleIncidentSettings['display'], string> = {
    'major-fullscreen': '重大事件全螢幕',
    banner: '最多橫幅',
    calendar: '只進行事曆',
};

export const INCIDENT_FREQUENCY_LABELS: Record<ScheduleIncidentSettings['frequency'], string> = {
    rare: '很少',
    sometimes: '偶爾',
    often: '常常',
};

/** 每種文風給模型看的筆調說明 */
const STYLE_TEXT: Record<Exclude<ScheduleIncidentStyle, 'custom'>, string> = {
    daily: '細膩日常：生活裡真的會遇到的小意外（停電、下雨沒帶傘、外送送錯、遇到老同學、貓打翻東西），寫出當下的質感和細節，情緒真實但不誇張。',
    drama: '戲劇衝突：有張力、有轉折的意外（重要的東西不見了、被誤會、突然的壞消息、計劃全被打亂），可以有爭執和情緒高點，但要合乎這個人的處境，不寫成災難片。',
    humor: '輕鬆幽默：讓人會心一笑的意外（出糗、陰錯陽差、被寵物或小孩整、自己犯傻），筆調輕快，有點好笑但不刻薄。',
};

export interface IncidentPlan {
    /** 給模型看的文風一句 */
    styleText: string;
    frequency: ScheduleIncidentSettings['frequency'];
}

/** 這個角色這次要不要排突發事件、照什麼文風；不排回 null（全局沒開、這位角色不參與） */
export const resolveIncidentPlan = (
    settings: ScheduleIncidentSettings | undefined,
    charConfig: CharScheduleIncidentConfig | undefined,
): IncidentPlan | null => {
    if (!settings?.enabled || charConfig?.off) return null;
    const style = charConfig?.style || settings.style || 'daily';
    const custom = (charConfig?.style ? charConfig.customStyle : settings.customStyle)?.trim();
    const styleText = style === 'custom'
        ? (custom ? `自定義：${custom}` : STYLE_TEXT.daily)
        : STYLE_TEXT[style];
    return { styleText, frequency: settings.frequency || 'sometimes' };
};

const DAY_ODDS: Record<IncidentPlan['frequency'], string> = {
    rare: '大部分日子什麼都不會發生，這天有突發事件的機會大約一成多',
    sometimes: '不是每天都有，這天有突發事件的機會大約三四成',
    often: '這個人的日子常有意外，這天多半會有一件',
};

const WEEK_COUNT: Record<IncidentPlan['frequency'], string> = {
    rare: '這幾天裡大概只有一件（也可以一件都沒有）',
    sometimes: '這幾天裡大概兩三件，分散在不同天',
    often: '這幾天裡大概四到六件，有的天沒有、有的天一件',
};

const INCIDENT_RULES = (plan: IncidentPlan) => `- 照這個人的人設、職業、住處、人際和最近發生的事來想，換一個人就不會遇到的那種最好
- 事件發生之後，後面的時段要真的被它影響（行程延後、改去別的地方、心情不一樣、要收拾殘局），不要排了事件時段卻照常
- 不要拿聊天對象當事件的起因，也不要寫成「為了跟對方聊天」；可以順帶影響到你們約好的事
- 重大的（level: major）要少，大多是小插曲（level: minor）；不要寫生病住院、死亡、犯罪受害這類沉重到改變人生的事，除非人設本來就在那種處境
- 文風：${plan.styleText}
- 每件寫：time（HH:MM，落在這天的時段之間）、title（4～10 字的短標題）、emoji（一個）、level（minor／major）、narration（一兩句旁白：發生了什麼）、scene（小劇場：那一刻的一小段場景描寫，第三人稱、120～250 字，照上面的文風）`;

const INCIDENT_SHAPE = `{ "time": "15:20", "title": "樓上漏水", "emoji": "💧", "level": "minor", "narration": "一兩句旁白", "scene": "那一刻的小劇場…" }`;

/** 一天的日程提示詞多的那段（接在 extra 後面；本機和雲端 standing job 都用） */
export const buildIncidentDayBlock = (plan: IncidentPlan | null): string => {
    if (!plan) return '';
    return `
## 突發事件（意料之外的事，會打亂這天）
${DAY_ODDS[plan.frequency]}；沒有就給空陣列，不要硬湊。一天最多兩件。
${INCIDENT_RULES(plan)}
在輸出的 JSON 頂層多加一欄 "incidents"：[${INCIDENT_SHAPE}]（沒有就是 []）。
`;
};

/** 一週（好幾天一次排）的日程提示詞多的那段；incidents 寫在每一天自己的物件裡 */
export const buildIncidentWeekBlock = (plan: IncidentPlan | null): string => {
    if (!plan) return '';
    return `
## 突發事件（意料之外的事，會打亂某幾天）
${WEEK_COUNT[plan.frequency]}；不要每天都有，一天最多兩件。
${INCIDENT_RULES(plan)}
寫在發生那天的物件裡："incidents": [${INCIDENT_SHAPE}]（那天沒有就是 []）。
`;
};

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/;
const normTime = (t: unknown): string | null => {
    if (typeof t !== 'string') return null;
    const m = HHMM.exec(t.trim());
    return m ? `${m[1].padStart(2, '0')}:${m[2]}` : null;
};
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** 模型回的 incidents → ScheduleIncident[]（壞的略過、照時間排、一天最多兩件） */
export const parseIncidents = (raw: unknown, dateKey: string): ScheduleIncident[] => {
    if (!Array.isArray(raw)) return [];
    const out: ScheduleIncident[] = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const o = item as Record<string, unknown>;
        const time = normTime(o.time);
        const title = str(o.title, 30);
        const narration = str(o.narration, 300);
        if (!time || !title || !narration) continue;
        const scene = str(o.scene, 1200);
        const emoji = str(o.emoji, 8);
        out.push({
            id: `inc_${dateKey}_${time.replace(':', '')}_${Math.random().toString(36).slice(2, 7)}`,
            time, title, narration,
            ...(scene ? { scene } : {}),
            ...(emoji ? { emoji } : {}),
            level: o.level === 'major' ? 'major' : 'minor',
        });
    }
    return out.sort((a, b) => a.time.localeCompare(b.time)).slice(0, 2);
};

const minutesOf = (t: string): number => {
    const [h, m] = t.split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
};

/** 到這個鐘點為止已經發生的那幾件 */
export const incidentsSoFar = (incidents: ScheduleIncident[] | undefined, now: Date): ScheduleIncident[] => {
    if (!incidents?.length) return [];
    const nowMin = now.getHours() * 60 + now.getMinutes();
    return incidents.filter(i => minutesOf(i.time) <= nowMin);
};

/**
 * 給角色看的「今天到現在發生的意外」那段；沒有就空字串（日程注入、主動消息到點場景都接它）。
 * 沒到點的不寫：角色還不知道等一下會出事。
 */
export const renderIncidentsForPrompt = (incidents: ScheduleIncident[] | undefined, now: Date, withClock = true): string => {
    const happened = incidentsSoFar(incidents, now);
    if (!happened.length) return '';
    const lines = happened.map(i => `- ${withClock ? `${i.time} ` : ''}${i.title}${i.level === 'major' ? '（大事）' : ''}：${i.narration}`);
    return `今天到現在發生的意外（真的發生在你身上的事，會影響你現在的狀態和心情；話題到了可以自然提起，不用句句繞著它）：\n${lines.join('\n')}\n`;
};
