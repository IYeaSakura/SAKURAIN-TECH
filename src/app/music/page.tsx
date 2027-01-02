'use client';

/**
 * Music page — a full-screen listening room.
 *
 * The layout is deliberately close to a commercial desktop player: a blurred
 * cover wash sets the mood, a large cover card sits beside a scrollable lyric
 * sheet, and the transport controls live in a floating glass bar. On phones the
 * stage stacks vertically so the cover and the current lyric stay visible at
 * the same time.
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
import type { PointerEvent as ReactPointerEvent } from 'react';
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
import { getCachedCoverUrl, revokeBlobUrl } from '@/lib/asset-cache';
import type { Song } from '@/contexts/MusicPlayerContext';
import type { LyricLine } from '@/lib/lyrics';
import styles from '@/components/MusicPlayer/player.module.css';
import pageStyles from './music-page.module.css';

const LYRIC_FONT_SIZES = ['text-xs', 'text-sm', 'text-base', 'text-lg', 'text-xl'];
const MANUAL_LYRIC_RESUME_MS = 3000;

function useCoverImage(src?: string): string {
  const [image, setImage] = useState('');

  useEffect(() => {
    let cancelled = false;
    let blob: string | null = null;
    setImage('');
    if (!src) return;

    getCachedCoverUrl(src)
      .then((resolved) => {
        if (cancelled) return;
        if (resolved !== src) blob = resolved;
        setImage(resolved);
      })
      .catch(() => {
        if (!cancelled) setImage('');
      });

    return () => {
      cancelled = true;
      if (blob) revokeBlobUrl(blob);
    };
  }, [src]);

  return image;
}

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
  const scrollRef = useRef<HTMLDivElement>(null);
  const pointerStartYRef = useRef<number | null>(null);
  const manualRef = useRef(false);
  const autoScrollUntilRef = useRef(0);
  const resumeTimerRef = useRef<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [scaleIndex, setScaleIndex] = useState(3);
  const [centered, setCentered] = useState(true);
  const [manual, setManual] = useState(false);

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

  const scrollToIndex = useCallback((index: number) => {
    const el = scrollRef.current;
    if (!el) return;
    const active = el.querySelector(`[data-lyric-index="${index}"]`) as HTMLElement | null;
    if (!active) return;

    const containerRect = el.getBoundingClientRect();
    const activeRect = active.getBoundingClientRect();
    const target =
      el.scrollTop +
      (activeRect.top - containerRect.top) -
      (el.clientHeight - activeRect.height) / 2;

    autoScrollUntilRef.current = performance.now() + 1200;
    el.scrollTo({
      top: Math.max(0, target),
      behavior: 'smooth',
    });
  }, []);

  const clearResumeTimer = useCallback(() => {
    if (resumeTimerRef.current !== null) {
      window.clearTimeout(resumeTimerRef.current);
      resumeTimerRef.current = null;
    }
  }, []);

  const scheduleResume = useCallback(() => {
    clearResumeTimer();
    resumeTimerRef.current = window.setTimeout(() => {
      resumeTimerRef.current = null;
      manualRef.current = false;
      setManual(false);
    }, MANUAL_LYRIC_RESUME_MS);
  }, [clearResumeTimer]);

  const beginManual = useCallback(() => {
    manualRef.current = true;
    autoScrollUntilRef.current = 0;
    setManual(true);
    scheduleResume();
  }, [scheduleResume]);

  const resumeAuto = useCallback(() => {
    clearResumeTimer();
    manualRef.current = false;
    setManual(false);
  }, [clearResumeTimer]);

  useEffect(() => () => clearResumeTimer(), [clearResumeTimer]);

  useEffect(() => {
    if (manual) return;
    scrollToIndex(activeIndex);
  }, [activeIndex, centered, manual, scaleIndex, scrollToIndex]);

  const handleScroll = useCallback(() => {
    if (autoScrollUntilRef.current > performance.now()) return;
    if (manualRef.current) {
      scheduleResume();
      return;
    }
    beginManual();
  }, [beginManual, scheduleResume]);

  const seekToLine = useCallback(
    (time: number, index: number, clientY?: number) => {
      const startY = pointerStartYRef.current;
      pointerStartYRef.current = null;
      if (clientY !== undefined && startY !== null && Math.abs(clientY - startY) > 6) return;

      resumeAuto();
      onSeek(time);
      scrollToIndex(index);
    },
    [onSeek, resumeAuto, scrollToIndex]
  );

  return (
    <div className={pageStyles.lyricsPanel}>
      <div className={pageStyles.lyricsToolbar}>
        <div className={pageStyles.lyricsHeading}>
          <Music className="w-4 h-4" style={{ color: 'var(--accent-primary)' }} />
          <span className={pageStyles.lyricsLabel}>{t.music.lyrics}</span>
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
            className={`${styles.iconButton} ${styles.iconButtonFramed} ${
              centered ? styles.iconButtonActive : ''
            } p-1.5`}
            style={{ color: centered ? 'var(--accent-primary)' : 'var(--text-muted)' }}
            title={centered ? t.music.alignLeft : t.music.alignCenter}
          >
            {centered ? <AlignCenter className="w-3 h-3" /> : <AlignLeft className="w-3 h-3" />}
          </button>
        </div>
      </div>

      <div className={pageStyles.lyricsViewport}>
        <div
          ref={scrollRef}
          className={`${pageStyles.lyricsScroll} ${
            centered ? pageStyles.lyricsScrollCentered : pageStyles.lyricsScrollLeft
          }`}
          onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
            pointerStartYRef.current = event.clientY;
            beginManual();
          }}
          onWheel={beginManual}
          onTouchStart={beginManual}
          onScroll={handleScroll}
        >
          {/* A half-viewport spacer puts both the first and last line at eye level. */}
          <div className={pageStyles.lyricSpacer} aria-hidden="true" />
          {lines.map((line, index) => {
            const isActive = index === activeIndex;
            return (
              <motion.p
                key={`${index}-${line.text}`}
                data-lyric-index={index}
                role={typeof line.time === 'number' ? 'button' : undefined}
                tabIndex={typeof line.time === 'number' ? 0 : undefined}
                aria-current={isActive ? 'true' : undefined}
                onClick={(event) => {
                  if (typeof line.time === 'number') {
                    seekToLine(line.time, index, event.clientY);
                  }
                }}
                onKeyDown={(event) => {
                  if (typeof line.time !== 'number') return;
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    seekToLine(line.time, index);
                  }
                }}
                animate={{
                  opacity: isActive ? 1 : 0.42,
                  scale: isActive ? 1.02 : 0.985,
                  y: isActive ? 0 : 1,
                }}
                transition={{ duration: 0.24, ease: 'easeOut' }}
                className={`${pageStyles.lyricLine} ${
                  isActive ? pageStyles.lyricLineActive : ''
                } ${LYRIC_FONT_SIZES[scaleIndex] ?? 'text-base'} leading-relaxed ${
                  typeof line.time === 'number' ? 'cursor-pointer' : ''
                }`}
                style={{
                  color: isActive ? 'var(--accent-primary)' : 'var(--text-secondary)',
                  fontFamily: isActive ? 'var(--font-mono)' : 'inherit',
                  fontWeight: isActive ? 700 : 400,
                  transformOrigin: 'center',
                }}
              >
                {line.text}
              </motion.p>
            );
          })}
          <div className={pageStyles.lyricSpacer} aria-hidden="true" />
        </div>
        {manual && (
          <div className={pageStyles.lyricsFooter}>
            <span className={pageStyles.followHint}>{t.music.lyricsPausedHint}</span>
          </div>
        )}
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
    <div className={pageStyles.playlistPanel}>
      <div className={pageStyles.playlistHeader}>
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
  const [ambientFailed, setAmbientFailed] = useState(false);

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

  const ambientSrc = useCoverImage(currentSong.cover);
  const modeConfig = getModeConfig(playMode, {
    shuffle: t.music.shuffle,
    repeat: t.music.repeat,
    sequential: t.music.sequential,
  });
  const ModeIcon = modeConfig.icon;

  useEffect(() => {
    setAmbientFailed(false);
  }, [currentSong.id]);

  if (!mounted) {
    return (
      <div className={pageStyles.page}>
        <div className={pageStyles.topbar}>
          <div className="h-8 w-32 bg-[var(--bg-tertiary)] border border-[var(--border-subtle)] rounded-full animate-pulse" />
        </div>
        <main className={pageStyles.stage}>
          <div className="h-full rounded-3xl bg-[var(--bg-secondary)] border border-[var(--border-subtle)] animate-pulse" />
          <div className="h-full rounded-3xl bg-[var(--bg-secondary)] border border-[var(--border-subtle)] animate-pulse" />
        </main>
        <footer className={pageStyles.footer}>
          <div className="h-24 w-full rounded-3xl bg-[var(--bg-secondary)] border border-[var(--border-subtle)] animate-pulse" />
        </footer>
      </div>
    );
  }

  return (
    <div className={`${pageStyles.page} ff-player`}>
      {ambientSrc && !ambientFailed && (
        <div className={pageStyles.ambient} aria-hidden="true">
          <img
            src={ambientSrc}
            alt=""
            className={pageStyles.ambientImage}
            onError={() => setAmbientFailed(true)}
          />
          <div className={pageStyles.ambientVeil} />
        </div>
      )}

      <div className={pageStyles.topbar}>
        <button
          onClick={() => navigateTo('/')}
          className={pageStyles.backButton}
        >
          <ArrowLeft className="w-4 h-4" />
          {t.music.backToHome}
        </button>
        <div className={pageStyles.topMeta}>
          <span className={pageStyles.topLabel}>{t.music.nowPlaying}</span>
          <span className={pageStyles.topTrack}>
            {currentSong.artist} — {currentSong.title}
          </span>
        </div>
      </div>

      <main className={pageStyles.stage}>
        <motion.section
          initial={animationEnabled ? { opacity: 0, y: 18 } : undefined}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.45 }}
          className={pageStyles.coverColumn}
        >
          <div className={pageStyles.coverWrap}>
            <div
              className={`${pageStyles.coverGlow} ${
                isPlaying ? pageStyles.coverGlowPlaying : ''
              }`}
              aria-hidden="true"
            />
            <div key={currentSong.id} className={pageStyles.coverFrame}>
              <TrackArt
                key={currentSong.id}
                song={currentSong}
                isPlaying={isPlaying}
                className="h-full w-full"
                plain
              />
            </div>
          </div>

          <div className={pageStyles.trackInfo}>
            <span className={pageStyles.trackKicker}>
              <span className={pageStyles.trackDot} aria-hidden="true" />
              {isPlaying ? t.music.playing : t.music.paused}
            </span>
            <h1 className={pageStyles.trackTitle}>{currentSong.title}</h1>
            <p className={pageStyles.trackArtist}>{currentSong.artist}</p>
          </div>
        </motion.section>

        <motion.section
          initial={animationEnabled ? { opacity: 0, x: 18 } : undefined}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.45, delay: 0.06 }}
          className={pageStyles.lyricsColumn}
        >
          <LyricsPanel lyrics={currentLyrics} currentTime={currentTime} onSeek={seek} />
        </motion.section>

        <AnimatePresence>
          {showPlaylist && (
            <motion.div
              initial={animationEnabled ? { x: '100%' } : undefined}
              animate={{ x: 0 }}
              exit={{ x: '100%' }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              className={pageStyles.playlistOverlay}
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

      <motion.footer
        initial={animationEnabled ? { opacity: 0, y: 20 } : undefined}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, delay: 0.12 }}
        className={pageStyles.footer}
      >
        <div className={pageStyles.controlBar}>
          <div className={pageStyles.progressRow}>
            <span className={pageStyles.timeLabel}>
              {formatTime(currentTime)}
            </span>
            <ProgressSlider
              currentTime={currentTime}
              duration={duration}
              buffered={buffered}
              onSeek={seek}
              className="h-2 flex-1"
            />
            <span className={`${pageStyles.timeLabel} ${pageStyles.timeLabelRight}`}>
              {formatTime(duration)}
            </span>
          </div>

          {systemPaused && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className={pageStyles.systemNotice}
            >
              <span className="w-1.5 h-1.5 bg-[var(--accent-primary)] animate-pulse" />
              {t.music.systemPausedNotice}
            </motion.div>
          )}

          <div className={pageStyles.controlsRow}>
            <div className="flex flex-1 items-center justify-start gap-1 sm:gap-2">
              <button
                onClick={cyclePlayMode}
                className={`${styles.iconButton} ${styles.iconButtonFramed} p-1.5 sm:p-2`}
                style={{ color: 'var(--accent-primary)' }}
                title={modeConfig.label}
              >
                <ModeIcon className="w-4 h-4" />
              </button>
              <span
                className={`${styles.chip} ${pageStyles.sourceChip} ${
                  currentAudioSource === 'local' || currentAudioSource === 'get'
                    ? styles.chipAccent
                    : ''
                }`}
                title={t.music.audioSource[currentAudioSource]}
              >
                {t.music.audioSource[currentAudioSource]}
              </span>
            </div>

            <TransportControls
              isPlaying={isPlaying}
              isLoading={isLoading}
              hasError={Boolean(error)}
              onPrev={prev}
              onTogglePlay={togglePlay}
              onNext={next}
              labels={{ previous: t.music.previous, next: t.music.next }}
              containerClassName="absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-1 sm:gap-2"
              sideClassName="p-1.5 sm:p-2"
              mainClassName="p-2.5 sm:p-3"
            />

            <div className="flex flex-1 items-center justify-end gap-1 sm:gap-2">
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
                className={`${styles.iconButton} ${styles.iconButtonFramed} ${
                  showPlaylist ? styles.iconButtonActive : ''
                } p-1.5 sm:p-2`}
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
        </div>
      </motion.footer>
    </div>
  );
}
