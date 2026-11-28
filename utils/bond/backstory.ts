/**
 * 角色之間「讓 AI 補齊他們的過往」（plans/bond-backstory.md，Liora 2026-11-28）。純邏輯，有測試。
 *
 * 很多配角在人設裡已經「交往十年」，但聊天是空的；羈絆的紀念日、珍藏、約定都要讀者自己一筆一筆加。
 * 這裡照兩張人設卡（加上關係設定、已經有的私聊）一次生成他們的過往，列成清單（預設全勾、能改字），
 * 你按「全部收下」才寫：
 * - 天數：相識、交往、結婚…的日子
 * - 路線與階段：只是一項建議，你勾了才改（AI 不能自己改路線）
 * - 紀念日：寫進兩人的行事曆（每年）
 * - 里程碑、片刻：帶日期，上拾光時間線
 * - 禮物（誰送誰）、共同的物品（兩人一起有的東西）、信（全文由寄信的那位另外寫）
 * - 願望、約定、默契：已經成立的
 * - 他們現在：讀者口吻的一段概覽
 * 卡的來源一律 `{ type: 'backstory', runId }`，撤回這一次時照它找。
 */
import type { BondDays, BondEntry, BondEventDate, BondPromiseRepeat, BondRoute } from '../../types';
import { newBondEntryId } from './ids';
import { parseJsonObject } from './outputPromptCore';
import { MILESTONE_KINDS, milestoneKindsFor, newHabit, newMilestone, newPromise, newWish, publishWish } from './pact';
import { newGift } from './gift';
import { newLetter, sendLetter } from './letter';
import { stagesOf } from './routes';
import type { StorySide } from './storyExtract';

export const BACKSTORY_LIMITS = { anniversary: 6, milestone: 6, moment: 5, gift: 5, keepsake: 3, letter: 2, wish: 4, promise: 3, habit: 4 } as const;

export interface Backstory {
    days: { met?: string; together?: string; married?: string };
    route?: { route: BondRoute; stage: string; stageLabel?: string };
    anniversaries: Array<{ title: string; date: string; note?: string }>;
    milestones: Array<{ what: string; label?: string; text: string; date?: string }>;
    moments: Array<{ title: string; text: string; date?: string }>;
    gifts: Array<{ from: StorySide; title: string; occasion?: string; text: string; date?: string }>;
    keepsakes: Array<{ title: string; text: string; date?: string }>;
    letters: Array<{ from: StorySide; about: string; date?: string }>;
    wishes: Array<{ owner: StorySide | 'both'; text: string }>;
    promises: Array<{ text: string; repeat: BondPromiseRepeat }>;
    habits: Array<{ text: string }>;
    overview: string;
}

export interface BackstoryPromptInput {
    aName: string;
    bName: string;
    /** 兩人在對方通訊錄裡的描述、好感（有的話） */
    relationLines?: string[];
    /** 現在的路線、階段（給 AI 參考；它只能建議） */
    routeNow?: string;
    /** 故事時鐘的今天 YYYY-MM-DD；所有過往的日期都要在它之前 */
    today: string;
    /** 他們最近的私聊（有的話，最多幾十則） */
    recentChat?: string;
    /** 已經有的（避免重複）：里程碑、禮物、願望… */
    known?: string[];
}

const WHAT_IDS = MILESTONE_KINDS.map(k => `${k.id}＝${k.label}`).join('、');

export function buildBackstoryPrompt(input: BackstoryPromptInput): string {
    const { aName: A, bName: B } = input;
    const L = BACKSTORY_LIMITS;
    return [
        `請照上面 ${A} 和 ${B} 的人設，整理出他們兩個人之間**已經發生過的過往**，讓一個讀者打開就看得到他們一路走來的樣子。`,
        `今天是 ${input.today}。所有過往的日期都要在今天之前，照人設寫的時間推（例如「交往十年」就從今天往回推十年），人設寫了具體日子就照寫。`,
        input.routeNow ? `他們在羈絆裡現在記的是：${input.routeNow}。` : '',
        ...(input.relationLines?.length ? ['【他們怎麼看對方】', ...input.relationLines] : []),
        ...(input.recentChat?.trim() ? ['【他們最近的私聊（參考）】', input.recentChat.trim()] : []),
        ...(input.known?.length ? ['【已經記過的，不要重複】', input.known.join('、')] : []),
        '',
        '規則：',
        '- 只寫人設裡有、或照人設合理推得出來的；人設沒提到、推不出來的就少寫，不要為了填滿亂編，跟人設衝突的不要寫',
        '- 用戶（手機的主人）不在他們的故事裡，不要寫到用戶',
        '- 日期格式 YYYY-MM-DD；只知道月份寫 YYYY-MM；完全不知道就留空',
        '',
        '要整理的：',
        '- days：met 相識那天；together 開始交往那天（戀人才有）；married 結婚那天（結婚了才有）',
        `- route：他們現在的關係。route 是 romance（戀愛）、friendship（友情）、family（親情）其中一個；stage 照路線選：戀愛 friend／ambiguous／lovers／steady／engaged／married，友情 friend／close／familyLike，親情 kin（stageLabel 寫稱謂，例如「兄妹」）`,
        `- anniversaries：每年都會記得的日子，最多 ${L.anniversary} 個（交往紀念日、結婚紀念日、同居紀念日、兩人的生日、對他們有意義的日子）；title 幾個字，date 是第一次那天`,
        `- milestones：關係大事，最多 ${L.milestone} 件；what 只能是 ${WHAT_IDS}，都不是寫 custom 並給 label；text 一兩句，第三人稱、用名字`,
        `- moments：值得記住的片刻，最多 ${L.moment} 件；title 幾個字，text 一兩句只寫事實`,
        `- gifts：互送過的禮物，最多 ${L.gift} 件；from 是 A 或 B（送的人），title 是東西的名字（具體一點），occasion 場合，text 一句話`,
        `- keepsakes：兩人共同擁有、有紀念意義的東西（不算誰送誰，例如一起住的房子的鑰匙、合照、養的貓的項圈），最多 ${L.keepsake} 件`,
        `- letters：寫過的信，最多 ${L.letter} 封；from 是寫信的人，about 一句話說信寫什麼（全文另外寫）`,
        `- wishes：還沒實現、想一起做的事，最多 ${L.wish} 個；owner 是 A、B 或 both`,
        `- promises：兩人之間長期的約定，最多 ${L.promise} 個；repeat 是 once、daily、weekly、monthly`,
        `- habits：兩人之間的默契、小習慣，最多 ${L.habit} 個`,
        '- overview：用讀者的口吻寫一段「他們現在」：一路走來、現在是什麼樣子，150～300 字，用名字',
        '',
        `A＝${A}，B＝${B}。`,
        '只輸出 JSON：',
        '{"days":{"met":"","together":"","married":""},"route":{"route":"romance","stage":"lovers","stageLabel":""},"anniversaries":[{"title":"","date":"","note":""}],"milestones":[{"what":"","label":"","text":"","date":""}],"moments":[{"title":"","text":"","date":""}],"gifts":[{"from":"A","title":"","occasion":"","text":"","date":""}],"keepsakes":[{"title":"","text":"","date":""}],"letters":[{"from":"A","about":"","date":""}],"wishes":[{"owner":"both","text":""}],"promises":[{"text":"","repeat":"once"}],"habits":[{"text":""}],"overview":""}',
    ].filter(s => s !== '').join('\n');
}

const str = (v: unknown, max = 300) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const arr = (v: unknown): Array<Record<string, unknown>> => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') as Array<Record<string, unknown>> : []);
const REPEATS: Record<string, BondPromiseRepeat> = { once: { kind: 'once' }, daily: { kind: 'daily' }, weekly: { kind: 'weekly' }, monthly: { kind: 'monthly' } };

/** 'YYYY-MM-DD'／'YYYY-MM' 而且不晚於今天；其他回空字串 */
export function pastDate(v: unknown, today: string): string {
    const s = str(v, 20).replace(/[./年月]/g, '-').replace(/日$/, '').replace(/-+$/, '');
    const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s);
    if (!m) return '';
    const y = Number(m[1]); const mo = Number(m[2]); const d = m[3] ? Number(m[3]) : 0;
    if (mo < 1 || mo > 12 || (m[3] && (d < 1 || d > 31)) || y < 1000) return '';
    const out = `${m[1]}-${String(mo).padStart(2, '0')}${m[3] ? `-${String(d).padStart(2, '0')}` : ''}`;
    return out.slice(0, out.length) <= today ? out : '';
}

function sideOf(v: unknown, aName: string, bName: string): StorySide | undefined {
    const s = str(v).toLowerCase();
    if (s === 'a' || s === aName.trim().toLowerCase()) return 'a';
    if (s === 'b' || s === bName.trim().toLowerCase()) return 'b';
    return undefined;
}

const dedupe = <T>(list: T[], keyOf: (x: T) => string): T[] => {
    const seen = new Set<string>();
    return list.filter(x => { const k = keyOf(x).replace(/\s+/g, ''); if (!k || seen.has(k)) return false; seen.add(k); return true; });
};

export function parseBackstory(raw: string, aName: string, bName: string, today: string): Backstory | null {
    const o = parseJsonObject(raw);
    if (!o) return null;
    const L = BACKSTORY_LIMITS;
    const d = (o.days && typeof o.days === 'object' ? o.days : {}) as Record<string, unknown>;
    const r = (o.route && typeof o.route === 'object' ? o.route : null) as Record<string, unknown> | null;
    let route: Backstory['route'];
    if (r && (r.route === 'romance' || r.route === 'friendship' || r.route === 'family')) {
        const stage = str(r.stage, 20);
        const valid = stagesOf(r.route).some(s => s.id === stage);
        route = { route: r.route, stage: valid ? stage : stagesOf(r.route)[0].id, ...(str(r.stageLabel, 12) ? { stageLabel: str(r.stageLabel, 12) } : {}) };
    }
    const validWhat = new Set([...MILESTONE_KINDS.map(k => k.id), 'custom']);
    const days: Backstory['days'] = {};
    for (const k of ['met', 'together', 'married'] as const) { const v = pastDate(d[k], today); if (v) days[k] = v; }
    return {
        days,
        ...(route ? { route } : {}),
        anniversaries: dedupe(arr(o.anniversaries).map(a => ({ title: str(a.title, 30), date: pastDate(a.date, today), ...(str(a.note, 80) ? { note: str(a.note, 80) } : {}) }))
            .filter(a => a.title && a.date.length === 10), a => a.title).slice(0, L.anniversary),
        milestones: dedupe(arr(o.milestones).map(m => {
            const what = str(m.what, 40); const label = str(m.label, 20); const date = pastDate(m.date, today);
            const base = { text: str(m.text), ...(date ? { date } : {}) };
            return validWhat.has(what) && what !== 'custom' ? { what, ...base } : label || what ? { what: 'custom', label: label || what, ...base } : null;
        }).filter((m): m is Backstory['milestones'][number] => !!m), m => `${m.what}|${m.label || ''}`).slice(0, L.milestone),
        moments: dedupe(arr(o.moments).map(m => { const date = pastDate(m.date, today); return { title: str(m.title, 30), text: str(m.text), ...(date ? { date } : {}) }; })
            .filter(m => m.text), m => m.text).slice(0, L.moment),
        gifts: dedupe(arr(o.gifts).map(g => {
            const from = sideOf(g.from, aName, bName); const title = str(g.title, 40); const date = pastDate(g.date, today);
            return from && title ? { from, title, ...(str(g.occasion, 40) ? { occasion: str(g.occasion, 40) } : {}), text: str(g.text, 200) || title, ...(date ? { date } : {}) } : null;
        }).filter((g): g is Backstory['gifts'][number] => !!g), g => `${g.from}|${g.title}`).slice(0, L.gift),
        keepsakes: dedupe(arr(o.keepsakes).map(k => { const date = pastDate(k.date, today); return { title: str(k.title, 40), text: str(k.text, 200), ...(date ? { date } : {}) }; })
            .filter(k => k.title), k => k.title).slice(0, L.keepsake),
        letters: dedupe(arr(o.letters).map(l => {
            const from = sideOf(l.from, aName, bName); const date = pastDate(l.date, today);
            return from ? { from, about: str(l.about, 200), ...(date ? { date } : {}) } : null;
        }).filter((l): l is Backstory['letters'][number] => !!l && !!l.about), l => `${l.from}|${l.about}`).slice(0, L.letter),
        wishes: dedupe(arr(o.wishes).map(w => {
            const owner = str(w.owner).toLowerCase() === 'both' ? 'both' as const : sideOf(w.owner, aName, bName);
            return owner ? { owner, text: str(w.text, 200) } : null;
        }).filter((w): w is Backstory['wishes'][number] => !!w && !!w.text), w => w.text).slice(0, L.wish),
        promises: dedupe(arr(o.promises).map(p => ({ text: str(p.text, 200), repeat: REPEATS[str(p.repeat).toLowerCase()] || { kind: 'once' as const } })).filter(p => p.text), p => p.text).slice(0, L.promise),
        habits: dedupe(arr(o.habits).map(h => ({ text: str(h.text, 200) })).filter(h => h.text), h => h.text).slice(0, L.habit),
        overview: str(o.overview, 1200),
    };
}

// ─── 清單（你勾、能改字） ───────────────────────────

export type BackstoryItem =
    | { key: string; kind: 'day'; which: 'met' | 'together' | 'married'; date: string }
    | { key: string; kind: 'route'; route: BondRoute; stage: string; stageLabel?: string }
    | { key: string; kind: 'anniversary'; title: string; date: string; note?: string }
    | { key: string; kind: 'milestone'; what: string; label?: string; text: string; date?: string }
    | { key: string; kind: 'moment'; title: string; text: string; date?: string }
    | { key: string; kind: 'gift'; from: StorySide; title: string; occasion?: string; text: string; date?: string }
    | { key: string; kind: 'keepsake'; title: string; text: string; date?: string }
    /** text 是寄信的那位另外寫的全文（沒寫好是空的，空的不寫） */
    | { key: string; kind: 'letter'; from: StorySide; about: string; text: string; date?: string }
    | { key: string; kind: 'wish'; owner: StorySide | 'both'; text: string }
    | { key: string; kind: 'promise'; text: string; repeat: BondPromiseRepeat }
    | { key: string; kind: 'habit'; text: string }
    | { key: string; kind: 'overview'; text: string };

export type BackstoryKind = BackstoryItem['kind'];

/** 清單上的區塊（照這個順序） */
export const BACKSTORY_SECTIONS: Array<{ title: string; kinds: BackstoryKind[] }> = [
    { title: '天數與關係', kinds: ['day', 'route'] },
    { title: '紀念日', kinds: ['anniversary'] },
    { title: '里程碑與片刻', kinds: ['milestone', 'moment'] },
    { title: '珍藏', kinds: ['gift', 'keepsake', 'letter'] },
    { title: '約定', kinds: ['wish', 'promise', 'habit'] },
    { title: '他們現在', kinds: ['overview'] },
];

export const DAY_LABEL: Record<'met' | 'together' | 'married', string> = { met: '相識', together: '交往', married: '結婚' };

export function backstoryCandidates(b: Backstory, ctx: { route?: BondRoute; stage: string; stageLabel?: string; hasMet?: boolean }): BackstoryItem[] {
    const out: BackstoryItem[] = [];
    let n = 0;
    const k = (kind: string) => `${kind}:${n++}`;
    (['met', 'together', 'married'] as const).forEach(w => { const date = b.days[w]; if (date) out.push({ key: k('day'), kind: 'day', which: w, date }); });
    // 跟現在一樣就不列
    if (b.route && !(b.route.route === ctx.route && b.route.stage === ctx.stage && (b.route.stageLabel || '') === (ctx.stageLabel || ''))) {
        out.push({ key: k('route'), kind: 'route', route: b.route.route, stage: b.route.stage, ...(b.route.stageLabel ? { stageLabel: b.route.stageLabel } : {}) });
    }
    b.anniversaries.forEach(a => out.push({ key: k('anniversary'), kind: 'anniversary', title: a.title, date: a.date, ...(a.note ? { note: a.note } : {}) }));
    const routeForMilestones = b.route?.route || ctx.route;
    const allowed = new Set(milestoneKindsFor(routeForMilestones).map(x => x.id));
    b.milestones.filter(m => m.what === 'custom' || allowed.has(m.what))
        .forEach(m => out.push({ key: k('milestone'), kind: 'milestone', what: m.what, ...(m.label ? { label: m.label } : {}), text: m.text, ...(m.date ? { date: m.date } : {}) }));
    b.moments.forEach(m => out.push({ key: k('moment'), kind: 'moment', title: m.title, text: m.text, ...(m.date ? { date: m.date } : {}) }));
    b.gifts.forEach(g => out.push({ key: k('gift'), kind: 'gift', from: g.from, title: g.title, ...(g.occasion ? { occasion: g.occasion } : {}), text: g.text, ...(g.date ? { date: g.date } : {}) }));
    b.keepsakes.forEach(x => out.push({ key: k('keepsake'), kind: 'keepsake', title: x.title, text: x.text, ...(x.date ? { date: x.date } : {}) }));
    b.letters.forEach(l => out.push({ key: k('letter'), kind: 'letter', from: l.from, about: l.about, text: '', ...(l.date ? { date: l.date } : {}) }));
    b.wishes.forEach(w => out.push({ key: k('wish'), kind: 'wish', owner: w.owner, text: w.text }));
    b.promises.forEach(p => out.push({ key: k('promise'), kind: 'promise', text: p.text, repeat: p.repeat }));
    b.habits.forEach(h => out.push({ key: k('habit'), kind: 'habit', text: h.text }));
    if (b.overview) out.push({ key: k('overview'), kind: 'overview', text: b.overview });
    return out;
}

/** 'YYYY-MM-DD'／'YYYY-MM'／空 → 事件日期 */
export function backstoryEventDate(date: string | undefined): BondEventDate {
    if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) return { precision: 'day', date };
    if (date && /^\d{4}-\d{2}$/.test(date)) return { precision: 'month', date };
    return { precision: 'unknown' };
}

export interface BackstoryPlan {
    entries: BondEntry[];
    /** 新的天數設定（有勾天數才有） */
    days?: BondDays;
    route?: { route: BondRoute; stage: string; stageLabel?: string };
    anniversaries: Array<{ title: string; date: string; note?: string }>;
    overview?: string;
}

/** 勾了的清單 → 要寫的東西。卡的來源都是這一次（runId） */
export function planBackstory(items: BackstoryItem[], ctx: {
    bondId: string; runId: string; aId: string; bId: string; days: BondDays; now?: number;
}): BackstoryPlan {
    const now = ctx.now ?? Date.now();
    const idOf = (s: StorySide) => (s === 'a' ? ctx.aId : ctx.bId);
    const src = [{ type: 'backstory' as const, runId: ctx.runId }];
    const stamp = (e: BondEntry, date?: string): BondEntry => ({ ...e, sources: src, eventDate: backstoryEventDate(date) });
    const out: BackstoryPlan = { entries: [], anniversaries: [] };
    let days: BondDays | undefined;
    const ensureDays = () => (days ||= { ...ctx.days, extra: [...(ctx.days.extra || [])] });
    for (const it of items) {
        switch (it.kind) {
            case 'day': {
                if (!/^\d{4}-\d{2}(-\d{2})?$/.test(it.date)) break;
                const d = ensureDays();
                const date = it.date.length === 7 ? `${it.date}-01` : it.date;
                if (it.which === 'met') { d.metDate = date; break; }
                const at = d.extra.findIndex(x => x.kind === it.which);
                const start = { id: at >= 0 ? d.extra[at].id : `bs-${it.which}-${now}`, kind: it.which, date };
                if (at >= 0) d.extra[at] = { ...d.extra[at], date }; else d.extra.push(start);
                // 首頁主要顯示：結婚 > 交往 > 相識（你自己選過別的就不動）
                if (d.primary === 'met' || !d.primary) d.primary = start.id;
                else if (it.which === 'married' && d.extra.find(x => x.id === d!.primary)?.kind === 'together') d.primary = start.id;
                break;
            }
            case 'route':
                out.route = { route: it.route, stage: it.stage, ...(it.stageLabel ? { stageLabel: it.stageLabel } : {}) };
                break;
            case 'anniversary':
                if (it.title.trim() && /^\d{4}-\d{2}-\d{2}$/.test(it.date)) out.anniversaries.push({ title: it.title.trim(), date: it.date, ...(it.note ? { note: it.note } : {}) });
                break;
            case 'milestone':
                out.entries.push(stamp(newMilestone({
                    bondId: ctx.bondId, author: ctx.aId, what: it.what, ...(it.label ? { title: it.label } : {}), text: it.text,
                    eventDate: backstoryEventDate(it.date), via: 'story', now,
                }), it.date));
                break;
            case 'moment':
                if (!it.text.trim()) break;
                out.entries.push(stamp({
                    id: newBondEntryId(), bondId: ctx.bondId, kind: 'moment', author: 'user',
                    ...(it.title.trim() ? { title: it.title.trim() } : {}), text: it.text.trim(),
                    eventDate: { precision: 'unknown' }, writtenAt: now, sources: [], links: [], status: 'published', createdBy: 'ai', updatedAt: now,
                }, it.date));
                break;
            case 'gift':
            case 'keepsake': {
                if (!it.title.trim()) break;
                const given = it.date ? Date.parse(it.date.length === 7 ? `${it.date}-01` : it.date) : NaN;
                const g = newGift({
                    bondId: ctx.bondId, dir: it.kind === 'gift' && it.from === 'b' ? 'in' : 'out', state: 'given', title: it.title, text: it.text || it.title,
                    ...(it.kind === 'gift' && it.occasion ? { occasion: it.occasion } : {}),
                    author: it.kind === 'gift' ? idOf(it.from) : ctx.aId, ...(Number.isFinite(given) ? { givenAt: given } : {}), now,
                });
                out.entries.push(stamp(it.kind === 'keepsake' ? { ...g, gift: { ...g.gift!, shared: true } } : g, it.date));
                break;
            }
            case 'letter': {
                if (!it.text.trim()) break;
                const to = it.from === 'a' ? ctx.bId : ctx.aId;
                out.entries.push(stamp(sendLetter(newLetter({ bondId: ctx.bondId, author: idOf(it.from), to, text: it.text.trim(), origin: 'story', now }), 0, now), it.date));
                break;
            }
            case 'wish': {
                if (!it.text.trim()) break;
                const owner = it.owner === 'both' ? 'both' : idOf(it.owner);
                out.entries.push(stamp(publishWish(newWish({ bondId: ctx.bondId, author: it.owner === 'b' ? ctx.bId : ctx.aId, owner, text: it.text, now }), now)));
                break;
            }
            case 'promise': {
                if (!it.text.trim()) break;
                const p = newPromise({ bondId: ctx.bondId, author: ctx.aId, text: it.text, repeat: it.repeat, check: { kind: 'manual' }, participants: [ctx.aId, ctx.bId], now });
                out.entries.push(stamp({ ...p, promise: { ...p.promise!, agreedBy: { user: now, char: now }, state: 'active' } }));
                break;
            }
            case 'habit': {
                if (!it.text.trim()) break;
                const h = newHabit({ bondId: ctx.bondId, author: ctx.aId, text: it.text, origin: 'agreed', now });
                out.entries.push(stamp({ ...h, habit: { ...h.habit!, confirmedBy: { user: now, char: now }, state: 'active' } }));
                break;
            }
            case 'overview':
                if (it.text.trim()) out.overview = it.text.trim();
                break;
        }
    }
    if (days) out.days = days;
    return out;
}

/** 已經有的（給提示詞避免重複）：里程碑、禮物、願望、默契、約定的字 */
export function knownForBackstory(entries: BondEntry[]): string[] {
    return entries.filter(e => ['milestone', 'gift', 'wish', 'habit', 'promise', 'moment'].includes(e.kind) && e.status !== 'draft')
        .map(e => (e.title || e.text || '').replace(/\s+/g, ' ').slice(0, 30)).filter(Boolean).slice(0, 40);
}

/** 撤回這一次：來源是這一次的卡 */
export const entriesOfRun = (entries: BondEntry[], runId: string): BondEntry[] =>
    entries.filter(e => e.sources.some(s => s.type === 'backstory' && s.runId === runId));

/** 這段關係還很空嗎（首頁要不要把「補齊過往」放大） */
export function looksEmpty(entries: BondEntry[]): boolean {
    return entries.filter(e => ['milestone', 'gift', 'wish', 'habit', 'promise', 'moment', 'letter', 'story'].includes(e.kind)).length < 3;
}
