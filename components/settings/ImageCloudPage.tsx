/**
 * 設置 → 備份與恢復 → 雲端 →「圖片雲端備份」全螢幕頁（plans/image-cloud-storage.md 第 2 步）。
 * 要不要用由用戶自己決定：沒接的時候是四步引導，接上了是狀態、兩個開關、搬上去／搬回來。
 * 跑法與規矩都在 utils/imageCloud/，這裡只有畫面。
 */
import React, { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ArrowSquareOut, CaretLeft, CheckCircle, CloudArrowDown, CloudArrowUp, Copy, Eye, EyeSlash } from '@phosphor-icons/react';
import { formatBytes } from '../../utils/storageStats';
import {
    clearImageCloudConfig, DEFAULT_BUCKET, IMAGE_CLOUD_CHANGED_EVENT, isValidBucket, keyProblem, loadImageCloudConfig,
    normalizeProjectUrl, saveImageCloudConfig, type ImageCloudConfig,
} from '../../utils/imageCloud/config';
import { createSupabaseStorage, setupSql, testStorage } from '../../utils/imageCloud/supabaseStorage';
import {
    getImageCloudJob, readImageCloudOverview, runImageCloudBringBack, runImageCloudSync, stopImageCloudJob,
    subscribeImageCloudJob, type ImageCloudJobState, type ImageCloudOverview,
} from '../../utils/imageCloud/job';
import { resetOriginalCooldown } from '../../utils/imageCloud/original';

const Card: React.FC<{ title?: string; children: React.ReactNode }> = ({ title, children }) => (
    <section className="rounded-3xl border border-slate-200/80 bg-white p-5 shadow-[0_8px_24px_rgba(15,23,42,0.05)]">
        {title && <h2 className="mb-3 text-sm font-semibold tracking-wider text-slate-700">{title}</h2>}
        {children}
    </section>
);
const primary = 'w-full py-3 rounded-xl bg-violet-500 text-white text-xs font-bold active:scale-[0.98] transition-all disabled:opacity-40 flex items-center justify-center gap-2';
const plain = 'w-full py-3 rounded-xl bg-white border border-slate-200 text-slate-600 text-xs font-bold active:scale-[0.98] transition-all disabled:opacity-40 flex items-center justify-center gap-2';
const field = 'w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-[13px] text-slate-700 outline-none focus:border-violet-300';
const label = 'mb-1 block pl-1 text-[11px] font-bold text-slate-500';

const PHASE: Record<ImageCloudJobState['phase'], string> = { list: '正在跟雲端對清單', upload: '正在搬上去', free: '正在核對並換成縮圖', back: '正在搬回來' };

/** 一件事做完（或停下、出錯）之後講的那句。 */
export function describeImageCloudJob(s: ImageCloudJobState): string {
    const parts: string[] = [];
    if (s.uploaded) parts.push(`搬上去 ${s.uploaded} 張（${formatBytes(s.uploadedBytes)}）`);
    if (s.freed) parts.push(`${s.freed} 張換成縮圖，空出 ${formatBytes(s.freedBytes)}`);
    if (s.restored) parts.push(`搬回來 ${s.restored} 張`);
    const tail = [
        s.failed ? `有 ${s.failed} 張沒成功，本機的圖都沒動，再按一次會接著做。` : '',
        s.lost ? `有 ${s.lost} 張在雲端找不到了，只剩縮圖。` : '',
    ].join('');
    const did = parts.join('，');
    if (s.outcome === 'error') return `停下來了：${s.error || '不明原因'}${did ? `\n已經做好的：${did}。` : ''}`;
    if (s.outcome === 'stopped') return `停下來了。${did ? `這次${did}。` : ''}再按一次會接著做剩下的。${tail}`;
    return `${did ? `${did}。` : s.kind === 'back' ? '沒有需要搬回來的圖。' : '都備份好了，沒有新的圖要傳。'}${tail}`;
}

const Toggle: React.FC<{ on: boolean; onChange: (v: boolean) => void; title: string; disabled?: boolean; children: React.ReactNode }> = ({ on, onChange, title, disabled, children }) => (
    <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold text-slate-700">{title}</div>
            <div className="mt-0.5 text-[11px] leading-relaxed text-slate-500">{children}</div>
        </div>
        <button type="button" role="switch" aria-checked={on} aria-label={title} disabled={disabled} onClick={() => onChange(!on)}
            className={`mt-0.5 h-6 w-11 shrink-0 rounded-full p-0.5 transition-colors disabled:opacity-40 ${on ? 'bg-violet-500' : 'bg-slate-200'}`}>
            <span className={`block h-5 w-5 rounded-full bg-white shadow transition-transform ${on ? 'translate-x-5' : ''}`} />
        </button>
    </div>
);

const Link: React.FC<{ href: string; children: React.ReactNode }> = ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 font-bold text-violet-600 underline-offset-2 hover:underline">{children}<ArrowSquareOut size={12} /></a>
);

const Step: React.FC<{ n: number; title: string; children: React.ReactNode }> = ({ n, title, children }) => (
    <div className="flex gap-3">
        <span className="mt-0.5 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-violet-100 text-[11px] font-bold text-violet-600">{n}</span>
        <div className="min-w-0 flex-1">
            <div className="text-[13px] font-bold text-slate-700">{title}</div>
            <div className="mt-1 space-y-2 text-[11px] leading-relaxed text-slate-500">{children}</div>
        </div>
    </div>
);

/** 填連線、跑 SQL、測試。測試過了才能存。 */
const ConnectForm: React.FC<{
    current: ImageCloudConfig | null;
    /** 有照片只剩縮圖：網址和儲存桶不能換，換了就找不到原圖 */
    locked: boolean;
    onSaved: () => void;
    onCancel?: () => void;
}> = ({ current, locked, onSaved, onCancel }) => {
    const [url, setUrl] = useState(current?.url ?? '');
    const [key, setKey] = useState(current?.key ?? '');
    const [bucket, setBucket] = useState(current?.bucket ?? DEFAULT_BUCKET);
    const [showKey, setShowKey] = useState(false);
    const [showSql, setShowSql] = useState(false);
    const [copied, setCopied] = useState(false);
    const [testing, setTesting] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
    const projectUrl = normalizeProjectUrl(url);
    const ref = /^https:\/\/([a-z0-9]+)\.supabase\.co$/.exec(projectUrl ?? '')?.[1];
    const bucketOk = isValidBucket(bucket);
    const change = (fn: () => void) => { fn(); setResult(null); };

    const copySql = async () => {
        try { await navigator.clipboard.writeText(setupSql(bucket)); setCopied(true); window.setTimeout(() => setCopied(false), 2000); }
        catch { setShowSql(true); }
    };
    const connect = async () => {
        if (!projectUrl) { setResult({ ok: false, text: '專案網址看不懂，應該長得像 https://xxxx.supabase.co。' }); return; }
        const problem = keyProblem(key);
        if (problem) { setResult({ ok: false, text: problem }); return; }
        const next: ImageCloudConfig = {
            provider: 'supabase', url: projectUrl, key: key.trim(), bucket,
            autoUpload: current?.autoUpload ?? true, freeLocal: current?.freeLocal ?? false,
        };
        setTesting(true);
        setResult(null);
        try {
            await testStorage(createSupabaseStorage(next, { timeoutMs: 20_000 }));
            saveImageCloudConfig(next);
            resetOriginalCooldown();
            onSaved();
        } catch (e) {
            setResult({ ok: false, text: e instanceof Error ? e.message : String(e) });
        } finally {
            setTesting(false);
        }
    };

    return (
        <Card title={current ? '修改連線' : '接上你自己的 Supabase'}>
            <div className="space-y-4">
                {!current && (
                    <Step n={1} title="開一個專案">
                        <p>到 <Link href="https://supabase.com/dashboard/projects">Supabase 後台</Link> 新增一個專案，免費方案就可以。已經有的話（例如記憶宮殿那個）直接用也行。</p>
                    </Step>
                )}
                <Step n={current ? 1 : 2} title="填網址和 key">
                    <p>在專案上方按「Connect」，或到 Settings → API Keys 找。key 用 <b>publishable</b> 那把，不要用 secret；舊式的 anon 快被 Supabase 停用了。</p>
                    <div>
                        <label className={label} htmlFor="image-cloud-url">專案網址</label>
                        <input id="image-cloud-url" className={field} value={url} disabled={locked} onChange={e => change(() => setUrl(e.target.value))} placeholder="https://xxxx.supabase.co" autoCapitalize="none" autoCorrect="off" spellCheck={false} inputMode="url" />
                    </div>
                    <div>
                        <label className={label} htmlFor="image-cloud-key">key</label>
                        <div className="relative">
                            <input id="image-cloud-key" className={`${field} pr-10`} type={showKey ? 'text' : 'password'} value={key} onChange={e => change(() => setKey(e.target.value))} placeholder="sb_publishable_…" autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} />
                            <button type="button" onClick={() => setShowKey(v => !v)} aria-label={showKey ? '藏起 key' : '顯示 key'} className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center text-slate-400">{showKey ? <EyeSlash size={16} /> : <Eye size={16} />}</button>
                        </div>
                    </div>
                    <div>
                        <label className={label} htmlFor="image-cloud-bucket">儲存桶名字（不用改）</label>
                        <input id="image-cloud-bucket" className={field} value={bucket} disabled={locked} onChange={e => change(() => setBucket(e.target.value.trim()))} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
                        {!bucketOk && <p className="mt-1 text-rose-500">只能用小寫英文、數字、減號和底線。</p>}
                    </div>
                    {locked && <p className="text-amber-600">有照片的原圖只在這個儲存桶裡，網址和名字先不能換。要換的話先把圖搬回來。</p>}
                </Step>
                <Step n={current ? 2 : 3} title="跑一次這段 SQL">
                    <p>它會開一個不公開的儲存桶，並讓這把 key 能讀寫這個桶，不動你其他的資料。{current ? '換了儲存桶才需要重跑。' : '複製後貼到後台的 SQL Editor 按 Run。'}</p>
                    <div className="flex gap-2">
                        <button type="button" onClick={copySql} disabled={!bucketOk} className={`${plain} py-2.5`}><Copy size={14} />{copied ? '複製好了' : '複製 SQL'}</button>
                        <a href={`https://supabase.com/dashboard/project/${ref ?? '_'}/sql/new`} target="_blank" rel="noopener noreferrer" className={`${plain} py-2.5`}><ArrowSquareOut size={14} />打開 SQL Editor</a>
                    </div>
                    <button type="button" onClick={() => setShowSql(v => !v)} className="text-slate-400 underline underline-offset-2">{showSql ? '收起 SQL' : '看 SQL 內容'}</button>
                    {showSql && <pre className="max-h-56 overflow-auto rounded-xl bg-slate-900 p-3 text-[10px] leading-relaxed text-slate-100 select-text">{bucketOk ? setupSql(bucket) : ''}</pre>}
                </Step>
                <Step n={current ? 3 : 4} title="測試連線">
                    <p>會傳一個小檔上去、讀回來、再刪掉，三樣都過才算接上。</p>
                    {result && <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-rose-600">{result.text}</p>}
                    <button type="button" onClick={connect} disabled={testing || !url.trim() || !key.trim() || !bucketOk} className={primary}>{testing ? '測試中…' : current ? '測試並儲存' : '測試並接上'}</button>
                    {onCancel && <button type="button" onClick={onCancel} disabled={testing} className={plain}>取消</button>}
                </Step>
            </div>
        </Card>
    );
};

const ImageCloudPage: React.FC<{ onClose: () => void }> = ({ onClose }) => {
    const [config, setConfig] = useState(loadImageCloudConfig);
    const [editing, setEditing] = useState(false);
    const [confirmFree, setConfirmFree] = useState(false);
    const [confirmOff, setConfirmOff] = useState(false);
    const [overview, setOverview] = useState<ImageCloudOverview | null>(null);
    const [blocked, setBlocked] = useState('');
    const job = useSyncExternalStore(subscribeImageCloudJob, getImageCloudJob);
    const alive = useRef(true);
    useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

    useEffect(() => {
        const onChange = () => setConfig(loadImageCloudConfig());
        window.addEventListener(IMAGE_CLOUD_CHANGED_EVENT, onChange);
        return () => window.removeEventListener(IMAGE_CLOUD_CHANGED_EVENT, onChange);
    }, []);
    const refresh = useCallback(async () => {
        const now = loadImageCloudConfig();
        const next = now ? await readImageCloudOverview(now).catch(() => null) : null;
        if (alive.current) setOverview(next);
    }, []);
    useEffect(() => { if (!job.running) void refresh(); }, [job.running, config, refresh]);

    const run = (work: () => Promise<unknown>) => {
        setBlocked('');
        work().catch(e => { if (alive.current) setBlocked(e instanceof Error ? e.message : String(e)); });
    };
    const sync = () => run(() => runImageCloudSync());
    const patch = (p: Partial<ImageCloudConfig>) => { if (config) saveImageCloudConfig({ ...config, ...p }); };
    const thumbs = overview?.thumbs ?? 0;
    const setup = !config || editing;
    const scroller = useRef<HTMLDivElement>(null);
    useEffect(() => { scroller.current?.scrollTo({ top: 0 }); }, [setup]);

    return (
        <div className="fixed inset-0 z-[70] flex flex-col bg-slate-50" role="dialog" aria-label="圖片雲端備份">
            <div className="shrink-0 flex items-center gap-2 border-b border-slate-200 bg-white px-3 pb-3" style={{ paddingTop: 'max(calc(var(--safe-top, 0px) + 12px), 34px)' }}>
                <button type="button" onClick={onClose} className="h-9 w-9 grid place-items-center rounded-full text-slate-600 active:bg-slate-100" aria-label="返回"><CaretLeft size={20} /></button>
                <div className="min-w-0 flex-1">
                    <div className="font-bold text-slate-800">圖片雲端備份</div>
                    <div className="text-[11px] text-slate-400">存在你自己的空間，我們不經手</div>
                </div>
            </div>
            <div ref={scroller} className="flex-1 overflow-y-auto no-scrollbar px-4 py-4 space-y-4" style={{ paddingBottom: 'calc(var(--safe-bottom, 0px) + 24px)' }}>
                {!config && (
                    <Card>
                        <p className="text-[12px] leading-relaxed text-slate-600">把 App 裡的圖片存一份到你自己的 Supabase。用不用都可以，不接也不影響其他功能。</p>
                        <ul className="mt-2 list-disc space-y-1 pl-4 text-[11px] leading-relaxed text-slate-500">
                            <li>一鍵搬上去，之後也能再搬回來。</li>
                            <li>手機空間不夠時，可以讓照片在本機只留縮圖。</li>
                            <li>只備份圖片。聊天和設定要另外用「整合導出」或雲端備份。</li>
                        </ul>
                    </Card>
                )}
                {setup ? (
                    <ConnectForm current={config} locked={!!config && thumbs > 0} onSaved={() => { setEditing(false); setConfig(loadImageCloudConfig()); }} onCancel={config ? () => setEditing(false) : undefined} />
                ) : (<>
                    <Card>
                        <div className="flex items-center gap-2">
                            <CheckCircle size={18} weight="fill" className="shrink-0 text-emerald-500" />
                            <div className="min-w-0 flex-1">
                                <div className="text-[13px] font-bold text-slate-700">已接上</div>
                                <div className="truncate text-[11px] text-slate-400">{config.url.replace(/^https?:\/\//, '')} · {config.bucket}</div>
                            </div>
                            <button type="button" disabled={job.running} onClick={() => setEditing(true)} className="text-[11px] font-bold text-violet-600 disabled:opacity-40">修改連線</button>
                        </div>
                        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                            {[
                                ['雲端有', overview ? `${overview.remote} 張` : '…', overview ? formatBytes(overview.remoteBytes) : ''],
                                ['還沒傳', overview ? `${overview.pending} 張` : '…', ''],
                                ['本機只留縮圖', overview ? `${overview.thumbs} 張` : '…', overview?.thumbs ? `空出 ${formatBytes(Math.max(0, overview.thumbOriginalBytes - overview.thumbBytes))}` : ''],
                            ].map(([name, value, sub]) => (
                                <div key={name} className="rounded-2xl bg-slate-50 px-1 py-2.5">
                                    <dt className="text-[10px] text-slate-400">{name}</dt>
                                    <dd className="mt-0.5 text-[14px] font-bold text-slate-700 tabular-nums">{value}</dd>
                                    <dd className="h-3.5 text-[9px] text-slate-400">{sub}</dd>
                                </div>
                            ))}
                        </dl>
                        <div className="mt-4 space-y-2">
                            {job.running ? (<>
                                <div className="h-1.5 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-violet-400 transition-all" style={{ width: `${job.total ? Math.round((job.done / job.total) * 100) : 3}%` }} /></div>
                                <p role="status" className="text-[11px] leading-relaxed text-slate-500">{PHASE[job.phase]}{job.total ? `（${job.done}/${job.total}）` : ''}…可以離開這頁，它會繼續跑；App 關掉就停，下次接著傳。</p>
                                <button type="button" onClick={stopImageCloudJob} className={plain}>停下</button>
                            </>) : (<>
                                <button type="button" onClick={sync} className={primary}><CloudArrowUp size={16} />{overview?.pending ? `搬上去（${overview.pending} 張）` : '檢查並備份'}</button>
                                {thumbs > 0 && <button type="button" onClick={() => run(() => runImageCloudBringBack())} className={plain}><CloudArrowDown size={16} />把原圖搬回來（{thumbs} 張，約 {formatBytes(overview!.thumbOriginalBytes)}）</button>}
                                {(blocked || job.outcome) && <p role="status" className={`whitespace-pre-line text-[11px] leading-relaxed ${blocked || job.outcome === 'error' ? 'text-rose-500' : 'text-slate-500'}`}>{blocked || describeImageCloudJob(job)}</p>}
                            </>)}
                        </div>
                    </Card>

                    <Card title="開關">
                        <div className="space-y-4">
                            <Toggle on={config.autoUpload} onChange={v => patch({ autoUpload: v })} title="新圖片自動備份">App 開著的時候，每幾分鐘把新的圖傳上去。關掉就只在你按的時候傳。</Toggle>
                            <Toggle on={config.freeLocal} disabled={job.running} onChange={v => { if (v) setConfirmFree(true); else patch({ freeLocal: false }); }} title="上傳後釋放本機空間">
                                聊天、相簿、朋友圈、見面的照片在手機上只留縮圖，原圖放雲端。頭像、桌布、立繪、表情、小屋的圖不動。
                                {!config.freeLocal && thumbs > 0 && <span className="mt-1 block">關掉之後新的照片會留原圖；已經換成縮圖的要按「把原圖搬回來」。</span>}
                            </Toggle>
                            {confirmFree && (
                                <div className="rounded-2xl bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-800">
                                    <ul className="list-disc space-y-1 pl-4">
                                        <li>每張都先從雲端讀回來核對過，才把本機換成縮圖。</li>
                                        <li>點開大圖、存圖、給角色看圖時才去抓原圖，沒網路就先看縮圖。</li>
                                        <li>這些照片的原圖之後只在你的 Supabase 裡。專案被刪掉的話，只剩縮圖。</li>
                                        <li>備份檔裡也是縮圖。想要一份完整的備份，先做一次「整合導出」再開。</li>
                                    </ul>
                                    <div className="mt-3 flex gap-2">
                                        <button type="button" onClick={() => setConfirmFree(false)} className={`${plain} py-2.5`}>先不要</button>
                                        <button type="button" onClick={() => { setConfirmFree(false); patch({ freeLocal: true }); sync(); }} className={`${primary} py-2.5`}>開啟並開始</button>
                                    </div>
                                </div>
                            )}
                        </div>
                    </Card>

                    <Card title="先知道一下">
                        <ul className="list-disc space-y-1.5 pl-4 text-[11px] leading-relaxed text-slate-500">
                            <li>在手機上刪掉的圖，雲端那份會留著。要清的話到 <Link href="https://supabase.com/dashboard/projects">Supabase 後台</Link> 的 Storage 刪。</li>
                            <li>免費專案一週沒什麼動靜會被暫停，圖都還在，到後台按「Resume project」就好。開著自動備份，每天用 App 時會跟雲端對一次。</li>
                            <li>免費額度（空間或流量）用完時，這個月會傳不上去、也抓不到原圖，本機的縮圖照樣看得到。</li>
                            <li>key 跟其他 key 一樣會寫進備份檔，備份檔不要給別人。</li>
                        </ul>
                    </Card>

                    <button type="button" disabled={job.running} onClick={() => setConfirmOff(true)} className="w-full py-2 text-[11px] font-bold text-rose-400 disabled:opacity-40">中斷連線</button>
                    {confirmOff && (
                        <Card>
                            {thumbs > 0 ? (<>
                                <p className="text-[12px] leading-relaxed text-slate-600">還有 {thumbs} 張照片的原圖只在雲端。先按上面的「把原圖搬回來」，再中斷連線，不然這些照片會只剩縮圖。</p>
                                <button type="button" onClick={() => setConfirmOff(false)} className={`${plain} mt-3`}>知道了</button>
                            </>) : (<>
                                <p className="text-[12px] leading-relaxed text-slate-600">中斷後不再備份，這支手機會忘記這組網址和 key。本機的圖和雲端的圖都不會刪。</p>
                                <div className="mt-3 flex gap-2">
                                    <button type="button" onClick={() => setConfirmOff(false)} className={plain}>取消</button>
                                    <button type="button" onClick={() => { clearImageCloudConfig(); setConfirmOff(false); }} className="w-full rounded-xl bg-rose-500 py-3 text-xs font-bold text-white">中斷</button>
                                </div>
                            </>)}
                        </Card>
                    )}
                </>)}
            </div>
        </div>
    );
};

export default ImageCloudPage;
