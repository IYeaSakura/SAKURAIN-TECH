const UPSTREAM_ORIGIN = 'https://music.sakurain.net';
const UPSTREAM_PREFIX = '/music/mp3/';
const CACHE_HEADERS = 'public, max-age=2592000, immutable';

function fail(status: number, message: string) {
  return new Response(message, {
    status,
    headers: { 'content-type': 'text/plain; charset=utf-8' },
  });
}

export async function onRequestGet(context: { request: Request }) {
  const { request } = context;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return fail(405, 'Method Not Allowed');
  }

  let filename;
  try {
    const match = new URL(request.url).pathname.match(/^\/media\/stream\/(.+)$/);
    if (!match) return fail(404, 'Not Found');
    filename = decodeURIComponent(match[1]);
  } catch {
    return fail(400, 'Bad Request');
  }

  if (
    !filename ||
    filename.length > 200 ||
    filename.includes('/') ||
    filename.includes('\\') ||
    filename.includes('..') ||
    !filename.toLowerCase().endsWith('.mp3')
  ) {
    return fail(404, 'Not Found');
  }

  const upstreamUrl = `${UPSTREAM_ORIGIN}${UPSTREAM_PREFIX}${encodeURIComponent(filename)}`;
  const headers = new Headers({ accept: '*/*' });
  const range = request.headers.get('range');
  const ifRange = request.headers.get('if-range');
  if (range) headers.set('range', range);
  if (ifRange) headers.set('if-range', ifRange);

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers,
      redirect: 'follow',
    });
  } catch {
    return fail(502, 'Bad Gateway');
  }

  const contentType = upstream.headers.get('content-type') || '';
  if (!upstream.ok || (!contentType.startsWith('audio/') && contentType !== 'application/octet-stream' && contentType !== 'binary/octet-stream')) {
    return fail(upstream.status === 404 ? 404 : 502, 'Not Found');
  }

  const responseHeaders = new Headers();
  for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
    const value = upstream.headers.get(key);
    if (value) responseHeaders.set(key, value);
  }
  responseHeaders.set('cache-control', CACHE_HEADERS);
  responseHeaders.set('x-content-type-options', 'nosniff');
  responseHeaders.set('access-control-allow-origin', '*');

  return new Response(request.method === 'HEAD' ? null : upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}
