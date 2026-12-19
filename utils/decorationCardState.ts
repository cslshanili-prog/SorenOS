/**
 * 見面裝飾卡片裡「你點過的樣子」（2026-12-19，plans/date-performance.md 第 8 節）。
 *
 * 預設的美化正則常把思考鏈、狀態欄收成一個可以點開的區塊（`<details>`、勾選框那招、或卡片自己的腳本換 class）。
 * 生成中的卡片每隔一兩秒就整張換成新寫的那份（兩個 iframe 輪流，components/date/DecorationFrame.tsx），
 * 新的那張是從頭載入的，點開的區塊就又收回去了——看起來像「點開、下一秒秒收」。寫完落進列表又是一張新的，
 * 捲遠了拆掉、捲回來掛上也是。
 *
 * 做法：卡片裡放一小段腳本，你一動（點、按鍵、滑）之後 2.5 秒內卡片上變了的展開狀態、class、style、勾選，
 * 和你捲到哪，記成一份「狀態」回報給外面；外面照這張卡記住（模組層級，照這則的亂數種子＋第幾張卡），
 * 下一張新的卡片載入時先照這份擺好再給你看。認元素照它在 body 底下的位置（生成中字只會往後長，前面的位置不變），
 * `<details>` 對不上時再照摘要那行字找。
 *
 * 卡片是沙盒 iframe（不給 allow-same-origin），外面讀不到裡面的 DOM，只能靠它自己回報；
 * 回報的內容是第三方腳本碰得到的，收下前一律過 `sanitizeCardState`，而且只會嵌回同一張卡片的沙盒裡。
 */

/** 一個記下來的元素 */
export interface CardStateEntry {
    /** 在 body 底下的位置：每一層是第幾個子元素，用 `.` 接起來；body 自己是空字串 */
    p: string;
    /** 標籤名（大寫） */
    t: string;
    /** `<details>` 開著（1）／收著（0） */
    o?: 0 | 1;
    /** `<details>` 摘要那行的字（位置對不上時拿來找） */
    s?: string;
    /** 同樣摘要的 `<details>` 裡的第幾個 */
    k?: number;
    /** 你動過之後的屬性值；null＝拿掉了 */
    a?: Record<string, string | null>;
    /** 勾選框、單選鈕勾著（1）／沒勾（0） */
    c?: 0 | 1;
    /** 捲到哪 */
    y?: number;
    x?: number;
}

export interface CardState {
    v: 1;
    e: CardStateEntry[];
}

/** 會記的屬性：展開收起常用的那幾個 */
export const CARD_STATE_ATTRS = [
    'open', 'class', 'style', 'hidden',
    'aria-expanded', 'aria-hidden', 'aria-selected', 'aria-pressed',
    'data-state', 'data-open', 'data-expanded', 'data-active', 'data-collapsed', 'data-show',
] as const;

/** 一張卡最多記幾個元素 */
export const CARD_STATE_MAX_ENTRIES = 200;
/** 你動了之後多久內的變化算你的（卡片自己的動畫不算） */
export const CARD_STATE_GESTURE_MS = 2500;

const ATTR_SET = new Set<string>(CARD_STATE_ATTRS);
const PATH_RE = /^(?:\d{1,5}(?:\.\d{1,5}){0,79})?$/;
const TAG_RE = /^[A-Z][A-Z0-9-]{0,40}$/;
const MAX_TEXT = 200;
const MAX_ATTR = 4000;
const MAX_SCROLL = 1_000_000;

const flag = (value: unknown): 0 | 1 | undefined => (value === 0 || value === 1 ? value : undefined);
const scroll = (value: unknown): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= MAX_SCROLL ? Math.round(value) : undefined);

/** 卡片回報的狀態收下前先過這裡：格式不對的那筆丟掉，數量、長度都有上限 */
export function sanitizeCardState(raw: unknown): CardState | null {
    if (!raw || typeof raw !== 'object') return null;
    const list = (raw as { e?: unknown }).e;
    if (!Array.isArray(list)) return null;
    const seen = new Set<string>();
    const entries: CardStateEntry[] = [];
    for (const item of list) {
        if (entries.length >= CARD_STATE_MAX_ENTRIES) break;
        if (!item || typeof item !== 'object') continue;
        const src = item as Record<string, unknown>;
        if (typeof src.p !== 'string' || !PATH_RE.test(src.p) || seen.has(src.p)) continue;
        if (typeof src.t !== 'string' || !TAG_RE.test(src.t)) continue;
        const entry: CardStateEntry = { p: src.p, t: src.t };
        const open = flag(src.o);
        if (open !== undefined && src.t === 'DETAILS') entry.o = open;
        if (src.t === 'DETAILS' && typeof src.s === 'string') entry.s = src.s.slice(0, MAX_TEXT);
        if (src.t === 'DETAILS' && typeof src.k === 'number' && Number.isInteger(src.k) && src.k >= 0 && src.k < 1000) entry.k = src.k;
        if (src.a && typeof src.a === 'object' && !Array.isArray(src.a)) {
            const attrs: Record<string, string | null> = {};
            let any = false;
            for (const [name, value] of Object.entries(src.a as Record<string, unknown>)) {
                if (!ATTR_SET.has(name)) continue;
                if (value === null) attrs[name] = null;
                else if (typeof value === 'string' && value.length <= MAX_ATTR) attrs[name] = value;
                else continue;
                any = true;
            }
            if (any) entry.a = attrs;
        }
        const checked = flag(src.c);
        if (checked !== undefined && src.t === 'INPUT') entry.c = checked;
        const y = scroll(src.y);
        const x = scroll(src.x);
        if (y !== undefined) entry.y = y;
        if (x !== undefined) entry.x = x;
        if (entry.o === undefined && !entry.a && entry.c === undefined && entry.y === undefined && entry.x === undefined) continue;
        seen.add(entry.p);
        entries.push(entry);
    }
    return { v: 1, e: entries };
}

// ─── 記在哪 ───

/** 記幾張卡（最舊的先丟）；只在這次開著的頁面裡，重新整理就沒了 */
const MAX_CARDS = 300;
const store = new Map<string, CardState>();

export function rememberCardState(key: string | null | undefined, state: CardState): void {
    if (!key) return;
    store.delete(key);
    store.set(key, state);
    while (store.size > MAX_CARDS) {
        const oldest = store.keys().next().value;
        if (oldest === undefined) break;
        store.delete(oldest);
    }
}

export function cardStateFor(key: string | null | undefined): CardState | null {
    return key ? store.get(key) ?? null : null;
}

/** 測試用 */
export function forgetCardStates(): void {
    store.clear();
}

/**
 * 一則回覆的卡片照什麼認：有亂數種子（metadata.dateDisplaySeed）就照種子，生成中那份和寫完落進列表的那則是同一個種子，
 * 點開的樣子才接得上；舊訊息沒有種子就照訊息 id。
 */
export function cardKeyPrefix(input: { seed?: number | null; id?: string | number | null }): string | undefined {
    if (typeof input.seed === 'number' && Number.isFinite(input.seed)) return `seed:${input.seed}`;
    if (input.id !== undefined && input.id !== null && input.id !== '') return `msg:${input.id}`;
    return undefined;
}

/** 段落清單裡第 index 段是這則的第幾張卡片（只數卡片，不數中間的文字段；生成中那份也這樣數） */
export function cardOrdinalOf(parts: ReadonlyArray<{ type: string }>, index: number): number {
    let n = 0;
    for (let i = 0; i < index && i < parts.length; i++) if (parts[i].type === 'html') n += 1;
    return n;
}

/** 這則的第幾張卡片（只數卡片，不數中間的文字段） */
export const cardStateKey = (prefix: string | undefined, cardIndex: number): string | undefined =>
    (prefix ? `${prefix}#${cardIndex}` : undefined);

// ─── 卡片裡那段腳本 ───

/** 嵌進 `<script>` 的 JSON：`</script>`、`<!--` 之類一律換成跳脫碼，摘要裡寫了什麼都關不掉這段腳本 */
export const scriptSafeJson = (value: unknown): string => JSON.stringify(value ?? null)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');

const CARD_STATE_SCRIPT_BODY = `
var D=document,W=window,entries={},startAt=Date.now(),gestureAt=0,timer=0;
var GESTURE_MS=${CARD_STATE_GESTURE_MS},SETTLE_MS=1200,MAX=${CARD_STATE_MAX_ENTRIES};
var ATTRS=${JSON.stringify(CARD_STATE_ATTRS)};
function load(st){entries={};var l=(st&&st.e)||[];for(var i=0;i<l.length&&i<MAX;i++){var e=l[i];if(e&&typeof e.p==='string'&&typeof e.t==='string')entries[e.p]=e;}}
function pathOf(el){var b=D.body;if(!b)return null;var parts=[];while(el&&el!==b){var p=el.parentElement;if(!p)return null;var i=0;for(var n=p.firstElementChild;n&&n!==el;n=n.nextElementSibling)i++;parts.unshift(i);el=p;}return el===b?parts.join('.'):null;}
function at(path){var el=D.body;if(!el)return null;if(path==='')return el;var parts=path.split('.');for(var i=0;i<parts.length;i++){el=el.children[+parts[i]];if(!el)return null;}return el;}
function sumOf(el){for(var n=el.firstElementChild;n;n=n.nextElementSibling){if(n.tagName==='SUMMARY')return (n.textContent||'').replace(/\\s+/g,' ').trim().slice(0,200);}return '';}
function nthSame(el,s){var all=D.body.getElementsByTagName('details'),k=0;for(var i=0;i<all.length;i++){if(all[i]===el)return k;if(sumOf(all[i])===s)k++;}return k;}
function bySummary(e){var all=D.body.getElementsByTagName('details'),k=0;for(var i=0;i<all.length;i++){if(sumOf(all[i])===e.s){if(k===(e.k||0))return all[i];k++;}}return null;}
function find(e){var el=at(e.p);var same=el&&el.tagName===e.t;if(same&&(e.t!=='DETAILS'||typeof e.s!=='string'||sumOf(el)===e.s))return el;if(e.t==='DETAILS'&&typeof e.s==='string'){var f=bySummary(e);if(f)return f;}return same?el:null;}
function apply(){try{for(var p in entries){var e=entries[p],el=find(e);if(!el)continue;
if(e.o===0||e.o===1){var want=e.o===1;if(el.open!==want)el.open=want;}
if(e.a){for(var k in e.a){var v=e.a[k];if(v===null){if(el.hasAttribute(k))el.removeAttribute(k);}else if(el.getAttribute(k)!==v)el.setAttribute(k,v);}}
if((e.c===0||e.c===1)&&('checked' in el)){var c=e.c===1;if(el.checked!==c)el.checked=c;}
if(typeof e.y==='number'&&el.scrollTop!==e.y)el.scrollTop=e.y;
if(typeof e.x==='number'&&el.scrollLeft!==e.x)el.scrollLeft=e.x;}}catch(err){}}
function count(){var n=0;for(var k in entries)n++;return n;}
function entryFor(el){var p=pathOf(el);if(p===null)return null;var e=entries[p];if(!e||e.t!==el.tagName){if(!e&&count()>=MAX)return null;e={p:p,t:el.tagName};if(el.tagName==='DETAILS'){e.s=sumOf(el);e.k=nthSame(el,e.s);}entries[p]=e;}return e;}
function send(){timer=0;var out=[];for(var p in entries)out.push(entries[p]);try{parent.postMessage({sorenDecorationState:{v:1,e:out}},'*');}catch(err){}}
function schedule(){if(!timer)timer=setTimeout(send,120);}
function flush(){if(timer){clearTimeout(timer);timer=0;}send();}
function userish(){return Date.now()-gestureAt<GESTURE_MS;}
function gesture(){gestureAt=Date.now();}
['pointerdown','mousedown','touchstart','touchmove','keydown','wheel','click'].forEach(function(t){D.addEventListener(t,gesture,true);});
load(S);apply();
try{new MutationObserver(function(list){if(!userish())return;var any=false;for(var i=0;i<list.length;i++){var m=list[i],el=m.target;if(!el||el.nodeType!==1||el===D.documentElement)continue;var e=entryFor(el);if(!e)continue;var name=m.attributeName;if(name==='open'&&el.tagName==='DETAILS'){e.o=el.open?1:0;}else{if(!e.a)e.a={};e.a[name]=el.getAttribute(name);}any=true;}if(any)flush();}).observe(D.body,{attributes:true,subtree:true,attributeFilter:ATTRS});}catch(err){}
D.addEventListener('change',function(ev){var el=ev.target;if(!el||el.tagName!=='INPUT')return;var type=(el.type||'').toLowerCase();if(type==='checkbox'){var e=entryFor(el);if(e){e.c=el.checked?1:0;flush();}}else if(type==='radio'){var group=el.name?D.getElementsByName(el.name):[el];for(var i=0;i<group.length;i++){var r=group[i];if(r.tagName==='INPUT'&&(r.type||'').toLowerCase()==='radio'){var re=entryFor(r);if(re)re.c=r.checked?1:0;}}flush();}},true);
D.addEventListener('scroll',function(ev){var el=ev.target;if(!el||el.nodeType!==1||el===D.documentElement||el===D.body)return;if(Date.now()-startAt<SETTLE_MS&&!userish())return;var e=entryFor(el);if(!e)return;e.y=Math.round(el.scrollTop);e.x=Math.round(el.scrollLeft);schedule();},true);
W.addEventListener('message',function(ev){if(ev.source!==parent)return;var d=ev.data&&ev.data.sorenDecorationApply;if(!d||!d.e)return;load(d);apply();});
D.addEventListener('DOMContentLoaded',apply);
W.addEventListener('load',function(){apply();setTimeout(apply,60);});
`;

/**
 * 卡片裡記「你點過的樣子」的那段腳本（放在 body 最後、量高度那段之前）：
 * 一上來照 state 擺好（DOMContentLoaded、load 再擺一次，卡片自己的腳本晚一步長出來的也擺得到），
 * 之後你動過的變化回報 `{ sorenDecorationState }`；外面送 `{ sorenDecorationApply }` 進來就換成那份再擺一次。
 * 點開、勾選當下就送（生成中這張隨時會被換掉，晚一點送可能就送不出去了），捲動才隔 120ms 併一次。
 */
export function cardStateScript(state: CardState | null | undefined): string {
    return `<script>(function(){try{var S=${scriptSafeJson(state && state.e?.length ? state : null)};${CARD_STATE_SCRIPT_BODY}}catch(err){}})();</script>`;
}
