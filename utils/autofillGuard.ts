/**
 * 擋掉瀏覽器的自動填寫（2026-12-10 用戶回報：iPhone 上點見面的輸入框、預設的編輯框，鍵盤上方都跳「自動填寫聯絡人」，
 * 還會建議手機號碼）。App 裡的輸入框都是寫對話、寫提示詞，沒有一個是表單，所以沒寫 autocomplete 的文字框一律標成 off。
 *
 * - 只動 textarea 和文字類的 input（沒寫 type、text、search），密碼、數字、檔案這些不碰
 * - 已經自己寫了 autocomplete 的照它的
 * - 一開始掃一次，之後新加進畫面的（React 隨時在掛元件）用 MutationObserver 補
 */

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search']);

export const shouldGuardAutofill = (el: Element): el is HTMLInputElement | HTMLTextAreaElement => {
    if (el.hasAttribute('autocomplete')) return false;
    if (el.tagName === 'TEXTAREA') return true;
    if (el.tagName !== 'INPUT') return false;
    return TEXT_INPUT_TYPES.has((el.getAttribute('type') || '').toLowerCase());
};

const guard = (root: ParentNode | Element) => {
    if (root instanceof Element && shouldGuardAutofill(root)) root.setAttribute('autocomplete', 'off');
    root.querySelectorAll?.('textarea, input').forEach(el => { if (shouldGuardAutofill(el)) el.setAttribute('autocomplete', 'off'); });
};

export function installAutofillGuard(doc: Document = document): () => void {
    if (!doc?.body) return () => {};
    guard(doc.body);
    const observer = new MutationObserver(records => {
        for (const record of records) {
            if (record.type === 'attributes') { if (record.target instanceof Element) guard(record.target); continue; }
            record.addedNodes.forEach(node => { if (node instanceof Element) guard(node); });
        }
    });
    // type 改成文字類（或有人把 autocomplete 拿掉）時也補上
    observer.observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['type', 'autocomplete'] });
    return () => observer.disconnect();
}
