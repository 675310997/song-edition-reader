import type { BookSource, LicenseTier, ReaderSettings, SearchLanguageFilter } from './types';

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
};

export interface SourceMeta {
  id: BookSource;
  nameZh: string;
  nameEn: string;
  shortCode: string;
  accent: string;
  homepageUrl: string;
  descriptionZh: string;
  descriptionEn: string;
}

export const SOURCE_META: Record<BookSource, SourceMeta> = {
  gutenberg: {
    id: 'gutenberg',
    nameZh: '古腾堡计划',
    nameEn: 'Project Gutenberg',
    shortCode: 'PG',
    accent: '#8B4513',
    homepageUrl: 'https://www.gutenberg.org',
    descriptionZh: '全球最悠久的免费公版电子书库，涵盖 70,000+ 世界文学与哲学经典。',
    descriptionEn: 'The oldest free public-domain library with 70,000+ classic books.',
  },
  wikisource: {
    id: 'wikisource',
    nameZh: '维基文库',
    nameEn: 'Wikisource',
    shortCode: 'WS',
    accent: '#3B6E5C',
    homepageUrl: 'https://zh.wikisource.org',
    descriptionZh: '多语种自由公版文献库，收录《论语》《红楼梦》《道德经》等丰富中文典籍。',
    descriptionEn: 'Multilingual public-domain source library with rich Chinese and world texts.',
  },
  internet_archive: {
    id: 'internet_archive',
    nameZh: '互联网档案馆',
    nameEn: 'Internet Archive',
    shortCode: 'IA',
    accent: '#2E547A',
    homepageUrl: 'https://archive.org',
    descriptionZh: '严格筛选非受限开放文本，提供全球珍贵公版文献、历史期刊与学术著作。',
    descriptionEn: 'Strictly unrestricted open texts, historical archives, and public-domain books.',
  },
  open_library: {
    id: 'open_library',
    nameZh: '开放图书馆',
    nameEn: 'Open Library',
    shortCode: 'OL',
    accent: '#A16207',
    homepageUrl: 'https://openlibrary.org',
    descriptionZh: '连接全球 3000 万+ 图书目录；公版书可直读，受版权保护书籍仅展示正版来源。',
    descriptionEn: '30M+ global catalog. Public-domain books open in-app; copyrighted books link out legally.',
  },
  arxiv: {
    id: 'arxiv',
    nameZh: 'arXiv 开放学术',
    nameEn: 'arXiv Open Access',
    shortCode: 'AX',
    accent: '#7C2D12',
    homepageUrl: 'https://arxiv.org',
    descriptionZh: '免费开放获取的物理、数学、计算机科学与AI前沿论文与专著 PDF。',
    descriptionEn: 'Free open-access scientific preprints and monographs in PDF format.',
  },
  local: {
    id: 'local',
    nameZh: '本地书库',
    nameEn: 'Local Import',
    shortCode: 'LC',
    accent: '#57534E',
    homepageUrl: '',
    descriptionZh: '从您的设备导入的个人 EPUB、PDF、TXT 或 Markdown 书籍。',
    descriptionEn: 'Personal EPUB, PDF, TXT, or Markdown books imported from your device.',
  },
};

export const ONLINE_SEARCH_SOURCES: BookSource[] = [
  'gutenberg',
  'wikisource',
  'internet_archive',
  'open_library',
  'arxiv',
];

export const LICENSE_META: Record<
  LicenseTier,
  { labelZh: string; labelEn: string; tone: string }
> = {
  public_domain: {
    labelZh: '公版全文',
    labelEn: 'Public Domain',
    tone: '#2D6A4F',
  },
  open_access: {
    labelZh: '开源全文',
    labelEn: 'Open Access',
    tone: '#1D5B79',
  },
  catalog_external: {
    labelZh: '正版书目',
    labelEn: 'Catalog Link',
    tone: '#9A6B25',
  },
  local_user: {
    labelZh: '本地导入',
    labelEn: 'Local Book',
    tone: '#5C554E',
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
  '#7A3E2D',
  '#2E5346',
  '#2E4560',
  '#6E4F2A',
  '#5A3E52',
  '#3D5A5C',
  '#7A543E',
  '#4A4E69',
];

export function pickCoverAccent(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return COVER_ACCENTS[hash % COVER_ACCENTS.length];
}
