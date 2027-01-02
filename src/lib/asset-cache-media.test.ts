import { describe, expect, it } from 'vitest';

import { toAudioMediaUrl } from './asset-cache';

describe('toAudioMediaUrl', () => {
  it('maps a music CDN URL onto the same-origin proxy', () => {
    expect(toAudioMediaUrl('https://music.sakurain.net/music/mp3/%E6%99%B4%E5%A4%A9.mp3')).toBe(
      '/media/stream/%E6%99%B4%E5%A4%A9.mp3'
    );
  });

  it('keeps an already proxied URL untouched', () => {
    expect(toAudioMediaUrl('/media/stream/foo.mp3')).toBe('/media/stream/foo.mp3');
  });

  it('does not proxy unrelated hosts or paths', () => {
    expect(toAudioMediaUrl('https://example.com/music/mp3/foo.mp3')).toBe(
      'https://example.com/music/mp3/foo.mp3'
    );
    expect(toAudioMediaUrl('https://music.sakurain.net/other/foo.mp3')).toBe(
      'https://music.sakurain.net/other/foo.mp3'
    );
  });
});
