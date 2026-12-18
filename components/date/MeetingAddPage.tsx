import React, { useState } from 'react';
import type { CharacterGroup, CharacterProfile } from '../../types';
import type { JoinCandidate } from '../../utils/companionToStory';
import { MeetingCandidateList, MeetingPeopleShell } from './MeetingPeoplePicker';

/** 加人頁交給見面那頭的 */
export interface MeetingAddRequest {
    ids: string[];
    /** 怎麼來的（一句，可以空） */
    how: string;
    /** 加完當場接著寫一段 TA 到場（按「繼續」那樣讓 TA 們先動） */
    write: boolean;
}

/**
 * 見面中加人（plans/meeting-merge.md 第 6 節，取代以前的「轉成劇情」）：誰加進來、怎麼來的。
 * 加進來的人從下一段起在場；下一段先交代 TA 怎麼出現（meetingArrivalNote），可以當場讓 AI 寫，也可以等你先開口。
 */
const MeetingAddPage: React.FC<{
    host: CharacterProfile;
    /** 名單上已經有的人不列（先離開的人點頂端頭像請回來） */
    candidates: JoinCandidate[];
    groups: CharacterGroup[];
    busy: boolean;
    onCancel: () => void;
    onAdd: (request: MeetingAddRequest) => void;
}> = ({ host, candidates, groups, busy, onCancel, onAdd }) => {
    const [picked, setPicked] = useState<string[]>([]);
    const [how, setHow] = useState('');
    const toggle = (id: string) => setPicked(list => list.includes(id) ? list.filter(x => x !== id) : [...list, id]);
    const names = picked.flatMap(id => { const c = candidates.find(x => x.char.id === id)?.char; return c ? [c.name] : []; });
    const submit = (write: boolean) => {
        if (picked.length === 0 || busy) return;
        onAdd({ ids: picked, how: how.replace(/\s+/g, ' ').trim().slice(0, 80), write });
    };
    return (
        <MeetingPeopleShell
            title="加人"
            subtitle="有人加進來，這場見面接著走"
            onBack={() => { if (!busy) onCancel(); }}
            testId="meeting-add"
            ownBack={false}
            footer={<>
                {names.length > 0 && <div className="text-[11px] text-violet-600 truncate">{names.join('、')}</div>}
                <button type="button" onClick={() => submit(true)} disabled={picked.length === 0 || busy}
                    className="h-12 rounded-2xl bg-slate-800 text-white text-sm font-bold disabled:opacity-40" data-testid="meeting-add-write">
                    {busy ? '正在加進來…' : '加進來，接著寫 TA 到場'}
                </button>
                <button type="button" onClick={() => submit(false)} disabled={picked.length === 0 || busy}
                    className="h-11 rounded-2xl bg-slate-100 text-slate-600 text-sm font-bold disabled:opacity-40" data-testid="meeting-add-go">
                    先加進來，等我開口
                </button>
            </>}
        >
            <p className="text-[11px] leading-5 text-slate-500">加進來的人從下一段起在場，只知道自己在場以後的事（除非有人告訴 TA）。這場照舊掛在{host.name}的見面記錄上，加進來的人也會記得。頂端點頭像能請人先離開、再請回來。</p>
            <section>
                <div className="flex items-end justify-between gap-3">
                    <div className="text-sm font-semibold">誰加進來</div>
                </div>
                <div className="mt-3">
                    <MeetingCandidateList host={host} candidates={candidates} groups={groups} picked={picked} onToggle={toggle}
                        emptyText="能找來的人都已經在這場了。" />
                </div>
            </section>
            <section>
                <div className="text-sm font-semibold">怎麼來的</div>
                <p className="mt-1 text-[10px] text-slate-500">一句就好，可以留空，留空讓 AI 照情境想。</p>
                <input value={how} onChange={e => setHow(e.target.value)} maxLength={80} placeholder={`例如：剛好下班路過、${host.name}打電話叫來的`}
                    className="mt-3 w-full h-11 px-3 rounded-xl bg-white border border-slate-200 text-sm outline-none" data-testid="meeting-add-how" />
            </section>
        </MeetingPeopleShell>
    );
};

export default MeetingAddPage;
