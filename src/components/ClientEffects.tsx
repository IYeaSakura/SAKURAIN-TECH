'use client';

/**
 * ClientEffects —— 全局布局壳。
 *
 * 顶部页眉、全局音乐与终端模式保留；之前铺满页面的鼠标拖尾、粒子、
 * 流光、光束和首屏遮罩全部去掉——页面本身已经预渲染，遮罩只会拖慢首屏。
 */

import dynamic from 'next/dynamic';
import { Toaster } from 'sonner';
import { MobileProvider, useMobileContext } from '@/contexts/MobileContext';
import { PerformanceProvider } from '@/contexts/PerformanceContext';
import { MusicPlayerProvider } from '@/contexts/MusicPlayerContext';
import { useStylePreset } from '@/hooks';
import { GlobalContextMenu } from '@/components/CustomContextMenu';
import { DebugProtection } from '@/components/DebugProtection';
import { SiteCursor } from '@/components/effects/SiteCursor';
import { DynamicIsland } from '@/components/apple/DynamicIsland';
import { PwaProvider } from '@/components/pwa/PwaProvider';

// 音乐播放器体积大且纯客户端，ssr:false 动态加载
const MusicPlayer = dynamic(
  () => import('@/components/MusicPlayer').then((m) => m.MusicPlayer),
  { ssr: false }
);

const GlobalLyrics = dynamic(
  () => import('@/components/MusicPlayer/GlobalLyrics').then((m) => m.GlobalLyrics),
  { ssr: false }
);

// 终端模式仅在切换 preset 时使用，非终端用户完全不下载这部分 JS。
const TerminalShell = dynamic(
  () => import('@/components/terminal/TerminalShell').then((m) => m.TerminalShell),
  { ssr: false }
);

function GlobalShell({ children }: { children: React.ReactNode }) {
  const { mounted, isMobile } = useMobileContext();
  const { preset } = useStylePreset();
  const isTerminal = preset.id === 'terminal';

  // 右下角浮动播放器只在桌面端挂载；移动端由顶部控制岛和 /music 页承担播放控制。
  const hideFloatingPlayer = !mounted || isMobile;

  return (
    <>
      <GlobalContextMenu />
      <DebugProtection />
      <SiteCursor />
      <Toaster position="top-center" />

      {/* 顶部统一页眉（终端模式不显示） */}
      {!isTerminal && <DynamicIsland />}

      {isTerminal ? <TerminalShell /> : children}

      {/* 全局音乐播放器：挂在 layout 内，切换页面不会中断 */}
      {!hideFloatingPlayer && <MusicPlayer />}
      {!isTerminal && <GlobalLyrics />}
    </>
  );
}

export default function ClientEffects({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <MobileProvider>
      <PerformanceProvider>
        <MusicPlayerProvider>
          <PwaProvider>
            <GlobalShell>{children}</GlobalShell>
          </PwaProvider>
        </MusicPlayerProvider>
      </PerformanceProvider>
    </MobileProvider>
  );
}
