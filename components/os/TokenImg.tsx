import React from 'react';
import { useBlobRefUrl, useOriginalImageUrl } from '../../utils/blobRef';

/**
 * 圖片改存 Blob 後的通用渲染組件（見 utils/blobRef.ts）。
 * 把「blobref 令牌 / 舊 data: / http(s)」統一解析成可直接用的 url 再餵給 <img>，
 * 令牌解析出的 objectURL 會在卸載 / value 變化時自動回收，不洩漏。
 * 非令牌值原樣透傳，行為與普通 <img> 一致。
 *
 * `original`：把照片放大看的地方要帶。用戶接了圖片雲端、本機只留縮圖時，會去雲端抓原圖換上去
 * （plans/image-cloud-storage.md 第 2 步）；列表、格子、氣泡不要帶，滑一滑就抓一整批。
 */
type Props = { value?: string | null } & React.ImgHTMLAttributes<HTMLImageElement>;

const OriginalImg: React.FC<Props> = ({ value, ...rest }) => <img src={useOriginalImageUrl(value)} {...rest} />;

const TokenImg: React.FC<Props & { original?: boolean }> = ({ original, ...props }) =>
    original ? <OriginalImg {...props} /> : <LocalImg {...props} />;

const LocalImg: React.FC<Props> = ({ value, ...rest }) => {
    const src = useBlobRefUrl(value ?? undefined);
    return <img src={src} {...rest} />;
};

export default TokenImg;
