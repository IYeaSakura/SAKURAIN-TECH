/**
 * Client-side persistent cache for COS-hosted music assets.
 *
 * Audio streams once through the same-origin /media/stream/* proxy while the
 * service worker stores the complete file in Cache Storage. Later plays are
 * served locally with Range support and never touch the CDN again. Cover
 * images and lyric text still use IndexedDB. Audio is kept indefinitely and
 * only removed by an explicit clear (or browser storage pressure when the
 * origin is not granted persistent storage). Manual clearing is exposed via
 * clearAssetCache().
 */

const DB_NAME = 'sakurain-asset-cache';
const DB_VERSION = 2;
const STORE_NAME = 'assets';
const MEDIA_CACHE = 'sakurain-media-v1';
const MEDIA_PREFIX = '/media/stream/';

const LIMITS = {
  audio: 512 * 1024 * 1024,
  cover: 20 * 1024 * 1024,
  lyrics: 1 * 1024 * 1024,
};

interface CacheEntry {
  key?: string;
  url: string;
  type: 'audio' | 'cover' | 'lyrics';
  blob?: Blob;
  text?: string;
  size: number;
  cachedAt: number;
}

const blobUrlToOriginalSrc = new Map<string, string>();

/**
 * Cache-key → blob URL. The player may need a playable URL synchronously inside
 * a user gesture (iOS only honours play() called in the gesture handler), so a
 * previously resolved blob URL is memoised here and reused by later lookups.
 */
const blobUrlByCacheKey = new Map<string, string>();

/**
 * Reference-counted set of original URLs that are currently in use by the
 * player. Protected assets are skipped during LRU eviction so the track being
 * played (and the one being preloaded) are never deleted from IndexedDB.
 */
const protectedUrlRefs = new Map<string, number>();

/**
 * Mark an asset URL as currently in use. Calls are reference-counted so the
 * same URL can be protected by both the current track and the preload track.
 * Protection is keyed by the normalized asset path so CDN prefix changes do
 * not break the reference count.
 */
export function protectAsset(url: string): void {
  if (!url) return;
  const key = normalizeCacheKey(url);
  protectedUrlRefs.set(key, (protectedUrlRefs.get(key) || 0) + 1);
}

/**
 * Remove one protection reference for an asset URL. Once the count reaches
 * zero the URL becomes eligible for LRU eviction again.
 */
export function unprotectAsset(url: string): void {
  if (!url) return;
  const key = normalizeCacheKey(url);
  const count = protectedUrlRefs.get(key) || 0;
  if (count <= 1) {
    protectedUrlRefs.delete(key);
  } else {
    protectedUrlRefs.set(key, count - 1);
  }
}

/**
 * True for external HTTP(S) URLs that should be cached.
 */
function isCacheable(url: string): boolean {
  return /^https:\/\//.test(url);
}

/**
 * A cached audio blob must actually contain audio. CDNs sometimes answer a
 * missing file with a 200 text/html error page; caching that would make the
 * next play fail even though the entry looks "cached".
 */
function isPlayableAudioBlob(blob: Blob | undefined): blob is Blob {
  if (!blob || blob.size === 0) return false;
  const type = (blob.type || '').toLowerCase();
  if (!type) return true;
  return (
    type.startsWith('audio/') ||
    type === 'application/octet-stream' ||
    type === 'binary/octet-stream'
  );
}

/** Reject HTML error pages returned with an audio-looking URL. */
function isAudioContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const type = contentType.split(';', 1)[0].trim().toLowerCase();
  return (
    type.startsWith('audio/') ||
    type === 'application/octet-stream' ||
    type === 'binary/octet-stream'
  );
}

/** Same guard for cover images. */
function isUsableImageBlob(blob: Blob | undefined): blob is Blob {
  if (!blob || blob.size === 0) return false;
  const type = (blob.type || '').toLowerCase();
  if (!type) return true;
  return (
    type.startsWith('image/') ||
    type === 'application/octet-stream' ||
    type === 'binary/octet-stream'
  );
}

function isImageContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const type = contentType.split(';', 1)[0].trim().toLowerCase();
  return (
    type.startsWith('image/') ||
    type === 'application/octet-stream' ||
    type === 'binary/octet-stream'
  );
}

/**
 * Known CDN mirrors that serve identical asset paths. If one host is down or
 * unreachable, the same path can be retried against the others. Cache keys are
 * normalized by pathname, so all mirrors share one cache entry.
 */
const CDN_FALLBACK_HOSTS = ['file.sakurain.net', 'music.sakurain.net', 'cos.sakurain.net'];

/**
 * Build an ordered list of URLs to try: the original first, then the same path
 * on every other known CDN host. Non-CDN or relative URLs are returned as-is.
 */
export function withCdnFallbacks(url: string): string[] {
  try {
    const parsed = new URL(url);
    if (!CDN_FALLBACK_HOSTS.includes(parsed.hostname)) return [url];
    const candidates = [url];
    for (const host of CDN_FALLBACK_HOSTS) {
      if (host === parsed.hostname) continue;
      const alt = new URL(parsed.toString());
      alt.hostname = host;
      candidates.push(alt.toString());
    }
    return candidates;
  } catch {
    return [url];
  }
}

/**
 * Fetch text, retrying the same path on mirror CDN hosts when the primary
 * fails. Returns null only when every candidate fails or is not ok.
 */
async function fetchTextWithFallback(url: string): Promise<string | null> {
  for (const candidate of withCdnFallbacks(url)) {
    try {
      const response = await fetch(candidate, { credentials: 'omit' });
      if (!response.ok) continue;
      const text = await response.text();
      if (text) return text;
    } catch {
      // Try the next mirror host.
    }
  }
  return null;
}

/**
 * Normalize a URL to a cache key based on the asset file path. Different CDN
 * base URLs that serve the same file (e.g. cos.sakurain.net/mp3/song.mp3 and
 * file.sakurain.net/music/mp3/song.mp3) share the same key, so switching the
 * CDN prefix does not invalidate the local cache.
 */
function normalizeCacheKey(url: string): string {
  if (typeof window === 'undefined') return url;
  try {
    const parsed = new URL(url, window.location.href);
    const pathname = parsed.pathname;
    // The streaming proxy is the same asset as the CDN URL; normalise it to the
    // /mp3/... key so timeupdate/metadata checks compare equal.
    if (pathname.startsWith(MEDIA_PREFIX)) {
      return `/mp3/${pathname.slice(MEDIA_PREFIX.length)}`;
    }
    const match = pathname.match(/\/(mp3|lyric|music-covers)\/.*$/);
    // Backend endpoints such as /api/lyric?name=... rely on the query string to
    // identify the resource; dropping it would collapse every lyric into one
    // cache entry.
    return match ? match[0] : `${pathname}${parsed.search}`;
  } catch {
    return url;
  }
}

/**
 * Public resolver for the normalized cache key of a URL.
 */
export function resolveCacheKey(url: string): string {
  if (typeof window === 'undefined') return url;
  return normalizeCacheKey(url);
}

/**
 * Map a CDN audio URL to the same-origin streaming proxy.
 *
 * The proxy path is what the service worker intercepts. Keeping the encoded
 * file name intact means EdgeOne can forward the exact path to the music CDN.
 */
export function toAudioMediaUrl(src: string): string {
  if (!src) return src;
  if (src.startsWith(MEDIA_PREFIX)) return src;
  try {
    const parsed = new URL(
      src,
      typeof window === 'undefined' ? 'https://sakurain.net' : window.location.href
    );
    if (!CDN_FALLBACK_HOSTS.includes(parsed.hostname)) return src;
    const match = parsed.pathname.match(/\/(?:music\/)?mp3\/([^/]+)$/);
    if (!match?.[1]) return src;
    return `${MEDIA_PREFIX}${match[1]}`;
  } catch {
    return src;
  }
}

function mediaCacheRequestUrl(src: string): string | null {
  if (typeof window === 'undefined') return null;
  const mediaUrl = toAudioMediaUrl(src);
  if (!mediaUrl.startsWith(MEDIA_PREFIX)) return null;
  try {
    return new URL(mediaUrl, window.location.origin).href;
  } catch {
    return null;
  }
}

/**
 * True when the complete file is already in Cache Storage. Unlike an
 * IndexedDB blob lookup this does not allocate a playable URL.
 */
export async function hasCachedMedia(src: string): Promise<boolean> {
  const cacheUrl = mediaCacheRequestUrl(src);
  if (!cacheUrl || typeof caches === 'undefined') return false;
  try {
    const cache = await caches.open(MEDIA_CACHE);
    return Boolean(await cache.match(cacheUrl, { ignoreVary: true }));
  } catch {
    return false;
  }
}

export interface MediaCacheStats {
  count: number;
  bytes: number;
}

/** Size/count of locally cached songs, for the settings page. */
export async function getMediaCacheStats(): Promise<MediaCacheStats> {
  if (typeof caches === 'undefined') return { count: 0, bytes: 0 };
  try {
    const cache = await caches.open(MEDIA_CACHE);
    const requests = await cache.keys();
    let bytes = 0;
    for (const request of requests) {
      const response = await cache.match(request);
      if (!response) continue;
      bytes += Number(response.headers.get('content-length') || 0);
    }
    return { count: requests.length, bytes };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

export async function clearMediaCache(): Promise<void> {
  if (typeof caches === 'undefined') return;
  try {
    await caches.delete(MEDIA_CACHE);
  } catch {
    // Cache deletion is best-effort.
  }
}

/**
 * Open the IndexedDB database and create the object store on first use.
 */
function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB is not available'));
      return;
    }

    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (db.objectStoreNames.contains(STORE_NAME)) {
        // Schema v2 switches the key from the full URL to the normalized asset
        // path. Drop the old store so entries are keyed consistently.
        db.deleteObjectStore(STORE_NAME);
      }
      const store = db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      store.createIndex('type', 'type', { unique: false });
      store.createIndex('url', 'url', { unique: false });
    };
  });
}

/**
 * Execute a request against the asset object store.
 */
async function withStore<T>(
  mode: IDBTransactionMode,
  callback: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, mode);
    const store = transaction.objectStore(STORE_NAME);
    const request = callback(store);
    let result!: T;
    let settled = false;

    const fail = (error: DOMException | null) => {
      if (settled) return;
      settled = true;
      reject(error ?? new Error('IndexedDB transaction failed'));
    };

    request.onsuccess = () => {
      result = request.result;
    };
    request.onerror = () => fail(request.error);
    // Resolve only after the transaction commits. Resolving on request success
    // alone can report a write as complete before it is durably persisted,
    // which matters when the tab is closed immediately after caching.
    transaction.oncomplete = () => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    transaction.onerror = () => fail(transaction.error);
    transaction.onabort = () => fail(transaction.error);
  });
}

/**
 * Retrieve a single cache entry by its original URL.
 */
async function getEntry(url: string): Promise<CacheEntry | undefined> {
  if (!url) return undefined;
  const key = normalizeCacheKey(url);
  try {
    return await withStore('readonly', (store) => store.get(key));
  } catch {
    return undefined;
  }
}

/**
 * Delete a single cache entry. Used when an existing entry is malformed
 * (for example an HTML error page cached as audio).
 */
async function deleteEntry(url: string): Promise<void> {
  if (!url) return;
  const key = normalizeCacheKey(url);
  try {
    await withStore('readwrite', (store) => store.delete(key));
  } catch {
    // Best-effort cleanup; a failed delete must not block playback.
  }
}

let persistenceRequested = false;

/**
 * Ask the browser to keep this origin's storage. Persistence is best-effort:
 * it reduces the chance that a cached track is evicted between visits.
 */
async function requestPersistentStorage(): Promise<void> {
  if (persistenceRequested || typeof navigator === 'undefined') return;
  persistenceRequested = true;
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted?.())) {
      await navigator.storage.persist();
    }
  } catch {
    // Browsers may deny persistence; the cache still works normally.
  }
}

/**
 * Persist a cache entry to IndexedDB.
 */
async function putEntry(entry: CacheEntry): Promise<void> {
  await ensureSpace(entry.type, entry.size);
  const keyedEntry = { ...entry, key: normalizeCacheKey(entry.url) };
  await withStore('readwrite', (store) => store.put(keyedEntry));
  // Ask for persistent storage after a successful write (i.e. after the user
  // has shown intent by playing a track).
  void requestPersistentStorage();
}

/**
 * List all cache entries of a given type.
 */
async function getEntriesByType(assetType: CacheEntry['type']): Promise<CacheEntry[]> {
  try {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readonly');
      const store = transaction.objectStore(STORE_NAME);
      const index = store.index('type');
      const request = index.getAll(assetType);
      request.onerror = () => reject(request.error ?? new Error('IndexedDB index request failed'));
      request.onsuccess = () => resolve((request.result as CacheEntry[]) || []);
    });
  } catch {
    return [];
  }
}

/**
 * Evict the oldest entries of a type until there is room for the new asset.
 */
async function ensureSpace(type: CacheEntry['type'], needed: number): Promise<void> {
  const limit = LIMITS[type];
  const entries = await getEntriesByType(type);
  let total = entries.reduce((sum, entry) => sum + (entry.size || 0), 0);
  if (total + needed <= limit) return;

  entries.sort((a, b) => a.cachedAt - b.cachedAt);
  for (const entry of entries) {
    if (total + needed <= limit) break;
    if (!entry.key) continue;
    // Skip assets that are currently loaded or being preloaded by the player.
    if (protectedUrlRefs.has(entry.key)) continue;
    await withStore('readwrite', (store) => store.delete(entry.key!));
    total -= entry.size || 0;
  }

  if (total + needed > limit) {
    throw new Error(`Unable to make enough room in ${type} cache`);
  }
}

/**
 * Fetch an external asset and store it in IndexedDB.
 */
async function fetchAndCache(
  url: string,
  type: 'audio' | 'cover'
): Promise<CacheEntry | undefined> {
  let blob: Blob | undefined;
  for (const candidate of withCdnFallbacks(url)) {
    try {
      const response = await fetch(candidate, { credentials: 'omit' });
      if (!response.ok) continue;

      const contentType = response.headers.get('content-type');
      if (type === 'audio' && !isAudioContentType(contentType)) continue;
      if (type === 'cover' && !isImageContentType(contentType)) continue;

      const candidateBlob = await response.blob();
      if (type === 'audio' && !isPlayableAudioBlob(candidateBlob)) continue;
      if (type === 'cover' && !isUsableImageBlob(candidateBlob)) continue;
      blob = candidateBlob;
      break;
    } catch {
      // Try the next mirror host.
    }
  }
  if (!blob || blob.size === 0) return undefined;

  const entry: CacheEntry = {
    url,
    type,
    blob,
    size: blob.size,
    cachedAt: Date.now(),
  };
  await putEntry(entry);
  return entry;
}

/**
 * Speculative downloads (background caching, next-track preload) are a
 * convenience; streaming is the requirement. On a metered or very slow
 * connection — which is the common case on phones — skip them so the player
 * does not burn data on a track the user may never hear.
 */
export function isPrefetchAllowed(): boolean {
  if (typeof navigator === 'undefined') return true;
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string; type?: string };
    }
  ).connection;
  if (!connection) return true;
  if (connection.saveData) return false;
  // 移动网络下不预取下一首：首listen已经会缓存正在播放的歌，
  // 没必要为可能不会听的歌再花一份流量。
  if (connection.type === 'cellular') return false;
  const type = connection.effectiveType;
  return type !== 'slow-2g' && type !== '2g';
}

/**
 * Register a blob URL so audio source comparisons can map it back to the
 * original CDN URL.
 */
export function registerBlobUrl(blobUrl: string, originalUrl: string): void {
  blobUrlToOriginalSrc.set(blobUrl, originalUrl);
  blobUrlByCacheKey.set(normalizeCacheKey(originalUrl), blobUrl);
}

/**
 * Revoke a blob URL and remove its original-URL mapping.
 */
export function revokeBlobUrl(blobUrl: string): void {
  if (blobUrl.startsWith('blob:')) URL.revokeObjectURL(blobUrl);
  blobUrlToOriginalSrc.delete(blobUrl);
  for (const [key, value] of blobUrlByCacheKey) {
    if (value === blobUrl) blobUrlByCacheKey.delete(key);
  }
}

/**
 * Resolve a possibly-blob URL back to its original URL.
 */
export function resolveOriginalSrc(src: string): string {
  return blobUrlToOriginalSrc.get(src) || src;
}

export type AudioSource = 'local' | 'get' | 'direct';

interface CachedAudioResult {
  url: string;
  source: AudioSource;
}

/**
 * Return the best playable URL without waiting on a network request.
 *
 * Legacy IndexedDB audio entries still win (instant blob URL). Otherwise the
 * same-origin proxy URL is returned; if the song is already in Cache Storage
 * the player gets it locally, and if not the first request streams while the
 * service worker stores it. Used to attach a source inside a user gesture so
 * mobile browsers accept the first play().
 */
export async function peekCachedAudioUrl(src: string): Promise<string | null> {
  if (!src || typeof window === 'undefined') return null;

  const key = normalizeCacheKey(src);
  const memoised = blobUrlByCacheKey.get(key);
  if (memoised) return memoised;

  try {
    const entry = await getEntry(src);
    if (entry?.blob && isPlayableAudioBlob(entry.blob)) {
      const blobUrl = URL.createObjectURL(entry.blob);
      registerBlobUrl(blobUrl, src);
      return blobUrl;
    }
  } catch {
    // Fall through to the media proxy URL.
  }

  const mediaUrl = toAudioMediaUrl(src);
  return mediaUrl.startsWith(MEDIA_PREFIX) ? mediaUrl : null;
}

/**
 * Return a playable URL for an audio file and report how it was resolved.
 *
 * - If the file is already cached in IndexedDB (legacy), a blob URL is returned.
 * - Otherwise the same-origin media proxy URL is returned. The UI reports
 *   "local" when Cache Storage already has the full file, "get" when this
 *   first play will stream and store it.
 * - Non-HTTPS or unavailable sources fall back to the original URL and show
 *   "Direct".
 */
export async function getCachedAudioUrlWithSource(
  src: string,
  useProxy = true
): Promise<CachedAudioResult> {
  if (!src || typeof window === 'undefined') {
    return { url: src, source: 'direct' };
  }
  const isProxyInput = src.startsWith(MEDIA_PREFIX);
  if (!isProxyInput && !isCacheable(src)) {
    return { url: src, source: 'direct' };
  }
  try {
    // Legacy IndexedDB audio stays compatible, but we no longer write new
    // full-track blobs there: the service worker owns audio caching now.
    const entry = await getEntry(src);
    if (entry) {
      if (entry.blob && isPlayableAudioBlob(entry.blob)) {
        const blobUrl = URL.createObjectURL(entry.blob);
        registerBlobUrl(blobUrl, src);
        return { url: blobUrl, source: 'local' };
      }
      // A malformed entry must not be reused on every play.
      await deleteEntry(src);
    }

    if (!useProxy) {
      return { url: src, source: 'direct' };
    }

    const mediaUrl = toAudioMediaUrl(src);
    if (!mediaUrl.startsWith(MEDIA_PREFIX)) {
      return { url: src, source: 'direct' };
    }

    // Ask for durable storage once the user has shown intent to play.
    void requestPersistentStorage();
    const cached = await hasCachedMedia(mediaUrl);
    return { url: mediaUrl, source: cached ? 'local' : 'get' };
  } catch {
    const mediaUrl = useProxy ? toAudioMediaUrl(src) : src;
    return { url: mediaUrl, source: 'get' };
  }
}

/**
 * Backward-compatible wrapper that only returns the resolved URL.
 */
export async function getCachedAudioUrl(src: string): Promise<string> {
  const result = await getCachedAudioUrlWithSource(src);
  return result.url;
}

/** Reject HTML error pages and other non-LRC payloads before caching. */
function looksLikeLrc(text: string): boolean {
  return /\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\]/.test(text);
}

/**
 * Return the raw lyric text for a URL, fetching and caching it if needed.
 * Cached lyrics are reused indefinitely.
 */
export async function getCachedLyrics(url: string | undefined | null): Promise<string | null> {
  if (!url || typeof window === 'undefined') return null;
  if (!isCacheable(url)) {
    try {
      const response = await fetch(url, { credentials: 'omit' });
      if (!response.ok) return null;
      const text = await response.text();
      return looksLikeLrc(text) ? text : null;
    } catch {
      return null;
    }
  }

  try {
    const entry = await getEntry(url);
    if (entry?.text !== undefined && looksLikeLrc(entry.text)) return entry.text;

    // Try the primary host, then mirror CDNs. A single host outage must not
    // leave the track without lyrics.
    const text = await fetchTextWithFallback(url);
    if (!text || !looksLikeLrc(text)) return null;

    await putEntry({
      url,
      type: 'lyrics',
      text,
      size: new Blob([text]).size,
      cachedAt: Date.now(),
    });
    return text;
  } catch {
    return null;
  }
}

/**
 * Return a cached blob URL for a cover image, or fetch and cache it if the
 * image is not yet stored locally. Cached covers are reused indefinitely.
 */
export async function getCachedCoverUrl(url: string | undefined | null): Promise<string> {
  if (!url || typeof window === 'undefined' || !isCacheable(url)) return url || '';
  try {
    const entry = await getEntry(url);
    if (entry?.blob && isUsableImageBlob(entry.blob)) {
      const blobUrl = URL.createObjectURL(entry.blob);
      registerBlobUrl(blobUrl, url);
      return blobUrl;
    }
    if (entry) await deleteEntry(url);

    const newEntry = await fetchAndCache(url, 'cover');
    if (newEntry?.blob) {
      const blobUrl = URL.createObjectURL(newEntry.blob);
      registerBlobUrl(blobUrl, url);
      return blobUrl;
    }
    return url;
  } catch {
    return url;
  }
}

/**
 * Clear the entire asset cache. Useful for a manual "refresh" action.
 */
export async function clearAssetCache(): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(STORE_NAME, 'readwrite');
      const store = transaction.objectStore(STORE_NAME);
      const request = store.clear();
      request.onerror = () => reject(request.error ?? new Error('IndexedDB clear failed'));
      request.onsuccess = () => resolve();
    });
  } catch {
    // Ignore cleanup failures
  }

  for (const blobUrl of blobUrlToOriginalSrc.keys()) {
    URL.revokeObjectURL(blobUrl);
  }
  blobUrlToOriginalSrc.clear();
  blobUrlByCacheKey.clear();

  await clearMediaCache();
}
