/**
 * 清單裡複製一條時的名字：「名字（副本）」，已經有了就「（副本 2）」「（副本 3）」…
 * 複製的本身就是副本時照原本的名字往下數，不會疊成「（副本）（副本）」。
 */
export const copyNameFor = (name: string, taken: Iterable<string>): string => {
    const base = name.replace(/（副本(?: \d+)?）$/, '');
    const used = new Set(taken);
    for (let n = 1; ; n += 1) {
        const next = `${base}（副本${n > 1 ? ` ${n}` : ''}）`;
        if (!used.has(next)) return next;
    }
};
