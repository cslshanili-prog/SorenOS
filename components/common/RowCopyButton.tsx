import React from 'react';
import { Copy } from '@phosphor-icons/react';

/** 清單每列的複製鍵（預設條目、正則、世界書條目共用） */
const RowCopyButton: React.FC<{ label: string; onCopy: () => void; className?: string }> = ({ label, onCopy, className }) => (
    <button type="button" aria-label={`複製 ${label}`} title="複製"
        onClick={e => { e.stopPropagation(); onCopy(); }}
        className={`w-8 h-8 shrink-0 flex items-center justify-center rounded-lg text-slate-400 active:bg-slate-100 active:scale-95 ${className || ''}`}>
        <Copy size={17} aria-hidden />
    </button>
);

export default RowCopyButton;
