import React, { useEffect, useState, useMemo, useRef } from 'react';
import ExpandableTextarea from '../components/common/ExpandableTextarea';
import { useOS } from '../context/OSContext';
import { Worldbook, WorldbookDepthRole, WorldbookPosition, WorldbookSelectiveLogic } from '../types';
import Modal from '../components/os/Modal';
import { Check, DiamondsFour, BookOpen, DownloadSimple, Trash, UploadSimple, WarningCircle, X } from '@phosphor-icons/react';
import {
    parseStandardWorldbook,
    serializeStandardWorldbook,
    splitWorldbookKeywords,
    WORLDBOOK_POSITION_DESCRIPTIONS,
    WORLDBOOK_POSITION_LABELS,
    WORLDBOOK_ROLE_LABELS,
} from '../utils/worldbook';
import { confirmExportSafety } from '../utils/exportGuard';
import { shareOrDownloadFile } from '../utils/shareExport';
import { readShareFile } from '../utils/pngShare';
import { trackEvent } from '../utils/analytics';
import { globalCategories } from '../utils/globalWorldbooks';
import AskSoreButton from '../components/assistant/AskSoreButton';
import { DragHandle, DropLine, rowBelow, useDragSort, type DragSortItem } from '../components/common/useDragSort';
import RowCopyButton from '../components/common/RowCopyButton';
import { planWorldbookCopy, planWorldbookMove, worldbookGroupOf } from '../utils/worldbookOrder';

const WorldbookApp: React.FC = () => {
    const { closeApp, worldbooks, addWorldbook, updateWorldbook, updateWorldbooks, deleteWorldbook, deleteWorldbooks, arrangeWorldbooks, addToast } = useOS();
    
    // View State
    const [isEditing, setIsEditing] = useState(false);
    const [editingBook, setEditingBook] = useState<Worldbook | null>(null);
    const [expandedCategory, setExpandedCategory] = useState<string | null>(null);
    const [previewBookId, setPreviewBookId] = useState<string | null>(null);
    const [categoryPages, setCategoryPages] = useState<Record<string, number>>({});
    const [isSelecting, setIsSelecting] = useState(false);
    const [selectedBookIds, setSelectedBookIds] = useState<Set<string>>(new Set());
    const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);

    const [groupEditor, setGroupEditor] = useState<{ category: string; name: string; mode: 'keep' | 'constant' | 'keyword' } | null>(null);
    const [savingGroup, setSavingGroup] = useState(false);
    const [deletingBooks, setDeletingBooks] = useState(false);
    const PAGE_SIZE = 12;

    // Edit Form State
    const [tempTitle, setTempTitle] = useState('');
    const [tempContent, setTempContent] = useState('');
    const [tempCategory, setTempCategory] = useState('');
    const [showCategoryPicker, setShowCategoryPicker] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [showImportConfirm, setShowImportConfirm] = useState(false);
    const importRef = useRef<HTMLInputElement>(null);
    const [tempEnabled, setTempEnabled] = useState(true);
    const [tempConstant, setTempConstant] = useState(true);
    const [tempKeywords, setTempKeywords] = useState('');
    const [tempSecondaryKeywords, setTempSecondaryKeywords] = useState('');
    const [tempSelectiveLogic, setTempSelectiveLogic] = useState<WorldbookSelectiveLogic>(0);
    const [tempPosition, setTempPosition] = useState<WorldbookPosition>(1);
    const [tempDepth, setTempDepth] = useState(4);
    const [tempRole, setTempRole] = useState<WorldbookDepthRole>(0);
    const [tempOrder, setTempOrder] = useState(100);
    const [tempScanDepth, setTempScanDepth] = useState(4);
    const [tempUseProbability, setTempUseProbability] = useState(false);
    const [tempProbability, setTempProbability] = useState(100);
    const [tempCaseSensitive, setTempCaseSensitive] = useState(false);
    const [tempWholeWords, setTempWholeWords] = useState(false);

    // Grouping Logic
    const groupedBooks = useMemo(() => {
        const groups: Record<string, Worldbook[]> = {};
        worldbooks.forEach(wb => {
            const cat = worldbookGroupOf(wb);
            if (!groups[cat]) groups[cat] = [];
            groups[cat].push(wb);
        });

        // Auto-expand the first category if none selected and groups exist
        if (!expandedCategory && Object.keys(groups).length > 0) {
            // setExpandedCategory(Object.keys(groups)[0]); // Optional: Auto open first
        }

        return groups;
    }, [worldbooks]);

    const categoryNames = useMemo(() => Object.keys(groupedBooks), [groupedBooks]);
    // 全局啟用的組（組裡每條都開著才算；utils/globalWorldbooks.ts）
    const globalCats = useMemo(() => globalCategories(worldbooks.map(wb => ({ category: wb.category || '未分類設定 (General)', global: wb.global }))), [worldbooks]);
    const toggleGroupGlobal = async (category: string, books: Worldbook[]) => {
        const on = !globalCats.has(category);
        await updateWorldbooks(books.map(book => book.id), { global: on || undefined });
        trackEvent('世界书整组全局启用', { 状态: on ? '开' : '关' });
        addToast(on ? `「${category}」全局啟用：所有角色、所有聊天都讀得到` : `「${category}」取消全局，只有掛了的角色讀得到`, 'success');
    };

    // --- 拖拉換順序、搬到別組（2027-01-02 Liora：世界書條目也要能移動、複製）---
    // 一組一次只列一頁：拖到頁尾的「上一頁／下一頁」、或自己那組的組名（＝上一頁）上停一下就翻頁，直接放在上面就是那一頁的尾或頭
    // （page：往哪翻、從第幾頁開始停的；翻了幾頁後手指沒再動就放開，照放開時看到的那頁算）
    type DropTarget = { category: string; beforeId: string | null; page?: { step: -1 | 1; from: number } };
    const listRef = useRef<HTMLDivElement | null>(null);
    const pageOf = (category: string) => Math.min(categoryPages[category] || 1, Math.max(1, Math.ceil((groupedBooks[category]?.length || 0) / PAGE_SIZE)));
    const resolveDrop = (item: DragSortItem, y: number, x: number): DropTarget | null => {
        const inside = (el: Element | null | undefined) => { const r = el?.getBoundingClientRect(); return !!r && r.height > 0 && y >= r.top && y <= r.bottom; };
        const group = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-drag-group]') || [])].find(inside);
        if (!group) return null;
        const category = group.dataset.dragGroup!;
        if (category !== expandedCategory) return { category, beforeId: null };
        // 翻頁後正在拖的那條可能不在這一頁，位置一律照「拿掉它之後」的清單算
        const rest = (groupedBooks[category] || []).filter(book => book.id !== item.id);
        const at = (index: number) => rest[index]?.id ?? null;
        const page = pageOf(category);
        const pageStart = (page - 1) * PAGE_SIZE;
        const part = (name: string) => group.querySelector(`[data-drag-part="${name}"]`);
        const prev: DropTarget = page > 1 ? { category, beforeId: null, page: { step: -1, from: page } } : { category, beforeId: at(0) };
        if (inside(part('header'))) return prev;
        const pager = part('pager');
        if (inside(pager)) {
            const box = pager!.getBoundingClientRect();
            if (page > 1 && x < box.left + box.width / 2) return prev;
            return page < Math.ceil((groupedBooks[category] || []).length / PAGE_SIZE)
                ? { category, beforeId: null, page: { step: 1, from: page } }
                : { category, beforeId: null };
        }
        const rows = [...group.querySelectorAll<HTMLElement>('[data-drag-book]')].filter(el => el.dataset.dragBook !== item.id);
        const below = rowBelow(rows, y);
        if (below) return { category, beforeId: below.dataset.dragBook! };
        const lastRow = rows[rows.length - 1];
        return { category, beforeId: lastRow ? at(rest.findIndex(book => book.id === lastRow.dataset.dragBook) + 1) : at(pageStart) };
    };
    const arrange = async (plan: NonNullable<ReturnType<typeof planWorldbookMove>>) => {
        try { await arrangeWorldbooks(plan); return true; }
        catch (error: any) { addToast(error?.message || '沒存成功，再試一次', 'error'); return false; }
    };
    const { drag, start: startDrag, ghost } = useDragSort<DropTarget>({
        scrollRef: listRef,
        resolve: resolveDrop,
        onDrop: async (item, target) => {
            const moving = worldbooks.find(book => book.id === item.id);
            if (!moving) return;
            const from = worldbookGroupOf(moving);
            const rest = (groupedBooks[target.category] || []).filter(book => book.id !== item.id);
            const now = pageOf(target.category);
            const index = target.page?.step === 1 ? (Math.max(target.page.from + 1, now) - 1) * PAGE_SIZE
                : target.page ? Math.min(target.page.from - 1, now) * PAGE_SIZE - 1
                : target.beforeId ? rest.findIndex(book => book.id === target.beforeId) : rest.length;
            const plan = planWorldbookMove(worldbooks, item.id, target.category, rest[index]?.id ?? null);
            // 放下後停在它落腳的那一頁
            if (target.category === expandedCategory) setCategoryPage(target.category, Math.floor(index / PAGE_SIZE) + 1);
            if (!plan || !(await arrange(plan)) || from === target.category) return;
            const wasGlobal = globalCats.has(from), isGlobal = globalCats.has(target.category);
            addToast(`「${moving.title}」搬到「${target.category}」${isGlobal && !wasGlobal ? '，跟著這組全局啟用' : wasGlobal && !isGlobal ? '，這組不是全局，只有掛了的角色讀得到' : ''}`, 'success');
        },
    });
    const hoverPage = drag?.target?.page?.step ?? 0;
    const hoverCategory = hoverPage ? drag!.target!.category : '';
    const hoverFrom = hoverCategory ? pageOf(hoverCategory) : 0;
    useEffect(() => {
        if (!hoverPage) return;
        const timer = setTimeout(() => setCategoryPage(hoverCategory, hoverFrom + hoverPage), 600);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hoverPage, hoverCategory, hoverFrom]);

    const handleCopy = async (book: Worldbook) => {
        const made = planWorldbookCopy(worldbooks, book.id);
        if (!made || !(await arrange(made.plan))) return;
        addToast(`已複製成「${made.copy.title}」，排在下面${made.copy.global ? '' : '；要給角色讀，記得去掛載'}`, 'success');
    };

    // 編輯頁「已有分組」建議列表：隨輸入實時過濾。
    // 不能用原生 datalist —— 分組一多，移動端 WebView 會把候選渲染成撐爆屏幕、無法滾動的巨型下拉。
    const filteredCategorySuggestions = useMemo(() => {
        const query = tempCategory.trim().toLowerCase();
        if (!query) return categoryNames;
        return categoryNames.filter(cat => cat.toLowerCase().includes(query));
    }, [categoryNames, tempCategory]);

    const handleCreate = () => {
        setEditingBook(null); 
        setTempTitle('');
        setTempContent('');
        setTempCategory(''); // Default empty
        setTempEnabled(true);
        setTempConstant(true);
        setTempKeywords('');
        setTempSecondaryKeywords('');
        setTempSelectiveLogic(0);
        setTempPosition(1);
        setTempDepth(4);
        setTempRole(0);
        setTempOrder(100);
        setTempScanDepth(4);
        setTempUseProbability(false);
        setTempProbability(100);
        setTempCaseSensitive(false);
        setTempWholeWords(false);
        setShowCategoryPicker(false);
        setIsEditing(true);
        trackEvent('打开世界书编辑页', { mode: 'create' });
    };

    const handleEdit = (book: Worldbook) => {
        setEditingBook(book);
        setTempTitle(book.title);
        setTempContent(book.content);
        setTempCategory(book.category || '');
        setTempEnabled(!book.disable);
        setTempConstant(book.constant ?? !(book.key && book.key.length > 0));
        setTempKeywords((book.key || []).join(', '));
        setTempSecondaryKeywords((book.keysecondary || []).join(', '));
        setTempSelectiveLogic(book.selectiveLogic ?? 0);
        setTempPosition(book.position ?? 1);
        setTempDepth(book.depth ?? 4);
        setTempRole(book.role ?? 0);
        setTempOrder(book.order ?? 100);
        setTempScanDepth(book.scanDepth ?? 4);
        setTempUseProbability(book.useProbability === true);
        setTempProbability(book.probability ?? 100);
        setTempCaseSensitive(book.caseSensitive === true);
        setTempWholeWords(book.matchWholeWords === true);
        setShowCategoryPicker(false);
        setIsEditing(true);
        trackEvent('打开世界书编辑页', { mode: 'edit' });
    };

    const handleSave = async () => {
        if (!tempTitle.trim()) {
            addToast('請輸入標題', 'error');
            return;
        }

        const category = tempCategory.trim() || '未分類設定 (General)';
        const primaryKeywords = splitWorldbookKeywords(tempKeywords);
        const secondaryKeywords = splitWorldbookKeywords(tempSecondaryKeywords);
        if (!tempConstant && primaryKeywords.length === 0) {
            addToast('關鍵詞觸發模式至少需要一個主要關鍵詞', 'error');
            return;
        }
        const entryConfig = {
            disable: !tempEnabled,
            constant: tempConstant,
            key: primaryKeywords,
            keysecondary: secondaryKeywords,
            selective: secondaryKeywords.length > 0,
            selectiveLogic: tempSelectiveLogic,
            position: tempPosition,
            depth: Math.max(0, Math.floor(tempDepth || 0)),
            role: tempRole,
            order: Number.isFinite(tempOrder) ? tempOrder : 100,
            scanDepth: Math.max(0, Math.floor(tempScanDepth || 0)),
            useProbability: tempUseProbability,
            probability: Math.max(0, Math.min(100, tempProbability || 0)),
            caseSensitive: tempCaseSensitive,
            matchWholeWords: tempWholeWords,
        };

        // 放進全局啟用的組就跟著全局；換到別的組就跟那組走
        const targetGlobal = globalCats.has(category);
        if (editingBook) {
            const movedGroup = (editingBook.category || '未分類設定 (General)') !== category;
            await updateWorldbook(editingBook.id, {
                title: tempTitle,
                content: tempContent,
                category: category,
                ...entryConfig,
                ...(movedGroup ? { global: targetGlobal || undefined, displayIndex: undefined } : {}),
            });
            addToast('已保存 (同步至相關角色)', 'success');
        } else {
            const newBook: Worldbook = {
                id: `wb-${Date.now()}`,
                title: tempTitle,
                content: tempContent,
                category: category,
                ...entryConfig,
                ...(targetGlobal ? { global: true } : {}),
                createdAt: Date.now(),
                updatedAt: Date.now()
            };
            addWorldbook(newBook);
            addToast('新書已創建', 'success');
        }
        setIsEditing(false);
    };

    const handleImport = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
            const source = await readShareFile(file, 'worldbook');
            const text = await source.text();
            const category = source.name.replace(/\.json$/i, '').trim() || '導入世界書';
            const imported = parseStandardWorldbook(text, category);
            // 匯進一個已經全局啟用的組：新條目跟著全局
            const intoGlobal = globalCats.has(category);
            for (const book of imported) await addWorldbook(intoGlobal ? { ...book, global: true } : book);
            addToast(`已導入 ${imported.length} 條世界書條目`, 'success');
            setExpandedCategory(category);
        } catch (error: any) {
            addToast(error?.message || '世界書導入失敗', 'error');
        } finally {
            if (importRef.current) importRef.current.value = '';
        }
    };

    const confirmImport = () => {
        setShowImportConfirm(false);
        importRef.current?.click();
    };

    const handleExportGroup = async (event: React.MouseEvent, category: string, books: Worldbook[]) => {
        event.stopPropagation();
        const json = serializeStandardWorldbook(books);
        // 導出前明文密鑰體檢 + 二次確認（世界書正常不含密鑰 → 提示「安全，可分享」）。
        if (!(await confirmExportSafety(JSON.parse(json)))) return;
        const safeName = category.replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_').trim() || 'worldbook';
        // 原生 / WebView 殼裡 `<a download>` 常常點了沒反應，強制先拉起分享面板，兜底才走下載。
        const result = await shareOrDownloadFile({
            card: { kind: 'worldbook', title: category },
            content: json,
            fileName: `${safeName}.json`,
            mimeType: 'application/json;charset=utf-8',
            shareTitle: `導出世界書「${category}」`,
        });
        if (result === 'cancelled') return;
        const verb = result === 'shared' ? '已調起分享' : '已導出';
        addToast(`${verb}「${category}」共 ${books.length} 條`, 'success');
        trackEvent('导出分组为标准世界书');
    };

    const requestDelete = (e: React.MouseEvent, book: Worldbook) => {
        e.stopPropagation();
        setEditingBook(book);
        setShowDeleteConfirm(true);
    };

    const confirmDelete = async () => {
        if (editingBook) {
            await deleteWorldbook(editingBook.id);
            // Toast logic handled in Context
            setShowDeleteConfirm(false);
            setEditingBook(null);
            setIsEditing(false);
        }
    };

    const leaveSelectionMode = () => {
        setIsSelecting(false);
        setSelectedBookIds(new Set());
    };

    const toggleBookSelection = (id: string) => {
        setSelectedBookIds(current => {
            const next = new Set(current);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            return next;
        });
    };

    const toggleSelectAll = () => {
        setSelectedBookIds(current => current.size === worldbooks.length
            ? new Set()
            : new Set(worldbooks.map(book => book.id)));
    };

    const closeBulkDelete = () => {
        if (deletingBooks) return;
        setShowBulkDeleteConfirm(false);
        if (!isSelecting) setSelectedBookIds(new Set());
    };

    const confirmBulkDelete = async () => {
        const ids = [...selectedBookIds];
        if (ids.length === 0) return;
        if (deletingBooks) return;
        setDeletingBooks(true);
        try {
            await deleteWorldbooks(ids);
        } catch (error: any) {
            addToast(error?.message || '刪除失敗，未更改世界書', 'error');
            return;
        } finally { setDeletingBooks(false); }
        setShowBulkDeleteConfirm(false);
        leaveSelectionMode();
        addToast(`已刪除 ${ids.length} 條世界書條目`, 'success');
    };

    const saveGroup = async () => {
        if (!groupEditor || savingGroup) return;
        const name = groupEditor.name.trim();
        if (!name) { addToast('請填寫分組名稱', 'error'); return; }
        if (name !== groupEditor.category && categoryNames.includes(name)) {
            addToast('已有同名分組，請換一個名稱，避免意外合併', 'error'); return;
        }
        const books = groupedBooks[groupEditor.category] || [];
        if (groupEditor.mode === 'keyword' && books.some(book => !book.key?.length)) {
            addToast('有條目尚未設置主要關鍵詞，請先補齊；本次未修改', 'error'); return;
        }
        setSavingGroup(true);
        try {
            await updateWorldbooks(books.map(book => book.id), {
                category: name,
                ...(groupEditor.mode === 'keep' ? {} : { constant: groupEditor.mode === 'constant' }),
            });
            setExpandedCategory(name);
            setGroupEditor(null);
            addToast('整組已保存，原有角色掛載保持不變', 'success');
        } catch (error: any) { addToast(error?.message || '整組保存失敗', 'error'); }
        finally { setSavingGroup(false); }
    };

    const toggleCategory = (cat: string) => {
        setExpandedCategory(expandedCategory === cat ? null : cat);
    };

    const setCategoryPage = (cat: string, page: number) => {
        setCategoryPages(prev => ({ ...prev, [cat]: page }));
    };

    const togglePreview = (id: string) => {
        setPreviewBookId(previewBookId === id ? null : id);
    };

    // --- Render ---

    // EDIT MODAL (Full Screen Overlay Style)
    if (isEditing) {
        return (
            <div className="h-full w-full bg-[#f5f6fa] flex flex-col font-sans animate-fade-in">
                <div className="bg-white/90 backdrop-blur-xl border-b border-slate-200/70 shrink-0 z-20" style={{ paddingTop: 'var(--safe-top)' }}>
                    <div className="h-16 max-w-2xl mx-auto w-full flex items-center justify-between px-5">
                        <button onClick={() => setIsEditing(false)} className="px-3 py-2 -ml-3 rounded-xl text-slate-500 font-semibold text-sm hover:bg-slate-100 active:scale-95 transition-all">取消</button>
                        <div className="text-center">
                            <div className="text-[10px] font-bold tracking-[0.16em] text-indigo-400 uppercase">Worldbook</div>
                            <div className="text-sm font-bold text-slate-800 mt-0.5">{editingBook ? '編輯條目' : '新建條目'}</div>
                        </div>
                        <button onClick={handleSave} className="px-4 py-2 -mr-1 bg-indigo-500 text-white rounded-xl text-xs font-bold shadow-sm shadow-indigo-200 active:scale-95 transition-all hover:bg-indigo-600">保存</button>
                    </div>
                </div>

                <div className="flex-1 overflow-y-auto">
                    <div className="w-full max-w-2xl mx-auto px-5 py-5 pb-10 space-y-4">
                        <div className="bg-white rounded-[1.5rem] border border-slate-200/70 p-5 shadow-sm shadow-slate-200/40 space-y-4">
                            <div>
                                <div className="text-[11px] font-bold tracking-[0.14em] text-indigo-500 uppercase">基礎信息</div>
                                <p className="text-[10px] text-slate-400 mt-1">用於識別、整理和掛載這條世界書。</p>
                            </div>
                            <div>
                            <label className="text-xs font-bold text-slate-500 mb-2 block">標題</label>
                            <input 
                                value={tempTitle}
                                onChange={e => setTempTitle(e.target.value)}
                                placeholder="例如: 魔法體系、公司背景..." 
                                className="w-full text-base font-bold text-slate-800 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                            />
                            </div>
                            <div>
                                <label className="text-xs font-bold text-slate-500 mb-2 block">分組</label>
                                <input
                                    value={tempCategory}
                                    onChange={e => setTempCategory(e.target.value)}
                                    placeholder="例如: 世界觀、人物、地理..."
                                    className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                />
                                {categoryNames.length > 0 && (
                                    <div className="mt-2">
                                        <button
                                            type="button"
                                            onClick={() => setShowCategoryPicker(v => !v)}
                                            className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-500 px-1 py-1 active:scale-95 transition-transform"
                                        >
                                            <span className={`transition-transform duration-200 inline-block ${showCategoryPicker ? 'rotate-90' : ''}`}>
                                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-3 h-3"><path fillRule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clipRule="evenodd" /></svg>
                                            </span>
                                            選擇已有分組 ({categoryNames.length})
                                        </button>
                                        {showCategoryPicker && (
                                            <div className="mt-1.5 max-h-36 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/60 p-2 flex flex-wrap gap-1.5 overscroll-contain">
                                                {filteredCategorySuggestions.length === 0 ? (
                                                    <span className="text-[10px] text-slate-400 px-1 py-0.5">沒有匹配「{tempCategory.trim()}」的分組，保存後將新建。</span>
                                                ) : (
                                                    filteredCategorySuggestions.map(cat => (
                                                        <button
                                                            key={cat}
                                                            type="button"
                                                            onClick={() => { setTempCategory(cat); setShowCategoryPicker(false); }}
                                                            className={`max-w-full truncate text-[11px] px-2.5 py-1 rounded-full border transition-colors active:scale-95 ${tempCategory.trim() === cat ? 'bg-indigo-500 text-white border-indigo-500' : 'bg-white text-slate-600 border-slate-200 hover:border-indigo-300'}`}
                                                        >
                                                            {cat}
                                                        </button>
                                                    ))
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                                <p className="text-[10px] text-slate-400 mt-1.5 px-1">同名條目會自動歸入已有分組；輸入文字可過濾上方候選。</p>
                            </div>
                        </div>

                        <div className="bg-white rounded-[1.5rem] border border-slate-200/70 p-5 shadow-sm shadow-slate-200/40 space-y-5">
                            <div className="flex items-center justify-between gap-4">
                                <div>
                                    <div className="text-xs font-bold text-slate-700">啟用條目</div>
                                    <p className="text-[10px] text-slate-400 mt-1">關閉後保留內容，但不會注入提示詞。</p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setTempEnabled(value => !value)}
                                    className={`relative inline-flex w-12 h-7 shrink-0 items-center rounded-full p-1 transition-colors duration-200 focus:outline-none focus:ring-4 focus:ring-indigo-100 ${tempEnabled ? 'bg-indigo-500' : 'bg-slate-200'}`}
                                    aria-pressed={tempEnabled}
                                >
                                    <span className={`block w-5 h-5 rounded-full bg-white shadow-sm ring-1 ring-black/5 transition-transform duration-200 ${tempEnabled ? 'translate-x-5' : 'translate-x-0'}`} />
                                </button>
                            </div>

                            <div className="border-t border-slate-100 pt-4">
                                <label className="text-[11px] font-bold text-slate-400 uppercase mb-2 block tracking-[0.12em]">觸發方式</label>
                                <label className="flex items-center gap-3 py-2 cursor-pointer select-none">
                                    <input
                                        type="checkbox"
                                        checked={!tempConstant}
                                        onChange={e => setTempConstant(!e.target.checked)}
                                        className="w-4 h-4 accent-indigo-500"
                                    />
                                    <span><span className="block text-sm font-semibold text-slate-700">啟用關鍵詞觸發</span>
                                    <span className="block mt-1 text-[10px] text-slate-400">關閉後改為常駐，已填關鍵詞會保留。</span></span>
                                </label>
                                <p className={`text-[10px] leading-relaxed mt-1 pl-7 ${tempConstant ? 'text-slate-400' : 'text-indigo-500'}`}>
                                    {tempConstant
                                        ? '未勾選：不檢查關鍵詞，這條世界書會始終生效。'
                                        : '已勾選：只有主要關鍵詞命中時才生效；未填寫關鍵詞將無法保存。'}
                                </p>
                            </div>

                            {!tempConstant && (
                                <div className="space-y-4 animate-fade-in">
                                    <div>
                                        <label className="text-xs font-bold text-slate-400 mb-2 block">主要關鍵詞</label>
                                        <input
                                            value={tempKeywords}
                                            onChange={e => setTempKeywords(e.target.value)}
                                            placeholder="多個關鍵詞用逗號或換行分隔"
                                            className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs font-bold text-slate-400 mb-2 block">輔助關鍵詞（可選）</label>
                                        <input
                                            value={tempSecondaryKeywords}
                                            onChange={e => setTempSecondaryKeywords(e.target.value)}
                                            placeholder="用於進一步限制觸發條件"
                                            className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                        />
                                    </div>
                                    {splitWorldbookKeywords(tempSecondaryKeywords).length > 0 && (
                                        <div>
                                            <label className="text-xs font-bold text-slate-400 mb-2 block">輔助關鍵詞條件</label>
                                            <select
                                                value={tempSelectiveLogic}
                                                onChange={e => setTempSelectiveLogic(Number(e.target.value) as WorldbookSelectiveLogic)}
                                                className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                            >
                                                <option value={0}>至少匹配一個</option>
                                                <option value={3}>全部匹配</option>
                                                <option value={2}>全部不能匹配</option>
                                                <option value={1}>不能全部匹配</option>
                                            </select>
                                        </div>
                                    )}
                                    <div className="grid grid-cols-2 gap-3">
                                        <label className="flex items-center gap-2 text-xs text-slate-600">
                                            <input type="checkbox" checked={tempCaseSensitive} onChange={e => setTempCaseSensitive(e.target.checked)} className="accent-indigo-500" />
                                            區分大小寫
                                        </label>
                                        <label className="flex items-center gap-2 text-xs text-slate-600">
                                            <input type="checkbox" checked={tempWholeWords} onChange={e => setTempWholeWords(e.target.checked)} className="accent-indigo-500" />
                                            完整詞匹配
                                        </label>
                                    </div>
                                    <div>
                                        <label className="text-xs font-bold text-slate-400 mb-2 block">掃描最近消息數</label>
                                        <input
                                            type="number"
                                            min={0}
                                            value={tempScanDepth}
                                            onChange={e => setTempScanDepth(Number(e.target.value))}
                                            className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                        />
                                    </div>
                                </div>
                            )}
                        </div>

                        <div className="bg-white rounded-[1.5rem] border border-slate-200/70 p-5 shadow-sm shadow-slate-200/40 space-y-4">
                            <div>
                                <div className="text-[11px] font-bold tracking-[0.14em] text-indigo-500 uppercase">注入設置</div>
                                <p className="text-[10px] text-slate-400 mt-1">控制條目在提示詞中的位置和優先級。</p>
                            </div>
                            <div>
                                <label className="text-xs font-bold text-slate-500 mb-2 block">注入位置</label>
                                <select
                                    value={tempPosition}
                                    onChange={e => {
                                        const nextPosition = Number(e.target.value) as WorldbookPosition;
                                        setTempPosition(nextPosition);
                                        trackEvent('切换世界书注入位置', { position: nextPosition });
                                    }}
                                    className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                >
                                    {(Object.entries(WORLDBOOK_POSITION_LABELS) as [string, string][])
                                        // outlet 只給從 ST 導入的條目顯示，自己選了也不會生效
                                        .filter(([value]) => value !== '7' || tempPosition === 7)
                                        .map(([value, label]) => (
                                        <option key={value} value={value}>
                                            {label}{value === '1' ? '（默認 · 舊版位置）' : ''}
                                        </option>
                                    ))}
                                </select>
                                <p className="text-[10px] leading-relaxed text-slate-400 mt-2 px-1">
                                    {WORLDBOOK_POSITION_DESCRIPTIONS[tempPosition]}
                                </p>
                            </div>

                            {tempPosition === 4 && (
                                <div className="grid grid-cols-2 gap-3 animate-fade-in">
                                    <div>
                                        <label className="text-xs font-bold text-slate-400 mb-2 block">消息深度</label>
                                        <input
                                            type="number"
                                            min={0}
                                            value={tempDepth}
                                            onChange={e => setTempDepth(Number(e.target.value))}
                                            className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                        />
                                        <p className="text-[10px] text-slate-400 mt-1 px-1">0 最靠近最新消息，數字越大越往前。</p>
                                    </div>
                                    <div>
                                        <label className="text-xs font-bold text-slate-400 mb-2 block">消息角色</label>
                                        <select
                                            value={tempRole}
                                            onChange={e => setTempRole(Number(e.target.value) as WorldbookDepthRole)}
                                            className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                        >
                                            {(Object.entries(WORLDBOOK_ROLE_LABELS) as [string, string][]).map(([value, label]) => (
                                                <option key={value} value={value}>{label}</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>
                            )}

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-xs font-bold text-slate-400 mb-2 block">插入順序</label>
                                    <input
                                        type="number"
                                        value={tempOrder}
                                        onChange={e => setTempOrder(Number(e.target.value))}
                                        className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all"
                                    />
                                </div>
                                <div>
                                    <label className="flex items-center gap-2 text-xs font-bold text-slate-400 mb-2">
                                        <input type="checkbox" checked={tempUseProbability} onChange={e => setTempUseProbability(e.target.checked)} className="accent-indigo-500" />
                                        啟用隨機概率
                                    </label>
                                    <input
                                        type="number"
                                        min={0}
                                        max={100}
                                        disabled={!tempUseProbability}
                                        value={tempProbability}
                                        onChange={e => setTempProbability(Number(e.target.value))}
                                        className="w-full text-sm text-slate-700 bg-slate-50/80 border border-slate-200 rounded-xl px-4 py-3 outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all disabled:opacity-40"
                                    />
                                </div>
                            </div>
                            <div className="rounded-xl border border-indigo-100 bg-indigo-50/70 px-4 py-3 text-[10px] leading-relaxed text-indigo-700">
                                <span className="font-bold">未勾選“啟用隨機概率”不代表條目沒有激活。</span>
                                未勾選時會跳過隨機判定：只要條目已啟用且滿足常駐／關鍵詞條件，就會按 100% 通過；勾選後，才會在條件滿足時按上方百分比再次隨機判斷。
                            </div>
                        </div>

                        <div className="bg-white rounded-[1.5rem] border border-slate-200/70 p-5 shadow-sm shadow-slate-200/40">
                            <div className="text-[11px] font-bold tracking-[0.14em] text-indigo-500 uppercase">設定內容</div>
                            <p className="text-[10px] text-slate-400 mt-1 mb-3">支持 Markdown；這裡只填寫實際需要注入模型的內容。</p>
                            <ExpandableTextarea title="條目內容" 
                                value={tempContent}
                                onChange={v => setTempContent(v)}
                                placeholder="在此輸入詳細的設定內容，支持 Markdown 格式..." 
                                className="w-full h-80 bg-slate-50/80 border border-slate-200 rounded-2xl p-4 text-sm text-slate-700 leading-relaxed resize-none outline-none focus:bg-white focus:border-indigo-400 focus:ring-4 focus:ring-indigo-50 transition-all font-mono"
                            />
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    // LIST VIEW
    return (
        <div className="h-full w-full relative overflow-hidden font-sans bg-slate-100 flex flex-col">
            {ghost}
            {/* Background Atmosphere */}
            <div className="absolute inset-0 bg-gradient-to-br from-indigo-50 via-slate-100 to-violet-50 pointer-events-none"></div>
            <div className="absolute -top-20 -right-20 w-64 h-64 bg-indigo-200/20 rounded-full blur-3xl pointer-events-none"></div>
            <div className="absolute bottom-0 left-0 w-full h-32 bg-gradient-to-t from-white/80 to-transparent pointer-events-none z-10"></div>

            {/* Header */}
            <div className="bg-white/70 backdrop-blur-xl border-b border-white/40 shrink-0 sticky top-0 z-20 shadow-sm" style={{ paddingTop: 'var(--safe-top)' }}>
                <div className="flex items-center px-6 py-3">
                    <div className="flex justify-between items-center w-full">
                        <button onClick={closeApp} className="p-2 -ml-2 rounded-full hover:bg-black/5 active:scale-90 transition-transform">
                            <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6 text-slate-600"><path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5 8.25 12l7.5-7.5" /></svg>
                        </button>
                        <span className="font-bold text-slate-700 text-lg tracking-wide flex items-center gap-2">
                            <DiamondsFour size={18} className="text-indigo-500" /> 世界書
                        </span>
                        <div className="flex items-center gap-2">
                            <AskSoreButton compact location="worldbook" />
                            {worldbooks.length > 0 && (
                                <button
                                    onClick={() => {
                                        if (isSelecting) { leaveSelectionMode(); return; }
                                        setSelectedBookIds(new Set());
                                        setIsSelecting(true);
                                        trackEvent('进入批量管理模式');
                                    }}
                                    className={`h-9 px-3 rounded-full border text-xs font-bold shadow-sm flex items-center gap-1.5 active:scale-90 transition-all ${isSelecting ? 'bg-slate-100 text-slate-600 border-slate-200' : 'bg-white/80 text-indigo-500 border-white'}`}
                                    title={isSelecting ? '退出批量管理' : '批量管理世界書'}
                                >
                                    {isSelecting ? <X size={15} weight="bold" /> : <Check size={15} weight="bold" />}
                                    {isSelecting ? '取消' : '管理'}
                                </button>
                            )}
                            <input ref={importRef} type="file" accept=".json,.png,application/json,image/png" className="hidden" onChange={handleImport} />
                            <button
                                onClick={() => { setShowImportConfirm(true); trackEvent('打开导入世界书弹窗'); }}
                                className="w-9 h-9 bg-white/80 text-indigo-500 border border-white rounded-full shadow-sm flex items-center justify-center active:scale-90 transition-transform"
                                title="導入標準世界書"
                            >
                                <UploadSimple size={18} weight="bold" />
                            </button>
                            <button onClick={handleCreate} className="w-9 h-9 bg-indigo-500 text-white rounded-full shadow-lg shadow-indigo-200 flex items-center justify-center active:scale-90 transition-transform hover:bg-indigo-600">
                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2.5} stroke="currentColor" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" d="M12 4.5v15m7.5-7.5h-15" /></svg>
                            </button>
                        </div>
                    </div>
                </div>
            </div>

            {isSelecting && (
                <div className="relative z-10 shrink-0 bg-white/90 backdrop-blur-xl border-b border-indigo-100 px-5 py-2.5 flex items-center gap-3 shadow-sm">
                    <button
                        onClick={toggleSelectAll}
                        className="flex items-center gap-2 text-xs font-bold text-indigo-600 active:scale-95 transition-transform"
                    >
                        <span className={`w-5 h-5 rounded-md border flex items-center justify-center ${selectedBookIds.size === worldbooks.length ? 'bg-indigo-500 border-indigo-500 text-white' : 'bg-white border-slate-300 text-transparent'}`}>
                            <Check size={13} weight="bold" />
                        </span>
                        {selectedBookIds.size === worldbooks.length ? '取消全選' : '全選'}
                    </button>
                    <span className="text-[11px] text-slate-400">已選 {selectedBookIds.size} / {worldbooks.length}</span>
                    <button
                        onClick={() => setShowBulkDeleteConfirm(true)}
                        disabled={selectedBookIds.size === 0}
                        className="ml-auto px-3 py-1.5 rounded-full bg-red-500 text-white text-xs font-bold flex items-center gap-1.5 shadow-sm shadow-red-200 active:scale-95 transition-all disabled:opacity-40 disabled:shadow-none"
                    >
                        <Trash size={14} weight="bold" /> 刪除
                    </button>
                </div>
            )}

            {/* Content List */}
            <div ref={listRef} className="flex-1 overflow-y-auto p-5 pb-24 space-y-4 no-scrollbar relative z-0">
                <div className="rounded-2xl border border-indigo-100/80 bg-white/75 backdrop-blur-md p-4 shadow-sm text-slate-600">
                    <div className="flex items-center gap-2 text-xs font-bold text-indigo-600">
                        <BookOpen size={16} weight="bold" /> 世界書是做什麼的？
                    </div>
                    <p className="mt-2 text-[11px] leading-relaxed">
                        世界書是一組按條件提供給 AI 的補充設定，可用於世界觀、人物關係、地點和規則等內容。它不會自己發消息，也不等同於角色記憶。
                    </p>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                        創建或導入後，在角色編輯頁的“擴展設定”中掛載給某些角色，或打開那一組的“全局啟用”讓所有角色都讀得到；聊天生成回覆時，已啟用並滿足常駐或關鍵詞條件（以及可選的概率判定）的條目才會注入提示詞。
                    </p>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                        按住條目最前面的六個點就能拖：上下換順序，拖到別組的組名上就搬過去。“插入順序”一樣的條目，照這裡由上到下送給 AI；數字不同的，小的先送。
                    </p>
                    <p className="mt-2 rounded-xl bg-indigo-50 px-3 py-2 text-[10px] leading-relaxed text-indigo-700">
                        注意：“啟用隨機概率”未點亮 = 不使用隨機抽取，條件滿足時按 100% 通過；並不是“未激活”。
                    </p>
                </div>

                {Object.keys(groupedBooks).length === 0 && (
                    <div className="flex flex-col items-center justify-center h-64 text-slate-400 gap-4 opacity-60">
                        <BookOpen size={48} className="text-slate-400" />
                        <span className="text-xs font-medium">世界還是空白的...</span>
                    </div>
                )}

                {Object.entries(groupedBooks).map(([category, books]) => {
                    const totalPages = Math.max(1, Math.ceil(books.length / PAGE_SIZE));
                    const currentPage = Math.min(categoryPages[category] || 1, totalPages);
                    const pagedBooks = books.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);
                    // 拖到一半翻頁：正在拖的那條留在畫面外，手勢才不會斷
                    const dragged = drag && expandedCategory === category && !pagedBooks.some(book => book.id === drag.item.id) ? books.find(book => book.id === drag.item.id) : undefined;
                    const dropHere = drag?.target?.category === category ? drag.target : null;
                    const lineBefore = (id: string) => dropHere && !dropHere.page && expandedCategory === category && dropHere.beforeId === id;
                    const shownRows = pagedBooks.filter(book => book.id !== drag?.item.id);
                    const lineAtEnd = dropHere && !dropHere.page && expandedCategory === category && !shownRows.some(book => book.id === dropHere.beforeId);
                    return (
                    <div key={category} className="animate-slide-up" data-drag-group={category}>
                        {/* Category Header */}
                        <div
                            onClick={() => toggleCategory(category)}
                            data-drag-part="header"
                            className={`flex items-center gap-2 py-2 px-1 cursor-pointer select-none group rounded-xl ${dropHere && (dropHere.page?.step === -1 || expandedCategory !== category) ? 'bg-primary/15' : ''}`}
                        >
                            <div className={`transition-transform duration-300 ${expandedCategory === category ? 'rotate-90' : ''}`}>
                                <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20" fill="currentColor" className="w-4 h-4 text-slate-400 group-hover:text-indigo-500"><path fillRule="evenodd" d="M7.21 14.77a.75.75 0 01.02-1.06L11.168 10 7.23 6.29a.75.75 0 111.04-1.08l4.5 4.25a.75.75 0 010 1.08l-4.5 4.25a.75.75 0 01-1.06-.02z" clipRule="evenodd" /></svg>
                            </div>
                            <h3 className="min-w-0 flex-1 break-words text-xs font-bold text-slate-500 uppercase tracking-wider group-hover:text-indigo-600 transition-colors">{category}</h3>
                            {globalCats.has(category) && <span className="shrink-0 rounded-full bg-emerald-50 px-2 py-0.5 text-[9px] font-bold text-emerald-600 border border-emerald-100">全局</span>}
                            <span className="text-[9px] bg-white/50 px-1.5 rounded text-slate-400 border border-white/50">{books.length}</span>
                            <button
                                onClick={(event) => handleExportGroup(event, category, books)}
                                className="ml-auto p-2 -my-2 rounded-full text-slate-400 hover:text-indigo-600 hover:bg-white/70 active:scale-90 transition-all"
                                title="導出該組為標準世界書"
                            >
                                <DownloadSimple size={16} weight="bold" />
                            </button>
                        </div>

                        {!isSelecting && <div className="flex items-center justify-end gap-3 px-2 pb-1">
                            <button type="button" role="switch" aria-checked={globalCats.has(category)} aria-label={`「${category}」全局啟用`}
                                onClick={() => void toggleGroupGlobal(category, books)}
                                className="mr-auto flex items-center gap-1.5 py-1 text-[11px] text-slate-500"
                                title="開了之後所有角色、所有聊天都讀得到這組，不用一個一個掛">
                                <span className={`w-7 h-4 rounded-full p-0.5 flex items-center transition-colors ${globalCats.has(category) ? 'bg-emerald-500' : 'bg-slate-200'}`}>
                                    <span className={`w-3 h-3 bg-white rounded-full shadow-sm transition-transform ${globalCats.has(category) ? 'translate-x-3' : ''}`} />
                                </span>
                                全局啟用
                            </button>
                            <AskSoreButton compact location="worldbook" targetId={category} targetName={category} />
                            <button type="button" className="text-[11px] text-indigo-500 py-1" onClick={() => setGroupEditor({ category, name: category, mode: 'keep' })}>編輯整組</button>
                            <button type="button" className="text-[11px] text-slate-400 py-1" onClick={() => { setSelectedBookIds(new Set(books.map(book => book.id))); setShowBulkDeleteConfirm(true); }}>刪除整組</button>
                        </div>}

                        {/* Group Items */}
                        <div className={`space-y-3 pl-2 transition-all duration-300 ${expandedCategory === category ? 'opacity-100 mt-2' : 'max-h-0 opacity-0 overflow-hidden'}`}>
                            {(dragged ? [...pagedBooks, dragged] : pagedBooks).map(book => (
                                <React.Fragment key={book.id}>
                                {lineBefore(book.id) && <DropLine />}
                                <div data-drag-book={book.id} className={`bg-white/60 backdrop-blur-md rounded-2xl border border-white/60 shadow-sm hover:shadow-md transition-all group relative overflow-hidden ${drag?.item.id !== book.id ? '' : dragged ? 'h-0 opacity-0 border-0' : 'opacity-40'}`}>
                                    {/* Item Header */}
                                    <div className="flex items-start">
                                        {!isSelecting && <DragHandle className="mt-3 ml-1.5" label={book.title} onStart={e => startDrag({ kind: 'book', id: book.id, label: book.title }, e)} />}
                                        <div 
                                            onClick={() => isSelecting ? toggleBookSelection(book.id) : togglePreview(book.id)}
                                            className={`flex-1 min-w-0 py-4 cursor-pointer flex justify-between items-start ${isSelecting ? 'pl-4 pr-4' : 'pl-1'}`}
                                        >
                                            {isSelecting && (
                                                <span className={`w-5 h-5 mt-0.5 mr-3 shrink-0 rounded-md border flex items-center justify-center transition-colors ${selectedBookIds.has(book.id) ? 'bg-indigo-500 border-indigo-500 text-white' : 'bg-white border-slate-300 text-transparent'}`}>
                                                    <Check size={13} weight="bold" />
                                                </span>
                                            )}
                                            <div className="flex-1 min-w-0">
                                                <div className="flex items-center gap-2 mb-1">
                                                    <div className={`w-1.5 h-1.5 rounded-full ${previewBookId === book.id ? 'bg-indigo-400' : 'bg-slate-300'}`}></div>
                                                    <h4 className={`text-sm font-bold truncate transition-colors ${previewBookId === book.id ? 'text-indigo-700' : 'text-slate-700'}`}>{book.title}</h4>
                                                </div>
                                                <div className="text-[10px] text-slate-400 font-mono pl-3.5">
                                                    Updated: {new Date(book.updatedAt).toLocaleDateString()}
                                                </div>
                                                <div className="flex flex-wrap gap-1.5 mt-2 pl-3.5">
                                                    <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${book.disable ? 'bg-slate-200 text-slate-500' : 'bg-indigo-50 text-indigo-500'}`}>
                                                        {book.disable ? '已停用' : (book.constant ?? !(book.key && book.key.length > 0)) ? '常駐' : '關鍵詞'}
                                                    </span>
                                                    <span className="text-[9px] px-2 py-0.5 rounded-full bg-white/70 text-slate-400">
                                                        {WORLDBOOK_POSITION_LABELS[book.position ?? 1]}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                        {!isSelecting && <div className="flex items-center shrink-0 pt-3 pr-2">
                                            <RowCopyButton label={book.title} onCopy={() => void handleCopy(book)} />
                                            <button 
                                                onClick={(e) => { e.stopPropagation(); handleEdit(book); }} 
                                                className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-white text-slate-400 hover:text-indigo-600 transition-colors"
                                                title="編輯"
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="m16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0 1 15.75 21H5.25A2.25 2.25 0 0 1 3 18.75V8.25A2.25 2.25 0 0 1 5.25 6H10" /></svg>
                                            </button>
                                            <button 
                                                onClick={(e) => requestDelete(e, book)} 
                                                className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-red-50 text-slate-300 hover:text-red-500 transition-colors"
                                                title="刪除"
                                            >
                                                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-4 h-4"><path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" /></svg>
                                            </button>
                                        </div>}
                                    </div>

                                    {/* Expanded Content Preview */}
                                    {previewBookId === book.id && (
                                        <div className="px-4 pb-4 pt-0 animate-fade-in">
                                            <div className="h-px w-full bg-gradient-to-r from-transparent via-slate-200 to-transparent mb-3"></div>
                                            <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap font-light select-text">
                                                {book.content || <span className="italic text-slate-400">暫無內容...</span>}
                                            </p>
                                        </div>
                                    )}
                                </div>
                                </React.Fragment>
                            ))}
                            {lineAtEnd && <DropLine />}

                            {/* Pagination */}
                            {totalPages > 1 && (
                                <div data-drag-part="pager" className="flex items-center justify-center gap-2 pt-1 pb-2 select-none">
                                    <button
                                        onClick={() => setCategoryPage(category, currentPage - 1)}
                                        disabled={currentPage <= 1}
                                        className={`px-3 py-1.5 rounded-full text-xs font-bold border text-slate-500 shadow-sm active:scale-95 transition-transform disabled:opacity-40 disabled:active:scale-100 ${dropHere?.page?.step === -1 ? 'bg-primary/25 border-primary/40' : 'bg-white/70 border-white/60'}`}
                                    >
                                        上一頁
                                    </button>
                                    <span className="text-[11px] font-mono text-slate-400 min-w-[3rem] text-center">{currentPage} / {totalPages}</span>
                                    <button
                                        onClick={() => setCategoryPage(category, currentPage + 1)}
                                        disabled={currentPage >= totalPages}
                                        className={`px-3 py-1.5 rounded-full text-xs font-bold border text-slate-500 shadow-sm active:scale-95 transition-transform disabled:opacity-40 disabled:active:scale-100 ${dropHere?.page?.step === 1 ? 'bg-primary/25 border-primary/40' : 'bg-white/70 border-white/60'}`}
                                    >
                                        下一頁
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                    );
                })}
            </div>

            {/* Import Notice Modal */}
            <Modal
                isOpen={showImportConfirm}
                title="導入世界書"
                onClose={() => setShowImportConfirm(false)}
                footer={
                    <div className="flex gap-3 w-full">
                        <button
                            onClick={() => setShowImportConfirm(false)}
                            className="flex-1 py-3 bg-slate-100 text-slate-600 font-bold rounded-2xl active:scale-95 transition-transform"
                        >
                            取消
                        </button>
                        <button
                            onClick={confirmImport}
                            className="flex-1 py-3 bg-indigo-500 text-white font-bold rounded-2xl shadow-lg shadow-indigo-200 active:scale-95 transition-transform hover:bg-indigo-600"
                        >
                            確定
                        </button>
                    </div>
                }
            >
                <div className="py-3 text-sm text-slate-600 flex flex-col items-center gap-4">
                    <div className="w-14 h-14 bg-amber-50 rounded-full flex items-center justify-center text-amber-500 ring-8 ring-amber-50/50">
                        <WarningCircle size={28} weight="fill" />
                    </div>
                    <p className="text-center leading-6">
                        請注意，如果導入的不是您的作品，請確定該世界書的作者允許該世界書用於免費小手機。
                    </p>
                </div>
            </Modal>

            <Modal isOpen={!!groupEditor} title="編輯整組世界書" onClose={() => { if (!savingGroup) setGroupEditor(null); }}
                footer={<button disabled={savingGroup} onClick={saveGroup} className="w-full py-3 rounded-2xl bg-indigo-500 text-white font-bold disabled:opacity-50">{savingGroup ? '保存中…' : '保存整組'}</button>}>
                {groupEditor && <div className="space-y-4 text-sm text-slate-600">
                    <label className="block">分組名稱<input aria-label="分組名稱" value={groupEditor.name} onChange={event => setGroupEditor({ ...groupEditor, name: event.target.value })} className="mt-2 w-full rounded-xl border border-slate-200 p-3" /></label>
                    <label className="block">整組觸發方式<select aria-label="整組觸發方式" value={groupEditor.mode} onChange={event => setGroupEditor({ ...groupEditor, mode: event.target.value as 'keep' | 'constant' | 'keyword' })} className="mt-2 w-full rounded-xl border border-slate-200 p-3">
                        <option value="keep">保持各條目原設置</option><option value="constant">全部常駐</option><option value="keyword">全部關鍵詞觸發</option>
                    </select></label>
                    <p className="text-xs leading-relaxed text-slate-400">修改本組全部 {groupedBooks[groupEditor.category]?.length || 0} 條，並同步到已經掛載它們的角色。保留原有條目、關鍵詞和掛載關係；不會給其他角色新增掛載。停用的條目仍保持停用。</p>
                </div>}
            </Modal>

            <Modal
                isOpen={showBulkDeleteConfirm}
                title="批量刪除確認"
                onClose={closeBulkDelete}
                footer={
                    <div className="flex gap-3 w-full">
                        <button onClick={closeBulkDelete} className="flex-1 py-3 bg-slate-100 text-slate-600 font-bold rounded-2xl active:scale-95 transition-transform">取消</button>
                        <button onClick={confirmBulkDelete} disabled={deletingBooks} className="flex-1 py-3 bg-red-500 text-white font-bold rounded-2xl shadow-lg shadow-red-200 active:scale-95 transition-transform">刪除 {selectedBookIds.size} 條</button>
                    </div>
                }
            >
                <div className="text-center py-4 text-sm text-slate-600 flex flex-col items-center gap-3">
                    <div className="w-12 h-12 bg-red-50 rounded-full flex items-center justify-center text-red-500 mb-1">
                        <Trash size={24} weight="bold" />
                    </div>
                    <div>
                        確定要刪除選中的 <span className="font-bold text-slate-900">{selectedBookIds.size}</span> 條世界書嗎？
                        <br/><span className="text-xs text-red-400 opacity-80 mt-1 block">將同時從已掛載的角色中移除，且無法撤銷。</span>
                    </div>
                </div>
            </Modal>

            {/* Delete Confirmation Modal */}
            <Modal 
                isOpen={showDeleteConfirm} 
                title="刪除確認" 
                onClose={() => setShowDeleteConfirm(false)}
                footer={
                    <div className="flex gap-3 w-full">
                        <button onClick={() => setShowDeleteConfirm(false)} className="flex-1 py-3 bg-slate-100 text-slate-600 font-bold rounded-2xl active:scale-95 transition-transform">取消</button>
                        <button onClick={confirmDelete} className="flex-1 py-3 bg-red-500 text-white font-bold rounded-2xl shadow-lg shadow-red-200 active:scale-95 transition-transform">確認刪除</button>
                    </div>
                }
            >
                <div className="text-center py-4 text-sm text-slate-600 flex flex-col items-center gap-3">
                    <div className="w-12 h-12 bg-red-50 rounded-full flex items-center justify-center text-red-500 mb-1">
                        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6"><path strokeLinecap="round" strokeLinejoin="round" d="m14.74 9-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 0 1-2.244 2.077H8.084a2.25 2.25 0 0 1-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 0 0-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 0 1 3.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 0 0-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 0 0-7.5 0" /></svg>
                    </div>
                    <div>
                        確定要刪除 <span className="font-bold text-slate-900">"{editingBook?.title}"</span> 嗎？
                        <br/><span className="text-xs text-red-400 opacity-80 mt-1 block">此操作無法撤銷。</span>
                    </div>
                </div>
            </Modal>
        </div>
    );
};

export default WorldbookApp;
