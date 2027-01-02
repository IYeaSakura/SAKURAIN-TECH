import type { MetadataRoute } from 'next';

// output: "export" 下所有路由都要显式声明为静态
export const dynamic = 'force-static';

/**
 * Web App Manifest。
 *
 * 之前没有 manifest，手机「添加到主屏幕」只能拿到一个默认图标。
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'SAKURAIN | 2027',
    short_name: 'SAKURAIN',
    description:
      'SAKURAIN personal site — algorithmic game theory, quant systems, web engineering and a few delightful things.',
    start_url: '/',
    id: '/',
    scope: '/',
    display: 'standalone',
    display_override: ['standalone', 'minimal-ui'],
    orientation: 'natural',
    categories: ['news', 'blogs', 'education'],
    background_color: '#050a17',
    theme_color: '#050a17',
    lang: 'en',
    icons: [
      {
        src: '/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-maskable-192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icon-maskable-512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };
}
