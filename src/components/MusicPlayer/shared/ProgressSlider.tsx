'use client';

/**
 * Shared seek bar used by both the mini player and the full-screen page.
 * Owns pointer (mouse + touch) dragging, keyboard seeking (arrow keys ±5s,
 * Home/End) and the buffered/progress fill with ARIA slider semantics.
 *
 * Touch support matters here: a plain onClick bar cannot be dragged on a phone
 * and its 8px height is far below a comfortable finger target, so the bar
 * accepts pointer events and widens its hit area on coarse pointers in CSS.
 * Time labels are rendered by each player so the two very different layouts
 * stay untouched.
 */
import { useCallback, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { formatTime } from './player-utils';
import styles from '../player.module.css';

interface ProgressSliderProps {
  currentTime: number;
  duration: number;
  buffered: number;
  onSeek: (time: number) => void;
  /** Extra classes for the bar element (height / flex sizing differ per player). */
  className?: string;
}

export function ProgressSlider({
  currentTime,
  duration,
  buffered,
  onSeek,
  className = '',
}: ProgressSliderProps) {
  const [dragTime, setDragTime] = useState<number | null>(null);
  const dragTimeRef = useRef<number | null>(null);
  const draggingRef = useRef(false);
  const displayedTime = dragTime ?? currentTime;
  const progressPercent = duration ? (displayedTime / duration) * 100 : 0;
  const bufferedPercent = duration ? (buffered / duration) * 100 : 0;
  const barRef = useRef<HTMLDivElement>(null);

  const seekTo = useCallback(
    (clientX: number) => {
      const el = barRef.current;
      if (!el || !duration) return;
      const rect = el.getBoundingClientRect();
      if (!rect.width) return;
      const percent = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      const next = percent * duration;
      // While the pointer is down the bar shows the drag position immediately;
      // the audio element is only seeked once on release, so dragging never
      // fights timeupdate and the handle never snaps back mid-gesture.
      dragTimeRef.current = next;
      setDragTime(next);
      return next;
    },
    [duration]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!duration) return;
      draggingRef.current = true;
      seekTo(e.clientX);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Pointer capture is an optimisation; dragging still works without it.
      }
    },
    [duration, seekTo]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      seekTo(e.clientX);
    },
    [seekTo]
  );

  const endDrag = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      const target = dragTimeRef.current;
      dragTimeRef.current = null;
      setDragTime(null);
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Already released.
      }
      if (target !== null) onSeek(target);
    },
    [onSeek]
  );

  const cancelDrag = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    draggingRef.current = false;
    dragTimeRef.current = null;
    setDragTime(null);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Already released.
    }
  }, []);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (!duration) return;
      let next: number | null = null;
      if (e.key === 'ArrowRight') next = currentTime + 5;
      else if (e.key === 'ArrowLeft') next = currentTime - 5;
      else if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = duration;
      if (next === null) return;
      e.preventDefault();
      onSeek(Math.max(0, Math.min(duration, next)));
    },
    [duration, currentTime, onSeek]
  );

  return (
    <div
      ref={barRef}
      role="slider"
      tabIndex={0}
      aria-label="Seek"
      aria-valuemin={0}
      aria-valuemax={Math.round(duration)}
      aria-valuenow={Math.round(displayedTime)}
      aria-valuetext={`${formatTime(displayedTime)} / ${formatTime(duration)}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={cancelDrag}
      onKeyDown={handleKeyDown}
      className={`${styles.seekBar} cursor-pointer focus:outline-none ${className}`.trim()}
    >
      <div
        className={`${styles.seekBuffered} absolute inset-y-0 left-0 h-full`}
        style={{ width: `${bufferedPercent}%` }}
      />
      <motion.div
        className={`${styles.seekFill} absolute inset-y-0 left-0 z-10 h-full`}
        style={{ width: `${progressPercent}%` }}
      />
    </div>
  );
}
