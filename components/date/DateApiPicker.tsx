import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useOS } from '../../context/OSContext';
import type { CharacterProfile, DateApiChoice, DateStory } from '../../types';
import { DATE_STORY_UPDATED_EVENT, loadActiveDateStory, patchDateStory } from '../../utils/dateStory';
import { chatApiLabel, dateApiChoiceOf, normalizeDateApiChoice, resolveDateChatApi, sameDateApiChoice } from '../../utils/dateStoryApi';
import { resolveCharacterChatApi } from '../../utils/characterApi';
import { normalizeApiBaseUrl, normalizeApiCredential, normalizeApiModel } from '../../utils/apiConfigNormalize';
import { extractModelIds } from '../../utils/modelList';
import { safeResponseJson } from '../../utils/safeApi';
import { NO_FAILOVER_FLAG } from '../../utils/apiFailover';
import { trackEvent } from '../../utils/analytics';
import ApiConnectionTest from '../chat/ApiConnectionTest';

/**
 * 這一場見面用哪組模型（utils/dateStoryApi.ts，2026-12-29 Liora）。
 * 入口的「場景與微調」、見面設定、見面裡的「換模型」都放這一塊：只管這一場，下一場又從私聊的對話模型開始。
 * 有進行中的故事改那場的（DateStory.api），還沒開始改下一場的（那條線上的 dateNextApi，開故事時帶進去）。
 * 存的是哪一組和模型名，不存 Key。
 */

export type DateApiPickerWhere = '场景与微调' | '见面设定' | '见面里';

interface Props {
    /** 這場那條線的視圖 */
    char: CharacterProfile;
    /** 進行中的故事；不給就自己讀（見面畫面裡沒有現成的） */
    story?: DateStory | null;
    where: DateApiPickerWhere;
}

const hostOf = (url: string): string => {
    try { return new URL(url).host; } catch { return url.replace(/^https?:\/\//, '').split('/')[0] || ''; }
};

const sourceEnum = (choice?: DateApiChoice): string =>
    !choice || choice.source === 'chat' ? '对话模型' : choice.source === 'main' ? '主API' : '预设';

const Row: React.FC<{ active: boolean; title: string; sub: string; onClick: () => void; testId?: string }> = ({ active, title, sub, onClick, testId }) => (
    <button type="button" onClick={onClick} data-testid={testId} aria-pressed={active}
        className={`w-full text-left rounded-xl border px-3 py-2.5 flex items-center gap-3 active:scale-[0.99] transition-all ${active ? 'border-primary bg-primary/5' : 'border-slate-200 bg-white'}`}>
        <span className={`w-4 h-4 rounded-full border-2 shrink-0 ${active ? 'border-primary bg-primary shadow-[inset_0_0_0_2px_white]' : 'border-slate-300'}`} />
        <span className="min-w-0 flex-1">
            <span className={`block text-[13px] font-bold truncate ${active ? 'text-primary' : 'text-slate-700'}`}>{title}</span>
            <span className="block text-[10px] text-slate-400 font-mono truncate">{sub}</span>
        </span>
    </button>
);

const DateApiPicker: React.FC<Props> = ({ char, story: storyProp, where }) => {
    const { apiConfig, apiPresets, addApiPreset, updateLine, addToast } = useOS();
    const presets = apiPresets || [];

    // 進行中的故事：上層給了就用上層的，沒給自己讀（改了以後 DATE_STORY_UPDATED_EVENT 會再讀一次）
    const [ownStory, setOwnStory] = useState<DateStory | null>(null);
    const selfLoad = storyProp === undefined;
    useEffect(() => {
        if (!selfLoad) return;
        let cancelled = false;
        const load = () => { loadActiveDateStory(char).then(next => { if (!cancelled) setOwnStory(next); }).catch(() => {}); };
        load();
        window.addEventListener(DATE_STORY_UPDATED_EVENT, load);
        return () => { cancelled = true; window.removeEventListener(DATE_STORY_UPDATED_EVENT, load); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selfLoad, char.id, char.activeDateStoryId]);
    const story = selfLoad ? ownStory : storyProp;

    const choice = dateApiChoiceOf(char, story);
    const view = resolveDateChatApi(char, choice, apiConfig, presets);
    // 選的那一組本來的樣子（沒換模型名）：模型清單、換模型名的提示照它
    const baseView = resolveDateChatApi(char, choice ? { ...choice, model: undefined } : undefined, apiConfig, presets);
    const chatApi = resolveCharacterChatApi(char, apiConfig);
    const ownChat = !!char.chatApi?.baseUrl;
    const source = choice?.source || 'chat';

    const commit = (next: DateApiChoice | undefined, toast?: string) => {
        const n = normalizeDateApiChoice(next);
        if (sameDateApiChoice(n, choice)) return;
        if (story) void patchDateStory(story.id, { api: n });
        else updateLine(char, { dateNextApi: n });
        trackEvent('选这场见面的模型', { 来源: sourceEnum(n), 换模型名: n?.model ? '是' : '否', 位置: where });
        if (toast) addToast(toast, 'success');
    };

    // 換模型名（留空＝那組原本的）
    const [modelDraft, setModelDraft] = useState(choice?.model || '');
    useEffect(() => { setModelDraft(choice?.model || ''); }, [choice?.source, choice?.presetId, choice?.model]);
    const saveModel = () => {
        const model = modelDraft.trim();
        if ((choice?.model || '') === model) return;
        commit({ ...(choice || { source: 'chat' }), model: model || undefined }, model ? `這一場改用 ${model}` : '這一場用回那組原本的模型');
    };

    // 列出那一組有哪些模型（GET /models；不換家）
    const [models, setModels] = useState<string[] | null>(null);
    const [modelQuery, setModelQuery] = useState('');
    const [modelsMsg, setModelsMsg] = useState('');
    const [loadingModels, setLoadingModels] = useState(false);
    useEffect(() => { setModels(null); setModelsMsg(''); }, [baseView.api.baseUrl, baseView.api.apiKey]);
    const fetchModels = async () => {
        const baseUrl = normalizeApiBaseUrl(baseView.api.baseUrl);
        const key = normalizeApiCredential(baseView.api.apiKey);
        if (!baseUrl) { setModelsMsg('這一組還沒填網址'); return; }
        setLoadingModels(true);
        setModelsMsg('正在連接…');
        try {
            const init = { method: 'GET', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, [NO_FAILOVER_FLAG]: true } as RequestInit;
            const res = await fetch(`${baseUrl}/models`, init);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const list = extractModelIds(await safeResponseJson(res));
            setModels(list);
            setModelQuery('');
            setModelsMsg(list.length ? `這組有 ${list.length} 個模型，點一個就換` : '模型清單是空的，或格式看不懂；可以直接打模型名');
        } catch (e: any) {
            setModelsMsg(`連不上${e?.message ? `：${e.message}` : ''}`);
        } finally {
            setLoadingModels(false);
        }
    };
    const shownModels = useMemo(() => {
        if (!models) return [];
        const q = modelQuery.trim().toLowerCase();
        return q ? models.filter(m => m.toLowerCase().includes(q)) : models;
    }, [models, modelQuery]);

    // 當場新增一組 API 預設（存進 API 預設，到處都能選），存好就選上
    const [adding, setAdding] = useState(false);
    const [draft, setDraft] = useState({ name: '', baseUrl: '', apiKey: '', model: '' });
    const pendingNew = useRef<{ ids: Set<string>; name: string; baseUrl: string; model: string } | null>(null);
    useEffect(() => {
        const want = pendingNew.current;
        if (!want) return;
        const hit = [...presets].reverse().find(p => !want.ids.has(p.id) && p.name === want.name && p.config.baseUrl === want.baseUrl && p.config.model === want.model);
        if (!hit) return;
        pendingNew.current = null;
        commit({ source: 'preset', presetId: hit.id }, `這一場改用「${hit.name}」`);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [presets]);
    const saveNew = () => {
        const name = draft.name.trim();
        const baseUrl = normalizeApiBaseUrl(draft.baseUrl);
        const apiKey = normalizeApiCredential(draft.apiKey);
        const model = normalizeApiModel(draft.model);
        if (!name || !baseUrl || !model) { addToast('名字、網址、模型都要填', 'error'); return; }
        pendingNew.current = { ids: new Set(presets.map(p => p.id)), name, baseUrl, model };
        addApiPreset(name, { baseUrl, apiKey, model });
        setAdding(false);
        setDraft({ name: '', baseUrl: '', apiKey: '', model: '' });
        trackEvent('选这场见面的模型时新增API预设', { 位置: where });
    };

    const chatSub = `${chatApi.model || '（沒填模型）'}${ownChat ? ` · ${hostOf(chatApi.baseUrl)}` : ''}`;
    const scope = story ? '這一場' : '下一場';

    return (
        <div data-testid="date-api-picker">
            <div className="mb-3 rounded-xl bg-primary/5 border border-primary/20 px-3 py-2.5" data-testid="date-api-now">
                <div className="text-[10px] font-bold text-primary/70">{scope}用</div>
                <div className="text-sm font-bold text-primary truncate">{view.label}</div>
                <div className="text-[11px] text-primary/80 font-mono truncate">{view.api.model || '（沒填模型）'}</div>
            </div>
            <p className="text-[11px] text-slate-400 mb-3 leading-relaxed">
                只管{scope}：{story ? '這場結束後' : '開始之後這場都用它，結束後'}下一場又從私聊的對話模型開始。
                這組掛了會先退回私聊的對話模型，再退主 API。不改私聊。
            </p>
            {view.missing && (
                <p className="text-[11px] text-amber-600 mb-3 leading-relaxed" data-testid="date-api-missing">選的那組 API 預設不在了（可能被刪了），{scope}先用跟私聊的對話模型。重新選一組就好。</p>
            )}

            <div className="space-y-2">
                <Row active={source === 'chat'} title={chatApiLabel(char)} sub={chatSub} testId="date-api-opt-chat"
                    onClick={() => commit(undefined, `${scope}用回${chatApiLabel(char)}`)} />
                {(ownChat || source === 'main') && (
                    <Row active={source === 'main'} title="主 API" sub={`${apiConfig.model || '（沒填模型）'} · ${hostOf(apiConfig.baseUrl)}`} testId="date-api-opt-main"
                        onClick={() => commit({ source: 'main' }, `${scope}改用主 API`)} />
                )}
                {presets.map(p => (
                    <Row key={p.id} active={source === 'preset' && choice?.presetId === p.id} title={p.name || '（沒取名的預設）'}
                        sub={`${p.config.model || '（沒填模型）'} · ${hostOf(p.config.baseUrl)}`} testId={`date-api-opt-preset-${p.id}`}
                        onClick={() => commit({ source: 'preset', presetId: p.id }, `${scope}改用「${p.name || '預設'}」`)} />
                ))}
                {!presets.length && (
                    <p className="text-[11px] text-slate-400 leading-relaxed">還沒有 API 預設。下面可以當場新增一組，或到系統設置的 API 中心存。</p>
                )}
            </div>

            <div className="mt-4">
                <div className="text-[11px] font-bold text-slate-500 mb-1.5">換個模型名（同一組、別的模型）</div>
                <div className="flex gap-2">
                    <input value={modelDraft} onChange={e => setModelDraft(e.target.value)} onBlur={saveModel}
                        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                        placeholder={`留空＝${baseView.api.model || '那組原本的'}`} autoCapitalize="off" autoCorrect="off" spellCheck={false}
                        data-testid="date-api-model"
                        className="min-w-0 flex-1 px-3 py-2 bg-slate-100 rounded-xl text-[13px] font-mono outline-none focus:ring-1 focus:ring-primary/30" />
                    <button type="button" onClick={fetchModels} disabled={loadingModels}
                        className="shrink-0 px-3 py-2 rounded-xl border border-slate-200 text-[12px] font-bold text-slate-500 active:scale-95 disabled:opacity-50" data-testid="date-api-list-models">
                        {loadingModels ? '讀取中…' : '列出模型'}
                    </button>
                </div>
                {modelsMsg && <p className="text-[10px] text-slate-400 mt-1.5">{modelsMsg}</p>}
                {models && models.length > 0 && (
                    <div className="mt-2 rounded-xl border border-slate-200 bg-white">
                        <input value={modelQuery} onChange={e => setModelQuery(e.target.value)} placeholder="搜尋模型"
                            autoCapitalize="off" autoCorrect="off" spellCheck={false}
                            className="w-full px-3 py-2 border-b border-slate-100 text-[12px] outline-none rounded-t-xl" />
                        <div className="max-h-56 overflow-y-auto divide-y divide-slate-50" data-testid="date-api-model-list">
                            {shownModels.map(m => (
                                <button key={m} type="button"
                                    onClick={() => { setModelDraft(m === baseView.api.model ? '' : m); commit({ ...(choice || { source: 'chat' }), model: m === baseView.api.model ? undefined : m }, `${scope}改用 ${m}`); }}
                                    className={`w-full text-left px-3 py-2 text-[12px] font-mono truncate ${m === view.api.model ? 'text-primary font-bold bg-primary/5' : 'text-slate-600'}`}>
                                    {m}
                                </button>
                            ))}
                            {!shownModels.length && <div className="px-3 py-2 text-[11px] text-slate-400">沒有符合的</div>}
                        </div>
                    </div>
                )}
            </div>

            <div className="mt-3">
                <ApiConnectionTest url={view.api.baseUrl} apiKey={view.api.apiKey} model={view.api.model} />
            </div>

            <div className="mt-4 border-t border-slate-100 pt-3">
                {!adding ? (
                    <button type="button" onClick={() => setAdding(true)} data-testid="date-api-add"
                        className="w-full py-2.5 border border-dashed border-primary/40 text-primary text-[13px] font-bold rounded-xl active:scale-95">＋ 新增一組 API（存進 API 預設，到處都能選）</button>
                ) : (
                    <div className="space-y-2" data-testid="date-api-add-form">
                        <div className="text-[11px] font-bold text-slate-500">新增一組 API 預設，存好就給{scope}用</div>
                        {([
                            ['name', '名字（例如：快的那組）', false],
                            ['baseUrl', 'API 網址（https://…/v1）', false],
                            ['apiKey', 'API Key', true],
                            ['model', '模型名', false],
                        ] as const).map(([key, placeholder, secret]) => (
                            <input key={key} value={draft[key]} onChange={e => setDraft(d => ({ ...d, [key]: e.target.value }))}
                                placeholder={placeholder} type={secret ? 'password' : 'text'} autoCapitalize="off" autoCorrect="off" spellCheck={false}
                                className="w-full px-3 py-2 bg-slate-100 rounded-xl text-[13px] outline-none focus:ring-1 focus:ring-primary/30" />
                        ))}
                        <ApiConnectionTest url={draft.baseUrl} apiKey={draft.apiKey} model={draft.model} />
                        <div className="flex gap-2">
                            <button type="button" onClick={() => setAdding(false)} className="flex-1 py-2.5 rounded-xl border border-slate-200 text-[13px] font-bold text-slate-500 active:scale-95">取消</button>
                            <button type="button" onClick={saveNew} className="flex-1 py-2.5 rounded-xl bg-primary text-white text-[13px] font-bold active:scale-95" data-testid="date-api-add-save">存下並選用</button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};

export default DateApiPicker;
