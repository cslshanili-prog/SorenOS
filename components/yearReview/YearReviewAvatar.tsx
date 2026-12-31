import React, { useState } from 'react';
import TokenImg from '../os/TokenImg';
import { isImageValue } from '../../utils/blobRef';

/** 年度報告裡的圓形頭像：有圖用圖，沒有或讀不出來用名字的第一個字。 */
export default function YearReviewAvatar({ name, avatar, size, tone = 'light' }: {
    name: string;
    avatar?: string | null;
    size: number;
    /** light：淺底主色字；deep：深一檔的底，用在大頭像上 */
    tone?: 'light' | 'deep';
}) {
    const [failed, setFailed] = useState(false);
    const box: React.CSSProperties = { width: size, height: size, fontSize: Math.round(size * 0.4) };
    if (avatar && isImageValue(avatar) && !failed) {
        return <TokenImg value={avatar} alt="" aria-hidden="true" onError={() => setFailed(true)}
            className="shrink-0 rounded-full object-cover" style={box} />;
    }
    return <span aria-hidden="true" style={box}
        className={`flex shrink-0 items-center justify-center rounded-full font-bold ${tone === 'deep' ? 'bg-[#dfe5d6] text-[#4d5744]' : 'bg-[#eef1ea] text-[#66735a]'}`}>
        {Array.from(name.trim())[0] ?? ''}
    </span>;
}
