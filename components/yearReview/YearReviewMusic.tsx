/**
 * 年度報告的配樂：素材倉庫裡兩首隨機挑一首，只在進入年度報告時挑一次；選人、合影、翻頁、回看共用一個播放器，
 * 開場頁不放。靜音記在這台裝置上。
 */
import React, { createContext, useContext, useEffect, useRef, useState } from 'react';
import { MusicNotes } from '@phosphor-icons/react';
import { attachAudioMirrorFallback } from '../../utils/assetUrl';

// 素材倉庫（SullyOS-assets）裡的檔名，照倉庫寫簡體；轉成繁體會 404
const TRACKS = [
    'bgm/新年总结/01_0_A Letter by the Winter Hearth.mp3',
    'bgm/新年总结/02_0_A Letter by the Winter Hearth.mp3',
] as const;
export const YEAR_REVIEW_MUTED_KEY = 'year_review_bgm_muted_v1';
const VOLUME = 0.32;
const FADE_STEPS = 14;
const Music = createContext<{ muted: boolean; toggle: () => void } | null>(null);

function getMuted() {
    try { return localStorage.getItem(YEAR_REVIEW_MUTED_KEY) === '1'; }
    catch (error) {
        console.warn('[年度報告] 讀不到配樂的靜音設定', error);
        return false;
    }
}

export function YearReviewMusic({ children }: { children: React.ReactNode }) {
    const [track] = useState(() => TRACKS[Math.floor(Math.random() * TRACKS.length)]);
    const [muted, setMuted] = useState(getMuted);
    const player = useRef<{ audio: HTMLAudioElement; detach: () => void } | null>(null);

    useEffect(() => {
        if (muted || typeof Audio === 'undefined') return;
        let closed = false;
        let fade: number | undefined;

        function cancelRetry() {
            document.removeEventListener('click', play);
            document.removeEventListener('keydown', play);
        }
        function pause() {
            cancelRetry();
            window.clearInterval(fade);
            const audio = player.current?.audio;
            if (!audio) return;
            audio.pause();
            audio.volume = 0;
        }
        function fadeIn() {
            const audio = player.current?.audio;
            if (!audio || closed || document.hidden || audio.paused) return;
            cancelRetry();
            window.clearInterval(fade);
            let step = 0;
            fade = window.setInterval(() => {
                audio.volume = VOLUME * (++step / FADE_STEPS);
                if (step >= FADE_STEPS) window.clearInterval(fade);
            }, 80);
        }
        async function play() {
            cancelRetry();
            if (closed || document.hidden) return;
            try {
                if (!player.current) {
                    const audio = new Audio();
                    audio.volume = 0;
                    audio.loop = true;
                    player.current = { audio, detach: attachAudioMirrorFallback(audio, encodeURI(track)) };
                }
                const { audio } = player.current;
                audio.addEventListener('playing', fadeIn);
                audio.addEventListener('error', onMirrorChange);
                if (audio.paused) await audio.play();
            } catch (error) {
                const name = (error as { name?: string } | null)?.name;
                if (closed || document.hidden || name === 'AbortError') return;
                if (name === 'NotAllowedError') {
                    // 瀏覽器要等你點一下才肯放，下一次點擊或按鍵時再試，兩個監聽一起撤
                    document.addEventListener('click', play);
                    document.addEventListener('keydown', play);
                } else {
                    console.warn('[年度報告] 配樂沒放成', error);
                }
            }
        }
        // 鏡像工具先處理 error；有些瀏覽器在派發 error 前先暫停，換了來源要自己接著放
        function onMirrorChange() {
            const audio = player.current?.audio;
            if (!audio) return;
            if (audio.error) console.warn('[年度報告] 配樂的鏡像都拿不到', audio.error);
            else if (audio.paused) void play();
        }
        const visibility = () => (document.hidden ? pause() : play());
        document.addEventListener('visibilitychange', visibility);
        window.addEventListener('pagehide', pause);
        window.addEventListener('pageshow', play);
        play();
        return () => {
            closed = true;
            document.removeEventListener('visibilitychange', visibility);
            window.removeEventListener('pagehide', pause);
            window.removeEventListener('pageshow', play);
            player.current?.audio.removeEventListener('playing', fadeIn);
            player.current?.audio.removeEventListener('error', onMirrorChange);
            pause();
        };
    }, [track, muted]);

    useEffect(() => () => {
        if (!player.current) return;
        const { audio, detach } = player.current;
        player.current = null;
        detach();
        audio.removeAttribute('src');
        audio.load();
    }, []);

    const toggle = () => {
        setMuted(!muted);
        try { localStorage.setItem(YEAR_REVIEW_MUTED_KEY, muted ? '0' : '1'); }
        catch (error) { console.warn('[年度報告] 靜音設定沒存成', error); }
    };
    return <Music.Provider value={{ muted, toggle }}>{children}</Music.Provider>;
}

export function YearReviewMusicButton() {
    const music = useContext(Music);
    if (!music) return null;
    return <button type="button" aria-label={music.muted ? '打開年度報告的配樂' : '關掉年度報告的配樂'}
        onClick={music.toggle} className="grid h-11 w-11 shrink-0 place-items-center rounded-full text-slate-600 active:bg-black/5">
        <span className="relative" aria-hidden="true">
            <MusicNotes size={20} weight="fill" className={music.muted ? 'opacity-50' : undefined} />
            {music.muted && <span className="absolute inset-x-[-2px] top-1/2 h-0.5 -translate-y-1/2 rotate-45 rounded-full bg-current" />}
        </span>
    </button>;
}
