import type { BookRecord, CuratedCatalogResponse, CuratedShelf } from '../../shared/types';

/** 黛青、靛蓝、檀褐、赭石、苍松、墨灰、藕荷 */
const SONG_ACCENTS = ['#334E52', '#2B3E55', '#6A4331', '#7A3C2C', '#2E4A3E', '#3D3A36', '#594252'] as const;

const AUTHENTIC_GUTENBERG_COVERS = new Set([
  '1342',
  '2701',
  '64317',
  '11',
  '84',
  '1661',
  '1260',
  '345',
  '135',
  '1184',
  '1513',
  '1524',
  '8800',
  '1727',
  '6130',
  '5200',
  '35',
  '36',
  '164',
  '205',
  '1228',
  '5001',
]);

interface GutenbergSeed {
  id: string;
  title: string;
  authors: string[];
  year?: number;
  description: string;
  language?: string;
  era: string;
  openingQuote: string;
}

interface WikisourceSeed {
  title: string;
  authors: string[];
  year?: number;
  description: string;
  era: string;
  openingQuote: string;
}

function songAccent(index: number): string {
  return SONG_ACCENTS[index % SONG_ACCENTS.length];
}

function gutenbergBook(seed: GutenbergSeed, index: number): BookRecord {
  const id = seed.id;
  const bookId = `gutenberg:${id}`;
  const base = `https://www.gutenberg.org/cache/epub/${id}/pg${id}`;
  const book: BookRecord = {
    id: bookId,
    source: 'gutenberg',
    sourceId: id,
    title: seed.title,
    authors: seed.authors,
    language: seed.language ?? 'en',
    publishYear: seed.year,
    description: seed.description,
    coverAccent: songAccent(index),
    openingQuote: seed.openingQuote,
    era: seed.era,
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
  if (AUTHENTIC_GUTENBERG_COVERS.has(id)) {
    book.coverUrl = `${base}.cover.medium.jpg`;
  }
  return book;
}

function wikisourceBook(seed: WikisourceSeed, index: number): BookRecord {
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
    coverAccent: songAccent(index),
    openingQuote: seed.openingQuote,
    era: seed.era,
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
  wikisourceBook(
    {
      title: '論語',
      authors: ['孔子及其弟子'],
      description: '儒家核心經典，記錄孔子言行與弟子問答。',
      era: '春秋',
      openingQuote: '子曰：「學而時習之，不亦說乎？」',
    },
    0,
  ),
  wikisourceBook(
    {
      title: '道德經 (王弼本)',
      authors: ['老子'],
      description: '道家根本典籍王弼注本，完整收錄八十一章全文。',
      era: '春秋末',
      openingQuote: '道可道，非常道；名可名，非常名。',
    },
    1,
  ),
  wikisourceBook(
    {
      title: '孫子兵法',
      authors: ['孫武'],
      description: '古代兵學經典，論戰略、形勢與用間。',
      era: '春秋',
      openingQuote: '兵者，國之大事，死生之地，存亡之道，不可不察也。',
    },
    2,
  ),
  wikisourceBook(
    {
      title: '紅樓夢',
      authors: ['曹雪芹', '高鶚'],
      year: 1791,
      description: '中國古典長篇小說巔峰之作，百二十回完整章回。',
      era: '清 · 乾隆',
      openingQuote: '滿紙荒唐言，一把辛酸淚。都云作者痴，誰解其中味？',
    },
    3,
  ),
  wikisourceBook(
    {
      title: '古文觀止',
      authors: ['吳楚材', '吳調侯'],
      year: 1695,
      description: '歷代散文名篇總集，上起先秦、下迄明代。',
      era: '清 · 康熙',
      openingQuote: '鄭伯克段于鄢。初，鄭武公娶于申，曰武姜。',
    },
    4,
  ),
  wikisourceBook(
    {
      title: '世說新語',
      authors: ['劉義慶'],
      description: '魏晉人物軼事與清談風貌的筆記小說集。',
      era: '南朝宋',
      openingQuote: '陳仲舉言為士則，行為世範，登車攬轡，有澄清天下之志。',
    },
    5,
  ),
  wikisourceBook(
    {
      title: '吶喊',
      authors: ['魯迅'],
      year: 1923,
      description: '魯迅短篇小說集，包括〈狂人日記〉〈阿Q正傳〉等。',
      era: '民国 · 1923',
      openingQuote: '假如一間鐵屋子，是絕無窗戶而萬難破毀的……',
    },
    6,
  ),
  wikisourceBook(
    {
      title: '千字文',
      authors: ['周興嗣'],
      description: '南朝蒙學名篇，以一千個不重複漢字成文。',
      era: '南朝梁',
      openingQuote: '天地玄黃，宇宙洪荒。日月盈昃，辰宿列張。',
    },
    0,
  ),
];

const WORLD_LITERATURE: BookRecord[] = [
  gutenbergBook(
    {
      id: '1342',
      title: 'Pride and Prejudice',
      authors: ['Jane Austen'],
      year: 1813,
      description: 'Elizabeth Bennet and Mr. Darcy navigate manners, class, and first impressions.',
      era: '英国 · 1813',
      openingQuote:
        'It is a truth universally acknowledged, that a single man in possession of a good fortune, must be in want of a wife.',
    },
    1,
  ),
  gutenbergBook(
    {
      id: '2701',
      title: 'Moby-Dick',
      authors: ['Herman Melville'],
      year: 1851,
      description: 'Captain Ahab’s obsessive hunt for the white whale aboard the Pequod.',
      era: '美国 · 1851',
      openingQuote: 'Call me Ishmael.',
    },
    2,
  ),
  gutenbergBook(
    {
      id: '64317',
      title: 'The Great Gatsby',
      authors: ['F. Scott Fitzgerald'],
      year: 1925,
      description: 'Jazz Age longing, wealth, and illusion on Long Island.',
      era: '美国 · 1925',
      openingQuote:
        'In my younger and more vulnerable years my father gave me some advice that I’ve been turning over in my mind ever since.',
    },
    3,
  ),
  gutenbergBook(
    {
      id: '2554',
      title: 'Crime and Punishment',
      authors: ['Fyodor Dostoyevsky'],
      year: 1866,
      description: 'A student’s crime and the moral reckoning that follows in St. Petersburg.',
      era: '俄国 · 1866',
      openingQuote:
        'On an exceptionally hot evening early in July a young man came out of the garret in which he lodged in S. Place and walked slowly, as though in hesitation, towards K. bridge.',
    },
    4,
  ),
  gutenbergBook(
    {
      id: '135',
      title: 'Les Misérables',
      authors: ['Victor Hugo'],
      year: 1862,
      description: 'Jean Valjean’s struggle for redemption amid poverty and revolution in France.',
      era: '法国 · 1862',
      openingQuote:
        'In 1815, M. Charles-François-Bienvenu Myriel was Bishop of D——',
    },
    5,
  ),
  gutenbergBook(
    {
      id: '996',
      title: 'Don Quixote',
      authors: ['Miguel de Cervantes'],
      year: 1605,
      description: 'A would-be knight and Sancho Panza wander through comic and tragic adventures.',
      era: '西班牙 · 1605',
      openingQuote:
        'In a village of La Mancha, the name of which I have no desire to call to mind, there lived not long since one of those gentlemen that keep a lance in the lance-rack, an old buckler, a lean hack, and a greyhound for coursing.',
    },
    6,
  ),
  gutenbergBook(
    {
      id: '1399',
      title: 'Anna Karenina',
      authors: ['Leo Tolstoy'],
      year: 1878,
      description: 'Love, society, and conscience in imperial Russia.',
      era: '俄国 · 1878',
      openingQuote: 'Happy families are all alike; every unhappy family is unhappy in its own way.',
    },
    0,
  ),
  gutenbergBook(
    {
      id: '1260',
      title: 'Jane Eyre',
      authors: ['Charlotte Brontë'],
      year: 1847,
      description: 'An orphan governess claims independence, love, and moral integrity.',
      era: '英国 · 1847',
      openingQuote: 'There was no possibility of taking a walk that day.',
    },
    1,
  ),
  gutenbergBook(
    {
      id: '1184',
      title: 'The Count of Monte Cristo',
      authors: ['Alexandre Dumas'],
      year: 1844,
      description: 'Wrongful imprisonment, escape, and an elaborate revenge across Europe.',
      era: '法国 · 1844',
      openingQuote:
        'On the 24th of February, 1815, the look-out at Notre-Dame de la Garde signalled the three-master, the Pharaon from Smyrna, Trieste, and Naples.',
    },
    2,
  ),
];

const PHILOSOPHY: BookRecord[] = [
  gutenbergBook(
    {
      id: '2680',
      title: 'Meditations',
      authors: ['Marcus Aurelius'],
      year: 180,
      description: 'Stoic reflections on duty, mortality, and inner freedom.',
      era: '罗马 · 180',
      openingQuote:
        'You have power over your mind—not outside events. Realize this, and you will find strength.',
    },
    3,
  ),
  gutenbergBook(
    {
      id: '1497',
      title: 'The Republic',
      authors: ['Plato'],
      description: 'Socratic dialogue on justice, the ideal city, and the philosopher-king.',
      era: '希腊 · 前380',
      openingQuote: 'I went down yesterday to the Piraeus with Glaucon the son of Ariston, that I might offer up my prayers to the goddess.',
    },
    4,
  ),
  gutenbergBook(
    {
      id: '1232',
      title: 'The Prince',
      authors: ['Niccolò Machiavelli'],
      year: 1532,
      description: 'A concise treatise on power, statecraft, and political survival.',
      era: '意大利 · 1532',
      openingQuote:
        'All states, all powers, that have held and hold rule over men have been and are either republics or principalities.',
    },
    5,
  ),
  gutenbergBook(
    {
      id: '132',
      title: 'The Art of War',
      authors: ['Sun Tzu'],
      description: 'Classic strategy text on conflict, deception, and leadership.',
      era: '春秋',
      openingQuote:
        'The art of war is of vital importance to the State. It is a matter of life and death, a road either to safety or to ruin. Hence it is a subject of inquiry which can on no account be neglected.',
    },
    6,
  ),
  gutenbergBook(
    {
      id: '205',
      title: 'Walden',
      authors: ['Henry David Thoreau'],
      year: 1854,
      description: 'An experiment in simple living beside Walden Pond.',
      era: '美国 · 1854',
      openingQuote: 'I went to the woods because I wished to live deliberately, to front only the essential facts of life.',
    },
    0,
  ),
  gutenbergBook(
    {
      id: '4363',
      title: 'Beyond Good and Evil',
      authors: ['Friedrich Nietzsche'],
      year: 1886,
      description: 'A critique of traditional morality and the call for new values.',
      era: '德国 · 1886',
      openingQuote: 'Supposing that Truth is a woman—what then?',
    },
    1,
  ),
  gutenbergBook(
    {
      id: '2130',
      title: 'Utopia',
      authors: ['Thomas More'],
      year: 1516,
      description: 'A humanist satire imagining an ideal island commonwealth.',
      era: '英国 · 1516',
      openingQuote:
        'Henry VIII, the unconquered King of England, a prince adorned with all the virtues that become a great monarch, having some differences of no small consequence with Charles, the most serene Prince of Castile, sent me into Flanders, as his ambassador.',
    },
    2,
  ),
];

const GENRE_FICTION: BookRecord[] = [
  gutenbergBook(
    {
      id: '1661',
      title: 'The Adventures of Sherlock Holmes',
      authors: ['Arthur Conan Doyle'],
      year: 1892,
      description: 'Twelve detective stories featuring Holmes and Watson.',
      era: '英国 · 1892',
      openingQuote: 'To Sherlock Holmes she is always the woman.',
    },
    3,
  ),
  gutenbergBook(
    {
      id: '84',
      title: 'Frankenstein',
      authors: ['Mary Shelley'],
      year: 1818,
      description: 'A scientist creates life and faces the consequences of abandonment.',
      era: '英国 · 1818',
      openingQuote:
        'You will rejoice to hear that no disaster has accompanied the commencement of an enterprise which you have regarded with such evil forebodings.',
    },
    4,
  ),
  gutenbergBook(
    {
      id: '35',
      title: 'The Time Machine',
      authors: ['H. G. Wells'],
      year: 1895,
      description: 'A traveler journeys far into the future of humanity.',
      era: '英国 · 1895',
      openingQuote:
        'The Time Traveller (for so it will be convenient to speak of him) was expounding a recondite matter to us.',
    },
    5,
  ),
  gutenbergBook(
    {
      id: '164',
      title: 'Twenty Thousand Leagues Under the Seas',
      authors: ['Jules Verne'],
      year: 1870,
      description: 'Captain Nemo’s submarine voyage through the world’s oceans.',
      era: '法国 · 1870',
      openingQuote:
        'The year 1866 was signalised by a remarkable incident, a mysterious and puzzling phenomenon, which doubtless no one has yet forgotten.',
    },
    6,
  ),
  gutenbergBook(
    {
      id: '11',
      title: "Alice's Adventures in Wonderland",
      authors: ['Lewis Carroll'],
      year: 1865,
      description: 'Alice tumbles into a nonsensical world of riddles and strange creatures.',
      era: '英国 · 1865',
      openingQuote:
        'Alice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do.',
    },
    0,
  ),
  gutenbergBook(
    {
      id: '345',
      title: 'Dracula',
      authors: ['Bram Stoker'],
      year: 1897,
      description: 'An epistolary gothic novel of the vampire Count and those who hunt him.',
      era: '英国 · 1897',
      openingQuote: '3 May. Bistritz.—Left Munich at 8:35 P.M., on 1st May, arriving at Vienna early next morning.',
    },
    1,
  ),
  gutenbergBook(
    {
      id: '36',
      title: 'The War of the Worlds',
      authors: ['H. G. Wells'],
      year: 1898,
      description: 'Martian invaders descend on England with devastating machines.',
      era: '英国 · 1898',
      openingQuote:
        'No one would have believed in the last years of the nineteenth century that this world was being watched keenly and closely by intelligences greater than man’s and yet as mortal as his own.',
    },
    2,
  ),
  gutenbergBook(
    {
      id: '5200',
      title: 'The Metamorphosis',
      authors: ['Franz Kafka'],
      year: 1915,
      description: 'Gregor Samsa wakes transformed and watches his family turn away.',
      era: '奥匈 · 1915',
      openingQuote:
        'As Gregor Samsa awoke one morning from uneasy dreams he found himself transformed in his bed into a gigantic insect.',
    },
    3,
  ),
];

const SCIENCE: BookRecord[] = [
  gutenbergBook(
    {
      id: '1228',
      title: 'On the Origin of Species',
      authors: ['Charles Darwin'],
      year: 1859,
      description: 'Darwin’s foundational argument for evolution by natural selection.',
      era: '英国 · 1859',
      openingQuote:
        'When on board H.M.S. Beagle, as naturalist, I was much struck with certain facts in the distribution of the inhabitants of South America, and in the geological relations of the present to the past inhabitants of that continent.',
    },
    4,
  ),
  gutenbergBook(
    {
      id: '5001',
      title: 'Relativity: The Special and General Theory',
      authors: ['Albert Einstein'],
      year: 1916,
      description: 'Einstein’s accessible explanation of special and general relativity.',
      era: '德国 · 1916',
      openingQuote:
        'In your schooldays most of you who read this book made acquaintance with the noble building of Euclid’s geometry, and you remember—perhaps with more respect than love—the magnificent structure.',
    },
    5,
  ),
  gutenbergBook(
    {
      id: '944',
      title: 'The Voyage of the Beagle',
      authors: ['Charles Darwin'],
      year: 1839,
      description: 'Darwin’s journal of the voyage that shaped his scientific outlook.',
      era: '英国 · 1839',
      openingQuote:
        'After having been twice driven back by heavy southwestern gales, Her Majesty’s ship Beagle, a ten-gun brig, under the command of Captain Fitz Roy, R.N., sailed from Devonport on the 27th of December, 1831.',
    },
    6,
  ),
  gutenbergBook(
    {
      id: '201',
      title: 'Flatland',
      authors: ['Edwin A. Abbott'],
      year: 1884,
      description: 'A satirical geometry tale about dimensions, society, and perception.',
      era: '英国 · 1884',
      openingQuote:
        'I call our world Flatland, not because we call it so, but to make its nature clearer to you, my happy readers, who are privileged to live in Space.',
    },
    0,
  ),
  gutenbergBook(
    {
      id: '18857',
      title: 'A Journey to the Centre of the Earth',
      authors: ['Jules Verne'],
      year: 1864,
      description: 'An expedition follows a coded message into a hidden subterranean world.',
      era: '法国 · 1864',
      openingQuote:
        'On the 24th of May, 1863, my uncle, Professor Liedenbrock, rushed into his little house, No. 19 Königstrasse, one of the oldest streets in the oldest portion of the city of Hamburg.',
    },
    1,
  ),
];

const POETRY_DRAMA: BookRecord[] = [
  gutenbergBook(
    {
      id: '1513',
      title: 'Romeo and Juliet',
      authors: ['William Shakespeare'],
      year: 1597,
      description: 'Two young lovers defy feuding families in Verona.',
      era: '英国 · 1597',
      openingQuote: 'Two households, both alike in dignity, In fair Verona, where we lay our scene.',
    },
    2,
  ),
  gutenbergBook(
    {
      id: '1524',
      title: 'Hamlet',
      authors: ['William Shakespeare'],
      year: 1603,
      description: 'The Prince of Denmark confronts murder, revenge, and doubt.',
      era: '英国 · 1603',
      openingQuote: 'To be, or not to be, that is the question.',
    },
    3,
  ),
  gutenbergBook(
    {
      id: '8800',
      title: 'The Divine Comedy',
      authors: ['Dante Alighieri'],
      year: 1320,
      description: 'Dante’s journey through Hell, Purgatory, and Paradise.',
      era: '意大利 · 1320',
      openingQuote:
        'Midway upon the journey of our life I found myself within a forest dark, for the straightforward pathway had been lost.',
    },
    4,
  ),
  gutenbergBook(
    {
      id: '1727',
      title: 'The Odyssey',
      authors: ['Homer'],
      description: 'Odysseus’s long voyage home after the Trojan War.',
      era: '希腊 · 前8世纪',
      openingQuote:
        'Tell me, O Muse, of that ingenious hero who travelled far and wide after he had sacked the famous town of Troy.',
    },
    5,
  ),
  gutenbergBook(
    {
      id: '6130',
      title: 'The Iliad',
      authors: ['Homer'],
      description: 'The wrath of Achilles and the final weeks of the Trojan War.',
      era: '希腊 · 前8世纪',
      openingQuote:
        'Sing, O goddess, the anger of Achilles son of Peleus, that brought countless ills upon the Achaeans.',
    },
    6,
  ),
  gutenbergBook(
    {
      id: '1322',
      title: 'Leaves of Grass',
      authors: ['Walt Whitman'],
      year: 1855,
      description: 'Whitman’s expansive poems of the self, democracy, and nature.',
      era: '美国 · 1855',
      openingQuote: 'I celebrate myself, and sing myself.',
    },
    0,
  ),
  gutenbergBook(
    {
      id: '58585',
      title: 'The Prophet',
      authors: ['Kahlil Gibran'],
      year: 1923,
      description: 'Poetic farewells on love, work, freedom, joy, and sorrow.',
      era: '黎巴嫩 · 1923',
      openingQuote:
        'Almustafa, the chosen and the beloved, who was a dawn unto his own day, had waited twelve years in the city of Orphalese for his ship that was to return and bear him back to the isle of his birth.',
    },
    1,
  ),
];

export const CURATED_SHELVES: CuratedShelf[] = [
  {
    id: 'eastern-classics',
    titleZh: '东方经典',
    titleEn: 'Eastern Classics',
    subtitleZh: '维基文库收录的中文公版典籍',
    subtitleEn: 'Public-domain Chinese classics from Wikisource',
    shelfStyle: 'spines',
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
  const prideAndPrejudice =
    WORLD_LITERATURE.find((book) => book.sourceId === '1342') ?? WORLD_LITERATURE[0];
  const hongLouMeng =
    EASTERN_CLASSICS.find((book) => book.title === '紅樓夢') ?? EASTERN_CLASSICS[0];
  const daoDeJing =
    EASTERN_CLASSICS.find((book) => book.title === '道德經 (王弼本)') ?? EASTERN_CLASSICS[1];
  return {
    spotlightBook: prideAndPrejudice,
    spotlightBooks: [prideAndPrejudice, hongLouMeng, daoDeJing],
    shelves: CURATED_SHELVES,
  };
}
