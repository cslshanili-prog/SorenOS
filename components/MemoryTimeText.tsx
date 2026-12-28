import React from 'react';
import type { MemoryNode } from '../utils/memoryPalace/types';
import { anchorDisplayKey, relativeTimeAnnotations } from '../utils/memoryPalace/relativeTime';
import { displayMemoryContent } from '../utils/memoryPalace/sourceLabel';

/**
 * Generated dates are distinct read-only spans, never editable source text.
 * absentNames：角色之間的記憶開頭以前寫「用戶不在場」，畫面上換成這個角色認識的你的名字（存的不動，2026-12-28）。
 */
export function MemoryTimeText({ node, enabled, maxLength, absentNames }: { node: MemoryNode; enabled: boolean; maxLength?: number; absentNames?: readonly string[] }) {
    const raw = node.content || '';
    const shown = displayMemoryContent(raw, absentNames);
    // 換掉的只有開頭那句〔…〕：後面的補註位置照長度差挪過去
    const delta = shown.length - raw.length;
    const prefixEnd = delta ? raw.indexOf('〕') + 1 : 0;
    const content = maxLength && shown.length > maxLength ? shown.slice(0, maxLength) + '...' : shown;
    const annotations = relativeTimeAnnotations(node, enabled)
        .map(a => (delta && a.end >= prefixEnd ? { ...a, end: a.end + delta } : a))
        .filter(a => !maxLength || a.end <= maxLength);
    if (!annotations.length) return <>{content}</>;
    const parts: React.ReactNode[] = [];
    let offset = 0;
    for (const annotation of annotations) {
        parts.push(content.slice(offset, annotation.end));
        parts.push(<span key={annotation.end} title={`系統補註 · 參照日 ${anchorDisplayKey(node.relativeTimeAnchor!)} · 修改相對措辭可調整日期`}
            style={{ color: '#7c3aed', backgroundColor: '#7c3aed0d', borderRadius: 3 }}>
            〔{annotation.label}〕
        </span>);
        offset = annotation.end;
    }
    parts.push(content.slice(offset));
    return <>{parts}</>;
}
