/**
 * 站点元信息单一来源。
 *
 * 这些值以前散在几个地方各存一份（页脚、关于页、RSS 生成器、i18n），
 * 改一次要翻四五个文件，QQ 号还因此写成了两个不同的号码。
 * 以后统一从这里取，别再在组件里写死。
 */
export const SITE_META = {
  name: 'SAKURAIN | 2027',
  author: 'Hosakii.Wayn',
  handle: '@IYeaSakura',
  email: 'Yae_SakuRain@outlook.com',
  qq: '2059511644',
  github: 'https://github.com/IYeaSakura',
  x: 'https://x.com/Yae_SakuRain',
  icp: '皖ICP备2025073165号-1',
  icpUrl: 'https://beian.miit.gov.cn/',
  police: '皖公网安备34130202000598号',
  policeCode: '34130202000598',
  policeUrl: 'https://www.beian.gov.cn/portal/registerSystemInfo?recordcode=34130202000598',
  logo: '/image/logo.webp',
} as const;
