/**
 * 生圖：調用 OpenAI 兼容的 /images/generations（純文字）或 /images/edits（帶參考圖）接口，
 * 產出一張圖的 data URL。用於「系統設置 → API 配置 → 生圖」的測試生圖，以及角色/用戶手動觸發的生圖。
 */
import { CharacterProfile, ImageApiPreset, ImageFeature, ImageGenApiConfig, ImageStylePreset } from '../types';
import { apiForStyle, applyStyleToPrompt, pickStyle, resolveImageStyle } from './imageStyle';
import { getRegisteredCharacter, getWorldStyleId } from './charNameRegistry';
import { safeResponseJson } from './safeApi';
import { dataUrlToBlob, getBlobForRef } from './blobRef';
import { generatedImageToDataUrl } from './imageCompress';
import { faceLockOf, faceLockReferencePrompt, inputFidelityFor, markInputFidelityUnsupported, type FaceLockLevel } from './faceLock';

export interface GeneratedImage {
  dataUrl: string;
  /** 這張真的是帶著參考圖（/images/edits）生成的 */
  referenceUsed?: boolean;
  /** 實際鎖上的參考圖張數（多張參考圖那條路才有；退到只送第一張就是 1） */
  referenceCount?: number;
  /** 帶了參考圖但 /images/edits 失敗、退回純文字時的原因（HTTP 狀態＋前 200 字） */
  referenceError?: string;
  /** 畫風偏好的那組 API 失敗、改用全域那組時：偏好那組的名字（調用方提示一聲） */
  apiFallbackFrom?: string;
  /** 這次套的畫風名字（沒套就沒有） */
  styleName?: string;
  /** 真的送出去的正文提示詞（套了畫風、補充提示詞之後；資料庫生圖「這次送出的提示詞」） */
  sentPrompt?: string;
  sentNegativePrompt?: string;
  /** 帶參考圖時用的鎖臉檔位、有沒有真的送出 input_fidelity（中轉收了但沒傳下去的看不出來） */
  faceLock?: FaceLockLevel;
  fidelitySent?: boolean;
}

export interface GenerateImageOptions {
  /** 這一次指定的畫風（臨時下拉）：不給就照 feature／char 解析（角色 > 世界 > 功能那格 > 全域）；'none'＝不套 */
  styleId?: string | null;
  /** 哪一處在生圖（各處畫風那張表）；那一處關了就直接丟錯 */
  feature?: ImageFeature;
  /** 畫的是哪個角色（看角色、世界的畫風；小號跟本人） */
  char?: Pick<CharacterProfile, 'groupId' | 'altOf' | 'imageGenCharConfig'> | null;
  /** 這一次指定的 API（臨時下拉）：蓋過畫風偏好的那組；失敗一樣退回全域那組 */
  apiId?: string;
  /** 這一次用改過、還沒存的畫風內容（資料庫生圖的參數分頁）；給了就不照 styleId 解析 */
  styleOverride?: ImageStylePreset | null;
  /** 這一次的尺寸、畫質（蓋過那組 API 的設定） */
  size?: string;
  quality?: string;
  /** 畫面裡有沒有人（決定加不加畫風的人像段）；不給就看提示詞 */
  hasPerson?: boolean;
  /** 這一次的鎖臉強度；不給就照 char 的設定（沒設＝平衡）。合照由調用方取最強的那個人 */
  faceLock?: FaceLockLevel;
  /**
   * 參考圖各是什麼的說明（參數是真的送出去的張數：多張不收、退成只送第一張時是 1）。
   * 給了就用它取代預設那句「照參考圖的臉」——參考圖不全是人臉時用（角色現拍照著資料庫的照片，utils/sendPhoto.ts）
   */
  referenceNote?: (count: number) => string;
}

/**
 * 這張圖跟參考圖的關係，記在訊息 metadata.imageGen 上（2026-10-06：用戶反映不鎖臉，
 * 以前退回純文字是靜默的，誰也看不出來）：
 * - locked：帶參考圖生成成功
 * - fallback：想帶，但參考圖接口失敗，退回純文字（error 是原因）
 * - skipped：開了參考圖，但這段描述被判成「非自拍」沒帶
 * - off：沒開參考圖或沒上傳
 */
export type ImageReferenceStatus = 'locked' | 'fallback' | 'skipped' | 'off';

export interface ImageGenRecord {
  reference: ImageReferenceStatus;
  error?: string;
  at: number;
  /** 照著資料庫裡幾張現成的照片畫（角色現拍 `|照著:編號`，utils/charPhotoPaint.ts）；那幾張真的送出去了才記 */
  photos?: number;
}

export function imageGenRecord(
  cfg: CharacterProfile['imageGenCharConfig'] | undefined,
  hadReference: boolean,
  result: Pick<GeneratedImage, 'referenceUsed' | 'referenceError'>,
  now: number = Date.now(),
): ImageGenRecord {
  if (hadReference) {
    return result.referenceUsed
      ? { reference: 'locked', at: now }
      : { reference: 'fallback', error: result.referenceError, at: now };
  }
  const configured = !!(cfg?.referenceEnabled && cfg.referenceImage);
  return { reference: configured ? 'skipped' : 'off', at: now };
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error || new Error('讀取圖片失敗'));
    reader.readAsDataURL(blob);
  });
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('圖片加載失敗'));
    img.src = src;
  });
}

/** 把角色專屬人物特徵提示詞拼進正文提示詞；沒配置則原樣返回。 */
export function buildCharacterImagePrompt(char: Pick<CharacterProfile, 'imageGenCharConfig'>, prompt: string): string {
  const characterPrompt = char.imageGenCharConfig?.characterPrompt?.trim();
  return characterPrompt ? `${prompt}\n人物特徵：${characterPrompt}` : prompt;
}

/**
 * 輕量啟發式：這段描述畫面裡有沒有角色本人。只服務於「非自拍照不使用參考圖」這個開關。
 * FaceCropModal 等場景生成的英文 imagePrompt（OOTD/Moments）不吃這個關鍵詞表，
 * 調用方應該改傳 forceSelfie，見 resolveCharacterReferenceImage。
 *
 * 2026-10-06 改：以前只要出現場景詞（咖啡、手機、花、天空、一起、合照……）就判成非自拍，
 * 「在咖啡廳拿著手機自拍」「我們的合照」這種畫面裡明明有人的也一起不帶參考圖，臉當然不像。
 * 現在先看有沒有「人在畫面裡」的詞，有就帶；沒有才看是不是純場景／物件。
 * 合照、一起也算人在畫面裡（角色本人就在照片裡）。
 */
const PERSON_IN_FRAME_KEYWORDS = [
  '自拍', '本人', '鏡頭', '鏡子', '對鏡', '鏡中', '臉', '五官', '表情', '笑', '眼神', '眨眼', '嘟嘴',
  '比耶', '比心', '穿', '換上', '造型', '髮', '妝', '半身', '全身', '上半身', '特寫', '大頭',
  '姿勢', '側臉', '回眸', '合照', '合影', '一起', '兩個人', '我們', '他拍', '抓拍', '偷拍',
  'selfie', 'portrait', 'face', 'smil', 'wearing', 'outfit',
];
const NON_SELFIE_KEYWORDS = [
  '風景', '夜景', '天空', '街景', '街道', '建築', '美食', '食物', '菜', '咖啡',
  '書桌', '窗外', '背影', '寵物', '貓', '狗', '手機', '電腦', '物件', '靜物', '花', '植物', '風光',
];
export function looksLikeSelfieDescription(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (PERSON_IN_FRAME_KEYWORDS.some(kw => lower.includes(kw))) return true;
  return !NON_SELFIE_KEYWORDS.some(kw => trimmed.includes(kw));
}

/**
 * 純邏輯：這次生成要不要帶參考圖（不碰網絡/Blob，方便單測）。
 * - 總開關沒開 / 沒上傳參考圖：不帶。
 * - 「非自拍照不使用參考圖」開著時，非自拍場景不帶；forceSelfie 短路這條判斷（OOTD/Moments
 *   這類"畫的就是角色本人"的場景，不需要也不該套中文關鍵詞表）。
 */
export function shouldUseCharacterReference(
  cfg: CharacterProfile['imageGenCharConfig'] | undefined,
  options: { description?: string; forceSelfie?: boolean; forceReference?: boolean } = {},
): boolean {
  if (!cfg?.referenceEnabled || !cfg.referenceImage) return false;
  if (options.forceReference) return true;
  const skipsNonSelfie = cfg.nonSelfieSkipsReference ?? true;
  if (!skipsNonSelfie) return true;
  if (options.forceSelfie || options.description === undefined) return true;
  return looksLikeSelfieDescription(options.description);
}

/** 送出去的參考圖邊長（cropReferenceImage 的 outputSize）。 */
export const REFERENCE_OUTPUT_SIZE = 640;
/** 臉部選區在原圖上小於這個邊長，放大到 640 就會糊。 */
export const REFERENCE_FACE_MIN_PX = 256;
/** 寬高比超過這個，居中方形裁切會切掉不少左右（或上下）內容。 */
export const REFERENCE_WIDE_RATIO = 1.4;

/**
 * 鎖臉彈窗的提示（純邏輯）：臉部選區在原圖上實際有幾像素、圖是不是太寬。
 * 典型踩雷是三視圖：橫長的圖先被居中裁成正方形，側面、背面視角被切掉；全身像的臉又很小，
 * 裁出來放大到 640 五官全糊。
 */
export function referenceCropHints(width: number, height: number, box: { size: number }): {
    facePx: number;
    faceTooSmall: boolean;
    tooWide: boolean;
} {
    const side = Math.min(width, height);
    const facePx = Math.round(Math.max(0, box.size) * side);
    return {
        facePx,
        faceTooSmall: side > 0 && facePx < REFERENCE_FACE_MIN_PX,
        tooWide: side > 0 && Math.max(width, height) / side > REFERENCE_WIDE_RATIO,
    };
}

/**
 * 按 FaceCropModal 選的臉部選區裁參考圖。選區座標是相對「參考圖先按 object-fit: cover
 * 裁成正方形」之後的比例（跟彈窗預覽的換算口徑一致），所以這裡先算出那個正方形裁切區，
 * 再在其中取 faceBox 那一塊——兩步都不做會跟用戶在彈窗裡拖框看到的位置對不上。
 * 沒傳 faceBox（用戶沒特意選過臉部）就只做居中方形裁切，原圖全貌送出去。
 */
export async function cropReferenceImage(
  sourceBlob: Blob,
  faceBox?: { x: number; y: number; size: number },
  outputSize = REFERENCE_OUTPUT_SIZE,
): Promise<Blob> {
  const dataUrl = await blobToDataUrl(sourceBlob);
  const img = await loadImageElement(dataUrl);
  const side = Math.min(img.width, img.height);
  const squareX = (img.width - side) / 2;
  const squareY = (img.height - side) / 2;
  const sx = faceBox ? squareX + faceBox.x * side : squareX;
  const sy = faceBox ? squareY + faceBox.y * side : squareY;
  const sSize = faceBox ? faceBox.size * side : side;

  const canvas = document.createElement('canvas');
  canvas.width = outputSize;
  canvas.height = outputSize;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas context error');
  ctx.drawImage(img, sx, sy, sSize, sSize, 0, 0, outputSize, outputSize);

  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('參考圖裁剪失敗')), 'image/png');
  });
}

/**
 * 整張照片當參考圖（角色現拍照著資料庫裡的照片，utils/charPhotoPaint.ts）：不裁、邊長超過 maxSide
 * 才等比縮小。縮不了（讀不出來、沒有 canvas）就原樣送，交給生圖那頭。
 */
export async function fitReferenceImage(sourceBlob: Blob, maxSide = 1024): Promise<Blob> {
  try {
    const img = await loadImageElement(await blobToDataUrl(sourceBlob));
    const longSide = Math.max(img.width, img.height);
    if (!longSide || longSide <= maxSide) return sourceBlob;
    const scale = maxSide / longSide;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return sourceBlob;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>(resolve => {
      canvas.toBlob(blob => resolve(blob || sourceBlob), 'image/jpeg', 0.92);
    });
  } catch {
    return sourceBlob;
  }
}

/**
 * 生成前解析出這次要不要帶參考圖、帶哪一份（已按臉部選區裁好）。
 * - options.description：AI 自主發圖那種自由文本場景描述（角色自己寫的"我要發張xx照片"），
 *   拿去跑 looksLikeSelfieDescription 關鍵詞判斷。
 * - options.forceSelfie：調用方已經確定這次畫的就是角色本人（OOTD 穿搭、Moments 動態配圖），
 *   跳過關鍵詞判斷直接當自拍處理。
 * 解析失敗（參考圖 blob 丟失、裁剪出錯等）靜默返回 null，退化成純文字生成，不阻斷生圖流程。
 */
export async function resolveCharacterReferenceImage(
  char: Pick<CharacterProfile, 'imageGenCharConfig'>,
  options: { description?: string; forceSelfie?: boolean; forceReference?: boolean } = {},
): Promise<Blob | null> {
  const cfg = char.imageGenCharConfig;
  if (!shouldUseCharacterReference(cfg, options)) return null;
  try {
    const sourceBlob = await getBlobForRef(cfg!.referenceImage!);
    if (!sourceBlob) return null;
    return await cropReferenceImage(sourceBlob, cfg!.referenceFaceBox);
  } catch (e) {
    console.warn('[ImageGeneration] 參考圖解析失敗，退化成純文字生成:', e);
    return null;
  }
}

async function parseImageResponse(response: Response): Promise<GeneratedImage> {
  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`HTTP ${response.status}${text ? `：${text.slice(0, 200)}` : ''}`);
  }

  const data = await safeResponseJson(response);
  const item = data?.data?.[0];
  if (!item) throw new Error('響應裡沒有圖片數據');

  // 生成的圖拿到就壓成高畫質 JPEG（有透明的不動），存進去的就是小的那份；壓不了照舊用原圖
  if (item.b64_json) {
    const raw = `data:image/png;base64,${item.b64_json}`;
    try {
      return { dataUrl: await generatedImageToDataUrl(dataUrlToBlob(raw)) };
    } catch (e) {
      console.warn('[ImageGeneration] 壓縮生成的圖失敗，照舊用原圖:', e);
      return { dataUrl: raw };
    }
  }
  if (item.url) {
    const imgResponse = await fetch(item.url);
    if (!imgResponse.ok) throw new Error(`圖片地址請求失敗：HTTP ${imgResponse.status}`);
    return { dataUrl: await generatedImageToDataUrl(await imgResponse.blob()) };
  }
  throw new Error('響應格式不支持（既沒有 b64_json 也沒有 url）');
}

/**
 * 調用生圖 API。config 需要 baseUrl / apiKey / model 都已經填好——
 * 調用方（設置面板 / 生成入口）負責校驗必填項和拼補充提示詞。
 *
 * referenceImageBlob 傳了的話走 /images/edits（圖生圖，OpenAI 兼容協議的"編輯"端點，
 * 不是所有生圖引擎都支持）；那條路失敗（引擎不支持 / 網絡錯誤都算）會自動退回純文字的
 * /images/generations 重試一次，不讓「引擎不支持參考圖」變成整次生成直接失敗。
 */
export async function generateImage(
  config: ImageGenApiConfig,
  prompt: string,
  /** 一張，或多張（見面「拍下這一刻」同時鎖兩個人：第一張是角色、第二張是用戶） */
  referenceImageBlob?: Blob | Blob[],
  options?: GenerateImageOptions,
): Promise<GeneratedImage> {
  // 畫風庫（plans/image-style-presets.md）：套哪一套、打哪組 API；偏好那組失敗就退回全域那組重試一次
  const resolved = resolveImageStyle(config, {
    feature: options?.feature,
    char: options?.char,
    owner: options?.char?.altOf ? getRegisteredCharacter<CharacterProfile>(options.char.altOf) : undefined,
    override: options?.styleId,
    worldStyleOf: getWorldStyleId,
  });
  if (resolved.off) throw new Error('這裡的生圖在「設置 → API 配置 → 生圖 → 各處畫風」關掉了');
  const style = options?.styleOverride !== undefined ? (options.styleOverride || undefined) : pickStyle(config, resolved.styleId);
  const picked = apiForStyle(config, style);
  const global = picked.global;
  const forced = options?.apiId ? config.apiPresets?.find(a => a.id === options.apiId) : undefined;
  const preferred = forced ? (forced.id !== global?.id ? forced : undefined) : picked.preferred;
  const hasPerson = options?.hasPerson ?? looksLikeSelfieDescription(prompt);
  const faceLock = options?.faceLock ?? faceLockOf(options?.char?.imageGenCharConfig);
  const run = async (apiBase: ImageApiTarget) => {
    const api = { ...apiBase, ...(options?.size ? { size: options.size } : {}), ...(options?.quality ? { quality: options.quality } : {}) };
    const styled = applyStyleToPrompt(prompt, style, { hasPerson, negativeAsField: !!api.negativePromptField });
    // 還沒搬進畫風庫的舊設定：照舊拼補充提示詞
    const legacy = config.extraPrompt?.trim();
    const sent = legacy ? `${styled.prompt}\n${legacy}` : styled.prompt;
    const r = await generateImageWith(api, sent, referenceImageBlob, styled.negativePrompt, faceLock, options?.referenceNote);
    return { ...r, sentPrompt: sent, ...(styled.negativePrompt ? { sentNegativePrompt: styled.negativePrompt } : {}) };
  };
  const withStyle = (r: GeneratedImage): GeneratedImage => (style ? { ...r, styleName: style.name } : r);
  const fallbackApi = global || config;
  if (preferred) {
    try {
      return withStyle(await run(preferred));
    } catch (e) {
      console.warn(`[ImageGeneration] 畫風偏好的「${preferred.name}」失敗，改用全域那組:`, e);
      return { ...withStyle(await run(fallbackApi)), apiFallbackFrom: preferred.name };
    }
  }
  return withStyle(await run(fallbackApi));
}

type ImageApiTarget = Pick<ImageGenApiConfig, 'baseUrl' | 'apiKey' | 'model' | 'size' | 'quality'> & Pick<Partial<ImageApiPreset>, 'negativePromptField' | 'inputFidelity'>;

async function generateImageWith(
  config: ImageApiTarget,
  fullPrompt: string,
  referenceImageBlob: Blob | Blob[] | undefined,
  negativePrompt: string | undefined,
  faceLock: FaceLockLevel = 'balanced',
  referenceNote?: (count: number) => string,
): Promise<GeneratedImage> {
  const baseUrl = (config.baseUrl || '').replace(/\/+$/, '');
  if (!baseUrl || !config.model) throw new Error('生圖 API 未配置完整（URL / Model 缺失）');

  const generateTextOnly = async (): Promise<GeneratedImage> => {
    const body: Record<string, any> = { model: config.model, prompt: fullPrompt, n: 1 };
    if (negativePrompt) body.negative_prompt = negativePrompt;
    if (config.size) body.size = config.size;
    if (config.quality) body.quality = config.quality;
    const response = await fetch(`${baseUrl}/images/generations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${config.apiKey || 'sk-none'}` },
      body: JSON.stringify(body),
    });
    return parseImageResponse(response);
  };

  const references = (Array.isArray(referenceImageBlob) ? referenceImageBlob : [referenceImageBlob]).filter((blob): blob is Blob => !!blob);
  if (!references.length) return generateTextOnly();

  // 光傳參考圖很多生圖引擎只當成弱風格參考，臉型/五官比例照樣會飄；顯式用文字提要求
  // 「照著參考圖的臉」，實測能明顯收緊一致性。只加在帶參考圖這條路，不影響純文字生成。
  // 寫多死照鎖臉強度（utils/faceLock.ts）：平衡只對長相、畫法照畫風；還原才要求高度一致（畫風容易被帶走）。
  const noteFor = (count: number) => (referenceNote ? referenceNote(count) : faceLockReferencePrompt(faceLock, count));
  const referencePrompt = `${fullPrompt}\n\n${noteFor(1)}`;
  const fidelity = inputFidelityFor(faceLock, config);

  const model = config.model;
  const postEditsOnce = async (blobs: Blob[], prompt: string, withFidelity: boolean): Promise<GeneratedImage> => {
    const form = new FormData();
    form.append('model', model);
    form.append('prompt', prompt);
    form.append('n', '1');
    if (negativePrompt) form.append('negative_prompt', negativePrompt);
    if (config.size) form.append('size', config.size);
    if (withFidelity && fidelity) form.append('input_fidelity', fidelity);
    // 多張照 OpenAI 的寫法用 image[]；只有一張時保持原本的 image（老的中轉站只認這個）
    if (blobs.length === 1) form.append('image', blobs[0], 'reference.png');
    else blobs.forEach((blob, i) => form.append('image[]', blob, `reference-${i + 1}.png`));
    const response = await fetch(`${baseUrl}/images/edits`, {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${config.apiKey || 'sk-none'}` },
      body: form,
    });
    return { ...(await parseImageResponse(response)), referenceUsed: true, referenceCount: blobs.length, faceLock, fidelitySent: withFidelity && !!fidelity };
  };
  // 送了 input_fidelity 報錯：拿掉再送一次；這樣成功就記成這組不收，之後不再白打一次
  const postEdits = async (blobs: Blob[], prompt: string): Promise<GeneratedImage> => {
    if (!fidelity) return postEditsOnce(blobs, prompt, false);
    try {
      return await postEditsOnce(blobs, prompt, true);
    } catch (e) {
      // 只有「請求被拒」（400、422 這類）才可能是參數不認；網路、額度、權限的錯照原樣往下退
      const status = Number(/^HTTP (\d{3})/.exec(e instanceof Error ? e.message : '')?.[1]);
      if (!(status >= 400 && status < 500) || [401, 403, 408, 429].includes(status)) throw e;
      console.warn('[ImageGeneration] 帶 input_fidelity 失敗，拿掉再送一次:', e);
      const r = await postEditsOnce(blobs, prompt, false);
      markInputFidelityUnsupported(baseUrl, model);
      return r;
    }
  };

  // 多張：先一起送；這家不收多張（欄位名不認、模型不支援都算）就退成只送第一張，再不行才純文字
  let multiError: string | undefined;
  if (references.length > 1) {
    const multiPrompt = `${fullPrompt}\n\n${noteFor(references.length)}`;
    try {
      return await postEdits(references, multiPrompt);
    } catch (e) {
      multiError = (e instanceof Error ? e.message : String(e)).slice(0, 200);
      console.warn('[ImageGeneration] 多張參考圖的 /images/edits 失敗，改成只送第一張:', e);
    }
  }

  try {
    const single = await postEdits([references[0]], referencePrompt);
    return multiError ? { ...single, referenceError: `多張參考圖不支援，只鎖了第一張（${multiError}）` } : single;
  } catch (e) {
    // 退回純文字照樣出圖，但原因要留下來：以前這裡是靜默的，用戶只看到「臉不像」
    const referenceError = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    console.warn('[ImageGeneration] 帶參考圖的 /images/edits 失敗，退回純文字生成:', e);
    return { ...(await generateTextOnly()), referenceUsed: false, referenceError };
  }
}

/** 圖片預覽底下那行：這張有沒有鎖臉、為什麼沒有。舊訊息沒有記錄就是空字串。 */
export function describeImageGenRecord(record: Partial<ImageGenRecord> | undefined): string {
  const photos = record?.photos ? `照著資料庫的 ${record.photos} 張照片畫。` : '';
  switch (record?.reference) {
    case 'locked': return `${photos}🔒 這張有帶參考圖鎖臉`;
    case 'fallback': return `⚠️ 這張沒鎖臉：參考圖接口失敗，退回純文字生成${record.error ? `（${record.error.slice(0, 120)}）` : ''}`;
    case 'skipped': return photos
      ? `${photos}角色被判斷成不在畫面裡，沒帶臉的參考圖。要鎖臉可以按 ✎ 勾「這次一定帶參考圖」`
      : '這張被判斷成非自拍，沒帶參考圖。要鎖臉可以按 ✎ 勾「這次一定帶參考圖」';
    case 'off': return `${photos}這個角色沒開參考圖，只照文字生成`;
    default: return photos;
  }
}
