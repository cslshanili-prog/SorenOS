/**
 * 年度報告裡的返回鍵。系統的返回鍵只有一格（OSContext 的 registerBackHandler，後登記的蓋掉前面的），
 * 報告裡卻一層疊一層（選人、合影、捏人、指引），所以會話只登記一次，裡面的每一層在這裡排隊：
 * 最上面那層先接，接了（回 true）就停；都不接才輪到會話自己（回上一步或離開）。
 * 羈絆也用這一套（apps/BondApp.tsx 登記、BondHeader 排隊）；沒有包在 YearBackContext 裡的地方呼叫了不作用。
 */
import { createContext, useContext, useEffect, useRef } from 'react';

export type YearBackPush = (handler: () => boolean) => () => void;

export const YearBackContext = createContext<YearBackPush | null>(null);

/** 一層的返回鍵；active 是 false 時不排隊 */
export function useYearBack(handler: () => boolean, active = true) {
    const push = useContext(YearBackContext);
    const ref = useRef(handler);
    ref.current = handler;
    useEffect(() => {
        if (!push || !active) return;
        return push(() => ref.current());
    }, [push, active]);
}

/** 照排隊的順序從上往下問，回有沒有一層接了 */
export function runYearBack(stack: readonly (() => boolean)[]): boolean {
    for (let i = stack.length - 1; i >= 0; i--) if (stack[i]()) return true;
    return false;
}
