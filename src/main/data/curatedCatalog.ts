import type { BookRecord, CuratedCatalogResponse, CuratedShelf } from '../../shared/types';
import { pickCoverAccent } from '../../shared/constants';

interface GutenbergSeed {
  id: string;
  title: string;
  authors: string[];
  year?: number;
  description: string;
  language?: string;
}

interface WikisourceSeed {
  title: string;
  authors: string[];
  year?: number;
  description: string;
}

function gutenbergBook(seed: GutenbergSeed): BookRecord {
  const id = seed.id;
  const bookId = `gutenberg:${id}`;
  const base = `https://www.gutenberg.org/cache/epub/${id}/pg${id}`;
  return {
    id: bookId,
    source: 'gutenberg',
    sourceId: id,
    title: seed.title,
    authors: seed.authors,
    language: seed.language ?? 'en',
    publishYear: seed.year,
    description: seed.description,
    coverUrl: `${base}.cover.medium.jpg`,
    coverAccent: pickCoverAccent(bookId),
    formats: {
      epub: `${base}.epub`,
      html: `${base}-images.html`,
      txt: `${base}.txt`,
    },
    copyright: {
      tier: 'public_domain',
      label: 'Public Domain',
      licenseName: 'Project Gutenberg Public Domain',
      readableInApp: true,
      attributionUrl: `https://www.gutenberg.org/ebooks/${id}`,
      notice: 'Public domain edition via Project Gutenberg.',
    },
  };
}

function wikisourceBook(seed: WikisourceSeed): BookRecord {
  const lang = 'zh';
  const title = seed.title;
  const bookId = `wikisource:${lang}:${title}`;
  const pageUrl = `https://${lang}.wikisource.org/wiki/${encodeURIComponent(title)}`;
  return {
    id: bookId,
    source: 'wikisource',
    sourceId: `${lang}:${title}`,
    title,
    authors: seed.authors,
    language: lang,
    publishYear: seed.year,
    description: seed.description,
    coverAccent: pickCoverAccent(bookId),
    formats: { wikisource: pageUrl },
    wikisourceLang: lang,
    wikisourceTitle: title,
    copyright: {
      tier: 'public_domain',
      label: 'Public Domain',
      licenseName: 'Wikisource Free License / Public Domain',
      readableInApp: true,
      attributionUrl: pageUrl,
      notice: 'Public-domain Chinese classic from Wikisource.',
    },
  };
}

const EASTERN_CLASSICS: BookRecord[] = [
  wikisourceBook({
    title: '論語',
    authors: ['孔子及其弟子'],
    description: '儒家核心經典，記錄孔子言行與弟子問答。',
  }),
  wikisourceBook({
    title: '道德經 (王弼本)',
    authors: ['老子'],
    description: '道家根本典籍王弼注本，完整收錄八十一章全文。',
  }),
  wikisourceBook({
    title: '孫子兵法',
    authors: ['孫武'],
    description: '古代兵學經典，論戰略、形勢與用間。',
  }),
  wikisourceBook({
    title: '紅樓夢',
    authors: ['曹雪芹', '高鶚'],
    year: 1791,
    description: '中國古典長篇小說巔峰之作，百二十回完整章回。',
  }),
  wikisourceBook({
    title: '古文觀止',
    authors: ['吳楚材', '吳調侯'],
    year: 1695,
    description: '歷代散文名篇總集，上起先秦、下迄明代。',
  }),
  wikisourceBook({
    title: '世說新語',
    authors: ['劉義慶'],
    description: '魏晉人物軼事與清談風貌的筆記小說集。',
  }),
  wikisourceBook({
    title: '吶喊',
    authors: ['魯迅'],
    year: 1923,
    description: '魯迅短篇小說集，包括〈狂人日記〉〈阿Q正傳〉等。',
  }),
  wikisourceBook({
    title: '千字文',
    authors: ['周興嗣'],
    description: '南朝蒙學名篇，以一千個不重複漢字成文。',
  }),
];

const WORLD_LITERATURE: BookRecord[] = [
  gutenbergBook({
    id: '1342',
    title: 'Pride and Prejudice',
    authors: ['Jane Austen'],
    year: 1813,
    description: 'Elizabeth Bennet and Mr. Darcy navigate manners, class, and first impressions.',
  }),
  gutenbergBook({
    id: '2701',
    title: 'Moby-Dick',
    authors: ['Herman Melville'],
    year: 1851,
    description: 'Captain Ahab’s obsessive hunt for the white whale aboard the Pequod.',
  }),
  gutenbergBook({
    id: '64317',
    title: 'The Great Gatsby',
    authors: ['F. Scott Fitzgerald'],
    year: 1925,
    description: 'Jazz Age longing, wealth, and illusion on Long Island.',
  }),
  gutenbergBook({
    id: '2554',
    title: 'Crime and Punishment',
    authors: ['Fyodor Dostoyevsky'],
    year: 1866,
    description: 'A student’s crime and the moral reckoning that follows in St. Petersburg.',
  }),
  gutenbergBook({
    id: '135',
    title: 'Les Misérables',
    authors: ['Victor Hugo'],
    year: 1862,
    description: 'Jean Valjean’s struggle for redemption amid poverty and revolution in France.',
  }),
  gutenbergBook({
    id: '996',
    title: 'Don Quixote',
    authors: ['Miguel de Cervantes'],
    year: 1605,
    description: 'A would-be knight and Sancho Panza wander through comic and tragic adventures.',
  }),
  gutenbergBook({
    id: '1399',
    title: 'Anna Karenina',
    authors: ['Leo Tolstoy'],
    year: 1878,
    description: 'Love, society, and conscience in imperial Russia.',
  }),
  gutenbergBook({
    id: '1260',
    title: 'Jane Eyre',
    authors: ['Charlotte Brontë'],
    year: 1847,
    description: 'An orphan governess claims independence, love, and moral integrity.',
  }),
  gutenbergBook({
    id: '1184',
    title: 'The Count of Monte Cristo',
    authors: ['Alexandre Dumas'],
    year: 1844,
    description: 'Wrongful imprisonment, escape, and an elaborate revenge across Europe.',
  }),
];

const PHILOSOPHY: BookRecord[] = [
  gutenbergBook({
    id: '2680',
    title: 'Meditations',
    authors: ['Marcus Aurelius'],
    year: 180,
    description: 'Stoic reflections on duty, mortality, and inner freedom.',
  }),
  gutenbergBook({
    id: '1497',
    title: 'The Republic',
    authors: ['Plato'],
    description: 'Socratic dialogue on justice, the ideal city, and the philosopher-king.',
  }),
  gutenbergBook({
    id: '1232',
    title: 'The Prince',
    authors: ['Niccolò Machiavelli'],
    year: 1532,
    description: 'A concise treatise on power, statecraft, and political survival.',
  }),
  gutenbergBook({
    id: '132',
    title: 'The Art of War',
    authors: ['Sun Tzu'],
    description: 'Classic strategy text on conflict, deception, and leadership.',
  }),
  gutenbergBook({
    id: '205',
    title: 'Walden',
    authors: ['Henry David Thoreau'],
    year: 1854,
    description: 'An experiment in simple living beside Walden Pond.',
  }),
  gutenbergBook({
    id: '4363',
    title: 'Beyond Good and Evil',
    authors: ['Friedrich Nietzsche'],
    year: 1886,
    description: 'A critique of traditional morality and the call for new values.',
  }),
  gutenbergBook({
    id: '2130',
    title: 'Utopia',
    authors: ['Thomas More'],
    year: 1516,
    description: 'A humanist satire imagining an ideal island commonwealth.',
  }),
];

const GENRE_FICTION: BookRecord[] = [
  gutenbergBook({
    id: '1661',
    title: 'The Adventures of Sherlock Holmes',
    authors: ['Arthur Conan Doyle'],
    year: 1892,
    description: 'Twelve detective stories featuring Holmes and Watson.',
  }),
  gutenbergBook({
    id: '84',
    title: 'Frankenstein',
    authors: ['Mary Shelley'],
    year: 1818,
    description: 'A scientist creates life and faces the consequences of abandonment.',
  }),
  gutenbergBook({
    id: '35',
    title: 'The Time Machine',
    authors: ['H. G. Wells'],
    year: 1895,
    description: 'A traveler journeys far into the future of humanity.',
  }),
  gutenbergBook({
    id: '164',
    title: 'Twenty Thousand Leagues Under the Seas',
    authors: ['Jules Verne'],
    year: 1870,
    description: 'Captain Nemo’s submarine voyage through the world’s oceans.',
  }),
  gutenbergBook({
    id: '11',
    title: "Alice's Adventures in Wonderland",
    authors: ['Lewis Carroll'],
    year: 1865,
    description: 'Alice tumbles into a nonsensical world of riddles and strange creatures.',
  }),
  gutenbergBook({
    id: '345',
    title: 'Dracula',
    authors: ['Bram Stoker'],
    year: 1897,
    description: 'An epistolary gothic novel of the vampire Count and those who hunt him.',
  }),
  gutenbergBook({
    id: '36',
    title: 'The War of the Worlds',
    authors: ['H. G. Wells'],
    year: 1898,
    description: 'Martian invaders descend on England with devastating machines.',
  }),
  gutenbergBook({
    id: '5200',
    title: 'The Metamorphosis',
    authors: ['Franz Kafka'],
    year: 1915,
    description: 'Gregor Samsa wakes transformed and watches his family turn away.',
  }),
];

const SCIENCE: BookRecord[] = [
  gutenbergBook({
    id: '1228',
    title: 'On the Origin of Species',
    authors: ['Charles Darwin'],
    year: 1859,
    description: 'Darwin’s foundational argument for evolution by natural selection.',
  }),
  gutenbergBook({
    id: '5001',
    title: 'Relativity: The Special and General Theory',
    authors: ['Albert Einstein'],
    year: 1916,
    description: 'Einstein’s accessible explanation of special and general relativity.',
  }),
  gutenbergBook({
    id: '944',
    title: 'The Voyage of the Beagle',
    authors: ['Charles Darwin'],
    year: 1839,
    description: 'Darwin’s journal of the voyage that shaped his scientific outlook.',
  }),
  gutenbergBook({
    id: '201',
    title: 'Flatland',
    authors: ['Edwin A. Abbott'],
    year: 1884,
    description: 'A satirical geometry tale about dimensions, society, and perception.',
  }),
  gutenbergBook({
    id: '18857',
    title: 'A Journey to the Centre of the Earth',
    authors: ['Jules Verne'],
    year: 1864,
    description: 'An expedition follows a coded message into a hidden subterranean world.',
  }),
];

const POETRY_DRAMA: BookRecord[] = [
  gutenbergBook({
    id: '1513',
    title: 'Romeo and Juliet',
    authors: ['William Shakespeare'],
    year: 1597,
    description: 'Two young lovers defy feuding families in Verona.',
  }),
  gutenbergBook({
    id: '1524',
    title: 'Hamlet',
    authors: ['William Shakespeare'],
    year: 1603,
    description: 'The Prince of Denmark confronts murder, revenge, and doubt.',
  }),
  gutenbergBook({
    id: '8800',
    title: 'The Divine Comedy',
    authors: ['Dante Alighieri'],
    year: 1320,
    description: 'Dante’s journey through Hell, Purgatory, and Paradise.',
  }),
  gutenbergBook({
    id: '1727',
    title: 'The Odyssey',
    authors: ['Homer'],
    description: 'Odysseus’s long voyage home after the Trojan War.',
  }),
  gutenbergBook({
    id: '6130',
    title: 'The Iliad',
    authors: ['Homer'],
    description: 'The wrath of Achilles and the final weeks of the Trojan War.',
  }),
  gutenbergBook({
    id: '1322',
    title: 'Leaves of Grass',
    authors: ['Walt Whitman'],
    year: 1855,
    description: 'Whitman’s expansive poems of the self, democracy, and nature.',
  }),
  gutenbergBook({
    id: '58585',
    title: 'The Prophet',
    authors: ['Kahlil Gibran'],
    year: 1923,
    description: 'Poetic farewells on love, work, freedom, joy, and sorrow.',
  }),
];

export const CURATED_SHELVES: CuratedShelf[] = [
  {
    id: 'eastern-classics',
    titleZh: '东方经典',
    titleEn: 'Eastern Classics',
    subtitleZh: '维基文库收录的中文公版典籍',
    subtitleEn: 'Public-domain Chinese classics from Wikisource',
    books: EASTERN_CLASSICS,
  },
  {
    id: 'world-literature',
    titleZh: '世界文学名著',
    titleEn: 'World Literature',
    subtitleZh: '古腾堡计划中的全球小说经典',
    subtitleEn: 'Global fiction masterpieces from Project Gutenberg',
    books: WORLD_LITERATURE,
  },
  {
    id: 'philosophy-ideas',
    titleZh: '哲学与思想',
    titleEn: 'Philosophy & Ideas',
    subtitleZh: '塑造文明的思想原典',
    subtitleEn: 'Foundational works of philosophy and reflection',
    books: PHILOSOPHY,
  },
  {
    id: 'scifi-mystery-fantasy',
    titleZh: '科幻、悬疑与奇幻',
    titleEn: 'Sci-Fi, Mystery & Fantasy',
    subtitleZh: '侦探、怪谈与想象世界',
    subtitleEn: 'Detectives, gothic tales, and speculative worlds',
    books: GENRE_FICTION,
  },
  {
    id: 'science-discovery',
    titleZh: '科学与探索',
    titleEn: 'Science & Discovery',
    subtitleZh: '改变人类视野的科学著作',
    subtitleEn: 'Works that widened the scientific horizon',
    books: SCIENCE,
  },
  {
    id: 'poetry-drama',
    titleZh: '诗歌与戏剧',
    titleEn: 'Poetry & Drama',
    subtitleZh: '史诗、悲剧与现代诗篇',
    subtitleEn: 'Epics, tragedies, and modern verse',
    books: POETRY_DRAMA,
  },
];

export function getCuratedCatalog(): CuratedCatalogResponse {
  const spotlightBook =
    WORLD_LITERATURE.find((book) => book.sourceId === '1342') ?? WORLD_LITERATURE[0];
  return {
    spotlightBook,
    shelves: CURATED_SHELVES,
  };
}
