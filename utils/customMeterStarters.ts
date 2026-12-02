/**
 * 心聲／好感度的預設模板（Liora 2026-12-02）：每個角色（新的、舊的）都直接放進四條心聲＋四條好感度，
 * 之後由用戶自己刪改。只放一次：放過就在角色卡記 `meterStartersVersion`，刪掉的不會再長回來；
 * 原本已有的條目不動，模板接在後面。
 *
 * 都是每 10 輪對話自動更新一次、帶進聊天（好感度只帶那句狀態、不帶數字）；好感度是單向 0～100。
 * 放的時機：開 App 載入角色時（OSContext 的搬遷）、之後新建或匯入的角色在 OSContext 的 effect 補上。
 */

import type { CharacterCustomMeter, CharacterProfile } from '../types';

/** 模板改版時加一；只會補「這一版新加的」不重放舊的（現在只有第 1 版） */
export const METER_STARTERS_VERSION = 1;

interface StarterDef {
    key: string;
    title: string;
    prompt: string;
    color: string;
}

const AUTO_UPDATE = { mode: 'turns' as const, interval: 10 };

export const STARTER_INNER_VOICES: StarterDef[] = [
    {
        key: 'core',
        title: '核心心聲',
        prompt: '真實的內心想法，200字內',
        color: '#f9b8cf',
    },
    {
        key: 'shadow',
        title: '陰暗面',
        prompt: '直白的深層想法，寫出角色最深層的慾望和潛意識，300字內',
        color: '#c7b5f0',
    },
    {
        key: 'unsent',
        title: '撤回的心聲',
        prompt: '在輸入框打好又默默刪掉的未發送草稿，200字內。直接寫那段草稿的原文（本來想傳給對方的話），不用解釋為什麼刪掉',
        color: '#a9d6f5',
    },
    {
        key: 'next',
        title: '待辦行動',
        prompt: '下一步打算做的事，不限制一定需要跟對方有關，200字內',
        color: '#b5e3c4',
    },
];

export const STARTER_AFFINITIES: StarterDef[] = [
    {
        key: 'affection',
        title: '好感度',
        prompt: '你對對方整體的喜歡程度。0＝沒感覺甚至討厭；30＝認識但不熟；50＝普通朋友的好感；70＝很有好感、常常想到對方；85 以上＝放在心上、很難割捨；100＝無可取代。照最近的互動上下調整，平常一次變動不超過 10，除非發生了重大的事（告白、吵架、被背叛、被救了一次）。',
        color: '#f7a8b8',
    },
    {
        key: 'possessive',
        title: '佔有慾',
        prompt: '你想把對方留在自己身邊、不想讓別人靠近對方的程度。0＝完全不在意對方跟誰來往；30＝偶爾會留意；50＝會介意，但說得出口、放得下；70＝明顯不想分享，對方提到別人會不舒服；85 以上＝很想獨佔，會想知道對方在哪、跟誰在一起；100＝強烈到想把對方藏起來。照人設的性格和最近的對話判斷：有刺激就往上，沒有相關的事就維持或慢慢回落。',
        color: '#d9a7e8',
    },
    {
        key: 'anxiety',
        title: '焦慮值',
        prompt: '你在這段關係裡的不安：怕被冷落、怕失去對方、怕自己不夠好、等不到回覆的心慌。0＝很安心；30＝偶爾閃過一點不安；50＝會反覆想對方是不是在乎自己；70＝明顯焦慮、會一直看訊息、忍不住想確認；85 以上＝坐立難安、什麼都做不下去；100＝快要崩潰。對方回得慢、態度冷淡、提到要離開或很久沒聯絡會往上；被安撫、被確認在乎、一起度過好的時光會往下。',
        color: '#f6c99a',
    },
    {
        key: 'jealousy',
        title: '醋意值',
        prompt: '你此刻吃醋的程度。0＝完全沒有；30＝心裡有點酸，但不會表現；50＝在意，語氣會不自覺變冷或變黏；70＝明顯吃醋，忍不住想問、想酸幾句；85 以上＝醋意滿到藏不住，會鬧脾氣或賭氣；100＝醋意爆發。對方提到別人（特別是曖昧對象、異性好友）、跟別人親近、為了別人冷落你會往上；被哄、被明確選擇、沒有相關的事就慢慢回落。',
        color: '#a7d8d2',
    },
];

const toEntry = (charId: string, kind: 'voice' | 'aff', d: StarterDef): CharacterCustomMeter => ({
    id: `cm_starter_${kind}_${d.key}_${charId}`,
    title: d.title,
    prompt: d.prompt,
    color: d.color,
    autoUpdate: { ...AUTO_UPDATE },
    shareWithChar: true,
});

/** 這個角色還沒放過預設模板 → 回要寫的欄位（接在原有的後面）；放過了回 null */
export const meterStarterPatch = (
    char: Pick<CharacterProfile, 'id' | 'innerVoices' | 'affinities' | 'meterStartersVersion'>,
): Pick<CharacterProfile, 'innerVoices' | 'affinities' | 'meterStartersVersion'> | null => {
    if ((char.meterStartersVersion || 0) >= METER_STARTERS_VERSION) return null;
    const voices = char.innerVoices || [];
    const affs = char.affinities || [];
    // 萬一同一張卡已經有同 id 的（例如從另一台裝置的備份還原又沒帶到版本號），不重複放
    const addVoices = STARTER_INNER_VOICES.map(d => toEntry(char.id, 'voice', d)).filter(e => !voices.some(v => v.id === e.id));
    const addAffs = STARTER_AFFINITIES.map(d => toEntry(char.id, 'aff', d)).filter(e => !affs.some(a => a.id === e.id));
    return {
        innerVoices: [...voices, ...addVoices],
        affinities: [...affs, ...addAffs],
        meterStartersVersion: METER_STARTERS_VERSION,
    };
};

/** 載入時用：放過就原物件，沒放過就回補好的那份 */
export const withMeterStarters = <T extends CharacterProfile>(char: T): T => {
    const patch = meterStarterPatch(char);
    return patch ? { ...char, ...patch } : char;
};
