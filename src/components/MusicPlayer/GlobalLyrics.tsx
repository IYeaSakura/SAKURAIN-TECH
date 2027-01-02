'use client';

/**
 * 全站底部歌词条。
 *
 * 默认关闭，由播放器顶栏或顶部控制岛的「底部歌词」按钮打开。
 * 收起时只有一行当前歌词，展开后是可点击跳转的全量歌词，
 * 点击歌词按时间定位。全站点共享同一个播放器状态，切页不中断。
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { ChevronDown, ChevronUp, Mic2, X } from 'lucide-react';
import { useMusicPlayer, useStylePreset, useTranslation } from '@/hooks';
import { getActiveTimedLyricIndex } from './shared/player-utils';
import styles from './lyrics-bar.module.css';

export function GlobalLyrics() {
  const { showLyrics, toggleLyrics, currentLyrics, currentTime, seek, currentSong } =
    useMusicPlayer();
  const { preset } = useStylePreset();
  const { t } = useTranslation();
  const pathname = usePathname();
  const [expanded, setExpanded] = useState(false);
  const activeRef = useRef<HTMLButtonElement>(null);

  const timedLyrics = useMemo(
    () => currentLyrics.filter((line) => typeof line.time === 'number'),
    [currentLyrics]
  );
  const activeIndex = useMemo(
    () => getActiveTimedLyricIndex(currentLyrics, currentTime),
    [currentLyrics, currentTime]
  );
  const activeLine = timedLyrics[activeIndex]?.text || '';

  // 展开时把当前行滚到可视区域中间。
  useEffect(() => {
    if (!expanded) return;
    activeRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [expanded, activeIndex]);

  // /music 自带完整歌词面板，终端模式没有常规底栏。
  if (!showLyrics || pathname === '/music' || preset.id === 'terminal') return null;

  return (
    <div className={`${styles.bar} ${expanded ? styles.barExpanded : ''}`} role="region" aria-label={t.music.lyrics}>
      <div className={styles.header}>
        <span className={styles.icon} aria-hidden="true">
          <Mic2 className="w-3.5 h-3.5" />
        </span>
        <span className={styles.title} title={currentSong?.title}>
          {currentSong?.title || t.music.unknownTrack}
        </span>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.actionButton}
            onClick={() => setExpanded((value) => !value)}
            aria-expanded={expanded}
            title={expanded ? t.music.shrinkLyrics : t.music.enlargeLyrics}
          >
            {expanded ? <ChevronDown className="w-4 h-4" /> : <ChevronUp className="w-4 h-4" />}
          </button>
          <button
            type="button"
            className={styles.actionButton}
            onClick={toggleLyrics}
            title={t.music.bottomLyrics}
            aria-label={t.common.close}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!expanded && (
        <p className={styles.oneLine} aria-live="polite">
          {activeLine || t.music.noLyrics}
        </p>
      )}

      {expanded && (
        <div className={styles.lyricsScroll}>
          {timedLyrics.length === 0 ? (
            <p className={styles.empty}>{t.music.noLyrics}</p>
          ) : (
            timedLyrics.map((line, index) => (
              <button
                key={`${line.time}-${index}`}
                ref={index === activeIndex ? activeRef : undefined}
                type="button"
                className={`${styles.line} ${index === activeIndex ? styles.lineActive : ''}`}
                onClick={() => seek(line.time as number)}
              >
                {line.text}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

export default GlobalLyrics;
