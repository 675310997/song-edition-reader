import type {
  BookSource,
  BookSourceCategory,
  CacheSettings,
  LicenseTier,
  PageTurnAnimation,
  ReaderSettings,
  ReaderTheme,
  SearchLanguageFilter,
} from './types';

export const DEFAULT_CACHE_SETTINGS: CacheSettings = {
  ttlDays: 7,
  maxSizeMb: 300,
  memoryOnly: false,
};

export const SOURCES_PRESET_VERSION = 3;

export const LEGACY_DEFAULT_ENABLED_SOURCES: BookSource[] = [
  'gutenberg',
  'wikisource',
  'openstax',
  'internet_archive',
  'open_library',
  'arxiv',
];

export const LEGACY_V2_DEFAULT_ENABLED_SOURCES: BookSource[] = [
  'wikisource',
  'daizhige',
  'chinese_poetry',
  'gutenberg',
  'standard_ebooks',
  'open_textbook_library',
  'openstax',
  'pressbooks',
];

export const DEFAULT_ENABLED_SOURCES: BookSource[] = [];

export const VALID_READER_THEMES: readonly ReaderTheme[] = [
  'purewhite',
  'paper',
  'bean',
  'mistblue',
  'warm',
  'oled',
  'charcoal',
  'softink',
  'midnight',
  'sepia',
  'sage',
];

export const VALID_PAGE_ANIMATIONS: readonly PageTurnAnimation[] = [
  'curl',
  'cover',
  'slide',
  'none',
];

export const READER_THEMES: ReadonlyArray<{
  id: ReaderTheme;
  labelZh: string;
  labelEn: string;
  bg: string;
  ink: string;
}> = [
  { id: 'purewhite', labelZh: '纯白', labelEn: 'White', bg: '#FFFFFF', ink: '#1E1E1E' },
  { id: 'paper', labelZh: '宣纸', labelEn: 'Paper', bg: '#F3EEE3', ink: '#1B1A17' },
  { id: 'bean', labelZh: '豆沙绿', labelEn: 'Bean', bg: '#DCECD8', ink: '#1C2B1E' },
  { id: 'mistblue', labelZh: '浅雾蓝', labelEn: 'Mist', bg: '#DCE6F2', ink: '#1D2939' },
  { id: 'warm', labelZh: '暖黄', labelEn: 'Warm', bg: '#F4E8CE', ink: '#2B2118' },
  { id: 'oled', labelZh: '纯黑', labelEn: 'OLED', bg: '#000000', ink: '#CFCBC4' },
  { id: 'charcoal', labelZh: '深炭灰', labelEn: 'Charcoal', bg: '#1A1C20', ink: '#DDDBD5' },
  { id: 'softink', labelZh: '柔墨灰', labelEn: 'Soft Ink', bg: '#26282C', ink: '#DFDDD7' },
];

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: 'paper',
  font: 'serif',
  fontSize: 18,
  lineHeight: 1.8,
  maxWidth: 740,
  paragraphSpacing: 10,
  layout: 'scroll',
  layoutUserSelected: false,
  locale: 'zh',
  ttsRate: 1.0,
  sourcesPresetVersion: SOURCES_PRESET_VERSION,
  firstLineIndent: true,
  pageMargin: 24,
  brightness: 100,
  warmth: 0,
  pageAnimation: 'slide',
  autoReadSpeed: 40,
  enabledSources: [],
  customOpdsFeeds: [],
  customRuleSources: [],
  googleBooksApiKey: '',
  cache: { ...DEFAULT_CACHE_SETTINGS },
};

export interface SourceMeta {
  id: BookSource;
  category: BookSourceCategory;
  groupTier: 'primary' | 'more';
  defaultEnabled: boolean;
  nameZh: string;
  nameEn: string;
  shortCode: string;
  accent: string;
  homepageUrl: string;
  descriptionZh: string;
  descriptionEn: string;
  badgeZh?: string;
  badgeEn?: string;
}

export const SOURCE_CATEGORIES: Array<{
  id: BookSourceCategory;
  numeral: string;
  labelZh: string;
  labelEn: string;
}> = [
  { id: 'chinese', numeral: '壹', labelZh: '中文古籍诗词', labelEn: 'Chinese Classics & Poetry' },
  { id: 'classics', numeral: '贰', labelZh: '英文公版名著', labelEn: 'Classic Literature' },
  { id: 'academic', numeral: '叁', labelZh: '开源教材与技术', labelEn: 'Open Textbooks & Tech' },
  { id: 'custom_opds', numeral: '肆', labelZh: '自定义书源', labelEn: 'Custom Sources' },
];

export const SOURCE_META: Record<BookSource, SourceMeta> = {
  gutenberg: {
    id: 'gutenberg',
    category: 'classics',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: '古腾堡计划',
    nameEn: 'Project Gutenberg',
    shortCode: 'PG',
    accent: '#6A4331',
    homepageUrl: 'https://www.gutenberg.org',
    descriptionZh: '全球最悠久的免费公版电子书库，涵盖 70,000+ 世界文学与哲学经典。',
    descriptionEn: 'The oldest free public-domain library with 70,000+ classic books.',
  },
  standard_ebooks: {
    id: 'standard_ebooks',
    category: 'classics',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: 'Standard Ebooks',
    nameEn: 'Standard Ebooks',
    shortCode: 'SE',
    accent: '#3D3A36',
    homepageUrl: 'https://standardebooks.org',
    descriptionZh: '志愿者精排公版经典，应用内直读官方单页 HTML 全文，并可前往官网下载。',
    descriptionEn: 'Carefully typeset public-domain editions with in-app single-page reading.',
    badgeZh: '精排全文',
    badgeEn: 'Typeset',
  },
  loc: {
    id: 'loc',
    category: 'classics',
    groupTier: 'more',
    defaultEnabled: false,
    nameZh: '美国国会图书馆',
    nameEn: 'Library of Congress',
    shortCode: 'LOC',
    accent: '#7A3C2C',
    homepageUrl: 'https://www.loc.gov/books/',
    descriptionZh: '美国国会图书馆公开数字化图书与历史文献检索 API（响应较慢，约 8–10 秒）。',
    descriptionEn: 'Library of Congress digitized public books API (slower, ~8-10s).',
    badgeZh: '官网阅览',
    badgeEn: 'Web',
  },
  internet_archive: {
    id: 'internet_archive',
    category: 'classics',
    groupTier: 'more',
    defaultEnabled: false,
    nameZh: '互联网档案馆',
    nameEn: 'Internet Archive',
    shortCode: 'IA',
    accent: '#2B3E55',
    homepageUrl: 'https://archive.org',
    descriptionZh: '严格筛选非受限开放许可文本，提供珍贵公版文献与历史著作。',
    descriptionEn: 'Strictly unrestricted open-license texts and historical public-domain books.',
  },
  open_library: {
    id: 'open_library',
    category: 'classics',
    groupTier: 'primary',
    defaultEnabled: false,
    nameZh: '开放图书馆',
    nameEn: 'Open Library',
    shortCode: 'OL',
    accent: '#6A4331',
    homepageUrl: 'https://openlibrary.org',
    descriptionZh: '连接全球 3000 万+ 图书目录；公版书可直读，受版权书仅提供正版链接。',
    descriptionEn: '30M+ global catalog. Public-domain books read in-app; copyrighted link out legally.',
  },
  wikisource: {
    id: 'wikisource',
    category: 'chinese',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: '维基文库',
    nameEn: 'Wikisource',
    shortCode: 'WS',
    accent: '#2E4A3E',
    homepageUrl: 'https://zh.wikisource.org',
    descriptionZh: '多语种自由公版文献库（简体转换），收录《论语》《红楼梦》《道德经》等典籍。',
    descriptionEn: 'Multilingual public-domain source library with rich Chinese and world texts.',
  },
  ctext: {
    id: 'ctext',
    category: 'chinese',
    groupTier: 'more',
    defaultEnabled: false,
    nameZh: '中国哲学书电子化计划',
    nameEn: 'Chinese Text Project',
    shortCode: 'CT',
    accent: '#334E52',
    homepageUrl: 'https://ctext.org',
    descriptionZh: '先秦两汉及历代古籍权威目录（支持简繁检索；未授权 API Key 时直达官网免费阅读）。',
    descriptionEn: 'Classical Chinese text catalog (Simplified/Traditional search; opens official web reader).',
    badgeZh: '官网阅览',
    badgeEn: 'Web',
  },
  shuge: {
    id: 'shuge',
    category: 'chinese',
    groupTier: 'more',
    defaultEnabled: false,
    nameZh: '书格',
    nameEn: 'Shuge',
    shortCode: 'SG',
    accent: '#7A3C2C',
    homepageUrl: 'https://new.shuge.org',
    descriptionZh: '自由开放的古代典籍图书馆，检索古籍善本影像馆藏并前往官方下载页。',
    descriptionEn: 'Free ancient Chinese book library curating rare public-domain editions.',
    badgeZh: '古籍影像',
    badgeEn: 'Archive',
  },
  arxiv: {
    id: 'arxiv',
    category: 'academic',
    groupTier: 'primary',
    defaultEnabled: false,
    nameZh: 'arXiv 开放学术',
    nameEn: 'arXiv Open Access',
    shortCode: 'AX',
    accent: '#7A3C2C',
    homepageUrl: 'https://arxiv.org',
    descriptionZh: '免费开放获取的物理、数学、计算机科学与 AI 前沿论文与专著 PDF。',
    descriptionEn: 'Free open-access scientific preprints and monographs in PDF format.',
  },
  openstax: {
    id: 'openstax',
    category: 'academic',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: 'OpenStax',
    nameEn: 'OpenStax',
    shortCode: 'OS',
    accent: '#334E52',
    homepageUrl: 'https://openstax.org',
    descriptionZh: '莱斯大学出品的高质量同行评议免费大学开放教材。',
    descriptionEn: 'Peer-reviewed, openly licensed college textbooks from Rice University.',
  },
  open_textbook_library: {
    id: 'open_textbook_library',
    category: 'academic',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: 'Open Textbook Library',
    nameEn: 'Open Textbook Library',
    shortCode: 'OTL',
    accent: '#2E4A3E',
    homepageUrl: 'https://open.umn.edu/opentextbooks/',
    descriptionZh: '明尼苏达大学维护的开放许可大学教材库，支持多学科检索。',
    descriptionEn: 'Openly licensed university textbook catalog curated by UMN.',
  },
  doab: {
    id: 'doab',
    category: 'academic',
    groupTier: 'more',
    defaultEnabled: false,
    nameZh: 'DOAB',
    nameEn: 'DOAB',
    shortCode: 'DB',
    accent: '#2B3E55',
    homepageUrl: 'https://www.doabooks.org',
    descriptionZh: '开放获取学术专著目录（默认关闭：部分地区 IP 受官方 403 访问限制）。',
    descriptionEn: 'Directory of Open Access Books (off by default: API may return 403 in some regions).',
    badgeZh: '网络受限',
    badgeEn: 'Region Limit',
  },
  oapen: {
    id: 'oapen',
    category: 'academic',
    groupTier: 'more',
    defaultEnabled: false,
    nameZh: 'OAPEN Library',
    nameEn: 'OAPEN Library',
    shortCode: 'OA',
    accent: '#594252',
    homepageUrl: 'https://library.oapen.org',
    descriptionZh: '欧洲人文社科开放获取学术专著库（默认关闭：部分地区 IP 受官方 403 限制）。',
    descriptionEn: 'Open-access academic books library (off by default: API may return 403 in some regions).',
    badgeZh: '网络受限',
    badgeEn: 'Region Limit',
  },
  pressbooks: {
    id: 'pressbooks',
    category: 'academic',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: 'Pressbooks Directory',
    nameEn: 'Pressbooks Directory',
    shortCode: 'PB',
    accent: '#6A4331',
    homepageUrl: 'https://pressbooks.directory',
    descriptionZh: '全球高校开放出版 OPDS 2.0 教材目录，优先 EPUB 应用内直读或官网在线阅读。',
    descriptionEn: 'Global Pressbooks OPDS 2.0 open-textbook feed with EPUB reading.',
  },
  daizhige: {
    id: 'daizhige',
    category: 'chinese',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: '殆知阁古籍',
    nameEn: 'Daizhige Classics',
    shortCode: 'DZ',
    accent: '#2E4A3E',
    homepageUrl: 'https://github.com/daizhige-org/daizhigev20',
    descriptionZh: '殆知阁修订版公版古籍全文库，涵盖儒释道史子集等数万部典籍，支持简繁检索。',
    descriptionEn: 'Revised public-domain Chinese classical corpus with Simplified/Traditional search.',
    badgeZh: '公版全文',
    badgeEn: 'Full Text',
  },
  chinese_poetry: {
    id: 'chinese_poetry',
    category: 'chinese',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: '中华诗词大典',
    nameEn: 'Chinese Poetry',
    shortCode: 'CP',
    accent: '#7A3C2C',
    homepageUrl: 'https://github.com/chinese-poetry/chinese-poetry',
    descriptionZh: '开源中华诗词文集与诗人精选集（唐诗、宋词、诗经、楚辞等），公版全文竖排可读。',
    descriptionEn: 'Open Chinese poetry anthologies and poet collections with in-app reading.',
    badgeZh: '公版诗词',
    badgeEn: 'Poetry',
  },
  free_programming_books: {
    id: 'free_programming_books',
    category: 'academic',
    groupTier: 'primary',
    defaultEnabled: false,
    nameZh: '免费编程书',
    nameEn: 'Free Programming Books',
    shortCode: 'FP',
    accent: '#2B3E55',
    homepageUrl: 'https://github.com/EbookFoundation/free-programming-books',
    descriptionZh: '全球知名的免费编程书籍开源书目索引（中英双语），按语言与主题分类并直达原书公开页面。',
    descriptionEn: 'Curated free programming book lists by language and subject, linking to official pages.',
    badgeZh: '开源书目',
    badgeEn: 'Links',
  },
  google_books: {
    id: 'google_books',
    category: 'academic',
    groupTier: 'more',
    defaultEnabled: false,
    nameZh: 'Google Books 免费视图',
    nameEn: 'Google Books Free',
    shortCode: 'GB',
    accent: '#3D3A36',
    homepageUrl: 'https://books.google.com',
    descriptionZh: '默认关闭：无个人 Key 时公共配额易触发 429 限流，建议在下方填写个人 API Key 后开启。',
    descriptionEn: 'Off by default: public quota often hits 429; add a personal API key below before enabling.',
    badgeZh: '需 API Key',
    badgeEn: 'API Key',
  },
  opds: {
    id: 'opds',
    category: 'custom_opds',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: '自定义 OPDS',
    nameEn: 'Custom OPDS',
    shortCode: 'OP',
    accent: '#3E5A5B',
    homepageUrl: '',
    descriptionZh: '通用 OPDS 1.2 / 2.0 书源适配器，可在设置中自由添加与测试。',
    descriptionEn: 'Generic OPDS 1.2 / 2.0 feed adapter configurable in Settings.',
  },
  custom_rule: {
    id: 'custom_rule',
    category: 'custom_opds',
    groupTier: 'primary',
    defaultEnabled: true,
    nameZh: '自定义规则',
    nameEn: 'Custom Rule',
    shortCode: 'CR',
    accent: '#594252',
    homepageUrl: '',
    descriptionZh: '用户自行导入的通用声明式 JSON 书源规则。',
    descriptionEn: 'User-imported declarative JSON book-source rules.',
  },
  local: {
    id: 'local',
    category: 'classics',
    groupTier: 'more',
    defaultEnabled: true,
    nameZh: '本地书库',
    nameEn: 'Local Import',
    shortCode: 'LC',
    accent: '#3D3A36',
    homepageUrl: '',
    descriptionZh: '从您的设备导入的个人 EPUB、PDF、TXT 或 Markdown 书籍。',
    descriptionEn: 'Personal EPUB, PDF, TXT, or Markdown books imported from your device.',
  },
};

export const ONLINE_SEARCH_SOURCES: BookSource[] = [
  'wikisource',
  'daizhige',
  'chinese_poetry',
  'ctext',
  'shuge',
  'gutenberg',
  'standard_ebooks',
  'open_library',
  'internet_archive',
  'loc',
  'open_textbook_library',
  'openstax',
  'pressbooks',
  'free_programming_books',
  'arxiv',
  'doab',
  'oapen',
  'google_books',
];

export function getSourcesForCategory(
  category: BookSourceCategory,
  tier?: 'primary' | 'more',
): BookSource[] {
  if (category === 'custom_opds') return tier === 'more' ? [] : ['opds', 'custom_rule'];
  return ONLINE_SEARCH_SOURCES.filter((id) => {
    const meta = SOURCE_META[id];
    return meta.category === category && (!tier || meta.groupTier === tier);
  });
}

function matchesSourceSet(sources: readonly BookSource[], expected: readonly BookSource[]): boolean {
  if (sources.length !== expected.length) return false;
  const target = new Set(expected);
  const current = new Set(sources);
  return current.size === target.size && [...current].every((id) => target.has(id));
}

export function isLegacyDefaultSources(sources: readonly BookSource[] | undefined): boolean {
  if (!sources) return false;
  return matchesSourceSet(sources, LEGACY_DEFAULT_ENABLED_SOURCES) ||
    matchesSourceSet(sources, LEGACY_V2_DEFAULT_ENABLED_SOURCES);
}

export const LICENSE_META: Record<
  LicenseTier,
  { labelZh: string; labelEn: string; tone: string }
> = {
  public_domain: {
    labelZh: '公版全文',
    labelEn: 'Public Domain',
    tone: '#2E4A3E',
  },
  open_access: {
    labelZh: '开源全文',
    labelEn: 'Open Access',
    tone: '#334E52',
  },
  catalog_external: {
    labelZh: '正版书目',
    labelEn: 'Catalog Link',
    tone: '#6A4331',
  },
  local_user: {
    labelZh: '本地导入',
    labelEn: 'Local Book',
    tone: '#3D3A36',
  },
};

export const LANGUAGE_OPTIONS: Array<{ value: SearchLanguageFilter; labelZh: string; labelEn: string }> = [
  { value: 'all', labelZh: '全部语种', labelEn: 'All Languages' },
  { value: 'zh', labelZh: '中文', labelEn: 'Chinese' },
  { value: 'en', labelZh: '英语', labelEn: 'English' },
  { value: 'ja', labelZh: '日语', labelEn: 'Japanese' },
  { value: 'fr', labelZh: '法语', labelEn: 'French' },
  { value: 'de', labelZh: '德语', labelEn: 'German' },
  { value: 'es', labelZh: '西班牙语', labelEn: 'Spanish' },
  { value: 'ru', labelZh: '俄语', labelEn: 'Russian' },
];

export const COVER_ACCENTS: string[] = [
  '#334E52',
  '#2B3E55',
  '#6A4331',
  '#7A3C2C',
  '#2E4A3E',
  '#3D3A36',
  '#594252',
];

export function pickCoverAccent(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COVER_ACCENTS[hash % COVER_ACCENTS.length];
}
