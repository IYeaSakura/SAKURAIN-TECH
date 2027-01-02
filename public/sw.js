/*
 * SAKURAIN service worker.
 *
 * 策略：
 * - 导航请求 network-first，断网时回退到已缓存页面，再不行给 /offline.html。
 * - 构建产物（/_next/static、字体）cache-first，部署后靠新的缓存版本失效。
 * - 图片 stale-while-revalidate。
 * - 音乐走 /media/stream/* 同源代理：首次播放边下边存，之后按 Range 从本地
 *   返回，避免重复消耗 CDN 流量。音频缓存不随版本号清理，保持永久可用。
 * - 其它 API 和 Range 请求不缓存，交给浏览器。
 *
 * CACHE_VERSION 会在构建时由 scripts/finalize-pwa.js 替换成 BUILD_ID。
 */
const CACHE_VERSION = '__PWA_BUILD__';
const SHELL_CACHE = `sakurain-shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `sakurain-runtime-${CACHE_VERSION}`;
// 固定名字：音频是全站长期离线资源，不能因为前端发版就被清掉。
const MEDIA_CACHE = 'sakurain-media-v1';
const MEDIA_PREFIX = '/media/stream/';

const CORE_ASSETS = [
  '/',
  '/offline.html',
  '/manifest.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(
        CORE_ASSETS.map(async (url) => {
          try {
            await cache.add(new Request(url, { cache: 'reload' }));
          } catch {
            // 单个资源缺失不该让整个 Service Worker 安装失败。
          }
        })
      );
      // 首次安装没有旧版本，立即接管；更新时留在 waiting，
      // 避免旧页面还在加载时新 SW 激活并删掉它的旧 chunk 缓存。
      if (!self.registration.active) {
        await self.skipWaiting();
      }
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter(
            (key) =>
              key.startsWith('sakurain-') &&
              key !== SHELL_CACHE &&
              key !== RUNTIME_CACHE &&
              key !== MEDIA_CACHE
          )
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();

      // 让浏览器尽量把这批音频当成长期存储，减少存储压力下被清理的概率。
      if (self.navigator?.storage?.persist) {
        self.navigator.storage.persist().catch(() => {});
      }
    })()
  );
});

function isAudioResponse(response) {
  if (!response || !response.ok) return false;
  const contentType = (response.headers.get('content-type') || '')
    .split(';', 1)[0]
    .trim()
    .toLowerCase();
  return (
    contentType.startsWith('audio/') ||
    contentType === 'application/octet-stream' ||
    contentType === 'binary/octet-stream'
  );
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec((header || '').trim());
  if (!match) return null;
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return null;

  let start;
  let end;
  if (rawStart === '') {
    // 后缀范围：最后 N 个字节。
    const suffix = Number(rawEnd);
    if (!Number.isFinite(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Number(rawEnd);
  }
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= size ||
    end < start
  ) {
    return { invalid: true };
  }
  return { start, end: Math.min(end, size - 1) };
}

async function responseFromMediaCache(request, url) {
  const cache = await caches.open(MEDIA_CACHE);
  const cached = await cache.match(url.href, { ignoreVary: true });
  if (!cached) return null;

  const rangeHeader = request.headers.get('range');
  if (!rangeHeader) return cached;

  const blob = await cached.blob();
  const range = parseRange(rangeHeader, blob.size);
  const baseHeaders = new Headers(cached.headers);
  baseHeaders.delete('content-encoding');
  baseHeaders.delete('content-length');
  baseHeaders.delete('content-range');
  baseHeaders.set('accept-ranges', 'bytes');

  if (!range || range.invalid) {
    baseHeaders.set('content-range', `bytes */${blob.size}`);
    baseHeaders.set('content-length', '0');
    return new Response(null, { status: 416, headers: baseHeaders });
  }

  const end = range.end;
  baseHeaders.set('content-length', String(end - range.start + 1));
  baseHeaders.set('content-range', `bytes ${range.start}-${end}/${blob.size}`);
  return new Response(blob.slice(range.start, end + 1), {
    status: 206,
    headers: baseHeaders,
  });
}

async function handleMediaRequest(event, request, url) {
  const cached = await responseFromMediaCache(request, url);
  if (cached) return cached;

  // 浏览器通常会带 Range 请求音频。第一次下载时去掉 Range，向源站要完整
  // 200 响应：一路 streaming 给播放器，同时缓存副本给下次本地回放。
  const headers = new Headers(request.headers);
  headers.delete('range');
  headers.delete('if-range');

  let response;
  try {
    response = await fetch(url.href, { headers, credentials: 'omit' });
  } catch {
    return new Response('', { status: 503, statusText: 'Offline' });
  }

  if (!isAudioResponse(response)) {
    // 非音频响应（例如 404 页面）不写缓存，原样交回。
    return response;
  }

  const copy = response.clone();
  event.waitUntil(
    caches
      .open(MEDIA_CACHE)
      .then((cache) => cache.put(url.href, copy))
      .catch(() => {})
  );
  return response;
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response && response.ok) {
    const cache = await caches.open(RUNTIME_CACHE);
    await cache.put(request, response.clone()).catch(() => {});
  }
  return response;
}

async function staleWhileRevalidate(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then(async (response) => {
      if (response && response.ok) {
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    })
    .catch(() => null);

  if (cached) return cached;

  const response = await network;
  return (
    response ||
    new Response('', { status: 504, statusText: 'Offline' })
  );
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await caches.match(request, { ignoreSearch: true });
    if (cached) return cached;

    const offline = await caches.match('/offline.html');
    if (offline) return offline;

    return new Response(
      '<!doctype html><meta charset="utf-8"><title>Offline</title><body style="font-family:system-ui;padding:2rem;background:#050a17;color:#e8eef7"><h1>暂时离线</h1><p>联网后再试一次。</p></body>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
    );
  }
}

// Next 静态导出用 /route.txt 承载客户端路由的 RSC 数据。
// 不缓存它的话，断网后点站内链接会直接失败；这里网络优先，
// 断网时至少能回到访问过的页面。
async function networkFirstText(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(RUNTIME_CACHE);
      await cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    const cached = await caches.match(request, { ignoreSearch: true });
    return (
      cached ||
      new Response('', { status: 503, statusText: 'Offline' })
    );
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js') return;

  // 音频走自己的缓存通道，并且要处理 Range，因此必须先于通用 Range 放行。
  if (url.pathname.startsWith(MEDIA_PREFIX)) {
    event.respondWith(handleMediaRequest(event, request, url));
    return;
  }

  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith(networkFirst(request));
    return;
  }

  if (url.pathname.endsWith('.txt')) {
    event.respondWith(networkFirstText(request));
    return;
  }

  if (
    url.pathname.startsWith('/_next/static/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (request.destination === 'image') {
    event.respondWith(staleWhileRevalidate(request));
    return;
  }

  if (['script', 'style', 'font'].includes(request.destination)) {
    event.respondWith(cacheFirst(request));
  }
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});
