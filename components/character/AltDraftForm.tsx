import React, { useState } from 'react';
import ImageStylePicker, { EMPTY_PICK, pickOptions, type ImageStylePick } from '../image/ImageStylePicker';
import type { CharacterProfile } from '../../types';
import { useOS } from '../../context/OSContext';
import { altsOf } from '../../utils/charAlt';
import { altDefaultAvatar as defaultAvatar, buildAltCharacter, requestAltDraft, type AltDraft } from '../../utils/charAltGenerate';
import { castAvatarPrompt } from '../../utils/castGenerate';
import { canGenerateFor } from '../../utils/imageStyle';
import { generateImage } from '../../utils/imageGeneration';
import { migrateDataUrlToRef } from '../../utils/blobRef';
import { trackEvent } from '../../utils/analytics';
import { planAltRequest } from '../../utils/altFriend';
import { globalPersonaKey } from '../../utils/userPersona';
import { strangerAddsOn } from '../../utils/newFriends';

const emptyDraft: AltDraft = { name: '', brief: '', purpose: '', appearance: '', greeting: '' };

/**
 * 幫角色開一個小號的表單（關係線第 7 批；plans/new-friends.md 抽出來共用）：自己填或 AI 想、可順便畫頭像、
 * 寫了招呼就排一次來加你（「陌生人與小號」關著也照排，先擱著）。角色頁「小號」那一區和「新的朋友」的「＋」都用它。
 */
const AltDraftForm: React.FC<{
    owner: CharacterProfile;
    source: '角色页' | '新的朋友';
    onDone: (alt: CharacterProfile) => void;
    onCancel: () => void;
}> = ({ owner, source, onDone, onCancel }) => {
    const { characters, apiConfig, addCharacters, addToast, userProfileBase } = useOS();
    const [draft, setDraft] = useState<AltDraft>({ ...emptyDraft });
    const [busy, setBusy] = useState(false);
    const [wantAvatar, setWantAvatar] = useState(false);
    const [stylePick, setStylePick] = useState<ImageStylePick>(EMPTY_PICK);
    const imageReady = canGenerateFor(apiConfig.imageGenConfig, 'avatar');
    const addsOn = strangerAddsOn(userProfileBase);

    const think = async () => {
        setBusy(true);
        try {
            const d = await requestAltDraft({ owner, ownerId: owner.id, existingNames: altsOf(owner.id, characters).map(a => a.name), apiConfig });
            setDraft(d);
        } catch (e: any) {
            addToast(e?.message || '沒想出來，再試一次', 'error');
        } finally {
            setBusy(false);
        }
    };

    const create = async () => {
        if (!draft.name.trim() || busy) return;
        setBusy(true);
        try {
            let avatar = defaultAvatar(draft.name);
            if (wantAvatar && imageReady) {
                try {
                    const { dataUrl } = await generateImage(apiConfig.imageGenConfig!, castAvatarPrompt({ name: draft.name, appearance: draft.appearance, brief: draft.brief }), undefined, { feature: 'avatar', char: owner, hasPerson: true, ...pickOptions(stylePick) });
                    avatar = await migrateDataUrlToRef(dataUrl);
                } catch (e) {
                    console.warn('[小號] 頭像沒畫成，先用預設的', e);
                    addToast('頭像沒畫成，先用預設的', 'info');
                }
            }
            // 有寫招呼：過一陣子來加你（加的是本人主線那張卡）；總開關關著照排，先擱著、打開才出現
            const req = draft.greeting?.trim() ? planAltRequest(undefined, { personaKey: owner.primaryPersonaKey || globalPersonaKey(userProfileBase), greeting: draft.greeting, now: Date.now() }) : null;
            const alt: CharacterProfile = { ...buildAltCharacter({ owner, draft, avatar, createdBy: 'user' }), ...(req ? { altFriendRequest: req } : {}) };
            await addCharacters([alt]);
            trackEvent('帮角色开小号', { 头像: wantAvatar && imageReady ? '有' : '无', 来源: source });
            addToast(`${owner.name} 多了一個小號「${draft.name}」`, 'success');
            onDone(alt);
        } finally {
            setBusy(false);
        }
    };

    const field = 'w-full bg-white rounded-xl px-3 py-2 text-xs text-slate-700 shadow-sm outline-none focus:ring-1 focus:ring-primary/20';

    return (
        <div className="bg-white/70 rounded-2xl p-3 space-y-2 shadow-sm" data-alt-draft-form>
            <input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value.slice(0, 20) })} placeholder="網名" className={field} />
            <input value={draft.brief} onChange={e => setDraft({ ...draft, brief: e.target.value.slice(0, 80) })} placeholder="帳號簡介（別人看到的）" className={field} />
            <textarea value={draft.purpose} onChange={e => setDraft({ ...draft, purpose: e.target.value.slice(0, 200) })} placeholder="開這個小號的真實理由（只有 TA 自己知道）" rows={2} className={`${field} resize-none`} />
            <input value={draft.appearance} onChange={e => setDraft({ ...draft, appearance: e.target.value.slice(0, 200) })} placeholder="頭像要畫什麼（可留空）" className={field} />
            <input value={draft.greeting || ''} onChange={e => setDraft({ ...draft, greeting: e.target.value.slice(0, 120) })} placeholder="加你好友時的招呼（留空＝先不來加你）" className={field} />
            {!addsOn && draft.greeting?.trim() && <p className="text-[10px] text-amber-500 px-1">「陌生人與小號」關著：申請會先擱著，打開才會出現。</p>}
            <label className={`flex items-center gap-2 text-[11px] text-slate-500 ${imageReady ? '' : 'opacity-50'}`}>
                <input type="checkbox" checked={wantAvatar && imageReady} disabled={!imageReady} onChange={e => setWantAvatar(e.target.checked)} className="accent-violet-500" />
                順便畫頭像{imageReady ? '' : '（要先配好生圖 API）'}
            </label>
            {wantAvatar && imageReady && <ImageStylePicker config={apiConfig.imageGenConfig} feature="avatar" char={owner} value={stylePick} onChange={setStylePick} />}
            <div className="flex gap-2">
                <button onClick={think} disabled={busy} className="px-3 py-2 rounded-xl bg-white text-xs font-bold text-violet-600 shadow-sm disabled:opacity-50">AI 幫我想</button>
                <button onClick={onCancel} disabled={busy} className="px-3 py-2 rounded-xl bg-white text-xs font-bold text-slate-400 shadow-sm">取消</button>
                <button onClick={create} disabled={busy || !draft.name.trim()} className="flex-1 py-2 rounded-xl bg-violet-500 text-white text-xs font-bold disabled:opacity-50">{busy ? '處理中…' : '開這個小號'}</button>
            </div>
        </div>
    );
};

export default AltDraftForm;
