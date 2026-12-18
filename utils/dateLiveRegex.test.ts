import { describe, expect, it } from 'vitest';
import {
    cloneableEnv, createLiveRegexCore, createLiveRegexRunner, runLiveRegex,
    type LiveRegexReply, type LiveRegexRequest, type WorkerLike,
} from './dateLiveRegex';
import { applyRegexScripts, REGEX_PLACEMENT } from './meetingPreset/regex';
import type { MeetingRegexScript } from './meetingPreset/types';

const script = (over: Partial<MeetingRegexScript>): MeetingRegexScript => ({
    id: 'r1', scriptName: 'r1', findRegex: '', replaceString: '', trimStrings: [], placement: [2],
    disabled: false, markdownOnly: false, promptOnly: false, runOnEdit: true, substituteRegex: 0, minDepth: null, maxDepth: null,
    ...over,
});
const env = { charName: '煦', userName: 'Liora', vars: {}, globalVars: {} };
const card = script({ id: 'card', findRegex: '/<gossip>([\\s\\S]*?)<\\/gossip>/g', replaceString: '<div class="g">$1 {{random::★::☆::♡}}</div>' });
const hideOld = script({ id: 'old', findRegex: '/<snow>[\\s\\S]*?<\\/snow>/g', replaceString: '', markdownOnly: true, minDepth: 3 });
const scripts = [card, hideOld];

/** 假的 Worker：訊息照真的那樣交給 createLiveRegexCore，回覆下一個 microtask 才回來 */
function fakeWorker(opts: { stall?: () => boolean } = {}) {
    const sent: LiveRegexRequest[] = [];
    let terminated = false;
    const w: WorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(message) {
            sent.push(message);
            if (opts.stall?.()) return;
            handle(message);
        },
        terminate() { terminated = true; },
    };
    const handle = createLiveRegexCore((reply: LiveRegexReply) => {
        queueMicrotask(() => { if (!terminated) w.onmessage?.({ data: reply }); });
    });
    return { w, sent, get terminated() { return terminated; } };
}

/** 手動推進的計時器 */
function manualTimers() {
    const timers = new Map<number, () => void>();
    let next = 1;
    return {
        setTimer: (fn: () => void) => { const id = next++; timers.set(id, fn); return id; },
        clearTimer: (h: unknown) => { timers.delete(h as number); },
        fireAll: () => { const fns = [...timers.values()]; timers.clear(); fns.forEach(fn => fn()); },
        get size() { return timers.size; },
    };
}

const text = '「早。」<gossip>八卦</gossip><snow>雪</snow>';

describe('見面生成中的正則：背景執行緒那半', () => {
    it('跟寫完那則同一份 applyRegexScripts，種子一樣結果一樣', () => {
        const store = runLiveRegex(text, scripts, env, 'store', undefined, 42);
        expect(store).toBe(applyRegexScripts(text, scripts, { placement: REGEX_PLACEMENT.aiOutput, stage: 'store', env: { ...env, randomSeed: 42 } }));
        // 顯示那段帶深度：生成中那則是最新一則（深度 0），看深度的正則不會拿掉它
        expect(runLiveRegex(text, scripts, env, 'display', 0, 42)).toContain('<snow>雪</snow>');
        expect(runLiveRegex(text, scripts, env, 'display', 5, 42)).not.toContain('<snow>');
        expect(runLiveRegex(text, [], env, 'store')).toBe(text);
    });

    it('亂數函式傳不過去：環境只帶能複製的', () => {
        const withRng = { ...env, rng: () => 0.5 };
        expect(cloneableEnv(withRng)).toEqual(env);
        expect(() => structuredClone(cloneableEnv(withRng))).not.toThrow();
    });

    it('設定對不上就不算（換預設的那一刻還在路上的字）', () => {
        const replies: LiveRegexReply[] = [];
        const handle = createLiveRegexCore(r => replies.push(r));
        handle({ type: 'config', configId: 2, scripts, env });
        handle({ type: 'run', id: 1, configId: 1, text, stage: 'store' });
        handle({ type: 'run', id: 2, configId: 2, text, stage: 'store', seed: 7 });
        expect(replies[0]).toEqual({ id: 1, error: 'config-mismatch' });
        expect((replies[1] as any).text).toBe(runLiveRegex(text, scripts, env, 'store', undefined, 7));
    });
});

describe('見面生成中的正則：主執行緒那半', () => {
    it('交給 Worker 算，結果跟主執行緒算的一樣；設定只送一次', async () => {
        const fake = fakeWorker();
        const runner = createLiveRegexRunner({ makeWorker: () => fake.w });
        runner.configure(scripts, env);
        const a = await runner.run(text, 'store', { seed: 9 });
        const b = await runner.run(text + '後來', 'display', { depth: 0, seed: 9 });
        expect(a).toBe(runLiveRegex(text, scripts, env, 'store', undefined, 9));
        expect(b).toBe(runLiveRegex(text + '後來', scripts, env, 'display', 0, 9));
        expect(fake.sent.filter(m => m.type === 'config')).toHaveLength(1);
        expect(runner.offThread).toBe(true);
        // 換了預設才再送
        runner.configure([card], env);
        await runner.run(text, 'store');
        expect(fake.sent.filter(m => m.type === 'config')).toHaveLength(2);
        runner.dispose();
    });

    it('沒有正則或沒有字就不送', async () => {
        const fake = fakeWorker();
        const runner = createLiveRegexRunner({ makeWorker: () => fake.w });
        runner.configure([], env);
        expect(await runner.run(text, 'store')).toBe(text);
        runner.configure(scripts, env);
        expect(await runner.run('', 'store')).toBe('');
        expect(fake.sent).toHaveLength(0);
    });

    it('開不了 Worker 就在主執行緒算', async () => {
        const runner = createLiveRegexRunner({});
        runner.configure(scripts, env);
        expect(await runner.run(text, 'store', { seed: 3 })).toBe(runLiveRegex(text, scripts, env, 'store', undefined, 3));
        expect(runner.offThread).toBe(false);
        const nullWorker = createLiveRegexRunner({ makeWorker: () => null });
        nullWorker.configure(scripts, env);
        expect(await nullWorker.run(text, 'store', { seed: 3 })).toBe(runLiveRegex(text, scripts, env, 'store', undefined, 3));
        const throwing = createLiveRegexRunner({ makeWorker: () => { throw new Error('no worker'); } });
        throwing.configure(scripts, env);
        expect(await throwing.run(text, 'store', { seed: 3 })).toBe(runLiveRegex(text, scripts, env, 'store', undefined, 3));
    });

    it('卡死：收掉 Worker、開新的再送設定；連著卡兩次就不再試', async () => {
        const timers = manualTimers();
        let stall = true;
        const made: ReturnType<typeof fakeWorker>[] = [];
        const runner = createLiveRegexRunner({
            makeWorker: () => { const f = fakeWorker({ stall: () => stall }); made.push(f); return f.w; },
            setTimer: timers.setTimer,
            clearTimer: timers.clearTimer,
        });
        runner.configure(scripts, env);

        const first = runner.run(text, 'store');
        timers.fireAll();
        await expect(first).rejects.toThrow('hang');
        expect(made[0].terminated).toBe(true);
        expect(runner.gaveUp).toBe(false);

        // 第二次開新的 Worker，設定重送；這次算得完，卡死次數歸零
        stall = false;
        expect(await runner.run(text, 'store', { seed: 1 })).toBe(runLiveRegex(text, scripts, env, 'store', undefined, 1));
        expect(made).toHaveLength(2);
        expect(made[1].sent[0].type).toBe('config');
        expect(timers.size).toBe(0);

        stall = true;
        const third = runner.run(text, 'store');
        timers.fireAll();
        await expect(third).rejects.toThrow('hang');
        const fourth = runner.run(text, 'store');
        timers.fireAll();
        await expect(fourth).rejects.toThrow('hang');
        expect(runner.gaveUp).toBe(true);
        await expect(runner.run(text, 'store')).rejects.toThrow('gave-up');
    });

    it('Worker 載不起來（onerror）之後都在主執行緒算', async () => {
        const fake = fakeWorker({ stall: () => true });
        const runner = createLiveRegexRunner({ makeWorker: () => fake.w });
        runner.configure(scripts, env);
        const job = runner.run(text, 'store');
        fake.w.onerror?.(new Event('error'));
        await expect(job).rejects.toThrow('worker-error');
        expect(await runner.run(text, 'store', { seed: 2 })).toBe(runLiveRegex(text, scripts, env, 'store', undefined, 2));
        expect(runner.offThread).toBe(false);
    });

    it('收掉時還在算的那份直接作廢', async () => {
        const fake = fakeWorker({ stall: () => true });
        const runner = createLiveRegexRunner({ makeWorker: () => fake.w });
        runner.configure(scripts, env);
        const job = runner.run(text, 'store');
        runner.dispose();
        await expect(job).rejects.toThrow('disposed');
        expect(fake.terminated).toBe(true);
    });
});
