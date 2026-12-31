import React from 'react';

/**
 * 「使用情況」頁的載入佔位：置中的轉圈加一行字（照上游 SullyOS）。
 * 單獨一個檔，是因為頁面本身懶載入：頁面程式還在下載時 Settings.tsx 拿它佔位，統計第一次算的時候頁面裡也用它，兩處看起來接得上。
 */
export default function UsageLoading({ text, children }: { text: string; children?: React.ReactNode }) {
    return <div role="status" className="flex flex-col items-center gap-3 px-4 py-12 text-center">
        <span aria-hidden="true" className="h-7 w-7 rounded-full border-[3px] border-slate-200 border-t-primary motion-safe:animate-spin" />
        <p className="text-xs font-semibold text-slate-500">{text}</p>
        {children}
    </div>;
}
