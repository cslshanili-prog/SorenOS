/**
 * 好幾個人的見面：每輪之後一次評所有在場角色（plans/meeting-merge.md 第 5 節）。純邏輯，不碰資料庫。
 *
 * 按次收費，一輪只送一次：每位在場角色的情緒（有開情緒評估的才評）、對在場的你的好感（認識你、建好檔的才評）、
 * 對其他在場角色的好感（角色之間，建好檔的方向才評），全部寫在同一份 JSON 的 members 裡。
 * 規則本體跟一個角色那份同一套（utils/emotionEvalPrompt.ts、utils/affinity/prompt.ts），落地照原本那套分別寫
 * （components/date/meetingEvalRun.ts）。一對一不走這裡（utils/dateEmotion.ts 的 runDateEmotionEval）。
 */
import type { CharacterProfile } from '../types';
import type { EvalSectionInput } from './affinity/prompt';
import { buildAffinityEvalBlock } from './affinity/prompt';
import { EMOTION_EVAL_EXAMPLE, emotionEvalRules, emotionStyleRule } from './emotionEvalPrompt';
import { EMOTION_STALE_TIME_NOTE } from './emotionDecay';
import { emotionPeopleRuleText } from './emotionLine';

export interface MeetingEvalMember {
    id: string;
    name: string;
    /** 評情緒：給評估看的目前情緒（buffsForEvaluation 換算過的）、有沒有情緒總結、生活系或意識系 */
    emotion?: {
        buffs: unknown[]; hasInjection: boolean; scheduleStyle?: CharacterProfile['scheduleStyle'];
        /** 上次寫總結之後故事時間跳過了：「這次一定要重寫」那句（utils/emotionDecay.ts 的 emotionSkipNote；沒跳過不帶） */
        skipNote?: string;
        /** 總結是別張身份卡那邊寫的：那一句（utils/emotionLine.ts 的 emotionEvalFromNote；不是不帶） */
        fromNote?: string;
        /** 它認識好幾張身份卡：情緒寫到人要寫名字（emotionNamesPeople） */
        namesPeople?: boolean;
    };
    /** 對在場的你（照它認識的那張卡）的好感那段 */
    towardUser?: EvalSectionInput;
    /**
     * 好幾個你同場（plans/meeting-merge.md 7.2）：它認識、在場的卡兩張以上時各一段，寫在 users 裡、鍵是那位的名字。
     * 只有一張時照舊用 towardUser（寫 affinity）。
     */
    towardUsers?: Array<{ key: string; name: string; input: EvalSectionInput }>;
    /** 對其他在場角色的好感（建好檔的方向） */
    towardOthers: Array<{ id: string; name: string; input: EvalSectionInput }>;
}

export interface MeetingEvalInput {
    members: MeetingEvalMember[];
    /** 在場的你叫什麼（這場那張卡；好幾位用頓號接） */
    userName: string;
    /** 旁觀：用戶不在場，你寫的段落是作者的旁白與指示（不評對用戶的好感） */
    spectate?: boolean;
    /** 這一輪送出去的系統提示（所有在場角色的檔案都在裡面） */
    systemPrompt: string;
    /** 這場的經過（送出去的對話＋這則回覆） */
    history: Array<{ role: string; content: unknown }>;
}

const textOf = (content: unknown): string => {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        return content.map((part: any) => (part?.type === 'text' ? part.text || '' : part?.type === 'image_url' ? '[圖片]' : '')).filter(Boolean).join(' ');
    }
    return '';
};

const towardYou = (m: MeetingEvalMember): boolean => !!m.towardUser || !!m.towardUsers?.length;
const hasWork = (m: MeetingEvalMember): boolean => !!m.emotion || towardYou(m) || m.towardOthers.length > 0;

export const meetingEvalNeeded = (members: MeetingEvalMember[]): boolean => members.some(hasWork);

/** 好幾個人一次評的提示詞（沒有要評的回空字串） */
export function buildMeetingEvalPrompt(input: MeetingEvalInput): string {
    const members = input.members.filter(hasWork);
    if (!members.length) return '';
    const spectate = input.spectate === true;
    const user = spectate ? '作者' : (input.userName || '對方');
    const lines = input.history.map(m => {
        const who = m.role === 'user' ? user : m.role === 'assistant' ? '見面' : '系統';
        return `[${who}]: ${textOf(m.content)}`;
    }).join('\n');
    const names = members.map(m => `「${m.name}」`).join('、');
    const emotionMembers = members.filter(m => m.emotion);
    const affinityMembers = members.filter(m => towardYou(m) || m.towardOthers.length);
    const usersKey = members.some(m => m.towardUsers?.length);
    // 寫到人一律寫名字（utils/emotionLine.ts）：有人認識好幾張身份卡、或在場的你不只一位才加；旁觀沒有對象
    const namingRule = !spectate && (emotionMembers.some(m => m.emotion!.namesPeople) || user.includes('、'))
        ? emotionPeopleRuleText(user, '在場的人可能認識好幾個不同的你，每一位的情緒都會跟著自己走——換跟別人聊，它也還在。')
        : '';

    const emotionPart = emotionMembers.length ? `

## 要評情緒的人：${emotionMembers.map(m => `「${m.name}」`).join('、')}
${emotionMembers.map(m => {
        const buffs = m.emotion!.buffs.length ? JSON.stringify(m.emotion!.buffs, null, 2) : '（當前無buff，情緒平穩）';
        const stale = (m.emotion!.buffs.length > 0 || m.emotion!.hasInjection ? `\n${EMOTION_STALE_TIME_NOTE}` : '')
            + (m.emotion!.skipNote ? `\n${m.emotion!.skipNote}` : '')
            + (m.emotion!.fromNote ? `\n${m.emotion!.fromNote}` : '');
        return `### ${m.name}的當前Buff狀態（結構化數據，便於你維護演化）
${buffs}${stale}
${m.name}的內心獨白規則：
${emotionStyleRule({ scheduleStyle: m.emotion!.scheduleStyle }, user)}`;
    }).join('\n\n')}

## 情緒的任務
對上面每一位，各自完成三件事（同一段經過，每個人看到的、在意的、感受到的都可以完全不一樣；別把別人的情緒寫進來）：
1. 評估 TA 當前的情緒底色（buffs）。
${spectate
        ? '2. 用戶不在場：「[作者]」的段落是旁白與指示，不是一個在場的人。改成以 TA 的身份感受這一刻場上的氣氛、跟 TA 在一起的人的情緒；不要寫出用戶或「對方」。TA 沒在場的那段、不知道的事不算。'
        : `2. 以 TA 的身份感受${user}此刻的真實情緒——不是${user}嘴上說了什麼，是 TA 從${user}的措辭、語氣、節奏、沉默的方式裡感覺到的。TA 沒在場的那段、不知道的事不算。`}
3. 以 TA 的第一人稱寫一段**內心獨白**（innerState），50-150字，是這一段之後 TA 腦子裡真正在轉的東西——可以飄、可以跳躍、可以自我糾正。不會顯示給用戶。

下面的規則對每一位都適用（規則裡的「你」「角色」就是正在評的那一位，「對方」「ta」是${user}）：
${namingRule ? `\n${namingRule}\n` : ''}
${emotionEvalRules(user)}

每一位的情緒照這個格式（一個角色的那份）：
${EMOTION_EVAL_EXAMPLE}` : '';

    const affinityPart = affinityMembers.length ? `

## 好感：誰對誰的看法有沒有變化
每一段寫在指定那一位的那份裡；只算那一位自己在場、確實知道的新事實。

${affinityMembers.map(m => [
        ...(m.towardUser ? [buildAffinityEvalBlock(m.towardUser, `${m.name}對${user}的看法變化（寫在「${m.name}」那份的 affinity）`, `這一輪真的有了新依據才寫，在「${m.name}」那份裡加：`)] : []),
        ...(m.towardUsers || []).map(u => buildAffinityEvalBlock(
            u.input,
            `${m.name}對${u.name}的看法變化（用戶這一方的人；寫在「${m.name}」那份的 users 裡，鍵是「${u.name}」）`,
            `這一輪「${u.name}」真的有了新依據才寫，在「${m.name}」那份的 "users" 加 "${u.name}": { … }，大括號裡是：`,
        )),
        ...m.towardOthers.map(o => buildAffinityEvalBlock(
            o.input,
            `${m.name}對${o.name}的看法變化（角色之間；寫在「${m.name}」那份的 pairs 裡，鍵是「${o.name}」）`,
            `這一輪「${o.name}」真的有了新依據才寫，在「${m.name}」那份的 "pairs" 加 "${o.name}": { … }，大括號裡是：`,
        )),
    ].join('\n\n')).join('\n\n')}` : '';

    const scene = spectate
        ? `這是一場見面（在場的人：${names}；用戶不在場，只當作者，「[作者]」的段落是旁白與指示）`
        : `這是一場好幾個角色同場的見面（在場的人：${names}；還有${user}）`;
    const youFields = affinityMembers.length
        ? `"affinity": { … }, ${usersKey ? '"users": { "用戶這一方的名字": { "affinity": { … } } }, ' : ''}"pairs": { "另一位的名字": { "affinity": { … } } }`
        : '';
    return `你是一個角色情緒分析系統。${scene}，請分別分析每一位。每一位只知道自己在場時看到、聽到的；剛加進來的人不知道之前的事。

## 這一輪大家看到的完整上下文（與主 API 發送的 system prompt 完全一致）
${input.systemPrompt}

## 這場見面的經過（與主 API 看到的消息歷史完全一致，「[見面]」是這場的正文）
${lines}${emotionPart}${affinityPart}

## 輸出
只輸出一個合法 JSON 物件，不要別的字：
{
  "members": [
    { "name": "名字照上面寫的", ${emotionMembers.length ? '"changed": true 或 false, "buffs": [...], "injection": "...", "innerState": "...", ' : ''}${youFields} }
  ]
}
- 每一位一份：${members.map(m => `「${m.name}」`).join('、')}。
${emotionMembers.length ? `- 只有「要評情緒的人」寫 changed／buffs／injection／innerState；情緒沒有變化就 "changed": false。\n` : ''}${affinityMembers.length ? `- ${usersKey ? 'affinity、users、pairs' : 'affinity、pairs'} 只寫上面列出的那幾段；沒有新事實就不寫（或寫 {"events": []}）。\n` : ''}`.trimEnd();
}

// ── 解析 ──

export interface MeetingEvalResultOf {
    /** 情緒那份（照一個角色的 JSON 形狀，交給 parseEmotionEvalOutput） */
    emotion?: string;
    /** 對你的好感（{ affinity: … }） */
    affinity?: { affinity: unknown };
    /** 好幾個你同場：對每一位的好感，身份鍵 → { affinity: … } */
    users: Map<string, { affinity: unknown }>;
    /** 對其他在場角色的好感：角色 id → { affinity: … } */
    pairs: Map<string, { affinity: unknown }>;
}

function parseLoose(raw: string): unknown {
    const text = String(raw || '').replace(/```(?:json)?/gi, '');
    const a = text.indexOf('{'); const b = text.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    const body = text.slice(a, b + 1);
    try { return JSON.parse(body); } catch { /* 再試拿掉尾逗號 */ }
    try { return JSON.parse(body.replace(/,\s*([}\]])/g, '$1')); } catch { return null; }
}

const norm = (s: unknown) => String(s ?? '').replace(/[「」『』"'\s]/g, '').trim();

/** 名字對回 id：完全一樣 → 拿掉引號空白後一樣 → 互相包含只有一位 */
function memberIdOf(name: unknown, members: Array<Pick<MeetingEvalMember, 'id' | 'name'>>): string | undefined {
    const raw = String(name ?? '').trim();
    if (!raw) return undefined;
    const exact = members.find(m => m.name === raw);
    if (exact) return exact.id;
    const n = norm(raw);
    const same = members.find(m => norm(m.name) === n);
    if (same) return same.id;
    const loose = members.filter(m => n && (norm(m.name).includes(n) || n.includes(norm(m.name))));
    return loose.length === 1 ? loose[0].id : undefined;
}

const EMOTION_KEYS = ['changed', 'buffs', 'injection', 'innerState'] as const;

/**
 * 讀好幾個人那份評估：members 是陣列（照 name 對回去，沒寫 name 的照順序）或以名字為鍵的物件。
 * 整份讀不懂回 null；某一位沒寫就沒有那位。
 */
export function parseMeetingEval(raw: string, members: Array<Pick<MeetingEvalMember, 'id' | 'name' | 'towardUsers'>>): Map<string, MeetingEvalResultOf> | null {
    const root = parseLoose(raw) as Record<string, unknown> | null;
    if (!root || typeof root !== 'object') return null;
    const list: Array<{ name?: unknown; body: Record<string, unknown> }> = [];
    const m = root.members;
    if (Array.isArray(m)) {
        for (const item of m) if (item && typeof item === 'object') list.push({ name: (item as any).name, body: item as Record<string, unknown> });
    } else if (m && typeof m === 'object') {
        for (const [name, body] of Object.entries(m as Record<string, unknown>)) if (body && typeof body === 'object') list.push({ name, body: body as Record<string, unknown> });
    } else {
        return null;
    }
    const out = new Map<string, MeetingEvalResultOf>();
    list.forEach((item, index) => {
        const id = memberIdOf(item.name, members) ?? (item.name === undefined ? members[index]?.id : undefined);
        if (!id || out.has(id)) return;
        const body = item.body;
        const result: MeetingEvalResultOf = { pairs: new Map(), users: new Map() };
        if (EMOTION_KEYS.some(k => k in body)) {
            const emotion: Record<string, unknown> = {};
            for (const k of EMOTION_KEYS) if (k in body) emotion[k] = body[k];
            result.emotion = JSON.stringify(emotion);
        }
        if (body.affinity && typeof body.affinity === 'object') result.affinity = { affinity: body.affinity };
        // 好幾個你：users 的鍵照名字對回身份鍵（只收教過的那幾位）
        const users = body.users;
        const youList = members.find(x => x.id === id)?.towardUsers || [];
        if (users && typeof users === 'object' && !Array.isArray(users) && youList.length) {
            const refs = youList.map(u => ({ id: u.key, name: u.name }));
            for (const [youName, value] of Object.entries(users as Record<string, unknown>)) {
                const key = memberIdOf(youName, refs);
                if (!key || !value || typeof value !== 'object' || result.users.has(key)) continue;
                const v = value as Record<string, unknown>;
                result.users.set(key, { affinity: v.affinity && typeof v.affinity === 'object' ? v.affinity : v });
            }
        }
        const pairs = body.pairs;
        if (pairs && typeof pairs === 'object' && !Array.isArray(pairs)) {
            const others = members.filter(x => x.id !== id);
            for (const [otherName, value] of Object.entries(pairs as Record<string, unknown>)) {
                const otherId = memberIdOf(otherName, others);
                if (!otherId || !value || typeof value !== 'object') continue;
                const v = value as Record<string, unknown>;
                // 照教的寫法是 { affinity: … }；模型直接寫 { events: … } 也收
                result.pairs.set(otherId, { affinity: v.affinity && typeof v.affinity === 'object' ? v.affinity : v });
            }
        }
        out.set(id, result);
    });
    return out;
}
