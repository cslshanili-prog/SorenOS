/**
 * 羈絆（plans/bond.md、plans/bond-batch1.md）：一段關係的專屬空間。
 * 第 1 批：空間清單（我和 TA／他們之間）、「我們」首頁、路線設定、天數、此刻的我們、建立空間。
 * 第 2 批：拾光分頁（時間線、片刻、記憶的編輯刪除，plans/bond-batch2.md）。心意、約定、珍藏之後陸續出現（還沒做的不顯示）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { MagnifyingGlass } from '@phosphor-icons/react';
import { useOS } from '../context/OSContext';
import { AppID, type BondEntry, type BondRecord, type BondSource, type CalendarEvent, type CharacterProfile } from '../types';
import { BondAvatar, BondHeader, BondStyle, BondSwitchContext, BondTabs, bondTabsFor, SectionLabel, type BondTab } from '../components/bond/bondUi';
import { BondOpenAskPage, BondSwitcherPage, BondWelcomePage } from '../components/bond/BondSpaceSwitcher';
import { closeBondSpace, deleteBondSpace, reopenBondSpace } from '../components/bond/spaceRun';
import { isBondClosed, isBondOpen, pickHomeSpace, readLastSpace, writeLastSpace } from '../utils/bond/openState';
import { BondHeartPage, mainBondIdOf, useHeartNotice, type HeartNotice, type HeartTab } from '../components/bond/BondHeartPage';
import { BondQuestionComposePage, BondQuestionPage } from '../components/bond/BondQuestionPages';
import { BondSlipComposePage, BondSlipPage } from '../components/bond/BondSlipPages';
import { BondPactPage, pactNeedsYou, type PactTab } from '../components/bond/BondPactPage';
import { BondHabitComposePage, BondHabitPage, BondMilestoneEditPage, BondPromiseComposePage, BondPromisePage, BondWishComposePage, BondWishPage } from '../components/bond/BondPactPages';
import { useBondEntries } from '../components/bond/useSpaceTimeline';
import { BondTreasurePage, useGiftFreshDot, type TreasureTab } from '../components/bond/BondTreasurePage';
import { BondGiftEditPage, BondGiftPage } from '../components/bond/BondGiftPages';
import { BondLetterComposePage, BondLetterPage, BondSpecialMomentPage } from '../components/bond/BondLetterPages';
import { askLetterReply } from '../components/bond/letterRun';
import { BondCapsuleComposePage, BondCapsulePage } from '../components/bond/BondCapsulePages';
import { BondAchievementsPage, BondLedgerPage, BondReviewPage } from '../components/bond/BondLedgerPages';
import { AffinityRecordsPage } from '../components/affinity/AffinityRecordsPage';
import { BondCustomCardPage, BondEventCardPage } from '../components/bond/BondEventCardPages';
import { BondOutputSettingsPage } from '../components/bond/BondOutputSettingsPage';
import { resolveOutputChars, resolveOutputSetting } from '../utils/bond/output';
import { bondIdForChar } from '../utils/bond/model';
import { BondMomentsPage } from '../components/bond/BondMomentsPage';
import { BondMomentToolsPage } from '../components/bond/BondMomentTools';
import { BondItemPage } from '../components/bond/BondItemPage';
import { BondMemoryEditor, BondMomentEditor } from '../components/bond/BondMomentEditor';
import { useSpaceTimeline } from '../components/bond/useSpaceTimeline';
import { BondCollectPage } from '../components/bond/BondCollectPage';
import { BondPickPage } from '../components/bond/BondPickPage';
import { BondEssayComposePage } from '../components/bond/BondEssayComposePage';
import { BondEssayPage } from '../components/bond/BondEssayPage';
import { BondEssayEditor } from '../components/bond/BondEssayEditor';
import type { EssayMode } from '../utils/bond/essay';
import { bondEntryById } from '../utils/bond/entryRegistry';
import { lineArgFromKey, type BondCollectRequest } from '../utils/bond/collect';
import { BondSpacePage } from '../components/bond/BondSpacePage';
import { BondThemeRoot } from '../components/bond/bondTheme';
import { BondRoutePage } from '../components/bond/BondRoutePage';
import { BondDaysPage } from '../components/bond/BondDaysPage';
import { resolveSpace, type ResolvedSpace } from '../components/bond/space';
import { allRegisteredBonds, onBondRegistryChange } from '../utils/bond/registry';
import { pairBondId, parseBondId, personaBondId } from '../utils/bond/model';
import { bondOrBlank, ensureSpaceOpen, updateBond } from '../utils/bond/store';
import { withLineFields, lineFor, lineKey, lineView, lineMsgFields } from '../utils/chatLine';
import { globalPersonaKey, personaNameForKey, REAL_IDENTITY_PERSONA_ID } from '../utils/userPersona';
import { personaOptions } from '../utils/calendarView';
import { isOnStage } from '../utils/castRole';
import { loadCalendarEvents } from '../utils/calendarEvents';
import { spaceBirthdayEvents } from '../utils/calendarBirthdays';
import { appReturn, bondLaunch, mallLaunch, chatBondRefLaunch, chatJumpLaunch, dateJumpLaunch, dateOpenLaunch, memoryPalaceLaunch, pairChatLaunch } from '../utils/appLaunch';
import { resolveDateJump } from '../utils/meetingMirrorRun';
import { bondRefFromDiary, bondRefFromEssay, bondRefFromGift, bondRefFromLetter, bondRefFromCapsule, bondRefFromItem, bondRefFromPact, bondRefFromQuestion, bondRefFromSlip, type BondRefMeta } from '../utils/bond/bondRef';
import { characterLaunch } from '../utils/characterLaunch';
import { DB } from '../utils/db';
import { BondStoryRetractPage, BondStoryWritebackPage } from '../components/bond/BondStoryWritebackPage';
import { BondBackstoryPage } from '../components/bond/BondBackstoryPage';
import { BondAnniversaryPage } from '../components/bond/BondAnniversaryPage';
import {
    PairDiaryPage, PairGiftPage, PairHeartPage, PairLetterPage, PairLetterWritePage, PairPactEditPage, PairPactPage, PairQuestionNewPage, PairQuestionPage, PairTreasurePage,
} from '../components/bond/BondPairPages';
import type { StorySide } from '../utils/bond/storyExtract';
import { BondStoryComposePage, BondStoryEditPage, BondStoryListPage, BondStoryReadPage, PairStoryHome } from '../components/bond/BondStoryPages';
import { trackEvent } from '../utils/analytics';
import { runYearBack, YearBackContext, type YearBackPush } from '../components/yearReview/yearBack';

type Page =
    | { page: 'list' }
    | { page: 'space'; id: string; tab?: BondTab; heart?: HeartTab; pact?: PactTab; treasure?: TreasureTab }
    | { page: 'gift'; id: string; key: string; exitOnBack?: boolean }
    | { page: 'letter'; id: string; letterId: string; exitOnBack?: boolean }
    | { page: 'letter-write'; id: string; entryId?: string; replyTo?: string }
    | { page: 'special'; id: string; key: string }
    | { page: 'capsule'; id: string; capsuleId: string; exitOnBack?: boolean }
    | { page: 'capsule-seal'; id: string }
    | { page: 'gift-edit'; id: string; mode: 'given' | 'planned'; entryId?: string; fromWishId?: string; back?: { page: 'gift'; key: string } }
    | { page: 'wish'; id: string; entryId: string; exitOnBack?: boolean }
    | { page: 'wish-edit'; id: string; entryId?: string }
    | { page: 'promise'; id: string; entryId: string; exitOnBack?: boolean }
    | { page: 'promise-edit'; id: string; entryId?: string; fromWishId?: string }
    | { page: 'habit'; id: string; entryId: string; exitOnBack?: boolean }
    | { page: 'habit-edit'; id: string; entryId?: string }
    | { page: 'milestone-edit'; id: string; entryId?: string; from?: 'moments'; exitOnBack?: boolean }
    | { page: 'ledger'; id: string }
    | { page: 'achievements'; id: string }
    | { page: 'review'; id: string }
    | { page: 'feeling'; id: string }
    | { page: 'card'; id: string; key: string }
    | { page: 'card-new'; id: string }
    | { page: 'diary'; id: string; date?: string; from?: 'home'; exitOnBack?: boolean }
    | { page: 'question'; id: string; entryId: string; from?: 'home'; autoAsk?: boolean; exitOnBack?: boolean }
    | { page: 'question-new'; id: string }
    | { page: 'output'; id: string; from?: 'letter' }
    | { page: 'slip'; id: string; entryId: string; from?: 'home'; exitOnBack?: boolean }
    | { page: 'slip-edit'; id: string; entryId?: string; replyTo?: string }
    | { page: 'item'; id: string; key: string; exitOnBack?: boolean }
    | { page: 'moment-edit'; id: string; entryId?: string; key?: string }
    | { page: 'memory-edit'; id: string; memoryId: string; key: string }
    | { page: 'collect'; id: string; request: BondCollectRequest }
    | { page: 'pick'; id: string }
    | { page: 'moment-tools'; id: string }
    | { page: 'essay'; id: string; essayId: string; chosen?: boolean; key?: string; exitOnBack?: boolean }
    | { page: 'essay-write'; id: string; mode: EssayMode; key?: string; baseId?: string }
    | { page: 'essay-edit'; id: string; essayId: string; chosen?: boolean; key?: string }
    | { page: 'route'; id: string; from: 'space' | 'list' }
    | { page: 'days'; id: string }
    | { page: 'mine'; id: string }
    | { page: 'story'; id: string; entryId: string; exitOnBack?: boolean; askRewrite?: boolean }
    | { page: 'story-retract'; id: string; entryId: string; mode: 'delete' | 'rewrite' }
    | { page: 'story-write'; id: string }
    | { page: 'story-list'; id: string }
    | { page: 'story-edit'; id: string; entryId: string }
    | { page: 'story-writeback'; id: string; entryId: string }
    | { page: 'backstory'; id: string }
    | { page: 'anniversaries'; id: string }
    // 角色之間的心意、約定、珍藏（plans/bond-batch6.md 第 3 節）
    | { page: 'pair-diary'; id: string; entryId: string }
    | { page: 'pair-question'; id: string; entryId: string }
    | { page: 'pair-question-new'; id: string }
    | { page: 'pair-pact-edit'; id: string; entryId: string }
    | { page: 'pair-gift'; id: string; entryId: string }
    | { page: 'pair-letter'; id: string; entryId: string }
    | { page: 'pair-letter-write'; id: string; from: StorySide; replyToId?: string }
    | { page: 'create' }
    // 空間開了才有（plans/bond-open-spaces.md）：點名字開的切換頁、一個都沒開時的歡迎頁
    | { page: 'switcher'; from?: string }
    | { page: 'welcome' };

// 交換日記搬進羈絆（plans/bond-batch3.md 第 4 節）：日記頁還是原本那一份，嵌進來用
const JournalApp = React.lazy(() => import('./JournalApp'));

/** entry 'journal'：從桌面的「交換日記」圖示進來，直接開現在這個角色、這張身份卡的心意日記 */
/**
 * 外層掛淺色／深色（plans/bond-look.md），並接系統的返回（Android 返回手勢、瀏覽器的上一頁）：
 * 系統只有一格，這裡登記一次，裡面一層層用年度報告那套 yearBack 排隊；BondHeader 自己會排，
 * 按系統返回就等於按畫面上那顆返回。沒有頂欄的頁和蓋在上面的小視窗自己呼叫 useYearBack。
 */
const BondApp: React.FC<{ entry?: 'journal' }> = ({ entry }) => {
    const { theme, registerBackHandler } = useOS();
    const backStack = useRef<(() => boolean)[]>([]);
    const pushBack = useCallback<YearBackPush>(handler => {
        backStack.current = [...backStack.current, handler];
        return () => { backStack.current = backStack.current.filter(h => h !== handler); };
    }, []);
    useEffect(() => registerBackHandler(() => runYearBack(backStack.current)), [registerBackHandler]);
    return (
        <YearBackContext.Provider value={pushBack}>
            <BondThemeRoot osDark={theme?.darkMode}><BondAppInner entry={entry} /></BondThemeRoot>
        </YearBackContext.Provider>
    );
};

const BondAppInner: React.FC<{ entry?: 'journal' }> = ({ entry }) => {
    const { closeApp, openApp, characters, userProfileBase, apiConfig, addToast, updateLine, updateCharacter, memoryPalaceConfig, remoteVectorConfig, setActivePersonaId, setActiveCharacterId, activeCharacterId, activeLineFor, openGroupChat } = useOS();
    /** 進 App 直接到上次停留的那一對（還開著的）；一個都沒開就是歡迎頁 */
    const homeFor = (): Page => {
        const alive = new Set(characters.filter(c => !c.altOf).map(c => c.id));
        const open = allRegisteredBonds().filter(b => isBondOpen(b) && alive.has(b.charId) && (b.kind !== 'pair' || alive.has(b.otherCharId || '')));
        const id = pickHomeSpace(open, readLastSpace());
        return id ? { page: 'space', id } : { page: 'welcome' };
    };
    const [page, setPage] = useState<Page>(() => {
        // 先 peek、掛上後才 consume（跟行事曆同一招：開發模式重掛或 Suspense 重來時字條不會先被吃掉）
        const launch = bondLaunch.peek();
        if (!launch && entry === 'journal') {
            const raw = characters.find(c => c.id === activeCharacterId && !c.altOf);
            if (!raw) return homeFor();
            const view = lineView(withLineFields(userProfileBase, raw), activeLineFor(raw));
            return { page: 'space', id: bondIdForChar(view), tab: 'heart', heart: 'diary' };
        }
        if (!launch) return homeFor();
        if (launch.heart) {
            // 從聊天氣泡上的小卡開過來：返回就回聊天
            const exitOnBack = appReturn.pending(AppID.Bond);
            if (launch.questionId) return { page: 'question', id: launch.bondId, entryId: launch.questionId, exitOnBack };
            if (launch.slipId) return { page: 'slip', id: launch.bondId, entryId: launch.slipId, exitOnBack };
            if (launch.diaryDate) return { page: 'diary', id: launch.bondId, date: launch.diaryDate, exitOnBack };
            return { page: 'space', id: launch.bondId, tab: 'heart', heart: launch.heart };
        }
        if (launch.page === 'route') return { page: 'route', id: launch.bondId, from: 'list' };
        if (launch.page === 'anniversaries') return { page: 'anniversaries', id: launch.bondId };
        if (launch.page === 'collect' && launch.collect) return { page: 'collect', id: launch.bondId, request: launch.collect };
        // 從聊天氣泡上的小卡直接開到這一件：返回就回聊天（appReturn 由聊天登記）
        const exitOnBack = appReturn.pending(AppID.Bond);
        if (launch.pact) {
            const { kind, entryId } = launch.pact;
            if (kind === 'milestone') return { page: 'milestone-edit', id: launch.bondId, entryId, exitOnBack };
            if (kind === 'wish') return { page: 'wish', id: launch.bondId, entryId, exitOnBack };
            if (kind === 'promise') return { page: 'promise', id: launch.bondId, entryId, exitOnBack };
            return { page: 'habit', id: launch.bondId, entryId, exitOnBack };
        }
        if (launch.giftKey) return { page: 'gift', id: launch.bondId, key: launch.giftKey, exitOnBack };
        if (launch.letterId) return { page: 'letter', id: launch.bondId, letterId: launch.letterId, exitOnBack };
        if (launch.capsuleId) return { page: 'capsule', id: launch.bondId, capsuleId: launch.capsuleId, exitOnBack };
        if (launch.essayId) return { page: 'essay', id: launch.bondId, essayId: launch.essayId, exitOnBack };
        if (launch.itemKey) return { page: 'item', id: launch.bondId, key: launch.itemKey, exitOnBack };
        if (launch.page === 'moments') return { page: 'space', id: launch.bondId, tab: 'moments' };
        return { page: 'space', id: launch.bondId };
    });
    useEffect(() => { bondLaunch.consume(); }, []);
    const [tab, setTab] = useState<'persona' | 'pair'>(() => ('id' in page && typeof page.id === 'string' && page.id.startsWith('pair~') ? 'pair' : 'persona'));
    const [bonds, setBonds] = useState<BondRecord[]>(() => allRegisteredBonds());
    const [events, setEvents] = useState<CalendarEvent[]>([]);
    // 子頁存了東西回來時重新算一次空間（BondRecord 存在登記表裡）
    const [version, setVersion] = useState(0);

    useEffect(() => onBondRegistryChange(() => { setBonds(allRegisteredBonds()); setVersion(v => v + 1); }), []);
    useEffect(() => {
        loadCalendarEvents().then(setEvents).catch(() => setEvents([]));
    }, []);

    const chars = useMemo(() => characters.filter(c => !c.altOf).map(c => withLineFields(userProfileBase, c)), [characters, userProfileBase]);
    const savedIds = useMemo(() => new Set(bonds.map(b => b.id)), [bonds]);
    const space = useCallback((id: string): ResolvedSpace | null => resolveSpace(id, chars, userProfileBase, x => savedIds.has(x)),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [chars, userProfileBase, savedIds, version]);

    // 空間的首頁就是羈絆的首頁：左上角是關閉（從聊天跳來的會回聊天）
    const back = closeApp;
    const goHome = () => setPage(homeFor());
    // 記住停留在哪一對；一個都沒開時有新開的就直接過去
    useEffect(() => {
        if (page.page === 'space' && isBondOpen(bondOrBlank(page.id))) writeLastSpace(page.id);
        if (page.page === 'list' || (page.page === 'welcome' && homeFor().page === 'space')) setPage(homeFor());
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page, bonds]);
    /** 開一個空間（你按的）：身份卡 × 角色第一次開時私聊補一則小字 */
    const openFresh = async (id: string): Promise<boolean> => {
        const { opened } = await ensureSpaceOpen(id, 'user');
        const parsed = parseBondId(id);
        if (opened && parsed?.kind === 'persona') {
            const c = chars.find(x => x.id === parsed.charId);
            if (c) {
                const view = lineView(c, lineFor(c, parsed.personaKey || c.primaryPersonaKey));
                await DB.saveMessage({ ...lineMsgFields(view), role: 'system', type: 'text', content: '[系統: 你建了你們的羈絆空間]', timestamp: Date.now() } as any).catch(() => {});
            }
        }
        if (opened) trackEvent('建立羁绊空间', { 类型: parsed?.kind === 'pair' ? '角色之间' : '我和角色' });
        return opened;
    };

    /**
     * 點來源跳回當時那則（plans/bond-batch2.md 6.1）。私聊、見面要先切到那條線的身份卡（線跟著「現在的我」走），
     * 角色私聊直接開那頁；按返回回到羈絆的這件事。原訊息已刪就不跳。
     */
    const openSource = async (spaceId: string, itemKey: string | undefined, source: BondSource) => {
        if (source.type === 'group') {
            // 拾光片段從群聊來的：開那個群（群聊不支援跳到某一則，開在最新的地方）
            const backHere = () => { bondLaunch.request(itemKey ? { bondId: spaceId, itemKey } : { bondId: spaceId }); openApp(AppID.Bond); };
            if (!(await DB.getGroups().catch(() => [])).some(g => g.id === source.groupId)) { addToast('這個群已經不在了', 'info'); return; }
            trackEvent('从拾光跳回原文', { 来源: '群聊' });
            appReturn.set(AppID.GroupChat, backHere);
            openGroupChat(source.groupId);
            return;
        }
        if (source.type !== 'message' && source.type !== 'date') return;
        const firstId = source.messageIds[0];
        if (!firstId || !(await DB.getMessageById(firstId).catch(() => null))) { addToast('原訊息已經刪掉了，這裡留著收存時的原文', 'info'); return; }
        const backHere = () => { bondLaunch.request(itemKey ? { bondId: spaceId, itemKey } : { bondId: spaceId }); openApp(AppID.Bond); };
        if (source.type === 'message' && source.lineId.startsWith('pair~')) {
            trackEvent('从拾光跳回原文', { 来源: '角色私聊' });
            pairChatLaunch.request({ pairId: source.lineId, messageId: firstId });
            appReturn.set(AppID.ChatHub, backHere);
            openApp(AppID.ChatHub);
            return;
        }
        const line = source.type === 'message' ? lineArgFromKey(source.lineId) : null;
        // 見面：多人見面在這條線上的副本改跳主角那場的正本，身份卡照那場（plans/meeting-merge.md）
        const dateJump = source.type === 'date' ? await resolveDateJump({ charId: source.charId, messageId: firstId, storyId: source.storyId }) : null;
        const charId = source.type === 'message' ? (typeof line === 'string' ? line : line!.charId) : dateJump!.charId;
        const raw = characters.find(c => c.id === charId);
        if (!raw) { addToast('這個角色已經不在了', 'info'); return; }
        // 這條線的身份卡：非主線看 lineId；見面照那場掛的卡；主線用空間的卡
        const parsed = parseBondId(spaceId);
        const linePersona = (line && typeof line !== 'string' ? line.personaKey : undefined)
            || dateJump?.personaKey
            || (parsed?.kind === 'persona' ? parsed.personaKey : undefined)
            || raw.primaryPersonaKey;
        if (linePersona && linePersona !== globalPersonaKey(userProfileBase)) {
            await setActivePersonaId(linePersona === REAL_IDENTITY_PERSONA_ID ? undefined : linePersona);
            addToast(`切到「${personaNameForKey(userProfileBase, linePersona)}」這張身份卡`, 'info');
        }
        setActiveCharacterId(charId);
        if (source.type === 'date') {
            trackEvent('从拾光跳回原文', { 来源: '见面' });
            dateJumpLaunch.request({ charId, storyId: dateJump?.storyId || source.storyId, messageId: dateJump?.messageId ?? firstId });
            appReturn.set(AppID.Date, backHere);
            openApp(AppID.Date);
            return;
        }
        trackEvent('从拾光跳回原文', { 来源: '私聊' });
        chatJumpLaunch.request({ charId, messageId: firstId });
        appReturn.set(AppID.Chat, backHere);
        openApp(AppID.Chat);
    };

    /**
     * 帶去聊聊（6.2）：開這條線的私聊（不是現在的身份卡就先切過去），輸入框上方掛著這張卡；
     * 按返回回到羈絆的這件事。
     */
    const bringToChat = async (spaceId: string, ref: BondRefMeta, back: () => void) => {
        const parsed = parseBondId(spaceId);
        if (parsed?.kind !== 'persona') return;
        const raw = characters.find(c => c.id === parsed.charId);
        if (!raw) { addToast('這個角色已經不在了', 'info'); return; }
        const linePersona = parsed.personaKey || raw.primaryPersonaKey;
        if (linePersona && linePersona !== globalPersonaKey(userProfileBase)) {
            await setActivePersonaId(linePersona === REAL_IDENTITY_PERSONA_ID ? undefined : linePersona);
            addToast(`切到「${personaNameForKey(userProfileBase, linePersona)}」這張身份卡`, 'info');
        }
        setActiveCharacterId(raw.id);
        chatBondRefLaunch.request({ charId: raw.id, ref });
        appReturn.set(AppID.Chat, back);
        openApp(AppID.Chat);
    };

    /** 開這條線的私聊或見面（不是現在的身份卡就先切過去）；按返回回到羈絆 */
    const openLineApp = async (spaceId: string, app: AppID, back: () => void) => {
        const parsed = parseBondId(spaceId);
        if (parsed?.kind !== 'persona') return;
        const raw = characters.find(c => c.id === parsed.charId);
        if (!raw) { addToast('這個角色已經不在了', 'info'); return; }
        const linePersona = parsed.personaKey || raw.primaryPersonaKey;
        if (linePersona && linePersona !== globalPersonaKey(userProfileBase)) {
            await setActivePersonaId(linePersona === REAL_IDENTITY_PERSONA_ID ? undefined : linePersona);
            addToast(`切到「${personaNameForKey(userProfileBase, linePersona)}」這張身份卡`, 'info');
        }
        setActiveCharacterId(raw.id);
        // 見面直接進這個角色，不停在選人頁（羈絆第 4 批留下的小事）
        if (app === AppID.Date) dateOpenLaunch.request({ charId: raw.id });
        appReturn.set(app, back);
        openApp(app);
    };

    /** 記憶：開神經鏈接那個角色的記憶分頁，或直接進他的記憶宮殿（6.1）；按返回回到這件事 */
    const openMemory = (spaceId: string, itemKey: string, charId: string, where: 'link' | 'palace') => {
        if (!characters.some(c => c.id === charId)) { addToast('這個角色已經不在了', 'info'); return; }
        const backHere = () => { bondLaunch.request({ bondId: spaceId, itemKey }); openApp(AppID.Bond); };
        trackEvent('从拾光跳回原文', { 来源: '记忆' });
        setActiveCharacterId(charId);
        if (where === 'palace') {
            memoryPalaceLaunch.request({ charId });
            appReturn.set(AppID.MemoryPalace, backHere);
            openApp(AppID.MemoryPalace);
            return;
        }
        characterLaunch.request({ charId, detailTab: 'memory', backToCaller: true });
        appReturn.set(AppID.Character, backHere);
        openApp(AppID.Character);
    };

    if (page.page === 'space' || page.page === 'route' || page.page === 'days' || page.page === 'mine'
        || page.page === 'item' || page.page === 'moment-edit' || page.page === 'memory-edit' || page.page === 'collect' || page.page === 'pick' || page.page === 'moment-tools'
        || page.page === 'essay' || page.page === 'essay-write' || page.page === 'essay-edit'
        || page.page === 'diary' || page.page === 'question' || page.page === 'question-new' || page.page === 'slip' || page.page === 'slip-edit' || page.page === 'output'
        || page.page === 'wish' || page.page === 'wish-edit' || page.page === 'promise' || page.page === 'promise-edit'
        || page.page === 'habit' || page.page === 'habit-edit' || page.page === 'milestone-edit'
        || page.page === 'ledger' || page.page === 'achievements' || page.page === 'review' || page.page === 'feeling' || page.page === 'card' || page.page === 'card-new'
        || page.page === 'gift' || page.page === 'gift-edit' || page.page === 'letter' || page.page === 'letter-write' || page.page === 'special' || page.page === 'capsule' || page.page === 'capsule-seal'
        || page.page === 'story' || page.page === 'story-write' || page.page === 'story-list' || page.page === 'story-edit' || page.page === 'story-writeback' || page.page === 'story-retract' || page.page === 'backstory' || page.page === 'anniversaries'
        || page.page === 'pair-diary' || page.page === 'pair-question' || page.page === 'pair-question-new' || page.page === 'pair-pact-edit'
        || page.page === 'pair-gift' || page.page === 'pair-letter' || page.page === 'pair-letter-write') {
        const s = space(page.id);
        if (!s) {
            return (
                <div className="h-full w-full flex flex-col bond-root">
                    <BondStyle />
                    <BondHeader title="羈絆" onBack={goHome} />
                    <div className="flex-1 grid place-items-center text-[13px] text-[var(--bond-muted)]">這段關係裡的人不在了。</div>
                </div>
            );
        }
        // 沒開（或收起了）的空間：從角色名片、聊天設定點進來時，先問要不要開
        if (page.page === 'space' && !isBondOpen(s.bond)) {
            const wasClosed = isBondClosed(s.bond);
            return (
                <div className="h-full w-full relative bond-root overflow-hidden">
                    <BondStyle />
                    <BondOpenAskPage space={s} onBack={closeApp} onOpen={async () => {
                        if (wasClosed) { await reopenBondSpace(s); setPage({ page: 'space', id: s.id }); return; }
                        await openFresh(s.id);
                        setPage({ page: 'route', id: s.id, from: 'list' });
                    }} />
                </div>
            );
        }
        // 這段關係兩邊的生日，跟行事曆的紀念日一起排（不存，照角色卡／身份卡現算；plans/profile-basics.md）
        const spaceEvents = [...events, ...spaceBirthdayEvents(s.kind === 'pair'
            ? { chars: [s.char, ...(s.other ? [s.other] : [])] }
            : { chars: [s.char], persona: { key: s.personaKey || REAL_IDENTITY_PERSONA_ID, name: s.leftName, birthday: s.user?.birthday } })];
        const toSpace = () => setPage({ page: 'space', id: page.id });
        const toMoments = () => setPage({ page: 'space', id: page.id, tab: 'moments' });
        // 時間線上的里程碑開里程碑頁（plans/bond-batch4.md 1.5），其他照舊開這件事
        const openItem = (key: string) => {
            const ms = key.startsWith('e:') ? bondEntryById(key.slice(2)) : undefined;
            setPage(ms?.kind === 'milestone' ? { page: 'milestone-edit', id: page.id, entryId: ms.id, from: 'moments' } : { page: 'item', id: page.id, key });
        };
        const openEssay = (essayId: string, extra?: { chosen?: boolean; key?: string }) => setPage({ page: 'essay', id: page.id, essayId, ...extra });
        const tabBar = (current: BondTab) => <HeartTabs space={s} value={current} onChange={t => setPage({ page: 'space', id: page.id, tab: t })} />;
        const toHeart = (heart: HeartTab) => setPage({ page: 'space', id: page.id, tab: 'heart', heart });
        const toHome = () => setPage({ page: 'space', id: page.id });
        const toPact = (pact: PactTab) => setPage({ page: 'space', id: page.id, tab: 'pact', pact });
        const toGifts = () => setPage({ page: 'space', id: page.id, tab: 'treasure', treasure: 'gift' });
        const toLetters = () => setPage({ page: 'space', id: page.id, tab: 'treasure', treasure: 'letter' });
        const toCapsules = () => setPage({ page: 'space', id: page.id, tab: 'treasure', treasure: 'capsule' });
        // 願望、約定、默契、里程碑帶去聊聊（plans/bond-batch4.md 4e）：回來開同一張
        const bringPact = s.kind === 'persona' ? (e: BondEntry) => {
            const ref = bondRefFromPact(s.id, e, { user: s.leftName, char: s.rightName });
            if (!ref) { addToast('這張還不能帶（草稿只有你看得到）', 'info'); return; }
            const kind = ref.kind as 'wish' | 'promise' | 'habit' | 'milestone';
            void bringToChat(s.id, ref, () => { bondLaunch.request({ bondId: s.id, pact: { kind, entryId: e.id } }); openApp(AppID.Bond); });
        } : undefined;
        const openNotice = (n: HeartNotice) => {
            if (n.kind === 'slip') setPage({ page: 'slip', id: s.id, entryId: n.id, from: 'home' });
            else if (n.kind === 'question') setPage({ page: 'question', id: s.id, entryId: n.id, from: 'home' });
            else setPage({ page: 'diary', id: s.id, date: n.date, from: 'home' });
        };
        const diarySetting = resolveOutputSetting(s.bond, 'diary');
        return (
            <BondSwitchContext.Provider value={page.page === 'space' ? { title: s.kind === 'pair' ? `${s.leftName}與${s.rightName}` : `你與${s.rightName}`, onSwitch: () => setPage({ page: 'switcher', from: s.id }) } : undefined}>
            <div className="h-full w-full relative bond-root overflow-hidden">
                <BondStyle />
                {page.page === 'space' && page.tab === 'moments' && (
                    <BondMomentsPage space={s} characters={chars} apiConfig={apiConfig} tabBar={tabBar('moments')} onBack={back}
                        onOpenItem={openItem} onOpenTools={() => setPage({ page: 'moment-tools', id: s.id })}
                        onOpenEssay={essayId => openEssay(essayId)}
                        onChooseEssay={() => setPage({ page: 'essay-write', id: s.id, mode: 'choose' })} />
                )}
                {page.page === 'moment-tools' && (
                    <BondMomentToolsPage space={s} apiConfig={apiConfig} onBack={toMoments} addToast={addToast}
                        onNewMoment={() => setPage({ page: 'moment-edit', id: s.id })}
                        onPick={s.kind === 'persona' ? () => setPage({ page: 'pick', id: s.id }) : undefined} />
                )}
                {page.page === 'pick' && (
                    <BondPickPage space={s} characters={chars} apiConfig={apiConfig} onBack={toMoments}
                        onSaved={() => toMoments()} addToast={addToast} />
                )}
                {page.page === 'item' && (
                    <BondItemPage space={s} itemKey={page.key} characters={chars} onBack={page.exitOnBack ? closeApp : toMoments}
                        onOpenSource={src => void openSource(s.id, page.key, src)}
                        onOpenStory={s.kind === 'pair' ? entryId => setPage({ page: 'story', id: s.id, entryId }) : undefined}
                        onOpenMemory={(charId, where) => openMemory(s.id, page.key, charId, where)}
                        onEditMoment={entryId => setPage({ page: 'moment-edit', id: s.id, entryId, key: page.key })}
                        onEditMemory={memoryId => setPage({ page: 'memory-edit', id: s.id, memoryId, key: page.key })}
                        onOpenEssay={essayId => openEssay(essayId, { key: page.key })}
                        onWriteEssay={() => setPage({ page: 'essay-write', id: s.id, mode: 'event', key: page.key })}
                        onBringToChat={s.kind === 'persona' ? item => void bringToChat(s.id, bondRefFromItem(s.id, item), () => { bondLaunch.request({ bondId: s.id, itemKey: item.key }); openApp(AppID.Bond); }) : undefined}
                        updateCharacter={updateCharacter} addToast={addToast} />
                )}
                {page.page === 'essay-write' && (
                    <BondEssayComposePage space={s} characters={chars} apiConfig={apiConfig} mode={page.mode} itemKey={page.key} baseId={page.baseId}
                        onBack={page.baseId ? () => openEssay(page.baseId!) : page.key ? () => openItem(page.key!) : toMoments}
                        onDone={essayId => openEssay(essayId, { chosen: page.mode === 'choose', key: page.key })} addToast={addToast} />
                )}
                {page.page === 'essay' && (
                    <BondEssayPage space={s} characters={chars} apiConfig={apiConfig} essayId={page.essayId} chosen={page.chosen}
                        onBack={page.exitOnBack ? closeApp : page.key ? () => openItem(page.key!) : toMoments}
                        onOpenItem={openItem}
                        onEdit={essayId => setPage({ page: 'essay-edit', id: s.id, essayId, chosen: page.chosen, key: page.key })}
                        onAfterword={baseId => setPage({ page: 'essay-write', id: s.id, mode: 'afterword', baseId, key: page.key })}
                        onBringToChat={s.kind === 'persona' ? essayId => {
                            const essay = bondEntryById(essayId);
                            if (!essay) return;
                            void bringToChat(s.id, bondRefFromEssay(s.id, essay, chars.find(c => c.id === essay.author)?.name),
                                () => { bondLaunch.request({ bondId: s.id, essayId }); openApp(AppID.Bond); });
                        } : undefined}
                        addToast={addToast} />
                )}
                {page.page === 'essay-edit' && (
                    <BondEssayEditor essayId={page.essayId}
                        authorName={chars.find(c => c.id === bondEntryById(page.essayId)?.author)?.name || s.rightName}
                        onBack={() => setPage({ page: 'essay', id: s.id, essayId: page.essayId, chosen: page.chosen, key: page.key })} addToast={addToast} />
                )}
                {page.page === 'moment-edit' && (
                    <BondMomentEditor space={s} entryId={page.entryId}
                        onBack={page.key ? () => openItem(page.key!) : toMoments}
                        onSaved={entry => openItem(`e:${entry.id}`)} addToast={addToast} />
                )}
                {page.page === 'collect' && (
                    // 從聊天帶過來的：存好或取消都回原本的聊天（appReturn 由聊天那頭登記，closeApp 會帶回去）
                    <BondCollectPage space={s} request={page.request} characters={chars} apiConfig={apiConfig}
                        onDone={() => closeApp()} addToast={addToast} />
                )}
                {page.page === 'memory-edit' && (
                    <MemoryEditRoute space={s} chars={chars} memoryId={page.memoryId} itemKey={page.key}
                        embedding={memoryPalaceConfig.embedding} remote={remoteVectorConfig}
                        updateCharacter={updateCharacter} onBack={() => openItem(page.key)} addToast={addToast} />
                )}
                {page.page === 'space' && page.tab === 'heart' && s.kind === 'persona' && (
                    <BondHeartPage space={s} characters={chars} apiConfig={apiConfig} tabBar={tabBar('heart')}
                        heart={page.heart || 'diary'} onHeart={toHeart} onBack={back}
                        onOpenDiary={date => setPage({ page: 'diary', id: s.id, date: date || s.todayKey })}
                        onOpenQuestion={entryId => setPage({ page: 'question', id: s.id, entryId })}
                        onNewQuestion={() => setPage({ page: 'question-new', id: s.id })}
                        onOpenSlip={entryId => setPage({ page: 'slip', id: s.id, entryId })}
                        onNewSlip={() => setPage({ page: 'slip-edit', id: s.id })}
                        onOpenSettings={() => setPage({ page: 'output', id: s.id })}
                        addToast={addToast} />
                )}
                {page.page === 'diary' && s.kind === 'persona' && s.view && s.user && (
                    <div className="absolute inset-0 z-10">
                        <React.Suspense fallback={<div className="h-full grid place-items-center text-[13px] text-[var(--bond-muted)]">翻開日記本…</div>}>
                            <JournalApp embed={{
                                char: s.view, user: s.user, bondId: s.id, mainBondId: mainBondIdOf(s), today: s.todayKey,
                                initialDate: page.date, syncToChat: diarySetting.syncToChat, chars: resolveOutputChars(s.bond, 'diary'), style: diarySetting.style,
                                onBack: () => (page.exitOnBack ? closeApp() : page.from === 'home' ? toHome() : toHeart('diary')),
                                onBringToChat: (d, side) => {
                                    const ref = bondRefFromDiary(s.id, d, side, side === 'user' ? s.leftName : s.rightName);
                                    if (ref) void bringToChat(s.id, ref, () => { bondLaunch.request({ bondId: s.id, heart: 'diary', diaryDate: d.date }); openApp(AppID.Bond); });
                                },
                            }} />
                        </React.Suspense>
                    </div>
                )}
                {page.page === 'question' && (
                    <BondQuestionPage key={page.entryId} space={s} apiConfig={apiConfig} entryId={page.entryId} autoAsk={page.autoAsk}
                        onBringToChat={e => {
                            const ref = bondRefFromQuestion(s.id, e, { user: s.leftName, char: s.rightName });
                            if (ref) void bringToChat(s.id, ref, () => { bondLaunch.request({ bondId: s.id, heart: 'question', questionId: e.id }); openApp(AppID.Bond); });
                        }}
                        onBack={() => (page.exitOnBack ? closeApp() : page.from === 'home' ? toHome() : toHeart('question'))} addToast={addToast} />
                )}
                {page.page === 'output' && s.kind === 'persona' && (
                    <BondOutputSettingsPage key={`${s.id}-${version}`} space={s} apiConfig={apiConfig} onBack={() => (page.from === 'letter' ? toLetters() : toHeart('diary'))} addToast={addToast} />
                )}
                {page.page === 'question-new' && (
                    <BondQuestionComposePage space={s} apiConfig={apiConfig} onBack={() => toHeart('question')}
                        onDone={(entryId, sealed) => setPage({ page: 'question', id: s.id, entryId, autoAsk: sealed })} addToast={addToast} />
                )}
                {page.page === 'slip' && (
                    <BondSlipPage space={s} apiConfig={apiConfig} entryId={page.entryId}
                        onBack={() => (page.exitOnBack ? closeApp() : page.from === 'home' ? toHome() : toHeart('note'))}
                        onReply={replyTo => setPage({ page: 'slip-edit', id: s.id, replyTo })}
                        onEditDraft={entryId => setPage({ page: 'slip-edit', id: s.id, entryId })}
                        onBringToChat={root => {
                            const ref = bondRefFromSlip(s.id, root, root.id, root.author === 'user' ? s.leftName : s.rightName);
                            if (ref) void bringToChat(s.id, ref, () => { bondLaunch.request({ bondId: s.id, heart: 'note', slipId: root.id }); openApp(AppID.Bond); });
                        }}
                        addToast={addToast} />
                )}
                {page.page === 'slip-edit' && (
                    <BondSlipComposePage space={s} entryId={page.entryId} replyTo={page.replyTo}
                        onBack={() => (page.replyTo ? setPage({ page: 'slip', id: s.id, entryId: page.replyTo }) : toHeart('note'))}
                        onDone={rootId => setPage({ page: 'slip', id: s.id, entryId: rootId })} addToast={addToast} />
                )}
                {page.page === 'space' && page.tab === 'pact' && s.kind === 'persona' && (
                    <BondPactPage space={s} tabBar={tabBar('pact')} header={<BondHeader title={s.rightName} onBack={back} />}
                        pact={page.pact || 'wish'} onPact={toPact}
                        onOpenWish={entryId => setPage({ page: 'wish', id: s.id, entryId })} onNewWish={() => setPage({ page: 'wish-edit', id: s.id })}
                        onOpenPromise={entryId => setPage({ page: 'promise', id: s.id, entryId })} onNewPromise={() => setPage({ page: 'promise-edit', id: s.id })}
                        onOpenHabit={entryId => setPage({ page: 'habit', id: s.id, entryId })} onNewHabit={() => setPage({ page: 'habit-edit', id: s.id })}
                        onOpenMilestone={entryId => setPage({ page: 'milestone-edit', id: s.id, entryId })} onNewMilestone={() => setPage({ page: 'milestone-edit', id: s.id })}
                        onOpenLedger={() => setPage({ page: 'ledger', id: s.id })} onOpenAchievements={() => setPage({ page: 'achievements', id: s.id })}
                        onOpenReview={() => setPage({ page: 'review', id: s.id })}
                        onOpenCard={key => setPage({ page: 'card', id: s.id, key })} onNewCard={() => setPage({ page: 'card-new', id: s.id })} />
                )}
                {page.page === 'space' && page.tab === 'treasure' && s.kind === 'persona' && (
                    <BondTreasurePage space={s} tabBar={tabBar('treasure')} header={<BondHeader title={s.rightName} onBack={back} />}
                        tab={page.treasure || 'gift'} onTab={t => setPage({ page: 'space', id: s.id, tab: 'treasure', treasure: t })}
                        onOpenGift={key => setPage({ page: 'gift', id: s.id, key })}
                        onNewGift={mode => setPage({ page: 'gift-edit', id: s.id, mode })}
                        onOpenLetter={letterId => setPage({ page: 'letter', id: s.id, letterId })}
                        onWriteLetter={() => setPage({ page: 'letter-write', id: s.id })}
                        onOpenSpecial={key => setPage({ page: 'special', id: s.id, key })}
                        onOpenLetterSettings={() => setPage({ page: 'output', id: s.id, from: 'letter' })}
                        onOpenCapsule={capsuleId => setPage({ page: 'capsule', id: s.id, capsuleId })}
                        onSealCapsule={() => setPage({ page: 'capsule-seal', id: s.id })} />
                )}
                {page.page === 'letter' && s.kind === 'persona' && (
                    <BondLetterPage key={page.letterId} space={s} letterId={page.letterId} addToast={addToast}
                        onBack={page.exitOnBack ? closeApp : toLetters}
                        onOpen={letterId => setPage({ page: 'letter', id: s.id, letterId })}
                        onReply={letterId => setPage({ page: 'letter-write', id: s.id, replyTo: letterId })}
                        onEditDraft={entryId => setPage({ page: 'letter-write', id: s.id, entryId })}
                        onAskReply={async e => {
                            const { reply, usedDefault } = await askLetterReply(s, e, apiConfig);
                            addToast(`${s.rightName}回信了`, 'success');
                            if (usedDefault) addToast('這次照 300～800 字寫；想調整，到「主動產出」的「信」設定篇幅', 'info');
                            setPage({ page: 'letter', id: s.id, letterId: reply.id });
                        }}
                        onBringToChat={e => {
                            const ref = bondRefFromLetter(s.id, e, { user: s.leftName, char: s.rightName });
                            if (!ref) { addToast('寄到了的信才能帶', 'info'); return; }
                            void bringToChat(s.id, ref, () => { bondLaunch.request({ bondId: s.id, letterId: e.id }); openApp(AppID.Bond); });
                        }} />
                )}
                {page.page === 'letter-write' && s.kind === 'persona' && (
                    <BondLetterComposePage key={page.entryId || page.replyTo || 'new'} space={s} entryId={page.entryId} replyTo={page.replyTo} addToast={addToast}
                        onBack={() => (page.replyTo ? setPage({ page: 'letter', id: s.id, letterId: page.replyTo }) : toLetters())}
                        onDone={letterId => setPage({ page: 'letter', id: s.id, letterId })} />
                )}
                {page.page === 'special' && s.kind === 'persona' && <BondSpecialMomentPage space={s} recordKey={page.key} onBack={toLetters} />}
                {page.page === 'capsule' && s.kind === 'persona' && (
                    <BondCapsulePage key={page.capsuleId} space={s} capsuleId={page.capsuleId} apiConfig={apiConfig} addToast={addToast}
                        onBack={page.exitOnBack ? closeApp : toCapsules}
                        onBringToChat={e => {
                            const ref = bondRefFromCapsule(s.id, e, { user: s.leftName, char: s.rightName });
                            if (!ref) { addToast('拆開了才能帶', 'info'); return; }
                            void bringToChat(s.id, ref, () => { bondLaunch.request({ bondId: s.id, capsuleId: e.id }); openApp(AppID.Bond); });
                        }} />
                )}
                {page.page === 'capsule-seal' && s.kind === 'persona' && (
                    <BondCapsuleComposePage space={s} apiConfig={apiConfig} events={spaceEvents} addToast={addToast}
                        onBack={toCapsules} onDone={capsuleId => setPage({ page: 'capsule', id: s.id, capsuleId })} />
                )}
                {page.page === 'gift' && s.kind === 'persona' && (
                    <BondGiftPage key={page.key} space={s} giftKey={page.key} apiConfig={apiConfig} addToast={addToast}
                        onBack={page.exitOnBack ? closeApp : toGifts}
                        onEdit={entryId => setPage({ page: 'gift-edit', id: s.id, mode: 'given', entryId, back: { page: 'gift', key: page.key } })}
                        onOpenSource={src => void openSource(s.id, undefined, src)}
                        onBringToChat={v => {
                            const ref = bondRefFromGift(s.id, v, { user: s.leftName, char: s.rightName });
                            if (!ref) { addToast('打算送的還不能帶（TA 還不知道）', 'info'); return; }
                            void bringToChat(s.id, ref, () => { bondLaunch.request({ bondId: s.id, giftKey: v.key }); openApp(AppID.Bond); });
                        }}
                        onGoBuy={v => {
                            const g = v.entry?.gift;
                            const note = v.entry && v.entry.text && v.entry.text !== v.title ? v.entry.text : undefined;
                            mallLaunch.request({ recipientCharId: s.char.id, lineKey: lineKey(lineFor(s.char, s.personaKey)), productName: g?.productName || v.title, ...(note ? { note } : {}) });
                            appReturn.set(AppID.Mall, () => { bondLaunch.request({ bondId: s.id, giftKey: v.key }); openApp(AppID.Bond); });
                            openApp(AppID.Mall);
                        }} />
                )}
                {page.page === 'gift-edit' && s.kind === 'persona' && (
                    <BondGiftEditPage key={page.entryId || page.mode} space={s} entryId={page.entryId} mode={page.mode}
                        fromWish={page.fromWishId ? bondEntryById(page.fromWishId) : undefined} events={spaceEvents} addToast={addToast}
                        onBack={() => (page.back ? setPage({ page: 'gift', id: s.id, key: page.back.key }) : page.fromWishId ? setPage({ page: 'wish', id: s.id, entryId: page.fromWishId }) : toGifts())}
                        onDone={key => setPage({ page: 'gift', id: s.id, key })} />
                )}
                {page.page === 'card' && (
                    <BondEventCardPage key={page.key} space={s} characters={chars} apiConfig={apiConfig} cardKey={page.key} addToast={addToast}
                        onBack={() => toPact('milestone')} onOpenFeeling={() => { setPage({ page: 'feeling', id: s.id }); trackEvent('打开好感度纪录页', { 来源: '羁绊' }); }}
                        onGoChat={() => void openLineApp(s.id, AppID.Chat, () => { bondLaunch.request({ bondId: s.id }); openApp(AppID.Bond); })}
                        onGoDate={scenario => {
                            if (scenario && s.view) updateLine(s.view, { dateScenario: scenario });
                            void openLineApp(s.id, AppID.Date, () => { bondLaunch.request({ bondId: s.id }); openApp(AppID.Bond); });
                        }} />
                )}
                {page.page === 'card-new' && <BondCustomCardPage space={s} onBack={() => toPact('milestone')} onDone={key => setPage({ page: 'card', id: s.id, key })} />}
                {page.page === 'feeling' && s.kind === 'persona' && <AffinityRecordsPage char={s.view || s.char} otherName={s.user?.name || s.leftName || '你'} onClose={toHome} from="bond" />}
                {page.page === 'ledger' && <BondLedgerPage space={s} onBack={() => toPact('milestone')} />}
                {page.page === 'achievements' && <BondAchievementsPage space={s} onBack={() => toPact('milestone')} />}
                {page.page === 'review' && (
                    <BondReviewPage key={`${s.id}-${version}`} space={s} apiConfig={apiConfig} onBack={() => toPact('milestone')}
                        onOpenRoute={() => setPage({ page: 'route', id: s.id, from: 'space' })} addToast={addToast} />
                )}
                {page.page === 'wish' && (
                    <BondWishPage onBringToChat={bringPact} key={page.entryId} space={s} characters={chars} apiConfig={apiConfig} entryId={page.entryId} onBack={page.exitOnBack ? closeApp : () => toPact('wish')}
                        onEdit={() => setPage({ page: 'wish-edit', id: s.id, entryId: page.entryId })}
                        onMakePromise={() => setPage({ page: 'promise-edit', id: s.id, fromWishId: page.entryId })}
                        onOpenPromise={entryId => setPage({ page: 'promise', id: s.id, entryId })}
                        onPlanGift={s.kind === 'persona' ? () => setPage({ page: 'gift-edit', id: s.id, mode: 'planned', fromWishId: page.entryId }) : undefined}
                        onOpenGift={s.kind === 'persona' ? key => setPage({ page: 'gift', id: s.id, key }) : undefined} addToast={addToast} />
                )}
                {page.page === 'wish-edit' && (
                    <BondWishComposePage space={s} entryId={page.entryId} addToast={addToast}
                        onBack={() => (page.entryId ? setPage({ page: 'wish', id: s.id, entryId: page.entryId }) : toPact('wish'))}
                        onDone={entryId => setPage({ page: 'wish', id: s.id, entryId })} />
                )}
                {page.page === 'promise' && (
                    <BondPromisePage onBringToChat={bringPact} key={page.entryId} space={s} apiConfig={apiConfig} entryId={page.entryId} onBack={page.exitOnBack ? closeApp : () => toPact('promise')}
                        onEdit={() => setPage({ page: 'promise-edit', id: s.id, entryId: page.entryId })}
                        onOpenWish={entryId => setPage({ page: 'wish', id: s.id, entryId })} addToast={addToast} />
                )}
                {page.page === 'promise-edit' && (
                    <BondPromiseComposePage space={s} entryId={page.entryId} fromWishId={page.fromWishId} addToast={addToast}
                        onBack={() => (page.entryId ? setPage({ page: 'promise', id: s.id, entryId: page.entryId }) : page.fromWishId ? setPage({ page: 'wish', id: s.id, entryId: page.fromWishId }) : toPact('promise'))}
                        onDone={entryId => setPage({ page: 'promise', id: s.id, entryId })} />
                )}
                {page.page === 'habit' && (
                    <BondHabitPage onBringToChat={bringPact} key={page.entryId} space={s} apiConfig={apiConfig} entryId={page.entryId} onBack={page.exitOnBack ? closeApp : () => toPact('habit')}
                        onEdit={() => setPage({ page: 'habit-edit', id: s.id, entryId: page.entryId })} addToast={addToast} />
                )}
                {page.page === 'habit-edit' && (
                    <BondHabitComposePage space={s} entryId={page.entryId} addToast={addToast}
                        onBack={() => (page.entryId ? setPage({ page: 'habit', id: s.id, entryId: page.entryId }) : toPact('habit'))}
                        onDone={entryId => setPage({ page: 'habit', id: s.id, entryId })} />
                )}
                {page.page === 'milestone-edit' && (
                    <BondMilestoneEditPage onBringToChat={bringPact} key={page.entryId || 'new'} space={s} entryId={page.entryId} onBack={page.exitOnBack ? closeApp : () => (page.from === 'moments' ? toMoments() : toPact('milestone'))} addToast={addToast} />
                )}
                {page.page === 'space' && page.tab !== 'moments' && !(page.tab === 'heart' || page.tab === 'pact' || page.tab === 'treasure') && (
                    <BondSpacePage key={`${s.id}-${version}`} space={s} characters={chars} events={spaceEvents} apiConfig={apiConfig}
                        tabBar={tabBar('us')} onOpenItem={openItem} onOpenNotice={openNotice}
                        onBack={back}
                        onOpenRoute={() => setPage({ page: 'route', id: s.id, from: 'space' })}
                        onOpenDays={() => setPage({ page: 'days', id: s.id })}
                        onEditMine={() => setPage({ page: 'mine', id: s.id })}
                        onOpenAnniversaries={() => setPage({ page: 'anniversaries', id: s.id })}
                        onOpenFeeling={s.kind === 'persona' ? () => { setPage({ page: 'feeling', id: s.id }); trackEvent('打开好感度纪录页', { 来源: '羁绊' }); } : undefined}
                        onOpenGift={s.kind === 'persona' ? key => setPage({ page: 'gift', id: s.id, key }) : undefined}
                        onOpenCapsule={s.kind === 'persona' ? capsuleId => setPage({ page: 'capsule', id: s.id, capsuleId }) : undefined}
                        onOpenSyncSource={p => {
                            if (p.evidence.messageIds?.length && p.evidence.lineId) void openSource(s.id, undefined, { type: 'message', lineId: p.evidence.lineId, messageIds: p.evidence.messageIds, snippet: p.text, at: p.at });
                            else if (p.evidence.memoryId) openMemory(s.id, '', s.char.id, 'link');
                        }}
                        onOpenPact={s.kind === 'persona' ? to => (to.promiseId ? setPage({ page: 'promise', id: s.id, entryId: to.promiseId }) : toPact(to.tab)) : undefined}
                        onOpenStory={s.kind === 'pair' ? entryId => setPage({ page: 'story', id: s.id, entryId }) : undefined}
                        storySlot={s.kind === 'pair' ? (
                            <PairStoryHome space={s} characters={chars} apiConfig={apiConfig}
                                onOpen={entryId => setPage({ page: 'story', id: s.id, entryId })}
                                onWrite={() => setPage({ page: 'story-write', id: s.id })}
                                onList={() => setPage({ page: 'story-list', id: s.id })}
                                onBackstory={() => setPage({ page: 'backstory', id: s.id })} addToast={addToast} />
                        ) : undefined}
                        addToast={addToast} />
                )}
                {page.page === 'story-write' && s.kind === 'pair' && (
                    <BondStoryComposePage space={s} characters={chars} apiConfig={apiConfig} onBack={toSpace}
                        onSaved={entryId => setPage({ page: 'story-writeback', id: s.id, entryId })} addToast={addToast} />
                )}
                {page.page === 'anniversaries' && (
                    <BondAnniversaryPage key={s.id} space={s} events={spaceEvents} onBack={toSpace}
                        onOpenCalendar={() => { appReturn.set(AppID.Calendar, () => openApp(AppID.Bond)); bondLaunch.request({ bondId: s.id, page: 'anniversaries' }); openApp(AppID.Calendar); }}
                        onChanged={() => { loadCalendarEvents().then(setEvents).catch(() => undefined); }}
                        onOpenCharacter={charId => {
                            characterLaunch.request({ charId, backToCaller: true });
                            appReturn.set(AppID.Character, () => { bondLaunch.request({ bondId: s.id, page: 'anniversaries' }); openApp(AppID.Bond); });
                            openApp(AppID.Character);
                        }} addToast={addToast} />
                )}
                {page.page === 'backstory' && s.kind === 'pair' && (
                    <BondBackstoryPage space={s} characters={chars} apiConfig={apiConfig} onBack={toSpace}
                        onChanged={() => { loadCalendarEvents().then(setEvents).catch(() => undefined); }} addToast={addToast} />
                )}
                {page.page === 'story-writeback' && s.kind === 'pair' && (
                    <BondStoryWritebackPage space={s} characters={chars} entryId={page.entryId} apiConfig={apiConfig} updateCharacter={updateCharacter}
                        onDone={() => setPage({ page: 'story', id: s.id, entryId: page.entryId })} addToast={addToast} />
                )}
                {s.kind === 'pair' && page.page === 'space' && page.tab === 'heart' && (
                    <PairHeartPage space={s} characters={chars} apiConfig={apiConfig} header={<BondHeader title={`${s.leftName} & ${s.rightName}`} onBack={back} />}
                        tabBar={tabBar('heart')} sub={page.heart === 'question' ? 'question' : 'diary'} onSub={t => toHeart(t)}
                        onOpenDiary={entryId => setPage({ page: 'pair-diary', id: s.id, entryId })}
                        onOpenQuestion={entryId => setPage({ page: 'pair-question', id: s.id, entryId })}
                        onNewQuestion={() => setPage({ page: 'pair-question-new', id: s.id })} addToast={addToast} />
                )}
                {s.kind === 'pair' && page.page === 'pair-diary' && <PairDiaryPage space={s} entryId={page.entryId} onBack={() => toHeart('diary')} addToast={addToast} />}
                {s.kind === 'pair' && page.page === 'pair-question-new' && (
                    <PairQuestionNewPage space={s} characters={chars} apiConfig={apiConfig} onBack={() => toHeart('question')}
                        onDone={entryId => setPage({ page: 'pair-question', id: s.id, entryId })} addToast={addToast} />
                )}
                {s.kind === 'pair' && page.page === 'pair-question' && (
                    <PairQuestionPage space={s} characters={chars} apiConfig={apiConfig} entryId={page.entryId} onBack={() => toHeart('question')} addToast={addToast} />
                )}
                {s.kind === 'pair' && page.page === 'space' && page.tab === 'pact' && (
                    <PairPactPage space={s} characters={chars} apiConfig={apiConfig} header={<BondHeader title={`${s.leftName} & ${s.rightName}`} onBack={back} />}
                        tabBar={tabBar('pact')} onOpenEntry={entryId => setPage({ page: 'pair-pact-edit', id: s.id, entryId })}
                        onOpenMilestone={entryId => setPage({ page: 'milestone-edit', id: s.id, ...(entryId ? { entryId } : {}) })} addToast={addToast} />
                )}
                {s.kind === 'pair' && page.page === 'pair-pact-edit' && <PairPactEditPage space={s} entryId={page.entryId} onBack={() => toPact('wish')} addToast={addToast} />}
                {s.kind === 'pair' && page.page === 'space' && page.tab === 'treasure' && (
                    <PairTreasurePage space={s} header={<BondHeader title={`${s.leftName} & ${s.rightName}`} onBack={back} />} tabBar={tabBar('treasure')}
                        sub={page.treasure === 'letter' ? 'letter' : 'gift'} onSub={t => (t === 'letter' ? toLetters() : toGifts())}
                        onOpenGift={entryId => setPage({ page: 'pair-gift', id: s.id, entryId })}
                        onOpenLetter={entryId => setPage({ page: 'pair-letter', id: s.id, entryId })}
                        onWriteLetter={from => setPage({ page: 'pair-letter-write', id: s.id, from })}
                        onAddGift={() => setPage({ page: 'pair-gift', id: s.id, entryId: '' })} />
                )}
                {s.kind === 'pair' && page.page === 'pair-gift' && <PairGiftPage space={s} entryId={page.entryId} onBack={toGifts} addToast={addToast} />}
                {s.kind === 'pair' && page.page === 'pair-letter-write' && (
                    <PairLetterWritePage space={s} characters={chars} apiConfig={apiConfig} from={page.from} replyToId={page.replyToId}
                        onBack={page.replyToId ? () => setPage({ page: 'pair-letter', id: s.id, entryId: page.replyToId! }) : toLetters}
                        onDone={entryId => setPage({ page: 'pair-letter', id: s.id, entryId })} addToast={addToast} />
                )}
                {s.kind === 'pair' && page.page === 'pair-letter' && (
                    <PairLetterPage space={s} entryId={page.entryId} onBack={toLetters}
                        onReply={(from, replyToId) => setPage({ page: 'pair-letter-write', id: s.id, from, replyToId })}
                        onOpen={entryId => setPage({ page: 'pair-letter', id: s.id, entryId })} addToast={addToast} />
                )}
                {page.page === 'story' && s.kind === 'pair' && (
                    <BondStoryReadPage space={s} characters={chars} entryId={page.entryId} onBack={page.exitOnBack ? closeApp : toSpace}
                        onOpen={entryId => setPage({ page: 'story', id: s.id, entryId })}
                        onEdit={entryId => setPage({ page: 'story-edit', id: s.id, entryId })}
                        onWriteNext={() => setPage({ page: 'story-write', id: s.id })}
                        onWriteback={entryId => setPage({ page: 'story-writeback', id: s.id, entryId })}
                        onRewrite={entryId => setPage({ page: 'story-retract', id: s.id, entryId, mode: 'rewrite' })}
                        onDelete={e => setPage({ page: 'story-retract', id: s.id, entryId: e.id, mode: 'delete' })}
                        askRewrite={page.askRewrite} addToast={addToast} />
                )}
                {page.page === 'story-retract' && s.kind === 'pair' && (
                    <BondStoryRetractPage space={s} entryId={page.entryId} mode={page.mode} updateCharacter={updateCharacter} remoteVectorConfig={remoteVectorConfig}
                        onBack={() => setPage({ page: 'story', id: s.id, entryId: page.entryId })}
                        onDone={page.mode === 'delete' ? toSpace : () => setPage({ page: 'story-writeback', id: s.id, entryId: page.entryId })} addToast={addToast} />
                )}
                {page.page === 'story-list' && s.kind === 'pair' && (
                    <BondStoryListPage space={s} characters={chars} onBack={toSpace}
                        onOpen={entryId => setPage({ page: 'story', id: s.id, entryId })} onWrite={() => setPage({ page: 'story-write', id: s.id })} />
                )}
                {page.page === 'story-edit' && s.kind === 'pair' && (
                    <BondStoryEditPage space={s} apiConfig={apiConfig} entryId={page.entryId}
                        onBack={() => setPage({ page: 'story', id: s.id, entryId: page.entryId })}
                        onSaved={(entry, textChanged) => setPage({ page: 'story', id: s.id, entryId: entry.id, askRewrite: textChanged && !!entry.story?.extractedAt })} addToast={addToast} />
                )}
                {page.page === 'route' && <BondRoutePage key={`${s.id}-${version}`} space={s} onBack={page.from === 'space' ? toSpace : () => setPage({ page: 'space', id: s.id })} addToast={addToast} />}
                {page.page === 'days' && <BondDaysPage space={s} onBack={toSpace} updateLine={updateLine} addToast={addToast} />}
                {page.page === 'mine' && <MineEditor space={s} onBack={toSpace} addToast={addToast} />}
            </div>
            </BondSwitchContext.Provider>
        );
    }

    const hasOpen = homeFor().page === 'space';
    if (page.page === 'create') {
        return (
            <div className="h-full w-full relative bond-root overflow-hidden">
                <BondStyle />
                <CreateSpacePage chars={chars} profileBase={userProfileBase} initialKind={tab} onBack={() => setPage(hasOpen ? { page: 'switcher' } : { page: 'welcome' })} addToast={addToast}
                    isOpen={id => isBondOpen(bondOrBlank(id))} openFresh={openFresh}
                    onExisting={id => setPage({ page: 'space', id })}
                    onCreated={id => setPage({ page: 'route', id, from: 'list' })} />
            </div>
        );
    }

    if (page.page === 'switcher') {
        const from = page.from;
        return (
            <div className="h-full w-full relative bond-root overflow-hidden">
                <BondStyle />
                <BondSwitcherPage bonds={bonds} resolve={space} characters={characters} profileBase={userProfileBase} currentId={from}
                    initialKind={from?.startsWith('pair~') ? 'pair' : tab}
                    onBack={() => setPage(from && isBondOpen(bondOrBlank(from)) ? { page: 'space', id: from } : homeFor())}
                    onPick={id => setPage({ page: 'space', id })}
                    onCreate={k => { setTab(k); setPage({ page: 'create' }); }}
                    onClose={closeBondSpace} onReopen={reopenBondSpace}
                    onDelete={s => deleteBondSpace(s, { updateCharacter, remoteVectorConfig })} addToast={addToast} />
            </div>
        );
    }

    if (page.page === 'welcome') {
        return (
            <div className="h-full w-full relative bond-root overflow-hidden">
                <BondStyle />
                <BondWelcomePage onClose={closeApp} onCreate={k => { setTab(k); setPage({ page: 'create' }); }} />
            </div>
        );
    }

    return null;
};

/** 「我眼中的我們」（你寫，角色看得到） */
const MineEditor: React.FC<{ space: ResolvedSpace; onBack: () => void; addToast: (m: string, t?: 'success' | 'error' | 'info') => void }> = ({ space, onBack, addToast }) => {
    const [text, setText] = useState(space.bond.ourNow?.user?.text || '');
    const save = async () => {
        try {
            await updateBond(space.id, b => ({ ...b, ourNow: { ...(b.ourNow || {}), user: text.trim() ? { text: text.trim(), at: Date.now() } : undefined } }));
            onBack();
        } catch (e: any) { addToast(`沒存成功：${e?.message || e}`, 'error'); }
    };
    return (
        <div className="absolute inset-0 flex flex-col bond-root">
            <BondHeader title="我眼中的我們" onBack={onBack} right={<button type="button" className="bond-btn bond-btn-primary !py-1.5" onClick={save}>存</button>} />
            <div className="flex-1 flex flex-col px-5 py-4">
                <div className="text-[12px] text-[var(--bond-muted)] mb-3">寫最近你們相處的樣子。這段 {space.rightName} 看得到，不必跟 TA 寫的一樣。</div>
                <textarea value={text} onChange={e => setText(e.target.value)} placeholder="最近我們……"
                    className="bond-serif flex-1 w-full resize-none bg-transparent outline-none text-[15px] leading-[1.9] text-[var(--bond-ink)]" />
            </div>
        </div>
    );
};

/** 開一個空間：我的故事（選身份卡、選角色），或他們的故事（選兩位）；已經開著的直接過去 */
const CreateSpacePage: React.FC<{
    chars: CharacterProfile[];
    profileBase: Parameters<typeof personaOptions>[0];
    initialKind: 'persona' | 'pair';
    onBack: () => void;
    isOpen: (id: string) => boolean;
    openFresh: (id: string) => Promise<boolean>;
    onExisting: (id: string) => void;
    onCreated: (id: string) => void;
    addToast: (m: string, t?: 'success' | 'error' | 'info') => void;
}> = ({ chars, profileBase, initialKind, onBack, isOpen, openFresh, onExisting, onCreated, addToast }) => {
    const [kind, setKind] = useState<'persona' | 'pair'>(initialKind);
    const personas = personaOptions(profileBase);
    const [personaKey, setPersonaKey] = useState(personas.find(p => p.isMain)?.key || personas[0].key);
    const [first, setFirst] = useState<string | null>(null);
    const [query, setQuery] = useState('');
    const q = query.trim().toLowerCase();
    const list = chars
        .filter(c => (kind === 'persona' ? (c.knownPersonaKeys || []).includes(personaKey) : c.id !== first))
        .filter(c => !q || c.name.toLowerCase().includes(q) || (c.aliases || []).some(a => a.toLowerCase().includes(q)))
        .sort((a, b) => (isOnStage(a) ? 0 : 1) - (isOnStage(b) ? 0 : 1));
    const idFor = (charId: string) => (kind === 'persona' ? personaBondId(charId, personaKey) : first ? pairBondId(first, charId) : null);

    const create = async (charId: string) => {
        try {
            if (kind === 'pair' && !first) { setFirst(charId); setQuery(''); return; }
            const id = idFor(charId)!;
            if (isOpen(id)) { onExisting(id); return; }
            await openFresh(id);
            onCreated(id);
        } catch (e: any) {
            addToast(`沒開成：${e?.message || e}`, 'error');
        }
    };

    const firstChar = first ? chars.find(c => c.id === first) : null;
    return (
        <div className="absolute inset-0 flex flex-col bond-root">
            <BondHeader title="開一個空間" onBack={first ? () => setFirst(null) : onBack} />
            <div className="shrink-0 px-5 pt-4">
                <div className="flex gap-2">
                    {([['persona', '我的故事'], ['pair', '他們的故事']] as const).map(([k, label]) => (
                        <button key={k} type="button" className="bond-chip" aria-pressed={kind === k} onClick={() => { setKind(k); setFirst(null); }}>{label}</button>
                    ))}
                </div>
                {kind === 'persona' && personas.length > 1 && (
                    <div className="mt-4">
                        <SectionLabel>用 哪 張 身 份 卡</SectionLabel>
                        <div className="flex flex-wrap gap-2">
                            {personas.map(p => (
                                <button key={p.key} type="button" className="bond-chip" aria-pressed={personaKey === p.key} onClick={() => setPersonaKey(p.key)}>{p.name}</button>
                            ))}
                        </div>
                    </div>
                )}
                <div className="mt-4 text-[12px] text-[var(--bond-ink-2)]">
                    {kind === 'persona' ? `選一位認識「${personaNameForKey(profileBase, personaKey)}」的角色` : firstChar ? `再選一位：${firstChar.name} 和誰（什麼關係都行）` : '先選第一位'}
                </div>
                <label className="mt-2 flex items-center gap-2 bond-input !py-2">
                    <MagnifyingGlass size={15} className="text-[var(--bond-muted)]" />
                    <input value={query} onChange={e => setQuery(e.target.value)} placeholder="找名字或別名" className="flex-1 bg-transparent outline-none text-[14px]" />
                </label>
            </div>
            <div className="flex-1 overflow-y-auto no-scrollbar px-5 py-3">
                <div className="divide-y bond-hair border-y">
                    {list.map(c => {
                        const id = idFor(c.id);
                        const already = !!id && isOpen(id);
                        return (
                            <button key={c.id} type="button" onClick={() => create(c.id)} className={`w-full flex items-center gap-3 py-3 text-left ${isOnStage(c) ? '' : 'opacity-60'}`}>
                                <BondAvatar value={c.avatar} name={c.name} size={40} />
                                <div className="bond-serif text-[15px] flex-1 truncate">{c.name}</div>
                                {already && <span className="shrink-0 text-[11px] text-[var(--bond-muted)]">已經開了 ›</span>}
                            </button>
                        );
                    })}
                    {!list.length && <div className="py-10 text-center text-[12.5px] text-[var(--bond-muted)]">沒有找到。</div>}
                </div>
            </div>
        </div>
    );
};

/** 編輯記憶：正文用時間線上那一列（有宮殿關聯時是宮殿最新正文），存走神經鏈接同一條路 */
const MemoryEditRoute: React.FC<{
    space: ResolvedSpace;
    chars: CharacterProfile[];
    memoryId: string;
    itemKey: string;
    embedding: React.ComponentProps<typeof BondMemoryEditor>['embedding'];
    remote: React.ComponentProps<typeof BondMemoryEditor>['remote'];
    updateCharacter: React.ComponentProps<typeof BondMemoryEditor>['updateCharacter'];
    onBack: () => void;
    addToast: (m: string, t?: 'success' | 'error' | 'info') => void;
}> = ({ space, chars, memoryId, itemKey, embedding, remote, updateCharacter, onBack, addToast }) => {
    const { items, char } = useSpaceTimeline(space, chars);
    const item = items.find(i => i.key === itemKey);
    if (!char || !item) {
        return (
            <div className="absolute inset-0 flex flex-col bond-root">
                <BondHeader title="編輯記憶" onBack={onBack} />
                <div className="flex-1 grid place-items-center text-[13px] text-[var(--bond-muted)]">這筆記憶已經不在了。</div>
            </div>
        );
    }
    return <BondMemoryEditor key={memoryId} char={char} memoryId={memoryId} currentText={item.text} embedding={embedding} remote={remote}
        updateCharacter={updateCharacter} onBack={onBack} addToast={addToast} />;
};

/** 分頁列：角色之間沒有心意；心意有新東西時點一個小點 */
const HeartTabs: React.FC<{ space: ResolvedSpace; value: BondTab; onChange: (t: BondTab) => void }> = ({ space, value, onChange }) => {
    const notice = useHeartNotice(space);
    const entries = useBondEntries(space.id);
    const pactDot = space.kind === 'persona' && value !== 'pact' && pactNeedsYou(entries);
    const giftDot = useGiftFreshDot(space) && space.kind === 'persona' && value !== 'treasure';
    return <BondTabs value={value} onChange={onChange} tabs={bondTabsFor(space.kind)} dots={{ heart: !!notice && value !== 'heart', pact: pactDot, treasure: giftDot }}
        labels={space.kind === 'pair' ? { us: '他們' } : undefined} />;
};

export default BondApp;
