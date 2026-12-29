import type {
  BookSource,
  BookSourceCategory,
  CacheSettings,
  LicenseTier,
  ReaderSettings,
  SearchLanguageFilter,
} from './types';

export const DEFAULT_CACHE_SETTINGS: CacheSettings = {
  ttlDays: 7,
  maxSizeMb: 300,
  memoryOnly: false,
};

export const DEFAULT_ENABLED_SOURCES: BookSource[] = [
  'gutenberg',
  'wikisource',
  'shuge',
  'openstax',
  'internet_archive',
  'open_library',
  'arxiv',
];

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  theme: 'paper',
  font: 'serif',
  fontSize: 18,
  lineHeight: 1.85,
  maxWidth: 740,
  paragraphSpacing: 16,
  layout: 'scroll',
  locale: 'zh',
  ttsRate: 1.0,
  enabledSources: [...DEFAULT_ENABLED_SOURCES],
  customOpdsFeeds: [],
  googleBooksApiKey: '',
  cache: { ...DEFAULT_CACHE_SETTINGS },
};

export interface SourceMeta {
  id: BookSource;
  category: BookSourceCategory;
  defaultEnabled: boolean;
  nameZh: string;
  nameEn: string;
  shortCode: string;
  accent: string;
  homepageUrl: string;
  descriptionZh: string;
  descriptionEn: string;
}

export const SOURCE_CATEGORIES: Array<{
  id: BookSourceCategory;
  numeral: string;
  labelZh: string;
  labelEn: string;
}> = [
  { id: 'classics', numeral: '壹', labelZh: '经典公版小说', labelEn: 'Classic Fiction' },
  { id: 'chinese', numeral: '贰', labelZh: '中文古籍与典籍', labelEn: 'Chinese Classics' },
  { id: 'academic', numeral: '叁', labelZh: '大学开放教材与学术', labelEn: 'Open Textbooks & Academic' },
  { id: 'custom_opds', numeral: '肆', labelZh: '自定义 OPDS 书源', labelEn: 'Custom OPDS Feeds' },
];

export const SOURCE_META: Record<BookSource, SourceMeta> = {
  gutenberg: {
    id: 'gutenberg',
    category: 'classics',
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
    defaultEnabled: false,
    nameZh: 'Standard Ebooks',
    nameEn: 'Standard Ebooks',
    shortCode: 'SE',
    accent: '#3D3A36',
    homepageUrl: 'https://standardebooks.org',
    descriptionZh: '志愿者精排公版经典；官方开放页面浏览与下载入口。',
    descriptionEn: 'Carefully typeset public-domain editions linking to official pages.',
  },
  manybooks: {
    id: 'manybooks',
    category: 'classics',
    defaultEnabled: false,
    nameZh: 'ManyBooks',
    nameEn: 'ManyBooks',
    shortCode: 'MB',
    accent: '#594252',
    homepageUrl: 'https://manybooks.net',
    descriptionZh: '免费公版与独立电子书库（部分网络环境可能触发浏览器验证）。',
    descriptionEn: 'Free classic library (may require browser verification on some networks).',
  },
  feedbooks: {
    id: 'feedbooks',
    category: 'classics',
    defaultEnabled: false,
    nameZh: 'Feedbooks 公版区',
    nameEn: 'Feedbooks Public Domain',
    shortCode: 'FB',
    accent: '#2B3E55',
    homepageUrl: 'https://catalog.feedbooks.com',
    descriptionZh: '老牌公版书 OPDS 目录适配器（如官方端点变更将自动降级跳过）。',
    descriptionEn: 'Classic public-domain OPDS adapter (gracefully skipped if unavailable).',
  },
  loc: {
    id: 'loc',
    category: 'classics',
    defaultEnabled: false,
    nameZh: '美国国会图书馆',
    nameEn: 'Library of Congress',
    shortCode: 'LOC',
    accent: '#7A3C2C',
    homepageUrl: 'https://www.loc.gov/books/',
    descriptionZh: '美国国会图书馆公开数字化图书与历史文献检索 API。',
    descriptionEn: 'Library of Congress digitized public books & historical archive API.',
  },
  internet_archive: {
    id: 'internet_archive',
    category: 'classics',
    defaultEnabled: true,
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
    defaultEnabled: true,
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
    defaultEnabled: true,
    nameZh: '维基文库',
    nameEn: 'Wikisource',
    shortCode: 'WS',
    accent: '#2E4A3E',
    homepageUrl: 'https://zh.wikisource.org',
    descriptionZh: '多语种自由公版文献库，收录《论语》《红楼梦》《道德经》等丰富典籍。',
    descriptionEn: 'Multilingual public-domain source library with rich Chinese and world texts.',
  },
  ctext: {
    id: 'ctext',
    category: 'chinese',
    defaultEnabled: false,
    nameZh: '中国哲学书电子化计划',
    nameEn: 'Chinese Text Project',
    shortCode: 'CT',
    accent: '#334E52',
    homepageUrl: 'https://ctext.org',
    descriptionZh: '先秦两汉及历代古籍权威数字化数据库（通过官方公开 API 检索）。',
    descriptionEn: 'Authoritative classical Chinese text database via official API.',
  },
  shuge: {
    id: 'shuge',
    category: 'chinese',
    defaultEnabled: true,
    nameZh: '书格',
    nameEn: 'Shuge',
    shortCode: 'SG',
    accent: '#7A3C2C',
    homepageUrl: 'https://new.shuge.org',
    descriptionZh: '自由开放的古代典籍图书馆，聚焦有价值的公版古籍善本影像与资料。',
    descriptionEn: 'Free ancient Chinese book library curating rare public-domain editions.',
  },
  arxiv: {
    id: 'arxiv',
    category: 'academic',
    defaultEnabled: true,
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
    defaultEnabled: false,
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
    defaultEnabled: false,
    nameZh: 'DOAB',
    nameEn: 'DOAB',
    shortCode: 'DB',
    accent: '#2B3E55',
    homepageUrl: 'https://www.doabooks.org',
    descriptionZh: '开放获取学术专著目录（部分地区 IP 可能受官方访问限制）。',
    descriptionEn: 'Directory of Open Access Books (API may restrict certain IP regions).',
  },
  oapen: {
    id: 'oapen',
    category: 'academic',
    defaultEnabled: false,
    nameZh: 'OAPEN Library',
    nameEn: 'OAPEN Library',
    shortCode: 'OA',
    accent: '#594252',
    homepageUrl: 'https://library.oapen.org',
    descriptionZh: '欧洲人文社科开放获取学术专著库（部分地区 IP 可能受官方限制）。',
    descriptionEn: 'Open-access academic books library (API may restrict certain IP regions).',
  },
  pressbooks: {
    id: 'pressbooks',
    category: 'academic',
    defaultEnabled: false,
    nameZh: 'Pressbooks Directory',
    nameEn: 'Pressbooks Directory',
    shortCode: 'PB',
    accent: '#6A4331',
    homepageUrl: 'https://pressbooks.directory',
    descriptionZh: '全球高校开放出版教材与学术著作索引目录。',
    descriptionEn: 'Global directory of open educational books published on Pressbooks.',
  },
  google_books: {
    id: 'google_books',
    category: 'academic',
    defaultEnabled: false,
    nameZh: 'Google Books 免费视图',
    nameEn: 'Google Books Free',
    shortCode: 'GB',
    accent: '#3D3A36',
    homepageUrl: 'https://books.google.com',
    descriptionZh: '严格限定 filter=free-ebooks 免费完整视图，可在设置填写个人 API Key。',
    descriptionEn: 'Strictly filter=free-ebooks; supports optional personal API key in Settings.',
  },
  opds: {
    id: 'opds',
    category: 'custom_opds',
    defaultEnabled: true,
    nameZh: '自定义 OPDS',
    nameEn: 'Custom OPDS',
    shortCode: 'OP',
    accent: '#3E5A5B',
    homepageUrl: '',
    descriptionZh: '通用 OPDS 1.2 / 2.0 书源适配器，可在设置中自由添加与测试。',
    descriptionEn: 'Generic OPDS 1.2 / 2.0 feed adapter configurable in Settings.',
  },
  local: {
    id: 'local',
    category: 'classics',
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
  'gutenberg',
  'standard_ebooks',
  'manybooks',
  'feedbooks',
  'loc',
  'internet_archive',
  'open_library',
  'wikisource',
  'shuge',
  'ctext',
  'openstax',
  'open_textbook_library',
  'arxiv',
  'doab',
  'oapen',
  'pressbooks',
  'google_books',
];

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
