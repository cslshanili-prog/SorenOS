import React, { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { DB_LOST_EVENT, isDbLost } from '../../utils/dbLost';
import { appendSystemLog, emitSystemLog, loadSystemLogs, saveSystemLogs } from '../../utils/systemLogStore';

/** 上次在這裡按重新載入是什麼時候：剛載入過又斷線，就改請用戶把 App 整個關掉 */
const RELOADED_AT_KEY = 'soren_db_lost_reload_at';
const AGAIN_MS = 2 * 60_000;
/** 這麼久以前打的就不列出來了，多半早就存好 */
const TYPED_KEEP_MS = 10 * 60_000;

const reloadedJustNow = (): boolean => {
    try { return Date.now() - (Number(sessionStorage.getItem(RELOADED_AT_KEY)) || 0) < AGAIN_MS; } catch { return false; }
};
const reload = () => {
    try { sessionStorage.setItem(RELOADED_AT_KEY, String(Date.now())); } catch { /* 記不住就照第一次的說法 */ }
    window.location.reload();
};

/** 留一筆錯誤記錄，之後有人回報「存不住」才查得到是不是這個原因 */
const writeLog = () => {
    const log = {
        type: 'system' as const,
        source: '資料庫',
        message: '手機關掉了存資料的程序，重新載入前存不了東西',
        detail: `App 開了 ${Math.round(performance.now() / 60_000)} 分鐘；發現時畫面在${document.visibilityState === 'visible' ? '前台' : '背景'}`,
    };
    emitSystemLog({ ...log, quiet: true });
    // OSContext 要等畫面更新才存檔，這時候等不到（見下面），自己先存一份
    saveSystemLogs(appendSystemLog(loadSystemLogs(), { ...log, id: `log-${Date.now()}-db`, timestamp: Date.now(), read: true }));
};

/**
 * 資料庫斷線的提醒（原因見 utils/dbLost.ts）。不自動重新載入：你可能正在打一大段還沒存的字，先讓你能複製走。
 * 掛在 OSProvider 外面：開機時就斷線的話，裡面會一直停在載入中。
 *
 * 一定要 flushSync：React 平常靠 MessageChannel 排下一次更新，那個通道也歸同一個程序管，它被關掉之後通道就不通了，
 * 一般的 setState 畫面不會動（2027-01-02 實測），只有點按鈕這種當場更新的還會動。
 */
const DbLostNotice: React.FC = () => {
    const [lost, setLost] = useState(isDbLost);
    const [typed, setTyped] = useState('');
    const [copied, setCopied] = useState(false);
    const [folded, setFolded] = useState(false);
    const [again] = useState(reloadedJustNow);

    useEffect(() => {
        // 最後在大輸入框打的字，只留在記憶體：剛送出就斷線的那句，輸入框已經清空、也沒存到，要能在這裡複製回去
        let last = { text: '', at: 0 };
        const onInput = (e: Event) => {
            if (e.target instanceof HTMLTextAreaElement) last = { text: e.target.value.trim(), at: Date.now() };
        };
        const show = () => {
            flushSync(() => { setLost(true); setTyped(Date.now() - last.at < TYPED_KEEP_MS ? last.text : ''); });
            writeLog();
        };
        document.addEventListener('input', onInput, true);
        window.addEventListener(DB_LOST_EVENT, show);
        return () => {
            document.removeEventListener('input', onInput, true);
            window.removeEventListener(DB_LOST_EVENT, show);
        };
    }, []);

    const copyTyped = () => {
        navigator.clipboard?.writeText(typed).then(() => flushSync(() => setCopied(true)), () => { /* 不給複製就長按那段字 */ });
    };

    if (!lost) return null;

    if (folded) {
        return (
            <button
                type="button"
                onClick={reload}
                className="fixed left-1/2 -translate-x-1/2 z-[2147483000] px-4 py-2 rounded-full bg-red-600 text-white text-xs font-bold shadow-lg whitespace-nowrap active:scale-95 transition-transform"
                style={{ top: 'calc(var(--safe-top, 0px) + 8px)' }}
            >
                現在存不了東西，點這裡重新載入
            </button>
        );
    }

    return (
        <div role="alertdialog" aria-label="資料庫斷線了" className="fixed inset-0 z-[2147483000] flex flex-col items-center justify-center bg-slate-900/95 text-white p-6 text-center space-y-4">
            <h2 className="text-lg font-bold">資料庫斷線了</h2>
            <p className="text-sm text-slate-300 max-w-xs leading-relaxed">
                {again
                    ? '剛重新載入過，又斷線了。請把 App 從後台滑掉，再打開一次。'
                    : '手機把 App 存資料的部分關掉了，多半是記憶體不夠。重新載入就會恢復。'}
            </p>
            <p className="text-sm text-slate-300 max-w-xs leading-relaxed">
                以前的聊天和設定都還在。剛剛最後做的那幾步可能沒存到，回來後看一下，沒有的話再做一次。
            </p>
            {typed && (
                <div className="w-full max-w-xs text-left rounded-2xl bg-white/10 p-3">
                    <div className="flex items-center justify-between pb-1">
                        <span className="text-xs text-slate-300">你最後打的字</span>
                        <button type="button" onClick={copyTyped} className="px-3 py-1.5 -my-1 text-xs font-bold active:scale-95 transition-transform">{copied ? '已複製' : '複製'}</button>
                    </div>
                    <p className="text-sm leading-relaxed whitespace-pre-wrap break-words select-text max-h-40 overflow-y-auto">{typed}</p>
                </div>
            )}
            <div className="flex flex-col gap-3 w-full max-w-xs pt-2">
                <button type="button" onClick={reload} className="w-full px-6 py-3 bg-red-600 rounded-full font-bold text-sm shadow-lg active:scale-95 transition-transform">
                    重新載入
                </button>
                <button type="button" onClick={() => setFolded(true)} className="w-full px-4 py-3 bg-slate-700 rounded-full text-xs font-bold active:scale-95 transition-transform">
                    等一下，我還有別的字要複製
                </button>
            </div>
        </div>
    );
};

export default DbLostNotice;
