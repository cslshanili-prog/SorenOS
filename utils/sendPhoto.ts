/**
 * 角色發照片（2026-12-31，網友回報：資料庫上線後角色很少現拍，答應「裱框掛上牆拍給你看」
 * 卻只從資料庫挑原本那張合照傳過來）。純邏輯：標籤解析、教角色的那幾句、生圖提示詞與參考圖說明。
 *
 * 兩種發法：
 * - `[[ACTION:SEND_PHOTO|畫面描述]]`：現拍，照描述現場生成一張。後面可以接選項：
 *   - `|照著:編號`（最多 SEND_PHOTO_MAX_REFS 張，逗號隔開）：照著「你手邊的照片」裡那幾張畫，
 *     那張照片當參考圖一起送去生圖——牆上框裡的就是你們真的那張合照（utils/libraryPrompt.ts 的編號）
 *   - `|有你`：畫面裡有你，你的長相照這條線那張身份卡的參考圖與特徵畫
 * - `[[ACTION:SEND_SAVED_PHOTO|編號]]`：傳資料庫裡現成的那張（utils/libraryPrompt.ts）
 *
 * 執行在 utils/chatParser.ts 的 settleSendPhotoCommands，生成在 utils/charPhotoPaint.ts。
 */
import type { ImageGenApiConfig } from '../types';
import { isImageFeatureOff } from './imageStyle';

/** 一張照片最多照著幾張現成的照片畫 */
export const SEND_PHOTO_MAX_REFS = 2;

/** 標籤（半形全形冒號、豎線都認）；捕獲組是豎線後面整段 */
export const SEND_PHOTO_RE = /\[\[\s*ACTION\s*[:：]\s*SEND_PHOTO\s*[|｜]\s*([^\n]*?)\s*\]\]/g;

/** 現拍這張的參考：照著資料庫哪幾張、畫面裡有沒有你。存在佔位卡與成圖的 metadata.photoRefs，重試、重新生成照同一份 */
export interface PhotoRefs {
    /** 資料庫照片 id（解析時就從編號換成 id，之後清單變了也找得到） */
    libraryImageIds?: string[];
    /** 畫面裡有你 */
    withUser?: boolean;
}

export interface SendPhotoCommand {
    /** 標籤原文 */
    raw: string;
    description: string;
    /** 寫的編號（整理過：去 #、小寫），還沒換成 id */
    refCodes: string[];
    withUser: boolean;
}

const REF_OPTION_RE = /^(?:照著|照着|照|參考|参考|參照|参照|ref|reference)\s*[:：]\s*(.+)$/i;
const WITH_USER_RE = /^(?:有你|有妳|有您|和你|跟你|with\s*you|with\s*user)$/i;
const CODE_RE = /^[0-9a-z]{3,6}$/;

export const normalizePhotoCode = (code: string): string => code.trim().replace(/^[#＃]/, '').toLowerCase();

/** 豎線後面那段：第一段是畫面描述，後面是選項；認不出來的段落接回描述（別把角色寫的字丟掉） */
export const parseSendPhotoBody = (body: string): Omit<SendPhotoCommand, 'raw'> => {
    const parts = body.split(/[|｜]/).map(part => part.trim());
    const descParts: string[] = [];
    const refCodes: string[] = [];
    let withUser = false;
    parts.forEach((part, index) => {
        if (!part) return;
        if (index > 0 && WITH_USER_RE.test(part)) { withUser = true; return; }
        const ref = index > 0 ? REF_OPTION_RE.exec(part) : null;
        if (ref) {
            for (const piece of ref[1].split(/[\s,，、;；]+/)) {
                const code = normalizePhotoCode(piece);
                if (CODE_RE.test(code) && !refCodes.includes(code)) refCodes.push(code);
            }
            return;
        }
        descParts.push(part);
    });
    return { description: descParts.join('，'), refCodes: refCodes.slice(0, SEND_PHOTO_MAX_REFS), withUser };
};

/** 找出所有現拍標籤並從正文剝掉 */
export const extractSendPhotoCommands = (content: string): { commands: SendPhotoCommand[]; content: string } => {
    const commands: SendPhotoCommand[] = [];
    let cleaned = content;
    for (const m of content.matchAll(SEND_PHOTO_RE)) {
        commands.push({ raw: m[0], ...parseSendPhotoBody(m[1] || '') });
        cleaned = cleaned.replace(m[0], '').trim();
    }
    return { commands, content: commands.length ? cleaned : content };
};

/** 角色能不能現拍：生圖開著、角色自主發圖開著、API 配好、聊天照片那一處沒關 */
export const charPhotoSendOn = (cfg: ImageGenApiConfig | undefined): cfg is ImageGenApiConfig =>
    !!(cfg?.charImageGenEnabled && cfg?.charImageSendEnabled && cfg?.baseUrl && cfg?.model) && !isImageFeatureOff(cfg, 'chatPhoto');

/** 讀 metadata.photoRefs（壞掉的當沒有） */
export const photoRefsOf = (meta: unknown): PhotoRefs | undefined => {
    const raw = meta && typeof meta === 'object' ? (meta as { photoRefs?: unknown }).photoRefs : undefined;
    if (!raw || typeof raw !== 'object') return undefined;
    const r = raw as PhotoRefs;
    const ids = Array.isArray(r.libraryImageIds) ? r.libraryImageIds.filter((id): id is string => typeof id === 'string' && !!id).slice(0, SEND_PHOTO_MAX_REFS) : [];
    const refs: PhotoRefs = { ...(ids.length ? { libraryImageIds: ids } : {}), ...(r.withUser === true ? { withUser: true } : {}) };
    return refs.libraryImageIds || refs.withUser ? refs : undefined;
};

// ── 教角色的那幾句 ────────────────────────────────────────────────

/**
 * 「可用動作」裡的發照片。library：這條路也帶「你手邊的照片」（教現拍還是傳現成的怎麼選）
 */
export const sendPhotoActionLine = (userName: string, opts: { library: boolean }): string => {
    const u = userName || '對方';
    const lines = [
        `   - **發照片**: 想拍一張照片／自拍給${u}看，單獨起一行輸出 \`[[ACTION:SEND_PHOTO|畫面描述]]\`，系統會照描述現場生成一張發出去。畫面描述用簡短的關鍵詞寫清楚要生成什麼（場景、你在做什麼、表情、構圖），描述本身不會給對方看。畫面裡有${u}（例如你們的合照、你偷拍到的 ta）就在最後加 \`|有你\`，ta 會照 ta 自己的長相畫。`,
    ];
    if (opts.library) {
        lines.push(`     - **現拍還是傳現成的**：此刻的畫面、新的狀態一律現拍——現在在哪、在做什麼、穿了什麼、剛做好的菜、把東西裱好掛上牆、把照片印出來貼在冰箱上；就算畫面裡要出現一張以前的照片，也是現拍一張新的。只有想讓 ta 看「那張照片本身」（翻出以前拍的、ta 說想要那張）才傳手機裡現成的那張（有的話列在「你手邊的照片」）。`);
    }
    lines.push(`     - 說了「拍給你看」「等下傳你」，就在同一則裡真的拍；沒打算拍就別這麼說。視場景自然地用，別一句話一張圖地刷屏。`);
    return lines.join('\n');
};

/** 「你手邊的照片」那段的說明（能現拍時多教 |照著:編號） */
export const libraryPhotoGuide = (userName: string, canShoot: boolean): string => {
    const u = userName || '對方';
    if (!canShoot) {
        return `（這些是你手機裡現有的照片，你知道每張拍的是什麼。想給${u}看哪張，就單獨起一行輸出 \`[[ACTION:SEND_SAVED_PHOTO|編號]]\`，那張照片會原樣傳過去，不用再描述畫面。聊到相關的事再自然地用，剛傳過的別重複傳。）`;
    }
    return `（這些是你手機裡現有的照片，你知道每張拍的是什麼。想讓${u}看哪張現成的，就單獨起一行輸出 \`[[ACTION:SEND_SAVED_PHOTO|編號]]\`，那張會原樣傳過去。要拍一張新的、畫面裡會出現清單上的某張（例如把那張合照裱框掛上牆後拍給 ta 看、印出來貼在哪裡），用發照片並在最後加 \`|照著:編號\`（最多 ${SEND_PHOTO_MAX_REFS} 張，逗號隔開），例如 \`[[ACTION:SEND_PHOTO|客廳牆上掛著裱好框的合照，午後陽光|照著:編號]]\`，生成時會照著那張畫，框裡的就是它；回到同一個地方、同一樣東西也可以照著拍。聊到相關的事再自然地用，剛傳過的別重複傳。）`;
};

// ── 生圖提示詞與參考圖說明 ────────────────────────────────────────

const genderWord = (gender?: string) => (gender === '男' ? '男性' : gender === '女' ? '女性' : '');

/**
 * 有照著或有你的時候的生圖提示詞（都沒有時照舊用 buildCharacterImagePrompt，一字不差）。
 * 角色寫的描述是第一人稱，「我」「你」對生圖模型沒意義，寫清楚是誰
 */
export const buildSendPhotoPrompt = (input: {
    description: string;
    charName: string;
    charAppearance?: string;
    user?: { name: string; appearance?: string; gender?: string };
    /** 照著的照片（資料庫的描述，沒有就空字串），照參考圖的順序 */
    photos: string[];
}): string => {
    const lines = [input.description.trim()];
    if (input.user) lines.push(`（描述裡的「我」是${input.charName}，「你」是${input.user.name}。畫面裡出現誰照描述，描述沒提到的人別畫進來。）`);
    const charLook = input.charAppearance?.trim();
    if (charLook) lines.push(input.user ? `${input.charName}的特徵：${charLook}` : `人物特徵：${charLook}`);
    if (input.user) {
        const look = [genderWord(input.user.gender), input.user.appearance?.trim()].filter(Boolean).join('；');
        if (look) lines.push(`${input.user.name}的特徵：${look}`);
    }
    const photos = input.photos.map(d => d.trim());
    if (photos.length === 1) {
        lines.push(`畫面裡要出現的那張照片照參考圖畫${photos[0] ? `（拍的是：${photos[0]}）` : ''}，內容別換成另一張。`);
    } else if (photos.length > 1) {
        const which = photos.map((d, i) => (d ? `第 ${i + 1} 張拍的是：${d}` : '')).filter(Boolean).join('；');
        lines.push(`畫面裡要出現的照片照參考圖畫${which ? `（${which}）` : ''}，內容別換成另一張。`);
    }
    return lines.join('\n');
};

export type PhotoRefRole = { kind: 'photo' } | { kind: 'face'; who: string };

/**
 * 參考圖說明（交給 generateImage 的 referenceNote）：count 是真的送出去的張數（多張不收時只送第一張），
 * 只講送出去的那幾張。照片排在前面、臉在後面
 */
export const photoReferenceNote = (roles: PhotoRefRole[], level: 'balanced' | 'exact') => (count: number): string => {
    const used = roles.slice(0, Math.max(0, count));
    if (!used.length) return '';
    const lines = used.map((role, i) => (role.kind === 'photo'
        ? `第 ${i + 1} 張是一張現成的照片：提示詞說畫面裡要出現它（裱在框裡、掛在牆上、印出來、放在桌上或手機螢幕上……）就照它的內容畫，裡面的人、構圖、顏色都照它，不要換成另一張；說的是同一個地方或同一樣東西，就照它的樣子畫。`
        : `第 ${i + 1} 張是${role.who}的長相：畫面裡有${role.who}時，臉型、五官比例、髮型髮色要認得出是這張裡的人。`));
    const hasFace = used.some(role => role.kind === 'face');
    const faceRule = !hasFace ? ''
        : level === 'exact'
            ? '長相要跟自己那張參考圖高度一致，不要更改容貌特徵；不同人的長相不要互換。'
            : '長相那幾張只用來對長相：畫法、質感、膚質、光線、色調照提示詞寫的風格，不要照抄參考圖的畫風或照片質感；不同人的長相不要互換。';
    return ['[參考圖約束] 所附參考圖依序是：', ...lines, faceRule, '場景、姿勢、服裝、表情照提示詞。'].filter(Boolean).join('\n');
};
