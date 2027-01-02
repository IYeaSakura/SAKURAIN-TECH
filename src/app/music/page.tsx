'use client';

/**
 * Music page — dedicated full-screen music player.
 *
 * Layout references mainstream desktop players:
 * - A fixed bottom bar holds the progress slider and playback controls.
 * - The main viewport shows the cover art and lyrics side by side.
 * - The playlist is a collapsible sidebar that overlays the main area and is
 *   hidden by default.
 * - The whole page fits within the viewport without scrolling.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowLeft,
  Music,
  ListMusic,
  X,
  Maximize,
  Minimize,
  Plus,
  Minus,
  AlignCenter,
  AlignLeft,
} from 'lucide-react';
import { useMusicPlayer, useAnimationEnabled, useNavigation, useTranslation } from '@/hooks';
import { ProgressSlider } from '@/components/MusicPlayer/shared/ProgressSlider';
import { TransportControls } from '@/components/MusicPlayer/shared/TransportControls';
import { VolumeControl } from '@/components/MusicPlayer/shared/VolumeControl';
import { PlaylistItem } from '@/components/MusicPlayer/shared/PlaylistItem';
import { TrackArt } from '@/components/MusicPlayer/shared/TrackArt';
import {
  formatTime,
  getActiveTimedLyricIndex,
  getModeConfig,
} from '@/components/MusicPlayer/shared/player-utils';
import type { Song } from '@/contexts/MusicPlayerContext';
import type { LyricLine } from '@/lib/lyrics';
import styles from '@/components/MusicPlayer/player.module.css';


const LYRIC_FONT_SIZES = ['text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl'];

function LyricsPanel({
  lyrics,
  currentTime,
  onSeek,
}: {
  lyrics: LyricLine[] | undefined;
  currentTime: number;
  onSeek: (time: number) => void;
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [scaleIndex, setScaleIndex] = useState(3);
  const [centered, setCentered] = useState(true);

  useEffect(() => {
    try {
      const raw = localStorage.getItem('sakurain-music-lyrics');
      if (raw) {
        const parsed = JSON.parse(raw);
        if (typeof parsed.scaleIndex === 'number') setScaleIndex(parsed.scaleIndex);
        if (typeof parsed.centered === 'boolean') setCentered(parsed.centered);
      }
    } catch {
      // Ignore localStorage errors
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(
        'sakurain-music-lyrics',
        JSON.stringify({ scaleIndex, centered })
      );
    } catch {
      // Ignore localStorage errors
    }
  }, [scaleIndex, centered]);

  const lines = useMemo(() => {
    if (!lyrics || lyrics.length === 0) {
      return [{ text: t.music.noLyrics }, { text: t.music.enjoyMusic }] as LyricLine[];
    }
    return lyrics;
  }, [lyrics, t.music.noLyrics, t.music.enjoyMusic]);

  useEffect(() => {
    const timed = lyrics?.filter((l) => typeof l.time === 'number');
    if (!timed || timed.length === 0) return;

    // Map the timed-line index back to its position in the full `lines` array
    // so the highlight points at the correct rendered row even if untimed rows
    // (e.g. the "no lyrics" placeholders) are present.
    const activeLine = timed[getActiveTimedLyricIndex(lyrics, currentTime)];
    const lineIdx = lines.findIndex((l) => l === activeLine);
    setActiveIndex(lineIdx >= 0 ? lineIdx : 0);
  }, [currentTime, lyrics, lines]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const active = el.querySelector(`[data-lyric-index="${activeIndex}"]`) as HTMLElement | null;
    if (!active) return;
    // Scroll only this lyric column. scrollIntoView() also walks every
    // scrollable ancestor, which can nudge the cover/header on short viewports.
    const containerRect = el.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const target =
      el.scrollTop +
      (activeRect.top - containerRect.top) -
      (el.clientHeight - activeRect.height) / 2;
    el.scrollTo({
      top: Math.max(0, target),
      behavior: 'smooth',
    });
  }, [activeIndex]);

  return (
    <div className={`${styles.lyricsPanel} ff-lyrics-panel h-full flex flex-col`}>
      <div
        className="flex items-center justify-between p-3 border-b-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <Music className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
          <span
            className="text-xs font-bold uppercase tracking-wider"
            style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-mono)' }}
          >
            {t.music.lyrics}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setScaleIndex((i) => Math.max(0, i - 1))}
            className={`${styles.iconButton} ${styles.iconButtonFramed} p-1.5`}
            style={{ color: 'var(--text-muted)' }}
            title={t.music.shrinkLyrics}
          >
            <Minus className="w-3 h-3" />
          </button>
          <button
            onClick={() => setScaleIndex((i) => Math.min(LYRIC_FONT_SIZES.length - 1, i + 1))}
            className={`${styles.iconButton} ${styles.iconButtonFramed} p-1.5`}
            style={{ color: 'var(--text-muted)' }}
            title={t.music.enlargeLyrics}
          >
            <Plus className="w-3 h-3" />
          </button>
          <button
            onClick={() => setCentered((c) => !c)}
            className={`${styles.iconButton} ${styles.iconButtonFramed} ${centered ? styles.iconButtonActive : ''} p-1.5`}
            style={{ color: centered ? 'var(--accent-primary)' : 'var(--text-muted)' }}
            title={centered ? t.music.alignLeft : t.music.alignCenter}
          >
            {centered ? <AlignCenter className="w-3 h-3" /> : <AlignLeft className="w-3 h-3" />}
          </button>
        </div>
      </div>
      <div className="flex-1 min-h-0">
        <div
          ref={containerRef}
          className={`${styles.lyricsScroll} h-full overflow-y-auto p-4 space-y-4 thin-scrollbar`}
        >
          {lines.map((line, index) => {
            const isActive = index === activeIndex;
            return (
              <motion.p
                key={`${index}-${line.text}`}
                data-lyric-index={index}
                role={typeof line.time === 'number' ? 'button' : undefined}
                tabIndex={typeof line.time === 'number' ? 0 : undefined}
                aria-current={isActive ? 'true' : undefined}
                onClick={() => {
                  if (typeof line.time === 'number') onSeek(line.time);
                }}
                onKeyDown={(event) => {
                  if (typeof line.time !== 'number') return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    onSeek(line.time);
                  }
                }}
                animate={{
                  opacity: isActive ? 1 : 0.45,
                  x: isActive ? 4 : 0,
                }}
                transition={{ duration: 0.2 }}
                className={`${styles.lyricLine} ${isActive ? styles.lyricLineActive : ''} ${
                  LYRIC_FONT_SIZES[scaleIndex] ?? 'text-base'
                } leading-relaxed ${centered ? 'text-center' : 'text-left'} ${
                  typeof line.time === 'number' ? 'cursor-pointer' : ''
                }`}
                style={{
                  color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  fontFamily: isActive ? 'var(--font-mono)' : 'inherit',
                  fontWeight: isActive ? 700 : 400,
                }}
              >
                {line.text}
              </motion.p>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function PlaylistPanel({
  playlist,
  currentSong,
  onSelect,
  onClose,
}: {
  playlist: Song[];
  currentSong: Song;
  onSelect: (id: string) => void;
  onClose: () => void;
}) {
  const { t, tReplace } = useTranslation();
  return (
    <div
      className="h-full flex flex-col"
      style={{ background: 'var(--bg-secondary)', borderLeft: '2px solid var(--border-subtle)' }}
    >
      <div
        className="flex items-center justify-between p-3 border-b-2"
        style={{ borderColor: 'var(--border-subtle)' }}
      >
        <div className="flex items-center gap-2">
          <ListMusic className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
          <span
            className="text-xs font-bold uppercase tracking-wider"
            style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-mono)' }}
          >
            {tReplace(t.music.playlistCount, { count: playlist.length })}
          </span>
        </div>
        <button
          onClick={onClose}
          className={`${styles.iconButton} p-1`}
          style={{ color: 'var(--text-muted)' }}
          title={t.music.closePlaylist}
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto thin-scrollbar">
        <div className="divide-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
          {playlist.map((song, index) => (
            <PlaylistItem
              key={song.id}
              song={song}
              index={index}
              isCurrent={song.id === currentSong.id}
              isLast={index === playlist.length - 1}
              onSelect={onSelect}
              variant="full"
            />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function MusicPage() {
  const player = useMusicPlayer();
  const animationEnabled = useAnimationEnabled();
  const { navigateTo } = useNavigation();
  const { t } = useTranslation();
  const [mounted, setMounted] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const handler = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else {
      document.exitFullscreen().catch(() => {});
    }
  }, []);

  const {
    isPlaying,
    currentTime,
    duration,
    volume,
    isMuted,
    error,
    isLoading,
    buffered,
    currentSong,
    currentLyrics,
    playlist,
    playMode,
    showPlaylist,
    systemPaused,
    currentAudioSource,
    togglePlay,
    next,
    prev,
    setVolume,
    toggleMuted,
    playSong,
    seek,
    cyclePlayMode,
    togglePlaylist,
  } = player;

  const modeConfig = getModeConfig(playMode, {
    shuffle: t.music.shuffle,
    repeat: t.music.repeat,
    sequential: t.music.sequential,
  });

  const ModeIcon = modeConfig.icon;

  if (!mounted) {
    return (
      <div className="h-dvh-safe overflow-hidden flex flex-col">
        <header className="flex-none h-14 px-4 sm:px-6 pt-20 lg:pt-24">
          <div className="h-8 w-32 bg-[var(--bg-tertiary)] border-2 border-[var(--border-subtle)] animate-pulse" />
        </header>
        <main className="flex-1 min-h-0 px-4 sm:px-6 pb-4">
          <div className="h-full flex flex-col lg:flex-row gap-4">
            <div className="flex-none lg:flex-1 h-[40%] lg:h-auto bg-[var(--bg-secondary)] border-2 border-[var(--border-subtle)] animate-pulse" />
            <div className="flex-1 min-h-0 bg-[var(--bg-secondary)] border-2 border-[var(--border-subtle)] animate-pulse" />
          </div>
        </main>
        <div className="flex-none h-20 sm:h-24 border-t-2 border-[var(--border-subtle)] bg-[var(--bg-secondary)] animate-pulse" />
      </div>
    );
  }

  return (
    <div className="ff-player h-dvh-safe overflow-hidden flex flex-col overscroll-none">
      {/* Top header */}
      <header className="flex-none pt-20 lg:pt-24 px-4 sm:px-6 pb-2">
        <motion.div
          initial={animationEnabled ? { opacity: 0, y: 12 } : undefined}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="flex items-center justify-between"
        >
          <button
            onClick={() => navigateTo('/')}
            className="inline-flex items-center gap-2 px-2 py-1 rounded-sm text-xs font-bold uppercase tracking-wider transition-opacity hover:opacity-70"
            style={{ color: 'var(--accent-primary)', fontFamily: 'var(--font-mono)' }}
          >
            <ArrowLeft className="w-4 h-4" />
            {t.music.backToHome}
          </button>
          <div className="flex flex-col items-end">
            <div className="flex items-center gap-2">
              <Music className="w-5 h-5" style={{ color: 'var(--accent-primary)' }} />
              <h1
                className="text-xl sm:text-2xl font-bold uppercase"
                style={{ color: 'var(--text-primary)', fontFamily: 'var(--font-pixel)' }}
              >
                {t.nav.music}
              </h1>
            </div>
            <div
              className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-right truncate max-w-[50vw] sm:max-w-md"
              style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono)' }}
            >
              {currentSong.artist} - {currentSong.title}
            </div>
          </div>
        </motion.div>
      </header>

      {/* Main stage: cover + lyrics */}
      <main className="flex-1 min-h-0 relative">
        <div className="h-full flex flex-col lg:flex-row gap-4 px-4 sm:px-6 pb-4">
          {/* Cover art */}
          <motion.section
            initial={animationEnabled ? { opacity: 0, scale: 0.96 } : undefined}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.4, delay: 0.05 }}
            className="flex-none lg:flex-1 h-[38%] sm:h-[42%] lg:h-auto flex items-center justify-center"
          >
            <div className={`${styles.coverStage} ff-cover-stage h-full aspect-square max-h-full`}>
              <TrackArt key={currentSong.id} song={currentSong} isPlaying={isPlaying} className="w-full h-full" />
            </div>
          </motion.section>

          {/* Lyrics panel */}
          <motion.section
            initial={animationEnabled ? { opacity: 0, y: 16 } : undefined}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.4, delay: 0.1 }}
            className="flex-1 min-h-0 lg:flex-1"
          >
            <LyricsPanel lyrics={currentLyrics} currentTime={currentTime} onSeek={seek} />
          </motion.section>
        </div>

        {/* Collapsible playlist sidebar */}
        <AnimatePresence>
          {showPlaylist && (
            <motion.div
              initial={animationEnabled ? { x: '100%' } : undefined}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              className="absolute right-0 top-0 bottom-0 w-full sm:w-80 z-20"
              style={{ boxShadow: '-4px 0 0 var(--border-subtle)' }}
            >
              <PlaylistPanel
                playlist={playlist}
                currentSong={currentSong}
                onSelect={playSong}
                onClose={togglePlaylist}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Fixed bottom control bar */}
      <motion.div
        initial={animationEnabled ? { opacity: 0, y: 20 } : undefined}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, delay: 0.15 }}
        className="flex-none min-h-[5rem] sm:min-h-[6rem] border-t-2 px-3 sm:px-6 py-2 flex flex-col justify-center gap-2 z-30"
        style={{
          background: 'var(--bg-secondary)',
          borderColor: 'var(--border-subtle)',
          // Keep the controls clear of the iOS home indicator.
          paddingBottom: 'calc(0.5rem + env(safe-area-inset-bottom, 0px))',
        }}
      >
        {/* Progress row */}
        <div className="flex items-center gap-2 sm:gap-3">
          <span className="text-[11px] font-mono w-9 text-right" style={{ color: 'var(--text-muted)' }}>
            {formatTime(currentTime)}
          </span>
          <ProgressSlider
            currentTime={currentTime}
            duration={duration}
            buffered={buffered}
            onSeek={seek}
            className="flex-1 h-2"
          />
          <span className="text-[11px] font-mono w-9" style={{ color: 'var(--text-muted)' }}>
            {formatTime(duration)}
          </span>
        </div>

        {/* System pause notice */}
        {systemPaused && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="flex items-center justify-center gap-2 py-1 text-[11px] font-bold uppercase tracking-wider border-b-2"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--accent-primary)', fontFamily: 'var(--font-mono)' }}
          >
            <span className="w-1.5 h-1.5 bg-[var(--accent-primary)] animate-pulse" />
            {t.music.systemPausedNotice}
          </motion.div>
        )}

        {/* Controls row */}
        <div className="relative flex items-center justify-between gap-2 min-h-[2.5rem]">
          {/* Playback controls — absolute center */}
          <TransportControls
            isPlaying={isPlaying}
            isLoading={isLoading}
            hasError={Boolean(error)}
            onPrev={prev}
            onTogglePlay={togglePlay}
            onNext={next}
            labels={{ previous: t.music.previous, next: t.music.next }}
            containerClassName="flex items-center gap-1 sm:gap-2 sm:absolute sm:left-1/2 sm:-translate-x-1/2"
            sideClassName="p-1.5 sm:p-2"
            mainClassName="p-2.5 sm:p-3"
          />

          {/* Extra controls */}
          <div className="flex items-center justify-end gap-1 sm:gap-2 flex-1">
            <span
              className={`${styles.chip} hidden sm:inline-flex ${
                currentAudioSource === 'local' || currentAudioSource === 'get'
                  ? styles.chipAccent
                  : ''
              }`}
              title={t.music.audioSource[currentAudioSource]}
            >
              {t.music.audioSource[currentAudioSource]}
            </span>
            <button
              onClick={cyclePlayMode}
              className={`${styles.iconButton} ${styles.iconButtonFramed} p-1.5 sm:p-2`}
              style={{ color: 'var(--accent-primary)' }}
              title={modeConfig.label}
            >
              <ModeIcon className="w-4 h-4" />
            </button>
            <VolumeControl
              volume={volume}
              isMuted={isMuted}
              onVolumeChange={setVolume}
              onToggleMute={toggleMuted}
              labels={{ mute: t.music.mute, unmute: t.music.unmute }}
              systemVolumeHint={t.music.systemVolume}
              buttonClassName="p-1.5 sm:p-2"
              sliderClassName="hidden sm:block w-20 lg:w-28 h-2"
            />
            <button
              onClick={togglePlaylist}
              className={`${styles.iconButton} ${styles.iconButtonFramed} ${showPlaylist ? styles.iconButtonActive : ''} p-1.5 sm:p-2`}
              style={{ color: showPlaylist ? 'var(--accent-primary)' : 'var(--text-muted)' }}
              title={t.music.playlist}
            >
              <ListMusic className="w-4 h-4" />
            </button>
            <button
              onClick={toggleFullscreen}
              className={`${styles.iconButton} ${styles.iconButtonFramed} hidden sm:inline-flex p-1.5 sm:p-2`}
              style={{ color: 'var(--text-muted)' }}
              title={isFullscreen ? t.music.exitFullscreen : t.music.fullscreen}
            >
              {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </motion.div>
    </div>
  );
}
