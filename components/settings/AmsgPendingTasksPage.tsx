/**
 * 系統設置 → 主動消息 2.0 →「現在排著的任務」（2026-11-29）：全螢幕，把每個角色、每條線排著的
 * 主動消息列在一起（誰排的、什麼時候、一次還是重複、要說什麼），可以直接取消。
 * 雲端一直在同步（切出 App 也會傳一次）就是因為這裡有東西；清空了，同步就停了。
 * 純邏輯在 utils/amsgPendingOverview.ts；取消跟聊天裡的面板同一套：遠端取消 → 寫取消回執 → 從那條線的清單拿掉。
 */
import React, { useMemo, useState } from 'react';
import { CaretLeft } from '@phosphor-icons/react';
import type { ActiveMsg2TaskRecord, CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import ConfirmDialog from '../os/ConfirmDialog';
import { ActiveMsgClient } from '../../utils/activeMsgClient';
import { ActiveMsgStore } from '../../utils/activeMsgStore';
import { describeRecurrence, describeTaskMode, shortTaskId } from '../../utils/amsg2Tasks';
import { buildUserCancelledNotices } from '../../utils/amsg2TaskContext';
import { cloudCharId, expandCloudLineViews } from '../../utils/amsgCloudLine';
import { hasCloudDelayedReply } from '../../utils/delayedReply';
import { lineViewPersonaKey } from '../../utils/chatLine';
import { personaNameForKey } from '../../utils/userPersona';
import { countPendingTasks, pendingTaskGroups, type PendingTaskGroup } from '../../utils/amsgPendingOverview';
import { trackEvent } from '../../utils/analytics';

type Toast = (message: string, type?: 'success' | 'error' | 'info') => void;

const fmt = (ms: number): string => {
    if (!Number.isFinite(ms)) return '時間不明';
    const d = new Date(ms);
    const now = new Date();
    const sameDay = d.toDateString() === now.toDateString();
    const time = d.toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', hour12: false });
    return sameDay ? `今天 ${time}` : `${d.getMonth() + 1}/${d.getDate()} ${time}`;
};

/** 角色在雲端那份任務清單的總覽（給設置頁那張卡數） */
export const usePendingTaskGroups = (characters: CharacterProfile[]): PendingTaskGroup[] =>
    useMemo(() => pendingTaskGroups(expandCloudLineViews(characters.filter(c => !c.altOf || c.activeMsg2Config)), Date.now(), v => hasCloudDelayedReply(cloudCharId(v))), [characters]);

const AmsgPendingTasksPage: React.FC<{ onClose: () => void; addToast: Toast }> = ({ onClose, addToast }) => {
    const { characters, updateLine, userProfileBase } = useOS();
    const groups = usePendingTaskGroups(characters);
    const [busy, setBusy] = useState<string | null>(null);
    const [confirm, setConfirm] = useState<{ view: CharacterProfile; tasks: ActiveMsg2TaskRecord[] } | null>(null);
    const total = countPendingTasks(groups);

    const cancel = async (view: CharacterProfile, tasks: ActiveMsg2TaskRecord[]) => {
        setConfirm(null);
        setBusy(tasks.length === 1 ? tasks[0].taskUuid : cloudCharId(view));
        const done: string[] = [];
        let failed = 0;
        for (const t of tasks) {
            try {
                await ActiveMsgClient.cancelTask(t.taskUuid);
                done.push(t.taskUuid);
                trackEvent('取消定时消息', { result: 'ok' });
            } catch (e) {
                console.warn('[AmsgPendingTasks] 遠端取消失敗', e);
                failed += 1;
                trackEvent('取消定时消息', { result: 'failed' });
            }
        }
        if (done.length) {
            const cancelled = tasks.filter(t => done.includes(t.taskUuid));
            const notices = buildUserCancelledNotices(cloudCharId(view), cancelled, Date.now());
            if (notices.length) {
                try { await ActiveMsgStore.upsertExpiredNotices(cloudCharId(view), notices); } catch (e) { console.warn('[AmsgPendingTasks] 取消回執寫入失敗', e); }
            }
            updateLine(view, prev => ({
                activeMsg2Config: prev.activeMsg2Config
                    ? { ...prev.activeMsg2Config, tasks: (prev.activeMsg2Config.tasks || []).filter(x => !done.includes(x.taskUuid)), lastSyncedAt: Date.now() }
                    : prev.activeMsg2Config,
            }));
        }
        setBusy(null);
        if (failed) addToast(`有 ${failed} 條沒取消成（雲端沒確認），等一下再試一次。`, 'error');
        else addToast(done.length === 1 ? '取消了，TA 會知道這個約定不算了。' : `取消了 ${done.length} 條。`, 'success');
    };

    const who = (view: CharacterProfile) => {
        const key = lineViewPersonaKey(view);
        return key ? `${view.name} · 跟「${personaNameForKey(userProfileBase, key)}」` : view.name;
    };

    return (
        <div className="fixed inset-0 z-[70] flex flex-col bg-slate-50">
            <div className="shrink-0 flex items-center gap-2 border-b border-slate-200 bg-white px-3 pb-3" style={{ paddingTop: 'max(calc(var(--safe-top, 0px) + 12px), 34px)' }}>
                <button type="button" onClick={onClose} className="h-9 w-9 grid place-items-center rounded-full text-slate-600 active:bg-slate-100" aria-label="返回"><CaretLeft size={20} /></button>
                <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-800">現在排著的任務</div>
                    <div className="text-[11px] text-slate-400">{total ? `${groups.length} 個聊天、共 ${total} 條` : '目前沒有排著的主動消息'}</div>
                </div>
            </div>
            <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 space-y-3" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 24px)' }}>
                <p className="text-[11.5px] leading-relaxed text-slate-500">
                    這裡列的是每個角色在雲端排著、還沒發的主動消息，包括角色在聊天裡自己排的。只要還有任務（或在等雲端代回覆），
                    聊完一輪、切出 App 時就會把最新的聊天內容同步給 Worker，好讓角色到點用新的上下文說話；全部清空後同步就停了。
                </p>
                {groups.length === 0 && (
                    <div className="rounded-2xl bg-white border border-slate-200 px-4 py-8 text-center text-sm text-slate-400">沒有排著的任務 ✓</div>
                )}
                {groups.map(g => {
                    const gid = cloudCharId(g.view);
                    return (
                        <section key={gid} className="rounded-2xl bg-white border border-slate-200 overflow-hidden">
                            <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-100">
                                <div className="min-w-0 flex-1">
                                    <div className="font-semibold text-slate-700 truncate">{who(g.view)}</div>
                                    <div className="text-[11px] text-slate-400">{g.rows.length ? `${g.rows.length} 條` : ''}{g.delayedReply ? `${g.rows.length ? ' · ' : ''}在等雲端代回覆` : ''}</div>
                                </div>
                                {g.rows.length > 1 && (
                                    <button type="button" disabled={!!busy} onClick={() => setConfirm({ view: g.view, tasks: g.rows.map(r => r.task) })}
                                        className="shrink-0 rounded-xl border border-rose-200 px-3 py-1.5 text-xs font-bold text-rose-500 disabled:opacity-50">全部取消</button>
                                )}
                            </div>
                            {g.rows.map(({ task, nextAt }) => (
                                <div key={task.taskUuid} className="flex items-start gap-3 px-4 py-3 border-b border-slate-50 last:border-b-0">
                                    <div className="min-w-0 flex-1">
                                        <div className="text-sm font-medium text-slate-700">{fmt(nextAt)} <span className="text-slate-400 font-normal">· {describeRecurrence(task.recurrenceType)}</span></div>
                                        <div className="mt-0.5 text-[12px] text-slate-500 break-words">{describeTaskMode(task)}{task.mode === 'fixed' && task.userMessage ? `「${task.userMessage}」` : ''}</div>
                                        <div className="mt-1 flex flex-wrap gap-1.5 text-[10.5px]">
                                            <span className={`rounded-full px-2 py-0.5 ${task.source === 'character' ? 'bg-violet-50 text-violet-600' : 'bg-slate-100 text-slate-500'}`}>{task.source === 'character' ? '角色自己排的' : '你排的'}</span>
                                            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-slate-400 font-mono">{shortTaskId(task.taskUuid)}</span>
                                            {task.lastError && <span className="rounded-full bg-rose-50 px-2 py-0.5 text-rose-500">{task.lastError}</span>}
                                        </div>
                                    </div>
                                    <button type="button" disabled={!!busy} onClick={() => setConfirm({ view: g.view, tasks: [task] })}
                                        className="shrink-0 rounded-xl bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-600 disabled:opacity-50">
                                        {busy === task.taskUuid ? '取消中…' : '取消'}
                                    </button>
                                </div>
                            ))}
                            {g.rows.length === 0 && g.delayedReply && (
                                <p className="px-4 py-3 text-[12px] text-slate-500">你傳了訊息、還在等雲端幫 TA 回覆；回覆到了就不會再列在這裡。</p>
                            )}
                        </section>
                    );
                })}
            </div>
            <ConfirmDialog
                isOpen={!!confirm}
                title={confirm && confirm.tasks.length > 1 ? `取消 ${confirm.tasks.length} 條？` : '取消這條？'}
                message={confirm ? `${who(confirm.view)}：取消後雲端不會再發，角色下次聊天會知道這個約定不算了。` : ''}
                confirmText="取消任務"
                cancelText="先不要"
                variant="danger"
                onConfirm={() => { if (confirm) void cancel(confirm.view, confirm.tasks); }}
                onCancel={() => setConfirm(null)}
            />
        </div>
    );
};

export default AmsgPendingTasksPage;
