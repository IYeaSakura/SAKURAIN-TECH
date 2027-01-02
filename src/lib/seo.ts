import type { Metadata } from 'next';

/**
 * 全站 SEO 元信息。
 *
 * 之前整个站点一个 og: 标签都没有，分享出去只有裸链接。这里统一从
 * 页面路径和文案生成 Open Graph / Twitter 卡片、canonical 与站点图标，
 * 各页面只需要给标题、描述和路径。
 */

export const SITE_URL = 'https://sakurain.net';
export const SITE_NAME = 'SAKURAIN | 2027';
export const DEFAULT_DESCRIPTION =
  'SAKURAIN 的个人主页：算法博弈论、量化系统、Web 工程，以及一些没用的好玩东西。';
export const OG_IMAGE = '/image/og-cover.png';
export const OG_IMAGE_ALT = 'SAKURAIN — Code, algorithms, and a little life.';

interface PageMetadataInput {
  /** 页面标题，不含站点名。 */
  title: string;
  description: string;
  /** 以 / 开头的站点内路径，用于 canonical 与 og:url。 */
  path: string;
  /** og:type，文章详情用 article。 */
  type?: 'website' | 'article';
  /** 分享卡片语言，默认 en；中文页面传 zh_CN。 */
  locale?: 'en' | 'zh_CN';
  /** 文章专用的发布时间，ISO 字符串。 */
  publishedTime?: string;
  /** 文章标签。 */
  tags?: string[];
}

export function buildMetadata({
  title,
  description,
  path,
  type = 'website',
  locale = 'en',
  publishedTime,
  tags,
}: PageMetadataInput): Metadata {
  const canonical = `${SITE_URL}${path}`;
  const fullTitle = path === '/' ? SITE_NAME : `${title} — ${SITE_NAME}`;

  return {
    title: fullTitle,
    description,
    alternates: {
      canonical,
      types: {
        'application/rss+xml': 'https://api.sakurain.net/feed.xml',
        'application/atom+xml': 'https://api.sakurain.net/atom.xml',
        'application/feed+json': 'https://api.sakurain.net/feed.json',
      },
    },
    openGraph: {
      type,
      url: canonical,
      siteName: SITE_NAME,
      title: fullTitle,
      description,
      locale,
      images: [
        {
          url: OG_IMAGE,
          width: 1200,
          height: 630,
          alt: OG_IMAGE_ALT,
        },
      ],
      ...(publishedTime ? { publishedTime } : {}),
      ...(tags && tags.length > 0 ? { tags } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title: fullTitle,
      description,
      images: [OG_IMAGE],
    },
  };
}

/** 站点级图标：真实 favicon.ico + PWA 图标 + iOS 桌面图标。 */
export const SITE_ICONS: NonNullable<Metadata['icons']> = {
  icon: [
    { url: '/favicon.ico', sizes: 'any' },
    { url: '/icon-192.png', type: 'image/png', sizes: '192x192' },
    { url: '/icon-512.png', type: 'image/png', sizes: '512x512' },
  ],
  apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
};

/** 站点与站主的 JSON-LD，用于搜索结果里的知识图谱。 */
export const SITE_JSON_LD = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'WebSite',
      '@id': `${SITE_URL}/#website`,
      url: SITE_URL,
      name: SITE_NAME,
      description: DEFAULT_DESCRIPTION,
      inLanguage: ['en', 'zh-CN'],
    },
    {
      '@type': 'Person',
      '@id': `${SITE_URL}/#person`,
      name: 'Hosakii.Wayn',
      alternateName: '千樱',
      url: SITE_URL,
      jobTitle: 'Software Engineer',
      knowsAbout: [
        'Algorithmic game theory',
        'Quantitative trading systems',
        'Web engineering',
        'Computer graphics',
      ],
      sameAs: ['https://github.com/IYeaSakura'],
    },
  ],
};
